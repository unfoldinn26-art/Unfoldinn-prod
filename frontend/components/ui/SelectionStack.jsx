'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';

/**
 * Selection Stacking bar: displays chosen items as a smooth, layout-animated
 * stack of tactile pills that users can tap to jump back or clear.
 */
export default function SelectionStack({ items = [], className = '' }) {
  const visible = items.filter((item) => item && item.value);
  if (visible.length === 0) return null;

  return (
    <div
      aria-label="Selected options"
      className={`flex flex-wrap items-center gap-2 ${className}`.trim()}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {visible.map((item) => (
          <motion.div
            key={item.id}
            layout
            initial={{ opacity: 0, scale: 0.88, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.88, y: -4 }}
            transition={{ type: 'spring', stiffness: 380, damping: 26 }}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#D97724]/30 bg-amber-50/85 px-3 py-1 text-xs text-[#29253a] shadow-sm dark:border-[#f6b47d]/30 dark:bg-[#D97724]/15 dark:text-amber-100"
          >
            {item.label && (
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#9A4E10] dark:text-[#f6b47d]">
                {item.label}:
              </span>
            )}
            <button
              type="button"
              onClick={item.onSelect}
              className="truncate max-w-[180px] sm:max-w-[240px] font-medium hover:underline text-left"
              title={item.value}
            >
              {item.value}
            </button>
            {item.onClear && (
              <button
                type="button"
                onClick={item.onClear}
                aria-label={`Clear ${item.label || item.value}`}
                className="ml-0.5 rounded-full p-0.5 text-[#9A4E10]/70 hover:bg-black/5 hover:text-[#29253a] dark:text-amber-200/70 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
