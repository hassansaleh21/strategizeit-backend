const express = require('express');
const { randomUUID } = require('crypto');
const { collection } = require('../lib/store');
const { emit } = require('../lib/events');
const { requireAuth, requireSuperAdmin } = require('../middleware/auth');

const router = express.Router();
const organizations = collection('organizations');

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function isValidSlug(slug) {
  return typeof slug === 'string' && slug.length > 0 && SLUG_RE.test(slug);
}

function assertSlugUnique(slug, excludeId) {
  const existing = organizations.findOne((o) => o.slug === slug && o.id !== excludeId);
  return !existing;
}

function serialize(org) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    isActive: org.isActive,
    createdAt: org.createdAt,
    updatedAt: org.updatedAt,
  };
}

// POST /organizations (A1-04) - super-admin only
router.post('/', requireAuth, requireSuperAdmin, (req, res) => {
  const { name, slug } = req.body || {};

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'name is required' });
  }
  if (!isValidSlug(slug)) {
    return res.status(422).json({
      error: 'VALIDATION_ERROR',
      message: 'slug must be lowercase alphanumeric characters and hyphens only',
    });
  }
  if (!assertSlugUnique(slug)) {
    return res.status(409).json({ error: 'SLUG_CONFLICT', message: `slug "${slug}" is already in use` });
  }

  const now = new Date().toISOString();
  const org = organizations.insert({
    id: randomUUID(),
    name: name.trim(),
    slug,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  emit('org.created', { orgId: org.id, slug: org.slug, name: org.name });

  return res.status(201).json(serialize(org));
});

// GET /organizations (A1-05) - super-admin list, paginated
router.get('/', requireAuth, requireSuperAdmin, (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 20, 1), 100);

  const all = organizations.all();
  const start = (page - 1) * pageSize;
  const items = all.slice(start, start + pageSize).map(serialize);

  return res.status(200).json({
    items,
    page,
    pageSize,
    total: all.length,
    totalPages: Math.ceil(all.length / pageSize) || 1,
  });
});

// GET /organizations/:id (A1-06)
router.get('/:id', requireAuth, requireSuperAdmin, (req, res) => {
  const org = organizations.findOne((o) => o.id === req.params.id);
  if (!org) return res.status(404).json({ error: 'NOT_FOUND', message: 'organization not found' });
  return res.status(200).json(serialize(org));
});

// PUT /organizations/:id (A1-07) - update name only; slug immutable
router.put('/:id', requireAuth, requireSuperAdmin, (req, res) => {
  const org = organizations.findOne((o) => o.id === req.params.id);
  if (!org) return res.status(404).json({ error: 'NOT_FOUND', message: 'organization not found' });

  const { name, slug } = req.body || {};
  if (slug && slug !== org.slug) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'slug is immutable' });
  }
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'name is required' });
  }

  const updated = organizations.updateOne(
    (o) => o.id === org.id,
    { name: name.trim(), updatedAt: new Date().toISOString() }
  );

  return res.status(200).json(serialize(updated));
});

// PATCH /organizations/:id/deactivate (A1-08)
router.patch('/:id/deactivate', requireAuth, requireSuperAdmin, (req, res) => {
  const org = organizations.findOne((o) => o.id === req.params.id);
  if (!org) return res.status(404).json({ error: 'NOT_FOUND', message: 'organization not found' });

  if (!org.isActive) {
    return res.status(200).json(serialize(org));
  }

  const updated = organizations.updateOne(
    (o) => o.id === org.id,
    { isActive: false, updatedAt: new Date().toISOString() }
  );

  emit('org.deactivated', { orgId: org.id, slug: org.slug });

  return res.status(200).json(serialize(updated));
});

module.exports = { router, isValidSlug, assertSlugUnique };
