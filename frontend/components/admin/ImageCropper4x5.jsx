'use client';

import { useState, useRef, useEffect } from 'react';
import { Upload, ZoomIn, ZoomOut, Check, X, Move } from 'lucide-react';

const FRAME_W = 240;
const FRAME_H = 300; // Fixed 4:5 aspect ratio
const EXPORT_W = 600;
const EXPORT_H = 750; // Fixed 4:5 output in WebP

export default function ImageCropper4x5({ value, onChange }) {
  const [rawSrc, setRawSrc] = useState(null);
  const [imgMeta, setImgMeta] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const imgRef = useRef(null);
  const fileInputRef = useRef(null);

  const computeBaseScale = (meta) => {
    if (!meta) return 1;
    return Math.max(FRAME_W / meta.w, FRAME_H / meta.h);
  };

  const clampOffset = (x, y, z, meta) => {
    if (!meta) return { x: 0, y: 0 };
    const scale = computeBaseScale(meta) * z;
    const dispW = meta.w * scale;
    const dispH = meta.h * scale;
    const maxX = Math.max(0, (dispW - FRAME_W) / 2);
    const maxY = Math.max(0, (dispH - FRAME_H) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y))
    };
  };

  useEffect(() => {
    if (imgMeta) {
      setOffset((prev) => clampOffset(prev.x, prev.y, zoom, imgMeta));
    }
  }, [zoom, imgMeta]);

  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const src = reader.result;
      const img = new Image();
      img.onload = () => {
        setImgMeta({ w: img.naturalWidth, h: img.naturalHeight });
        setRawSrc(src);
        setZoom(1);
        setOffset({ x: 0, y: 0 });
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  };

  const onPointerDown = (e) => {
    e.preventDefault();
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      ox: offset.x,
      oy: offset.y
    };
  };

  const onPointerMove = (e) => {
    if (!dragging || !imgMeta) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setOffset(clampOffset(dragStartRef.current.ox + dx, dragStartRef.current.oy + dy, zoom, imgMeta));
  };

  const onPointerUp = () => setDragging(false);

  const handleApplyCrop = () => {
    if (!imgRef.current || !imgMeta) return;
    const canvas = document.createElement('canvas');
    canvas.width = EXPORT_W;
    canvas.height = EXPORT_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const baseScale = computeBaseScale(imgMeta);
    const totalScale = baseScale * zoom;
    const dispW = imgMeta.w * totalScale;
    const dispH = imgMeta.h * totalScale;

    // Top-left of displayed image relative to frame top-left
    const imgLeftInFrame = (FRAME_W - dispW) / 2 + offset.x;
    const imgTopInFrame = (FRAME_H - dispH) / 2 + offset.y;

    // Source rectangle in original image coordinates
    const sx = Math.max(0, -imgLeftInFrame / totalScale);
    const sy = Math.max(0, -imgTopInFrame / totalScale);
    const sw = FRAME_W / totalScale;
    const sh = FRAME_H / totalScale;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, EXPORT_W, EXPORT_H);
    ctx.drawImage(imgRef.current, sx, sy, sw, sh, 0, 0, EXPORT_W, EXPORT_H);

    // Export as compressed WebP (step down quality to stay under 260KB)
    const qualities = [0.84, 0.72, 0.6, 0.48];
    let webp = canvas.toDataURL('image/webp', qualities[0]);
    for (let i = 1; i < qualities.length && webp.length > 260000; i += 1) {
      webp = canvas.toDataURL('image/webp', qualities[i]);
    }
    onChange(webp);
    setRawSrc(null);
    setImgMeta(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const scale = computeBaseScale(imgMeta) * zoom;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
          Photo (Fixed 4:5 Ratio · WebP)
        </label>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D97724] hover:text-[#b8621c] bg-amber-50 hover:bg-amber-100/80 px-3 py-1.5 rounded-lg transition-colors"
        >
          <Upload size={14} /> Upload &amp; Crop 4:5
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileSelect}
          className="hidden"
        />
      </div>

      {/* Interactive 4:5 Cropper Workspace */}
      {rawSrc && imgMeta ? (
        <div className="p-4 rounded-2xl border border-amber-200 bg-slate-900/95 text-white space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Move size={13} className="text-amber-400" /> Drag image to frame (4:5 locked)
            </span>
            <span className="text-[11px] text-amber-300 font-mono">4 : 5</span>
          </div>

          <div className="flex justify-center">
            <div
              style={{ width: FRAME_W, height: FRAME_H }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
              className="relative overflow-hidden rounded-xl border-2 border-amber-400 cursor-grab active:cursor-grabbing select-none touch-none bg-black"
            >
              <img
                ref={imgRef}
                src={rawSrc}
                alt="Crop preview"
                draggable={false}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: imgMeta.w * scale,
                  height: imgMeta.h * scale,
                  maxWidth: 'none',
                  transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px)`
                }}
              />
              {/* Rule-of-thirds grid overlay */}
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <div key={idx} className="border border-white/15" />
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 px-2">
            <ZoomOut size={15} className="text-slate-400 shrink-0" />
            <input
              type="range"
              min="1"
              max="3"
              step="0.05"
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
            <ZoomIn size={15} className="text-slate-400 shrink-0" />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setRawSrc(null);
                setImgMeta(null);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 text-slate-200"
            >
              <X size={14} /> Cancel
            </button>
            <button
              type="button"
              onClick={handleApplyCrop}
              className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#D97724] hover:bg-[#c5691c] text-white"
            >
              <Check size={14} /> Apply 4:5 WebP Crop
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-3">
          {value ? (
            <div className="w-16 h-20 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
              <img src={value} alt="Preview" className="w-full h-full object-cover" />
            </div>
          ) : null}
          <div className="flex-1">
            <input
              type="text"
              value={value?.startsWith('data:image/') ? '[Cropped 4:5 WebP image ready]' : value || ''}
              onChange={(e) => onChange(e.target.value)}
              readOnly={Boolean(value?.startsWith('data:image/'))}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724] transition-all"
              placeholder="Upload & Crop 4:5 above, or paste image URL"
            />
            {value?.startsWith('data:image/') && (
              <button
                type="button"
                onClick={() => onChange('')}
                className="text-[11px] text-rose-600 hover:underline mt-1"
              >
                Clear uploaded image
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
