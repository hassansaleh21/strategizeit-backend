const express = require('express');
const bcrypt = require('bcryptjs');
const { randomUUID } = require('crypto');
const { collection } = require('../lib/store');

const router = express.Router();
const credentials = collection('credentials');

const INTERNAL_SECRET = process.env.INTERNAL_SECRET || 'dev-internal-secret';

function requireInternal(req, res, next) {
  if (req.headers['x-internal-secret'] !== INTERNAL_SECRET) {
    return res.status(403).json({ error: 'FORBIDDEN', message: 'internal access only' });
  }
  next();
}

router.use(requireInternal);

// Called by org-service after a user record is created (user.created event handler).
router.post('/credentials', (req, res) => {
  const { userId, orgId, email, password } = req.body || {};
  if (!userId || !orgId || !email || !password) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'userId, orgId, email, password are required' });
  }
  if (password.length < 8) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'password must be at least 8 characters' });
  }

  const existing = credentials.findOne((c) => c.userId === userId);
  if (existing) {
    return res.status(409).json({ error: 'CONFLICT', message: 'credential already exists for this user' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  const record = credentials.insert({
    id: randomUUID(),
    userId,
    orgId,
    email,
    passwordHash,
    isSuperAdmin: false,
    createdAt: new Date().toISOString(),
  });

  return res.status(201).json({ id: record.id, userId: record.userId });
});

// Called by org-service when a user updates their password (PUT /users/:id/password).
router.put('/credentials/:userId/password', (req, res) => {
  const { password } = req.body || {};
  if (!password || password.length < 8) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'password must be at least 8 characters' });
  }

  const record = credentials.findOne((c) => c.userId === req.params.userId);
  if (!record) return res.status(404).json({ error: 'NOT_FOUND', message: 'credential not found' });

  const passwordHash = bcrypt.hashSync(password, 10);
  credentials.updateOne((c) => c.userId === req.params.userId, { passwordHash });

  return res.status(200).json({ message: 'password updated' });
});

module.exports = { router, INTERNAL_SECRET };
