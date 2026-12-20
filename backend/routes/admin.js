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
    .createHash('sha256')
    .update(`ADMIN:${String(email).toLowerCase().trim()}:${String(otp).trim()}:${process.env.JWT_SECRET}`)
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
      if (!(await mightExistEmail(normalizedEmail))) {
        return res.status(401).json({ success: false, error: 'Invalid email or password' });
      }
      const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });

      if (!admin) {
        return res.status(401).json({ success: false, error: 'Invalid email or password' });
      }

      if (isAdminLocked(admin)) {
        const waitMinutes = Math.ceil((new Date(admin.lockUntil).getTime() - Date.now()) / (60 * 1000));
        return res.status(423).json({
          success: false,
          error: `Admin account temporarily locked due to repeated failed attempts. Please wait ${waitMinutes} minute(s) before trying again.`
        });
      }

      const isMatch = await bcrypt.compare(String(password), admin.passwordHash);
      if (!isMatch) {
        const clientIp = getClientIp(req);
        // Atomically increment failedLoginAttempts so concurrent password guesses cannot bypass the 5-attempt lockout
        const updatedAdmin = await prisma.admin.update({
          where: { id: admin.id },
          data: {
            failedLoginAttempts: { increment: 1 },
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
          const lockUntilDate = new Date(Date.now() + 15 * 60 * 1000); // 15-minute lockout
          await prisma.admin.updateMany({
            where: {
              id: admin.id,
              OR: [{ lockUntil: null }, { lockUntil: { lt: new Date() } }]
            },
            data: { lockUntil: lockUntilDate }
          });

          if (currentAttempts === 5) {
            try {
              sendSecurityAlertEmail({
                eventType: 'Admin Portal Brute-Force Lockout Triggered',
                email: normalizedEmail,
                ip: clientIp,
                details: '5 consecutive failed admin password attempts. Admin account locked for 15 minutes.'
              }).catch((e) => console.warn('Admin security alert email notice:', e.message));
            } catch (e) {}
          }

          return res.status(423).json({
            success: false,
            error: 'Too many failed login attempts. For security, this admin account has been locked for 15 minutes.'
          });
        }

        const remaining = Math.max(0, 5 - currentAttempts);
        return res.status(401).json({
          success: false,
          error: `Invalid email or password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before 15-minute lockout.`
        });
      }

      if (!admin.isActive) {
        return res.status(401).json({ success: false, error: 'Account is deactivated' });
      }

      await prisma.admin.update({
        where: { id: admin.id },
        data: { failedLoginAttempts: 0, lockUntil: null }
      });

      // Step 2: Generate & send 6-digit 2FA Email OTP
      const otpCode = String(crypto.randomInt(100000, 999999));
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
    if (admin.lockUntil && new Date(admin.lockUntil).getTime() > Date.now()) {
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
// @desc    Resend Admin 2FA Email OTP (with 45s cooldown)
// @access  Public (Rate-Limited)
router.post('/login/resend-otp', authLimiter, async (req, res, next) => {
  try {
    const { email } = req.body || {};
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) {
      return res.status(400).json({ success: false, error: 'Admin email is required.' });
    }

    const admin = await prisma.admin.findUnique({ where: { email: normalizedEmail } });
    if (!admin || !admin.isActive) {
      return res.status(401).json({ success: false, error: 'Admin account not found or inactive.' });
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

    const otpCode = String(crypto.randomInt(100000, 999999));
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
// @desc    Get dashboard statistics
// @access  Private (Admin)
router.get('/dashboard', protectAdmin, async (req, res, next) => {
  try {
    const [
      totalBookings,
      pendingBookings,
      confirmedBookings,
      completedBookings,
      totalContacts,
      newContacts,
      readContacts,
      repliedContacts,
      totalEnquiries,
      enquiriesByStatus,
      activeOpportunities,
      publishedResources,
      approvedTestimonials,
      activeSubscribers,
      totalSupportTickets,
      openSupportTickets,
      investigatingSupportTickets,
      resolvedSupportTickets,
      totalUsers,
      activeSubscriptionsCount,
      recentBookingsRaw,
      recentContactsRaw,
      recentEnquiriesRaw,
      recentSupportTicketsRaw
    ] = await Promise.all([
      prisma.booking.count(),
      prisma.booking.count({ where: { status: 'pending' } }),
      prisma.booking.count({ where: { status: 'confirmed' } }),
      prisma.booking.count({ where: { status: 'completed' } }),

      prisma.contact.count(),
      prisma.contact.count({ where: { status: 'new' } }),
      prisma.contact.count({ where: { status: 'read' } }),
      prisma.contact.count({ where: { status: 'replied' } }),

      prisma.institutionalEnquiry.count(),
      prisma.institutionalEnquiry.groupBy({ by: ['status'], _count: { _all: true } }),

      prisma.opportunity.count({ where: { isActive: true } }),
      prisma.resource.count({ where: { isPublished: true } }),
      prisma.testimonial.count({ where: { isApproved: true } }),
      prisma.newsletter.count({ where: { isActive: true } }),

      prisma.supportTicket.count(),
      prisma.supportTicket.count({ where: { status: 'open' } }),
      prisma.supportTicket.count({ where: { status: 'investigating' } }),
      prisma.supportTicket.count({ where: { status: 'resolved' } }),

      prisma.user.count(),
      prisma.userSubscription.count({ where: { status: 'active' } }),

      prisma.booking.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
      prisma.contact.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
      prisma.institutionalEnquiry.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }),
      prisma.supportTicket.findMany({ orderBy: { createdAt: 'desc' }, take: 5 })
    ]);

    // Auto-provision Google Meet links for any confirmed recent bookings if Google Calendar is connected
    const gStatus = await getGoogleIntegrationStatus().catch(() => null);
    let updatedRecentBookingsRaw = recentBookingsRaw;
    if (gStatus?.connected && Array.isArray(recentBookingsRaw)) {
      let anyProvisioned = false;
      for (const b of recentBookingsRaw) {
        if (b.status === 'confirmed' && !b.meetingLink) {
          await ensureBookingCalendarAndMeet(withId(b)).catch(() => null);
          anyProvisioned = true;
        }
      }
      if (anyProvisioned) {
        updatedRecentBookingsRaw = await prisma.booking.findMany({
          orderBy: { createdAt: 'desc' },
          take: 8
        });
      }
    }

    const updatedRecentBookings = withIds(updatedRecentBookingsRaw);
    const recentContacts = withIds(recentContactsRaw);
    const recentEnquiries = withIds(recentEnquiriesRaw);
    const recentSupportTickets = withIds(recentSupportTicketsRaw);

    const enquiryStatusMap = {};
    enquiriesByStatus.forEach((item) => {
      enquiryStatusMap[item.status] = item._count._all;
    });

    const flatStats = {
      totalBookings,
      pendingBookings,
      confirmedBookings,
      completedBookings,
      totalUsers,
      activeSubscriptions: activeSubscriptionsCount,
      activeOpportunities,
      publishedResources,
      totalContacts,
      newContacts,
      institutionalEnquiries: totalEnquiries,
      approvedTestimonials,
      newsletterSubscribers: activeSubscribers,
      totalSupport: totalSupportTickets,
      openSupport: openSupportTickets,
      bookings: {
        total: totalBookings,
        pending: pendingBookings,
        confirmed: confirmedBookings,
        completed: completedBookings
      },
      contacts: {
        total: totalContacts,
        new: newContacts,
        read: readContacts,
        replied: repliedContacts
      },
      institutions: {
        total: totalEnquiries,
        byStatus: enquiryStatusMap
      },
      support: {
        total: totalSupportTickets,
        open: openSupportTickets,
        investigating: investigatingSupportTickets,
        resolved: resolvedSupportTickets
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
      recentBookings: updatedRecentBookings,
      recentContacts,
      recentInstitutions: recentEnquiries,
      recentSupport: recentSupportTickets,
      data: {
        stats: flatStats,
        recentBookings: updatedRecentBookings,
        recentContacts,
        recentInstitutions: recentEnquiries,
        recentSupport: recentSupportTickets,
        recent: {
          bookings: updatedRecentBookings,
          contacts: recentContacts,
          institutions: recentEnquiries,
          support: recentSupportTickets
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

// @route   PUT /api/admin/change-password
// @desc    Change admin password
// @access  Private (Admin)
router.put(
  '/change-password',
  protectAdmin,
  [
    body('currentPassword', 'Current password is required').exists(),
    body('newPassword', 'Please enter a password with 6 or more characters').isLength({ min: 6 })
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

      const newPasswordHash = await bcrypt.hash(String(newPassword), 10);
      await prisma.admin.update({
        where: { id: admin.id },
        data: { passwordHash: newPasswordHash }
      });

      res.json({ success: true, message: 'Password updated successfully' });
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
  protectAdmin,
  [
    body('name', 'Name is required').not().isEmpty(),
    body('email', 'Please include a valid email').isEmail(),
    body('password', 'Please enter a password with 6 or more characters').isLength({ min: 6 })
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

      const passwordHash = await bcrypt.hash(String(password), 10);
      const resolvedRole = role === 'superadmin' ? 'superadmin' : 'admin';

      admin = await prisma.admin.create({
        data: {
          name: String(name).trim(),
          email: normalizedEmail,
          passwordHash,
          role: resolvedRole
        }
      });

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
    const limit = Math.min(Number(req.query.limit) || 50, 200);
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
// GOOGLE CALENDAR & GOOGLE MEET INTEGRATION ROUTES (ADMIN ONLY + CSRF CALLBACK)
// ============================================================================

// @route   GET /api/admin/google/status
// @desc    Get current Google Calendar & Meet OAuth connection status
// @access  Private (Admin)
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

// @route   GET /api/admin/google/connect-url
// @desc    Generate CSRF-protected Google OAuth 2.0 authorization URL for Calendar & Meet
// @access  Private (Admin)
router.get('/google/connect-url', protectAdmin, async (req, res, next) => {
  try {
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

// @route   GET /api/admin/google/callback
// @desc    Handle Google OAuth 2.0 callback, verify CSRF state, and store encrypted refresh token
// @access  Public (Protected by signed JWT state + persisted SHA-256 nonce)
router.get('/google/callback', async (req, res) => {
  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000')
    .trim()
    .replace(/\/+$/, '');
  const wantsJson =
    req.query.format === 'json' ||
    String(req.headers.accept || '').includes('application/json');

  try {
    if (req.query.error) {
      throw new Error(`Google OAuth error: ${req.query.error}`);
    }

    const { code, state } = req.query;
    const result = await handleAdminGoogleCallback({ code, state });

    // Automatically generate Google Calendar events & Meet links for any existing confirmed bookings missing a Meet link
    try {
      const pendingMeetBookings = await prisma.booking.findMany({
        where: {
          status: 'confirmed',
          OR: [{ meetingLink: null }, { meetingLink: '' }]
        },
        orderBy: { createdAt: 'desc' },
        take: 20
      });

      for (const b of pendingMeetBookings) {
        await ensureBookingCalendarAndMeet(withId(b)).catch((e) =>
          console.warn('[Auto-Meet Backfill Warning]:', e.message)
        );
      }
    } catch (backfillErr) {
      console.warn('[Auto-Meet Backfill Error]:', backfillErr.message);
    }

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
    console.error('[Google OAuth Callback Error] Connection failed.');
    if (wantsJson) {
      return res.status(400).json({
        success: false,
        error: error.message || 'Google Calendar connection failed'
      });
    }
    return res.redirect(
      `${frontendUrl}/admin?google_error=${encodeURIComponent(
        error.message || 'Google Calendar connection failed'
      )}`
    );
  }
});

// @route   POST /api/admin/google/disconnect
// @desc    Disconnect Google Calendar & clear stored OAuth tokens
// @access  Private (Admin)
router.post('/google/disconnect', protectAdmin, async (req, res, next) => {
  try {
    const result = await disconnectGoogleIntegration();
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
});

// @route   POST /api/admin/bookings/:id/generate-meet
// @desc    Manually create or retry Google Calendar event & unique Google Meet link for a booking
// @access  Private (Admin)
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
      await sendBookingStatusUpdateEmail(bookingWithId, 'google_meet_link_generated');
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

// @route   GET /api/admin/bookings/:id/continuity
// @desc    Get chronological student session history, continuity prep brief & current session summary
// @access  Private (Admin)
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

// @route   POST /api/admin/bookings/:id/summary/generate
// @desc    Generate or regenerate the 9-part structured post-session summary
// @access  Private (Admin)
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

// @route   PUT /api/admin/bookings/:id/summary
// @desc    Review, edit, correct, and approve a generated session summary
// @access  Private (Admin)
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

// @route   POST /api/admin/media
// @desc    Upload mentoring worksheets, PDFs, or resource cover images to Cloudflare R2
// @access  Private (Admin)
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

// @route   GET /api/admin/media
// @desc    List uploaded MediaAsset records stored in Cloudflare R2
// @access  Private (Admin)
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
        url: publicBase ? `${publicBase}/${a.objectKey}` : null
      }))
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
