const jwt = require('jsonwebtoken');

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const ACCESS_TTL = process.env.ACCESS_TOKEN_TTL || '15m';
const REFRESH_TTL = process.env.REFRESH_TOKEN_TTL || '7d';

function signAccessToken(payload) {
  return jwt.sign(payload, SECRET, { expiresIn: ACCESS_TTL });
}

function signRefreshToken(payload) {
  return jwt.sign({ ...payload, type: 'refresh' }, SECRET, { expiresIn: REFRESH_TTL });
}

function verify(token) {
  return jwt.verify(token, SECRET);
}

module.exports = { signAccessToken, signRefreshToken, verify, SECRET };
