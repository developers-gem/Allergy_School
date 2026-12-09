# Phase 6: Training, messaging, family portal

This phase adds four things:

- staff training with server-scored quizzes and immutable completion records;
- family–school and staff messaging, with live updates over server-sent events (SSE);
- in-app notifications, plus email, with per-type preferences;
- a family portal: a home dashboard, plan questions with nurse-released answers, and translated emergency plans that pass fidelity checks.

Every AI step produces a draft that a person edits and releases. With AI off, the same screens work and the nurse writes the answer or translation.

All data in the seed and the tests is fictional.

## 1. What was built

### Notifications (`server/src/modules/notifications/`)

- **One catalogue of types** in `packages/shared/src/constants.js` (`NOTIFICATION_TYPES`, 11 types).
  - Titles and bodies are generic, such as "Your question was answered". They never name a child, an allergen or a clinical detail. Details are shown only after sign-in, at the linked page.
- **Delivery.**
  - `notify({schoolId, userIds, type, link, entity})` and `notifyPermission({schoolId, permission, …})` create in-app notifications and send email.
  - Each user's preferences (per type: in the app, by email) are respected.
  - `notifyLater` runs delivery after the response, so a notification failure never fails the action that triggered it.
- **Earlier emails now go through this service:**
  - family update submitted;
  - family update decided;
  - plans due for review;
  - cafeteria escalation.
- **API:**
  - list notifications with an unread count;
  - mark one or all as read;
  - read and update preferences.

### Live updates (`server/src/modules/realtime/`)

- `GET /schools/:schoolId/events` is an SSE stream, authenticated with the normal Bearer token and scoped to one school.
- An in-process bus publishes only "something changed" signals (`notification`, `message`) to the users concerned. Event data carries ids, never message text.
- The web client (`web/src/lib/realtime.js`) reads the stream with `fetch` (so the token stays in a header, not in a URL). On a signal it refreshes the matching queries. It reconnects with backoff and stops on 403 or 404.

### Messaging (`server/src/modules/messages/`)

- **Threads are always about one student.** There are two kinds:
  - `family`: the student's guardians and the school;
  - `staff`: chosen colleagues who can read that student.
- **Messages** are at most 4000 characters, with per-participant read state and unread counts.
- **Access is checked on every call:**
  - guardians must be linked to the student;
  - staff must be able to read the student;
  - staff threads are invisible to families.
- New messages notify the other participants (`message_received`) and push an SSE signal.

### Training (`server/src/modules/training/`)

- **Courses** have modules and quiz questions (single or multiple choice), a pass mark and a renewal period.
  - Courses are drafted, published and archived.
  - The learner view (`GET /training/courses/:id`) never includes which options are correct. A test asserts this.
- **Assignments** go to a user or a role, with a due date.
- **Attempts** are scored on the server.
  - A passing attempt creates a **completion record** with a number such as `TRN-2026-000001`, a score and an `expiresAt` date when the course has a renewal period.
  - Completions cannot be edited. An administrator can only void one, with a reason, which is audited.
- **Compliance view** for administrators: one row per person and course (status: not started, overdue, completed, expiring, expired), with key figures.
- **Reminder job** (`scheduleTrainingMaintenance`, shares the `PLAN_JOBS_ENABLED` switch):
  - sends overdue, expiring (30 days ahead) and expired reminders;
  - claims each reminder through a unique index (`TrainingReminder`), so several instances, or repeated runs, send it once.

### Plan questions (`server/src/modules/plan-questions/`)

1. **A guardian asks** about one child's approved plan, choosing the answer language.
   - If there is no approved plan, the answer is 409 `NO_APPROVED_PLAN`.
   - Nurses (`planQuestion.draft`) are notified.
2. **The nurse may ask AI for a draft** (prompt `plan-answer@1`).
   - The AI sees only the approved plan's paragraphs, each with an id. Names, phone numbers and emails are replaced with placeholders before the call and restored afterwards.
   - The output must cite paragraph ids from that plan, or say `notInPlan`.
   - Output with unknown or duplicate citations, an uncited "in plan" answer, or a `notInPlan` answer that also cites paragraphs is **rejected** (`AI_OUTPUT_UNGROUNDED`). The nurse writes the answer instead.
3. **The nurse edits** the answer and the citations, then saves.
   - Citations are checked against the current plan.
   - The AI's original suggestion is kept beside the draft for audit.
4. **The nurse releases.** Release is refused if:
   - nothing was saved (`NO_DRAFT`);
   - the plan changed since the draft (`PLAN_CHANGED`);
   - an in-plan answer has no citation (`NO_CITATIONS`).
   - When released, the guardian is notified.
5. **Families never see drafts.** Family routes return the question, its status (waiting, answered or closed) and only the released answer with its cited paragraph text. A test calls every family route at each stage and checks that no draft text appears.
6. **The nurse can close a question without an answer**, giving a reason that is shown to the family.

### Plan translations (`server/src/modules/translations/`)

- **Generate.**
  - The nurse starts a translation of the current approved plan into a language.
  - AI (prompt `plan-translation@1`) translates every title and paragraph, using the same placeholders for identifiers.
  - The output must cover exactly the source paragraph ids.
  - With AI off, the paragraphs start empty and the nurse writes them.
- **Fidelity checks** (`domain/fidelity.js`, 14 fixtures) run on every paragraph after AI and after every edit. They flag:
  - **numbers** (digits from other scripts, such as Arabic-Indic or Devanagari, are normalised first);
  - **medication names** from the student's verified records;
  - **phone numbers and emails**;
  - **dates**.

  A flag is raised when these do not appear unchanged in the translation.
- **Edit and override.**
  - Editing a paragraph re-runs the checks.
  - A flag can be accepted as correct only with a written reason. The reason, who accepted it and when are stored.
  - A new edit clears the override.
- **Approve** is refused (409 `TRANSLATION_BLOCKED`, listing the paragraphs) while any paragraph is empty or flagged without an override.
- **Release.**
  - Releasing makes the translation visible to the child's guardians, notifies them, and supersedes earlier releases in that language.
  - Approved and released translations are locked by a model guard (`TRANSLATION_LOCKED`).
  - A new plan version supersedes open work on the old one.
- **Families** see only released translations of the current plan version, with `lang` and `dir` set, so right-to-left languages display correctly.

### Family dashboard (`GET /schools/:schoolId/family/overview`)

For each linked child, the dashboard shows:

- the plan status, version and review date;
- verified allergies;
- open family updates;
- waiting and answered questions;
- available translations.

It also shows unread message and notification counts. Users who are not guardians get 404.

### Web

| Screen                                                  | Who                                    | Notes                                                                                                                                                                             |
| ------------------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home (`/home`)                                          | Families                               | New landing page for guardians.                                                                                                                                                   |
| Child page: questions and plan in your language         | Families                               | Ask a question, follow its status, read released answers with the cited plan text, and read released translations.                                                               |
| Notification bell and centre                            | Everyone                               | Unread count in the header, list, "Mark all as read", and per-type preferences.                                                                                                  |
| Messages                                                | Everyone                               | Thread list, conversation with earlier messages on demand, a reply box with a character counter, and new conversation (families choose a child; staff choose a student and, for staff threads, colleagues). |
| My training, course and quiz, completion record (print) | Staff with `training.take`             |                                                                                                                                                                                   |
| Training admin: courses, editor, assignments, compliance | `training.manage`                      | Publish and archive, assign by person or role, void a completion with a reason.                                                                                                  |
| Plan questions queue and review                         | `planQuestion.draft` / `.release`      | The plan paragraphs with "Cite this paragraph", a clearly labelled "AI suggestion: not reviewed" frame, the answer editor, and release (disabled while unsaved or when the plan changed). |
| Student → Translations tab and translation review       | `translation.generate` / `.approve`    | Side-by-side paragraphs, flags in words ("Numbers differ from the original"), accept with a reason, approve and release with confirmation.                                        |

### Seed (development only, fictional)

`npm run seed:dev` adds a published course, "Allergy awareness basics (FICTIONAL)", with 2 modules and 3 questions. It is assigned to the teacher and cafeteria roles, due in 30 days. The seed is idempotent and refuses to run in production, as before.

## 2. Database changes

| Collection                                            | Notes                                                                                                                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notifications`, `notificationpreferences`            | Tenant-scoped. Indexed by user, read state and date.                                                                                                  |
| `messagethreads`, `messages`                          | Threads hold participants, the kind, the student, the last message time and per-user read times.                                                      |
| `trainingcourses`                                     | Modules and questions are embedded. Correct answers are stored only here.                                                                             |
| `trainingassignments`, `trainingattempts`             | Attempts keep the submitted answers and the server score.                                                                                             |
| `trainingcompletions`                                 | Immutable apart from voiding: a pre-save guard and the unique `reference`.                                                                            |
| `trainingreminders`                                   | A unique (school, user, course, kind, key) index makes the job idempotent.                                                                            |
| `counters`                                            | Shared per-school sequence for references (`server/src/db/counter.js`), now used by cafeteria decisions and training.                                 |
| `planquestions`, `plananswerdrafts`                   | Drafts are a separate collection, one per question, and are never read by family routes.                                                              |
| `plantranslations`                                    | Paragraph-level source, AI, final text, flags and overrides, with a lock once approved.                                                               |

There are no migrations. All collections are new except `counters`, which replaces Phase 5's cafeteria-only counter with the same shape.

## 3. API changes (`/api/v1`; OpenAPI regenerated: 114 paths, 149 operations, up from 78 and 103)

All paths are under `/schools/:schoolId`.

- **Notifications:**
  - `GET /notifications`;
  - `POST /notifications/:id/read`;
  - `POST /notifications/read-all`;
  - `GET` and `PUT /notification-preferences`.
- **Realtime:** `GET /events` (SSE).
- **Messaging:**
  - `GET` and `POST /threads`;
  - `GET /threads/:id`;
  - `GET` and `POST /threads/:id/messages`;
  - `POST /threads/:id/read`;
  - `GET /messaging/colleagues`.
- **Training administration** (`training.manage`):
  - `GET` and `POST /training/courses`;
  - `GET /training/courses/:id/manage`;
  - `PUT /training/courses/:id`;
  - `POST /training/courses/:id/status`;
  - `GET` and `POST /training/assignments`;
  - `DELETE /training/assignments/:id`;
  - `GET /training/compliance`;
  - `POST /training/completions/:id/void`.
- **Training for learners** (`training.take`):
  - `GET /training/mine`;
  - `GET /training/courses/:id`;
  - `POST /training/courses/:id/attempts`;
  - `GET /training/completions/mine`;
  - `GET /training/completions/:id`.
- **Plan questions, family side:** `GET` and `POST /family/students/:studentId/plan-questions`.
- **Plan questions, staff side:**
  - `GET /plan-questions`;
  - `GET /plan-questions/:id`;
  - `POST /plan-questions/:id/draft` (AI);
  - `PUT /plan-questions/:id/draft`;
  - `POST /plan-questions/:id/release`;
  - `POST /plan-questions/:id/close`.
- **Translations:**
  - `GET` and `POST /students/:studentId/plan-translations`;
  - `GET` and `DELETE /plan-translations/:id`;
  - `PUT /plan-translations/:id/paragraphs/:pid`;
  - `POST /plan-translations/:id/paragraphs/:pid/override`;
  - `POST /plan-translations/:id/approve`;
  - `POST /plan-translations/:id/release`;
  - `GET /family/students/:studentId/plan-translations`.
- **Family dashboard:** `GET /family/overview`.

Other changes:

- **New error codes:**
  - `NO_APPROVED_PLAN`, `QUESTION_NOT_OPEN`, `NO_DRAFT`, `PLAN_CHANGED`, `NO_CITATIONS`;
  - `TRANSLATION_EXISTS`, `TRANSLATION_BLOCKED`, `TRANSLATION_LOCKED`, `TRANSLATION_NOT_APPROVED`, `NOT_FLAGGED`, `EMPTY_PARAGRAPH`;
  - `AI_OUTPUT_UNGROUNDED`.
- **AI gateway:**
  - `runAi` now passes the task name to the provider;
  - a `postValidate` that returns nothing rejects the output.
- **Redaction:** the phone-number pattern now catches 7-digit local numbers such as 555-0100. Phase 5 missed them. This was a real redaction gap, found by the new tests.

## 4. Test results (all run in this session)

| Check                    | Result                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `npm run lint`           | clean                                                                                                      |
| `npm run format:check`   | clean                                                                                                      |
| `npm run typecheck`      | clean (server and web)                                                                                     |
| Server tests (Vitest)    | **229 passed** in 27 files                                                                                 |
| Web tests (Vitest)       | **75 passed** in 10 files                                                                                  |
| `npm run build`          | OpenAPI and web bundle built                                                                               |
| Playwright + axe (`npm run e2e`) | **23 passed** (6 new in `web/e2e/engagement-flow.spec.js`; `core-flow.spec.js` updated for the new family home page) |
| `npm audit --omit=dev`   | 0 vulnerabilities                                                                                          |

Phase 6 tests cover:

- **Families never receive drafts:** every family route, checked before saving, after saving, and after release.
- **Quiz answers never reach learners:** the learner course view and attempt results contain no correct-answer data.
- **Completion immutability:** edits are refused, and voiding needs a reason.
- **Reminder job idempotency:** two runs, including at a later date, send each reminder once.
- **Notification redaction:** titles and bodies contain no names or clinical details.
- **SSE:** a missing token, another school's stream and a non-member are all refused. Events reach only the users concerned.
- **AI off and rejected AI output:** plan questions and translations still work end to end.
- **Plan changes:** release is refused after the plan changes.
- **Translation fidelity:**
  - 14 unit fixtures;
  - flagged paragraphs block approval;
  - an override needs a reason, and a new edit clears it;
  - an approved translation is locked;
  - release supersedes earlier releases.
- **End to end (Playwright):**
  - A guardian asks; the nurse drafts with AI, edits and saves; the guardian still sees nothing; the nurse releases; the guardian reads the answer and the cited text and gets a notification.
  - A teacher completes the seeded course quiz and opens their completion record.
  - A guardian and the nurse exchange messages.
  - A nurse translates the plan into Spanish. An edit that adds a number is flagged and blocks approval. Once fixed, the nurse approves and releases, and the guardian reads it.
  - Axe finds no serious or critical issues on any new screen.

## 5. Files

**New (server):**

- `server/src/modules/notifications/`, `realtime/`, `messages/`, `training/`, `plan-questions/`, `translations/`, `family/`
- `server/src/modules/ai/ai-run.schema.js`, `ai/prompts/plan-answer.js`, `ai/prompts/plan-translation.js`
- `server/src/modules/emergency-plans/plan-source.js`
- `server/src/db/counter.js`
- `server/test/engagement.test.js`, `server/test/plan-questions-translations.test.js`

**New (shared):**

- `packages/shared/src/schemas/engagement.js`: course, attempt, thread, message, question and translation schemas.

**New (web):**

- `web/src/features/notifications/`, `messages/`, `training/`, `plan-questions/`, `translations/`, `family/`
- `web/src/lib/realtime.js`
- `web/src/lib/__tests__/sse.test.js`, `web/src/features/__tests__/phase6-screens.test.jsx`
- `web/e2e/engagement-flow.spec.js`

**Modified (server):**

- `app.js`, `server.js`, `http/route.js` (streaming handlers), `middleware/error-handler.js`
- `ai/ai.service.js`, `ai/redact.js`, `ai/providers/mock.js`
- `allergies.service.js`, `plans.service.js`, `cafeteria.service.js`, `cafeteria.models.js` (emails become notifications; shared counter and AI run schema)
- `members.service.js`, `services/mailer.js`
- `scripts/seed-dev.js`

**Modified (shared and web):**

- `packages/shared/src/constants.js` (permissions and notification types), `index.js`
- `web/src/App.jsx`, `lib/api.js` (SSE parsing), `lib/navigation.js`, `components/layout/AppShell.jsx`, `features/school/SchoolLayout.jsx`
- `features/students/StudentWorkspace.jsx`, `features/clinical/ChildDetailPage.jsx`
- `web/e2e/core-flow.spec.js`

**Modified (docs):**

- `docs/api/openapi.json`, `README.md`

## 6. Known gaps and honest limitations

1. **Nothing is pushed, and CI has not run on GitHub** (as instructed). Phase 6 is one local commit.
2. **Live updates are single-process.** The SSE bus is in memory. With more than one API instance, a user connected to instance A does not get signals for changes made on instance B; they see them on the next refresh or poll. A shared bus (Redis pub/sub or MongoDB change streams) is planned for Phase 10. The reminder job, by contrast, is already safe across instances.
3. **The translation was tested only with the mock provider.**
   - In development the mock returns a pseudo-translation (`[es] original text`), so the e2e test edits a paragraph by hand.
   - The quality of real AI translations is unmeasured, and no human translator has reviewed the prompt.
   - Fidelity checks catch changed numbers, medication names, contacts and dates. They cannot judge meaning.
4. **Plan answers are grounded in the plan text only.** The citation check proves that the cited paragraphs exist, not that they support the answer. That is the nurse's job, which is why release always needs a person.
5. **Email delivery uses the existing development mailer**, which logs in development. There are no digests, no quiet hours, and no push notifications. Mobile push comes with Phase 9.
6. **Messaging is text only.** There are no attachments, no editing or deleting of sent messages, no moderation tools and no retention policy. Retention is decided in Phase 10.
7. **Training content is basic.** Questions are single or multiple choice only. There is no video or file content and no certificate PDF; the completion record has a print view. The seeded course is fictional and is not real training material.
8. **Medication names in the fidelity check** come from the student's verified records. A medication mentioned only in plan text is checked only as a number or date, if it contains any.
9. **Not built yet:**
   - per-school AI usage and cost reporting;
   - recurring menus;
   - re-alerting past cafeteria decisions;
   - mobile screens (Phase 9).

## Roadmap

- [x] Phase 1: Source audit and architecture
- [x] Phase 2: Backend foundation
- [x] Phase 3: Web design system and core app
- [x] Phase 4: Allergies and emergency plans
- [x] Phase 5: Cafeteria and AI ingredient recognition
- [x] **Phase 6: Training, messaging, family portal** (this report)
- [ ] Phase 7: AI emergency and incident workflows
- [ ] Phase 8: Analytics and operations
- [ ] Phase 9: Flutter mobile app
- [ ] Phase 10: PWA, security, final QA

## Next execution prompt (Phase 7)

> **Phase 7 — AI emergency and incident workflows.** Using `docs/phase-1/02-architecture-data-api.md` (Incident, IncidentEvent, IncidentReport, EmergencyDrill), `04-security-privacy.md` and `05-delivery-plan-and-risks.md` row 7, build on the Phase 6 code. Reuse the AI gateway (`runAi`, versioned prompts, Zod output with `postValidate`, identifier placeholders, `AiRequest`, the school toggle), notifications and SSE, and the approved-plan source (`plan-source.js`).
>
> **Emergency mode (staff):**
> - One tap from any student page opens the child's current approved plan as a step-by-step checklist, readable offline once loaded. It uses large targets and works with AI off.
> - Starting it creates an Incident with server timestamps. Each step (epinephrine given with time and device, emergency services called, family contacted, nurse arrived, handover) is an append-only IncidentEvent.
> - Live updates go to the nurse and administrators by SSE and notification. Titles stay generic.
> - AI does **not** run during the emergency and never suggests treatment, diagnosis or severity.
>
> **After the incident:**
> - An AI-drafted incident report (prompt `incident-report@1`) built only from the recorded events and free-text notes, with each sentence citing event ids and gaps listed as `missingInformation`. It is shown as "AI draft: not reviewed".
> - The nurse edits and signs. A signed report is an immutable official record with a reference number (for example `INC-2026-000001`); corrections are addenda.
> - With AI off, the nurse writes the report.
> - Families are notified that an incident occurred (generic text) and see only the signed summary the nurse chooses to share.
>
> **Drills:** schedule and record emergency drills per class (participants, duration, notes), with an overdue reminder in the existing idempotent job pattern.
>
> **Web:**
> - the emergency checklist screen (high contrast, keyboard and screen-reader tested);
> - the incident timeline;
> - the report review with citations and an unreviewed-AI frame;
> - the incident list and filters;
> - the family incident notice;
> - drills.
>
> **Tests:**
> - Events are append-only, and signed reports are immutable (addenda only).
> - The AI report rejects uncited sentences and invented events.
> - No AI call happens during an active incident.
> - Families never see drafts or unsigned reports (every family route).
> - Notification texts are generic.
> - Tenant isolation.
> - The AI-off path.
> - Playwright: a staff member starts emergency mode from a student, records steps, and ends the incident → the nurse generates, edits and signs the report → the guardian sees the shared summary.
> - Axe on the new screens.
>
> Seed data stays dev-only and fictional. AI never diagnoses, sets severity or modifies official records. Never claim compliance certifications. Run lint, format, typecheck, all tests, builds and e2e, and fix every failure. Then report the files, database and API changes, test results, the updated roadmap and the gaps, and give the exact Phase 8 prompt. Keep committing locally; do not push unless told which repository to use.
