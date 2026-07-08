const jwt = require('jsonwebtoken');

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

// Routes that must be reachable without a token. NOTE: this middleware is mounted as
// `app.use('/api/v1', gatewayAuthGuard)`, and Express strips the '/api/v1' mount
// prefix from req.path/req.url for anything running inside that mount (same behavior
// as a sub-router) - so these paths intentionally do NOT include the '/api/v1' prefix.
const PUBLIC_ROUTES = [
  { method: 'POST', path: '/auth/login' },
  { method: 'POST', path: '/auth/refresh' },
];

function isPublic(req) {
  return PUBLIC_ROUTES.some((r) => r.method === req.method && req.path === r.path);
}

function gatewayAuthGuard(req, res, next) {
  if (isPublic(req)) return next();

  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing or invalid Authorization header' });
  }

  try {
    const payload = jwt.verify(token, SECRET);
    // Inject identity headers for downstream services.
    req.headers['x-user-id'] = payload.sub || '';
    req.headers['x-org-id'] = payload.orgId || '';
    req.headers['x-is-super-admin'] = payload.isSuperAdmin ? 'true' : 'false';
    req.headers['x-role'] = payload.role || 'user';
    next();
  } catch (e) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or expired token' });
  }
}

module.exports = { gatewayAuthGuard, isPublic };
