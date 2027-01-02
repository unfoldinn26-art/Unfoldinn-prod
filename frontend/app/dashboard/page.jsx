'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  Calendar,
  Clock,
  CheckCircle2,
  ArrowUpRight,
  CreditCard,
  LogOut,
  Edit3,
  ShieldCheck,
  Layers,
  Video,
  MessageSquare,
  Bell,
  Star
} from 'lucide-react';
import { useUserAuth } from '../../context/UserAuthContext';
import { useToast } from '../../context/ToastContext';
import { DashboardSkeleton, TableSkeleton } from '../../components/ui/Skeleton';
import HoldToConfirmButton from '../../components/ui/HoldToConfirmButton';
import ActionButton from '../../components/ui/ActionButton';
import {
  getMySessionsAndSubscriptions,
  updateMySessionReflection,
  getSubscriptionPlans,
  createPaymentOrder,
  generateIdempotencyKey,
  exportMyDpdpData,
  eraseMyDpdpAccount,
  getMyMessageThreads,
  getMyNotifications,
  getMyReviews
} from '../../lib/api';
import { openCashfreeCheckout } from '../../lib/cashfreeClient';
import { formatIstDateDisplay } from '../../lib/istDate';
import {
  MenteeMessagesPanel,
  MenteeNotificationsPanel,
  MenteeReviewPanel
} from '../../components/dashboard/MenteePlatformPanels';

const STATUS_BADGE_STYLES = {
  completed: 'bg-sprout-soft text-sprout-deep border-sprout-border',
  confirmed: 'bg-sky-soft text-sky-deep border-sky-border',
  cancelled: 'bg-signal-soft text-signal-deep border-signal/30',
  pending: 'bg-amber-50 text-amber-800 border-amber-200'
};

const VALID_TABS = new Set(['sessions', 'messages', 'notifications', 'reviews', 'plans', 'receipts']);

function formatIstShortDate(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return formatIstDateDisplay(value.slice(0, 10), { month: 'short', includeYear: true });
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata'
  });
}

function MenteeDashboardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const requestedTab = searchParams.get('tab');
  const {
    user,
    loading: authLoading,
    isAuthenticated,
    isOnboarded,
    remainingCredits,
    activeSubscription,
    refreshUser,
    logout
  } = useUserAuth();

  const [activeTab, setActiveTab] = useState(
    requestedTab && VALID_TABS.has(requestedTab) ? requestedTab : 'sessions'
  );
  const [sessions, setSessions] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [plans, setPlans] = useState([]);
  const [messageThreads, setMessageThreads] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [myReviews, setMyReviews] = useState([]);
  const [loadingData, setLoadingData] = useState(true);
  const [dashboardError, setDashboardError] = useState('');

  // Reflection / 7-Day Next Step update state
  const [editingSessionId, setEditingSessionId] = useState(null);
  const [reflectionDraft, setReflectionDraft] = useState({
    actionStatus: 'not-started',
    studentReflection: '',
    feedback: ''
  });
  const [savingReflection, setSavingReflection] = useState(false);
  const [reflectionSavedMsg, setReflectionSavedMsg] = useState('');
  const [reflectionErrorMsg, setReflectionErrorMsg] = useState('');

  // Subscription & pending booking checkout + DPDP feedback state
  const isBuyingPlanRef = useRef(false);
  const isPayingBookingRef = useRef(false);
  const reflectionTimerRef = useRef(null);
  const [buyingPlanCode, setBuyingPlanCode] = useState(null);
  const [payingBookingId, setPayingBookingId] = useState(null);
  const [checkoutError, setCheckoutError] = useState('');
  const [dpdpExporting, setDpdpExporting] = useState(false);
  const [dpdpErasing, setDpdpErasing] = useState(false);
  const [dpdpError, setDpdpError] = useState('');
  const [confirmEraseOpen, setConfirmEraseOpen] = useState(false);
  const [eraseConfirmEmail, setEraseConfirmEmail] = useState('');
  const [expandedNotes, setExpandedNotes] = useState({});

  const tabRefs = useRef([]);

  useEffect(() => {
    if (requestedTab && VALID_TABS.has(requestedTab)) {
      setActiveTab(requestedTab);
    }
  }, [requestedTab]);

  useEffect(() => {
    return () => {
      if (reflectionTimerRef.current) clearTimeout(reflectionTimerRef.current);
    };
  }, []);

  const handleDownloadMyData = async () => {
    setDpdpExporting(true);
    setDpdpError('');
    try {
      const res = await exportMyDpdpData();
      const blob = new Blob([JSON.stringify(res.dpdpSummary, null, 2)], {
        type: 'application/json'
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `unfoldinn-dpdp-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDpdpError(err.message || 'Could not export your data summary.');
    } finally {
      setDpdpExporting(false);
    }
  };

  const handleEraseMyAccount = async () => {
    const normalizedInput = eraseConfirmEmail.trim().toLowerCase();
    const expectedEmail = String(user?.email || '').trim().toLowerCase();
    if (!normalizedInput || normalizedInput !== expectedEmail) {
      setDpdpError('Please type your exact account email address to confirm permanent erasure.');
      return;
    }
    setDpdpErasing(true);
    setDpdpError('');
    try {
      await eraseMyDpdpAccount({ confirmEmail: user.email, confirmErasure: true });
      await logout({ revoke: false });
      router.replace('/?erased=true');
    } catch (err) {
      setDpdpError(err.message || 'Could not process account erasure.');
      setDpdpErasing(false);
    }
  };

  useEffect(() => {
    if (!authLoading) {
      if (!isAuthenticated) {
        router.replace('/login?next=/dashboard');
      } else if (!isOnboarded) {
        router.replace('/onboarding?next=/dashboard');
      }
    }
  }, [authLoading, isAuthenticated, isOnboarded, router]);

  const loadDashboardData = async () => {
    setLoadingData(true);
    setDashboardError('');
    try {
      const [myData, plansRes, threadsRes, notifRes, reviewsRes] = await Promise.all([
        getMySessionsAndSubscriptions(),
        getSubscriptionPlans(),
        getMyMessageThreads().catch(() => ({ data: [] })),
        getMyNotifications().catch(() => ({ data: [], unreadCount: 0 })),
        getMyReviews().catch(() => ({ data: [] }))
      ]);
      setSessions(myData.sessions || []);
      setSubscriptions(myData.subscriptions || []);
      setTransactions(myData.transactions || []);
      setPlans((plansRes.data || []).filter((p) => p.code !== 'SINGLE_SESSION'));
      setMessageThreads(threadsRes.data || []);
      setNotifications(notifRes.data || []);
      setUnreadNotifications(notifRes.unreadCount || 0);
      setMyReviews(reviewsRes.data || []);
    } catch (err) {
      console.error('Failed to load dashboard data:', err);
      setDashboardError(err.message || 'Could not load your dashboard right now. Please try again.');
    } finally {
      setLoadingData(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated && isOnboarded) {
      loadDashboardData();
    }
  }, [isAuthenticated, isOnboarded]);

  const handleOpenReflectionEditor = (session) => {
    setEditingSessionId(session._id);
    setReflectionDraft({
      actionStatus: session.actionStatus || 'not-started',
      studentReflection: session.studentReflection || '',
      feedback: session.feedback || ''
    });
    setReflectionSavedMsg('');
    setReflectionErrorMsg('');
  };

  const handleSaveReflection = async (sessionId) => {
    const previousSessions = sessions;
    const draftSnapshot = { ...reflectionDraft };
    setSavingReflection(true);
    setReflectionSavedMsg('Progress saved');
    setReflectionErrorMsg('');
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, menteeReflection: draftSnapshot } : s))
    );
    try {
      await updateMySessionReflection(sessionId, draftSnapshot);
      toast('Reflection progress saved', { variant: 'success' });
      if (reflectionTimerRef.current) clearTimeout(reflectionTimerRef.current);
      reflectionTimerRef.current = setTimeout(() => {
        setEditingSessionId(null);
        setReflectionSavedMsg('');
      }, 900);
    } catch (err) {
      setSessions(previousSessions);
      setReflectionSavedMsg('');
      const msg = err.message || 'Could not save reflection. Please try again.';
      setReflectionErrorMsg(msg);
      toast(msg, { variant: 'error' });
    } finally {
      setSavingReflection(false);
    }
  };

  const handlePurchaseSubscriptionPlan = async (plan) => {
    if (isBuyingPlanRef.current) return;
    isBuyingPlanRef.current = true;
    setBuyingPlanCode(plan.code);
    setCheckoutError('');

    try {
      const idempKey = generateIdempotencyKey(`sub_${plan.code}`);
      const orderRes = await createPaymentOrder(
        {
          purpose: 'subscription_purchase',
          planCode: plan.code
        },
        idempKey
      );

      const { orderId, paymentSessionId, environment } = orderRes.data || {};
      if (orderRes.alreadyPaid || orderRes.data?.alreadyPaid) {
        await refreshUser();
        await loadDashboardData();
        router.push(`/book/status?order_id=${encodeURIComponent(orderId || '')}`);
        return;
      }

      await openCashfreeCheckout({
        paymentSessionId,
        environment,
        returnUrl: `${window.location.origin}/book/status?order_id=${encodeURIComponent(orderId || '')}`
      });
    } catch (err) {
      setCheckoutError(err.message || 'Unable to start subscription checkout.');
    } finally {
      isBuyingPlanRef.current = false;
      setBuyingPlanCode(null);
    }
  };

  const handleCompletePendingPayment = async (session) => {
    const bookingId = session?._id || session?.id;
    if (!bookingId || isPayingBookingRef.current) return;
    isPayingBookingRef.current = true;
    setPayingBookingId(bookingId);
    setDashboardError('');

    try {
      const idempKey = generateIdempotencyKey(`retry_bk_${bookingId}`);
      const orderRes = await createPaymentOrder(
        {
          bookingId,
          purpose: 'single_booking',
          planCode: 'SINGLE_SESSION'
        },
        idempKey
      );

      const { orderId, paymentSessionId, environment } = orderRes.data || {};
      if (orderRes.alreadyPaid || orderRes.data?.alreadyPaid) {
        toast('Session payment already confirmed!', { variant: 'success' });
        await refreshUser();
        await loadDashboardData();
        return;
      }

      await openCashfreeCheckout({
        paymentSessionId,
        environment,
        returnUrl: `${window.location.origin}/book/status?order_id=${encodeURIComponent(orderId || '')}&booking_id=${encodeURIComponent(bookingId)}`
      });
    } catch (err) {
      const msg = err.message || 'Unable to open payment checkout. Please try again.';
      setDashboardError(msg);
      toast(msg, { variant: 'error' });
    } finally {
      isPayingBookingRef.current = false;
      setPayingBookingId(null);
    }
  };

  const tabs = [
    { id: 'sessions', label: 'My Sessions', count: sessions.length, icon: Calendar },
    { id: 'messages', label: 'Messages', count: messageThreads.length, icon: MessageSquare },
    { id: 'notifications', label: 'Notifications', count: unreadNotifications, highlightCount: unreadNotifications > 0, icon: Bell },
    { id: 'reviews', label: 'Session Review', count: null, icon: Star },
    { id: 'plans', label: 'Plans & Packs', count: null, icon: Layers },
    { id: 'receipts', label: 'Receipts', count: transactions.length, icon: CreditCard }
  ];

  const handleTabKeyDown = (e, idx) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const nextIdx = (idx + 1) % tabs.length;
      setActiveTab(tabs[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prevIdx = (idx - 1 + tabs.length) % tabs.length;
      setActiveTab(tabs[prevIdx].id);
      tabRefs.current[prevIdx]?.focus();
    }
  };

  if (authLoading || !user) {
    return <DashboardSkeleton />;
  }

  const latestActionSession = sessions.find((s) => s.actionAgreed && s.status !== 'cancelled');
  const completedCount = sessions.filter((s) => s.status === 'completed').length;
  const profileMeta = [user.whereCurrently || 'Participant', user.institutionOrOrg, user.city, user.phone]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="min-h-screen bg-paper pt-24 sm:pt-28 md:pt-32 pb-16 sm:pb-24">
      <div className="page-x max-w-6xl mx-auto">
        {/* Crisp White Workspace Header */}
        <header className="rounded-2xl border border-line bg-white dark:bg-[#1d192b] p-6 sm:p-8 mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-center gap-4 sm:gap-5 min-w-0">
            <div
              aria-hidden={!user.avatar}
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden bg-paper-2 border border-line text-ink flex items-center justify-center font-wix-display text-2xl sm:text-3xl font-semibold shrink-0"
            >
              {user.avatar ? (
                <img
                  src={user.avatar}
                  alt={user.name || 'Profile'}
                  className="w-full h-full object-cover"
                />
              ) : (
                user.name?.charAt(0).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-signal-deep font-semibold">
                {user.userType === 'parent'
                  ? 'Parent / Guardian'
                  : user.userType === 'institution'
                  ? 'Institution Workspace'
                  : user.userType === 'other'
                  ? 'Personal Workspace'
                  : 'Student Workspace'}
              </p>
              <h1 className="font-wix-display text-3xl sm:text-4xl text-ink dark:text-white font-semibold tracking-tight truncate mt-0.5">
                {user.name}
              </h1>
              <p className="font-wix-text text-sm sm:text-base text-ink-2 dark:text-[#c9c3d5] mt-1 truncate">
                {profileMeta}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              href="/onboarding?next=/dashboard"
              className="btn-editorial-outline"
            >
              <Edit3 className="w-4 h-4" aria-hidden="true" />
              <span>Edit Profile</span>
            </Link>

            <Link
              href="/book"
              className="btn-editorial"
            >
              <span>
                {remainingCredits > 0
                  ? `Book Session (${remainingCredits} Credit${remainingCredits === 1 ? '' : 's'})`
                  : 'Book Next Session'}
              </span>
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
        </header>

        {dashboardError && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3 text-sm text-rose-800"
          >
            <span>{dashboardError}</span>
            <button
              type="button"
              onClick={loadDashboardData}
              className="px-4 py-1.5 rounded-full border border-rose-300 bg-white text-xs font-semibold text-rose-800 hover:bg-rose-100"
            >
              Retry
            </button>
          </div>
        )}

        {/* Elevated Interactive KPI Cards */}
        <section aria-label="Mentoring overview" className="mb-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card 1: Mentoring Sessions */}
            <button
              type="button"
              onClick={() => setActiveTab('sessions')}
              onPointerMove={(e) => {
                if (e.pointerType === 'touch') return;
                const r = e.currentTarget.getBoundingClientRect();
                e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
                e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
              }}
              className="spotlight-card group text-left rounded-2xl border border-line dark:!border-white/12 bg-white dark:!bg-[#1d192b] p-5 shadow-sm hover:border-[#D97724]/50 dark:hover:!border-[#f6b47d]/50 flex flex-col justify-between gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#f5f0ff] dark:!bg-[#2d2547] text-[#765c9c] dark:!text-[#c7b1ea]">
                    <Calendar className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted dark:!text-[#b4acc6]">
                    Mentoring Sessions
                  </span>
                </div>
                <span className="rounded-full bg-paper-2 dark:!bg-white/10 border border-line/60 dark:!border-white/10 px-2.5 py-0.5 text-[11px] font-medium text-ink-2 dark:!text-[#e5dfef] tabular-nums">
                  {completedCount} completed
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-wix-display text-3xl font-semibold text-ink dark:!text-white tabular-nums leading-none">
                  {sessions.length}
                </p>
                <span className="text-xs font-medium text-muted dark:!text-[#b4acc6] group-hover:text-ink dark:group-hover:!text-white transition-colors">
                  View history →
                </span>
              </div>
            </button>

            {/* Card 2: Session Credits */}
            <button
              type="button"
              onClick={() => (remainingCredits > 0 ? router.push('/book') : setActiveTab('plans'))}
              onPointerMove={(e) => {
                if (e.pointerType === 'touch') return;
                const r = e.currentTarget.getBoundingClientRect();
                e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
                e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
              }}
              className="spotlight-card group text-left rounded-2xl border border-line dark:!border-white/12 bg-white dark:!bg-[#1d192b] p-5 shadow-sm hover:border-[#D97724]/50 dark:hover:!border-[#f6b47d]/50 flex flex-col justify-between gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sprout-soft dark:!bg-emerald-500/20 text-sprout-deep dark:!text-emerald-300">
                    <Layers className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted dark:!text-[#b4acc6]">
                    Session Credits
                  </span>
                </div>
                <span className="rounded-full bg-paper-2 dark:!bg-white/10 border border-line/60 dark:!border-white/10 px-2.5 py-0.5 text-[11px] font-medium text-ink-2 dark:!text-[#e5dfef] truncate max-w-[140px]">
                  {activeSubscription ? activeSubscription.planName : 'Pay-per-session'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <p
                  className={`font-wix-display text-3xl font-semibold tabular-nums leading-none ${
                    remainingCredits > 0
                      ? 'text-sprout-deep dark:!text-emerald-300'
                      : 'text-ink dark:!text-white'
                  }`}
                >
                  {remainingCredits}
                </p>
                <span className="text-xs font-medium text-muted dark:!text-[#b4acc6] group-hover:text-ink dark:group-hover:!text-white transition-colors">
                  {remainingCredits > 0 ? 'Redeem now →' : 'Add credits →'}
                </span>
              </div>
            </button>

            {/* Card 3: Mentorship Plan */}
            <div
              onPointerMove={(e) => {
                if (e.pointerType === 'touch') return;
                const r = e.currentTarget.getBoundingClientRect();
                e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`);
                e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`);
              }}
              className="spotlight-card rounded-2xl border border-line dark:!border-white/12 bg-white dark:!bg-[#1d192b] p-5 shadow-sm hover:border-[#D97724]/50 dark:hover:!border-[#f6b47d]/50 flex flex-col justify-between gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100/80 dark:!bg-[#D97724]/25 text-[#B56727] dark:!text-[#f6b47d]">
                    <Star className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted dark:!text-[#b4acc6]">
                    Mentorship Plan
                  </span>
                </div>
                <span className="rounded-full bg-amber-100/80 dark:!bg-[#D97724]/25 px-2.5 py-0.5 text-[11px] font-semibold text-[#9A4E10] dark:!text-[#f6b47d]">
                  {activeSubscription ? 'Active' : 'Popular'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-wix-display text-base font-semibold text-ink dark:!text-white truncate">
                    {activeSubscription ? activeSubscription.planName : '4 Sessions / Month'}
                  </p>
                  <p className="text-[11px] text-muted dark:!text-[#b4acc6] truncate mt-0.5">
                    {activeSubscription
                      ? `Valid until ${formatIstShortDate(activeSubscription.expiresAt)}`
                      : 'Structured monthly guidance'}
                  </p>
                </div>
                {activeSubscription ? (
                  <Link
                    href="/book"
                    className="inline-flex items-center gap-1 rounded-full bg-ink dark:!bg-[#f6b47d] px-3.5 py-1.5 text-xs font-semibold text-white dark:!text-[#1e1b2e] hover:opacity-90 transition-opacity shrink-0"
                  >
                    Use Credit →
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab('plans')}
                    className="inline-flex items-center gap-1 rounded-full bg-amber-100/90 dark:!bg-[#f6b47d]/20 border border-[#D97724]/30 dark:!border-[#f6b47d]/40 px-3.5 py-1.5 text-xs font-semibold text-[#9A4E10] dark:!text-[#f6b47d] hover:bg-amber-200/80 dark:hover:!bg-[#f6b47d]/30 transition-colors shrink-0"
                  >
                    View Plans →
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Active 7-Day Commitment Banner (Focused Single Callout) */}
        {latestActionSession && (
          <section
            aria-label="Active 7-Day Next Step"
            className="mb-6 rounded-2xl border border-line border-l-4 border-l-sprout bg-white p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4"
          >
            <div className="space-y-1 min-w-0">
              <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-sprout-deep font-semibold">
                <span className="w-2 h-2 rounded-full bg-sprout inline-block" aria-hidden="true" />
                <span>Active 7-Day Next Step · Session #{latestActionSession.sessionNumber || 1}</span>
              </div>
              <h2 className="font-wix-display text-lg sm:text-xl font-semibold text-ink">
                {latestActionSession.actionAgreed}
              </h2>
              {latestActionSession.followUpDate && (
                <p className="text-xs text-ink-2">
                  Target review:{' '}
                  <strong className="text-ink">
                    {formatIstShortDate(latestActionSession.followUpDate)}
                  </strong>
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setActiveTab('sessions');
                handleOpenReflectionEditor(latestActionSession);
              }}
              className="btn-editorial-outline text-xs py-2.5 px-5 shrink-0"
            >
              Update 7-Day Progress
            </button>
          </section>
        )}

        {/* Accessible Workspace Tabs — Segmented Pill Rail with Sliding Indicator */}
        <div
          role="tablist"
          aria-label="Mentee dashboard sections"
          className="mb-6 flex items-center gap-1 rounded-2xl border border-line/80 dark:!border-white/12 bg-white/85 dark:!bg-[#1b1729] p-1.5 shadow-sm overflow-x-auto no-scrollbar"
        >
          {tabs.map((tab, idx) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`relative inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-white dark:!text-[#1e1b2e]'
                    : 'text-muted hover:text-ink dark:!text-[#b4acc6] dark:hover:!text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="dashboard-active-tab"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-ink dark:!bg-[#f6b47d] shadow-sm"
                  />
                )}
                <Icon
                  className={`relative z-10 w-4 h-4 transition-colors ${
                    active ? 'text-[#f6b47d] dark:!text-[#1e1b2e]' : 'text-muted dark:!text-[#988fb0]'
                  }`}
                  aria-hidden="true"
                />
                <span className="relative z-10">{tab.label}</span>
                {tab.count !== null && tab.count > 0 && (
                  <span
                    className={`relative z-10 px-1.5 py-0.5 rounded-full font-mono text-[10px] leading-none tabular-nums ${
                      tab.highlightCount
                        ? active
                          ? 'bg-white/20 text-white dark:!bg-[#1e1b2e]/20 dark:!text-[#1e1b2e] font-bold'
                          : 'bg-signal-soft dark:!bg-[#D97724]/25 text-signal-deep dark:!text-[#f6b47d] font-bold'
                        : active
                        ? 'bg-white/20 text-white dark:!bg-[#1e1b2e]/20 dark:!text-[#1e1b2e]'
                        : 'bg-paper-2 dark:!bg-white/10 text-ink-2 dark:!text-[#e5dfef]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: MY SESSIONS HISTORY */}
        {activeTab === 'sessions' && (
          <div
            role="tabpanel"
            id="panel-sessions"
            aria-labelledby="tab-sessions"
            className="space-y-4"
          >
            {loadingData ? (
              <div className="rounded-2xl border border-line bg-white dark:bg-[#1d192b] p-6">
                <TableSkeleton rows={3} />
              </div>
            ) : sessions.length === 0 ? (
              <div className="rounded-2xl border border-line bg-white p-8 sm:p-12 text-center max-w-2xl mx-auto space-y-4">
                <Calendar className="w-9 h-9 text-signal-deep mx-auto" aria-hidden="true" />
                <h2 className="font-wix-display text-2xl sm:text-3xl font-semibold text-ink">
                  Your Mentoring Journey Starts Here
                </h2>
                <p className="text-sm text-ink-2 leading-relaxed max-w-md mx-auto">
                  Your profile is ready. Book your first 1-on-1 conversation with Deepak Sir—or explore a 4-session monthly plan—in one click.
                </p>
                <div className="pt-2 flex flex-wrap justify-center gap-3">
                  <Link href="/book" className="btn-editorial text-xs py-3 px-6">
                    <span>Book Your Session Now</span>
                    <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setActiveTab('plans')}
                    className="btn-editorial-outline text-xs py-3 px-6"
                  >
                    Explore 4 Sessions / Month
                  </button>
                </div>
              </div>
            ) : (
              sessions.map((session, idx) => {
                const isEditing = editingSessionId === session._id;
                const displayNum = sessions.length - idx;
                const bookingRef = session._id
                  ? `#${String(session._id).slice(-6).toUpperCase()}`
                  : '';
                const badgeClass =
                  STATUS_BADGE_STYLES[session.status] || 'bg-paper-2 text-ink-2 border-line';
                const modeLabel =
                  session.bookingMode === 'subscription_credit'
                    ? 'Subscription Credit'
                    : session.paymentStatus === 'paid'
                    ? Number(session.paymentAmount) > 0
                      ? `Paid (₹${session.paymentAmount})`
                      : 'Paid'
                    : session.paymentStatus === 'pending'
                    ? Number(session.paymentAmount) > 0
                      ? `Payment Pending (₹${session.paymentAmount})`
                      : 'Payment Pending'
                    : session.paymentStatus === 'failed'
                    ? Number(session.paymentAmount) > 0
                      ? `Payment Failed (₹${session.paymentAmount})`
                      : 'Payment Failed'
                    : 'Introductory · Complimentary';
                const isPaymentPending =
                  session.status === 'pending' &&
                  (session.paymentStatus === 'pending' || session.paymentStatus === 'failed');
                const hasMeetLink =
                  session.meetingLink &&
                  session.meetingLink.startsWith('https://meet.google.com/') &&
                  session.status !== 'cancelled';

                return (
                  <article
                    key={session._id}
                    className="rounded-2xl border border-line bg-white p-5 sm:p-7 space-y-5"
                  >
                    {/* Consolidated Header Row */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-line">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-ink">
                            Session #{displayNum}
                          </span>
                          {bookingRef && (
                            <span className="font-mono text-xs text-muted">
                              · {bookingRef}
                            </span>
                          )}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold capitalize ${badgeClass}`}
                        >
                          {session.status}
                        </span>
                        <span className="text-xs text-muted">· {modeLabel}</span>
                      </div>

                      <time className="text-xs text-muted font-mono">
                        Booked {formatIstShortDate(session.createdAt)}
                      </time>
                    </div>

                    {/* Two-Column Unboxed Body */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                      {/* Left: Topic, Notes, Commitment */}
                      <div className="lg:col-span-8 space-y-4">
                        <div>
                          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                            What We Focused On
                          </p>
                          <h3 className="font-wix-display text-lg sm:text-xl font-medium text-ink mt-1 leading-snug">
                            {session.topic || session.concern || 'Mentoring Conversation'}
                          </h3>
                        </div>

                        {session.usefulGoal && (
                          <div>
                            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                              Desired Outcome
                            </p>
                            <p className="text-sm text-ink-2 mt-0.5 leading-relaxed">
                              {session.usefulGoal}
                            </p>
                          </div>
                        )}

                        {session.sharedNotes && (() => {
                          const noteKey = session._id || session.id || displayNum;
                          const isLong = session.sharedNotes.length > 220;
                          const isExpanded = !!expandedNotes[noteKey];
                          const shownNotes = isLong && !isExpanded
                            ? `${session.sharedNotes.slice(0, 220).trimEnd()}…`
                            : session.sharedNotes;
                          return (
                            <div className="pl-4 border-l-2 border-signal">
                              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-signal-deep font-semibold mb-1">
                                Mentor Summary &amp; Perspective Notes
                              </p>
                              <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">
                                {shownNotes}
                              </p>
                              {isLong && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedNotes((prev) => ({
                                      ...prev,
                                      [noteKey]: !prev[noteKey],
                                    }))
                                  }
                                  className="mt-1 inline-flex min-h-[36px] lg:min-h-[28px] items-center text-xs font-semibold text-signal-deep hover:underline py-1"
                                >
                                  {isExpanded ? 'Show less' : 'Read full notes'}
                                </button>
                              )}
                            </div>
                          );
                        })()}

                        {session.actionAgreed && (
                          <div className="pl-4 border-l-2 border-sprout">
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-sprout-deep font-semibold">
                                Agreed 7-Day Next Step
                              </p>
                              <span className="font-mono text-[10px] uppercase text-sprout-deep font-semibold">
                                {session.actionStatus || 'not-started'}
                              </span>
                            </div>
                            <p className="text-sm font-medium text-ink">{session.actionAgreed}</p>
                          </div>
                        )}

                        {session.studentReflection && !isEditing && (
                          <div className="pl-4 border-l-2 border-line">
                            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted mb-1">
                              Your 7-Day Reflection
                            </p>
                            <p className="text-xs sm:text-sm text-ink-2 leading-relaxed whitespace-pre-wrap">
                              {session.studentReflection}
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Right: Schedule & Primary Join Action */}
                      <div className="lg:col-span-4 lg:border-l lg:border-line lg:pl-6 pt-4 lg:pt-0 border-t lg:border-t-0 border-line flex flex-col justify-between gap-4">
                        <div className="space-y-2 text-xs">
                          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                            Schedule &amp; Meeting
                          </p>
                          {session.preferredDate ? (
                            <p className="text-sm font-semibold text-ink flex items-center gap-2">
                              <Calendar className="w-4 h-4 text-signal-deep shrink-0" aria-hidden="true" />
                              <span>
                                {formatIstDateDisplay(String(session.preferredDate).slice(0, 10), {
                                  weekday: 'short',
                                  month: 'short',
                                  includeYear: true
                                })}
                              </span>
                            </p>
                          ) : (
                            <p className="text-ink-2">Date to be scheduled with mentor</p>
                          )}
                          {session.preferredTime && (
                            <p className="text-ink-2 flex items-center gap-2">
                              <Clock className="w-4 h-4 text-signal-deep shrink-0" aria-hidden="true" />
                              <span>{session.preferredTime}</span>
                            </p>
                          )}
                          <p className="text-[11px] text-muted font-mono">
                            {session.timezone || 'Asia/Kolkata'} (IST, UTC+05:30)
                          </p>
                        </div>

                        <div className="space-y-2.5">
                          {isPaymentPending ? (
                            <div className="space-y-2">
                              <ActionButton
                                status={payingBookingId === (session._id || session.id) ? 'loading' : 'idle'}
                                idleLabel={
                                  Number(session.paymentAmount) > 0
                                    ? `Complete Payment (₹${session.paymentAmount}) →`
                                    : 'Complete Payment →'
                                }
                                loadingLabel="Opening Checkout..."
                                onClick={() => handleCompletePendingPayment(session)}
                                disabled={Boolean(payingBookingId)}
                                className="w-full min-h-[44px] py-2.5 px-4 rounded-full bg-ink dark:!bg-[#f6b47d] text-white dark:!text-[#1e1b2e] text-xs font-semibold hover:opacity-95 transition-opacity shadow-sm"
                              />
                              <p className="text-[11px] text-muted dark:!text-[#b4acc6] text-center leading-snug">
                                Complete payment to lock your slot &amp; receive your Google Meet link.
                              </p>
                            </div>
                          ) : (
                            <>
                              {hasMeetLink ? (
                                <div className="space-y-1.5">
                                  <a
                                    href={session.meetingLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="w-full min-h-[44px] py-2.5 px-4 rounded-full bg-sprout text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-sprout-deep transition-colors"
                                  >
                                    <Video className="w-4 h-4" aria-hidden="true" />
                                    <span>Join Google Meet</span>
                                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                                  </a>
                                  <p className="text-[11px] text-muted break-all text-center font-mono select-all">
                                    {session.meetingLink}
                                  </p>
                                </div>
                              ) : session.status === 'confirmed' ? (
                                <p className="text-[11px] text-ink-2 bg-paper-2 rounded-xl px-3 py-2.5 leading-snug">
                                  Google Meet link will appear here once mentor calendar sync completes.
                                </p>
                              ) : null}

                              <button
                                type="button"
                                onClick={() =>
                                  isEditing
                                    ? setEditingSessionId(null)
                                    : handleOpenReflectionEditor(session)
                                }
                                className="w-full min-h-[44px] py-2.5 px-4 rounded-full border border-line bg-paper hover:bg-paper-2 hover:border-ink/30 text-ink text-xs font-semibold transition-colors"
                              >
                                {isEditing ? 'Close Editor' : 'Update 7-Day Reflection'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Inline 7-Day Next Step & Reflection Editor */}
                    {isEditing && (
                      <div className="pt-5 border-t border-line bg-paper-2/60 p-4 sm:p-5 rounded-xl space-y-4">
                        <h4 className="font-wix-display text-base sm:text-lg font-semibold text-ink">
                          Update 7-Day Progress &amp; Reflection
                        </h4>

                        <div className="max-w-xs">
                          <label
                            htmlFor={`action-status-${session._id}`}
                            className="block font-mono text-[11px] uppercase tracking-wider text-ink-2 mb-1.5"
                          >
                            7-Day Action Status
                          </label>
                          <select
                            id={`action-status-${session._id}`}
                            value={reflectionDraft.actionStatus}
                            onChange={(e) =>
                              setReflectionDraft({ ...reflectionDraft, actionStatus: e.target.value })
                            }
                            className="field bg-white text-sm"
                          >
                            <option value="not-started">Not Started Yet</option>
                            <option value="in-progress">In Progress</option>
                            <option value="done">Done</option>
                            <option value="completed">Completed</option>
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor={`reflection-notes-${session._id}`}
                            className="block font-mono text-[11px] uppercase tracking-wider text-ink-2 mb-1.5"
                          >
                            What did you try, what happened, and what did you learn?
                          </label>
                          <textarea
                            id={`reflection-notes-${session._id}`}
                            rows={3}
                            value={reflectionDraft.studentReflection}
                            onChange={(e) =>
                              setReflectionDraft({
                                ...reflectionDraft,
                                studentReflection: e.target.value
                              })
                            }
                            placeholder="Write your notes or progress before your next conversation with Deepak Sir..."
                            className="field bg-white text-sm"
                          />
                        </div>

                        {reflectionErrorMsg && (
                          <p role="alert" className="text-xs font-medium text-signal-deep">
                            {reflectionErrorMsg}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          {reflectionSavedMsg ? (
                            <span role="status" className="text-xs font-semibold text-sprout-deep">
                              ✓ {reflectionSavedMsg}
                            </span>
                          ) : (
                            <span />
                          )}
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => setEditingSessionId(null)}
                              className="min-h-[44px] px-4 py-2 text-xs font-medium text-ink-2 hover:text-ink"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={savingReflection}
                              onClick={() => handleSaveReflection(session._id)}
                              className="btn-editorial text-xs py-2.5 px-5"
                            >
                              {savingReflection ? 'Saving...' : 'Save Update'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: MONTHLY SUBSCRIPTION & MULTI-SESSION PACKS */}
        {activeTab === 'plans' && (
          <div
            role="tabpanel"
            id="panel-plans"
            aria-labelledby="tab-plans"
            className="space-y-6"
          >
            <div className="max-w-2xl">
              <p className="eyebrow text-signal-deep mb-1.5">Multi-Session &amp; Monthly Mentorship</p>
              <h2 className="font-wix-display text-2xl sm:text-3xl font-semibold text-ink">
                Subscribe Once. Book Any Session in One Click.
              </h2>
              <p className="text-sm text-ink-2 mt-2 leading-relaxed">
                Real clarity comes from a rhythm of conversation, action, and review. Choose a monthly 4-session subscription or a 90-day transition pack to unlock instant credit bookings.
              </p>
            </div>

            {checkoutError && (
              <div
                role="alert"
                className="p-4 rounded-xl bg-signal-soft border border-signal/40 text-signal-deep text-xs font-medium"
              >
                {checkoutError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {plans.map((plan) => (
                <div
                  key={plan._id}
                  className={`rounded-2xl p-6 sm:p-8 flex flex-col justify-between bg-white ${
                    plan.isPopular ? 'border-2 border-signal' : 'border border-line'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="font-mono text-[11px] uppercase tracking-widest text-signal-deep font-semibold">
                        {plan.subtitle || `${plan.sessionsCount} Sessions`}
                      </span>
                      {plan.badgeText && (
                        <span className="px-3 py-1 rounded-full bg-signal-soft text-signal-deep text-xs font-bold">
                          {plan.badgeText}
                        </span>
                      )}
                    </div>

                    <h3 className="font-wix-display text-2xl font-semibold text-ink">{plan.name}</h3>
                    <p className="text-sm text-ink-2 mt-2 leading-relaxed">{plan.description}</p>

                    <div className="mt-5 pt-5 border-t border-line flex items-baseline gap-3">
                      <span className="font-wix-display text-3xl sm:text-4xl font-semibold text-ink tabular-nums">
                        ₹{plan.price}
                      </span>
                      {plan.originalPrice && plan.originalPrice > plan.price && (
                        <span className="text-sm text-muted line-through tabular-nums">
                          ₹{plan.originalPrice}
                        </span>
                      )}
                      <span className="text-xs text-ink-2 font-mono tabular-nums">
                        · ₹{Math.round(plan.price / plan.sessionsCount)} / session
                      </span>
                    </div>

                    <ul className="mt-5 space-y-2.5">
                      {(plan.features || []).map((feat, i) => (
                        <li key={i} className="flex items-start gap-2.5 text-sm text-ink-2">
                          <CheckCircle2
                            className="w-4 h-4 text-sprout-deep shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-7 pt-5 border-t border-line">
                    <button
                      type="button"
                      disabled={buyingPlanCode === plan.code}
                      onClick={() => handlePurchaseSubscriptionPlan(plan)}
                      className="btn-editorial w-full justify-center py-3 text-sm disabled:opacity-50"
                    >
                      <span>
                        {buyingPlanCode === plan.code
                          ? 'Opening Secure Checkout...'
                          : `Activate ${plan.sessionsCount} Session Credits (₹${plan.price})`}
                      </span>
                      <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: SUBSCRIPTIONS & PAYMENT RECEIPTS */}
        {activeTab === 'receipts' && (
          <div
            role="tabpanel"
            id="panel-receipts"
            aria-labelledby="tab-receipts"
            className="space-y-6"
          >
            <div className="rounded-2xl border border-line bg-white p-6 sm:p-7">
              <h2 className="font-wix-display text-xl font-semibold text-ink mb-4">
                My Subscription Packages
              </h2>
              {subscriptions.length === 0 ? (
                <p className="text-sm text-ink-2">No subscription packages purchased yet.</p>
              ) : (
                <div className="divide-y divide-line">
                  {subscriptions.map((sub) => (
                    <div
                      key={sub._id}
                      className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-ink text-sm">{sub.planName}</span>
                          <span
                            className={`text-[11px] px-2.5 py-0.5 rounded-full font-semibold capitalize ${
                              sub.status === 'active'
                                ? 'bg-sprout-soft text-sprout-deep'
                                : 'bg-paper-2 text-ink-2'
                            }`}
                          >
                            {sub.status}
                          </span>
                        </div>
                        <p className="text-xs text-ink-2 mt-1">
                          Credits: <strong className="text-ink">{sub.remainingCredits} remaining</strong> of{' '}
                          {sub.totalCredits} total
                          {sub.expiresAt
                            ? ` · Valid until ${new Date(sub.expiresAt).toLocaleDateString('en-IN')}`
                            : ''}
                        </p>
                      </div>
                      <div className="font-mono text-sm font-semibold text-ink tabular-nums">
                        ₹{sub.amountPaid}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-line bg-white p-6 sm:p-7">
              <h2 className="font-wix-display text-xl font-semibold text-ink mb-4">
                Payment Receipts
              </h2>
              {transactions.length === 0 ? (
                <p className="text-sm text-ink-2">No online payment transactions recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-line text-muted font-mono text-[11px] uppercase">
                        <th className="py-3 pr-4">Date</th>
                        <th className="py-3 pr-4">Order ID</th>
                        <th className="py-3 pr-4">Type</th>
                        <th className="py-3 pr-4">Amount</th>
                        <th className="py-3 pr-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {transactions.map((tx) => {
                        const paidAmt = tx.paidAmount ?? tx.paymentOrder?.paidAmount ?? tx.expectedAmount ?? tx.paymentOrder?.expectedAmount ?? 0;
                        const purposeLabel = (tx.purpose || tx.paymentOrder?.purpose || 'payment').replace(/_/g, ' ');
                        const planLabel = tx.planCode || tx.paymentOrder?.planCode || 'Session';
                        const txDate = tx.paidAt || tx.paymentOrder?.paidAt || tx.createdAt;
                        const txStatus = String(tx.status || tx.orderStatus || '').toUpperCase();
                        const statusClass =
                          txStatus === 'PAID' || txStatus === 'SUCCESS'
                            ? 'bg-sprout-soft text-sprout-deep'
                            : txStatus === 'FAILED' || txStatus === 'CANCELLED'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-amber-50 text-amber-800';
                        return (
                          <tr key={tx._id || tx.id}>
                            <td className="py-3.5 pr-4 text-ink-2 whitespace-nowrap">
                              {formatIstShortDate(txDate)}
                            </td>
                            <td className="py-3.5 pr-4 font-mono text-xs text-ink">
                              {tx.cashfreeOrderId || tx.orderId || '—'}
                            </td>
                            <td className="py-3.5 pr-4 text-ink-2 capitalize">
                              {purposeLabel} ({planLabel})
                            </td>
                            <td className="py-3.5 pr-4 font-semibold text-ink tabular-nums">
                              ₹{paidAmt}
                            </td>
                            <td className="py-3.5 pr-4">
                              <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusClass}`}>
                                {txStatus || 'RECORDED'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: DIRECT MENTOR MESSAGES */}
        {activeTab === 'messages' && (
          <div role="tabpanel" id="panel-messages" aria-labelledby="tab-messages">
            <MenteeMessagesPanel
              threads={messageThreads}
              onThreadsChange={setMessageThreads}
              onRefresh={loadDashboardData}
            />
          </div>
        )}

        {/* TAB 5: IN-APP NOTIFICATIONS */}
        {activeTab === 'notifications' && (
          <div role="tabpanel" id="panel-notifications" aria-labelledby="tab-notifications">
            <MenteeNotificationsPanel
              notifications={notifications}
              onNotificationsChange={(updater) => {
                setNotifications((prev) => {
                  const next = typeof updater === 'function' ? updater(prev) : updater;
                  setUnreadNotifications(next.filter((n) => !n.isRead).length);
                  return next;
                });
              }}
              onRefresh={loadDashboardData}
            />
          </div>
        )}

        {/* TAB 6: SESSION REVIEW */}
        {activeTab === 'reviews' && (
          <div role="tabpanel" id="panel-reviews" aria-labelledby="tab-reviews">
            <MenteeReviewPanel
              myReviews={myReviews}
              sessions={sessions}
              onReviewsChange={setMyReviews}
              onRefresh={loadDashboardData}
            />
          </div>
        )}

        {/* Account Session & DPDP Act 2023 Self-Service Rights */}
        <footer className="mt-12 pt-8 border-t border-line">
          <div className="rounded-2xl border border-line bg-white dark:bg-[#1d192b] p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-wider text-sprout-deep font-semibold">
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>Account &amp; DPDP Act 2023 Privacy Rights</span>
              </div>
              <h2 className="font-wix-display text-xl font-semibold text-ink dark:text-white">
                Full Control Over Your Account &amp; Data
              </h2>
              <p className="font-wix-text text-sm text-ink-2 dark:text-[#c9c3d5] leading-relaxed">
                Sign out safely, download a JSON summary of your personal data (Section 11), or withdraw consent and permanently erase your account (Sections 6(4) &amp; 12).
              </p>
              {dpdpError && (
                <p role="alert" className="text-sm font-medium text-signal-deep pt-1">
                  {dpdpError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  if (await logout()) router.push('/');
                }}
                className="btn-editorial-outline"
              >
                <LogOut className="w-4 h-4" aria-hidden="true" />
                <span>Sign Out</span>
              </button>

              <ActionButton
                status={dpdpExporting ? 'loading' : 'idle'}
                idleLabel="Download My Data"
                loadingLabel="Preparing Summary..."
                onClick={handleDownloadMyData}
                disabled={dpdpExporting}
                className="btn-editorial-outline disabled:opacity-50"
              />

              {!confirmEraseOpen ? (
                <button
                  type="button"
                  onClick={() => {
                    setEraseConfirmEmail('');
                    setDpdpError('');
                    setConfirmEraseOpen(true);
                  }}
                  className="min-h-[48px] px-6 py-3 rounded-full border border-signal/40 text-signal-deep hover:bg-signal-soft font-wix-text text-[14px] font-semibold transition-colors"
                >
                  Erase Account
                </button>
              ) : (
                <div
                  role="alertdialog"
                  aria-label="Confirm permanent account erasure"
                  className="flex flex-col sm:flex-row sm:items-center gap-2 p-3 rounded-2xl bg-signal-soft border border-signal/40 w-full lg:w-auto"
                >
                  <label htmlFor="dpdp-confirm-email" className="sr-only">
                    Type your account email to confirm permanent erasure
                  </label>
                  <input
                    id="dpdp-confirm-email"
                    type="email"
                    value={eraseConfirmEmail}
                    onChange={(e) => setEraseConfirmEmail(e.target.value)}
                    placeholder={`Type ${user.email}`}
                    className="min-h-[40px] px-3 py-1.5 rounded-full bg-white text-ink text-xs border border-line focus:outline-none focus:ring-2 focus:ring-signal/40 w-full sm:w-auto sm:min-w-[200px]"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <HoldToConfirmButton
                      disabled={dpdpErasing || eraseConfirmEmail.trim().toLowerCase() !== String(user.email || '').trim().toLowerCase()}
                      loading={dpdpErasing}
                      onConfirm={handleEraseMyAccount}
                      label="Hold to Erase"
                      holdingLabel="Keep holding..."
                      loadingLabel="Erasing..."
                      className="min-h-[40px] px-4 py-1.5 bg-signal-deep text-white text-xs whitespace-nowrap"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmEraseOpen(false);
                        setEraseConfirmEmail('');
                        setDpdpError('');
                      }}
                      className="min-h-[40px] px-4 py-1.5 rounded-full bg-white text-ink text-xs font-medium border border-line"
                    >
                      Cancel
                    </button>
                    <span className="text-[11px] text-signal-deep/80 font-medium">
                      Hold 1.3s to erase permanently
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default function MenteeDashboardPage() {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <MenteeDashboardContent />
    </Suspense>
  );
}
