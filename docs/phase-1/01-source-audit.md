# Allergy School — Phase 1, Part A: Source Audit

**Subject:** `safe-bites-school-compass.zip` (Lovable prototype, "AllergySchool")
**Audit date:** 2026-12-08
**Scope:** every file in the archive (195 files, excluding `node_modules`), including the SQL migrations, server functions, React routes and components, tests, and config.

> Secret handling: the archive's `.env` holds six Supabase variables (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID` and their `VITE_` twins). Only the variable **names** were read. None of the values appear in this document or in the new project. The publishable key is a client key by design, but the file **should be rotated or deleted** before the archive goes to anyone else, because it identifies the live Supabase project.

---

## 1. Existing architecture report

### 1.1 Stack

| Layer | Technology in the prototype | Notes |
|---|---|---|
| Framework | **TanStack Start** 1.168 (React 19, file-based routing, SSR) | Built by Nitro for a **Cloudflare Workers** target (`@lovable.dev/vite-tanstack-config`). |
| Language | **TypeScript** 5.8 (strict) | The new product must be JavaScript (ES2022+). All logic has to be ported. |
| Styling | Tailwind CSS v4, shadcn/ui (46 Radix wrappers in `src/components/ui`), fonts Sora + Manrope, olive-green OKLCH palette | Per the brief, **none of this visual layer is reused**. |
| Data fetching | TanStack Query 5 | Fine to keep as a pattern in the new web app. |
| Database | **Supabase Postgres** with SQL migrations (`drizzle/migrations/0000–0007`); `drizzle/schema.ts` is empty | 15 tables, 9 SQL functions, 7 triggers, row-level security (RLS) on every table. |
| Authorization | **Postgres RLS** (`is_staff`, `is_guardian`, `has_role`) plus `SECURITY DEFINER` RPCs | The browser talks to the database directly. **RLS is the only authorization layer** for CRUD. |
| Auth | Supabase Auth (email/password, email confirmation, password recovery) plus Google OAuth through `@lovable.dev/cloud-auth-js` | Tokens live in the browser via supabase-js. No invitations, no MFA. |
| File storage | Supabase Storage, private bucket `ingredient-labels`, owner-folder RLS | Used only for temporary label photos. |
| Realtime | Supabase Realtime on `messages` | Used to refresh chat threads. |
| AI | **Lovable AI Gateway** (`@lovable.dev/ai-gateway` `generateResponse`), model string `openai/gpt-6-astra`, JSON-schema structured output | 10 server functions, all wrapped in `requireSupabaseAuth` middleware. |
| Analytics | `window.__lovableEvents.track` (Lovable-injected) plus Postgres counter triggers | |
| Error reporting | `lovable-error-reporting.ts`, `error-capture.ts` | Lovable-specific. |
| Tests | Vitest 4 + Testing Library + jsdom | 28 files, **111 tests**. |
| PWA | **None.** No manifest, no service worker; only `favicon.ico` and `robots.txt`. | |
| Mobile | **None.** | |

### 1.2 Runtime shape

```
Browser (React SPA, ssr:false on authenticated routes)
 ├── supabase-js ──► Postgres (RLS) ......... all CRUD: students, allergies, plans, menu,
 │                                            training, messages, tasks, decisions, questions
 ├── supabase-js ──► Storage (private bucket) . label photo upload/delete
 ├── supabase-js ──► Realtime ............... message inserts
 └── createServerFn (RPC over HTTP) ──► Cloudflare Worker
        └── requireSupabaseAuth (verifies JWT, builds user-scoped client)
              ├── role check (reads user_roles)
              ├── Lovable AI Gateway ......... 10 AI features
              └── supabaseAdmin (service role) only to increment activity counters
```

### 1.3 Key architectural facts

1. **Single tenant.** No table has a `school_id`. The data model assumes one school per deployment. This is the largest structural gap against the brief.
2. **Three roles only:** `admin | staff | parent` (`app_role` enum). The first account to sign up becomes admin; everyone else becomes a parent until an admin promotes them (`handle_new_user` trigger, `set_user_role` RPC). *Nurse* is not a role: it is a checkbox attestation (`confirmedNurse: true`) inside AI features. Teacher and cafeteria staff are both plain "staff".
3. **Most AI outputs are session-only.** The emergency guide, role briefing, translation, staff plan explanation, incident draft, task blocker analysis and task priority analysis are never saved. Only family plan-question drafts (`plan_question_drafts`) and cafeteria assessments (`cafeteria_review_decisions`) persist.
4. **AI features take the plan text from the client.** Every emergency-plan AI function accepts a free-text `plan` field that the staff member pastes or edits, plus a `confirmedApproved: true` checkbox. The server never loads the stored plan or checks that it is approved. "Approved plan" is asserted by the user, not enforced.
5. **Emergency plans are unversioned.** There is one `emergency_plans` row per student, upserted in place, with no approval status, approver, review date, version history or documents.
6. **Strong safety engineering in the AI layer.** Every AI feature returns IDs or labels instead of free text where it can. The app then renders the *original* source paragraphs, and a deterministic validator rejects outputs that omit, repeat or invent content. This is the most valuable asset in the codebase (see §4).
7. **Vendor lock-in:** Supabase (auth, DB, RLS, storage, realtime), Lovable (AI Gateway, OAuth, analytics, error reporting, build config) and Cloudflare (deploy target).
8. **No real data exists.** `AGENTS.md` repeatedly records "no auth users exist; the owner must sign up first". **Migration is code-only; there is no production data to move.**

### 1.4 Routes and pages

| Route | File | Audience | Purpose |
|---|---|---|---|
| `/` | `routes/index.tsx` | Public | Marketing landing page |
| `/auth` | `routes/auth.tsx` | Public | Sign in / sign up / forgot password / Google OAuth |
| `/reset-password` | `routes/reset-password.tsx` | Recovery session | Set new password |
| `/dashboard` | `_authenticated/dashboard.tsx` | All | Counts plus today's menu conflicts |
| `/students` | `_authenticated/students.index.tsx` | Staff: all; parent: linked children | List, search, add student |
| `/students/$id` | `_authenticated/students.$id.tsx` | Staff (edit), parent (read) | Allergies, emergency plan, guardians, 4 AI panels, print, delete |
| `/cafeteria` | `_authenticated/cafeteria.tsx` | All (staff tools gated) | Menu by date, conflict check, label/list AI review, assessments |
| `/training` | `_authenticated/training.tsx` | Staff | Modules, self-completion, admin team progress |
| `/messages` | `_authenticated/messages.tsx` | Staff and parents | One thread per student |
| `/plan-questions` | `_authenticated/plan-questions.tsx` | Parents ask; staff review | Family Q&A with AI draft and staff release |
| `/admin` | `_authenticated/admin.tsx` | Admin | People and role assignment |
| `/activity` | `_authenticated/activity.tsx` | Admin | Aggregate dashboard plus AI insights |
| `/tasks` | `_authenticated/tasks.tsx` | Staff (own), admin (all) | Operational tasks plus AI priority and blocker review |
| `/incidents` | `_authenticated/incidents.tsx` | Staff | AI incident draft (session-only) |

### 1.5 Database inventory (Postgres)

| Table | Key columns | RLS summary |
|---|---|---|
| `profiles` | id→auth.users, full_name, email | Self, plus all staff can read every profile |
| `user_roles` | user_id, role (`admin/staff/parent`) | Self-read; admin reads all; changes only via `set_user_role` |
| `students` | first/last name, grade, classroom (free text), DOB, notes | Staff: full CRUD on all students; guardians: read linked |
| `student_guardians` | student_id, user_id, relationship | Staff manage; guardian reads own links |
| `allergies` | student_id, allergen (free text), severity enum (`mild/moderate/severe`), reaction | Staff CRUD; guardian read |
| `emergency_plans` | **PK student_id**; symptoms, actions, medications, epinephrine_location, physician, emergency contact | Staff CRUD; guardian read |
| `menu_items` | name, served_on, ingredients (text), allergens text[] | Every signed-in user reads; staff manage |
| `training_modules` | title, summary, content, duration, sort_order | All read; admin manages |
| `training_completions` | module_id, user_id, completed_at | Own rows (insert and **delete**); admin reads all |
| `messages` | student_id, sender_id, body ≤4000 | Staff read all; guardian reads linked student |
| `activity_daily_counts` | day, category, total | Admin read; written only by triggers or the service role |
| `plan_questions` | student_id, requester_id, language, question, answer, reviewed_by/at | Guardian: own and linked; staff: all |
| `plan_question_drafts` | question_id, source_plan, draft, citations, review_notes | Staff only |
| `operational_tasks` | title, rationale, category, owner_id, due_date, completed bool, source range | Admin full; owner reads; completion via RPC |
| `cafeteria_review_decisions` | id (client UUID), source, assessment (3 values), review_snapshot jsonb | Staff insert and read; immutable (no update or delete grants) |

Functions: `has_role`, `is_staff`, `is_guardian`, `handle_new_user` (trigger), `set_user_role`, `increment_activity_count`, `count_school_activity` (trigger on 7 tables), `release_plan_answer`, `set_task_completion`.
Storage policy: bucket `ingredient-labels`, path must start with `auth.uid()/`, staff only.

Migration `0000` **inserts seed data into the production schema** (3 fictional students with realistic names, a sample emergency plan with physician and phone numbers, 5 menu items, 4 training modules). In the new build, seed data moves to a development-only script.

### 1.6 Tests (baseline measured during this audit)

| Result | Detail |
|---|---|
| `npm install` | Fails with the default resolver (`Cannot read properties of null (reading 'edgesOut')`, caused by the `rolldown` override). Succeeds with `--legacy-peer-deps`. |
| `vitest run` (as shipped) | **14 of 28 files fail to load:** `@testing-library/dom`, a required peer dependency of `@testing-library/react` 16, is missing from `package.json`. |
| `vitest run` (with `@testing-library/dom` added, not saved) | **28/28 files, 111/111 tests pass.** |
| `vite build` | Succeeds (Nitro, Cloudflare output). |
| `tsc --noEmit` | Clean. |

Coverage by area: pure-logic unit tests for every AI validator and the allergy matcher (`src/lib/*.test.ts`, 14 files), plus component tests (`src/test/*.test.tsx`, 14 files) that check consent gating, stale-review reset, failure preservation and success-only analytics. **There are no tests against a database:** no RLS tests, no tenant tests, no API integration tests and no end-to-end tests. Gateway calls are mocked.

### 1.7 Environment and deployment

- Env names: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID`, `VITE_*` twins. Server-only names referenced in code: `SUPABASE_SERVICE_ROLE_KEY`, `LOVABLE_API_KEY` (implicit in the Gateway SDK), `LOVABLE_CRON_SECRET(_PREVIOUS)`, `LOVABLE_DB_MIGRATION_URL`.
- Deploy: Lovable-managed Cloudflare Workers. There is no Dockerfile, no CI and no IaC.
- `cron-auth.ts` exists but no cron jobs are defined.

---

## 2. Existing feature inventory

Status key: **Implemented** = UI, backend and tests work together. **Partial** = present but missing key parts of the brief. **Absent** = no code.

| # | Feature (brief §) | Status | Where |
|---|---|---|---|
| 1 | Registration, login, logout (A) | Implemented (Supabase) | `routes/auth.tsx`, `_authenticated/route.tsx` |
| 2 | Forgot / reset password (A) | Implemented (Supabase) | `routes/auth.tsx`, `routes/reset-password.tsx` |
| 3 | Email verification (A) | Implemented by Supabase config, with no app UI | `auth.tsx` (`emailRedirectTo`) |
| 4 | Google OAuth | Implemented (Lovable) | `auth.tsx`, `integrations/lovable` |
| 5 | JWT / refresh rotation / revocation (A) | Delegated to Supabase; not controllable | — |
| 6 | Roles and role assignment (A) | Partial: 3 roles, single role per user | `0000_migration.sql`, `admin.tsx` |
| 7 | Invitations, activation and deactivation, permissions, multi-school, audit (A) | Absent | — |
| 8 | School management (B) | Absent (single tenant) | — |
| 9 | Student CRUD (C) | Partial: name, grade, room, DOB (not editable in UI), notes; hard delete | `students.*.tsx` |
| 10 | Allergy records (C) | Partial: allergen, severity, reaction; no source, verification, nurse reviewer or documents | `students.$id.tsx` |
| 11 | Emergency plan (C) | Partial: one mutable record, no versions or approval | `students.$id.tsx` |
| 12 | Guardian linking | Implemented (by existing account email only) | `students.$id.tsx` (`Guardians`) |
| 13 | Parent portal (D) | Partial: view children, allergies and plan, message, ask plan questions | multiple routes |
| 14 | Parent-submitted record updates and document uploads (D) | Absent | — |
| 15 | Menu items and deterministic conflict check (E) | Implemented | `cafeteria.tsx`, `lib/allergy-check.ts` |
| 16 | Label photo and pasted list AI extraction (E/F) | Implemented | `IngredientLabelReview.tsx`, `lib/label-review*.ts` |
| 17 | Editable extracted ingredients (E) | Implemented | `IngredientLabelReview.tsx` |
| 18 | Possible matches with evidence (F) | Implemented | `labelMatches()` |
| 19 | Cafeteria staff assessment (E) | Partial: 3 outcomes (brief requires 5), no notes, escalation or reference | `CafeteriaReviewDecision.tsx`, `0006` |
| 20 | Nurse escalation (E) | Absent | — |
| 21 | Training modules and completion (G) | Partial: text modules, self-toggle, no quizzes, renewals, categories, video or certificates | `training.tsx` |
| 22 | Emergency response guide (H) | Implemented, session-only, plan supplied by client | `EmergencyResponseGuide.tsx`, `lib/emergency-guide*.ts` |
| 23 | Role-specific briefing (I) | Implemented, session-only, no distribution | `RoleSpecificBriefing.tsx`, `lib/role-briefing*.ts` |
| 24 | Family plan translation (J) | Implemented, session-only, download only; no edit, approval or storage | `FamilyPlanTranslation.tsx`, `lib/plan-translation*.ts` |
| 25 | Family plan Q&A with staff release (K) | Implemented (persisted, enforced by an RPC) | `plan-questions.tsx`, `PlanQuestionReview.tsx`, `0004` |
| 26 | Staff plan question assistant (L) | Implemented, session-only | `StaffPlanQuestion.tsx` |
| 27 | Incident / near-miss reporting (M) | Partial: AI draft only; **no incident record is ever saved** | `IncidentReview.tsx`, `lib/incident-review*.ts` |
| 28 | Admin analytics (N) | Partial: 5 categories, 7/30/90 days, global (not per school), no suppression | `ActivityDashboard.tsx`, `0003` |
| 29 | AI activity insights (O) | Implemented, session-only | `ActivityInsights.tsx` |
| 30 | Operational tasks (P) | Partial: title, owner, due date, done/not done; no status set, priority, department, comments or history | `tasks.tsx`, `0005` |
| 31 | AI task blocker analysis (Q) | Implemented, notes typed in by hand | `TaskBlockerReview.tsx` |
| 32 | AI task priority analysis (R) | Implemented, tasks typed in by hand | `TaskPriorityReview.tsx` |
| 33 | Messaging | Implemented: one realtime thread per student | `messages.tsx` |
| 34 | Notifications (email, push, in-app) | Absent | — |
| 35 | Audit log | Absent | — |
| 36 | PWA | Absent | — |
| 37 | Mobile app | Absent | — |
| 38 | Print emergency plan | Implemented (`window.print`, print CSS) | `students.$id.tsx` |
| 39 | Privacy-safe event analytics | Implemented (Lovable events, closed properties) | `src/test/activity-events.test.tsx` |
| 40 | Privacy policy, terms, support pages | Absent | — |

---

## 3. Feature comparison matrix

Columns follow the brief: (1) Feature · (2) Existing implementation · (3) Source files · (4) Current limitations · (5) Required improvements · (6) Backend/API · (7) Web · (8) Flutter · (9) Security and authorization · (10) Testing.

| Feature | Existing implementation | Source files | Current limitations | Required improvements | New backend/API | Web | Flutter | Security & authz | Testing |
|---|---|---|---|---|---|---|---|---|---|
| **Authentication** | Supabase email/password, confirmation email, recovery, Google OAuth | `routes/auth.tsx`, `reset-password.tsx`, `hooks/use-auth.ts`, `integrations/supabase/*`, `integrations/lovable` | Vendor-managed tokens; no rotation control, revocation list, invitations, MFA or session list; first sign-up becomes admin | Own JWT access plus rotating refresh tokens with reuse detection; email verification; reset; invitations; session management; optional TOTP for admins and nurses | `/auth/*` (register, login, refresh, logout, logout-all, verify-email, forgot, reset, sessions, accept-invite) | Login, invite acceptance, verify, forgot, reset, sessions page | Login, secure token store, silent refresh, biometric unlock (optional) | Argon2id; hashed single-use tokens; httpOnly refresh cookie (web); rate limits; lockout; no account enumeration | Unit (token service); integration (rotation, reuse, expiry, revocation); e2e login |
| **Roles & permissions** | `admin/staff/parent`, single role, `set_user_role` RPC, self-demotion blocked | `0000_migration.sql`, `admin.tsx`, `use-auth.ts` | No nurse, teacher, cafeteria or super-admin roles; no per-school role; no permission model | 6 roles; per-school membership with one or more roles; permission catalog; custom role overrides by school admin | `/schools/:id/members`, `/roles`, `/permissions` | Staff management, role editor | Role-aware navigation | Least privilege; super admin cannot read clinical data by default (break-glass with audit) | Permission matrix tests per role × endpoint |
| **Multi-school / tenancy** | None | — | Single tenant | `schoolId` on every school record; membership-scoped requests; super-admin onboarding | `/platform/schools`, `/schools/:schoolId/...` prefix | School switcher | School switcher | Mandatory tenant filter (Mongoose plugin) plus compound indexes | Cross-school access tests on every module |
| **School management** | None | — | — | Profile, address, timezone, academic years, departments, classrooms and grades, groups, settings, notification preferences, subscription | `/schools/:id`, `/classrooms`, `/departments`, `/groups`, `/academic-years`, `/settings` | Onboarding wizard, profile, settings | View-only school info | Admin-only writes; audit | CRUD and isolation tests |
| **Student management** | Name, grade, room text, DOB (no UI), notes; search; hard delete | `students.index.tsx`, `students.$id.tsx` | No student ID number, photo, enrollment status, emergency contacts or classroom reference; hard delete cascades all history | Full profile; classroom refs; enrollment status; soft delete or archive; photo with consent flag | `/students` CRUD, search, filter, pagination | Student list (table), detail workspace | Assigned-students list, detail | Staff see students in scope (teachers: assigned classrooms); guardian: linked only | Parent-IDOR tests; teacher-scope tests |
| **Allergy records** | allergen, severity, reaction | `students.$id.tsx`, `allergy-check.ts` | No category, symptoms, exposure, avoidance, source, verification status, reviewing nurse, documents or history | Full record per the brief; *severity as recorded by source*; verification workflow; parent-submitted change requests | `/students/:id/allergies`, `/allergy-change-requests` | Allergy panel, verify action, change request queue | Read; parent submit change | Only nurse and admin verify; AI never writes | Workflow and authorization tests |
| **Emergency plans** | One mutable row per student; structured fields; print | `students.$id.tsx` | No versions, approval, approving authority, review date, documents or history; AI uses client-pasted text | `EmergencyPlan` plus immutable `EmergencyPlanVersion`; draft → approved → superseded or expired; review reminders | `/students/:id/emergency-plans`, `/versions`, `/approve`, `/supersede` | Plan viewer, editor, version diff, print | Read-only viewer with "as of" stamp | Approve: nurse or admin; parents read approved only; AI loads the approved version server-side | Version immutability; unapproved-plan rejection |
| **Parent portal** | View children, allergies and plan; messages; plan questions | `students.*`, `messages.tsx`, `plan-questions.tsx` | Cannot submit updates or documents; no notifications; no request tracking; no language preference stored | All D items; preferred language on profile; request tracker | `/me/children`, `/change-requests`, `/files` | Family dashboard | Family app (primary channel) | Guardian-link checks on every request | Parent-isolation suite |
| **Cafeteria: menu & ingredient review** | Menu by date; deterministic conflicts; label photo or list AI review; editable ingredients; 3-option assessment; recent assessments | `cafeteria.tsx`, `IngredientLabelReview.tsx`, `CafeteriaReviewDecision.tsx`, `lib/label-review*.ts`, `lib/cafeteria-decisions.ts`, `0002`, `0006` | Parents can read the menu page; only 3 outcomes; no notes, escalation, reference number or review history per item; product and menu data not linked | `MenuItem`, `IngredientLabel`, `IngredientReview`, `CafeteriaDecision` with the 5 required outcomes, notes, reference, escalation; per-item history | `/cafeteria/menu-items`, `/ingredient-labels`, `/ingredient-reviews`, `/decisions`, `/escalations` | Cafeteria workspace | Camera scan flow | Cafeteria role sees a minimal allergy projection; decision never says "safe" without qualifier | Decision tests; wording tests; isolation |
| **AI ingredient extraction & matching** | Gateway vision or text extraction; only unique allergen terms sent; deterministic `labelMatches` | `lib/label-review.functions.ts`, `lib/label-review.ts`, `lib/allergy-check.ts` | Matcher is substring-only (`"nut"` matches `"coconut"`); no deterministic synonym dictionary; no normalization step | Keep the AI prompt and schema; add a deterministic synonym and derivative dictionary; separate uncertain items; store AI run metadata | `ai/ingredient-extraction` service | Review screen | Same via API | Pseudonymous refs; only allergen terms to the provider | Synonym tests; prompt-injection fixtures |
| **Nurse escalation** | None | — | — | Escalation queue; nurse resolution | `/escalations` | Nurse queue | Push to nurse | Nurse and admin only | Workflow tests |
| **Training academy** | Text modules; self-mark complete or **un-complete**; admin team progress | `training.tsx`, `0000` seed | No categories, video, quizzes, renewal, certificates or overdue alerts; completion is self-attested and reversible | Courses → modules → quiz; completion record immutable; annual renewal; admin dashboard | `/training/courses`, `/modules`, `/attempts`, `/completions`, `/assignments` | Learner and admin views | Learner view | Completion is not a professional certification (UI copy) | Quiz scoring; renewal date tests |
| **Emergency response guide** | Paragraph classification; renders original text; full-coverage validator | `lib/emergency-guide*.ts`, `EmergencyResponseGuide.tsx` | Plan pasted by client; session-only; no acknowledgement | Load approved version server-side; persist guide and acknowledgements; precedence banner | `/emergency-guides` | Guide generator and viewer | Viewer plus acknowledge | Staff in scope; requires an approved version | Port the existing 8 validator tests plus grounding tests |
| **Role-specific briefing** | Relevance labels per paragraph; nurse attestation checkbox | `lib/role-briefing*.ts`, `RoleSpecificBriefing.tsx` | Session-only; nurse is a checkbox, not a role; no distribution | Persist; real nurse review; distribute to assigned staff; acknowledgements | `/staff-briefings` | Nurse builder; staff inbox | Staff inbox | Nurse role required to approve | Port existing tests |
| **Family plan translation** | Paragraph 1:1 translation; numeric fidelity check; download | `lib/plan-translation*.ts`, `FamilyPlanTranslation.tsx` | Session-only; no editing, approval, storage or release to family | Side-by-side editor; approve; store version and language; release to family | `/plan-translations` | Translation workspace | Family view of approved translation | Approve: nurse or admin | Port numeric-fidelity tests; add name and medication preservation |
| **Family plan Q&A** | Persisted question → AI draft → staff release RPC | `plan-questions.tsx`, `PlanQuestionReview.tsx`, `lib/plan-questions*.ts`, `0004` | Draft grounded on client-pasted plan; any staff may release; no edit history | Load approved plan server-side; nurse or authorized release; store the draft and the final answer separately | `/plan-questions`, `/drafts`, `/release` | Family ask and history; staff queue | Family ask and history | Families never read drafts (enforced by query projection and tests) | Approval-bypass tests |
| **Staff plan question assistant** | Grounded explanation with citations | `lib/staff-plan-question*.ts`, `StaffPlanQuestion.tsx` | Session-only | Persist in private review state; approval | `/staff-plan-questions` | Assistant panel | Assistant | Staff in scope | Grounding tests |
| **Incident reporting** | AI structuring of de-identified free text; session-only | `lib/incident-review*.ts`, `IncidentReview.tsx` | **No incident record exists**; no fields, attachments, follow-ups or nurse finalization | Full `IncidentReport` and `IncidentReview`; AI draft attaches to the report; nurse finalizes | `/incidents`, `/incidents/:id/review`, `/ai-draft` | Report form; nurse review | Quick report on phone | Reporter, nurse and admin access; audit | Workflow and authorization tests |
| **Admin analytics** | Daily counters by trigger; 7/30/90 days; chart | `lib/activity-summary*.ts`, `ActivityDashboard.tsx`, `0003` | Global counts; 5 categories; UTC days; no custom range or suppression | Per-school, 12+ categories, school-timezone days, custom range, small-count suppression | `/analytics/summary` | KPI cards, trends, distributions | — (admin web only) | Admin only; no identifiers in aggregates | Suppression and privacy tests |
| **AI activity insights** | Equal-block evidence; validated JSON | `lib/activity-insights*.ts`, `ActivityInsights.tsx` | Hard-coded floor date `2026-11-16`; session-only | Per school; persist `ActivityInsight`; convert to task | `/analytics/insights` | Insights panel | — | Admin only | Port tests |
| **Operational tasks** | Create from recommendation; owner; due date; complete or reopen | `tasks.tsx`, `OperationalTaskEditor.tsx`, `lib/operational-tasks.ts`, `0005` | Boolean done only; no priority, department, status set, comments, attachments or history | Full P spec | `/tasks`, `/tasks/:id/comments`, `/history` | Task board and table | My tasks | Admin manages; owner updates status | State-machine tests |
| **AI blocker / priority analysis** | Admin pastes task notes; validated citations; deterministic due-date evidence | `lib/task-blockers*.ts`, `lib/task-priority*.ts`, components | Inputs typed by hand, not drawn from task records | Select tasks from the database; server builds the evidence; output never mutates tasks | `/tasks/analysis/blockers`, `/priorities` | Analysis panels | — | Admin only | Port tests |
| **Messaging** | One realtime thread per student | `messages.tsx`, `0001` | Any staff can read every thread; no read receipts, attachments, moderation or notifications | Threads by student and participants; attachments; notifications; unread counts | `/threads`, `/messages`, SSE or WebSocket | Inbox | Inbox plus push | Guardian-link checks; staff scope | Isolation tests |
| **Notifications** | None | — | — | In-app, email, push; preferences; neutral wording | `/notifications`, device tokens | Bell and centre | FCM/APNs | No medical detail in previews or subjects | Content-redaction tests |
| **Audit log** | None | — | — | Append-only audit for sensitive actions | `/audit-logs` | Audit viewer | — | Admin or super admin read; immutable | Write-on-action tests |
| **PWA** | None | — | — | Manifest, service worker, offline page, update prompt; no PHI caching | — | Yes | — | NetworkOnly for API; caches cleared on logout | Playwright offline tests |
| **Platform super admin** | None | — | — | Schools, subscriptions, AI usage, platform audit | `/platform/*` | Platform console | — | Separate role; no default clinical access | Authorization tests |

---

## 4. Gap analysis and reusable functionality

### 4.1 Gaps that block a multi-school product (ranked)

1. **No tenant model.** Every collection needs `schoolId` and every query needs a tenant guard.
2. **Authorization lives only in Postgres RLS.** Moving to MongoDB removes RLS entirely, so every rule must be re-implemented as server-side policy plus tests. The existing RLS policies are the specification for that work (§4.3).
3. **"Approved plan" is user-asserted.** AI features must load an approved `EmergencyPlanVersion` by ID on the server.
4. **Session-only AI outputs.** The brief requires stored drafts, review states, approvals and release for 8 of the 11 AI features.
5. **No incident records, nurse escalations, notifications, audit log, invitations, PWA or mobile app.**
6. **Coarse roles.** Teacher and cafeteria staff currently see every student and every allergy.
7. **Hard deletes** of students and allergies destroy history, and the cascade removes messages and questions.
8. **Production seed data** sits inside migration `0000`.
9. **Matcher false-negative risk.** `"tree nut"` does not deterministically match `"almond"`, and `"milk"` does not match `"whey"` unless the AI suggests it. False positives also occur (`"nut"` in `"coconut"`; `"egg"` in `"eggplant"`). The direction to fix is a deterministic synonym dictionary plus the AI, with the dictionary maintained by a qualified reviewer.
10. **Training seed content contains clinical instructions** (epinephrine steps and timing). It must be reviewed by a qualified clinician before shipping as default content, or replaced with school-supplied material.

### 4.2 Business logic to port (TypeScript → JavaScript, behaviour preserved)

| Asset | From | Reuse plan |
|---|---|---|
| Deterministic allergen conflict check | `lib/allergy-check.ts` | Port; extend with the synonym dictionary and word-boundary matching. Keep the fail-safe direction: never *suppress* a match the old matcher found unless a reviewer-approved exception list says so. |
| Label input and extraction schemas, file validation, `labelMatches` | `lib/label-review.ts` | Port to Zod in JS; reuse the extraction JSON schema verbatim. |
| Plan paragraphing and full-coverage guide validator | `lib/emergency-guide.ts` | Port exactly. This is the core grounding mechanism (IDs, not prose). |
| Role briefing relevance validator and focus labels | `lib/role-briefing.ts` | Port exactly. |
| Translation 1:1 and numeric-fidelity validator; review document | `lib/plan-translation.ts` | Port; add exact-match checks for medication names and phone numbers (extracted tokens). |
| Grounded answer validator (citations, `notInPlan`) | `lib/plan-questions.ts` | Port; shared by family Q&A and the staff assistant. |
| Incident draft validator (coverage, evidence, no treatment fields) | `lib/incident-review.ts` | Port; the input becomes the stored incident narrative. |
| Activity windowing and equal-block evidence | `lib/activity-summary.ts`, `lib/activity-insights.ts` | Port; school timezone instead of UTC; remove the hard-coded floor date. |
| Task priority evidence (UTC days, overdue rules) and validator | `lib/task-priority.ts` | Port; read tasks from the DB. |
| Task blocker validator (≥2 tasks per recurring blocker) | `lib/task-blockers.ts` | Port. |
| All 10 system prompts and JSON schemas | `lib/*.functions.ts` | Move into versioned prompt files under `server/src/modules/ai/prompts/`, with `promptVersion` stored on each AI run. |
| Gateway error mapping (payment_required, rate_limited, refusal, incomplete) | `lib/*.functions.ts` | Generalize into the AI service's error taxonomy. |
| Safety copy ("not a safety clearance", "do not wait for AI in an emergency", family-review notices) | components | Keep the wording as product copy and review it with the school's counsel. |
| Idempotent decision save (client-generated ID reused on retry) | `CafeteriaReviewDecision.tsx` | Keep as `Idempotency-Key` header support on POST endpoints. |
| Stale-review reset (any input change clears consent and draft) | all AI components | Keep as a UI rule in both clients. |
| Success-only, closed-property analytics | `activity-events.test.tsx` | Keep as a backend rule: emit `ActivityEvent` only after a successful commit. |
| 111 test cases | `src/lib/*.test.ts`, `src/test/*.test.tsx` | Port every logic test to the backend suite (Vitest). Re-implement UI tests against the new components. |

### 4.3 RLS rules to re-implement as server policy (and test)

| Prototype rule | New policy |
|---|---|
| Guardians read only linked students, allergies, plans and messages | `StudentGuardian` link required; parents see **approved** plan versions only |
| Staff manage all students | Narrowed: admin and nurse manage; teachers read assigned classrooms; cafeteria gets the minimal projection |
| Plan-question drafts are staff-only; release only via RPC that sets `reviewed_by` | Draft collection never returned by any family endpoint; release endpoint requires `planQuestion.release` permission |
| Tasks: admin manages; owner reads and completes | Same, plus status transitions per role |
| Cafeteria decisions are immutable | No update or delete route; corrections create a superseding decision |
| Activity counts: admin-only, aggregate-only | Same, per school, with suppression |
| Label photos: owner folder only | `FileAsset` ownership plus signed short-lived URLs |
| Cannot demote yourself from admin | Keep: a school must always have at least one active admin |

### 4.4 Supabase and Lovable dependencies to replace

| Dependency | Replacement |
|---|---|
| `@supabase/supabase-js` (client and server), Supabase Auth | Express REST API plus own JWT auth service |
| Postgres plus RLS, SQL functions and triggers | MongoDB plus Mongoose, a service-layer policy engine, domain events |
| Supabase Storage | `StorageProvider` abstraction (S3-compatible: AWS S3, Cloudflare R2 or MinIO for dev) |
| Supabase Realtime | Server-Sent Events (web) and push/polling (mobile) for messages and notifications |
| `@lovable.dev/ai-gateway` | `AIProvider` abstraction with provider adapters, configured centrally |
| `@lovable.dev/cloud-auth-js` (Google OAuth) | Optional later: OpenID Connect via `openid-client` (deferred; see risks) |
| `window.__lovableEvents`, Lovable error reporting | Server `ActivityEvent` plus structured logging (pino) and optional Sentry (PII-scrubbed) |
| TanStack Start, Nitro, Cloudflare build | Vite SPA (static hosting) plus a Node/Express container |
| `drizzle/` migrations | `migrate-mongo` migrations plus Mongoose index sync |

### 4.5 Functionality deliberately not carried over

| Item | Reason |
|---|---|
| "First sign-up becomes admin" | Unsafe for multi-tenant. Replaced by super-admin school onboarding plus invitation of the first school admin. |
| Self-service public sign-up that lands as "parent" | Replaced by invitation-based onboarding. Open registration is optional per school, and new accounts get no student access until linked. |
| Training "mark as not complete" (deletes the completion) | Completion records are immutable; an admin can void one with a reason. |
| Seed data in migrations | Moved to the `npm run seed:dev` script, refused when `NODE_ENV=production`. |
| Lovable visual design (Sora/Manrope, olive palette, dark sidebar, rounded-2xl cards) | Brief requires a new identity. |
