'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Check } from 'lucide-react';

/**
 * Animated loading-state button that smoothly morphs between
 * idle -> loading (pulsing dots) -> success (spring checkmark).
 */
export default function ActionButton({
  status = 'idle', // 'idle' | 'loading' | 'success'
  idleLabel,
  loadingLabel = 'Working...',
  successLabel = 'Done',
  disabled = false,
  className = '',
  type = 'button',
  onClick,
  ...rest
}) {
  const isBusy = status === 'loading';

  return (
    <button
      type={type}
      disabled={disabled || isBusy}
      onClick={onClick}
      className={`relative inline-flex items-center justify-center overflow-hidden ${className}`.trim()}
      {...rest}
    >
      <AnimatePresence mode="wait" initial={false}>
        {status === 'loading' ? (
          <motion.span
            key="loading"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="inline-flex items-center gap-2"
          >
            <span className="inline-flex items-center gap-1" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  animate={{ y: [0, -3, 0], opacity: [0.45, 1, 0.45] }}
                  transition={{ duration: 0.7, repeat: Infinity, delay: i * 0.14 }}
                  className="h-1.5 w-1.5 rounded-full bg-current"
                />
              ))}
            </span>
            <span>{loadingLabel}</span>
          </motion.span>
        ) : status === 'success' ? (
          <motion.span
            key="success"
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 400, damping: 24 }}
            className="inline-flex items-center gap-1.5"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>{successLabel}</span>
          </motion.span>
        ) : (
          <motion.span
            key="idle"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            className="inline-flex items-center gap-2"
          >
            {idleLabel}
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}
