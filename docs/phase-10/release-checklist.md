# Release checklist

For a release of the web app, API and mobile apps. Tick each item in the release ticket. This checklist does not certify the software against any law or standard: Allergy School makes **no claim** of compliance with HIPAA, FERPA, GDPR, COPPA, SOC 2, ISO 27001, WCAG conformance or any other regulation or certification. Schools and their counsel decide what their own obligations need.

## 1. Code and checks

- [ ] CI is green on the release commit: lint, format, typecheck, server and web tests, build, bundle budget, `npm audit --omit=dev`, e2e with axe, Semgrep, ZAP baseline, Docker builds, Flutter analyze/format/test, mobile integration tests, Android builds (both flavours), iOS build without signing.
- [ ] `npm run licences` passes (npm and pub).
- [ ] OpenAPI regenerated (`npm run build`) and `docs/api/openapi.json` committed.
- [ ] No new `nosemgrep`, `eslint-disable` or skipped test without a written reason in the same line.
- [ ] Release notes list database changes and any data migration (see §3).

## 2. Configuration (production)

The API refuses to start in production without most of these; check the rest by hand.

- [ ] `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` from the secrets manager; never reused from another environment.
- [ ] `FIELD_ENCRYPTION_KEY`: 32 random bytes, base64, stored in the secrets manager **and** in the separate break-glass store used for restores. During a key rotation, the old key goes in `FIELD_ENCRYPTION_KEY_PREVIOUS` until old values are re-encrypted or have expired.
- [ ] `COOKIE_SECURE=true`, `CORS_ORIGINS` set to the web origin only, `TRUST_PROXY` matches the load balancer.
- [ ] `PLATFORM_MFA_REQUIRED` left at its production default (on). Every platform administrator has two-step sign-in on before the release.
- [ ] `FILE_SCAN_PROVIDER=clamav` with a reachable `clamd` and current signatures. `FILE_SCAN_OPTIONAL=true` only with a written risk acceptance.
- [ ] `STORAGE_DRIVER=s3`; bucket private, versioned, encrypted, CORS limited to the web origin; `STORAGE_PUBLIC_ORIGIN` set at web build time so the CSP allows it.
- [ ] `AI_PROVIDER` is `openai` (with a data-processing agreement, no training on inputs) or `none`. Never `mock`.
- [ ] `PUSH_PROVIDER` is `fcm` or `none`. Never `log`.
- [ ] `MAIL_TRANSPORT=smtp` with SPF, DKIM and DMARC aligned.
- [ ] Rate limits reviewed for expected traffic. Limits are per API process; with more than one instance, the effective limit multiplies until a shared store is added.
- [ ] API docs off in production (`ENABLE_API_DOCS` unset).

## 3. Data

- [ ] Backup taken and its restore tested within the last quarter ([runbook](backup-restore-runbook.md)).
- [ ] **This release only:** push device tokens are now stored encrypted in a new field (`tokenEnc`). Rows written before this release have no `tokenEnc`: the first push to that person cannot decrypt them, so they are deleted then (any left over expire with the 90-day TTL). Each device registers again at its next sign-in or app start. Optionally delete old rows first: `db.devicetokens.deleteMany({ tokenEnc: { $exists: false } })`.
- [ ] Indexes built (the API creates them at start; on a large collection build them ahead of the release).
- [ ] The database user for the API cannot update or delete `auditlogs` (a role with `insert` and `find` only on that collection).

## 4. Web

- [ ] Security headers present at the edge (nginx template in the web image, or the CDN): CSP, HSTS, `X-Frame-Options`, `nosniff`, Referrer-Policy, Permissions-Policy, COOP.
- [ ] `sw.js`, `index.html` and the manifest served with `no-cache`; `/assets/` immutable.
- [ ] After the release, an open tab shows the update prompt and reloads to the new version.
- [ ] The manual accessibility checklist ([accessibility-checklist.md](accessibility-checklist.md)) was run on the changed screens.

## 5. Mobile

- [ ] Version and build number bumped in `pubspec.yaml`.
- [ ] Android: signed with the upload key on the release machine (CI builds use the debug key). Play Console data-safety form reviewed against what the app collects.
- [ ] iOS: built and signed on macOS with Xcode. App Store privacy answers reviewed. The app-switcher blur checked on a device.
- [ ] Firebase configuration for the production flavour in place; a push received on a real device opens the right screen.
- [ ] Tap-to-call checked on a real phone (dialler opens with the number) and on a tablet (the number is copied).

## 6. After release

- [ ] Smoke test: sign in (with two-step sign-in), open a student plan, start and end emergency mode on a test student in a test school, upload a photo, download it.
- [ ] Error rate, latency and rate-limit (429) counts watched for the first hour.
- [ ] Roll-back plan: previous images tagged and ready; database changes in this release are additive.
