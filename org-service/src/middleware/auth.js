const { verify } = require('../lib/jwt');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing or invalid Authorization header' });
  }
  try {
    const payload = verify(token);
    req.auth = {
      userId: payload.sub,
      orgId: payload.orgId || null,
      isSuperAdmin: !!payload.isSuperAdmin,
      role: payload.role || 'user',
    };
    next();
  } catch (e) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or expired token' });
  }
}

function requireSuperAdmin(req, res, next) {
  if (!req.auth || !req.auth.isSuperAdmin) {
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Super-admin privileges required' });
  }
  next();
}

// Requires a caller to be scoped to an organization, used for org-scoped resources
// like users/groups/roles. Regular users always get orgId from their own JWT (never
// from client input). Super-admin tokens carry no orgId (they are platform-level), so
// as a bootstrap path (e.g. provisioning the first user in a brand-new org) a
// super-admin may act on a specific org by passing orgId explicitly via body/query.
function requireOrgContext(req, res, next) {
  if (req.auth && req.auth.isSuperAdmin) {
    const orgId = (req.body && req.body.orgId) || (req.query && req.query.orgId);
    if (!orgId) {
      return res.status(422).json({
        error: 'VALIDATION_ERROR',
        message: 'orgId is required (body.orgId or ?orgId=) when acting as a super-admin on organization-scoped resources',
      });
    }
    req.auth.orgId = orgId;
    return next();
  }
  if (!req.auth || !req.auth.orgId) {
    return res.status(403).json({ error: 'FORBIDDEN', message: 'Organization context required' });
  }
  next();
}

module.exports = { requireAuth, requireSuperAdmin, requireOrgContext };
