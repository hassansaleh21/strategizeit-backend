const express = require('express');
const bcrypt = require('bcryptjs');
const { collection } = require('../lib/store');
const { signAccessToken, signRefreshToken, verify } = require('../lib/jwt');
const { INTERNAL_SECRET } = require('./internal');

const router = express.Router();
const credentials = collection('credentials');

const ORG_SERVICE_URL = process.env.ORG_SERVICE_URL || 'http://localhost:3002';

async function fetchOrgBySlug(slug) {
  const resp = await fetch(`${ORG_SERVICE_URL}/internal/organizations/by-slug/${encodeURIComponent(slug)}`, {
    headers: { 'x-internal-secret': INTERNAL_SECRET },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`org-service lookup failed with status ${resp.status}`);
  return resp.json();
}

async function fetchUserByEmail(orgId, email) {
  const resp = await fetch(
    `${ORG_SERVICE_URL}/internal/users/by-email?orgId=${encodeURIComponent(orgId)}&email=${encodeURIComponent(email)}`,
    { headers: { 'x-internal-secret': INTERNAL_SECRET } }
  );
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`org-service lookup failed with status ${resp.status}`);
  return resp.json();
}

function issueTokenPair({ userId, orgId, isSuperAdmin, role }) {
  const payload = { sub: userId, orgId: orgId || null, isSuperAdmin: !!isSuperAdmin, role };
  return {
    accessToken: signAccessToken(payload),
    refreshToken: signRefreshToken(payload),
  };
}

// POST /auth/login
router.post('/login', async (req, res) => {
  const { email, password, orgSlug } = req.body || {};

  if (!email || !password) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'email and password are required' });
  }

  try {
    if (!orgSlug) {
      // Super-admin login path (platform-level, no organization).
      const cred = credentials.findOne((c) => c.email === email && c.isSuperAdmin);
      if (!cred || !bcrypt.compareSync(password, cred.passwordHash)) {
        return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'invalid email or password' });
      }
      const tokens = issueTokenPair({ userId: cred.userId, orgId: null, isSuperAdmin: true, role: 'super-admin' });
      return res.status(200).json(tokens);
    }

    // Organization-scoped user login path.
    const org = await fetchOrgBySlug(orgSlug);
    if (!org) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'invalid email or password' });
    }
    if (!org.isActive) {
      return res.status(403).json({ error: 'ORG_DEACTIVATED', message: 'this organization has been deactivated' });
    }

    const userLookup = await fetchUserByEmail(org.id, email);
    if (!userLookup) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'invalid email or password' });
    }
    if (!userLookup.isActive) {
      return res.status(403).json({ error: 'USER_DEACTIVATED', message: 'this user has been deactivated' });
    }

    const cred = credentials.findOne((c) => c.userId === userLookup.id);
    if (!cred || !bcrypt.compareSync(password, cred.passwordHash)) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'invalid email or password' });
    }

    const tokens = issueTokenPair({ userId: cred.userId, orgId: org.id, isSuperAdmin: false, role: 'user' });
    return res.status(200).json(tokens);
  } catch (e) {
    console.error(e);
    return res.status(502).json({ error: 'UPSTREAM_ERROR', message: 'failed to reach org-service' });
  }
});

// POST /auth/refresh
router.post('/refresh', (req, res) => {
  const { refreshToken } = req.body || {};
  if (!refreshToken) {
    return res.status(422).json({ error: 'VALIDATION_ERROR', message: 'refreshToken is required' });
  }
  try {
    const payload = verify(refreshToken);
    if (payload.type !== 'refresh') {
      return res.status(401).json({ error: 'INVALID_TOKEN', message: 'not a refresh token' });
    }
    const tokens = issueTokenPair({
      userId: payload.sub,
      orgId: payload.orgId,
      isSuperAdmin: payload.isSuperAdmin,
      role: payload.role,
    });
    return res.status(200).json(tokens);
  } catch (e) {
    return res.status(401).json({ error: 'INVALID_TOKEN', message: 'invalid or expired refresh token' });
  }
});

module.exports = { router };
