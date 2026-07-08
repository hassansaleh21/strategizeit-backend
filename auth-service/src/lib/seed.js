const bcrypt = require('bcryptjs');
const { randomUUID } = require('crypto');
const { collection } = require('./store');

function seedSuperAdmin() {
  const credentials = collection('credentials');
  const email = process.env.SUPERADMIN_EMAIL || 'superadmin@platform.local';
  const password = process.env.SUPERADMIN_PASSWORD || 'SuperAdmin123';

  const existing = credentials.findOne((c) => c.isSuperAdmin && c.email === email);
  if (existing) return;

  credentials.insert({
    id: randomUUID(),
    userId: randomUUID(),
    orgId: null,
    email,
    passwordHash: bcrypt.hashSync(password, 10),
    isSuperAdmin: true,
    createdAt: new Date().toISOString(),
  });

  console.log(`[seed] bootstrap super-admin created: ${email} / ${password}`);
}

module.exports = { seedSuperAdmin };
