import React from 'react';
import {
  Sparkles, Download, RotateCcw, Sliders, Loader2, Cpu, Wand2, Play
} from 'lucide-react';
import { PHOTO_ENHANCE_PRESETS, VIDEO_ENHANCE_PRESETS } from '../../hooks/useQualityEnhancer';

function formatBytes(bytes) {
  if (!bytes || isNaN(bytes)) return '0 B';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function SegmentedGroup({ label, value, options, onChange }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
        <span>{label}</span>
        <span className="font-mono text-[10px] uppercase font-bold text-emerald-700">{value}</span>
      </div>
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map((opt) => {
          const val = typeof opt === 'object' ? opt.value : opt;
          const lbl = typeof opt === 'object' ? opt.label : opt;
          const active = value === val;
          return (
            <button
              key={val}
              type="button"
              onClick={() => onChange(val)}
              className={`py-1 px-1 text-[10px] font-bold uppercase rounded-lg border transition cursor-pointer ${
                active
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-900 shadow-2xs'
                  : 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              }`}
            >
              {lbl}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RangeSlider({ label, value, min, max, step, displayValue, onChange }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
        <span>{label}</span>
        <span className="font-mono text-[10.5px] font-bold text-slate-800">{displayValue}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full accent-emerald-600 cursor-pointer h-1.5 rounded-lg bg-slate-200"
      />
    </div>
  );
}

export default function EnhancerControlPanel({ enhancer }) {
  const isPhoto = enhancer.mediaKind === 'photo';
  const presets = isPhoto ? PHOTO_ENHANCE_PRESETS : VIDEO_ENHANCE_PRESETS;
  const activePreset = isPhoto ? enhancer.photoPreset : enhancer.videoPreset;

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl p-4 flex flex-col gap-4 shadow-xs select-none">
      {/* Header */}
      <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
            <Wand2 className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-slate-900">
              {isPhoto ? 'Photo Quality Enhancer' : 'Video Quality Enhancer'}
            </h3>
            <p className="text-[10px] text-slate-500">
              {isPhoto
                ? (enhancer.photoEngine === 'ai' ? 'Real-ESRGAN Neural Super-Resolution' : 'Sharp Lanczos3 + CLAHE + Clarity')
                : 'FFmpeg Lanczos + HQDN3D + QSV'}
            </p>
          </div>
        </div>
        {(!isPhoto || enhancer.photoEngine === 'fast') && (
          <button
            type="button"
            onClick={() => isPhoto ? enhancer.applyPhotoPreset(enhancer.photoPreset === 'custom' ? 'auto_hd' : enhancer.photoPreset) : enhancer.applyVideoPreset(enhancer.videoPreset === 'custom' ? 'clarity_hd' : enhancer.videoPreset)}
            className="text-[10px] font-bold text-slate-500 hover:text-emerald-700 px-2 py-1 rounded-lg hover:bg-slate-100 transition cursor-pointer"
            title="Reset sliders to selected preset"
          >
            Reset Tuning
          </button>
        )}
      </div>

      {/* Photo Engine Selector: AI Neural HD (Real-ESRGAN) vs Fast Filters (Sharp) */}
      {isPhoto && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl">
            <button
              type="button"
              onClick={() => enhancer.setPhotoEngine('ai')}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1 ${
                enhancer.photoEngine === 'ai'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Neural HD</span>
            </button>
            <button
              type="button"
              onClick={() => enhancer.setPhotoEngine('fast')}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1 ${
                enhancer.photoEngine === 'fast'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Fast Sharp</span>
            </button>
          </div>

          {!enhancer.aiStatus.available && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold text-amber-950">
                    {enhancer.photoEngine === 'ai' ? 'AI Neural Engine Setup Required' : 'Want Real Remini-Style AI Restoration?'}
                  </div>
                  <div className="text-[10px] text-amber-800 leading-relaxed mt-0.5">
                    Low-res blurry photos need Real-ESRGAN (~46 MB offline GPU binary) to rebuild pixels cleanly.
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={enhancer.aiStatus.installing}
                  onClick={enhancer.installAiEngine}
                  className="flex-1 py-1.5 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-[11px] font-bold transition cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs"
                >
                  {enhancer.aiStatus.installing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Downloading AI (~46 MB)...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span>1-Click Download & Enable AI</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => enhancer.checkAiStatus(true)}
                  className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 text-[10px] font-bold cursor-pointer"
                  title="Recheck if already placed in server/bin/realesrgan"
                >
                  Recheck
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {isPhoto && enhancer.photoEngine === 'ai' ? (
        <div className="space-y-3 p-3 rounded-xl bg-emerald-50/40 border border-emerald-200/80">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
              <span>AI Model (Real-ESRGAN)</span>
              <span className="font-mono text-[10px] text-emerald-700">
                {enhancer.aiStatus.available ? 'READY' : 'NOT INSTALLED'}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {[
                { id: 'realesrgan-x4plus', title: 'Photo & Blur Rescue (x4plus)', desc: 'Removes JPEG blocking & restores textures' },
                { id: 'realesr-animevideov3', title: 'Fast Crisp Neural (v3)', desc: '2x-3x faster lightweight HD upscaler' },
                { id: 'realesrgan-x4plus-anime', title: 'Illustration / Anime', desc: 'Clean sharp lines & flat artwork' }
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => enhancer.setAiModel(m.id)}
                  className={`text-left p-2 rounded-xl border transition cursor-pointer ${
                    enhancer.aiModel === m.id
                      ? 'border-emerald-500 bg-white text-emerald-950 shadow-2xs'
                      : 'border-slate-200 bg-white/60 hover:bg-white text-slate-700'
                  }`}
                >
                  <div className="text-[11px] font-bold">{m.title}</div>
                  <div className="text-[9.5px] text-slate-500">{m.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <SegmentedGroup
            label="AI Output Upscale"
            value={`${enhancer.aiScale}x`}
            options={[
              { value: '2x', label: '2x HD' },
              { value: '4x', label: '4x Ultra-HD' }
            ]}
            onChange={(v) => enhancer.setAiScale(parseInt(v, 10))}
          />

          <SegmentedGroup
            label="Post-AI Tone Polish"
            value={enhancer.aiToneFinish}
            options={[
              { value: 'natural', label: 'Natural' },
              { value: 'vivid', label: 'Vivid' },
              { value: 'crisp_doc', label: 'Text Crisp' }
            ]}
            onChange={enhancer.setAiToneFinish}
          />
        </div>
      ) : (
        <>
          {/* 1-Click Presets */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-700">
              <span className="flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                Enhancement Presets
              </span>
              {activePreset === 'custom' && (
                <span className="text-[10px] font-mono text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                  CUSTOM
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {Object.entries(presets).map(([key, item]) => {
                const active = activePreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => (isPhoto ? enhancer.applyPhotoPreset(key) : enhancer.applyVideoPreset(key))}
                    className={`text-left p-2 rounded-xl border transition cursor-pointer ${
                      active
                        ? 'border-emerald-500 bg-emerald-50/70 text-emerald-950 shadow-2xs'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <div className="text-[11px] font-bold truncate">{item.label}</div>
                    <div className="text-[9.5px] text-slate-500 truncate mt-0.5">{item.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Core Clarity Controls */}
          <div className="space-y-3 p-3 rounded-xl bg-slate-50/80 border border-slate-200/80">
            {isPhoto ? (
              <>
                <SegmentedGroup
                  label="HD Upscale (Lanczos3)"
                  value={`${enhancer.photoUpscaleScale}x`}
                  options={[
                    { value: '1x', label: '1x Orig' },
                    { value: '2x', label: '2x HD' },
                    { value: '4x', label: '4x Ultra' }
                  ]}
                  onChange={(v) => {
                    enhancer.setPhotoPreset('custom');
                    enhancer.setPhotoUpscaleScale(parseInt(v, 10));
                  }}
                />

                <SegmentedGroup
                  label="Noise Cleanup (Denoise)"
                  value={enhancer.photoDenoise}
                  options={['none', 'light', 'medium', 'strong']}
                  onChange={(v) => { enhancer.setPhotoPreset('custom'); enhancer.setPhotoDenoise(v); }}
                />

                <SegmentedGroup
                  label="Detail Micro-Sharpen"
                  value={enhancer.photoSharpen}
                  options={['none', 'light', 'medium', 'ultra']}
                  onChange={(v) => { enhancer.setPhotoPreset('custom'); enhancer.setPhotoSharpen(v); }}
                />

                <SegmentedGroup
                  label="Adaptive Contrast (CLAHE)"
                  value={enhancer.photoClahe}
                  options={['none', 'subtle', 'medium', 'strong']}
                  onChange={(v) => { enhancer.setPhotoPreset('custom'); enhancer.setPhotoClahe(v); }}
                />

                <button
                  type="button"
                  onClick={() => { enhancer.setPhotoPreset('custom'); enhancer.setPhotoAutoLevels(!enhancer.photoAutoLevels); }}
                  className={`w-full py-1.5 px-3 rounded-lg border text-[11px] font-bold transition flex items-center justify-between cursor-pointer ${
                    enhancer.photoAutoLevels
                      ? 'border-emerald-500 bg-white text-emerald-900 shadow-2xs'
                      : 'border-slate-200 bg-white/70 text-slate-600 hover:bg-white'
                  }`}
                >
                  <span>Auto Dynamic Levels (Histogram Stretch)</span>
                  <span className={`font-mono text-[10px] ${enhancer.photoAutoLevels ? 'text-emerald-700' : 'text-slate-400'}`}>
                    {enhancer.photoAutoLevels ? 'ON' : 'OFF'}
                  </span>
                </button>
              </>
            ) : (
              <>
                <SegmentedGroup
                  label="Resolution Upscale"
                  value={enhancer.videoResolution}
                  options={[
                    { value: 'original', label: 'Orig' },
                    { value: '1080p', label: '1080p' },
                    { value: '2x', label: '2x HD' },
                    { value: '4k', label: '4K' }
                  ]}
                  onChange={(v) => { enhancer.setVideoPreset('custom'); enhancer.setVideoResolution(v); }}
                />

                <SegmentedGroup
                  label="Grain & Compression Denoise"
                  value={enhancer.videoDenoise}
                  options={['none', 'light', 'medium', 'strong']}
                  onChange={(v) => { enhancer.setVideoPreset('custom'); enhancer.setVideoDenoise(v); }}
                />

                <SegmentedGroup
                  label="Crisp Detail Sharpening"
                  value={enhancer.videoSharpen}
                  options={['none', 'light', 'medium', 'ultra']}
                  onChange={(v) => { enhancer.setVideoPreset('custom'); enhancer.setVideoSharpen(v); }}
                />
              </>
            )}
          </div>

          {/* Tone Sliders */}
          <div className="space-y-2.5 p-3 rounded-xl bg-slate-50/70 border border-slate-200/80">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
              <Sliders className="w-3.5 h-3.5 text-emerald-600" />
              <span>Color & Exposure Fine-Tuning</span>
            </div>

            {isPhoto ? (
              <>
                <RangeSlider
                  label="Contrast"
                  value={enhancer.photoContrast}
                  min={0.85} max={1.4} step={0.01}
                  displayValue={`${Math.round((enhancer.photoContrast - 1) * 100) >= 0 ? '+' : ''}${Math.round((enhancer.photoContrast - 1) * 100)}%`}
                  onChange={(v) => { enhancer.setPhotoPreset('custom'); enhancer.setPhotoContrast(v); }}
                />
                <RangeSlider
                  label="Brightness"
                  value={enhancer.photoBrightness}
                  min={0.8} max={1.35} step={0.01}
                  displayValue={`${Math.round((enhancer.photoBrightness - 1) * 100) >= 0 ? '+' : ''}${Math.round((enhancer.photoBrightness - 1) * 100)}%`}
                  onChange={(v) => { enhancer.setPhotoPreset('custom'); enhancer.setPhotoBrightness(v); }}
                />
                <RangeSlider
                  label="Vibrance / Saturation"
                  value={enhancer.photoSaturation}
                  min={0.75} max={1.5} step={0.01}
                  displayValue={`${Math.round((enhancer.photoSaturation - 1) * 100) >= 0 ? '+' : ''}${Math.round((enhancer.photoSaturation - 1) * 100)}%`}
                  onChange={(v) => { enhancer.setPhotoPreset('custom'); enhancer.setPhotoSaturation(v); }}
                />
              </>
            ) : (
              <>
                <RangeSlider
                  label="Contrast"
                  value={enhancer.videoContrast}
                  min={0.85} max={1.4} step={0.01}
                  displayValue={enhancer.videoContrast.toFixed(2)}
                  onChange={(v) => { enhancer.setVideoPreset('custom'); enhancer.setVideoContrast(v); }}
                />
                <RangeSlider
                  label="Brightness"
                  value={enhancer.videoBrightness}
                  min={-0.2} max={0.2} step={0.01}
                  displayValue={`${enhancer.videoBrightness >= 0 ? '+' : ''}${enhancer.videoBrightness.toFixed(2)}`}
                  onChange={(v) => { enhancer.setVideoPreset('custom'); enhancer.setVideoBrightness(v); }}
                />
                <RangeSlider
                  label="Vibrance / Saturation"
                  value={enhancer.videoSaturation}
                  min={0.6} max={1.6} step={0.02}
                  displayValue={enhancer.videoSaturation.toFixed(2)}
                  onChange={(v) => { enhancer.setVideoPreset('custom'); enhancer.setVideoSaturation(v); }}
                />
                <RangeSlider
                  label="Shadow Recovery (Gamma)"
                  value={enhancer.videoGamma}
                  min={0.85} max={1.45} step={0.01}
                  displayValue={enhancer.videoGamma.toFixed(2)}
                  onChange={(v) => { enhancer.setVideoPreset('custom'); enhancer.setVideoGamma(v); }}
                />
              </>
            )}
          </div>
        </>
      )}

      {/* Output Encoding Options */}
      <div className="space-y-2.5 pt-1 border-t border-slate-100">
        {isPhoto ? (
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[10.5px] font-bold text-slate-600 uppercase">Format</label>
              <select
                value={enhancer.photoFormat}
                onChange={(e) => enhancer.setPhotoFormat(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-semibold text-slate-800 focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                <option value="webp">WebP (Crisp)</option>
                <option value="jpeg">JPG (Universal)</option>
                <option value="png">PNG (Lossless)</option>
                <option value="avif">AVIF (Next-Gen)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10.5px] font-bold text-slate-600 uppercase">
                Fidelity ({enhancer.photoQuality}%)
              </label>
              <input
                type="range"
                min={75} max={100} step={1}
                value={enhancer.photoQuality}
                onChange={(e) => enhancer.setPhotoQuality(parseInt(e.target.value, 10))}
                className="w-full accent-emerald-600 cursor-pointer mt-2"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[10.5px] font-bold text-slate-600 uppercase">Video Codec</label>
              <select
                value={enhancer.videoCodec}
                onChange={(e) => enhancer.setVideoCodec(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-semibold text-slate-800 focus:outline-none focus:border-emerald-500 cursor-pointer"
              >
                <option value="libx264">H.264 / QSV</option>
                <option value="libx265">HEVC / H.265 QSV</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10.5px] font-bold text-slate-600 uppercase">
                Quality CRF ({enhancer.videoCrf})
              </label>
              <input
                type="range"
                min={15} max={24} step={1}
                value={enhancer.videoCrf}
                onChange={(e) => enhancer.setVideoCrf(parseInt(e.target.value, 10))}
                className="w-full accent-emerald-600 cursor-pointer mt-2"
              />
            </div>
          </div>
        )}
      </div>

      {/* Stats Summary + Actions */}
      {isPhoto ? (
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          {enhancer.photoOutDims && (
            <div className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200 font-mono">
              <span className="text-emerald-900 font-bold">
                {enhancer.photoOutDims.width} × {enhancer.photoOutDims.height} px
              </span>
              <span className="text-slate-600 font-semibold">
                {formatBytes(enhancer.photoOrigSize)} → <strong className="text-emerald-800">{formatBytes(enhancer.photoOutSize)}</strong>
              </span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!enhancer.photoOutBlob || enhancer.photoProcessing}
              onClick={enhancer.handleDownloadPhoto}
              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer flex items-center justify-center gap-2 shadow-xs"
            >
              {enhancer.photoProcessing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Enhancing Photo...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Download Enhanced Photo</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={enhancer.handleReset}
              className="p-2.5 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-600 transition cursor-pointer"
              title="Choose another photo"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          {enhancer.videoEncoderUsed && (
            <div className="flex items-center justify-between text-[11px] px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono">
              <span className="flex items-center gap-1.5 text-slate-600">
                <Cpu className="w-3.5 h-3.5 text-emerald-600" />
                <span>Engine:</span>
              </span>
              <span className="font-bold text-slate-800">{enhancer.videoEncoderUsed}</span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!enhancer.videoJobId || enhancer.videoUploading || enhancer.videoProcessing}
              onClick={() => enhancer.startVideoEnhance()}
              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer flex items-center justify-center gap-2 shadow-xs"
            >
              {enhancer.videoUploading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Uploading Video...</span>
                </>
              ) : enhancer.videoProcessing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Enhancing ({enhancer.videoProgress}%)...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span>{enhancer.videoResult ? 'Re-Enhance Video' : 'Enhance Video'}</span>
                </>
              )}
            </button>

            {enhancer.videoResult && (
              <button
                type="button"
                onClick={enhancer.handleDownloadVideo}
                className="py-2.5 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer flex items-center gap-1.5 shadow-xs"
                title="Download enhanced video"
              >
                <Download className="w-4 h-4" />
                <span>Save</span>
              </button>
            )}

            <button
              type="button"
              onClick={enhancer.handleReset}
              className="p-2.5 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-600 transition cursor-pointer"
              title="Choose another video"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
