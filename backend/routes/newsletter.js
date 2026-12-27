const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { withId, withIds } = require('../utils/prismaCompat');
const { sendNewsletterWelcomeEmail } = require('../services/emailService');
const { protectAdmin } = require('../middleware/auth');
const { publicFormLimiter, honeypotMiddleware, createTargetRateLimiter, getClientIp } = require('../middleware/security');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { parsePagination } = require('../utils/validators');

const newsletterEmailHourlyLimiter = createTargetRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 3,
  keyPrefix: 'newsletter_email_hourly',
  message: 'Too many newsletter requests for this email. Please try again later.'
});

router.post('/manage', publicFormLimiter, async (req, res, next) => {
  try {
    const token = String(req.body?.token || '');
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.purpose !== 'newsletter_manage' || !['unsubscribe', 'resubscribe'].includes(decoded.action)) {
      return res.status(400).json({ success: false, error: 'This confirmation link is invalid or expired.' });
    }
    const email = String(decoded.email || '').trim().toLowerCase();
    const subscriber = await prisma.newsletter.findUnique({ where: { email } });
    if (!subscriber || new Date(subscriber.updatedAt).getTime() !== Number(decoded.version)) {
      return res.status(400).json({ success: false, error: 'This confirmation link is invalid or expired.' });
    }
    const expectedState = decoded.action === 'unsubscribe';
    if (subscriber.isActive !== expectedState) {
      return res.status(400).json({ success: false, error: 'This confirmation link is invalid or expired.' });
    }
    const nextUpdatedAt = new Date(Math.max(Date.now(), new Date(subscriber.updatedAt).getTime() + 1));
    const changed = await prisma.newsletter.updateMany({
      where: { id: subscriber.id, isActive: expectedState, updatedAt: subscriber.updatedAt },
      data: { isActive: !expectedState, updatedAt: nextUpdatedAt }
    });
    if (!changed.count) {
      return res.status(400).json({ success: false, error: 'This confirmation link is invalid or expired.' });
    }
    res.status(200).json({
      success: true,
      message: decoded.action === 'unsubscribe' ? 'You are unsubscribed.' : 'Your subscription is active.'
    });
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(400).json({ success: false, error: 'This confirmation link is invalid or expired.' });
    }
    next(error);
  }
});

// POST /api/newsletter/unsubscribe-request - Self-service request for a fresh unsubscribe confirmation link
router.post('/unsubscribe-request', publicFormLimiter, honeypotMiddleware(), newsletterEmailHourlyLimiter, async (req, res, next) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!cleanEmail || cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
    }

    const subscriber = await prisma.newsletter.findUnique({ where: { email: cleanEmail } });
    if (subscriber && subscriber.isActive) {
      // Bump updatedAt so a fresh idempotencyKey and token version are generated
      const bumped = await prisma.newsletter.update({
        where: { id: subscriber.id },
        data: { updatedAt: new Date() }
      });
      await sendNewsletterWelcomeEmail({ ...withId(bumped), manageAction: 'unsubscribe' }).catch(() => null);
    }

    // Uniform response prevents subscriber enumeration
    return res.status(200).json({
      success: true,
      message: 'If this email is currently subscribed, a fresh unsubscribe link has been sent.'
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/newsletter - Get subscribers (Admin Only, paginated)
router.get('/', protectAdmin, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100, maxLimit: 500 });
    const [total, subscribers] = await Promise.all([
      prisma.newsletter.count(),
      prisma.newsletter.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);
    res.status(200).json({
      success: true,
      count: subscribers.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: withIds(subscribers)
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/newsletter - Subscribe (Public, IP + Email Rate-Limited & Honeypot-Protected)
router.post('/', publicFormLimiter, honeypotMiddleware(), newsletterEmailHourlyLimiter, async (req, res, next) => {
  try {
    const { email, name } = req.body || {};
    if (!email) {
      return res.status(400).json({ success: false, error: 'Email is required' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid email address' });
    }

    const uniformMessage = 'Thank you! If this address is eligible, you will receive a confirmation email shortly.';
    let subscriber = await prisma.newsletter.findUnique({ where: { email: cleanEmail } });

    if (subscriber) {
      if (!subscriber.isActive) {
        // Bump updatedAt so expired 2-day confirmation links get a fresh idempotencyKey & token version
        const bumped = await prisma.newsletter.update({
          where: { id: subscriber.id },
          data: { updatedAt: new Date() }
        });
        await sendNewsletterWelcomeEmail({ ...withId(bumped), manageAction: 'resubscribe' }).catch(() => null);
      }
      return res.status(200).json({ success: true, message: uniformMessage });
    }

    try {
      subscriber = await prisma.newsletter.create({
        data: {
          email: cleanEmail,
          name: name ? String(name).trim().slice(0, 120) : ''
        }
      });
    } catch (createErr) {
      if (createErr?.code === 'P2002') {
        return res.status(200).json({ success: true, message: uniformMessage });
      }
      throw createErr;
    }

    await sendNewsletterWelcomeEmail(withId(subscriber)).catch((err) => {
      console.warn('[Newsletter Welcome Email]:', err.message);
    });

    res.status(200).json({
      success: true,
      message: uniformMessage
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/newsletter/:id - Admin activate/deactivate subscriber
router.patch('/:id', protectAdmin, async (req, res, next) => {
  try {
    const { isActive } = req.body || {};
    if (isActive === undefined) {
      return res.status(400).json({ success: false, error: 'isActive boolean is required.' });
    }
    const updated = await prisma.newsletter.update({
      where: { id: req.params.id },
      data: { isActive: Boolean(isActive), updatedAt: new Date() }
    });
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_NEWSLETTER_STATUS_UPDATED',
      entityType: 'Newsletter',
      entityId: updated.id,
      afterState: { isActive: updated.isActive },
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, data: withId(updated) });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/newsletter/admin/:id - Admin delete subscriber record
router.delete('/admin/:id', protectAdmin, async (req, res, next) => {
  try {
    const deleted = await prisma.newsletter.delete({ where: { id: req.params.id } });
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_NEWSLETTER_DELETED',
      entityType: 'Newsletter',
      entityId: deleted.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, message: 'Subscriber removed.' });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/newsletter/:email - Disabled unauthenticated email-only unsubscribe
router.delete('/:email', publicFormLimiter, async (req, res) => {
  return res.status(410).json({ success: false, error: 'Email-only unsubscribe is disabled. Use a verified unsubscribe link.' });
});

module.exports = router;
