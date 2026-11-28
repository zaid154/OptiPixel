import React, { useRef, useState, useEffect } from 'react';
import {
  Sparkles, Upload, Image as ImageIcon, Film, Wand2, Cpu, ShieldCheck, Layers
} from 'lucide-react';
import { useQualityEnhancer } from '../hooks/useQualityEnhancer';
import ImageComparisonSlider from '../components/ImageComparisonSlider';
import VideoPlayerComparison from '../components/VideoPlayerComparison';
import EnhancerControlPanel from '../components/enhancer/EnhancerControlPanel';

const isVideoFile = (file) =>
  file?.type?.startsWith('video/') || /\.(mp4|mkv|mov|webm|avi|ts|3gp|flv|wmv|m4v)$/i.test(file?.name || '');

export default function QualityEnhancerPage({ showToast }) {
  const enhancer = useQualityEnhancer({ showToast });
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    const onPaste = (e) => {
      const file = e.clipboardData?.files?.[0];
      if (!file) return;
      if (isVideoFile(file)) enhancer.handleSelectVideo(file);
      else if (file.type.startsWith('image/')) enhancer.handleSelectPhoto(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const handlePickedFile = (file) => {
    if (!file) return;
    if (isVideoFile(file)) {
      enhancer.handleSelectVideo(file);
    } else if (file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|heic|avif|tif|tiff)$/i.test(file.name)) {
      enhancer.handleSelectPhoto(file);
    } else {
      showToast?.('Please drop a photo (JPG, PNG, WebP) or video (MP4, MOV, MKV).', 'warning');
    }
  };

  const hasPhoto = enhancer.mediaKind === 'photo' && !!enhancer.photoFile;
  const hasVideo = enhancer.mediaKind === 'video' && (!!enhancer.videoFile || !!enhancer.videoJobId);
  const hasActiveMedia = hasPhoto || hasVideo;

  const photoSavedPct = enhancer.photoOrigSize > 0 && enhancer.photoOutSize > 0 && enhancer.photoOutSize < enhancer.photoOrigSize
    ? parseFloat((((enhancer.photoOrigSize - enhancer.photoOutSize) / enhancer.photoOrigSize) * 100).toFixed(1))
    : 0;

  return (
    <div className="flex flex-col gap-5 animate-in fade-in duration-150">
      {/* Mode Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200/90 rounded-2xl px-4 py-3 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
            <Sparkles className="w-4.5 h-4.5" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-slate-900">Built-in Quality Enhancer Studio</h1>
            <p className="text-[11px] text-slate-500">
              Upgrade blurry photos, dark clips, WhatsApp compression & notes with Sharp + FFmpeg Lanczos
            </p>
          </div>
        </div>

        <div className="inline-flex items-center p-1 bg-slate-100 border border-slate-200 rounded-xl gap-1">
          <button
            type="button"
            onClick={() => enhancer.setMediaKind('photo')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              enhancer.mediaKind === 'photo'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Enhance Photo</span>
          </button>
          <button
            type="button"
            onClick={() => enhancer.setMediaKind('video')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              enhancer.mediaKind === 'video'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>Enhance Video</span>
          </button>
        </div>
      </div>

      {/* Hero Dropzone OR Active Comparison Workspace */}
      {!hasActiveMedia ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 items-stretch">
            {/* Left Info Card: Photo Features */}
            <div className="lg:col-span-1 bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                  <Wand2 className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-800">Photo Clarity Engine</h4>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Sharpen soft shots, boost hazy notes & upscale old memories up to 4x.
                  </p>
                </div>
              </div>
              <div className="space-y-2 pt-3 border-t border-slate-100 text-xs text-slate-600">
                <div className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                  <span><strong className="text-slate-800">2x / 4x Lanczos3:</strong> Sharp edge interpolation.</span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                  <span><strong className="text-slate-800">CLAHE + Denoise:</strong> Low-light & grain recovery.</span>
                </div>
              </div>
            </div>

            {/* Center DropZone */}
            <div
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer?.files?.length > 0) handlePickedFile(e.dataTransfer.files[0]);
              }}
              className={`lg:col-span-2 rounded-2xl border-2 border-dashed p-8 flex flex-col items-center justify-center text-center transition cursor-pointer min-h-[270px] ${
                isDragging
                  ? 'border-emerald-500 bg-emerald-50/70 shadow-md scale-[1.01]'
                  : 'border-slate-300 bg-white hover:border-emerald-400 hover:bg-emerald-50/20 shadow-xs'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept={enhancer.mediaKind === 'video' ? 'video/*' : 'image/*,video/*'}
                className="hidden"
                onChange={(e) => handlePickedFile(e.target.files?.[0])}
              />
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mb-4 shadow-2xs">
                <Upload className="w-7 h-7" />
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {enhancer.mediaKind === 'video' ? 'Drop a Video to Enhance Quality' : 'Drop Photo or Video to Enhance'}
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 max-w-md leading-relaxed">
                Supports JPG, PNG, WebP, HEIC & MP4, MOV, MKV. Zero cloud upload — processed locally on your PC.
              </p>
              <button
                type="button"
                className="mt-5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
              >
                Browse File
              </button>
            </div>

            {/* Right Info Card: Video Features */}
            <div className="lg:col-span-1 bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                  <Film className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-800">Video Detail Boost</h4>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    Clean noisy clips, un-blur WhatsApp videos, and upscale HD/4K with live split comparison.
                  </p>
                </div>
              </div>
              <div className="space-y-2 pt-3 border-t border-slate-100 text-xs text-slate-600">
                <div className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                  <span><strong className="text-slate-800">HQDN3D + Unsharp:</strong> Crisp edges without noise.</span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                  <span><strong className="text-slate-800">Intel QSV GPU:</strong> Fast high-CRF export.</span>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-2xs flex items-center gap-3">
              <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-600">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-slate-800">Interactive Before / After</div>
                <div className="text-[11px] text-slate-500">Split-slider zoom inspection for both photos & videos.</div>
              </div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-2xs flex items-center gap-3">
              <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-600">
                <Cpu className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-slate-800">Zero External Setup</div>
                <div className="text-[11px] text-slate-500">Powered directly by Sharp libvips & FFmpeg 9.1.</div>
              </div>
            </div>
            <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-2xs flex items-center gap-3">
              <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-600">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-slate-800">100% Offline & Private</div>
                <div className="text-[11px] text-slate-500">Original files stay safe while you tune presets.</div>
              </div>
            </div>
          </div>
        </div>
      ) : hasPhoto ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 min-w-0">
            <ImageComparisonSlider
              originalUrl={enhancer.photoOrigUrl}
              compressedUrl={enhancer.photoOutUrl || enhancer.photoOrigUrl}
              originalSize={enhancer.photoOrigSize}
              compressedSize={enhancer.photoOutSize || enhancer.photoOrigSize}
              percentageSaved={photoSavedPct}
              enhance={true}
              upscale2x={enhancer.photoEngine === 'ai' || enhancer.photoUpscaleScale > 1}
            />
          </div>
          <div className="lg:col-span-1 min-w-0">
            <EnhancerControlPanel enhancer={enhancer} />
          </div>
        </div>
      ) : (
        <div className={`grid gap-6 items-start ${enhancer.videoTheaterMode ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-3'}`}>
          <div className={enhancer.videoTheaterMode ? 'col-span-1 min-w-0' : 'lg:col-span-2 min-w-0'}>
            <VideoPlayerComparison
              originalUrl={enhancer.videoOrigUrl}
              compressedUrl={enhancer.videoOutUrl}
              originalSizeMB={enhancer.videoMetadata?.sizeMB || (enhancer.videoFile?.size ? (enhancer.videoFile.size / (1024 * 1024)).toFixed(2) : 0)}
              compressedSizeMB={enhancer.videoResult?.compressedSizeMB || 0}
              percentageSaved={enhancer.videoResult?.percentageSaved || 0}
              isProcessing={enhancer.videoProcessing}
              progress={enhancer.videoProgress}
              fps={enhancer.videoFps}
              speed={enhancer.videoSpeed}
              timeRemainingSec={enhancer.videoTimeRemaining}
              metadata={enhancer.videoMetadata}
              thumbnailUrl={enhancer.videoMetadata?.thumbnailUrl}
              onStartCompress={() => enhancer.startVideoEnhance()}
              isTheaterMode={enhancer.videoTheaterMode}
              onToggleTheater={() => enhancer.setVideoTheaterMode(!enhancer.videoTheaterMode)}
            />
          </div>
          <div className={enhancer.videoTheaterMode ? 'col-span-1 max-w-2xl mx-auto w-full' : 'lg:col-span-1'}>
            <EnhancerControlPanel enhancer={enhancer} />
          </div>
        </div>
      )}
    </div>
  );
}
