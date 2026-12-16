const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { withId, withIds } = require('../utils/prismaCompat');
const { sendNewsletterWelcomeEmail } = require('../services/emailService');
const { protectAdmin } = require('../middleware/auth');
const { publicFormLimiter, honeypotMiddleware } = require('../middleware/security');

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

// POST /api/newsletter - Subscribe (Public, Rate-Limited & Honeypot-Protected)
router.post('/', publicFormLimiter, honeypotMiddleware(), async (req, res, next) => {
  try {
    const { email, name } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, error: 'Email is required' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    let subscriber = await prisma.newsletter.findUnique({ where: { email: cleanEmail } });

    if (subscriber) {
      if (!subscriber.isActive) {
        subscriber = await prisma.newsletter.update({
          where: { email: cleanEmail },
          data: {
            isActive: true,
            ...(name ? { name: String(name).trim().slice(0, 120) } : {})
          }
        });
        return res.status(200).json({ success: true, message: 'Resubscribed successfully', data: withId(subscriber) });
      }
      return res.status(400).json({ success: false, error: 'Email is already subscribed' });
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
      data: withId(subscriber),
      emailSent: Boolean(emailResult && emailResult.sent)
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/newsletter/:email - Unsubscribe
router.delete('/:email', publicFormLimiter, async (req, res, next) => {
  try {
    const cleanEmail = String(req.params.email).trim().toLowerCase();
    await prisma.newsletter.update({
      where: { email: cleanEmail },
      data: { isActive: false }
    });
    res.status(200).json({ success: true, message: 'Unsubscribed successfully' });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Subscriber not found' });
    }
    next(error);
  }
});

module.exports = router;
