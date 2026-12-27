'use client';

import { useEffect, useState, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  MessageCircle,
  ArrowUpRight,
  RefreshCw,
  Calendar,
  AlertTriangle,
  LogIn
} from 'lucide-react';
import {
  verifyPaymentOrder,
  createPaymentOrder,
  savePostPaymentSlotPreference,
  getAvailableBookingSlots,
  generateIdempotencyKey
} from '../../../lib/api';
import { openCashfreeCheckout } from '../../../lib/cashfreeClient';
import { useUserAuth } from '../../../context/UserAuthContext';
import AppleSlotPicker from '../../../components/AppleSlotPicker';
import {
  STANDARD_TIME_SLOTS,
  getIstTodayIso,
  toIstDateIso,
  formatIstDateDisplay
} from '../../../lib/istDate';

function PaymentStatusContent() {
  const searchParams = useSearchParams();
  const orderId = searchParams.get('order_id');
  const bookingId = searchParams.get('booking_id');
  const { isAuthenticated, refreshUser } = useUserAuth();

  const [state, setState] = useState({
    loading: true,
    isPaid: false,
    isAuthError: false,
    orderStatus: null,
    booking: null,
    subscription: null,
    slotUpdateToken: null,
    paymentDetails: null,
    error: null,
    retrying: false,
  });

  const [slotForm, setSlotForm] = useState({
    preferredDate: '',
    preferredTime: '',
    saving: false,
    saved: false,
    error: null,
  });
  const [slotStatusMap, setSlotStatusMap] = useState({});
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState(null);
  const [slotsReloadKey, setSlotsReloadKey] = useState(0);

  const isVerificationHold = state.orderStatus === 'AMOUNT_MISMATCH_HOLD';

  const loadSlots = useCallback(() => {
    setSlotsReloadKey((k) => k + 1);
  }, []);

  // Only fetch live slots AFTER payment verification confirms a booking needing slot scheduling
  useEffect(() => {
    if (
      state.loading ||
      !state.isPaid ||
      isVerificationHold ||
      !state.booking ||
      slotForm.saved ||
      !slotForm.preferredDate
    ) {
      return;
    }
    let cancelled = false;
    setSlotsLoading(true);
    setSlotsError(null);
    getAvailableBookingSlots(slotForm.preferredDate, state.booking?._id || bookingId || '')
      .then((res) => {
        if (cancelled) return;
        const map = {};
        for (const item of res?.data?.slots || []) {
          map[item.slot] = item;
        }
        setSlotStatusMap(map);
      })
      .catch((err) => {
        if (cancelled) return;
        setSlotStatusMap({});
        setSlotsError(err.message || 'Could not load live slot availability.');
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [state.loading, state.isPaid, isVerificationHold, state.booking, slotForm.saved, slotForm.preferredDate, bookingId, slotsReloadKey]);

  useEffect(() => {
    if (!orderId && !bookingId) {
      setState({
        loading: false,
        isPaid: false,
        isAuthError: false,
        orderStatus: 'INVALID',
        booking: null,
        subscription: null,
        slotUpdateToken: null,
        paymentDetails: null,
        error: 'No payment order reference found in the URL.',
        retrying: false,
      });
      return;
    }

    let cancelled = false;
    verifyPaymentOrder({ orderId, bookingId })
      .then((res) => {
        if (cancelled) return;
        setState({
          loading: false,
          isPaid: Boolean(res.isPaid),
          isAuthError: false,
          orderStatus: res.orderStatus,
          booking: res.data || null,
          subscription: res.subscription || null,
          slotUpdateToken: res.slotUpdateToken || null,
          paymentDetails: res.paymentDetails || null,
          error: null,
          retrying: false,
        });
        if (res.isPaid) {
          refreshUser();
        }
        if (res.data?.preferredDate) {
          setSlotForm((prev) => ({
            ...prev,
            preferredDate: toIstDateIso(res.data.preferredDate) || getIstTodayIso(),
            preferredTime: res.data.preferredTime || '',
            saved: true,
          }));
        } else {
          setSlotForm((prev) => ({
            ...prev,
            preferredDate: prev.preferredDate || getIstTodayIso(),
          }));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setState({
          loading: false,
          isPaid: false,
          isAuthError: err?.statusCode === 401,
          orderStatus: err?.statusCode === 401 ? 'UNAUTHENTICATED' : 'ERROR',
          booking: null,
          subscription: null,
          slotUpdateToken: null,
          paymentDetails: null,
          error: err.message || 'Unable to verify payment status right now.',
          retrying: false,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [orderId, bookingId, refreshUser]);

  const handleSaveSlot = async (e) => {
    e.preventDefault();
    const targetId = state.booking?._id || bookingId;
    if (!targetId) return;

    if (!slotForm.preferredDate || !slotForm.preferredTime) {
      setSlotForm((prev) => ({ ...prev, error: 'Please select a preferred date and time slot.' }));
      return;
    }

    setSlotForm((prev) => ({ ...prev, saving: true, error: null }));
    try {
      const res = await savePostPaymentSlotPreference(targetId, {
        preferredDate: slotForm.preferredDate,
        preferredTime: slotForm.preferredTime,
        slotUpdateToken: state.slotUpdateToken
      });
      setState((prev) => ({ ...prev, booking: res.data }));
      setSlotForm((prev) => ({ ...prev, saving: false, saved: true, error: null }));
    } catch (err) {
      setSlotForm((prev) => ({
        ...prev,
        saving: false,
        error: err.message || 'Could not save slot preference. Please message us on WhatsApp.',
      }));
    }
  };

  const handleRetryPayment = async () => {
    const targetBookingId = state.booking?._id || bookingId;
    if (!targetBookingId) return;

    setState((prev) => ({ ...prev, retrying: true, error: null }));
    try {
      const orderRes = await createPaymentOrder(
        { bookingId: targetBookingId },
        generateIdempotencyKey(`retry_${targetBookingId}`)
      );
      const { paymentSessionId, environment, alreadyPaid, orderId: confirmedOrder } = orderRes.data;
      if (alreadyPaid) {
        window.location.href = `/book/status?order_id=${encodeURIComponent(confirmedOrder)}`;
        return;
      }
      await openCashfreeCheckout({
        paymentSessionId,
        environment,
        returnUrl: `${window.location.origin}/book/status?order_id=${encodeURIComponent(confirmedOrder)}&booking_id=${encodeURIComponent(targetBookingId)}`
      });
    } catch (err) {
      setState((prev) => ({
        ...prev,
        retrying: false,
        error: err.message || 'Could not re-initiate payment. Please try again.',
      }));
    } finally {
      setState((prev) => ({ ...prev, retrying: false }));
    }
  };

  if (state.loading) {
    return (
      <div className="min-h-screen bg-paper pt-36 pb-24 flex items-center justify-center">
        <div className="card-editorial bg-white p-10 md:p-14 max-w-lg w-full text-center">
          <Loader2 className="w-12 h-12 text-terracotta animate-spin mx-auto mb-6" />
          <h1 className="font-serif text-3xl text-ink mb-3">Verifying Your Payment...</h1>
          <p className="text-charcoal text-sm leading-relaxed">
            Please wait a moment while we confirm your transaction and update your Mentee Account.
          </p>
        </div>
      </div>
    );
  }

  const loginReturnUrl = `/book/status?${new URLSearchParams({
    ...(orderId ? { order_id: orderId } : {}),
    ...(bookingId ? { booking_id: bookingId } : {})
  }).toString()}`;

  return (
    <div className="min-h-screen bg-paper pt-32 pb-24 md:pt-40">
      <div className="container-editorial max-w-2xl">
        <div className="card-editorial bg-white p-8 md:p-12 text-center">
          {state.isAuthError ? (
            <>
              <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto mb-6">
                <LogIn className="w-8 h-8" />
              </div>
              <p className="font-mono text-xs uppercase tracking-widest text-amber-700 mb-2">
                Sign In Required
              </p>
              <h1 className="font-serif text-3xl md:text-4xl text-ink mb-4">
                Please Sign In to Check Your Payment
              </h1>
              <p className="text-charcoal leading-relaxed mb-8">
                For your privacy, payment receipts and booking confirmations are only shown when signed into your account.
              </p>
              <Link href={`/login?next=${encodeURIComponent(loginReturnUrl)}`} className="btn-editorial">
                <span>Sign In to View Status</span>
                <ArrowUpRight className="w-4 h-4" />
              </Link>
            </>
          ) : isVerificationHold ? (
            <>
              <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto mb-6">
                <AlertTriangle className="w-9 h-9" />
              </div>
              <p className="font-mono text-xs uppercase tracking-widest text-amber-700 mb-2">
                Verification Hold
              </p>
              <h1 className="font-serif text-3xl md:text-4xl text-ink mb-4">
                Payment Received — Under Manual Review
              </h1>
              <p className="text-charcoal leading-relaxed mb-6">
                {state.paymentDetails?.holdReason ||
                  'Your payment was received, but our team needs to quickly verify an order or slot conflict before confirming. We will reach out shortly or resolve it via refund.'}
              </p>
              <div className="p-5 rounded-xl bg-amber-50 border border-amber-200 text-left mb-8 space-y-2 text-sm">
                <div className="flex justify-between py-1 border-b border-amber-200/70">
                  <span className="text-amber-800">Order Reference</span>
                  <span className="font-mono text-ink font-medium">
                    {state.paymentDetails?.orderId || orderId}
                  </span>
                </div>
                {state.paymentDetails?.amount != null && (
                  <div className="flex justify-between py-1 border-b border-amber-200/70">
                    <span className="text-amber-800">Amount Recorded</span>
                    <span className="font-semibold text-ink">₹{state.paymentDetails.amount}</span>
                  </div>
                )}
                <div className="flex justify-between py-1">
                  <span className="text-amber-800">Status</span>
                  <span className="text-amber-800 font-semibold">Pending Manual Verification</span>
                </div>
              </div>
              <a
                href={`https://wa.me/917737220724?text=${encodeURIComponent(
                  `Hi Deepak Sir, my payment order (${state.paymentDetails?.orderId || orderId}) is showing Verification Hold. Could you please help confirm?`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-editorial"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Contact Support on WhatsApp</span>
              </a>
            </>
          ) : state.isPaid ? (
            <>
              <div className="w-16 h-16 rounded-full bg-sage/15 text-sage flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <p className="font-mono text-xs uppercase tracking-widest text-sage mb-2">
                {state.subscription
                  ? `${state.subscription.planName} Activated`
                  : 'Payment Confirmed · Booking Received'}
              </p>
              <h1 className="font-serif text-3xl md:text-4xl text-ink mb-4">
                {state.subscription
                  ? `You Have ${state.subscription.remainingCredits} Session Credits Ready!`
                  : 'Thank You! Your Payment is Confirmed.'}
              </h1>
              <p className="text-charcoal leading-relaxed mb-8">
                {state.subscription
                  ? `Your ${state.subscription.planName} (${state.subscription.totalCredits} sessions) is now active on your account. ${
                      state.booking
                        ? `Session #${state.booking.sessionNumber || 1} has also been confirmed!`
                        : 'You can book any session in 1 click from your Mentee Dashboard.'
                    }`
                  : `We have received your payment${
                      state.booking?.name ? `, ${state.booking.name}` : ''
                    }. Please choose your preferred date & time slot below so Deepak Sir can lock in your conversation.`}
              </p>

              {/* Payment Receipt Summary */}
              <div className="p-5 rounded-xl bg-warm border border-stone/50 text-left mb-8 space-y-2 text-sm">
                <div className="flex justify-between py-1 border-b border-stone/40">
                  <span className="text-ash">Order Reference</span>
                  <span className="font-mono text-ink font-medium">
                    {state.paymentDetails?.orderId || orderId}
                  </span>
                </div>
                {state.paymentDetails?.cfPaymentId && (
                  <div className="flex justify-between py-1 border-b border-stone/40">
                    <span className="text-ash">Transaction ID</span>
                    <span className="font-mono text-ink">
                      {state.paymentDetails.cfPaymentId}
                    </span>
                  </div>
                )}
                {(state.paymentDetails?.amount != null || state.subscription?.amountPaid != null) && (
                  <div className="flex justify-between py-1 border-b border-stone/40">
                    <span className="text-ash">Amount Paid</span>
                    <span className="font-semibold text-ink">
                      ₹{state.paymentDetails?.amount ?? state.subscription?.amountPaid}
                    </span>
                  </div>
                )}
                {state.subscription && (
                  <div className="flex justify-between py-1 border-b border-stone/40">
                    <span className="text-ash">Remaining Session Credits</span>
                    <span className="font-semibold text-sage">
                      {state.subscription.remainingCredits} of {state.subscription.totalCredits} Credits
                    </span>
                  </div>
                )}
                <div className="flex justify-between py-1">
                  <span className="text-ash">Status</span>
                  <span className="text-sage font-semibold">Paid &amp; Verified</span>
                </div>
              </div>

              {state.booking && (
                <div className="text-left p-6 rounded-2xl border border-stone/60 bg-paper mb-8">
                  <div className="flex items-center gap-2 mb-2">
                    <Calendar className="w-4 h-4 text-terracotta" />
                    <span className="font-mono text-xs uppercase tracking-widest text-terracotta">
                      Schedule Your Session Slot
                    </span>
                  </div>
                  <h3 className="font-serif text-2xl text-ink mb-4">
                    {slotForm.saved
                      ? 'Your Preferred Slot is Saved!'
                      : 'When Would You Like to Have Your Conversation?'}
                  </h3>

                  {slotForm.saved ? (
                    <div className="p-4 rounded-xl bg-sage/10 border border-sage/30 text-sm text-ink space-y-1">
                      <p>
                        <strong>Preferred Date:</strong>{' '}
                        {formatIstDateDisplay(slotForm.preferredDate, {
                          weekday: 'long',
                          month: 'long',
                          includeYear: true
                        })}
                      </p>
                      <p>
                        <strong>Preferred Time Window:</strong> {slotForm.preferredTime} (IST)
                      </p>
                      <button
                        type="button"
                        onClick={() => setSlotForm((prev) => ({ ...prev, saved: false }))}
                        className="text-xs text-terracotta underline font-medium mt-2 inline-block"
                      >
                        Change preferred date/time
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleSaveSlot} className="space-y-4">
                      <AppleSlotPicker
                        selectedDate={slotForm.preferredDate}
                        selectedTime={slotForm.preferredTime}
                        onDateChange={(nextDate) =>
                          setSlotForm((prev) => ({
                            ...prev,
                            preferredDate: nextDate,
                            preferredTime: '',
                            error: null
                          }))
                        }
                        onTimeChange={(slot) =>
                          setSlotForm((prev) => ({
                            ...prev,
                            preferredTime: slot,
                            error: null
                          }))
                        }
                        slotStatusMap={slotStatusMap}
                        slots={STANDARD_TIME_SLOTS}
                        loading={slotsLoading}
                        error={slotsError}
                        onRetry={loadSlots}
                      />

                      {slotForm.error && (
                        <p role="alert" className="text-xs text-red-700">{slotForm.error}</p>
                      )}

                      <button
                        type="submit"
                        disabled={slotForm.saving}
                        className="btn-editorial w-full justify-center disabled:opacity-50"
                      >
                        <span>{slotForm.saving ? 'Saving Slot...' : 'Save Preferred Session Slot'}</span>
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                    </form>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-4 justify-center">
                {isAuthenticated && (
                  <Link href="/dashboard" className="btn-editorial">
                    <span>Go to My Mentee Dashboard</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </Link>
                )}
                <a
                  href={`https://wa.me/917737220724?text=${encodeURIComponent(
                    `Hi Deepak Sir, I have completed my payment (Order ID: ${
                      state.paymentDetails?.orderId || orderId
                    })${
                      slotForm.preferredDate
                        ? ` and selected ${slotForm.preferredDate} (${slotForm.preferredTime})`
                        : ''
                    } for my Unfoldinn mentoring session.`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-editorial-outline"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Share Confirmation on WhatsApp</span>
                </a>
              </div>
            </>
          ) : (
            <>
              <div className="w-16 h-16 rounded-full bg-terracotta/15 text-terracotta flex items-center justify-center mx-auto mb-6">
                <XCircle className="w-9 h-9" />
              </div>
              <p className="font-mono text-xs uppercase tracking-widest text-terracotta mb-2">
                Payment Incomplete
              </p>
              <h1 className="font-serif text-3xl md:text-4xl text-ink mb-4">
                Payment Was Not Completed
              </h1>
              <p className="text-charcoal leading-relaxed mb-8">
                {state.error ||
                  'Your details are saved safely, so you do not need to fill the form again. You can retry the payment below or reach out to us on WhatsApp.'}
              </p>

              <div className="flex flex-col sm:flex-row gap-4 justify-center">
                {(state.booking?._id || bookingId) && (
                  <button
                    onClick={handleRetryPayment}
                    disabled={state.retrying}
                    className="btn-editorial disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${state.retrying ? 'animate-spin' : ''}`} />
                    <span>{state.retrying ? 'Opening Checkout...' : 'Retry Payment Now'}</span>
                  </button>
                )}
                <Link href="/book" className="btn-editorial-outline">
                  <span>Back to Booking Page</span>
                  <ArrowUpRight className="w-4 h-4" />
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function PaymentStatusPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-paper pt-36 pb-24 flex items-center justify-center">
          <Loader2 className="w-10 h-10 text-terracotta animate-spin" />
        </div>
      }
    >
      <PaymentStatusContent />
    </Suspense>
  );
}
