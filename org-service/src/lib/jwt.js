const jwt = require('jsonwebtoken');

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

function verify(token) {
  return jwt.verify(token, SECRET);
}

module.exports = { verify, SECRET };
