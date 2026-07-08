const express = require('express');
const { randomUUID } = require('crypto');
const { collection } = require('../lib/store');
const { requireAuth, requireOrgContext } = require('../middleware/auth');

// NOTE: Roles were referenced by the API gateway proxy spec (/api/v1/roles/*) but no
// detailed acceptance criteria were provided for this milestone. This is a minimal,
// org-scoped CRUD stub so the route is wired end-to-end; extend as requirements land.

const router = express.Router();
const roles = collection('roles');

function serialize(role) {
  return { id: role.id, orgId: role.orgId, name: role.name, createdAt: role.createdAt };
}

router.use(requireAuth, requireOrgContext);

router.post('/', (req, res) => {
  const { name } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'name is required' });
  }
  const role = roles.insert({
    id: randomUUID(),
    orgId: req.auth.orgId,
    name: name.trim(),
    createdAt: new Date().toISOString(),
  });
  return res.status(201).json(serialize(role));
});

router.get('/', (req, res) => {
  const items = roles.find((r) => r.orgId === req.auth.orgId).map(serialize);
  return res.status(200).json({ items, total: items.length });
});

module.exports = { router };
