'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

const ToastContext = createContext({
  toast: () => {},
  dismiss: () => {}
});

export function useToast() {
  return useContext(ToastContext);
}

const VARIANT_STYLES = {
  success: {
    icon: CheckCircle2,
    accent: 'text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500'
  },
  error: {
    icon: AlertCircle,
    accent: 'text-rose-600 dark:text-rose-400',
    bar: 'bg-rose-500'
  },
  info: {
    icon: Info,
    accent: 'text-[#D97724] dark:text-[#f6b47d]',
    bar: 'bg-[#D97724]'
  }
};

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const timersRef = useRef(new Map());

  const dismiss = useCallback((id) => {
    const t = timersRef.current.get(id);
    if (t) {
      clearTimeout(t);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (message, options = {}) => {
      if (!message) return null;
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const variant = options.variant || 'info';
      const duration = options.duration ?? 3200;

      setItems((prev) => [...prev.slice(-2), { id, message, description: options.description, variant, duration }]);

      if (duration > 0) {
        const timer = setTimeout(() => dismiss(id), duration);
        timersRef.current.set(id, timer);
      }
      return id;
    },
    [dismiss]
  );

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed bottom-5 left-1/2 z-[180] flex w-[min(92vw,390px)] -translate-x-1/2 flex-col gap-2"
      >
        <AnimatePresence initial={false}>
          {items.map((item) => {
            const cfg = VARIANT_STYLES[item.variant] || VARIANT_STYLES.info;
            const Icon = cfg.icon;
            return (
              <motion.div
                key={item.id}
                layout
                initial={{ opacity: 0, y: 18, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.95 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                role="status"
                className="pointer-events-auto floating-panel relative overflow-hidden rounded-2xl px-4 py-3 text-[#29253a] dark:text-white"
              >
                <div className="flex items-start gap-3">
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${cfg.accent}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold leading-snug">{item.message}</p>
                    {item.description && (
                      <p className="mt-0.5 text-[11px] text-[#686579] dark:text-[#c9c3d5] leading-snug">
                        {item.description}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => dismiss(item.id)}
                    aria-label="Dismiss notification"
                    className="rounded-full p-1 text-[#686579] hover:text-[#29253a] dark:text-slate-400 dark:hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {item.duration > 0 && (
                  <motion.div
                    initial={{ scaleX: 1 }}
                    animate={{ scaleX: 0 }}
                    transition={{ duration: item.duration / 1000, ease: 'linear' }}
                    style={{ transformOrigin: 'left' }}
                    className={`absolute bottom-0 left-0 right-0 h-[2px] opacity-60 ${cfg.bar}`}
                  />
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
