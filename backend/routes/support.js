const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { withId, withIds } = require('../utils/prismaCompat');
const { enqueueAndTryDeliver } = require('../services/notificationQueue');
const { protectAdmin } = require('../middleware/auth');
const { publicFormLimiter, honeypotMiddleware, getClientIp } = require('../middleware/security');
const { verifyCaptcha } = require('../middleware/captcha');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { isSafeUrlOrRelativePath, parsePagination } = require('../utils/validators');

const VALID_CATEGORIES = ['bug_report', 'payment_issue', 'booking_issue', 'account_issue', 'feature_request', 'other'];
const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const VALID_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];

// POST /api/support - Submit a website issue / support ticket (Public, Rate-Limited, Protected by reCAPTCHA & Honeypot)
router.post('/', publicFormLimiter, honeypotMiddleware(), verifyCaptcha, async (req, res, next) => {
  try {
    const {
      name,
      email,
      phone,
      category,
      pageUrl,
      subject,
      description,
      deviceInfo,
      priority
    } = req.body || {};

    if (!name || !email || !subject || !description) {
      return res.status(400).json({
        success: false,
        error: 'Name, email, subject, and description are required.'
      });
    }

    const cleanEmail = String(email).trim().toLowerCase().slice(0, 120);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Please provide a valid email address.' });
    }

    const cleanPageUrl = pageUrl ? String(pageUrl).trim().slice(0, 500) : '';
    if (cleanPageUrl && !isSafeUrlOrRelativePath(cleanPageUrl)) {
      return res.status(400).json({
        success: false,
        error: 'pageUrl must be a valid http(s) URL or relative path.'
      });
    }

    const ticket = await prisma.supportTicket.create({
      data: {
        name: String(name).trim().slice(0, 120),
        email: cleanEmail,
        phone: phone ? String(phone).trim().slice(0, 30) : '',
        category: VALID_CATEGORIES.includes(category) ? category : 'bug_report',
        pageUrl: cleanPageUrl,
        subject: String(subject).trim().slice(0, 200),
        description: String(description).trim().slice(0, 3000),
        deviceInfo: deviceInfo ? String(deviceInfo).trim().slice(0, 500) : '',
        priority: VALID_PRIORITIES.includes(priority) ? priority : 'medium',
        status: 'open'
      }
    });

    const ticketPayload = withId(ticket);
    const queued = await enqueueAndTryDeliver({
      idempotencyKey: `support:${ticket.id}`,
      jobType: 'SUPPORT_TICKET',
      recipient: ticket.email,
      payload: { ticket: ticketPayload }
    }).catch((err) => {
      console.warn('[Support Email Queue]:', err.message);
      return null;
    });

    res.status(201).json({
      success: true,
      data: ticketPayload,
      emailNotifications: {
        queued: Boolean(queued),
        delivered: queued?.status === 'COMPLETED'
      }
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/support - Get all support tickets (Admin Only, paginated)
router.get('/', protectAdmin, async (req, res, next) => {
  try {
    const { status, category } = req.query;
    const where = {};
    if (status && status !== 'all') where.status = String(status);
    if (category && category !== 'all') where.category = String(category);

    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100, maxLimit: 250 });
    const [total, tickets] = await Promise.all([
      prisma.supportTicket.count({ where }),
      prisma.supportTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);
    res.status(200).json({
      success: true,
      count: tickets.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: withIds(tickets)
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/support/:id - Get single support ticket (Admin Only)
router.get('/:id', protectAdmin, async (req, res, next) => {
  try {
    const ticket = await prisma.supportTicket.findUnique({ where: { id: req.params.id } });
    if (!ticket) {
      return res.status(404).json({ success: false, error: 'Support ticket not found' });
    }
    res.status(200).json({ success: true, data: withId(ticket) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/support/:id - Update ticket status, priority, or admin notes (Admin Only)
router.patch('/:id', protectAdmin, async (req, res, next) => {
  try {
    const { status, priority, adminNotes } = req.body || {};
    const data = {};
    if (status !== undefined) {
      if (!VALID_STATUSES.includes(status)) {
        return res.status(400).json({ success: false, error: `Invalid status. Allowed: ${VALID_STATUSES.join(', ')}` });
      }
      data.status = status;
    }
    if (priority !== undefined) {
      if (!VALID_PRIORITIES.includes(priority)) {
        return res.status(400).json({ success: false, error: `Invalid priority. Allowed: ${VALID_PRIORITIES.join(', ')}` });
      }
      data.priority = priority;
    }
    if (adminNotes !== undefined) {
      data.adminNotes = String(adminNotes).slice(0, 5000);
    }

    const ticket = await prisma.supportTicket.update({
      where: { id: req.params.id },
      data
    });

    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_SUPPORT_TICKET_UPDATED',
      entityType: 'SupportTicket',
      entityId: ticket.id,
      afterState: data,
      ip: getClientIp(req)
    });

    res.status(200).json({ success: true, data: withId(ticket) });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Support ticket not found' });
    }
    next(error);
  }
});

// DELETE /api/support/:id - Delete support ticket (Admin Only)
router.delete('/:id', protectAdmin, async (req, res, next) => {
  try {
    await prisma.supportTicket.delete({ where: { id: req.params.id } });
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_SUPPORT_TICKET_DELETED',
      entityType: 'SupportTicket',
      entityId: req.params.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Support ticket not found' });
    }
    next(error);
  }
});

module.exports = router;
