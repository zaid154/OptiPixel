import { useState, useEffect, useRef } from 'react';

export const PHOTO_ENHANCE_PRESETS = {
  auto_hd: {
    label: 'Auto HD (2x)',
    desc: '2x upscale + crisp clarity & contrast',
    denoise: 'none',
    clahe: 'medium',
    sharpen: 'ultra',
    brightness: 1.04,
    contrast: 1.08,
    saturation: 1.14,
    autoLevels: false,
    upscaleScale: 2
  },
  portrait: {
    label: 'Portrait',
    desc: 'Natural faces & balanced sharpness',
    denoise: 'none',
    clahe: 'subtle',
    sharpen: 'medium',
    brightness: 1.05,
    contrast: 1.05,
    saturation: 1.08,
    autoLevels: false,
    upscaleScale: 2
  },
  night_fix: {
    label: 'Night Fix',
    desc: 'Denoise & shadow recovery',
    denoise: 'light',
    clahe: 'strong',
    sharpen: 'medium',
    brightness: 1.16,
    contrast: 1.12,
    saturation: 1.1,
    autoLevels: true,
    upscaleScale: 1
  },
  document_crisp: {
    label: 'Notes / Text',
    desc: '2x upscale & crisp text contrast',
    denoise: 'none',
    clahe: 'strong',
    sharpen: 'ultra',
    brightness: 1.06,
    contrast: 1.25,
    saturation: 0.95,
    autoLevels: true,
    upscaleScale: 2
  },
  vivid_hdr: {
    label: 'Vivid HDR',
    desc: 'Punchy outdoor dynamic range',
    denoise: 'none',
    clahe: 'medium',
    sharpen: 'medium',
    brightness: 1.04,
    contrast: 1.14,
    saturation: 1.26,
    autoLevels: false,
    upscaleScale: 1
  }
};

export const VIDEO_ENHANCE_PRESETS = {
  clarity_hd: {
    label: 'Clean HD',
    desc: 'Crisp detail & natural color',
    denoise: 'light',
    sharpen: 'medium',
    contrast: 1.06,
    brightness: 0.01,
    saturation: 1.1,
    gamma: 1.02,
    resolution: 'original'
  },
  whatsapp_rescue: {
    label: 'WhatsApp Fix',
    desc: 'Clean compression blur & upscale 1080p',
    denoise: 'medium',
    sharpen: 'ultra',
    contrast: 1.08,
    brightness: 0.02,
    saturation: 1.12,
    gamma: 1.05,
    resolution: '1080p'
  },
  night_boost: {
    label: 'Night Boost',
    desc: 'Heavy grain cleanup & shadow lift',
    denoise: 'strong',
    sharpen: 'light',
    contrast: 1.1,
    brightness: 0.06,
    saturation: 1.08,
    gamma: 1.16,
    resolution: 'original'
  },
  upscale_4k: {
    label: 'Crisp 2x / 4K',
    desc: 'Lanczos upscale + detail sharpen',
    denoise: 'light',
    sharpen: 'medium',
    contrast: 1.05,
    brightness: 0.01,
    saturation: 1.12,
    gamma: 1.02,
    resolution: '2x'
  }
};

export function useQualityEnhancer({ showToast }) {
  const [mediaKind, setMediaKind] = useState('photo'); // 'photo' | 'video'

  // Photo states
  const [photoEngine, setPhotoEngine] = useState('fast'); // 'fast' (Sharp) | 'ai' (Real-ESRGAN)
  const [aiStatus, setAiStatus] = useState({ available: false, loading: true, installing: false, models: [], installDir: '' });
  const [aiModel, setAiModel] = useState('realesrgan-x4plus');
  const [aiScale, setAiScale] = useState(4);
  const [aiToneFinish, setAiToneFinish] = useState('natural');

  const [photoFile, setPhotoFile] = useState(null);
  const [photoOrigUrl, setPhotoOrigUrl] = useState('');
  const [photoOutUrl, setPhotoOutUrl] = useState('');
  const [photoOutBlob, setPhotoOutBlob] = useState(null);
  const [photoOrigSize, setPhotoOrigSize] = useState(0);
  const [photoOutSize, setPhotoOutSize] = useState(0);
  const [photoOutDims, setPhotoOutDims] = useState(null);
  const [photoSessionId, setPhotoSessionId] = useState(null);
  const [photoProcessing, setPhotoProcessing] = useState(false);

  const [photoPreset, setPhotoPreset] = useState('auto_hd');
  const [photoDenoise, setPhotoDenoise] = useState(PHOTO_ENHANCE_PRESETS.auto_hd.denoise);
  const [photoClahe, setPhotoClahe] = useState(PHOTO_ENHANCE_PRESETS.auto_hd.clahe);
  const [photoSharpen, setPhotoSharpen] = useState(PHOTO_ENHANCE_PRESETS.auto_hd.sharpen);
  const [photoBrightness, setPhotoBrightness] = useState(PHOTO_ENHANCE_PRESETS.auto_hd.brightness);
  const [photoContrast, setPhotoContrast] = useState(PHOTO_ENHANCE_PRESETS.auto_hd.contrast);
  const [photoSaturation, setPhotoSaturation] = useState(PHOTO_ENHANCE_PRESETS.auto_hd.saturation);
  const [photoAutoLevels, setPhotoAutoLevels] = useState(PHOTO_ENHANCE_PRESETS.auto_hd.autoLevels);
  const [photoUpscaleScale, setPhotoUpscaleScale] = useState(PHOTO_ENHANCE_PRESETS.auto_hd.upscaleScale);
  const [photoFormat, setPhotoFormat] = useState('webp');
  const [photoQuality, setPhotoQuality] = useState(96);

  // Video states
  const [videoFile, setVideoFile] = useState(null);
  const [videoOrigUrl, setVideoOrigUrl] = useState('');
  const [videoOutUrl, setVideoOutUrl] = useState('');
  const [videoJobId, setVideoJobId] = useState(null);
  const [videoMetadata, setVideoMetadata] = useState(null);
  const [videoUploading, setVideoUploading] = useState(false);
  const [videoProcessing, setVideoProcessing] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoFps, setVideoFps] = useState(0);
  const [videoSpeed, setVideoSpeed] = useState('1x');
  const [videoTimeRemaining, setVideoTimeRemaining] = useState(0);
  const [videoResult, setVideoResult] = useState(null);
  const [videoEncoderUsed, setVideoEncoderUsed] = useState(null);
  const [videoTheaterMode, setVideoTheaterMode] = useState(false);

  const [videoPreset, setVideoPreset] = useState('clarity_hd');
  const [videoDenoise, setVideoDenoise] = useState(VIDEO_ENHANCE_PRESETS.clarity_hd.denoise);
  const [videoSharpen, setVideoSharpen] = useState(VIDEO_ENHANCE_PRESETS.clarity_hd.sharpen);
  const [videoContrast, setVideoContrast] = useState(VIDEO_ENHANCE_PRESETS.clarity_hd.contrast);
  const [videoBrightness, setVideoBrightness] = useState(VIDEO_ENHANCE_PRESETS.clarity_hd.brightness);
  const [videoSaturation, setVideoSaturation] = useState(VIDEO_ENHANCE_PRESETS.clarity_hd.saturation);
  const [videoGamma, setVideoGamma] = useState(VIDEO_ENHANCE_PRESETS.clarity_hd.gamma);
  const [videoResolution, setVideoResolution] = useState(VIDEO_ENHANCE_PRESETS.clarity_hd.resolution);
  const [videoCodec, setVideoCodec] = useState('libx264');
  const [videoCrf, setVideoCrf] = useState(18);

  const photoAbortRef = useRef(null);
  const photoDebounceRef = useRef(null);
  const videoEventSourceRef = useRef(null);
  const videoPollRef = useRef(null);

  const checkAiStatus = async (refresh = false) => {
    try {
      const res = await fetch(`/api/compress/ai-status${refresh ? '?refresh=true' : ''}`);
      const json = await res.json();
      setAiStatus((prev) => ({
        ...prev,
        loading: false,
        available: Boolean(json.available),
        models: json.models || [],
        installDir: json.installDir || '',
        downloadUrl: json.downloadUrl || ''
      }));
      if (json.available) {
        setPhotoEngine((cur) => (cur === 'fast' && !photoFile ? 'ai' : cur));
      }
    } catch {
      setAiStatus((prev) => ({ ...prev, loading: false, available: false }));
    }
  };

  useEffect(() => {
    checkAiStatus(false);
  }, []);

  const installAiEngine = async () => {
    setAiStatus((prev) => ({ ...prev, installing: true }));
    showToast?.('Downloading & installing Real-ESRGAN AI engine (~46 MB)...', 'info');
    try {
      const res = await fetch('/api/compress/ai-install', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.available) {
        throw new Error(json.details || json.error || 'AI install failed');
      }
      setAiStatus((prev) => ({
        ...prev,
        installing: false,
        available: true,
        models: json.models || []
      }));
      setPhotoEngine('ai');
      showToast?.('AI Neural Engine installed & enabled!', 'success');
    } catch (err) {
      setAiStatus((prev) => ({ ...prev, installing: false }));
      showToast?.(err.message || 'Could not install AI engine', 'error');
    }
  };

  const applyPhotoPreset = (key) => {
    const p = PHOTO_ENHANCE_PRESETS[key];
    if (!p) return;
    setPhotoPreset(key);
    setPhotoDenoise(p.denoise);
    setPhotoClahe(p.clahe);
    setPhotoSharpen(p.sharpen);
    setPhotoBrightness(p.brightness);
    setPhotoContrast(p.contrast);
    setPhotoSaturation(p.saturation);
    setPhotoAutoLevels(p.autoLevels);
    setPhotoUpscaleScale(p.upscaleScale);
  };

  const applyVideoPreset = (key) => {
    const p = VIDEO_ENHANCE_PRESETS[key];
    if (!p) return;
    setVideoPreset(key);
    setVideoDenoise(p.denoise);
    setVideoSharpen(p.sharpen);
    setVideoContrast(p.contrast);
    setVideoBrightness(p.brightness);
    setVideoSaturation(p.saturation);
    setVideoGamma(p.gamma);
    setVideoResolution(p.resolution);
  };

  const handleSelectPhoto = (file) => {
    if (!file) return;
    if (photoOrigUrl) URL.revokeObjectURL(photoOrigUrl);
    if (photoOutUrl) URL.revokeObjectURL(photoOutUrl);
    setMediaKind('photo');
    setPhotoFile(file);
    setPhotoOrigSize(file.size);
    setPhotoOrigUrl(URL.createObjectURL(file));
    setPhotoOutUrl('');
    setPhotoOutBlob(null);
    setPhotoOutSize(0);
    setPhotoOutDims(null);
    setPhotoSessionId(null);
  };

  const runPhotoEnhance = async (isDownload = false) => {
    if (!photoFile) return;
    if (photoEngine === 'ai' && !aiStatus.available) return;

    if (photoAbortRef.current) photoAbortRef.current.abort();
    photoAbortRef.current = new AbortController();

    setPhotoProcessing(true);
    try {
      const formData = new FormData();
      if (photoSessionId) {
        formData.append('sessionImageId', photoSessionId);
      } else {
        formData.append('image', photoFile);
      }
      formData.append('format', photoFormat);
      formData.append('quality', photoQuality);

      let endpoint = '/api/compress/single';
      if (photoEngine === 'ai') {
        endpoint = '/api/compress/ai-enhance';
        formData.append('model', aiModel);
        formData.append('scale', aiScale);
        formData.append('toneFinish', aiToneFinish);
      } else {
        formData.append('enhance', 'true');
        formData.append('denoise', photoDenoise);
        formData.append('clahe', photoClahe);
        formData.append('sharpen', photoSharpen);
        formData.append('brightness', photoBrightness);
        formData.append('contrast', photoContrast);
        formData.append('saturation', photoSaturation);
        formData.append('autoLevels', photoAutoLevels);
        formData.append('upscaleScale', photoUpscaleScale);
        formData.append('isDownload', isDownload);
      }

      let res = await fetch(endpoint, {
        method: 'POST',
        body: formData,
        signal: photoAbortRef.current.signal
      });

      if (res.status === 400 && photoSessionId) {
        setPhotoSessionId(null);
        formData.delete('sessionImageId');
        formData.append('image', photoFile);
        res = await fetch(endpoint, {
          method: 'POST',
          body: formData,
          signal: photoAbortRef.current.signal
        });
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Photo enhancement failed');
      }

      const outW = parseInt(res.headers.get('X-Image-Width') || '0', 10);
      const outH = parseInt(res.headers.get('X-Image-Height') || '0', 10);
      const outSize = parseInt(res.headers.get('X-Compressed-Size') || '0', 10);
      const nextSession = res.headers.get('X-Session-Image-Id');
      if (nextSession) setPhotoSessionId(nextSession);

      const blob = await res.blob();
      setPhotoOutBlob(blob);
      setPhotoOutSize(outSize || blob.size);
      if (outW && outH) setPhotoOutDims({ width: outW, height: outH });

      if (photoOutUrl) URL.revokeObjectURL(photoOutUrl);
      setPhotoOutUrl(URL.createObjectURL(blob));
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error('[Enhancer] Photo error:', err);
        showToast?.(err.message || 'Photo enhancement failed. Please retry.', 'error');
      }
    } finally {
      setPhotoProcessing(false);
    }
  };

  useEffect(() => {
    if (!photoFile || mediaKind !== 'photo') return;
    if (photoDebounceRef.current) clearTimeout(photoDebounceRef.current);
    const delay = photoEngine === 'ai' ? 200 : 350;
    photoDebounceRef.current = setTimeout(() => runPhotoEnhance(false), delay);
    return () => clearTimeout(photoDebounceRef.current);
  }, [
    photoFile, mediaKind, photoEngine, aiStatus.available, aiModel, aiScale, aiToneFinish,
    photoFormat, photoQuality, photoDenoise, photoClahe, photoSharpen,
    photoBrightness, photoContrast, photoSaturation, photoAutoLevels, photoUpscaleScale
  ]);

  const stopVideoStreams = () => {
    if (videoEventSourceRef.current) {
      videoEventSourceRef.current.close();
      videoEventSourceRef.current = null;
    }
    if (videoPollRef.current) {
      clearInterval(videoPollRef.current);
      videoPollRef.current = null;
    }
  };

  const handleSelectVideo = async (file) => {
    if (!file) return;
    stopVideoStreams();
    if (videoOrigUrl && videoOrigUrl.startsWith('blob:')) URL.revokeObjectURL(videoOrigUrl);

    setMediaKind('video');
    setVideoFile(file);
    setVideoOrigUrl(URL.createObjectURL(file));
    setVideoOutUrl('');
    setVideoResult(null);
    setVideoProgress(0);
    setVideoEncoderUsed(null);
    setVideoUploading(true);

    try {
      const formData = new FormData();
      formData.append('video', file);
      const res = await fetch('/api/video/upload', { method: 'POST', body: formData });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Video upload failed');
      }
      const data = await res.json();
      setVideoJobId(data.jobId);
      setVideoMetadata(data);
      setVideoOrigUrl(`/api/video/stream/${data.jobId}?type=original`);
      showToast?.('Video uploaded! Choose enhancement preset & click Enhance Video.', 'info');
    } catch (err) {
      console.error('[Enhancer] Video upload failed:', err);
      showToast?.(err.message || 'Video upload failed', 'error');
      setVideoFile(null);
    } finally {
      setVideoUploading(false);
    }
  };

  const startVideoEnhance = async (overrideJobId = null) => {
    const activeId = overrideJobId || videoJobId;
    if (!activeId) return;
    stopVideoStreams();

    setVideoProcessing(true);
    setVideoProgress(1);
    setVideoResult(null);
    setVideoEncoderUsed(null);

    try {
      const res = await fetch(`/api/video/compress/${activeId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'enhance',
          enhanceVideo: true,
          denoise: videoDenoise,
          sharpen: videoSharpen,
          contrast: videoContrast,
          brightness: videoBrightness,
          saturation: videoSaturation,
          gamma: videoGamma,
          resolution: videoResolution,
          codec: videoCodec,
          crf: videoCrf
        })
      });
      if (!res.ok) throw new Error('Failed to start video enhancement');

      const es = new EventSource(`/api/video/progress/${activeId}`);
      videoEventSourceRef.current = es;

      const handleDone = (data) => {
        stopVideoStreams();
        setVideoProcessing(false);
        setVideoResult(data.result);
        setVideoOutUrl(`/api/video/stream/${activeId}?type=compressed&t=${Date.now()}`);
        setVideoOrigUrl(`/api/video/stream/${activeId}?type=original`);
        showToast?.('Video enhancement complete!', 'success');
      };

      es.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          setVideoProgress(data.progress || 0);
          setVideoFps(data.fps || 0);
          setVideoSpeed(data.speed || '1x');
          setVideoTimeRemaining(data.timeRemainingSec || 0);
          if (data.encoderUsed) setVideoEncoderUsed(data.encoderUsed);

          if (data.status === 'completed') handleDone(data);
          else if (data.status === 'failed' || data.status === 'cancelled') {
            stopVideoStreams();
            setVideoProcessing(false);
            showToast?.(data.error || 'Video enhancement stopped.', 'error');
          }
        } catch {}
      };

      es.onerror = () => {
        es.close();
        videoEventSourceRef.current = null;
        videoPollRef.current = setInterval(async () => {
          try {
            const check = await fetch(`/api/video/status/${activeId}`).then((r) => r.json());
            setVideoProgress(check.progress || 0);
            if (check.encoderUsed) setVideoEncoderUsed(check.encoderUsed);
            if (check.status === 'completed') handleDone(check);
            else if (check.status === 'failed' || check.status === 'cancelled') {
              stopVideoStreams();
              setVideoProcessing(false);
              showToast?.(check.error || 'Video enhancement failed.', 'error');
            }
          } catch {
            stopVideoStreams();
            setVideoProcessing(false);
          }
        }, 1000);
      };
    } catch (err) {
      console.error(err);
      setVideoProcessing(false);
      showToast?.(err.message || 'Could not enhance video', 'error');
    }
  };

  const handleDownloadPhoto = () => {
    if (!photoOutBlob || !photoFile) return;
    const ext = photoFormat.toLowerCase().replace('jpeg', 'jpg');
    const baseName = photoFile.name.replace(/\.[^/.]+$/, '');
    const url = URL.createObjectURL(photoOutBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}_enhanced.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast?.('Enhanced photo downloaded!', 'success');
  };

  const handleDownloadVideo = () => {
    if (!videoJobId) return;
    const a = document.createElement('a');
    a.href = `/api/video/download/${videoJobId}`;
    a.download = `enhanced_${videoFile?.name || 'video.mp4'}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast?.('Enhanced video download started!', 'success');
  };

  const handleReset = () => {
    if (mediaKind === 'photo') {
      if (photoOrigUrl) URL.revokeObjectURL(photoOrigUrl);
      if (photoOutUrl) URL.revokeObjectURL(photoOutUrl);
      setPhotoFile(null);
      setPhotoOrigUrl('');
      setPhotoOutUrl('');
      setPhotoOutBlob(null);
      setPhotoOrigSize(0);
      setPhotoOutSize(0);
      setPhotoOutDims(null);
      setPhotoSessionId(null);
    } else {
      stopVideoStreams();
      if (videoOrigUrl && videoOrigUrl.startsWith('blob:')) URL.revokeObjectURL(videoOrigUrl);
      setVideoFile(null);
      setVideoOrigUrl('');
      setVideoOutUrl('');
      setVideoJobId(null);
      setVideoMetadata(null);
      setVideoResult(null);
      setVideoEncoderUsed(null);
      setVideoProgress(0);
      setVideoProcessing(false);
    }
  };

  useEffect(() => () => stopVideoStreams(), []);

  return {
    mediaKind, setMediaKind,
    // Photo (Fast Sharp + Real-ESRGAN AI)
    photoEngine, setPhotoEngine,
    aiStatus, checkAiStatus, installAiEngine,
    aiModel, setAiModel,
    aiScale, setAiScale,
    aiToneFinish, setAiToneFinish,
    runPhotoEnhance,
    photoFile, photoOrigUrl, photoOutUrl, photoOutBlob, photoOrigSize, photoOutSize, photoOutDims, photoProcessing,
    photoPreset, applyPhotoPreset, setPhotoPreset,
    photoDenoise, setPhotoDenoise,
    photoClahe, setPhotoClahe,
    photoSharpen, setPhotoSharpen,
    photoBrightness, setPhotoBrightness,
    photoContrast, setPhotoContrast,
    photoSaturation, setPhotoSaturation,
    photoAutoLevels, setPhotoAutoLevels,
    photoUpscaleScale, setPhotoUpscaleScale,
    photoFormat, setPhotoFormat,
    photoQuality, setPhotoQuality,
    handleSelectPhoto, handleDownloadPhoto,
    // Video
    videoFile, videoOrigUrl, videoOutUrl, videoJobId, videoMetadata,
    videoUploading, videoProcessing, videoProgress, videoFps, videoSpeed, videoTimeRemaining,
    videoResult, videoEncoderUsed, videoTheaterMode, setVideoTheaterMode,
    videoPreset, applyVideoPreset, setVideoPreset,
    videoDenoise, setVideoDenoise,
    videoSharpen, setVideoSharpen,
    videoContrast, setVideoContrast,
    videoBrightness, setVideoBrightness,
    videoSaturation, setVideoSaturation,
    videoGamma, setVideoGamma,
    videoResolution, setVideoResolution,
    videoCodec, setVideoCodec,
    videoCrf, setVideoCrf,
    handleSelectVideo, startVideoEnhance, handleDownloadVideo,
    handleReset
  };
}
