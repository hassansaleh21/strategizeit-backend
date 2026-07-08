const express = require('express');
const { collection } = require('../lib/store');

const router = express.Router();
const organizations = collection('organizations');
const users = collection('users');

const INTERNAL_SECRET = process.env.INTERNAL_SECRET || 'dev-internal-secret';

function requireInternal(req, res, next) {
  if (req.headers['x-internal-secret'] !== INTERNAL_SECRET) {
    return res.status(403).json({ error: 'FORBIDDEN', message: 'internal access only' });
  }
  next();
}

router.use(requireInternal);

// Used by auth-service to resolve an org slug to id + active status during login.
router.get('/organizations/by-slug/:slug', (req, res) => {
  const org = organizations.findOne((o) => o.slug === req.params.slug);
  if (!org) return res.status(404).json({ error: 'NOT_FOUND' });
  return res.status(200).json({ id: org.id, slug: org.slug, isActive: org.isActive });
});

// Used by auth-service to resolve a user by org + email during login, and to check
// current active status so deactivation immediately blocks logins.
router.get('/users/by-email', (req, res) => {
  const { orgId, email } = req.query;
  if (!orgId || !email) return res.status(422).json({ error: 'VALIDATION_ERROR' });
  const user = users.findOne((u) => u.orgId === orgId && u.email === email);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND' });
  return res.status(200).json({ id: user.id, orgId: user.orgId, isActive: user.isActive });
});

module.exports = { router, INTERNAL_SECRET };
