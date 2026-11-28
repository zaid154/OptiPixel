import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import sharp from 'sharp';
import { spawn } from 'child_process';
import { resolveAiBinary, getAvailableModels } from './aiBinary.js';

const MODEL_ALIASES = {
  photo: 'realesrgan-x4plus',
  fast_photo: 'realesr-animevideov3',
  anime: 'realesrgan-x4plus-anime'
};

// Fixed-scale 4x models reject -s values other than 4 in realesrgan-ncnn-vulkan
const FIXED_4X_MODELS = new Set(['realesrgan-x4plus', 'realesrgan-x4plus-anime', 'realesrnet-x4plus']);

function runRealEsrgan({ exePath, modelsDir, inputPath, outputPath, modelName, nativeScale, tileSize }) {
  return new Promise((resolve, reject) => {
    const args = [
      '-i', inputPath,
      '-o', outputPath,
      '-n', modelName,
      '-s', String(nativeScale),
      '-m', modelsDir,
      '-f', 'png'
    ];
    if (tileSize > 0) {
      args.push('-t', String(tileSize));
    }

    const proc = spawn(exePath, args, { cwd: path.dirname(exePath) });
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch {}
      reject(new Error('AI enhancement timed out after 120 seconds'));
    }, 120000);

    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to launch AI engine: ${err.message}`));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && fs.existsSync(outputPath)) {
        return resolve();
      }
      reject(new Error(stderr.trim().split(/\r?\n/).slice(-3).join(' | ') || `AI engine exited with code ${code}`));
    });
  });
}

export class AiImageEnhancer {
  static async enhance(buffer, options = {}) {
    const bin = resolveAiBinary();
    if (!bin.available) {
      const err = new Error('AI Neural engine (realesrgan-ncnn-vulkan) is not installed yet.');
      err.code = 'AI_ENGINE_MISSING';
      throw err;
    }

    const {
      model = 'realesrgan-x4plus',
      scale = 2,
      format = 'webp',
      quality = 96,
      toneFinish = 'natural' // 'natural' | 'vivid' | 'crisp_doc'
    } = options;

    const requestedScale = parseInt(scale, 10) >= 4 ? 4 : 2;
    const mappedModel = MODEL_ALIASES[model] || model;
    const installedModels = getAvailableModels(bin.modelsDir);
    const activeModel = installedModels.includes(mappedModel)
      ? mappedModel
      : (installedModels.includes('realesrgan-x4plus') ? 'realesrgan-x4plus' : installedModels[0]);

    if (!activeModel) {
      throw new Error('No Real-ESRGAN model files (.param/.bin) found in models directory.');
    }

    const nativeScale = FIXED_4X_MODELS.has(activeModel) ? 4 : requestedScale;
    const originalSize = buffer.length;

    const tmpDir = path.join(os.tmpdir(), `optipixel-ai-${crypto.randomUUID()}`);
    await fs.promises.mkdir(tmpDir, { recursive: true });

    const inPng = path.join(tmpDir, 'input.png');
    const outPng = path.join(tmpDir, 'output.png');

    try {
      // Auto-orient EXIF and cap oversized inputs safely before 4x neural inference
      const meta = await sharp(buffer, { failOn: 'none' }).metadata();
      const swapped = meta.orientation >= 5 && meta.orientation <= 8;
      const origW = (swapped ? meta.height : meta.width) || 512;
      const origH = (swapped ? meta.width : meta.height) || 512;

      const maxInputEdge = 1800;
      let prepPipeline = sharp(buffer, { failOn: 'none' }).rotate();
      if (Math.max(origW, origH) > maxInputEdge) {
        prepPipeline = prepPipeline.resize({
          width: maxInputEdge,
          height: maxInputEdge,
          fit: 'inside',
          withoutEnlargement: true
        });
      }
      const prepInfo = await prepPipeline.png().toFile(inPng);

      // Run Real-ESRGAN (retry with smaller Vulkan tile size if Intel/low-VRAM GPU hits memory limit)
      try {
        await runRealEsrgan({
          exePath: bin.exePath,
          modelsDir: bin.modelsDir,
          inputPath: inPng,
          outputPath: outPng,
          modelName: activeModel,
          nativeScale,
          tileSize: 0
        });
      } catch (firstErr) {
        console.warn(`[AiEnhancer] Primary run failed (${firstErr.message}); retrying with 128px Vulkan tiles...`);
        await runRealEsrgan({
          exePath: bin.exePath,
          modelsDir: bin.modelsDir,
          inputPath: inPng,
          outputPath: outPng,
          modelName: activeModel,
          nativeScale,
          tileSize: 128
        });
      }

      // Read AI output buffer and apply exact scale target + optional tone polish
      const aiBuffer = await fs.promises.readFile(outPng);
      let post = sharp(aiBuffer, { failOn: 'none' });

      if (nativeScale > requestedScale) {
        const finalW = Math.round(prepInfo.width * requestedScale);
        const finalH = Math.round(prepInfo.height * requestedScale);
        post = post.resize({ width: finalW, height: finalH, fit: 'inside', kernel: 'lanczos3' });
      }

      if (toneFinish === 'vivid') {
        post = post.linear(1.06, -7).modulate({ saturation: 1.12, brightness: 1.02 });
      } else if (toneFinish === 'crisp_doc') {
        post = post.normalise().linear(1.14, -18).sharpen({ sigma: 1.0, m1: 0.2, m2: 2.4 });
      }

      const cleanFormat = format.toLowerCase().replace('jpg', 'jpeg');
      const q = Math.max(70, Math.min(100, parseInt(quality, 10) || 96));

      switch (cleanFormat) {
        case 'png':
          post = post.png({ compressionLevel: 6 });
          break;
        case 'jpeg':
          post = post.jpeg({ quality: q, mozjpeg: true, progressive: true });
          break;
        case 'avif':
          post = post.avif({ quality: q, effort: 4, chromaSubsampling: '4:4:4' });
          break;
        case 'webp':
        default:
          post = post.webp({ quality: q, effort: 4, lossless: q === 100 });
          break;
      }

      const { data, info } = await post.toBuffer({ resolveWithObject: true });
      const compressedSize = data.length;
      const percentageSaved = Math.max(0, ((originalSize - compressedSize) / originalSize) * 100);

      return {
        buffer: data,
        info,
        modelUsed: activeModel,
        scaleApplied: requestedScale,
        originalSize,
        compressedSize,
        percentageSaved: parseFloat(percentageSaved.toFixed(1)),
        mimeType: `image/${cleanFormat}`
      };
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
