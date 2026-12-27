const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { processPendingNotificationJobs } = require('../services/notificationQueue');
const { fetchCashfreeOrder, isConfigured: isCashfreeConfigured } = require('../services/cashfree');
const { reconcileOrderPayment } = require('./payment');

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
 * 1. Deletes expired `pending_payment` and legacy `released` SlotLocks (prevents permanent P2002 poisoning).
 * 2. Sweeps stale `PENDING`/`CREATED` PaymentOrders older than 15 minutes:
 *    - Joins latest `PaymentTransaction.cashfreeOrderId`.
 *    - Reconciles missed `PAID` webhooks via `reconcileOrderPayment`.
 *    - Guards `EXPIRED` updates with `status: { in: ['CREATED', 'PENDING'] }` and cleans up linked records.
 * 3. Sweeps expired active `UserSubscription` rows.
 */
router.get('/reconcile', async (req, res, next) => {
  try {
    const now = new Date();
    const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000);
    const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000);

    // 1. Delete expired temporary slot holds & legacy released rows (prevents permanent P2002 collisions)
    const deletedLocks = await prisma.slotLock.deleteMany({
      where: {
        OR: [
          { status: 'pending_payment', expiresAt: { lt: now } },
          { status: 'released' }
        ]
      }
    });

    // 2. Sweep stale unpaid PaymentOrders with their latest Cashfree transaction
    const staleOrders = await prisma.paymentOrder.findMany({
      where: {
        status: { in: ['CREATED', 'PENDING'] },
        createdAt: { lt: fifteenMinAgo }
      },
      include: {
        transactions: {
          orderBy: { createdAt: 'desc' },
          take: 1
        }
      },
      orderBy: { createdAt: 'asc' },
      take: 25
    });

    let expiredOrders = 0;
    let paidOrdersReconciled = 0;
    const cashfreeReady = isCashfreeConfigured();

    for (const order of staleOrders) {
      const latestTx = order.transactions?.[0] || null;
      const cashfreeOrderId = latestTx?.cashfreeOrderId || null;

      let gatewayStatus = null;
      if (cashfreeReady && cashfreeOrderId) {
        try {
          const cfOrder = await fetchCashfreeOrder(cashfreeOrderId);
          gatewayStatus = String(cfOrder?.order_status || '').toUpperCase();
        } catch (err) {
          console.warn(`[Cron Reconcile] Cashfree lookup skipped for ${cashfreeOrderId}:`, err.message);
        }
      }

      if (gatewayStatus === 'PAID' && cashfreeOrderId) {
        try {
          await reconcileOrderPayment(cashfreeOrderId, 'cron_reconcile');
          paidOrdersReconciled += 1;
          await prisma.auditLog
            .create({
              data: {
                actorRole: 'system',
                action: 'RECONCILE_PAID_WEBHOOK_MISSED',
                entityType: 'PaymentOrder',
                entityId: order.id,
                metadata: { cashfreeOrderId, gatewayStatus }
              }
            })
            .catch(() => {});
        } catch (reconErr) {
          console.error(`[Cron Reconcile] Failed reconciling PAID order ${cashfreeOrderId}:`, reconErr.message);
        }
        continue;
      }

      if (!gatewayStatus || ['EXPIRED', 'TERMINATED', 'ACTIVE'].includes(gatewayStatus)) {
        if (gatewayStatus === 'EXPIRED' || gatewayStatus === 'TERMINATED' || order.createdAt < thirtyMinAgo) {
          const expiredRes = await prisma.paymentOrder.updateMany({
            where: {
              id: order.id,
              status: { in: ['CREATED', 'PENDING'] }
            },
            data: { status: 'EXPIRED' }
          });

          if (expiredRes.count > 0) {
            await prisma.paymentTransaction.updateMany({
              where: {
                paymentOrderId: order.id,
                status: { in: ['INITIATED', 'PENDING'] }
              },
              data: { status: 'EXPIRED', processedAt: now }
            });

            await prisma.paymentOrderEvent
              .create({
                data: {
                  paymentOrderId: order.id,
                  fromStatus: order.status,
                  toStatus: 'EXPIRED',
                  actor: 'cron_reconcile',
                  reason: `Abandoned order expired (gateway=${gatewayStatus || 'unknown'})`
                }
              })
              .catch(() => null);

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
              await prisma.slotLock.deleteMany({ where: { bookingId: order.bookingId } }).catch(() => null);
            }

            if (order.userSubscriptionId) {
              await prisma.userSubscription.updateMany({
                where: {
                  id: order.userSubscriptionId,
                  status: 'pending_payment'
                },
                data: { status: 'cancelled' }
              });
              await prisma.slotLock.deleteMany({ where: { userSubscriptionId: order.userSubscriptionId } }).catch(() => null);
            }

            expiredOrders += 1;
          }
        }
      }
    }

    // 3. Sweep expired active UserSubscriptions
    const expiredSubs = await prisma.userSubscription.updateMany({
      where: {
        status: 'active',
        expiresAt: { lt: now }
      },
      data: { status: 'expired' }
    });

    res.status(200).json({
      success: true,
      deletedSlotLocks: deletedLocks.count,
      scannedStaleOrders: staleOrders.length,
      expiredOrders,
      paidOrdersReconciled,
      expiredSubscriptions: expiredSubs.count
    });
  } catch (error) {
    next(error);
  }
});

router.requireCronAuth = requireCronAuth;

module.exports = router;
