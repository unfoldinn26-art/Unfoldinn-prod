'use client';

import { useCallback } from 'react';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';

/**
 * Interactive Selection Card with cursor-tracked radial spotlight glow,
 * smooth hover lift, and spring-animated selection checkmark.
 */
export default function InteractiveCard({
  selected = false,
  onClick,
  children,
  className = '',
  showCheck = true,
  disabled = false,
  ariaLabel,
  ...rest
}) {
  const handlePointerMove = useCallback((e) => {
    if (e.pointerType === 'touch') return;
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  }, []);

  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      aria-label={ariaLabel}
      onPointerMove={handlePointerMove}
      onClick={onClick}
      className={`spotlight-card group relative w-full rounded-2xl border-2 p-3.5 text-left transition-all flex items-start justify-between gap-2.5 ${
        selected
          ? 'border-[#D97724] bg-amber-50/75 dark:bg-[#D97724]/15 text-[#1E1B2E] dark:text-white shadow-[0_10px_24px_-10px_rgba(217,119,36,0.35)]'
          : 'border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] text-slate-700 dark:text-slate-200 hover:border-[#2E2A45]/40 dark:hover:border-white/25 hover:shadow-md'
      } ${className}`.trim()}
      {...rest}
    >
      <span className="relative z-10 flex-1">{children}</span>
      {showCheck && selected && (
        <motion.span
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 24 }}
          className="relative z-10 mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#D97724] text-white shadow-sm"
        >
          <Check className="h-3 w-3" aria-hidden="true" />
        </motion.span>
      )}
    </button>
  );
}
