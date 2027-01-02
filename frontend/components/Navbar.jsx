'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { User, X, Search } from 'lucide-react';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import { useUserAuth } from '../context/UserAuthContext';
import { useTheme } from '../context/ThemeContext';

const navLinks = [
  { name: 'For Students', path: '/for-students' },
  { name: 'For Parents', path: '/for-parents' },
  { name: 'For Institutions', path: '/for-institutions' },
  { name: 'How It Works', path: '/how-it-works' },
  { name: 'About Deepak', path: '/about' },
];

export default function Navbar() {
  const [isOpen, setIsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const pathname = usePathname();
  const { user, isAuthenticated, remainingCredits } = useUserAuth();
  const { isDark } = useTheme();

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.avatar]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => setIsOpen(false), [pathname]);

  useEffect(() => {
    document.body.style.overflow = isOpen ? 'hidden' : '';
    if (!isOpen) {
      return () => {
        document.body.style.overflow = '';
      };
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const isActive = (p) =>
    p === '/' ? pathname === '/' : pathname === p || pathname?.startsWith(p + '/');
  const firstName = user?.name ? user.name.split(' ')[0] : 'Account';

  return (
    <>
      <header
        className={`fixed inset-x-0 top-0 z-nav transition-shadow duration-300 ${
          scrolled ? 'shadow-[0_4px_20px_rgba(41,37,58,0.08)]' : 'shadow-[0_1px_3px_rgba(25,33,61,0.06)]'
        } bg-gradient-to-r from-[#fcf8ee]/95 to-[#fcefee]/95 dark:from-[#171422]/95 dark:to-[#1f1a2c]/95 backdrop-blur-md`}
      >
        <div className="mx-auto flex h-20 max-w-[1280px] items-center justify-between gap-4 px-4 sm:px-6 md:px-8">
          <Link href="/" className="shrink-0" aria-label="Unfoldinn home">
            <Logo size="sm" variant={isDark ? 'dark' : 'light'} showTagline={false} />
          </Link>

          <nav className="hidden lg:flex items-center lg:gap-4 xl:gap-6" aria-label="Primary">
            {navLinks.map((link) => (
              <Link
                key={link.path}
                href={link.path}
                className={`relative font-wix-text text-[13px] font-semibold leading-[19.5px] whitespace-nowrap transition-colors ${
                  isActive(link.path)
                    ? 'text-[#29253a] dark:text-white'
                    : 'text-[#29253a]/80 hover:text-[#29253a] dark:text-[#c9c3d5] dark:hover:text-white'
                }`}
              >
                {link.name}
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 -bottom-1.5 h-0.5 rounded-full bg-[#e39a5d] transition-all duration-300 ${
                    isActive(link.path) ? 'scale-x-100 opacity-100' : 'scale-x-0 opacity-0'
                  }`}
                />
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5">
            {isAuthenticated ? (
              <Link
                href="/dashboard"
                className="hidden sm:inline-flex min-h-[40px] items-center gap-2 rounded-full border border-[#e5dfef] bg-white/80 dark:border-[#4b4268] dark:bg-[#1d192b] pl-2 pr-3.5 py-1 font-wix-text text-[13px] font-semibold text-[#29253a] dark:text-white transition-colors hover:border-[#29253a]/40 dark:hover:border-[#f6b47d]/50"
              >
                {user?.avatar && !avatarFailed ? (
                  <img
                    src={user.avatar}
                    alt={firstName}
                    onError={() => setAvatarFailed(true)}
                    className="h-6 w-6 rounded-full object-cover ring-1 ring-[#e39a5d]/40 shrink-0"
                  />
                ) : (
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#f6b47d]/30 text-[10px] font-bold text-[#29253a] dark:text-[#f6b47d] shrink-0">
                    {firstName.charAt(0).toUpperCase()}
                  </span>
                )}
                <span className="max-w-[90px] truncate lg:max-w-none">{firstName}</span>
                {remainingCredits > 0 && (
                  <span className="rounded-full bg-sprout-soft px-2 py-0.5 font-mono text-[10px] font-bold text-sprout-deep">
                    {remainingCredits} Cr
                  </span>
                )}
              </Link>
            ) : (
              <Link
                href="/login"
                className="hidden sm:inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3 py-1.5 font-wix-text text-[13px] font-semibold text-[#29253a]/80 transition-colors hover:text-[#29253a] dark:text-[#c9c3d5] dark:hover:text-white whitespace-nowrap"
              >
                <User className="h-3.5 w-3.5 text-[#e39a5d]" />
                <span>Sign In</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('unfoldinn:open-command'))}
              aria-label="Open quick navigation menu"
              title="Quick jump (⌘K / Ctrl+K)"
              className="hidden md:inline-flex h-11 lg:h-10 items-center gap-1.5 rounded-full border border-line bg-paper/90 px-3 font-mono text-[11px] text-muted hover:border-ink/40 hover:text-ink transition-colors shadow-sm"
            >
              <Search className="h-4 w-4 lg:h-3.5 lg:w-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">⌘K</span>
            </button>

            <ThemeToggle variant="icon" className="inline-flex" />

            {!isActive('/book') && (
              <Link
                href="/book"
                className="group hidden md:inline-flex h-11 lg:h-12 items-center justify-center gap-2 rounded-[100px] bg-[#29253a] px-4 lg:px-6 font-wix-text text-[13px] lg:text-[14px] font-semibold text-white whitespace-nowrap transition-all duration-300 hover:bg-[#3a3451] active:scale-[0.98]"
              >
                <span>Start a conversation</span>
                <img
                  src="/icons/arrow-right-circle-nav.svg"
                  alt=""
                  width={20}
                  height={20}
                  aria-hidden="true"
                  className="h-5 w-5 transition-transform duration-300 group-hover:translate-x-0.5"
                />
              </Link>
            )}

            <button
              type="button"
              onClick={() => setIsOpen((v) => !v)}
              aria-label={isOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={isOpen}
              className="lg:hidden relative flex h-11 w-11 items-center justify-center rounded-full border border-[#e5dfef] dark:border-[#4b4268] bg-white/90 dark:bg-[#1d192b] text-[#29253a] dark:text-white shadow-sm transition-transform active:scale-95"
            >
              <span
                className={`absolute h-0.5 w-4 bg-current transition-transform duration-300 ${
                  isOpen ? 'rotate-45' : '-translate-y-[3.5px]'
                }`}
              />
              <span
                className={`absolute h-0.5 w-4 bg-current transition-transform duration-300 ${
                  isOpen ? '-rotate-45' : 'translate-y-[3.5px]'
                }`}
              />
            </button>
          </div>
        </div>
      </header>

      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation menu"
          className="fixed inset-0 z-overlay flex flex-col overflow-y-auto bg-gradient-to-b from-[#fcf8ee] to-[#fcefee] dark:from-[#171422] dark:to-[#1f1a2c] lg:hidden transition-opacity duration-200"
        >
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#e5dfef] dark:border-[#4b4268] bg-[#fcf8ee]/95 dark:bg-[#171422]/95 px-4 py-4 backdrop-blur-md">
            <Link href="/" onClick={() => setIsOpen(false)} aria-label="Unfoldinn home">
              <Logo size="sm" variant={isDark ? 'dark' : 'light'} showTagline={false} />
            </Link>
            <div className="flex items-center gap-2">
              <ThemeToggle variant="icon" />
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close menu"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-[#e5dfef] dark:border-[#4b4268] bg-white dark:bg-[#1d192b] text-[#29253a] dark:text-white shadow-sm"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <nav className="flex flex-1 flex-col justify-between px-6 py-8" aria-label="Mobile">
            <div className="space-y-3">
              <Link
                href="/"
                onClick={() => setIsOpen(false)}
                className="block rounded-2xl px-4 py-3 font-wix-display text-2xl font-medium text-[#29253a] dark:text-white hover:bg-white/70 dark:hover:bg-white/10"
              >
                Home
              </Link>
              {navLinks.map((link) => (
                <Link
                  key={link.path}
                  href={link.path}
                  onClick={() => setIsOpen(false)}
                  className={`block rounded-2xl px-4 py-3 font-wix-display text-2xl font-medium transition-colors ${
                    isActive(link.path)
                      ? 'bg-white dark:bg-[#262138] text-[#29253a] dark:text-white'
                      : 'text-[#29253a]/80 dark:text-[#c9c3d5] hover:bg-white/60 dark:hover:bg-white/10 hover:text-[#29253a] dark:hover:text-white'
                  }`}
                >
                  {link.name}
                </Link>
              ))}
            </div>

            <div className="mt-8 space-y-3 border-t border-[#e5dfef] dark:border-[#4b4268] pt-6">
              {isAuthenticated ? (
                <Link
                  href="/dashboard"
                  onClick={() => setIsOpen(false)}
                  className="flex w-full items-center justify-center gap-2.5 rounded-full border border-[#29253a]/20 dark:border-[#4b4268] bg-white dark:bg-[#1d192b] px-6 py-3 font-wix-text text-sm font-semibold text-[#29253a] dark:text-white"
                >
                  {user?.avatar && !avatarFailed ? (
                    <img
                      src={user.avatar}
                      alt={firstName}
                      onError={() => setAvatarFailed(true)}
                      className="h-6 w-6 rounded-full object-cover ring-1 ring-[#e39a5d]/40 shrink-0"
                    />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#f6b47d]/30 text-[10px] font-bold text-[#29253a] dark:text-[#f6b47d] shrink-0">
                      {firstName.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span>Go to Dashboard ({firstName})</span>
                </Link>
              ) : (
                <Link
                  href="/login"
                  onClick={() => setIsOpen(false)}
                  className="flex w-full items-center justify-center rounded-full border border-[#29253a]/20 dark:border-[#4b4268] bg-white dark:bg-[#1d192b] px-6 py-3.5 font-wix-text text-sm font-semibold text-[#29253a] dark:text-white"
                >
                  Sign In
                </Link>
              )}
              <Link
                href="/book"
                onClick={() => setIsOpen(false)}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#29253a] px-6 py-3.5 font-wix-text text-sm font-semibold text-white"
              >
                <span>Start a conversation</span>
                <img
                  src="/icons/arrow-right-circle-nav.svg"
                  alt=""
                  width={18}
                  height={18}
                  aria-hidden="true"
                />
              </Link>
            </div>
          </nav>
        </div>
      )}
    </>
  );
}
