# Allergy School — Phase 1, Part B: Migration Plan, Data Model and API Architecture

---

## 5. Backend migration plan

### 5.1 Target topology

```
                ┌──────────────── Clients (no business rules) ────────────────┐
                │  React PWA (Vite SPA)        Flutter app (Android / iOS)      │
                └──────────────┬───────────────────────────┬───────────────────┘
                               │ HTTPS  /api/v1  (JSON, JWT) │
                ┌──────────────▼────────────────────────────▼──────────────────┐
                │ Express API — modular monolith (Node 22 LTS, ESM JavaScript)  │
                │  middleware: requestId → helmet → cors → rateLimit → auth →   │
                │              tenant → validate → handler → errorHandler       │
                │  modules: auth users schools students allergies emergency-plans│
                │           cafeteria ingredients training messages plan-questions│
                │           translations briefings incidents analytics ai tasks  │
                │           notifications files audit platform                    │
                │  in-process domain events → audit / analytics / notifications  │
                │  job runner (Agenda on MongoDB): reminders, aggregates, email  │
                └───┬───────────────┬──────────────────┬──────────────────┬─────┘
                    │               │                  │                  │
              MongoDB (replica   Object storage     AI provider(s)    Email (SMTP/API),
              set; Atlas in      (S3-compatible,    via AIProvider    FCM / APNs push
              production)        private bucket)    adapters
```

Decisions:

- **Modular monolith.** Each module owns its models, service, routes, validators and tests. Modules call one another only through exported service functions, never another module's models. That boundary is what makes later extraction possible.
- **JavaScript (ESM) with JSDoc types.** `// @ts-check` plus `tsc --noEmit` in CI for type safety, without TypeScript sources (the brief requires JavaScript).
- **Zod** for request validation *and* AI-output validation. It carries over the prototype's schemas directly, and Mongoose schema validation remains the last line of defence.
- **Monorepo** with npm workspaces:

```
allergy-school/
  server/                 Express API
  web/                    React PWA
  mobile/                 Flutter app
  packages/shared/        JS constants and Zod DTO schemas shared by server and web
                          (enums, languages, decision types, permission names)
  docs/                   architecture, API (generated OpenAPI), runbooks
  infra/                  docker-compose (mongo replset, minio, mailpit), Dockerfiles
  .github/workflows/      CI: lint, typecheck, test, build (server, web, mobile)
  .env.example
```

The Flutter app cannot import JS, so it consumes the **OpenAPI 3.1 document** generated from the same Zod schemas (`zod-to-openapi`). Business rules live only in `server/`, and both clients are thin.

### 5.2 Migration strategy

There is **no production data** in the prototype (see Audit §1.3), so this is a rebuild-and-port, not a data migration.

| Step | Action |
|---|---|
| 1 | Freeze the prototype as a read-only reference (`prototype-src/`, never deployed from the new repo). |
| 2 | Port pure logic (`src/lib/*.ts`) → `server/src/modules/*/domain/*.js` with the existing tests, first converted to JS and run green (the parity gate). |
| 3 | Re-implement each RLS policy as a server policy with a failing test first (Audit §4.3). |
| 4 | Port prompts and JSON schemas into `ai/prompts/*.js` (versioned). Replace `generateResponse` with `aiService.run(task, input)`. |
| 5 | Build new data flows the prototype lacked: plan versions, incidents, escalations, notifications, audit. |
| 6 | Build web and mobile against the API. |
| 7 | Decommission: rotate the Supabase keys, then delete the Supabase project and Lovable gateway credits once no longer needed. |

### 5.3 Server module layout (each module)

```
server/src/modules/students/
  students.model.js        Mongoose schema + indexes
  students.policy.js       who can do what (pure functions)
  students.service.js      business logic, transactions, emits domain events
  students.controller.js   HTTP ↔ service mapping only
  students.routes.js       router + middleware chain
  students.validators.js   Zod request schemas (re-exported from packages/shared)
  students.openapi.js      route docs registration
  __tests__/               unit + integration (supertest + mongodb-memory-server replset)
```

Cross-cutting: `config/` (env schema validated at boot, fail fast), `middleware/` (auth, tenant, permit, validate, rateLimit, upload, idempotency, errorHandler), `services/` (mailer, storage, push, jobs, events), `utils/` (pagination, ApiError, redact, dates/timezones), `plugins/` (mongoose: `tenantScoped`, `softDelete`, `auditFields`, `toJSON` redaction).

---

## 6. MongoDB data model

### 6.1 Conventions (all models)

- `_id: ObjectId`; `timestamps: true` (`createdAt`, `updatedAt`); `createdBy` and `updatedBy` (`ObjectId` → User) on school records.
- **`schoolId` (required, indexed)** on every school-scoped document. The `tenantScoped` Mongoose plugin adds `pre(find*/count*/update*/delete*/aggregate)` hooks that **throw** if the query lacks `schoolId`, unless it was explicitly opened with `.setOptions({ crossTenant: 'platform' })`, which only platform services can do and which is audited.
- **Soft delete** (`deletedAt`, `deletedBy`) where history matters: User, SchoolMembership, Student, StudentGuardian, AllergyRecord, TrainingCourse, MenuItem, OperationalTask. **Immutable** (no update or delete): EmergencyPlanVersion after approval, CafeteriaDecision, TrainingCompletion, AuditLog, TaskHistory, ActivityEvent.
- `strict: 'throw'` on schemas, explicit enums, `maxlength` on every string, `trim`.
- Pagination: `{ page, limit ≤ 100, sort }` for tables; cursor (`before`/`after` on `_id`) for messages, notifications and audit.
- Transactions (`session.withTransaction`) for multi-document invariants: plan approval (new version approved plus previous superseded plus plan pointer), membership role changes (keeping at least one admin), question release (question answered plus draft locked plus notification queued), cafeteria decision plus escalation creation, invitation acceptance.
- Clinical free text is stored in the primary DB, which relies on encryption at rest from the platform (Atlas). Optional **field-level encryption** (MongoDB CSFLE / Queryable Encryption) for `EmergencyPlanVersion.content`, `AllergyRecord.symptoms` and `IncidentReport.narrative` is a Phase 10 decision (see Security §10.4).

### 6.2 Collections

Fields are abbreviated; every model also carries the conventions above.

**Identity and access**

| Model | Key fields | Indexes |
|---|---|---|
| `User` | email (lowercased, unique), passwordHash (argon2id), name {first,last}, phone?, preferredLanguage, emailVerifiedAt, status (`active/deactivated/locked`), failedLoginCount, lockedUntil, mfa {enabled, secretEnc}, platformRole (`super_admin`?), lastLoginAt | `{email:1}` unique (partial: not deleted) |
| `RefreshToken` *(added)* | userId, familyId, tokenHash (sha-256), parentId, client (`web/ios/android`), deviceLabel, ip, userAgent, expiresAt, rotatedAt, revokedAt, revokeReason | `{tokenHash:1}` unique; `{userId:1, revokedAt:1}`; TTL on `expiresAt` |
| `AuthToken` *(added)* | userId, purpose (`verify_email/reset_password`), tokenHash, expiresAt, usedAt | `{tokenHash:1}` unique; TTL |
| `Invitation` *(added)* | schoolId, email, roles[], studentLinks[] (for guardians), tokenHash, invitedBy, expiresAt, acceptedAt, revokedAt | `{schoolId:1,email:1}`; `{tokenHash:1}` unique |
| `Role` | key (`school_admin, nurse, teacher, cafeteria, guardian` + custom), schoolId? (null = system role), name, permissions[] (permission keys), isSystem | `{schoolId:1,key:1}` unique |
| `Permission` | key (e.g. `student.read`, `allergy.verify`, `plan.approve`), module, description, sensitive (bool) | `{key:1}` unique (seeded catalog) |
| `SchoolMembership` | schoolId, userId, roles[] (Role keys), status (`invited/active/deactivated`), department?, assignedClassroomIds[], assignedGroupIds[], title (job title, display only), permissionOverrides {grant[], deny[]} | `{schoolId:1,userId:1}` unique; `{userId:1,status:1}` |

**School**

| Model | Key fields | Indexes |
|---|---|---|
| `School` | name, slug, address {…, country, region}, timezone (IANA, required), contact {email, phone}, locale, status (`onboarding/active/suspended/closed`), settings {smallCountThreshold (default 5), openRegistration (false), allowedLanguages[], requireMfaForStaff, dataRetention {…}}, notificationDefaults | `{slug:1}` unique |
| `AcademicYear` *(sub-collection)* | schoolId, label, startDate, endDate, isCurrent | `{schoolId:1,isCurrent:1}` |
| `Department` | schoolId, name | `{schoolId:1,name:1}` unique |
| `Classroom` | schoolId, name, grade, academicYearId, staffIds[] | `{schoolId:1,academicYearId:1,name:1}` unique |
| `StudentGroup` | schoolId, name, kind (`activity/transport/club/custom`), studentIds[], staffIds[] | `{schoolId:1,name:1}` |
| `SchoolSubscription` | schoolId, plan (`trial/standard/enterprise`), status (`trialing/active/past_due/cancelled`), seats, aiMonthlyQuota, periodStart/End, externalRef? | `{schoolId:1}` unique |

**Students and clinical records**

| Model | Key fields | Indexes |
|---|---|---|
| `Student` | schoolId, studentNumber, firstName, lastName, preferredName?, dateOfBirth, grade, classroomId, groupIds[], enrollmentStatus (`enrolled/withdrawn/graduated`), photoFileId?, photoConsent (bool, by whom, when), emergencyContacts[] {name, relationship, phone, priority}, notes (≤4000), **pseudonymRef** (random, for AI and analytics; never derived from ID) | `{schoolId:1,studentNumber:1}` unique; `{schoolId:1,classroomId:1}`; `{schoolId:1,lastName:1,firstName:1}`; text index (names, number) |
| `StudentGuardian` | schoolId, studentId, userId, relationship, isPrimary, canSubmitUpdates, receivesNotifications, verifiedBy, verifiedAt | `{schoolId:1,studentId:1,userId:1}` unique; `{userId:1}` |
| `AllergyRecord` | schoolId, studentId, allergen (normalized key + display label), category (`food/medication/insect/latex/environmental/other`), **recordedSeverity** (`as_recorded` text + optional enum `mild/moderate/severe/unspecified`; **never computed**), documentedSymptoms, exposureNotes, avoidanceInstructions, source (`physician_form/parent_report/school_nurse/other`), sourceDocumentIds[], verificationStatus (`unverified/pending_review/verified/rejected`), reviewedBy (nurse), reviewedAt, history[] (prior field values with actor and time) | `{schoolId:1,studentId:1}`; `{schoolId:1,allergen:1}` (for cafeteria term list) |
| `AllergyChangeRequest` *(added)* | schoolId, studentId, submittedBy (guardian), kind (`add/update/remove`), proposed {…}, documentIds[], status (`submitted/in_review/applied/declined`), reviewerNotes, decidedBy, decidedAt | `{schoolId:1,status:1,createdAt:-1}` |
| `EmergencyPlan` | schoolId, studentId, currentVersionId (approved), latestVersionId, status (`none/draft/approved/expired`), nextReviewDate | `{schoolId:1,studentId:1}` unique; `{schoolId:1,nextReviewDate:1}` |
| `EmergencyPlanVersion` | schoolId, planId, studentId, versionNumber, status (`draft/submitted/approved/superseded/expired/rejected`), **content** {sections[] {key, title, paragraphs[] {pid, text}}} (stable paragraph IDs for AI grounding), structured {medications[] {name, dose, route, location}, contacts[], physician}, approvingAuthority {name, credential, organization}, approvalDate, effectiveFrom, reviewDate/expiresAt, approvedBy (user), sourceDocumentIds[], changeSummary, **contentHash** | `{schoolId:1,planId:1,versionNumber:1}` unique; `{schoolId:1,status:1}`. **Pre-update hook rejects any change once `approved`.** |

**Cafeteria**

| Model | Key fields | Indexes |
|---|---|---|
| `MenuItem` | schoolId, name, servedOn (date), mealPeriod, ingredientsText, declaredAllergens[], productRefs[], latestDecisionId | `{schoolId:1,servedOn:1}` |
| `IngredientLabel` | schoolId, source (`photo/pasted/manual`), imageFileId?, productName, brand?, rawText, staffCorrectedText, allergenStatement, menuItemId? | `{schoolId:1,createdAt:-1}` |
| `IngredientReview` | schoolId, labelId, menuItemId?, extraction {ingredients[], allergenStatement, readable, warnings[]}, normalized[] {term, canonical, synonymOf?}, uncertainItems[], matches[] {allergyRecordId, studentPseudonymRef, allergen, evidenceText, kind (`ingredient/contains/cross_contact/uncertain/synonym`), source (`deterministic/ai/both`)}, aiRun {…}, status (`pending_ai/ready_for_review/decided/escalated`) | `{schoolId:1,status:1,createdAt:-1}` |
| `CafeteriaDecision` | schoolId, reviewId, menuItemId?, **reference** (human-readable, e.g. `CAF-2026-000123`), decision (`safe_per_reviewed_info/potential_allergen/further_verification/unable_to_determine/escalated_to_nurse`), notes, decidedBy, decidedAt, snapshot {food details, matchedAllergens (terms only)}, escalation {status (`none/open/acknowledged/resolved`), nurseId, resolvedAt, resolutionNotes}, supersedesId?, idempotencyKey | `{schoolId:1,reference:1}` unique; `{schoolId:1,'escalation.status':1}`; `{schoolId:1,idempotencyKey:1}` unique sparse |

**Training**

| Model | Key fields | Indexes |
|---|---|---|
| `TrainingCourse` | schoolId? (null = platform library), title, category, description, audienceRoles[], renewalIntervalMonths, passMark, status (`draft/published/archived`), version | `{schoolId:1,status:1}` |
| `TrainingModule` | courseId, schoolId?, order, title, kind (`text/video/document`), body, videoFileId?/url, durationMinutes, quiz {questions[] {id, prompt, options[], correctOptionIds[] (never sent to learners)}} | `{courseId:1,order:1}` |
| `TrainingAssignment` *(added)* | schoolId, courseId, userId or role, dueDate, assignedBy | `{schoolId:1,userId:1}` |
| `TrainingAttempt` *(added)* | schoolId, userId, courseId, moduleId, answers, score, passed, submittedAt | `{schoolId:1,userId:1,courseId:1}` |
| `TrainingCompletion` | schoolId, userId, courseId, courseVersion, completedAt, score, **expiresAt** (renewal), recordNumber, voidedAt/By/reason | `{schoolId:1,userId:1,courseId:1,completedAt:-1}`; `{schoolId:1,expiresAt:1}` |

**Communication and AI-assisted workflows**

All AI-produced documents embed a shared **`aiRun` sub-document**: `{ task, provider, model, promptVersion, inputHash, sourceRefs[] (e.g. planVersionId + contentHash), startedAt, completedAt, latencyMs, status (succeeded/failed/rejected_validation/refused), errorCode?, tokenUsage {in, out} }`. Raw prompts and outputs are **not** stored in `aiRun`; the validated output lives in the owning document.

| Model | Key fields | Indexes |
|---|---|---|
| `MessageThread` *(added)* | schoolId, studentId, kind (`family_school/staff_internal`), participantUserIds[], lastMessageAt, unreadBy {userId: count} | `{schoolId:1,studentId:1}`; `{participantUserIds:1,lastMessageAt:-1}` |
| `Message` | schoolId, threadId, senderId, body (≤4000), attachmentFileIds[], readBy[] {userId, at}, editedAt?, deletedAt? | `{threadId:1,_id:-1}` |
| `PlanQuestion` | schoolId, studentId, planVersionId (approved at submit time), askedBy, language, question, status (`submitted/drafted/in_review/released/closed`), releasedAnswer {text, language, releasedBy, releasedAt, citations[]} | `{schoolId:1,status:1,createdAt:-1}`; `{askedBy:1}` |
| `PlanQuestionDraft` | schoolId, questionId, planVersionId, draftText, citations[] {pid, text}, notInPlan, reviewNotes, aiRun, editedText, editedBy, status (`draft/approved/rejected`) | `{questionId:1}` (**never exposed to guardian routes**) |
| `PlanTranslation` | schoolId, studentId, planVersionId, language, paragraphs[] {pid, sourceText, aiText, finalText, flagged, flagReason}, fidelityChecks {numbers, medications, contacts, dates}, reviewNotes[], aiRun, status (`draft/in_review/approved/released/superseded`), approvedBy, approvedAt | `{schoolId:1,planVersionId:1,language:1,status:1}` |
| `EmergencyGuide` | schoolId, studentId, planVersionId, staffRole, sections[] {title, pids[]}, aiRun, status (`draft/approved/archived`), approvedBy, acknowledgements[] {userId, at, planVersionId} | `{schoolId:1,studentId:1,status:1}` |
| `StaffBriefing` | schoolId, studentId, planVersionId, targetRole, paragraphs[] {pid, focus}, aiRun, status (`draft/nurse_approved/distributed/archived`), approvedBy (nurse), recipients[] {userId, deliveredAt, acknowledgedAt} | `{schoolId:1,studentId:1}`; `{'recipients.userId':1}` |
| `StaffPlanQuestion` *(added)* | schoolId, studentId, planVersionId, askedBy, question, draft {answer, citations, notInPlan, reviewNotes}, aiRun, status (`private_draft/approved/rejected`), reviewedBy | `{schoolId:1,askedBy:1}` |
| `IncidentReport` | schoolId, studentId, reference (`INC-…`), occurredAt, location, category (`allergy_incident/suspected_exposure/near_miss/cafeteria/emergency_response/follow_up`), reportedBy, narrative (paragraphs), observedEvents, immediateActions, peopleNotified[], attachmentFileIds[], followUpRequired, status (`draft/submitted/under_nurse_review/finalized/reopened`), aiDraft {sections, followUps, missingInformation, reviewNotes, aiRun} | `{schoolId:1,status:1,occurredAt:-1}`; `{schoolId:1,reference:1}` unique |
| `IncidentReview` | schoolId, incidentId, reviewerId (nurse), findings, followUpActions[] {text, ownerId, dueDate, taskId?}, finalizedAt | `{incidentId:1}` |
| `Notification` | schoolId?, userId, type, title (generic), bodyNeutral, link (deep-link path), entityRef {type, id}, channels {inApp, email, push} with deliveredAt per channel, readAt | `{userId:1,readAt:1,createdAt:-1}`; TTL 180 days |
| `DeviceToken` *(added)* | userId, platform, token, appVersion, lastSeenAt | `{token:1}` unique |
| `NotificationPreference` *(embedded in SchoolMembership)* | per type × channel booleans | — |

**Analytics and operations**

| Model | Key fields | Indexes |
|---|---|---|
| `ActivityEvent` | schoolId, category (closed enum, 12 categories: `student_record_update, allergy_record_update, emergency_plan_update, ingredient_list_submission, label_photo_review, potential_allergen_flag, cafeteria_decision, training_completion, parent_school_message, family_plan_question, incident_report, task_completion`), subtype (closed enum), occurredAt, localDay (school timezone) — **no user, student or free-text fields** | `{schoolId:1,localDay:1,category:1}`; TTL 400 days |
| `ActivityDailyAggregate` | schoolId, day, category, subtype?, count | `{schoolId:1,day:1,category:1,subtype:1}` unique |
| `ActivityInsight` | schoolId, rangeStart, rangeEnd, evidence[] (aggregates as shown), trends[], improvements[], limitations[], aiRun, createdBy, convertedTaskIds[] | `{schoolId:1,createdAt:-1}` |
| `OperationalTask` | schoolId, title, description, recommendationSource {kind (`manual/activity_insight/incident/blocker_analysis/priority_analysis`), refId}, ownerId, departmentId, priority (`low/medium/high/urgent`), dueDate, status (`open/in_progress/blocked/completed/cancelled`), blockedReason, completionNotes, attachmentFileIds[], completedAt | `{schoolId:1,status:1,dueDate:1}`; `{schoolId:1,ownerId:1,status:1}` |
| `TaskComment` | schoolId, taskId, authorId, body | `{taskId:1,createdAt:1}` |
| `TaskHistory` | schoolId, taskId, actorId, action, from, to, at (append-only) | `{taskId:1,at:1}` |
| `TaskAnalysis` *(added; blocker and priority)* | schoolId, kind, taskIds[], evidence, result, aiRun, createdBy | `{schoolId:1,kind:1,createdAt:-1}` |

**Files, audit and platform**

| Model | Key fields | Indexes |
|---|---|---|
| `FileAsset` | schoolId, ownerId, purpose (`ingredient_label/allergy_document/plan_document/incident_attachment/message_attachment/student_photo/training_media/task_attachment`), storageKey (random, not guessable), mimeType (sniffed), sizeBytes, sha256, scanStatus (`pending/clean/infected/skipped`), linkedEntity {type, id}, sensitivity (`clinical/general`), retentionUntil, deletedAt | `{schoolId:1,'linkedEntity.type':1,'linkedEntity.id':1}`; `{storageKey:1}` unique |
| `AuditLog` | schoolId? (null = platform), actorId, actorRoles[], action (e.g. `plan.approve`, `member.role_change`, `student.export`), entity {type, id}, changes (redacted diff: field names, not clinical values), ip, userAgent, requestId, at | `{schoolId:1,at:-1}`; `{'entity.type':1,'entity.id':1}`; append-only (no update or delete paths; separate DB user with insert-only role in production) |
| `AIUsageLog` *(added)* | schoolId, task, provider, model, status, latencyMs, tokens, costEstimate, at | `{schoolId:1,at:-1}`; `{at:-1}` (platform view) |
| `PlatformSetting` *(added)* | key, value (AI task → model map, feature flags) | `{key:1}` unique |

### 6.3 Data-minimization rules baked into the model

- Analytics collections hold **no** user IDs, student IDs or free text, so suppression is applied on read when `count < school.settings.smallCountThreshold`.
- AI requests reference `Student.pseudonymRef`, never names, DOB or student number. Plan text is sent without the header block containing names, DOB or photo (the plan `content` model separates identity header from instruction paragraphs).
- Cafeteria users get a **projection**: `{ pseudonymRef, firstName, lastInitial, classroom, photo (if consented), allergen, avoidanceInstructions, verificationStatus }`, with no symptoms, documents or plan text.
- Push and email payloads carry only a type and a deep link.

---

## 7. API architecture

### 7.1 Conventions

- Base path `/api/v1`. School-scoped routes are nested: `/api/v1/schools/:schoolId/...`. The tenant middleware resolves the active membership, so a request for a school the user does not belong to returns **404** (not 403) to avoid confirming existence.
- Auth: `Authorization: Bearer <access JWT>`.
- Success envelope `{ "data": …, "meta": { "page", "limit", "total" } }`. Error envelope `{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": [...], "requestId": "…" } }`.
- Error codes: `UNAUTHENTICATED (401)`, `TOKEN_EXPIRED (401)`, `FORBIDDEN (403)`, `NOT_FOUND (404)`, `VALIDATION_FAILED (422)`, `CONFLICT (409)`, `RATE_LIMITED (429)`, `AI_UNAVAILABLE (503)`, `AI_OUTPUT_REJECTED (502)`, `PLAN_NOT_APPROVED (409)`, `INTERNAL (500)`.
- `Idempotency-Key` header honoured on POSTs that create records (decisions, messages, incidents, uploads).
- List query params: `page`, `limit` (≤100), `sort` (allow-listed), `q` (search), and filter params allow-listed per route.
- `ETag` plus `If-Match` on plan drafts and tasks to prevent lost updates.
- OpenAPI 3.1 generated at `/api/v1/openapi.json`; Swagger UI at `/api/docs` (disabled in production unless an admin flag is set).
- Rate limits (Redis-backed in production, memory in dev): auth endpoints 5/min/IP and 10/hr/account; AI endpoints per user and per school per minute plus a monthly school quota; general 300/min/user.

### 7.2 Endpoint map

```
AUTH        POST /auth/register                (open registration only if school allows; else invite)
            POST /auth/login                   → access token + refresh (cookie | body for mobile)
            POST /auth/refresh                 rotate; reuse ⇒ revoke family
            POST /auth/logout                  revoke current refresh token
            POST /auth/logout-all
            POST /auth/verify-email            {token}
            POST /auth/resend-verification
            POST /auth/forgot-password         always 202
            POST /auth/reset-password          {token, password} ⇒ revoke all sessions
            GET  /auth/sessions | DELETE /auth/sessions/:id
            GET  /invitations/:token           (public preview: school name, role)
            POST /invitations/:token/accept

ME          GET/PATCH /me                      profile, language, notification prefs
            GET  /me/memberships               schools + roles
            GET  /me/children                  (guardian)
            POST /me/devices | DELETE /me/devices/:token

PLATFORM    /platform/schools (CRUD, onboard, suspend) · /platform/subscriptions
            /platform/users · /platform/ai-usage · /platform/settings · /platform/audit-logs

SCHOOL      /schools/:sid                      GET/PATCH profile & settings
            /schools/:sid/academic-years | /departments | /classrooms | /groups
            /schools/:sid/members              list, invite, PATCH roles/status/assignments
            /schools/:sid/invitations          list, revoke, resend
            /schools/:sid/roles                list, custom role CRUD; /permissions (catalog)

STUDENTS    /schools/:sid/students             list/search/filter, create, import (CSV, Phase 3+)
            /schools/:sid/students/:id         GET, PATCH, DELETE(soft)
            /schools/:sid/students/:id/guardians        link (by invite) / unlink
            /schools/:sid/students/:id/allergies        CRUD (nurse/admin), POST /:aid/verify
            /schools/:sid/allergy-change-requests       guardian submit; staff review/apply/decline

PLANS       /schools/:sid/students/:id/emergency-plan                 GET current approved + status
            /schools/:sid/students/:id/emergency-plan/versions        list, create draft
            /schools/:sid/emergency-plan-versions/:vid                GET, PATCH (draft only)
              POST …/submit | …/approve | …/reject | …/supersede
            /schools/:sid/emergency-plans/due-for-review

CAFETERIA   /schools/:sid/menu-items                        CRUD, ?date=
            /schools/:sid/menu-items/:id/check              deterministic conflict check
            /schools/:sid/ingredient-labels                 POST (multipart photo | JSON text)
            /schools/:sid/ingredient-reviews/:id            GET; PATCH corrected ingredients ⇒ re-match
              POST …/extract                                AI extraction (async-capable)
            /schools/:sid/cafeteria-decisions               POST, list, GET (by reference)
            /schools/:sid/cafeteria-escalations             list; POST /:id/acknowledge|resolve (nurse)

TRAINING    /schools/:sid/training/courses (+ modules)      admin CRUD; learners read published
            /schools/:sid/training/assignments
            /schools/:sid/training/courses/:cid/attempts    submit quiz (server scores)
            /schools/:sid/training/completions              mine | admin all; void
            /schools/:sid/training/overview                 admin dashboard aggregates

MESSAGES    /schools/:sid/threads                           list (scoped), create
            /schools/:sid/threads/:tid/messages             cursor list, POST, mark read
            /schools/:sid/stream                            SSE (notifications + new-message pings)

PLAN Q&A    /schools/:sid/plan-questions                    guardian POST/list own; staff list queue
            /schools/:sid/plan-questions/:qid               GET (role-shaped)
            /schools/:sid/plan-questions/:qid/draft         POST generate (staff), GET, PATCH edit
            /schools/:sid/plan-questions/:qid/release       POST (requires planQuestion.release)

AI DOCS     /schools/:sid/plan-translations                 POST generate; PATCH paragraphs; approve; release
            /schools/:sid/emergency-guides                  POST generate; approve; POST /:id/acknowledge
            /schools/:sid/staff-briefings                   POST generate (nurse); approve; distribute; acknowledge
            /schools/:sid/staff-plan-questions              POST ask; GET mine; nurse approve/reject

INCIDENTS   /schools/:sid/incidents                         CRUD (draft), submit
            /schools/:sid/incidents/:id/ai-draft            POST
            /schools/:sid/incidents/:id/review              nurse review + finalize / reopen

ANALYTICS   /schools/:sid/analytics/summary?range=today|7d|30d|90d|custom&start&end
            /schools/:sid/analytics/insights                POST generate, list, GET
TASKS       /schools/:sid/tasks                             list/filter, create (from insight etc.)
            /schools/:sid/tasks/:id                         GET, PATCH, POST /status, comments, history
            /schools/:sid/tasks/analysis/blockers|priorities  POST (taskIds[]), list
NOTIFS      /me/notifications                               cursor list, mark read, read-all
FILES       /schools/:sid/files                             POST upload (multipart)
            /schools/:sid/files/:id/url                     short-lived signed URL after authz
AUDIT       /schools/:sid/audit-logs                        admin; filter by actor/entity/action/date
```

### 7.3 Authorization flow per request

```
authenticate (verify JWT: alg pinned, iss/aud/exp, user status active, tokenVersion matches)
  → resolveTenant (:sid ⇒ active SchoolMembership or 404; super admin only via /platform)
  → permit('student.read')            role permissions ∪ grants − denies
  → load resource with schoolId filter
  → policy.canAccessStudent(ctx, student)   guardian link / classroom assignment / role scope
  → service call (writes AuditLog for sensitive actions inside the same transaction)
  → serializer per role (field projection)
```

Every route declares its permission key. A CI test walks the Express router and **fails the build if a route under `/schools/:sid` has no `permit()`**.

### 7.4 Permission catalog (initial)

| Permission | Super | Admin | Nurse | Teacher | Cafeteria | Guardian |
|---|---|---|---|---|---|---|
| school.manage, member.manage, role.manage | platform only | ✔ | | | | |
| student.read | | ✔ | ✔ | assigned | minimal projection | linked |
| student.write | | ✔ | ✔ | | | |
| allergy.write / allergy.verify | | ✔ / ✔ | ✔ / ✔ | | | change request |
| plan.read (approved) | | ✔ | ✔ | assigned | | linked |
| plan.draft / plan.approve | | ✔ / ✔ | ✔ / ✔ | | | |
| cafeteria.review / cafeteria.decide | | ✔ | ✔ | | ✔ / ✔ | |
| escalation.resolve | | ✔ | ✔ | | | |
| training.take / training.manage | | ✔ / ✔ | ✔ | ✔ | ✔ | |
| message.family | | ✔ | ✔ | assigned | | linked |
| planQuestion.ask | | | | | | linked |
| planQuestion.draft / release | | ✔ / ✔ | ✔ / ✔ | | | |
| translation.generate / approve | | ✔ / ✔ | ✔ / ✔ | | | read released |
| guide.generate / acknowledge | | ✔ | ✔ | ✔ assigned / ✔ | ✔ / ✔ | |
| briefing.generate / approve / receive | | ✔ | ✔ / ✔ | receive | receive | |
| incident.report / incident.review | | ✔ / ✔ | ✔ / ✔ | ✔ | ✔ | |
| analytics.read / insights.generate | | ✔ | | | | |
| task.manage / task.update_own | | ✔ | ✔ own | ✔ own | ✔ own | |
| audit.read | platform | ✔ | | | | |

"Approve" permissions can be granted to admins, but **school settings can require a nurse** for plan approval, briefing approval and family-answer release. The default follows the brief: nurse review.

### 7.5 AI Gateway service

```
server/src/modules/ai/
  ai.config.js          task → { provider, model, temperature, maxOutputTokens, timeoutMs } (env + PlatformSetting)
  providers/
    provider.js         interface: generateStructured({ system, input, images?, jsonSchema, timeoutMs })
    openai.js           Responses API / OpenAI-compatible gateways
    anthropic.js        Messages API with tool/JSON schema
    mock.js             deterministic fixtures for tests & local dev (default when no key)
  prompts/              one file per task: { version, system, buildInput(ctx), jsonSchema, zodSchema }
  validators/           ported grounding validators (guide, briefing, translation, answer, incident, …)
  ai.service.js         run(task, ctx):
                          1. check permission + school quota
                          2. build minimum-necessary input (pseudonymize, strip identity header)
                          3. call provider with timeout + 1 retry on transient errors
                          4. JSON.parse → zod parse → domain validator (grounding/coverage/numbers)
                          5. on failure ⇒ AI_OUTPUT_REJECTED, nothing persisted except aiRun(status)
                          6. return { output, aiRun } — caller persists as a DRAFT
  ai.usage.js           AIUsageLog writes; quota checks
```

Rules enforced in code, not just prompts:

1. AI outputs are persisted only with draft-type statuses. No AI service function can write to `AllergyRecord`, `EmergencyPlanVersion`, `CafeteriaDecision.decision`, `OperationalTask` or a released answer (enforced by module boundaries plus a test that greps imports).
2. Emergency-related tasks require `planVersionId` with `status === 'approved'`, loaded server-side (fixes the prototype's client-supplied plan).
3. Paragraph-ID outputs (guide, briefing) are rendered from the stored source text, never from model prose.
4. Translation: numbers, medication names, phone numbers and dates are extracted from the source and must appear unchanged in each translated paragraph, or that paragraph is flagged and approval is blocked until a reviewer edits or overrides it with a reason.
5. Every AI-backed screen shows the provenance block: model, generated time, source version, review status.
