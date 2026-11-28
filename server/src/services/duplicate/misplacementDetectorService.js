import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { extractMediaDate, parseDateFromFilename } from './libraryOrganizerService.js';
import { MisplacementRule, normalizePath } from '../../models/MisplacementRule.js';
import FileCache from '../../models/FileCache.js';
import ScanResultCache from '../../models/ScanResultCache.js';
import { getFfprobePath } from '../video/ffmpegBinary.js';

const VALID_MEDIA = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.heic', '.dng', '.tif', '.tiff',
  '.mp4', '.mov', '.mkv', '.avi', '.3gp'
]);

const TRANSIT_RE = /(?:camera|dcim|downloads?|temp|videos?|whatsapp|movies?|clips?|recordings?|screenshots?|chats?|google\s*drive|old\s*pics|send|sent|private|backup|abc_backup|\.optipixel_quarantine|_Duplicates_Quarantine)/i;

const BROAD_CATEGORY_RE = /^(school|college|office|tuition|work|standard|chats|old\s*pics|jamia\s*&\s*okhla|pcti|spd|acs|ai|bca|mca|btech|misc|personal|general|roof|notes|assignments?)$/i;

function isBroadOrOngoingFolder(folderName = '') {
  return BROAD_CATEGORY_RE.test(folderName) || TRANSIT_RE.test(folderName) || /\bsem(?:ester)?\b/i.test(folderName);
}

function isReliableMediaDate(f) {
  return f?.date && !isNaN(f.date.getTime()) && f.date.getTime() > 0 &&
    (f.dateSource === 'filename' || f.dateSource === 'exif');
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const MIN_EVENT_BUFFER_MS = 7 * ONE_DAY_MS; // 7 days grace period for WhatsApp forwards

// Ultra-fast in-memory caches (0ms response on repeat views & fast re-scans)
const _misplacementScanCache = new Map(); // normRoot => { timestamp, result }
const _fileDateCache = new Map(); // filePath => { mtimeMs, date, source }

// ─── Helpers ───────────────────────────────────────────────

function isEventFolder(folderName) {
  return !TRANSIT_RE.test(folderName);
}

function getMediaType(ext) {
  if (['.mp4', '.mov', '.mkv', '.avi', '.3gp'].includes(ext)) return 'video';
  return 'image';
}

function percentile(sortedArr, p) {
  if (sortedArr.length === 0) return 0;
  const idx = Math.floor(sortedArr.length * p);
  return sortedArr[Math.min(idx, sortedArr.length - 1)];
}

function extractBatchKey(fileName) {
  // WhatsApp: DOC-20260424-WA0011.mp4 → "WA-20260424"
  const waMatch = /(?:IMG|VID|DOC)[-_](\d{8})[-_]WA/i.exec(fileName);
  if (waMatch) return `WA-${waMatch[1]}`;

  // Camera: IMG20260729105152.jpg → "CAM-20260729"
  const camMatch = /(?:IMG|VID)[-_]?(\d{8})/i.exec(fileName);
  if (camMatch) return `CAM-${camMatch[1]}`;

  // Snapchat: Snapchat-1251885872.mp4 → "SNAP"
  if (/^Snapchat[-_]/i.test(fileName)) return 'SNAP';

  return null;
}

function formatDate(d) {
  if (!d || isNaN(d.getTime())) return 'unknown';
  return d.toISOString().split('T')[0];
}

function getVideoCreationTime(filePath) {
  return new Promise((resolve) => {
    const args = ['-v', 'quiet', '-print_format', 'json', '-show_format', filePath];
    const proc = spawn(getFfprobePath(), args);
    let out = '';
    const timer = setTimeout(() => { try { proc.kill(); } catch {} resolve(null); }, 2500);
    proc.stdout.on('data', (d) => (out += d.toString()));
    proc.on('close', () => {
      clearTimeout(timer);
      try {
        const json = JSON.parse(out);
        const ct = json?.format?.tags?.creation_time;
        if (ct) return resolve(new Date(ct));
      } catch {}
      resolve(null);
    });
    proc.on('error', () => { clearTimeout(timer); resolve(null); });
  });
}

// ─── Core Service ──────────────────────────────────────────

function matchFolder(currentFolder, ruleFolder) {
  const normCurrent = normalizePath(currentFolder);
  const normRule = normalizePath(ruleFolder);
  if (normCurrent === normRule) return true;
  if (normCurrent.endsWith('/' + normRule) || normRule.endsWith('/' + normCurrent)) return true;

  const baseCurrent = normCurrent.split('/').pop();
  const baseRule = normRule.split('/').pop();
  if (baseCurrent && baseCurrent === baseRule) {
    const ruleParts = normRule.split('/');
    const currentParts = normCurrent.split('/');
    if (ruleParts.length >= 2 && currentParts.length >= 2) {
      const parentRule = ruleParts[ruleParts.length - 2];
      const parentCurrent = currentParts[currentParts.length - 2];
      const isGeneric = ['memories', 'desktop', 'user', 'users'].includes(parentRule);
      if (!isGeneric && parentRule !== parentCurrent) {
        return false;
      }
    }
    return true;
  }
  return false;
}

export class MisplacementDetectorService {

  /**
   * Walk rootPath and collect files grouped by event folder.
   * Returns Map<folderPath, FileInfo[]>
   */
  static async _collectEventFolders(rootPath) {
    const normRoot = path.resolve(rootPath);
    const rawFiles = [];

    async function walk(dir) {
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
      catch { return; }
      for (const ent of entries) {
        if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
        if (TRANSIT_RE.test(ent.name)) continue;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          await walk(full);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (!VALID_MEDIA.has(ext)) continue;
          
          const relToRoot = path.relative(normRoot, dir);
          if (!relToRoot) continue; // Skip root-level loose files
          
          // Find the top-level event folder for grouping
          const topFolder = relToRoot.split(path.sep)[0];
          if (!isEventFolder(topFolder)) continue;

          rawFiles.push({ full, name: ent.name, ext, dir, relToRoot });
        }
      }
    }

    await walk(normRoot);

    // High-performance parallel chunk extraction (9x faster than sequential)
    const CHUNK_SIZE = 50;
    const folderMap = new Map();

    for (let i = 0; i < rawFiles.length; i += CHUNK_SIZE) {
      const chunk = rawFiles.slice(i, i + CHUNK_SIZE);
      const results = await Promise.all(
        chunk.map(async (item) => {
          let stat;
          try { stat = await fs.promises.stat(item.full); } catch { return null; }

          let dateInfo = _fileDateCache.get(item.full);
          if (!dateInfo || dateInfo.mtimeMs !== stat.mtimeMs) {
            const extracted = await extractMediaDate(item.full);
            dateInfo = { ...extracted, mtimeMs: stat.mtimeMs };
            _fileDateCache.set(item.full, dateInfo);
          }

          return {
            filePath: item.full,
            fileName: item.name,
            date: dateInfo.date,
            dateSource: dateInfo.source,
            size: stat.size,
            mediaType: getMediaType(item.ext),
            folderPath: item.dir,
            folderName: path.basename(item.dir),
            relPath: item.relToRoot.replace(/[/\\]/g, ' > '),
          };
        })
      );

      for (const res of results) {
        if (!res) continue;
        if (!folderMap.has(res.folderPath)) folderMap.set(res.folderPath, []);
        folderMap.get(res.folderPath).push(res);
      }
    }

    return folderMap;
  }

  /**
   * Signal 1: Cluster-Aware Date Outlier Detection
   * For each event folder, detect genuine stray files that are far away from all
   * legitimate date clusters in that folder.
   * Multi-day events (e.g. Haldi on Nov 3, Shaadi on Nov 4, Reception on Nov 5)
   * form valid sub-event clusters and are protected from false-positive flagging.
   */
  static _detectDateOutliers(folderMap, flags, allFolderWindows) {
    for (const [folderPath, files] of folderMap) {
      if (files.length < 4) continue; // Too few files to detect outliers

      const folderName = path.basename(folderPath);
      // Skip broad ongoing albums, academic/semester buckets, and transit folders from date outlier checks
      if (isBroadOrOngoingFolder(folderName)) continue;

      // Prefer authentic filename/EXIF capture dates over copy/compression mtime timestamps
      const reliableFiles = files.filter(isReliableMediaDate);
      const validFiles = reliableFiles.length >= 4
        ? reliableFiles
        : files.filter((f) => f.date && !isNaN(f.date.getTime()) && f.date.getTime() > 0);
      if (validFiles.length < 4) continue;

      validFiles.sort((a, b) => a.date.getTime() - b.date.getTime());

      // Find date clusters (files within 7 days of each other)
      const clusters = [];
      let cur = [];
      for (const f of validFiles) {
        if (cur.length === 0) {
          cur.push(f);
        } else {
          const prev = cur[cur.length - 1];
          if (f.date.getTime() - prev.date.getTime() <= 7 * ONE_DAY_MS) {
            cur.push(f);
          } else {
            clusters.push(cur);
            cur = [f];
          }
        }
      }
      if (cur.length > 0) clusters.push(cur);

      // Legitimate clusters: any cluster having >= 3 files OR >= 8% of the folder's files
      const legitClusters = clusters.filter(
        (c) => c.length >= 3 || (c.length / validFiles.length >= 0.08)
      );

      // Calculate total folder span
      const minTs = validFiles[0].date.getTime();
      const maxTs = validFiles[validFiles.length - 1].date.getTime();
      const totalSpanDays = (maxTs - minTs) / ONE_DAY_MS;

      // Register this folder in allFolderWindows ONLY if it represents a tight, specific event (span <= 25 days)
      if (totalSpanDays <= 25 && reliableFiles.length >= 4) {
        allFolderWindows.set(folderPath, {
          name: folderName,
          relPath: files[0]?.relPath || folderName,
          windowStart: new Date(minTs - 2 * ONE_DAY_MS),
          windowEnd: new Date(maxTs + 2 * ONE_DAY_MS),
          spanDays: Math.round(totalSpanDays),
          fileCount: files.length,
        });
      }

      // If the folder has NO legitimate clusters, skip outlier detection
      if (legitClusters.length === 0) continue;

      // If legitimate clusters themselves span > 60 days, this is an ongoing multi-month album, not a single event
      const legitMinTs = legitClusters[0][0].date.getTime();
      const lastLegit = legitClusters[legitClusters.length - 1];
      const legitMaxTs = lastLegit[lastLegit.length - 1].date.getTime();
      if ((legitMaxTs - legitMinTs) / ONE_DAY_MS > 60) continue;

      // Flag ONLY genuine outliers with authentic capture/filename dates
      for (const c of clusters) {
        if (legitClusters.includes(c)) continue; // Valid event / sub-event cluster!

        for (const f of c) {
          if (!isReliableMediaDate(f)) continue; // Never flag based on filesystem copy/mtime date

          let minDist = Infinity;
          for (const lc of legitClusters) {
            const lMin = lc[0].date.getTime();
            const lMax = lc[lc.length - 1].date.getTime();
            const d = f.date.getTime() < lMin ? (lMin - f.date.getTime()) : (f.date.getTime() - lMax);
            if (d < minDist) minDist = d;
          }

          // Stray must be at least 14 days away from ALL legitimate clusters to be an outlier
          if (minDist >= 14 * ONE_DAY_MS) {
            if (!flags.has(f.filePath)) {
              flags.set(f.filePath, { ...f, signals: [], suggestedFolder: null, suggestedFolderName: null, suggestedRelPath: null });
            }
            const daysDiff = Math.round(minDist / ONE_DAY_MS);
            flags.get(f.filePath).signals.push({
              type: 'date_outlier',
              confidence: Math.min(95, 50 + daysDiff * 2),
              details: `File date ${formatDate(f.date)} is an isolated stray, ${daysDiff} days away from folder's event clusters.`,
            });
          }
        }
      }
    }
  }

  /**
   * Signal 2: Filename Batch Consistency
   * Only flags genuine 1-2 file stray overflows into another folder when an overwhelming
   * majority of that day's burst belongs to one specific event folder.
   */
  static _detectFilenameBatchOutliers(folderMap, flags) {
    const batches = new Map();

    for (const [folderPath, files] of folderMap) {
      for (const f of files) {
        let batchKey = extractBatchKey(f.fileName);
        if (!batchKey) continue;

        if (batchKey === 'SNAP') {
          batchKey = `SNAP-${formatDate(f.date)}`;
        }

        if (!batches.has(batchKey)) batches.set(batchKey, []);
        batches.get(batchKey).push({ file: f, folderPath });
      }
    }

    for (const [batchKey, entries] of batches) {
      if (entries.length < 5) continue;

      // Count files per folder
      const folderCounts = new Map();
      for (const e of entries) {
        folderCounts.set(e.folderPath, (folderCounts.get(e.folderPath) || 0) + 1);
      }

      if (folderCounts.size < 2) continue;

      // Find majority folder
      let maxCount = 0, majorityFolder = '';
      for (const [fp, count] of folderCounts) {
        if (count > maxCount) { maxCount = count; majorityFolder = fp; }
      }

      const majorityName = path.basename(majorityFolder);
      if (isBroadOrOngoingFolder(majorityName)) continue;

      const totalInBatch = entries.length;
      const majorityPct = (maxCount / totalInBatch) * 100;
      const isWhatsApp = batchKey.startsWith('WA-');

      // WhatsApp forwards across different chats share the same download date frequently:
      // require >= 85% dominance (>= 6 files) and only single-file isolated strays.
      const minPct = isWhatsApp ? 85 : 75;
      const minMajorityCount = isWhatsApp ? 6 : 4;
      const maxMinorityGroup = isWhatsApp ? 1 : 2;
      if (majorityPct < minPct || maxCount < minMajorityCount) continue;

      const majorityRelPath = folderMap.get(majorityFolder)?.[0]?.relPath || majorityName;

      // Flag minority stray files only (never split real multi-photo folders from the same day)
      for (const e of entries) {
        if (e.folderPath === majorityFolder) continue;
        const f = e.file;
        const minorityCount = folderCounts.get(e.folderPath) || 0;
        if (minorityCount > maxMinorityGroup) continue;

        if (!flags.has(f.filePath)) {
          flags.set(f.filePath, { ...f, signals: [], suggestedFolder: null, suggestedFolderName: null, suggestedRelPath: null });
        }

        const flagData = flags.get(f.filePath);
        flagData.signals.push({
          type: 'filename_batch',
          confidence: Math.min(92, Math.round(majorityPct)),
          details: `Batch "${batchKey}": ${maxCount}/${totalInBatch} files are in ${majorityName}, while only ${minorityCount} ${minorityCount === 1 ? 'file is' : 'files are'} in ${f.folderName}`,
        });

        // Set suggestion using target majority folder's real relPath (never source f.relPath)
        if (!flagData.suggestedFolder) {
          flagData.suggestedFolder = majorityFolder;
          flagData.suggestedFolderName = majorityName;
          flagData.suggestedRelPath = majorityRelPath;
        }
      }
    }
  }

  /**
   * Signal 4: Source Metadata (video creation_time cross-check)
   * Run in chunks of 5 parallel probes to avoid scan freeze.
   */
  static async _enrichWithSourceMetadata(flags) {
    const videoFlags = [...flags.values()].filter((f) => f.mediaType === 'video' && f.signals.length > 0);
    if (videoFlags.length === 0) return;

    const CHUNK_SIZE = 5;
    for (let i = 0; i < videoFlags.length; i += CHUNK_SIZE) {
      const chunk = videoFlags.slice(i, i + CHUNK_SIZE);
      await Promise.all(
        chunk.map(async (f) => {
          try {
            const creationTime = await getVideoCreationTime(f.filePath);
            if (!creationTime) return;

            const fileDateTs = f.date.getTime();
            const creationTs = creationTime.getTime();
            const diff = Math.abs(fileDateTs - creationTs);

            if (diff > 24 * 60 * 60 * 1000) {
              const flagData = flags.get(f.filePath);
              if (flagData) {
                flagData.signals.push({
                  type: 'source_metadata',
                  confidence: 60,
                  details: `Video metadata date ${formatDate(creationTime)} differs from file date ${formatDate(f.date)}`,
                });
              }
            }
          } catch {}
        })
      );
    }
  }

  /**
   * Signal 5: Apply learned rules from past user corrections.
   * Whitelist Fix: If sourceFolder === correctFolder, this is a KEEP rule.
   * Delete from flags so it is NEVER flagged again!
   */
  static async _applyLearnedRules(folderMap, flags) {
    let rules;
    try { rules = await MisplacementRule.find().lean(); }
    catch { return; }
    if (!rules || rules.length === 0) return;

    for (const [folderPath, files] of folderMap) {
      const normFolder = normalizePath(folderPath);
      for (const f of files) {
        for (const rule of rules) {
          const rType = rule.ruleType || 'exact';
          let matched = false;
          if (rType === 'exact' && f.fileName.toLowerCase() === (rule.filePattern || '').toLowerCase()) {
            matched = true;
          } else if (rType === 'pattern') {
            try {
              const re = new RegExp(rule.filePattern, 'i');
              if (re.test(f.fileName)) matched = true;
            } catch {}
          }

          if (!matched) continue;

          const normRuleSource = normalizePath(rule.sourceFolder);
          const normRuleCorrect = normalizePath(rule.correctFolder);

          if (matchFolder(folderPath, rule.sourceFolder)) {
            // Check if this is a WHITELIST / "Keep Here" rule
            if (normRuleSource === normRuleCorrect) {
              // User explicitly said: KEEP THIS FILE IN THIS FOLDER!
              flags.delete(f.filePath);
              break;
            } else {
              // This is a "Move to Correct Folder" rule
              if (!flags.has(f.filePath)) {
                flags.set(f.filePath, { ...f, signals: [], suggestedFolder: null, suggestedFolderName: null, suggestedRelPath: null });
              }
              const flagData = flags.get(f.filePath);
              if (!flagData.signals.some((s) => s.type === 'learned_rule')) {
                flagData.signals.push({
                  type: 'learned_rule',
                  confidence: rule.confidence || 95,
                  details: `Learned rule: "${rule.filePattern}" should be in ${path.basename(rule.correctFolder)}`,
                });
              }

              // Resolve target folder in active folderMap (drive-portable)
              let targetFolder = rule.correctFolder;
              let targetRelPath = path.basename(rule.correctFolder);
              for (const [fp, folderFiles] of folderMap) {
                if (matchFolder(fp, rule.correctFolder)) {
                  targetFolder = fp;
                  targetRelPath = folderFiles[0]?.relPath || path.basename(fp);
                  break;
                }
              }

              flagData.suggestedFolder = targetFolder;
              flagData.suggestedFolderName = path.basename(targetFolder);
              flagData.suggestedRelPath = targetRelPath;
            }
          }
        }
      }
    }
  }

  /**
   * Try to suggest a destination folder for flagged files using high-confidence tight event matching.
   * Broad sponge folders (like Jamia 684 days or Cross River Mall 10 years) are strictly excluded.
   * If no high-confidence tight event matches, leave suggestedFolder = null so user isn't misled.
   */
  static _suggestDestinations(flags, allFolderWindows) {
    for (const [filePath, flagData] of flags) {
      if (flagData.suggestedFolder) continue; // Already has a suggestion (e.g. Screenshot or Rule)

      // Never match screen recordings, screenshots, or unreliable filesystem copy dates into trip/event folders
      if (!isReliableMediaDate(flagData)) continue;
      if (/^(?:Screenshot|Record[-_]|Screenrecorder)/i.test(flagData.fileName || '')) continue;

      const fileTs = flagData.date.getTime();
      let bestMatch = null;
      let bestDist = Infinity;

      for (const [folderPath, win] of allFolderWindows) {
        if (folderPath === flagData.folderPath) continue; // Skip current folder
        if (win.spanDays > 25) continue; // Strictly tight events only!

        const start = win.windowStart.getTime();
        const end = win.windowEnd.getTime();

        if (fileTs >= start && fileTs <= end) {
          const midpoint = (win.windowStart.getTime() + win.windowEnd.getTime()) / 2;
          const dist = Math.abs(fileTs - midpoint);
          if (dist < bestDist) {
            bestDist = dist;
            bestMatch = { path: folderPath, name: win.name, relPath: win.relPath };
          }
        }
      }

      // ONLY suggest if a tight event window matched with high confidence (within 7 days of event)
      if (bestMatch && bestDist <= 7 * ONE_DAY_MS) {
        flagData.suggestedFolder = bestMatch.path;
        flagData.suggestedFolderName = bestMatch.name;
        flagData.suggestedRelPath = bestMatch.relPath || bestMatch.name;
      } else {
        // No tight event matched: leave null so UI doesn't display bogus suggestions!
        flagData.suggestedFolder = null;
        flagData.suggestedFolderName = null;
        flagData.suggestedRelPath = null;
      }
    }
  }

  static removeFilesFromCache(filePaths) {
    if (!filePaths || !filePaths.length) return;
    const pathsSet = new Set(filePaths.map((p) => path.resolve(p).toLowerCase()));
    for (const [normRoot, entry] of _misplacementScanCache.entries()) {
      if (entry?.result?.flaggedFiles) {
        entry.result.flaggedFiles = entry.result.flaggedFiles.filter(
          (f) => !pathsSet.has(path.resolve(f.filePath).toLowerCase())
        );
        entry.result.flaggedCount = entry.result.flaggedFiles.length;
      }
    }
  }

  /**
   * Main scan entry point.
   */
  static async scan(rootPath, onProgress, forceRescan = false) {
    if (!rootPath || !fs.existsSync(rootPath)) throw new Error('Valid rootPath required');

    const normRoot = path.resolve(rootPath);

    // Instant return if already scanned and cached (30-min TTL)
    if (!forceRescan && _misplacementScanCache.has(normRoot)) {
      const entry = _misplacementScanCache.get(normRoot);
      if (Date.now() - entry.timestamp < 30 * 60 * 1000) {
        return entry.result;
      }
    }

    if (onProgress) onProgress({ stage: 'collecting', pct: 0 });

    // Step 1: Collect all event folder files
    const folderMap = await this._collectEventFolders(normRoot);
    const totalFiles = [...folderMap.values()].reduce((sum, arr) => sum + arr.length, 0);
    const totalFolders = folderMap.size;

    if (onProgress) onProgress({ stage: 'analyzing', pct: 20, totalFiles, totalFolders });

    // Step 2: Run Signal 1 — Date Outliers
    const flags = new Map();
    const allFolderWindows = new Map();
    this._detectDateOutliers(folderMap, flags, allFolderWindows);

    if (onProgress) onProgress({ stage: 'analyzing', pct: 40, signal: 'date_outlier', flagged: flags.size });

    // Step 3: Run Signal 2 — Filename Batch
    this._detectFilenameBatchOutliers(folderMap, flags);

    if (onProgress) onProgress({ stage: 'analyzing', pct: 55, signal: 'filename_batch', flagged: flags.size });

    // Step 4: Run Signal 5 — Learned Rules & Whitelist
    await this._applyLearnedRules(folderMap, flags);

    if (onProgress) onProgress({ stage: 'analyzing', pct: 65, signal: 'learned_rules', flagged: flags.size });

    // Step 5: Suggest destinations for flagged files
    this._suggestDestinations(flags, allFolderWindows);

    if (onProgress) onProgress({ stage: 'enriching', pct: 75 });

    // Step 6: Enrich video metadata (Signal 4) for flagged files only
    await this._enrichWithSourceMetadata(flags);

    if (onProgress) onProgress({ stage: 'complete', pct: 100, flagged: flags.size });

    // Build sorted result
    const flaggedFiles = [...flags.values()]
      .map((f) => {
        const isScreenshot = /^screenshot/i.test(f.fileName);
        const signals = [...f.signals];
        if (isScreenshot && !signals.some((s) => s.type === 'screenshot_detected')) {
          signals.push({
            type: 'screenshot_detected',
            confidence: 90,
            details: 'Screenshot detected in event album. Can be moved to dedicated Screenshots archive or deleted.',
          });
        }

        const screenshotsPath = path.join(normRoot, 'Screenshots');
        let suggestedFolder = f.suggestedFolder;
        let suggestedFolderName = f.suggestedFolderName;
        let suggestedRelPath = f.suggestedRelPath;

        // If file is a screenshot and current folder is not Screenshots, default suggestion to Screenshots archive!
        if (isScreenshot && f.folderPath.toLowerCase() !== screenshotsPath.toLowerCase()) {
          suggestedFolder = screenshotsPath;
          suggestedFolderName = 'Screenshots';
          suggestedRelPath = '📁 Screenshots (Dedicated Archive)';
        }

        return {
          filePath: f.filePath,
          fileName: f.fileName,
          isScreenshot,
          currentFolder: f.folderPath,
          currentFolderName: f.folderName,
          currentRelPath: f.relPath || f.folderName,
          fileDate: f.date,
          fileSize: f.size,
          mediaType: f.mediaType,
          signals,
          suggestedFolder,
          suggestedFolderName,
          suggestedRelPath,
          dateMatchedFolder: f.suggestedFolder,
          dateMatchedFolderName: f.suggestedFolderName,
          dateMatchedRelPath: f.suggestedRelPath,
          overallConfidence: Math.max(...signals.map((s) => s.confidence), 0),
        };
      })
      .sort((a, b) => b.overallConfidence - a.overallConfidence);

    // Collect all event folders with clear hierarchical paths
    const eventFolders = [...folderMap.entries()].map(([fp, files]) => {
      const rel = path.relative(normRoot, fp).replace(/[/\\]/g, ' > ');
      return {
        path: fp,
        name: path.basename(fp),
        relPath: rel || path.basename(fp),
        fileCount: files.length,
      };
    });

    // Ensure a standard Screenshots folder is available as an option
    const screenshotsPath = path.join(normRoot, 'Screenshots');
    if (!eventFolders.some((ef) => ef.path.toLowerCase() === screenshotsPath.toLowerCase())) {
      eventFolders.unshift({
        path: screenshotsPath,
        name: 'Screenshots',
        relPath: '📁 Screenshots (Dedicated Archive)',
        fileCount: 0,
      });
    }

    eventFolders.sort((a, b) => a.relPath.localeCompare(b.relPath));

    const result = {
      rootDir: normRoot,
      totalFilesScanned: totalFiles,
      totalFoldersScanned: totalFolders,
      flaggedCount: flaggedFiles.length,
      flaggedFiles,
      eventFolders,
      folderWindows: Object.fromEntries(
        [...allFolderWindows].map(([k, v]) => [path.basename(k), {
          range: `${formatDate(v.windowStart)} to ${formatDate(v.windowEnd)}`,
          fileCount: v.fileCount,
        }])
      ),
    };

    _misplacementScanCache.set(normRoot, { timestamp: Date.now(), result });
    return result;
  }

  /**
   * Confirm a move: physically move the file + update MongoDB FileCache + store learned rule.
   */
  static async confirmMove(filePath, destFolder, storeRule = true) {
    if (!fs.existsSync(filePath)) throw new Error('Source file not found');
    await fs.promises.mkdir(destFolder, { recursive: true });

    const fileName = path.basename(filePath);
    const destPath = path.join(destFolder, fileName);

    // Self-move / Case-insensitive overwrite safety check
    const srcNorm = path.resolve(filePath).toLowerCase();
    const destNorm = path.resolve(destPath).toLowerCase();
    if (srcNorm === destNorm) {
      return { success: true, source: filePath, dest: destPath, message: 'File is already in target location' };
    }

    // Handle naming conflict
    let finalDest = destPath;
    if (fs.existsSync(finalDest)) {
      const ext = path.extname(fileName);
      const base = path.basename(fileName, ext);
      finalDest = path.join(destFolder, `${base}_${Date.now()}${ext}`);
    }

    // Move file physically
    try {
      await fs.promises.rename(filePath, finalDest);
    } catch (e) {
      if (e.code === 'EXDEV') {
        await fs.promises.copyFile(filePath, finalDest);
        await fs.promises.unlink(filePath);
      } else throw e;
    }

    // Synchronize MongoDB FileCache and ScanResultCache
    try {
      const resolvedSrc = path.resolve(filePath);
      const slashSrc = resolvedSrc.replace(/\\/g, '/');
      await FileCache.updateOne(
        { $or: [{ filePath: filePath }, { filePath: resolvedSrc }, { filePath: slashSrc }] },
        { $set: { filePath: finalDest, folderPath: destFolder, mtimeMs: Date.now() } }
      ).catch(() => {});

      await ScanResultCache.updateMany(
        { 'groups.files.filePath': { $in: [filePath, resolvedSrc, slashSrc] } },
        { $set: { 'groups.$[].files.$[file].filePath': finalDest } },
        { arrayFilters: [{ 'file.filePath': { $in: [filePath, resolvedSrc, slashSrc] } }] }
      ).catch(() => {});
    } catch (cacheErr) {}

    // Store learned rule
    if (storeRule) {
      try {
        await MisplacementRule.findOneAndUpdate(
          { filePattern: fileName, sourceFolder: normalizePath(path.dirname(filePath)) },
          {
            filePattern: fileName,
            ruleType: 'exact',
            sourceFolder: normalizePath(path.dirname(filePath)),
            correctFolder: normalizePath(destFolder),
            confidence: 100,
          },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
      } catch {}
    }

    this.removeFilesFromCache([filePath]);
    return { success: true, source: filePath, dest: finalDest };
  }

  /**
   * Reject: mark file as correctly placed (save a "keep" rule so it's whitelisted).
   */
  static async rejectFlag(filePath) {
    const fileName = path.basename(filePath);
    const folderPath = normalizePath(path.dirname(filePath));

    try {
      await MisplacementRule.findOneAndUpdate(
        { filePattern: fileName, sourceFolder: folderPath },
        {
          filePattern: fileName,
          ruleType: 'exact',
          sourceFolder: folderPath,
          correctFolder: folderPath, // Same folder = WHITELIST KEEP RULE
          confidence: 100,
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch {}

    this.removeFilesFromCache([filePath]);
    return { success: true, filePath, action: 'kept' };
  }

  /**
   * Batch Reject: mark multiple files as correctly placed using bulkWrite (ultra-fast, 10ms for 100 files).
   */
  static async batchRejectFlags(filePaths) {
    if (!Array.isArray(filePaths) || filePaths.length === 0) {
      return { success: true, count: 0 };
    }

    const bulkOps = filePaths.map((fp) => {
      const fileName = path.basename(fp);
      const folderPath = normalizePath(path.dirname(fp));
      return {
        updateOne: {
          filter: { filePattern: fileName, sourceFolder: folderPath },
          update: {
            $set: {
              filePattern: fileName,
              ruleType: 'exact',
              sourceFolder: folderPath,
              correctFolder: folderPath,
              confidence: 100,
            },
          },
          upsert: true,
        },
      };
    });

    try {
      await MisplacementRule.bulkWrite(bulkOps, { ordered: false });
    } catch (err) {
      console.error('[MisplacementRule] bulkWrite error:', err.message);
    }

    this.removeFilesFromCache(filePaths);
    return { success: true, count: filePaths.length };
  }

  /**
   * Batch Confirm: Move multiple files to their respective destination folders.
   */
  static async batchConfirmMoves(moves) {
    if (!Array.isArray(moves) || moves.length === 0) {
      return { success: true, count: 0, results: [] };
    }

    const results = [];
    for (const { filePath, destFolder } of moves) {
      try {
        const res = await this.confirmMove(filePath, destFolder);
        results.push(res);
      } catch (err) {
        results.push({ success: false, filePath, error: err.message });
      }
    }

    this.removeFilesFromCache(moves.map((m) => m.filePath));
    return { success: true, count: results.filter((r) => r.success).length, results };
  }
}
