'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';

/**
 * Tactile press-and-hold confirmation button for destructive or irreversible actions.
 * Supports pointer (mouse/touch) and keyboard (hold Space or Enter).
 */
export default function HoldToConfirmButton({
  onConfirm,
  durationMs = 1300,
  disabled = false,
  loading = false,
  label = 'Hold to Confirm',
  holdingLabel = 'Keep holding...',
  loadingLabel = 'Processing...',
  className = '',
  fillClassName = 'bg-rose-700/90 dark:bg-rose-500/80',
  ariaLabel
}) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const rafRef = useRef(null);
  const startRef = useRef(0);
  const triggeredRef = useRef(false);

  const cancelHold = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHolding(false);
    if (!triggeredRef.current) {
      setProgress(0);
    }
  }, []);

  useEffect(() => cancelHold, [cancelHold]);

  const startHold = useCallback(() => {
    if (disabled || loading || holding) return;
    triggeredRef.current = false;
    setConfirmed(false);
    setHolding(true);
    startRef.current = performance.now();

    const tick = (now) => {
      const elapsed = now - startRef.current;
      const pct = Math.min(1, elapsed / durationMs);
      setProgress(pct);

      if (pct >= 1) {
        triggeredRef.current = true;
        setHolding(false);
        setConfirmed(true);
        rafRef.current = null;
        Promise.resolve(onConfirm?.()).finally(() => {
          setTimeout(() => {
            setConfirmed(false);
            setProgress(0);
            triggeredRef.current = false;
          }, 700);
        });
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [disabled, loading, holding, durationMs, onConfirm]);

  const handleKeyDown = (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      startHold();
    }
  };

  const handleKeyUp = (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      cancelHold();
    }
  };

  return (
    <button
      type="button"
      disabled={disabled || loading}
      aria-label={ariaLabel || label}
      onPointerDown={startHold}
      onPointerUp={cancelHold}
      onPointerLeave={cancelHold}
      onPointerCancel={cancelHold}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={cancelHold}
      className={`relative select-none overflow-hidden rounded-full font-semibold transition-transform disabled:opacity-50 disabled:cursor-not-allowed ${
        holding ? 'scale-[0.97]' : ''
      } ${className}`.trim()}
    >
      <span
        aria-hidden="true"
        style={{ transform: `scaleX(${progress})`, transformOrigin: 'left' }}
        className={`pointer-events-none absolute inset-0 transition-opacity ${fillClassName}`}
      />
      <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
        {confirmed ? (
          <>
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Confirmed</span>
          </>
        ) : loading ? (
          <span>{loadingLabel}</span>
        ) : holding ? (
          <span>{holdingLabel}</span>
        ) : (
          <span>{label}</span>
        )}
      </span>
    </button>
  );
}
