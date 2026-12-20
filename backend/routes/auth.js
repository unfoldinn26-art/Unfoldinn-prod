const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { Prisma } = require('@prisma/client');
const { sendOtpEmail } = require('../services/emailOtp');
const {
  sendWelcomeEmail,
  sendSecurityAlertEmail,
  sendParentalConsentNotificationEmail,
  sendAccountErasureConfirmationEmail
} = require('../services/emailService');
const {
  getGoogleIntegrationStatus,
  ensureBookingCalendarAndMeet
} = require('../services/googleMeetService');
const { acquireAtomicSlotLock, releaseSlotLock } = require('../services/slotLockService');
const { normalizePhone10, sendPhoneOtpSms, isSmsGatewayConfigured } = require('../services/phoneOtp');
const { protectUser, protectAdmin } = require('../middleware/auth');
const { authLimiter, honeypotMiddleware, getClientIp, createTargetRateLimiter } = require('../middleware/security');

const emailOtpHourlyLimiter = createTargetRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyPrefix: 'otp_email_hourly',
  message: 'Too many verification codes requested for this email. Please wait an hour and try again.'
});
const { verifyCaptcha } = require('../middleware/captcha');
const { prisma } = require('../config/prisma');
const {
  RedisKeys,
  checkOtpCooldown,
  storeOtpInGoldfish,
  verifyOtpInGoldfish,
  getCachedJson,
  invalidateCacheKeys
} = require('../config/redis');
const {
  writeAuditLog,
  writeConsentRecord
} = require('../services/auditAndConsentService');
const { mightExistEmail, addEmailToBloom } = require('../utils/bloomFilter');
const { withId, withIds, sanitizeUser } = require('../utils/prismaCompat');
const { isR2Configured, uploadBase64ImageToR2 } = require('../services/r2Storage');

function hashEmailOtp(email, otp) {
  return crypto
    .createHash('sha256')
    .update(`${String(email).toLowerCase().trim()}:${String(otp).trim()}:${process.env.JWT_SECRET}`)
    .digest('hex');
}

function hashPhoneOtp(phone10, otp) {
  return crypto
    .createHash('sha256')
    .update(`PHONE:${String(phone10).trim()}:${String(otp).trim()}:${process.env.JWT_SECRET}`)
    .digest('hex');
}

function isAccountLocked(record) {
  return Boolean(record && record.lockUntil && new Date(record.lockUntil).getTime() > Date.now());
}

/**
 * Generate signed User JWT with explicit tokenType='user' claim
 */
function generateUserToken(userId, tokenVersion = 0) {
  return jwt.sign(
    { id: userId, tokenType: 'user', tokenVersion },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

/**
 * In PostgreSQL/Prisma, Booking.studentId is a required non-nullable FK,
 * so guest bookings without a linked User cannot exist. Kept as a safe no-op.
 */
async function linkHistoricalBookings() {
  return;
}

/**
 * Fetch user's active subscription & credit summary (auto-expiring outdated ones)
 */
async function getUserSubscriptionSummary(userId) {
  const now = new Date();

  // Auto-mark expired subscriptions
  await prisma.userSubscription.updateMany({
    where: { userId, status: 'active', expiresAt: { lte: now } },
    data: { status: 'expired' }
  });

  // Auto-mark exhausted subscriptions
  await prisma.userSubscription.updateMany({
    where: { userId, status: 'active', remainingCredits: { lte: 0 } },
    data: { status: 'exhausted' }
  });

  const rawActiveSubscriptions = await prisma.userSubscription.findMany({
    where: {
      userId,
      status: 'active',
      remainingCredits: { gt: 0 },
      expiresAt: { gt: now }
    },
    orderBy: { expiresAt: 'asc' } // Use earliest expiring credits first
  });

  const activeSubscriptions = withIds(rawActiveSubscriptions);

  const remainingCredits = activeSubscriptions.reduce(
    (sum, sub) => sum + (sub.remainingCredits || 0),
    0
  );

  const totalCredits = activeSubscriptions.reduce(
    (sum, sub) => sum + (sub.totalCredits || 0),
    0
  );

  const primarySubscription = activeSubscriptions[0] || null;
  const sessionCount = await prisma.booking.count({
    where: {
      studentId: userId,
      status: { in: ['confirmed', 'completed', 'pending'] }
    }
  });

  return {
    activeSubscription: primarySubscription,
    activeSubscriptions,
    remainingCredits,
    totalCredits,
    sessionCount
  };
}

/**
 * Verify Google Credential (supports both ID Token from Google Identity Services and OAuth2 Access Token)
 */
async function verifyGoogleCredential({ credential, accessToken }) {
  if (credential) {
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    );
    if (!resp.ok) {
      throw new Error('Invalid Google ID token');
    }
    const payload = await resp.json();

    if (!process.env.GOOGLE_CLIENT_ID || payload.aud !== process.env.GOOGLE_CLIENT_ID) {
      throw new Error('Google token client ID mismatch');
    }
    if (!payload.email || payload.email_verified === 'false') {
      throw new Error('Google account email is not verified');
    }
    return {
      googleId: payload.sub,
      email: payload.email.toLowerCase(),
      name: payload.name || payload.given_name || payload.email.split('@')[0],
      avatar: payload.picture || ''
    };
  }

  throw new Error('A Google ID token credential is required');
}

// @route   POST /api/auth/google
// @desc    Sign in or sign up with Google OAuth (1-click login)
// @access  Public
router.post('/google', authLimiter, async (req, res, next) => {
  try {
    const { credential, accessToken } = req.body;
    const googleProfile = await verifyGoogleCredential({ credential, accessToken });

    let user = await prisma.user.findFirst({
      where: {
        OR: [{ googleId: googleProfile.googleId }, { email: googleProfile.email }]
      }
    });

    if (!user) {
      user = await prisma.user.create({
        data: {
          googleId: googleProfile.googleId,
          email: googleProfile.email,
          name: googleProfile.name,
          avatar: googleProfile.avatar,
          authProvider: 'google',
          onboardingCompleted: false,
          lastLoginAt: new Date()
        }
      });
      sendWelcomeEmail(sanitizeUser(user)).catch((err) =>
        console.error('[Auth] Welcome email warning:', err.message)
      );
    } else {
      const updateData = { lastLoginAt: new Date() };
      if (!user.googleId) updateData.googleId = googleProfile.googleId;
      if (googleProfile.avatar && !user.avatar) updateData.avatar = googleProfile.avatar;
      if (user.authProvider === 'email') updateData.authProvider = 'both';
      user = await prisma.user.update({
        where: { id: user.id },
        data: updateData
      });
    }

    await linkHistoricalBookings(user);
    const subSummary = await getUserSubscriptionSummary(user.id);
    const token = generateUserToken(user.id, user.tokenVersion || 0);

    res.status(200).json({
      success: true,
      token,
      user: sanitizeUser(user),
      ...subSummary
    });
  } catch (error) {
    return res.status(401).json({
      success: false,
      error: error.message || 'Google authentication failed'
    });
  }
});

// @route   POST /api/auth/email/direct-login
// @desc    Direct instant sign-in or sign-up with Email (Email OTP verification turned off)
// @access  Public
router.post('/email/direct-login', authLimiter, async (req, res, next) => {
  try {
    const { email, name } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();

    if (!normalizedEmail || normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address.'
      });
    }

    return res.status(410).json({
      success: false,
      error: 'Email-only sign-in is no longer available. Verify your email code or use your password.'
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/auth/email/send-otp
// @desc    Send 6-digit Email OTP verification code for email login/signup
// @access  Public (Rate-limited)
router.post('/email/send-otp', authLimiter, honeypotMiddleware(), emailOtpHourlyLimiter, async (req, res, next) => {
  try {
    const { email, name } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();

    if (!normalizedEmail || normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address.'
      });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { passwordHash: true }
    });
    if (existingUser?.passwordHash) {
      return res.status(400).json({
        success: false,
        error: 'Enter your password first to request a sign-in code.'
      });
    }

    // Enforce 45-second cooldown per email address via Redis Cloud (with in-memory fallback)
    const cooldown = await checkOtpCooldown(normalizedEmail);
    if (cooldown.onCooldown) {
      return res.status(429).json({
        success: false,
        error: `Please wait ${cooldown.retryAfterSeconds} seconds before requesting another OTP.`,
        retryAfterSeconds: cooldown.retryAfterSeconds
      });
    }

    // Preserve pending registration metadata if user is resending an active OTP
    const existingOtp = await getCachedJson(RedisKeys.emailOtp(normalizedEmail)).catch(() => null);

    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpHash = hashEmailOtp(normalizedEmail, otpCode);
    const resolvedName = name
      ? String(name).trim().slice(0, 120)
      : existingOtp?.name || '';
    const resolvedPurpose = existingOtp?.purpose || 'email_verify';
    if (resolvedPurpose === 'login_2fa') {
      return res.status(400).json({
        success: false,
        error: 'Please sign in with your password to request a new sign-in code.'
      });
    }

    await storeOtpInGoldfish({
      otpKey: RedisKeys.emailOtp(normalizedEmail),
      cooldownKey: RedisKeys.otpCooldown(normalizedEmail),
      otpHash,
      purpose: resolvedPurpose,
      name: resolvedName,
      pendingPasswordHash: existingOtp?.pendingPasswordHash || null,
      ttlSeconds: 600,
      cooldownSeconds: 45
    });

    const delivery = await sendOtpEmail({
      email: normalizedEmail,
      otp: otpCode,
      name: resolvedName,
      purpose: resolvedPurpose
    });

    res.status(200).json({
      success: true,
      message: `A 6-digit verification code has been sent to ${normalizedEmail}.`,
      email: normalizedEmail,
      purpose: resolvedPurpose,
      expiresInSeconds: 600,
      retryAfterSeconds: 45,
      emailDelivered: delivery.delivered,
      deliveryStatus: delivery.status
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/auth/email/verify-otp
// @desc    Verify 6-digit Email OTP (for Sign-Up Email Verification OR Login 2FA) and issue JWT
// @access  Public (Rate-limited)
router.post('/email/verify-otp', authLimiter, async (req, res, next) => {
  try {
    const { email, otp, name, password } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const cleanOtp = String(otp || '').replace(/\s+/g, '');

    if (!normalizedEmail || normalizedEmail.length > 254 || !/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter the 6-digit verification code sent to your email.'
      });
    }

    // Atomically verify & self-destruct OTP in Redis Cloud (Goldfish) with 5-attempt lockout
    const expectedHash = hashEmailOtp(normalizedEmail, cleanOtp);
    const otpResult = await verifyOtpInGoldfish({
      otpKey: RedisKeys.emailOtp(normalizedEmail),
      expectedHash
    });

    if (otpResult.status === 'LOCKED_OUT' || otpResult.status === 'LOCKED_OUT_ON_5TH') {
      return res.status(429).json({
        success: false,
        error: 'Too many incorrect OTP attempts. Please request a new verification code.'
      });
    }

    if (otpResult.status === 'EXPIRED_OR_NOT_FOUND') {
      return res.status(400).json({
        success: false,
        error: 'Verification code has expired or was not found. Please request a new OTP.'
      });
    }

    if (otpResult.status === 'INVALID_CODE') {
      return res.status(400).json({
        success: false,
        error: `Invalid verification code. ${otpResult.remaining} attempts remaining.`
      });
    }

    if (otpResult.status !== 'VERIFIED') {
      return res.status(400).json({
        success: false,
        error: 'Verification code could not be verified. Please request a new OTP.'
      });
    }

    const savedName = name || otpResult.name || normalizedEmail.split('@')[0];
    const savedPasswordHash = otpResult.pendingPasswordHash || null;

    let user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (user?.passwordHash && otpResult.purpose !== 'login_2fa') {
      return res.status(401).json({
        success: false,
        error: 'Password verification is required before using a sign-in code.'
      });
    }

    if (!user) {
      let passwordHash = savedPasswordHash;
      if (!passwordHash && password && String(password).length >= 6) {
        passwordHash = await bcrypt.hash(String(password), 10);
      }

      user = await prisma.user.create({
        data: {
          name: String(savedName).trim(),
          email: normalizedEmail,
          passwordHash: passwordHash || null,
          authProvider: 'email',
          onboardingCompleted: false,
          lastLoginAt: new Date()
        }
      });

      sendWelcomeEmail(sanitizeUser(user)).catch((err) =>
        console.error('[Auth] Welcome email warning:', err.message)
      );
    } else {
      const updateData = { lastLoginAt: new Date() };
      if (name && String(name).trim() && !user.name) {
        updateData.name = String(name).trim();
      }
      if (savedPasswordHash && !user.passwordHash) {
        updateData.passwordHash = savedPasswordHash;
      } else if (password && String(password).length >= 6 && !user.passwordHash) {
        updateData.passwordHash = await bcrypt.hash(String(password), 10);
      }

      user = await prisma.user.update({
        where: { id: user.id },
        data: updateData
      });
    }

    await linkHistoricalBookings(user);
    const subSummary = await getUserSubscriptionSummary(user.id);
    const token = generateUserToken(user.id, user.tokenVersion || 0);

    res.status(200).json({
      success: true,
      token,
      user: sanitizeUser(user),
      ...subSummary
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/auth/register
// @desc    Step 1 of Sign-Up: Validate Name, Email & Password and send 6-digit Email Verification OTP
// @access  Public (Protected by RateLimiter, Honeypot, reCAPTCHA)
router.post('/register', authLimiter, honeypotMiddleware(), emailOtpHourlyLimiter, verifyCaptcha, async (req, res, next) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Name, email, and password are required'
      });
    }
    if (String(password).length < 6) {
      return res.status(400).json({
        success: false,
        error: 'Password must be at least 6 characters'
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address.'
      });
    }

    // Check OTP cooldown BEFORE expensive bcrypt hashing or DB lookup
    const cooldown = await checkOtpCooldown(normalizedEmail);
    if (cooldown.onCooldown) {
      return res.status(429).json({
        success: false,
        error: `Please wait ${cooldown.retryAfterSeconds} seconds before requesting another verification code.`,
        retryAfterSeconds: cooldown.retryAfterSeconds
      });
    }

    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true }
    });
    if (existing) {
      return res.status(400).json({
        success: false,
        error: 'An account with this email already exists. Please sign in instead.'
      });
    }

    // Hash password with bcrypt immediately so plaintext password is never stored
    const pendingPasswordHash = await bcrypt.hash(String(password), 10);

    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpHash = hashEmailOtp(normalizedEmail, otpCode);
    const cleanName = String(name).trim().slice(0, 120);

    await storeOtpInGoldfish({
      otpKey: RedisKeys.emailOtp(normalizedEmail),
      cooldownKey: RedisKeys.otpCooldown(normalizedEmail),
      otpHash,
      purpose: 'register',
      name: cleanName,
      pendingPasswordHash,
      ttlSeconds: 600,
      cooldownSeconds: 45
    });

    const delivery = await sendOtpEmail({
      email: normalizedEmail,
      otp: otpCode,
      name: cleanName,
      purpose: 'register'
    });

    res.status(200).json({
      success: true,
      requiresOtp: true,
      purpose: 'register',
      email: normalizedEmail,
      expiresInSeconds: 600,
      retryAfterSeconds: 45,
      emailDelivered: delivery.delivered,
      message: `A 6-digit email verification code has been sent to ${normalizedEmail}. Enter it below to verify your email and complete sign-up.`
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/auth/login
// @desc    Step 1 of Sign-In: Verify Email & Password, then send 6-digit 2-Factor Auth (2FA) Email OTP
// @access  Public (Protected by RateLimiter & Honeypot)
router.post('/login', authLimiter, honeypotMiddleware(), async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Please enter both email and password'
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (!(await mightExistEmail(normalizedEmail))) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password'
      });
    }
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password'
      });
    }

    // Check if account is temporarily locked due to brute-force attempts
    if (isAccountLocked(user)) {
      const waitMinutes = Math.ceil((new Date(user.lockUntil).getTime() - Date.now()) / (60 * 1000));
      return res.status(423).json({
        success: false,
        error: `Account temporarily locked due to repeated failed login attempts. Please wait ${waitMinutes} minute(s) before trying again.`
      });
    }

    if (!user.passwordHash) {
      return res.status(401).json({
        success: false,
        error: 'This account was created with Google. Please click "Continue with Google" to sign in.'
      });
    }

    const isMatch = await bcrypt.compare(String(password), user.passwordHash);
    if (!isMatch) {
      // Atomically increment failedLoginAttempts so concurrent password guesses cannot bypass the 5-attempt lockout
      const updatedUser = await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: { increment: 1 },
          lastFailedLoginAt: new Date()
        }
      });
      const currentAttempts = updatedUser.failedLoginAttempts;

      if (currentAttempts >= 5) {
        const lockUntilDate = new Date(Date.now() + 15 * 60 * 1000); // 15-minute lockout
        await prisma.user.updateMany({
          where: {
            id: user.id,
            OR: [{ lockUntil: null }, { lockUntil: { lt: new Date() } }]
          },
          data: { lockUntil: lockUntilDate }
        });

        // Send automated security alert email to admin on exact 5th attempt
        const clientIp = getClientIp(req);
        writeAuditLog({
          actorType: 'USER',
          actorId: String(user.id),
          action: 'USER_LOGIN_LOCKOUT',
          entityType: 'User',
          entityId: String(user.id),
          ip: clientIp,
          userAgent: req.headers['user-agent'] || '',
          metadata: { attempts: currentAttempts }
        }).catch(() => null);

        if (currentAttempts === 5) {
          try {
            sendSecurityAlertEmail({
              eventType: 'Brute-Force Account Lockout Triggered',
              email: normalizedEmail,
              ip: clientIp,
              details: '5 consecutive failed password attempts. Account locked for 15 minutes.'
            }).catch((e) => console.warn('Security alert email notice:', e.message));
          } catch (e) {}
        }

        return res.status(423).json({
          success: false,
          error: 'Too many failed login attempts. For security, your account has been temporarily locked for 15 minutes.'
        });
      }

      const remaining = Math.max(0, 5 - currentAttempts);
      return res.status(401).json({
        success: false,
        error: `Invalid email or password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before temporary lockout.`
      });
    }

    // Password verified! Atomically reset failed login counters
    if (user.failedLoginAttempts > 0 || user.lockUntil) {
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockUntil: null }
      });
    }

    // Password verified! Send 6-digit 2FA OTP to user's email
    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpHash = hashEmailOtp(normalizedEmail, otpCode);

    await storeOtpInGoldfish({
      otpKey: RedisKeys.emailOtp(normalizedEmail),
      cooldownKey: RedisKeys.otpCooldown(normalizedEmail),
      otpHash,
      purpose: 'login_2fa',
      name: user.name || '',
      pendingPasswordHash: null,
      ttlSeconds: 600,
      cooldownSeconds: 45
    });

    const delivery = await sendOtpEmail({
      email: normalizedEmail,
      otp: otpCode,
      name: user.name || '',
      purpose: 'login_2fa'
    });

    res.status(200).json({
      success: true,
      requiresOtp: true,
      purpose: 'login_2fa',
      email: normalizedEmail,
      expiresInSeconds: 600,
      retryAfterSeconds: 45,
      emailDelivered: delivery.delivered,
      message: `Password verified! We sent a 6-digit 2-Factor Authentication (2FA) code to ${normalizedEmail}.`
    });
  } catch (error) {
    next(error);
  }
});

// @route   GET /api/auth/me
// @desc    Get current logged-in mentee profile + active subscription credits
// @access  Private (User)
router.get('/me', protectUser, async (req, res, next) => {
  try {
    await linkHistoricalBookings(req.user);
    const subSummary = await getUserSubscriptionSummary(req.user.id);

    res.status(200).json({
      success: true,
      user: sanitizeUser(req.user),
      ...subSummary
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/auth/logout
// @desc    Revoke all active user JWTs by incrementing tokenVersion
// @access  Private (User)
router.post('/logout', protectUser, async (req, res, next) => {
  try {
    await prisma.user.update({
      where: { id: req.user.id },
      data: { tokenVersion: { increment: 1 } }
    });
    writeAuditLog({
      actorType: 'USER',
      actorId: String(req.user.id),
      action: 'USER_LOGOUT_ALL_SESSIONS',
      entityType: 'User',
      entityId: String(req.user.id),
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'] || ''
    }).catch(() => null);
    res.status(200).json({ success: true, message: 'Signed out and all active sessions revoked.' });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/auth/phone/send-otp
// @desc    Send 6-digit OTP to user's mobile number for Phone Verification
// @access  Private (User)
router.post('/phone/send-otp', authLimiter, protectUser, async (req, res, next) => {
  try {
    const cleanPhone = normalizePhone10(req.body.phone);
    if (!cleanPhone || cleanPhone.length !== 10) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid 10-digit mobile number.'
      });
    }

    // Enforce 45-second cooldown per phone number via Redis Cloud (with in-memory fallback)
    const cooldown = await checkOtpCooldown(`phone:${cleanPhone}`);
    if (cooldown.onCooldown) {
      return res.status(429).json({
        success: false,
        error: `Please wait ${cooldown.retryAfterSeconds} seconds before requesting another Phone OTP.`,
        retryAfterSeconds: cooldown.retryAfterSeconds
      });
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    const otpHash = hashPhoneOtp(cleanPhone, otpCode);

    await storeOtpInGoldfish({
      otpKey: RedisKeys.phoneOtp(cleanPhone),
      cooldownKey: RedisKeys.otpCooldown(`phone:${cleanPhone}`),
      otpHash,
      purpose: 'phone_verify',
      ttlSeconds: 600,
      cooldownSeconds: 45
    });

    const isConfigured = isSmsGatewayConfigured();
    if (!isConfigured) {
      return res.status(400).json({
        success: false,
        error: 'SMS service is not configured yet. Add TWO_FACTOR_API_KEY or FAST2SMS_API_KEY to your backend environment to send live SMS OTPs.',
        smsConfigured: false
      });
    }

    await sendPhoneOtpSms({
      phone: cleanPhone,
      otpCode
    });

    res.status(200).json({
      success: true,
      message: `A 6-digit verification code has been sent to +91 ${cleanPhone}.`,
      phone: cleanPhone,
      expiresInSeconds: 600,
      smsConfigured: true
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/auth/phone/verify-otp
// @desc    Verify 6-digit Phone OTP and mark user's mobile number as verified
// @access  Private (User)
router.post('/phone/verify-otp', authLimiter, protectUser, async (req, res, next) => {
  try {
    const cleanPhone = normalizePhone10(req.body.phone);
    const cleanOtp = String(req.body.otp || '').replace(/\s+/g, '');

    if (!cleanPhone || cleanPhone.length !== 10 || !/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid 10-digit mobile number and the 6-digit OTP.'
      });
    }

    // Atomically verify & self-destruct Phone OTP in Redis Cloud (Goldfish)
    const expectedHash = hashPhoneOtp(cleanPhone, cleanOtp);
    const otpResult = await verifyOtpInGoldfish({
      otpKey: RedisKeys.phoneOtp(cleanPhone),
      expectedHash
    });

    if (otpResult.status === 'LOCKED_OUT' || otpResult.status === 'LOCKED_OUT_ON_5TH') {
      return res.status(429).json({
        success: false,
        error: 'Too many incorrect Phone OTP attempts. Please request a new code.'
      });
    }

    if (otpResult.status === 'EXPIRED_OR_NOT_FOUND') {
      return res.status(400).json({
        success: false,
        error: 'Phone OTP has expired or was not found. Please request a new OTP.'
      });
    }

    if (otpResult.status === 'INVALID_CODE') {
      return res.status(400).json({
        success: false,
        error: `Invalid Phone OTP. ${otpResult.remaining} attempts remaining.`
      });
    }

    if (otpResult.status !== 'VERIFIED') {
      return res.status(400).json({
        success: false,
        error: 'Phone OTP could not be verified. Please request a new OTP.'
      });
    }

    const updatedUser = await prisma.user.update({
      where: { id: req.user.id },
      data: {
        phone: cleanPhone,
        whatsapp: cleanPhone,
        phoneVerified: true,
        phoneVerifiedAt: new Date()
      }
    });

    res.status(200).json({
      success: true,
      message: `Mobile number +91 ${cleanPhone} verified successfully!`,
      phone: cleanPhone,
      phoneVerified: true,
      user: sanitizeUser(updatedUser)
    });
  } catch (error) {
    next(error);
  }
});

// @route   PUT /api/auth/onboarding
// @desc    Complete one-time post-signup onboarding (or update profile)
// @access  Private (User)
router.put('/onboarding', protectUser, async (req, res, next) => {
  try {
    const {
      name,
      userType,
      phone,
      whatsapp,
      age,
      parentName,
      parentPhone,
      parentEmail,
      parentRelation,
      parentConsentConfirmed,
      dpdpConsentConfirmed,
      whereCurrently,
      institutionOrOrg,
      city,
      source,
      referredBy
    } = req.body;

    // DPDP Act Section 6(1) & 6(10): Require explicit affirmative consent to Privacy Notice
    const hasDpdpConsent = Boolean(dpdpConsentConfirmed ?? req.user.dpdpConsentConfirmed);
    if (!hasDpdpConsent) {
      return res.status(400).json({
        success: false,
        error: 'Please review and confirm your affirmative consent to the Unfoldinn DPDP Privacy Notice to proceed.'
      });
    }

    const cleanPhone = normalizePhone10(phone || req.user.phone || '');
    if (!cleanPhone || cleanPhone.length !== 10) {
      return res.status(400).json({
        success: false,
        error: 'A valid 10-digit mobile / WhatsApp number is required.'
      });
    }

    const resolvedUserType = ['student', 'parent', 'institution', 'other'].includes(userType)
      ? userType
      : 'student';

    const parsedAge = age !== undefined && age !== '' ? Number(age) : req.user.age;
    if (resolvedUserType === 'student' && (!parsedAge || parsedAge < 10 || parsedAge > 99)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid age between 10 and 99.'
      });
    }

    const isUnder18 = resolvedUserType === 'student' && parsedAge < 18;
    if (isUnder18) {
      if (!parentName || !parentPhone || !parentEmail || !parentConsentConfirmed) {
        return res.status(400).json({
          success: false,
          error: 'Under India’s DPDP Act (Section 9) for minors under 18, parent/guardian name, mobile number, email address, and verifiable parental consent confirmation are mandatory.'
        });
      }
    }

    let computedAgeGroup = 'other';
    if (resolvedUserType === 'parent') computedAgeGroup = 'parent';
    else if (parsedAge >= 16 && parsedAge <= 18) computedAgeGroup = '16-18';
    else if (parsedAge >= 19 && parsedAge <= 21) computedAgeGroup = '19-21';
    else if (parsedAge >= 22 && parsedAge <= 25) computedAgeGroup = '22-25';

    const clientIp = getClientIp(req);
    const now = new Date();

    const updateData = {
      userType: resolvedUserType,
      phone: cleanPhone,
      phoneVerified: Boolean(req.user.phoneVerified),
      phoneVerifiedAt: req.user.phoneVerifiedAt || null,
      whatsapp: whatsapp ? String(whatsapp).trim() : cleanPhone,
      ageGroup: computedAgeGroup,
      isUnder18,
      dpdpConsentConfirmed: true,
      dpdpConsentAt: req.user.dpdpConsentAt || now,
      dpdpNoticeVersion: '2026.1',
      dpdpConsentIp: clientIp,
      onboardingCompleted: true,
      onboardingCompletedAt: req.user.onboardingCompletedAt || now
    };

    if (name && String(name).trim()) updateData.name = String(name).trim();
    if (parsedAge) updateData.age = parsedAge;

    // Optional student profile avatar upload (max 1 MB, strictly private to user + admin) or removal
    if (
      typeof req.body.avatar === 'string' &&
      req.body.avatar.startsWith('data:image/') &&
      isR2Configured()
    ) {
      const uploadedAvatar = await uploadBase64ImageToR2(req.body.avatar, {
        folder: 'avatars/private',
        prefix: req.user.id,
        uploadedById: req.user.id,
        visibility: 'PRIVATE',
        maxBytes: 1024 * 1024
      });
      if (uploadedAvatar?.url) {
        updateData.avatar = uploadedAvatar.url;
        if (uploadedAvatar.assetId) updateData.avatarAssetId = uploadedAvatar.assetId;
      }
    } else if (
      typeof req.body.avatar === 'string' &&
      /^https:\/\/media\.unfoldinn\.com\/avatars\/presets\/avatar-\d{2}\.webp$/i.test(req.body.avatar.trim())
    ) {
      updateData.avatar = req.body.avatar.trim();
      updateData.avatarAssetId = null;
    } else if (req.body.avatar === '') {
      updateData.avatar = '';
      updateData.avatarAssetId = null;
    }

    let shouldNotifyParent = false;
    if (isUnder18) {
      const cleanParentEmail = parentEmail ? String(parentEmail).trim().toLowerCase() : '';
      if (!req.user.parentConsentNotifiedAt || req.user.parentEmail !== cleanParentEmail) {
        shouldNotifyParent = Boolean(cleanParentEmail);
      }
      updateData.parentName = String(parentName).trim();
      updateData.parentPhone = String(parentPhone).trim();
      updateData.parentEmail = cleanParentEmail;
      updateData.parentRelation = parentRelation ? String(parentRelation).trim() : 'Parent/Guardian';
      updateData.parentConsentConfirmed = Boolean(parentConsentConfirmed);
      updateData.parentConsentAt = now;
      if (shouldNotifyParent) {
        updateData.parentConsentNotifiedAt = now;
      }
    } else {
      updateData.parentConsentConfirmed = false;
    }

    if (whereCurrently !== undefined) updateData.whereCurrently = whereCurrently;
    if (institutionOrOrg !== undefined) updateData.institutionOrOrg = String(institutionOrOrg).trim();
    if (city !== undefined) updateData.city = String(city).trim();
    if (source !== undefined) updateData.source = String(source).trim();
    if (referredBy !== undefined) updateData.referredBy = String(referredBy).trim();

    const updatedUser = await prisma.user.update({
      where: { id: req.user.id },
      data: updateData
    });

    // Write versioned ConsentRecord + AuditLog to Neon PostgreSQL
    try {
      await writeConsentRecord({
        userId: updatedUser.id,
        consentType: 'DPDP_PRIVACY_NOTICE',
        noticeVersion: '2026.1',
        granted: true,
        ip: clientIp,
        userAgent: req.headers['user-agent'] || ''
      });

      if (isUnder18 && updatedUser.parentConsentConfirmed) {
        await writeConsentRecord({
          userId: updatedUser.id,
          consentType: 'UNDER_18_PARENTAL_CONSENT',
          noticeVersion: '2026.1',
          granted: true,
          parentName: updatedUser.parentName,
          parentEmail: updatedUser.parentEmail,
          parentPhone: updatedUser.parentPhone,
          parentRelation: updatedUser.parentRelation,
          ip: clientIp,
          userAgent: req.headers['user-agent'] || ''
        });
      }

      await writeAuditLog({
        actorType: 'USER',
        actorId: updatedUser.id,
        action: 'USER_ONBOARDING_CONSENT_RECORDED',
        entityType: 'User',
        entityId: updatedUser.id,
        ip: clientIp,
        userAgent: req.headers['user-agent'] || '',
        metadata: {
          dpdpNoticeVersion: '2026.1',
          isUnder18: Boolean(isUnder18)
        }
      });
    } catch (pgSyncErr) {
      console.warn('[Neon Consent Sync Notice]:', pgSyncErr.message);
    }

    if (shouldNotifyParent && updatedUser.parentEmail) {
      sendParentalConsentNotificationEmail({
        studentName: updatedUser.name,
        studentEmail: updatedUser.email,
        studentAge: updatedUser.age,
        parentName: updatedUser.parentName,
        parentEmail: updatedUser.parentEmail,
        parentPhone: updatedUser.parentPhone
      }).catch((e) => console.warn('Parental consent email notice:', e.message));
    }

    await linkHistoricalBookings(updatedUser);
    const subSummary = await getUserSubscriptionSummary(updatedUser.id);

    res.status(200).json({
      success: true,
      message: 'Profile saved! You never need to fill these details again.',
      user: sanitizeUser(updatedUser),
      ...subSummary
    });
  } catch (error) {
    next(error);
  }
});

// @route   GET /api/auth/my-sessions
// @desc    Get logged-in user's complete session history, 7-day next steps, subscriptions & payment receipts
// @access  Private (User)
router.get('/my-sessions', protectUser, async (req, res, next) => {
  try {
    await linkHistoricalBookings(req.user);

    // Auto-provision Google Meet links for any confirmed sessions missing a meetingLink when Google Calendar is connected
    const gStatus = await getGoogleIntegrationStatus().catch(() => null);
    if (gStatus?.connected) {
      const unlinkedSessions = await prisma.booking.findMany({
        where: {
          studentId: req.user.id,
          status: 'confirmed',
          OR: [{ meetingLink: null }, { meetingLink: '' }]
        },
        take: 10
      });
      for (const s of unlinkedSessions) {
        await ensureBookingCalendarAndMeet(withId(s)).catch(() => null);
      }
    }

    const rawSessions = await prisma.booking.findMany({
      where: { studentId: req.user.id },
      orderBy: { createdAt: 'desc' }
    });

    // Never expose private mentor notes or internal tokens to client
    const sessions = rawSessions.map((s) => {
      const copy = withId(s);
      delete copy.notes;
      delete copy.slotUpdateTokenHash;
      delete copy.calendarLastError;
      return copy;
    });

    const subscriptions = withIds(
      await prisma.userSubscription.findMany({
        where: { userId: req.user.id },
        orderBy: { createdAt: 'desc' }
      })
    );

    const rawTransactions = await prisma.paymentTransaction.findMany({
      where: {
        paymentOrder: { userId: req.user.id },
        status: { in: ['SUCCESS', 'PENDING'] }
      },
      include: {
        paymentOrder: {
          select: {
            id: true,
            purpose: true,
            planCode: true,
            status: true,
            expectedAmount: true,
            paidAmount: true,
            refundedAmount: true,
            currency: true,
            paidAt: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    const transactions = rawTransactions.map((t) => {
      const copy = withId(t);
      delete copy.rawGatewaySummary;
      return copy;
    });

    const subSummary = await getUserSubscriptionSummary(req.user.id);

    res.status(200).json({
      success: true,
      sessions,
      subscriptions,
      transactions,
      ...subSummary
    });
  } catch (error) {
    next(error);
  }
});

// @route   PATCH /api/auth/my-sessions/:id/reflection
// @desc    Allow student to update their 7-Day Next Step status, reflection, or session feedback
// @access  Private (User)
router.patch('/my-sessions/:id/reflection', protectUser, async (req, res, next) => {
  let acquiredLock = null;
  try {
    const booking = await prisma.booking.findFirst({
      where: {
        id: req.params.id,
        studentId: req.user.id
      }
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        error: 'Session record not found in your account'
      });
    }

    const { actionStatus, studentReflection, feedback, preferredDate, preferredTime } = req.body;
    const updateData = {};

    if (actionStatus && ['not-started', 'pending', 'in-progress', 'completed', 'done'].includes(actionStatus)) {
      updateData.actionStatus = actionStatus;
    }
    if (studentReflection !== undefined) {
      updateData.studentReflection = String(studentReflection).slice(0, 1500);
    }
    if (feedback !== undefined) {
      updateData.feedback = String(feedback).slice(0, 1000);
    }
    // Allow updating preferred slot if session is not yet completed/cancelled
    if ((preferredDate !== undefined || preferredTime !== undefined) && booking.status !== 'completed' && booking.status !== 'cancelled') {
      if (!preferredDate || !preferredTime) {
        return res.status(400).json({ success: false, error: 'Both a date and time are required to change the session slot.' });
      }
      const reservation = await acquireAtomicSlotLock({
        preferredDate,
        preferredTime,
        duration: booking.duration || 45,
        userId: req.user.id,
        bookingId: booking.id,
        excludeBookingId: booking.id,
        status: booking.status === 'confirmed' ? 'confirmed' : 'pending_payment'
      });
      acquiredLock = reservation.lock;
      updateData.preferredDate = new Date(preferredDate);
      updateData.preferredTime = String(preferredTime).slice(0, 100);
      updateData.scheduledStartAt = reservation.slotWindow.startDate;
      updateData.scheduledEndAt = reservation.slotWindow.endDate;
    }

    const updatedBooking = await prisma.booking.update({
      where: { id: booking.id },
      data: updateData
    });
    acquiredLock = null;

    const safeBooking = withId(updatedBooking);
    delete safeBooking.notes;

    res.status(200).json({
      success: true,
      message: 'Your session progress has been updated.',
      data: safeBooking
    });
  } catch (error) {
    if (acquiredLock) await releaseSlotLock({ lockId: acquiredLock.id || acquiredLock._id }).catch(() => null);
    next(error);
  }
});

// @route   GET /api/auth/admin/users
// @desc    Get all registered mentees with session counts & active subscriptions (Admin only)
// @access  Private (Admin)
router.get('/admin/users', protectAdmin, async (req, res, next) => {
  try {
    const [users, activeSubs, bookings] = await Promise.all([
      prisma.user.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.userSubscription.findMany({ where: { status: 'active' } }),
      prisma.booking.findMany({
        select: {
          id: true,
          studentId: true,
          status: true,
          createdAt: true,
          topic: true,
          actionAgreed: true,
          actionStatus: true
        },
        orderBy: { createdAt: 'desc' }
      })
    ]);

    const subByUser = new Map();
    for (const s of activeSubs) {
      const uid = String(s.userId);
      if (!subByUser.has(uid)) subByUser.set(uid, []);
      subByUser.get(uid).push(withId(s));
    }

    const bookingsByUser = new Map();
    for (const b of bookings) {
      const uid = String(b.studentId);
      if (!bookingsByUser.has(uid)) bookingsByUser.set(uid, []);
      bookingsByUser.get(uid).push(withId(b));
    }

    const enriched = users.map((u) => {
      const uid = String(u.id);
      const userSubs = subByUser.get(uid) || [];
      const userBookings = bookingsByUser.get(uid) || [];
      const remainingCredits = userSubs.reduce((acc, s) => acc + (s.remainingCredits || 0), 0);

      return {
        ...sanitizeUser(u),
        activeSubscriptions: userSubs,
        remainingCredits,
        totalBookings: userBookings.length,
        recentBookings: userBookings.slice(0, 5)
      };
    });

    res.status(200).json({
      success: true,
      count: enriched.length,
      data: enriched
    });
  } catch (error) {
    next(error);
  }
});

// @route   GET /api/auth/dpdp/my-data
// @desc    DPDP Act Section 11: Right to Access Personal Data Summary & Data Processors
// @access  Private (User)
router.get('/dpdp/my-data', protectUser, async (req, res, next) => {
  try {
    const [rawSessions, rawSubscriptions] = await Promise.all([
      prisma.booking.findMany({
        where: { studentId: req.user.id },
        select: {
          id: true,
          sessionNumber: true,
          topic: true,
          usefulGoal: true,
          preferredDate: true,
          preferredTime: true,
          status: true,
          aiNotesConsent: true,
          aiNotesConsentAt: true,
          sharedNotes: true,
          actionAgreed: true,
          studentReflection: true,
          createdAt: true
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.userSubscription.findMany({
        where: { userId: req.user.id },
        select: {
          id: true,
          planCode: true,
          planName: true,
          status: true,
          totalCredits: true,
          usedCredits: true,
          remainingCredits: true,
          amountPaid: true,
          startsAt: true,
          expiresAt: true,
          createdAt: true
        },
        orderBy: { createdAt: 'desc' }
      })
    ]);

    const sessions = withIds(rawSessions);
    const subscriptions = withIds(rawSubscriptions);

    res.status(200).json({
      success: true,
      dpdpSummary: {
        exportedAt: new Date().toISOString(),
        dataFiduciary: {
          name: 'Unfoldinn',
          grievanceOfficer: 'Deepak Sogani',
          email: 'unfoldinn26@gmail.com',
          jurisdiction: 'Jaipur, Rajasthan, India'
        },
        consentAuditRecord: {
          dpdpConsentConfirmed: Boolean(req.user.dpdpConsentConfirmed),
          dpdpConsentAt: req.user.dpdpConsentAt || req.user.onboardingCompletedAt || req.user.createdAt,
          dpdpNoticeVersion: req.user.dpdpNoticeVersion || '2026.1',
          isUnder18: Boolean(req.user.isUnder18),
          parentConsentConfirmed: Boolean(req.user.parentConsentConfirmed),
          parentConsentAt: req.user.parentConsentAt || null,
          parentConsentNotifiedAt: req.user.parentConsentNotifiedAt || null
        },
        personalProfile: {
          name: req.user.name,
          email: req.user.email,
          phone: req.user.phone,
          whatsapp: req.user.whatsapp,
          userType: req.user.userType,
          age: req.user.age,
          ageGroup: req.user.ageGroup,
          whereCurrently: req.user.whereCurrently,
          institutionOrOrg: req.user.institutionOrOrg,
          city: req.user.city,
          parentName: req.user.parentName || null,
          parentPhone: req.user.parentPhone || null,
          parentEmail: req.user.parentEmail || null,
          createdAt: req.user.createdAt
        },
        dataProcessorsSharedWith: [
          {
            processor: 'Vercel Serverless Compute',
            region: 'Mumbai, India (bom1)',
            crossBorderTransfer: false,
            purpose: 'API request processing and web application delivery'
          },
          {
            processor: 'Neon PostgreSQL 18 (Primary Relational Ledger)',
            region: 'Asia Pacific - Singapore (ap-southeast-1) [Disclosed under DPDP Section 16]',
            crossBorderTransfer: true,
            purpose: 'ACID relational storage of account profile, mentoring bookings, payment ledger, and versioned DPDP consent audit records'
          },
          {
            processor: 'Redis Cloud (Ephemeral In-Memory Store)',
            region: 'Cloud Managed (Short-TTL Ephemeral Only)',
            crossBorderTransfer: true,
            purpose: 'Temporary storage of hashed 6-digit OTPs (10-min TTL), rate limits, and 15-minute checkout slot holds'
          },
          {
            processor: 'Resend (Transactional Email Delivery)',
            region: 'United States [Disclosed under DPDP Section 16]',
            crossBorderTransfer: true,
            purpose: 'Delivery of OTP codes, session confirmations, and safeguarding notices'
          },
          {
            processor: 'Google Workspace (Google Meet & Calendar)',
            region: 'Global Cloud Infrastructure [Disclosed under DPDP Section 16]',
            crossBorderTransfer: true,
            purpose: 'Generating private 1-on-1 video mentoring links upon session confirmation'
          },
          {
            processor: 'Cashfree Payments India Pvt. Ltd.',
            region: 'India (RBI-Regulated Payment Aggregator)',
            crossBorderTransfer: false,
            purpose: 'Processing online session or subscription payments (only when a paid plan is selected)'
          }
        ],
        mentoringSessions: sessions,
        subscriptions
      }
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/auth/dpdp/withdraw-consent
// @desc    DPDP Act Section 6(4): Granular withdrawal of optional consents without erasing account
// @access  Private (User)
router.post('/dpdp/withdraw-consent', protectUser, async (req, res, next) => {
  try {
    const { scope = 'newsletter' } = req.body || {};
    const allowedScopes = ['newsletter', 'marketing', 'ai_session_notes'];
    const cleanScope = String(scope).trim().toLowerCase();

    if (!allowedScopes.includes(cleanScope)) {
      return res.status(400).json({
        success: false,
        error: `Invalid consent scope. Allowed scopes: ${allowedScopes.join(', ')}`
      });
    }

    const clientIp = getClientIp(req);

    if (cleanScope === 'newsletter' || cleanScope === 'marketing') {
      await prisma.newsletter.updateMany({
        where: { email: req.user.email.toLowerCase() },
        data: { isActive: false }
      });
    }

    if (cleanScope === 'ai_session_notes') {
      await prisma.booking.updateMany({
        where: { studentId: req.user.id },
        data: { aiNotesConsent: false }
      });
      await prisma.sessionSummary.updateMany({
        where: { studentId: req.user.id },
        data: { consentRecorded: false, consentMode: 'withdrawn' }
      });
    }

    try {
      const consentType =
        cleanScope === 'ai_session_notes' ? 'AI_SESSION_NOTES' : 'MARKETING_COMMUNICATION';

      await writeConsentRecord({
        userId: req.user.id,
        consentType,
        noticeVersion: req.user.dpdpNoticeVersion || '2026.1',
        purpose: `DPDP Act Section 6(4) Granular Consent Withdrawal (${cleanScope})`,
        granted: false,
        verificationMethod: 'USER_AUTHENTICATED_REQUEST',
        ip: clientIp,
        userAgent: req.headers['user-agent'] || ''
      });

      await writeAuditLog({
        actorType: 'USER',
        actorId: String(req.user.id),
        action: 'DPDP_CONSENT_WITHDRAWN',
        entityType: 'User',
        entityId: String(req.user.id),
        ip: clientIp,
        userAgent: req.headers['user-agent'] || '',
        metadata: { scope: cleanScope, dpdpSection: 'Section 6(4)' }
      });
    } catch (pgErr) {
      console.warn('[DPDP Withdraw Consent Audit Notice]:', pgErr.message);
    }

    res.status(200).json({
      success: true,
      scope: cleanScope,
      message: `Consent for "${cleanScope}" has been withdrawn and recorded in your DPDP audit trail.`
    });
  } catch (error) {
    next(error);
  }
});

// @route   DELETE /api/auth/dpdp/erase-account
// @desc    DPDP Act Section 6(4) & Section 12: Right to Withdraw Consent & Erase Personal Data
// @access  Private (User)
router.delete('/dpdp/erase-account', protectUser, async (req, res, next) => {
  try {
    const userId = req.user.id;
    const userEmail = req.user.email;
    const userName = req.user.name;
    const clientIp = getClientIp(req);

    // 1. Find any upcoming/pending bookings to release their time-slot locks
    const userBookings = await prisma.booking.findMany({
      where: { studentId: userId },
      select: { id: true, status: true }
    });
    for (const b of userBookings) {
      if (b.status === 'pending' || b.status === 'confirmed') {
        await releaseSlotLock({ bookingId: b.id }).catch(() => null);
      }
    }

    // 2. Under DPDP Act Section 8(7), erase unpaid/unreferenced booking data,
    // while anonymizing any paid booking/transaction records required for statutory Indian tax/audit compliance
    await prisma.booking.deleteMany({
      where: {
        studentId: userId,
        paymentStatus: { in: ['not_required', 'pending', 'failed'] },
        paymentOrders: { none: {} },
        creditLedgerEntries: { none: {} },
        couponRedemptions: { none: {} },
        consentRecords: { none: {} },
        review: null
      }
    });

    await prisma.booking.updateMany({
      where: { studentId: userId },
      data: {
        name: 'Erased User (DPDP Sec 12)',
        email: 'erased@privacy.unfoldinn.com',
        phone: '0000000000',
        whatsapp: '',
        parentName: '',
        parentPhone: '',
        parentEmail: '',
        institutionOrOrg: '',
        city: '',
        topic: '[Erased under DPDP Right to Erasure]',
        concern: '[Erased under DPDP Right to Erasure]',
        usefulGoal: '',
        notes: '',
        sharedNotes: '',
        studentReflection: '',
        feedback: '',
        actionAgreed: '',
        aiNotesConsent: false,
        aiNotesConsentAt: null,
        summaryStatus: 'none',
        status: 'cancelled'
      }
    });

    await prisma.sessionSummary.deleteMany({ where: { studentId: userId } });
    await prisma.review.updateMany({
      where: { studentId: userId },
      data: { comment: '', isPublic: false, isApproved: false }
    });
    const notificationJobFilters = [
      { recipient: userEmail.trim().toLowerCase() },
      ...userBookings.map((booking) => ({ idempotencyKey: { startsWith: `booking:${booking.id}:` } }))
    ];
    await prisma.notificationJob.deleteMany({ where: { OR: notificationJobFilters } });

    await prisma.userSubscription.updateMany({
      where: { userId },
      data: {
        status: 'cancelled',
        remainingCredits: 0,
        pendingInitialBookingData: Prisma.DbNull
      }
    });

    await prisma.newsletter.updateMany({
      where: { email: userEmail.toLowerCase() },
      data: { isActive: false }
    });

    await prisma.paymentOrder.updateMany({
      where: { userId },
      data: {
        customerName: 'Erased User (DPDP Sec 12)',
        customerEmail: 'erased@privacy.unfoldinn.com',
        customerPhone: '0000000000'
      }
    });

    await prisma.consentRecord.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() }
    });

    // Clear ephemeral OTP keys from Redis Cloud
    await invalidateCacheKeys(
      RedisKeys.emailOtp(userEmail),
      ...(req.user.phone ? [RedisKeys.phoneOtp(req.user.phone)] : [])
    ).catch(() => null);

    // 3. Permanently delete User or anonymize PII if statutory tax/financial FK records exist
    try {
      await prisma.user.delete({ where: { id: userId } });
    } catch (_) {
      await prisma.user.update({
        where: { id: userId },
        data: {
          email: `erased-${userId}@privacy.unfoldinn.com`,
          googleId: null,
          passwordHash: null,
          name: 'Erased User (DPDP Sec 12)',
          avatar: '',
          phone: null,
          whatsapp: null,
          parentName: null,
          parentPhone: null,
          parentEmail: null,
          institutionOrOrg: null,
          city: null,
          whereCurrently: null,
          isActive: false,
          tokenVersion: { increment: 1 },
          deletedAt: new Date()
        }
      });
    }

    await writeAuditLog({
      actorType: 'USER',
      actorId: String(userId),
      action: 'DPDP_ACCOUNT_ERASURE_COMPLETED',
      entityType: 'User',
      entityId: String(userId),
      ip: clientIp,
      userAgent: req.headers['user-agent'] || '',
      metadata: { dpdpSection: 'Section 12 Right to Erasure' }
    }).catch(() => null);

    // 4. Send final confirmation email of erasure
    sendAccountErasureConfirmationEmail({
      email: userEmail,
      name: userName
    }).catch((e) => console.warn('Erasure confirmation email notice:', e.message));

    res.status(200).json({
      success: true,
      message: 'Your consent has been withdrawn and your personal account data has been permanently erased under the DPDP Act.'
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
