'use client';

import { useState, useRef, useEffect } from 'react';
import { ZoomIn, ZoomOut, Check, X, Move } from 'lucide-react';

const FRAME_SIZE = 240;
const EXPORT_SIZE = 400; // 1:1 WebP output

export default function AvatarCropperModal({ src, onCancel, onApply }) {
  const [imgMeta, setImgMeta] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const imgRef = useRef(null);

  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    if (!src) return;
    let active = true;
    setImgError(false);
    const img = new Image();
    img.onload = () => {
      if (!active) return;
      setImgMeta({ w: img.naturalWidth, h: img.naturalHeight });
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    };
    img.onerror = () => {
      if (!active) return;
      setImgError(true);
      setImgMeta(null);
    };
    img.src = src;
    return () => {
      active = false;
    };
  }, [src]);

  useEffect(() => {
    if (!src) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onCancel?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [src, onCancel]);

  const computeBaseScale = (meta) => {
    if (!meta) return 1;
    return Math.max(FRAME_SIZE / meta.w, FRAME_SIZE / meta.h);
  };

  const clampOffset = (x, y, z, meta) => {
    if (!meta) return { x: 0, y: 0 };
    const scale = computeBaseScale(meta) * z;
    const dispW = meta.w * scale;
    const dispH = meta.h * scale;
    const maxX = Math.max(0, (dispW - FRAME_SIZE) / 2);
    const maxY = Math.max(0, (dispH - FRAME_SIZE) / 2);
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

  const onPointerDown = (e) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {}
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

  const onPointerUp = (e) => {
    try {
      e?.currentTarget?.releasePointerCapture?.(e.pointerId);
    } catch {}
    setDragging(false);
  };

  const handleApply = () => {
    if (!imgRef.current || !imgMeta) return;
    const canvas = document.createElement('canvas');
    canvas.width = EXPORT_SIZE;
    canvas.height = EXPORT_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const totalScale = computeBaseScale(imgMeta) * zoom;
    const dispW = imgMeta.w * totalScale;
    const dispH = imgMeta.h * totalScale;

    const imgLeftInFrame = (FRAME_SIZE - dispW) / 2 + offset.x;
    const imgTopInFrame = (FRAME_SIZE - dispH) / 2 + offset.y;

    const sx = Math.max(0, -imgLeftInFrame / totalScale);
    const sy = Math.max(0, -imgTopInFrame / totalScale);
    const sw = Math.min(imgMeta.w - sx, FRAME_SIZE / totalScale);
    const sh = Math.min(imgMeta.h - sy, FRAME_SIZE / totalScale);

    ctx.drawImage(imgRef.current, sx, sy, sw, sh, 0, 0, EXPORT_SIZE, EXPORT_SIZE);
    const webp = canvas.toDataURL('image/webp', 0.82);
    onApply(webp);
  };

  if (!src) return null;

  const totalScale = imgMeta ? computeBaseScale(imgMeta) * zoom : 1;
  const dispW = imgMeta ? imgMeta.w * totalScale : FRAME_SIZE;
  const dispH = imgMeta ? imgMeta.h * totalScale : FRAME_SIZE;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop and zoom profile photo"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#1A1829] border border-slate-200 dark:border-white/15 p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-wix-display text-lg font-semibold text-[#1E1B2E] dark:text-white">
              Adjust Profile Photo
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {imgError ? 'Could not read that image. Please choose a different photo.' : 'Drag to reposition · Zoom to frame'}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close cropper"
            className="p-2 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
          >
            <X size={18} />
          </button>
        </div>

        {/* 1:1 Crop Frame */}
        <div className="flex justify-center">
          <div
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            style={{ width: FRAME_SIZE, height: FRAME_SIZE }}
            className="relative overflow-hidden rounded-2xl border-2 border-[#D97724] bg-slate-100 dark:bg-black/30 cursor-grab active:cursor-grabbing touch-none select-none"
          >
            <img
              ref={imgRef}
              src={src}
              alt="Crop preview"
              draggable={false}
              style={{
                width: dispW,
                height: dispH,
                left: (FRAME_SIZE - dispW) / 2 + offset.x,
                top: (FRAME_SIZE - dispH) / 2 + offset.y
              }}
              className="absolute max-w-none pointer-events-none select-none"
            />
            <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/55 text-white text-[10px] font-medium flex items-center gap-1 pointer-events-none">
              <Move size={10} />
              <span>Drag</span>
            </div>
          </div>
        </div>

        {/* Zoom Slider */}
        <div className="flex items-center gap-3 px-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, +(z - 0.15).toFixed(2)))}
            aria-label="Zoom out"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-white/15 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/10"
          >
            <ZoomOut size={15} />
          </button>
          <input
            type="range"
            min="1"
            max="3"
            step="0.05"
            value={zoom}
            aria-label="Zoom level"
            onChange={(e) => setZoom(parseFloat(e.target.value))}
            className="flex-1 accent-[#D97724]"
          />
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, +(z + 0.15).toFixed(2)))}
            aria-label="Zoom in"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-white/15 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/10"
          >
            <ZoomIn size={15} />
          </button>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] px-4 py-2 rounded-full border border-slate-200 dark:border-white/15 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/10"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#2E2A45] text-white text-xs font-semibold hover:opacity-95"
          >
            <Check size={14} />
            <span>Use Photo</span>
          </button>
        </div>
      </div>
    </div>
  );
}
