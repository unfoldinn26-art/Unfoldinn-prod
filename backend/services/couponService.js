const { prisma } = require('../config/prisma');
const { withId } = require('../utils/prismaCompat');
const { RedisKeys, getCache, setCache } = require('../config/redis');

/**
 * Read payment, introductory complimentary session, and fee settings from Redis Cache -> Neon PostgreSQL
 */
async function getPaymentSettings({ bypassCache = false } = {}) {
  if (!bypassCache) {
    const cached = await getCache(RedisKeys.settingsCache()).catch(() => null);
    if (cached && typeof cached === 'object') {
      return cached;
    }
  }

  const keys = [
    'paymentsEnabled',
    'sessionFee',
    'firstSessionFreeEnabled',
    'limitOneFreeSessionPerUser',
    'feeNotice'
  ];

  // Do NOT swallow DB errors — failing closed prevents transient DB errors from caching paymentsEnabled: false
  const pgDocs = await prisma.setting.findMany({ where: { key: { in: keys } } });
  const map = {};
  for (const doc of pgDocs) {
    map[doc.key] = doc.value;
  }

  const parsedFee = map.sessionFee !== undefined ? Number(map.sessionFee) : NaN;
  const sessionFee = Number.isFinite(parsedFee) && parsedFee >= 0 ? parsedFee : 500;

  const result = {
    paymentsEnabled: map.paymentsEnabled !== undefined ? Boolean(map.paymentsEnabled) : false,
    sessionFee,
    firstSessionFreeEnabled: map.firstSessionFreeEnabled !== undefined ? Boolean(map.firstSessionFreeEnabled) : true,
    limitOneFreeSessionPerUser: map.limitOneFreeSessionPerUser !== undefined ? Boolean(map.limitOneFreeSessionPerUser) : true,
    feeNotice: typeof map.feeNotice === 'string' ? map.feeNotice : ''
  };

  await setCache(RedisKeys.settingsCache(), result, 600).catch(() => null);
  return result;
}

/**
 * Determine whether a user is eligible to book a ₹0 complimentary introductory session right now
 */
async function evaluateUserFreeSessionEligibility(user, preloadedSettings = null) {
  const settings = preloadedSettings || (await getPaymentSettings());

  const userId = user?.id || user?._id || null;
  let prevBookingsCount = 0;
  if (userId) {
    prevBookingsCount = await prisma.booking.count({
      where: {
        studentId: String(userId),
        status: { not: 'cancelled' }
      }
    });
  }

  const hasAlreadyBookedFirstSession = Boolean(user?.hasUsedFreeSession) || prevBookingsCount >= 1;

  // Case 1: User has NOT used their 1st session yet
  if (!hasAlreadyBookedFirstSession) {
    const canBookFree = !settings.paymentsEnabled || settings.firstSessionFreeEnabled;
    return {
      canBookFree,
      hasAlreadyBookedFirstSession: false,
      prevBookingsCount,
      reason: canBookFree
        ? 'Eligible for 1st Complimentary Introductory Session'
        : 'Paid consultation fee is active for all sessions.'
    };
  }

  // Case 2: User HAS already booked their 1st session (Session #2+)
  if (settings.limitOneFreeSessionPerUser) {
    return {
      canBookFree: false,
      hasAlreadyBookedFirstSession: true,
      prevBookingsCount,
      reason:
        'You have already completed or booked your 1 complimentary introductory session. From Session #2 onwards, please pay the session fee, use a subscription credit, or apply an admin coupon code.'
    };
  }

  // Case 3: Admin explicitly turned OFF limitOneFreeSessionPerUser AND global paymentsEnabled is OFF
  const canBookFree = !settings.paymentsEnabled;
  return {
    canBookFree,
    hasAlreadyBookedFirstSession: true,
    prevBookingsCount,
    reason: canBookFree
      ? 'Complimentary mode enabled by Admin'
      : 'Online session payment, subscription credit, or coupon code is required.'
  };
}

/**
 * Validate a coupon code and calculate the exact discount for a given baseAmount & planCode
 */
async function validateAndComputeCoupon({ code, user, planCode = 'SINGLE_SESSION', baseAmount }) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) {
    const err = new Error('Please enter a coupon code.');
    err.statusCode = 400;
    throw err;
  }

  const coupon = await prisma.coupon.findUnique({ where: { code: normalizedCode } });
  if (!coupon || !coupon.isActive) {
    const err = new Error('Invalid or inactive coupon code.');
    err.statusCode = 404;
    throw err;
  }

  if (coupon.expiresAt && new Date(coupon.expiresAt) <= new Date()) {
    const err = new Error('This coupon code has expired.');
    err.statusCode = 400;
    throw err;
  }

  if (coupon.maxUses && coupon.maxUses > 0 && coupon.usedCount >= coupon.maxUses) {
    const err = new Error('This coupon code has reached its maximum usage limit.');
    err.statusCode = 400;
    throw err;
  }

  if (user && coupon.maxUsesPerUser && coupon.maxUsesPerUser > 0) {
    const userId = user.id || user._id || null;
    const orClauses = [];
    if (userId) orClauses.push({ userId: String(userId) });
    if (user.email) {
      orClauses.push({
        email: { equals: String(user.email).trim().toLowerCase(), mode: 'insensitive' }
      });
    }

    if (orClauses.length > 0) {
      const userUses = await prisma.couponRedemption.count({
        where: {
          couponId: coupon.id,
          OR: orClauses
        }
      });

      if (userUses >= coupon.maxUsesPerUser) {
        const err = new Error('You have already used this coupon code the maximum number of times.');
        err.statusCode = 400;
        throw err;
      }
    }
  }

  const isSubscriptionPlan = planCode && planCode !== 'SINGLE_SESSION';
  if (coupon.applicableTo === 'SINGLE_SESSION' && isSubscriptionPlan) {
    const err = new Error('This coupon is valid only for Single Mentoring Sessions.');
    err.statusCode = 400;
    throw err;
  }
  if (coupon.applicableTo === 'SUBSCRIPTION' && !isSubscriptionPlan) {
    const err = new Error('This coupon is valid only for Monthly / Multi-Session Subscription Plans.');
    err.statusCode = 400;
    throw err;
  }

  const originalAmount = Math.max(0, Number(baseAmount || 0));
  const numericDiscountValue = Number(coupon.discountValue || 0);
  let discountAmount = 0;

  if (coupon.discountType === 'PERCENTAGE') {
    const pct = Math.min(100, Math.max(1, numericDiscountValue));
    discountAmount = Math.round((originalAmount * pct) / 100);
  } else {
    discountAmount = Math.min(originalAmount, Math.max(0, numericDiscountValue));
  }

  const finalAmount = Math.max(0, originalAmount - discountAmount);
  const compatCoupon = { ...withId(coupon), discountValue: numericDiscountValue };

  return {
    coupon: compatCoupon,
    code: coupon.code,
    description: coupon.description,
    discountType: coupon.discountType,
    discountValue: numericDiscountValue,
    applicableTo: coupon.applicableTo,
    originalAmount,
    discountAmount,
    finalAmount,
    isFreeWithCoupon: finalAmount === 0
  };
}

/**
 * Record coupon redemption atomically inside a Serializable transaction with P2034 retry.
 * All eligibility checks (isActive, expiresAt, maxUses, maxUsesPerUser) execute inside the tx.
 */
async function recordCouponRedemption({ couponCode, user, orderId = null, bookingId = null }) {
  if (!couponCode) return null;
  const normalizedCode = String(couponCode).trim().toUpperCase();
  const userId = user?.id || user?._id || null;
  const normalizedEmail = user?.email ? String(user.email).trim().toLowerCase() : null;

  // Validate paymentOrderId FK if orderId is provided (may be a Cashfree orderId rather than PaymentOrder.id)
  let validPaymentOrderId = null;
  if (orderId) {
    const existingOrder = await prisma.paymentOrder
      .findUnique({ where: { id: String(orderId) }, select: { id: true } })
      .catch(() => null);
    if (existingOrder) {
      validPaymentOrderId = existingOrder.id;
    }
  }

  const validBookingId = bookingId ? String(bookingId) : null;
  const maxRetries = 3;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const updatedCoupon = await prisma.$transaction(async (tx) => {
        const coupon = await tx.coupon.findUnique({ where: { code: normalizedCode } });
        if (!coupon || !coupon.isActive) {
          const err = new Error('Invalid or inactive coupon code.');
          err.statusCode = 404;
          throw err;
        }
        if (coupon.expiresAt && new Date(coupon.expiresAt) <= new Date()) {
          const err = new Error('This coupon code has expired.');
          err.statusCode = 400;
          throw err;
        }

        // Prevent duplicate redemption for the same paymentOrderId or bookingId
        const dupOr = [];
        if (validPaymentOrderId) dupOr.push({ paymentOrderId: validPaymentOrderId });
        if (validBookingId) dupOr.push({ bookingId: validBookingId });

        if (dupOr.length > 0) {
          const existingRedemption = await tx.couponRedemption.findFirst({
            where: {
              couponId: coupon.id,
              OR: dupOr
            },
            select: { id: true }
          });
          if (existingRedemption) {
            return coupon;
          }
        }

        if (coupon.maxUsesPerUser && coupon.maxUsesPerUser > 0) {
          const orClauses = [];
          if (userId) orClauses.push({ userId: String(userId) });
          if (normalizedEmail) {
            orClauses.push({ email: { equals: normalizedEmail, mode: 'insensitive' } });
          }
          if (orClauses.length === 0) {
            const err = new Error('User identity is required to redeem this coupon.');
            err.statusCode = 400;
            throw err;
          }
          const redemptionCount = await tx.couponRedemption.count({
            where: {
              couponId: coupon.id,
              OR: orClauses
            }
          });
          if (redemptionCount >= coupon.maxUsesPerUser) {
            const err = new Error('This coupon has reached its per-user redemption limit.');
            err.statusCode = 409;
            throw err;
          }
        }

        // Enforce maxUses atomically
        if (coupon.maxUses && coupon.maxUses > 0) {
          const incResult = await tx.coupon.updateMany({
            where: {
              id: coupon.id,
              usedCount: { lt: coupon.maxUses }
            },
            data: { usedCount: { increment: 1 } }
          });
          if (incResult.count === 0) {
            const err = new Error('This coupon has reached its global redemption limit.');
            err.statusCode = 409;
            throw err;
          }
        } else {
          await tx.coupon.update({
            where: { id: coupon.id },
            data: { usedCount: { increment: 1 } }
          });
        }

        await tx.couponRedemption.create({
          data: {
            couponId: coupon.id,
            userId: userId ? String(userId) : null,
            email: normalizedEmail,
            paymentOrderId: validPaymentOrderId,
            bookingId: validBookingId,
            usedAt: new Date()
          }
        });

        return tx.coupon.findUnique({ where: { id: coupon.id } });
      }, { isolationLevel: 'Serializable' });

      return updatedCoupon
        ? { ...withId(updatedCoupon), discountValue: Number(updatedCoupon.discountValue || 0) }
        : null;
    } catch (err) {
      if (err.code === 'P2034' && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 50 * attempt));
        continue;
      }
      if (err.code === 'P2002') {
        const current = await prisma.coupon.findUnique({ where: { code: normalizedCode } });
        return current ? { ...withId(current), discountValue: Number(current.discountValue || 0) } : null;
      }
      throw err;
    }
  }
  return null;
}

module.exports = {
  getPaymentSettings,
  evaluateUserFreeSessionEligibility,
  validateAndComputeCoupon,
  recordCouponRedemption
};
