# Allergy School — Phase 2 Report: Backend Foundation

**Status:** complete at a stable checkpoint. Lint, format check, typecheck, 111 tests and the build pass locally. The work is committed to a local git repository only. **Nothing has been pushed**, because no GitHub repository is connected yet (decision D8).

## 1. Decisions applied (defaults from Phase 1 §12.1)

No decisions were supplied, so the documented defaults apply. Any of them can be changed later. None of them is hard to reverse at this stage.

| # | Decision | Applied default | Effect in Phase 2 |
|---|---|---|---|
| D1 | AI provider | Mock provider plus one real adapter, built in Phase 5 | None yet. The AI grounding and validation logic was ported and tested without any model calls. |
| D2 | Hosting | MongoDB Atlas, AWS, S3 | Config is environment-driven; MinIO stands in for S3 locally |
| D3 | Email | SES or Postmark in production, Mailpit in dev | SMTP via nodemailer (works with both) |
| D4 | Push | FCM | None yet (Phase 9) |
| D5 | SSO | Deferred | The auth design leaves room for OIDC |
| D6 | Languages | The prototype's 11 (ar and ur are RTL) | `LANGUAGES` in `packages/shared` |
| D7 | Name | "Allergy School" | Used in emails and docs |
| D8 | Repository | **None provided** | Committed locally on `main` only. **Not pushed.** |

## 2. What was built

**Monorepo and tooling**
- npm workspaces: `server`, `packages/shared`.
- ESLint 9 with `eslint-plugin-security`, Prettier, and `tsc --checkJs` over JSDoc types.
- Vitest, with an in-memory MongoDB replica set so transactions are tested for real.
- GitHub Actions CI: lint, format check, typecheck, test, build, and a gitleaks secret scan.
- `infra/docker-compose.yml`: MongoDB 7 single-node replica set, Mailpit, MinIO.

**Server core**
- Fail-fast environment validation. Error messages name variables, never values. Production needs JWT keys and secure cookies.
- pino logging with redaction (authorization, cookies, passwords, tokens).
- A standard response envelope: `{data}`, `{data, meta}` or `{error: {code, message, details, requestId}}`.
- helmet, a CORS allowlist, and a per-IP rate limiter (strict on auth routes).
- A route DSL. Every route declares its access level: `public`, `user`, `school` or `platform`.
  - School routes must sit under `/schools/:schoolId` and declare catalog permissions. Registration fails otherwise.
  - The same registry generates the OpenAPI 3.1 document (`/api/v1/openapi.json`, plus Swagger UI in dev) and drives the permission-coverage tests.

**Tenancy and data safety**
- `tenantScoped` Mongoose plugin: adds `schoolId` and **throws** on any query, update, delete or aggregate without a school filter, unless explicitly marked `crossTenant`.
- `softDelete` and `auditFields` plugins.
- Schemas reject unknown fields (`strict: 'throw'`).
- Request bodies containing `$`-prefixed or dotted keys are rejected.

**Auth**
- Access tokens: 15-minute EdDSA (Ed25519) JWTs.
- Refresh tokens: opaque 30-day tokens with a 90-day absolute cap, stored only as SHA-256 hashes and grouped into session families.
  - Each refresh rotates the token through an atomic claim.
  - **Reusing a rotated token revokes the whole session** and emails the user a security alert.
- Delivery: web clients get the refresh token in an httpOnly, SameSite=Strict cookie on `/api/v1/auth`, and cookie use requires `X-Requested-With` plus an allowed Origin (CSRF protection). Mobile clients (`X-Client: ios|android`) get it in the response body.
- Login: argon2id hashing; lockout after 5 failures for 15 minutes; one generic error message, so responses don't reveal which emails exist.
- Email verification, forgot/reset password (resetting signs out every session), and change password (keeps the current session).
- Session management: list sessions, revoke one, log out, log out everywhere (`tokenVersion` invalidates outstanding access tokens).
- Open registration is off by default. Accounts come from invitations.

**Schools, members, roles and invitations**
- Platform onboarding: in one transaction, a super admin creates the school (status `onboarding`), its subscription, and the first-admin invitation. The school activates when that admin accepts.
- Invitations: single-use hashed tokens that expire after 7 days. They can be previewed, accepted, revoked or re-sent (re-sending invalidates the earlier link).
  - A new email creates a verified account.
  - An existing account must be signed in as that same email to accept.
- Members: list, view and update (roles, title, assignments, permission overrides) and deactivate/reactivate.
  - Guards: `SELF_DEMOTION`, `SELF_DEACTIVATION`, `LAST_ADMIN`.
  - The guardian role cannot be combined with staff roles.
  - Overrides require `role.manage`.
- Roles: 5 system roles (school_admin, nurse, teacher, cafeteria, guardian) over a catalog of 38 permissions. Schools can also define custom roles.
- Audit log: append-only (any update, delete or re-save throws). It is written for auth, member, invitation, role, school and platform actions, and can be queried per school and platform-wide.

**Parity gate (prototype logic ported)**
- All of the prototype's pure business logic was ported to `server/src/modules/*/domain/`: allergy matching, label review, cafeteria decisions, emergency guide, role briefing, plan translation, plan Q&A, staff plan explanation, incident review, activity summary and insights, and operational task validation, blockers and priority.
- The prototype's tests were ported assertion for assertion.
- The prototype's role-check functions were replaced by the permission catalog. A parity test proves the same allow/deny outcomes.

**Scripts**
- `npm run build`: writes `docs/api/openapi.json`.
- `npm run seed:dev`: development only and refuses production. It creates a fictional school with one user per role, using `SEED_PASSWORD` and the reserved `example.test` domain. It can be re-run safely.
- `npm run create-super-admin -w server -- <email>`: promotes an existing account, or creates one with the password from `SUPER_ADMIN_PASSWORD`.

## 3. Database changes (new collections)

| Collection | Tenant-scoped | Key indexes |
|---|---|---|
| `users` | No (global identity) | `email` unique |
| `refreshtokens` | No (per user) | `tokenHash` unique; `{userId, revokedAt, rotatedAt}`; TTL on `expiresAt` + 7 days |
| `authtokens` (verify/reset) | No | `tokenHash` unique; TTL on `expiresAt` + 1 day |
| `schools` | Root of tenancy | `slug` unique; `status` |
| `schoolsubscriptions` | Yes | `schoolId` unique |
| `schoolmemberships` | Yes | `{schoolId, userId}` unique; `{userId, status}`; `{schoolId, roles, status}` |
| `invitations` | Yes | `tokenHash` unique; `{schoolId, email, acceptedAt, revokedAt}` |
| `roles` (custom) | Yes | `{schoolId, key}` unique |
| `permissions` (catalog mirror, synced at start) | No | `key` unique |
| `auditlogs` | `schoolId` optional (null for platform/auth events) | `{schoolId, createdAt}`; `{entity.type, entity.id}`; `{actorId, createdAt}` |

Transactions are used for onboarding, invitation acceptance, member updates and status changes. They need a replica set: docker-compose and the test harness both provide one.

## 4. API (all under `/api/v1`; 32 paths, 40 operations)

| Area | Endpoints |
|---|---|
| Health | `GET /health`, `GET /health/ready`, `GET /openapi.json` |
| Auth (public) | `POST /auth/register` (403 unless enabled), `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/verify-email`, `/auth/resend-verification`, `/auth/forgot-password`, `/auth/reset-password` |
| Auth (signed in) | `POST /auth/logout-all`, `GET /auth/sessions`, `DELETE /auth/sessions/{sessionId}` |
| Me | `GET`/`PATCH /me`, `GET /me/memberships` (with resolved permissions per school), `POST /me/change-password` |
| Invitations (public) | `GET /invitations/{token}`, `POST /invitations/{token}/accept` |
| School | `GET`/`PATCH /schools/{schoolId}` |
| Members | `GET /schools/{schoolId}/members`, `GET`/`PATCH …/members/{membershipId}`, `POST …/deactivate`, `POST …/reactivate` |
| Invitations (school) | `GET`/`POST /schools/{schoolId}/invitations`, `POST …/{invitationId}/revoke`, `POST …/{invitationId}/resend` |
| Roles | `GET`/`POST /schools/{schoolId}/roles`, `PATCH`/`DELETE …/roles/{roleId}` |
| Audit | `GET /schools/{schoolId}/audit-logs` (cursor pagination) |
| Platform (super admin; 404 for everyone else) | `POST`/`GET /platform/schools`, `GET`/`PATCH /platform/schools/{id}`, `GET /platform/users`, `PATCH /platform/users/{id}`, `GET /platform/audit-logs` |

Error codes: `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `SESSION_REVOKED` and `INVALID_CREDENTIALS` (401); `FORBIDDEN`, `EMAIL_NOT_VERIFIED` and `CSRF_REJECTED` (403); `NOT_FOUND` and `INVITATION_INVALID` (404); `ALREADY_MEMBER`, `SIGN_IN_REQUIRED`, `SLUG_TAKEN`, `LAST_ADMIN`, `SELF_DEMOTION`, `SELF_DEACTIVATION` and `ROLE_IN_USE` (409); `VALIDATION_FAILED` (422); `RATE_LIMITED` (429).

## 5. Test results

| Check | Result |
|---|---|
| `npm run lint` | Pass (0 errors, 0 warnings) |
| `npm run format:check` | Pass |
| `npm run typecheck` (`tsc --checkJs`) | Pass |
| `npm test` | **111 of 111 pass**, in 18 files |
| `npm run build` | Pass: OpenAPI 3.1.0, 32 paths, 40 operations |
| Seed and super-admin scripts | Smoke-tested against a temporary replica set: seeding twice is safe, production and missing-password cases are refused, the super-admin create/promote/invalid-email paths all behave correctly |

What the tests cover:

- **Parity, 63 tests across 15 files.** All prototype logic tests, plus the permission-parity test.
- **Auth, 24 tests.**
  - Token handling: web cookie vs mobile body delivery; missing, malformed, forged and expired tokens; refresh rotation; reuse revocation with an alert email; concurrent rotation; expired refresh tokens.
  - Login: generic credential errors, lockout, unverified email, deactivated users, strict body validation and operator injection.
  - CSRF on cookie refresh.
  - Session lifecycle: logout, logout-all, session list and revoke, and revoking another user's session.
  - Email flows: verify, reset (which signs out sessions), change password.
  - Closed registration and rate limiting.
- **Tenancy and RBAC, 18 tests.**
  - Cross-school access returns 404 on 5 route groups; cross-school member reads and writes are blocked.
  - Deactivated memberships and suspended schools are refused, and query strings shaped like operators are rejected.
  - The tenant plugin throws on unscoped find, count, updateMany and aggregate.
  - Permission checks: teacher 403s, grant/deny overrides, and `/me/memberships`.
  - Member guards: self-demotion, self-deactivation, last admin, and guardian+staff role mixing.
  - The audit log is written and append-only.
  - Route registry checks, the DSL refusing an unprotected route, and OpenAPI coverage of every route.
- **Invitations and platform, 6 tests.**
  - Invitations: new-account accept; single use; an existing account must sign in as the invited email; resend and revoke invalidate old links; `ALREADY_MEMBER`.
  - Platform: hidden from non-admins; onboarding transaction, slug conflicts, bad timezones, and activation on accept; user deactivation ends that user's sessions.

## 6. Files

All paths are relative to the repository root.

- **Root:** `package.json`, `package-lock.json`, `.npmrc`, `.gitignore`, `.editorconfig`, `.prettierrc`, `.prettierignore`, `eslint.config.js`, `.env.example`, `README.md`, `.github/workflows/ci.yml`, `infra/docker-compose.yml`.
- **`packages/shared/`:** `package.json`, `src/index.js`, `src/constants.js`, `src/permissions.js`, `src/schemas/auth.js`.
- **`server/`:**
  - Config: `package.json`, `jsconfig.json`, `vitest.config.js`.
  - Core: `src/app.js`, `src/server.js`, `src/config/env.js`.
  - Database: `src/db/{connection,base-schema}.js`, `src/db/plugins/{tenant-scoped,soft-delete,audit-fields}.js`.
  - HTTP and middleware: `src/http/{route,openapi}.js`, `src/middleware/{request-id,authenticate,tenant,platform,reject-operator-keys,rate-limit,error-handler}.js`.
  - Utilities and services: `src/utils/{logger,api-error,crypto,pagination,object-id}.js`, `src/services/mailer.js`.
  - Modules (`src/modules/`):
    - `auth/`: `auth.routes.js`, `auth.service.js`, `token.service.js`, `password.service.js`, `refresh-token.model.js`, `auth-token.model.js`
    - `users/`: `user.model.js`, `me.routes.js`
    - `schools/`: `school.model.js`, `subscription.model.js`, `schools.routes.js`
    - `memberships/`: `membership.model.js`, `members.service.js`, `members.routes.js`
    - `invitations/`: `invitation.model.js`, `invitations.service.js`, `invitations.routes.js`
    - `roles/`: `role.model.js`, `permission.model.js`, `roles.service.js`, `roles.routes.js`, `__tests__/permission-parity.test.js`
    - `audit/`: `audit-log.model.js`, `audit.service.js`, `audit.routes.js`
    - `platform/`: `platform.service.js`, `platform.routes.js`
    - Domain logic, each with ported tests under `domain/__tests__/`: `ingredients/domain`, `cafeteria/domain`, `emergency-plans/domain`, `translations/domain`, `plan-questions/domain`, `incidents/domain`, `analytics/domain`, `tasks/domain`
  - Scripts: `scripts/build-openapi.js`, `scripts/seed-dev.js`, `scripts/create-super-admin.js`, `scripts/lib/refuse-production.js`.
  - Tests: `test/{global-setup,setup-env,helpers}.js`, `test/{auth,tenancy-rbac,invitations-platform}.test.js`.
- **Docs:** `docs/api/openapi.json` (generated), `docs/phase-2/README.md`.
- **Modified:** `docs/phase-1/04-security-privacy.md`. The injection-defence wording now matches the implementation, with an explanation of why the global `sanitizeFilter` and `express-mongo-sanitize` were not adopted.

## 7. Known gaps and honest limitations

1. **Nothing is pushed, and CI has never run on GitHub.** The workflow is written, and each of its steps passes locally. The gitleaks action may need `fetch-depth: 0` and, for organization accounts, a license key. This will be confirmed on the first push.
2. **The prototype's logic is ported, not wired.** The domain modules have no routes, models or UI yet. They are wired in Phases 4–8, as planned. No AI provider is called anywhere yet.
3. **MFA is not implemented.** The schema has room for it; the work is planned for Phase 10.
4. **Refresh-token reuse detection is strict, with no grace window.** The web client (Phase 3) must run refreshes single-flight, or parallel tabs could sign a user out. The cookie and SameSite settings assume the web app and the API share a site.
5. **Rate limiting uses in-memory storage per process.** Running several API instances needs a shared store such as Redis or MongoDB; this is planned for Phase 10.
6. **Email uses plain SMTP with no retry queue.** Delivery failures are logged and do not fail the request.
7. **Some areas are present in the data model only.** Teacher assignment scoping (classrooms and groups) and departments have fields on the membership but no data or enforcement until Phases 3–4. Subscription limits (seats, plan) are stored but not enforced.
8. **Typing is loose at the model boundary.** Models are declared as loosely typed (`Model<Record<string, any>>`), so `tsc` checks service logic but not document field names. Runtime schemas use `strict: 'throw'` and Zod covers request validation.
9. **The local docker-compose stack was not started in this session,** because the session has no Docker daemon. The server and seed were exercised against the in-memory replica set instead.

## Roadmap

- [x] Phase 1: Source audit and architecture
- [x] **Phase 2: Backend foundation** (this report)
- [x] Phase 3: Web design system and core app (see [../phase-3/README.md](../phase-3/README.md))
- [ ] Phase 4: Allergies and emergency plans
- [ ] Phase 5: Cafeteria and AI ingredient recognition
- [ ] Phase 6: Training, messaging, family portal
- [ ] Phase 7: AI emergency and incident workflows
- [ ] Phase 8: Analytics and operations
- [ ] Phase 9: Flutter mobile app
- [ ] Phase 10: PWA, security, final QA

## Next execution prompt (Phase 3)

> **Phase 3 — Web design system and core app.** Using `docs/phase-1/03-design-and-mobile.md` §8 and the Phase 2 API (`docs/api/openapi.json`), create `web/` as an npm workspace with Vite, React 18, React Router, TanStack Query, Tailwind CSS (design tokens from §8), and Radix primitives for accessibility. Do not reuse the prototype's UI. Build:
> - the component library from §8.6, with component tests;
> - an API client that keeps the access token in memory, refreshes it single-flight through the httpOnly cookie (sending `X-Requested-With: XMLHttpRequest`), and maps the error envelope to UI states;
> - auth pages (sign in, verify email, forgot and reset password, accept invitation for new and existing accounts) and a sessions page;
> - an app shell with top bar, side navigation filtered by `/me/memberships` permissions, a school switcher and a ⌘K command palette;
> - a platform onboarding screen;
> - school settings, staff and family management (list, invite, resend and revoke invitations, edit roles and overrides, deactivate and reactivate), and the audit log viewer;
> - on the backend, the data needed next: Classroom, Department and Group models and APIs (tenant-scoped, with permissions), Student and Guardian-link models with a student list and the profile tab of the student workspace, and teacher assignment scoping for student reads.
>
> Every screen must call the real API, with loading, empty and error states. There must be no hard-coded data and no inert buttons. Add Playwright end-to-end tests against the seeded API (login → invite staff → accept → create student) and axe accessibility checks on core pages. Extend CI with the web build, the tests and Playwright. Run lint, typecheck, all tests and builds, and fix every failure. Then report the files created and modified, the database and API changes, the test results, the updated roadmap and the remaining gaps, and give the exact Phase 4 prompt. Decision D8: [name the GitHub repository to push to, or keep committing locally].
