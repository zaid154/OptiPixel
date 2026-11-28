import fs from 'fs';
import { spawn } from 'child_process';
import path from 'path';
import { getHardwareCapabilities } from '../video/gpuDetector.js';
import { getFfmpegPath, getFfprobePath, hasFfmpegBinary } from '../video/ffmpegBinary.js';

export function inspectVideoFast(filePath, timeoutMs = 6000) {
  return new Promise((resolve) => {
    let resolved = false;
    let proc = null;
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        try { if (proc) proc.kill(); } catch {}
        resolve({ canSmartCopy: false, reason: 'probe_timeout', width: 0, height: 0, bitrate: 0, fps: 0, duration: 0 });
      }
    }, timeoutMs);

    try {
      proc = spawn(getFfprobePath(), [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=codec_name,width,height,bit_rate,r_frame_rate,avg_frame_rate',
        '-show_entries', 'format=bit_rate,duration',
        '-of', 'json',
        filePath
      ]);

      let stdout = '';
      proc.stdout.on('data', (d) => { stdout += d.toString(); });
      proc.on('close', () => {
        if (resolved) return;
        clearTimeout(timer);
        resolved = true;

        try {
          const data = JSON.parse(stdout);
          const s = data.streams?.[0] || {};
          const fmt = data.format || {};
          const codec = (s.codec_name || '').toLowerCase();
          const width = parseInt(s.width || 0, 10);
          const height = parseInt(s.height || 0, 10);
          const bitrate = parseInt(fmt.bit_rate || s.bit_rate || 0, 10);
          const duration = parseFloat(fmt.duration || 0);

          let fps = 0;
          const rateStr = s.avg_frame_rate || s.r_frame_rate || '';
          if (rateStr && rateStr.includes('/')) {
            const parts = rateStr.split('/');
            const num = parseFloat(parts[0]);
            const den = parseFloat(parts[1]);
            if (den > 0) fps = Math.round(num / den);
          }

          const isAlreadyLowBitrate = bitrate > 0 && bitrate <= 900000;
          const isOptimalHevc = (codec === 'hevc' || codec === 'h265' || codec === 'av1') &&
            ((Math.max(width, height) >= 3840 && bitrate <= 45000000) ||
             (Math.max(width, height) <= 1920 && bitrate <= 12000000));
          const canSmartCopy = isAlreadyLowBitrate || isOptimalHevc;
          const reason = isOptimalHevc ? 'already_optimal_hevc' : (isAlreadyLowBitrate ? 'already_low_bitrate' : 'standard');

          resolve({ canSmartCopy, reason, codec, width, height, bitrate, duration, fps });
        } catch {
          resolve({ canSmartCopy: false, reason: 'probe_error', codec: '', width: 0, height: 0, bitrate: 0, fps: 0, duration: 0 });
        }
      });

      proc.on('error', () => {
        if (resolved) return;
        clearTimeout(timer);
        resolved = true;
        resolve({ canSmartCopy: false, reason: 'probe_spawn_error', codec: '', width: 0, height: 0, bitrate: 0, fps: 0, duration: 0 });
      });
    } catch {
      if (!resolved) {
        clearTimeout(timer);
        resolved = true;
        resolve({ canSmartCopy: false, reason: 'probe_exception', codec: '', width: 0, height: 0, bitrate: 0, fps: 0, duration: 0 });
      }
    }
  });
}

function summarizeStderr(stderr) {
  const lines = String(stderr || '')
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter(
      (l) =>
        !/^(frame=|size=|Lsize=|video:|audio:|subtitle:|global headers:|muxing overhead:)/i.test(l) &&
        !/\[aac @ .*?\]\s*(Qavg:|Tr:)/i.test(l)
    );
  const errorLines = lines.filter((l) =>
    /(error|failed|invalid|unable|cannot|could not|denied|mismatch|not found|unsupported|mfx|qsv|d3d11|no such)/i.test(l) &&
    l !== 'Conversion failed!'
  );
  const picked = errorLines.length > 0 ? errorLines.slice(-4) : lines.slice(-4);
  return picked.join(' | ');
}

function isCorruptInputStream(stderr) {
  const text = String(stderr || '');
  if (/(moov atom not found|Error opening input files?:\s*(Invalid data found|Invalid argument|End of file))/i.test(text)) {
    return true;
  }
  const corruptMatches = text.match(/(Invalid NAL unit size|Error splitting the input into NAL units|Error submitting packet to decoder: Invalid data found)/gi);
  return Boolean(corruptMatches && corruptMatches.length >= 3);
}

function runFfmpegEncode(args, durationSec, timeoutLimitMs, onProgress) {
  return new Promise((resolve) => {
    let settled = false;
    let stderr = '';
    let proc = null;

    const timer = setTimeout(() => {
      if (!settled) {
        try { proc?.kill(); } catch {}
      }
    }, timeoutLimitMs);

    try {
      proc = spawn(getFfmpegPath(), args);
      proc.stderr.on('data', (d) => {
        const str = d.toString();
        stderr += str;
        if (onProgress && durationSec > 0) {
          const match = str.match(/time=(\d+):(\d+):(\d+\.\d+)/);
          if (match) {
            const curSec = parseInt(match[1], 10) * 3600 + parseInt(match[2], 10) * 60 + parseFloat(match[3]);
            const pct = Math.min(99, Math.max(1, Math.round((curSec / durationSec) * 100)));
            onProgress(pct);
          }
        }
      });

      proc.on('close', (code) => {
        if (settled) return;
        clearTimeout(timer);
        settled = true;
        resolve({ ok: code === 0, code, stderr });
      });

      proc.on('error', (err) => {
        if (settled) return;
        clearTimeout(timer);
        settled = true;
        resolve({ ok: false, code: -1, stderr: err.message });
      });
    } catch (err) {
      if (!settled) {
        clearTimeout(timer);
        settled = true;
        resolve({ ok: false, code: -1, stderr: err.message });
      }
    }
  });
}

export async function processVideo(srcPath, destPath, settings, probeData = null, onProgress = null) {
  const origStat = await fs.promises.stat(srcPath);
  const caps = await getHardwareCapabilities();
  if (!hasFfmpegBinary() || caps.ffmpegAvailable === false) {
    await fs.promises.unlink(destPath).catch(() => {});
    await fs.promises.copyFile(srcPath, destPath);
    return {
      size: origStat.size,
      action: 'preserved_original',
      encoderUsed: 'FFmpeg Missing (Original Kept)',
      engineType: 'fallback_copy',
      lastError: caps.reason || 'ffmpeg binary not installed',
      crf: settings.videoCrf || 23
    };
  }
  const tempOut = `${destPath}.tmp_${Date.now()}.mp4`;

  let crf = 20;
  if (settings.videoPreset === 'quality') crf = 18;
  if (settings.videoPreset === 'speed') crf = 24;
  if (settings.videoCrf) crf = parseInt(settings.videoCrf, 10) || crf;

  const isHighQuality = crf <= 20;
  const qsvPreset = isHighQuality ? 'medium' : (settings.videoPreset === 'speed' ? 'veryfast' : 'fast');
  const softPreset = isHighQuality ? 'fast' : (settings.videoPreset === 'speed' ? 'veryfast' : 'faster');

  const wantsHevc = settings.videoCodec === 'hevc' || settings.videoCodec === 'h265' || probeData?.codec === 'hevc';
  const useHevcQsv = wantsHevc && caps.hevcQsv;
  const canUseQsv = useHevcQsv || caps.h264Qsv;
  const qsvEncoder = useHevcQsv ? 'hevc_qsv' : 'h264_qsv';
  const softEncoder = wantsHevc ? 'libx265' : 'libx264';

  const evenScaleFilter = 'pad=ceil(iw/2)*2:ceil(ih/2)*2,format=nv12';
  const lookAheadArgs = (!useHevcQsv && caps.lookAheadSupported && settings.videoPreset === 'quality')
    ? ['-look_ahead', '1', '-look_ahead_depth', '15']
    : [];
  const profileArgs = useHevcQsv ? [] : ['-profile:v', 'high'];

  const tiers = [];

  if (canUseQsv) {
    // Tier 1: Full GPU Hardware Pipeline (QSV hardware decode + QSV hardware encode)
    tiers.push({
      id: 'qsv_full',
      label: `Intel QSV Hardware (${qsvEncoder})`,
      args: [
        '-y',
        '-hwaccel', 'qsv',
        '-hwaccel_output_format', 'qsv',
        '-i', srcPath,
        '-map', '0:v:0', '-map', '0:a?', '-sn', '-dn',
        '-c:v', qsvEncoder,
        '-global_quality', String(crf),
        '-preset', qsvPreset,
        '-c:a', 'copy',
        '-movflags', '+faststart',
        tempOut
      ]
    });

    // Tier 2: Hybrid QSV (CPU decode -> even dimensions + NV12 -> QSV GPU encode)
    tiers.push({
      id: 'qsv_hybrid',
      label: `Intel QSV GPU Encode (${qsvEncoder})`,
      args: [
        '-y',
        ...caps.deviceInitArgs,
        '-i', srcPath,
        '-map', '0:v:0', '-map', '0:a?', '-sn', '-dn',
        '-vf', evenScaleFilter,
        '-c:v', qsvEncoder,
        '-global_quality', String(crf),
        '-preset', qsvPreset,
        ...profileArgs,
        ...lookAheadArgs,
        '-c:a', 'copy',
        '-movflags', '+faststart',
        tempOut
      ]
    });

    // Tier 3: Hybrid QSV with AAC audio transcode when audio copy fails
    tiers.push({
      id: 'qsv_hybrid',
      label: `Intel QSV GPU Encode (${qsvEncoder} + AAC)`,
      args: [
        '-y',
        ...caps.deviceInitArgs,
        '-i', srcPath,
        '-map', '0:v:0', '-map', '0:a?', '-sn', '-dn',
        '-vf', evenScaleFilter,
        '-c:v', qsvEncoder,
        '-global_quality', String(crf),
        '-preset', qsvPreset,
        ...profileArgs,
        '-c:a', 'aac', '-b:a', '192k',
        '-movflags', '+faststart',
        tempOut
      ]
    });
  }

  // CPU Software fallback with explicit 2-thread cap so system stays responsive
  tiers.push({
    id: 'cpu_software',
    label: `CPU Software (${softEncoder})`,
    args: [
      '-y', '-i', srcPath,
      '-map', '0:v:0', '-map', '0:a?', '-sn', '-dn',
      '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p',
      '-c:v', softEncoder,
      '-crf', String(crf),
      '-preset', softPreset,
      ...(wantsHevc ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high']),
      '-threads', '2',
      '-c:a', 'copy',
      '-movflags', '+faststart',
      tempOut
    ]
  });

  const durationSec = probeData?.duration || 60;
  const timeoutLimitMs = Math.max(240000, durationSec * 3000);
  const fileName = path.basename(srcPath);
  let lastFailure = '';

  for (const tier of tiers) {
    const res = await runFfmpegEncode(tier.args, durationSec, timeoutLimitMs, onProgress);

    if (res.ok && fs.existsSync(tempOut)) {
      const outStat = await fs.promises.stat(tempOut);
      if (outStat.size >= origStat.size) {
        await fs.promises.unlink(tempOut).catch(() => {});
        await fs.promises.unlink(destPath).catch(() => {});
        await fs.promises.copyFile(srcPath, destPath);
        return {
          size: origStat.size,
          action: 'preserved_original',
          encoderUsed: `${tier.label} (Original Smaller)`,
          engineType: tier.id,
          crf
        };
      }

      await fs.promises.unlink(destPath).catch(() => {});
      await fs.promises.rename(tempOut, destPath);
      const origMB = (origStat.size / (1024 * 1024)).toFixed(1);
      const outMB = (outStat.size / (1024 * 1024)).toFixed(1);
      const savedPct = origStat.size > 0 ? Math.round(((origStat.size - outStat.size) / origStat.size) * 100) : 0;
      console.log(`[FolderVideoProcessor] Compressed "${fileName}" via ${tier.label}: ${origMB}MB -> ${outMB}MB (-${savedPct}%)`);
      return {
        size: outStat.size,
        action: 'compressed',
        encoderUsed: tier.label,
        engineType: tier.id,
        crf
      };
    }

    await fs.promises.unlink(tempOut).catch(() => {});
    lastFailure = summarizeStderr(res.stderr) || `exit code ${res.code}`;
    console.warn(`[FolderVideoProcessor] Tier "${tier.label}" failed for "${fileName}": ${lastFailure}`);

    if (isCorruptInputStream(res.stderr)) {
      console.warn(`[FolderVideoProcessor] Corrupt source stream detected in "${fileName}". Skipping fallback encodes and keeping untouched original.`);
      await fs.promises.unlink(destPath).catch(() => {});
      await fs.promises.copyFile(srcPath, destPath);
      return {
        size: origStat.size,
        action: 'preserved_original',
        encoderUsed: 'Corrupt Input (Original Kept)',
        engineType: 'fallback_copy',
        lastError: lastFailure,
        crf
      };
    }
  }

  // Final safe fallback: preserve pristine original instead of failing batch
  await fs.promises.unlink(destPath).catch(() => {});
  await fs.promises.copyFile(srcPath, destPath);
  return {
    size: origStat.size,
    action: 'preserved_original',
    encoderUsed: 'Safe Fallback (Original Kept)',
    engineType: 'fallback_copy',
    lastError: lastFailure,
    crf
  };
}
