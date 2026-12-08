# Allergy School — Phase 1, Part D: Security and Privacy Plan

> This plan supports school privacy and student-health-information obligations. It is **not** a compliance claim. FERPA, state student-privacy laws (e.g. California SOPIPA, New York Ed Law 2-d, Illinois SOPPA), COPPA where applicable, and HIPAA applicability must be assessed per deployment by qualified counsel, with an independent security assessment before production use.

## 10.1 Data classification

| Class | Examples | Handling |
|---|---|---|
| **C3 Clinical** | Allergy records, symptoms, plan versions, medications, incident narratives, documents | Least-privilege access, audit on read for exports and bulk access, encrypted at rest, never in logs, analytics, push, email subjects or AI prompts beyond minimum necessary |
| **C2 Personal** | Student names, DOB, photos, guardian contact, messages | Role-scoped access, encrypted at rest, redacted in logs |
| **C1 Operational** | Tasks, training records, menu items | Standard controls |
| **C0 Aggregate** | Activity aggregates (with small-count suppression) | Admin-visible |

## 10.2 Regulatory posture (to be confirmed by counsel)

- **FERPA:** when a school uses the platform, the vendor typically acts as a "school official" with legitimate educational interest under the school's direct control. The product must support: access limited to legitimate interest (role and assignment scoping), parent access to their child's records (guardian portal + export), disclosure logging (AuditLog), and no re-disclosure (no data sales, no secondary use, AI providers bound by DPA with no training on customer data).
- **HIPAA:** usually *not* applicable to records maintained by a K-12 school that are education records under FERPA, but may apply in some deployments (for example, a health provider contracted by the school). The architecture supports a BAA-capable configuration (BAA-eligible hosting, storage and AI provider; audit; encryption), but **no HIPAA claim is made**.
- **State laws:** support data-processing agreements, deletion on contract end, breach-notification workflow, and a US data-residency option.
- **Children's data:** no advertising, no tracking pixels, no third-party analytics SDKs on family or student surfaces.

## 10.3 Identity and session security

| Control | Design |
|---|---|
| Passwords | Argon2id (`m=19MiB, t=2, p=1` minimum, tuned in Phase 2); min length 12; breached-password check (k-anonymity range API, optional and configurable); no composition rules |
| Access token | JWT, **RS256 or EdDSA** with `kid` key rotation; 15 min; claims `sub, sid (session family), ver (user tokenVersion), iat, exp, iss, aud`; **no roles or PII in the token** (resolved per request) |
| Refresh token | 256-bit random, stored as SHA-256 hash; rotation on every use; **reuse of a rotated token revokes the whole family** and notifies the user; 30-day idle / 90-day absolute |
| Web storage | Access token in memory; refresh in `__Host-` cookie: `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth` |
| CSRF | Refresh and logout endpoints require `SameSite=Strict` + `Origin` allow-list + custom header `X-Requested-With`; all other endpoints use Bearer tokens (not cookies) |
| Revocation | `user.tokenVersion++` on password reset, deactivation, role removal or "log out everywhere"; checked on each request |
| Lockout and rate limits | Progressive delays per account and IP; generic error messages; reset and verification responses are identical whether or not the account exists |
| MFA | TOTP for super admins (required) and optionally per school for admin and nurse roles (Phase 10, schema prepared in Phase 2) |
| Invitations | Single-use hashed tokens, 7-day expiry, bound to email; guardians get **no student access until an authorized staff member links them** |

## 10.4 Data protection

- **Transport:** TLS 1.2+ everywhere; HSTS (preload after launch); MongoDB and object storage connections over TLS only.
- **At rest:** MongoDB Atlas encryption at rest (cloud KMS-managed keys) and encrypted backups; S3 SSE-KMS. Optional **client-side field-level encryption** for C3 free-text fields is evaluated in Phase 10 (trade-off: search and AI pipelines need decryption in the service layer).
- **Files:** private bucket, no public ACLs, random keys; uploads validated by magic bytes (`file-type`), size limits (images 10 MB, documents 20 MB), allow-listed types (JPEG, PNG, WebP, HEIC→JPEG, PDF); images re-encoded with `sharp` to strip EXIF/GPS; optional ClamAV scan with `scanStatus` gating downloads; downloads via **pre-signed URLs with a 5-minute TTL** issued only after a policy check, with `Content-Disposition: attachment` for documents.
- **Secrets:** environment variables injected from a secrets manager (AWS Secrets Manager, Doppler or equivalent); `.env` only for local dev; `.env.example` contains names only; gitleaks in CI; JWT signing keys rotated with a `kid` overlap window.
- **Logging:** pino structured logs with a redaction list (`authorization`, `cookie`, `password`, `token`, `body.*` for clinical routes, `email`, `phone`); request IDs; no request bodies logged for C2 or C3 routes; error tracking (optional Sentry) with `beforeSend` scrubbing and no session replay.

## 10.5 Application security controls

- `helmet` with a strict CSP for the web app (`default-src 'self'`; no inline scripts; `img-src 'self' blob: <storage-host>`; `connect-src 'self' <api>`; `frame-ancestors 'none'`).
- CORS allow-list per environment; credentials only for the auth path.
- Input validation by Zod on every route (body, params, query), strict (unknown keys rejected); Mongoose `strict: 'throw'`; a `rejectOperatorKeys` middleware that refuses any JSON body containing `$`-prefixed or dotted keys (blocks operator injection); query strings use Express 5's simple parser (no nested objects), and strict Zod schemas reject any unexpected query key. *(Revised in Phase 2: Mongoose's global `sanitizeFilter` was not adopted because it also neutralises the server's own `$in`/`$ne` filters, and `express-mongo-sanitize` is not compatible with Express 5's read-only `req.query`.)*
- Output encoding: React escapes by default; no `dangerouslySetInnerHTML`; Markdown (training content) sanitized with DOMPurify.
- Authorization: route `permit()` + resource policy + tenant plugin (three layers), each covered by tests (§13). Cross-tenant requests return 404.
- Mass-assignment protection: services pick allowed fields explicitly; never `Model.create(req.body)`.
- Dependency hygiene: `npm audit` gate (high or critical), Dependabot or Renovate, lockfiles committed, `npm ci` in CI; Flutter `pub outdated` review.
- SAST: ESLint security plugin, Semgrep ruleset in CI. DAST: OWASP ZAP baseline against staging in Phase 10.

## 10.6 AI data handling

1. Only server-side calls; keys exist only in the server environment.
2. **Minimum necessary input:** allergen terms (no students) for ingredient extraction; plan **instruction paragraphs** without the identity header for guides, briefings, translations and Q&A; `pseudonymRef` where a reference is needed; aggregates only for insights; task text for task analysis with a staff attestation that it contains no personal details (the prototype's `confirmedNonPersonal`), plus a server-side PII heuristic check (emails, phones, known student names in the school) that blocks or warns.
3. Provider requirements: DPA in place, **no training on inputs**, zero or limited retention options enabled where offered, region pinned where possible. Configurable per school (some districts will require a specific provider or disable AI).
4. **Per-school AI switch:** schools can disable each AI feature. Every workflow has a manual path that works without AI.
5. Prompt-injection posture: all user and document text is wrapped as data (JSON fields) and marked untrusted in system prompts (carried over from the prototype); outputs are IDs and labels where possible and are validated against the source. Free text from the model is shown only inside `AIDraftFrame`.
6. `aiRun` metadata and `AIUsageLog` store no prompt or response text. Validated outputs are stored only as drafts in the owning record.

## 10.7 Audit logging

Append-only `AuditLog` for: login success and failure (aggregated), session revocation, role and permission changes, membership status, invitations, student create, update and archive, allergy create, update and verify, plan version submit, approve, reject and supersede, translation, briefing and answer approval or release, cafeteria decisions and escalations, incident submission and finalization, file download of C3 documents, data exports, AI feature toggles, platform access to a school (break-glass, with reason required). Audit entries record **which fields changed, not clinical values**. Retention defaults to 7 years (configurable to district policy). A production DB role for the API can insert but not update or delete `auditlogs`.

## 10.8 PWA and offline safety

- Service worker (Workbox via `vite-plugin-pwa`) precaches the **app shell only** (HTML, JS, CSS, fonts, icons).
- `/api/*` uses **NetworkOnly**. No runtime caching of API responses, files or signed URLs. TanStack Query uses in-memory cache only (no persistence plugin).
- On logout or session expiry: clear query cache, `caches.delete` for any non-shell caches, revoke object URLs, and broadcast logout to other tabs (`BroadcastChannel`).
- Offline: a dedicated offline page and banner. Emergency plan views **refuse to render** plan content that was not fetched in the current online session, and data shown before going offline gets a blocking banner: "You are offline. This plan was loaded at 10:42 and may be out of date. Use the printed plan or contact the school nurse." This pairs with a recommendation that schools keep printed approved plans (the app supports printing with version and approval stamp).
- Update handling: "New version available → Reload" prompt; a forced reload when the API reports a minimum client version.

## 10.9 Notifications privacy

- Push and email subject lines are generic ("New message from Lincoln Elementary", "A review is waiting for you"). Bodies contain no allergen, medication, student surname or plan content; they link to the authenticated app.
- Email via a transactional provider with DKIM/SPF/DMARC alignment; links use single-purpose tokens where needed (reset, invite) and otherwise require login.

## 10.10 Retention, deletion, backup and recovery

| Data | Default retention (school-configurable) |
|---|---|
| Ingredient label photos | 30 days after decision (decision snapshot keeps the text) |
| Cafeteria decisions, incidents, plan versions | Life of enrollment + district policy (e.g. 7 years) |
| Messages | Academic year + 1 year |
| Activity events | 400 days (aggregates kept) |
| Notifications | 180 days |
| Audit logs | 7 years |
| Withdrawn student | Archive at withdrawal; purge per policy via a scheduled job with a two-person approval |

- Contract termination: export (JSON + PDFs) and verified deletion within the agreed window, with a certificate of deletion.
- Backups: Atlas continuous backup with point-in-time restore (≥7 days) plus daily snapshots retained 35 days, in a separate region; S3 versioning plus a lifecycle policy. **RPO ≤ 15 min, RTO ≤ 4 h** as targets; restore drill each quarter (documented runbook).

## 10.11 Threat model highlights (STRIDE summary)

| Threat | Mitigation |
|---|---|
| Parent enumerates other students by ID (IDOR) | Guardian-link check on every student-scoped route; 404 on miss; tests per route |
| Staff of school A reads school B | Tenant plugin throws on unscoped queries; membership-resolved `schoolId`; cross-tenant test suite |
| Cafeteria user scrapes medical details | Role projection serializer; rate limits; audit on bulk reads |
| Stolen refresh token | Rotation with reuse detection; device session list; revoke-all |
| AI hallucinated dose shown as instruction | Paragraph-ID rendering; numeric and medication fidelity checks; draft frame; required human approval |
| Family receives unreviewed AI answer | Drafts in a separate collection never projected to guardian routes; release endpoint permission + test |
| Malicious upload (polyglot, huge image) | Magic-byte sniffing, size limits, re-encode, AV scan, no inline serving |
| Prompt injection inside an ingredient label | Data-only framing, schema-constrained output, server validation, human review |
| Insider misuse | Audit log, least privilege, periodic access review report for admins |
| Lost phone | Short access tokens, app lock, remote session revoke, no on-device clinical storage |
