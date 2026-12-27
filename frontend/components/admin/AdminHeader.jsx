'use client';

import { useState, useEffect } from 'react';
import { Menu } from 'lucide-react';
import { logoutAdmin } from '../../lib/adminApi';
import { useAdminContext } from './AdminShell';
import ThemeToggle from '../ThemeToggle';

function getInitials(name) {
  const parts = String(name || 'Admin').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'A';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function AdminHeader({ admin: adminProp, title, onMenuClick }) {
  const ctx = useAdminContext();
  const admin = adminProp || ctx?.admin;
  const [currentDate, setCurrentDate] = useState('');

  useEffect(() => {
    const now = new Date();
    setCurrentDate(now.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata'
    }));
  }, []);

  const handleLogout = async () => {
    try {
      await logoutAdmin();
      window.location.href = '/admin/login';
    } catch (_) {
      window.alert('The server could not revoke your admin session. Check your connection and try signing out again.');
    }
  };

  return (
    <header className="bg-white/95 dark:bg-[#111724]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/80 h-16 flex items-center justify-between px-4 sm:px-6 lg:px-8 z-30 sticky top-0 shadow-sm">
      <div className="flex items-center gap-3.5">
        <button
          type="button"
          onClick={onMenuClick}
          className="md:hidden p-2 -ml-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
          aria-label="Open sidebar"
        >
          <Menu size={22} />
        </button>

        <div>
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-block text-[11px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Admin Portal /
            </span>
            <h1 className="text-lg sm:text-xl font-serif font-bold text-slate-900 dark:text-white leading-none">
              {title}
            </h1>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2.5 sm:gap-4">
        {currentDate && (
          <span className="hidden lg:inline-block text-xs font-mono text-slate-500 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/70">
            {currentDate}
          </span>
        )}

        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs font-medium text-emerald-800 dark:text-emerald-300">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="text-[11px] font-mono">Live</span>
        </div>

        <ThemeToggle variant="icon" className="dark:bg-slate-800/80 dark:border-slate-700 dark:text-slate-200" />

        <div className="flex items-center gap-3 pl-2 sm:border-l sm:border-slate-200 dark:sm:border-slate-800">
          <div className="hidden sm:flex flex-col items-end">
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
              {admin?.name || 'Admin'}
            </span>
            <span className="text-[10px] font-mono text-amber-700 dark:text-amber-400 font-semibold uppercase tracking-wider">
              {admin?.role || 'Staff'}
            </span>
          </div>

          <div className="w-8 h-8 rounded-full bg-charcoal-blue dark:bg-amber-500/20 text-amber dark:text-amber-300 border border-transparent dark:border-amber-500/30 font-serif font-bold flex items-center justify-center text-xs shadow-sm">
            {getInitials(admin?.name)}
          </div>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="sm:hidden text-xs text-red-600 dark:text-rose-400 font-semibold px-2 py-1 rounded hover:bg-red-50 dark:hover:bg-rose-500/10"
        >
          Exit
        </button>
      </div>
    </header>
  );
}
