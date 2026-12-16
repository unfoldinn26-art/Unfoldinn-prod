const express = require('express');
const router = express.Router();
const { prisma } = require('../config/prisma');
const { withId, withIds } = require('../utils/prismaCompat');
const { protectAdmin, optionalAdmin } = require('../middleware/auth');

function pickResourceFields(body, isUpdate = false) {
  const data = {};
  if (body.title !== undefined) data.title = String(body.title).trim();
  if (body.slug !== undefined) data.slug = String(body.slug).trim().toLowerCase();
  if (body.category !== undefined) data.category = String(body.category).trim();
  if (body.excerpt !== undefined) data.excerpt = String(body.excerpt).trim().slice(0, 300);
  if (body.content !== undefined) data.content = String(body.content);
  if (body.readingTime !== undefined) data.readingTime = body.readingTime ? Number(body.readingTime) : null;
  if (body.readTime !== undefined) data.readTime = body.readTime ? Number(body.readTime) : null;
  if (body.author !== undefined) data.author = String(body.author).trim();
  if (body.isPublished !== undefined) data.isPublished = Boolean(body.isPublished);
  if (Array.isArray(body.tags)) data.tags = body.tags.map((t) => String(t).trim()).filter(Boolean);

  if (!isUpdate && !data.slug && data.title) {
    data.slug = data.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  }
  return data;
}

// GET /api/resources - Get resources (supports category filter; all=true only for Admin)
router.get('/', optionalAdmin, async (req, res, next) => {
  try {
    const { category, all, includeUnpublished } = req.query;
    const isAdminRequest = Boolean(req.admin) && (all === 'true' || includeUnpublished === 'true');
    const where = {};

    if (!isAdminRequest) where.isPublished = true;
    if (category) where.category = String(category);

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 250);
    const resources = await prisma.resource.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit
    });
    if (!isAdminRequest) {
      res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    }
    res.status(200).json({ success: true, count: resources.length, data: withIds(resources) });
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
      data: pickResourceFields(req.body, false)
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
      data: pickResourceFields(req.body, true)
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
    res.status(200).json({ success: true, message: 'Resource deleted' });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ success: false, error: 'Resource not found' });
    }
    next(error);
  }
});

module.exports = router;
