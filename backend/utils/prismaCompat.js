const { prisma } = require('../config/prisma');

/**
 * Attach `_id` alias to Prisma rows so existing web & Flutter clients expecting MongoDB `_id`
 * keep working with zero breaking changes.
 */
function withId(row) {
  if (!row || typeof row !== 'object') return row;
  if (row.id !== undefined && row._id === undefined) {
    return { ...row, _id: row.id };
  }
  return row;
}

function withIds(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(withId);
}

/**
 * Resolve default lead MentorProfile ID (cached in-process per lambda)
 */
let cachedLeadMentorProfileId = null;
async function getDefaultMentorProfileId() {
  if (cachedLeadMentorProfileId) return cachedLeadMentorProfileId;
  const profile = await prisma.mentorProfile.findFirst({
    where: { isAcceptingBookings: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true }
  });
  if (profile) {
    cachedLeadMentorProfileId = profile.id;
    return profile.id;
  }
  const anyProfile = await prisma.mentorProfile.findFirst({
    orderBy: { createdAt: 'asc' },
    select: { id: true }
  });
  if (anyProfile) {
    cachedLeadMentorProfileId = anyProfile.id;
    return anyProfile.id;
  }
  throw new Error('No MentorProfile found in PostgreSQL. Run migration/seed first.');
}

/**
 * Strip sensitive passwordHash from User or Admin objects before returning in API responses
 */
function sanitizeUser(user) {
  if (!user) return null;
  const copy = { ...user, _id: user.id };
  delete copy.passwordHash;
  if (typeof copy.avatar === 'string' && copy.avatar.startsWith('r2-private://')) {
    const version = copy.avatarAssetId ? `?v=${encodeURIComponent(copy.avatarAssetId)}` : '';
    copy.avatar = `/api/proxy/auth/avatar/me${version}`;
  }
  return copy;
}

function sanitizeAdmin(admin) {
  if (!admin) return null;
  const copy = { ...admin, _id: admin.id };
  delete copy.passwordHash;
  delete copy.password;
  return copy;
}

module.exports = {
  withId,
  withIds,
  getDefaultMentorProfileId,
  sanitizeUser,
  sanitizeAdmin
};
