# Allergy School — Phase 1, Part E: Development Phase Plan, Risks, Dependencies and Assumptions

## 11. Development phase plan

**Definition of done (every feature):** API route with `permit()` and policy → Mongoose model with indexes and validation → service with transactions where needed → audit and activity events → OpenAPI entry → unit, integration and authorization tests (including cross-school and wrong-guardian cases) → web UI wired to the real API, with loading, empty and error states → (where in scope) Flutter screen → CI green. UI without a working backend is reported as **not done**.

| Phase | Scope | Exit criteria (tests that must pass) |
|---|---|---|
| **1. Audit & architecture** ✅ | This document set | Docs reviewed; open decisions (below) answered |
| **2. Backend foundation** | Monorepo scaffold; Express app, config validation, logging, error envelope, rate limits, OpenAPI; Mongo connection (replica set in docker-compose); plugins (`tenantScoped`, `softDelete`, `auditFields`); models for User, RefreshToken, AuthToken, Invitation, Role, Permission, School, SchoolMembership, AuditLog; full auth (register-by-invite, login, refresh rotation and reuse detection, logout and logout-all, verify, forgot and reset, sessions); permission catalog and `permit()`; school and membership APIs; mailer (dev: Mailpit); dev seed script; CI | Token rotation, reuse revocation, expired JWT, revoked session, lockout, invite acceptance, tenant plugin throws on unscoped query, cross-school 404, router-walk "every school route has permit()" test; ported pure-logic tests from the prototype run green (parity gate) |
| **3. Web design system & core app** | Vite + React Router + TanStack Query + Tailwind tokens; component library (§8.6); auth pages; app shell (top bar, side nav, school switcher, ⌘K); onboarding wizard; staff and family management (invite, roles, deactivate); classrooms, departments and groups; student list and workspace (profile tab) | Component tests; Playwright: login → invite staff → create student; axe accessibility checks on core pages |
| **4. Allergies & emergency plans** | AllergyRecord CRUD and verification; AllergyChangeRequest (guardian submit → nurse apply); FileAsset uploads with signed URLs; EmergencyPlan + immutable versions, approve, supersede, expire job; review reminders; guardian views (approved only); print view | Version immutability; unapproved-plan never visible to guardians; parent IDOR suite; file authorization and expiry tests |
| **5. Cafeteria & AI ingredients** | AI service + providers (mock, plus one real adapter); prompts ported; MenuItem; label upload (photo or paste); extraction; deterministic matcher with synonym dictionary; IngredientReview; CafeteriaDecision (5 outcomes, reference numbers, idempotency); nurse escalations | AI output rejection paths; synonym and false-negative fixtures; cafeteria projection (no clinical fields); "safe" wording test; escalation workflow |
| **6. Training, messaging, family portal** | Courses, modules, quizzes, assignments, completions with renewal, overdue job; threads and messages (SSE); notifications (in-app + email); family dashboard; plan questions (ask → AI draft → edit → release); plan translations (generate → edit → approve → release) | Families never receive drafts (API test); translation fidelity (numbers, medications, contacts, dates); notification redaction tests |
| **7. AI emergency & incident workflows** | Emergency guide (persisted, approved, acknowledgements); role briefings (nurse approval, distribution, acknowledgement); staff plan question assistant; incidents + AI draft + nurse review and finalization | Grounding tests (ported 8+8+7+6 tests), unapproved plan rejected, incident finalization requires nurse |
| **8. Analytics & operations** | ActivityEvent emission across modules; daily aggregation job (school timezone); analytics API with suppression; dashboard; AI insights (persisted, convert to task); OperationalTask full lifecycle, comments, history, attachments; blocker and priority analysis on selected tasks | Suppression and privacy tests (no IDs in payloads); task state machine; analysis never mutates tasks |
| **9. Flutter app** | Architecture (§9); auth and session; role shells; students and plans (read); cafeteria scanner; training; messages; plan questions (guardian); incidents (quick report); tasks; notifications and push; deep links | Widget and golden tests; integration tests against seeded API; session expiry test; Android and iOS builds |
| **10. PWA, security, final QA** | Manifest, icons, service worker, offline page, update prompt; security hardening (CSP, MFA, ZAP, Semgrep); performance (indexes, load test of hot endpoints); backup and restore runbook; deployment (Docker images, IaC templates); production docs and readiness checklist | Playwright offline tests (no clinical data in Cache Storage or IndexedDB after logout); ZAP baseline clean of high findings; restore drill documented |

Rough effort (one senior full-stack engineer + one Flutter engineer, for planning only): phases 2–3 ≈ 4 weeks, 4–5 ≈ 4 weeks, 6–8 ≈ 6 weeks, 9 ≈ 4 weeks in parallel from phase 5, 10 ≈ 2–3 weeks. Within this AI-assisted workflow, each phase is delivered at a **stable checkpoint** with a report and the exact next prompt.

## 12. Risks, dependencies and assumptions

### 12.1 Decisions needed from you (blocking or shaping Phase 2)

| # | Decision | Recommendation (default if you don't specify) |
|---|---|---|
| D1 | **AI provider and model** for production (the prototype used OpenAI via Lovable's gateway, which will not be available) | Build the provider abstraction with a **mock** (default for dev/test) + **one real adapter**. Tell me which provider your district contracts allow (OpenAI, Anthropic, Azure OpenAI, AWS Bedrock, Google). Vision support is required for label OCR. |
| D2 | Hosting | MongoDB Atlas (M10+, backups, encryption), AWS (ECS Fargate or similar) for the API, S3 for files, CloudFront/S3 or Cloudflare Pages for the PWA, all in a US region |
| D3 | Email provider | Amazon SES or Postmark (Mailpit for local dev) |
| D4 | Push | Firebase Cloud Messaging for Android + iOS (requires an Apple Developer account and APNs key) |
| D5 | Google/Microsoft SSO (the prototype had Google OAuth) | Defer to after Phase 10; many districts want SSO, so the auth design leaves room for OIDC |
| D6 | Family languages | Keep the prototype's 11 (en, es, fr, ar, zh, pt, vi, hi, ur, so, yo), configurable per school |
| D7 | Product name in UI | "Allergy School" (two words, per the brief; the prototype used "AllergySchool") |
| D8 | Where to push the code | A new GitHub repository, so phases can be committed and reviewed as PRs. Please connect or name one. |

### 12.2 Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Clinical content accuracy (training seed text, synonym dictionary, plan templates) | Safety | Ship only school-supplied or clinician-reviewed content; mark seed content as **demo**; dictionary changes require review |
| AI extraction errors on poor photos | False reassurance | `readable=false` handling, amber uncertainty, mandatory human decision, "Unable to determine" outcome, never "safe" alone |
| Translation errors in medical meaning | Family misunderstanding | Fidelity checks + bilingual human approval; original shown side by side; recommend qualified translator for approval |
| Over-broad staff access (the prototype's model) | Privacy | Assignment-based scoping for teachers; cafeteria projection; access review report |
| Tenant leakage via a missed filter | Severe privacy breach | Three-layer authorization + plugin that throws + automated cross-tenant tests on every route |
| Scope size (18 modules × 3 clients) | Schedule | Strict phase gates; mobile limited to high-value flows; admin-only features web-only |
| JavaScript-only codebase losing type safety vs prototype TS | Defects | JSDoc + `tsc --checkJs` in CI, Zod at boundaries |
| AI cost and quotas | Spend | Per-school monthly quota, usage dashboard, cheaper model per task where quality allows |
| Regulatory interpretation | Contracts | Counsel review; no compliance claims in UI or marketing; DPA templates |
| Mongo transactions need a replica set | Dev friction | docker-compose single-node replica set; `mongodb-memory-server` replset in tests |
| App-store review of health-adjacent apps | Release delay | Clear privacy labels, no medical-device claims, demo accounts for reviewers |

### 12.3 Dependencies

Node.js 22 LTS, MongoDB 7+ (replica set), S3-compatible storage, SMTP/email API, AI provider account(s) with DPA, Firebase project + APNs key, Apple and Google developer accounts, domain + TLS, secrets manager, CI runner (GitHub Actions), Flutter 3.24+ (stable) / Dart 3.5+, Xcode for iOS builds (macOS runner).

### 12.4 Assumptions

1. No production data exists in the prototype's Supabase project (stated repeatedly in its `AGENTS.md`); nothing is migrated except code and seed content.
2. Initial market is US K-12 (FERPA framing, US English UI). Other regions require a separate privacy review.
3. One person can hold several roles in a school (e.g. admin + nurse) and belong to several schools (e.g. district nurse).
4. "Severity" is stored exactly as recorded by the authorized source; the platform never computes or infers it.
5. A school can operate every workflow with AI disabled.
6. The prototype's Lovable-generated UI components are not reused; Radix headless primitives are acceptable as an accessibility foundation.
7. This cloud session's container is temporary: work must be committed and pushed to a repository at each checkpoint to persist.

---

## Next execution prompt (Phase 2)

> **Phase 2 — Backend foundation.** Using the Phase 1 documents in `allergy-school/docs/phase-1/`, scaffold the monorepo (`server/`, `web/`, `mobile/`, `packages/shared/`, `infra/`, `docs/`) with npm workspaces, ESLint, Prettier, `tsc --checkJs`, Vitest and GitHub Actions CI. Implement in `server/`: config validation, pino logging with redaction, error envelope, helmet/CORS/rate limits, OpenAPI generation, Mongo connection (docker-compose single-node replica set + Mailpit + MinIO), the `tenantScoped`, `softDelete` and `auditFields` plugins, and the models User, RefreshToken, AuthToken, Invitation, Role, Permission, School, SchoolMembership, AuditLog. Build complete auth (invite acceptance, login, refresh rotation with reuse detection, logout and logout-all, email verification, forgot/reset, session list), the permission catalog with `permit()`, platform school onboarding, and school membership APIs. Port the prototype's pure logic modules and their tests to JavaScript under the relevant `server/src/modules/*/domain/` folders as the parity gate. Add a development-only seed script with clearly fictional data. Decisions D1–D8: [fill in or accept defaults]. Run lint, typecheck, tests and the build, fix all failures, then report files created and modified, database and API changes, test results, the updated roadmap and remaining gaps, and the exact Phase 3 prompt.
