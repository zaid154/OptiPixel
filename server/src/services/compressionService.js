import sharp from 'sharp';
import archiver from 'archiver';

const IMAGE_ENHANCE_PRESETS = {
  auto_hd: { denoise: 'light', clahe: 'subtle', brightness: 1.03, contrast: 1.07, saturation: 1.12, sharpen: 'medium' },
  portrait: { denoise: 'light', clahe: 'subtle', brightness: 1.05, contrast: 1.04, saturation: 1.07, sharpen: 'light' },
  night_fix: { denoise: 'medium', clahe: 'strong', brightness: 1.15, contrast: 1.1, saturation: 1.08, autoLevels: true, sharpen: 'medium' },
  document_crisp: { denoise: 'light', clahe: 'strong', brightness: 1.06, contrast: 1.24, saturation: 0.95, autoLevels: true, sharpen: 'ultra' },
  vivid_hdr: { denoise: 'none', clahe: 'medium', brightness: 1.03, contrast: 1.12, saturation: 1.24, sharpen: 'medium' }
};

const SHARPEN_PROFILES = {
  light: { sigma: 0.65, m1: 0.04, m2: 1.1, x1: 2.5, y2: 1.5, y3: 10.0 },
  medium: { sigma: 0.75, m1: 0.06, m2: 1.35, x1: 2.0, y2: 2.0, y3: 14.0 },
  ultra: { sigma: 0.9, m1: 0.09, m2: 1.65, x1: 1.8, y2: 2.0, y3: 18.0 }
};

const CLAHE_SLOPES = { subtle: 2, medium: 4, strong: 6 };
const DENOISE_MEDIAN = { light: 3, medium: 3, strong: 5 };
const MAX_ENHANCE_DIM = 7680;

async function applyImageEnhancement(pipeline, buffer, options) {
  const preset = options.preset ? (IMAGE_ENHANCE_PRESETS[options.preset] || {}) : {};
  const denoise = options.denoise ?? preset.denoise ?? false;
  const sharpen = options.sharpen && options.sharpen !== 'none' ? options.sharpen : (preset.sharpen || 'none');
  const clahe = options.clahe ?? preset.clahe ?? 'none';
  const hdrContrast = Boolean(options.hdrContrast);
  const vibrance = Boolean(options.vibrance);
  const autoLevels = options.autoLevels ?? preset.autoLevels ?? false;

  const scaleRaw = parseInt(options.upscaleScale, 10) || (options.upscale2x ? 2 : 1);
  const upscaleScale = scaleRaw >= 4 ? 4 : (scaleRaw === 2 ? 2 : 1);

  const brightness = options.brightness !== undefined ? parseFloat(options.brightness) : (preset.brightness ?? 1);
  const contrast = options.contrast !== undefined ? parseFloat(options.contrast) : (preset.contrast ?? (hdrContrast ? 1.04 : 1));
  const saturation = options.saturation !== undefined ? parseFloat(options.saturation) : (preset.saturation ?? (vibrance ? 1.08 : 1));

  // 1. Denoise before upscaling/sharpening so grain isn't amplified
  const denoiseKey = denoise === true ? 'light' : denoise;
  if (denoiseKey && denoiseKey !== 'none' && DENOISE_MEDIAN[denoiseKey]) {
    pipeline = pipeline.median(DENOISE_MEDIAN[denoiseKey]);
  }

  // Compute EXIF-rotated source dimensions once so upscaling & CLAHE preserve orientation
  const meta = await sharp(buffer).metadata();
  const isSwapped = meta.orientation >= 5 && meta.orientation <= 8;
  const origW = (isSwapped ? meta.height : meta.width) || 0;
  const origH = (isSwapped ? meta.width : meta.height) || 0;

  // 2. Orientation-safe 2x/4x Lanczos3 upscaling (capped at 7680px to avoid OOM)
  let targetW = origW;
  let targetH = origH;
  if (upscaleScale > 1 && origW && origH) {
    const capScale = Math.min(upscaleScale, MAX_ENHANCE_DIM / Math.max(origW, origH));
    if (capScale > 1.05) {
      targetW = Math.round(origW * capScale);
      targetH = Math.round(origH * capScale);
      pipeline = pipeline.resize({ width: targetW, height: targetH, fit: 'inside', kernel: 'lanczos3' });
    }
  } else if (options.maxWidth || options.maxHeight) {
    pipeline = pipeline.resize({
      width: options.maxWidth ? parseInt(options.maxWidth, 10) : undefined,
      height: options.maxHeight ? parseInt(options.maxHeight, 10) : undefined,
      fit: options.fit || 'inside',
      withoutEnlargement: true
    });
  }

  // 3. Adaptive local contrast (CLAHE) for hazy / night / document images
  if (clahe && clahe !== 'none' && CLAHE_SLOPES[clahe] && targetW >= 16 && targetH >= 16) {
    const tileW = Math.max(2, Math.min(64, Math.floor(targetW / 6), targetW - 1));
    const tileH = Math.max(2, Math.min(64, Math.floor(targetH / 6), targetH - 1));
    pipeline = pipeline.clahe({ width: tileW, height: tileH, maxSlope: CLAHE_SLOPES[clahe] });
  }

  // 4. Midpoint-centered contrast + brightness/vibrance modulation
  const safeBrightness = Math.max(0.75, Math.min(1.45, isNaN(brightness) ? 1 : brightness));
  const safeSat = Math.max(0.7, Math.min(1.6, isNaN(saturation) ? 1 : saturation));
  const safeContrast = Math.max(0.85, Math.min(1.45, isNaN(contrast) ? 1 : contrast));

  if (Math.abs(safeContrast - 1) > 0.005) {
    pipeline = pipeline.linear(safeContrast, -(128 * (safeContrast - 1)));
  }

  if (autoLevels) {
    pipeline = pipeline.normalise();
  }

  const boostBright = hdrContrast && Math.abs(safeBrightness - 1) < 0.005 ? 1.02 : safeBrightness;
  const boostSat = vibrance && Math.abs(safeSat - 1) < 0.005 ? 1.08 : safeSat;
  if (Math.abs(boostBright - 1) > 0.005 || Math.abs(boostSat - 1) > 0.005) {
    pipeline = pipeline.modulate({ brightness: boostBright, saturation: boostSat });
  }

  // 5. Micro-sharpening with edge threshold
  if (sharpen && sharpen !== 'none' && SHARPEN_PROFILES[sharpen]) {
    pipeline = pipeline.sharpen(SHARPEN_PROFILES[sharpen]);
  }

  return pipeline;
}

export class CompressionService {
  /**
   * Compresses or enhances an image buffer with specified options.
   */
  static async compress(buffer, options = {}) {
    const {
      format = 'webp',
      quality = 88,
      maxWidth = null,
      maxHeight = null,
      fit = 'inside',
      enhance = false
    } = options;

    const originalSize = buffer.length;
    let pipeline = sharp(buffer, { failOn: 'none' }).rotate();

    if (enhance) {
      pipeline = await applyImageEnhancement(pipeline, buffer, options);
    } else if (maxWidth || maxHeight) {
      pipeline = pipeline.resize({
        width: maxWidth ? parseInt(maxWidth, 10) : undefined,
        height: maxHeight ? parseInt(maxHeight, 10) : undefined,
        fit,
        withoutEnlargement: true
      });
    }

    const cleanFormat = format.toLowerCase().replace('jpg', 'jpeg');
    const q = Math.max(1, Math.min(100, parseInt(quality, 10) || 85));
    const compEffort = options.isDownload ? 6 : 4;

    switch (cleanFormat) {
      case 'webp':
        pipeline = pipeline.webp({
          quality: q,
          effort: compEffort,
          smartSubsample: q < 85,
          lossless: q === 100
        });
        break;
      case 'jpeg':
        pipeline = pipeline.jpeg({
          quality: q,
          mozjpeg: true,
          progressive: true,
          trellisQuantisation: true,
          overshootDeringing: true,
          optimizeScans: true,
          quantisationTable: 3
        });
        break;
      case 'png':
        pipeline = pipeline.png({
          quality: Math.max(70, q),
          compressionLevel: compEffort === 6 ? 9 : 6,
          palette: q < 95
        });
        break;
      case 'avif':
        pipeline = pipeline.avif({
          quality: q,
          effort: compEffort,
          chromaSubsampling: q >= 80 ? '4:4:4' : '4:2:0'
        });
        break;
      default:
        pipeline = pipeline.webp({ quality: q, effort: compEffort, smartSubsample: false });
        break;
    }

    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    const compressedSize = data.length;
    const percentageSaved = Math.max(0, ((originalSize - compressedSize) / originalSize) * 100);

    return {
      buffer: data,
      info,
      originalSize,
      compressedSize,
      percentageSaved: parseFloat(percentageSaved.toFixed(1)),
      mimeType: `image/${cleanFormat}`
    };
  }

  /**
   * Binary search for maximum quality that remains under targetSizeKB.
   */
  static async compressToTarget(buffer, targetSizeKB, format = 'webp') {
    const targetSizeBytes = targetSizeKB * 1024;
    let low = 10;
    let high = 95;
    let bestResult = null;

    for (let pass = 0; pass < 5; pass++) {
      const midQuality = Math.floor((low + high) / 2);
      const result = await this.compress(buffer, { format, quality: midQuality });

      if (result.compressedSize <= targetSizeBytes) {
        bestResult = result;
        low = midQuality + 1;
      } else {
        high = midQuality - 1;
      }
    }

    if (!bestResult || bestResult.compressedSize > targetSizeBytes) {
      const meta = await sharp(buffer).metadata();
      let scale = 0.8;
      for (let rPass = 0; rPass < 3; rPass++) {
        const result = await this.compress(buffer, {
          format,
          quality: 60,
          maxWidth: Math.floor(meta.width * scale),
          maxHeight: Math.floor(meta.height * scale)
        });
        if (result.compressedSize <= targetSizeBytes) {
          bestResult = result;
          break;
        }
        scale -= 0.2;
      }
      if (!bestResult) {
        bestResult = await this.compress(buffer, { format, quality: 30 });
      }
    }

    return bestResult;
  }
}
