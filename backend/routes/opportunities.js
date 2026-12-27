const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { RedisKeys, getCachedJson, setCachedJson, invalidateCacheKeys } = require('../config/redis');
const { withId, withIds } = require('../utils/prismaCompat');
const { protectAdmin, optionalAdmin } = require('../middleware/auth');
const { getClientIp } = require('../middleware/security');
const { recordAuditLog } = require('../services/auditAndConsentService');
const { isSafeHttpUrl, parsePagination, parseValidDate } = require('../utils/validators');

const CACHE_KEY_FEATURED = RedisKeys.cachePublic('opportunities:featured');
const CACHE_KEY_ACTIVE = RedisKeys.cachePublic('opportunities:active');
const invalidateOpportunityCaches = () => invalidateCacheKeys(CACHE_KEY_FEATURED, CACHE_KEY_ACTIVE);

function pickOpportunityFields(body, isUpdate = false) {
  const allowed = [
    'name', 'category', 'bestFor', 'eligibility', 'whatItOffers',
    'locationMode', 'location', 'costFunding', 'costOrFunding',
    'funding', 'officialSource', 'whyUseful', 'suggestedNextStep',
    'isActive', 'isFeatured'
  ];
  const data = {};
  for (const key of allowed) {
    if (body[key] !== undefined) data[key] = body[key];
  }

  if (data.officialSource !== undefined) {
    const trimmedSource = String(data.officialSource || '').trim();
    if (trimmedSource && !isSafeHttpUrl(trimmedSource)) {
      const err = new Error('officialSource must be a valid http:// or https:// URL.');
      err.statusCode = 400;
      throw err;
    }
    data.officialSource = trimmedSource || null;
  }

  if (body.deadline !== undefined) {
    if (!body.deadline) {
      data.deadline = null;
    } else {
      const parsedDeadline = parseValidDate(body.deadline);
      if (!parsedDeadline) {
        const err = new Error('Invalid deadline date format.');
        err.statusCode = 400;
        throw err;
      }
      data.deadline = parsedDeadline;
    }
  }

  if (body.lastVerified !== undefined) {
    if (!body.lastVerified) {
      data.lastVerified = new Date();
    } else {
      const parsedVerified = parseValidDate(body.lastVerified);
      if (!parsedVerified) {
        const err = new Error('Invalid lastVerified date format.');
        err.statusCode = 400;
        throw err;
      }
      data.lastVerified = parsedVerified;
    }
  }

  if (!isUpdate) {
    data.name = String(data.name || '').trim();
    data.category = String(data.category || 'general').trim();
    data.whatItOffers = String(data.whatItOffers || '').trim();
    if (!data.name || !data.whatItOffers) {
      const err = new Error('name and whatItOffers are required.');
      err.statusCode = 400;
      throw err;
    }
  }
  return data;
}

// GET /api/opportunities/featured - Get featured opportunities (Public)
router.get('/featured', async (req, res, next) => {
  try {
    const cached = await getCachedJson(CACHE_KEY_FEATURED);
    if (cached) {
      res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
      res.set('X-Cache', 'HIT');
      return res.status(200).json(cached);
    }

    const opportunities = await prisma.opportunity.findMany({
      where: { isActive: true, isFeatured: true },
      orderBy: { createdAt: 'desc' },
      take: 24
    });
    const payload = { success: true, count: opportunities.length, data: withIds(opportunities) };
    await setCachedJson(CACHE_KEY_FEATURED, payload, 300);
    res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    res.set('X-Cache', 'MISS');
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
});

// GET /api/opportunities - Get all active opportunities (or all if Admin)
router.get('/', optionalAdmin, async (req, res, next) => {
  try {
    const { category, locationMode, search, all, includeInactive } = req.query;
    const isAdminRequest = Boolean(req.admin) && (all === 'true' || includeInactive === 'true');
    const isDefaultPublicQuery =
      !isAdminRequest && !category && !locationMode && !search && !req.query.limit && !req.query.page;

    if (isDefaultPublicQuery) {
      const cached = await getCachedJson(CACHE_KEY_ACTIVE);
      if (cached) {
        res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
        res.set('X-Cache', 'HIT');
        return res.status(200).json(cached);
      }
    }

    const where = {};
    if (!isAdminRequest) where.isActive = true;
    if (category) where.category = String(category);
    if (locationMode) where.locationMode = String(locationMode);
    if (search) {
      where.name = { contains: String(search).slice(0, 100), mode: 'insensitive' };
    }

    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 100, maxLimit: 250 });
    const [total, opportunities] = await Promise.all([
      prisma.opportunity.count({ where }),
      prisma.opportunity.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      })
    ]);

    const payload = {
      success: true,
      count: opportunities.length,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      data: withIds(opportunities)
    };
    if (isDefaultPublicQuery) {
      await setCachedJson(CACHE_KEY_ACTIVE, payload, 300);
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

// GET /api/opportunities/:id - Get single opportunity
router.get('/:id', optionalAdmin, async (req, res, next) => {
  try {
    const opportunity = await prisma.opportunity.findUnique({ where: { id: req.params.id } });
    if (!opportunity || (!opportunity.isActive && !req.admin)) {
      return res.status(404).json({ success: false, error: 'Opportunity not found' });
    }
    res.status(200).json({ success: true, data: withId(opportunity) });
  } catch (error) {
    next(error);
  }
});

// POST /api/opportunities - Create opportunity (Admin Only)
router.post('/', protectAdmin, async (req, res, next) => {
  try {
    const opportunity = await prisma.opportunity.create({
      data: pickOpportunityFields(req.body || {}, false)
    });
    await invalidateOpportunityCaches();
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_OPPORTUNITY_CREATED',
      entityType: 'Opportunity',
      entityId: opportunity.id,
      ip: getClientIp(req)
    });
    res.status(201).json({ success: true, data: withId(opportunity) });
  } catch (error) {
    next(error);
  }
});

// PUT /api/opportunities/:id - Update opportunity (Admin Only)
router.put('/:id', protectAdmin, async (req, res, next) => {
  try {
    const opportunity = await prisma.opportunity.update({
      where: { id: req.params.id },
      data: pickOpportunityFields(req.body || {}, true)
    });
    await invalidateOpportunityCaches();
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_OPPORTUNITY_UPDATED',
      entityType: 'Opportunity',
      entityId: opportunity.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, data: withId(opportunity) });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Opportunity not found' });
    }
    next(error);
  }
});

// DELETE /api/opportunities/:id - Soft delete (Admin Only)
router.delete('/:id', protectAdmin, async (req, res, next) => {
  try {
    const opportunity = await prisma.opportunity.update({
      where: { id: req.params.id },
      data: { isActive: false }
    });
    await invalidateOpportunityCaches();
    await recordAuditLog({
      actorId: req.admin.id,
      actorRole: 'admin',
      action: 'ADMIN_OPPORTUNITY_DEACTIVATED',
      entityType: 'Opportunity',
      entityId: opportunity.id,
      ip: getClientIp(req)
    });
    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Opportunity not found' });
    }
    next(error);
  }
});

module.exports = router;
