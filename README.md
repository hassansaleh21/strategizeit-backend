# Multi-Tenant Platform (Phase 1)

Three runnable Node.js/Express services implementing the Phase-1 backend:

```
api-gateway   (:3000)  -> proxies /api/v1/* to the two services below, verifies JWT
auth-service  (:3001)  -> login/refresh, credential storage (bcrypt password hashes)
org-service   (:3002)  -> organizations, users, groups, roles
```

No external database is required. Each service persists to a local JSON file under
its own `data/db.json`, so the whole thing runs with just `npm install` — no
Postgres/Mongo/Docker/native build tools needed. (Swap `src/lib/store.js` for a real
DB layer later; the collection-style API — `find/findOne/insert/updateOne/deleteOne`
— is intentionally small so that's a contained change.)

Services talk to each other over plain HTTP using a shared `INTERNAL_SECRET` header
(`x-internal-secret`) on endpoints under `/internal/*`, which are **not** exposed
through the gateway.

## 1. Install

```bash
npm run install:all
```

This installs each service's dependencies plus the root `concurrently` dev dependency.
(Equivalent to running `npm install` in `auth-service/`, `org-service/`,
`api-gateway/`, and the repo root.)

## 2. Run

```bash
npm run dev
```

Starts all three services together (auth on :3001, org on :3002, gateway on :3000),
color-coded in one terminal. Use `npm start` for the non-watch version.

On first boot, `auth-service` seeds a bootstrap super-admin credential if none exists:

```
email:    superadmin@platform.local
password: SuperAdmin123
```

(Override via `SUPERADMIN_EMAIL` / `SUPERADMIN_PASSWORD` in `auth-service/.env`.)

## 3. Verify

```bash
npm run smoke-test
```

Runs an end-to-end check through the gateway: super-admin login, org creation,
duplicate-slug 409, invalid-slug 422, deactivation, and pagination.

## Configuration

Every service ships with a working `.env` (copied from `.env.example`) using shared
defaults so the three processes can talk to each other out of the box:

| Var | Used by | Purpose |
|---|---|---|
| `JWT_SECRET` | all three | must match across services (gateway + org-service verify tokens auth-service issues) |
| `INTERNAL_SECRET` | auth-service, org-service | must match — guards service-to-service `/internal/*` calls |
| `AUTH_SERVICE_URL` / `ORG_SERVICE_URL` | gateway, and cross-service calls | where to reach each other |

**Change these secrets before deploying anywhere real.**

## Auth model

- **Super-admin**: a platform-level credential (`orgId: null`, `isSuperAdmin: true`).
  Logs in via `POST /auth/login` with no `orgSlug`. Can manage organizations.
- **Org user**: created via `POST /users` (scoped to an org). Logs in via
  `POST /auth/login` with `email`, `password`, and `orgSlug`. Gets a JWT carrying
  `orgId`, which every org-scoped endpoint (`/users`, `/groups`, `/roles`) trusts
  implicitly — **a regular user's `orgId` always comes from their JWT, never from
  request input.**
- **Bootstrap gap**: a brand-new org has zero users, and a super-admin's JWT has no
  `orgId`. So, as a one-time exception, a super-admin *may* act on org-scoped
  endpoints by passing `orgId` explicitly (`?orgId=` on GET, `orgId` in the JSON body
  on POST) to provision that org's first user. Regular users never get this option.
- Access tokens expire in 15m, refresh tokens in 7d (`ACCESS_TOKEN_TTL` /
  `REFRESH_TOKEN_TTL`). There's no token revocation list — a deactivated user's
  existing access token simply expires naturally, and every *login* re-checks the
  user's and org's `isActive` flags live against org-service, so deactivation blocks
  new sessions immediately even though an already-issued token isn't revoked.

## Full walkthrough (curl)

```bash
BASE=http://localhost:3000/api/v1

# 1. Super-admin login
SUPER_TOKEN=$(curl -s -X POST $BASE/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"superadmin@platform.local","password":"SuperAdmin123"}' | jq -r .accessToken)

# 2. Create an organization (super-admin only; 403 for anyone else)
curl -s -X POST $BASE/organizations \
  -H "Authorization: Bearer $SUPER_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Acme Inc","slug":"acme"}'
# -> 201 {id, name, slug, isActive:true, createdAt}

ORG_ID=<paste id from above>

# 3. Duplicate slug -> 409, bad format -> 422
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/organizations \
  -H "Authorization: Bearer $SUPER_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Dup","slug":"acme"}'                 # 409
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/organizations \
  -H "Authorization: Bearer $SUPER_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Bad","slug":"Not Valid!"}'            # 422

# 4. Bootstrap the org's first user (super-admin passes orgId explicitly)
curl -s -X POST "$BASE/users?orgId=$ORG_ID" \
  -H "Authorization: Bearer $SUPER_TOKEN" -H 'Content-Type: application/json' \
  -d "{\"orgId\":\"$ORG_ID\",\"email\":\"alice@acme.com\",\"name\":\"Alice\",\"password\":\"password123\"}"
# -> 201 user (this also creates her credential in auth-service via an internal call)

# 5. She logs in with her own org-scoped token from here on
USER_TOKEN=$(curl -s -X POST $BASE/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"alice@acme.com","password":"password123","orgSlug":"acme"}' | jq -r .accessToken)

curl -s $BASE/users/me -H "Authorization: Bearer $USER_TOKEN"

# 6. Groups
curl -s -X POST $BASE/groups -H "Authorization: Bearer $USER_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Engineering"}'
curl -s -X POST $BASE/groups -H "Authorization: Bearer $USER_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Backend"}'
# PUT .../parent/... to nest Backend under Engineering; a cycle attempt -> 422

# 7. Deactivate the org -> logins for its users now fail with 403
curl -s -X PATCH $BASE/organizations/$ORG_ID/deactivate -H "Authorization: Bearer $SUPER_TOKEN"
curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"alice@acme.com","password":"password123","orgSlug":"acme"}'  # 403
```

## Endpoint reference

### Gateway (`:3000`, prefix `/api/v1`)
Public (no JWT required): `POST /auth/login`, `POST /auth/refresh`.
Everything else requires `Authorization: Bearer <token>`; the gateway injects
`X-User-Id`, `X-Org-Id`, `X-Is-Super-Admin`, `X-Role` headers for the downstream
service (org-service/auth-service independently re-verify the JWT themselves too).

| Prefix | Proxies to |
|---|---|
| `/api/v1/auth/*` | auth-service `/auth/*` |
| `/api/v1/users/*` | org-service `/users/*` |
| `/api/v1/roles/*` | org-service `/roles/*` |
| `/api/v1/groups/*` | org-service `/groups/*` |
| `/api/v1/organizations/*` | org-service `/organizations/*` |

### Organizations (super-admin only)
- `POST /organizations` — 201, 409 dup slug, 422 bad slug, 403 non-admin
- `GET /organizations` — paginated list (`?page=&pageSize=`)
- `GET /organizations/:id`
- `PUT /organizations/:id` — updates `name` only; `slug` is immutable (422 if changed)
- `PATCH /organizations/:id/deactivate` — sets `isActive:false`, emits `org.deactivated`

### Users (org-scoped)
- `POST /users` — email unique per org, password ≥ 8 chars, emits `user.created`,
  triggers credential creation in auth-service
- `GET /users` — paginated, scoped to caller's `orgId`
- `GET /users/me`
- `GET /users/:id`
- `PUT /users/:id` — updates `name`
- `PATCH /users/:id/deactivate` — emits `user.deactivated`; blocks future logins
- `PUT /users/:id/password` — ≥ 8 chars, relayed to auth-service
- `GET /users/:id/groups`

### Groups (org-scoped)
- `POST /groups`, `GET /groups`, `GET /groups/:id`, `PUT /groups/:id`,
  `DELETE /groups/:id` (409 if it still has child groups)
- `PUT /groups/:groupId/parent/:parentId` — 422 on circular hierarchy
- `GET /groups/:groupId/children`
- `POST /groups/:groupId/users/:userId`, `DELETE /groups/:groupId/users/:userId`

### Roles (org-scoped)
Minimal `POST /roles` / `GET /roles` stub — the gateway route was specified for
Phase 1 but no detailed acceptance criteria were provided yet; extend as needed.

## Events

`org.created`, `org.deactivated`, `user.created`, `user.deactivated` are emitted via
an in-process `EventEmitter` in org-service and written to an `events` collection
(`org-service/data/db.json`) as a lightweight audit log — swap `src/lib/events.js`
for a real broker (SQS/Kafka/NATS/etc.) later without touching call sites, since
every controller only calls `emit(type, payload)`.

`user.created` additionally makes a synchronous HTTP call from org-service to
auth-service's internal endpoint to create the credential record, since the
password itself must live only in auth-service.

## Known simplifications (given the scope of this ticket)

- No role/permission model within an org yet (`roles` is a stub) — any authenticated
  org member can currently manage users/groups in their org.
- Persistence is a local JSON file per service, not a real database — fine for
  running/demoing this locally, swap out `lib/store.js` before production use.
- No distributed tracing/structured logging beyond `morgan` request logs and
  `console.log`/`console.error`.
