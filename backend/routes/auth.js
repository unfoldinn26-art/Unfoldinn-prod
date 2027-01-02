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
  sendAccountErasureConfirmationEmail,
  sendBookingStatusUpdateEmail
} = require('../services/emailService');
const {
  getGoogleIntegrationStatus,
  ensureBookingCalendarAndMeet,
  updateBookingCalendarEvent,
  cancelBookingCalendarEvent
} = require('../services/googleMeetService');
const { acquireAtomicSlotLock, releaseSlotLock } = require('../services/slotLockService');
const { normalizePhone10, sendPhoneOtpSms, isSmsGatewayConfigured } = require('../services/phoneOtp');
const { protectUser, protectAdmin } = require('../middleware/auth');
const { authLimiter, honeypotMiddleware, getClientIp, createRateLimiter, createTargetRateLimiter } = require('../middleware/security');

const otpSendIpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 6,
  keyPrefix: 'otp_send_ip',
  message: 'Too many verification code requests from this network. Please wait 15 minutes and try again.'
});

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
const { withId, withIds, sanitizeUser } = require('../utils/prismaCompat');
const { isR2Configured, uploadBase64ImageToR2, getObjectFromR2, deleteObjectFromR2, verifyMagicBytes } = require('../services/r2Storage');
const { parsePagination, parseStrictInt, sanitizeBookingForStudent } = require('../utils/validators');

function hashEmailOtp(email, otp) {
  return crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update(`EMAIL:${String(email).toLowerCase().trim()}:${String(otp).trim()}`)
    .digest('hex');
}

function hashPhoneOtp(phone10, otp) {
  return crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update(`PHONE:${String(phone10).trim()}:${String(otp).trim()}`)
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
 * Fetch user's active subscription & credit summary (auto-expiring outdated ones)
 */
async function getUserSubscriptionSummary(userId) {
  const now = new Date();

  await prisma.userSubscription.updateMany({
    where: { userId, status: 'active', expiresAt: { lte: now } },
    data: { status: 'expired' }
  });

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
    orderBy: { expiresAt: 'asc' }
  });

  const activeSubscriptions = withIds(rawActiveSubscriptions);
  const remainingCredits = activeSubscriptions.reduce((sum, sub) => sum + (sub.remainingCredits || 0), 0);
  const totalCredits = activeSubscriptions.reduce((sum, sub) => sum + (sub.totalCredits || 0), 0);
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
 * Verify Google ID Token with strict aud, iss, email_verified checks and 8s AbortController timeout
 */
async function verifyGoogleCredential({ credential }) {
  if (!credential) {
    throw new Error('A Google ID token credential is required');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
      { signal: controller.signal }
    );
    if (!resp.ok) {
      throw new Error('Invalid Google ID token');
    }
    const payload = await resp.json();

    if (!process.env.GOOGLE_CLIENT_ID || payload.aud !== process.env.GOOGLE_CLIENT_ID) {
      throw new Error('Google token client ID mismatch');
    }
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(payload.iss)) {
      throw new Error('Invalid Google token issuer');
    }
    if (!payload.email || !(payload.email_verified === true || payload.email_verified === 'true')) {
      throw new Error('Google account email is not verified');
    }
    return {
      googleId: payload.sub,
      email: payload.email.toLowerCase(),
      name: payload.name || payload.given_name || payload.email.split('@')[0],
      avatar: payload.picture || ''
    };
  } finally {
    clearTimeout(timeout);
  }
}

// @route   POST /api/auth/google
// @desc    Sign in or sign up with Google OAuth (1-click login)
// @access  Public
router.post('/google', authLimiter, async (req, res, next) => {
  try {
    const { credential } = req.body;
    const googleProfile = await verifyGoogleCredential({ credential });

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
      if (!user.isActive || user.deletedAt) {
        return res.status(403).json({
          success: false,
          error: 'This account is inactive or has been deleted.'
        });
      }
      if (isAccountLocked(user)) {
        return res.status(423).json({
          success: false,
          error: 'Your account is temporarily locked due to security checks. Please try again later.'
        });
      }
      const updateData = { lastLoginAt: new Date() };
      if (!user.googleId) updateData.googleId = googleProfile.googleId;
      if (googleProfile.avatar && !user.avatar) updateData.avatar = googleProfile.avatar;
      if (user.authProvider === 'email') updateData.authProvider = 'both';
      user = await prisma.user.update({
        where: { id: user.id },
        data: updateData
      });
    }

    const subSummary = await getUserSubscriptionSummary(user.id);
    const token = generateUserToken(user.id, user.tokenVersion || 0);

    res.status(200).json({
      success: true,
      token,
      user: sanitizeUser(user),
      ...subSummary
    });
  } catch (error) {
    if (error?.name?.startsWith('Prisma') || String(error?.code || '').startsWith('P')) {
      return next(error);
    }
    return res.status(401).json({
      success: false,
      error: error.message || 'Google authentication failed'
    });
  }
});

let cachedAppleKeys = null;
let cachedAppleKeysAt = 0;
const APPLE_JWKS_TTL_MS = 60 * 60 * 1000;

async function fetchAppleJwks(forceRefresh = false) {
  if (!forceRefresh && cachedAppleKeys && Date.now() - cachedAppleKeysAt < APPLE_JWKS_TTL_MS) {
    return cachedAppleKeys;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch('https://appleid.apple.com/auth/keys', { signal: controller.signal });
    if (!resp.ok) {
      throw new Error('Failed to fetch Apple public signing keys');
    }
    const data = await resp.json();
    if (!Array.isArray(data?.keys) || data.keys.length === 0) {
      throw new Error('Apple JWKS response was empty');
    }
    cachedAppleKeys = data.keys;
    cachedAppleKeysAt = Date.now();
    return cachedAppleKeys;
  } finally {
    clearTimeout(timeout);
  }
}

function getAllowedAppleAudiences() {
  const raw = [
    process.env.APPLE_CLIENT_ID || '',
    process.env.APPLE_ALLOWED_AUDIENCES || ''
  ]
    .join(',')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set(raw));
}

async function verifyAppleCredential({ identityToken, nonce, user: appleUserPayload }) {
  if (!identityToken || typeof identityToken !== 'string') {
    throw new Error('An Apple identity token is required');
  }

  const audiences = getAllowedAppleAudiences();
  if (audiences.length === 0) {
    throw new Error('Apple Sign-In is not configured on the server (APPLE_CLIENT_ID missing)');
  }

  const decodedComplete = jwt.decode(identityToken, { complete: true });
  const kid = decodedComplete?.header?.kid;
  const alg = decodedComplete?.header?.alg;
  if (!kid || alg !== 'RS256') {
    throw new Error('Invalid Apple identity token header');
  }

  let keys = await fetchAppleJwks(false);
  let jwk = keys.find((k) => k.kid === kid && k.alg === 'RS256');
  if (!jwk) {
    keys = await fetchAppleJwks(true);
    jwk = keys.find((k) => k.kid === kid && k.alg === 'RS256');
  }
  if (!jwk) {
    throw new Error('Matching Apple signing key not found');
  }

  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const payload = jwt.verify(identityToken, publicKey, {
    algorithms: ['RS256'],
    issuer: 'https://appleid.apple.com',
    audience: audiences.length === 1 ? audiences[0] : audiences
  });

  if (!payload?.sub) {
    throw new Error('Apple identity token missing subject identifier');
  }

  if (nonce) {
    const expectedHashed = crypto.createHash('sha256').update(String(nonce)).digest('hex');
    if (payload.nonce !== expectedHashed && payload.nonce !== String(nonce)) {
      throw new Error('Apple identity token nonce mismatch');
    }
  }

  if (payload.email && (payload.email_verified === false || payload.email_verified === 'false')) {
    throw new Error('Apple account email is not verified');
  }

  const rawEmail = payload.email || appleUserPayload?.email || '';
  const email = rawEmail ? String(rawEmail).trim().toLowerCase() : '';
  const firstName = appleUserPayload?.name?.firstName ? String(appleUserPayload.name.firstName).trim() : '';
  const lastName = appleUserPayload?.name?.lastName ? String(appleUserPayload.name.lastName).trim() : '';
  const combinedName = [firstName, lastName].filter(Boolean).join(' ').trim();

  return {
    appleId: String(payload.sub),
    email,
    name: combinedName || (email ? email.split('@')[0] : 'Unfoldinn Member')
  };
}

// @route   POST /api/auth/apple
// @desc    Sign in or sign up with Sign in with Apple
// @access  Public
router.post('/apple', authLimiter, async (req, res, next) => {
  try {
    const { identityToken, credential, idToken, nonce, user: appleUserPayload } = req.body || {};
    const tokenString = identityToken || idToken || credential;
    const appleProfile = await verifyAppleCredential({
      identityToken: tokenString,
      nonce,
      user: appleUserPayload
    });

    const orClauses = [{ appleId: appleProfile.appleId }];
    if (appleProfile.email) {
      orClauses.push({ email: appleProfile.email });
    }

    let user = await prisma.user.findFirst({
      where: { OR: orClauses }
    });

    if (!user) {
      if (!appleProfile.email) {
        return res.status(400).json({
          success: false,
          error: 'Apple did not share an email address for your new account. Please allow email sharing or sign in with Google or Email.'
        });
      }

      user = await prisma.user.create({
        data: {
          appleId: appleProfile.appleId,
          email: appleProfile.email,
          name: appleProfile.name,
          avatar: '',
          authProvider: 'apple',
          onboardingCompleted: false,
          lastLoginAt: new Date()
        }
      });
      sendWelcomeEmail(sanitizeUser(user)).catch((err) =>
        console.error('[Auth] Welcome email warning:', err.message)
      );
    } else {
      if (!user.isActive || user.deletedAt) {
        return res.status(403).json({
          success: false,
          error: 'This account is inactive or has been deleted.'
        });
      }
      if (isAccountLocked(user)) {
        return res.status(423).json({
          success: false,
          error: 'Your account is temporarily locked due to security checks. Please try again later.'
        });
      }
      const updateData = { lastLoginAt: new Date() };
      if (!user.appleId) updateData.appleId = appleProfile.appleId;
      if (appleProfile.name && (!user.name || user.name === 'Unfoldinn Member') && appleProfile.name !== 'Unfoldinn Member') {
        updateData.name = appleProfile.name;
      }
      if (user.authProvider && user.authProvider !== 'apple' && user.authProvider !== 'both') {
        updateData.authProvider = 'both';
      }
      user = await prisma.user.update({
        where: { id: user.id },
        data: updateData
      });
    }

    const subSummary = await getUserSubscriptionSummary(user.id);
    const token = generateUserToken(user.id, user.tokenVersion || 0);

    res.status(200).json({
      success: true,
      token,
      user: sanitizeUser(user),
      ...subSummary
    });
  } catch (error) {
    if (error?.name?.startsWith('Prisma') || String(error?.code || '').startsWith('P')) {
      return next(error);
    }
    return res.status(401).json({
      success: false,
      error: error.message || 'Apple authentication failed'
    });
  }
});

// @route   POST /api/auth/email/send-otp
// @desc    Send 6-digit Email OTP verification code for email login/signup (anti-enumeration safe)
// @access  Public (Rate-limited)
router.post('/email/send-otp', authLimiter, otpSendIpLimiter, honeypotMiddleware(), emailOtpHourlyLimiter, verifyCaptcha, async (req, res, next) => {
  try {
    const { email, name } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();

    if (!normalizedEmail || normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address.'
      });
    }

    const cooldown = await checkOtpCooldown(normalizedEmail);
    if (cooldown.onCooldown) {
      return res.status(429).json({
        success: false,
        error: `Please wait ${cooldown.retryAfterSeconds} seconds before requesting another OTP.`,
        retryAfterSeconds: cooldown.retryAfterSeconds
      });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { passwordHash: true, isActive: true, deletedAt: true }
    });

    // Anti-enumeration: if account has a password or is inactive, return uniform 200 without sending passwordless OTP
    if (existingUser && (existingUser.passwordHash || !existingUser.isActive || existingUser.deletedAt)) {
      return res.status(200).json({
        success: true,
        message: 'If this email is eligible for code sign-in, a 6-digit verification code has been sent.',
        email: normalizedEmail,
        purpose: 'email_verify',
        expiresInSeconds: 600,
        retryAfterSeconds: 45,
        emailDelivered: true
      });
    }

    const existingOtp = await getCachedJson(RedisKeys.emailOtp(normalizedEmail)).catch(() => null);
    const resolvedPurpose = existingOtp?.purpose || 'email_verify';
    if (resolvedPurpose === 'login_2fa') {
      return res.status(200).json({
        success: true,
        message: 'If this email is eligible for code sign-in, a 6-digit verification code has been sent.',
        email: normalizedEmail,
        purpose: 'email_verify',
        expiresInSeconds: 600,
        retryAfterSeconds: 45,
        emailDelivered: true
      });
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashEmailOtp(normalizedEmail, otpCode);
    const resolvedName = name
      ? String(name).trim().slice(0, 120)
      : existingOtp?.name || '';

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
      message: 'If this email is eligible for code sign-in, a 6-digit verification code has been sent.',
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

    if (user) {
      if (!user.isActive || user.deletedAt) {
        return res.status(403).json({
          success: false,
          error: 'This account is inactive or has been deleted.'
        });
      }
      if (isAccountLocked(user)) {
        return res.status(423).json({
          success: false,
          error: 'Your account is temporarily locked due to security checks.'
        });
      }
      if (user.passwordHash && otpResult.purpose !== 'login_2fa') {
        return res.status(401).json({
          success: false,
          error: 'Password verification is required before using a sign-in code.'
        });
      }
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
    // Anti-enumeration: do not reveal whether the email is already registered
    if (existing) {
      return res.status(200).json({
        success: true,
        requiresOtp: true,
        purpose: 'register',
        email: normalizedEmail,
        expiresInSeconds: 600,
        retryAfterSeconds: 45,
        emailDelivered: true,
        message: 'If this email is available for registration, a 6-digit verification code has been sent.'
      });
    }

    const pendingPasswordHash = await bcrypt.hash(String(password), 10);
    const otpCode = String(crypto.randomInt(100000, 1000000));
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
      message: 'If this email is available for registration, a 6-digit verification code has been sent.'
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
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    // Uniform anti-enumeration check: missing, inactive, deleted, or passwordless accounts return identical 401
    if (!user || !user.isActive || user.deletedAt || !user.passwordHash) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password.'
      });
    }

    if (isAccountLocked(user)) {
      const waitMinutes = Math.ceil((new Date(user.lockUntil).getTime() - Date.now()) / (60 * 1000));
      return res.status(423).json({
        success: false,
        error: `Account temporarily locked due to repeated failed login attempts. Please wait ${waitMinutes} minute(s) before trying again.`
      });
    }

    // Reset expired lockout counter before checking password
    let currentFailedAttempts = user.failedLoginAttempts || 0;
    if (user.lockUntil && new Date(user.lockUntil).getTime() <= Date.now()) {
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockUntil: null }
      });
      currentFailedAttempts = 0;
    }

    const isMatch = await bcrypt.compare(String(password), user.passwordHash);
    if (!isMatch) {
      const updatedUser = await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: currentFailedAttempts + 1,
          lastFailedLoginAt: new Date()
        }
      });
      const currentAttempts = updatedUser.failedLoginAttempts;

      if (currentAttempts >= 5) {
        const lockUntilDate = new Date(Date.now() + 15 * 60 * 1000);
        await prisma.user.updateMany({
          where: {
            id: user.id,
            OR: [{ lockUntil: null }, { lockUntil: { lt: new Date() } }]
          },
          data: { lockUntil: lockUntilDate }
        });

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
          sendSecurityAlertEmail({
            eventType: 'Brute-Force Account Lockout Triggered',
            email: normalizedEmail,
            ip: clientIp,
            details: '5 consecutive failed password attempts. Account locked for 15 minutes.'
          }).catch((e) => console.warn('Security alert email notice:', e.message));
        }

        return res.status(423).json({
          success: false,
          error: 'Too many failed login attempts. For security, your account has been temporarily locked for 15 minutes.'
        });
      }

      return res.status(401).json({
        success: false,
        error: 'Invalid email or password.'
      });
    }

    if (user.failedLoginAttempts > 0 || user.lockUntil) {
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockUntil: null }
      });
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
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

// @route   GET /api/auth/avatar/me
// @desc    Serve the logged-in user's private avatar from Cloudflare R2 securely
// @access  Private (User)
router.get('/avatar/me', protectUser, async (req, res, next) => {
  try {
    let asset = null;
    if (req.user.avatarAssetId) {
      asset = await prisma.mediaAsset.findFirst({
        where: {
          id: req.user.avatarAssetId,
          uploadedById: req.user.id
        }
      });
    }

    const objectKey =
      asset?.objectKey ||
      (typeof req.user.avatar === 'string' && req.user.avatar.startsWith('r2-private://')
        ? req.user.avatar.slice('r2-private://'.length)
        : null);

    if (!objectKey) {
      return res.status(404).json({ success: false, error: 'Avatar not found' });
    }

    const fetched = await getObjectFromR2(objectKey, {
      bucket: asset?.bucket || null,
      visibility: 'PRIVATE'
    });
    if (!fetched?.buffer) {
      return res.status(404).json({ success: false, error: 'Avatar file unavailable' });
    }

    res.set('Content-Type', asset?.mimeType || fetched.contentType || 'image/webp');
    res.set('Cache-Control', 'private, max-age=300');
    res.set('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(fetched.buffer);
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

    // Check SMS gateway configuration BEFORE storing a 45s cooldown
    if (!isSmsGatewayConfigured()) {
      return res.status(400).json({
        success: false,
        error: 'SMS service is not configured yet. Add TWO_FACTOR_API_KEY or FAST2SMS_API_KEY to your backend environment to send live SMS OTPs.',
        smsConfigured: false
      });
    }

    const cooldown = await checkOtpCooldown(`phone:${cleanPhone}`);
    if (cooldown.onCooldown) {
      return res.status(429).json({
        success: false,
        error: `Please wait ${cooldown.retryAfterSeconds} seconds before requesting another Phone OTP.`,
        retryAfterSeconds: cooldown.retryAfterSeconds
      });
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashPhoneOtp(cleanPhone, otpCode);

    await storeOtpInGoldfish({
      otpKey: RedisKeys.phoneOtp(cleanPhone),
      cooldownKey: RedisKeys.otpCooldown(`phone:${cleanPhone}`),
      otpHash,
      purpose: 'phone_verify',
      ttlSeconds: 600,
      cooldownSeconds: 45
    });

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

    let parsedAge = req.user.age ?? null;
    if (age !== undefined && age !== null && age !== '') {
      parsedAge = parseStrictInt(age, { min: 10, max: 99 });
      if (parsedAge === null) {
        return res.status(400).json({
          success: false,
          error: 'Please enter a valid whole-number age between 10 and 99.'
        });
      }
    }
    if (resolvedUserType === 'student' && (!parsedAge || parsedAge < 10 || parsedAge > 99)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid whole-number age between 10 and 99.'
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
    const existingPhone = normalizePhone10(req.user.phone || '');
    const phoneChanged = Boolean(existingPhone && existingPhone !== cleanPhone);

    const updateData = {
      userType: resolvedUserType,
      phone: cleanPhone,
      phoneVerified: phoneChanged ? false : Boolean(req.user.phoneVerified),
      phoneVerifiedAt: phoneChanged ? null : req.user.phoneVerifiedAt || null,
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
    if (parsedAge !== null) updateData.age = parsedAge;

    // Optional student profile avatar upload (max 1 MB, strictly private to user + admin) or removal
    if (typeof req.body.avatar === 'string' && req.body.avatar.startsWith('data:image/')) {
      if (isR2Configured()) {
        const uploadedAvatar = await uploadBase64ImageToR2(req.body.avatar, {
          folder: 'avatars/private',
          prefix: req.user.id,
          uploadedById: req.user.id,
          visibility: 'PRIVATE',
          maxBytes: 1024 * 1024
        });
        if (uploadedAvatar) {
          const version = encodeURIComponent(uploadedAvatar.assetId || String(Date.now()));
          updateData.avatar = uploadedAvatar.url || `/api/proxy/auth/avatar/me?v=${version}`;
          if (uploadedAvatar.assetId) updateData.avatarAssetId = uploadedAvatar.assetId;
        }
      } else {
        const rawAvatar = req.body.avatar.trim();
        const match = rawAvatar.match(/^data:(image\/(?:webp|jpeg|jpg|png));base64,([A-Za-z0-9+/=]+)$/i);
        if (!match) {
          return res.status(400).json({ success: false, error: 'Invalid avatar image format. Use PNG, JPEG, or WebP.' });
        }
        const mime = match[1].toLowerCase();
        const buf = Buffer.from(match[2], 'base64');
        if (buf.length > 256 * 1024 || !verifyMagicBytes(buf, mime)) {
          return res.status(400).json({ success: false, error: 'Avatar image must be a valid image under 256 KB.' });
        }
        updateData.avatar = rawAvatar;
        updateData.avatarAssetId = null;
      }
    } else if (typeof req.body.avatar === 'string' && req.body.avatar.trim()) {
      const trimmedAvatar = req.body.avatar.trim();
      const mediaBase = (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
      const allowedMediaPreset = /^https:\/\/media\.unfoldinn\.com\/avatars\/presets\/avatar-\d{2}\.webp$/i.test(trimmedAvatar);
      const allowedCustomPreset =
        mediaBase &&
        trimmedAvatar.startsWith(`${mediaBase}/avatars/presets/`) &&
        /\/avatars\/presets\/avatar-\d{2}\.webp$/i.test(trimmedAvatar);
      if (allowedMediaPreset || allowedCustomPreset) {
        updateData.avatar = trimmedAvatar;
        updateData.avatarAssetId = null;
      }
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
    const rawSessions = await prisma.booking.findMany({
      where: { studentId: req.user.id },
      include: {
        paymentOrders: {
          where: { status: { in: ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'AMOUNT_MISMATCH_HOLD'] } },
          select: { paidAmount: true, expectedAmount: true, status: true },
          orderBy: { createdAt: 'desc' },
          take: 1
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    // Never expose private mentor notes or internal tokens to client
    const sessions = rawSessions.map((s) => {
      const paidOrder = Array.isArray(s.paymentOrders) ? s.paymentOrders[0] : null;
      const sanitized = sanitizeBookingForStudent(withId(s));
      delete sanitized.paymentOrders;
      const resolvedAmount = Number(paidOrder?.paidAmount ?? paidOrder?.expectedAmount ?? 0);
      if (resolvedAmount > 0) {
        sanitized.paymentAmount = resolvedAmount;
      }
      return sanitized;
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
      const po = t.paymentOrder || null;
      return {
        ...copy,
        purpose: po?.purpose || null,
        planCode: po?.planCode || null,
        orderStatus: po?.status || null,
        expectedAmount: po?.expectedAmount !== undefined ? Number(po.expectedAmount) : null,
        paidAmount: po?.paidAmount !== undefined ? Number(po.paidAmount) : null,
        refundedAmount: po?.refundedAmount !== undefined ? Number(po.refundedAmount) : null,
        currency: po?.currency || 'INR',
        paidAt: po?.paidAt || copy.createdAt || null
      };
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

    const { actionStatus, studentReflection, feedback, preferredDate, preferredTime } = req.body || {};
    const updateData = {};
    let rescheduled = false;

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
        mentorProfileId: booking.mentorProfileId,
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
      rescheduled = true;
    }

    const updatedBooking = await prisma.booking.update({
      where: { id: booking.id },
      data: updateData
    });
    acquiredLock = null;

    let finalBooking = updatedBooking;
    if (rescheduled) {
      if (updatedBooking.calendarEventId) {
        await updateBookingCalendarEvent(withId(updatedBooking)).catch((err) => {
          console.warn('[Reflection Reschedule Calendar Sync]:', err.message);
        });
      } else if (updatedBooking.status === 'confirmed') {
        await ensureBookingCalendarAndMeet(withId(updatedBooking)).catch((err) => {
          console.warn('[Reflection Reschedule Calendar Provision]:', err.message);
        });
      }
      finalBooking = (await prisma.booking.findUnique({ where: { id: booking.id } })) || updatedBooking;
      sendBookingStatusUpdateEmail(withId(finalBooking), finalBooking.status).catch((err) => {
        console.warn('[Reflection Reschedule Email]:', err.message);
      });
    }

    res.status(200).json({
      success: true,
      message: 'Your session progress has been updated.',
      data: sanitizeBookingForStudent(withId(finalBooking))
    });
  } catch (error) {
    if (acquiredLock) await releaseSlotLock({ lockId: acquiredLock.id || acquiredLock._id }).catch(() => null);
    next(error);
  }
});

// @route   GET /api/auth/admin/users
// @desc    Get registered mentees with session counts & active subscriptions (Admin only, paginated)
// @access  Private (Admin)
router.get('/admin/users', protectAdmin, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
    const [total, users] = await Promise.all([
      prisma.user.count(),
      prisma.user.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);

    const userIds = users.map((u) => u.id);
    const [activeSubs, bookings] = userIds.length
      ? await Promise.all([
          prisma.userSubscription.findMany({
            where: { userId: { in: userIds }, status: 'active' }
          }),
          prisma.booking.findMany({
            where: { studentId: { in: userIds } },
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
        ])
      : [[], []];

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
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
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
router.delete('/dpdp/erase-account', authLimiter, protectUser, async (req, res, next) => {
  try {
    const userId = req.user.id;
    const userEmail = String(req.user.email || '').trim().toLowerCase();
    const userName = req.user.name;
    const clientIp = getClientIp(req);

    // Require explicit confirmation to prevent accidental or CSRF-like account erasure
    const confirmEmail = String(req.body?.confirmEmail || '').trim().toLowerCase();
    const confirmed = req.body?.confirmErasure === true || (confirmEmail && confirmEmail === userEmail);
    if (!confirmed) {
      return res.status(400).json({
        success: false,
        error: 'Please confirm account erasure by providing confirmEmail matching your account email or confirmErasure: true.'
      });
    }

    // 1. Find upcoming/pending bookings to release slot locks & cancel external Google Calendar events
    const userBookings = await prisma.booking.findMany({
      where: { studentId: userId },
      select: { id: true, status: true, calendarEventId: true }
    });
    for (const b of userBookings) {
      if (b.status === 'pending' || b.status === 'confirmed') {
        await releaseSlotLock({ bookingId: b.id }).catch(() => null);
        if (b.calendarEventId) {
          await cancelBookingCalendarEvent(b).catch((err) => {
            console.warn('[DPDP Erasure Calendar Cancel]:', err.message);
          });
        }
      }
    }

    // 2. Delete uploaded private R2 assets (e.g., avatars) before DB cleanup
    const userAssets = await prisma.mediaAsset.findMany({
      where: {
        OR: [
          { uploadedById: userId },
          ...(req.user.avatarAssetId ? [{ id: req.user.avatarAssetId }] : [])
        ]
      },
      select: { id: true, bucket: true, objectKey: true }
    });
    for (const asset of userAssets) {
      if (asset.objectKey) {
        await deleteObjectFromR2({ bucket: asset.bucket, key: asset.objectKey }).catch((err) => {
          console.warn('[DPDP Erasure R2 Delete]:', err.message);
        });
      }
    }

    const now = new Date();
    const notificationJobFilters = [
      { recipient: userEmail },
      ...userBookings.map((booking) => ({ idempotencyKey: { startsWith: `booking:${booking.id}:` } }))
    ];

    // 3. Atomic DB erasure / anonymization across all user-linked tables
    await prisma.$transaction(async (tx) => {
      // Erase unpaid/unreferenced booking data
      await tx.booking.deleteMany({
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

      // Anonymize remaining statutory/financial bookings
      await tx.booking.updateMany({
        where: { studentId: userId },
        data: {
          name: 'Erased User (DPDP Sec 12)',
          email: 'erased@privacy.unfoldinn.com',
          phone: '0000000000',
          whatsapp: '',
          age: null,
          ageGroup: null,
          isUnder18: false,
          parentName: '',
          parentPhone: '',
          parentEmail: '',
          whereCurrently: null,
          currentStage: null,
          institutionOrOrg: '',
          city: '',
          source: null,
          referredBy: null,
          topic: '[Erased under DPDP Right to Erasure]',
          concern: '[Erased under DPDP Right to Erasure]',
          usefulGoal: '',
          notes: '',
          sharedNotes: '',
          studentReflection: '',
          feedback: '',
          actionAgreed: '',
          meetingLink: null,
          calendarEventId: null,
          calendarHtmlLink: null,
          meetConferenceId: null,
          slotUpdateTokenHash: null,
          aiNotesConsent: false,
          aiNotesConsentAt: null,
          summaryStatus: 'none',
          status: 'cancelled'
        }
      });

      await tx.sessionSummary.deleteMany({ where: { studentId: userId } });
      await tx.review.updateMany({
        where: { studentId: userId },
        data: { comment: '', isPublic: false, isApproved: false }
      });

      // Erase messaging threads/messages, notifications, active sessions, uploaded media metadata
      await tx.conversationMessage.deleteMany({
        where: {
          OR: [
            { senderId: userId },
            { thread: { studentId: userId } }
          ]
        }
      });
      await tx.conversationThread.deleteMany({ where: { studentId: userId } });
      await tx.notification.deleteMany({ where: { userId } });
      await tx.userSession.deleteMany({ where: { userId } });
      if (userAssets.length) {
        await tx.mediaAsset.deleteMany({ where: { id: { in: userAssets.map((a) => a.id) } } });
      }
      await tx.notificationJob.deleteMany({ where: { OR: notificationJobFilters } });

      await tx.userSubscription.updateMany({
        where: { userId },
        data: {
          status: 'cancelled',
          remainingCredits: 0,
          pendingInitialBookingData: Prisma.DbNull
        }
      });

      await tx.newsletter.updateMany({
        where: { email: userEmail },
        data: { isActive: false }
      });

      await tx.paymentOrder.updateMany({
        where: { userId },
        data: {
          customerName: 'Erased User (DPDP Sec 12)',
          customerEmail: 'erased@privacy.unfoldinn.com',
          customerPhone: '0000000000'
        }
      });

      await tx.couponRedemption.updateMany({
        where: { OR: [{ userId }, { email: userEmail }] },
        data: { email: null }
      });

      await tx.consentRecord.updateMany({
        where: { userId },
        data: {
          revokedAt: now,
          parentName: null,
          parentEmail: null,
          parentPhone: null,
          parentRelation: null
        }
      });

      // Check whether any Restrict-FK records still reference this user before deciding delete vs anonymize
      const [remBookings, remOrders, remSubs, remConsents, remReviews, remMentor] = await Promise.all([
        tx.booking.count({ where: { studentId: userId } }),
        tx.paymentOrder.count({ where: { userId } }),
        tx.userSubscription.count({ where: { userId } }),
        tx.consentRecord.count({ where: { userId } }),
        tx.review.count({ where: { studentId: userId } }),
        tx.mentorProfile.count({ where: { userId } })
      ]);

      if (remBookings + remOrders + remSubs + remConsents + remReviews + remMentor === 0) {
        await tx.user.delete({ where: { id: userId } });
      } else {
        await tx.user.update({
          where: { id: userId },
          data: {
            email: `erased-${userId}@privacy.unfoldinn.com`,
            googleId: null,
            passwordHash: null,
            name: 'Erased User (DPDP Sec 12)',
            avatar: '',
            avatarAssetId: null,
            phone: null,
            phoneVerified: false,
            phoneVerifiedAt: null,
            whatsapp: null,
            age: null,
            ageGroup: null,
            isUnder18: false,
            parentName: null,
            parentPhone: null,
            parentEmail: null,
            parentRelation: null,
            parentConsentConfirmed: false,
            parentConsentAt: null,
            parentConsentNotifiedAt: null,
            dpdpConsentIp: null,
            institutionOrOrg: null,
            city: null,
            whereCurrently: null,
            source: null,
            referredBy: null,
            failedLoginAttempts: 0,
            lockUntil: null,
            lastFailedLoginAt: null,
            isActive: false,
            tokenVersion: { increment: 1 },
            deletedAt: now
          }
        });
      }

      await writeAuditLog(
        {
          actorType: 'USER',
          actorId: String(userId),
          action: 'DPDP_ACCOUNT_ERASURE_COMPLETED',
          entityType: 'User',
          entityId: String(userId),
          ip: clientIp,
          userAgent: req.headers['user-agent'] || '',
          metadata: { dpdpSection: 'Section 12 Right to Erasure' }
        },
        { tx, strict: true }
      );
    });

    // Clear ephemeral OTP keys from Redis Cloud
    await invalidateCacheKeys(
      RedisKeys.emailOtp(userEmail),
      ...(req.user.phone ? [RedisKeys.phoneOtp(req.user.phone)] : [])
    ).catch(() => null);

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
