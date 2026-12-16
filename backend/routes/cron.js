const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { processPendingNotificationJobs } = require('../services/notificationQueue');
const { fetchCashfreeOrder, isConfigured: isCashfreeConfigured } = require('../services/cashfree');

/**
 * Authenticate Vercel Cron requests via `Authorization: Bearer <CRON_SECRET>`.
 * Never allows unauthenticated execution when CRON_SECRET is missing in production.
 */
function requireCronAuth(req, res, next) {
  const expected = (process.env.CRON_SECRET || '').trim();
  if (!expected) {
    return res.status(503).json({
      success: false,
      error: 'CRON_SECRET is not configured on the backend.'
    });
  }

  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token || token.length !== expected.length) {
    return res.status(401).json({ success: false, error: 'Unauthorized cron request.' });
  }

  try {
    const valid = crypto.timingSafeEqual(Buffer.from(token, 'utf8'), Buffer.from(expected, 'utf8'));
    if (!valid) {
      return res.status(401).json({ success: false, error: 'Unauthorized cron request.' });
    }
  } catch (_) {
    return res.status(401).json({ success: false, error: 'Unauthorized cron request.' });
  }

  return next();
}

router.use(requireCronAuth);

/**
 * GET /api/cron/notifications
 * Drains pending/failed NotificationJobs (durable outbox) with lease locking & exponential backoff.
 */
router.get('/notifications', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const summary = await processPendingNotificationJobs({ limit });
    res.status(200).json({ success: true, ...summary });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/cron/reconcile
 * 1. Releases expired `pending_payment` SlotLocks so abandoned checkouts free up slots.
 * 2. Sweeps stale `PENDING`/`CREATED` PaymentOrders older than 15 minutes:
 *    - Checks Cashfree status first (catches dropped webhooks).
 *    - Marks truly abandoned orders as EXPIRED and releases associated unpaid bookings.
 */
router.get('/reconcile', async (req, res, next) => {
  try {
    const now = new Date();
    const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000);

    // 1. Release expired temporary slot holds
    const releasedLocks = await prisma.slotLock.updateMany({
      where: {
        status: 'pending_payment',
        expiresAt: { lt: now }
      },
      data: {
        status: 'released',
        releasedAt: now
      }
    });

    // 2. Sweep stale unpaid PaymentOrders
    const staleOrders = await prisma.paymentOrder.findMany({
      where: {
        status: { in: ['CREATED', 'PENDING'] },
        createdAt: { lt: fifteenMinAgo }
      },
      orderBy: { createdAt: 'asc' },
      take: 20
    });

    let expiredOrders = 0;
    let paidOrdersFlagged = 0;
    const cashfreeReady = isCashfreeConfigured();

    for (const order of staleOrders) {
      let gatewayStatus = null;
      if (cashfreeReady) {
        try {
          const cfOrder = await fetchCashfreeOrder(order.orderId);
          gatewayStatus = String(cfOrder?.order_status || '').toUpperCase();
        } catch (err) {
          console.warn(`[Cron Reconcile] Cashfree lookup skipped for ${order.orderId}:`, err.message);
        }
      }

      if (gatewayStatus === 'PAID') {
        // Payment actually succeeded on Cashfree despite dropped webhook; record audit alert
        paidOrdersFlagged += 1;
        await prisma.auditLog.create({
          data: {
            actorRole: 'system',
            action: 'RECONCILE_PAID_WEBHOOK_MISSED',
            entityType: 'PaymentOrder',
            entityId: order.id,
            metadata: { orderId: order.orderId, gatewayStatus }
          }
        }).catch(() => {});
        continue;
      }

      if (!gatewayStatus || ['EXPIRED', 'TERMINATED', 'ACTIVE'].includes(gatewayStatus)) {
        // Expire abandoned orders older than 30 minutes (or immediately if Cashfree already expired)
        const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000);
        if (gatewayStatus === 'EXPIRED' || gatewayStatus === 'TERMINATED' || order.createdAt < thirtyMinAgo) {
          await prisma.paymentOrder.update({
            where: { id: order.id },
            data: { status: 'EXPIRED' }
          });
          if (order.bookingId) {
            await prisma.booking.updateMany({
              where: {
                id: order.bookingId,
                status: 'pending',
                paymentStatus: 'pending'
              },
              data: {
                status: 'cancelled',
                paymentStatus: 'failed'
              }
            });
          }
          expiredOrders += 1;
        }
      }
    }

    res.status(200).json({
      success: true,
      releasedSlotLocks: releasedLocks.count,
      scannedStaleOrders: staleOrders.length,
      expiredOrders,
      paidOrdersFlagged
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
