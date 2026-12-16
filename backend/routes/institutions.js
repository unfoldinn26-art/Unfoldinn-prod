const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { withId, withIds } = require('../utils/prismaCompat');
const { sendInstitutionEnquiryEmails } = require('../services/emailService');
const { protectAdmin } = require('../middleware/auth');
const { publicFormLimiter, honeypotMiddleware } = require('../middleware/security');
const { verifyCaptcha } = require('../middleware/captcha');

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
    } = req.body;

    if (!institutionName || !contactPerson || !email || !phone || !enquiryNature) {
      return res.status(400).json({
        success: false,
        error: 'institutionName, contactPerson, email, phone, and enquiryNature are required.'
      });
    }

    const enquiry = await prisma.institutionalEnquiry.create({
      data: {
        institutionName: String(institutionName).trim().slice(0, 200),
        institutionType: ['school', 'college', 'university', 'other'].includes(institutionType)
          ? institutionType
          : 'college',
        contactPerson: String(contactPerson).trim().slice(0, 120),
        designation: designation ? String(designation).trim().slice(0, 120) : '',
        email: String(email).trim().toLowerCase().slice(0, 120),
        phone: String(phone).trim().slice(0, 30),
        city: city ? String(city).trim().slice(0, 100) : '',
        state: state ? String(state).trim().slice(0, 100) : '',
        studentStrength: studentStrength ? String(studentStrength).trim().slice(0, 80) : '',
        enquiryNature: String(enquiryNature).trim().slice(0, 2000),
        interestedIn: Array.isArray(interestedIn) ? interestedIn.map(String) : [],
        preferredContact: ['email', 'phone', 'whatsapp'].includes(preferredContact)
          ? preferredContact
          : 'email',
        status: 'new'
      }
    });

    const emailNotifications = await sendInstitutionEnquiryEmails(withId(enquiry));

    res.status(201).json({
      success: true,
      data: withId(enquiry),
      emailNotifications: {
        userConfirmed: Boolean(emailNotifications.userEmail && emailNotifications.userEmail.sent),
        adminNotified: Boolean(emailNotifications.adminEmail && emailNotifications.adminEmail.sent)
      }
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/institutions - Get all enquiries (Admin Only)
router.get('/', protectAdmin, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 250);
    const enquiries = await prisma.institutionalEnquiry.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit
    });
    res.status(200).json({ success: true, count: enquiries.length, data: withIds(enquiries) });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/institutions/:id - Update enquiry status (Admin Only)
router.patch('/:id', protectAdmin, async (req, res, next) => {
  try {
    const { status } = req.body;
    const enquiry = await prisma.institutionalEnquiry.update({
      where: { id: req.params.id },
      data: { status }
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
