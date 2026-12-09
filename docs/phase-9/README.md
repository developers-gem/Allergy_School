# Phase 9: Flutter mobile app

This phase adds two things:

- **`mobile/`**: a Flutter app for iOS and Android that uses the existing `/api/v1`. It covers every role:
  - sign-in, school switching, sessions and sign-out;
  - students and approved plans, read-only;
  - emergency mode from a student, and the quick near-miss report;
  - cafeteria label scans, with an AI draft that a person confirms;
  - training;
  - notifications and messages;
  - tasks, including camera attachments;
  - emergency guides and briefings with acknowledgement;
  - the staff plan assistant;
  - the guardian portal: children, plans, plan questions, incident notices and messages.
- **Push notifications on the server**: a `DeviceToken` model, routes to register and unregister a device, a push channel (FCM HTTP v1, with APNs through FCM) on the existing notification types, and a route that loads one notification so a push can deep-link safely.

The app holds **no business logic**. Allergen matching, quiz scoring, small-count suppression, the task state machine, permissions and validation all stay on the server. The app shows the server's `can` flags and decisions and its error messages:

- task moves come from `can.nextStatuses`;
- a cafeteria decision is refused with `MATCHES_PRESENT`;
- `acknowledgedAiDraft` is required when there is an AI draft;
- the plan assistant is refused with `INCIDENT_ACTIVE`;
- `can.acknowledge` and `can.submit` decide which buttons show.

AI output is always shown inside an indigo "AI draft, not reviewed" frame. A person confirms every ingredient list. AI never decides, diagnoses or sets severity.

All data in the seed and the tests is fictional. No compliance certification is claimed.

## 1. What was built

### Server: push (`server/src/modules/devices/`)

- **`DeviceToken`** (user-level, not tenant data) stores:
  - `userId` and `sessionId`: the refresh-token family the device signed in with;
  - `platform`: ios or android;
  - `token`;
  - `tokenHash`: SHA-256, with a unique index;
  - `lastSeenAt`: with a 90-day TTL index.
- **`POST /me/devices`** registers or moves a token to the caller's session. The first registration, and any move to another user, is audited (`device.registered`, platform only). **`POST /me/devices/unregister`** removes it. The app calls this before signing out.
- **`pushNotifications`** runs after in-app notifications are created (`notifications.service.js`):
  - It sends only to devices whose refresh-token family is still live.
  - It deletes devices from ended sessions, and tokens the provider rejects.
  - It never throws, so a push failure cannot break the action that caused it.
- **The payload is data-only:** `{type, notificationId, schoolId}`, with a fixed, generic title and body ("You have a new item in Allergy School."). It never carries names, student details or clinical text.
- **`GET /schools/:sid/notifications/:nid`** returns the notification only to its recipient and the school member it was sent to. Any other caller gets a 404. The app calls this before following a push.
- **Configuration (`env.js`):**
  - `PUSH_PROVIDER` is `none` (the default), `log` or `fcm`.
  - `fcm` requires `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL` and `FCM_PRIVATE_KEY`.
  - Production refuses `log`.
  - The FCM transport signs a service-account JWT and exchanges it for an access token. It has not been run against Google (see gaps).
- **`server/scripts/e2e-api.js`** starts a throwaway, seeded, in-memory API on port 4100, with the mock AI and log push. The mobile integration tests run against it.

### Mobile foundations (`mobile/lib/core/`)

**Configuration**

- `AppEnv` reads dart-defines from `config/dev.json` or `config/prod.json`: the flavour, the API base URL and the push switch. Prod requires https.
- There are Android product flavours `dev` (`.dev` id suffix) and `prod`.
- No secrets are in the repository or the binary.

**API client (`ApiClient`, dio)**

- Mobile clients send `X-Client: android|ios`, so the refresh token comes back in the response body. The access token stays in memory only. The refresh token goes to `flutter_secure_storage` (Keystore, or the Keychain set to `first_unlock_this_device`).
- Refresh is single-flight: concurrent 401s share one refresh. It also refreshes ahead of time, 30 seconds before the token expires.
- After a 401, the client refreshes once and retries. A second 401, or `SESSION_REVOKED` (the server detected a reused refresh token), clears the stored token and emits `sessionEnded`. The app then returns to sign-in with a notice.
- A network or 5xx failure during refresh keeps the stored token, so a flaky network does not sign the user out.
- Signed upload URLs get a separate client that never sends the Authorization header.

**Errors**

- The error envelope maps to `ApiFailure`. Its `FailureKind` is one of network, sessionEnded, forbidden, notFound, validation, conflict, rateLimited or server. It keeps the code, the message, the request id and any field errors.
- Error screens show the reference id. They show no retry for forbidden or not-found.

**State**

- Riverpod 3. Automatic retry is off, so error states show instead of retrying silently.
- `SessionController` is a sealed state machine: restoring, unreachable (offline at start, with a retry, and the session kept), signed out (with a notice), and signed in.

**Routing (go_router)**

- Paths mirror the web app's `/s/:schoolId/...`.
- `redirectFor` is a pure function and has tests. It sends signed-out users to sign-in, keeps users with several schools at the school picker, and refuses a school you are not a member of.
- Tabs come from `layoutFor(membership)`, based on permissions:

  | Role      | Tabs                                     |
  | --------- | ---------------------------------------- |
  | Admin     | Home, Students, Tasks, Inbox, More       |
  | Nurse     | Today, Students, Tasks, Inbox, More      |
  | Teacher   | Today, Students, Training, Inbox, Report |
  | Cafeteria | Today, Scan, Menu, History, More         |
  | Guardian  | Home, Children, Messages, Questions, Profile |

- Deep links use `allergyschool://app/s/...` (Android intent filter, iOS URL type).
- A push opens `/open/:sid/:nid`. That screen loads the notification (the server checks access) and then replaces itself with the notification's link.

**Theme and accessibility**

- Design tokens come from `docs/phase-1/03-design-and-mobile.md`: navy, teal, amber and red, with indigo only for AI drafts. This is not the prototype's design.
- Every touch target is at least 48 dp. Text follows the system text size.
- Status, AI frames and the progress indicator carry screen-reader labels. The emergency "step recorded" message is announced from an inline live region, which no snackbar can cover.
- Small grey text uses `textMuted` because `textSubtle` failed the contrast check.

**Platform hardening**

- Android: `FLAG_SECURE`, `allowBackup=false`, and a network-security config that allows cleartext only to the emulator host in debug builds.
- iOS: camera and photo-library usage strings.

### Feature screens (`mobile/lib/features/`)

| Area                | What it does                                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| auth                | Sign-in, the school picker, the start-up and offline screens, the More screen with school switching and the active sessions list (revoke a session), and sign-out (unregisters push first) |
| home                | Staff Today counts from the server, the emergency button; a guardian home with children and notices                                                                                               |
| students            | Search; a student's allergies (verified state from the server), the approved plan (read-only) and contacts                                                                                         |
| emergency           | Start from a student; a one-tap checklist of the approved plan's steps sent with the tap time and an idempotency key; polling every 15 s; end the emergency; a quick near-miss report               |
| cafeteria           | Camera or gallery capture → signed upload → label → AI draft shown as unreviewed → a person confirms the ingredients → the server's decision with matches; menu; review history                   |
| training            | Assigned courses, quiz attempts and the result the server scored                                                                                                                                   |
| inbox               | Notifications (mark read, open the link), message threads, new guardian threads, replies                                                                                                            |
| tasks               | My tasks, status moves from `can.nextStatuses` with a required note where the server asks for one, comments, camera attachments, history                                                         |
| guidance            | Emergency guides and role briefings: read with citations, acknowledge when `can.acknowledge`; the plan assistant with citations, an unreviewed label, a refusal during an active incident that links to emergency mode, and submitting to the nurse |
| family              | Children, approved plans, incident notices, plan questions                                                                                                                                         |

## 2. Database changes

- New collection **`devicetokens`** with fields `userId`, `sessionId`, `platform`, `token`, `tokenHash` and `lastSeenAt`.
  - Indexes: unique `tokenHash`; `userId`; `sessionId`; and a TTL on `lastSeenAt` that expires tokens after 90 days.
  - It is not tenant-scoped. A device belongs to a user. Pushes are sent per notification, and each notification is scoped to a school.
- No changes to existing collections. No migration is needed.

## 3. API changes (`/api/v1`; OpenAPI regenerated: 162 paths, 207 operations, up from 159 and 204)

| Method and path                                   | Access                 | Purpose                                                              |
| ------------------------------------------------- | ---------------------- | -------------------------------------------------------------------- |
| `POST /me/devices`                                | signed-in user         | Register this install's push token for the current session (204)     |
| `POST /me/devices/unregister`                     | signed-in user         | Remove a push token (204)                                            |
| `GET /schools/:schoolId/notifications/:id`        | the recipient only     | Read one notification. The app uses it to check access before following a push link |

New shared schemas: `deviceRegisterSchema` and `deviceUnregisterSchema` (strict; token length 20–4096; platform `ios` or `android`).

## 4. Test results (all run in this session)

| Check                                                                  | Result                                                                                         |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm run lint`                                                         | clean                                                                                          |
| `npm run format:check`                                                 | clean                                                                                          |
| `npm run typecheck`                                                    | clean                                                                                          |
| Server tests                                                           | **272 passed** in 33 files (9 new)                                                             |
| Web tests                                                              | **96 passed**                                                                                  |
| Playwright e2e with axe                                                | **34 passed**                                                                                  |
| `npm run build`                                                        | OK: 162 paths, 207 operations                                                                  |
| `npm audit --omit=dev`                                                 | 0 vulnerabilities                                                                              |
| `flutter analyze`                                                      | no issues                                                                                      |
| `dart format --set-exit-if-changed .`                                  | clean                                                                                          |
| `flutter test`                                                         | **39 passed**, 7 skipped (the integration tests, which need `E2E_API_URL`)                     |
| `flutter test test/integration` against `server/scripts/e2e-api.js`    | **7 passed** (6 at API level and 1 driving the real app's screens)                             |
| `flutter build apk` / `appbundle`                                      | **Not run: blocked.** There is no Android SDK in this environment (its licences could not be accepted) |
| iOS build                                                              | **Not run.** It needs macOS and Xcode                                                          |

**New server tests:**

- `devices-push.test.js`:
  - registering a device pushes generic, id-only data for each notification;
  - nothing more than needed is stored or returned, and sign-in is required;
  - pushes stop after sign-out and after unregistering, and tokens the provider rejects are dropped;
  - a token moves to whoever registers it last (a shared device);
  - a member cannot read another member's notification.
- `env-push.test.js`:
  - push is off by default;
  - production refuses `log`;
  - `fcm` requires its keys;
  - production with push off is allowed.

**Mobile tests:**

- **`test/core/api_client_test.dart` (12):**
  - the login body and `X-Client`;
  - the access token stays in memory and the refresh token in the store;
  - a 401 triggers a refresh and a retry;
  - concurrent 401s share one refresh;
  - a proactive refresh happens near expiry;
  - a second 401 ends the session;
  - `SESSION_REVOKED` (reuse) ends the session and clears the store;
  - a network failure during refresh keeps the token;
  - the envelope maps to typed failures with field errors;
  - signed uploads carry no Authorization header;
  - logout.
- **`test/core/routing_test.dart` (12):**
  - redirects for each session state;
  - the school picker;
  - another school is refused;
  - tabs per role and permission;
  - push payload validation (24-hex ids only);
  - link mapping.
- **`test/widgets/app_flows_test.dart` (10):**
  - sign-in, role tabs and sign-out;
  - a session ended on the server returns to sign-in with a notice;
  - offline at start offers a retry;
  - a deep link to another school is refused;
  - loading, then empty;
  - an error, then a retry that recovers;
  - forbidden shows no retry;
  - plan → emergency step;
  - a task moves from blocked (with its required note) to completed;
  - a cafeteria review keeps the AI draft framed and only the person confirms.
- **`test/widgets/golden_and_a11y_test.dart` (5):**
  - goldens for the building blocks, the states and the sign-in screen;
  - Flutter's tap-target, labelled-tap-target and text-contrast guidelines on sign-in, staff home and the emergency entry;
  - `AsyncView` shows the empty state.
- **`test/integration/seeded_api_test.dart` (6):**
  - emergency mode, including the assistant's refusal during it;
  - a cafeteria scan with the mock AI through to the server decision;
  - an admin creates a task, and the teacher moves it from blocked to completed;
  - a briefing is approved, sent and acknowledged, and notification ownership is checked;
  - session expiry, a proactive refresh, then refresh-token reuse ends the session;
  - a push device is registered and removed.
- **`test/integration/ui_against_api_test.dart` (1):** the real app, against the real seeded API: sign in → student plan → emergency mode → record "family contacted" → end.

## 5. Files

**Server and repository (modified):**

- `server/src/app.js`
- `server/src/config/env.js`
- `server/src/modules/notifications/notifications.routes.js`
- `server/src/modules/notifications/notifications.service.js`
- `packages/shared/src/schemas/auth.js`
- `web/e2e/global-setup.js` (`PUSH_PROVIDER=log`)
- `eslint.config.js` and `.prettierignore` (ignore `mobile/`, whose Dart code is checked by `flutter analyze` and `dart format`)
- `docs/api/openapi.json`
- `README.md`

**Server (new):**

- `server/src/modules/devices/device-token.model.js`
- `server/src/modules/devices/push.service.js`
- `server/src/modules/devices/devices.routes.js`
- `server/scripts/e2e-api.js`
- `server/test/devices-push.test.js`
- `server/test/env-push.test.js`

**Mobile (all new):**

- **Configuration:**
  - `pubspec.yaml`, `analysis_options.yaml`, `dart_test.yaml`
  - `config/dev.json`, `config/prod.json`
  - `README.md`
- **Android:**
  - `android/app/build.gradle.kts` (flavours)
  - `AndroidManifest.xml` and `res/xml/network_security_config.xml`
  - `MainActivity.kt` (`FLAG_SECURE`)
- **iOS:** `ios/Runner/Info.plist` (usage strings, URL scheme)
- **`lib/`:**
  - `main.dart`, `app.dart`
  - `core/config/env.dart`
  - `core/networking/`: `api_client.dart`, `api_error.dart`, `paged.dart`, `queries.dart`, `uploads.dart`
  - `core/authentication/`: `models.dart`, `token_store.dart`, `session_controller.dart`
  - `core/providers.dart`
  - `core/notifications/push_service.dart`
  - `core/routing/`: `router.dart`, `shell.dart`, `tabs.dart`, `links.dart`, `school_scope.dart`
  - `core/theme/`: `tokens.dart`, `theme.dart`
  - `core/widgets/`: `states.dart`, `blocks.dart`
  - `core/l10n/`: `format.dart`, `labels.dart`
  - `core/security/ids.dart`
  - `features/auth/presentation/`: `login_screen.dart`, `school_picker_screen.dart`, `startup_screens.dart`, `more_screen.dart`
  - `features/home/`: `data/home_repository.dart`, `presentation/home_screen.dart`
  - `features/students/presentation/student_screens.dart`
  - `features/emergency/`: `data/emergency_repository.dart`, and in `presentation/`: `emergency_screen.dart`, `quick_report_screen.dart`, `student_search.dart`
  - `features/cafeteria/`: `data/cafeteria_repository.dart`, and in `presentation/`: `cafeteria_screens.dart`, `review_screen.dart`
  - `features/training/presentation/training_screens.dart`
  - `features/inbox/presentation/inbox_screens.dart`
  - `features/tasks/`: `data/tasks_repository.dart`, `presentation/task_screens.dart`
  - `features/guidance/presentation/`: `guidance_screens.dart`, `plan_assistant_screens.dart`
  - `features/family/presentation/family_screens.dart`
- **`test/`:**
  - `support/`: `fake_api.dart`, `harness.dart`
  - `core/`: `api_client_test.dart`, `routing_test.dart`
  - `widgets/`: `app_flows_test.dart`, `golden_and_a11y_test.dart`
  - `widgets/goldens/`: `blocks.png`, `states.png`, `login.png`
  - `integration/`: `seeded_api_test.dart`, `ui_against_api_test.dart`

## 6. Known gaps and honest limitations

1. **No Android or iOS binary was built.**
   - This environment has no Android SDK. The SDK licences could not be accepted, so `flutter build apk` and `flutter build appbundle` stop with "No Android SDK found".
   - iOS needs macOS.
   - The Gradle flavours, the manifest and the Kotlin change are written but not compiled.
   - Phase 10 must run both builds in CI: a Linux runner with the Android SDK, and a macOS runner for iOS.
2. **No on-device integration test.**
   - The flows were tested two ways: at API level against the real seeded API, and with the real app's widgets driving that API in the Flutter test runner.
   - The camera and image-picker path was not exercised. The cafeteria tests start from an uploaded image, and no real camera, emulator or device was used.
3. **FCM was never called for real.**
   - The FCM transport (service-account JWT, HTTP v1) is written but not tested. The tests swap in a recording transport, and the real one has never reached Google.
   - APNs relies on FCM forwarding, which needs the APNs key uploaded to the Firebase project.
   - The client's Firebase options are dart-defines that are not set, and push is off by default.
4. **Device tokens are stored in plaintext**, next to their hash, because the provider needs the raw token. They are not encrypted at the field level.
5. **Goldens use Flutter's test font and Linux rendering.** They can differ on macOS. IBM Plex is not bundled, so the app uses the platform font.
6. **English only.** Strings are centralised in `Labels` and `Fmt` but not in ARB files or the `intl` translation workflow. Right-to-left layouts are untested.
7. **Nurse layout.** The nurse's fourth tab is Tasks instead of the "Reviews" in the design doc. Nurse approvals stay on the web: plan approval, allergy verification, signing incident reports, and approving guides and briefings. On mobile the nurse can read and acknowledge but not approve.
8. **No `url_launcher`.** Contact phone numbers are selectable text, not tap-to-call.
9. **iOS app-switcher privacy is not done.** No snapshot blur was added. Android's `FLAG_SECURE` is done.
10. **No image previews.** Label photos and task attachments are uploaded, but the app does not preview them.
11. **Custom-scheme deep links only.** Universal links and App Links (https) need a production domain, `apple-app-site-association` and `assetlinks.json`.
12. **Images are not compressed** before upload, beyond the picker's own quality and size limits.
13. **Nothing is pushed, and CI has not run on GitHub** (as instructed). CI does not run the mobile checks yet. Phase 9 is one local commit.

## Roadmap

- [x] Phase 1: Source audit and architecture
- [x] Phase 2: Backend foundation
- [x] Phase 3: Web design system and core app
- [x] Phase 4: Allergies and emergency plans
- [x] Phase 5: Cafeteria and AI ingredient recognition
- [x] Phase 6: Training, messaging, family portal
- [x] Phase 7: Emergency mode, incidents and drills
- [x] Phase 8: Analytics and operations, emergency guides, role briefings and the staff plan assistant
- [x] **Phase 9: Flutter mobile app and push notifications** (this report; native builds are blocked here, see gap 1)
- [ ] Phase 10: PWA, security, final QA

## Next execution prompt (Phase 10)

> **Phase 10 — PWA, security hardening and final QA.**
>
> **Sources and scope.** Use `docs/phase-1/03-design-and-mobile.md`, `04-security-privacy.md` and `05-delivery-plan-and-risks.md` row 10, and the gaps listed in `docs/phase-2/` through `docs/phase-9/` READMEs. Do not reuse the prototype design. Do not copy any value from the prototype's `.env`.
>
> **PWA (web):**
> - a web app manifest and icons;
> - a service worker (Workbox via the Vite plugin) that precaches the app shell. It must never cache API responses that hold student or health data;
> - an offline page;
> - an update prompt;
> - installability checks.
>
> The emergency checklist keeps working through a short network loss: queue step taps with their tap time and idempotency key, send them when the network returns, and say clearly what is still unsent. The server timestamps and append-only steps stay as they are.
>
> **Security hardening:**
> - Review every route against the permission catalog and tenant scoping; add a test that lists any route without a test that it is denied.
> - Set CSP, HSTS and the other security headers and test them. Review cookie flags.
> - Check rate limits on auth, AI and upload routes, and review the account lockout.
> - Uploads: check that the content matches the declared type, enforce size limits, add a malware-scan hook (interface plus a no-op dev adapter), and confirm signed URLs are short-lived.
> - Rotate the refresh-token family on a password change. List and revoke sessions, including mobile devices; ending a session also removes its push tokens.
> - Encrypt `DeviceToken.token` at rest at the field level with a key from the environment.
> - Run a dependency audit and a licence check for npm and pub.
> - Review the AI gateway: redaction, prompt-injection cases for each draft type, and a test that no AI path writes an official record.
> - Add audit-log coverage tests, and review data retention and deletion. Write a threat-model update in `docs/phase-10/`.
>
> **Mobile carry-overs:**
> - CI jobs: `flutter analyze`, `dart format`, `flutter test`, the integration tests against `server/scripts/e2e-api.js`, `flutter build apk` and `appbundle` for both flavours on a Linux runner with the Android SDK, and an iOS `--no-codesign` build on a macOS runner (if none is available, say so);
> - iOS app-switcher privacy (blur the snapshot);
> - tap-to-call with `url_launcher`;
> - image previews for labels and attachments that load through signed URLs;
> - ARB-based localisation scaffolding;
> - the IBM Plex font bundled under its licence.
>
> **Final QA:**
> - Run the full checks: lint, format, typecheck, all server, web and mobile tests, builds, Playwright e2e with axe, and `npm audit --omit=dev`.
> - Write a manual accessibility pass checklist covering the screen reader, 200% text and keyboard use.
> - Run a performance check on the web build (bundle size budget, Lighthouse PWA and accessibility scores), and record the numbers honestly.
> - Write a release checklist covering environment variables, secrets in a manager, backups, monitoring and incident response. It must not claim any compliance certification.
>
> **Wrap-up.** Seed data stays dev-only and fictional. AI never diagnoses, sets severity or modifies official records. Report the files, database and API changes, test results, the final roadmap and every remaining gap. Commit locally; do not push unless told which repository to use.
