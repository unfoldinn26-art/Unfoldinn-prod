const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { RedisKeys, invalidateCacheKeys } = require('../config/redis');
const { withId, getDefaultMentorProfileId } = require('../utils/prismaCompat');
const { enqueueAndTryDeliver } = require('../services/notificationQueue');
const { ensureBookingCalendarAndMeet } = require('../services/googleMeetService');
const { acquireAtomicSlotLock, releaseSlotLock } = require('../services/slotLockService');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { protectUser, protectAdmin, optionalAdmin } = require('../middleware/auth');
const { computeDedupFingerprint, paymentLimiter, getClientIp } = require('../middleware/security');
const {
  parsePagination,
  parseStrictInt,
  parseStrictNumber,
  sanitizeBookingForStudent
} = require('../utils/validators');

const DEFAULT_PLANS = [
  {
    code: 'SINGLE_SESSION',
    name: 'Single Mentoring Conversation',
    subtitle: 'One focused 1-on-1 session',
    description: 'Ideal for a specific question, immediate decision check, or your first conversation with Deepak Sir.',
    planType: 'single',
    sessionsCount: 1,
    durationDays: 30,
    price: 500,
    originalPrice: 500,
    badgeText: 'Pay Per Session',
    features: [
      '1 × 30–45 min 1-on-1 mentoring conversation',
      'Personalized 7-Day Next Step action plan',
      'Recorded in your Mentee Dashboard',
      'Flexible date & time slot selection'
    ],
    isPopular: false,
    isActive: true,
    sortOrder: 1
  },
  {
    code: 'MONTHLY_4',
    name: 'Monthly Mentorship Plan',
    subtitle: '4 Sessions / Month • Weekly Rhythm',
    description: 'Designed for continuous weekly clarity, 7-Day Next Step reviews, and steady progress without re-filling forms or paying each time.',
    planType: 'monthly_subscription',
    sessionsCount: 4,
    durationDays: 30,
    price: 1600,
    originalPrice: 2000,
    badgeText: 'Most Popular • Save 20%',
    features: [
      '4 × 1-on-1 mentoring sessions in 30 days (1/week rhythm)',
      '1-Click instant session booking with Subscription Credits',
      'Continuous 7-Day Next Step tracking & mentor notes',
      'Priority slot scheduling & WhatsApp check-ins'
    ],
    isPopular: true,
    isActive: true,
    sortOrder: 2
  },
  {
    code: 'QUARTERLY_8',
    name: 'Deep Transition Pack (90 Days)',
    subtitle: '8 Sessions / 3 Months • Complete Journey',
    description: 'Comprehensive mentorship through major college, career, higher-education, or life transitions over a 90-day horizon.',
    planType: 'multi_pack',
    sessionsCount: 8,
    durationDays: 90,
    price: 2800,
    originalPrice: 4000,
    badgeText: 'Best Value • Save 30%',
    features: [
      '8 × 1-on-1 mentoring sessions valid for 90 days',
      '1-Click instant booking anytime from your credit balance',
      'End-to-end career, confidence & opportunity roadmap',
      'Parent alignment conversation included if desired'
    ],
    isPopular: false,
    isActive: true,
    sortOrder: 3
  }
];

function formatPlan(p) {
  if (!p) return null;
  return {
    ...p,
    _id: p.id,
    price: Number(p.price),
    originalPrice: p.originalPrice !== null && p.originalPrice !== undefined ? Number(p.originalPrice) : null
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

let plansBootstrapped = false;

async function ensureDefaultPlans() {
  if (plansBootstrapped) return;
  const count = await prisma.subscriptionPlan.count();
  if (count === 0) {
    const feeSetting = await prisma.setting.findUnique({ where: { key: 'sessionFee' } });
    const singleFee = feeSetting && Number(feeSetting.value) > 0 ? Number(feeSetting.value) : 500;

    for (const p of DEFAULT_PLANS) {
      const payload = p.code === 'SINGLE_SESSION' ? { ...p, price: singleFee, originalPrice: singleFee } : p;
      await prisma.subscriptionPlan.upsert({
        where: { code: payload.code },
        update: {},
        create: payload
      });
    }
  }
  plansBootstrapped = true;
}

// @route   GET /api/subscriptions/plans
// @desc    Get active subscription & session plans (or all if Admin)
// @access  Public (with optionalAdmin)
router.get('/plans', optionalAdmin, async (req, res, next) => {
  try {
    await ensureDefaultPlans();

    const where = req.admin && req.query.all === 'true' ? {} : { isActive: true };
    const plans = await prisma.subscriptionPlan.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }]
    });

    if (!req.admin) {
      res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    }
    res.status(200).json({
      success: true,
      count: plans.length,
      data: plans.map(formatPlan)
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/subscriptions/book-with-credit
// @desc    Book a session instantaneously using 1 active Subscription Credit (Zero gateway checkout)
// @access  Private (User)
router.post('/book-with-credit', paymentLimiter, protectUser, async (req, res, next) => {
  let acquiredLock = null;
  let transactionCommitted = false;
  try {
    const user = req.user;
    if (!user.onboardingCompleted || !user.phone) {
      return res.status(400).json({
        success: false,
        error: 'Please complete your one-time profile onboarding before booking.'
      });
    }

    const { topic, usefulGoal, preferredDate, preferredTime, idempotencyKey } = req.body;
    if (!topic || !String(topic).trim()) {
      return res.status(400).json({
        success: false,
        error: 'Please share in a line or two what you would like to focus on in this session.'
      });
    }
    if (!preferredDate || !preferredTime) {
      return res.status(400).json({
        success: false,
        error: 'Please select both a Preferred Date and an available Time Slot for your session.'
      });
    }

    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const dedupKey = idempotencyKey
      ? String(idempotencyKey).trim()
      : computeDedupFingerprint([user.id, topic, preferredDate, preferredTime]);

    const existingRecentBooking = await prisma.booking.findFirst({
      where: {
        studentId: user.id,
        idempotencyKey: dedupKey,
        createdAt: { gte: twoMinutesAgo }
      }
    });

    if (existingRecentBooking) {
      return res.status(200).json({
        success: true,
        duplicatePrevented: true,
        message: 'Session already confirmed!',
        data: { ...sanitizeBookingForStudent(existingRecentBooking), userId: existingRecentBooking.studentId }
      });
    }

    const now = new Date();
    const targetSub = await prisma.userSubscription.findFirst({
      where: {
        userId: user.id,
        status: 'active',
        remainingCredits: { gt: 0 },
        expiresAt: { gt: now }
      },
      orderBy: { expiresAt: 'asc' }
    });

    if (!targetSub) {
      return res.status(400).json({
        success: false,
        error: 'You do not have any active session credits remaining. Please choose a Monthly Plan or Single Session.'
      });
    }

    const slotReservation = await acquireAtomicSlotLock({
      preferredDate,
      preferredTime,
      duration: 45,
      userId: user.id,
      userSubscriptionId: targetSub.id,
      status: 'confirmed'
    });
    acquiredLock = slotReservation.lock;
    const slotWindow = slotReservation.slotWindow;
    const mentorProfileId = slotReservation.mentorProfileId || (await getDefaultMentorProfileId());

    // Atomic PostgreSQL transaction: decrement credit, create booking, bind SlotLock, write ledger entry
    const { booking: createdBooking, updatedSub } = await prisma.$transaction(async (tx) => {
      const dec = await tx.userSubscription.updateMany({
        where: {
          id: targetSub.id,
          status: 'active',
          remainingCredits: { gt: 0 },
          expiresAt: { gt: now }
        },
        data: {
          remainingCredits: { decrement: 1 },
          usedCredits: { increment: 1 }
        }
      });

      if (dec.count === 0) {
        const err = new Error('Could not reserve session credit due to a concurrent request. Please refresh and try again.');
        err.statusCode = 409;
        throw err;
      }

      const subAfter = await tx.userSubscription.findUnique({ where: { id: targetSub.id } });
      const previousSessionsCount = await tx.booking.count({
        where: { studentId: user.id, status: { not: 'cancelled' } }
      });

      const booking = await tx.booking.create({
        data: {
          studentId: user.id,
          mentorProfileId,
          sessionNumber: previousSessionsCount + 1,
          bookingMode: 'subscription_credit',
          userSubscriptionId: subAfter.id,
          planCode: subAfter.planCode,
          idempotencyKey: dedupKey,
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
          source: user.source || 'Returning Mentee (Subscription Credit)',
          referredBy: user.referredBy || null,
          topic: String(topic).trim().slice(0, 1000),
          concern: String(topic).trim().slice(0, 1000),
          usefulGoal: usefulGoal ? String(usefulGoal).trim().slice(0, 500) : '',
          preferredDate: new Date(preferredDate),
          preferredTime: String(preferredTime).trim(),
          scheduledStartAt: slotWindow.startDate,
          scheduledEndAt: slotWindow.endDate,
          aiNotesConsent: Boolean(req.body.aiNotesConsent),
          aiNotesConsentAt: req.body.aiNotesConsent ? now : null,
          status: 'confirmed',
          paymentRequired: false,
          paymentStatus: 'credit_redeemed',
          paymentMode: `SUBSCRIPTION_CREDIT (${subAfter.planCode})`,
          paymentTime: now
        }
      });

      // Bind acquired SlotLock inside the same transaction so it is never detached or lost
      await tx.slotLock.update({
        where: { id: String(acquiredLock.id || acquiredLock._id) },
        data: {
          bookingId: booking.id,
          userSubscriptionId: subAfter.id,
          status: 'confirmed',
          expiresAt: null
        }
      });

      await tx.subscriptionCreditLedger.create({
        data: {
          userSubscriptionId: subAfter.id,
          action: 'CONSUMED',
          bookingId: booking.id,
          creditsDelta: -1,
          balanceAfter: subAfter.remainingCredits,
          note: `Booked Session #${booking.sessionNumber}: ${String(booking.topic || '').slice(0, 60)}`
        }
      });

      let finalSub = subAfter;
      if (subAfter.remainingCredits === 0) {
        finalSub = await tx.userSubscription.update({
          where: { id: subAfter.id },
          data: { status: 'exhausted' }
        });
      }

      return { booking, updatedSub: finalSub };
    });

    transactionCommitted = true;

    let booking = createdBooking;
    await ensureBookingCalendarAndMeet({ ...booking, _id: booking.id, userId: booking.studentId }).catch((err) =>
      console.warn('[Subscriptions] Calendar/Meet sync notice:', err.message)
    );
    booking = (await prisma.booking.findUnique({ where: { id: booking.id } })) || createdBooking;

    const safeBooking = { ...sanitizeBookingForStudent(booking), userId: booking.studentId };
    await enqueueAndTryDeliver({
      idempotencyKey: `booking_confirmed_credit:${booking.id}`,
      jobType: 'BOOKING_CONFIRMED',
      recipient: booking.email || process.env.ADMIN_NOTIFICATION_EMAIL || 'unfoldinn26@gmail.com',
      payload: { booking: safeBooking, stage: 'confirmed' }
    }).catch((err) => console.warn('[Subscriptions] Notification queue notice:', err.message));

    res.status(201).json({
      success: true,
      message: `Session #${booking.sessionNumber} confirmed using 1 credit from your ${updatedSub.planName}!`,
      data: safeBooking,
      subscription: formatSub(updatedSub),
      emailNotifications: {
        userNotified: true,
        adminNotified: true
      }
    });
  } catch (error) {
    // Only release the lock if the booking transaction did NOT commit
    if (acquiredLock && !transactionCommitted) {
      await releaseSlotLock({ lockId: acquiredLock.id || acquiredLock._id });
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

// @route   PUT /api/subscriptions/plans/:id
// @desc    Update subscription plan pricing, sessions count, features or active state (Admin)
// @access  Private (Admin)
router.put('/plans/:id', protectAdmin, async (req, res, next) => {
  try {
    const allowedFields = [
      'name',
      'subtitle',
      'description',
      'sessionsCount',
      'durationDays',
      'price',
      'originalPrice',
      'badgeText',
      'features',
      'isPopular',
      'isActive',
      'sortOrder'
    ];
    const updates = {};
    for (const key of allowedFields) {
      if (req.body[key] !== undefined) {
        updates[key] = req.body[key];
      }
    }

    if (updates.price !== undefined) {
      const price = parseStrictNumber(updates.price, { min: 1, max: 500000 });
      if (price === null) {
        return res.status(400).json({ success: false, error: 'Plan price must be a positive number (>= 1).' });
      }
      updates.price = price;
    }
    if (updates.originalPrice !== undefined && updates.originalPrice !== null) {
      const orig = parseStrictNumber(updates.originalPrice, { min: 0, max: 500000 });
      if (orig === null) {
        return res.status(400).json({ success: false, error: 'Original price must be a non-negative number.' });
      }
      updates.originalPrice = orig;
    }
    if (updates.sessionsCount !== undefined) {
      const sc = parseStrictInt(updates.sessionsCount, { min: 1, max: 200 });
      if (sc === null) {
        return res.status(400).json({ success: false, error: 'sessionsCount must be a positive integer.' });
      }
      updates.sessionsCount = sc;
    }
    if (updates.durationDays !== undefined) {
      const dd = parseStrictInt(updates.durationDays, { min: 1, max: 730 });
      if (dd === null) {
        return res.status(400).json({ success: false, error: 'durationDays must be a positive integer.' });
      }
      updates.durationDays = dd;
    }
    if (updates.sortOrder !== undefined) {
      const so = parseStrictInt(updates.sortOrder, { min: 0, max: 1000 });
      if (so === null) {
        return res.status(400).json({ success: false, error: 'sortOrder must be a non-negative integer.' });
      }
      updates.sortOrder = so;
    }

    const plan = await prisma.subscriptionPlan.update({
      where: { id: req.params.id },
      data: updates
    });

    if (plan.code === 'SINGLE_SESSION' && updates.price !== undefined) {
      await prisma.setting.upsert({
        where: { key: 'sessionFee' },
        update: { value: Number(updates.price) },
        create: { key: 'sessionFee', value: Number(updates.price) }
      });
      await invalidateCacheKeys(RedisKeys.settingsCache());
    }

    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: req.admin.role || 'admin',
      action: 'SUBSCRIPTION_PLAN_UPDATED',
      entityType: 'SubscriptionPlan',
      entityId: plan.id,
      afterState: updates,
      ip: getClientIp(req),
      userAgent: req.headers['user-agent']
    });

    res.status(200).json({
      success: true,
      message: 'Subscription plan updated successfully',
      data: formatPlan(plan)
    });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Subscription plan not found' });
    }
    next(error);
  }
});

// @route   GET /api/subscriptions/admin/all
// @desc    Get all user subscriptions & credit ledgers (Admin, paginated)
// @access  Private (Admin)
router.get('/admin/all', protectAdmin, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
    const [total, subscriptions] = await Promise.all([
      prisma.userSubscription.count(),
      prisma.userSubscription.findMany({
        include: {
          user: {
            select: { id: true, name: true, email: true, phone: true, city: true, institutionOrOrg: true, whereCurrently: true }
          },
          creditLedger: {
            orderBy: { timestamp: 'desc' },
            take: 20
          }
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);

    const formatted = subscriptions.map((s) => ({
      ...formatSub(s),
      userId: s.user ? withId(s.user) : s.userId
    }));

    res.status(200).json({
      success: true,
      count: formatted.length,
      total,
      page,
      limit,
      data: formatted
    });
  } catch (error) {
    next(error);
  }
});

module.exports = {
  router,
  ensureDefaultPlans
};
