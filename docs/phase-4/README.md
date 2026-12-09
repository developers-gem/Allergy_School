# Phase 4: Allergies and emergency plans

This phase adds allergy records with nurse verification, family update requests that a nurse reviews, document uploads through signed URLs, and versioned emergency plans that cannot change once approved. It builds on the Phase 3 code, and first moves the stack to Zod 4, zod-to-openapi 9 and Mongoose 9 to close open security advisories.

## 1. What was built

### Dependency upgrade (commit `a374121`)
- **Packages:**
  - `zod` 3 → **4.6.7**: closes GHSA-mrhx-c7xc-m3w5.
  - `@asteasolutions/zod-to-openapi` → **9.1.0**.
  - `mongoose` 8 → **9.13.3** (MongoDB driver 7.9): closes two new driver advisories, including the critical GHSA-qmhq-mh7j-xr7c.
  - `mongodb-memory-server` → **12**, still pinned to MongoDB 7.0.24 through `package.json` config.
- **Code change:** only ObjectId regexes changed (`/i` became `[a-fA-F0-9]`, so OpenAPI patterns stay valid).
- **Results:** all 127 existing tests passed without changes, and `npm audit` reports **0 vulnerabilities**.

### Backend
- **Allergy records** (`server/src/modules/allergies/`):
  - Create, edit, verify or reject, and remove (soft delete) a record.
  - Each record keeps a history of earlier values. The audit log stores **field names only**.
  - Severity is stored **exactly as a person recorded it** (level plus the wording on the source). It is never computed, and it defaults to "not stated".
  - Editing a verified record sends it back to review. The exception is when someone who holds `allergy.verify` confirms that the correction matches the source (`keepVerified`).
- **Family change requests:**
  - A linked guardian with update rights proposes an add, change or remove, optionally with their own uploaded documents.
  - The record does not change until a nurse **applies** the request (optionally correcting it and marking it verified) or **declines** it with a note.
  - Families can withdraw a request. There is a limit of 10 open requests per family per child.
  - Reviewers and families get generic emails that contain no clinical details.
- **Documents** (`server/src/modules/files/`):
  - **Upload flow:**
    1. Register the file's metadata.
    2. Send the bytes to a short-lived signed URL (10 minutes).
    3. Call `complete`. The server checks size and file signature (PDF, PNG, JPEG, up to 10 MB), stores a SHA-256 checksum, and rejects and deletes disguised files.
  - **Download:** a signed link that lasts 60 seconds, issued only to the uploader or to clinical staff who can see the student. Every link issued is audited.
  - **Storage drivers:**
    - `local`: development. HMAC-signed tokens, served with `attachment`, `no-store` and `nosniff`.
    - `s3`: S3 or MinIO, through presigned URLs. Production requires it.
  - Storage keys are random and contain no student data.
- **Emergency plans** (`server/src/modules/emergency-plans/`):
  - **Lifecycle:**
    - One plan per student, made of versions: draft → submitted → approved → superseded or expired, with rejection as a side exit.
    - Approval needs a submitted version, the signing clinician, a signing date that is not in the future, a review date in the future (both in the school's time zone), and an attestation.
    - Approving a version supersedes the previous one.
  - **Immutability:**
    - Approved, superseded and expired versions cannot be edited or deleted.
    - Model hooks reject query updates, deletes and document saves. The only allowed change is approved → superseded or expired.
    - The API returns `409 VERSION_NOT_DRAFT`, and model-level attempts raise `PlanVersionImmutableError` (mapped to `409 PLAN_VERSION_LOCKED`).
  - **Content hash and paragraph IDs:**
    - Each approved version stores a SHA-256 hash of its canonical content.
    - Every paragraph has a stable ID (`p_…`). New versions keep known IDs, and unknown IDs are replaced.
  - **Maintenance job:**
    - `runPlanMaintenance` runs hourly in the API process, or as `npm run jobs:plans -w server`.
    - It expires plans past their review date (by school-local date), claims review reminders atomically (one email per review date, 30 days ahead), and purges abandoned uploads.
  - **Domain modules:** `approvedPlanText` feeds approved versions to the existing `emergency-guide` domain module. No AI provider is called.
- **Who sees what:**

  | Audience | Who | What they see |
  | --- | --- | --- |
  | Clinical | Holds `allergy.write` or `plan.draft` | Every record, every version, documents and history |
  | Staff | Teacher | Verified allergies and the current approved (or expired) plan, for assigned students only. Plans also need `plan.read`. No notes, sources, history or documents. |
  | Family | Linked guardian | Verified allergies, the approved (or expired) plan, and their own requests and files |

  - Drafts and submitted versions are never returned to staff or family.
  - Out-of-scope students return 404.
- **Student history:** `GET …/students/:id/history` (clinical only) merges audit entries for the student, their records, requests, plan versions and files, with actor names.
- **Seed:** DEMO-0001 (Ada Example) gets one verified and one unverified allergy and an approved plan. All of it is marked fictional, and re-running the seed is safe.

### Web
- **Student workspace tabs** (shown by permission; the server enforces the same rules):
  - **Allergies:** add or edit (with source documents), verify or reject, remove, and per-record change history.
  - **Emergency plan:**
    - A draft editor with sections and paragraphs, medication, physician and signed-source upload.
    - Submit for approval, and approve (signing clinician, dates, attestation) or reject.
    - "Compare with approved" diff, a version list with a drawer showing text, changes and the content fingerprint, and a print link.
  - **History:** a timeline of the audit trail.
- **Pages:**
  - **Printable plan** (`/s/:id/students/:sid/plan/print`): verified allergies plus the approved plan only. App chrome is hidden in print, and the page carries a "check the app for the current version" footer.
  - **Family updates** (`/s/:id/reviews`): the nurse queue, with current values beside the proposal, editable "what will be saved" fields, mark-verified, and decline with a note.
  - **Emergency plans** (`/s/:id/plans`): a worklist of drafts in progress, plans due within 30 days, and expired plans.
- **My children → child page:** verified allergies, the approved plan, and "Your updates" with status and nurse notes. A drawer sends add, change or remove requests with an optional doctor's document, and requests can be withdrawn. View-only links are respected.
- **New components:**
  - `VersionDiff`: matches paragraphs by ID and labels each change in text, not colour alone.
  - `FileUploader` and `FileList`: client pre-check, then signed upload, then server verification; links are fetched on demand.
  - `Timeline`.
  - `PlanView`.
  - Clinical status chips and a recorded-severity display.

## 2. Database changes

| Collection | Key points |
| --- | --- |
| `allergyrecords` | Tenant-scoped and soft-deleted. Unique `{schoolId, studentId, allergenKey}` among non-deleted records. Holds `recordedSeverity {asRecorded, level}`, `verificationStatus`, `sourceDocumentIds` and `history[]`. |
| `allergychangerequests` | `kind` (`add`/`update`/`remove`), `proposed`, `documentIds`, `status` (`submitted`/`applied`/`declined`/`withdrawn`), reviewer notes and decision fields. |
| `fileassets` | Owner, purpose, student, MIME type, size, `sha256`, hidden `storageKey`, `status` (`pending_upload`/`ready`/`rejected`), `scanStatus: skipped`, upload expiry. |
| `emergencyplans` | One per student. Current and latest version, status, `nextReviewDate`, and a reminder claim marker. |
| `emergencyplanversions` | Content sections with paragraph IDs, structured medication and physician data, the approval block, `contentHash`, and rejection, supersede and expiry fields. Immutable once approved. |

No existing collection changed shape. The seed adds fictional clinical data for one student.

## 3. API changes

`/api/v1` now has 66 paths and 88 operations, up from 44 and 63. The 25 new operations are below.

| Area | Operations | Permission |
| --- | --- | --- |
| Allergies | `GET/POST …/students/:id/allergies`; `PATCH/DELETE …/allergies/:recordId`; `POST …/allergies/:recordId/verification` | `student.read`; writes add `allergy.write`; verification needs `allergy.verify`; `keepVerified` needs `allergy.verify` |
| Change requests (staff) | `GET …/change-requests`; `GET …/change-requests/:id`; `POST …/change-requests/:id/decision` | `allergy.verify` (decision adds `allergy.write`) |
| Change requests (family) | `POST …/family/students/:id/change-requests`; `POST …/:requestId/withdraw` | `school.read` plus a guardian link (plus `canSubmitUpdates` to submit) |
| Family view | `GET …/family/students/:id` | `school.read` plus a guardian link |
| Plans | `GET …/students/:id/plan`; `GET/PATCH …/plan/versions/:vid`; `POST …/plan/versions`; `POST …/submit`, `…/approve`, `…/reject`; `GET …/plans/worklist` | `student.read`; drafting needs `plan.draft`; approval needs `plan.approve` |
| Files | `POST …/files`; `POST …/files/:id/complete`; `GET …/files/:id`; `POST …/files/:id/download-url`; `GET …/students/:id/files` | `school.read` plus per-file checks; the student list needs `allergy.write` |
| History | `GET …/students/:id/history` | Clinical only |

When `STORAGE_DRIVER=local`, the API also serves `PUT/GET /api/v1/storage/objects/:token`. These are signed, short-lived and outside OpenAPI. New error codes:
- `ALLERGY_EXISTS`
- `OPEN_VERSION_EXISTS`, `VERSION_NOT_DRAFT`, `VERSION_NOT_SUBMITTED`, `PLAN_VERSION_LOCKED`
- `REQUEST_DECIDED`
- `UPLOAD_EXPIRED` (410), `FILE_REJECTED`, `FILE_NOT_PENDING`

New environment variables (see `.env.example`):
- `STORAGE_DRIVER`, `STORAGE_LOCAL_DIR`, `STORAGE_SIGNING_SECRET`
- `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`
- `UPLOAD_URL_TTL_SECONDS`, `DOWNLOAD_URL_TTL_SECONDS`
- `PLAN_JOBS_ENABLED`

## 4. Test results (all run in this session)

| Check | Result |
| --- | --- |
| `npm run lint` | 0 errors, 0 warnings |
| `npm run format:check` | clean |
| `npm run typecheck` (server and web) | clean |
| Server tests (Vitest, in-memory replica set) | **143 passed** (21 files; 16 new in `clinical.test.js`) |
| Web unit and component tests | **53 passed** (7 files; 24 new) |
| `npm run build` (OpenAPI and Vite) | passes |
| Playwright e2e plus axe (WCAG 2.1 A/AA, serious and critical) | **14 passed**, run twice in a row |
| `npm audit` | 0 vulnerabilities |
| Seed run twice against a replica set | both runs succeed; the second run reuses the existing records |

**Server tests (`server/test/clinical.test.js`) cover:**
- **Allergy records:**
  - audit holds field names only, with no allergen, symptom or note text;
  - severity is never computed;
  - edits return a verified record to review, and `keepVerified` keeps it verified.
- **Teacher scoping:** verified records only, no notes, sources or history; another classroom returns 404; writes, verification and history return 403.
- **Blocked roles:** cafeteria staff and guardians are refused on staff record routes.
- **Change requests:** apply with correction and verification, update and remove paths, withdraw, double-decision refused, and generic emails.
- **Parent IDOR suite:**
  - another child in the same school, another family's request (by either student path), and another school's child all return 404;
  - another family's or a nurse's file cannot be read or downloaded;
  - borrowing someone else's file in a request fails;
  - uploading for another child, or for a plan, is refused;
  - `canSubmitUpdates=false` is respected.
- **Plan visibility and approval:**
  - drafts and submitted versions are hidden from teachers and families;
  - approval date and attestation rules are enforced;
  - the published view omits internal fields.
- **Immutability:** the API returns 409; model `save`, `updateOne`, `deleteOne` and a status rollback all throw. A new version supersedes the old one, keeps paragraph IDs and replaces unknown ones, and the old version's content and hash are unchanged.
- **Rejection and maintenance:**
  - a rejected draft leaves no approved plan;
  - maintenance sends reminders once per review date, expiry runs as `system` with an audit entry, an expired plan stays visible and marked, and the worklist shows it.
- **Domain module:** the approved text round-trips through `emergency-guide.planParagraphs`, and a draft is refused.
- **Files:**
  - signed upload, checksum, random key, attachment download, and an audited download link;
  - teachers are refused;
  - a document cannot be attached to another student;
  - disguised content, wrong type or size, a tampered, expired or replayed token, a put token used to read, and an expired registration are all rejected;
  - type and size limits are enforced;
  - a guardian document attached to a request can be opened by the nurse.

**Web tests cover:**
- the paragraph diff;
- `VersionDiff` labels;
- `Timeline`;
- `FileUploader`: pre-check, successful upload, server rejection and accessible name;
- `FileList`;
- `PlanView` for an expired plan;
- the recorded-severity display;
- the teacher's read-only allergy list;
- nurse verification;
- shared-schema validation before any API call;
- a clinical plan with the draft separate from the approved version, plus compare and approve;
- the family change request (no `source` sent), the removal reason, view-only mode and the not-linked state;
- clinical navigation.

**E2E** (`web/e2e/clinical-flow.spec.js`):
1. The nurse adds an allergy with an uploaded source document and verifies it.
2. The nurse drafts plan version 2 with a signed-plan upload, compares it with the approved version and submits it.
3. The guardian and the teacher still see only version 1, and the guardian does not see the unverified allergy.
4. The nurse approves version 2; the history shows the approval.
5. The guardian and the teacher see version 2, and the teacher prints it.
6. A guardian update is applied by the nurse from the queue and then appears for the family.

Every new screen passes axe. axe found one real defect, which is now fixed: the hidden file input had no accessible name.

## 5. Files

- **New:**
  - `packages/shared/src/schemas/clinical.js`
  - `server/src/modules/allergies/*`, `server/src/modules/files/*`
  - `server/src/modules/emergency-plans/{plan.model,plans.service,plans.routes}.js`
  - `server/src/modules/students/{clinical.policy,record.routes}.js`
  - `server/scripts/run-plan-maintenance.js`
  - `server/test/clinical.test.js`
  - `web/src/features/clinical/*` (tabs, pages, components and tests)
  - `web/src/lib/plan-diff.js`, `web/src/lib/__tests__/plan-diff.test.js`
  - `web/e2e/clinical-flow.spec.js`
  - `docs/phase-4/README.md`
- **Modified:**
  - Shared package: `packages/shared/src/{constants,index}.js`
  - Server:
    - `server/src/{app.js,server.js,config/env.js,services/mailer.js}`
    - `server/src/middleware/error-handler.js`
    - `server/src/modules/memberships/members.service.js`
    - `server/scripts/seed-dev.js`, `server/package.json`
    - `server/test/setup-env.js`
  - Web:
    - `web/src/App.jsx`, `web/src/lib/navigation.js`
    - `web/src/components/layout/AppShell.jsx`, `web/src/styles/index.css` (print)
    - `web/src/features/students/{StudentWorkspace,MyChildrenPage}.jsx`
    - `web/src/features/audit/AuditLogView.jsx`
    - `web/src/test/setup.js`, `web/e2e/global-setup.js`
    - `web/src/lib/__tests__/helpers.test.js`
  - Root and docs: `.env.example`, `package-lock.json`, `.github/workflows/ci.yml` (memory-server cache), `docs/api/openapi.json`, `README.md`

## 6. Known gaps and honest limitations

1. **Nothing is pushed, and CI has not run on GitHub** (as instructed). Four local commits were made: `a374121`, `9869683`, `07525ff` and the final docs commit.
2. **The S3 driver has not been run against S3 or MinIO.** There is no Docker in this session, so it is untested. All tests use the local signed-URL driver. In production the bucket also needs CORS for browser PUTs from the web origin. That CORS rule is not documented yet; add it to the deploy guide.
3. **There is no antivirus scanning.** Uploads are checked by type, size and file signature only. `scanStatus` is recorded as `skipped` so a scanner can be added later.
4. **The custom-role path for `keepVerified` is not tested end to end.** That path is a role with `allergy.write` but without `allergy.verify`. The route checks it, but no test creates such a role.
5. **Plan questions are not wired.** The `plan-questions` domain module is unused because that feature (ask → AI draft → release) belongs to Phase 6. Only `emergency-guide` is connected, through `approvedPlanText`. No AI is called anywhere.
6. **The maintenance job runs inside each API process.** Reminders are claimed atomically, so several instances do not double-send. Expiry is also idempotent. A dedicated worker or queue is a Phase 10 concern.
7. **Notifications are email only and deliberately generic.** There are no in-app notifications yet (Phase 6).
8. **The guardian's printout** uses the browser's print of the child page, not the dedicated print route.
9. **The nurse cannot see the uploading family's file name** in the review drawer. Documents are labelled generically; the file opens through a short-lived link.
10. **Not built yet:** bulk allergy import, allergen synonym matching (Phase 5), plan translation (Phase 6), and a manual screen-reader pass.

## Roadmap

- [x] Phase 1: Source audit and architecture
- [x] Phase 2: Backend foundation
- [x] Phase 3: Web design system and core app
- [x] **Phase 4: Allergies and emergency plans** (this report)
- [ ] Phase 5: Cafeteria and AI ingredient recognition
- [ ] Phase 6: Training, messaging, family portal
- [ ] Phase 7: AI emergency and incident workflows
- [ ] Phase 8: Analytics and operations
- [ ] Phase 9: Flutter mobile app
- [ ] Phase 10: PWA, security, final QA

## Next execution prompt (Phase 5)

> **Phase 5 — Cafeteria and AI ingredient recognition.** Using `docs/phase-1/02-architecture-data-api.md` (MenuItem, IngredientReview, CafeteriaDecision, AiRequest, and §7.5 AI Gateway service), `04-security-privacy.md` and `05-delivery-plan-and-risks.md` row 5, build on the Phase 4 code.
>
> **AI gateway:**
> - A server-side AI service with a provider interface, a deterministic mock provider (the default in dev, test and CI), and one real adapter configured only through environment variables. Never commit or log keys.
> - Port the prototype prompts as versioned templates.
> - Validate every model output with a Zod schema; reject and record malformed output.
> - Redact student identifiers before any provider call. Log `AiRequest` metadata (purpose, template version, provider, latency, outcome) without raw student data.
> - Enforce the school's AI-enabled toggle, so every workflow still works with AI turned off.
>
> **Cafeteria:**
> - `MenuItem` CRUD, with ingredients entered manually or extracted from a label (photo upload through the existing `FileAsset` signed-URL flow, or pasted text).
> - AI extraction produces a draft `IngredientReview` that a person must confirm or correct. Unreviewed AI output never becomes a record.
> - A deterministic allergen matcher with a synonym dictionary, run against students' **verified** allergies only. The matcher, not the AI, decides matches.
> - `CafeteriaDecision` with exactly five outcomes, reference numbers and idempotency keys.
> - Escalation to the nurse for uncertain or blocked items.
> - A cafeteria projection that exposes no clinical fields beyond allergen names. Wording must never say "safe".
>
> **Web:**
> - Cafeteria menu and items.
> - Label upload with an AI draft review frame (an `AIDraftFrame` component that clearly marks unreviewed content).
> - A decision screen.
> - A nurse escalation queue.
>
> **Tests:**
> - AI output rejection paths, with the mock provider returning malformed, oversized and off-schema output;
> - synonym and false-negative fixtures;
> - only verified allergies are matched;
> - the cafeteria projection has no clinical fields;
> - a "safe"-wording guard;
> - the escalation workflow, idempotency and the AI-disabled path;
> - Playwright: cafeteria staff upload a label → review the extraction → the decision flags Ada's verified peanut allergy → escalate → the nurse resolves it;
> - axe on the new screens.
>
> AI must never diagnose, set severity or modify official records. Seed data stays dev-only and fictional. Run lint, format, typecheck, all tests, builds and e2e, and fix every failure. Then report the files, database and API changes, test results, the updated roadmap and the gaps, and give the exact Phase 6 prompt. Keep committing locally; do not push unless told which repository to use.
