'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { getMe } from '../../lib/adminApi';
import AdminSidebar from './AdminSidebar';
import AdminHeader from './AdminHeader';
import { AdminShellSkeleton } from '../ui/Skeleton';

const AdminContext = createContext({
  admin: null,
  isLoading: true,
  refreshAdmin: async () => null
});

export function useAdminContext() {
  return useContext(AdminContext);
}

export function getInitials(name) {
  const parts = String(name || 'Admin').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'A';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const PATH_MAP = {
  payments: 'Payment Gateway & Fees',
  bookings: 'Mentoring Bookings',
  contacts: 'Mentoring Inquiries',
  institutions: 'Institutional Inquiries',
  support: 'Support & Bug Tracker',
  opportunities: 'Curated Opportunities',
  resources: 'Framework Articles',
  testimonials: 'Testimonials',
  newsletter: 'Newsletter Subscribers',
  platform: 'Mentor, DR & Audit',
  settings: 'Settings & Security'
};

const SINGULAR_MAP = {
  opportunities: 'Opportunity',
  resources: 'Resource',
  testimonials: 'Testimonial',
  bookings: 'Booking',
  contacts: 'Inquiry',
  institutions: 'Institution Inquiry',
  support: 'Ticket',
  newsletter: 'Subscriber'
};

export default function AdminShell({ children }) {
  const [admin, setAdmin] = useState(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const pathname = usePathname();

  const isLoginPage = pathname === '/admin/login';

  const refreshAdmin = async () => {
    try {
      const res = await getMe();
      const resolved = res?.data || res?.admin || null;
      setAdmin(resolved);
      return resolved;
    } catch {
      setAdmin(null);
      return null;
    }
  };

  useEffect(() => {
    let cancelled = false;
    const checkAuth = async () => {
      if (isLoginPage) {
        if (!cancelled) setIsLoading(false);
        return;
      }

      try {
        const res = await getMe();
        if (!cancelled) setAdmin(res?.data || res?.admin || null);
      } catch (err) {
        console.error('Auth check failed', err);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    checkAuth();
    return () => {
      cancelled = true;
    };
  }, [pathname, isLoginPage]);

  const contextValue = useMemo(
    () => ({ admin, isLoading, refreshAdmin }),
    [admin, isLoading]
  );

  if (isLoading) {
    return <AdminShellSkeleton />;
  }

  if (isLoginPage) {
    return (
      <AdminContext.Provider value={contextValue}>
        <div className="admin-portal min-h-screen">{children}</div>
      </AdminContext.Provider>
    );
  }

  const getPageTitle = () => {
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length <= 1) return 'Executive Dashboard';

    const section = segments[1];
    const singular = SINGULAR_MAP[section] || section.charAt(0).toUpperCase() + section.slice(1);
    if (segments[2] === 'new') return `Add ${singular}`;
    if (segments[3] === 'edit') return `Edit ${singular}`;

    return PATH_MAP[section] || section.charAt(0).toUpperCase() + section.slice(1);
  };

  return (
    <AdminContext.Provider value={contextValue}>
      <div className="admin-portal flex h-screen overflow-hidden bg-[#F7F9FB] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
        <AdminSidebar admin={admin} isOpen={isSidebarOpen} setIsOpen={setIsSidebarOpen} />

        <div className="flex-1 flex flex-col overflow-hidden">
          <AdminHeader
            admin={admin}
            title={getPageTitle()}
            onMenuClick={() => setIsSidebarOpen(true)}
          />

          <main className="flex-1 overflow-x-hidden overflow-y-auto bg-[#F7F9FB] dark:bg-[#0B0F17] p-4 sm:p-6 lg:p-8">
            {children}
          </main>
        </div>
      </div>
    </AdminContext.Provider>
  );
}
