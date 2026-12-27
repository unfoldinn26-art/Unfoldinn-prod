'use client';

import Link from 'next/link';
import { RefreshCw, Home, AlertCircle } from 'lucide-react';

export default function ErrorBoundary({ error, reset }) {
  return (
    <div className="min-h-[70vh] flex items-center justify-center px-6 py-24 bg-[#FAF8FF] dark:bg-[#171422]">
      <div className="max-w-md w-full rounded-3xl bg-white dark:bg-[#221D35] border border-slate-200 dark:border-white/10 p-8 text-center shadow-sm space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-amber-100 dark:bg-[#D97724]/20 text-[#B45309] dark:text-amber-300 flex items-center justify-center mx-auto">
          <AlertCircle size={28} />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-serif text-[#29253A] dark:text-white">
            Something went wrong
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            We hit an unexpected issue while loading this page. Your account and data are safe — please try again.
          </p>
          {error?.digest && (
            <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
              Ref: {error.digest}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => reset?.()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#29253A] dark:bg-white text-white dark:text-[#29253A] text-sm font-semibold hover:opacity-90 transition-opacity"
          >
            <RefreshCw size={15} />
            Try Again
          </button>
          <Link
            href="/"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-slate-200 dark:border-white/15 text-[#29253A] dark:text-white text-sm font-semibold hover:bg-slate-50 dark:hover:bg-white/10 transition-colors"
          >
            <Home size={15} />
            Go Home
          </Link>
        </div>
      </div>
    </div>
  );
}
