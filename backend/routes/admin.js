const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const { prisma } = require('../config/prisma');
const { withId, withIds, sanitizeAdmin } = require('../utils/prismaCompat');
const { sendOtpEmail } = require('../services/emailOtp');
const {
  RedisKeys,
  checkOtpCooldown,
  getCachedJson,
  storeOtpInGoldfish,
  verifyOtpInGoldfish
} = require('../config/redis');
const {
  createAdminGoogleAuthUrl,
  handleAdminGoogleCallback,
  getGoogleIntegrationStatus,
  disconnectGoogleIntegration,
  ensureBookingCalendarAndMeet
} = require('../services/googleMeetService');
const {
  generateSessionSummaryForBooking,
  updateAndApproveSessionSummary,
  getStudentContinuityBrief
} = require('../services/sessionSummaryService');
const { sendBookingStatusUpdateEmail, sendSecurityAlertEmail } = require('../services/emailService');
const { protectAdmin } = require('../middleware/auth');
const { authLimiter, honeypotMiddleware, getClientIp } = require('../middleware/security');
const { verifyCaptcha } = require('../middleware/captcha');
const { writeAuditLog } = require('../services/auditAndConsentService');
const { mightExistEmail, addEmailToBloom } = require('../utils/bloomFilter');
const { isR2Configured, uploadBase64FileToR2 } = require('../services/r2Storage');

const generateToken = (id, tokenVersion = 0) => {
  return jwt.sign({ id, tokenType: 'admin', tokenVersion }, process.env.JWT_SECRET, {
    expiresIn: '12h'
  });
};

function isAdminLocked(admin) {
  return Boolean(admin && admin.lockUntil && new Date(admin.lockUntil).getTime() > Date.now());
}

function hashAdminOtp(email, otp) {
  return crypto
    .createHmac('sha256', process.env.JWT_SECRET)
    .update(`ADMIN:${String(email).toLowerCase().trim()}:${String(otp).trim()}`)
    .digest('hex');
}

// @route   POST /api/admin/login
// @desc    Auth admin & get token (Rate-Limited, Honeypot, reCAPTCHA v2, & 5-Attempt Lockout)
// @access  Public
router.post(
  '/login',
  authLimiter,
  honeypotMiddleware(),
  verifyCaptcha,
  [
    body('email', 'Please include a valid email').isEmail(),
    body('password', 'Password is required').exists()
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { email, password } = req.body;
    const normalizedEmail = String(email).trim().toLowerCase();

    try {
      const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });

      if (!admin || !admin.isActive) {
        return res.status(401).json({ success: false, error: 'Invalid email or password.' });
      }

      if (isAdminLocked(admin)) {
        const waitMinutes = Math.ceil((new Date(admin.lockUntil).getTime() - Date.now()) / (60 * 1000));
        return res.status(423).json({
          success: false,
          error: `Admin account temporarily locked due to repeated failed attempts. Please wait ${waitMinutes} minute(s) before trying again.`
        });
      }

      // Reset expired lockout counter so a prior expired lockout doesn't re-lock on the 1st typo
      let currentFailedAttempts = admin.failedLoginAttempts || 0;
      if (admin.lockUntil && new Date(admin.lockUntil).getTime() <= Date.now()) {
        await prisma.admin.update({
          where: { id: admin.id },
          data: { failedLoginAttempts: 0, lockUntil: null }
        });
        currentFailedAttempts = 0;
      }

      const isMatch = await bcrypt.compare(String(password), admin.passwordHash);
      if (!isMatch) {
        const clientIp = getClientIp(req);
        const updatedAdmin = await prisma.admin.update({
          where: { id: admin.id },
          data: {
            failedLoginAttempts: currentFailedAttempts + 1,
            lastFailedLoginAt: new Date()
          }
        });
        const currentAttempts = updatedAdmin.failedLoginAttempts;
        console.warn(`[Security] Failed admin login attempt #${currentAttempts} for ${normalizedEmail} from IP ${clientIp}`);
        writeAuditLog({
          actorType: 'ADMIN',
          actorId: String(admin.id),
          action: currentAttempts >= 5 ? 'ADMIN_LOGIN_LOCKOUT' : 'ADMIN_LOGIN_FAILED',
          entityType: 'Admin',
          entityId: String(admin.id),
          ip: clientIp,
          userAgent: req.headers['user-agent'] || '',
          metadata: { attempts: currentAttempts }
        }).catch(() => null);

        if (currentAttempts >= 5) {
          const lockUntilDate = new Date(Date.now() + 15 * 60 * 1000);
          await prisma.admin.updateMany({
            where: {
              id: admin.id,
              OR: [{ lockUntil: null }, { lockUntil: { lt: new Date() } }]
            },
            data: { lockUntil: lockUntilDate }
          });

          if (currentAttempts === 5) {
            sendSecurityAlertEmail({
              eventType: 'Admin Portal Brute-Force Lockout Triggered',
              email: normalizedEmail,
              ip: clientIp,
              details: '5 consecutive failed admin password attempts. Admin account locked for 15 minutes.'
            }).catch((e) => console.warn('Admin security alert email notice:', e.message));
          }

          return res.status(423).json({
            success: false,
            error: 'Too many failed login attempts. For security, this admin account has been locked for 15 minutes.'
          });
        }

        return res.status(401).json({
          success: false,
          error: 'Invalid email or password.'
        });
      }

      await prisma.admin.update({
        where: { id: admin.id },
        data: { failedLoginAttempts: 0, lockUntil: null }
      });

      // Step 2: Generate & send 6-digit 2FA Email OTP (100000..999999 inclusive)
      const otpCode = String(crypto.randomInt(100000, 1000000));
      const otpHash = hashAdminOtp(normalizedEmail, otpCode);
      const otpKey = RedisKeys.emailOtp(`admin:${normalizedEmail}`);
      const cooldownKey = RedisKeys.otpCooldown(`admin:${normalizedEmail}`);

      await storeOtpInGoldfish({
        otpKey,
        cooldownKey,
        otpHash,
        purpose: 'login_2fa',
        name: admin.name || 'Admin',
        ttlSeconds: 600,
        cooldownSeconds: 45
      });

      const delivery = await sendOtpEmail({
        email: normalizedEmail,
        otp: otpCode,
        name: admin.name || 'Admin',
        purpose: 'login_2fa'
      });

      res.json({
        success: true,
        requiresOtp: true,
        purpose: 'admin_login_2fa',
        email: normalizedEmail,
        expiresInSeconds: 600,
        retryAfterSeconds: 45,
        emailDelivered: Boolean(delivery?.delivered),
        message: `Password verified! Enter the 6-digit 2FA code sent to ${normalizedEmail}.`
      });
    } catch (error) {
      next(error);
    }
  }
);

// @route   POST /api/admin/login/verify-otp
// @desc    Step 2 of Admin Sign-In: Verify 6-digit Email 2FA OTP & issue Admin JWT
// @access  Public (Rate-Limited)
router.post('/login/verify-otp', authLimiter, async (req, res, next) => {
  try {
    const { email, otp } = req.body || {};
    if (!email || !otp) {
      return res.status(400).json({ success: false, error: 'Email and 6-digit OTP are required.' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const cleanOtp = String(otp).replace(/[^0-9]/g, '');
    if (cleanOtp.length !== 6) {
      return res.status(400).json({ success: false, error: 'Please enter a valid 6-digit verification code.' });
    }

    const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (!admin || !admin.isActive) {
      return res.status(401).json({ success: false, error: 'Invalid admin verification attempt.' });
    }
    if (isAdminLocked(admin)) {
      return res.status(423).json({ success: false, error: 'Admin account is temporarily locked.' });
    }

    const otpKey = RedisKeys.emailOtp(`admin:${normalizedEmail}`);
    const otpHash = hashAdminOtp(normalizedEmail, cleanOtp);
    const result = await verifyOtpInGoldfish({ otpKey, expectedHash: otpHash });

    if (result.status === 'EXPIRED_OR_NOT_FOUND') {
      return res.status(400).json({
        success: false,
        error: 'Verification code has expired or was not found. Please sign in again.'
      });
    }
    if (result.status === 'LOCKED_OUT' || result.status === 'LOCKED_OUT_ON_5TH') {
      return res.status(429).json({
        success: false,
        error: 'Too many incorrect OTP attempts. Please sign in again to request a new code.'
      });
    }
    if (result.status !== 'VERIFIED') {
      return res.status(400).json({
        success: false,
        error: `Invalid verification code. ${result.remaining ?? 0} attempt(s) remaining.`
      });
    }

    await prisma.admin.update({
      where: { id: admin.id },
      data: { lastLogin: new Date() }
    });

    writeAuditLog({
      actorType: 'ADMIN',
      actorId: String(admin.id),
      action: 'ADMIN_LOGIN_SUCCESS',
      entityType: 'Admin',
      entityId: String(admin.id),
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'] || '',
      metadata: { method: 'password_plus_email_2fa' }
    }).catch(() => null);

    res.json({
      success: true,
      token: generateToken(admin.id, admin.tokenVersion || 0),
      admin: {
        id: admin.id,
        _id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role
      }
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/admin/login/resend-otp
// @desc    Resend Admin 2FA Email OTP (with 45s cooldown, lockout check, and anti-enumeration)
// @access  Public (Rate-Limited)
router.post('/login/resend-otp', authLimiter, async (req, res, next) => {
  try {
    const { email } = req.body || {};
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) {
      return res.status(400).json({ success: false, error: 'Admin email is required.' });
    }

    const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (!admin || !admin.isActive || isAdminLocked(admin)) {
      return res.status(401).json({
        success: false,
        error: 'Verify your password before requesting a sign-in code.'
      });
    }

    const pendingChallenge = await getCachedJson(RedisKeys.emailOtp(`admin:${normalizedEmail}`));
    if (pendingChallenge?.purpose !== 'login_2fa') {
      return res.status(401).json({
        success: false,
        error: 'Verify your password before requesting a sign-in code.'
      });
    }

    const cooldown = await checkOtpCooldown(`admin:${normalizedEmail}`);
    if (cooldown.onCooldown) {
      return res.status(429).json({
        success: false,
        error: `Please wait ${cooldown.retryAfterSeconds}s before requesting another code.`,
        retryAfterSeconds: cooldown.retryAfterSeconds
      });
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const otpHash = hashAdminOtp(normalizedEmail, otpCode);
    await storeOtpInGoldfish({
      otpKey: RedisKeys.emailOtp(`admin:${normalizedEmail}`),
      cooldownKey: RedisKeys.otpCooldown(`admin:${normalizedEmail}`),
      otpHash,
      purpose: 'login_2fa',
      name: admin.name || 'Admin',
      ttlSeconds: 600,
      cooldownSeconds: 45
    });

    const delivery = await sendOtpEmail({
      email: normalizedEmail,
      otp: otpCode,
      name: admin.name || 'Admin',
      purpose: 'login_2fa'
    });

    res.json({
      success: true,
      retryAfterSeconds: 45,
      emailDelivered: Boolean(delivery?.delivered),
      message: `A fresh 6-digit 2FA code has been sent to ${normalizedEmail}.`
    });
  } catch (error) {
    next(error);
  }
});

// @route   GET /api/admin/me
// @desc    Get current logged in admin
// @access  Private (Admin)
router.get('/me', protectAdmin, async (req, res) => {
  res.json({
    success: true,
    data: sanitizeAdmin(req.admin)
  });
});

// @route   POST /api/admin/logout
// @desc    Revoke all active admin JWTs by incrementing tokenVersion
// @access  Private (Admin)
router.post('/logout', protectAdmin, async (req, res, next) => {
  try {
    await prisma.admin.update({
      where: { id: req.admin.id },
      data: { tokenVersion: { increment: 1 } }
    });
    writeAuditLog({
      actorType: 'ADMIN',
      actorId: String(req.admin.id),
      action: 'ADMIN_LOGOUT_ALL_SESSIONS',
      entityType: 'Admin',
      entityId: String(req.admin.id),
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'] || ''
    }).catch(() => null);
    res.json({ success: true, message: 'Admin session revoked successfully.' });
  } catch (error) {
    next(error);
  }
});

// @route   GET /api/admin/dashboard
// @desc    Get dashboard statistics (read-only, grouped queries, no synchronous Google API calls)
// @access  Private (Admin)
router.get('/dashboard', protectAdmin, async (req, res, next) => {
  try {
    const [
      bookingsByStatus,
      contactsByStatus,
      enquiriesByStatus,
      supportByStatus,
      activeOpportunities,
      publishedResources,
      approvedTestimonials,
      activeSubscribers,
      totalUsers,
      activeSubscriptionsCount,
      recentBookingsRaw,
      recentContactsRaw,
      recentEnquiriesRaw,
      recentSupportTicketsRaw
    ] = await Promise.all([
      prisma.booking.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.contact.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.institutionalEnquiry.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.supportTicket.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.opportunity.count({ where: { isActive: true } }),
      prisma.resource.count({ where: { isPublished: true } }),
      prisma.testimonial.count({ where: { isApproved: true } }),
      prisma.newsletter.count({ where: { isActive: true } }),
      prisma.user.count({ where: { deletedAt: null } }),
      prisma.userSubscription.count({ where: { status: 'active' } }),
      prisma.booking.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
      prisma.contact.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
      prisma.institutionalEnquiry.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
      prisma.supportTicket.findMany({ orderBy: { createdAt: 'desc' }, take: 5 })
    ]);

    const sumMap = (groups) => {
      const m = {};
      let total = 0;
      for (const g of groups) {
        m[g.status] = g._count._all;
        total += g._count._all;
      }
      return { map: m, total };
    };

    const bStats = sumMap(bookingsByStatus);
    const cStats = sumMap(contactsByStatus);
    const eStats = sumMap(enquiriesByStatus);
    const sStats = sumMap(supportByStatus);

    const recentBookings = withIds(recentBookingsRaw);
    const recentContacts = withIds(recentContactsRaw);
    const recentEnquiries = withIds(recentEnquiriesRaw);
    const recentSupportTickets = withIds(recentSupportTicketsRaw);

    const flatStats = {
      totalBookings: bStats.total,
      pendingBookings: bStats.map.pending || 0,
      confirmedBookings: bStats.map.confirmed || 0,
      completedBookings: bStats.map.completed || 0,
      totalUsers,
      activeSubscriptions: activeSubscriptionsCount,
      activeOpportunities,
      publishedResources,
      totalContacts: cStats.total,
      newContacts: cStats.map.new || 0,
      institutionalEnquiries: eStats.total,
      approvedTestimonials,
      newsletterSubscribers: activeSubscribers,
      totalSupport: sStats.total,
      openSupport: sStats.map.open || 0,
      bookings: {
        total: bStats.total,
        pending: bStats.map.pending || 0,
        confirmed: bStats.map.confirmed || 0,
        completed: bStats.map.completed || 0
      },
      contacts: {
        total: cStats.total,
        new: cStats.map.new || 0,
        inProgress: cStats.map.in_progress || 0,
        read: cStats.map.in_progress || 0,
        replied: cStats.map.replied || 0,
        resolved: cStats.map.resolved || 0
      },
      institutions: {
        total: eStats.total,
        byStatus: eStats.map
      },
      support: {
        total: sStats.total,
        open: sStats.map.open || 0,
        inProgress: sStats.map.in_progress || 0,
        investigating: sStats.map.in_progress || 0,
        resolved: sStats.map.resolved || 0
      },
      users: {
        total: totalUsers,
        activeSubscriptions: activeSubscriptionsCount
      },
      opportunities: { active: activeOpportunities },
      resources: { published: publishedResources },
      testimonials: { approved: approvedTestimonials },
      newsletter: { active: activeSubscribers }
    };

    res.json({
      success: true,
      stats: flatStats,
      recentBookings,
      recentContacts,
      recentInstitutions: recentEnquiries,
      recentSupport: recentSupportTickets,
      data: {
        stats: flatStats,
        recentBookings,
        recentContacts,
        recentInstitutions: recentEnquiries,
        recentSupport: recentSupportTickets
      }
    });
  } catch (error) {
    next(error);
  }
});

// @route   PUT /api/admin/change-password
// @desc    Change admin password (rate-limited, min 8 chars, revokes all prior admin JWTs)
// @access  Private (Admin)
router.put(
  '/change-password',
  authLimiter,
  protectAdmin,
  [
    body('currentPassword', 'Current password is required').exists(),
    body('newPassword', 'Please enter a password with 8 or more characters').isLength({ min: 8 })
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    try {
      const admin = await prisma.admin.findUnique({ where: { id: req.admin.id } });
      const { currentPassword, newPassword } = req.body;

      if (!admin || !(await bcrypt.compare(String(currentPassword), admin.passwordHash))) {
        return res.status(401).json({ success: false, error: 'Invalid current password' });
      }

      const newPasswordHash = await bcrypt.hash(String(newPassword), 12);
      const updated = await prisma.admin.update({
        where: { id: admin.id },
        data: {
          passwordHash: newPasswordHash,
          tokenVersion: { increment: 1 }
        }
      });

      writeAuditLog({
        actorType: 'ADMIN',
        actorId: String(admin.id),
        action: 'ADMIN_PASSWORD_CHANGED',
        entityType: 'Admin',
        entityId: String(admin.id),
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'] || ''
      }).catch(() => null);

      res.json({
        success: true,
        message: 'Password updated successfully. Please use your new session token.',
        token: generateToken(updated.id, updated.tokenVersion)
      });
    } catch (error) {
      next(error);
    }
  }
);

// @route   POST /api/admin/create
// @desc    Create a new admin
// @access  Private (Superadmin only)
router.post(
  '/create',
  authLimiter,
  protectAdmin,
  [
    body('name', 'Name is required').not().isEmpty(),
    body('email', 'Please include a valid email').isEmail(),
    body('password', 'Please enter a password with 8 or more characters').isLength({ min: 8 })
  ],
  async (req, res, next) => {
    if (req.admin.role !== 'superadmin') {
      return res.status(403).json({ success: false, error: 'Not authorized to create admins' });
    }

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { name, email, password, role } = req.body;
    const normalizedEmail = String(email).trim().toLowerCase();

    try {
      let admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });

      if (admin) {
        return res.status(400).json({ success: false, error: 'Admin already exists' });
      }

      const passwordHash = await bcrypt.hash(String(password), 12);
      const resolvedRole = role === 'superadmin' ? 'superadmin' : 'admin';

      admin = await prisma.admin.create({
        data: {
          name: String(name).trim(),
          email: normalizedEmail,
          passwordHash,
          role: resolvedRole
        }
      });

      writeAuditLog({
        actorType: 'ADMIN',
        actorId: String(req.admin.id),
        action: 'ADMIN_CREATED',
        entityType: 'Admin',
        entityId: String(admin.id),
        afterState: { email: admin.email, role: admin.role },
        ip: getClientIp(req),
        userAgent: req.headers['user-agent'] || ''
      }).catch(() => null);

      res.status(201).json({
        success: true,
        data: {
          id: admin.id,
          _id: admin.id,
          name: admin.name,
          email: admin.email,
          role: admin.role
        }
      });
    } catch (error) {
      next(error);
    }
  }
);

// @route   GET /api/admin/email-logs
// @desc    Inspect recent transactional email logs & delivery metrics
// @access  Private (Admin)
router.get('/email-logs', protectAdmin, async (req, res, next) => {
  try {
    const limit = Math.max(1, Math.min(Number.parseInt(String(req.query.limit || '50'), 10) || 50, 200));
    const where = {};
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.workflow) where.workflow = String(req.query.workflow);

    const [logsRaw, totalSent, totalFailed, totalPendingDomain] = await Promise.all([
      prisma.emailLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit }),
      prisma.emailLog.count({ where: { status: 'sent' } }),
      prisma.emailLog.count({ where: { status: 'failed' } }),
      prisma.emailLog.count({ where: { status: 'skipped_unverified_domain' } })
    ]);

    const logs = withIds(logsRaw);

    res.status(200).json({
      success: true,
      summary: {
        sent: totalSent,
        failed: totalFailed,
        skippedUnverifiedDomain: totalPendingDomain
      },
      count: logs.length,
      data: logs
    });
  } catch (error) {
    next(error);
  }
});

// ============================================================================
// GOOGLE CALENDAR & GOOGLE MEET INTEGRATION ROUTES (SUPERADMIN + CSRF CALLBACK)
// ============================================================================

router.get('/google/status', protectAdmin, async (req, res, next) => {
  try {
    const status = await getGoogleIntegrationStatus();
    res.status(200).json({
      success: true,
      data: status
    });
  } catch (error) {
    next(error);
  }
});

// Restricted to superadmin only
router.get('/google/connect-url', protectAdmin, async (req, res, next) => {
  try {
    if (req.admin.role !== 'superadmin') {
      return res.status(403).json({
        success: false,
        error: 'Only superadmin accounts can connect Google Calendar.'
      });
    }
    const customRedirectUri = req.query.redirectUri ? String(req.query.redirectUri) : undefined;
    const result = await createAdminGoogleAuthUrl({
      adminId: req.admin.id,
      req,
      redirectUri: customRedirectUri
    });

    res.status(200).json({
      success: true,
      authUrl: result.authUrl,
      redirectUri: result.redirectUri,
      scopes: result.scopes,
      data: result
    });
  } catch (error) {
    next(error);
  }
});

// Rate-limited, no synchronous 20-call backfill, no raw error reflection in redirect URL
router.get('/google/callback', authLimiter, async (req, res) => {
  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000')
    .trim()
    .replace(/\/+$/, '');
  const wantsJson =
    req.query.format === 'json' ||
    String(req.headers.accept || '').includes('application/json');

  try {
    if (req.query.error) {
      throw new Error('oauth_provider_error');
    }

    const { code, state } = req.query;
    const result = await handleAdminGoogleCallback({ code, state });

    if (wantsJson) {
      return res.status(200).json({
        success: true,
        data: result
      });
    }

    return res.redirect(
      `${frontendUrl}/admin?google_connected=true&google_email=${encodeURIComponent(
        result.connectedEmail || ''
      )}`
    );
  } catch (error) {
    console.error('[Google OAuth Callback Error]:', error.message);
    if (wantsJson) {
      return res.status(400).json({
        success: false,
        error: 'Google Calendar connection failed. Please try again.'
      });
    }
    return res.redirect(`${frontendUrl}/admin?google_error=connection_failed`);
  }
});

// Restricted to superadmin only
router.post('/google/disconnect', protectAdmin, async (req, res, next) => {
  try {
    if (req.admin.role !== 'superadmin') {
      return res.status(403).json({
        success: false,
        error: 'Only superadmin accounts can disconnect Google Calendar.'
      });
    }
    const result = await disconnectGoogleIntegration();
    writeAuditLog({
      actorType: 'ADMIN',
      actorId: String(req.admin.id),
      action: 'GOOGLE_CALENDAR_DISCONNECTED',
      entityType: 'GoogleIntegration',
      ip: getClientIp(req),
      userAgent: req.headers['user-agent'] || ''
    }).catch(() => null);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
});

router.post('/bookings/:id/generate-meet', protectAdmin, async (req, res, next) => {
  try {
    const booking = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!booking) {
      return res.status(404).json({ success: false, error: 'Booking not found' });
    }

    const meetResult = await ensureBookingCalendarAndMeet(withId(booking));
    const updatedBooking = await prisma.booking.findUnique({ where: { id: req.params.id } });
    const bookingWithId = withId(updatedBooking);

    if (meetResult.created && !meetResult.reusedExisting && bookingWithId?.meetingLink) {
      await sendBookingStatusUpdateEmail(bookingWithId, 'google_meet_link_generated').catch((err) =>
        console.warn('[Admin] Meet email notice:', err.message)
      );
    }

    res.status(200).json({
      success: Boolean(meetResult.created),
      meetResult,
      data: bookingWithId
    });
  } catch (error) {
    next(error);
  }
});

// ============================================================================
// SESSION CONTINUITY & 9-PART STRUCTURED SUMMARY ROUTES (ADMIN ONLY)
// ============================================================================

router.get('/bookings/:id/continuity', protectAdmin, async (req, res, next) => {
  try {
    const continuityData = await getStudentContinuityBrief(req.params.id);
    res.status(200).json({
      success: true,
      data: continuityData
    });
  } catch (error) {
    next(error);
  }
});

router.post('/bookings/:id/summary/generate', protectAdmin, async (req, res, next) => {
  try {
    const {
      meetNotesText,
      meetTranscriptText,
      mentorNotesText,
      forceRegenerate
    } = req.body || {};

    const result = await generateSessionSummaryForBooking(req.params.id, {
      meetNotesText,
      meetTranscriptText,
      mentorNotesText,
      forceRegenerate: Boolean(forceRegenerate)
    });

    res.status(200).json({
      success: true,
      deduplicated: result.deduplicated,
      data: result.summary
    });
  } catch (error) {
    next(error);
  }
});

router.put('/bookings/:id/summary', protectAdmin, async (req, res, next) => {
  try {
    const updatedSummary = await updateAndApproveSessionSummary(
      req.params.id,
      req.body || {},
      req.admin.id
    );

    res.status(200).json({
      success: true,
      data: updatedSummary
    });
  } catch (error) {
    next(error);
  }
});

router.post('/media', protectAdmin, async (req, res, next) => {
  try {
    if (!isR2Configured()) {
      return res.status(503).json({
        success: false,
        error: 'Cloudflare R2 storage is not configured on this server.'
      });
    }
    const { dataUri, folder = 'resources', prefix = 'material', visibility = 'PUBLIC' } = req.body || {};
    if (!dataUri) {
      return res.status(400).json({ success: false, error: 'dataUri is required.' });
    }
    const allowedFolders = ['resources', 'worksheets', 'testimonials', 'avatars'];
    const safeFolder = allowedFolders.includes(folder) ? folder : 'resources';
    const safeVisibility = visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';

    const uploaded = await uploadBase64FileToR2(dataUri, {
      folder: safeFolder,
      prefix,
      visibility: safeVisibility
    });
    res.status(201).json({ success: true, data: uploaded });
  } catch (error) {
    next(error);
  }
});

router.get('/media', protectAdmin, async (req, res, next) => {
  try {
    const assets = await prisma.mediaAsset.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100
    });
    const publicBase = (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
    res.status(200).json({
      success: true,
      count: assets.length,
      data: assets.map((a) => ({
        ...a,
        // Never expose a public URL for PRIVATE assets
        url: a.visibility === 'PRIVATE' ? null : publicBase ? `${publicBase}/${a.objectKey}` : null
      }))
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
