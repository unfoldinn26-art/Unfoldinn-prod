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

const VALID_STATUSES = ['new', 'contacted', 'in_progress', 'scheduled', 'closed', 'archived'];

// POST /api/institutions - Submit institutional enquiry (Public, Rate-Limited, Protected by reCAPTCHA & Honeypot)
router.post('/', publicFormLimiter, honeypotMiddleware(), verifyCaptcha, async (req, res, next) => {
  try {
    const {
      institutionName,
      institutionType,
      contactPerson,
      designation,
      email,
      phone,
      city,
      state,
      studentStrength,
      enquiryNature,
      interestedIn,
      preferredContact
    } = req.body || {};

    if (!institutionName || !contactPerson || !email || !phone || !enquiryNature) {
      return res.status(400).json({
        success: false,
        error: 'institutionName, contactPerson, email, phone, and enquiryNature are required.'
      });
    }

    const cleanEmail = String(email).trim().toLowerCase().slice(0, 120);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Please provide a valid email address.' });
    }

    const enquiry = await prisma.institutionalEnquiry.create({
      data: {
        institutionName: String(institutionName).trim().slice(0, 200),
        institutionType: ['school', 'college', 'university', 'other'].includes(institutionType)
          ? institutionType
          : 'college',
        contactPerson: String(contactPerson).trim().slice(0, 120),
        designation: designation ? String(designation).trim().slice(0, 120) : '',
        email: cleanEmail,
        phone: String(phone).trim().slice(0, 30),
        city: city ? String(city).trim().slice(0, 100) : '',
        state: state ? String(state).trim().slice(0, 100) : '',
        studentStrength: studentStrength ? String(studentStrength).trim().slice(0, 80) : '',
        enquiryNature: String(enquiryNature).trim().slice(0, 2000),
        interestedIn: Array.isArray(interestedIn) ? interestedIn.map((v) => String(v).trim().slice(0, 100)).filter(Boolean) : [],
        preferredContact: ['email', 'phone', 'whatsapp'].includes(preferredContact)
          ? preferredContact
          : 'email',
        status: 'new'
      }
    });

    const enquiryPayload = withId(enquiry);
    const queued = await enqueueAndTryDeliver({
      idempotencyKey: `institution:${enquiry.id}`,
      jobType: 'INSTITUTION_ENQUIRY',
      recipient: enquiry.email,
      payload: { enquiry: enquiryPayload }
    }).catch((err) => {
      console.warn('[Institution Enquiry Email Queue]:', err.message);
      return null;
    });

    res.status(201).json({
      success: true,
      data: enquiryPayload,
      emailNotifications: {
        queued: Boolean(queued),
        delivered: queued?.status === 'COMPLETED'
      }
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/institutions - Get all enquiries (Admin Only, paginated)
router.get('/', protectAdmin, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100, maxLimit: 250 });
    const [total, enquiries] = await Promise.all([
      prisma.institutionalEnquiry.count(),
      prisma.institutionalEnquiry.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);
    res.status(200).json({
      success: true,
      count: enquiries.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: withIds(enquiries)
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/institutions/:id - Update enquiry status (Admin Only)
router.patch('/:id', protectAdmin, async (req, res, next) => {
  try {
    const { status } = req.body || {};
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        error: `Invalid status. Allowed: ${VALID_STATUSES.join(', ')}`
      });
    }

    const enquiry = await prisma.institutionalEnquiry.update({
      where: { id: req.params.id },
      data: { status }
    });

    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_INSTITUTION_ENQUIRY_UPDATED',
      entityType: 'InstitutionalEnquiry',
      entityId: enquiry.id,
      afterState: { status },
      ip: getClientIp(req)
    });

    res.status(200).json({ success: true, data: withId(enquiry) });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Enquiry not found' });
    }
    next(error);
  }
});

module.exports = router;
