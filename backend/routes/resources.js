const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { RedisKeys, getCachedJson, setCachedJson, invalidateCacheKeys } = require('../config/redis');
const { withId, withIds } = require('../utils/prismaCompat');
const { protectAdmin, optionalAdmin } = require('../middleware/auth');
const { getClientIp } = require('../middleware/security');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { sanitizeHtmlContent, parsePagination, parseStrictInt } = require('../utils/validators');

const CACHE_KEY_RESOURCES = RedisKeys.cachePublic('resources:published');
const invalidateResourceCaches = () => invalidateCacheKeys(CACHE_KEY_RESOURCES);

function pickResourceFields(body, isUpdate = false) {
  const data = {};
  if (body.title !== undefined) data.title = String(body.title).trim();
  if (body.slug !== undefined) data.slug = String(body.slug).trim().toLowerCase();
  if (body.category !== undefined) data.category = String(body.category).trim();
  if (body.excerpt !== undefined) data.excerpt = String(body.excerpt).trim().slice(0, 300);
  if (body.content !== undefined) data.content = sanitizeHtmlContent(String(body.content));

  if (body.readingTime !== undefined) {
    if (body.readingTime === null || body.readingTime === '') {
      data.readingTime = null;
    } else {
      const parsed = parseStrictInt(body.readingTime, { min: 1, max: 600 });
      if (parsed === null) {
        const err = new Error('readingTime must be an integer between 1 and 600.');
        err.statusCode = 400;
        throw err;
      }
      data.readingTime = parsed;
    }
  }

  if (body.readTime !== undefined) {
    if (body.readTime === null || body.readTime === '') {
      data.readTime = null;
    } else {
      const parsed = parseStrictInt(body.readTime, { min: 1, max: 600 });
      if (parsed === null) {
        const err = new Error('readTime must be an integer between 1 and 600.');
        err.statusCode = 400;
        throw err;
      }
      data.readTime = parsed;
    }
  }

  if (body.author !== undefined) data.author = String(body.author).trim();
  if (body.isPublished !== undefined) data.isPublished = Boolean(body.isPublished);
  if (Array.isArray(body.tags)) data.tags = body.tags.map((t) => String(t).trim()).filter(Boolean);

  if (!isUpdate) {
    if (!data.title || !data.category || !data.excerpt || !data.content) {
      const err = new Error('title, category, excerpt, and content are required.');
      err.statusCode = 400;
      throw err;
    }
    if (!data.slug && data.title) {
      data.slug = data.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
    }
  }
  return data;
}

// GET /api/resources - Get resources (supports category filter; all=true only for Admin)
router.get('/', optionalAdmin, async (req, res, next) => {
  try {
    const { category, all, includeUnpublished } = req.query;
    const isAdminRequest = Boolean(req.admin) && (all === 'true' || includeUnpublished === 'true');
    const isDefaultPublicQuery = !isAdminRequest && !category && !req.query.limit && !req.query.page;

    if (isDefaultPublicQuery) {
      const cached = await getCachedJson(CACHE_KEY_RESOURCES);
      if (cached) {
        res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
        res.set('X-Cache', 'HIT');
        return res.status(200).json(cached);
      }
    }

    const where = {};
    if (!isAdminRequest) where.isPublished = true;
    if (category) where.category = String(category);

    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100, maxLimit: 250 });
    const [total, resources] = await Promise.all([
      prisma.resource.count({ where }),
      prisma.resource.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);

    const payload = {
      success: true,
      count: resources.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: withIds(resources)
    };
    if (isDefaultPublicQuery) {
      await setCachedJson(CACHE_KEY_RESOURCES, payload, 300);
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

// GET /api/resources/id/:id - Get single resource by ID (Admin Only)
router.get('/id/:id', protectAdmin, async (req, res, next) => {
  try {
    const resource = await prisma.resource.findUnique({ where: { id: req.params.id } });
    if (!resource) {
      return res.status(404).json({ success: false, error: 'Resource not found' });
    }
    res.status(200).json({ success: true, data: withId(resource) });
  } catch (error) {
    next(error);
  }
});

// GET /api/resources/:slug - Get single resource by slug (Public)
router.get('/:slug', async (req, res, next) => {
  try {
    const resource = await prisma.resource.findFirst({
      where: { slug: req.params.slug, isPublished: true }
    });
    if (!resource) {
      return res.status(404).json({ success: false, error: 'Resource not found' });
    }
    res.status(200).json({ success: true, data: withId(resource) });
  } catch (error) {
    next(error);
  }
});

// POST /api/resources - Create resource (Admin Only)
router.post('/', protectAdmin, async (req, res, next) => {
  try {
    const resource = await prisma.resource.create({
      data: pickResourceFields(req.body || {}, false)
    });
    await invalidateResourceCaches();
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_RESOURCE_CREATED',
      entityType: 'Resource',
      entityId: resource.id,
      ip: getClientIp(req)
    });
    res.status(201).json({ success: true, data: withId(resource) });
  } catch (error) {
    next(error);
  }
});

// PUT /api/resources/:id - Update resource (Admin Only)
router.put('/:id', protectAdmin, async (req, res, next) => {
  try {
    const resource = await prisma.resource.update({
      where: { id: req.params.id },
      data: pickResourceFields(req.body || {}, true)
    });
    await invalidateResourceCaches();
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_RESOURCE_UPDATED',
      entityType: 'Resource',
      entityId: resource.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, data: withId(resource) });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Resource not found' });
    }
    next(error);
  }
});

// DELETE /api/resources/:id - Delete resource (Admin Only)
router.delete('/:id', protectAdmin, async (req, res, next) => {
  try {
    await prisma.resource.delete({ where: { id: req.params.id } });
    await invalidateResourceCaches();
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_RESOURCE_DELETED',
      entityType: 'Resource',
      entityId: req.params.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, message: 'Resource deleted' });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Resource not found' });
    }
    next(error);
  }
});

module.exports = router;
