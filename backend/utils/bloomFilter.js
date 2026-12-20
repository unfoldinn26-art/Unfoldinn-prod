const crypto = require('crypto');
const { prisma } = require('../config/prisma');
const { getRedisClient, isRedisConnected } = require('../config/redis');

// 32,768 bits = 4 KB in Redis BITFIELD/SETBIT storage (< 0.01% false-positive rate for thousands of emails)
const BITSET_SIZE = 32768;
const HASH_COUNT = 4;
const REDIS_BLOOM_KEY = 'bloom:emails:v1';
const REDIS_BLOOM_WARMED_KEY = 'bloom:emails:v1:warmed';
const WARM_TTL_SECONDS = 3600; // Re-verify once per hour in case of Redis eviction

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

/**
 * Ensure the shared Redis Bloom Filter is warmed from Neon PostgreSQL.
 * Runs across all Vercel lambdas without cold-start full-table scans once warmed.
 */
async function ensureBloomWarmed() {
  if (!isRedisConnected()) return false;
  const redis = getRedisClient();
  if (!redis) return false;

  try {
    const alreadyWarmed = await redis.get(REDIS_BLOOM_WARMED_KEY);
    if (alreadyWarmed === '1') return true;
  } catch (_) {
    return false;
  }

  if (warmPromise) return warmPromise;

  warmPromise = (async () => {
    try {
      const [users, admins] = await Promise.all([
        prisma.user.findMany({ select: { email: true } }),
        prisma.admin.findMany({ select: { email: true } })
      ]);

      const pipeline = redis.pipeline();
      for (const u of users) {
        if (!u.email) continue;
        for (const pos of getBitPositions(u.email)) {
          pipeline.setbit(REDIS_BLOOM_KEY, pos, 1);
        }
      }
      for (const a of admins) {
        if (!a.email) continue;
        for (const pos of getBitPositions(a.email)) {
          pipeline.setbit(REDIS_BLOOM_KEY, pos, 1);
        }
      }
      pipeline.setex(REDIS_BLOOM_WARMED_KEY, WARM_TTL_SECONDS, '1');
      await pipeline.exec();
      return true;
    } catch (err) {
      console.warn('[BloomFilter] Redis warm-up skipped:', err.message);
      return false;
    } finally {
      warmPromise = null;
    }
  })();

  return warmPromise;
}

/**
 * Returns false ONLY if Redis is warmed and the email definitely does NOT exist (skips DB query).
 * Always fails-open (returns true -> proceed to Neon DB lookup) if Redis is unavailable or cold.
 */
async function mightExistEmail(email) {
  if (!email) return false;
  if (!isRedisConnected()) return true; // Fail-open: never cause cross-lambda false negatives

  const warmed = await ensureBloomWarmed();
  if (!warmed) return true;

  const redis = getRedisClient();
  if (!redis) return true;

  try {
    const positions = getBitPositions(email);
    const pipeline = redis.pipeline();
    for (const pos of positions) {
      pipeline.getbit(REDIS_BLOOM_KEY, pos);
    }
    const results = await pipeline.exec();
    if (!Array.isArray(results) || results.length !== positions.length) {
      return true;
    }
    for (const [err, bit] of results) {
      if (err) return true; // Fail-open on Redis read error
      if (Number(bit) !== 1) {
        const [user, admin] = await Promise.all([
          prisma.user.findUnique({ where: { email: String(email).trim().toLowerCase() }, select: { id: true } }),
          prisma.admin.findUnique({ where: { email: String(email).trim().toLowerCase() }, select: { id: true } })
        ]);
        return Boolean(user || admin);
      }
    }
    return true;
  } catch (err) {
    console.warn('[BloomFilter] Redis lookup failed (fail-open):', err.message);
    return true;
  }
}

/**
 * Add a newly registered user or admin email to the shared Redis Bloom Filter immediately.
 * All serverless instances see the new email on the very next request.
 */
async function addEmailToBloom(email) {
  if (!email || !isRedisConnected()) return;
  const redis = getRedisClient();
  if (!redis) return;

  try {
    const pipeline = redis.pipeline();
    for (const pos of getBitPositions(email)) {
      pipeline.setbit(REDIS_BLOOM_KEY, pos, 1);
    }
    await pipeline.exec();
  } catch (err) {
    console.warn('[BloomFilter] Redis setbit failed:', err.message);
  }
}

module.exports = {
  ensureBloomWarmed,
  mightExistEmail,
  addEmailToBloom
};
