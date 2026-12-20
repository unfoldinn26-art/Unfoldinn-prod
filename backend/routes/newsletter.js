const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { withId, withIds } = require('../utils/prismaCompat');
const { sendNewsletterWelcomeEmail } = require('../services/emailService');
const { protectAdmin } = require('../middleware/auth');
const { publicFormLimiter, honeypotMiddleware, createTargetRateLimiter } = require('../middleware/security');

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
    res.status(200).json({ success: true, message: decoded.action === 'unsubscribe' ? 'You are unsubscribed.' : 'Your subscription is active.' });
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(400).json({ success: false, error: 'This confirmation link is invalid or expired.' });
    }
    next(error);
  }
});

// GET /api/newsletter - Get all subscribers (Admin Only)
router.get('/', protectAdmin, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);
    const subscribers = await prisma.newsletter.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit
    });
    res.status(200).json({ success: true, count: subscribers.length, data: withIds(subscribers) });
  } catch (error) {
    next(error);
  }
});

// POST /api/newsletter - Subscribe (Public, IP + Email Rate-Limited & Honeypot-Protected)
router.post('/', publicFormLimiter, honeypotMiddleware(), newsletterEmailHourlyLimiter, async (req, res, next) => {
  try {
    const { email, name } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, error: 'Email is required' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Please enter a valid email address' });
    }
    let subscriber = await prisma.newsletter.findUnique({ where: { email: cleanEmail } });

    if (subscriber) {
      if (!subscriber.isActive) {
        const emailResult = await sendNewsletterWelcomeEmail({ ...subscriber, manageAction: 'resubscribe' });
        return res.status(202).json({
          success: true,
          message: 'If this address is eligible, a confirmation link has been sent.',
          emailSent: Boolean(emailResult?.sent)
        });
      }
      return res.status(200).json({ success: true, message: 'If this address is subscribed, it will remain subscribed.' });
    }

    subscriber = await prisma.newsletter.create({
      data: {
        email: cleanEmail,
        name: name ? String(name).trim().slice(0, 120) : ''
      }
    });

    const emailResult = await sendNewsletterWelcomeEmail(withId(subscriber));

    res.status(201).json({
      success: true,
      emailSent: Boolean(emailResult && emailResult.sent)
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/newsletter/:email - Unsubscribe
router.delete('/:email', publicFormLimiter, async (req, res, next) => {
  return res.status(410).json({ success: false, error: 'Email-only unsubscribe is disabled. Use a verified unsubscribe link.' });
});

module.exports = router;
