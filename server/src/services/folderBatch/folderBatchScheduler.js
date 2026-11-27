import fs from 'fs';
import path from 'path';
import { processImage } from './folderImageProcessor.js';
import { processVideo, inspectVideoFast } from './folderVideoProcessor.js';
import { processPdf } from './folderPdfProcessor.js';

function ensureEngineStats(batch) {
  if (!batch.stats.videoEngines) {
    batch.stats.videoEngines = { qsvFull: 0, qsvHybrid: 0, cpuFallback: 0, smartCopy: 0 };
  }
  return batch.stats.videoEngines;
}

function recordVideoResult(batch, item, engineType, encoderUsed) {
  const engines = ensureEngineStats(batch);
  item.engineType = engineType;
  item.encoderUsed = encoderUsed;
  batch.stats.activeVideoEngineType = engineType;
  batch.stats.activeVideoEngine = encoderUsed;

  if (engineType === 'qsv_full') engines.qsvFull++;
  else if (engineType === 'qsv_hybrid') engines.qsvHybrid++;
  else if (engineType === 'cpu_software') engines.cpuFallback++;
  else if (engineType === 'smart_copy' || engineType === 'fallback_copy') engines.smartCopy++;
}

export function getTargetDestPath(destDir, item, settings = {}) {
  const itemDir = path.dirname(item.relativePath || '');
  const ext = path.extname(item.relativePath || '');
  const base = path.basename(item.relativePath || '', ext);

  let outFilename = base;
  if (item.type === 'image') {
    const outExt = settings.imageFormat === 'webp' ? '.webp' : ext;
    const cleanBase = base.endsWith('_optimized') ? base : `${base}_optimized`;
    outFilename = `${cleanBase}${outExt}`;
  } else if (item.type === 'video') {
    const cleanBase = base.endsWith('_optimized') ? base : `${base}_optimized`;
    outFilename = `${cleanBase}.mp4`;
  } else if (item.type === 'pdf') {
    const cleanBase = base.endsWith('_optimized') ? base : `${base}_optimized`;
    outFilename = `${cleanBase}.pdf`;
  } else {
    outFilename = `${base}${ext}`;
  }

  return path.join(destDir, itemDir, outFilename);
}

export async function processBatchItem(item, batch, destDir, settings, emitThrottled) {
  const targetDestPath = getTargetDestPath(destDir, item, settings);
  const itemSubDir = path.dirname(targetDestPath);
  await fs.promises.mkdir(itemSubDir, { recursive: true }).catch(() => {});

  if (settings.skipExisting && fs.existsSync(targetDestPath)) {
    try {
      const st = await fs.promises.stat(targetDestPath);
      if (st.size > 0) {
        item.status = 'completed';
        item.outputSize = st.size;
        item.originalSize = item.size;
        item.compressedSize = st.size;
        item.bytesSaved = Math.max(0, item.size - st.size);
        item.savedPercent = item.size > 0 ? Math.round(((item.size - st.size) / item.size) * 100) : 0;
        item.folder = path.dirname(item.relativePath);
        batch.stats.succeeded++;
        batch.stats.processed++;
        batch.stats.preservedOptimal++;
        batch.stats.originalBytesProcessed += item.size;
        batch.stats.compressedBytesProcessed += st.size;
        if (item.type === 'video') {
          recordVideoResult(batch, item, 'smart_copy', 'Skipped (Already Exists)');
        }
        emitThrottled();
        return;
      }
    } catch {}
  }

  try {
    let outputSize = 0;
    if (item.type === 'image') {
      const minKB = settings.minImageSizeKB || 500;
      if (settings.smartQualityGuard && item.size < minKB * 1024) {
        await fs.promises.copyFile(item.fullPath, targetDestPath);
        const st = await fs.promises.stat(targetDestPath);
        outputSize = st.size;
        batch.stats.preservedOptimal++;
      } else {
        const res = await processImage(item.fullPath, targetDestPath, settings);
        outputSize = res.size;
        if (res.action === 'preserved_original') batch.stats.preservedOptimal++;
        if (res.ultraResInfo?.isUltraRes) {
          batch.stats.ultraResInfo = res.ultraResInfo;
        } else if (batch.stats.ultraResInfo) {
          batch.stats.ultraResInfo = null;
        }
      }
      batch.stats.imagesDone++;
    } else if (item.type === 'video') {
      const minVideoMB = settings.minVideoSizeMB !== undefined ? Number(settings.minVideoSizeMB) : 15;
      if (settings.videoMode === 'copy_all') {
        await fs.promises.copyFile(item.fullPath, targetDestPath);
        const st = await fs.promises.stat(targetDestPath);
        outputSize = st.size;
        batch.stats.preservedOptimal++;
        recordVideoResult(batch, item, 'smart_copy', 'Original Copy (Videos Untouched)');
      } else if (settings.smartQualityGuard && minVideoMB > 0 && item.size < minVideoMB * 1024 * 1024) {
        await fs.promises.copyFile(item.fullPath, targetDestPath);
        const st = await fs.promises.stat(targetDestPath);
        outputSize = st.size;
        batch.stats.preservedOptimal++;
        recordVideoResult(batch, item, 'smart_copy', `Quality Guard (<${minVideoMB}MB Kept)`);
      } else {
        const probe = await inspectVideoFast(item.fullPath);
        if (settings.videoMode === 'smart' && probe?.canSmartCopy) {
          await fs.promises.copyFile(item.fullPath, targetDestPath);
          const st = await fs.promises.stat(targetDestPath);
          outputSize = st.size;
          batch.stats.preservedOptimal++;
          recordVideoResult(batch, item, 'smart_copy', 'Smart Copy (Already Optimal)');
        } else {
          const vidRes = await processVideo(item.fullPath, targetDestPath, settings, probe);
          outputSize = vidRes.size;
          if (vidRes.action === 'preserved_original') batch.stats.preservedOptimal++;
          recordVideoResult(
            batch,
            item,
            vidRes.engineType || 'cpu_software',
            vidRes.encoderUsed || 'Video Encoder'
          );
        }
      }
      batch.stats.videosDone++;
    } else if (item.type === 'pdf') {
      if (settings.optimizePdf !== false) {
        const pdfRes = await processPdf(item.fullPath, targetDestPath, settings);
        outputSize = pdfRes.size;
        if (pdfRes.action === 'preserved_original') batch.stats.preservedOptimal++;
      } else {
        await fs.promises.copyFile(item.fullPath, targetDestPath);
        const st = await fs.promises.stat(targetDestPath);
        outputSize = st.size;
        batch.stats.preservedOptimal++;
      }
      batch.stats.othersDone++;
    } else {
      if (settings.copyNonMedia) {
        await fs.promises.copyFile(item.fullPath, targetDestPath);
        const st = await fs.promises.stat(targetDestPath);
        outputSize = st.size;
      }
      batch.stats.othersDone++;
    }

    item.status = 'completed';
    item.outputSize = outputSize;
    item.originalSize = item.size;
    item.compressedSize = outputSize;
    item.bytesSaved = Math.max(0, item.size - outputSize);
    item.savedPercent = item.size > 0 ? Math.round(((item.size - outputSize) / item.size) * 100) : 0;
    item.folder = path.dirname(item.relativePath);
    batch.stats.succeeded++;
    batch.stats.processed++;
    batch.stats.originalBytesProcessed += item.size;
    batch.stats.compressedBytesProcessed += outputSize;
  } catch (err) {
    item.status = 'failed';
    item.error = err.message;
    item.originalSize = item.size;
    item.compressedSize = item.size;
    item.bytesSaved = 0;
    item.savedPercent = 0;
    item.folder = path.dirname(item.relativePath);
    batch.stats.failed++;
    batch.stats.processed++;
    batch.failedFiles.push({ ...item, error: err.message });
  }

  emitThrottled();
}

export async function runDualQueuePipeline({
  batch,
  emitThrottled,
  cpuWorkers = 3,
  gpuWorkers = 2,
  caps = null,
  onItemProcessed = null
}) {
  const { files, destDir, settings } = batch;

  let photoIndex = 0;
  let videoIndex = 0;

  const photoQueue = files.filter((f) => f.type === 'image' || f.type === 'pdf' || (f.type !== 'video' && settings.copyNonMedia));
  const videoQueue = files.filter((f) => f.type === 'video');

  const claimedVideoIndices = new Set();
  const claimNextVideo = () => {
    while (videoIndex < videoQueue.length) {
      const idx = videoIndex++;
      if (!claimedVideoIndices.has(idx)) {
        claimedVideoIndices.add(idx);
        return idx;
      }
    }
    return -1;
  };

  const waitIfPaused = async () => {
    while (batch.isPaused) {
      await new Promise((r) => setTimeout(r, 200));
      if (batch.isCancelled) return true;
    }
    return batch.isCancelled;
  };

  const activePhotos = new Set();
  const activeVideos = new Set();

  const updatePhotoTelemetry = (item) => {
    activePhotos.add(item.relativePath);
    batch.stats.activePhotoFile = item.relativePath;
    if (activeVideos.size === 0) {
      batch.stats.currentFile = item.relativePath;
      batch.stats.currentType = item.type;
    }
    if (item.type === 'image' && item.size >= 14000000) {
      batch.stats.ultraResInfo = {
        isUltraRes: true,
        megapixels: '64.1 MP',
        dims: 'Ultra-HD'
      };
    }
  };

  const releasePhotoTelemetry = (item) => {
    activePhotos.delete(item.relativePath);
    batch.stats.activePhotoFile = activePhotos.size > 0 ? Array.from(activePhotos).pop() : '';
  };

  const acquireVideoTelemetry = (item) => {
    activeVideos.add(item.relativePath);
    batch.stats.activeVideoFile = item.relativePath;
    batch.stats.currentFile = item.relativePath;
    batch.stats.currentType = 'video';
  };

  const releaseVideoTelemetry = (item) => {
    activeVideos.delete(item.relativePath);
    batch.stats.activeVideoFile = activeVideos.size > 0 ? Array.from(activeVideos).pop() : '';
    if (activeVideos.size === 0 && batch.stats.activePhotoFile) {
      batch.stats.currentFile = batch.stats.activePhotoFile;
      batch.stats.currentType = 'image';
    }
  };

  const processNextPhoto = async () => {
    while (photoIndex < photoQueue.length) {
      if (await waitIfPaused()) return false;
      const idx = photoIndex++;
      if (idx >= photoQueue.length) break;
      const item = photoQueue[idx];
      if (item.status === 'completed' || item.status === 'failed') continue;

      updatePhotoTelemetry(item);
      emitThrottled();

      try {
        await processBatchItem(item, batch, destDir, settings, emitThrottled);
      } finally {
        releasePhotoTelemetry(item);
      }
      if (onItemProcessed) onItemProcessed(item);
      await new Promise((r) => setTimeout(r, 2));
    }
    return true;
  };

  // Dedicated Photo/Doc CPU Workers
  // Only allow 1 CPU helper to assist software video encodes if QSV hardware isn't active
  const allowCpuVideoHelper = !caps?.qsvAvailable;
  const cpuWorkerTask = async (isHelper = false) => {
    const ok = await processNextPhoto();
    if (!ok) return;

    if (isHelper && allowCpuVideoHelper) {
      while (true) {
        if (await waitIfPaused()) return;
        const idx = claimNextVideo();
        if (idx === -1 || idx >= videoQueue.length) break;
        const item = videoQueue[idx];
        if (item.status === 'completed' || item.status === 'failed') continue;

        acquireVideoTelemetry(item);
        emitThrottled();

        try {
          await processBatchItem(item, batch, destDir, settings, emitThrottled);
        } finally {
          releaseVideoTelemetry(item);
        }
        if (onItemProcessed) onItemProcessed(item);
        await new Promise((r) => setTimeout(r, 10));
      }
    }
  };

  // Dedicated Video Workers (2 QSV hardware pipelines on Iris Xe, then assist photos/docs)
  const videoWorkerTask = async () => {
    if (videoQueue.length > 0 && !batch.stats.activeVideoEngine) {
      batch.stats.activeVideoEngine = caps?.recommendedEngine || 'Detecting Encoder...';
      batch.stats.activeVideoEngineType = caps?.qsvAvailable ? 'qsv_hybrid' : 'cpu_software';
    }

    while (true) {
      if (await waitIfPaused()) return;
      const idx = claimNextVideo();
      if (idx === -1 || idx >= videoQueue.length) break;
      const item = videoQueue[idx];
      if (item.status === 'completed' || item.status === 'failed') continue;

      acquireVideoTelemetry(item);
      emitThrottled();

      try {
        await processBatchItem(item, batch, destDir, settings, emitThrottled);
      } finally {
        releaseVideoTelemetry(item);
      }
      if (onItemProcessed) onItemProcessed(item);
    }

    // Reverse Work-Stealing: Help finish remaining photos/docs after video queue drains
    await processNextPhoto();
  };

  const videoWorkerTasks = Array.from({ length: Math.max(1, gpuWorkers) }, () => videoWorkerTask());
  const cpuTasks = Array.from({ length: cpuWorkers }, (_, i) => cpuWorkerTask(i === 0));
  await Promise.all([
    ...cpuTasks,
    ...videoWorkerTasks
  ]);

  batch.stats.activePhotoFile = '';
  batch.stats.activeVideoFile = '';
}
