const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { RedisKeys, getCachedJson, setCachedJson, invalidateCacheKeys } = require('../config/redis');
const { withId, withIds } = require('../utils/prismaCompat');
const { protectAdmin, optionalAdmin } = require('../middleware/auth');
const { publicFormLimiter, honeypotMiddleware, createRateLimiter, getClientIp } = require('../middleware/security');
const { verifyCaptcha } = require('../middleware/captcha');
const { isR2Configured, uploadBase64ImageToR2 } = require('../services/r2Storage');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { isSafeUrlOrRelativePath, parsePagination, parseStrictInt } = require('../utils/validators');

const publicTestimonialsReadLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  keyPrefix: 'testimonials_read',
  message: 'Too many requests. Please try again in a moment.'
});

const CACHE_KEY_FEATURED = RedisKeys.cachePublic('testimonials:featured');
const CACHE_KEY_APPROVED = RedisKeys.cachePublic('testimonials:approved');
const invalidateTestimonialCaches = () => invalidateCacheKeys(CACHE_KEY_FEATURED, CACHE_KEY_APPROVED);

const sanitizeSafeUrl = (val, allowDataImage = false) => {
  if (!val) return '';
  const s = String(val).trim();
  if (allowDataImage && /^data:image\/(webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i.test(s) && s.length <= 280000) {
    return s;
  }
  const shortUrl = s.slice(0, 500);
  if (isSafeUrlOrRelativePath(shortUrl)) return shortUrl;
  return '';
};

async function resolveTestimonialPhotoUrl(rawPhotoUrl, nameHint) {
  const sanitized = sanitizeSafeUrl(rawPhotoUrl, true);
  if (!sanitized) return '';
  if (sanitized.startsWith('data:image/') && isR2Configured()) {
    const uploaded = await uploadBase64ImageToR2(sanitized, {
      folder: 'testimonials',
      prefix: nameHint || 'student'
    });
    if (uploaded?.url) return uploaded.url;
  }
  return sanitized;
}

const sanitizePublicTestimonial = (item) => ({
  id: item.id,
  name: item.name,
  role: item.role,
  quote: item.quote,
  photoUrl: item.photoUrl || ''
});

function verifyCaptchaForPublic(req, res, next) {
  if (req.admin) return next();
  return verifyCaptcha(req, res, next);
}

// GET /api/testimonials/featured - Get featured testimonials (Public)
router.get('/featured', publicTestimonialsReadLimiter, async (req, res, next) => {
  try {
    const cached = await getCachedJson(CACHE_KEY_FEATURED);
    if (cached) {
      res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
      res.set('X-Cache', 'HIT');
      return res.status(200).json(cached);
    }

    const testimonials = await prisma.testimonial.findMany({
      where: { isApproved: true, isFeatured: true },
      orderBy: [{ order: 'asc' }, { createdAt: 'desc' }],
      take: 30
    });
    const payload = { success: true, count: testimonials.length, data: testimonials.map(sanitizePublicTestimonial) };
    await setCachedJson(CACHE_KEY_FEATURED, payload, 300);
    res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.set('X-Cache', 'MISS');
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

// GET /api/testimonials - Get approved testimonials (or all if Admin passes all=true)
router.get('/', publicTestimonialsReadLimiter, optionalAdmin, async (req, res, next) => {
  try {
    const { all } = req.query;
    const isAdminRequest = Boolean(req.admin) && all === 'true';
    const isDefaultPublicQuery = !isAdminRequest && !req.query.limit && !req.query.page;

    if (isDefaultPublicQuery) {
      const cached = await getCachedJson(CACHE_KEY_APPROVED);
      if (cached) {
        res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
        res.set('X-Cache', 'HIT');
        return res.status(200).json(cached);
      }
    }

    const where = isAdminRequest ? {} : { isApproved: true };
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100, maxLimit: 250 });

    const [total, testimonials] = await Promise.all([
      prisma.testimonial.count({ where }),
      prisma.testimonial.findMany({
        where,
        orderBy: [{ order: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: limit
      })
    ]);

    const payload = {
      success: true,
      count: testimonials.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: isAdminRequest ? withIds(testimonials) : testimonials.map(sanitizePublicTestimonial)
    };
    if (isDefaultPublicQuery) {
      await setCachedJson(CACHE_KEY_APPROVED, payload, 300);
    }
    if (!isAdminRequest) {
      res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
      res.set('X-Cache', 'MISS');
    }
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

// POST /api/testimonials - Submit testimonial (Public with CAPTCHA, or Admin)
router.post('/', publicFormLimiter, honeypotMiddleware(), optionalAdmin, verifyCaptchaForPublic, async (req, res, next) => {
  try {
    const { name, role, quote, photoUrl, postUrl, isApproved, isFeatured, order } = req.body || {};
    if (!name || !quote) {
      return res.status(400).json({ success: false, error: 'Name and quote are required.' });
    }

    let parsedOrder = 0;
    if (req.admin && order !== undefined && order !== null && order !== '') {
      parsedOrder = parseStrictInt(order, { min: -1000, max: 10000 });
      if (parsedOrder === null) {
        return res.status(400).json({ success: false, error: 'order must be an integer between -1000 and 10000.' });
      }
    }

    const resolvedPhotoUrl = req.admin ? await resolveTestimonialPhotoUrl(photoUrl, name) : '';

    const testimonial = await prisma.testimonial.create({
      data: {
        name: String(name).trim().slice(0, 120),
        role: role ? String(role).trim().slice(0, 120) : '',
        quote: String(quote).trim().slice(0, 3000),
        photoUrl: resolvedPhotoUrl,
        postUrl: req.admin ? sanitizeSafeUrl(postUrl, false) : '',
        isApproved: req.admin ? Boolean(isApproved) : false,
        isFeatured: req.admin ? Boolean(isFeatured) : false,
        order: parsedOrder
      }
    });

    // Only bust public caches when an approved testimonial is created
    if (testimonial.isApproved) {
      await invalidateTestimonialCaches();
    }

    if (req.admin) {
      await recordAuditLog({
        actorId: req.admin.id,
        actorRole: 'admin',
        action: 'ADMIN_TESTIMONIAL_CREATED',
        entityType: 'Testimonial',
        entityId: testimonial.id,
        ip: getClientIp(req)
      });
    }

    res.status(201).json({
      success: true,
      data: req.admin ? withId(testimonial) : sanitizePublicTestimonial(testimonial)
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/testimonials/:id - Update testimonial (Admin Only)
router.patch('/:id', protectAdmin, async (req, res, next) => {
  try {
    const { isApproved, isFeatured, order, name, role, quote, photoUrl, postUrl } = req.body || {};
    const data = {};
    if (isApproved !== undefined) data.isApproved = Boolean(isApproved);
    if (isFeatured !== undefined) data.isFeatured = Boolean(isFeatured);
    if (order !== undefined) {
      const parsedOrder = parseStrictInt(order, { min: -1000, max: 10000 });
      if (parsedOrder === null) {
        return res.status(400).json({ success: false, error: 'order must be an integer between -1000 and 10000.' });
      }
      data.order = parsedOrder;
    }
    if (name) data.name = String(name).trim().slice(0, 120);
    if (role !== undefined) data.role = String(role).trim().slice(0, 120);
    if (quote) data.quote = String(quote).trim().slice(0, 3000);
    if (photoUrl !== undefined) data.photoUrl = await resolveTestimonialPhotoUrl(photoUrl, name || req.params.id);
    if (postUrl !== undefined) data.postUrl = sanitizeSafeUrl(postUrl, false);

    const testimonial = await prisma.testimonial.update({
      where: { id: req.params.id },
      data
    });
    await invalidateTestimonialCaches();
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_TESTIMONIAL_UPDATED',
      entityType: 'Testimonial',
      entityId: testimonial.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, data: withId(testimonial) });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Testimonial not found' });
    }
    next(error);
  }
});

// DELETE /api/testimonials/:id - Delete testimonial (Admin Only)
router.delete('/:id', protectAdmin, async (req, res, next) => {
  try {
    await prisma.testimonial.delete({ where: { id: req.params.id } });
    await invalidateTestimonialCaches();
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_TESTIMONIAL_DELETED',
      entityType: 'Testimonial',
      entityId: req.params.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, message: 'Testimonial deleted' });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Testimonial not found' });
    }
    next(error);
  }
});

module.exports = router;
