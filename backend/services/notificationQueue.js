const crypto = require('crypto');
const { prisma } = require('../config/prisma');
const {
  sendBookingConfirmationEmails,
  sendPaymentSuccessEmails,
  sendPaymentFailedEmail,
  sendContactEmails,
  sendInstitutionEnquiryEmails,
  sendSupportTicketEmails
} = require('./emailService');

const LEASE_DURATION_MS = 2 * 60 * 1000; // 2-minute worker lease

function withTimeout(promise, ms, label) {
  let timer;
  // Prevent unhandled rejection if the underlying promise rejects after timeout
  Promise.resolve(promise).catch(() => {});
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

function getBackoffMs(attemptNumber) {
  const schedule = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000];
  return schedule[Math.min(Math.max(attemptNumber - 1, 0), schedule.length - 1)];
}

/**
 * Verify that an email handler result actually delivered (throws on { sent: false } so jobs retry).
 */
function assertDeliverySucceeded(result, label) {
  if (!result || typeof result !== 'object') return result;
  if (result.sent === false) {
    throw new Error(result.error || `${label} returned sent=false (${result.status || 'failed'})`);
  }
  // Composite results like { userEmail, adminEmail } or { studentEmail, adminEmail }
  const subResults = Object.values(result).filter((v) => v && typeof v === 'object' && 'sent' in v);
  if (subResults.length > 0 && subResults.every((r) => r.sent === false)) {
    const firstErr = subResults.find((r) => r.error)?.error || 'All recipients failed delivery';
    throw new Error(`${label} failed: ${firstErr}`);
  }
  return result;
}

/**
 * Durably enqueue a notification job into PostgreSQL (Transactional Outbox).
 * Guarantees emails/notifications survive Vercel serverless function freeze/termination.
 */
async function enqueueNotificationJob({
  idempotencyKey,
  jobType,
  recipient,
  payload,
  maxAttempts = 3
}) {
  if (!idempotencyKey || !jobType || !recipient) return null;
  try {
    return await prisma.notificationJob.upsert({
      where: { idempotencyKey },
      update: {},
      create: {
        idempotencyKey,
        jobType,
        recipient: String(recipient).trim().toLowerCase(),
        payload: payload || {},
        status: 'PENDING',
        maxAttempts,
        nextRunAt: new Date()
      }
    });
  } catch (err) {
    console.warn('[NotificationQueue] Enqueue failed:', err.message);
    return null;
  }
}

async function executeJobHandler(job) {
  const payload = job.payload || {};
  let res;
  switch (job.jobType) {
    case 'BOOKING_CONFIRMED':
      res = await withTimeout(
        sendBookingConfirmationEmails(payload.booking, { stage: payload.stage || 'confirmed' }),
        6000,
        'sendBookingConfirmationEmails'
      );
      return assertDeliverySucceeded(res, 'BOOKING_CONFIRMED');
    case 'BOOKING_CREATED':
      res = await withTimeout(
        sendBookingConfirmationEmails(payload.booking, { stage: 'created' }),
        6000,
        'sendBookingConfirmationEmails'
      );
      return assertDeliverySucceeded(res, 'BOOKING_CREATED');
    case 'PAYMENT_SUCCESS':
      res = await withTimeout(
        sendPaymentSuccessEmails(payload),
        6000,
        'sendPaymentSuccessEmails'
      );
      return assertDeliverySucceeded(res, 'PAYMENT_SUCCESS');
    case 'PAYMENT_FAILED':
      res = await withTimeout(
        sendPaymentFailedEmail(payload),
        6000,
        'sendPaymentFailedEmail'
      );
      return assertDeliverySucceeded(res, 'PAYMENT_FAILED');
    case 'CONTACT_RECEIVED':
      res = await withTimeout(
        sendContactEmails(payload.contact || payload),
        6000,
        'sendContactEmails'
      );
      return assertDeliverySucceeded(res, 'CONTACT_RECEIVED');
    case 'INSTITUTION_ENQUIRY':
      res = await withTimeout(
        sendInstitutionEnquiryEmails(payload.enquiry || payload),
        6000,
        'sendInstitutionEnquiryEmails'
      );
      return assertDeliverySucceeded(res, 'INSTITUTION_ENQUIRY');
    case 'SUPPORT_TICKET':
      res = await withTimeout(
        sendSupportTicketEmails(payload.ticket || payload),
        6000,
        'sendSupportTicketEmails'
      );
      return assertDeliverySucceeded(res, 'SUPPORT_TICKET');
    default:
      throw new Error(`Unsupported NotificationJob type: ${job.jobType}`);
  }
}

/**
 * Best-effort fast path: enqueue durably first, acquire PROCESSING lease inline, then try to deliver immediately.
 * If immediate delivery succeeds, mark COMPLETED; if it times out or fails, Cron retries it.
 */
async function enqueueAndTryDeliver({
  idempotencyKey,
  jobType,
  recipient,
  payload,
  maxAttempts = 3,
  immediateTimeoutMs = 3500
}) {
  const job = await enqueueNotificationJob({
    idempotencyKey,
    jobType,
    recipient,
    payload,
    maxAttempts
  });
  if (!job || job.status === 'COMPLETED') {
    return { queued: Boolean(job), deliveredNow: job?.status === 'COMPLETED' };
  }

  const now = new Date();
  const workerId = `inline-${crypto.randomBytes(4).toString('hex')}`;
  const leaseResult = await prisma.notificationJob
    .updateMany({
      where: {
        id: job.id,
        OR: [
          { status: { in: ['PENDING', 'FAILED'] } },
          { status: 'PROCESSING', leaseExpiresAt: { lt: now } }
        ]
      },
      data: {
        status: 'PROCESSING',
        lockedByWorkerId: workerId,
        lockedAt: now,
        leaseExpiresAt: new Date(Date.now() + LEASE_DURATION_MS)
      }
    })
    .catch(() => ({ count: 0 }));

  if (leaseResult.count === 0) {
    return { queued: true, deliveredNow: false, alreadyProcessing: true };
  }

  try {
    await withTimeout(executeJobHandler(job), immediateTimeoutMs, `Immediate ${jobType}`);
    await prisma.notificationJob.update({
      where: { id: job.id },
      data: {
        status: 'COMPLETED',
        attempts: job.attempts + 1,
        completedAt: new Date(),
        lockedByWorkerId: null,
        leaseExpiresAt: null,
        lastError: null
      }
    });
    return { queued: true, deliveredNow: true };
  } catch (err) {
    const nextAttempt = job.attempts + 1;
    const isDead = nextAttempt >= job.maxAttempts;
    await prisma.notificationJob
      .update({
        where: { id: job.id },
        data: {
          status: isDead ? 'DEAD_LETTER' : 'FAILED',
          attempts: nextAttempt,
          lockedByWorkerId: null,
          leaseExpiresAt: null,
          lastError: String(err.message || err).slice(0, 500),
          nextRunAt: new Date(Date.now() + getBackoffMs(nextAttempt)),
          deadLetteredAt: isDead ? new Date() : null,
          deadLetterReason: isDead ? String(err.message || err).slice(0, 500) : null
        }
      })
      .catch(() => {});
    return { queued: true, deliveredNow: false, deferredToCron: true };
  }
}

/**
 * Drain due PENDING/FAILED NotificationJobs AND recover crashed PROCESSING jobs with expired leases.
 */
async function processPendingNotificationJobs({ limit = 15 } = {}) {
  const workerId = `cron-${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date();

  const dueJobs = await prisma.notificationJob.findMany({
    where: {
      OR: [
        {
          status: { in: ['PENDING', 'FAILED'] },
          nextRunAt: { lte: now },
          OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lt: now } }]
        },
        {
          status: 'PROCESSING',
          leaseExpiresAt: { lt: now }
        }
      ]
    },
    orderBy: { nextRunAt: 'asc' },
    take: limit
  });

  const summary = {
    workerId,
    scanned: dueJobs.length,
    completed: 0,
    retried: 0,
    deadLettered: 0
  };

  for (const job of dueJobs) {
    const leaseResult = await prisma.notificationJob.updateMany({
      where: {
        id: job.id,
        OR: [
          {
            status: { in: ['PENDING', 'FAILED'] },
            OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lt: now } }]
          },
          {
            status: 'PROCESSING',
            leaseExpiresAt: { lt: now }
          }
        ]
      },
      data: {
        status: 'PROCESSING',
        lockedByWorkerId: workerId,
        lockedAt: now,
        leaseExpiresAt: new Date(Date.now() + LEASE_DURATION_MS)
      }
    });
    if (leaseResult.count === 0) continue;

    try {
      await executeJobHandler(job);
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          attempts: job.attempts + 1,
          completedAt: new Date(),
          lockedByWorkerId: null,
          leaseExpiresAt: null,
          lastError: null
        }
      });
      summary.completed += 1;
    } catch (err) {
      const nextAttempt = job.attempts + 1;
      const isDead = nextAttempt >= job.maxAttempts;
      await prisma.notificationJob.update({
        where: { id: job.id },
        data: {
          status: isDead ? 'DEAD_LETTER' : 'FAILED',
          attempts: nextAttempt,
          lockedByWorkerId: null,
          leaseExpiresAt: null,
          lastError: String(err.message || err).slice(0, 500),
          nextRunAt: new Date(Date.now() + getBackoffMs(nextAttempt)),
          deadLetteredAt: isDead ? new Date() : null,
          deadLetterReason: isDead ? String(err.message || err).slice(0, 500) : null
        }
      });
      if (isDead) summary.deadLettered += 1;
      else summary.retried += 1;
    }
  }

  return summary;
}

module.exports = {
  enqueueNotificationJob,
  enqueueAndTryDeliver,
  processPendingNotificationJobs,
  assertDeliverySucceeded
};
