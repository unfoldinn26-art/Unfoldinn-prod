'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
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

export default function MenteeDashboardPage() {
  const router = useRouter();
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

  const [activeTab, setActiveTab] = useState('sessions');
  const [sessions, setSessions] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [plans, setPlans] = useState([]);
  const [messageThreads, setMessageThreads] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [myReviews, setMyReviews] = useState([]);
  const [loadingData, setLoadingData] = useState(true);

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

  // Subscription checkout & DPDP feedback state
  const isBuyingPlanRef = useRef(false);
  const [buyingPlanCode, setBuyingPlanCode] = useState(null);
  const [checkoutError, setCheckoutError] = useState('');
  const [dpdpExporting, setDpdpExporting] = useState(false);
  const [dpdpErasing, setDpdpErasing] = useState(false);
  const [dpdpError, setDpdpError] = useState('');
  const [confirmEraseOpen, setConfirmEraseOpen] = useState(false);

  const tabRefs = useRef([]);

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
    setDpdpErasing(true);
    setDpdpError('');
    try {
      await eraseMyDpdpAccount();
      logout();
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
    setSavingReflection(true);
    setReflectionSavedMsg('');
    setReflectionErrorMsg('');
    try {
      await updateMySessionReflection(sessionId, reflectionDraft);
      setReflectionSavedMsg('Progress saved');
      await loadDashboardData();
      setTimeout(() => {
        setEditingSessionId(null);
        setReflectionSavedMsg('');
      }, 900);
    } catch (err) {
      setReflectionErrorMsg(err.message || 'Could not save reflection. Please try again.');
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

      const { orderId, paymentSessionId, environment, alreadyPaid } = orderRes.data;
      if (alreadyPaid) {
        await refreshUser();
        await loadDashboardData();
        router.push(`/book/status?order_id=${orderId}`);
        return;
      }

      await openCashfreeCheckout(paymentSessionId, environment);
    } catch (err) {
      setCheckoutError(err.message || 'Unable to start subscription checkout.');
    } finally {
      isBuyingPlanRef.current = false;
      setBuyingPlanCode(null);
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
    return (
      <div className="min-h-screen bg-paper pt-28 pb-20 flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="w-6 h-6 border-2 border-ink border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-muted font-mono uppercase tracking-wider">Loading workspace...</p>
        </div>
      </div>
    );
  }

  const latestActionSession = sessions.find((s) => s.actionAgreed && s.status !== 'cancelled');
  const completedCount = sessions.filter((s) => s.status === 'completed').length;
  const profileMeta = [user.whereCurrently || 'Participant', user.institutionOrOrg, user.city, user.phone]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="min-h-screen bg-paper pt-24 sm:pt-28 md:pt-32 pb-16 sm:pb-24">
      <div className="page-x max-w-6xl mx-auto">
        {/* Compact Workspace Header */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 pb-6">
          <div className="flex items-center gap-4 min-w-0">
            <div
              aria-hidden={!user.avatar}
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl overflow-hidden bg-paper-2 border border-line text-ink flex items-center justify-center font-wix-display text-xl sm:text-2xl font-semibold shrink-0"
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
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-signal-deep font-semibold">
                {user.userType === 'parent' ? 'Parent / Guardian' : 'Student Workspace'}
              </p>
              <h1 className="font-wix-display text-2xl sm:text-3xl text-ink font-semibold tracking-tight truncate">
                {user.name}
              </h1>
              <p className="text-xs sm:text-sm text-ink-2 mt-0.5 truncate">
                {profileMeta}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              href="/onboarding?next=/dashboard"
              className="inline-flex min-h-[44px] items-center gap-1.5 px-4 py-2 rounded-full border border-line bg-white text-xs font-semibold text-ink-2 hover:text-ink hover:border-ink/30 transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Edit Profile</span>
            </Link>

            <Link
              href="/book"
              className="btn-editorial text-xs py-2.5 px-5"
            >
              <span>
                {remainingCredits > 0
                  ? `Book Session (${remainingCredits} Credit${remainingCredits === 1 ? '' : 's'})`
                  : 'Book Next Session'}
              </span>
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </Link>

            <button
              type="button"
              onClick={() => {
                logout();
                router.push('/');
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-muted hover:text-signal-deep transition-colors"
              aria-label="Sign out of Unfoldinn"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        {/* Swiss Hairline Key Metrics Strip (No Nested Cards) */}
        <section aria-label="Mentoring overview" className="mb-6">
          <div className="hairline-grid grid-cols-1 sm:grid-cols-3 rounded-2xl overflow-hidden shadow-xs">
            <div className="bg-white p-4 sm:p-5 flex items-baseline justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                  Mentoring Sessions
                </p>
                <p className="font-wix-display text-2xl sm:text-3xl font-semibold text-ink mt-1 tabular-nums">
                  {sessions.length}
                </p>
              </div>
              <span className="text-xs font-medium text-ink-2 tabular-nums">
                {completedCount} completed
              </span>
            </div>

            <div className="bg-white p-4 sm:p-5 flex items-baseline justify-between gap-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                  Session Credits
                </p>
                <p className="font-wix-display text-2xl sm:text-3xl font-semibold text-sprout-deep mt-1 tabular-nums">
                  {remainingCredits}
                </p>
              </div>
              <span className="text-xs font-medium text-ink-2 text-right truncate max-w-[160px]">
                {activeSubscription ? activeSubscription.planName : 'Pay-per-session'}
              </span>
            </div>

            <div className="bg-white p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                  Mentorship Plan
                </p>
                <p className="text-sm font-medium text-ink mt-1.5 truncate">
                  {activeSubscription
                    ? `Active until ${new Date(activeSubscription.expiresAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric'
                      })}`
                    : '4 Sessions / Month available'}
                </p>
              </div>
              {activeSubscription ? (
                <Link
                  href="/book"
                  className="inline-flex min-h-[44px] items-center text-xs font-semibold text-signal-deep hover:underline shrink-0"
                >
                  Use Credit →
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab('plans')}
                  className="inline-flex min-h-[44px] items-center text-xs font-semibold text-signal-deep hover:underline shrink-0"
                >
                  View Plans →
                </button>
              )}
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
                    {new Date(latestActionSession.followUpDate).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric'
                    })}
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

        {/* Accessible Workspace Tabs */}
        <div
          role="tablist"
          aria-label="Mentee dashboard sections"
          className="flex items-center gap-1 border-b border-line mb-6 overflow-x-auto no-scrollbar"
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
                className={`inline-flex min-h-[44px] items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-ink text-ink'
                    : 'border-transparent text-muted hover:text-ink'
                }`}
              >
                <Icon
                  className={`w-4 h-4 ${active ? 'text-signal-deep' : 'text-muted'}`}
                  aria-hidden="true"
                />
                <span>{tab.label}</span>
                {tab.count !== null && tab.count > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full font-mono text-[10px] leading-none tabular-nums ${
                      tab.highlightCount
                        ? 'bg-signal-soft text-signal-deep font-bold'
                        : active
                        ? 'bg-ink text-paper'
                        : 'bg-paper-2 text-ink-2'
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
              <div className="rounded-2xl border border-line bg-white p-10 text-center text-sm text-ink-2">
                Loading your mentoring sessions...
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
                    ? `Paid (₹${session.paymentAmount})`
                    : 'Introductory · Complimentary';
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
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-xs font-bold text-ink">
                          Session #{displayNum}
                        </span>
                        {bookingRef && (
                          <span className="font-mono text-xs text-muted">
                            {bookingRef}
                          </span>
                        )}
                        <span
                          className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold capitalize ${badgeClass}`}
                        >
                          {session.status}
                        </span>
                        <span className="text-xs text-muted">· {modeLabel}</span>
                      </div>

                      <time className="text-xs text-muted font-mono">
                        Booked{' '}
                        {new Date(session.createdAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric'
                        })}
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

                        {session.sharedNotes && (
                          <div className="pl-4 border-l-2 border-signal">
                            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-signal-deep font-semibold mb-1">
                              Mentor Summary &amp; Perspective Notes
                            </p>
                            <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">
                              {session.sharedNotes}
                            </p>
                          </div>
                        )}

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
                                {new Date(session.preferredDate).toLocaleDateString('en-IN', {
                                  weekday: 'short',
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric'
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
                      {transactions.map((tx) => (
                        <tr key={tx._id}>
                          <td className="py-3.5 pr-4 text-ink-2 whitespace-nowrap">
                            {new Date(tx.paidAt || tx.createdAt).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric'
                            })}
                          </td>
                          <td className="py-3.5 pr-4 font-mono text-xs text-ink">
                            {tx.cashfreeOrderId}
                          </td>
                          <td className="py-3.5 pr-4 text-ink-2 capitalize">
                            {tx.purpose?.replace(/_/g, ' ')} ({tx.planCode || 'Session'})
                          </td>
                          <td className="py-3.5 pr-4 font-semibold text-ink tabular-nums">
                            ₹{tx.paidAmount || tx.expectedAmount}
                          </td>
                          <td className="py-3.5 pr-4">
                            <span className="px-2.5 py-0.5 rounded-full bg-sprout-soft text-sprout-deep text-xs font-semibold">
                              {tx.status}
                            </span>
                          </td>
                        </tr>
                      ))}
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
            <MenteeMessagesPanel threads={messageThreads} onRefresh={loadDashboardData} />
          </div>
        )}

        {/* TAB 5: IN-APP NOTIFICATIONS */}
        {activeTab === 'notifications' && (
          <div role="tabpanel" id="panel-notifications" aria-labelledby="tab-notifications">
            <MenteeNotificationsPanel notifications={notifications} onRefresh={loadDashboardData} />
          </div>
        )}

        {/* TAB 6: SESSION REVIEW */}
        {activeTab === 'reviews' && (
          <div role="tabpanel" id="panel-reviews" aria-labelledby="tab-reviews">
            <MenteeReviewPanel myReviews={myReviews} onRefresh={loadDashboardData} />
          </div>
        )}

        {/* DPDP Act 2023 Self-Service Data Principal Rights */}
        <footer className="mt-12 pt-8 border-t border-line">
          <div className="rounded-2xl border border-line bg-white p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-1 max-w-2xl">
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-sprout-deep font-semibold">
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>DPDP Act 2023 · Data &amp; Privacy Rights</span>
              </div>
              <h2 className="font-wix-display text-lg font-semibold text-ink">
                Full Control Over Your Personal Data
              </h2>
              <p className="text-xs text-ink-2 leading-relaxed">
                Download a JSON summary of your personal data and processors (Section 11), or withdraw consent and permanently erase your account (Sections 6(4) &amp; 12).
              </p>
              {dpdpError && (
                <p role="alert" className="text-xs font-medium text-signal-deep pt-1">
                  {dpdpError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={handleDownloadMyData}
                disabled={dpdpExporting}
                className="min-h-[44px] px-4 py-2.5 rounded-full border border-line bg-paper hover:border-ink/40 text-xs font-semibold text-ink transition-colors disabled:opacity-50"
              >
                {dpdpExporting ? 'Preparing Summary...' : 'Download My Data (JSON)'}
              </button>

              {!confirmEraseOpen ? (
                <button
                  type="button"
                  onClick={() => setConfirmEraseOpen(true)}
                  className="min-h-[44px] px-4 py-2.5 rounded-full border border-signal/40 text-signal-deep hover:bg-signal-soft text-xs font-semibold transition-colors"
                >
                  Withdraw Consent &amp; Erase Account
                </button>
              ) : (
                <div
                  role="alertdialog"
                  aria-label="Confirm permanent account erasure"
                  className="flex flex-wrap items-center gap-2 p-2 rounded-2xl bg-signal-soft border border-signal/40"
                >
                  <span className="text-xs text-signal-deep font-semibold px-2">
                    Permanently erase?
                  </span>
                  <button
                    type="button"
                    disabled={dpdpErasing}
                    onClick={handleEraseMyAccount}
                    className="min-h-[44px] px-4 py-2 rounded-full bg-signal-deep text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {dpdpErasing ? 'Erasing...' : 'Yes, Erase'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmEraseOpen(false)}
                    className="min-h-[44px] px-4 py-2 rounded-full bg-white text-ink text-xs font-medium border border-line"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
