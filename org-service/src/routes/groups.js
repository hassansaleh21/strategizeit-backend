const express = require('express');
const { randomUUID } = require('crypto');
const { collection } = require('../lib/store');
const { requireAuth, requireOrgContext } = require('../middleware/auth');

const router = express.Router();
const groups = collection('groups');
const groupMembers = collection('groupMembers');
const users = collection('users');

function serialize(group) {
  return {
    id: group.id,
    orgId: group.orgId,
    name: group.name,
    parentId: group.parentId || null,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
  };
}

// Walks up the parent chain starting at startId. Returns true if targetId is found,
// meaning assigning targetId as an ancestor of startId would create a cycle.
function detectCycle(orgId, startGroupId, candidateParentId) {
  if (startGroupId === candidateParentId) return true;
  let current = groups.findOne((g) => g.id === candidateParentId && g.orgId === orgId);
  const seen = new Set();
  while (current) {
    if (current.id === startGroupId) return true;
    if (seen.has(current.id)) return true; // pre-existing cycle guard
    seen.add(current.id);
    if (!current.parentId) break;
    current = groups.findOne((g) => g.id === current.parentId && g.orgId === orgId);
  }
  return false;
}

router.use(requireAuth, requireOrgContext);

// POST /groups (A1-25)
router.post('/', (req, res) => {
  const orgId = req.auth.orgId;
  const { name, parentId } = req.body || {};

  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'name is required' });
  }

  const dup = groups.findOne((g) => g.orgId === orgId && g.name === name.trim());
  if (dup) {
    return res.status(409).json({ error: 'NAME_CONFLICT', message: 'group name already in use in this organization' });
  }

  if (parentId) {
    const parent = groups.findOne((g) => g.id === parentId && g.orgId === orgId);
    if (!parent) {
      return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'parentId does not reference an existing group' });
    }
  }

  const now = new Date().toISOString();
  const group = groups.insert({
    id: randomUUID(),
    orgId,
    name: name.trim(),
    parentId: parentId || null,
    createdAt: now,
    updatedAt: now,
  });

  return res.status(201).json(serialize(group));
});

// GET /groups (A1-26) - paginated, scoped to org
router.get('/', (req, res) => {
  const orgId = req.auth.orgId;
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 20, 1), 100);

  const all = groups.find((g) => g.orgId === orgId);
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

// GET /groups/:groupId
router.get('/:groupId', (req, res) => {
  const group = groups.findOne((g) => g.id === req.params.groupId && g.orgId === req.auth.orgId);
  if (!group) return res.status(404).json({ error: 'NOT_FOUND', message: 'group not found' });
  return res.status(200).json(serialize(group));
});

// PUT /groups/:groupId - rename
router.put('/:groupId', (req, res) => {
  const orgId = req.auth.orgId;
  const group = groups.findOne((g) => g.id === req.params.groupId && g.orgId === orgId);
  if (!group) return res.status(404).json({ error: 'NOT_FOUND', message: 'group not found' });

  const { name } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'name is required' });
  }

  const dup = groups.findOne((g) => g.orgId === orgId && g.name === name.trim() && g.id !== group.id);
  if (dup) {
    return res.status(409).json({ error: 'NAME_CONFLICT', message: 'group name already in use in this organization' });
  }

  const updated = groups.updateOne(
    (g) => g.id === group.id,
    { name: name.trim(), updatedAt: new Date().toISOString() }
  );

  return res.status(200).json(serialize(updated));
});

// DELETE /groups/:groupId - children must be reassigned first
router.delete('/:groupId', (req, res) => {
  const orgId = req.auth.orgId;
  const group = groups.findOne((g) => g.id === req.params.groupId && g.orgId === orgId);
  if (!group) return res.status(404).json({ error: 'NOT_FOUND', message: 'group not found' });

  const children = groups.find((g) => g.parentId === group.id && g.orgId === orgId);
  if (children.length > 0) {
    return res.status(409).json({
      error: 'HAS_CHILDREN',
      message: 'group has child groups that must be reassigned before it can be deleted',
    });
  }

  groups.deleteOne((g) => g.id === group.id);

  // clean up memberships for the deleted group (each call persists to disk).
  let membership = groupMembers.findOne((m) => m.groupId === group.id);
  while (membership) {
    groupMembers.deleteOne((m) => m.id === membership.id);
    membership = groupMembers.findOne((m) => m.groupId === group.id);
  }

  return res.status(204).send();
});

// PUT /groups/:groupId/parent/:parentId - reassign parent with cycle detection
router.put('/:groupId/parent/:parentId', (req, res) => {
  const orgId = req.auth.orgId;
  const { groupId, parentId } = req.params;

  const group = groups.findOne((g) => g.id === groupId && g.orgId === orgId);
  if (!group) return res.status(404).json({ error: 'NOT_FOUND', message: 'group not found' });

  const parent = groups.findOne((g) => g.id === parentId && g.orgId === orgId);
  if (!parent) return res.status(404).json({ error: 'NOT_FOUND', message: 'parent group not found' });

  if (detectCycle(orgId, groupId, parentId)) {
    return res.status(422).json({ error: 'CIRCULAR_HIERARCHY', message: 'assigning this parent would create a cycle' });
  }

  const updated = groups.updateOne(
    (g) => g.id === group.id,
    { parentId, updatedAt: new Date().toISOString() }
  );

  return res.status(200).json(serialize(updated));
});

// GET /groups/:groupId/children (A1-3x)
router.get('/:groupId/children', (req, res) => {
  const orgId = req.auth.orgId;
  const group = groups.findOne((g) => g.id === req.params.groupId && g.orgId === orgId);
  if (!group) return res.status(404).json({ error: 'NOT_FOUND', message: 'group not found' });

  const children = groups.find((g) => g.parentId === group.id && g.orgId === orgId).map(serialize);
  return res.status(200).json({ items: children, total: children.length });
});

// POST /groups/:groupId/users/:userId - add membership
router.post('/:groupId/users/:userId', (req, res) => {
  const orgId = req.auth.orgId;
  const { groupId, userId } = req.params;

  const group = groups.findOne((g) => g.id === groupId && g.orgId === orgId);
  if (!group) return res.status(404).json({ error: 'NOT_FOUND', message: 'group not found' });

  const user = users.findOne((u) => u.id === userId && u.orgId === orgId);
  if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'user not found' });

  const existing = groupMembers.findOne((m) => m.groupId === groupId && m.userId === userId);
  if (existing) return res.status(200).json({ groupId, userId });

  groupMembers.insert({ id: randomUUID(), groupId, userId, orgId, createdAt: new Date().toISOString() });
  return res.status(201).json({ groupId, userId });
});

// DELETE /groups/:groupId/users/:userId - remove membership
router.delete('/:groupId/users/:userId', (req, res) => {
  const { groupId, userId } = req.params;
  const removed = groupMembers.deleteOne((m) => m.groupId === groupId && m.userId === userId);
  if (!removed) return res.status(404).json({ error: 'NOT_FOUND', message: 'membership not found' });
  return res.status(204).send();
});

module.exports = { router, groupsForUser: (orgId, userId) => {
  const memberships = groupMembers.find((m) => m.orgId === orgId && m.userId === userId);
  return memberships
    .map((m) => groups.findOne((g) => g.id === m.groupId))
    .filter(Boolean)
    .map(serialize);
} };
