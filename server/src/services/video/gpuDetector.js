import { spawn } from 'child_process';
import { getFfmpegPath, hasFfmpegBinary } from './ffmpegBinary.js';

let capabilitiesCache = null;
let capabilitiesPromise = null;

/**
 * Run a lightweight FFmpeg probe and capture exit code + stderr.
 */
function runFfmpegProbe(ffmpegBin, args, timeoutMs = 4500) {
  return new Promise((resolve) => {
    let resolved = false;
    let stderr = '';
    let proc = null;

    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        try { proc?.kill(); } catch {}
        resolve({ ok: false, code: -1, stderr: 'Probe timed out' });
      }
    }, timeoutMs);

    try {
      proc = spawn(ffmpegBin, ['-hide_banner', '-loglevel', 'error', ...args]);
      proc.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      proc.on('close', (code) => {
        if (resolved) return;
        clearTimeout(timer);
        resolved = true;
        resolve({ ok: code === 0, code, stderr: stderr.trim() });
      });
      proc.on('error', (err) => {
        if (resolved) return;
        clearTimeout(timer);
        resolved = true;
        resolve({ ok: false, code: -1, stderr: err.message });
      });
    } catch (err) {
      if (!resolved) {
        clearTimeout(timer);
        resolved = true;
        resolve({ ok: false, code: -1, stderr: err.message });
      }
    }
  });
}

/**
 * Probe Intel QSV hardware encoders, device initialization mode, and lookahead support.
 * Results are cached after the first run.
 */
export async function getHardwareCapabilities(forceRefresh = false) {
  if (capabilitiesCache && !forceRefresh) {
    return capabilitiesCache;
  }
  if (capabilitiesPromise && !forceRefresh) {
    return capabilitiesPromise;
  }

  capabilitiesPromise = (async () => {
    const ffmpegBin = getFfmpegPath(forceRefresh);
    const ffmpegAvailable = hasFfmpegBinary(forceRefresh);

    // Fast bailout if ffmpeg binary does not exist anywhere on the host
    if (!ffmpegAvailable) {
      const missingResult = {
        ffmpegAvailable: false,
        ffmpegPath: null,
        qsvAvailable: false,
        h264Qsv: false,
        hevcQsv: false,
        lookAheadSupported: false,
        hwDecodeQsv: false,
        initMode: 'none',
        deviceInitArgs: [],
        encoders: [],
        recommendedEngine: 'FFmpeg Not Installed',
        reason: 'ffmpeg.exe not found in PATH or WinGet/Chocolatey/Scoop folders. Install FFmpeg (winget install Gyan.FFmpeg).',
        checkedAt: new Date().toISOString()
      };
      capabilitiesCache = missingResult;
      capabilitiesPromise = null;
      console.warn(`[GPU] FFmpeg binary not found -> ${missingResult.reason}`);
      return missingResult;
    }

    // Try explicit Windows D3D11VA->QSV derivation first, then direct QSV, then default auto-init
    const initCandidates = [
      { label: 'd3d11va_qsv', args: ['-init_hw_device', 'd3d11va=dx', '-init_hw_device', 'qsv=hw@dx'] },
      { label: 'qsv_direct', args: ['-init_hw_device', 'qsv=hw'] },
      { label: 'qsv_auto', args: [] }
    ];

    let workingInit = null;
    let h264Qsv = false;
    let lastError = '';

    for (const candidate of initCandidates) {
      const probe = await runFfmpegProbe(ffmpegBin, [
        ...candidate.args,
        '-f', 'lavfi',
        '-i', 'nullsrc=s=128x128:d=0.1',
        '-vf', 'format=nv12',
        '-c:v', 'h264_qsv',
        '-f', 'null',
        '-'
      ]);

      if (probe.ok) {
        h264Qsv = true;
        workingInit = candidate;
        break;
      }
      if (probe.stderr) {
        lastError = probe.stderr.split(/\r?\n/).filter(Boolean).slice(-2).join(' | ');
      }
    }

    let hevcQsv = false;
    let lookAheadSupported = false;
    let hwDecodeQsv = false;

    if (h264Qsv && workingInit) {
      const [hevcRes, laRes, hwUploadRes] = await Promise.all([
        runFfmpegProbe(ffmpegBin, [
          ...workingInit.args,
          '-f', 'lavfi',
          '-i', 'nullsrc=s=128x128:d=0.1',
          '-vf', 'format=nv12',
          '-c:v', 'hevc_qsv',
          '-f', 'null',
          '-'
        ]),
        runFfmpegProbe(ffmpegBin, [
          ...workingInit.args,
          '-f', 'lavfi',
          '-i', 'nullsrc=s=128x128:d=0.1',
          '-vf', 'format=nv12',
          '-c:v', 'h264_qsv',
          '-global_quality', '23',
          '-look_ahead', '1',
          '-look_ahead_depth', '20',
          '-f', 'null',
          '-'
        ]),
        runFfmpegProbe(ffmpegBin, [
          ...workingInit.args,
          '-f', 'lavfi',
          '-i', 'nullsrc=s=128x128:d=0.1',
          '-vf', 'format=nv12,hwupload=extra_hw_frames=64',
          '-c:v', 'h264_qsv',
          '-f', 'null',
          '-'
        ])
      ]);

      hevcQsv = hevcRes.ok;
      lookAheadSupported = laRes.ok;
      hwDecodeQsv = hwUploadRes.ok || workingInit.label === 'd3d11va_qsv';
    }

    const qsvAvailable = h264Qsv || hevcQsv;
    const encoders = [];
    if (h264Qsv) encoders.push('h264_qsv');
    if (hevcQsv) encoders.push('hevc_qsv');

    const result = {
      ffmpegAvailable: true,
      ffmpegPath: ffmpegBin,
      qsvAvailable,
      h264Qsv,
      hevcQsv,
      lookAheadSupported,
      hwDecodeQsv,
      initMode: workingInit?.label || 'none',
      deviceInitArgs: workingInit?.args || [],
      encoders,
      recommendedEngine: qsvAvailable ? 'Intel QuickSync GPU (QSV)' : 'CPU Software (libx264)',
      reason: qsvAvailable ? null : (lastError || 'FFmpeg QSV encoder unavailable on this host'),
      checkedAt: new Date().toISOString()
    };

    capabilitiesCache = result;
    capabilitiesPromise = null;

    if (qsvAvailable) {
      console.log(
        `[GPU] QuickSync ENABLED (${encoders.join(', ')}, init=${result.initMode}, lookAhead=${lookAheadSupported})`
      );
    } else {
      console.warn(`[GPU] QuickSync UNAVAILABLE -> using CPU fallback (${result.reason})`);
    }

    return result;
  })();

  return capabilitiesPromise;
}

/**
 * Backward-compatible helper returning 'h264_qsv' when QSV is ready, otherwise null.
 */
export async function detectHardwareEncoder() {
  const caps = await getHardwareCapabilities();
  return caps.h264Qsv ? 'h264_qsv' : null;
}
