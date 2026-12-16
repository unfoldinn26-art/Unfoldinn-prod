const crypto = require('crypto');
const { prisma } = require('../config/prisma');

const BITSET_SIZE = 32768; // 4 KB bitset (< 0.01% false-positive rate for thousands of emails)
const HASH_COUNT = 4;

const bitset = new Uint8Array(BITSET_SIZE);
let isWarmed = false;
let warmPromise = null;

function getBitPositions(value) {
  const normalized = String(value || '').trim().toLowerCase();
  const digest = crypto.createHash('sha256').update(`bloom:${normalized}`).digest();
  const positions = [];
  for (let i = 0; i < HASH_COUNT; i++) {
    const offset = i * 4;
    const num = digest.readUInt32BE(offset);
    positions.push(num % BITSET_SIZE);
  }
  return positions;
}

function setBits(email) {
  if (!email) return;
  for (const pos of getBitPositions(email)) {
    bitset[pos] = 1;
  }
}

function hasBits(email) {
  if (!email) return false;
  for (const pos of getBitPositions(email)) {
    if (bitset[pos] !== 1) return false;
  }
  return true;
}

/**
 * Warm the in-memory Bloom Filter once per serverless instance from Neon PostgreSQL.
 */
async function ensureBloomWarmed() {
  if (isWarmed) return;
  if (warmPromise) return warmPromise;

  warmPromise = (async () => {
    try {
      const [users, admins] = await Promise.all([
        prisma.user.findMany({ select: { email: true } }),
        prisma.admin.findMany({ select: { email: true } })
      ]);
      for (const u of users) setBits(u.email);
      for (const a of admins) setBits(a.email);
      isWarmed = true;
    } catch (err) {
      console.warn('[BloomFilter] Warm-up skipped:', err.message);
    } finally {
      warmPromise = null;
    }
  })();

  return warmPromise;
}

/**
 * Returns false if the email definitely does NOT exist (skips DB query).
 * Returns true if the email might exist (proceed to DB lookup).
 */
async function mightExistEmail(email) {
  await ensureBloomWarmed();
  if (!isWarmed) return true; // Fail-open if DB warm-up failed
  return hasBits(email);
}

/**
 * Add a newly registered user or admin email to the Bloom Filter.
 */
function addEmailToBloom(email) {
  if (!email) return;
  setBits(email);
}

module.exports = {
  ensureBloomWarmed,
  mightExistEmail,
  addEmailToBloom
};
