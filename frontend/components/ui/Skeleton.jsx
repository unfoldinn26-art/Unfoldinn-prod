'use client';

export function Skeleton({ className = '', rounded = 'rounded-xl', ...rest }) {
  return (
    <div
      aria-hidden="true"
      className={`skeleton-shimmer ${rounded} ${className}`.trim()}
      {...rest}
    />
  );
}

export function DashboardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading workspace"
      className="min-h-screen bg-paper pt-28 pb-20"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-8">
        {/* Header bar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-4">
            <Skeleton className="w-14 h-14 shrink-0" rounded="rounded-full" />
            <div className="space-y-2">
              <Skeleton className="h-3 w-28" rounded="rounded-md" />
              <Skeleton className="h-7 w-52 sm:w-64" />
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-32" rounded="rounded-full" />
            <Skeleton className="h-10 w-24" rounded="rounded-full" />
          </div>
        </div>

        {/* Stat / quick action cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="rounded-2xl border border-black/5 dark:border-white/10 bg-white/70 dark:bg-slate-900/50 p-5 space-y-3"
            >
              <Skeleton className="h-3 w-24" rounded="rounded-md" />
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-3 w-36" rounded="rounded-md" />
            </div>
          ))}
        </div>

        {/* Main 2-column grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-4">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="rounded-2xl border border-black/5 dark:border-white/10 bg-white/70 dark:bg-slate-900/50 p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <Skeleton className="h-5 w-44" />
                  <Skeleton className="h-6 w-24" rounded="rounded-full" />
                </div>
                <Skeleton className="h-4 w-3/4" rounded="rounded-md" />
                <Skeleton className="h-4 w-1/2" rounded="rounded-md" />
                <div className="pt-2 flex gap-3">
                  <Skeleton className="h-9 w-28" rounded="rounded-full" />
                  <Skeleton className="h-9 w-28" rounded="rounded-full" />
                </div>
              </div>
            ))}
          </div>
          <div className="lg:col-span-4 space-y-4">
            <div className="rounded-2xl border border-black/5 dark:border-white/10 bg-white/70 dark:bg-slate-900/50 p-6 space-y-4">
              <Skeleton className="h-5 w-36" />
              {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-2 py-2 border-b border-black/5 dark:border-white/5 last:border-0">
                  <Skeleton className="h-3.5 w-full" rounded="rounded-md" />
                  <Skeleton className="h-3 w-2/3" rounded="rounded-md" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AuthCardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading authentication"
      className="min-h-screen bg-paper flex items-center justify-center px-4 py-20"
    >
      <div className="w-full max-w-md rounded-3xl border border-black/5 dark:border-white/10 bg-white/80 dark:bg-slate-900/60 p-8 space-y-6 shadow-sm">
        <div className="space-y-2 text-center flex flex-col items-center">
          <Skeleton className="h-3 w-24" rounded="rounded-md" />
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-64" rounded="rounded-md" />
        </div>
        <div className="space-y-3">
          <Skeleton className="h-12 w-full" rounded="rounded-xl" />
          <Skeleton className="h-12 w-full" rounded="rounded-xl" />
        </div>
        <Skeleton className="h-px w-full" rounded="rounded-none" />
        <div className="space-y-3">
          <Skeleton className="h-11 w-full" rounded="rounded-xl" />
          <Skeleton className="h-11 w-full" rounded="rounded-full" />
        </div>
      </div>
    </div>
  );
}

export function BookingPageSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading booking page"
      className="min-h-screen bg-paper pt-28 pb-20"
    >
      <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-8">
        <div className="space-y-3 max-w-2xl">
          <Skeleton className="h-3 w-32" rounded="rounded-md" />
          <Skeleton className="h-10 w-3/4" />
          <Skeleton className="h-4 w-full" rounded="rounded-md" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 rounded-3xl border border-black/5 dark:border-white/10 bg-white/80 dark:bg-slate-900/60 p-6 space-y-5">
            <Skeleton className="h-6 w-40" />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-12 w-full" rounded="rounded-full" />
          </div>
          <div className="lg:col-span-5 rounded-3xl border border-black/5 dark:border-white/10 bg-white/80 dark:bg-slate-900/60 p-6 space-y-4 h-fit">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-4 w-full" rounded="rounded-md" />
            <Skeleton className="h-4 w-4/5" rounded="rounded-md" />
            <Skeleton className="h-20 w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function StatusCardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading booking status"
      className="min-h-screen bg-paper flex items-center justify-center px-4 py-24"
    >
      <div className="w-full max-w-lg rounded-3xl border border-black/5 dark:border-white/10 bg-white/80 dark:bg-slate-900/60 p-8 space-y-5">
        <div className="flex items-center gap-3">
          <Skeleton className="w-12 h-12 shrink-0" rounded="rounded-full" />
          <div className="space-y-2 flex-1">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-3.5 w-32" rounded="rounded-md" />
          </div>
        </div>
        <div className="space-y-3 pt-2">
          <Skeleton className="h-4 w-full" rounded="rounded-md" />
          <Skeleton className="h-4 w-5/6" rounded="rounded-md" />
          <Skeleton className="h-24 w-full" />
        </div>
        <Skeleton className="h-11 w-full" rounded="rounded-full" />
      </div>
    </div>
  );
}

export function VoicesGridSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading voices"
      className="min-h-screen bg-paper pt-28 pb-20"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
        <div className="space-y-3 max-w-2xl">
          <Skeleton className="h-3 w-28" rounded="rounded-md" />
          <Skeleton className="h-10 w-72" />
          <Skeleton className="h-4 w-full" rounded="rounded-md" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="rounded-2xl border border-black/5 dark:border-white/10 bg-white/75 dark:bg-slate-900/50 p-6 space-y-4"
            >
              <div className="flex items-center gap-3">
                <Skeleton className="w-12 h-12 shrink-0" rounded="rounded-full" />
                <div className="space-y-2 flex-1">
                  <Skeleton className="h-4 w-32" rounded="rounded-md" />
                  <Skeleton className="h-3 w-24" rounded="rounded-md" />
                </div>
              </div>
              <Skeleton className="h-4 w-full" rounded="rounded-md" />
              <Skeleton className="h-4 w-5/6" rounded="rounded-md" />
              <Skeleton className="h-4 w-2/3" rounded="rounded-md" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminShellSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading Founder Portal"
      className="admin-portal min-h-screen bg-[#0B0F17] flex"
    >
      {/* Sidebar skeleton */}
      <aside className="hidden lg:flex w-64 flex-col border-r border-white/10 p-5 space-y-6">
        <Skeleton className="h-8 w-36 bg-white/10" />
        <div className="space-y-2.5">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-10 w-full bg-white/5" />
          ))}
        </div>
      </aside>
      {/* Main content skeleton */}
      <main className="flex-1 p-6 lg:p-10 space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-48 bg-white/10" />
          <Skeleton className="h-9 w-28 bg-white/10" rounded="rounded-full" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full bg-white/5" />
          ))}
        </div>
        <Skeleton className="h-72 w-full bg-white/5" rounded="rounded-2xl" />
      </main>
    </div>
  );
}

export function TableSkeleton({ rows = 5, dark = false }) {
  return (
    <div aria-busy="true" aria-label="Loading table" className="space-y-3 py-2">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className={`flex items-center justify-between gap-4 rounded-xl p-4 border ${
            dark
              ? 'border-white/10 bg-white/[0.03]'
              : 'border-black/5 dark:border-white/10 bg-white/60 dark:bg-slate-900/40'
          }`}
        >
          <div className="space-y-2 flex-1">
            <Skeleton className="h-4 w-1/3" rounded="rounded-md" />
            <Skeleton className="h-3 w-1/2" rounded="rounded-md" />
          </div>
          <Skeleton className="h-7 w-20 shrink-0" rounded="rounded-full" />
        </div>
      ))}
    </div>
  );
}
