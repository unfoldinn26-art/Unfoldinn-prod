'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  submitBooking,
  getAvailableBookingSlots,
  getPaymentConfig,
  validateCouponCode,
  createPaymentOrder,
  bookWithSubscriptionCredit,
  generateIdempotencyKey,
  getMySessionsAndSubscriptions
} from '../../lib/api';
import { openCashfreeCheckout } from '../../lib/cashfreeClient';
import { useUserAuth } from '../../context/UserAuthContext';
import InteractiveAuthCards from '../../components/InteractiveAuthCards';
import {
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  MessageCircle,
  ShieldCheck,
  CreditCard,
  Calendar,
  Clock,
  Sparkles,
  Tag,
  Check,
  Edit3,
  RefreshCw,
  Video,
  Mail,
  Phone,
  UserCheck
} from 'lucide-react';

const TOPIC_PROMPTS = [
  'Confusion about stream, course or career',
  'Postgraduate study vs work',
  'Confidence or communication',
  'How to make better use of college life',
  'Preparing for work or interviews',
  'Handling family expectations',
  'Finding direction when feeling stuck'
];

const FOLLOWUP_PROMPTS = [
  'Review progress on my last 7-day step',
  'Hit a roadblock since our last conversation',
  'Go deeper on the same goal',
  'New decision or opportunity came up'
];

const TIME_SLOTS = [
  '10:00 AM – 10:45 AM (Morning)',
  '11:00 AM – 11:45 AM (Late Morning)',
  '02:00 PM – 02:45 PM (Afternoon)',
  '03:30 PM – 04:15 PM (Late Afternoon)',
  '05:00 PM – 05:45 PM (Evening)',
  '06:15 PM – 07:00 PM (Evening)',
  '07:30 PM – 08:15 PM (Night)'
];

const BOOKING_STEPS = [
  { id: 'topic', label: 'Topic', title: "What's on your mind right now?" },
  { id: 'goal', label: 'Goal', title: 'What would make this conversation feel worthwhile?' },
  { id: 'slot', label: 'Schedule', title: 'Pick a day & time that feels comfortable' },
  { id: 'confirm', label: 'Confirm', title: 'Review & confirm your conversation' }
];

export default function BookPage() {
  const router = useRouter();
  const {
    user,
    loading: authLoading,
    isAuthenticated,
    isOnboarded,
    remainingCredits,
    activeSubscription,
    sessionCount,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    requestEmailOtp,
    verifyEmailOtpAndLogin,
    refreshUser
  } = useUserAuth();

  const isSubmittingRef = useRef(false);
  const currentIdempotencyKeyRef = useRef(null);

  // Auth gate state (when user is not signed in)
  const [authMode, setAuthMode] = useState('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authOtpStep, setAuthOtpStep] = useState(false);
  const [authOtpCode, setAuthOtpCode] = useState('');
  const [authOtpPurpose, setAuthOtpPurpose] = useState('register');
  const [authOtpInfoMsg, setAuthOtpInfoMsg] = useState('');
  const [authResendCooldown, setAuthResendCooldown] = useState(0);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [hpWebsite, setHpWebsite] = useState('');

  // Interactive step-by-step booking state (ONLY session-specific questions!)
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [stepIdx]);
  const [sessionForm, setSessionForm] = useState({
    topic: '',
    usefulGoal: '',
    preferredDate: '',
    preferredTime: '',
    aiNotesConsent: false,
    bookingPolicyConsent: false
  });

  const [selectedBookingFactor, setSelectedBookingFactor] = useState('SINGLE_SESSION');
  const [paymentConfig, setPaymentConfig] = useState({
    paymentsEnabled: false,
    sessionFee: 500,
    firstSessionFreeEnabled: true,
    limitOneFreeSessionPerUser: true,
    canBookFreeSession: true,
    feeNotice: '',
    plans: []
  });

  // Live slot availability
  const [slotStatusMap, setSlotStatusMap] = useState({});
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [lastSession, setLastSession] = useState(null);

  // Coupon state
  const [showCouponBox, setShowCouponBox] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState('');

  // Submission status
  const [status, setStatus] = useState({
    loading: false,
    success: false,
    error: null,
    confirmedBooking: null
  });

  // Redirect logged-in users who haven't completed 1-time onboarding
  useEffect(() => {
    if (!authLoading && isAuthenticated && !isOnboarded) {
      router.replace('/onboarding?next=/book');
    }
  }, [authLoading, isAuthenticated, isOnboarded, router]);

  // Cooldown timer for OTP resend
  useEffect(() => {
    if (authResendCooldown <= 0) return;
    const t = setInterval(() => setAuthResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [authResendCooldown]);

  // Load payment config & plans (+ previous session context for returning mentees)
  useEffect(() => {
    if (!isAuthenticated) return;
    getPaymentConfig()
      .then((res) => {
        if (res?.data) {
          setPaymentConfig(res.data);
          if (remainingCredits > 0) {
            setSelectedBookingFactor('CREDIT');
          } else if (res.data.canBookFreeSession) {
            setSelectedBookingFactor('FREE_INTRO');
          } else {
            setSelectedBookingFactor('SINGLE_SESSION');
          }
        }
      })
      .catch(() => null);

    if ((sessionCount || 0) > 0) {
      getMySessionsAndSubscriptions()
        .then((res) => {
          const prev = (res?.sessions || []).find((s) => s.status !== 'cancelled');
          if (prev) setLastSession(prev);
        })
        .catch(() => null);
    }
  }, [isAuthenticated, remainingCredits, sessionCount]);

  // Fetch live available slots whenever preferredDate changes
  useEffect(() => {
    if (!sessionForm.preferredDate) return;
    setSlotsLoading(true);
    getAvailableBookingSlots(sessionForm.preferredDate)
      .then((res) => {
        const map = {};
        for (const item of res?.data?.slots || []) {
          map[item.slot] = item;
        }
        setSlotStatusMap(map);
      })
      .catch(() => setSlotStatusMap({}))
      .finally(() => setSlotsLoading(false));
  }, [sessionForm.preferredDate]);

  // Auth Handlers
  const handleGoogleSuccess = async (credential) => {
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const res = await loginWithGoogle(credential);
      if (!res?.user?.onboardingCompleted) {
        router.push('/onboarding?next=/book');
      }
    } catch (err) {
      setAuthError(err.message || 'Google sign-in failed');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      let res;
      if (authMode === 'register') {
        res = await registerWithEmail({
          name: authName,
          email: authEmail,
          password: authPassword,
          captchaToken,
          _hp_website: hpWebsite
        });
      } else {
        res = await loginWithEmail({
          email: authEmail,
          password: authPassword,
          _hp_website: hpWebsite
        });
      }
      if (res?.requiresOtp) {
        setAuthOtpStep(true);
        setAuthOtpPurpose(res.purpose || (authMode === 'register' ? 'register' : 'login_2fa'));
        setAuthOtpInfoMsg(res.message || `Enter the 6-digit code sent to ${authEmail}`);
        setAuthResendCooldown(res.retryAfterSeconds || 45);
        setCaptchaResetKey((k) => k + 1);
      } else if (!res?.user?.onboardingCompleted) {
        router.push('/onboarding?next=/book');
      }
    } catch (err) {
      setAuthError(err.message || 'Authentication failed');
      setCaptchaResetKey((k) => k + 1);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    try {
      const res = await verifyEmailOtpAndLogin({
        email: authEmail,
        otp: authOtpCode,
        name: authName,
        password: authPassword
      });
      if (!res?.user?.onboardingCompleted) {
        router.push('/onboarding?next=/book');
      }
    } catch (err) {
      setAuthError(err.message || 'Invalid verification code');
    } finally {
      setAuthSubmitting(false);
    }
  };

  // Coupon handler
  const handleApplyCoupon = async () => {
    if (!couponInput.trim()) return;
    setCouponLoading(true);
    setCouponError('');
    try {
      const planCode = selectedBookingFactor === 'FREE_INTRO' || selectedBookingFactor === 'CREDIT'
        ? 'SINGLE_SESSION'
        : selectedBookingFactor;
      const res = await validateCouponCode({ code: couponInput.trim(), planCode });
      setAppliedCoupon(res.data);
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(err.message || 'Invalid coupon code');
    } finally {
      setCouponLoading(false);
    }
  };

  // Step navigation
  const isReturningSession = (sessionCount || 0) > 0;
  const currentStep = BOOKING_STEPS[stepIdx];
  const dynamicTitle =
    currentStep.id === 'topic' && isReturningSession
      ? `Since Session #${lastSession?.sessionNumber || sessionCount} — what's on your mind now?`
      : currentStep.id === 'goal' && isReturningSession
      ? `What would make Session #${(sessionCount || 0) + 1} most useful after last time?`
      : currentStep.title;
  const progressPct = Math.round(((stepIdx + 1) / BOOKING_STEPS.length) * 100);

  const handleNextStep = () => {
    setStatus((s) => ({ ...s, error: null }));
    if (currentStep.id === 'topic' && !sessionForm.topic.trim()) {
      setStatus((s) => ({ ...s, error: 'Pick a prompt card or write a line about what is on your mind.' }));
      return;
    }
    if (currentStep.id === 'slot' && (!sessionForm.preferredDate || !sessionForm.preferredTime)) {
      setStatus((s) => ({ ...s, error: 'Please choose both a date and an available time slot.' }));
      return;
    }
    if (stepIdx < BOOKING_STEPS.length - 1) {
      setStepIdx((i) => i + 1);
    }
  };

  // Compute live price
  const plans = paymentConfig.plans || [];
  const selectedPlanObj = plans.find((p) => p.code === selectedBookingFactor);
  const isFreeEligible = Boolean(paymentConfig.canBookFreeSession) && selectedBookingFactor === 'FREE_INTRO';
  const isUsingCredit = remainingCredits > 0 && selectedBookingFactor === 'CREDIT';

  const basePrice = isFreeEligible || isUsingCredit
    ? 0
    : selectedPlanObj
    ? Number(selectedPlanObj.price)
    : Number(paymentConfig.sessionFee || 500);

  const finalAmount = appliedCoupon ? Number(appliedCoupon.finalAmount) : basePrice;

  // Final Submit (Free Intro / Credit / 100% Coupon / Cashfree Online Payment)
  const handleConfirmBooking = async () => {
    if (!sessionForm.bookingPolicyConsent) {
      setStatus({
        loading: false,
        success: false,
        error: 'Please tick the booking confirmation & policy consent checkbox before confirming.',
        confirmedBooking: null
      });
      return;
    }
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setStatus({ loading: true, success: false, error: null, confirmedBooking: null });

    try {
      if (!currentIdempotencyKeyRef.current) {
        currentIdempotencyKeyRef.current = generateIdempotencyKey();
      }
      const idempKey = currentIdempotencyKeyRef.current;

      // 1. Subscription Credit 1-click booking
      if (isUsingCredit) {
        const res = await bookWithSubscriptionCredit({
          topic: sessionForm.topic.trim(),
          usefulGoal: sessionForm.usefulGoal.trim(),
          preferredDate: sessionForm.preferredDate,
          preferredTime: sessionForm.preferredTime,
          aiNotesConsent: sessionForm.aiNotesConsent,
          idempotencyKey: idempKey
        });
        await refreshUser().catch(() => null);
        setStatus({ loading: false, success: true, error: null, confirmedBooking: res.data });
        return;
      }

      // 2. Complimentary 1st Session or 100% Coupon Waiver (Single Session)
      if (isFreeEligible || (appliedCoupon?.isFreeWithCoupon && selectedBookingFactor === 'SINGLE_SESSION')) {
        const res = await submitBooking({
          topic: sessionForm.topic.trim(),
          usefulGoal: sessionForm.usefulGoal.trim(),
          preferredDate: sessionForm.preferredDate,
          preferredTime: sessionForm.preferredTime,
          aiNotesConsent: sessionForm.aiNotesConsent,
          couponCode: appliedCoupon?.code || undefined,
          idempotencyKey: idempKey
        });
        await refreshUser().catch(() => null);
        setStatus({ loading: false, success: true, error: null, confirmedBooking: res.data });
        return;
      }

      // 3. Paid Session or Subscription Plan via Cashfree Checkout
      const planCode = selectedBookingFactor === 'FREE_INTRO' ? 'SINGLE_SESSION' : selectedBookingFactor;
      const orderRes = await createPaymentOrder({
        planCode,
        couponCode: appliedCoupon?.code || undefined,
        idempotencyKey: idempKey,
        bookingData: {
          topic: sessionForm.topic.trim(),
          usefulGoal: sessionForm.usefulGoal.trim(),
          preferredDate: sessionForm.preferredDate,
          preferredTime: sessionForm.preferredTime,
          aiNotesConsent: sessionForm.aiNotesConsent
        }
      });

      if (orderRes?.alreadyPaid || orderRes?.couponWaived) {
        await refreshUser().catch(() => null);
        setStatus({
          loading: false,
          success: true,
          error: null,
          confirmedBooking: orderRes.data?.booking || null
        });
        return;
      }

      const { paymentSessionId, environment, orderId, bookingId } = orderRes.data;
      await openCashfreeCheckout({
        paymentSessionId,
        environment,
        returnUrl: `${window.location.origin}/book/status?order_id=${encodeURIComponent(orderId)}${bookingId ? `&booking_id=${encodeURIComponent(bookingId)}` : ''}`
      });
    } catch (err) {
      setStatus({
        loading: false,
        success: false,
        error: err.message || 'Could not complete booking. Please try again.',
        confirmedBooking: null
      });
    } finally {
      isSubmittingRef.current = false;
    }
  };

  const todayIso = new Date().toISOString().split('T')[0];

  if (authLoading) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-[#2E2A45] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // =========================================================================
  // GATE 1: EDITORIAL 2-COLUMN SIGN IN / REGISTER (IF NOT LOGGED IN)
  // =========================================================================
  if (!isAuthenticated) {
    return (
      <div className="min-h-[86vh] bg-[#FAF8FF] dark:bg-[#0f0e17] pt-28 sm:pt-32 pb-16 px-6 sm:px-10">
        <div className="mx-auto max-w-[1160px] grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
          {/* Left Editorial Info Column (Non-slop editorial hierarchy) */}
          <div className="lg:col-span-6 space-y-8 pt-2">
            <div className="space-y-4">
              <p className="font-wix-text text-[11px] font-bold uppercase tracking-[1.6px] text-[#765c9c] dark:text-[#c7b1ea]">
                Start a Conversation · 1-on-1 Mentoring
              </p>
              <h1 className="font-wix-display text-3xl sm:text-4xl lg:text-[44px] font-medium leading-[1.1] tracking-[-0.03em] text-[#29253a] dark:text-white">
                You do not need to have everything{' '}
                <span className="italic text-[#D97724]">figured out</span> before reaching out.
              </h1>
              <p className="text-sm sm:text-base text-[#5b5670] dark:text-slate-300 leading-relaxed max-w-xl">
                We replaced long repetitive forms with a simple one-time setup. Sign in once and your details stay saved for every future conversation.
              </p>
            </div>

            {/* Clean Editorial 01 / 02 / 03 Steps */}
            <div className="border-l border-[#e2dbee] dark:border-white/15 pl-6 space-y-6">
              <div className="relative">
                <span className="text-[11px] font-mono font-bold tracking-widest text-[#D97724]">01</span>
                <h2 className="font-wix-display text-base font-semibold text-[#29253a] dark:text-white mt-0.5">
                  Sign in with Google or Email + OTP
                </h2>
                <p className="text-xs sm:text-sm text-[#686579] dark:text-slate-400 mt-1 leading-relaxed">
                  Creates your private Mentee Account with verified email and 2-step security.
                </p>
              </div>

              <div className="relative">
                <span className="text-[11px] font-mono font-bold tracking-widest text-[#D97724]">02</span>
                <h2 className="font-wix-display text-base font-semibold text-[#29253a] dark:text-white mt-0.5">
                  One-time 45-second background setup
                </h2>
                <p className="text-xs sm:text-sm text-[#686579] dark:text-slate-400 mt-1 leading-relaxed">
                  Answered once and stored securely — never asked again when you book follow-ups.
                </p>
              </div>

              <div className="relative">
                <span className="text-[11px] font-mono font-bold tracking-widest text-[#D97724]">03</span>
                <h2 className="font-wix-display text-base font-semibold text-[#29253a] dark:text-white mt-0.5">
                  Pick a live slot &amp; receive your Meet link
                </h2>
                <p className="text-xs sm:text-sm text-[#686579] dark:text-slate-400 mt-1 leading-relaxed">
                  Your 1st introductory conversation is complimentary. Every session includes a concrete 7-Day Next Step.
                </p>
              </div>
            </div>

            {/* Direct Contact & Privacy Strip */}
            <div className="pt-4 border-t border-[#e8e2f2] dark:border-white/10 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#686579] dark:text-slate-400">
              <a
                href="https://wa.me/917737220724"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-[#29253a] dark:text-slate-200 hover:text-[#D97724] transition-colors"
              >
                <MessageCircle size={14} className="text-[#D97724]" /> +91 77372 20724
              </a>
              <a
                href="mailto:secondinnings136@gmail.com"
                className="inline-flex items-center gap-1.5 font-medium text-[#29253a] dark:text-slate-200 hover:text-[#D97724] transition-colors"
              >
                <Mail size={14} className="text-[#765c9c]" /> secondinnings136@gmail.com
              </a>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={14} className="text-emerald-600" /> DPDP Act 2023 Compliant
              </span>
            </div>
          </div>

          {/* Right Column: One-by-One Auth Cards */}
          <div className="lg:col-span-6 w-full">
            <InteractiveAuthCards
              defaultMode="register"
              onAuthenticated={(res) => {
                if (!res?.user?.onboardingCompleted) {
                  router.push('/onboarding?next=/book');
                }
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // CELEBRATION SCREEN AFTER CONFIRMED BOOKING
  // =========================================================================
  if (status.success) {
    const b = status.confirmedBooking;
    return (
      <div className="min-h-[82vh] flex items-center justify-center px-4 py-14 bg-gradient-to-b from-[#FAF8FF] via-white to-[#FFF8F2] dark:from-[#0f0e17] dark:via-[#141221] dark:to-[#0f0e17]">
        <div className="max-w-lg w-full rounded-3xl bg-white dark:bg-[#1B182C] border border-slate-200 dark:border-white/10 shadow-2xl p-8 text-center space-y-6">
          <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 flex items-center justify-center mx-auto">
            <CheckCircle2 size={34} />
          </div>
          <div className="space-y-2">
            <span className="inline-block px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
              Session #{b?.sessionNumber || sessionCount + 1} Confirmed
            </span>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#1E1B2E] dark:text-white">
              You&apos;re all set, {(user?.name || '').split(' ')[0]}!
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              We&apos;ve sent your confirmation &amp; calendar invite to <strong>{user?.email}</strong>.
            </p>
          </div>

          {b && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-white/5 border border-slate-200/80 dark:border-white/10 text-left text-xs space-y-2">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <Calendar size={14} className="text-[#D97724]" />
                <span>
                  {b.preferredDate ? new Date(b.preferredDate).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : sessionForm.preferredDate}
                  {' · '}
                  {b.preferredTime || sessionForm.preferredTime}
                </span>
              </div>
              {b.meetingLink && (
                <a
                  href={b.meetingLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-[#2E2A45] dark:text-amber-300 font-semibold underline"
                >
                  <Video size={14} /> Join Google Meet Link
                </a>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Link
              href="/dashboard"
              className="flex-1 py-3 rounded-2xl bg-[#2E2A45] hover:bg-[#3d375c] text-white text-sm font-semibold text-center"
            >
              Go to My Dashboard
            </Link>
            <button
              type="button"
              onClick={() => {
                setStatus({ loading: false, success: false, error: null, confirmedBooking: null });
                setSessionForm({ topic: '', usefulGoal: '', preferredDate: '', preferredTime: '', aiNotesConsent: false });
                setStepIdx(0);
                currentIdempotencyKeyRef.current = null;
              }}
              className="flex-1 py-3 rounded-2xl border border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-200 text-sm font-semibold"
            >
              Book Another Session
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // INTERACTIVE 2-COLUMN EDITORIAL + ONE-BY-ONE BOOKING DECK
  // =========================================================================
  return (
    <div className="min-h-[86vh] bg-[#FAF8FF] dark:bg-[#0f0e17] pt-28 sm:pt-32 pb-16 px-6 sm:px-10">
      <div className="mx-auto max-w-[1180px] grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Left Sidebar: Saved 1-Time Profile + Session Info */}
        <aside className="lg:col-span-5 space-y-5">
          <div className="rounded-3xl bg-white dark:bg-[#1B182C] border border-[#e8e2f2] dark:border-white/10 p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-emerald-700 dark:text-emerald-400 font-bold">
                <UserCheck size={14} /> 1-Time Profile Verified
              </span>
              <Link
                href="/onboarding?next=/book"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#D97724] hover:underline"
              >
                <Edit3 size={12} /> Edit
              </Link>
            </div>

            <div>
              <h2 className="font-wix-display text-2xl font-semibold text-[#29253a] dark:text-white">
                {user?.name}
              </h2>
              <p className="text-xs text-[#686579] dark:text-slate-400 mt-1.5 leading-relaxed">
                {user?.whereCurrently || 'Mentee'}
                {user?.institutionOrOrg ? ` · ${user.institutionOrOrg}` : ''}
                {user?.city ? ` · ${user.city}` : ''}
              </p>
              <p className="text-xs text-[#686579] dark:text-slate-400 mt-1">
                {user?.phone ? `WhatsApp: ${user.phone} · ` : ''}
                {user?.email}
              </p>
            </div>

            {remainingCredits > 0 && (
              <div className="p-3.5 rounded-2xl bg-emerald-50/80 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-[#29253a] dark:text-white block">
                    Subscription Credits Active
                  </span>
                  <span className="text-[11px] text-[#686579] dark:text-slate-400">
                    {activeSubscription?.planName || 'Mentorship Plan'}
                  </span>
                </div>
                <span className="font-wix-display text-xl font-bold text-emerald-700 dark:text-emerald-300">
                  {remainingCredits}
                </span>
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 dark:border-white/10 space-y-2 text-xs text-[#686579] dark:text-slate-400">
              <div className="flex items-center justify-between">
                <span>Session number</span>
                <span className="font-semibold text-[#29253a] dark:text-white">#{(sessionCount || 0) + 1}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Format</span>
                <span className="font-semibold text-[#29253a] dark:text-white">45 min · 1-on-1 Google Meet</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Outcome</span>
                <span className="font-semibold text-[#29253a] dark:text-white">Personalized 7-Day Next Step</span>
              </div>
            </div>
          </div>

          <div className="px-2 space-y-2 text-xs text-[#686579] dark:text-slate-400">
            <p className="font-semibold text-[#29253a] dark:text-slate-200">Need help scheduling?</p>
            <div className="flex flex-wrap gap-4">
              <a
                href="https://wa.me/917737220724"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:text-[#D97724] transition-colors"
              >
                <MessageCircle size={13} className="text-[#D97724]" /> +91 77372 20724
              </a>
              <a
                href="mailto:secondinnings136@gmail.com"
                className="inline-flex items-center gap-1.5 hover:text-[#D97724] transition-colors"
              >
                <Mail size={13} className="text-[#765c9c]" /> secondinnings136@gmail.com
              </a>
            </div>
          </div>
        </aside>

        {/* Right Column: Interactive 4-Step Question Deck */}
        <div className="lg:col-span-7 space-y-5">

        {/* Game-Like Step Progress Bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles size={13} className="text-[#D97724]" />
              Step {stepIdx + 1} of {BOOKING_STEPS.length} · {currentStep.label}
            </span>
            <span className="text-[#2E2A45] dark:text-amber-300 font-bold">{progressPct}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#2E2A45] via-[#6B5CA5] to-[#D97724] transition-all duration-300 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Interactive Question Card */}
        <div className="rounded-3xl bg-white dark:bg-[#1B182C] border border-slate-200/80 dark:border-white/10 shadow-xl p-6 sm:p-8 space-y-6">
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-[#1E1B2E] dark:text-white leading-snug">
            {dynamicTitle}
          </h1>

          {status.error && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-medium">
              {status.error}
            </div>
          )}

          {/* CARD 1: TOPIC (Includes previous-session continuity for Session #2+) */}
          {currentStep.id === 'topic' && (
            <div className="space-y-4">
              {isReturningSession && lastSession && (
                <div className="p-4 rounded-2xl bg-[#FAF8FF] dark:bg-white/5 border border-[#EDE7FF] dark:border-white/10 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold uppercase tracking-wider text-[10px] text-[#765c9c] dark:text-[#c7b1ea]">
                      Follow-Up from Session #{lastSession.sessionNumber || sessionCount}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {lastSession.topic ? String(lastSession.topic).slice(0, 55) : 'Previous mentoring conversation'}
                    </span>
                  </div>
                  {lastSession.actionAgreed && (
                    <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
                      <strong>Your 7-Day Step:</strong> {lastSession.actionAgreed}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {[
                      'Completed my 7-day step — ready for next',
                      'Tried it, hit a roadblock',
                      'Still working on it',
                      'Starting a new topic today'
                    ].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          const prefix = `${chip}: `;
                          setSessionForm((p) => ({
                            ...p,
                            topic: p.topic.startsWith(prefix) ? p.topic : `${prefix}${p.topic}`.trim()
                          }));
                          setStatus((s) => ({ ...s, error: null }));
                        }}
                        className="px-2.5 py-1 rounded-full bg-white dark:bg-[#241f38] border border-slate-200 dark:border-white/10 text-[11px] font-medium text-[#2E2A45] dark:text-amber-300 hover:border-[#D97724] transition-colors"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(isReturningSession ? [...FOLLOWUP_PROMPTS, ...TOPIC_PROMPTS] : TOPIC_PROMPTS).map((prompt) => {
                  const active = sessionForm.topic === prompt;
                  return (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => {
                        setSessionForm((p) => ({ ...p, topic: prompt }));
                        setStatus((s) => ({ ...s, error: null }));
                      }}
                      className={`p-3.5 rounded-2xl border-2 text-left text-xs sm:text-sm font-medium transition-all flex items-start justify-between gap-2 ${
                        active
                          ? 'border-[#D97724] bg-amber-50/70 dark:bg-[#D97724]/15 text-[#1E1B2E] dark:text-white shadow-xs'
                          : 'border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:border-[#2E2A45]/40'
                      }`}
                    >
                      <span>{prompt}</span>
                      {active && <Check size={15} className="text-[#D97724] shrink-0 mt-0.5" />}
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  Or describe in your own words
                </label>
                <textarea
                  rows={3}
                  value={sessionForm.topic}
                  onChange={(e) => setSessionForm((p) => ({ ...p, topic: e.target.value }))}
                  placeholder="Share whatever feels most important right now..."
                  className="w-full p-3.5 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>
            </div>
          )}

          {/* CARD 2: GOAL (OPTIONAL) */}
          {currentStep.id === 'goal' && (
            <div className="space-y-4">
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                Optional — even one sentence helps Deepak Sir make the most of your 45 minutes together.
              </p>
              <textarea
                rows={4}
                value={sessionForm.usefulGoal}
                onChange={(e) => setSessionForm((p) => ({ ...p, usefulGoal: e.target.value }))}
                placeholder="e.g. I want clarity on whether to prepare for GATE or take a job offer..."
                className="w-full p-4 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
              />
            </div>
          )}

          {/* CARD 3: DATE & LIVE TIME SLOTS */}
          {currentStep.id === 'slot' && (
            <div className="space-y-5">
              <div>
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
                  <Calendar size={14} className="text-[#D97724]" /> Choose Date
                </label>
                <input
                  type="date"
                  min={todayIso}
                  value={sessionForm.preferredDate}
                  onChange={(e) =>
                    setSessionForm((p) => ({ ...p, preferredDate: e.target.value, preferredTime: '' }))
                  }
                  className="w-full sm:w-64 px-4 py-3 rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30"
                />
              </div>

              {sessionForm.preferredDate && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock size={14} className="text-[#D97724]" /> Available Slots (IST)
                    </span>
                    {slotsLoading && (
                      <span className="inline-flex items-center gap-1 text-[#D97724]">
                        <RefreshCw size={12} className="animate-spin" /> Checking live...
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {TIME_SLOTS.map((slot) => {
                      const info = slotStatusMap[slot];
                      const unavailable = info && info.available === false;
                      const selected = sessionForm.preferredTime === slot;
                      return (
                        <button
                          key={slot}
                          type="button"
                          disabled={unavailable}
                          onClick={() => {
                            setSessionForm((p) => ({ ...p, preferredTime: slot }));
                            setStatus((s) => ({ ...s, error: null }));
                          }}
                          className={`px-3.5 py-3 rounded-2xl border-2 text-left text-xs font-semibold transition-all flex items-center justify-between ${
                            unavailable
                              ? 'border-slate-100 dark:border-white/5 bg-slate-100/80 dark:bg-white/5 text-slate-400 line-through cursor-not-allowed'
                              : selected
                              ? 'border-[#D97724] bg-amber-50/80 dark:bg-[#D97724]/15 text-[#1E1B2E] dark:text-white'
                              : 'border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:border-[#2E2A45]/50'
                          }`}
                        >
                          <span>{slot}</span>
                          {selected && <Check size={15} className="text-[#D97724] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* CARD 4: PLAN, COUPON & INLINE PAYMENT */}
          {currentStep.id === 'confirm' && (
            <div className="space-y-5">
              {/* Compact Summary */}
              <div className="p-4 rounded-2xl bg-[#FAF8FF] dark:bg-white/5 border border-[#EDE7FF] dark:border-white/10 space-y-1.5 text-xs">
                <div className="font-bold text-[#1E1B2E] dark:text-white line-clamp-2">{sessionForm.topic}</div>
                <div className="text-slate-600 dark:text-slate-300 flex items-center gap-2">
                  <Calendar size={13} className="text-[#D97724]" />
                  <span>{sessionForm.preferredDate} · {sessionForm.preferredTime}</span>
                </div>
              </div>

              {/* Payment / Plan Selection */}
              <div className="space-y-2.5">
                {remainingCredits > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBookingFactor('CREDIT');
                      setAppliedCoupon(null);
                    }}
                    className={`w-full p-4 rounded-2xl border-2 text-left transition-all flex items-center justify-between ${
                      selectedBookingFactor === 'CREDIT'
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-500/15'
                        : 'border-slate-200 dark:border-white/10'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-bold text-[#1E1B2E] dark:text-white">
                        Use 1 Subscription Credit ({remainingCredits} left)
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {activeSubscription?.planName || 'Active Plan'} · Instant 1-click confirmation
                      </div>
                    </div>
                    <span className="text-sm font-bold text-emerald-600">₹0</span>
                  </button>
                )}

                {paymentConfig.canBookFreeSession && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBookingFactor('FREE_INTRO');
                      setAppliedCoupon(null);
                    }}
                    className={`w-full p-4 rounded-2xl border-2 text-left transition-all flex items-center justify-between ${
                      selectedBookingFactor === 'FREE_INTRO'
                        ? 'border-[#D97724] bg-amber-50/70 dark:bg-[#D97724]/15'
                        : 'border-slate-200 dark:border-white/10'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-bold text-[#1E1B2E] dark:text-white">
                        Complimentary 1st Introductory Conversation
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Your first 1-on-1 conversation is free — no payment required
                      </div>
                    </div>
                    <span className="text-sm font-bold text-emerald-600">₹0</span>
                  </button>
                )}

                {plans.map((plan) => {
                  const selected = selectedBookingFactor === plan.code;
                  return (
                    <button
                      key={plan.code}
                      type="button"
                      onClick={() => {
                        setSelectedBookingFactor(plan.code);
                        setAppliedCoupon(null);
                      }}
                      className={`w-full p-4 rounded-2xl border-2 text-left transition-all flex items-center justify-between gap-3 ${
                        selected
                          ? 'border-[#D97724] bg-amber-50/70 dark:bg-[#D97724]/15'
                          : 'border-slate-200 dark:border-white/10 hover:border-[#2E2A45]/40'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-bold text-[#1E1B2E] dark:text-white flex items-center gap-2">
                          {plan.name}
                          {plan.badgeText && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#2E2A45] text-white font-semibold">
                              {plan.badgeText}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">{plan.subtitle}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-base font-bold text-[#1E1B2E] dark:text-white">₹{plan.price}</div>
                        {plan.originalPrice > plan.price && (
                          <div className="text-[11px] text-slate-400 line-through">₹{plan.originalPrice}</div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Expandable Coupon Code */}
              {!isFreeEligible && !isUsingCredit && (
                <div className="space-y-2">
                  {!showCouponBox ? (
                    <button
                      type="button"
                      onClick={() => setShowCouponBox(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D97724] hover:underline"
                    >
                      <Tag size={13} /> Have a coupon code?
                    </button>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        placeholder="Enter coupon code"
                        className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-xs font-semibold uppercase text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={couponLoading}
                        onClick={handleApplyCoupon}
                        className="px-4 py-2.5 rounded-xl bg-[#2E2A45] text-white text-xs font-semibold"
                      >
                        {couponLoading ? '...' : 'Apply'}
                      </button>
                    </div>
                  )}
                  {couponError && <p className="text-xs text-rose-600">{couponError}</p>}
                  {appliedCoupon && (
                    <p className="text-xs text-emerald-600 font-semibold">
                      Coupon {appliedCoupon.code} applied (-₹{appliedCoupon.discountAmount}) · Final: ₹{appliedCoupon.finalAmount}
                    </p>
                  )}
                </div>
              )}

              {/* Optional AI Notes Consent (Unchecked by default per DPDP Act Sec 6(1)) */}
              <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10 cursor-pointer text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={sessionForm.aiNotesConsent}
                  onChange={(e) => setSessionForm((p) => ({ ...p, aiNotesConsent: e.target.checked }))}
                  className="mt-0.5 w-4 h-4 accent-[#D97724] shrink-0"
                />
                <span>
                  <strong className="block text-[#1E1B2E] dark:text-white mb-0.5">
                    Consent for Structured Session Notes &amp; Continuity Briefs (Optional)
                  </strong>
                  Allow Unfoldinn to generate structured post-session notes and a 7-day continuity summary so Deepak Sir can prepare for your future sessions. If unchecked, only manual mentor notes are used.
                </span>
              </label>

              {/* Required Booking & Policy Consent */}
              <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAF8FF] dark:bg-white/5 border border-[#EDE7FF] dark:border-white/15 cursor-pointer text-xs text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={sessionForm.bookingPolicyConsent}
                  onChange={(e) => {
                    setSessionForm((p) => ({ ...p, bookingPolicyConsent: e.target.checked }));
                    setStatus((s) => ({ ...s, error: null }));
                  }}
                  className="mt-0.5 w-4 h-4 accent-[#D97724] shrink-0"
                />
                <span>
                  I confirm my session details and agree to Unfoldinn&apos;s{' '}
                  <Link href="/terms-and-conditions" target="_blank" className="underline font-semibold text-[#2E2A45] dark:text-amber-300">
                    Terms &amp; Conditions
                  </Link>
                  ,{' '}
                  <Link href="/refund-policy" target="_blank" className="underline font-semibold text-[#2E2A45] dark:text-amber-300">
                    Refund Policy
                  </Link>
                  , and{' '}
                  <Link href="/privacy-boundaries" target="_blank" className="underline font-semibold text-[#2E2A45] dark:text-amber-300">
                    Mentoring Boundaries
                  </Link>
                  . <span className="text-[#D97724] font-bold">*</span>
                </span>
              </label>
            </div>
          )}

          {status.error && (
            <div role="alert" className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-medium">
              {status.error}
            </div>
          )}

          {/* Card Navigation Footer */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-white/10">
            <button
              type="button"
              onClick={() => {
                setStatus((s) => ({ ...s, error: null }));
                if (stepIdx > 0) setStepIdx((i) => i - 1);
                else router.push('/dashboard');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10"
            >
              <ArrowLeft size={15} /> {stepIdx === 0 ? 'Profile' : 'Back'}
            </button>

            {stepIdx < BOOKING_STEPS.length - 1 ? (
              <div className="flex items-center gap-2">
                {currentStep.id === 'goal' && (
                  <button
                    type="button"
                    onClick={() => setStepIdx((i) => i + 1)}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white"
                  >
                    Skip
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleNextStep}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#2E2A45] hover:bg-[#3d375c] text-white text-sm font-semibold shadow-md transition-all"
                >
                  Continue <ArrowRight size={16} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={status.loading}
                onClick={handleConfirmBooking}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-gradient-to-r from-[#D97724] to-[#E07A28] hover:opacity-95 text-white text-sm font-bold shadow-lg transition-all disabled:opacity-60"
              >
                {finalAmount > 0 ? <CreditCard size={16} /> : <ShieldCheck size={16} />}
                {status.loading
                  ? 'Confirming...'
                  : isUsingCredit
                  ? 'Confirm with 1 Credit'
                  : finalAmount === 0
                  ? 'Confirm Free Session'
                  : `Pay ₹${finalAmount} & Confirm`}
              </button>
            )}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
