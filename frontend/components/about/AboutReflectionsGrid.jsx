'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

function slugifyName(name) {
  return encodeURIComponent(
    String(name || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
  );
}

export default function AboutReflectionsGrid({ fallbackReflections = [] }) {
  const [items, setItems] = useState(fallbackReflections);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/proxy/testimonials')
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json?.data?.length) return;
        const mapped = json.data
          .filter((t) => t?.name && t?.quote)
          .slice(0, 6)
          .map((t) => ({
            id: t.id || t._id || t.name,
            name: t.name,
            role: t.role || 'Unfoldinn Mentee',
            quote: t.quote,
            photoUrl: t.photoUrl || '',
            category: t.category || 'Mentee Voice'
          }));
        if (mapped.length > 0) setItems(mapped);
      })
      .catch(() => {
        // Keep fallback reflections if API is temporarily unreachable
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {items.map((r, idx) => {
          const initial = String(r.name || 'U').trim().charAt(0).toUpperCase();
          const hasPhoto = r.photoUrl && !r.photoUrl.startsWith('/images/students/');
          return (
            <Link
              key={r.id || `${r.name}-${idx}`}
              href={`/voices?story=${slugifyName(r.name)}`}
              className="group flex flex-col justify-between rounded-[24px] border border-[#e5dfef] dark:!border-white/12 bg-white dark:!bg-[#1d192b] p-6 transition-all duration-300 hover:-translate-y-1 hover:border-[#e39a5d]/70 dark:hover:!border-[#f6b47d]/60 hover:shadow-md"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-block rounded-full bg-[#eee6ff] dark:!bg-[#2f274a] px-3 py-1 font-wix-text text-[11px] font-semibold text-[#524588] dark:!text-[#d8c7f7]">
                    {r.category || 'Mentee Voice'}
                  </span>
                  <ArrowUpRight
                    className="h-4 w-4 text-[#765c9c] dark:!text-[#f6b47d] opacity-60 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-4 line-clamp-5 font-wix-text text-[14px] leading-[1.65] text-[#4c465d] dark:!text-[#ddd6eb]">
                  &ldquo;{r.quote}&rdquo;
                </p>
              </div>
              <div className="mt-6 flex items-center gap-3 border-t border-[#e5dfef] dark:!border-white/10 pt-4">
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#29253a] font-wix-display text-xs font-semibold text-[#f6b47d] ring-1 ring-[#e39a5d]/30">
                  <span aria-hidden="true">{initial}</span>
                  {hasPhoto && (
                    <img
                      src={r.photoUrl}
                      alt={r.name}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="truncate font-wix-display text-[16px] font-semibold text-[#29253a] dark:!text-white">
                    {r.name}
                  </div>
                  <div className="truncate font-wix-text text-[12px] text-[#686579] dark:!text-[#b4acc6]">
                    {r.role}
                  </div>
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      <div className="mt-8 flex justify-center sm:justify-end">
        <Link
          href="/voices"
          className="inline-flex items-center gap-1.5 rounded-full bg-white dark:!bg-[#262138] border border-[#e5dfef] dark:!border-white/15 px-5 py-2.5 font-wix-text text-[13px] font-semibold text-[#29253a] dark:!text-[#f6b47d] hover:border-[#e39a5d] transition-colors"
        >
          <span>Read all student voices</span>
          <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </>
  );
}
