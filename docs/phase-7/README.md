# Phase 7: Emergency mode, incidents and drills

This phase adds three things:

- **emergency mode** for staff: one tap from a student opens the approved plan as a checklist, and each step is recorded with a server timestamp;
- **incident reports**: an AI draft built only from the recorded timeline, which the nurse edits and signs into an immutable record, with addenda for corrections;
- **emergency drills** per class, with an overdue reminder.

AI never runs while an incident is active. It never suggests treatment, diagnosis or severity, and it never writes an official record: the report is official only once the nurse signs it. With AI off, every screen works and the nurse writes the report.

All data in the seed and the tests is fictional.

**Scope note.** Delivery-plan row 7 also lists emergency guides, role briefings and a staff plan-question assistant. They were **not built** in this phase (see §6) and are carried into the Phase 8 prompt.

## 1. What was built

### Emergency mode (`server/src/modules/incidents/incidents.service.js`)

- **Start.**
  - `POST /emergency` with a student id and an optional location creates an `Incident` with a reference such as `INC-2026-000001`, the server's start time, the current approved plan version, and a `started` event.
  - If the student already has an active incident, the caller **joins** it instead (`joined: true`, audited as `incident.join`), so two adults never open two records for one emergency.
  - A unique partial index stops two incidents being created at the same moment (`INCIDENT_RACE`).
  - Any staff member with `incident.report` can start one, including cafeteria staff who cannot normally read plans.
- **Emergency access to the plan.**
  - `GET /incidents/:id/emergency` returns the plan version recorded at the start, the verified allergies and the emergency contacts.
  - Staff who normally have `plan.read` get it as usual. A participant without that permission (for example cafeteria staff) gets it **only while the incident is active**. This "break-glass" access is audited once per person as `incident.emergency_access`, and is refused after the incident ends.
  - Staff can find any enrolled student for an emergency (`GET /emergency/students`). The search returns only the name, grade and class.
- **Steps are append-only `IncidentEvent`s.**
  - The step types are: epinephrine given (with device), emergency services called, family contacted, nurse arrived, handover (with who took over), note, correction, and the automatic `started` and `ended`.
  - Each event has a per-incident `seq`, the server's `recordedAt`, and an `occurredAt`. A step sent late from a retry queue may carry the time it was tapped. Times in the future, or more than 24 hours before the start, are refused.
  - A `clientEventId` (UUID) makes retries safe: the same step sent twice is stored once.
  - Mistakes are fixed with a `correction` event that points at the entry it corrects. Nothing is edited or deleted.
- **Live updates.**
  - On start, reviewers (`incident.review`: the nurse and administrators) get the notification "An emergency was started", linked to the live view.
  - Every change sends an SSE `incident` signal with only `{id, status}`.
- **End.**
  - `POST /incidents/:id/end` records an `ended` event with an optional note.
  - Reviewers are notified that a report is needed (`incident_needs_report`).
  - The child's guardians get "The school recorded an incident". The text never names a child, an allergen, a medicine or the outcome.

### Incident reports

1. **Draft with AI** (`POST /incidents/:id/report/draft`, nurse or admin only).
   - The request is refused with 409 `INCIDENT_ACTIVE` while the incident is active, **before** any AI call.
   - The prompt `incident-report@1` sees only the incident's events (`e1`, `e2`, … with local times), the category and the location.
   - The student's names and number, contact names and the recorders' names are replaced with placeholders before the call and restored afterwards.
2. **Grounding checks** (`postValidate`). The output is rejected (`AI_OUTPUT_UNGROUNDED`) when:
   - a sentence cites no entry, an unknown entry, or the same entry twice;
   - a section appears twice;
   - a sentence gives a time (`HH:MM`) that is neither a cited entry's time nor a time written in that entry;
   - a sentence gives clinical advice or judges severity: diagnosis, "mild/moderate/severe/life-threatening reaction", "should have given", "increase the dose", "change medication";
   - any recorded entry is not covered by at least one sentence.

   On rejection, on an error or with AI off, the nurse writes the report in the same editor.
3. **Review.**
   - The web editor shows the AI suggestion in a frame labelled **"AI draft: not reviewed"**, with each sentence's cited entries, the missing-information list and the follow-ups.
   - The nurse edits each section's text and its cited entries, the category, the location, follow-ups, "not recorded" items, and an optional **summary to share with the family**.
   - `PUT /incidents/:id/report` checks every cited entry against the real timeline.
4. **Sign** (`POST /incidents/:id/report/sign`, with an attestation).
   - Signing is refused for an empty report (`REPORT_EMPTY`).
   - It runs in a transaction that locks the report and marks the incident `signed`, recording the signer, the time, the attestation and the number of events signed.
   - After signing, the report, the incident and the events cannot be changed: model guards raise `INCIDENT_RECORD_LOCKED`, and the event API refuses with `INCIDENT_SIGNED`.
   - If there is a family summary, guardians are notified generically ("The school shared an incident summary").
5. **Addenda** (`POST /incidents/:id/addenda`) are the only way to correct a signed report. They are append-only and can be shared with the family.

### Family view

- `GET /family/students/:studentId/incidents` lists only ended or signed incidents for a linked child, with:
  - the reference and date;
  - the status "in review" or "reviewed";
  - the **shared summary** once signed;
  - the shared addenda.
- It never returns events, drafts, unsigned text, the AI output or staff names.
- The family dashboard counts incidents recorded and in review.

### Incident list and near misses

- `GET /incidents` filters by status, category, student and date.
  - Reviewers with whole-school student access see all incidents.
  - Other staff see the incidents they started or responded to.
- `POST /incidents` records an incident after the fact (near miss, suspected exposure, cafeteria, …) as a `retrospective` incident that is already ended, ready for the nurse's report.

### Drills (`server/src/modules/incidents/drills.service.js`)

- A drill is scheduled per class with a date and scenario, then recorded (date held, duration, participants, notes) or cancelled with a reason.
- Records are closed after that (`DRILL_CLOSED`).
- A drill is **overdue** when it is still scheduled after its date, using the school's time zone.
- `scheduleDrillMaintenance` (same `PLAN_JOBS_ENABLED` switch as the other jobs) sends `drill_overdue` once per drill. Each reminder is claimed through a unique `DrillReminder` index.

### Web

| Screen                                 | Who                         | Notes                                                                                                                                                                                                                                       |
| -------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Emergency mode" button                | Staff with `incident.report` | On every enrolled student's page, and on the Incidents page through a student search.                                                                                                                                                      |
| Emergency mode (`emergency/:incidentId`) | Participants and reviewers  | High-contrast header and large step buttons, each showing "Recorded at HH:MM". It also shows the approved plan as a checklist, allergies, tap-to-call contacts and the live timeline. Dialogs ask for the epinephrine device and who took over. |
| Offline behaviour                      | Same                        | Once loaded, the plan stays on screen. Taps made while offline are queued with their tap time ("N steps waiting to be sent") and sent on reconnect.                                                                                       |
| Incidents (`incidents`)                | Staff                       | Filtered list; "Report an incident" (near miss) and "Start emergency mode".                                                                                                                                                                   |
| Incident (`incidents/:incidentId`)     | Staff                       | Timeline with "Add an entry" (note or correction). Reviewers get the report editor with the AI frame, saving, and signing with an attestation. Others see that the nurse is writing the report. A signed report shows addenda and can be printed. |
| Drills (`drills`)                      | All staff read; nurse and admin manage | Schedule, record and cancel, with Scheduled, Overdue, Recorded and Cancelled tags.                                                                                                                                                         |
| Child page: "Incidents at school"      | Families                    | Reference and date, "The school is reviewing it" or "Reviewed by the school", and the shared summary and updates.                                                                                                                            |

### Seed (development only, fictional)

One scheduled drill for Room 21 ("Lunch-time allergy response (FICTIONAL)", 14 days ahead). No incidents are seeded. The seed was run in this session against an in-memory database.

## 2. Database changes

| Collection          | Notes                                                                                                                                                                       |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `incidents`         | Tenant-scoped. Unique `reference` per school. A partial unique index allows one **active** incident per student. Locked once signed.                                       |
| `incidentevents`    | Append-only: every update or delete query, document delete and re-save is blocked. Unique `(incidentId, seq)`; partial unique `(incidentId, clientEventId)`.               |
| `incidentreports`   | One per incident. Holds the working text, the AI suggestion and `aiRun` metadata, and the signature. No query updates or deletes. Saves are refused once signed.           |
| `incidentaddenda`   | Append-only corrections, optionally shared with the family.                                                                                                                 |
| `emergencydrills`   | Per class: schedule, record or cancellation.                                                                                                                                |
| `drillreminders`    | A unique `(schoolId, drillId)` index makes the overdue reminder idempotent.                                                                                                 |
| `counters`          | Now also issues `INC` references.                                                                                                                                           |

There are no migrations: all collections are new.

Also in this phase, the deprecated Mongoose option `new: true` was replaced with `returnDocument: 'after'` in five existing `findOneAndUpdate` calls. Behaviour is unchanged, and the warning is gone from test and e2e output.

## 3. API changes (`/api/v1`; OpenAPI regenerated: 129 paths, 166 operations, up from 114 and 149)

All paths are under `/schools/:schoolId`.

| Method and path                                   | Permission        | Purpose                                                                       |
| ------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------- |
| `GET /emergency/students?q=`                      | `incident.report` | Find any enrolled student (name, grade and class only).                       |
| `POST /emergency`                                 | `incident.report` | Start emergency mode, or join the student's active incident.                  |
| `GET /incidents/:id/emergency`                    | `incident.report` | Plan checklist, allergies and contacts (emergency access only while active). |
| `POST /incidents/:id/events`                      | `incident.report` | Record a step, note or correction (idempotent with `clientEventId`).          |
| `POST /incidents/:id/end`                         | `incident.report` | End emergency mode.                                                           |
| `GET /incidents`, `POST /incidents`               | `incident.report` | List with filters; report after the fact.                                     |
| `GET /incidents/:id`                              | `incident.report` | Incident, timeline, and the report as the caller may see it.                  |
| `POST /incidents/:id/report/draft`                | `incident.review` | AI draft (refused while active).                                              |
| `PUT /incidents/:id/report`                       | `incident.review` | Save the working report.                                                      |
| `POST /incidents/:id/report/sign`                 | `incident.review` | Sign; this makes the record immutable.                                        |
| `POST /incidents/:id/addenda`                     | `incident.review` | Add a correction to a signed report.                                          |
| `GET /family/students/:studentId/incidents`       | guardian link     | Shared summaries only.                                                        |
| `GET /drills`, `POST /drills`                     | `drill.read`, `drill.manage` | List with an overdue flag; schedule.                               |
| `POST /drills/:id/record`, `POST /drills/:id/cancel` | `drill.manage` | Record or cancel.                                                             |

The family overview (`GET /family/overview`) adds `incidents: {inReview, reviewed}` per child.

- **New permissions:**
  - `drill.read`: all staff;
  - `drill.manage`: nurse and school admin.

  `incident.report` and `incident.review` already existed.
- **New notification types:** `incident_started`, `incident_needs_report`, `incident_recorded`, `incident_summary_shared`, `drill_overdue`. All use generic text.
- **New AI task:** `incident_report`, prompt `incident-report@1`.
- **New error codes (409):**
  - `INCIDENT_ACTIVE`: no AI draft while the incident is active;
  - `INCIDENT_NOT_ACTIVE`;
  - `INCIDENT_SIGNED`;
  - `INCIDENT_RACE`;
  - `INCIDENT_RECORD_LOCKED`;
  - `REPORT_EMPTY`;
  - `REPORT_SIGNED`;
  - `REPORT_NOT_SIGNED`;
  - `REPORT_CHANGED`;
  - `DRILL_CLOSED`.

## 4. Test results (all run in this session)

| Check                            | Result                                                                                  |
| -------------------------------- | --------------------------------------------------------------------------------------- |
| `npm run lint`                   | clean                                                                                   |
| `npm run format:check`           | clean                                                                                   |
| `npm run typecheck`              | clean (server and web)                                                                  |
| Server tests (Vitest)            | **238 passed** in 28 files (9 new in `server/test/incidents.test.js`)                   |
| Web tests (Vitest)               | **86 passed** in 12 files (11 new)                                                      |
| `npm run build`                  | OpenAPI and web bundle built                                                            |
| Playwright + axe (`npm run e2e`) | **28 passed** (5 new in `web/e2e/incident-flow.spec.js`)                                |
| `npm run seed:dev`               | ran against an in-memory database; the drill was seeded                                 |
| `npm audit --omit=dev`           | 0 vulnerabilities                                                                       |

Phase 7 tests cover:

- **One emergency per student:** three adults starting at the same moment end up in one active incident (the partial unique index; the loser gets `INCIDENT_RACE` and joins on retry).
- **AI off:** the whole emergency runs with the school's AI switched off, and no `AiRequest` is created during the active incident. A draft request while active is refused before any AI call.
- **Append-only and immutable:**
  - event updates and deletes are refused at the model and API level;
  - a signed report, incident and its events cannot be changed;
  - corrections are addenda.
- **Grounding:**
  - uncited sentences, unknown or duplicate citations, invented times, uncovered entries and clinical-advice wording are all rejected;
  - the rejected path lets the nurse write the report;
  - the default development provider produces a draft that passes.
- **Redaction:** the AI request contains placeholders, not the student's or recorders' names.
- **Families never see drafts:** every family route is checked before saving, after saving and after signing. Only the shared summary and shared addenda appear.
- **Generic notifications:** titles, bodies and emails contain no names, allergens, medicines or outcomes.
- **Access:**
  - another school cannot read, record or list;
  - non-reviewers see only their own incidents;
  - emergency plan access works only for participants and only while the incident is active.
- **Drills:** scheduling, recording, cancelling, and the overdue reminder sent once across repeated runs.
- **Web:**
  - the checklist and a one-tap step;
  - steps stay queued while offline;
  - handover asks who took over;
  - the AI frame and citations;
  - signing is disabled until the text is saved;
  - the non-reviewer message;
  - the family panel shows only shared text;
  - drill permissions.
- **End to end (Playwright):**
  - A teacher opens Ada's page, starts emergency mode, records epinephrine (with device), emergency services, family contacted and a handover, and ends it.
  - The nurse opens it, drafts with AI, edits the overview, writes a family summary and saves. The guardian sees nothing yet. The nurse then signs.
  - The guardian sees "Reviewed by the school" with the summary, and the notifications.
  - A teacher reports a near miss after the fact.
  - The nurse schedules and records a drill.
  - Axe finds no serious or critical issues on emergency mode, incident, report review, incident list, family and drill screens.

## 5. Files

**New (server):**

- `server/src/modules/incidents/incident.models.js`, `incidents.service.js`, `drills.service.js`, `incidents.routes.js`
- `server/src/modules/ai/prompts/incident-report.js`
- `server/test/incidents.test.js`

**New (shared):**

- `packages/shared/src/schemas/incidents.js`

**New (web):**

- `web/src/features/incidents/`: `EmergencyPage.jsx`, `StartEmergency.jsx`, `IncidentsPage.jsx`, `IncidentPage.jsx`, `DrillsPage.jsx`, `FamilyIncidentsPanel.jsx`, `labels.js`, `queue.js`, `__tests__/queue.test.js`
- `web/src/features/__tests__/phase7-screens.test.jsx`
- `web/e2e/incident-flow.spec.js`

**Modified (server):**

- `app.js`, `server.js`, `middleware/error-handler.js`, `db/counter.js`
- `ai/providers/mock.js` (incident report responder)
- `family/family.routes.js`
- `auth.service.js`, `training.service.js`, `cafeteria.service.js`, `notifications.service.js` (`returnDocument` option only)
- `scripts/seed-dev.js`

**Modified (shared and web):**

- `packages/shared/src/constants.js`, `permissions.js`, `index.js`
- `web/src/App.jsx`, `lib/navigation.js`, `lib/realtime.js`, `lib/__tests__/helpers.test.js`
- `features/students/StudentWorkspace.jsx`, `features/clinical/ChildDetailPage.jsx`, `features/family/FamilyDashboardPage.jsx`

**Modified (docs):**

- `docs/api/openapi.json`, `README.md`

## 6. Known gaps and honest limitations

1. **Not built from delivery-plan row 7:**
   - the **emergency guide** (persisted, approved, with staff acknowledgements);
   - **role briefings** (nurse approval, distribution, acknowledgement);
   - the **staff plan-question assistant**.

   They are carried into the Phase 8 prompt below.
2. **Offline support is partial.**
   - The emergency screen keeps the loaded plan and queues steps **in memory**. A reload while offline loses the page and any queued steps.
   - There is no service worker or persistent queue yet; that is Phase 10.
   - A step sent late carries its tap time, and the server limits how far back that can be.
3. **Live updates are single-process**, as in Phase 6. While an incident is active, the emergency screen also polls every 5 seconds.
4. **The real AI incident draft is untested with a live model.** Only the mock provider and hand-written responses were used.
   - The advice check is a heuristic word list, not an understanding of meaning.
   - Citations prove that the entries exist, not that the sentence is a fair account of them. That is why only a nurse's signature makes it official.
5. **Emergency student search shows every enrolled student's name to all staff.** This is a deliberate trade-off so that anyone can start an emergency. It returns no clinical data.
6. **Who can open an incident:** its starter, people who joined or recorded a step, and reviewers. Other teachers of the same class cannot see it.
7. **There are no attachments** (photos, ambulance forms) on incidents and no export beyond the print view.
8. **Incident follow-ups are text only.** Turning them into tracked operational tasks is Phase 8.
9. **Drills are per class only.** There are no whole-school or recurring drills, and no drill checklist.
10. **Nothing is pushed, and CI has not run on GitHub** (as instructed). Phase 7 is one local commit.

## Roadmap

- [x] Phase 1: Source audit and architecture
- [x] Phase 2: Backend foundation
- [x] Phase 3: Web design system and core app
- [x] Phase 4: Allergies and emergency plans
- [x] Phase 5: Cafeteria and AI ingredient recognition
- [x] Phase 6: Training, messaging, family portal
- [x] **Phase 7: Emergency mode, incidents and drills** (this report; emergency guides, role briefings and the staff plan assistant carried forward)
- [ ] Phase 8: Analytics and operations (plus the Phase 7 carry-overs)
- [ ] Phase 9: Flutter mobile app
- [ ] Phase 10: PWA, security, final QA

## Next execution prompt (Phase 8)

> **Phase 8 — Analytics, operations, and Phase 7 carry-overs.** Using `docs/phase-1/02-architecture-data-api.md` (ActivityEvent, OperationalTask, TaskHistory, the analytics suppression rules and the AI-boundary rules), `04-security-privacy.md` and `05-delivery-plan-and-risks.md` rows 7 and 8, build on the Phase 7 code. Reuse the AI gateway (`runAi`, versioned prompts, Zod output with `postValidate`, placeholders, `AiRequest`, the school toggle), notifications and SSE, the idempotent job pattern, `counter.js`, the audit log and `plan-source.js`.
>
> **Activity and analytics:**
> - Emit an `ActivityEvent` from every module for the 12 closed categories (including `incident_report` on signing and `task_completion`). Events hold **no** user ids, student ids or free text, only the school, category, subtype, time and the school-local day. They expire with a 400-day TTL.
> - A daily aggregation job, in the school's time zone, is idempotent across instances.
> - Analytics API: counts by day, week and category, with small-count suppression on read (`school.settings.smallCountThreshold`).
> - Web dashboard: accessible charts with a table alternative.
> - AI insights (versioned prompt) run over aggregates only. They are persisted as drafts and labelled unreviewed. A person can turn one into a task.
>
> **Operational tasks:**
> - `OperationalTask` with the full state machine (open → in_progress ↔ blocked → completed or cancelled), owner, department, priority and due date.
> - Comments, immutable `TaskHistory`, and attachments through the existing signed-upload flow.
> - Creation from a manual entry, an insight, or a signed incident's follow-up (`recommendationSource`).
> - Notifications for assignment and overdue tasks, using the idempotent job.
> - AI blocker and priority analysis on tasks a user selects. It is read-only and never changes a task.
>
> **Phase 7 carry-overs (delivery row 7):**
> - An **emergency guide** per school: drafted, nurse-approved and versioned, with staff acknowledgements and an overdue-acknowledgement reminder.
> - **Role briefings:** AI-drafted from the approved plan and guide for a role (teacher, cafeteria, substitute). The nurse approves; they are distributed to staff, who acknowledge.
> - A **staff plan-question assistant:** staff ask about a student's approved plan and get an answer that cites plan paragraphs, or "not in the plan". It reuses `plan-answer@1`-style grounding, is shown as unreviewed AI with citations, and is never shown during an active incident. Port the prototype's grounding tests (8 + 8 + 7 + 6) and reject unapproved plans.
>
> **Tests:**
> - No ids or free text in any ActivityEvent or analytics payload (schema and grep tests).
> - Suppression below the threshold.
> - Aggregation idempotency and the time-zone day boundary.
> - Task state machine, including illegal transitions, with history written on every change.
> - AI analysis never mutates tasks (a test that greps imports, plus behaviour tests).
> - Insights stay drafts until a person acts.
> - Guide and briefing approval and acknowledgement.
> - The assistant's grounding and refusal tests.
> - Tenant isolation and the AI-off paths.
> - Playwright plus axe: a nurse signs an incident → creates a task from a follow-up → the owner moves it through blocked to completed → it appears in analytics. A briefing is approved and acknowledged. A teacher asks the plan assistant and sees a cited answer.
>
> Seed data stays dev-only and fictional. AI never diagnoses, sets severity or modifies official records or tasks. Never claim compliance certifications. Run lint, format, typecheck, all tests, builds, e2e and `npm audit --omit=dev`, and fix every failure. Then report the files, database and API changes, test results, the updated roadmap and the gaps, and give the exact Phase 9 prompt. Keep committing locally; do not push unless told which repository to use.
