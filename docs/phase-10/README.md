# Phase 10: PWA, security hardening and final QA

Phase 10 makes the web app an installable PWA that never stores health data offline, hardens the API (headers, rate limits, uploads, sessions, encryption, two-step sign-in), finishes the mobile carry-overs from Phase 9, and runs the full set of release checks. Everything below was run in this session unless it says otherwise. Nothing is pushed: this phase is one local commit.

Related documents in this folder:

- [Threat model](threat-model.md): the STRIDE review, updated against the code.
- [Backup and restore runbook](backup-restore-runbook.md), with the rehearsal done here.
- [Release checklist](release-checklist.md). It claims no certification.
- [Manual accessibility checklist](accessibility-checklist.md).

## 1. What was built

### PWA (web)

- **Manifest and icons.** `vite-plugin-pwa` generates the manifest (standalone, theme `#0A1628`). The icons (192, 512, maskable 512, Apple touch) are rendered from `favicon.svg` by `web/scripts/make-icons.mjs`.
- **Service worker.** Workbox precaches the app shell only: HTML, JS, CSS, fonts and icons, 107 entries. `/api/` is excluded from the navigation fallback, and there is no runtime caching. API responses also carry `Cache-Control: no-store`.
- **Offline and update.**
  - An offline banner is shown while the device is offline.
  - When a new version is ready, a prompt offers to reload. It warns: "Do not reload while emergency steps are waiting to be sent."
  - The service worker checks for updates every hour.
- **Emergency mode through a short network loss.**
  - Step taps are queued with their tap time and idempotency key, then sent when the network returns.
  - The screen shows how many steps are still unsent, and leaving the page warns while any are waiting.
  - If the plan was never loaded on this screen, a red alert sends staff to the printed plan or the nurse, and to call emergency services if needed.
- **Sign-out.** It clears the query cache and every non-precache cache, then tells other tabs through a `BroadcastChannel`. A Playwright test checks that Cache Storage, IndexedDB and web storage hold no school or health data afterwards.
- **Headers.** `web/security-headers.js` defines the policy, used by the preview server and the nginx image:
  - CSP: `script-src 'self'`, `frame-ancestors 'none'`, storage origin allowed for images and fetches. Zod runs `jitless`, so no `eval` is needed.
  - Plus HSTS (production), `X-Frame-Options`, `nosniff`, Referrer-Policy, COOP and Permissions-Policy.
- **Code splitting.**
  - 52 pages are lazy-loaded; the main chunk fell from 433 KB to 81 KB.
  - Initial JS is 174.5 KB gzip against a 200 KB budget (`npm run budget -w web`).

### Security hardening (server)

- **Route review.**
  - `server/test/route-denial.test.js` calls all 213 operations. It checks:
    - no token → 401;
    - every school route called by another school's admin → 404;
    - every role that lacks a route's permission → 403, more than 300 checks;
    - platform routes called by a school admin → 404.
  - 28 school routes are open to every member by design (§7). They are still checked for sign-in and for cross-school access.
- **Headers.** The API sends `default-src 'none'`, `frame-ancestors 'none'`, HSTS in production, `no-referrer`, CORP and a Permissions-Policy. `/api/v1` responses send `Cache-Control: no-store`. Tests: `security-headers.test.js`.
- **Rate limits.**
  - Per IP: the general limit and the auth limit.
  - Per person: AI at 20 per minute, uploads at 30 per minute, and the two-step sign-in settings routes.
  - Per school: AI at 120 per minute.
  - AI runs that hit the limit are recorded with status `rate_limited`, and the manual path stays available.
- **Lockout review.** Wrong passwords and wrong second-step codes share one counter, and locking an account also ends any open second-step challenge.
- **Uploads.**
  - The server checks that the file's real type matches the declared one, and enforces the size limits.
  - A ClamAV scanner (`clamd` zINSTREAM over TCP) runs after upload. It fails closed: infected files are rejected and deleted (audited), and a scanner error deletes the upload with a 503.
  - Downloads are allowed only for `clean` files, or `skipped` ones where scanning is explicitly optional.
  - Production refuses to start without a scanner unless `FILE_SCAN_OPTIONAL=true`.
  - Download URLs stay short-lived and audited.
  - Label photos are purged after `LABEL_PHOTO_RETENTION_DAYS` (30) by plan maintenance.
- **Sessions.**
  - A password change ends every session, including push tokens, and issues a new session to the current client. Mobile gets the new refresh token in the body; web gets it as a cookie.
  - Revoking a session (web or mobile) deletes that session's push tokens and is audited.
- **Field encryption.**
  - `server/src/utils/field-crypto.js` uses AES-256-GCM with a 16-byte tag and a key id, so `FIELD_ENCRYPTION_KEY_PREVIOUS` supports rotation.
  - It encrypts push device tokens (`DeviceToken.tokenEnc`) and TOTP secrets.
  - Production refuses to start without a 32-byte key.
- **Two-step sign-in (TOTP).** This was planned for Phase 10 in §10.3; its schema was prepared in Phase 2.
  - RFC 6238 with no new dependency (`server/src/utils/totp.js`). It allows one step of clock drift, and each code is accepted once, enforced with a conditional update so two racing requests cannot both pass.
  - With two-step sign-in on, the password step returns only a 5-minute single-use challenge. `POST /auth/mfa/verify` takes a code or a recovery code and only then issues tokens (web cookie or mobile body).
  - Ten single-use recovery codes are created when it is turned on; only their hashes are stored. They can be replaced, and their use is audited.
  - Required for platform administrators when `PLATFORM_MFA_REQUIRED` is on, which is the default in production. Platform administrators cannot turn it off.
  - A school can require it for administrators and nurses with the existing setting `requireMfaForStaff`, now enforced. They can still reach `/me` to set it up.
  - A platform administrator can reset it for someone who lost their device. This needs a written reason, which is audited; it signs the person out everywhere and cannot be used on your own account.
  - Web: a second step on the login page, and a panel on the account page with a QR code (zero-dependency `qrcode-generator`, MIT), the key as text, and the recovery codes. The platform users page gets a reset action.
  - Mobile: a second step on the sign-in screen. Setup happens on the website.
- **Semgrep fixes.**
  - GCM decryption now pins the auth-tag length and refuses short tags.
  - The idempotency-key helper falls back to `crypto.getRandomValues`, never `Math.random`.
- **AI gateway review.** `ai-injection.test.js` (32 tests), for every draft type:
  - the system prompt marks input as untrusted data;
  - attack strings are JSON-escaped;
  - activity insights carry counts only;
  - hijacked `{decision, approved, severity}` outputs fail the schemas;
  - post-validation drops uncited or severity wording and forged paragraph ids.
  - The import guard in `ai.test.js` proves no AI module can import a service, a route or any model other than `AiRequest`. AI therefore cannot write an official record.
- **Audit coverage.** `audit-coverage.test.js` maps every §10.7 event class, plus the new upload-scan and two-step sign-in events, to audit actions in the source. It also checks that the audit model is append-only.
- **Index review.** Every model's indexes were listed against its queries. One was added: `FileAsset {purpose, status, createdAt}`, for the label-photo purge. No other hot query lacked an index.

### Mobile carry-overs

- **CI jobs**:
  - `flutter analyze`, `dart format` and `flutter test`;
  - integration tests against `server/scripts/e2e-api.js`;
  - apk and appbundle builds for both flavours (matrix);
  - an iOS `--no-codesign` build on `macos-latest`;
  - plus Docker builds, Semgrep, a ZAP baseline, the bundle budget, `npm audit --omit=dev` and the licence check.
- **Android builds now run here.** The Android command-line SDK was installed in this session, and all four release builds succeed (§4).
  - The first build found a Phase 9 bug: the flavours use `resValue`, which AGP 9 turns off by default. Fixed with `buildFeatures { resValues = true }`.
- **App-switcher privacy.**
  - A Flutter `PrivacyCover` hides the screen, and removes it from the semantics tree, whenever the app is not in the foreground.
  - iOS also adds a native blur on `UIScene.willDeactivateNotification`, because the system can take its snapshot before Flutter draws.
- **Tap-to-call.** `ContactTile` opens the dialler with a `tel:` URI via `url_launcher`. On a device that cannot call, it copies the number and says so. Android `<queries>` and iOS `LSApplicationQueriesSchemes` declare `tel`.
- **Image previews through signed URLs.** Image attachments on tasks ask for a download URL, then fetch the bytes without the access token. The bytes stay in memory only. A blocked or removed file shows a message, not a broken image.
- **ARB localisation scaffolding.** `l10n.yaml`, `lib/l10n/app_en.arb` and the generated `AppLocalizations`. The app sets the delegates and locales. The sign-in, two-step, call, photo and privacy strings use it.
- **IBM Plex Sans.** Bundled under the SIL Open Font License 1.1: Regular, Medium, SemiBold and Bold, with `OFL.txt`. They were converted losslessly from the `@ibm/plex-sans` 2.0.0 WOFF2 files. The APK contains them (checked with `unzip -l`).

### Infrastructure

- `infra/server.Dockerfile`:
  - Node 22 Alpine, production dependencies only, runs as user `node`;
  - a health check;
  - an optional BuildKit secret for an extra CA.
- `infra/web.Dockerfile`: builds the app, then nginx serves it with the security headers repeated in each location. `/api/` is proxied to `API_UPSTREAM`; `sw.js`, `index.html` and the manifest are `no-cache`; `/assets/` is immutable.
- Both images were rebuilt on the final code. Earlier in the phase they were smoke-tested: the API refuses to start with incomplete production config, `/api/v1/health/ready` answers, and the headers are present.
- `server/scripts/load-test.js` (`npm run load-test -w server`) runs an autocannon load test of the most-used read routes.
- `.semgrepignore` and `.zap/rules.tsv` configure the CI scans.
- Not done: Infrastructure as Code (Terraform or equivalent). See the gaps.

## 2. Database changes

All are additive, except the device-token field rename.

| Model | Change |
| --- | --- |
| `DeviceToken` | `token` → `tokenEnc` (field-encrypted). Old rows are deleted at the next push attempt or by the 90-day TTL, and devices register again. See the [release checklist](release-checklist.md#3-data). |
| `User.mfa` | Adds `recoveryCodeHashes` (hidden), `lastStep` (hidden) and `enabledAt`. `secretEnc` is now used (encrypted). |
| `AuthToken.purpose` | Adds `mfa_login`. |
| `FileAsset` | Status `purged`. New index `{purpose, status, createdAt}`. |
| `AiRequest.status` | Adds `rate_limited` (shared constant). |

## 3. API changes

OpenAPI regenerated: 168 paths and 213 operations, up from 162 and 207.

| Route | Change |
| --- | --- |
| `POST /auth/login` | With two-step sign-in on, returns `{ mfaRequired: true, mfaToken, expiresIn: 300 }` and no tokens. |
| `POST /auth/mfa/verify` | New. Takes `mfaToken` and either `code` or `recoveryCode`; issues tokens like sign-in. Rate limited. |
| `POST /me/mfa/setup` | New. Needs the password; returns the secret and an `otpauth://` URI. |
| `POST /me/mfa/enable` | New. Needs a code; returns 10 recovery codes once. |
| `POST /me/mfa/disable` | New. Needs the password and a code. 403 `MFA_REQUIRED` for platform administrators. |
| `POST /me/mfa/recovery-codes` | New. Needs a code; replaces the recovery codes. |
| `POST /platform/users/:id/mfa-reset` | New. Needs a reason (audited); signs the person out everywhere. |
| `/platform/*` | 403 `MFA_SETUP_REQUIRED` for platform administrators without two-step sign-in, when it is required. |
| `/schools/:schoolId/*` | 403 `MFA_SETUP_REQUIRED` for administrators and nurses when the school requires it. |
| `POST /me/change-password` | Returns a new session, like sign-in. |
| `DELETE /auth/sessions/:sessionId` | Audited (`auth.session_revoked`); deletes that session's push tokens. |
| `POST /schools/:schoolId/files/:fileId/complete` | 422 `FILE_REJECTED` when the scan finds malware; 503 `FILE_SCAN_UNAVAILABLE` when the scanner fails. |
| `POST /schools/:schoolId/files` | Per-person limit: 429 after 30 per minute. |
| All `/api/v1` | `Cache-Control: no-store` and the API security headers. |

New configuration:

- `PLATFORM_MFA_REQUIRED`;
- `AI_RATE_LIMIT_USER_PER_MIN`, `AI_RATE_LIMIT_SCHOOL_PER_MIN`, `RATE_LIMIT_UPLOAD_PER_MIN`;
- `LABEL_PHOTO_RETENTION_DAYS`;
- `FILE_SCAN_PROVIDER`, `FILE_SCAN_OPTIONAL`, `CLAMAV_HOST`, `CLAMAV_PORT`, `CLAMAV_TIMEOUT_MS`;
- `FIELD_ENCRYPTION_KEY`, `FIELD_ENCRYPTION_KEY_PREVIOUS`;
- web build: `STORAGE_PUBLIC_ORIGIN`.

## 4. Test and check results (all run in this session, on the final code)

| Check | Result |
| --- | --- |
| `npm run lint` | Clean, 0 warnings |
| `npm run format:check` | Clean |
| `npm run typecheck` | Clean |
| Server tests (Vitest, in-memory MongoDB) | **360 passed**, 40 files (Phase 9: 272) |
| Web unit tests | **101 passed**, 15 files (Phase 9: 96) |
| Playwright e2e with axe | **39 passed**, 8 files (Phase 9: 34). Adds `pwa-flow.spec.js` (4) and `mfa-flow.spec.js` (1). |
| `npm run build` | Web built; OpenAPI regenerated |
| Bundle budget | Initial JS 174.5 KB gzip (budget 200); CSS 8.5 KB (budget 20) |
| `npm audit` (all dependencies) and `npm audit --omit=dev` | 0 vulnerabilities |
| `npm run licences` | All allowed. npm: 164 MIT, 31 Apache-2.0, 10 ISC, 2 OFL-1.1, others BSD/0BSD/MIT-0. pub: 85 BSD-3-Clause, 10 Apache-2.0, 7 MIT, 5 SDK. |
| `flutter analyze` / `dart format` | No issues / 0 files changed |
| `flutter test` | **48 passed**, 7 skipped (the integration tests, which need `E2E_API_URL`) (Phase 9: 39) |
| Flutter integration tests against `e2e-api.js` | **7 passed** |
| `flutter build apk` and `appbundle`, dev and prod, `--release` | All 4 built: APK 58.7 MB (dev), 59.1 MB (prod, final rebuild); AAB 57.7 MB each. Signed with the debug key; see the release checklist. |
| iOS build | **Not run.** It needs macOS and Xcode; CI has a `macos-latest` job that has not run (nothing is pushed). |
| Docker images | Both built on the final code: API 325 MB, web 100 MB |
| Semgrep (`p/javascript`, `p/nodejsscan`, `p/secrets`) | 221 rules on 447 files. 15 findings: 2 fixed, 13 false positives suppressed inline with reasons. The rerun is clean with `--error`. |
| OWASP ZAP baseline (passive) against the built web app and seeded API | **0 failures, 59 passes, 3 warnings**: a "suspicious comment" in the React vendor bundle; CSP `style-src 'unsafe-inline'` (kept for Radix dialogs, documented); "modern web application" (informational) |
| Load test (autocannon, 20 connections, 10 s per route, one API process, in-memory MongoDB, 4 CPUs) | See below |
| Backup and restore rehearsal | Counts identical after restore (46 collections, 86 documents); sign-in works against the restored database |
| Lighthouse 12.8.2, `/login` (preview build) | See below |

New server test files:

- `route-denial` (5 tests, covering every route);
- `mfa` (13);
- `ai-injection` (32);
- `audit-coverage` (22);
- `security-headers` (3);
- `scanner` (2, against a fake `clamd`);
- `field-crypto` (3).

Existing suites gained tests for rate limits, scanning, retention, session revocation and password-change rotation.

New mobile tests: `device_features_test.dart` (9 tests: tap-to-call, privacy cover, signed image previews, two-step sign-in).

**Load test** (`server/scripts/load-test.js`, signed in as the fictional teacher; 0 non-2xx and 0 errors on every route):

| Route | Requests/s | p50 ms | p97.5 ms | p99 ms |
| --- | ---: | ---: | ---: | ---: |
| GET /me | 897 | 19 | 43 | 50 |
| GET students (page of 25) | 484 | 40 | 58 | 64 |
| GET student | 557 | 34 | 55 | 61 |
| GET student allergies | 569 | 34 | 50 | 56 |
| GET notifications | 614 | 33 | 45 | 52 |

These numbers come from one process on a shared container with a tiny seeded database. They show that nothing is pathologically slow; they are not a capacity figure for production.

**Lighthouse** (`/login`, built app served by `vite preview`):

| Profile | Performance | Accessibility | Best practices | SEO | FCP | LCP | TBT | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Mobile (simulated slow 4G) | 92 | 100 | 96 | 66 | 2.7 s | 2.7 s | 0 ms | 0 |
| Desktop | 100 | 100 | 96 | 66 | 0.6 s | 0.6 s | 0 ms | 0 |

- Best practices loses points for one console error: the expected 401 from the silent session refresh when signed out.
- SEO is 66 because `robots.txt` blocks indexing on purpose (a private app); it was 83 before.
- Only the sign-in page was measured; signed-in pages were not measured with Lighthouse.

## 5. Retention and deletion review (against §10.10)

| Data | Plan | Now | Status |
| --- | --- | --- | --- |
| Ingredient label photos | 30 days | Purged after `LABEL_PHOTO_RETENTION_DAYS` (default 30) by plan maintenance; the decision keeps the text | Done (Phase 10) |
| Notifications | 180 days | TTL index, 180 days | Done |
| Activity events | 400 days, aggregates kept | TTL index (`ACTIVITY_TTL_SECONDS`); aggregates have no TTL | Done |
| Refresh tokens, email and second-step tokens | Short-lived | TTL indexes | Done |
| Push device tokens | Until sign-out | Deleted with their session; 90-day idle TTL | Done |
| Messages | Academic year + 1 year | Kept indefinitely | **Gap** |
| Cafeteria decisions, incidents, plan versions | Enrolment + district policy | Kept indefinitely (correct as a default; no policy job) | **Gap**: no per-school policy job |
| Audit logs | 7 years | Kept indefinitely; append-only in the model | **Gap**: no 7-year job; the DB-role restriction is a deployment step |
| Withdrawn student | Archive, then purge with two-person approval | Archive exists; no purge job | **Gap** |
| Contract end | Export and verified deletion | Not built | **Gap** |

## 6. Files

**New:**

- Server:
  - `server/src/utils/{field-crypto,totp}.js`
  - `server/src/modules/auth/mfa.service.js`
  - `server/src/modules/files/scanner.js`
  - `server/scripts/load-test.js`
  - `server/test/{route-denial,mfa,ai-injection,audit-coverage,security-headers,scanner,field-crypto}.test.js`
- Web:
  - `web/security-headers.js`
  - `web/scripts/{make-icons,nginx-conf,bundle-budget}.mjs`
  - `web/public/icons/*`, `web/public/robots.txt`
  - `web/src/components/AppStatus.jsx` (and its test)
  - `web/src/lib/{online,session-sync,zod-config}.js` (and a test)
  - `web/src/features/account/TwoStepPanel.jsx`
  - `web/e2e/{pwa-flow,mfa-flow}.spec.js`
- Mobile:
  - `mobile/lib/core/widgets/{privacy_cover,phone_link,signed_image}.dart`
  - `mobile/lib/l10n/*`, `mobile/l10n.yaml`
  - `mobile/assets/fonts/*` (4 TTF files plus `OFL.txt`)
  - `mobile/test/widgets/device_features_test.dart`
- Repository:
  - `scripts/licence-check.mjs`
  - `infra/{server,web}.Dockerfile`, `.dockerignore`
  - `.semgrepignore`, `.zap/rules.tsv`
  - `docs/phase-10/*`

**Modified (main ones):**

- Server, app and config: `server/src/app.js`, `server/src/config/env.js`, `server/src/http/route.js`
- Server middleware: `server/src/middleware/{platform,tenant,rate-limit,request-id}.js`
- Server auth: `server/src/modules/auth/{auth.service,auth.routes,auth-token.model}.js`
- Server users: `server/src/modules/users/{me.routes,user.model}.js`
- Server files: `server/src/modules/files/*`
- Server devices: `server/src/modules/devices/*`
- Server AI: `server/src/modules/ai/ai.service.js`
- Server platform: `server/src/modules/platform/{platform.routes,platform.service}.js`
- Server plans: `server/src/modules/emergency-plans/plans.service.js`
- Shared: `packages/shared/src/{constants,schemas/auth}.js`
- Web: `web/vite.config.js`, `web/src/App.jsx`, `web/src/lib/auth.jsx`, `web/src/features/auth/LoginPage.jsx`, `web/src/features/account/AccountPage.jsx`, `web/src/features/platform/PlatformPages.jsx`, `web/src/features/incidents/EmergencyPage.jsx`
- Mobile:
  - `mobile/pubspec.yaml`, `mobile/lib/app.dart`
  - `mobile/lib/core/networking/{api_client,api_error}.dart`
  - `mobile/lib/core/authentication/session_controller.dart`
  - `mobile/lib/features/{auth,emergency,students,tasks}/presentation/*`
  - `mobile/android/app/{build.gradle.kts,src/main/AndroidManifest.xml}`
  - `mobile/ios/Runner/{AppDelegate.swift,Info.plist}`
- Repository: `.github/workflows/ci.yml`, `eslint.config.js`, root `package.json`, `README.md`, `mobile/README.md`, `docs/api/openapi.json`

## 7. School routes open to every member (by design)

These 28 routes need no permission beyond membership. Each is still checked for sign-in and cross-school access, and the service applies its own object checks (for example guardian links, thread participants, or a notification's owner):

- **School and structure:** `GET` school, departments, classrooms and groups.
- **Family routes:**
  - `GET` a student;
  - change requests: create and withdraw;
  - plan translations, overview and incidents.

  The guardian-link check happens in the service: other roles get 404.
- **Files:** create, complete, metadata, download URL. Each is checked against the file's owner, student and purpose.
- **Notifications and preferences:** the caller's own notifications only.
- **Events, threads and messages:** the event stream carries only the caller's own events; threads check that the caller takes part.
- **Training completion record:** the service checks that the caller may see that record.

## 8. Known gaps and honest limitations

1. **iOS has not been built.** There is no macOS here. The Swift blur code and `Info.plist` change are uncompiled; the CI job exists but has not run.
2. **CI has never run on GitHub.** Nothing was pushed, as instructed. The new jobs (mobile, Android, iOS, Docker, Semgrep, ZAP) were each run locally where possible, but not as GitHub Actions.
3. **Android release signing.** CI and local release builds use the debug key. Store signing is a release-machine step.
4. **No Infrastructure as Code.** There are Dockerfiles and an nginx template, but no Terraform, Kubernetes or cloud configuration.
5. **Rate limits and AI limits are per process** (in-memory). Running several API instances needs a shared store (Redis) so the limits hold across instances.
6. **C3 free text is not field-encrypted.** Only credentials are: push tokens, TOTP secrets, and hashed tokens and codes. Clinical fields rely on database and disk encryption at rest.
7. **Uploaded images are not re-encoded**, so EXIF and GPS metadata are kept, as planned in §10.4. Downloads are `attachment` with `nosniff`.
8. **The CSP keeps `style-src 'unsafe-inline'`** because Radix dialogs inject inline styles. Scripts remain strict.
9. **Two-step sign-in limits:**
   - There is no WebAuthn or passkeys.
   - Mobile users cannot set it up in the app (they use the website).
   - The identity check before a support reset is a procedure, not software.
10. **Retention jobs** for messages, audit logs (7 years), withdrawn students and contract-end export and deletion are not built (§5).
11. **No forced minimum client version.** The update prompt is optional; the API cannot yet require a minimum web or app version (§10.8).
12. **The load test and Lighthouse measured little:**
    - the load test ran on one process, a tiny database and four shared CPUs;
    - Lighthouse measured only the sign-in page.

    Neither gives production capacity numbers.
13. **The backup rehearsal** covered `mongodump` and `mongorestore` on a small fictional data set. Point-in-time restore, object storage and RTO timing were not exercised.
14. **ZAP ran a passive baseline only.** No authenticated or active scan was run, and nothing was tested against a staging deployment.
15. **The accessibility checklist was written, not run.** Only the automated checks (axe in every e2e flow, Lighthouse, Flutter guideline tests) ran here; no screen-reader session was done.
16. **Mobile localisation is scaffolding**: English only, and most screens still use inline strings.
17. **Push delivery to real devices has not been tested** (it needs Firebase projects and devices).
18. **No compliance claim of any kind.** See the release checklist.

## Final roadmap

- [x] Phase 1: Source audit and architecture
- [x] Phase 2: Backend foundation
- [x] Phase 3: Web design system and core app
- [x] Phase 4: Allergies and emergency plans
- [x] Phase 5: Cafeteria and AI ingredient recognition
- [x] Phase 6: Training, messaging, family portal
- [x] Phase 7: Emergency mode, incidents and drills
- [x] Phase 8: Analytics and operations, emergency guides, role briefings and the staff plan assistant
- [x] Phase 9: Flutter mobile app and push notifications
- [x] **Phase 10: PWA, security hardening and final QA** (this report; iOS build and GitHub CI not run, see gaps 1–2)

All planned phases are done. The gaps above are the remaining work before a pilot with a real school.

## Suggested next prompt

> Prepare Allergy School for a pilot. Read `docs/phase-10/README.md` (gaps), `threat-model.md` and `release-checklist.md`. Push to a private repository only when I say so, then make CI green on GitHub, including the iOS job on macOS. Add a Redis store for rate limits, re-encode uploaded images to strip metadata, a minimum-client-version check, and the retention jobs (messages, audit logs, withdrawn students) with two-person approval for purges. Write Terraform (or the platform's equivalent) for a staging environment with managed MongoDB, private object storage, ClamAV and secrets. Run an authenticated ZAP scan and the manual accessibility checklist against staging, and time a point-in-time restore. Make no compliance claims. Commit locally after each step and report honestly what was and was not verified.
