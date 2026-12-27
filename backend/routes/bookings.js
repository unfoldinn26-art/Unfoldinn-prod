const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { getDefaultMentorProfileId } = require('../utils/prismaCompat');
const {
  sendBookingStatusUpdateEmail,
  sendSevenDayFollowUpEmail
} = require('../services/emailService');
const { enqueueAndTryDeliver } = require('../services/notificationQueue');
const {
  ensureBookingCalendarAndMeet,
  updateBookingCalendarEvent,
  cancelBookingCalendarEvent
} = require('../services/googleMeetService');
const { generateSessionSummaryForBooking } = require('../services/sessionSummaryService');
const {
  getPaymentSettings,
  evaluateUserFreeSessionEligibility,
  validateAndComputeCoupon,
  recordCouponRedemption
} = require('../services/couponService');
const {
  STANDARD_TIME_SLOTS,
  acquireAtomicSlotLock,
  bindAndConfirmSlotLock,
  releaseSlotLock,
  getAvailableSlotsForDate
} = require('../services/slotLockService');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { protectAdmin, optionalAuth } = require('../middleware/auth');
const { publicFormLimiter, computeDedupFingerprint, getClientIp } = require('../middleware/security');
const {
  parsePagination,
  parseStrictInt,
  parseValidDate,
  sanitizeBookingForStudent
} = require('../utils/validators');

const VALID_BOOKING_STATUSES = ['pending', 'confirmed', 'completed', 'cancelled'];
const VALID_PAYMENT_STATUSES = ['not_required', 'pending', 'paid', 'failed', 'refunded', 'credit_redeemed'];
const VALID_ACTION_STATUSES = ['not-started', 'pending', 'in-progress', 'done', 'completed'];

function formatBooking(b) {
  if (!b) return null;
  return {
    ...b,
    _id: b.id,
    userId: b.studentId,
    discountAmount: b.discountAmount !== undefined ? Number(b.discountAmount) : 0
  };
}

function formatBookingForCaller(b, isAdmin) {
  if (!b) return null;
  if (isAdmin) return formatBooking(b);
  return { ...sanitizeBookingForStudent(b), userId: b.studentId, discountAmount: Number(b.discountAmount || 0) };
}

async function resolveStudentIdForBooking({ user, email, name, phone, userType }) {
  if (user && (user.id || user._id)) return String(user.id || user._id);
  const cleanEmail = String(email || '').trim().toLowerCase() || `guest-${String(phone || Date.now()).replace(/[^0-9]/g, '')}@guest.unfoldinn.com`;
  let existing = await prisma.user.findUnique({ where: { email: cleanEmail }, select: { id: true } });
  if (existing) return existing.id;
  const created = await prisma.user.create({
    data: {
      email: cleanEmail,
      name: String(name || 'Guest Mentee').trim(),
      phone: phone ? String(phone).trim() : null,
      userType: ['student', 'parent', 'institution', 'mentor', 'other'].includes(userType) ? userType : 'student',
      authProvider: 'email',
      onboardingCompleted: false
    },
    select: { id: true }
  });
  return created.id;
}

// GET /api/bookings/available-slots - Live time-slot availability for a date (prevents clashes)
router.get('/available-slots', optionalAuth, async (req, res) => {
  try {
    const { date, excludeBookingId } = req.query;
    if (!date) {
      return res.status(200).json({
        success: true,
        data: {
          date: null,
          timezone: 'Asia/Kolkata',
          standardSlots: STANDARD_TIME_SLOTS,
          slots: STANDARD_TIME_SLOTS.map((slot) => ({
            slot,
            available: true,
            reason: 'available'
          }))
        }
      });
    }

    // Only allow excludeBookingId if caller is Admin OR owns that booking (prevents unauthenticated slot probing)
    let authorizedExcludeId = null;
    if (excludeBookingId) {
      const candidateId = String(excludeBookingId).trim();
      if (req.admin) {
        authorizedExcludeId = candidateId;
      } else if (req.user) {
        const owned = await prisma.booking.findFirst({
          where: { id: candidateId, studentId: req.user.id },
          select: { id: true }
        });
        if (owned) authorizedExcludeId = owned.id;
      }
    }

    const availability = await getAvailableSlotsForDate(date, authorizedExcludeId);
    res.set('Cache-Control', 'private, max-age=5, stale-while-revalidate=30');
    return res.status(200).json({
      success: true,
      data: {
        ...availability,
        standardSlots: STANDARD_TIME_SLOTS
      }
    });
  } catch (error) {
    return res.status(error.statusCode || 400).json({
      success: false,
      error: error.message || 'Failed to check available time slots'
    });
  }
});

// POST /api/bookings - Create booking (Complimentary Introductory Session, 100% Coupon Waiver, OR Admin Manual Entry)
router.post('/', publicFormLimiter, optionalAuth, async (req, res, next) => {
  let acquiredLock = null;
  let claimedFreeSessionForUserId = null;
  let dedupKey = null;
  try {
    const isAdminManual = Boolean(req.admin);
    const user = req.user || null;
    let appliedCouponInfo = null;
    let settings = null;

    if (!isAdminManual) {
      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Please sign in with Google or Email first to book a mentoring session.'
        });
      }
      if (!user.onboardingCompleted) {
        return res.status(400).json({
          success: false,
          error: 'Please complete your one-time post-login profile setup before booking.'
        });
      }

      settings = await getPaymentSettings();
      const rawCouponCode = req.body.couponCode ? String(req.body.couponCode).trim() : '';

      if (rawCouponCode) {
        appliedCouponInfo = await validateAndComputeCoupon({
          code: rawCouponCode,
          user,
          planCode: 'SINGLE_SESSION',
          baseAmount: settings.sessionFee
        });
        if (!appliedCouponInfo.isFreeWithCoupon) {
          return res.status(402).json({
            success: false,
            error: `Coupon "${appliedCouponInfo.code}" reduces the fee to ₹${appliedCouponInfo.finalAmount}. Please proceed through online payment to complete booking.`
          });
        }
      } else {
        const eligibility = await evaluateUserFreeSessionEligibility(user, settings);
        if (!eligibility.canBookFree) {
          return res.status(402).json({
            success: false,
            error: eligibility.reason
          });
        }
      }
    }

    const resolvedName = String(user?.name || req.body.name || '').trim();
    const resolvedPhone = String(user?.phone || req.body.phone || '').trim();
    const resolvedUserType = user?.userType || req.body.userType || 'student';

    if (!resolvedName || !resolvedPhone) {
      return res.status(400).json({
        success: false,
        error: 'Name and phone/WhatsApp number are required.'
      });
    }

    let parsedAge = user?.age ?? null;
    if (parsedAge === null && req.body.age !== undefined && req.body.age !== null && req.body.age !== '') {
      parsedAge = parseStrictInt(req.body.age, { min: 5, max: 100 });
      if (parsedAge === null) {
        return res.status(400).json({ success: false, error: 'Age must be a valid whole number between 5 and 100.' });
      }
    }
    const isUnder18 = Boolean(user?.isUnder18 ?? (resolvedUserType === 'student' && parsedAge && parsedAge < 18));

    if (!isAdminManual && isUnder18) {
      const pName = user?.parentName || req.body.parentName;
      const pPhone = user?.parentPhone || req.body.parentPhone;
      const pConsent = user?.parentConsentConfirmed || req.body.parentConsentConfirmed;
      if (!pName || !pPhone || !pConsent) {
        return res.status(400).json({
          success: false,
          error: 'For students under 18, parent/guardian name, phone number, and consent confirmation are required.'
        });
      }
    }

    if (!isAdminManual && (!req.body.preferredDate || !req.body.preferredTime)) {
      return res.status(400).json({
        success: false,
        error: 'Please select both a Preferred Date and an available Time Slot for your session.'
      });
    }

    let parsedPreferredDate = null;
    if (req.body.preferredDate) {
      parsedPreferredDate = parseValidDate(req.body.preferredDate);
      if (!parsedPreferredDate) {
        return res.status(400).json({ success: false, error: 'Invalid preferredDate format.' });
      }
    }

    const topicText = String(req.body.topic || req.body.concern || '').trim();
    const headerIdempotencyKey = req.headers['x-idempotency-key'];
    dedupKey =
      headerIdempotencyKey || req.body.idempotencyKey
        ? String(headerIdempotencyKey || req.body.idempotencyKey).trim().slice(0, 120)
        : computeDedupFingerprint([user?.id || resolvedPhone, topicText, req.body.preferredDate, req.body.preferredTime]);

    if (!isAdminManual) {
      const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
      const duplicateBooking = await prisma.booking.findFirst({
        where: {
          studentId: user.id,
          idempotencyKey: dedupKey,
          createdAt: { gte: twoMinutesAgo }
        }
      });
      if (duplicateBooking) {
        return res.status(200).json({
          success: true,
          duplicatePrevented: true,
          data: formatBookingForCaller(duplicateBooking, false)
        });
      }
    }

    // Atomically claim 1st complimentary session flag BEFORE acquiring slot lock or creating booking
    if (!isAdminManual && !appliedCouponInfo && user && settings && settings.limitOneFreeSessionPerUser) {
      const atomicClaim = await prisma.user.updateMany({
        where: { id: user.id, hasUsedFreeSession: false },
        data: { hasUsedFreeSession: true }
      });
      if (atomicClaim.count === 0) {
        return res.status(402).json({
          success: false,
          error:
            'You have already completed or booked your 1 complimentary introductory session. From Session #2 onwards, please pay the session fee, use a subscription credit, or apply an admin coupon code.'
        });
      }
      claimedFreeSessionForUserId = user.id;
    }

    // Atomically validate & lock the requested date + time slot
    let slotWindow = null;
    if (req.body.preferredDate && req.body.preferredTime) {
      const slotReservation = await acquireAtomicSlotLock({
        preferredDate: req.body.preferredDate,
        preferredTime: req.body.preferredTime,
        duration: 45,
        userId: user ? user.id : null,
        status: 'confirmed',
        isAdmin: isAdminManual
      });
      acquiredLock = slotReservation.lock;
      slotWindow = slotReservation.slotWindow;
    }

    const [studentId, mentorProfileId] = await Promise.all([
      resolveStudentIdForBooking({
        user,
        email: req.body.email,
        name: resolvedName,
        phone: resolvedPhone,
        userType: resolvedUserType
      }),
      getDefaultMentorProfileId()
    ]);

    const prevCount = await prisma.booking.count({
      where: { studentId, status: { not: 'cancelled' } }
    });

    const bookingMode = isAdminManual
      ? 'admin_manual'
      : appliedCouponInfo
      ? 'coupon_waiver'
      : 'free_intro';

    const bookingStatus =
      isAdminManual && VALID_BOOKING_STATUSES.includes(req.body.status) ? req.body.status : 'confirmed';

    const paymentStatus =
      isAdminManual && VALID_PAYMENT_STATUSES.includes(req.body.paymentStatus)
        ? req.body.paymentStatus
        : 'not_required';

    const bookingPayload = {
      studentId,
      mentorProfileId,
      sessionNumber: prevCount + 1,
      bookingMode,
      idempotencyKey: dedupKey,
      name: resolvedName,
      email: String(user?.email || req.body.email || '').trim().toLowerCase(),
      phone: resolvedPhone,
      whatsapp: String(user?.whatsapp || req.body.whatsapp || resolvedPhone).trim(),
      userType: ['student', 'parent', 'institution', 'mentor', 'other'].includes(resolvedUserType)
        ? resolvedUserType
        : 'student',
      age: parsedAge,
      ageGroup: user?.ageGroup || req.body.ageGroup || 'other',
      isUnder18,
      parentName: user?.parentName || req.body.parentName || '',
      parentPhone: user?.parentPhone || req.body.parentPhone || '',
      parentEmail: user?.parentEmail || req.body.parentEmail || '',
      parentConsentConfirmed: Boolean(user?.parentConsentConfirmed ?? req.body.parentConsentConfirmed),
      whereCurrently: user?.whereCurrently || req.body.whereCurrently || req.body.currentStage || '',
      currentStage: user?.whereCurrently || req.body.whereCurrently || req.body.currentStage || '',
      institutionOrOrg: user?.institutionOrOrg || req.body.institutionOrOrg || '',
      city: user?.city || req.body.city || '',
      topic: topicText.slice(0, 1000),
      concern: topicText.slice(0, 1000),
      usefulGoal: req.body.usefulGoal ? String(req.body.usefulGoal).trim().slice(0, 500) : '',
      preferredDate: parsedPreferredDate,
      preferredTime: req.body.preferredTime ? String(req.body.preferredTime).trim() : null,
      scheduledStartAt: slotWindow ? slotWindow.startDate : null,
      scheduledEndAt: slotWindow ? slotWindow.endDate : null,
      source: user?.source || req.body.source || '',
      referredBy: user?.referredBy || req.body.referredBy || '',
      aiNotesConsent: Boolean(req.body.aiNotesConsent),
      aiNotesConsentAt: req.body.aiNotesConsent ? new Date() : null,
      status: bookingStatus,
      paymentRequired: isAdminManual ? Boolean(req.body.paymentRequired) : false,
      paymentStatus,
      couponCode: appliedCouponInfo ? appliedCouponInfo.code : null,
      discountAmount: appliedCouponInfo ? Number(appliedCouponInfo.discountAmount || 0) : 0,
      paymentMode: isAdminManual
        ? req.body.paymentMode || 'DIRECT_UPI'
        : appliedCouponInfo
        ? `COUPON (${appliedCouponInfo.code})`
        : 'COMPLIMENTARY_INTRO',
      paymentTime: isAdminManual && req.body.paymentTime ? parseValidDate(req.body.paymentTime) : null,
      notes: isAdminManual ? req.body.notes || '' : ''
    };

    let booking = await prisma.booking.create({ data: bookingPayload });
    claimedFreeSessionForUserId = null;

    // Redeem coupon AFTER booking.create succeeds (links bookingId, never burns coupon on create failure)
    if (appliedCouponInfo) {
      try {
        await recordCouponRedemption({
          couponCode: appliedCouponInfo.code,
          user,
          bookingId: booking.id
        });
      } catch (couponErr) {
        await prisma.booking.delete({ where: { id: booking.id } }).catch(() => null);
        throw couponErr;
      }
    }

    if (acquiredLock) {
      await bindAndConfirmSlotLock({
        lockId: acquiredLock.id || acquiredLock._id,
        bookingId: booking.id,
        status: booking.status === 'confirmed' ? 'confirmed' : 'pending_payment'
      });
    }

    if (user && !user.hasUsedFreeSession && bookingPayload.bookingMode === 'free_intro') {
      await prisma.user.update({ where: { id: user.id }, data: { hasUsedFreeSession: true } });
    }

    if (booking.status === 'confirmed') {
      await ensureBookingCalendarAndMeet(formatBooking(booking)).catch((err) =>
        console.warn('[Bookings] Calendar/Meet sync notice:', err.message)
      );
      booking = (await prisma.booking.findUnique({ where: { id: booking.id } })) || booking;
    }

    const formatted = formatBooking(booking);
    const emailStage = formatted.status === 'confirmed' ? 'confirmed' : 'created';
    const delivery = await enqueueAndTryDeliver({
      idempotencyKey: `booking:${formatted.id}:${emailStage}`,
      jobType: emailStage === 'confirmed' ? 'BOOKING_CONFIRMED' : 'BOOKING_CREATED',
      recipient: formatted.email || process.env.ADMIN_NOTIFICATION_EMAIL || 'unfoldinn26@gmail.com',
      payload: { booking: formatted, stage: emailStage },
      immediateTimeoutMs: 3500
    });

    if (isAdminManual) {
      await recordAuditLog({
        actorId: req.admin.id,
        actorRole: req.admin.role || 'admin',
        action: 'BOOKING_ADMIN_CREATED',
        entityType: 'Booking',
        entityId: booking.id,
        ip: getClientIp(req),
        userAgent: req.headers['user-agent']
      });
    }

    res.status(201).json({
      success: true,
      data: formatBookingForCaller(booking, isAdminManual),
      emailNotifications: {
        userNotified: true,
        adminNotified: true,
        deliveredImmediately: Boolean(delivery.deliveredNow),
        queuedForRetry: Boolean(delivery.deferredToCron)
      }
    });
  } catch (error) {
    if (claimedFreeSessionForUserId) {
      await prisma.user
        .update({
          where: { id: claimedFreeSessionForUserId },
          data: { hasUsedFreeSession: false }
        })
        .catch(() => {});
    }
    if (acquiredLock) {
      await releaseSlotLock({ lockId: acquiredLock.id || acquiredLock._id });
    }
    if (error && error.code === 'P2002' && req.user && dedupKey) {
      const existing = await prisma.booking.findFirst({
        where: { studentId: req.user.id, idempotencyKey: dedupKey },
        orderBy: { createdAt: 'desc' }
      });
      if (existing) {
        return res.status(200).json({
          success: true,
          duplicatePrevented: true,
          data: formatBookingForCaller(existing, Boolean(req.admin))
        });
      }
    }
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

// GET /api/bookings - Get all bookings (Admin Only, paginated, no side-effect Google API calls)
router.get('/', protectAdmin, async (req, res, next) => {
  try {
    const { status, userType, userId } = req.query;
    const where = {};
    if (status && VALID_BOOKING_STATUSES.includes(String(status))) where.status = String(status);
    if (userType) where.userType = String(userType);
    if (userId) where.studentId = String(userId);

    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100, maxLimit: 500 });
    const [total, rawBookings] = await Promise.all([
      prisma.booking.count({ where }),
      prisma.booking.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);

    const bookings = rawBookings.map(formatBooking);

    const historyByKey = new Map();
    for (const b of bookings) {
      const key = b.studentId
        ? `uid:${b.studentId}`
        : b.email
        ? `email:${b.email.toLowerCase()}`
        : `phone:${String(b.phone || '').replace(/[^0-9]/g, '').slice(-10)}`;

      if (!historyByKey.has(key)) historyByKey.set(key, []);
      historyByKey.get(key).push({
        _id: b.id,
        id: b.id,
        sessionNumber: b.sessionNumber,
        topic: b.topic || b.concern,
        status: b.status,
        bookingMode: b.bookingMode,
        actionAgreed: b.actionAgreed,
        actionStatus: b.actionStatus,
        studentReflection: b.studentReflection,
        sharedNotes: b.sharedNotes,
        createdAt: b.createdAt,
        preferredDate: b.preferredDate
      });
    }

    const enrichedBookings = bookings.map((b) => {
      const key = b.studentId
        ? `uid:${b.studentId}`
        : b.email
        ? `email:${b.email.toLowerCase()}`
        : `phone:${String(b.phone || '').replace(/[^0-9]/g, '').slice(-10)}`;
      const allForParticipant = historyByKey.get(key) || [];
      return {
        ...b,
        participantTotalSessions: allForParticipant.length,
        participantHistory: allForParticipant.filter((h) => String(h._id) !== String(b.id))
      };
    });

    res.status(200).json({
      success: true,
      count: enrichedBookings.length,
      total,
      page,
      limit,
      data: enrichedBookings
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/bookings/:id - Get single booking (Admin Only)
router.get('/:id', protectAdmin, async (req, res, next) => {
  try {
    const booking = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!booking) {
      return res.status(404).json({ success: false, error: 'Booking not found' });
    }
    res.status(200).json({ success: true, data: formatBooking(booking) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/bookings/:id - Update booking lifecycle, mentor notes & status (Admin Only)
router.patch('/:id', protectAdmin, async (req, res, next) => {
  try {
    const existing = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Booking not found' });
    }

    const allowedAdminUpdates = [
      'status',
      'notes',
      'sharedNotes',
      'followUpDate',
      'actionAgreed',
      'actionStatus',
      'studentReflection',
      'feedback',
      'paymentStatus',
      'paymentMode',
      'preferredDate',
      'preferredTime'
    ];

    const updates = {};
    for (const field of allowedAdminUpdates) {
      if (req.body[field] !== undefined) {
        if (field === 'status') {
          if (!VALID_BOOKING_STATUSES.includes(String(req.body[field]))) {
            return res.status(400).json({ success: false, error: `Invalid booking status: ${req.body[field]}` });
          }
          updates.status = String(req.body[field]);
        } else if (field === 'paymentStatus') {
          if (!VALID_PAYMENT_STATUSES.includes(String(req.body[field]))) {
            return res.status(400).json({ success: false, error: `Invalid paymentStatus: ${req.body[field]}` });
          }
          updates.paymentStatus = String(req.body[field]);
        } else if (field === 'actionStatus') {
          if (!VALID_ACTION_STATUSES.includes(String(req.body[field]))) {
            return res.status(400).json({ success: false, error: `Invalid actionStatus: ${req.body[field]}` });
          }
          updates.actionStatus = String(req.body[field]);
        } else if (field === 'preferredDate' || field === 'followUpDate') {
          if (!req.body[field]) {
            updates[field] = null;
          } else {
            const parsed = parseValidDate(req.body[field]);
            if (!parsed) {
              return res.status(400).json({ success: false, error: `Invalid ${field} date value.` });
            }
            updates[field] = parsed;
          }
        } else {
          updates[field] = req.body[field];
        }
      }
    }

    const slotChanged =
      (updates.preferredDate !== undefined &&
        String(updates.preferredDate || '') !== String(existing.preferredDate || '')) ||
      (updates.preferredTime !== undefined &&
        String(updates.preferredTime || '') !== String(existing.preferredTime || ''));

    const targetStatus = updates.status || existing.status;
    const isUncancelling = existing.status === 'cancelled' && targetStatus !== 'cancelled';
    const isCancelling = updates.status === 'cancelled' && existing.status !== 'cancelled';

    // Re-acquire SlotLock when slot changes OR when un-cancelling a previously cancelled booking
    if ((slotChanged || isUncancelling) && targetStatus !== 'cancelled') {
      const nextDate = updates.preferredDate !== undefined ? updates.preferredDate : existing.preferredDate;
      const nextTime = updates.preferredTime !== undefined ? updates.preferredTime : existing.preferredTime;
      if (nextDate && nextTime) {
        const slotReservation = await acquireAtomicSlotLock({
          preferredDate: nextDate,
          preferredTime: nextTime,
          duration: existing.duration || 45,
          userId: existing.studentId || null,
          bookingId: existing.id,
          excludeBookingId: existing.id,
          status: targetStatus === 'pending' ? 'pending_payment' : 'confirmed',
          isAdmin: true
        });
        updates.scheduledStartAt = slotReservation.slotWindow.startDate;
        updates.scheduledEndAt = slotReservation.slotWindow.endDate;
      }
    }

    const statusOrSlotChanged =
      (updates.status !== undefined && updates.status !== existing.status) || slotChanged;

    const followUpNotesChanged =
      (updates.actionAgreed !== undefined &&
        String(updates.actionAgreed || '').trim() !== '' &&
        updates.actionAgreed !== existing.actionAgreed) ||
      (updates.sharedNotes !== undefined &&
        String(updates.sharedNotes || '').trim() !== '' &&
        updates.sharedNotes !== existing.sharedNotes);

    // Atomically update booking + refund subscription credit / reset free_intro flag in a single Serializable tx
    let booking = await prisma.$transaction(
      async (tx) => {
        const updatedBooking = await tx.booking.update({
          where: { id: req.params.id },
          data: updates
        });

        if (isCancelling && existing.bookingMode === 'subscription_credit' && existing.userSubscriptionId) {
          const priorRefund = await tx.subscriptionCreditLedger.findFirst({
            where: { bookingId: existing.id, action: 'REFUNDED' },
            select: { id: true }
          });
          if (!priorRefund) {
            const sub = await tx.userSubscription.findUnique({ where: { id: existing.userSubscriptionId } });
            if (sub && sub.usedCredits >= 1) {
              const nextStatus =
                sub.status === 'exhausted' && (!sub.expiresAt || new Date(sub.expiresAt) > new Date())
                  ? 'active'
                  : sub.status;
              const updatedSub = await tx.userSubscription.update({
                where: { id: sub.id },
                data: {
                  remainingCredits: { increment: 1 },
                  usedCredits: { decrement: 1 },
                  status: nextStatus
                }
              });
              await tx.subscriptionCreditLedger.create({
                data: {
                  userSubscriptionId: sub.id,
                  action: 'REFUNDED',
                  bookingId: existing.id,
                  creditsDelta: 1,
                  balanceAfter: updatedSub.remainingCredits,
                  note: `Credit restored after Session #${existing.sessionNumber} was cancelled`
                }
              });
            }
          }
        }

        // Reset hasUsedFreeSession when cancelling a free_intro booking if student has no other active free_intro
        if (isCancelling && existing.bookingMode === 'free_intro' && existing.studentId) {
          const otherActiveFree = await tx.booking.count({
            where: {
              studentId: existing.studentId,
              bookingMode: 'free_intro',
              status: { not: 'cancelled' },
              id: { not: existing.id }
            }
          });
          if (otherActiveFree === 0) {
            await tx.user.update({
              where: { id: existing.studentId },
              data: { hasUsedFreeSession: false }
            });
          }
        }

        return updatedBooking;
      },
      { isolationLevel: 'Serializable' }
    );

    // Release slot lock ONLY AFTER booking.update committed
    if (isCancelling) {
      await releaseSlotLock({ bookingId: existing.id }).catch(() => null);
    }

    if (isCancelling) {
      await cancelBookingCalendarEvent(formatBooking(booking)).catch((err) =>
        console.warn('[Bookings] Calendar cancel notice:', err.message)
      );
      booking = (await prisma.booking.findUnique({ where: { id: booking.id } })) || booking;
    } else if (booking.status === 'confirmed' && !booking.meetingLink) {
      await ensureBookingCalendarAndMeet(formatBooking(booking)).catch((err) =>
        console.warn('[Bookings] Calendar create notice:', err.message)
      );
      booking = (await prisma.booking.findUnique({ where: { id: booking.id } })) || booking;
    } else if (slotChanged && booking.status !== 'cancelled') {
      await updateBookingCalendarEvent(formatBooking(booking)).catch((err) =>
        console.warn('[Bookings] Calendar reschedule notice:', err.message)
      );
      booking = (await prisma.booking.findUnique({ where: { id: booking.id } })) || booking;
    }

    if (
      booking.status === 'completed' &&
      (existing.status !== 'completed' ||
        updates.notes !== undefined ||
        updates.sharedNotes !== undefined ||
        updates.actionAgreed !== undefined ||
        updates.feedback !== undefined)
    ) {
      try {
        await generateSessionSummaryForBooking(booking.id);
        booking = (await prisma.booking.findUnique({ where: { id: booking.id } })) || booking;
      } catch (sumErr) {
        console.warn('[Bookings] Non-fatal session summary generation warning:', sumErr.message);
      }
    }

    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: req.admin.role || 'admin',
      action: 'BOOKING_UPDATED_BY_ADMIN',
      entityType: 'Booking',
      entityId: booking.id,
      beforeState: { status: existing.status, preferredDate: existing.preferredDate, preferredTime: existing.preferredTime },
      afterState: updates,
      ip: getClientIp(req),
      userAgent: req.headers['user-agent']
    });

    const formatted = formatBooking(booking);
    // Non-fatal email notifications (never return 500 after DB commit!)
    if (statusOrSlotChanged) {
      await sendBookingStatusUpdateEmail(formatted, 'admin_lifecycle_update').catch((err) =>
        console.warn('[Bookings] Non-fatal status email notice:', err.message)
      );
    }
    if (followUpNotesChanged) {
      await sendSevenDayFollowUpEmail(formatted).catch((err) =>
        console.warn('[Bookings] Non-fatal follow-up email notice:', err.message)
      );
    }

    res.status(200).json({ success: true, data: formatted });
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

module.exports = router;
