// Express error-handling middleware (4-arg signature required by Express).
// Catches errors raised in the gateway itself, plus proxy errors (e.g. downstream
// service unreachable) forwarded here via the proxy's onError hook.
// eslint-disable-next-line no-unused-vars
function globalExceptionFilter(err, req, res, next) {
  console.error('[gateway error]', err && err.message ? err.message : err);

  if (res.headersSent) {
    return next(err);
  }

  if (err && (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET' || err.code === 'ENOTFOUND')) {
    return res.status(503).json({
      error: 'SERVICE_UNAVAILABLE',
      message: 'The downstream service is currently unavailable. Please try again shortly.',
    });
  }

  const status = err && err.status ? err.status : 500;
  return res.status(status).json({
    error: 'GATEWAY_ERROR',
    message: (err && err.message) || 'An unexpected error occurred at the gateway',
  });
}

function notFoundHandler(req, res) {
  res.status(404).json({ error: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` });
}

module.exports = { globalExceptionFilter, notFoundHandler };
