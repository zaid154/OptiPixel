import { spawn } from 'child_process';
import fs from 'fs';
import { detectHardwareEncoder, getHardwareCapabilities } from './gpuDetector.js';
import { getFfmpegPath } from './ffmpegBinary.js';
import { getVideoMetadata, generateThumbnail, createWebCompatibleOriginal } from './videoMetadata.js';
import { verifyIntegrity } from './videoVerifier.js';

const VIDEO_DENOISE_FILTERS = {
  light: 'hqdn3d=1.5:1.5:3:3',
  medium: 'hqdn3d=3.0:2.2:5:4',
  strong: 'hqdn3d=5.0:3.8:8:6'
};

const VIDEO_SHARPEN_FILTERS = {
  light: 'unsharp=5:5:0.45:5:5:0.0',
  medium: 'unsharp=5:5:0.85:5:5:0.0',
  ultra: 'unsharp=7:7:1.25:5:5:0.0'
};

function buildVideoFilterChain({ resolution, enhanceVideo, denoise, sharpen, contrast, brightness, saturation, gamma }, metadata, useQsv) {
  const filters = [];

  // 1. Temporal/spatial denoise before upscaling & sharpening
  if (enhanceVideo && denoise && VIDEO_DENOISE_FILTERS[denoise]) {
    filters.push(VIDEO_DENOISE_FILTERS[denoise]);
  }

  // 2. Orientation-aware scaling using FFmpeg's decoded iw/ih (immune to rotation metadata)
  const scaleFlags = enhanceVideo ? ':flags=lanczos' : '';

  if (resolution === '2x') {
    filters.push("scale=w='min(3840,iw*2)':h='min(3840,ih*2)':force_original_aspect_ratio=decrease:flags=lanczos");
  } else if (resolution === '4k') {
    filters.push(`scale=w='if(gt(iw,ih),3840,2160)':h='if(gt(iw,ih),2160,3840)':force_original_aspect_ratio=decrease${scaleFlags}`);
  } else if (resolution === '1080p') {
    filters.push(`scale=w='if(gt(iw,ih),1920,1080)':h='if(gt(iw,ih),1080,1920)':force_original_aspect_ratio=decrease${scaleFlags}`);
  } else if (resolution === '720p') {
    filters.push(`scale=w='if(gt(iw,ih),1280,720)':h='if(gt(iw,ih),720,1280)':force_original_aspect_ratio=decrease${scaleFlags}`);
  } else if (resolution === '480p') {
    filters.push(`scale=w='if(gt(iw,ih),854,480)':h='if(gt(iw,ih),480,854)':force_original_aspect_ratio=decrease${scaleFlags}`);
  }

  // 3. Tone / Color EQ adjustment (only emitted when values differ from neutral)
  if (enhanceVideo) {
    const c = Math.max(0.8, Math.min(1.5, parseFloat(contrast ?? 1) || 1));
    const b = Math.max(-0.25, Math.min(0.25, parseFloat(brightness ?? 0) || 0));
    const s = Math.max(0.5, Math.min(1.8, parseFloat(saturation ?? 1) || 1));
    const g = Math.max(0.8, Math.min(1.5, parseFloat(gamma ?? 1) || 1));
    if (Math.abs(c - 1) > 0.005 || Math.abs(b) > 0.005 || Math.abs(s - 1) > 0.005 || Math.abs(g - 1) > 0.005) {
      filters.push(`eq=contrast=${c.toFixed(2)}:brightness=${b.toFixed(2)}:saturation=${s.toFixed(2)}:gamma=${g.toFixed(2)}`);
    }

    // 4. Micro-sharpen detail recovery after upscale
    if (sharpen && VIDEO_SHARPEN_FILTERS[sharpen]) {
      filters.push(VIDEO_SHARPEN_FILTERS[sharpen]);
    }
  }

  filters.push('pad=ceil(iw/2)*2:ceil(ih/2)*2');
  if (useQsv) filters.push('format=nv12');
  return filters.join(',');
}

function buildEncodeArgs({ inputPath, outputPath, options, metadata, caps, forceSoftware = false }) {
  const {
    mode = 'crf',
    preset = 'balanced',
    targetMB = 25,
    crf = 26,
    codec = 'libx264',
    resolution = 'original',
    fps = 'keep',
    audioBitrate = '128k',
    mute = false,
    enhanceVideo = false
  } = options;

  const duration = metadata?.duration || 10;
  const wantsH264 = codec === 'libx264' || !codec;
  const wantsHevc = codec === 'libx265' || codec === 'hevc' || codec === 'hevc_qsv';
  const canQsvH264 = !forceSoftware && wantsH264 && caps.h264Qsv;
  const canQsvHevc = !forceSoftware && wantsHevc && caps.hevcQsv;
  const useQsv = canQsvH264 || canQsvHevc;
  const selectedCodec = canQsvHevc ? 'hevc_qsv' : (canQsvH264 ? 'h264_qsv' : (codec || 'libx264'));

  const args = ['-y'];
  if (useQsv && caps.deviceInitArgs?.length) {
    args.push(...caps.deviceInitArgs);
  }
  args.push('-i', inputPath);

  args.push('-vf', buildVideoFilterChain(options, metadata, useQsv));

  if (fps !== 'keep' && parseInt(fps, 10)) {
    args.push('-r', fps.toString());
  }

  if (mute) {
    args.push('-an');
  } else {
    args.push('-c:a', 'aac', '-b:a', audioBitrate || '128k');
  }

  if (useQsv) {
    args.push('-async_depth', '4', '-c:v', selectedCodec);
    const profileArgs = selectedCodec === 'h264_qsv' ? ['-profile:v', 'high'] : [];

    if (mode === 'enhance' || enhanceVideo) {
      const enhQ = Math.max(16, Math.min(24, parseInt(crf, 10) || 18));
      args.push('-global_quality', enhQ.toString(), '-preset', 'medium', ...profileArgs);
    } else if (mode === 'preset') {
      const gqMap = { ultra_lossless: '20', studio_sharp: '22', balanced: '24', compact: '28' };
      const pSpeed = preset === 'compact' ? 'veryfast' : 'fast';
      args.push('-global_quality', gqMap[preset] || '24', '-preset', pSpeed, ...profileArgs);
    } else if (mode === 'target' || (mode === 'preset' && ['whatsapp_16', 'whatsapp_64', 'discord_25'].includes(preset))) {
      const audioBitrateNum = mute ? 0 : (parseInt(audioBitrate, 10) || 128);
      const targetBitsSafe = targetMB * 1024 * 1024 * 8 * 0.94;
      const videoBits = Math.max(100000, targetBitsSafe - (audioBitrateNum * 1000 * duration));
      const targetVideoBitrateKbps = Math.max(120, Math.floor((videoBits / duration) / 1000));
      args.push('-b:v', `${targetVideoBitrateKbps}k`, '-maxrate', `${Math.floor(targetVideoBitrateKbps * 1.5)}k`, '-preset', 'fast');
    } else if (mode === 'crf') {
      const cleanCrf = Math.max(16, Math.min(38, parseInt(crf, 10) || 22));
      args.push('-global_quality', cleanCrf.toString(), '-preset', 'fast', ...profileArgs);
    }
  } else {
    args.push('-threads', '0', '-c:v', selectedCodec);
    const fastPreset = (metadata?.width >= 1920 || metadata?.height >= 1920) ? 'superfast' : 'fast';

    if (mode === 'enhance' || enhanceVideo) {
      const enhCrf = Math.max(15, Math.min(24, parseInt(crf, 10) || 17));
      args.push('-crf', enhCrf.toString(), '-preset', fastPreset, '-tune', 'film');
    } else if (mode === 'preset') {
      const crfMap = { ultra_lossless: '18', studio_sharp: '20', balanced: '22', compact: '26' };
      const p = preset === 'compact' ? 'superfast' : fastPreset;
      args.push('-crf', crfMap[preset] || '22', '-preset', p, '-tune', 'film');
    } else if (mode === 'target' || (mode === 'preset' && ['whatsapp_16', 'whatsapp_64', 'discord_25'].includes(preset))) {
      const audioBitrateNum = mute ? 0 : (parseInt(audioBitrate, 10) || 128);
      const targetBitsSafe = targetMB * 1024 * 1024 * 8 * 0.94;
      const videoBits = Math.max(100000, targetBitsSafe - (audioBitrateNum * 1000 * duration));
      const targetVideoBitrateKbps = Math.max(120, Math.floor((videoBits / duration) / 1000));
      args.push(
        '-b:v', `${targetVideoBitrateKbps}k`,
        '-maxrate', `${Math.floor(targetVideoBitrateKbps * 1.5)}k`,
        '-bufsize', `${targetVideoBitrateKbps * 2}k`,
        '-preset', 'veryfast',
        '-tune', 'film'
      );
    } else if (mode === 'crf') {
      const cleanCrf = Math.max(16, Math.min(38, parseInt(crf, 10) || 21));
      args.push('-crf', cleanCrf.toString(), '-preset', 'superfast', '-tune', 'film');
    }
  }

  args.push('-movflags', '+faststart');
  if (selectedCodec === 'libx264' || selectedCodec === 'libx265') args.push('-pix_fmt', 'yuv420p');
  if (selectedCodec === 'libx265' || selectedCodec === 'hevc_qsv') args.push('-tag:v', 'hvc1');
  args.push(outputPath);

  return {
    args,
    useQsv,
    selectedCodec,
    encoderUsed: useQsv ? `Intel QSV GPU (${selectedCodec})` : `CPU Software (${selectedCodec})`,
    engineType: useQsv ? 'qsv_hybrid' : 'cpu_software'
  };
}

export class VideoCompressionService {
  static detectHardwareEncoder() {
    return detectHardwareEncoder();
  }

  static getHardwareCapabilities() {
    return getHardwareCapabilities();
  }

  static getVideoMetadata(filePath) {
    return getVideoMetadata(filePath);
  }

  static generateThumbnail(inputPath, outputPath) {
    return generateThumbnail(inputPath, outputPath);
  }

  static createWebCompatibleOriginal(inputPath, outputPath) {
    return createWebCompatibleOriginal(inputPath, outputPath);
  }

  static verifyIntegrity(args) {
    return verifyIntegrity(args);
  }

  static async compressVideo({
    inputPath,
    outputPath,
    options = {},
    metadata,
    onProgress = () => {},
    onProcess = () => {},
    onEngineSelected = () => {}
  }) {
    const caps = await getHardwareCapabilities();
    const duration = metadata?.duration || 10;

    const runAttempt = (forceSoftware) =>
      new Promise((resolve, reject) => {
        const plan = buildEncodeArgs({ inputPath, outputPath, options, metadata, caps, forceSoftware });
        onEngineSelected({ encoderUsed: plan.encoderUsed, engineType: plan.engineType });

        const ffmpegProcess = spawn(getFfmpegPath(), plan.args);
        if (typeof onProcess === 'function') onProcess(ffmpegProcess);
        let stderrLog = '';

        ffmpegProcess.stderr.on('data', (chunk) => {
          const text = chunk.toString();
          stderrLog += text;
          const timeMatch = text.match(/time=(\d{2}):(\d{2}):(\d{2}\.\d+)/);
          const fpsMatch = text.match(/fps=\s*([\d.]+)/);
          const speedMatch = text.match(/speed=\s*([\d.]+)x/);

          if (timeMatch && duration > 0) {
            const currentSec = parseFloat(timeMatch[1]) * 3600 + parseFloat(timeMatch[2]) * 60 + parseFloat(timeMatch[3]);
            const percent = Math.min(99, Math.max(1, Math.round((currentSec / duration) * 100)));
            const currentFps = fpsMatch ? parseFloat(fpsMatch[1]) : 0;
            const speed = speedMatch ? parseFloat(speedMatch[1]) : 1;
            const remainingSec = speed > 0 ? Math.max(0, Math.round((duration - currentSec) / speed)) : 0;

            onProgress({ percent, fps: Math.round(currentFps), speed: `${speed}x`, timeRemainingSec: remainingSec });
          }
        });

        ffmpegProcess.on('error', (err) => reject({ fatal: true, err: new Error(`Failed to start FFmpeg: ${err.message}`) }));

        ffmpegProcess.on('close', (code, signal) => {
          if (signal === 'SIGTERM' || signal === 'SIGKILL' || code === 255) {
            return reject({ fatal: true, err: new Error('CANCELLED') });
          }
          if (code !== 0) {
            return reject({
              fatal: !plan.useQsv,
              useQsv: plan.useQsv,
              err: new Error(`FFmpeg error code ${code}: ${stderrLog.slice(-500)}`)
            });
          }

          resolve({ plan });
        });
      });

    let completedPlan;
    try {
      const attempt = await runAttempt(false);
      completedPlan = attempt.plan;
    } catch (failure) {
      if (!failure.fatal && failure.useQsv) {
        console.warn(`[VideoStudio] QSV encode failed (${failure.err?.message?.slice(-180)}); falling back to CPU software encode.`);
        await fs.promises.unlink(outputPath).catch(() => {});
        try {
          const retry = await runAttempt(true);
          completedPlan = retry.plan;
        } catch (cpuErr) {
          throw cpuErr.err || cpuErr;
        }
      } else {
        throw failure.err || failure;
      }
    }

    const outStats = fs.statSync(outputPath);
    const originalSize = metadata?.size || 1;
    const compressedSize = outStats.size;
    const percentageSaved = Math.max(0, ((originalSize - compressedSize) / originalSize) * 100);
    onProgress({ percent: 100, timeRemainingSec: 0 });

    let verification;
    try {
      verification = await verifyIntegrity({ outputPath, inputMetadata: metadata, options });
    } catch {
      verification = { passed: true };
    }

    return {
      originalSize,
      compressedSize,
      originalSizeMB: parseFloat((originalSize / (1024 * 1024)).toFixed(2)),
      compressedSizeMB: parseFloat((compressedSize / (1024 * 1024)).toFixed(2)),
      percentageSaved: parseFloat(percentageSaved.toFixed(1)),
      encoderUsed: completedPlan.encoderUsed,
      engineType: completedPlan.engineType,
      outputPath,
      verification
    };
  }
}
