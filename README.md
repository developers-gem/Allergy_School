# Allergy School

A multi-school platform for managing student food allergies: emergency plans, cafeteria checks, staff training, family communication and incident review. It is being rebuilt from a single-school prototype as a React PWA, a Node.js/Express API on MongoDB, and a Flutter mobile app.

> **Status:** Phase 9 of 10 is complete. The backend covers auth, schools, memberships, roles, invitations, audit, platform onboarding, classes and groups, students and guardian links, allergy records with nurse verification, family update requests, signed-URL document uploads, versioned emergency plans, a server-side AI gateway (mock by default, one env-configured real adapter, Zod-validated drafts, redaction, metadata-only logging, a per-school toggle), the cafeteria workflow (label review with AI drafts that a person confirms, a deterministic allergen matcher, immutable decisions, nurse escalation), staff training (server-scored quizzes, immutable completion records, an idempotent reminder job), student-scoped messaging with live updates, in-app and email notifications with preferences, a family portal (home dashboard, plan questions answered by a nurse from an AI draft, plan translations with fidelity checks), and emergency mode (the approved plan as a one-tap checklist with append-only, server-timestamped steps), incident reports drafted by AI from the recorded timeline and signed by the nurse as immutable records with addenda, per-class emergency drills, privacy-safe activity analytics (small counts suppressed, AI insights over counts only, kept as drafts), operational tasks (state machine, immutable history, comments, attachments, read-only AI blocker and priority review), nurse-approved emergency guides and role briefings with staff acknowledgements, and a staff plan assistant that answers from the approved plan with citations. The React web app covers all of these. A Flutter app in `mobile/` covers the staff and guardian flows on phones, with push notifications that carry only a type and ids. Native Android and iOS builds have not been produced yet (see the Phase 9 gaps). See [the roadmap](docs/phase-9/README.md#roadmap).

## Repository layout

| Path                    | Contents                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `server/`               | Express 5 REST API (`/api/v1`), Mongoose models, domain logic, tests                                                          |
| `packages/shared/`      | Code shared by the server, the web app and (as a contract) the mobile app: permission catalog, constants, Zod request schemas |
| `infra/`                | `docker-compose.yml` for local MongoDB (replica set), Mailpit and MinIO                                                       |
| `docs/phase-1/`         | Source audit, architecture, data model, design, security and delivery plan                                                    |
| `docs/phase-2/`         | Phase 2 report                                                                                                                |
| `docs/phase-3/`         | Phase 3 report                                                                                                                |
| `docs/phase-4/`         | Phase 4 report                                                                                                                |
| `docs/phase-5/`         | Phase 5 report                                                                                                                |
| `docs/phase-6/`         | Phase 6 report                                                                                                                |
| `docs/phase-7/`         | Phase 7 report                                                                                                                |
| `docs/phase-8/`         | Phase 8 report                                                                                                                |
| `docs/phase-9/`         | Phase 9 report                                                                                                                |
| `web/`                  | React web app (Vite, React Router, TanStack Query, Tailwind, Radix), component tests and Playwright e2e                       |
| `docs/api/openapi.json` | Generated OpenAPI 3.1 document (`npm run build`)                                                                              |
| `mobile/`               | Flutter app for iOS and Android (see `mobile/README.md`)                                                                      |

## Requirements

- Node.js 22 LTS and npm 10
- Docker (for local MongoDB, Mailpit and MinIO). You don't need Docker to run the tests: they start an in-memory MongoDB replica set themselves.

## Getting started

```bash
npm install
```

```bash
docker compose -f infra/docker-compose.yml up -d
```

```bash
cp .env.example .env
```

Edit `.env` if needed. The defaults work with the docker-compose services. In development the API signs tokens with keys generated at each start. Production refuses to start without `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` and `COOKIE_SECURE=true`.

```bash
SEED_PASSWORD='choose-a-dev-password' npm run seed:dev
```

```bash
npm run dev:server
```

In a second terminal, start the web app:

```bash
npm run dev:web
```

- Web app: http://localhost:5173 (it proxies `/api` to the API, so the refresh cookie stays first-party)
- API: http://localhost:4000/api/v1/health
- API docs (development only): http://localhost:4000/api/docs
- Captured email (verification, reset, invitations): http://localhost:8025

The seed creates **Maple Grove Demo School (FICTIONAL)**. It has one account per role: `super.admin@`, `school.admin@`, `nurse@`, `teacher@`, `cafeteria@` and `guardian@example.test`, all using `SEED_PASSWORD`. Student DEMO-0001 (Ada Example) has a verified and an unverified allergy and an approved emergency plan, all clearly fictional. The seed refuses to run when `NODE_ENV=production`.

Uploaded documents go to `server/var/storage` in development (`STORAGE_DRIVER=local`); production requires S3-compatible storage. Plan expiry and review reminders run hourly inside the API, or once with `npm run jobs:plans -w server`.

To create a platform super admin in a real environment (the password comes from the environment, never from an argument):

```bash
SUPER_ADMIN_PASSWORD='…' npm run create-super-admin -w server -- admin@yourdomain.example
```

## Quality checks

These are the same checks CI runs in `.github/workflows/ci.yml`:

```bash
npm run lint
```

```bash
npm run format:check
```

```bash
npm run typecheck
```

```bash
npm test
```

```bash
npm run build
```

End-to-end and accessibility tests. These start their own in-memory MongoDB, seeded API and web preview, and need Playwright's Chromium (`npx playwright install chromium` once):

```bash
npm run e2e -w web -- --trace off
```

Release checks added in Phase 10:

```bash
npm run budget -w web
```

```bash
npm audit --omit=dev
```

```bash
DART=/path/to/flutter/bin/dart npm run licences
```

CI also runs Semgrep, an OWASP ZAP baseline scan, the Docker image builds, the Flutter checks, the Android builds and an iOS build without signing. See [`docs/phase-10/README.md`](docs/phase-10/README.md) for what was run locally and the results.

The mobile checks (Flutter 3.50 or later) are listed in [`mobile/README.md`](mobile/README.md#checks).

## Security notes

- Never commit `.env` files. Only `.env.example`, which has names and no values, is tracked.
- All school data is tenant-scoped. A model query without a `schoolId` filter throws, unless the query is explicitly marked cross-tenant.
- Every route under `/schools/:schoolId` must declare a permission from the catalog. The router refuses to register it otherwise, and a test checks the full registry.
- AI features never diagnose, never set severity, and never turn their output into an official record without human review (applies from Phase 5 on).
- Two-step sign-in (TOTP) is required for platform administrators in production (`PLATFORM_MFA_REQUIRED`) and can be required by a school for its administrators and nurses.
- Production refuses to start without a malware scanner (`FILE_SCAN_PROVIDER=clamav`, or `FILE_SCAN_OPTIONAL=true` to accept the risk) and a 32-byte `FIELD_ENCRYPTION_KEY`. Keep that key in a secrets manager, apart from database backups: see the [backup and restore runbook](docs/phase-10/backup-restore-runbook.md).
- Threat model: [`docs/phase-10/threat-model.md`](docs/phase-10/threat-model.md). Release checklist: [`docs/phase-10/release-checklist.md`](docs/phase-10/release-checklist.md).
- This software makes no claim of compliance with any regulation or certification.
