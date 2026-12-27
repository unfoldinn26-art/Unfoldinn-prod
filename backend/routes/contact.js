const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { withId, withIds } = require('../utils/prismaCompat');
const { enqueueAndTryDeliver } = require('../services/notificationQueue');
const { protectAdmin } = require('../middleware/auth');
const { publicFormLimiter, honeypotMiddleware, getClientIp } = require('../middleware/security');
const { verifyCaptcha } = require('../middleware/captcha');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { parsePagination } = require('../utils/validators');

const VALID_STATUSES = ['new', 'in_progress', 'replied', 'resolved', 'archived'];

// POST /api/contact - Submit contact form (Public, Rate-Limited, Protected by reCAPTCHA & Honeypot)
router.post('/', publicFormLimiter, honeypotMiddleware(), verifyCaptcha, async (req, res, next) => {
  try {
    const { name, email, phone, subject, message, type } = req.body || {};
    if (!name || !email || !subject || !message) {
      return res.status(400).json({
        success: false,
        error: 'Name, email, subject, and message are required.'
      });
    }

    const cleanEmail = String(email).trim().toLowerCase().slice(0, 120);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Please provide a valid email address.' });
    }

    const contact = await prisma.contact.create({
      data: {
        name: String(name).trim().slice(0, 120),
        email: cleanEmail,
        phone: phone ? String(phone).trim().slice(0, 30) : '',
        subject: String(subject).trim().slice(0, 200),
        message: String(message).trim().slice(0, 2000),
        type: ['general', 'student', 'parent', 'other'].includes(type) ? type : 'general',
        status: 'new'
      }
    });

    const contactPayload = withId(contact);
    const queued = await enqueueAndTryDeliver({
      idempotencyKey: `contact:${contact.id}`,
      jobType: 'CONTACT_RECEIVED',
      recipient: contact.email,
      payload: { contact: contactPayload }
    }).catch((err) => {
      console.warn('[Contact Email Queue]:', err.message);
      return null;
    });

    res.status(201).json({
      success: true,
      data: contactPayload,
      emailNotifications: {
        queued: Boolean(queued),
        delivered: queued?.status === 'COMPLETED'
      }
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/contact - Get all contacts (Admin Only, paginated)
router.get('/', protectAdmin, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100, maxLimit: 250 });
    const [total, contacts] = await Promise.all([
      prisma.contact.count(),
      prisma.contact.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);
    res.status(200).json({
      success: true,
      count: contacts.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: withIds(contacts)
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/contact/:id - Update contact status (Admin Only)
router.patch('/:id', protectAdmin, async (req, res, next) => {
  try {
    const { status } = req.body || {};
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        error: `Invalid status. Allowed: ${VALID_STATUSES.join(', ')}`
      });
    }

    const contact = await prisma.contact.update({
      where: { id: req.params.id },
      data: { status }
    });

    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_CONTACT_STATUS_UPDATED',
      entityType: 'Contact',
      entityId: contact.id,
      afterState: { status },
      ip: getClientIp(req)
    });

    res.status(200).json({ success: true, data: withId(contact) });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Contact not found' });
    }
    next(error);
  }
});

module.exports = router;
