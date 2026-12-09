# Phase 5: Cafeteria and AI ingredient recognition

Phase 5 adds a server-side AI gateway and the cafeteria workflow:

1. **Label.** Cafeteria staff add a food label as a photo, pasted text or typed text.
2. **AI draft.** When AI is available, it prepares a clearly marked draft.
3. **Confirmation.** A person confirms or corrects the ingredient text.
4. **Matching.** A deterministic matcher checks the confirmed text against students' **verified** allergies only.
5. **Decision.** A person records one of five immutable outcomes, or escalates to the nurse.

**AI limits.** The AI never decides a match, never sets severity, never diagnoses and never writes an official record. Every step works with AI turned off.

## 1. What was built

### AI gateway (`server/src/modules/ai/`)

**Single entry point.**
- `runAi()` is the only way the platform calls a model.
- It returns a validated **draft** (or nothing) plus an `aiRun` provenance record.
- An import-boundary test ensures the module imports no allergy, plan, student, cafeteria or incident code. It cannot write those records.

**Providers.**

| Provider | Role |
| --- | --- |
| `mock` | Deterministic. The default in development, tests and CI. It reports allergen terms that literally appear in pasted text and says it cannot read photos. Tests can replace its responder (test environment only). |
| `openai` | An OpenAI-compatible Responses API adapter: strict JSON-schema output, `store: false`, optional image input. It is configured only through `AI_PROVIDER=openai`, `AI_OPENAI_API_KEY`, `AI_OPENAI_MODEL` and `AI_OPENAI_BASE_URL`. The key is sent only in the `Authorization` header and never logged. |
| `none` | AI is off. This is the default in production unless configured. Production refuses `mock`. |

**Prompt.**
- `prompts/ingredient-extraction.js` ports the prototype's instructions as the versioned template `ingredient-extraction@1`.
- It ships with a strict Zod output schema and a matching JSON Schema.
- **Post-validation:**
  - suggestions for allergens the platform did not ask about are dropped, with a warning;
  - pasted text always gets a "check the original label" warning.

**Rejection paths.** Each rejection is recorded on the review and in `AiRequest`, and the workflow continues without a draft.

| Code | Cause |
| --- | --- |
| `AI_OUTPUT_TOO_LARGE` | Output over `AI_MAX_OUTPUT_BYTES` (checked before parsing) |
| `AI_OUTPUT_MALFORMED` | The output is not valid JSON |
| `AI_OUTPUT_INVALID` | Off-schema output: extra keys such as `severity` or `decision`, wrong types, unknown kinds |
| `AI_REFUSED` | The provider refused |
| `AI_TIMEOUT` | No answer within `AI_TIMEOUT_MS` |
| `AI_RATE_LIMITED`, `AI_PROVIDER_ERROR` | Retried once, then reported |
| `AI_PROVIDER_REJECTED` | Not retried |

**Redaction.**
- Before any provider call, `redactIdentifiers()` removes:
  - email addresses and phone numbers;
  - this school's student first, last and preferred names (3+ letters, Unicode word boundaries);
  - student numbers.
- Only the distinct allergen names of verified records are sent. No student data is sent.

**Logging.** `AiRequest` records:
- task, provider, model, prompt version, a SHA-256 input hash, status, error code, latency, attempts, token usage, actor, and subject reference;
- **no text, images or output**. A test checks this.

**Toggles.**
- `School.settings.aiEnabled` (now editable in **School settings → AI help**) and `AI_PROVIDER=none` both skip the provider entirely.
- The run is recorded as `disabled`.

### Cafeteria backend (`server/src/modules/cafeteria/`, `server/src/modules/ingredients/domain/allergen-matcher.js`)

**Menu items.**
- Name, service date (school-local `YYYY-MM-DD`), meal, ingredients, declared allergens, notes and the latest decision.
- Soft delete; audited.

**Labels.**
- Source is `photo`, `pasted` or `manual`.
- Photos use the existing signed-URL upload with the new `cafeteria_label` purpose:
  - PNG or JPEG only, up to 5 MB;
  - no student link;
  - readable by `cafeteria.review` holders;
  - the file signature is checked on completion.
- Typed (`manual`) labels never call AI.

**Ingredient reviews.**

| Field | Meaning |
| --- | --- |
| `aiDraft` | Unreviewed AI output, shown only as a draft. Never used for matching. |
| `aiRun` | Provenance of the AI call |
| `confirmed` | The text a person typed or corrected, the legibility flag, and an acknowledgement that they checked the AI draft (required whenever a draft exists) |

**Deterministic matcher.**
- A synonym dictionary covers peanut, tree nuts, milk, egg, wheat, soy, fish, shellfish and sesame. Examples: groundnut and arachis → peanut; casein and whey → milk.
- Each allergen also has "uncertain" terms (for example "natural flavours" or "spices") and exclusions (for example "coconut milk", "buckwheat", "nutmeg").
- Whole-word, case- and hyphen-tolerant matching.
- Match kinds:
  - "contains" and "may contain / shared equipment" statements;
  - declared allergens on the menu item;
  - listed ingredients;
  - synonyms;
  - uncertain terms.
- It runs only against **verified**, non-deleted records of students who are not withdrawn.
- AI suggestions can only **add** an `uncertain` match (source `ai`). They never remove a dictionary match.

**Decisions.** Exactly five outcomes:

| Outcome | Label |
| --- | --- |
| `no_allergen_identified` | "No listed allergen found in the reviewed information" |
| `potential_allergen` | Potential allergen |
| `further_verification` | Further verification needed |
| `unable_to_determine` | Unable to determine |
| `escalated_to_nurse` | Escalated to the nurse |

- **Deliberate deviation:** the brief's "safe per reviewed information" became `no_allergen_identified`, so the product never says "safe". A test guards all wording.
- `no_allergen_identified` is refused when matches exist (`MATCHES_PRESENT`) or the label was not legible (`LABEL_NOT_READABLE`).
- Each decision gets a per-school, per-year reference (`CAF-2026-000001`) and a snapshot of the confirmed text plus allergen names (no student names).
- **Idempotency key:**
  - same key and same body → returns the original with `replayed: true`;
  - same key with a different body → `409 IDEMPOTENCY_MISMATCH`;
  - a concurrent duplicate is caught by the unique index.
- **Immutable.** Save, update, replace and delete hooks allow only the `escalation.*` fields to change. Anything else returns `409 DECISION_LOCKED`.
- The review, decision, menu item and audit entry are written in one transaction.

**Nurse escalation.**
- Escalating emails holders of `escalation.resolve`, using generic wording with no allergen or student names.
- Nurses see a queue (open and acknowledged, oldest first). They can acknowledge, then resolve with required notes.
- The original decision never changes.

**Cafeteria projection.**
- The roster and matches expose only:
  - student id;
  - display name (first or preferred name plus last initial);
  - classroom name;
  - allergen name, matched term, evidence text, match kind and source.
- Never severity, symptoms, notes, plans, documents, date of birth or student number. A test checks this with a pattern over the whole response.

### Web (`web/src/features/cafeteria/`)

| Screen | What it does |
| --- | --- |
| **Cafeteria → Menu** | Menu items for a date range (defaults to the next 7 days **in the school's time zone**), an add/edit/remove drawer, the latest decision chip, a "Review label" action per item, and the allergen-only roster |
| **Review a label** | Choose paste, photo or typed. Photo upload uses a signed URL with type and size pre-checks. Tells the user when AI is off. |
| **Label review** | The label as submitted (photo opens through a short-lived link). `AIDraftFrame` is a dashed amber frame marked "AI draft: not reviewed" and "Draft only", showing provider, model, prompt version, time, warnings and possible allergens; when there is no draft it explains why (AI off, discarded, refused, failed). A confirmation form offers an explicit "Copy AI draft into the form" button and requires acknowledging the draft. Then come the matches and a decision form. "No listed allergen found" is disabled with a reason when matches exist or the label was illegible. A client idempotency key is kept for retries of the same choice. Finally the recorded decision with its reference and escalation status. |
| **Label reviews** | History, filterable by status |
| **Care → Cafeteria escalations** (nurses) | Queue and drawer with the confirmed label, the matches and the cafeteria's note; acknowledge and resolve with notes |
| **School settings → AI help** | The school AI toggle |

Navigation is permission-based:
- the Cafeteria section needs `cafeteria.review`;
- escalations need `escalation.resolve`.

### Seed (development only, fictional)

One menu item for today: "Satay noodle bowl (FICTIONAL)" (peanut sauce), not yet reviewed.

## 2. Database changes

| Collection | Notes |
| --- | --- |
| `aiRequests` | Tenant-scoped metadata only. Indexes `{schoolId, createdAt}` and `{schoolId, task, status}`. |
| `menuItems` | Soft delete; `{schoolId, servedOn}` |
| `ingredientLabels` | `{schoolId, createdAt}` |
| `ingredientReviews` | `{schoolId, status, createdAt}`; embeds `aiDraft`, `aiRun`, `confirmed`, `matches[]` |
| `cafeteriaDecisions` | Immutable except `escalation.*`. Unique `{schoolId, reference}` and `{schoolId, idempotencyKey}`; `{schoolId, escalation.status, createdAt}`; `{schoolId, menuItemId, createdAt}`. |
| `counters` | Per-school sequences for references; unique `{schoolId, key}` |
| `fileAssets` | `studentId` is now required **except** for `purpose: 'cafeteria_label'` |

## 3. API changes (`/api/v1`, OpenAPI regenerated: 78 paths, 103 operations)

| Method and path | Permission |
| --- | --- |
| `GET/POST /schools/:id/cafeteria/menu-items`, `GET/PATCH/DELETE …/menu-items/:menuItemId` | `cafeteria.review` |
| `GET /schools/:id/cafeteria/roster` | `cafeteria.review` |
| `POST /schools/:id/cafeteria/labels` (returns `{label, review}`) | `cafeteria.review` |
| `GET /schools/:id/cafeteria/reviews`, `GET …/reviews/:reviewId` | `cafeteria.review` |
| `POST …/reviews/:reviewId/confirm` | `cafeteria.review` |
| `POST …/reviews/:reviewId/decision` (201; `replayed` flag) | `cafeteria.decide` |
| `GET /schools/:id/cafeteria/decisions/:decisionId` | `cafeteria.review` |
| `GET /schools/:id/cafeteria/escalations`, `POST …/escalations/:decisionId/acknowledge`, `POST …/resolve` | `escalation.resolve` |
| `POST /schools/:id/files` with `purpose: 'cafeteria_label'` (no `studentId`) | `cafeteria.review` |

**New error codes:**
- `REVIEW_NOT_CONFIRMED`, `REVIEW_DECIDED`, `MATCHES_PRESENT`, `LABEL_NOT_READABLE`;
- `IDEMPOTENCY_MISMATCH`, `ESCALATION_STATE`, `DECISION_LOCKED`.

**New environment variables** (in `.env.example`):
- `AI_PROVIDER`, `AI_OPENAI_BASE_URL`, `AI_OPENAI_API_KEY`, `AI_OPENAI_MODEL`;
- `AI_TIMEOUT_MS`, `AI_MAX_OUTPUT_BYTES`.

## 4. Test results (all run in this session)

| Check | Result |
| --- | --- |
| `npm run lint` | 0 errors, 0 warnings |
| `npm run format:check` | clean |
| `npm run typecheck` (server + web) | 0 errors |
| Server tests (Vitest, MongoDB 7 memory replica set) | **202 passed** (24 files) |
| Web tests (Vitest + Testing Library) | **65 passed** (8 files) |
| Builds (OpenAPI + Vite) | succeeded |
| Playwright e2e (Chromium, axe on every new screen) | **17 passed** (3 new) |
| `npm audit --omit=dev` | 0 vulnerabilities |

**New server tests:**
- `ai.test.js` (15):
  - schema-valid output, with no text in `AiRequest`;
  - malformed, oversized and off-schema output (including `severity` and `decision` keys);
  - dropping un-asked allergens, refusal, transient retry, timeout;
  - school toggle off, provider `none`, redaction;
  - the OpenAI adapter with a fake `fetch` (request shape, key only in the header, error mapping, refusal);
  - the import boundary.
- `cafeteria.test.js` (15):
  - "safe" wording and five outcomes;
  - menu CRUD and RBAC;
  - roster and match projection has no clinical fields, and is verified-only (the unverified Sesame record is not matched);
  - redaction before the provider, with only verified allergen names sent;
  - draft acknowledgement;
  - AI-only suggestions become `uncertain` and cannot remove a synonym match;
  - malformed AI output continues without a draft;
  - photo upload (PNG accepted, PDF refused, teacher refused, image bytes reach the provider, nurse can open, teacher cannot);
  - confirm-before-decide, `MATCHES_PRESENT`, `LABEL_NOT_READABLE`;
  - idempotent replay and mismatch;
  - immutability at the model level;
  - escalation email without clinical words, queue, acknowledge, resolve, RBAC;
  - the full workflow with AI off;
  - manual labels never call AI.
- `allergen-matcher.test.js` (39): synonym fixtures, false-negative fixtures (e.g. "arachis oil", "semolina/durum", "whey powder", hyphenated forms), exclusions (coconut milk, buckwheat, nutmeg), statements and uncertain terms.

**New web tests (12):**
- the `AIDraftFrame` states;
- the review page (draft acknowledgement, explicit copy, the projection, the disabled "no allergen" option, no "safe" text, the idempotency key reused on retry, the decision form hidden without `cafeteria.decide`);
- the escalation resolve flow;
- the menu and roster, pasted and photo label submission;
- navigation by permission;
- the school-time-zone date helper.

**New e2e** (`web/e2e/cafeteria-flow.spec.js`):
1. Cafeteria staff open today's seeded menu item, paste a label and see the framed AI draft. They copy it, are required to acknowledge it, and confirm. The matcher flags **Ada E.'s verified Peanut** allergy and not her unverified Sesame. "No listed allergen" is disabled and no "safe" text appears. They escalate; a reference is shown, the nurse receives a generic email, and the menu shows "Escalated to nurse".
2. The nurse opens the escalation, acknowledges it, resolves it with notes, and finds it under "Resolved".
3. A label photo uploads; the development provider reports it cannot read photos; the photo link is offered.

**Fixes made while testing:**
- The menu date range used the browser's date, not the school's. It now uses the school's time zone.
- The menu table's first column did not match its accessible row label (axe `label-content-name-mismatch`).
- The e2e axe helper now waits for finite animations, because toasts fading in briefly lowered measured contrast.

## 5. Files

**Shared:**
- `packages/shared/src/constants.js`: cafeteria and AI enums, decision labels, the `cafeteria_label` file purpose.
- `packages/shared/src/schemas/cafeteria.js` (new).
- `schemas/clinical.js`: the file schema allows label photos without a student.

**Server (new):**
- `modules/ai/`: `ai.service.js`, `ai-request.model.js`, `redact.js`, `prompts/ingredient-extraction.js`, `providers/{index,mock,openai}.js`.
- `modules/cafeteria/`: `cafeteria.models.js`, `cafeteria.service.js`, `cafeteria.routes.js`.
- `modules/ingredients/domain/allergen-matcher.js` and its tests.
- `test/ai.test.js`, `test/cafeteria.test.js`.

**Server (changed):**
- `app.js`, `config/env.js`, `middleware/error-handler.js`, `services/mailer.js`;
- `modules/files/{file-asset.model,files.service}.js`;
- `modules/cafeteria/domain/cafeteria-decisions.js` (comment);
- `scripts/seed-dev.js`, `.env.example`, `docs/api/openapi.json`.

**Web (new):** `features/cafeteria/{MenuPage,NewLabelPage,ReviewPage,EscalationsPage,AIDraftFrame,labels,hooks}` and its tests; `e2e/cafeteria-flow.spec.js`.

**Web (changed):** `App.jsx`, `lib/navigation.js`, `lib/school.jsx`, `features/school/SettingsPage.jsx`, `e2e/{global-setup,helpers}.js`.

## 6. Known gaps and honest limitations

1. **Nothing is pushed, and CI has not run on GitHub** (as instructed). Phase 5 has two local commits: the backend checkpoint `cc6b676` and the final commit.
2. **The real AI adapter has never called a live model.** It is tested only against a fake `fetch`. No key is configured in this session, and none was taken from the prototype. Image extraction quality is therefore unmeasured; the mock cannot read photos, so in development staff type the text from the photo.
3. **Adapter choice.** The architecture document listed an Anthropic adapter. This phase ships one real adapter, OpenAI-compatible (the Responses API). Adding a second adapter is one file behind the same interface.
4. **The prototype prompt was ported as instructions and a schema, not word for word.** The new output schema replaces the prototype's free-form fields and removes anything resembling a verdict.
5. **The synonym dictionary is a starting set** for the nine common allergens. It is English-only, has no regional or brand names, and has not been reviewed by a dietitian. Unknown allergens (for example "Kiwi") fall back to the literal word and its plural.
6. **Redaction is name- and number-based.** It cannot catch identifiers that are not in the student list (for example a nickname), and it skips names shorter than 3 letters to protect ingredient words.
7. **There is no rate limit or cost budget per school for AI calls** beyond the general API rate limit. Token usage is recorded but not reported.
8. **Escalation notifications are email only.** In-app notifications are Phase 6.
9. **Not built yet:**
   - recurring menus and bulk import;
   - re-checking past decisions when an allergy is newly verified (decisions are immutable, but nobody is alerted);
   - an AI usage view for administrators;
   - mobile screens (Phase 9).
10. **The S3 driver and antivirus scanning** remain untested and absent, as in Phase 4.

## Roadmap

- [x] Phase 1: Source audit and architecture
- [x] Phase 2: Backend foundation
- [x] Phase 3: Web design system and core app
- [x] Phase 4: Allergies and emergency plans
- [x] **Phase 5: Cafeteria and AI ingredient recognition** (this report)
- [ ] Phase 6: Training, messaging, family portal
- [ ] Phase 7: AI emergency and incident workflows
- [ ] Phase 8: Analytics and operations
- [ ] Phase 9: Flutter mobile app
- [ ] Phase 10: PWA, security, final QA

## Next execution prompt (Phase 6)

> **Phase 6 — Training, messaging, family portal.** Using `docs/phase-1/02-architecture-data-api.md` (TrainingCourse/Module/Assignment/Attempt/Completion, MessageThread, Message, Notification, PlanQuestion/PlanQuestionDraft, PlanTranslation), `04-security-privacy.md` and `05-delivery-plan-and-risks.md` row 6, build on the Phase 5 code and reuse the Phase 5 AI gateway (`runAi`, versioned prompts, Zod output, redaction, `AiRequest`, school toggle).
>
> **Training:**
> - Courses, modules and quizzes, with the correct answers never sent to learners.
> - Assignments by user or role, attempts with server-side scoring, and immutable completions with record numbers and renewal (`expiresAt`).
> - An overdue and renewal job that is idempotent across instances.
> - Seed one fictional course.
>
> **Messaging and notifications:**
> - Family–school and staff threads scoped to a student, with messages (≤4000 chars), read state and unread counts.
> - Server-sent events for live updates.
> - In-app notifications with generic titles (no clinical details), plus email, with per-type preferences. Convert the existing review, plan and escalation emails to notifications.
>
> **Family portal:**
> - A family dashboard (children, approved plan, verified allergies, own requests, messages, notifications).
> - Plan questions: a guardian asks → AI drafts an answer grounded only in the approved plan, with paragraph citations and `notInPlan` → a nurse edits → the nurse releases. Families never see drafts.
> - Plan translations: generate → paragraph-level edit → approve → release. Fidelity checks block approval until each flagged paragraph is edited or overridden with a reason; numbers, medication names, phone numbers and dates must appear unchanged.
> - Everything works with AI off (the nurse writes the answer or translation).
>
> **Web:** training catalogue, learner, quiz and completion screens, an admin assignment and compliance view, a messages inbox, a notification centre, the family dashboard, plan question review, and translation review with fidelity flags.
>
> **Tests:**
> - families never receive drafts (API tests on every guardian route);
> - quiz answers are never exposed;
> - completion immutability;
> - renewal and overdue job idempotency;
> - translation fidelity fixtures;
> - notification redaction;
> - SSE authorisation and tenant isolation;
> - AI-off paths for plan questions and translations;
> - Playwright: a guardian asks a plan question → the nurse edits and releases → the guardian reads the released answer; staff complete a course quiz and see a completion record;
> - axe on new screens.
>
> Seed data stays dev-only and fictional; AI never diagnoses, sets severity or modifies official records. Run lint, format, typecheck, all tests, builds and e2e, and fix every failure. Then report the files, database and API changes, test results, the updated roadmap and the gaps, and give the exact Phase 7 prompt. Keep committing locally; do not push unless told which repository to use.
