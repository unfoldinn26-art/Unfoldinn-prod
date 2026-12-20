const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { RedisKeys, invalidateCacheKeys } = require('../config/redis');
const { withId, getDefaultMentorProfileId } = require('../utils/prismaCompat');
const { protectAdmin, optionalAuth } = require('../middleware/auth');
const {
  paymentLimiter,
  getTrustedFrontendOrigin,
  computeDedupFingerprint
} = require('../middleware/security');
const { ensureDefaultPlans } = require('./subscriptions');
const {
  getPaymentSettings,
  evaluateUserFreeSessionEligibility,
  validateAndComputeCoupon,
  recordCouponRedemption
} = require('../services/couponService');
const {
  createCashfreeOrder,
  fetchCashfreeOrder,
  fetchCashfreeOrderPayments,
  verifyWebhookSignature
} = require('../services/cashfree');
const {
  sendPaymentSuccessEmails,
  sendPaymentFailedEmail,
  sendBookingConfirmationEmails,
  sendBookingStatusUpdateEmail
} = require('../services/emailService');
const {
  ensureBookingCalendarAndMeet,
  updateBookingCalendarEvent
} = require('../services/googleMeetService');
const {
  acquireAtomicSlotLock,
  bindAndConfirmSlotLock,
  releaseSlotLock,
  parseSlotWindow
} = require('../services/slotLockService');

function deriveSlotUpdateToken(bookingId) {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET must be configured to issue booking capabilities.');
  return crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update(`slot:${String(bookingId)}`)
    .digest('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function formatBooking(b) {
  if (!b) return null;
  return {
    ...b,
    _id: b.id,
    userId: b.studentId,
    discountAmount: Number(b.discountAmount || 0)
  };
}

function formatSub(s) {
  if (!s) return null;
  return {
    ...s,
    _id: s.id,
    amountPaid: Number(s.amountPaid || 0),
    discountAmount: Number(s.discountAmount || 0)
  };
}

function formatPlan(p) {
  if (!p) return null;
  return {
    ...p,
    _id: p.id,
    price: Number(p.price),
    originalPrice: p.originalPrice !== null && p.originalPrice !== undefined ? Number(p.originalPrice) : null
  };
}

function formatCoupon(c) {
  if (!c) return null;
  return {
    ...c,
    _id: c.id,
    discountValue: Number(c.discountValue)
  };
}

function formatTxForCompat(tx, order) {
  if (!tx) return null;
  const o = order || tx.paymentOrder || {};
  return {
    ...tx,
    _id: tx.id,
    userId: o.userId || null,
    bookingId: o.bookingId || null,
    userSubscriptionId: o.userSubscriptionId || null,
    purpose: o.purpose || 'single_booking',
    planCode: o.planCode || 'SINGLE_SESSION',
    customerName: o.customerName || '',
    customerPhone: o.customerPhone || '',
    customerEmail: o.customerEmail || '',
    expectedAmount: Number(o.expectedAmount ?? tx.amount ?? 0),
    paidAmount: Number(o.paidAmount ?? (tx.status === 'SUCCESS' ? tx.amount : 0)),
    couponCode: o.couponCode || null,
    discountAmount: Number(o.discountAmount || 0),
    amount: Number(tx.amount || 0),
    paidAt: o.paidAt || tx.processedAt || null
  };
}

/**
 * Unified Atomic Order Reconciliation Engine (PostgreSQL ACID)
 */
async function reconcileOrderPayment(orderId, verifiedBySource = 'verify_endpoint') {
  const cleanOrderId = String(orderId || '').trim();
  if (!cleanOrderId) {
    const err = new Error('orderId is required');
    err.statusCode = 400;
    throw err;
  }

  const [payments, orderData] = await Promise.all([
    fetchCashfreeOrderPayments(cleanOrderId),
    fetchCashfreeOrder(cleanOrderId)
  ]);

  const txRecord = await prisma.paymentTransaction.findUnique({
    where: { cashfreeOrderId: cleanOrderId },
    include: { paymentOrder: true }
  });
  const paymentOrder = txRecord?.paymentOrder || null;

  let booking = paymentOrder?.bookingId
    ? await prisma.booking.findUnique({ where: { id: paymentOrder.bookingId } })
    : null;

  let userSub = paymentOrder?.userSubscriptionId
    ? await prisma.userSubscription.findUnique({ where: { id: paymentOrder.userSubscriptionId } })
    : null;
  let subscriptionInitialSlotLockId = null;

  const paidPayment = Array.isArray(payments)
    ? payments.find((p) => p.payment_status === 'SUCCESS')
    : null;

  const isOrderPaid = Boolean(paidPayment) || orderData?.order_status === 'PAID';

  if (!isOrderPaid) {
    const failedPayment = Array.isArray(payments)
      ? payments.find((p) => p.payment_status === 'FAILED' || p.payment_status === 'USER_DROPPED')
      : null;
    let failedStateApplied = false;
    let failedTransactionApplied = !txRecord && !['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(paymentOrder?.status);

    if (failedPayment && txRecord && txRecord.status !== 'SUCCESS') {
      const nextTxStatus = failedPayment.payment_status === 'USER_DROPPED' ? 'USER_DROPPED' : 'FAILED';
      const txUpdated = await prisma.paymentTransaction.updateMany({
        where: { id: txRecord.id, status: { not: 'SUCCESS' } },
        data: { status: nextTxStatus, processedAt: new Date() }
      });
      failedTransactionApplied = txUpdated.count > 0;
      failedStateApplied = txUpdated.count > 0;
      if (paymentOrder && !['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(paymentOrder.status)) {
        const orderUpdated = await prisma.paymentOrder.updateMany({
          where: { id: paymentOrder.id, status: { notIn: ['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'] } },
          data: { status: 'FAILED' }
        });
        failedStateApplied = failedStateApplied || orderUpdated.count > 0;
      }
    }
    if (failedPayment && failedTransactionApplied && booking && booking.paymentStatus === 'pending') {
      const bookingUpdated = await prisma.booking.updateMany({
        where: { id: booking.id, paymentStatus: 'pending' },
        data: { paymentStatus: 'failed' }
      });
      failedStateApplied = failedStateApplied || bookingUpdated.count > 0;
      booking = await prisma.booking.findUnique({ where: { id: booking.id } });
    }
    if (failedPayment && failedStateApplied) {
      await releaseSlotLock({
        bookingId: booking?.id || null,
        userSubscriptionId: userSub?.id || null
      });
    }

    if (failedPayment && failedPayment.payment_status === 'FAILED') {
      await sendPaymentFailedEmail({
        orderId: cleanOrderId,
        booking: formatBooking(booking),
        transaction: formatTxForCompat(txRecord, paymentOrder)
      });
    }

    return {
      isPaid: false,
      orderStatus: orderData?.order_status || 'ACTIVE',
      booking: formatBooking(booking),
      subscription: formatSub(userSub),
      transaction: formatTxForCompat(txRecord, paymentOrder)
    };
  }

  // 2. Verify Amount & Currency Integrity
  const actualPaidAmount = Number(paidPayment?.payment_amount ?? orderData?.order_amount ?? 0);
  const actualCurrency = String(paidPayment?.payment_currency ?? orderData?.order_currency ?? 'INR').toUpperCase();
  const expectedAmount = Number(paymentOrder?.expectedAmount ?? txRecord?.amount ?? userSub?.amountPaid ?? 0);

  if (actualCurrency !== 'INR' || (expectedAmount > 0 && actualPaidAmount < expectedAmount)) {
    if (txRecord) {
      await prisma.paymentTransaction.update({
        where: { id: txRecord.id },
        data: {
          status: 'AMOUNT_MISMATCH_HOLD',
          rawGatewaySummary: { orderStatus: orderData?.order_status, actualPaidAmount, expectedAmount }
        }
      });
    }
    if (paymentOrder) {
      await prisma.paymentOrder.update({
        where: { id: paymentOrder.id },
        data: { status: 'AMOUNT_MISMATCH_HOLD', paidAmount: actualPaidAmount }
      });
    }
    const mismatchErr = new Error(
      `Payment amount/currency mismatch detected (Expected INR ${expectedAmount}, got ${actualCurrency} ${actualPaidAmount})`
    );
    mismatchErr.statusCode = 400;
    throw mismatchErr;
  }

  const cfPaymentId = paidPayment?.cf_payment_id ? String(paidPayment.cf_payment_id) : `CF_${cleanOrderId}`;
  const paymentMethod = paidPayment?.payment_group || 'ONLINE';
  const paidTime = paidPayment?.payment_completion_time
    ? new Date(paidPayment.payment_completion_time)
    : new Date();

  // 3. Double-Payment Detection
  if (
    booking &&
    booking.paymentStatus === 'paid' &&
    paymentOrder &&
    !['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(paymentOrder.status)
  ) {
    if (txRecord && txRecord.status !== 'DUPLICATE_PAID_NEEDS_REFUND') {
      await prisma.paymentTransaction.update({
        where: { id: txRecord.id },
        data: {
          status: 'DUPLICATE_PAID_NEEDS_REFUND',
          cashfreePaymentId: cfPaymentId,
          paymentMethod,
          processedAt: paidTime,
          verifiedBy: verifiedBySource
        }
      });
    }
    return {
      isPaid: true,
      duplicatePaymentDetected: true,
      orderStatus: 'PAID',
      booking: formatBooking(booking),
      subscription: formatSub(userSub),
      transaction: formatTxForCompat(txRecord, paymentOrder)
    };
  }

  // 4. Atomic PaymentOrder + PaymentTransaction transition
  let wonAtomicTransition = false;
  if (txRecord && txRecord.status !== 'SUCCESS') {
    const updatedTxCount = await prisma.paymentTransaction.updateMany({
      where: { id: txRecord.id, status: { not: 'SUCCESS' } },
      data: {
        status: 'SUCCESS',
        cashfreePaymentId: cfPaymentId,
        paymentMethod,
        processedAt: paidTime,
        verifiedBy: verifiedBySource,
        rawGatewaySummary: {
          orderStatus: orderData?.order_status,
          cfPaymentId,
          paymentGroup: paymentMethod
        }
      }
    });
    if (updatedTxCount.count > 0) {
      wonAtomicTransition = true;
      if (paymentOrder) {
        await prisma.paymentOrder.update({
          where: { id: paymentOrder.id },
          data: {
            status: 'PAID',
            paidAmount: actualPaidAmount,
            paidAt: paidTime,
            verifiedBy: verifiedBySource
          }
        });
        await prisma.paymentOrderEvent.create({
          data: {
            paymentOrderId: paymentOrder.id,
            fromStatus: paymentOrder.status,
            toStatus: 'PAID',
            actor: verifiedBySource,
            reason: 'Cashfree payment verified',
            metadata: { cfPaymentId, paymentMethod, actualPaidAmount }
          }
        }).catch(() => null);
      }
    }
  }

  if (paymentOrder?.couponCode) {
    try {
      await recordCouponRedemption({
        couponCode: paymentOrder.couponCode,
        user: {
          id: paymentOrder.userId || booking?.studentId || userSub?.userId || null,
          email: paymentOrder.customerEmail || booking?.email || ''
        },
        orderId: paymentOrder.id,
        bookingId: booking?.id || null
      });
    } catch (couponError) {
      await prisma.paymentOrder.update({
        where: { id: paymentOrder.id },
        data: { status: 'AMOUNT_MISMATCH_HOLD' }
      });
      await prisma.paymentTransaction.update({
        where: { id: txRecord.id },
        data: { status: 'AMOUNT_MISMATCH_HOLD' }
      });
      await releaseSlotLock({ bookingId: booking?.id || null, userSubscriptionId: userSub?.id || null });
      return {
        isPaid: true,
        duplicatePaymentDetected: false,
        orderStatus: 'AMOUNT_MISMATCH_HOLD',
        booking: formatBooking(booking),
        subscription: formatSub(userSub),
        transaction: formatTxForCompat(txRecord, paymentOrder),
        paymentDetails: { holdReason: couponError.message }
      };
    }
  }

  if (userSub?.status === 'pending_payment' && userSub?.pendingInitialBookingData?.topic) {
    const initData = userSub.pendingInitialBookingData;
    try {
      const window = parseSlotWindow({ preferredDate: initData.preferredDate, preferredTime: initData.preferredTime, duration: 45 });
      if (!window) throw new Error('The initial subscription session has no valid reserved time.');
      const mentorProfileId = await getDefaultMentorProfileId();
      const activeLock = await prisma.slotLock.findFirst({
        where: {
          userSubscriptionId: userSub.id,
          mentorProfileId,
          startAt: window.startDate,
          endAt: window.endDate,
          OR: [{ status: 'confirmed' }, { status: 'pending_payment', expiresAt: { gt: new Date() } }]
        },
        select: { id: true }
      });
      if (activeLock) {
        subscriptionInitialSlotLockId = activeLock.id;
      } else {
        const reservation = await acquireAtomicSlotLock({
          preferredDate: initData.preferredDate,
          preferredTime: initData.preferredTime,
          duration: 45,
          mentorProfileId,
          userId: userSub.userId,
          userSubscriptionId: userSub.id,
          status: 'pending_payment'
        });
        subscriptionInitialSlotLockId = reservation.lock?.id || reservation.lock?._id || null;
        if (!subscriptionInitialSlotLockId) throw new Error('The initial session slot could not be reserved.');
      }
    } catch (slotError) {
      await prisma.paymentOrder.update({ where: { id: paymentOrder.id }, data: { status: 'AMOUNT_MISMATCH_HOLD' } });
      await prisma.paymentTransaction.update({ where: { id: txRecord.id }, data: { status: 'AMOUNT_MISMATCH_HOLD' } });
      return {
        isPaid: true,
        duplicatePaymentDetected: false,
        orderStatus: 'AMOUNT_MISMATCH_HOLD',
        booking: null,
        subscription: formatSub(userSub),
        transaction: formatTxForCompat(txRecord, paymentOrder),
        paymentDetails: { holdReason: slotError.message }
      };
    }
  }

  // 5. Activate UserSubscription if applicable
  let activatedSub = userSub;
  if (userSub) {
    const planDoc = userSub.planId
      ? await prisma.subscriptionPlan.findUnique({ where: { id: userSub.planId } })
      : null;
    const durationDays = planDoc?.durationDays || (userSub.planCode === 'QUARTERLY_8' ? 90 : 30);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

    const initData = userSub.pendingInitialBookingData;
    const hasInitialBooking = Boolean(initData && initData.topic);
    const initialCreditsUsed = hasInitialBooking ? 1 : 0;
    const initialRemaining = Math.max(0, userSub.totalCredits - initialCreditsUsed);
        const initialSlotWindow = hasInitialBooking
          ? parseSlotWindow({ preferredDate: initData.preferredDate, preferredTime: initData.preferredTime, duration: 45 })
          : null;

    const subTransitioned = await prisma.userSubscription.updateMany({
      where: { id: userSub.id, status: 'pending_payment' },
      data: {
        status: initialRemaining > 0 ? 'active' : 'exhausted',
        usedCredits: initialCreditsUsed,
        remainingCredits: initialRemaining,
        startsAt: now,
        expiresAt
      }
    });

    if (subTransitioned.count > 0) {
      wonAtomicTransition = true;
      activatedSub = await prisma.userSubscription.findUnique({ where: { id: userSub.id } });

      await prisma.subscriptionCreditLedger.create({
        data: {
          userSubscriptionId: activatedSub.id,
          action: 'CREDITED',
          creditsDelta: activatedSub.totalCredits,
          balanceAfter: activatedSub.totalCredits,
          note: `Purchased ${activatedSub.planName} (${cleanOrderId})`
        }
      });

      if (hasInitialBooking && !activatedSub.initialBookingId) {
        const mentorProfileId = await getDefaultMentorProfileId();
        const prevCount = await prisma.booking.count({
          where: { studentId: activatedSub.userId, status: { not: 'cancelled' } }
        });

        const createdBooking = await prisma.booking.create({
          data: {
            studentId: activatedSub.userId,
            mentorProfileId,
            sessionNumber: prevCount + 1,
            bookingMode: 'subscription_credit',
            userSubscriptionId: activatedSub.id,
            planCode: activatedSub.planCode,
            name: initData.name || 'Mentee',
            email: initData.email || '',
            phone: initData.phone || '',
            whatsapp: initData.whatsapp || initData.phone || '',
            userType: initData.userType || 'student',
            age: initData.age ? Number(initData.age) : null,
            ageGroup: initData.ageGroup || null,
            isUnder18: Boolean(initData.isUnder18),
            parentName: initData.parentName || null,
            parentPhone: initData.parentPhone || null,
            parentEmail: initData.parentEmail || null,
            parentConsentConfirmed: Boolean(initData.parentConsentConfirmed),
            whereCurrently: initData.whereCurrently || null,
            currentStage: initData.whereCurrently || null,
            institutionOrOrg: initData.institutionOrOrg || null,
            city: initData.city || null,
            source: initData.source || `Subscription (${activatedSub.planName})`,
            referredBy: initData.referredBy || null,
            topic: initData.topic,
            concern: initData.topic,
            usefulGoal: initData.usefulGoal || '',
            preferredDate: initData.preferredDate ? new Date(initData.preferredDate) : null,
            preferredTime: initData.preferredTime || null,
            scheduledStartAt: initialSlotWindow?.startDate || null,
            scheduledEndAt: initialSlotWindow?.endDate || null,
            status: 'confirmed',
            paymentRequired: true,
            paymentStatus: 'paid',
            paymentMode: `${paymentMethod} (${activatedSub.planCode})`,
            paymentTime: paidTime
          }
        });

        const slotTok = deriveSlotUpdateToken(createdBooking.id);
        booking = await prisma.booking.update({
          where: { id: createdBooking.id },
          data: { slotUpdateTokenHash: hashToken(slotTok) }
        });

        activatedSub = await prisma.userSubscription.update({
          where: { id: activatedSub.id },
          data: { initialBookingId: booking.id }
        });

        await prisma.subscriptionCreditLedger.create({
          data: {
            userSubscriptionId: activatedSub.id,
            action: 'CONSUMED',
            bookingId: booking.id,
            creditsDelta: -1,
            balanceAfter: initialRemaining,
            note: `Session #${booking.sessionNumber} auto-booked on plan purchase`
          }
        });
      }
    } else {
      activatedSub = await prisma.userSubscription.findUnique({ where: { id: userSub.id } });
      if (activatedSub?.initialBookingId && !booking) {
        booking = await prisma.booking.findUnique({ where: { id: activatedSub.initialBookingId } });
      }
    }
  }

  // 6. Transition Single Booking to paid & confirmed
  if (booking && !['paid', 'refunded'].includes(booking.paymentStatus) && booking.status !== 'cancelled') {
    const slotTok = deriveSlotUpdateToken(booking.id);
    const updatedCount = await prisma.booking.updateMany({
      where: { id: booking.id, paymentStatus: { notIn: ['paid', 'refunded'] }, status: { not: 'cancelled' } },
      data: {
        paymentStatus: 'paid',
        status: 'confirmed',
        paymentMode: paymentMethod,
        paymentTime: paidTime,
        slotUpdateTokenHash: hashToken(slotTok)
      }
    });
    if (updatedCount.count > 0) {
      wonAtomicTransition = true;
    }
    booking = await prisma.booking.findUnique({ where: { id: booking.id } });
  }

  // 7. Confirm atomic slot lock + Create Google Calendar event & unique Google Meet link
  if (booking && booking.status === 'confirmed' && (wonAtomicTransition || !booking.meetingLink)) {
    await bindAndConfirmSlotLock({
      lockId: subscriptionInitialSlotLockId,
      bookingId: booking.id,
      userSubscriptionId: activatedSub?.id || null,
      status: 'confirmed'
    });
    await ensureBookingCalendarAndMeet(formatBooking(booking));
    booking = await prisma.booking.findUnique({ where: { id: booking.id } });
  }

  const formattedBooking = formatBooking(booking);
  const formattedSub = formatSub(activatedSub);
  const formattedTx = formatTxForCompat(txRecord, paymentOrder);

  if (wonAtomicTransition) {
    await sendPaymentSuccessEmails({
      orderId: cleanOrderId,
      booking: formattedBooking,
      subscription: formattedSub,
      transaction: formattedTx
    });

    if (formattedBooking && formattedBooking.status === 'confirmed') {
      await sendBookingConfirmationEmails(formattedBooking, { stage: 'confirmed' });
    }
  }

  return {
    isPaid: true,
    orderStatus: 'PAID',
    booking: formattedBooking,
    subscription: formattedSub,
    transaction: formattedTx,
    paymentDetails: {
      orderId: cleanOrderId,
      cfPaymentId,
      amount: actualPaidAmount,
      paymentMethod,
      paymentTime: paidTime
    }
  };
}

// @route   GET /api/payment/config
router.get('/config', optionalAuth, async (req, res, next) => {
  try {
    await ensureDefaultPlans();
    const [settings, plans] = await Promise.all([
      getPaymentSettings(),
      prisma.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } })
    ]);

    const eligibility = await evaluateUserFreeSessionEligibility(req.user || null, settings);

    res.status(200).json({
      success: true,
      data: {
        paymentsEnabled: settings.paymentsEnabled,
        sessionFee: settings.sessionFee,
        firstSessionFreeEnabled: settings.firstSessionFreeEnabled,
        limitOneFreeSessionPerUser: settings.limitOneFreeSessionPerUser,
        feeNotice: settings.feeNotice,
        canBookFreeSession: eligibility.canBookFree,
        hasAlreadyBookedFirstSession: eligibility.hasAlreadyBookedFirstSession,
        prevBookingsCount: eligibility.prevBookingsCount,
        currency: 'INR',
        plans: plans.map(formatPlan)
      }
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/payment/validate-coupon
router.post('/validate-coupon', optionalAuth, async (req, res) => {
  try {
    await ensureDefaultPlans();
    const settings = await getPaymentSettings();
    const { code, planCode = 'SINGLE_SESSION' } = req.body;

    let baseAmount = settings.sessionFee > 0 ? settings.sessionFee : 500;
    if (planCode && planCode !== 'SINGLE_SESSION') {
      const plan = await prisma.subscriptionPlan.findFirst({
        where: { code: String(planCode).toUpperCase(), isActive: true }
      });
      if (!plan) {
        return res.status(404).json({ success: false, error: 'Selected subscription plan not found.' });
      }
      baseAmount = Number(plan.price);
    }

    const result = await validateAndComputeCoupon({
      code,
      user: req.user || null,
      planCode: String(planCode || 'SINGLE_SESSION').toUpperCase(),
      baseAmount
    });

    return res.status(200).json({
      success: true,
      data: {
        code: result.code,
        description: result.description,
        discountType: result.discountType,
        discountValue: result.discountValue,
        applicableTo: result.applicableTo,
        originalAmount: result.originalAmount,
        discountAmount: result.discountAmount,
        finalAmount: result.finalAmount,
        isFreeWithCoupon: result.isFreeWithCoupon
      }
    });
  } catch (error) {
    return res.status(error.statusCode || 400).json({
      success: false,
      error: error.message || 'Invalid coupon code'
    });
  }
});

// @route   POST /api/payment/create-order
router.post('/create-order', paymentLimiter, optionalAuth, async (req, res, next) => {
  let acquiredLock = null;
  try {
    await ensureDefaultPlans();
    const settings = await getPaymentSettings();
    const {
      bookingId,
      bookingData = {},
      purpose: rawPurpose,
      planCode,
      customAmount,
      couponCode: rawCouponCode,
      idempotencyKey: bodyIdempKey
    } = req.body;

    const headerIdempKey = req.headers['x-idempotency-key'];
    const rawIdempKey = String(headerIdempKey || bodyIdempKey || '').trim().slice(0, 120);

    const user = req.user || null;
    if (!user && !req.admin) {
      return res.status(401).json({
        success: false,
        error: 'Please sign in to your Unfoldinn account before booking or making a payment.'
      });
    }
    if (user && !user.onboardingCompleted) {
      return res.status(400).json({
        success: false,
        error: 'Please complete your one-time profile setup right after login before booking.'
      });
    }
    const customerName = String(user?.name || bookingData.name || 'Unfoldinn Participant').trim();
    const customerPhone = String(user?.phone || bookingData.phone || '').trim();
    const customerEmail = String(user?.email || bookingData.email || 'mentoring@unfoldinn.com').trim().toLowerCase();

    if (!customerPhone || customerPhone.replace(/[^0-9]/g, '').length < 10) {
      return res.status(400).json({
        success: false,
        error: 'A valid 10-digit mobile / WhatsApp number is required to initiate payment.'
      });
    }

    let purpose = rawPurpose || 'single_booking';
    let baseAmount = settings.sessionFee > 0 ? settings.sessionFee : 500;
    let resolvedAmount = baseAmount;
    let selectedPlan = null;

    if (planCode && planCode !== 'SINGLE_SESSION') {
      selectedPlan = await prisma.subscriptionPlan.findFirst({
        where: { code: String(planCode).toUpperCase(), isActive: true }
      });
      if (!selectedPlan) {
        return res.status(404).json({ success: false, error: 'Selected subscription plan is not available.' });
      }
      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Please sign in to purchase a multi-session or monthly subscription plan.'
        });
      }
      purpose = 'subscription_purchase';
      baseAmount = Number(selectedPlan.price);
      resolvedAmount = baseAmount;
    } else if (purpose === 'support_contribution' || (customAmount && Number(customAmount) >= 1)) {
      purpose = 'support_contribution';
      baseAmount = Number(customAmount);
      resolvedAmount = baseAmount;
    } else {
      purpose = 'single_booking';
      const singlePlan = await prisma.subscriptionPlan.findUnique({ where: { code: 'SINGLE_SESSION' } });
      baseAmount = settings.sessionFee > 0 ? settings.sessionFee : Number(singlePlan?.price || 500);
      resolvedAmount = baseAmount;
    }

    if (!resolvedAmount || isNaN(resolvedAmount) || resolvedAmount < 1) {
      return res.status(400).json({ success: false, error: 'Invalid payment amount.' });
    }

    if (purpose === 'support_contribution' && rawCouponCode) {
      return res.status(400).json({ success: false, error: 'Coupons cannot be applied to support contributions.' });
    }

    let appliedCouponInfo = null;
    if (rawCouponCode && String(rawCouponCode).trim()) {
      try {
        appliedCouponInfo = await validateAndComputeCoupon({
          code: String(rawCouponCode).trim(),
          user,
          planCode: selectedPlan ? selectedPlan.code : 'SINGLE_SESSION',
          baseAmount: resolvedAmount
        });
        resolvedAmount = appliedCouponInfo.finalAmount;
      } catch (couponErr) {
        return res.status(couponErr.statusCode || 400).json({
          success: false,
          error: couponErr.message || 'Invalid coupon code'
        });
      }
    }

    const fiveMinBucket = Math.floor(Date.now() / (5 * 60 * 1000));
    const dedupFingerprint = computeDedupFingerprint([
      user?.id || customerPhone,
      purpose,
      selectedPlan?.code || 'SINGLE',
      resolvedAmount,
      appliedCouponInfo?.code || '',
      bookingData.topic || '',
      fiveMinBucket
    ]);
    const effectiveIdempKey = rawIdempKey || `IDEMP_${dedupFingerprint}`;

    const requiresSessionSlot =
      purpose === 'single_booking' ||
      (purpose === 'subscription_purchase' && bookingData.topic && String(bookingData.topic).trim());
    let slotWindow = null;

    if (requiresSessionSlot && !bookingId) {
      if (!bookingData.preferredDate || !bookingData.preferredTime) {
        return res.status(400).json({
          success: false,
          error: 'Please select both a Preferred Date and an available Time Slot for your session.'
        });
      }
      const isInstantCouponFree = Boolean(appliedCouponInfo && appliedCouponInfo.isFreeWithCoupon);
      const slotReservation = await acquireAtomicSlotLock({
        preferredDate: bookingData.preferredDate,
        preferredTime: bookingData.preferredTime,
        duration: 45,
        userId: user ? user.id : null,
        status: isInstantCouponFree ? 'confirmed' : 'pending_payment'
      });
      acquiredLock = slotReservation.lock;
      slotWindow = slotReservation.slotWindow;
    }

    const mentorProfileId = await getDefaultMentorProfileId();

    // 100% DISCOUNT COUPON -> INSTANT ACTIVATION
    if (appliedCouponInfo && appliedCouponInfo.isFreeWithCoupon) {
      const couponOrderId = `COUPON_${appliedCouponInfo.code}_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const now = new Date();
      let activatedSub = null;
      let confirmedBooking = null;

      await recordCouponRedemption({ couponCode: appliedCouponInfo.code, user });

      if (purpose === 'subscription_purchase' && selectedPlan && user) {
        const durationDays = selectedPlan.durationDays || (selectedPlan.code === 'QUARTERLY_8' ? 90 : 30);
        const expiresAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
        const initialTopic = bookingData.topic ? String(bookingData.topic).trim() : '';
        const initialUsed = initialTopic ? 1 : 0;
        const initialRemaining = Math.max(0, selectedPlan.sessionsCount - initialUsed);

        activatedSub = await prisma.userSubscription.create({
          data: {
            userId: user.id,
            planId: selectedPlan.id,
            planCode: selectedPlan.code,
            planName: selectedPlan.name,
            planType: selectedPlan.planType,
            totalCredits: selectedPlan.sessionsCount,
            usedCredits: initialUsed,
            remainingCredits: initialRemaining,
            amountPaid: 0,
            couponCode: appliedCouponInfo.code,
            discountAmount: appliedCouponInfo.discountAmount,
            status: initialRemaining > 0 ? 'active' : 'exhausted',
            startsAt: now,
            expiresAt
          }
        });

        await prisma.subscriptionCreditLedger.create({
          data: {
            userSubscriptionId: activatedSub.id,
            action: 'CREDITED',
            creditsDelta: selectedPlan.sessionsCount,
            balanceAfter: selectedPlan.sessionsCount,
            note: `Activated ${selectedPlan.name} with 100% Coupon (${appliedCouponInfo.code})`
          }
        });

        if (initialTopic) {
          const prevCount = await prisma.booking.count({
            where: { studentId: user.id, status: { not: 'cancelled' } }
          });

          confirmedBooking = await prisma.booking.create({
            data: {
              studentId: user.id,
              mentorProfileId,
              sessionNumber: prevCount + 1,
              bookingMode: 'subscription_credit',
              userSubscriptionId: activatedSub.id,
              planCode: selectedPlan.code,
              name: user.name,
              email: user.email,
              phone: user.phone,
              whatsapp: user.whatsapp || user.phone,
              userType: user.userType || 'student',
              age: user.age || null,
              ageGroup: user.ageGroup || null,
              isUnder18: Boolean(user.isUnder18),
              parentName: user.parentName || null,
              parentPhone: user.parentPhone || null,
              parentEmail: user.parentEmail || null,
              parentConsentConfirmed: Boolean(user.parentConsentConfirmed),
              whereCurrently: user.whereCurrently || null,
              currentStage: user.whereCurrently || null,
              institutionOrOrg: user.institutionOrOrg || null,
              city: user.city || null,
              source: user.source || `Subscription Coupon (${appliedCouponInfo.code})`,
              referredBy: user.referredBy || null,
              topic: initialTopic,
              concern: initialTopic,
              usefulGoal: bookingData.usefulGoal || '',
              preferredDate: bookingData.preferredDate ? new Date(bookingData.preferredDate) : null,
              preferredTime: bookingData.preferredTime || null,
              scheduledStartAt: slotWindow ? slotWindow.startDate : null,
              scheduledEndAt: slotWindow ? slotWindow.endDate : null,
              aiNotesConsent: Boolean(bookingData.aiNotesConsent),
              aiNotesConsentAt: bookingData.aiNotesConsent ? now : null,
              status: 'confirmed',
              paymentRequired: false,
              paymentStatus: 'paid',
              couponCode: appliedCouponInfo.code,
              discountAmount: appliedCouponInfo.discountAmount,
              paymentMode: `COUPON (${appliedCouponInfo.code})`,
              paymentTime: now
            }
          });

          activatedSub = await prisma.userSubscription.update({
            where: { id: activatedSub.id },
            data: { initialBookingId: confirmedBooking.id }
          });

          await prisma.subscriptionCreditLedger.create({
            data: {
              userSubscriptionId: activatedSub.id,
              action: 'CONSUMED',
              bookingId: confirmedBooking.id,
              creditsDelta: -1,
              balanceAfter: initialRemaining,
              note: `Session #${confirmedBooking.sessionNumber} booked on plan activation`
            }
          });
        }
      } else {
        const prevCount = user
          ? await prisma.booking.count({ where: { studentId: user.id, status: { not: 'cancelled' } } })
          : 0;
        const resolvedUserType = user?.userType || bookingData.userType || 'student';
        const parsedAge = user?.age || (bookingData.age ? Number(bookingData.age) : null);
        const isUnder18 = Boolean(user?.isUnder18 ?? (resolvedUserType === 'student' && parsedAge && parsedAge < 18));

        confirmedBooking = await prisma.booking.create({
          data: {
            studentId: user.id,
            mentorProfileId,
            sessionNumber: prevCount + 1,
            bookingMode: 'coupon_waiver',
            planCode: 'SINGLE_SESSION',
            idempotencyKey: effectiveIdempKey,
            name: customerName,
            email: customerEmail,
            phone: customerPhone,
            whatsapp: user?.whatsapp || bookingData.whatsapp || customerPhone,
            userType: resolvedUserType,
            age: parsedAge,
            ageGroup: user?.ageGroup || bookingData.ageGroup || 'other',
            isUnder18,
            parentName: user?.parentName || bookingData.parentName || null,
            parentPhone: user?.parentPhone || bookingData.parentPhone || null,
            parentEmail: user?.parentEmail || bookingData.parentEmail || null,
            parentConsentConfirmed: Boolean(user?.parentConsentConfirmed ?? bookingData.parentConsentConfirmed),
            whereCurrently: user?.whereCurrently || bookingData.whereCurrently || '',
            currentStage: user?.whereCurrently || bookingData.whereCurrently || '',
            institutionOrOrg: user?.institutionOrOrg || bookingData.institutionOrOrg || '',
            city: user?.city || bookingData.city || '',
            topic: bookingData.topic || bookingData.concern || 'Mentoring Session',
            concern: bookingData.topic || bookingData.concern || 'Mentoring Session',
            usefulGoal: bookingData.usefulGoal || '',
            preferredDate: bookingData.preferredDate ? new Date(bookingData.preferredDate) : null,
            preferredTime: bookingData.preferredTime || null,
            scheduledStartAt: slotWindow ? slotWindow.startDate : null,
            scheduledEndAt: slotWindow ? slotWindow.endDate : null,
            aiNotesConsent: Boolean(bookingData.aiNotesConsent),
            aiNotesConsentAt: bookingData.aiNotesConsent ? now : null,
            source: user?.source || bookingData.source || '',
            referredBy: user?.referredBy || bookingData.referredBy || '',
            status: 'confirmed',
            paymentRequired: false,
            paymentStatus: 'paid',
            couponCode: appliedCouponInfo.code,
            discountAmount: appliedCouponInfo.discountAmount,
            paymentMode: `COUPON (${appliedCouponInfo.code})`,
            paymentTime: now
          }
        });
      }

      if (acquiredLock && (confirmedBooking || activatedSub)) {
        await bindAndConfirmSlotLock({
          lockId: acquiredLock.id || acquiredLock._id,
          bookingId: confirmedBooking?.id || null,
          userSubscriptionId: activatedSub?.id || null,
          status: 'confirmed'
        });
      }

      if (confirmedBooking && confirmedBooking.status === 'confirmed') {
        await ensureBookingCalendarAndMeet(formatBooking(confirmedBooking));
        confirmedBooking = await prisma.booking.findUnique({ where: { id: confirmedBooking.id } });
        await sendBookingConfirmationEmails(formatBooking(confirmedBooking), { stage: 'confirmed' });
      }

      return res.status(200).json({
        success: true,
        alreadyPaid: true,
        couponWaived: true,
        message: `Coupon ${appliedCouponInfo.code} applied! Confirmed at ₹0.`,
        data: {
          alreadyPaid: true,
          couponWaived: true,
          bookingId: confirmedBooking?.id || null,
          subscriptionId: activatedSub?.id || null,
          booking: formatBooking(confirmedBooking),
          subscription: formatSub(activatedSub),
          orderId: couponOrderId,
          amount: 0,
          environment: process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION'
        }
      });
    }

    // STEP 1: CHECK FOR EXISTING ORDER/TX (IDEMPOTENCY & LIVE PRE-CHECK)
    const existingOrder = await prisma.paymentOrder.findFirst({
      where: {
        ...(user ? { userId: user.id } : {}),
        OR: [
          { idempotencyKey: effectiveIdempKey },
          {
            dedupFingerprint,
            createdAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
            status: { in: ['CREATED', 'PENDING', 'PAID'] }
          },
          ...(bookingId ? [{ bookingId, status: { in: ['CREATED', 'PENDING', 'PAID'] } }] : [])
        ]
      },
      include: { transactions: { orderBy: { createdAt: 'desc' }, take: 1 } },
      orderBy: { createdAt: 'desc' }
    });

    const latestTx = existingOrder?.transactions?.[0] || null;
    if (existingOrder && latestTx) {
      try {
        const reconciled = await reconcileOrderPayment(latestTx.cashfreeOrderId, 'precheck_reconcile');
        if (reconciled.isPaid) {
          return res.status(200).json({
            success: true,
            alreadyPaid: true,
            message: 'Payment for this session/plan has already been completed!',
            data: {
              alreadyPaid: true,
              bookingId: reconciled.booking?.id || existingOrder.bookingId,
              subscriptionId: reconciled.subscription?.id || existingOrder.userSubscriptionId,
              orderId: latestTx.cashfreeOrderId,
              amount: Number(existingOrder.expectedAmount),
              environment: process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION'
            }
          });
        }

        if (
          reconciled.orderStatus === 'ACTIVE' &&
          latestTx.cashfreePaymentSessionId &&
          Number(existingOrder.expectedAmount) === Number(resolvedAmount)
        ) {
          return res.status(200).json({
            success: true,
            reusedExistingOrder: true,
            data: {
              bookingId: existingOrder.bookingId,
              subscriptionId: existingOrder.userSubscriptionId,
              orderId: latestTx.cashfreeOrderId,
              paymentSessionId: latestTx.cashfreePaymentSessionId,
              amount: Number(existingOrder.expectedAmount),
              environment: process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION'
            }
          });
        }
      } catch (precheckErr) {
        console.warn('Pre-check on existing Cashfree order warning:', precheckErr.message);
      }
    }

    // STEP 2: CREATE OR PREPARE TARGET RECORD
    let booking = null;
    let userSub = null;
    let entityShortId = '';

    if (purpose === 'subscription_purchase' && selectedPlan && user) {
      const initialTopic = bookingData.topic ? String(bookingData.topic).trim() : '';
      userSub = await prisma.userSubscription.create({
        data: {
          userId: user.id,
          planId: selectedPlan.id,
          planCode: selectedPlan.code,
          planName: selectedPlan.name,
          planType: selectedPlan.planType,
          totalCredits: selectedPlan.sessionsCount,
          usedCredits: 0,
          remainingCredits: selectedPlan.sessionsCount,
          amountPaid: resolvedAmount,
          couponCode: appliedCouponInfo ? appliedCouponInfo.code : null,
          discountAmount: appliedCouponInfo ? appliedCouponInfo.discountAmount : 0,
          status: 'pending_payment',
          pendingInitialBookingData: initialTopic
            ? {
                name: user.name,
                email: user.email,
                phone: user.phone,
                whatsapp: user.whatsapp || user.phone,
                userType: user.userType || 'student',
                age: user.age,
                ageGroup: user.ageGroup,
                isUnder18: user.isUnder18,
                parentName: user.parentName,
                parentPhone: user.parentPhone,
                parentEmail: user.parentEmail,
                parentConsentConfirmed: user.parentConsentConfirmed,
                whereCurrently: user.whereCurrently,
                institutionOrOrg: user.institutionOrOrg,
                city: user.city,
                source: user.source,
                referredBy: user.referredBy,
                topic: initialTopic,
                usefulGoal: bookingData.usefulGoal || '',
                preferredDate: bookingData.preferredDate || undefined,
                preferredTime: bookingData.preferredTime || undefined,
                aiNotesConsent: Boolean(bookingData.aiNotesConsent)
              }
            : null
        }
      });
      entityShortId = userSub.id.replace(/-/g, '').slice(-8);
    } else if (purpose !== 'support_contribution') {
      if (bookingId) {
        booking = await prisma.booking.findUnique({ where: { id: bookingId } });
        if (!booking) {
          return res.status(404).json({ success: false, error: 'Booking not found' });
        }
        if (!req.admin && (!user || booking.studentId !== user.id)) {
          return res.status(404).json({ success: false, error: 'Booking not found' });
        }
        if (booking.paymentStatus === 'paid') {
          const paidTx = await prisma.paymentTransaction.findFirst({
            where: { paymentOrder: { bookingId: booking.id }, status: 'SUCCESS' }
          });
          return res.status(200).json({
            success: true,
            alreadyPaid: true,
            data: {
              alreadyPaid: true,
              bookingId: booking.id,
              orderId: paidTx?.cashfreeOrderId || null,
              amount: Number(paidTx?.amount || resolvedAmount),
              environment: process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION'
            }
          });
        }
        booking = await prisma.booking.update({
          where: { id: booking.id },
          data: { paymentRequired: true, paymentStatus: 'pending' }
        });
      } else {
        const prevCount = user
          ? await prisma.booking.count({ where: { studentId: user.id, status: { not: 'cancelled' } } })
          : 0;
        const resolvedUserType = user?.userType || bookingData.userType || 'student';
        const parsedAge = user?.age || (bookingData.age ? Number(bookingData.age) : null);
        const isUnder18 = Boolean(user?.isUnder18 ?? (resolvedUserType === 'student' && parsedAge && parsedAge < 18));

        booking = await prisma.booking.create({
          data: {
            studentId: user.id,
            mentorProfileId,
            sessionNumber: prevCount + 1,
            bookingMode: 'single_paid',
            planCode: 'SINGLE_SESSION',
            idempotencyKey: effectiveIdempKey,
            name: customerName,
            email: customerEmail,
            phone: customerPhone,
            whatsapp: user?.whatsapp || bookingData.whatsapp || customerPhone,
            userType: resolvedUserType,
            age: parsedAge,
            ageGroup: user?.ageGroup || bookingData.ageGroup || 'other',
            isUnder18,
            parentName: user?.parentName || bookingData.parentName || null,
            parentPhone: user?.parentPhone || bookingData.parentPhone || null,
            parentEmail: user?.parentEmail || bookingData.parentEmail || null,
            parentConsentConfirmed: Boolean(user?.parentConsentConfirmed ?? bookingData.parentConsentConfirmed),
            whereCurrently: user?.whereCurrently || bookingData.whereCurrently || '',
            currentStage: user?.whereCurrently || bookingData.whereCurrently || '',
            institutionOrOrg: user?.institutionOrOrg || bookingData.institutionOrOrg || '',
            city: user?.city || bookingData.city || '',
            topic: bookingData.topic || bookingData.concern || 'Mentoring Session',
            concern: bookingData.topic || bookingData.concern || 'Mentoring Session',
            usefulGoal: bookingData.usefulGoal || '',
            preferredDate: bookingData.preferredDate ? new Date(bookingData.preferredDate) : null,
            preferredTime: bookingData.preferredTime || null,
            scheduledStartAt: slotWindow ? slotWindow.startDate : null,
            scheduledEndAt: slotWindow ? slotWindow.endDate : null,
            aiNotesConsent: Boolean(bookingData.aiNotesConsent),
            aiNotesConsentAt: bookingData.aiNotesConsent ? new Date() : null,
            source: user?.source || bookingData.source || '',
            referredBy: user?.referredBy || bookingData.referredBy || '',
            paymentRequired: true,
            paymentStatus: 'pending',
            couponCode: appliedCouponInfo ? appliedCouponInfo.code : null,
            discountAmount: appliedCouponInfo ? appliedCouponInfo.discountAmount : 0,
            status: 'pending'
          }
        });
        const slotTok = deriveSlotUpdateToken(booking.id);
        booking = await prisma.booking.update({
          where: { id: booking.id },
          data: { slotUpdateTokenHash: hashToken(slotTok) }
        });
      }
      entityShortId = booking.id.replace(/-/g, '').slice(-8);
    } else {
      entityShortId = crypto.randomBytes(4).toString('hex');
    }

    if (acquiredLock && (booking || userSub)) {
      await bindAndConfirmSlotLock({
        lockId: acquiredLock.id || acquiredLock._id,
        bookingId: booking?.id || null,
        userSubscriptionId: userSub?.id || null,
        status: 'pending_payment'
      });
    }

    // STEP 3: CREATE CASHFREE ORDER & RECORD IN POSTGRES LEDGER
    const randomSuffix = crypto.randomBytes(3).toString('hex');
    const orderId = `SI_${entityShortId}_${randomSuffix}`;
    const frontendOrigin = getTrustedFrontendOrigin(req);

    const statusParams = new URLSearchParams({ order_id: orderId });
    if (booking) statusParams.set('booking_id', booking.id);
    if (userSub) statusParams.set('subscription_id', userSub.id);

    const returnUrl = `${frontendOrigin}/book/status?${statusParams.toString()}`;

    const cfOrder = await createCashfreeOrder({
      orderId,
      amount: resolvedAmount,
      customerId: user ? `usr_${user.id}` : `cust_${entityShortId}`,
      customerName,
      customerPhone,
      customerEmail,
      returnUrl,
      orderNote:
        purpose === 'subscription_purchase'
          ? `Unfoldinn - ${selectedPlan.name} (${selectedPlan.sessionsCount} Sessions)`
          : 'Unfoldinn Mentoring Session'
    });

    const createdOrder = await prisma.paymentOrder.create({
      data: {
        idempotencyKey: `${effectiveIdempKey}_${randomSuffix}`,
        dedupFingerprint,
        userId: user ? user.id : null,
        purpose,
        bookingId: booking ? booking.id : null,
        userSubscriptionId: userSub ? userSub.id : null,
        planCode: selectedPlan ? selectedPlan.code : 'SINGLE_SESSION',
        customerName,
        customerPhone,
        customerEmail,
        baseAmount,
        discountAmount: appliedCouponInfo ? appliedCouponInfo.discountAmount : 0,
        expectedAmount: resolvedAmount,
        couponCode: appliedCouponInfo ? appliedCouponInfo.code : null,
        currency: 'INR',
        status: 'PENDING'
      }
    });

    await prisma.paymentTransaction.create({
      data: {
        paymentOrderId: createdOrder.id,
        attemptNumber: 1,
        cashfreeOrderId: cfOrder.order_id,
        cashfreePaymentSessionId: cfOrder.payment_session_id,
        amount: resolvedAmount,
        currency: 'INR',
        status: 'PENDING'
      }
    });

    res.status(201).json({
      success: true,
      data: {
        bookingId: booking ? booking.id : null,
        subscriptionId: userSub ? userSub.id : null,
        orderId: cfOrder.order_id,
        paymentSessionId: cfOrder.payment_session_id,
        amount: resolvedAmount,
        purpose,
        planCode: selectedPlan ? selectedPlan.code : 'SINGLE_SESSION',
        environment: process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION'
      }
    });
  } catch (error) {
    if (acquiredLock) {
      await releaseSlotLock({ lockId: acquiredLock.id || acquiredLock._id });
    }
    console.error('Cashfree Create Order Error:', error?.response?.data || error.message);
    res.status(error.statusCode || 500).json({
      success: false,
      code: error.code || undefined,
      error: error?.response?.data?.message || error.message || 'Failed to initiate payment order'
    });
  }
});

// @route   POST /api/payment/verify
router.post('/verify', optionalAuth, async (req, res) => {
  try {
    const { orderId, bookingId } = req.body;
    const user = req.user || null;
    const isAdmin = Boolean(req.admin);
    if (!user && !isAdmin) {
      return res.status(401).json({ success: false, error: 'Sign in to verify this payment.' });
    }

    let targetOrderId = orderId;
    if (!targetOrderId && bookingId) {
      const tx = await prisma.paymentTransaction.findFirst({
        where: {
          paymentOrder: {
            bookingId: String(bookingId),
            ...(user ? { userId: user.id } : {})
          }
        },
        orderBy: { createdAt: 'desc' }
      });
      targetOrderId = tx?.cashfreeOrderId;
    }

    if (!targetOrderId) {
      return res.status(400).json({ success: false, error: 'orderId is required to verify payment' });
    }

    const tx = await prisma.paymentTransaction.findUnique({
      where: { cashfreeOrderId: String(targetOrderId).trim() },
      include: { paymentOrder: { select: { id: true, userId: true, purpose: true } } }
    });
    if (!tx?.paymentOrder || (!isAdmin && tx.paymentOrder.userId !== user.id)) {
      return res.status(404).json({ success: false, error: 'Payment order not found.' });
    }

    const result = await reconcileOrderPayment(targetOrderId, 'verify_endpoint');
    const safeBooking = result.booking ? { ...result.booking } : null;
    if (safeBooking) {
      delete safeBooking.notes;
      delete safeBooking.slotUpdateTokenHash;
    }

    res.status(200).json({
      success: true,
      isPaid: result.isPaid,
      duplicatePaymentDetected: Boolean(result.duplicatePaymentDetected),
      orderStatus: result.orderStatus,
      data: safeBooking,
      subscription: result.subscription || null,
      paymentDetails: result.paymentDetails || null
    });
  } catch (error) {
    console.error('Cashfree Verify Order Error:', error?.response?.data || error.message);
    res.status(error.statusCode || 500).json({
      success: false,
      error: error?.response?.data?.message || error.message || 'Failed to verify payment status'
    });
  }
});

// @route   PATCH /api/payment/slot-preference/:bookingId
router.patch('/slot-preference/:bookingId', optionalAuth, async (req, res, next) => {
  try {
    const { preferredDate, preferredTime, topic, slotUpdateToken } = req.body;
    if (!preferredDate || !preferredTime) {
      return res.status(400).json({
        success: false,
        error: 'Please select both a preferred date and time slot.'
      });
    }

    const booking = await prisma.booking.findUnique({ where: { id: req.params.bookingId } });
    if (!booking) {
      return res.status(404).json({ success: false, error: 'Booking record not found.' });
    }

    const isOwnerByUser = req.user && booking.studentId && String(booking.studentId) === String(req.user.id);
    const expectedToken = deriveSlotUpdateToken(booking.id);
    let isOwnerByToken = false;
    if (slotUpdateToken && String(slotUpdateToken).length === expectedToken.length) {
      isOwnerByToken = crypto.timingSafeEqual(
        Buffer.from(String(slotUpdateToken)),
        Buffer.from(expectedToken)
      );
    }
    const isAdmin = Boolean(req.admin);

    if (!isOwnerByUser && !isOwnerByToken && !isAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Not authorized to modify this booking slot.'
      });
    }

    const slotReservation = await acquireAtomicSlotLock({
      preferredDate,
      preferredTime,
      duration: booking.duration || 45,
      userId: booking.studentId || null,
      bookingId: booking.id,
      excludeBookingId: booking.id,
      status: booking.status === 'confirmed' ? 'confirmed' : 'pending_payment',
      isAdmin
    });

    const updateData = {
      preferredDate: new Date(preferredDate),
      preferredTime: String(preferredTime).trim().slice(0, 100),
      scheduledStartAt: slotReservation.slotWindow.startDate,
      scheduledEndAt: slotReservation.slotWindow.endDate
    };
    if (topic && (!booking.topic || booking.topic === 'Mentoring Session' || booking.topic === 'Support / Session Contribution')) {
      updateData.topic = String(topic).trim().slice(0, 1000);
      updateData.concern = String(topic).trim().slice(0, 1000);
    }

    let updated = await prisma.booking.update({ where: { id: booking.id }, data: updateData });

    if (updated.status === 'confirmed') {
      await updateBookingCalendarEvent(formatBooking(updated));
      updated = await prisma.booking.findUnique({ where: { id: booking.id } });
    }

    const formatted = formatBooking(updated);
    await sendBookingStatusUpdateEmail(formatted, 'slot_preference_saved');

    const safeBooking = { ...formatted };
    delete safeBooking.notes;
    delete safeBooking.slotUpdateTokenHash;

    res.status(200).json({
      success: true,
      message: 'Preferred session slot saved successfully.',
      data: safeBooking
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code || undefined,
        error: error.message
      });
    }
    next(error);
  }
});

// @route   POST /api/payment/webhook
router.post('/webhook', async (req, res) => {
  try {
    const signature = req.headers['x-webhook-signature'];
    const timestamp = req.headers['x-webhook-timestamp'];
    const rawBody = req.rawBody;

    if (!signature || !timestamp || !rawBody) {
      console.warn('Rejected Cashfree webhook: Missing signature, timestamp, or rawBody');
      return res.status(401).json({ success: false, error: 'Unauthorized: Missing webhook signature headers' });
    }

    const webhookTimeMs = Number(timestamp);
    if (!isNaN(webhookTimeMs) && webhookTimeMs > 1000000000000) {
      if (Math.abs(Date.now() - webhookTimeMs) > 10 * 60 * 1000) {
        console.warn('Rejected Cashfree webhook: Timestamp outside 10-minute replay window');
        return res.status(401).json({ success: false, error: 'Unauthorized: Webhook timestamp expired' });
      }
    }

    if (!verifyWebhookSignature(signature, rawBody, timestamp)) {
      console.warn('Rejected Cashfree webhook: Invalid cryptographic HMAC signature');
      return res.status(401).json({ success: false, error: 'Unauthorized: Invalid webhook signature' });
    }

    const eventData = req.body;
    const eventType = eventData?.type || 'UNKNOWN';
    const orderId = eventData?.data?.order?.order_id;
    const cfPaymentId = eventData?.data?.payment?.cf_payment_id || 'none';

    if (!orderId) {
      return res.status(200).json({ received: true, ignored: true });
    }

    const eventKey = `${orderId}_${eventType}_${cfPaymentId}`;
    const existingEvent = await prisma.webhookEvent.findUnique({ where: { eventKey } });
    if (existingEvent) {
      return res.status(200).json({ received: true, duplicateEvent: true });
    }

    let processedResult = 'IGNORED';
    if (eventType === 'PAYMENT_SUCCESS_WEBHOOK' || eventType === 'ORDER_PAID') {
      const reconciled = await reconcileOrderPayment(orderId, 'webhook');
      processedResult = reconciled.duplicatePaymentDetected
        ? 'DUPLICATE_PAID_FLAGGED'
        : reconciled.isPaid
        ? 'RECONCILED_PAID'
        : 'NOT_PAID';
    } else if (eventType === 'PAYMENT_FAILED_WEBHOOK' || eventType === 'PAYMENT_USER_DROPPED_WEBHOOK') {
      await reconcileOrderPayment(orderId, 'webhook');
      processedResult = 'MARKED_FAILED_OR_DROPPED';
    }

    const txRef = await prisma.paymentTransaction.findUnique({
      where: { cashfreeOrderId: orderId },
      select: { id: true }
    });

    await prisma.webhookEvent.create({
      data: {
        eventKey,
        paymentTransactionId: txRef?.id || null,
        cashfreeOrderId: orderId,
        cashfreePaymentId: String(cfPaymentId),
        eventType,
        signatureVerified: true,
        webhookTimestamp: String(timestamp),
        processedResult,
        payloadSummary: {
          orderAmount: eventData?.data?.order?.order_amount,
          paymentStatus: eventData?.data?.payment?.payment_status
        }
      }
    });

    res.status(200).json({ received: true, status: processedResult });
  } catch (error) {
    console.error('Cashfree Webhook Error:', error.message);
    res.status(500).json({ received: false, error: 'Webhook processing error' });
  }
});

// @route   GET /api/payment/admin/settings
router.get('/admin/settings', protectAdmin, async (req, res, next) => {
  try {
    await ensureDefaultPlans();
    const settings = await getPaymentSettings();

    const [
      paidBookingsCount,
      pendingPaymentBookings,
      recentPaymentBookings,
      plans,
      subscriptions,
      recentTransactions,
      duplicateAlerts,
      coupons,
      totalBookingsCount,
      freeBookingsCount,
      paidOrdersAgg
    ] = await Promise.all([
      prisma.booking.count({ where: { paymentStatus: 'paid' } }),
      prisma.booking.count({ where: { paymentStatus: 'pending', paymentRequired: true } }),
      prisma.booking.findMany({
        where: {
          OR: [
            { paymentRequired: true },
            { paymentStatus: { in: ['paid', 'pending', 'failed', 'refunded', 'credit_redeemed'] } }
          ]
        },
        orderBy: { createdAt: 'desc' },
        take: 100
      }),
      prisma.subscriptionPlan.findMany({ orderBy: { sortOrder: 'asc' } }),
      prisma.userSubscription.findMany({
        where: { status: { in: ['active', 'exhausted', 'expired'] } },
        include: { user: { select: { id: true, name: true, email: true, phone: true, city: true } } },
        orderBy: { createdAt: 'desc' },
        take: 100
      }),
      prisma.paymentTransaction.findMany({
        include: { paymentOrder: true },
        orderBy: { createdAt: 'desc' },
        take: 100
      }),
      prisma.paymentTransaction.findMany({
        where: { status: { in: ['DUPLICATE_PAID_NEEDS_REFUND', 'AMOUNT_MISMATCH_HOLD'] } },
        include: { paymentOrder: true },
        orderBy: { createdAt: 'desc' },
        take: 50
      }),
      prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.booking.count(),
      prisma.booking.count({ where: { paymentStatus: { in: ['not_required', 'credit_redeemed'] } } }),
      prisma.paymentOrder.aggregate({ where: { status: 'PAID' }, _sum: { paidAmount: true } })
    ]);

    const totalRevenue = Number(paidOrdersAgg._sum.paidAmount || 0);

    const statsObj = {
      totalBookings: totalBookingsCount,
      paidBookings: paidBookingsCount,
      freeBookings: freeBookingsCount,
      totalPaidBookings: paidBookingsCount,
      totalActiveSubscriptions: subscriptions.filter((s) => s.status === 'active').length,
      pendingPayments: pendingPaymentBookings,
      totalRevenue,
      duplicateAlertsCount: duplicateAlerts.length
    };

    const formattedSubs = subscriptions.map((s) => ({
      ...formatSub(s),
      userId: s.user ? withId(s.user) : s.userId
    }));

    const settingsPayload = {
      paymentsEnabled: settings.paymentsEnabled,
      sessionFee: settings.sessionFee,
      firstSessionFreeEnabled: settings.firstSessionFreeEnabled,
      limitOneFreeSessionPerUser: settings.limitOneFreeSessionPerUser,
      feeNotice: settings.feeNotice,
      environment: process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION',
      stats: statsObj,
      plans: plans.map(formatPlan),
      coupons: coupons.map(formatCoupon),
      subscriptions: formattedSubs,
      duplicateAlerts: duplicateAlerts.map((t) => formatTxForCompat(t, t.paymentOrder)),
      recentTransactions: recentPaymentBookings.map(formatBooking),
      gatewayLedger: recentTransactions.map((t) => formatTxForCompat(t, t.paymentOrder))
    };

    res.status(200).json({
      success: true,
      settings: settingsPayload,
      stats: statsObj,
      gateway: {
        provider: 'Cashfree Payments',
        environment: process.env.CASHFREE_ENVIRONMENT || 'PRODUCTION',
        configured: Boolean(process.env.CASHFREE_APP_ID && process.env.CASHFREE_SECRET_KEY)
      },
      data: settingsPayload
    });
  } catch (error) {
    next(error);
  }
});

// @route   PUT /api/payment/admin/settings
router.put('/admin/settings', protectAdmin, async (req, res, next) => {
  try {
    const {
      paymentsEnabled,
      sessionFee,
      firstSessionFreeEnabled,
      limitOneFreeSessionPerUser,
      feeNotice
    } = req.body;

    if (typeof paymentsEnabled === 'boolean') {
      await prisma.setting.upsert({
        where: { key: 'paymentsEnabled' },
        update: { value: paymentsEnabled },
        create: {
          key: 'paymentsEnabled',
          value: paymentsEnabled,
          description: 'Whether online Cashfree payment is required for session bookings'
        }
      });
    }

    if (typeof firstSessionFreeEnabled === 'boolean') {
      await prisma.setting.upsert({
        where: { key: 'firstSessionFreeEnabled' },
        update: { value: firstSessionFreeEnabled },
        create: {
          key: 'firstSessionFreeEnabled',
          value: firstSessionFreeEnabled,
          description: 'Whether a user gets their 1st introductory session complimentary'
        }
      });
    }

    if (typeof limitOneFreeSessionPerUser === 'boolean') {
      await prisma.setting.upsert({
        where: { key: 'limitOneFreeSessionPerUser' },
        update: { value: limitOneFreeSessionPerUser },
        create: {
          key: 'limitOneFreeSessionPerUser',
          value: limitOneFreeSessionPerUser,
          description: 'Limit each user to maximum 1 complimentary introductory session'
        }
      });
    }

    if (typeof feeNotice === 'string') {
      await prisma.setting.upsert({
        where: { key: 'feeNotice' },
        update: { value: feeNotice.trim() },
        create: {
          key: 'feeNotice',
          value: feeNotice.trim(),
          description: 'Public fee notice displayed on the booking page'
        }
      });
    }

    if (sessionFee !== undefined) {
      const numericFee = Number(sessionFee);
      if (isNaN(numericFee) || numericFee < 0) {
        return res.status(400).json({ success: false, error: 'Session fee must be a valid non-negative number' });
      }
      await prisma.setting.upsert({
        where: { key: 'sessionFee' },
        update: { value: numericFee },
        create: {
          key: 'sessionFee',
          value: numericFee,
          description: 'Session fee in INR for Unfoldinn mentoring conversations'
        }
      });
      await prisma.subscriptionPlan.updateMany({
        where: { code: 'SINGLE_SESSION' },
        data: { price: numericFee, originalPrice: numericFee }
      });
    }

    await invalidateCacheKeys(RedisKeys.settingsCache());
    const updated = await getPaymentSettings({ bypassCache: true });
    res.status(200).json({
      success: true,
      message: 'Payment settings updated successfully',
      data: updated
    });
  } catch (error) {
    next(error);
  }
});

// ADMIN COUPON MANAGEMENT ROUTES
router.get('/admin/coupons', protectAdmin, async (req, res, next) => {
  try {
    const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
    res.status(200).json({ success: true, count: coupons.length, data: coupons.map(formatCoupon) });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/coupons', protectAdmin, async (req, res, next) => {
  try {
    const {
      code,
      description,
      discountType = 'PERCENTAGE',
      discountValue,
      applicableTo = 'ALL',
      maxUses,
      maxUsesPerUser = 1,
      expiresAt,
      isActive = true
    } = req.body;

    const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!cleanCode || cleanCode.length < 3) {
      return res.status(400).json({
        success: false,
        error: 'Coupon code must be at least 3 alphanumeric characters (e.g. FREE100, MENTOR50).'
      });
    }

    const numVal = Number(discountValue);
    if (isNaN(numVal) || numVal < 1) {
      return res.status(400).json({ success: false, error: 'Discount value must be at least 1.' });
    }
    if (discountType === 'PERCENTAGE' && numVal > 100) {
      return res.status(400).json({ success: false, error: 'Percentage discount cannot exceed 100%.' });
    }

    const existing = await prisma.coupon.findUnique({ where: { code: cleanCode } });
    if (existing) {
      return res.status(409).json({ success: false, error: `Coupon code "${cleanCode}" already exists.` });
    }

    const coupon = await prisma.coupon.create({
      data: {
        code: cleanCode,
        description: description ? String(description).trim() : '',
        discountType: discountType === 'FLAT' ? 'FLAT' : 'PERCENTAGE',
        discountValue: numVal,
        applicableTo: ['ALL', 'SINGLE_SESSION', 'SUBSCRIPTION'].includes(applicableTo) ? applicableTo : 'ALL',
        maxUses: maxUses && Number(maxUses) > 0 ? Number(maxUses) : null,
        maxUsesPerUser: maxUsesPerUser !== undefined && Number(maxUsesPerUser) >= 0 ? Number(maxUsesPerUser) : 1,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        isActive: Boolean(isActive)
      }
    });

    res.status(201).json({
      success: true,
      message: `Coupon "${coupon.code}" created successfully!`,
      data: formatCoupon(coupon)
    });
  } catch (error) {
    next(error);
  }
});

router.patch('/admin/coupons/:id', protectAdmin, async (req, res, next) => {
  try {
    const { isActive, description, discountType, discountValue, applicableTo, maxUses, maxUsesPerUser, expiresAt } = req.body;
    const data = {};
    if (typeof isActive === 'boolean') data.isActive = isActive;
    if (description !== undefined) data.description = String(description).trim();
    if (discountType && ['PERCENTAGE', 'FLAT'].includes(discountType)) data.discountType = discountType;
    if (discountValue !== undefined && Number(discountValue) >= 1) data.discountValue = Number(discountValue);
    if (applicableTo && ['ALL', 'SINGLE_SESSION', 'SUBSCRIPTION'].includes(applicableTo)) data.applicableTo = applicableTo;
    if (maxUses !== undefined) data.maxUses = maxUses && Number(maxUses) > 0 ? Number(maxUses) : null;
    if (maxUsesPerUser !== undefined) data.maxUsesPerUser = Number(maxUsesPerUser) >= 0 ? Number(maxUsesPerUser) : 1;
    if (expiresAt !== undefined) data.expiresAt = expiresAt ? new Date(expiresAt) : null;

    const coupon = await prisma.coupon.update({ where: { id: req.params.id }, data });
    res.status(200).json({
      success: true,
      message: `Coupon "${coupon.code}" updated.`,
      data: formatCoupon(coupon)
    });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Coupon not found' });
    }
    next(error);
  }
});

router.delete('/admin/coupons/:id', protectAdmin, async (req, res, next) => {
  try {
    const deleted = await prisma.coupon.delete({ where: { id: req.params.id } });
    res.status(200).json({ success: true, message: `Coupon "${deleted.code}" deleted.` });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Coupon not found' });
    }
    next(error);
  }
});

module.exports = router;
