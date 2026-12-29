'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Search,
  Calendar,
  LayoutDashboard,
  Sparkles,
  BookOpen,
  Compass,
  Users,
  Sun,
  Moon,
  MessageCircle,
  ArrowRight,
  X
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';

const BASE_ACTIONS = [
  { id: 'book', label: 'Start a Mentoring Conversation', hint: 'Book 1-on-1', href: '/book', icon: Calendar, keywords: 'book session schedule slot mentor' },
  { id: 'dashboard', label: 'My Mentee Dashboard', hint: 'Workspace', href: '/dashboard', icon: LayoutDashboard, keywords: 'dashboard profile sessions credits messages' },
  { id: 'voices', label: 'Read Student Voices', hint: 'Stories', href: '/voices', icon: Sparkles, keywords: 'voices testimonials reviews students' },
  { id: 'resources', label: 'Explore Resources & Guides', hint: 'Library', href: '/resources', icon: BookOpen, keywords: 'resources articles guides career' },
  { id: 'opportunities', label: 'Discover Opportunities', hint: 'Board', href: '/opportunities', icon: Compass, keywords: 'opportunities scholarships fellowships internships' },
  { id: 'how', label: 'How Unfoldinn Works', hint: 'Overview', href: '/how-it-works', icon: Users, keywords: 'how it works approach process' },
  { id: 'contact', label: 'Contact & Support', hint: 'Help', href: '/contact', icon: MessageCircle, keywords: 'contact support help email' }
];

export default function CommandPalette() {
  const router = useRouter();
  const { isDark, toggleTheme } = useTheme();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onCustomOpen = () => setOpen(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('unfoldinn:open-command', onCustomOpen);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('unfoldinn:open-command', onCustomOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  const actions = useMemo(() => {
    const themeAction = {
      id: 'theme',
      label: isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode',
      hint: 'Appearance',
      icon: isDark ? Sun : Moon,
      keywords: 'theme dark light mode appearance',
      run: (e) => {
        toggleTheme(e);
        toast(isDark ? 'Switched to Light mode' : 'Switched to Dark mode', { variant: 'info' });
      }
    };
    const list = [...BASE_ACTIONS, themeAction];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q) ||
        item.keywords.includes(q)
    );
  }, [isDark, query, toggleTheme, toast]);

  const execute = (item, e) => {
    if (!item) return;
    setOpen(false);
    if (item.run) {
      item.run(e);
    } else if (item.href) {
      router.push(item.href);
    }
  };

  const handleInputKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (actions.length ? (i + 1) % actions.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (actions.length ? (i - 1 + actions.length) % actions.length : 0));
    } else if (e.key === 'Enter' && actions[activeIndex]) {
      e.preventDefault();
      execute(actions[activeIndex], e);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[190] flex items-start justify-center bg-[#14111e]/45 px-4 pt-[14vh] backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Quick command menu"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -8 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="floating-panel w-full max-w-lg overflow-hidden rounded-3xl"
          >
            <div className="flex items-center gap-3 border-b border-black/5 px-4 py-3.5 dark:border-white/10">
              <Search className="h-4 w-4 shrink-0 text-[#765c9c] dark:text-[#f6b47d]" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleInputKeyDown}
                placeholder="Jump to a page, book a session, or switch theme..."
                className="w-full bg-transparent text-sm text-[#29253a] placeholder:text-[#686579] focus:outline-none dark:text-white dark:placeholder:text-slate-400"
              />
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close quick menu"
                className="rounded-lg border border-black/10 px-1.5 py-0.5 font-mono text-[10px] text-[#686579] hover:text-[#29253a] dark:border-white/15 dark:text-slate-300"
              >
                ESC
              </button>
            </div>

            <div className="max-h-[340px] overflow-y-auto p-2">
              {actions.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-[#686579] dark:text-slate-400">
                  No matching pages or actions.
                </p>
              ) : (
                actions.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={(e) => execute(item, e)}
                      className={`flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-left transition-colors ${
                        active
                          ? 'bg-[#29253a] text-white dark:bg-[#f6b47d] dark:text-[#1e1b2e]'
                          : 'text-[#29253a] hover:bg-black/5 dark:text-slate-200 dark:hover:bg-white/5'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="h-4 w-4 shrink-0 opacity-85" aria-hidden="true" />
                        <span className="text-sm font-medium">{item.label}</span>
                      </span>
                      <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider opacity-70">
                        <span>{item.hint}</span>
                        {active && <ArrowRight className="h-3 w-3" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between border-t border-black/5 px-4 py-2 text-[11px] text-[#686579] dark:border-white/10 dark:text-slate-400">
              <span>Use ↑↓ and Enter to navigate</span>
              <span className="font-mono">⌘K / Ctrl+K</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
