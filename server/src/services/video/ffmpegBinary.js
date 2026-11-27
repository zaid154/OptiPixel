import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const resolvedCache = new Map();

function isExecutableFile(filePath) {
  try {
    return Boolean(filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function findInDirShallow(rootDir, fileName, maxDepth = 3) {
  if (!rootDir || !fs.existsSync(rootDir)) return null;
  const queue = [{ dir: rootDir, depth: 0 }];

  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    const directCandidate = path.join(dir, fileName);
    if (isExecutableFile(directCandidate)) return directCandidate;

    const binCandidate = path.join(dir, 'bin', fileName);
    if (isExecutableFile(binCandidate)) return binCandidate;

    if (depth >= maxDepth) continue;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
      }
    } catch {}
  }

  return null;
}

function checkEnvOverride(envValue, fileName) {
  if (!envValue) return null;
  const cleaned = String(envValue).trim().replace(/^["']|["']$/g, '');
  if (isExecutableFile(cleaned)) return cleaned;
  const insideDir = path.join(cleaned, fileName);
  if (isExecutableFile(insideDir)) return insideDir;
  return null;
}

/**
 * Locate ffmpeg/ffprobe across env vars, PATH, WinGet, Chocolatey, Scoop, and common Windows folders.
 */
export function resolveMediaBinary(binaryName, forceRefresh = false) {
  if (!forceRefresh && resolvedCache.has(binaryName)) {
    return resolvedCache.get(binaryName);
  }

  const isWin = process.platform === 'win32';
  const fileName = isWin && !binaryName.endsWith('.exe') ? `${binaryName}.exe` : binaryName;

  const envKey = binaryName === 'ffprobe' ? 'FFPROBE_PATH' : 'FFMPEG_PATH';
  const fromEnv = checkEnvOverride(process.env[envKey], fileName);
  if (fromEnv) {
    resolvedCache.set(binaryName, fromEnv);
    return fromEnv;
  }

  // Search process PATH entries explicitly first
  const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathEntries) {
    const candidate = path.join(dir.replace(/^["']|["']$/g, ''), fileName);
    if (isExecutableFile(candidate)) {
      resolvedCache.set(binaryName, candidate);
      return candidate;
    }
  }

  // Repo-local bin folders (OptiPixel/bin or OptiPixel/server/bin)
  const serverRoot = path.resolve(__dirname, '../../..');
  const repoRoot = path.resolve(serverRoot, '..');
  const staticCandidates = [
    path.join(serverRoot, 'bin', fileName),
    path.join(repoRoot, 'bin', fileName)
  ];

  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    const userHome = os.homedir();

    staticCandidates.push(
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links', fileName),
      path.join(programData, 'chocolatey', 'bin', fileName),
      path.join(userHome, 'scoop', 'shims', fileName),
      path.join(userHome, 'scoop', 'apps', 'ffmpeg', 'current', 'bin', fileName),
      path.join('C:\\ffmpeg', 'bin', fileName),
      path.join('C:\\ffmpeg', fileName),
      path.join(programFiles, 'ffmpeg', 'bin', fileName),
      path.join(programFilesX86, 'ffmpeg', 'bin', fileName)
    );
  }

  for (const candidate of staticCandidates) {
    if (isExecutableFile(candidate)) {
      resolvedCache.set(binaryName, candidate);
      return candidate;
    }
  }

  // Scan WinGet package subdirectories in case WinGet installed ffmpeg without refreshing Links/PATH
  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const wingetPkgRoot = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    try {
      if (fs.existsSync(wingetPkgRoot)) {
        const dirs = fs.readdirSync(wingetPkgRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory() && /ffmpeg/i.test(d.name));
        for (const pkg of dirs) {
          const found = findInDirShallow(path.join(wingetPkgRoot, pkg.name), fileName, 3);
          if (found) {
            resolvedCache.set(binaryName, found);
            return found;
          }
        }
      }
    } catch {}
  }

  return null;
}

export function getFfmpegPath(forceRefresh = false) {
  return resolveMediaBinary('ffmpeg', forceRefresh) || 'ffmpeg';
}

export function getFfprobePath(forceRefresh = false) {
  return resolveMediaBinary('ffprobe', forceRefresh) || 'ffprobe';
}

export function hasFfmpegBinary(forceRefresh = false) {
  return Boolean(resolveMediaBinary('ffmpeg', forceRefresh));
}

export function hasFfprobeBinary(forceRefresh = false) {
  return Boolean(resolveMediaBinary('ffprobe', forceRefresh));
}
