const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { Prisma } = require('@prisma/client');
const { prisma, toApiResponse } = require('../config/prisma');
const { protectUser, protectAdmin } = require('../middleware/auth');
const { getClientIp, publicFormLimiter, createRateLimiter } = require('../middleware/security');
const { getAuthoritativeMentorProfile, invalidateMentorCache } = require('../services/mentorService');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { runDisasterRecoveryBackup } = require('../scripts/drBackupWorker');
const { createRefund } = require('../services/cashfree');
const {
  parsePagination,
  parseStrictInt,
  parseStrictNumber,
  parseValidDate
} = require('../utils/validators');

const messagingLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyPrefix: 'messages',
  message: 'Too many messages sent. Please wait a few minutes before sending more.'
});

const backupLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 3,
  keyPrefix: 'admin_backup',
  message: 'Too many manual backup runs requested. Please wait before triggering another backup.'
});

function requireSuperAdmin(req, res) {
  if (!req.admin || req.admin.role !== 'superadmin') {
    res.status(403).json({
      success: false,
      error: 'Forbidden: Only superadmin accounts can perform this operation.'
    });
    return false;
  }
  return true;
}

// ============================================================================
// 1. SESSION REVIEWS (Public approved + Mentee submission + Admin moderation)
// ============================================================================

router.get('/reviews', async (req, res, next) => {
  try {
    const reviews = await prisma.review.findMany({
      where: { isApproved: true, isPublic: true },
      orderBy: { createdAt: 'desc' },
      take: 24,
      include: {
        student: { select: { name: true, city: true, userType: true } },
        mentorProfile: { select: { displayName: true, slug: true } }
      }
    });
    res.status(200).json({ success: true, data: toApiResponse(reviews) });
  } catch (err) {
    next(err);
  }
});

router.get('/reviews/mine', protectUser, async (req, res, next) => {
  try {
    const reviews = await prisma.review.findMany({
      where: { studentId: req.user.id },
      orderBy: { createdAt: 'desc' }
    });
    res.status(200).json({ success: true, data: toApiResponse(reviews) });
  } catch (err) {
    next(err);
  }
});

router.post('/reviews', publicFormLimiter, protectUser, async (req, res, next) => {
  try {
    const mentor = await getAuthoritativeMentorProfile();
    const { bookingId, rating, comment, isPublic = true } = req.body || {};

    const numericRating = parseStrictInt(rating, { min: 1, max: 5 });
    if (numericRating === null) {
      return res.status(400).json({ success: false, error: 'Rating must be an integer between 1 and 5.' });
    }

    let pgBooking = null;
    if (bookingId !== undefined && bookingId !== null && String(bookingId).trim() !== '') {
      pgBooking = await prisma.booking.findFirst({
        where: { id: String(bookingId).trim(), studentId: req.user.id }
      });
      if (!pgBooking) {
        return res.status(404).json({ success: false, error: 'Booking not found for your account.' });
      }
    } else {
      pgBooking = await prisma.booking.findFirst({
        where: { studentId: req.user.id, status: 'completed' },
        orderBy: { createdAt: 'desc' }
      });
    }

    if (!pgBooking || pgBooking.status !== 'completed') {
      return res.status(403).json({
        success: false,
        error: 'A completed mentoring session is required before submitting a review.'
      });
    }

    const cleanComment = comment ? String(comment).trim().slice(0, 1500) : '';
    const review = await prisma.review.upsert({
      where: { bookingId: pgBooking.id },
      update: {
        rating: numericRating,
        comment: cleanComment,
        isPublic: Boolean(isPublic),
        isApproved: false // Re-queue for admin moderation on edit
      },
      create: {
        bookingId: pgBooking.id,
        studentId: req.user.id,
        mentorProfileId: pgBooking.mentorProfileId || mentor.id,
        rating: numericRating,
        comment: cleanComment,
        isPublic: Boolean(isPublic),
        isApproved: false
      }
    });

    await recordAuditLog({
      actorId: req.user.id,
      actorRole: 'user',
      action: 'SESSION_REVIEW_SUBMITTED',
      entityType: 'Review',
      entityId: review.id,
      ip: getClientIp(req),
      userAgent: req.headers['user-agent']
    });

    res.status(201).json({
      success: true,
      message: 'Thank you! Your review has been submitted for mentor review.',
      data: toApiResponse(review)
    });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/reviews', protectAdmin, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
    const [total, reviews] = await Promise.all([
      prisma.review.count(),
      prisma.review.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          student: { select: { name: true, email: true } },
          mentorProfile: { select: { displayName: true } }
        }
      })
    ]);
    res.status(200).json({
      success: true,
      count: reviews.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: toApiResponse(reviews)
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/reviews/:id', protectAdmin, async (req, res, next) => {
  try {
    const { isApproved, isPublic } = req.body || {};
    const updated = await prisma.review.update({
      where: { id: req.params.id },
      data: {
        ...(isApproved !== undefined ? { isApproved: Boolean(isApproved) } : {}),
        ...(isPublic !== undefined ? { isPublic: Boolean(isPublic) } : {})
      }
    });

    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_REVIEW_MODERATED',
      entityType: 'Review',
      entityId: updated.id,
      afterState: { isApproved: updated.isApproved, isPublic: updated.isPublic },
      ip: getClientIp(req)
    });

    res.status(200).json({ success: true, data: toApiResponse(updated) });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 2. IN-APP MESSAGING (Student <-> Mentor Conversation Threads)
// ============================================================================

function serializeMessage(msg, studentId) {
  const formatted = toApiResponse(msg);
  if (!formatted) return formatted;
  return {
    ...formatted,
    senderRole: String(msg.senderId) === String(studentId) ? 'student' : 'mentor'
  };
}

function serializeThread(thread) {
  const formatted = toApiResponse(thread);
  if (!formatted) return formatted;
  if (Array.isArray(thread.messages)) {
    formatted.messages = thread.messages.map((m) => serializeMessage(m, thread.studentId));
  }
  return formatted;
}

router.get('/messages/threads', protectUser, async (req, res, next) => {
  try {
    const threads = await prisma.conversationThread.findMany({
      where: { studentId: req.user.id },
      orderBy: { lastMessageAt: 'desc' },
      include: {
        mentorProfile: { select: { displayName: true, headline: true } },
        messages: { orderBy: { createdAt: 'asc' } }
      }
    });
    res.status(200).json({ success: true, data: threads.map(serializeThread) });
  } catch (err) {
    next(err);
  }
});

router.post('/messages/threads', messagingLimiter, protectUser, async (req, res, next) => {
  try {
    const mentor = await getAuthoritativeMentorProfile();
    const { subject, message } = req.body || {};

    const cleanSubject = String(subject || 'Mentoring Question for Deepak Sir').trim().slice(0, 140);
    const cleanBody = String(message || '').trim().slice(0, 2000);
    if (!cleanBody) {
      return res.status(400).json({ success: false, error: 'Please enter a message.' });
    }

    let thread = await prisma.conversationThread.findFirst({
      where: { studentId: req.user.id, mentorProfileId: mentor.id, bookingId: null }
    });

    if (!thread) {
      thread = await prisma.conversationThread.create({
        data: {
          studentId: req.user.id,
          mentorProfileId: mentor.id,
          subject: cleanSubject,
          lastMessageAt: new Date()
        }
      });
    }

    const msg = await prisma.conversationMessage.create({
      data: {
        threadId: thread.id,
        senderId: req.user.id,
        body: cleanBody
      }
    });

    await prisma.conversationThread.update({
      where: { id: thread.id },
      data: { lastMessageAt: new Date() }
    });

    const fullThread = await prisma.conversationThread.findUnique({
      where: { id: thread.id },
      include: {
        mentorProfile: { select: { displayName: true, headline: true } },
        messages: { orderBy: { createdAt: 'asc' } }
      }
    });

    res.status(201).json({
      success: true,
      data: serializeThread(fullThread),
      latestMessage: serializeMessage(msg, req.user.id)
    });
  } catch (err) {
    next(err);
  }
});

router.post('/messages/threads/:threadId/messages', messagingLimiter, protectUser, async (req, res, next) => {
  try {
    const cleanBody = String(req.body?.body || req.body?.message || '').trim().slice(0, 2000);
    if (!cleanBody) {
      return res.status(400).json({ success: false, error: 'Message body cannot be empty.' });
    }

    const thread = await prisma.conversationThread.findFirst({
      where: { id: req.params.threadId, studentId: req.user.id }
    });
    if (!thread) {
      return res.status(404).json({ success: false, error: 'Conversation thread not found.' });
    }

    const msg = await prisma.conversationMessage.create({
      data: {
        threadId: thread.id,
        senderId: req.user.id,
        body: cleanBody
      }
    });

    await prisma.conversationThread.update({
      where: { id: thread.id },
      data: { lastMessageAt: new Date() }
    });

    res.status(201).json({ success: true, data: serializeMessage(msg, thread.studentId) });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/threads', protectAdmin, async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
    const [total, threads] = await Promise.all([
      prisma.conversationThread.count(),
      prisma.conversationThread.findMany({
        orderBy: { lastMessageAt: 'desc' },
        skip,
        take: limit,
        include: {
          student: { select: { id: true, name: true, email: true, city: true } },
          messages: { orderBy: { createdAt: 'asc' } }
        }
      })
    ]);
    res.status(200).json({
      success: true,
      count: threads.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: threads.map(serializeThread)
    });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/threads/:threadId/messages', protectAdmin, async (req, res, next) => {
  try {
    const mentor = await getAuthoritativeMentorProfile();
    const cleanBody = String(req.body?.body || req.body?.message || '').trim().slice(0, 2000);
    if (!cleanBody) {
      return res.status(400).json({ success: false, error: 'Reply cannot be empty.' });
    }

    const thread = await prisma.conversationThread.findUnique({
      where: { id: req.params.threadId }
    });
    if (!thread) {
      return res.status(404).json({ success: false, error: 'Conversation thread not found.' });
    }

    const msg = await prisma.$transaction(async (tx) => {
      const createdMsg = await tx.conversationMessage.create({
        data: {
          threadId: thread.id,
          senderId: mentor.userId,
          body: cleanBody
        }
      });

      await tx.conversationThread.update({
        where: { id: thread.id },
        data: { lastMessageAt: new Date() }
      });

      await tx.notification.create({
        data: {
          userId: thread.studentId,
          category: 'system',
          title: 'New reply from Deepak Sir',
          body: cleanBody.slice(0, 140),
          actionUrl: '/dashboard?tab=messages'
        }
      });

      return createdMsg;
    });

    res.status(201).json({ success: true, data: serializeMessage(msg, thread.studentId) });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 3. IN-APP NOTIFICATIONS
// ============================================================================

router.get('/notifications', protectUser, async (req, res, next) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      take: 30
    });
    const unreadCount = notifications.filter((n) => !n.readAt).length;
    const serialized = toApiResponse(notifications).map((n) => ({
      ...n,
      isRead: Boolean(n.readAt)
    }));
    res.status(200).json({ success: true, unreadCount, data: serialized });
  } catch (err) {
    next(err);
  }
});

router.patch('/notifications/:id/read', protectUser, async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { id: req.params.id, userId: req.user.id, readAt: null },
      data: { readAt: new Date() }
    });
    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/read-all', protectUser, async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { userId: req.user.id, readAt: null },
      data: { readAt: new Date() }
    });
    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 4. MENTOR AVAILABILITY & TIME-OFF
// ============================================================================

router.get('/mentor/availability', async (req, res, next) => {
  try {
    const mentor = await getAuthoritativeMentorProfile();
    const [availabilities, timeOffs] = await Promise.all([
      prisma.mentorAvailability.findMany({
        where: { mentorProfileId: mentor.id },
        orderBy: { dayOfWeek: 'asc' }
      }),
      prisma.mentorTimeOff.findMany({
        where: { mentorProfileId: mentor.id, endAt: { gte: new Date() } },
        orderBy: { startAt: 'asc' }
      })
    ]);
    res.status(200).json({
      success: true,
      mentor: {
        id: mentor.id,
        displayName: mentor.displayName,
        timezone: mentor.timezone,
        isAcceptingBookings: mentor.isAcceptingBookings,
        standardSlots: mentor.standardSlots
      },
      availabilities: toApiResponse(availabilities),
      timeOffs: toApiResponse(timeOffs)
    });
  } catch (err) {
    next(err);
  }
});

router.put('/admin/mentor/availability', protectAdmin, async (req, res, next) => {
  try {
    const mentor = await getAuthoritativeMentorProfile();
    const { dayOfWeek, isActive, startTime, endTime, slotLabels, isAcceptingBookings } = req.body || {};

    if (isAcceptingBookings !== undefined) {
      await prisma.mentorProfile.update({
        where: { id: mentor.id },
        data: { isAcceptingBookings: Boolean(isAcceptingBookings) }
      });
    }

    if (dayOfWeek !== undefined) {
      const parsedDay = parseStrictInt(dayOfWeek, { min: 0, max: 6 });
      if (parsedDay === null) {
        return res.status(400).json({ success: false, error: 'dayOfWeek must be an integer between 0 (Sunday) and 6 (Saturday).' });
      }

      const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (startTime !== undefined && !timeRe.test(String(startTime))) {
        return res.status(400).json({ success: false, error: 'startTime must be in HH:MM (24-hour) format.' });
      }
      if (endTime !== undefined && !timeRe.test(String(endTime))) {
        return res.status(400).json({ success: false, error: 'endTime must be in HH:MM (24-hour) format.' });
      }

      const existing = await prisma.mentorAvailability.findFirst({
        where: { mentorProfileId: mentor.id, dayOfWeek: parsedDay }
      });

      if (existing) {
        await prisma.mentorAvailability.update({
          where: { id: existing.id },
          data: {
            ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
            ...(startTime ? { startTime: String(startTime) } : {}),
            ...(endTime ? { endTime: String(endTime) } : {}),
            ...(Array.isArray(slotLabels) ? { slotLabels: slotLabels.map((s) => String(s).trim()).filter(Boolean) } : {})
          }
        });
      } else {
        await prisma.mentorAvailability.create({
          data: {
            mentorProfileId: mentor.id,
            dayOfWeek: parsedDay,
            startTime: startTime ? String(startTime) : '10:00',
            endTime: endTime ? String(endTime) : '20:00',
            isActive: isActive !== undefined ? Boolean(isActive) : true,
            slotLabels: Array.isArray(slotLabels)
              ? slotLabels.map((s) => String(s).trim()).filter(Boolean)
              : mentor.standardSlots || []
          }
        });
      }
    }

    await invalidateMentorCache(mentor.id, mentor.slug);
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'MENTOR_AVAILABILITY_UPDATED',
      entityType: 'MentorProfile',
      entityId: mentor.id,
      afterState: { dayOfWeek, isActive, isAcceptingBookings },
      ip: getClientIp(req)
    });

    res.status(200).json({ success: true, message: 'Mentor availability updated.' });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/mentor/time-off', protectAdmin, async (req, res, next) => {
  try {
    const mentor = await getAuthoritativeMentorProfile();
    const { startAt, endAt, reason, isFullDay } = req.body || {};

    const parsedStart = parseValidDate(startAt);
    const parsedEnd = parseValidDate(endAt);
    if (!parsedStart || !parsedEnd) {
      return res.status(400).json({ success: false, error: 'Valid startAt and endAt timestamps are required.' });
    }
    if (parsedEnd <= parsedStart) {
      return res.status(400).json({ success: false, error: 'endAt must be strictly after startAt.' });
    }

    const timeOff = await prisma.mentorTimeOff.create({
      data: {
        mentorProfileId: mentor.id,
        startAt: parsedStart,
        endAt: parsedEnd,
        isFullDay: isFullDay !== undefined ? Boolean(isFullDay) : true,
        reason: reason ? String(reason).slice(0, 200) : 'Mentor unavailable',
        createdByAdmin: req.admin.id
      }
    });

    await invalidateMentorCache(mentor.id, mentor.slug);
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'MENTOR_TIME_OFF_ADDED',
      entityType: 'MentorTimeOff',
      entityId: timeOff.id,
      ip: getClientIp(req)
    });

    res.status(201).json({ success: true, data: toApiResponse(timeOff) });
  } catch (err) {
    next(err);
  }
});

router.delete('/admin/mentor/time-off/:id', protectAdmin, async (req, res, next) => {
  try {
    const mentor = await getAuthoritativeMentorProfile();
    const deleted = await prisma.mentorTimeOff.delete({ where: { id: req.params.id } });
    await invalidateMentorCache(mentor.id, mentor.slug);
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'MENTOR_TIME_OFF_DELETED',
      entityType: 'MentorTimeOff',
      entityId: deleted.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// 5. ADMIN OPERATIONS: DR BACKUPS, AUDIT LOGS & REFUNDS
// ============================================================================

router.get('/admin/system-status', protectAdmin, async (req, res, next) => {
  try {
    const [backupRuns, auditLogs, refunds, paymentOrders] = await Promise.all([
      prisma.backupRun.findMany({ orderBy: { createdAt: 'desc' }, take: 15 }),
      prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 40 }),
      prisma.refund.findMany({
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: {
          paymentOrder: { select: { id: true, customerEmail: true, purpose: true, expectedAmount: true } }
        }
      }),
      prisma.paymentOrder.findMany({
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: {
          events: { orderBy: { createdAt: 'asc' } },
          transactions: { orderBy: { attemptNumber: 'asc' } }
        }
      })
    ]);

    res.status(200).json({
      success: true,
      backupRuns: toApiResponse(backupRuns),
      auditLogs: toApiResponse(auditLogs),
      refunds: toApiResponse(refunds),
      paymentOrders: toApiResponse(paymentOrders)
    });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/backups/run', protectAdmin, backupLimiter, async (req, res, next) => {
  try {
    if (!requireSuperAdmin(req, res)) return;

    const verifiedRun = await runDisasterRecoveryBackup();

    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'MANUAL_DR_BACKUP_TRIGGERED',
      entityType: 'BackupRun',
      entityId: verifiedRun.id,
      ip: getClientIp(req),
      metadata: { backupKey: verifiedRun.backupKey, sha256: verifiedRun.sha256Checksum }
    });

    res.status(201).json({
      success: true,
      message: 'Encrypted AES-256-GCM backup completed and restore-verified.',
      data: toApiResponse(verifiedRun)
    });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/refunds', protectAdmin, async (req, res, next) => {
  try {
    if (!requireSuperAdmin(req, res)) return;

    const { paymentOrderId, amount, reason, idempotencyKey } = req.body || {};
    const numericAmount = parseStrictNumber(amount, { min: 0.01 });

    if (!paymentOrderId || numericAmount === null || !reason || !String(reason).trim()) {
      return res.status(400).json({
        success: false,
        error: 'paymentOrderId, a positive numeric amount, and reason are required.'
      });
    }

    const cleanReason = String(reason).trim().slice(0, 300);
    const idemKey = String(idempotencyKey || `refund_${paymentOrderId}_${crypto.randomUUID().slice(0, 12)}`).slice(0, 80);

    // Idempotent replay check before calling external gateway
    const existingRefund = await prisma.refund.findUnique({ where: { idempotencyKey: idemKey } });
    if (existingRefund) {
      return res.status(200).json({ success: true, idempotentReplay: true, data: toApiResponse(existingRefund) });
    }

    const orderSnapshot = await prisma.paymentOrder.findUnique({
      where: { id: String(paymentOrderId) },
      include: { transactions: { where: { status: 'SUCCESS' }, orderBy: { attemptNumber: 'desc' }, take: 1 } }
    });

    if (!orderSnapshot || !orderSnapshot.transactions.length) {
      return res.status(404).json({
        success: false,
        error: 'No successful payment transaction found for this PaymentOrder.'
      });
    }

    const remainingRefundable = Number((Number(orderSnapshot.paidAmount) - Number(orderSnapshot.refundedAmount)).toFixed(2));
    if (numericAmount > remainingRefundable + 0.001) {
      return res.status(400).json({
        success: false,
        error: `Refund amount (₹${numericAmount}) exceeds remaining refundable balance (₹${Math.max(0, remainingRefundable)}).`
      });
    }

    const successTx = orderSnapshot.transactions[0];
    if (!successTx.cashfreeOrderId) {
      return res.status(400).json({
        success: false,
        error: 'Cannot issue gateway refund: missing Cashfree order reference on transaction.'
      });
    }

    // Call Cashfree's real Refund API before mutating local ledger
    const gatewayRefund = await createRefund({
      orderId: successTx.cashfreeOrderId,
      refundAmount: numericAmount,
      refundId: idemKey,
      refundNote: cleanReason
    });

    const gatewayStatus = String(gatewayRefund?.refund_status || '').toUpperCase();
    const mappedRefundStatus =
      gatewayStatus === 'SUCCESS'
        ? 'PROCESSED'
        : gatewayStatus === 'CANCELLED'
          ? 'CANCELLED'
          : gatewayStatus === 'ONHOLD' || gatewayStatus === 'PENDING'
            ? 'PENDING'
            : 'PROCESSED';

    let result;
    try {
      result = await prisma.$transaction(
        async (tx) => {
          const replay = await tx.refund.findUnique({ where: { idempotencyKey: idemKey } });
          if (replay) return replay;

          const order = await tx.paymentOrder.findUnique({
            where: { id: orderSnapshot.id },
            include: { transactions: { where: { status: 'SUCCESS' }, orderBy: { attemptNumber: 'desc' }, take: 1 } }
          });
          const currentRemaining = Number((Number(order.paidAmount) - Number(order.refundedAmount)).toFixed(2));
          if (numericAmount > currentRemaining + 0.001) {
            const err = new Error('Refund amount exceeds remaining refundable balance.');
            err.statusCode = 409;
            throw err;
          }

          const refund = await tx.refund.create({
            data: {
              idempotencyKey: idemKey,
              paymentOrderId: order.id,
              paymentTransactionId: successTx.id,
              cashfreeRefundId: gatewayRefund?.cf_refund_id ? String(gatewayRefund.cf_refund_id) : null,
              amount: numericAmount.toFixed(2),
              reason: cleanReason,
              status: mappedRefundStatus,
              initiatedByAdminId: req.admin.id,
              processedAt: mappedRefundStatus === 'PROCESSED' ? new Date() : null
            }
          });

          const newRefundedTotal = Number((Number(order.refundedAmount) + numericAmount).toFixed(2));
          const isFullRefund = newRefundedTotal >= Number(order.paidAmount) - 0.001;
          const nextStatus = isFullRefund ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

          await tx.paymentOrder.update({
            where: { id: order.id },
            data: {
              refundedAmount: newRefundedTotal.toFixed(2),
              status: nextStatus
            }
          });

          await tx.paymentOrderEvent.create({
            data: {
              paymentOrderId: order.id,
              fromStatus: order.status,
              toStatus: nextStatus,
              actor: 'admin',
              reason: cleanReason,
              metadata: {
                refundId: refund.id,
                cashfreeRefundId: refund.cashfreeRefundId,
                amount: numericAmount
              }
            }
          });

          if (isFullRefund) {
            if (order.bookingId) {
              await tx.booking.updateMany({
                where: { id: order.bookingId },
                data: { paymentStatus: 'refunded' }
              });
            }

            if (order.userSubscriptionId) {
              const sub = await tx.userSubscription.findUnique({ where: { id: order.userSubscriptionId } });
              if (sub && sub.status !== 'cancelled') {
                const revokedCredits = sub.remainingCredits || 0;
                await tx.userSubscription.update({
                  where: { id: sub.id },
                  data: {
                    status: 'cancelled',
                    remainingCredits: 0
                  }
                });
                if (revokedCredits > 0) {
                  await tx.subscriptionCreditLedger.create({
                    data: {
                      userSubscriptionId: sub.id,
                      action: 'REFUNDED',
                      creditsDelta: -revokedCredits,
                      balanceAfter: 0,
                      note: `Credits revoked due to full refund (${refund.id}): ${cleanReason}`
                    }
                  });
                }
              }
            }
          }

          await recordAuditLog(
            {
              actorId: req.admin.id,
              actorRole: 'admin',
              action: 'ADMIN_REFUND_ISSUED',
              entityType: 'Refund',
              entityId: refund.id,
              ip: getClientIp(req),
              metadata: {
                paymentOrderId: order.id,
                amount: numericAmount,
                reason: cleanReason,
                cashfreeRefundId: refund.cashfreeRefundId
              }
            },
            { tx, strict: true }
          );

          return refund;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );
    } catch (ledgerErr) {
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'critical',
          event: 'REFUND_LEDGER_WRITE_FAILED_AFTER_GATEWAY',
          paymentOrderId: orderSnapshot.id,
          idempotencyKey: idemKey,
          cashfreeRefundId: gatewayRefund?.cf_refund_id ? String(gatewayRefund.cf_refund_id) : null,
          amount: numericAmount,
          error: ledgerErr.message
        })
      );
      throw ledgerErr;
    }

    res.status(201).json({ success: true, data: toApiResponse(result) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
