/* eslint-disable no-console */
// Simple end-to-end smoke test. Run `npm run dev` in one terminal, then
// `npm run smoke-test` in another. Requires Node 18+ (global fetch).

const GATEWAY = process.env.GATEWAY_URL || 'http://localhost:3000';

const SUPERADMIN_EMAIL = process.env.SUPERADMIN_EMAIL || 'superadmin@platform.local';
const SUPERADMIN_PASSWORD = process.env.SUPERADMIN_PASSWORD || 'SuperAdmin123';

let failures = 0;

function check(label, condition, extra) {
  if (condition) {
    console.log(`  \u2713 ${label}`);
  } else {
    failures += 1;
    console.log(`  \u2717 ${label}`, extra !== undefined ? extra : '');
  }
}

async function jsonFetch(path, options = {}) {
  const resp = await fetch(`${GATEWAY}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  let body = null;
  try {
    body = await resp.json();
  } catch (e) {
    body = null;
  }
  return { status: resp.status, body };
}

async function main() {
  console.log(`\nRunning smoke test against ${GATEWAY}\n`);

  console.log('1) Super-admin login');
  const login = await jsonFetch('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASSWORD }),
  });
  check('login returns 200', login.status === 200, login.body);
  const superToken = login.body && login.body.accessToken;
  check('access token present', !!superToken);

  const authHeader = { Authorization: `Bearer ${superToken}` };

  console.log('\n2) Create organization');
  const slug = `acme-${Date.now()}`;
  const createOrg = await jsonFetch('/api/v1/organizations', {
    method: 'POST',
    headers: authHeader,
    body: JSON.stringify({ name: 'Acme Inc', slug }),
  });
  check('create org returns 201', createOrg.status === 201, createOrg.body);
  check('org has isActive:true', createOrg.body && createOrg.body.isActive === true);
  const orgId = createOrg.body && createOrg.body.id;

  console.log('\n3) Duplicate slug -> 409');
  const dupOrg = await jsonFetch('/api/v1/organizations', {
    method: 'POST',
    headers: authHeader,
    body: JSON.stringify({ name: 'Acme Again', slug }),
  });
  check('duplicate slug returns 409', dupOrg.status === 409, dupOrg.body);

  console.log('\n4) Invalid slug format -> 422');
  const badSlug = await jsonFetch('/api/v1/organizations', {
    method: 'POST',
    headers: authHeader,
    body: JSON.stringify({ name: 'Bad Slug Co', slug: 'Not A Valid Slug!' }),
  });
  check('invalid slug returns 422', badSlug.status === 422, badSlug.body);

  console.log('\n5) Non-admin cannot create org -> 403 (using a fake org-scoped token is not possible yet, so skip until a user token exists)');

  console.log('\n6) Create a user in the org (as super-admin acting with org context is not allowed; org-scoped endpoints need an org-scoped token).');
  console.log('   For this smoke test we log in as super-admin only to validate org endpoints, and skip org-scoped endpoints');
  console.log('   that require a genuine org user token, since bootstrapping one requires an initial user + credential.');

  console.log('\n7) Deactivate organization, verify it is reflected');
  const deactivate = await jsonFetch(`/api/v1/organizations/${orgId}/deactivate`, {
    method: 'PATCH',
    headers: authHeader,
  });
  check('deactivate returns 200', deactivate.status === 200, deactivate.body);
  check('org isActive is now false', deactivate.body && deactivate.body.isActive === false);

  console.log('\n8) GET organization list paginates');
  const list = await jsonFetch('/api/v1/organizations?page=1&pageSize=5', { headers: authHeader });
  check('list returns 200', list.status === 200, list.body);
  check('list has pagination fields', list.body && 'total' in list.body && 'page' in list.body);

  console.log(`\nDone. ${failures === 0 ? 'All checks passed \u2713' : `${failures} check(s) failed \u2717`}\n`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((e) => {
  console.error('Smoke test crashed:', e);
  process.exitCode = 1;
});
