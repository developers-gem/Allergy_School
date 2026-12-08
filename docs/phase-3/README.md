# Phase 3 — Web design system and core app

Status: **complete at a stable checkpoint.** All work is committed locally on `main`. Nothing was pushed (as instructed).

## 1. What was built

### Web app (`web/`, new npm workspace)

- **Stack:** Vite 8, React 18, React Router 7, TanStack Query 5, Tailwind CSS 4 (design tokens from Phase 1 §8 as `@theme` variables), Radix primitives (dialog, dropdown menu, checkbox), lucide icons, and IBM Plex Sans/Mono bundled locally (no third-party font requests). None of the prototype's UI was reused.
- **API client** (`src/lib/api.js`):
  - the access token lives in memory only;
  - the refresh token stays in the httpOnly cookie;
  - every request sends `X-Requested-With`.
  - On a 401 the client refreshes once and retries. Refreshes are single-flight within a tab and serialized across tabs with the Web Locks API, because the server revokes the whole session when a refresh token is reused.
  - The error envelope is mapped to `ApiError` (status, code, field errors, request ID), which drives the inline, field and error states.
- **Component library** (`src/components/ui/`):
  - Buttons: `Button` (4 variants, loading), `IconButton`, `ButtonLink`.
  - Form fields: `FormField` wires labels, hints and errors with ARIA; `TextInput`, `TextArea` (counter), `Select`, `SearchInput`, `Checkbox`.
  - Feedback: `InlineAlert`, `EmptyState`, `ErrorState` (request ID and retry), skeletons, and `QueryState` (loading/error/empty/data).
  - Display: `Tag`, `StatusChip` (always an icon with text), `Avatar`, `DescriptionList`, `KPI`, `Panel`.
  - Tables: `DataTable` (keyboard-reachable rows), `Pagination`.
  - Overlays: `Drawer`, `ConfirmDialog`, toasts, menu.
  - Navigation: `Breadcrumbs`, `RouteTabs`, `PageHeader`.
- **App shell:**
  - a navy top bar with a skip link;
  - a school switcher (memberships, plus the platform console for super admins);
  - a ⌘K command palette that searches navigation and students live through the API;
  - an account menu;
  - a collapsible side navigation filtered by the effective permissions from `/me/memberships`.
  - Family-only accounts get a single "My children" page.
- **Screens.** All use the real API and have loading, empty and error states:

  | Area | Screens |
  | --- | --- |
  | Auth | Sign in (including resend verification), verify email, forgot and reset password, accept invitation (new account; existing account signed in, signed out, or signed in as someone else) |
  | Account | Profile, change password (other sessions are revoked and the new token adopted), signed-in devices with revoke, sign out everywhere |
  | Platform (super admin) | School list, filters and onboarding drawer; school detail with activate/suspend/close/reopen and its audit trail; user list with deactivate/reactivate; platform audit |
  | School | Overview (counts come from API pagination totals); settings (profile, time zone, contact, address); classes, groups and departments (CRUD; delete refused while in use) |
  | Roles | System and custom roles; create, edit and delete custom roles |
  | People | Staff and families: search, status filter, member drawer (roles, title, department, class/group assignments, permission overrides, deactivate/reactivate) and family↔student links. Invitations: filter, resend, revoke; invite staff, or family with optional student links |
  | Students | List with search and classroom/grade/enrollment filters; create drawer; workspace with sticky header and **Profile** and **Family** tabs (edit, emergency contacts, archive; link, unlink, set primary, toggle notifications) |
  | Guardian | "My children" |
  | Audit | Audit log viewer with cursor paging and filters (action, record type, date range). It shows field names, never values |

- Tabs for features that do not exist yet (allergies, plans, history) are **not shown**. A notice says that allergy records arrive in an upcoming release.
- The production build splits code into `react`, `vendor` and `app` chunks. The largest is 201 kB (60 kB gzip).

### Backend additions

- **Structure:** `Department`, `Classroom` (name, grade, academicYear label) and `StudentGroup`.
  - All are tenant-scoped.
  - Name uniqueness is case-insensitive per school.
  - Reads need `school.read`; writes need `school.manage`.
  - Delete returns `IN_USE` (409) while students or staff reference the item.
- **Students:** `Student` with soft delete, a unique student number per school, emergency contacts, internal notes and a hidden pseudonymous reference for later AI use.
- **Guardian links:** `StudentGuardian` with relationship, primary flag, notification and update permissions, and verification fields. There is a single primary per student.
- **Scoping policy** (`students.policy.js`):
  - Holders of `student.write` see every student, including notes.
  - Other holders of `student.read` (teachers) see only students in their assigned classrooms or groups, never notes.
  - Students outside that scope return 404.
  - Guardians use `/me/children`.
- **Invitations** can carry `studentLinks`. They are allowed for family invitations only and need `student.write`. Accepting the invitation creates the guardian links in the same transaction.
- **Members:** `kind=staff|family` filter. Assignment IDs are validated against the school.
- **Mail:** `MAIL_TRANSPORT=file` writes messages as JSON to `MAIL_FILE_DIR`. This is for development and e2e only, and is refused in production.
- **Seed:** a department, Room 12 and Room 21, a group, and four clearly fictional students (DEMO-0001…0004). The teacher is assigned to Room 21; the guardian is linked to DEMO-0001.

## 2. Database changes

New collections, all with `schoolId`, the tenant guard, and `createdBy`/`updatedBy`:

| Collection | Key indexes |
| --- | --- |
| `departments`, `studentgroups` | `{schoolId, name}` unique (case-insensitive collation) |
| `classrooms` | `{schoolId, academicYear, name}` unique (case-insensitive collation) |
| `students` | `{schoolId, studentNumber}` unique where `deletedAt: null`; `{schoolId, classroomId}`; `{schoolId, groupIds}`; `{schoolId, lastName, firstName}`; `{pseudonymRef}` unique |
| `studentguardians` | `{schoolId, studentId, userId}` unique where `deletedAt: null`; `{userId}` |

Changed: `invitations.studentLinks[] {studentId, relationship}`.

## 3. API changes (`/api/v1`; 44 paths and 63 operations in total)

| Method and path | Permission |
| --- | --- |
| `GET/POST /schools/:id/{departments,classrooms,groups}` | read: `school.read`; write: `school.manage` |
| `PATCH/DELETE …/{departments,classrooms,groups}/:itemId` | `school.manage` |
| `GET /schools/:id/students` (q, classroomId, groupId, grade, enrollmentStatus, paging; `meta.scope`) | `student.read` |
| `POST /schools/:id/students` | `student.write` |
| `GET /schools/:id/students/:studentId` | `student.read` (scoped) |
| `PATCH`, `DELETE` (archive) | `student.write` |
| `GET/POST /schools/:id/students/:studentId/guardians` | read: `student.read`; link: `student.write` |
| `PATCH/DELETE …/guardians/:linkId` | `student.write` |
| `GET /schools/:id/members/:membershipId/students` | `member.read` + `student.read` |
| `GET /me/children` | signed-in user |
| `POST /schools/:id/invitations` (now accepts `studentLinks`) | `member.manage` (+ `student.write` when linking) |
| `GET /schools/:id/members?kind=staff\|family` | `member.read` |

Every write is audited with field names only. `docs/api/openapi.json` has been regenerated.

## 4. Test results (all run in this session)

| Check | Result |
| --- | --- |
| `npm run lint` (server, shared and web; React and hooks rules added) | 0 errors, 0 warnings |
| `npm run format:check` | clean |
| `npm run typecheck` (server and web `checkJs`) | clean |
| Server tests (Vitest, in-memory replica set) | **127 passed** (20 files) |
| Web unit and component tests (Vitest, jsdom) | **29 passed** (4 files) |
| `npm run build` (OpenAPI and Vite) | passes |
| Playwright e2e plus axe (WCAG 2.1 A/AA, serious and critical) | **8 passed** |

**Web unit and component tests cover:**
- the API client: CSRF header, query building, envelope unwrap, error mapping, 401 → refresh → retry, failed refresh signs out, single-flight refresh, no refresh on `/auth/*`, local sign-out when the server rejects it;
- formatting in the school time zone;
- shared-schema form validation;
- permission-filtered navigation;
- Button, FormField ARIA wiring, StatusChip, DataTable keyboard activation, ConfirmDialog and QueryState states;
- LoginPage success and the unverified-email path.

**End-to-end tests** run against a real API, an in-memory MongoDB and the seed, with the web app built and served by `vite preview`.

1. The admin signs in and the overview passes axe.
2. The admin invites a teacher. The invite link is read from the captured email. A second browser accepts with a new account, lands in the school, and sees the "no assigned students" state.
3. The admin creates a student with an emergency contact and the workspace opens. A duplicate student number is rejected on the field.
4. The audit log shows `student.created` and `invitation.accepted`, and contains no values.
5. The teacher sees only Room 21 students and has no staff navigation.
6. The guardian is redirected to "My children" and sees only their linked child.
7. A wrong password shows an error.
8. The super admin opens the platform console.

One real accessibility defect was found and fixed: the account-menu button's accessible name did not contain its visible initials.

## 5. Files

- **New:**
  - `web/` (the whole workspace; see `web/src` for features, components and lib)
  - `web/e2e/*`, `web/playwright.config.js`
  - `packages/shared/src/schemas/students.js`
  - `server/src/modules/structure/*`
  - `server/src/modules/students/*` (models, policy, service, routes, and policy unit tests)
  - `server/test/students.test.js`
  - `docs/phase-3/README.md`
- **Modified:**
  - Root config: `package.json` (web workspace, `dev:web`, `e2e`), `eslint.config.js` (React and hooks rules for web), `.github/workflows/ci.yml` (web build artifact and a Playwright e2e job), `.gitignore`, `.env.example` (mail transport)
  - Shared package: `packages/shared/src/{constants,index}.js`
  - Server: `server/src/{app.js,config/env.js,services/mailer.js}`, `server/src/modules/{invitations,memberships,users}/*`, `server/scripts/seed-dev.js`
  - Docs: `docs/api/openapi.json`, `README.md`, `docs/phase-1/README.md` and `docs/phase-2/README.md` (roadmap)

## 6. Known gaps and honest limitations

1. **Nothing is pushed, and CI has not run on GitHub** (as instructed). The new e2e job installs Chromium with `npx playwright install --with-deps`; this has not been verified on a GitHub runner.
2. **Zod advisory GHSA-mrhx-c7xc-m3w5 (high)** is still open. It is fixed only in zod ≥ 4.6.6, and there is no fix for v3. It is mitigated by the 100 KB body limit and maximum sizes on every array schema. A migration to Zod 4 and zod-to-openapi v8 should be scheduled; Phase 4 is a good point to do it. `npm audit` reports no other issues.
3. **There is no separate academic-year model.** Classrooms carry an `academicYear` label such as `2026-2027`. Year rollover and archiving are not built.
4. **Internationalization is not started.** The UI is in English only, although `preferredLanguage` is stored. The RTL-ready layout is untested.
5. **Some components from §8.6 are not built yet** because nothing uses them: charts, VersionDiff, AIDraftFrame, the file uploader, date-range presets, the stepper and the timeline. They arrive with Phases 4–8.
6. **School policy toggles are left out of the Settings UI.** These are AI enabled, nurse approval, MFA required and languages. They have no behaviour yet, so showing them would create inert controls.
7. **The audit viewer shows actors as "You", "System" or a short ID.** Names are not resolved, because a staff directory lookup for every entry was deferred.
8. **The command palette searches navigation and students only.**
9. **Bulk student import (CSV) is not built.** The empty state says so.
10. **The PWA work is not done:** no service worker and no offline support. This is Phase 10.
11. **Docker compose was not run** (no daemon in this session). The e2e tests use an in-memory replica set instead.
12. **Only one visual check was made:** e2e and axe ran in headless Chromium. There was no manual cross-browser or screen-reader pass.

## Roadmap

- [x] Phase 1: Source audit and architecture
- [x] Phase 2: Backend foundation
- [x] **Phase 3: Web design system and core app** (this report)
- [ ] Phase 4: Allergies and emergency plans
- [ ] Phase 5: Cafeteria and AI ingredient recognition
- [ ] Phase 6: Training, messaging, family portal
- [ ] Phase 7: AI emergency and incident workflows
- [ ] Phase 8: Analytics and operations
- [ ] Phase 9: Flutter mobile app
- [ ] Phase 10: PWA, security, final QA

## Next execution prompt (Phase 4)

> **Phase 4 — Allergies and emergency plans.** Using `docs/phase-1/02-architecture-data-api.md` (AllergyRecord, AllergyChangeRequest, FileAsset, EmergencyPlan, EmergencyPlanVersion), `04-security-privacy.md` and `05-delivery-plan-and-risks.md` row 4, build on the Phase 3 code. First, migrate `zod` to v4 and `@asteasolutions/zod-to-openapi` to v8 to close GHSA-mrhx-c7xc-m3w5, keeping all tests green.
>
> **Backend:**
> - `AllergyRecord` CRUD with nurse verification. Only clinical roles can write it. Every change is audited with field names only.
> - `AllergyChangeRequest`: a guardian submits a change, and a nurse reviews it and applies or rejects it. Guardian input never changes a record directly.
> - `FileAsset` uploads to S3-compatible storage (MinIO locally) through short-lived signed URLs, with content-type and size limits and per-file authorization.
> - `EmergencyPlan` with immutable `EmergencyPlanVersion`: draft → submitted → approved → superseded/expired. A pre-update hook rejects any change once a version is approved. Store a content hash and stable paragraph IDs.
> - An expiry and review-reminder job.
> - Guardian views show approved versions only.
> - Teachers see approved information for their assigned students only.
> - Wire the existing `emergency-plans` and `plan-questions` domain modules where they apply. Do not call any AI provider yet.
>
> **Web:**
> - Add the student workspace's Allergies, Emergency plan and History tabs.
> - Add a guardian change-request flow in "My children".
> - Add a nurse review queue.
> - Add a printable plan view.
> - Add the `VersionDiff`, file uploader and timeline components with tests.
>
> **Tests:**
> - a parent IDOR suite;
> - version immutability;
> - an unapproved plan is never visible to guardians or teachers;
> - file authorization and expiry;
> - Playwright: nurse creates allergy → drafts plan → approves → guardian sees the approved plan only → teacher sees the approved summary;
> - axe on the new screens.
>
> Seed data must remain dev-only and clearly fictional. AI must never diagnose, set severity or modify records. Run lint, format, typecheck, all tests, builds and e2e, and fix every failure. Then report the files, database and API changes, test results, the updated roadmap and the gaps, and give the exact Phase 5 prompt. Keep committing locally; do not push unless told which repository to use.
