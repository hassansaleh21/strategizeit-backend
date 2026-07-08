require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const { createProxyMiddleware } = require('http-proxy-middleware');

const { gatewayAuthGuard } = require('./middleware/gatewayAuthGuard');
const { globalExceptionFilter, notFoundHandler } = require('./middleware/globalExceptionFilter');

const AUTH_SERVICE_URL = process.env.AUTH_SERVICE_URL || 'http://localhost:3001';
const ORG_SERVICE_URL = process.env.ORG_SERVICE_URL || 'http://localhost:3002';

const app = express();
app.use(cors());
app.use(morgan('dev'));

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'api-gateway' }));

// Auth is enforced at the gateway before proxying (public routes are allow-listed inside).
app.use('/api/v1', gatewayAuthGuard);

function proxyErrorHandler(err, req, res) {
  // http-proxy-middleware's onError does not chain into Express error middleware,
  // so this mirrors globalExceptionFilter's shape for downstream connectivity failures.
  console.error('[proxy error]', err && err.message ? err.message : err);
  if (res.headersSent) return;
  res.status(503).json({
    error: 'SERVICE_UNAVAILABLE',
    message: 'The downstream service is currently unavailable. Please try again shortly.',
  });
}

// NOTE on pathRewrite: http-proxy-middleware does not reliably use the
// Express-mount-stripped req.url — depending on version/config it may hand
// pathRewrite the FULL original path (e.g. '/api/v1/users/42') or the
// already-stripped remainder (e.g. '/42'). Handle both: if the incoming path still
// carries the gateway-facing mount prefix, strip it ourselves; otherwise it's
// already stripped and we just prepend the downstream service's own prefix.
function mountProxy(mountPath, target, downstreamPrefix) {
  const rewrite = (path) => {
    const remainder = path.startsWith(mountPath) ? path.slice(mountPath.length) : path;
    return `${downstreamPrefix}${remainder}`;
  };

  app.use(
    mountPath,
    createProxyMiddleware({
      target,
      changeOrigin: true,
      pathRewrite: rewrite,
      onError: proxyErrorHandler,
    })
  );
}

// /api/v1/auth/* -> auth-service (A1-G1)
mountProxy('/api/v1/auth', AUTH_SERVICE_URL, '/auth');
// /api/v1/users/* -> org-service (A1-G2)
mountProxy('/api/v1/users', ORG_SERVICE_URL, '/users');
// /api/v1/roles/* -> org-service (A1-G3)
mountProxy('/api/v1/roles', ORG_SERVICE_URL, '/roles');
// /api/v1/groups/* -> org-service (A1-G4)
mountProxy('/api/v1/groups', ORG_SERVICE_URL, '/groups');
// /api/v1/organizations/* -> org-service (A1-G5)
mountProxy('/api/v1/organizations', ORG_SERVICE_URL, '/organizations');

app.use(express.json());
app.use(notFoundHandler);
app.use(globalExceptionFilter);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`api-gateway listening on :${PORT}`);
  console.log(`  -> /api/v1/auth/*          proxied to ${AUTH_SERVICE_URL}`);
  console.log(`  -> /api/v1/users/*         proxied to ${ORG_SERVICE_URL}`);
  console.log(`  -> /api/v1/roles/*         proxied to ${ORG_SERVICE_URL}`);
  console.log(`  -> /api/v1/groups/*        proxied to ${ORG_SERVICE_URL}`);
  console.log(`  -> /api/v1/organizations/* proxied to ${ORG_SERVICE_URL}`);
});
