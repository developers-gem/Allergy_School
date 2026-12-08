# Allergy School

A multi-school platform for managing student food allergies: emergency plans, cafeteria checks, staff training, family communication and incident review. It is being rebuilt from a single-school prototype as a React PWA, a Node.js/Express API on MongoDB, and a Flutter mobile app.

> **Status:** Phase 2 of 10 is complete. The backend foundation exists: auth, schools, memberships, roles, invitations, audit and platform onboarding. There is no web or mobile client yet. See [the roadmap](docs/phase-2/README.md#roadmap).

## Repository layout

| Path                    | Contents                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `server/`               | Express 5 REST API (`/api/v1`), Mongoose models, domain logic, tests                                                          |
| `packages/shared/`      | Code shared by the server, the web app and (as a contract) the mobile app: permission catalog, constants, Zod request schemas |
| `infra/`                | `docker-compose.yml` for local MongoDB (replica set), Mailpit and MinIO                                                       |
| `docs/phase-1/`         | Source audit, architecture, data model, design, security and delivery plan                                                    |
| `docs/phase-2/`         | Phase 2 report                                                                                                                |
| `docs/api/openapi.json` | Generated OpenAPI 3.1 document (`npm run build`)                                                                              |
| `web/`, `mobile/`       | Not created yet (Phases 3 and 9)                                                                                              |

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

- API: http://localhost:4000/api/v1/health
- API docs (development only): http://localhost:4000/api/docs
- Captured email (verification, reset, invitations): http://localhost:8025

The seed creates **Maple Grove Demo School (FICTIONAL)**. It has one account per role: `super.admin@`, `school.admin@`, `nurse@`, `teacher@`, `cafeteria@` and `guardian@example.test`, all using `SEED_PASSWORD`. The seed refuses to run when `NODE_ENV=production`.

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

## Security notes

- Never commit `.env` files. Only `.env.example`, which has names and no values, is tracked.
- All school data is tenant-scoped. A model query without a `schoolId` filter throws, unless the query is explicitly marked cross-tenant.
- Every route under `/schools/:schoolId` must declare a permission from the catalog. The router refuses to register it otherwise, and a test checks the full registry.
- AI features never diagnose, never set severity, and never turn their output into an official record without human review (applies from Phase 5 on).
- This software makes no claim of compliance with any regulation or certification.
