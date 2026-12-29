'use client';

import { usePathname } from 'next/navigation';
import Navbar from './Navbar';
import Footer from './Footer';
import WhatsAppButton from './WhatsAppButton';
import { UserAuthProvider } from '../context/UserAuthContext';
import { ThemeProvider } from '../context/ThemeContext';
import { ToastProvider } from '../context/ToastContext';
import CommandPalette from './ui/CommandPalette';
import ScrollProgressBar from './ui/ScrollProgressBar';

export default function LayoutShell({ children }) {
  const pathname = usePathname();
  const isAdmin = pathname?.startsWith('/admin');

  if (isAdmin) {
    return (
      <ThemeProvider>
        <ToastProvider>
          <div className="min-h-screen bg-[#F7F9FB] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
            {children}
          </div>
        </ToastProvider>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <ToastProvider>
        <UserAuthProvider>
          <ScrollProgressBar />
          <CommandPalette />
          <div className="public-site flex min-h-[100dvh] flex-col">
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[200] focus:rounded-full focus:bg-[#29253a] focus:px-5 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
            >
              Skip to main content
            </a>
            <Navbar />
            <main id="main-content" tabIndex={-1} className="flex-grow focus:outline-none">
              {children}
            </main>
            <Footer />
            <WhatsAppButton />
          </div>
        </UserAuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
