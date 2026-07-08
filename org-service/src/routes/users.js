const express = require('express');
const { randomUUID } = require('crypto');
const { collection } = require('../lib/store');
const { emit } = require('../lib/events');
const { requireAuth, requireOrgContext } = require('../middleware/auth');
const { INTERNAL_SECRET } = require('./internal');
const { groupsForUser } = require('./groups');

const router = express.Router();
const users = collection('users');

const AUTH_SERVICE_URL = process.env.AUTH_SERVICE_URL || 'http://localhost:3001';

function serialize(user) {
  return {
    id: user.id,
    orgId: user.orgId,
    email: user.email,
    name: user.name,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function createCredential({ userId, orgId, email, password }) {
  const resp = await fetch(`${AUTH_SERVICE_URL}/internal/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-internal-secret': INTERNAL_SECRET },
    body: JSON.stringify({ userId, orgId, email, password }),
  });
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    const err = new Error(body.message || 'failed to create credential');
    err.status = resp.status;
    throw err;
  }
  return resp.json();
}

async function updateCredentialPassword(userId, password) {
  const resp = await fetch(`${AUTH_SERVICE_URL}/internal/credentials/${userId}/password`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'x-internal-secret': INTERNAL_SECRET },
    body: JSON.stringify({ password }),
  });
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    const err = new Error(body.message || 'failed to update credential');
    err.status = resp.status;
    throw err;
  }
  return resp.json();
}

// All routes below require an authenticated caller with an org context (orgId from JWT).
router.use(requireAuth, requireOrgContext);

// POST /users (A1-09)
router.post('/', async (req, res) => {
  const { email, name, password } = req.body || {};
  const orgId = req.auth.orgId;

  if (!isValidEmail(email)) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'a valid email is required' });
  }
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'name is required' });
  }
  if (!password || typeof password !== 'string' || password.length < 8) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'password must be at least 8 characters' });
  }

  const existing = users.findOne((u) => u.orgId === orgId && u.email === email);
  if (existing) {
    return res.status(409).json({ error: 'EMAIL_CONFLICT', message: 'email already in use in this organization' });
  }

  const now = new Date().toISOString();
  const user = users.insert({
    id: randomUUID(),
    orgId,
    email,
    name: name.trim(),
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  try {
    await createCredential({ userId: user.id, orgId, email, password });
  } catch (e) {
    users.deleteOne((u) => u.id === user.id);
    return res.status(502).json({ error: 'CREDENTIAL_CREATION_FAILED', message: e.message });
  }

  emit('user.created', { userId: user.id, orgId, email: user.email });

  return res.status(201).json(serialize(user));
});

// GET /users (A1-10) - paginated, scoped to orgId from JWT
router.get('/', (req, res) => {
  const orgId = req.auth.orgId;
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 20, 1), 100);

  const all = users.find((u) => u.orgId === orgId);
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

// GET /users/me (A1-11) - most-called endpoint, keep this lookup O(1)-ish
router.get('/me', (req, res) => {
  const user = users.findOne((u) => u.id === req.auth.userId && u.orgId === req.auth.orgId);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'user not found' });
  return res.status(200).json(serialize(user));
});

// GET /users/:id (A1-12)
router.get('/:id', (req, res) => {
  const user = users.findOne((u) => u.id === req.params.id && u.orgId === req.auth.orgId);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'user not found' });
  return res.status(200).json(serialize(user));
});

// PUT /users/:id (A1-13) - profile update
router.put('/:id', (req, res) => {
  const user = users.findOne((u) => u.id === req.params.id && u.orgId === req.auth.orgId);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'user not found' });

  const { name } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'name is required' });
  }

  const updated = users.updateOne(
    (u) => u.id === user.id,
    { name: name.trim(), updatedAt: new Date().toISOString() }
  );

  return res.status(200).json(serialize(updated));
});

// PATCH /users/:id/deactivate (A1-14)
router.patch('/:id/deactivate', (req, res) => {
  const user = users.findOne((u) => u.id === req.params.id && u.orgId === req.auth.orgId);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'user not found' });

  const updated = users.updateOne(
    (u) => u.id === user.id,
    { isActive: false, updatedAt: new Date().toISOString() }
  );

  emit('user.deactivated', { userId: user.id, orgId: user.orgId });

  return res.status(200).json(serialize(updated));
});

// PUT /users/:id/password (A1-15)
router.put('/:id/password', async (req, res) => {
  const user = users.findOne((u) => u.id === req.params.id && u.orgId === req.auth.orgId);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'user not found' });

  const { password } = req.body || {};
  if (!password || typeof password !== 'string' || password.length < 8) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'password must be at least 8 characters' });
  }

  try {
    await updateCredentialPassword(user.id, password);
  } catch (e) {
    return res.status(502).json({ error: 'CREDENTIAL_UPDATE_FAILED', message: e.message });
  }

  return res.status(200).json({ message: 'password updated' });
});

// GET /users/:id/groups (A1-35)
router.get('/:id/groups', (req, res) => {
  const user = users.findOne((u) => u.id === req.params.id && u.orgId === req.auth.orgId);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'user not found' });
  const items = groupsForUser(req.auth.orgId, user.id);
  return res.status(200).json({ items, total: items.length });
});

module.exports = { router };
