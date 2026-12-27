const { prisma } = require('../config/prisma');
const { withId, getDefaultMentorProfileId } = require('../utils/prismaCompat');
const {
  RedisKeys,
  acquireRedisSlotHold,
  releaseRedisSlotHold,
  delCache
} = require('../config/redis');
const { getDefaultMentorProfile } = require('./mentorService');

const PENDING_HOLD_MINUTES = 15;

const STANDARD_TIME_SLOTS = [
  '10:00 AM – 10:45 AM (Morning)',
  '11:00 AM – 11:45 AM (Late Morning)',
  '02:00 PM – 02:45 PM (Afternoon)',
  '03:30 PM – 04:15 PM (Late Afternoon)',
  '05:00 PM – 05:45 PM (Evening)',
  '06:15 PM – 07:00 PM (Evening)',
  '07:30 PM – 08:15 PM (Night)'
];

/**
 * Format any Date or YYYY-MM-DD string into YYYY-MM-DD in Asia/Kolkata (+05:30)
 */
function toIstDatePart(dateInput) {
  if (!dateInput) return null;
  const raw = String(dateInput).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }
  const parsed = new Date(dateInput);
  if (isNaN(parsed.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(parsed);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return y && m && d ? `${y}-${m}-${d}` : null;
}

/**
 * Parse preferredTime string into { hours, minutes } in 24-hour IST
 */
function parseTimeSlotHoursMinutes(preferredTime) {
  const rawSlot = String(preferredTime || '').trim();
  if (!rawSlot) return null;

  // 1. First match explicit time with AM/PM or 24h HH:MM at the start of the slot label
  // e.g. "10:00 AM – 10:45 AM", "03:30 PM – 04:15 PM", "Morning (10:00 AM – 12:00 PM)"
  const explicitMatch = rawSlot.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (explicitMatch) {
    let h = Number(explicitMatch[1]);
    const m = Number(explicitMatch[2] || 0);
    const meridiem = explicitMatch[3].toLowerCase();
    if (meridiem === 'pm' && h < 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return { hours: h, minutes: m };
    }
  }

  // 2. Check 24-hour format like "14:30"
  const hhmmMatch = rawSlot.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (hhmmMatch) {
    return {
      hours: Number(hhmmMatch[1]),
      minutes: Number(hhmmMatch[2])
    };
  }

  // 3. Fallback to broad period keywords
  const lower = rawSlot.toLowerCase();
  if (lower.includes('morning')) return { hours: 10, minutes: 0 };
  if (lower.includes('afternoon')) return { hours: 14, minutes: 0 };
  if (lower.includes('evening')) return { hours: 17, minutes: 0 };
  if (lower.includes('night')) return { hours: 19, minutes: 30 };
  if (lower.includes('weekend')) return { hours: 11, minutes: 0 };

  return null;
}

/**
 * Compute exact session window & canonical slotKey ("YYYY-MM-DDTHH:MM") in IST (+05:30)
 */
function parseSlotWindow({ preferredDate, preferredTime, duration = 45, fallbackToTomorrow = false }) {
  const durationMinutes = Number(duration) > 0 ? Number(duration) : 45;
  let datePart = toIstDatePart(preferredDate);

  if (!datePart && fallbackToTomorrow) {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    datePart = toIstDatePart(tomorrow);
  }

  const timeParsed = parseTimeSlotHoursMinutes(preferredTime);
  if (!datePart || (!timeParsed && !fallbackToTomorrow)) {
    return null;
  }

  const hours = timeParsed ? timeParsed.hours : 17;
  const minutes = timeParsed ? timeParsed.minutes : 0;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');

  const slotKey = `${datePart}T${hh}:${mm}`;
  const startIso = `${datePart}T${hh}:${mm}:00+05:30`;
  const startDate = new Date(startIso);
  const endDate = new Date(startDate.getTime() + durationMinutes * 60 * 1000);

  return {
    datePart,
    slotKey,
    hours,
    minutes,
    durationMinutes,
    startDate,
    endDate,
    startIso: startDate.toISOString(),
    endIso: endDate.toISOString(),
    timezone: 'Asia/Kolkata'
  };
}

function normalizeSlotLabel(label) {
  return String(label || '')
    .trim()
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/[–—-]/g, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function isSlotAllowedByMentor(mentor, slotWindow, preferredTime) {
  if (!mentor) return true;
  if (!mentor.isAcceptingBookings) return false;

  const dayStart = new Date(`${slotWindow.datePart}T00:00:00+05:30`);
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  const weekday = new Date(`${slotWindow.datePart}T00:00:00Z`).getUTCDay();

  const timeOff = (mentor.timeOffs || []).some((leave) => {
    if (leave.isFullDay) return new Date(leave.startAt) < dayEnd && new Date(leave.endAt) > dayStart;
    return new Date(leave.startAt) < slotWindow.endDate && new Date(leave.endAt) > slotWindow.startDate;
  });
  if (timeOff) return false;

  const scheduleExists = Boolean(mentor.availabilities && mentor.availabilities.length > 0);
  if (!scheduleExists) return true;

  const dayAvailabilities = mentor.availabilities.filter((a) => a.isActive && a.dayOfWeek === weekday);
  const requestedStart = slotWindow.hours * 60 + slotWindow.minutes;
  // Avoid midnight wraparound by adding durationMinutes directly
  const requestedEnd = requestedStart + slotWindow.durationMinutes;
  const normalizedReqLabel = normalizeSlotLabel(preferredTime);

  return dayAvailabilities.some((availability) => {
    const [startHour, startMinute] = String(availability.startTime || '00:00').split(':').map(Number);
    const [endHour, endMinute] = String(availability.endTime || '23:59').split(':').map(Number);
    const start = startHour * 60 + startMinute;
    const end = endHour * 60 + endMinute;
    const labelsMatch =
      !availability.slotLabels ||
      !availability.slotLabels.length ||
      availability.slotLabels.some((lbl) => normalizeSlotLabel(lbl) === normalizedReqLabel);
    return labelsMatch && requestedStart >= start && requestedEnd <= end;
  });
}

/**
 * Find any active (confirmed or recent pending) booking that overlaps with [startDate, endDate]
 */
async function findConflictingBooking({
  startDate,
  endDate,
  datePart,
  slotKey,
  mentorProfileId = null,
  excludeBookingId = null
}) {
  const now = new Date();
  const pendingCutoff = new Date(now.getTime() - PENDING_HOLD_MINUTES * 60 * 1000);

  // Check active SlotLock first
  const lockWhere = {
    AND: [
      ...(mentorProfileId ? [{ mentorProfileId: String(mentorProfileId) }] : []),
      {
        OR: [
          { slotKey },
          { startAt: { lt: endDate }, endAt: { gt: startDate } }
        ]
      },
      {
        OR: [
          { status: 'confirmed' },
          { status: 'pending_payment', expiresAt: { gt: now } }
        ]
      }
    ]
  };
  if (excludeBookingId) {
    lockWhere.AND.push({
      OR: [{ bookingId: null }, { bookingId: { not: String(excludeBookingId) } }]
    });
  }

  const existingLock = await prisma.slotLock.findFirst({ where: lockWhere });
  if (existingLock) {
    // Verify the underlying booking isn't cancelled
    if (existingLock.bookingId) {
      const linkedBooking = await prisma.booking.findUnique({
        where: { id: existingLock.bookingId },
        select: { id: true, status: true, paymentStatus: true, createdAt: true }
      });
      if (
        linkedBooking &&
        linkedBooking.status !== 'cancelled' &&
        (linkedBooking.status === 'confirmed' ||
          linkedBooking.status === 'completed' ||
          (linkedBooking.status === 'pending' && new Date(linkedBooking.createdAt) >= pendingCutoff))
      ) {
        return { source: 'slot_lock', conflict: withId(existingLock) };
      }
      // Clean up stale lock whose booking was cancelled or expired
      await prisma.slotLock.delete({ where: { id: existingLock.id } }).catch(() => null);
    } else {
      return { source: 'slot_lock', conflict: withId(existingLock) };
    }
  }

  // Also check Bookings table directly (covers bookings without SlotLock)
  const dayStart = new Date(`${datePart}T00:00:00+05:30`);
  const dayEnd = new Date(`${datePart}T23:59:59+05:30`);

  const candidateWhere = {
    ...(mentorProfileId ? { mentorProfileId: String(mentorProfileId) } : {}),
    status: { not: 'cancelled' },
    OR: [
      { scheduledStartAt: { lt: endDate }, scheduledEndAt: { gt: startDate } },
      { preferredDate: { gte: dayStart, lte: dayEnd } }
    ]
  };
  if (excludeBookingId) {
    candidateWhere.id = { not: String(excludeBookingId) };
  }

  const candidates = await prisma.booking.findMany({
    where: candidateWhere,
    select: {
      id: true,
      status: true,
      paymentStatus: true,
      preferredDate: true,
      preferredTime: true,
      duration: true,
      scheduledStartAt: true,
      scheduledEndAt: true,
      createdAt: true
    }
  });

  for (const b of candidates) {
    // Ignore unpaid pending bookings older than 15 minutes
    if (b.status === 'pending' && b.paymentStatus === 'pending' && new Date(b.createdAt) < pendingCutoff) {
      continue;
    }

    let bStart = b.scheduledStartAt ? new Date(b.scheduledStartAt) : null;
    let bEnd = b.scheduledEndAt ? new Date(b.scheduledEndAt) : null;

    if (!bStart || !bEnd) {
      const computed = parseSlotWindow({
        preferredDate: b.preferredDate,
        preferredTime: b.preferredTime,
        duration: b.duration || 45
      });
      if (computed) {
        bStart = computed.startDate;
        bEnd = computed.endDate;
      }
    }

    if (bStart && bEnd && bStart < endDate && bEnd > startDate) {
      return { source: 'booking', conflict: withId(b) };
    }
  }

  return null;
}

/**
 * Atomically validate and reserve a mentoring time slot using the Goldfish + Elephant 2-layer architecture:
 * Layer 1 (Goldfish - Redis Cloud): Fast SET NX EX 900 tokenized hold with Lua Compare-and-Delete (CAD).
 * Layer 2 (Elephant - Neon PostgreSQL): Authoritative @@unique([mentorProfileId, slotKey]) + btree_gist overlap exclusion.
 */
async function acquireAtomicSlotLock({
  preferredDate,
  preferredTime,
  duration = 45,
  mentorProfileId = null,
  userId = null,
  bookingId = null,
  userSubscriptionId = null,
  status = 'confirmed',
  excludeBookingId = null,
  isAdmin = false
}) {
  const slotWindow = parseSlotWindow({ preferredDate, preferredTime, duration });
  if (!slotWindow) {
    const err = new Error('Please select both a valid Preferred Date and Time Slot for your session.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  // Prevent students from booking a slot in the past (allow 5-minute grace buffer)
  if (!isAdmin && slotWindow.startDate.getTime() < now.getTime() - 5 * 60 * 1000) {
    const err = new Error(
      'The selected date and time slot has already passed. Please select an upcoming time slot.'
    );
    err.statusCode = 400;
    throw err;
  }

  // Resolve authoritative MentorProfile from Neon PostgreSQL
  let resolvedMentorId = mentorProfileId;
  if (!resolvedMentorId) {
    const mentorProfile = await getDefaultMentorProfile().catch(() => null);
    resolvedMentorId = mentorProfile?.id || (await getDefaultMentorProfileId());
  }

  if (!isAdmin) {
    const mentor = await prisma.mentorProfile.findUnique({
      where: { id: resolvedMentorId },
      include: { availabilities: true, timeOffs: true }
    });
    if (!isSlotAllowedByMentor(mentor, slotWindow, preferredTime)) {
      const err = new Error('The mentor is unavailable for this date or time. Please choose another slot.');
      err.statusCode = 409;
      err.code = 'MENTOR_UNAVAILABLE';
      throw err;
    }
  }

  // Clean up expired pending_payment and legacy released locks overlapping this window
  await prisma.slotLock.deleteMany({
    where: {
      mentorProfileId: resolvedMentorId,
      OR: [
        {
          status: 'pending_payment',
          expiresAt: { lte: now },
          startAt: { lt: slotWindow.endDate },
          endAt: { gt: slotWindow.startDate }
        },
        {
          status: 'released',
          slotKey: slotWindow.slotKey
        }
      ]
    }
  });
  await prisma.booking.updateMany({
    where: {
      mentorProfileId: resolvedMentorId,
      status: 'pending',
      paymentStatus: 'pending',
      createdAt: { lt: new Date(now.getTime() - PENDING_HOLD_MINUTES * 60 * 1000) },
      scheduledStartAt: { lt: slotWindow.endDate },
      scheduledEndAt: { gt: slotWindow.startDate }
    },
    data: { status: 'cancelled', paymentStatus: 'failed' }
  });

  // 1. Check for any overlapping booking or active lock
  const conflictResult = await findConflictingBooking({
    startDate: slotWindow.startDate,
    endDate: slotWindow.endDate,
    datePart: slotWindow.datePart,
    slotKey: slotWindow.slotKey,
    mentorProfileId: resolvedMentorId,
    excludeBookingId: excludeBookingId || bookingId
  });

  if (conflictResult) {
    const err = new Error(
      `The slot "${preferredTime}" on ${slotWindow.datePart} is already booked. Please select another available time slot.`
    );
    err.statusCode = 409;
    err.code = 'SLOT_ALREADY_BOOKED';
    throw err;
  }

  // 2. Layer 1 (Goldfish): Acquire fast tokenized Redis slot hold (15-min TTL)
  const redisHold = await acquireRedisSlotHold(
    resolvedMentorId,
    slotWindow.slotKey,
    PENDING_HOLD_MINUTES * 60
  );

  if (!redisHold.acquired && !redisHold.degradedFallback) {
    const err = new Error(
      `This time slot (${preferredTime} on ${slotWindow.datePart}) is currently being reserved by another student. Please choose another available time slot.`
    );
    err.statusCode = 409;
    err.code = 'SLOT_RACE_CONFLICT';
    throw err;
  }

  const expiresAt =
    status === 'pending_payment'
      ? new Date(now.getTime() + PENDING_HOLD_MINUTES * 60 * 1000)
      : null;

  // 3. Layer 2 (Elephant): Atomic swap/insert inside Prisma transaction so rescheduling never loses the old lock on conflict
  try {
    const pgLock = await prisma.$transaction(async (tx) => {
      await tx.slotLock.deleteMany({
        where: {
          mentorProfileId: resolvedMentorId,
          slotKey: slotWindow.slotKey,
          OR: [
            { status: 'released' },
            { status: 'pending_payment', expiresAt: { lte: now } }
          ]
        }
      });

      if (excludeBookingId || bookingId) {
        const targetId = String(excludeBookingId || bookingId);
        await tx.slotLock.deleteMany({ where: { bookingId: targetId } });
      }

      return tx.slotLock.create({
        data: {
          mentorProfileId: resolvedMentorId,
          studentId: userId ? String(userId) : null,
          slotKey: slotWindow.slotKey,
          datePart: slotWindow.datePart,
          startAt: slotWindow.startDate,
          endAt: slotWindow.endDate,
          bookingId: bookingId ? String(bookingId) : null,
          userSubscriptionId: userSubscriptionId ? String(userSubscriptionId) : null,
          status,
          expiresAt
        }
      });
    });

    const lockDoc = {
      ...withId(pgLock),
      userId: pgLock.studentId,
      lockToken: redisHold.lockToken,
      pgLockId: pgLock.id,
      mentorProfileId: resolvedMentorId
    };

    await delCache(RedisKeys.slotsCache(resolvedMentorId, slotWindow.datePart)).catch(() => null);

    return {
      lock: lockDoc,
      slotWindow,
      lockToken: redisHold.lockToken,
      pgLockId: pgLock.id,
      mentorProfileId: resolvedMentorId
    };
  } catch (pgErr) {
    // Release Redis hold via CAD if PostgreSQL unique/exclusion constraint rejected the slot
    await releaseRedisSlotHold(resolvedMentorId, slotWindow.slotKey, redisHold.lockToken).catch(() => null);
    if (
      pgErr.code === 'P2002' ||
      String(pgErr.message || '').includes('slot_locks_no_mentor_time_overlap') ||
      String(pgErr.message || '').includes('exclusion constraint')
    ) {
      const err = new Error(
        `This time slot (${preferredTime} on ${slotWindow.datePart}) was just booked by another student a moment ago. Please choose another available time slot.`
      );
      err.statusCode = 409;
      err.code = 'SLOT_RACE_CONFLICT';
      throw err;
    }
    throw pgErr;
  }
}

/**
 * Attach bookingId to a newly acquired lock or promote a pending_payment lock to confirmed
 */
async function bindAndConfirmSlotLock({ lockId, bookingId, userSubscriptionId = null, status = 'confirmed' }) {
  if (!lockId && !bookingId) return null;
  const expiresAt =
    status === 'pending_payment'
      ? new Date(Date.now() + PENDING_HOLD_MINUTES * 60 * 1000)
      : null;

  if (lockId) {
    const updated = await prisma.slotLock
      .update({
        where: { id: String(lockId) },
        data: {
          ...(bookingId ? { bookingId: String(bookingId) } : {}),
          ...(userSubscriptionId ? { userSubscriptionId: String(userSubscriptionId) } : {}),
          status,
          expiresAt
        }
      })
      .catch((err) => {
        if (err.code === 'P2025') return null;
        throw err;
      });
    return updated ? withId(updated) : null;
  }

  const updated = await prisma.slotLock
    .update({
      where: { bookingId: String(bookingId) },
      data: {
        status,
        expiresAt
      }
    })
    .catch((err) => {
      if (err.code === 'P2025') return null;
      throw err;
    });
  return updated ? withId(updated) : null;
}

/**
 * Release a slot lock when a booking is cancelled or payment fails
 * Uses Lua Compare-and-Delete (CAD) on Redis Cloud so an expired holder never deletes a newer holder's lock.
 */
async function releaseSlotLock({
  lockId = null,
  bookingId = null,
  userSubscriptionId = null,
  mentorProfileId = null,
  slotKey = null,
  lockToken = null
}) {
  const orConditions = [];
  if (lockId) orConditions.push({ id: String(lockId) });
  if (bookingId) orConditions.push({ bookingId: String(bookingId) });
  if (userSubscriptionId) orConditions.push({ userSubscriptionId: String(userSubscriptionId) });
  if (slotKey) {
    if (mentorProfileId) {
      orConditions.push({ mentorProfileId: String(mentorProfileId), slotKey });
    } else {
      orConditions.push({ slotKey });
    }
  }

  let existingLocks = [];
  if (orConditions.length > 0) {
    existingLocks = await prisma.slotLock.findMany({ where: { OR: orConditions } }).catch(() => []);
    await prisma.slotLock.deleteMany({ where: { OR: orConditions } }).catch(() => null);
  }

  const mentorProfile = mentorProfileId
    ? { id: mentorProfileId }
    : existingLocks[0]?.mentorProfileId
    ? { id: existingLocks[0].mentorProfileId }
    : await getDefaultMentorProfile().catch(() => null);
  const resolvedMentorId = mentorProfile?.id || 'default-mentor';

  const targetSlotKeys = new Set();
  const targetDateParts = new Set();
  if (slotKey) targetSlotKeys.add(slotKey);
  for (const l of existingLocks) {
    if (l.slotKey) targetSlotKeys.add(l.slotKey);
    if (l.datePart) targetDateParts.add(l.datePart);
  }

  for (const sk of targetSlotKeys) {
    if (lockToken) {
      await releaseRedisSlotHold(resolvedMentorId, sk, lockToken).catch(() => null);
    }
  }

  for (const dp of targetDateParts) {
    await delCache(RedisKeys.slotsCache(resolvedMentorId, dp)).catch(() => null);
  }
}

/**
 * Get live availability status for all standard time slots on a given date (YYYY-MM-DD).
 * Optimized to execute 2 parallel queries for the entire day instead of 14 sequential queries.
 */
async function getAvailableSlotsForDate(dateInput, excludeBookingId = null, mentorProfileId = null) {
  const datePart = toIstDatePart(dateInput);
  if (!datePart) {
    const err = new Error('Valid date (YYYY-MM-DD) is required');
    err.statusCode = 400;
    throw err;
  }

  let resolvedMentorId = mentorProfileId;
  if (!resolvedMentorId) {
    const mentorProfile = await getDefaultMentorProfile().catch(() => null);
    resolvedMentorId = mentorProfile?.id || (await getDefaultMentorProfileId());
  }

  const now = new Date();
  const pendingCutoff = new Date(now.getTime() - PENDING_HOLD_MINUTES * 60 * 1000);
  const dayStart = new Date(`${datePart}T00:00:00+05:30`);
  const dayEnd = new Date(`${datePart}T23:59:59+05:30`);

  const lockWhere = {
    AND: [
      { mentorProfileId: String(resolvedMentorId) },
      {
        OR: [
          { datePart },
          { startAt: { lt: dayEnd }, endAt: { gt: dayStart } }
        ]
      },
      {
        OR: [
          { status: 'confirmed' },
          { status: 'pending_payment', expiresAt: { gt: now } }
        ]
      }
    ]
  };
  if (excludeBookingId) {
    lockWhere.AND.push({
      OR: [{ bookingId: null }, { bookingId: { not: String(excludeBookingId) } }]
    });
  }

  const bookingWhere = {
    mentorProfileId: String(resolvedMentorId),
    status: { not: 'cancelled' },
    OR: [
      { scheduledStartAt: { lt: dayEnd }, scheduledEndAt: { gt: dayStart } },
      { preferredDate: { gte: dayStart, lte: dayEnd } }
    ]
  };
  if (excludeBookingId) {
    bookingWhere.id = { not: String(excludeBookingId) };
  }

  // Single parallel round-trip (3 queries total: mentor schedule, locks, bookings)
  const [mentor, dayLocks, dayBookings] = await Promise.all([
    prisma.mentorProfile.findUnique({
      where: { id: String(resolvedMentorId) },
      include: { availabilities: true, timeOffs: true }
    }),
    prisma.slotLock.findMany({ where: lockWhere }),
    prisma.booking.findMany({
      where: bookingWhere,
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        preferredDate: true,
        preferredTime: true,
        duration: true,
        scheduledStartAt: true,
        scheduledEndAt: true,
        createdAt: true
      }
    })
  ]);

  // Pre-compute active booking windows for fast in-memory overlap evaluation
  const activeBookingById = new Map();
  const activeBookingWindows = [];

  for (const b of dayBookings) {
    if (b.status === 'pending' && b.paymentStatus === 'pending' && new Date(b.createdAt) < pendingCutoff) {
      continue;
    }

    activeBookingById.set(String(b.id), b);

    let bStart = b.scheduledStartAt ? new Date(b.scheduledStartAt) : null;
    let bEnd = b.scheduledEndAt ? new Date(b.scheduledEndAt) : null;

    if (!bStart || !bEnd) {
      const computed = parseSlotWindow({
        preferredDate: b.preferredDate,
        preferredTime: b.preferredTime,
        duration: b.duration || 45
      });
      if (computed) {
        bStart = computed.startDate;
        bEnd = computed.endDate;
      }
    }

    if (bStart && bEnd) {
      activeBookingWindows.push({ startDate: bStart, endDate: bEnd });
    }
  }

  // Filter out stale locks whose linked booking was cancelled or expired
  const validLocks = dayLocks.filter((lock) => {
    if (!lock.bookingId) return true;
    return activeBookingById.has(String(lock.bookingId));
  });

  const candidateSlots =
    Array.isArray(mentor?.standardSlots) && mentor.standardSlots.length > 0
      ? mentor.standardSlots
      : STANDARD_TIME_SLOTS;

  const results = [];

  for (const slotLabel of candidateSlots) {
    const windowInfo = parseSlotWindow({
      preferredDate: datePart,
      preferredTime: slotLabel,
      duration: mentor?.defaultDurationMins || 45
    });

    if (!windowInfo) continue;

    const isPast = windowInfo.startDate.getTime() < now.getTime() - 5 * 60 * 1000;
    if (isPast) {
      results.push({
        slot: slotLabel,
        slotKey: windowInfo.slotKey,
        startIso: windowInfo.startIso,
        endIso: windowInfo.endIso,
        available: false,
        reason: 'past'
      });
      continue;
    }

    if (mentor && !isSlotAllowedByMentor(mentor, windowInfo, slotLabel)) {
      results.push({
        slot: slotLabel,
        slotKey: windowInfo.slotKey,
        startIso: windowInfo.startIso,
        endIso: windowInfo.endIso,
        available: false,
        reason: 'mentor_unavailable'
      });
      continue;
    }

    const hasLockConflict = validLocks.some(
      (l) =>
        l.slotKey === windowInfo.slotKey ||
        (l.startAt && l.endAt && new Date(l.startAt) < windowInfo.endDate && new Date(l.endAt) > windowInfo.startDate)
    );

    const hasBookingConflict = activeBookingWindows.some(
      (bw) => bw.startDate < windowInfo.endDate && bw.endDate > windowInfo.startDate
    );

    const conflict = hasLockConflict || hasBookingConflict;

    results.push({
      slot: slotLabel,
      slotKey: windowInfo.slotKey,
      startIso: windowInfo.startIso,
      endIso: windowInfo.endIso,
      available: !conflict,
      reason: conflict ? 'booked' : 'available'
    });
  }

  return {
    date: datePart,
    timezone: 'Asia/Kolkata',
    slots: results
  };
}

module.exports = {
  STANDARD_TIME_SLOTS,
  normalizeSlotLabel,
  isSlotAllowedByMentor,
  toIstDatePart,
  parseTimeSlotHoursMinutes,
  parseSlotWindow,
  findConflictingBooking,
  acquireAtomicSlotLock,
  bindAndConfirmSlotLock,
  releaseSlotLock,
  getAvailableSlotsForDate
};
