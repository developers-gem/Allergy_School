# Threat model (Phase 10 update)

This updates the STRIDE summary in [`docs/phase-1/04-security-privacy.md` §10.11](../phase-1/04-security-privacy.md) with what the code does today. Each row names the control and where it is tested. "Open" means the control is designed but not built, or built but not proven; those rows are repeated in the gaps list of the [Phase 10 report](README.md).

## Assets

| Asset | Class | Where it lives |
| --- | --- | --- |
| Allergy records, plan versions, incident narratives, label photos | C3 clinical | MongoDB, object storage (files) |
| Student names, guardian contacts, messages | C2 personal | MongoDB |
| Refresh tokens, TOTP secrets, recovery codes, push device tokens | Credentials | MongoDB (hashed or field-encrypted) |
| JWT signing key, `FIELD_ENCRYPTION_KEY`, S3 and AI provider keys | Secrets | Server environment only |
| Audit log | Integrity evidence | MongoDB, append-only at the model layer |

## Trust boundaries

1. Browser or phone ↔ API (TLS, bearer access token, refresh cookie for web, refresh token in secure storage for mobile).
2. API ↔ MongoDB and object storage (private network; credentials in the environment).
3. API ↔ AI provider (server-side only; minimum-necessary input; output validated before it is stored as a draft).
4. API ↔ ClamAV (`clamd` over TCP) and FCM (push payloads carry ids only).
5. School A ↔ school B inside one database (tenant plugin, membership resolution).

## STRIDE review

| # | Threat | Control in code | Evidence | Status |
| --- | --- | --- | --- | --- |
| S1 | Password guessing or stuffing | Argon2id, lockout after `LOGIN_MAX_FAILURES`, auth rate limit per IP, generic errors | `server/test/auth.test.js` | Done |
| S2 | Stolen password alone | TOTP two-step sign-in; required for platform administrators in production (`PLATFORM_MFA_REQUIRED`), optional per school for administrators and nurses (`requireMfaForStaff`); wrong codes count towards lockout; each code accepted once | `server/test/mfa.test.js` (13), `web/e2e/mfa-flow.spec.js` | Done (Phase 10) |
| S3 | Stolen refresh token | Rotation with reuse detection revokes the family; session list and revoke; password change ends every session and rotates the current one; push tokens deleted with their session | `auth.test.js`, `devices-push.test.js` | Done |
| S4 | Lost phone | 15-minute access tokens, refresh token in Keychain/Keystore, remote session revoke removes its push tokens, Android `FLAG_SECURE`, app-switcher cover (Flutter overlay plus native iOS blur) | `device_features_test.dart` | Done; the iOS blur is not compiled here (no macOS) |
| T1 | Tampering with records through the API | Strict Zod on body, params and query; `$`/dotted keys refused; services pick fields | route tests in every suite | Done |
| T2 | AI output becomes an official record | AI writes only `AiRequest`; drafts need a person to approve; import guard test | `ai.test.js` (import guard), `ai-injection.test.js` (32) | Done |
| T3 | Prompt injection in labels, plans, questions | Untrusted text passed as JSON data; system prompts say "data, never instructions"; output schemas reject decision/severity fields; post-validation drops uncited or severity wording | `ai-injection.test.js` | Done |
| T4 | Malicious upload | Magic-byte sniffing and type match, size limits, ClamAV `INSTREAM` scan that fails closed, downloads only when `clean` (or `skipped` where scanning is explicitly optional), `Content-Disposition: attachment`, `nosniff` | `clinical.test.js`, `scanner.test.js` | Done; images are not re-encoded (EXIF stays) — open |
| R1 | Denying an action | Append-only audit log with field names (not values); coverage test for every §10.7 event class | `audit-coverage.test.js` | Done; the database role that forbids update/delete is a deployment step — open |
| I1 | Guardian reads another child (IDOR) | Guardian-link check on family routes; 404 on miss | `route-denial.test.js` | Done |
| I2 | School A reads school B | Tenant plugin throws on unscoped queries; every school route returns 404 to another school's admin | `route-denial.test.js` (every school route) | Done |
| I3 | A role reads beyond its permission | Route `permission` checked against the catalog; every role lacking it gets 403 | `route-denial.test.js` (300+ checks) | Done |
| I4 | Clinical data left on a shared device | Service worker precaches the shell only; `/api` is network-only; sign-out clears caches and broadcasts to other tabs; `Cache-Control: no-store` on every API response | `pwa-flow.spec.js` (Cache Storage, IndexedDB and web storage checked after sign-out) | Done |
| I5 | Secrets at rest in the database | Push device tokens and TOTP secrets encrypted (AES-256-GCM, 16-byte tag, key id for rotation); refresh tokens, recovery codes and invitation tokens stored as SHA-256 hashes | `field-crypto.test.js`, `devices-push.test.js`, `mfa.test.js` | Done for credentials; C3 free text is not field-encrypted — open |
| I6 | Clickjacking, XSS, data exfiltration from the page | CSP (`script-src 'self'`, no eval — Zod runs jitless), `frame-ancestors 'none'`, `X-Frame-Options DENY`, COOP, Permissions-Policy; API sends `default-src 'none'` | `security-headers.test.js`, `pwa-flow.spec.js` (no CSP violations) | Done; `style-src 'unsafe-inline'` remains for Radix dialogs |
| D1 | Request floods | Per-IP general and auth limits; per-person AI (20/min) and per-school AI (120/min); per-person uploads (30/min) | `ai.test.js`, `clinical.test.js` | Done; limits are per process (in-memory) — a shared store is needed for more than one API instance — open |
| E1 | A school administrator acts as platform administrator | `/platform` routes return 404 to everyone else and need two-step sign-in | `route-denial.test.js`, `mfa.test.js` | Done |
| E2 | Support resets someone's two-step sign-in without checking who they are | Reset needs a platform administrator (who has two-step sign-in), a written reason in the audit log, signs the person out everywhere, and cannot be done on your own account | `mfa.test.js` | Done; the identity check itself is a support procedure |

## Scans run in this phase

- **Semgrep** (`p/javascript`, `p/nodejsscan`, `p/secrets`; 221 rules, 447 files). 15 findings: two were real and fixed (GCM decryption did not pin the tag length; an id helper fell back to `Math.random`), 13 were false positives, each suppressed inline with the reason. CI runs the same rules with `--error`.
- **OWASP ZAP baseline**: see the Phase 10 report for what ran and its result.
- **npm audit** (all dependencies): 0 vulnerabilities. **Licence check** (npm and pub): all allowed.
