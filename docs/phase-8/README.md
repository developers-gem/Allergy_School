# Phase 8: Analytics, operations and staff guidance

This phase adds:

- **activity analytics**: privacy-safe activity counts for 12 categories, a daily aggregation job in the school's time zone, a dashboard with small-count suppression and a table view, and AI insights over the counts only;
- **operational tasks**: a state machine, owners, priorities, due dates, comments, an immutable history and attachments. Tasks are created by hand, from an insight suggestion or from a signed incident's follow-up. Assignment, blocked and overdue notifications are sent, and a read-only AI review looks for blockers and priorities;
- **the Phase 7 carry-overs**: nurse-approved **emergency guides** with staff acknowledgements and an overdue reminder; **role briefings**, which the nurse approves, sends and staff acknowledge; and a **staff plan assistant** that answers from the approved plan with citations.

AI never diagnoses, sets severity, changes a task or writes an official record:

- An insight stays a draft until a person marks it reviewed or turns a suggestion into a task.
- A task review never writes to a task. A grep test checks the module, and a behaviour test compares the tasks before and after.
- Guides and briefings only rearrange or label the approved plan's own paragraphs (by paragraph id), and the nurse approves them.
- The plan assistant's answer is labelled unreviewed until the nurse answers. It is refused while an emergency is active for the student.

With AI off, every screen works: guides start with every paragraph under one heading, briefings start as "Role assignment unclear", and questions go straight to the nurse.

All data in the seed and the tests is fictional. No compliance certification is claimed.

## 1. What was built

### Activity events and aggregation (`server/src/modules/analytics/`)

- **`ActivityEvent`** holds only `schoolId`, `category`, `subtype`, `occurredAt` and the school-local `localDay`.
  - It holds no user id, student id or free text. The schema is strict, so other fields throw.
  - Events expire after 400 days (TTL index).
- **Events are derived from the audit log.** `recordAudit` maps audit actions to category and subtype pairs (`activity-map.js`) and emits them in the same transaction when there is one, so every module emits without touching each service.
  - The mapping covers all 12 categories, and a test checks that.
  - Family messages are emitted from `messages.service.js`, which has no audit entry per message.
- **Daily aggregation** (`runAnalyticsMaintenance`) rebuilds the last 3 local days per school into `ActivityDailyAggregate`. It is unique per (school, day, category, subtype) and uses `$set` upserts, and counts that drop to zero are zeroed. Running it twice, or on two instances, gives the same result.
- **Reads** use the aggregates for past days and live events for today and for any day not yet aggregated.

### Analytics API and dashboard

- `GET /analytics/summary?range=today|7d|30d|90d|custom` returns:
  - totals per category and subtype;
  - a series by day, or by week when the range is over 31 days.
- **Small-count suppression:** every count from 1 up to the school's threshold (default 5) is returned as `{ count: null, suppressed: true }`. A zero stays 0. The web shows "Fewer than 5" and never a guess.
- **Dashboard** (`web/src/features/analytics/`):
  - range picker and KPI tiles;
  - one small single-hue column chart per category, each with a screen-reader summary and a hover tooltip; suppressed buckets show a hatched stub;
  - a "Show as tables" toggle with the same values, and a breakdown by subtype.

### AI insights (`activity-insight@1`)

- The AI is given only the suppressed per-category evidence (totals, and first and last blocks), and only for ranges up to 90 days.
- `postValidate` rejects an output that:
  - talks about a suppressed category;
  - claims a trend for an empty category;
  - uses a number that is not in that category's evidence or the range length;
  - contains advice language.
- A rejected or AI-off run **stores nothing** and returns the reason. The dashboard numbers stay available.
- An insight is shown in an "AI insight: not reviewed" frame until someone marks it reviewed.
- "Create a task" on a suggestion opens the task form with `source: activity_insight`. Saving it links the task to the insight and marks the insight reviewed, because a person acted on it.

### Operational tasks (`server/src/modules/tasks/`)

- **`OperationalTask`:**
  - fields: title, description, owner, optional department, priority, due date, status, blocked/completion/cancel notes, attachments;
  - `source`: `manual`, `activity_insight`, `incident`, `blocker_analysis` or `priority_analysis`, with a reference id.
- **State machine** (shared `TASK_TRANSITIONS`):

  | From | Allowed next statuses |
  | ---- | --------------------- |
  | `open` | `in_progress`, `blocked`, `completed`, `cancelled` |
  | `in_progress` | `open`, `blocked`, `completed`, `cancelled` |
  | `blocked` | `open`, `in_progress`, `cancelled` |
  | `completed`, `cancelled` | none (closed for good) |

  - Moving to blocked or cancelled needs a note.
  - A move that is not allowed is `409 TASK_TRANSITION_INVALID`.
  - Moves use a conditional update; a concurrent change gives `409 TASK_CHANGED`.
- **`TaskHistory`** is append-only: updates and deletes throw `TASK_HISTORY_LOCKED`. It records creation, edits (long text is noted as changed but not copied), reassignment, status moves with notes, comments and attachments.
- **Who can do what:**
  - Managers (`task.manage`) see, create, edit and assign any task.
  - Owners (`task.update_own`) see their own tasks, move them, comment and attach files.
  - Any other task id is 404.
- **Creation from a signed incident:** the incident must be signed. "Create task" sits next to each follow-up in the signed report and pre-fills the follow-up text.
- **Attachments** use the existing signed-upload flow with the new `task_attachment` purpose. It takes no student, has general sensitivity, and is readable only by people who can open the task.
- **Notifications:**
  - `task_assigned` to the new owner;
  - `task_blocked` to managers;
  - `task_overdue` once per task and due date, claimed through a unique `TaskReminder`, so the hourly job is idempotent across instances.
- **AI task review** (`task-blockers@1`, `task-priorities@1`):
  - A manager selects 1–20 tasks and confirms the text holds no personal or medical details. Staff and student names are also replaced with placeholders before sending.
  - The result is stored as a `TaskAnalysis` (with numbers-only evidence) and shown as suggestions. The module has no write path to tasks.

### Emergency guides (`server/src/modules/guidance/guides.service.js`)

- A guide is a student's **approved plan, word for word**, sorted into five sections: warning signs, response actions, medication instructions, medication location, and other details.
- The AI (`emergency-guide@1`) returns only paragraph ids per section. Validation requires every paragraph exactly once.
- The person drafting sorts or corrects the sections. The nurse (`plan.approve`) approves; approval locks the guide and archives the previous approved guide for that student.
- Staff who can see the student acknowledge it. A reminder is sent once per person after 3 days without an acknowledgement.
- A guide built from an older plan version shows "The plan has changed".

### Role briefings (`briefings.service.js`)

- For a student and a role (teacher, cafeteria, substitute and so on), every plan paragraph is labelled:
  - direct role responsibility;
  - shared response awareness;
  - supporting context;
  - unclear.
- The AI (`role-briefing@1`) only labels paragraph ids.
- The nurse edits the labels and approves with an explicit confirmation (`confirmedNurse: true`). The briefing is then locked.
- The nurse sends it to chosen staff (holders of `briefing.receive`). Recipients see it in their inbox and acknowledge it, and the nurse sees who has acknowledged it.

### Staff plan assistant (`staff-questions.service.js`)

- A staff member asks about a student in their scope who has an approved plan.
- A student without an approved plan gets `409 NO_APPROVED_PLAN`. During an active incident the request gets `409 INCIDENT_ACTIVE` before any AI call, and the page says to follow the emergency screen.
- The AI (`staff-plan-answer@1`) must cite plan paragraph ids, or say the answer is not in the plan. Advice that is not quoted from a cited paragraph is rejected.
- The draft is private to the asker and shown in an "AI draft answer: not reviewed by the nurse" frame, with the cited paragraphs quoted.
- The asker can send it to the nurse. Without a usable draft, the question goes straight to the nurse.
- The nurse answers, citing paragraphs or marking it outside the plan, or closes it with a note.
- The prototype's grounding tests were ported (`guidance/__tests__/grounding.test.js`).

### Web (`web/src/features/analytics`, `tasks`, `guidance`, `operations/common.jsx`)

- **Navigation:**
  - Care adds **Emergency guides**, **Staff briefings** and **Plan assistant**.
  - A new **Operations** section has **Tasks** and **Analytics**.
  - All are shown by permission.
- **Pages:**
  - Tasks: list with filters and selection for AI review, detail with status moves, comments, history and attachments, and a create/edit drawer.
  - Analytics dashboard and insights panel.
  - Guides: list, detail with the section sorter, approval and acknowledgement.
  - Briefings: inbox plus management, and a detail page with labels, approval, sending and acknowledgement.
  - Plan assistant (ask, my questions, nurse queue) and a question page.
- **Links:** the student's plan tab links to that student's guides, and the signed incident report has "Create task" on each follow-up.
- Every page uses the real API. There is no placeholder data.

### Seed (development only, fictional)

One open task for the teacher: "Check the classroom first-aid kit is stocked (FICTIONAL)". No activity, insights, guides or briefings are seeded; they come from real actions.

## 2. Database changes

| Collection | Notes |
| ---------- | ----- |
| `activityevents` | category, subtype, occurredAt, localDay. TTL of 400 days; index (schoolId, localDay, category). |
| `activitydailyaggregates` | unique (schoolId, day, category, subtype); `count` |
| `activityinsights` | range, threshold, suppressed evidence, trends, improvements, limitations, aiRun, reviewedBy/At, convertedTaskIds |
| `operationaltasks` | source, owner, department, priority, dueDate, status, notes, attachmentFileIds, completedAt, commentCount. Indexes (schoolId, status, dueDate) and (schoolId, ownerId, status). |
| `taskcomments` | append-only comments |
| `taskhistories` | append-only (updates and deletes throw) |
| `taskanalyses` | kind, taskIds, numbers-only evidence, result, aiRun |
| `taskreminders` | unique (taskId, dueDate) |
| `emergencyguides` | sections of paragraph ids, ai suggestion, status, approvedBy/At, acknowledgements. Partial unique index: one approved guide per student. Locked once approved. |
| `guidereminders` | unique (guideId, userId) |
| `staffbriefings` | targetRole, paragraph labels, ai, status, recipients (deliveredAt, acknowledgedAt). Locked once out of draft. |
| `staffplanquestions` | question, private draft, aiRun, status, nurse review |
| `fileassets` | new purpose `task_attachment`, which takes no student |

## 3. API changes (`/api/v1`; OpenAPI regenerated: 159 paths, 204 operations, up from 129 and 166)

All routes are under `/schools/:schoolId`.

**Analytics:**

| Method and path | Permission |
| --------------- | ---------- |
| `GET /analytics/summary` | `analytics.read` |
| `POST /analytics/insights` | `insights.generate` |
| `GET /analytics/insights` | `analytics.read` |
| `GET /analytics/insights/:id` | `analytics.read` |
| `POST /analytics/insights/:id/review` | `insights.generate` |

**Tasks:**

| Method and path | Permission |
| --------------- | ---------- |
| `GET /tasks`, with filters for status (including active and overdue), priority, owner (`me`), department, source and q | `task.update_own` |
| `POST /tasks` | `task.manage` |
| `GET /tasks/:id`, `PATCH /tasks/:id` | owner or manager |
| `POST /tasks/:id/status` | owner or manager |
| `GET` and `POST /tasks/:id/comments` | owner or manager |
| `GET /tasks/:id/history` | owner or manager |
| `POST /tasks/:id/attachments` | owner or manager |
| `GET /tasks/assignees` | `task.manage` |
| `POST /tasks/analysis/:kind`, `GET /tasks/analysis/:kind`, `GET /tasks/analysis/:kind/:analysisId` | `task.manage` |

**Emergency guides:**

| Method and path | Permission |
| --------------- | ---------- |
| `GET /emergency-guides`, `GET /emergency-guides/:id` | `plan.read` |
| `POST /emergency-guides` | `guide.generate` |
| `PUT /emergency-guides/:id/sections` | `guide.generate` |
| `POST /emergency-guides/:id/approve` | `plan.approve` |
| `POST /emergency-guides/:id/acknowledge` | `guide.acknowledge` |

**Staff briefings:**

| Method and path | Permission |
| --------------- | ---------- |
| `GET /staff-briefings/inbox` | `briefing.receive` |
| `GET /staff-briefings/recipients` | `briefing.approve` |
| `GET /staff-briefings`, `POST /staff-briefings` | `briefing.generate` |
| `GET /staff-briefings/:id` | manager, or recipient once sent |
| `PUT /staff-briefings/:id/labels` | `briefing.generate` |
| `POST /staff-briefings/:id/approve`, `POST /staff-briefings/:id/distribute` | `briefing.approve` |
| `POST /staff-briefings/:id/acknowledge` | recipient |

**Staff plan questions:**

| Method and path | Permission |
| --------------- | ---------- |
| `GET /staff-plan-questions` (`scope=mine\|review`), `POST /staff-plan-questions` | `staffPlanQuestion.ask` |
| `GET /staff-plan-questions/:id` | asker, or reviewer once submitted |
| `POST /staff-plan-questions/:id/submit` | asker |
| `POST /staff-plan-questions/:id/review` | `staffPlanQuestion.approve` |

**New error codes:**

- `TASK_TRANSITION_INVALID`, `TASK_CHANGED`, `TASK_CLOSED`, `TASK_HISTORY_LOCKED`, `TASK_ATTACHMENT_LIMIT`;
- `GUIDE_NOT_DRAFT`, `GUIDANCE_LOCKED`, `PLAN_CHANGED`, `NO_APPROVED_PLAN`;
- `BRIEFING_NOT_APPROVED`, `NOT_A_RECIPIENT`;
- `INCIDENT_ACTIVE`, `QUESTION_NOT_OPEN`.

**New notification types:** `task_assigned`, `task_overdue`, `task_blocked`, `guide_approved`, `guide_ack_overdue`, `briefing_distributed`, `staff_question_submitted`, `staff_question_reviewed`.

## 4. Test results (all run in this session)

| Check | Result |
| ----- | ------ |
| `npm run lint` | clean (two justified, commented `eslint-disable` lines: a bounded advice regex and a test file read) |
| `npm run format:check` | clean |
| `npm run typecheck` (server and web, `tsc --checkJs`) | clean |
| Server tests (Vitest with in-memory MongoDB replica set) | **263 passed** in 31 files |
| Web tests (Vitest with Testing Library) | **96 passed** in 13 files |
| Playwright e2e with axe (WCAG 2.1 A/AA, serious and critical fail) | **34 passed** |
| `npm run build` (OpenAPI and Vite) | OK: 159 paths, 204 operations |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `seed:dev` run twice on an empty replica set | OK and idempotent |

**New server tests** (`server/test/analytics-tasks.test.js`, `server/test/guidance.test.js`, `guidance/__tests__/grounding.test.js`):

- **Analytics:**
  - events and analytics payloads hold no ids or free text (schema plus a payload scan), and every category is mapped;
  - the school-time-zone day boundary;
  - aggregation run twice gives identical rows;
  - suppression below the threshold;
  - insight rejections (an invented number, an empty category, a suppressed category, advice), the AI-off path stores nothing, review, and conversion to a task.
- **Tasks:**
  - every allowed and disallowed transition, with history on each move and history immutability;
  - edits, comments and attachments;
  - an incident-sourced task requires a signed incident;
  - the overdue reminder is sent once.
- **Task analysis:** redaction, rejection, and no mutation (tasks compared before and after), plus a grep test that the analysis module and prompts contain no task writes.
- **Guidance:**
  - guide coverage validation, approval locking, acknowledgement and the reminder;
  - briefing labels, approval confirmation, distribution and acknowledgement (a non-recipient gets 404 or 409);
  - assistant grounding and refusals, including no AI request at all during an active incident, and plans that are not approved being rejected.
- **Cross-cutting:** tenant isolation (another school's ids give 404) and the AI-off paths for every feature.

**New web tests** (`features/__tests__/phase8-screens.test.jsx`, 10 tests):

- navigation by permission;
- "Fewer than 5" in the chart summary and the table view;
- an insight stays in the unreviewed frame, and turning a suggestion into a task sends `source: activity_insight`;
- a task review is not sent without the non-personal confirmation;
- blocking a task requires a reason;
- creating a task from a signed incident's follow-up;
- guide acknowledgement;
- briefing approval requires the nurse confirmation;
- a cited, unreviewed assistant draft and sending it to the nurse;
- the active-emergency refusal.

**New e2e** (`web/e2e/operations-flow.spec.js`, 6 tests, axe on each screen):

1. The nurse reports and signs a near-miss report with a follow-up. The administrator creates a task from that follow-up, assigned to the teacher. The nurse has no "Create task" button: task management is administrator-only, as in the prototype.
2. The teacher marks the task blocked with a reason, restarts it and completes it. The history shows each move.
3. The administrator's analytics show completed tasks as "Fewer than 5" in the chart and the table.
4. The nurse drafts a cafeteria briefing with AI, approves it with the confirmation and sends it to the cafeteria staff member. That person acknowledges it.
5. The teacher asks the plan assistant about Ada and sees an unreviewed answer quoting the cited plan paragraph, then sends it to the nurse.

One existing e2e selector was tightened: the link name `Staff` became an exact match, because "Staff briefings" now also appears in navigation.

## 5. Files

**Shared:**

- `packages/shared/src/constants.js`: activity categories and subtypes, analytics ranges, task statuses and transitions, priorities, sources, guide and briefing constants, and the new notification types and AI tasks.
- `packages/shared/src/schemas/operations.js` (new): analytics, task, guide, briefing and staff-question schemas.
- `packages/shared/src/schemas/clinical.js`: the `task_attachment` file purpose.

**Server, new:**

- `modules/analytics/`: `analytics.models.js`, `activity-map.js`, `activity.service.js`, `insights.service.js`, `analytics.routes.js`.
- `modules/tasks/`: `task.models.js`, `tasks.service.js`, `task-analysis.service.js`, `tasks.routes.js`.
- `modules/guidance/`: `guidance.models.js`, `common.js`, `guides.service.js`, `briefings.service.js`, `staff-questions.service.js`, `guidance.routes.js`, and `__tests__/grounding.test.js`.
- `modules/ai/prompts/`: `activity-insight.js`, `task-analysis.js`, `emergency-guide.js`, `role-briefing.js`, `staff-plan-answer.js`, `guards.js`.
- Tests: `test/analytics-tasks.test.js`, `test/guidance.test.js`.

**Server, modified:**

- `app.js`, `server.js`: routes and the three maintenance jobs;
- `middleware/error-handler.js`;
- `audit/audit.service.js`: activity from audit;
- `messages/messages.service.js`;
- `files/*`: task attachments;
- `ai/providers/mock.js`: six new responders;
- `ai/prompts/incident-report.js`: the shared advice guard;
- `analytics/domain/*`, `emergency-plans/domain/*`: shared constants and paragraph-id validators;
- `scripts/seed-dev.js`.

**Web, new:**

- `features/operations/common.jsx`;
- `features/analytics/`: `AnalyticsPage.jsx`, `ActivityChart.jsx`, `InsightsPanel.jsx`;
- `features/tasks/`: `TasksPage.jsx`, `TaskPage.jsx`, `TaskFormDrawer.jsx`, `TaskAnalysisPanel.jsx`;
- `features/guidance/`: `GuidesPage.jsx`, `GuidePage.jsx`, `BriefingsPage.jsx`, `BriefingPage.jsx`, `PlanAssistantPage.jsx`, `StaffQuestionPage.jsx`;
- `features/__tests__/phase8-screens.test.jsx`;
- `e2e/operations-flow.spec.js`.

**Web, modified:**

- `App.jsx`, `lib/navigation.js`;
- `features/incidents/IncidentPage.jsx`: "Create task" on follow-ups;
- `features/clinical/PlanTab.jsx`: guides link;
- `features/clinical/FileUploader.jsx`, `hooks.js`: optional student;
- `e2e/core-flow.spec.js`.

**Docs:** this report, the root README status and the regenerated `docs/api/openapi.json`.

## 6. Known gaps and honest limitations

1. **The emergency guide is per student, not per school or per role.** The Phase 8 prompt said "per school", but the Phase 1 architecture defines `EmergencyGuide` per student (the student's own approved plan, sorted into sections), and this phase follows the architecture. A school-wide general allergy procedure document does not exist yet.
2. **Briefings can reach staff without plan access.** For example, cafeteria staff can only see a student's minimal record. A briefing sent to them shows the selected plan paragraphs.
   - This is the nurse's deliberate, audited disclosure, and the send screen says so.
   - It is a policy choice to confirm with the school.
3. **Task management stays administrator-only**, matching the prototype's access rules, which a parity test protects. The nurse signs incidents, and an administrator turns the follow-ups into tasks. A school can grant `task.manage` to a custom role.
4. **The AI checks are heuristics:**
   - The advice guard is a word list.
   - The insight number check compares digits only, so spelled-out numbers are not checked.
   - Citations prove that the cited paragraphs exist, not that the answer is a fair reading of them. That is why the nurse's answer is the one to rely on.
5. **Only the mock AI provider was exercised.** No real model was run against these prompts.
6. **The task review is capped at 20 tasks per request**, and it sees only task text, statuses and dates.
7. **Analytics:**
   - Counts are only as complete as the audit-derived mapping. Actions without an audit entry, other than family messages, are not counted.
   - There is no export, and no comparison with the previous period beyond what the AI insight states.
   - Week buckets start on the range's first day, not on a fixed weekday.
8. **Live updates are still single-process** (SSE). The task, guide and briefing screens refresh on navigation and through notifications, not through a push of their own.
9. **No mobile screens yet.** Tasks, guides, briefings and the plan assistant are web-only until Phase 9.
10. **Nothing is pushed, and CI has not run on GitHub** (as instructed). Phase 8 is one local commit.

## Roadmap

- [x] Phase 1: Source audit and architecture
- [x] Phase 2: Backend foundation
- [x] Phase 3: Web design system and core app
- [x] Phase 4: Allergies and emergency plans
- [x] Phase 5: Cafeteria and AI ingredient recognition
- [x] Phase 6: Training, messaging, family portal
- [x] Phase 7: Emergency mode, incidents and drills
- [x] **Phase 8: Analytics and operations, emergency guides, role briefings and the staff plan assistant** (this report)
- [ ] Phase 9: Flutter mobile app
- [ ] Phase 10: PWA, security, final QA

## Next execution prompt (Phase 9)

> **Phase 9 — Flutter mobile app.**
>
> **Sources and scope.** Using `docs/phase-1/03-design-and-mobile.md` (mobile architecture §9, navigation, design tokens), `02-architecture-data-api.md`, `04-security-privacy.md` and `05-delivery-plan-and-risks.md` row 9, create `mobile/` as a Flutter 3.24+ / Dart 3.5+ app against the existing `/api/v1`. Mirror the shared Zod schemas as Dart models generated or hand-written from `docs/api/openapi.json`. No business logic may be duplicated: matching, scoring, suppression, state machines and validation stay on the server, and the app renders server decisions and `can` flags. Do not reuse the prototype design.
>
> **App foundations:**
> - feature-first structure; Riverpod (or the state library chosen in §9); `go_router` with deep links;
> - a `dio` client with access tokens in memory and the refresh token in `flutter_secure_storage`. Refresh is single-flight, and reuse detection signs the user out;
> - the error envelope mapped to typed failures; flavours for dev and prod; the API base URL from build config with no secrets in the binary;
> - accessibility: dynamic type, screen-reader labels, 48 dp targets, contrast from the design tokens.
>
> **Flows, by role** (role shells from the membership's permissions):
> - sign-in, school switcher, sessions and sign-out;
> - students and approved plans (read-only, staff scope);
> - emergency mode: the one-tap checklist from a student, steps queued and sent with tap time, never AI;
> - quick incident report (near miss);
> - cafeteria label scan: camera capture → signed upload → AI draft shown as unreviewed → a person confirms → server decision;
> - training: take a course and see the server-scored result;
> - messages and notifications;
> - tasks: my tasks, status moves with notes, comments, attachments via camera;
> - emergency guides and staff briefings: read and acknowledge;
> - plan assistant (cited, unreviewed label, refused during an active incident);
> - guardians: children, approved plans, plan questions, incident notices and messages.
>
> **Push notifications** (FCM and APNs): add the server pieces — a `DeviceToken` model and register/unregister routes, sending on the existing notification types — with payloads that carry no names or clinical text, only a type and an id. Deep links open the right screen after an access check.
>
> **Tests:**
> - unit tests for the API client (refresh, reuse, expiry), widget tests for each feature's loading, empty and error states, and golden tests for key screens;
> - integration tests against the seeded e2e API (sign in → student plan → emergency checklist step; cafeteria scan with the mock AI; task blocked → completed; briefing acknowledgement);
> - a session-expiry test;
> - `flutter analyze` clean, `dart format` clean, and Android debug and release builds (and iOS if a macOS runner is available; otherwise say so).
>
> **Wrap-up.** Keep the web app and server green: run lint, format, typecheck, all tests, builds, e2e and `npm audit --omit=dev`. Seed data stays dev-only and fictional. AI never diagnoses, sets severity or modifies official records or tasks. Never claim compliance certifications. Report the files, database and API changes, test results, the updated roadmap and the gaps, and give the exact Phase 10 prompt. Keep committing locally; do not push unless told which repository to use.
