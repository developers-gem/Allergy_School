# Allergy School — Phase 1, Part C: UI/UX Design Specification and Flutter Architecture

---

## 8. New UI/UX design specification

### 8.1 Design principles

1. **Clinical clarity over decoration.** Information that can affect a child's safety is never hidden behind hover, colour alone or truncation.
2. **The official record and the AI draft look different.** Approved records sit on solid surfaces. AI drafts always render inside a *draft frame* (§8.6) until a human approves them.
3. **Calm by default, loud only when it matters.** Red is reserved for serious alerts. Most of the interface is navy, white and neutral.
4. **Role-shaped, not role-filtered.** Each role gets its own home and navigation, not one menu with greyed-out items.
5. **Mobile is a separate design**, built for one-handed tasks: scan a label, check a student, acknowledge a briefing, report an incident.

### 8.2 Deliberate differences from the prototype

| Prototype | Allergy School |
|---|---|
| Sora + Manrope | **IBM Plex Sans** (UI) + **IBM Plex Mono** (references, doses, IDs), self-hosted via `@fontsource` (no third-party font CDN, which avoids leaking page views) |
| Olive/sage green primary on warm beige | **Midnight navy** structure, **teal** for completion, cool neutral canvas |
| Full-height dark left sidebar, no top bar | **Navy global top bar** + light, sectioned, collapsible left navigation |
| Floating rounded-2xl cards with soft shadows, grid of tiles | Flat white surfaces, 1px borders, 8px radius; shadows only on overlays; **tables and split views** for records |
| Dialogs for creation | **Right-side drawers** for create and edit; dialogs only for confirmations |
| Single long student page with stacked AI panels | **Student workspace** with a sticky clinical header and tabs (Overview · Allergies · Emergency plan · Documents · Family · Activity) |
| Horizontal scroll nav on mobile | **Bottom tab bar** per role + bottom sheets |

### 8.3 Tokens

**Colour** (WCAG contrast measured against `surface #FFFFFF` unless stated)

| Token | Hex | Use | Contrast |
|---|---|---|---|
| `navy-950` | `#0A1628` | Top bar, high-emphasis text on light | 18.1:1 |
| `navy-800` | `#16305A` | Primary buttons, active nav | 12.4:1 |
| `navy-600` | `#2A4F86` | Links, focus ring base | 8.0:1 |
| `navy-100` | `#E6ECF5` | Selected rows, active nav background | — |
| `teal-700` | `#0F766E` | Completed, verified, approved | 5.5:1 |
| `teal-50` | `#ECFDF8` | Success background | — |
| `amber-700` | `#B45309` | Warnings, due soon, needs verification | 5.0:1 |
| `amber-50` | `#FFF8EB` | Warning background | — |
| `red-700` | `#B42318` | Serious alerts: potential allergen match, overdue plan, escalation, anaphylaxis history | 6.3:1 |
| `red-50` | `#FEF3F2` | Alert background | — |
| `indigo-600` | `#4F46E5` | **AI-draft marker only** (frame, chip) | 6.3:1 |
| `canvas` | `#F4F6F9` | App background | — |
| `surface` | `#FFFFFF` | Cards, tables, drawers | — |
| `border` / `border-strong` | `#E2E7EE` / `#C9D2DE` | Dividers / inputs | — |
| `text` / `text-muted` / `text-subtle` | `#0F1B2D` / `#45556C` / `#66768C` | Body / secondary / meta | 16.9 / 7.4 / 4.6:1 |

Dark mode is out of scope for v1. Tokens are defined as CSS variables so it can be added later.

**Typography** (Plex Sans; Plex Mono for references, doses and codes)

| Token | Size/line-height | Weight | Use |
|---|---|---|---|
| `display` | 30/38 | 600 | Dashboard greeting, empty-state headlines |
| `h1` | 24/32 | 600 | Page titles |
| `h2` | 20/28 | 600 | Section titles |
| `h3` | 16/24 | 600 | Card and panel titles |
| `body` | 15/24 | 400 | Default text (15px for density with legibility) |
| `body-sm` | 13/20 | 400 | Table cells, meta |
| `label` | 13/16 | 500, +0.01em | Form labels, chips |
| `overline` | 11/16 | 600, uppercase, +0.06em | Nav section headers |
| `mono` | 13/20 | 500 | `CAF-2026-000123`, doses, student numbers |

**Spacing:** 4-pt scale `0 2 4 8 12 16 20 24 32 40 48 64`. Page gutter is 32 on desktop and 16 on mobile.
**Radius:** `sm 4` (chips), `md 6` (inputs, buttons), `lg 8` (cards, drawers), `full` (avatars).
**Elevation:** `0` flat (default) · `1` popovers `0 4px 12px rgba(10,22,40,.08)` · `2` drawers and modals `0 16px 40px rgba(10,22,40,.16)`.
**Motion:** 150ms ease-out for UI and 220ms for drawers. Respects `prefers-reduced-motion`.
**Breakpoints:** `sm 640`, `md 768`, `lg 1024`, `xl 1280`, `2xl 1536`. The desktop layout starts at `lg`.

### 8.4 Layout

**Desktop (≥1024px)**

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ■ Allergy School   [Lincoln Elementary ▾]   [⌘K Search students, records…]  🔔 ? ◐ │  ← navy-950, 56px
├────────────┬─────────────────────────────────────────────────────────────────┤
│ CARE       │  Students › Ava R.                                              │
│  Overview  │  ┌──────────────────────────────────────────────────────────┐  │
│  Students  │  │ [photo] Ava Rivera · #S-10442 · Grade 5 · Room 21        │  │  ← sticky clinical header
│  Plans     │  │ ● Sesame — recorded severe  ● Milk — recorded mild       │  │
│ FOOD       │  │ Plan v3 approved 2026-09-02 · review due 2027-03-01  [Open plan] │
│  Cafeteria │  └──────────────────────────────────────────────────────────┘  │
│  Reviews   │  Overview | Allergies | Emergency plan | Documents | Family | Activity │
│ PEOPLE     │  ─────────────────────────────────────────────────────────────  │
│  Staff     │   content (tables, panels)                     │ right rail:     │
│  Families  │                                                │ tasks, alerts,  │
│ OPERATIONS │                                                │ recent activity │
│  Tasks     │                                                                 │
│  Incidents │                                                                 │
│ INSIGHTS   │                                                                 │
│  Analytics │                                                                 │
│ ‹ collapse │                                                                 │
└────────────┴─────────────────────────────────────────────────────────────────┘
```

- Left nav: white, 248px, collapsible to a 64px icon rail. Groups use `overline` labels, and the active item has a `navy-100` fill and a 3px navy left bar.
- Queues (escalations, plan questions, allergy change requests, incident reviews) use a **split view**: a filterable list on the left and the detail pane on the right, with keyboard navigation (`j/k`, `Enter`).
- Tables: sticky header, 44px rows, column chooser, saved filters as chips, bulk actions bar, URL-synced pagination.

**Mobile web and Flutter (<768px)**

- Top app bar (school name, notifications) + **bottom tab bar** (max 5 tabs, role-specific) + floating primary action where a task dominates (e.g. *Scan label*).
- Bottom sheets for filters and actions. Full-screen flows for camera capture, incident report and plan viewer.
- Touch targets ≥48px. Body text 16px on mobile.
- Emergency plan screen: large type, sticky "Approved plan takes precedence" banner, call buttons for listed contacts, **"Last loaded at 10:42"** stamp, and a blocking stale-state banner when offline (§10.8).

### 8.5 Role navigation

| Role | Desktop sections | Mobile tabs |
|---|---|---|
| Super admin | Platform overview, Schools, Onboarding, Subscriptions, Users, AI usage, Configuration, Security & audit | — (web only) |
| School admin | Overview · Students · Plans · Cafeteria · Training · Messages · Plan questions · Incidents · Tasks · Analytics · Insights · Staff · Families · Settings · Audit | Home · Students · Tasks · Inbox · More |
| Nurse | Today · Students · Plans · Escalations · Plan questions · Translations · Briefings · Incidents · Review history · Training | Today · Students · Reviews · Inbox · More |
| Teacher / staff | Today · My students · Briefings · Training · Messages · Ask about a plan · Report incident · My tasks | Today · Students · Training · Inbox · Report |
| Cafeteria | Today's service · Scan & review · Menu · Decisions · Escalations · Training | Today · **Scan** · Menu · History · More |
| Guardian | Home · My children · Plans & translations · Messages · Questions · Notifications · Profile & language | Home · Children · Messages · Questions · Profile |

### 8.6 Component library (web: `web/src/components/ui`; Flutter mirrors names in `core/widgets`)

Built on **headless** Radix primitives for accessibility (focus trapping, ARIA), with all visual styling new.

| Group | Components |
|---|---|
| Actions | `Button` (primary navy, secondary outline, tertiary ghost, danger; sizes sm/md/lg; loading state), `IconButton`, `SplitButton`, `Link` |
| Inputs | `TextField`, `TextArea` (auto-grow, character counter), `Select`, `Combobox` (allergen picker with synonyms), `DatePicker` (school timezone aware), `Checkbox`, `RadioGroup`, `Switch`, `FileDrop` (drag, paste, camera on mobile), `SearchInput`, `FormField` (label, hint, error, required marker), `AttestationCheckbox` (explicit human confirmation pattern carried over from the prototype) |
| Data display | `DataTable`, `DescriptionList`, `KPI`, `Stat delta`, `Timeline` (audit, task history, plan versions), `VersionDiff` (plan versions side by side), `SideBySide` (original/translation), `Avatar`, `Tag` |
| Status | `StatusChip` (icon + text, never colour alone): Approved, Draft, In review, Needs verification, Expired, Overdue, Escalated, Released, Blocked; `RecordedSeverityChip` ("Recorded: severe · physician form"); `DecisionBadge` (5 cafeteria decisions, with "Safe according to reviewed information" always in full) |
| Safety | `PlanPrecedenceBanner` ("The approved emergency action plan and your school's emergency procedures take precedence over this summary."), `AIDraftFrame` (dashed `indigo-600` border, "AI draft — not reviewed" chip, provenance footer: model · generated time · source plan v3 · status; cannot be printed or released until approved), `NotInPlanCallout`, `StaleDataBanner`, `EmergencyNotice` ("Not an emergency service. Call emergency services and follow the approved plan.") |
| Overlays | `Drawer` (right, 480 / 720px), `Modal` (confirmations), `Popover`, `Tooltip` (supplementary only), `CommandPalette` (⌘K), `Toast` (no clinical content in toasts) |
| Navigation | `TopBar`, `SchoolSwitcher`, `SideNav` (sections, collapse), `Breadcrumbs`, `Tabs`, `BottomTabBar`, `Pagination` |
| Feedback | `EmptyState` (icon, sentence, primary action; never cartoons), `Skeleton` (table rows, header), `ErrorState` (message, request ID, retry), `InlineAlert` (info/success/warning/danger), `ProgressBar`, `UploadProgress` |
| Charts (Recharts, styled) | `TrendLine`, `StackedBar` (decision distribution), `Donut` (task status, with legend and table fallback), `ComparisonBars` (month vs month), `SuppressedValue` ("<5") |

### 8.7 Key screen specifications

| Screen | Highlights |
|---|---|
| **Login / invitation** | Split layout: left navy panel with product statement and trust notes; right form. Invitation shows school name and role before account creation. Password strength meter; no "forgot" disclosure of account existence. |
| **School overview (admin)** | KPI row (students with active plans, plans due for review, open escalations, overdue tasks, training compliance %), *Needs attention* list, 30-day activity trend, quick actions. |
| **Nurse "Today"** | Queues ranked by urgency: cafeteria escalations → plan questions awaiting release → allergy change requests → incidents awaiting review → plans expiring in 30 days. Each queue shows count and oldest item age. |
| **Student workspace** | Sticky clinical header; Emergency plan tab with version timeline, approval metadata, documents, print; *Create guide / briefing / translation* actions open drawers that produce **drafts**. |
| **Emergency plan editor** | Structured sections with paragraph blocks (stable IDs), medication table (name, dose, route, location), contacts; "Submit for approval" → nurse/admin approve modal capturing approving authority and review date. |
| **Cafeteria "Scan & review"** | Step flow: 1) Capture/paste → 2) Extracted ingredients (editable, unreadable items highlighted amber) → 3) Possible matches (allergen, evidence quote, kind, # of student records; names shown only with `cafeteria.decide`) → 4) Decision (5 options as large radio cards, notes required for all but the first, escalation toggle auto-on for *Escalated to nurse*) → confirmation with reference number. |
| **Translation review** | Side-by-side paragraphs; flagged paragraphs (number/medication mismatch) pinned at top in amber; inline edit of translated text; approve requires all flags resolved or overridden with a reason. RTL rendering for Arabic and Urdu. |
| **Plan question review** | Family question (original language + optional machine gloss for staff), AI draft in `AIDraftFrame` with citations linking to plan paragraphs, `NotInPlanCallout`, edit box, *Release to family* (nurse) with confirmation. |
| **Incident report** | Guided form (when, where, category, factual description, observed events, actions, notified), attachments; AI "Structure this report" produces a draft panel with missing-field checklist; submit → nurse review. |
| **Analytics** | Range picker (Today, 7d, 30d, 90d, Custom), KPI cards with deltas vs previous period, trend charts, decision distribution, training completion, task status; suppressed values shown as "<5" with an explanation tooltip. |
| **Tasks** | Table + Kanban toggle (Open, In progress, Blocked, Completed); drawer detail with comments, attachments and history timeline; AI analysis panels select tasks from the table. |
| **Guardian home** | Child cards (name, photo, recorded allergies, plan status "Approved · reviewed by school nurse"), open requests and their status, unread messages, *Ask a question about the plan* entry. Language switcher in header. |

### 8.8 Content and accessibility rules

- WCAG 2.2 AA: focus-visible rings (2px `navy-600` + 2px white offset), keyboard paths for every action, `aria-live` for async AI results, form errors linked via `aria-describedby`, minimum 4.5:1 text contrast, 24×24px minimum target (48px on mobile).
- Status always combines icon + text. Charts include a data-table toggle.
- Copy never says "safe", "cleared" or "certified" without the qualifier "according to reviewed information". AI copy says "draft", "possible" or "suggested".
- Dates show in the **school timezone** with a zone hint on hover. Clinical timestamps use 24h ISO-like format (`2026-12-08 14:05`).
- Localization: UI strings in i18next (web) / ARB (Flutter); family-facing surfaces ship English plus the school's enabled languages; staff UI English first.

---

## 9. Flutter architecture

### 9.1 Principles

- A genuine Flutter app (no WebView), one codebase for Android 8+ and iOS 15+, with adaptive layouts for phone and tablet (`LayoutBuilder` breakpoints at 600 / 840).
- **No business rules on device.** The app renders server decisions, enforces UX gating (attestations, stale-review resets), and validates input formats only.
- **No clinical data persisted on device.** In-memory cache only, cleared on logout or lock.

### 9.2 Structure

```
mobile/
  lib/
    main.dart, app.dart                     bootstrap, flavors (dev/staging/prod)
    core/
      config/          env.dart (API base URL per flavor), feature_flags.dart
      networking/      api_client.dart (dio), interceptors/{auth, refresh_single_flight, request_id,
                       idempotency, retry_idempotent}, api_error.dart, generated/ (OpenAPI client)
      authentication/  auth_repository.dart, session_controller.dart (Riverpod),
                       token_store.dart (flutter_secure_storage: refresh token only),
                       app_lock.dart (optional biometric re-auth via local_auth)
      routing/         router.dart (go_router, role-based shells, redirect guards), deep_links.dart
      theme/           tokens.dart (same colours/type/spacing as web), theme.dart
      widgets/         StatusChip, RecordedSeverityChip, AIDraftFrame, PlanPrecedenceBanner,
                       StaleDataBanner, EmptyState, ErrorState, Skeleton, PrimaryActionBar, …
      notifications/   push_service.dart (firebase_messaging), local_notifications.dart
      l10n/            app_en.arb, app_es.arb, … (RTL supported)
      security/        secure_screen.dart (Android FLAG_SECURE, iOS app-switcher blur)
    features/
      auth/ dashboard/ students/ allergies/ emergency_plans/ cafeteria/ ingredient_scanner/
      training/ messages/ plan_questions/ incidents/ tasks/ notifications/ profile/
        each: data/ (repository, DTO mapping) · application/ (Riverpod controllers) ·
              presentation/ (screens, widgets) · test/
  test/              unit + widget + golden tests
  integration_test/  login → scan → decide; guardian ask question; session expiry
```

### 9.3 Packages (initial choice)

| Need | Package |
|---|---|
| State | `flutter_riverpod` + `riverpod_annotation` |
| Routing / deep links | `go_router`, `app_links` (Android App Links + iOS Universal Links) |
| HTTP | `dio` |
| API models | OpenAPI Generator (`dart-dio`) from `/api/v1/openapi.json`, wrapped by feature repositories; `freezed` / `json_serializable` for view models |
| Secure storage | `flutter_secure_storage` (Keychain / Keystore, `first_unlock_this_device`) |
| Camera / gallery | `camera` (guided capture overlay), `image_picker` |
| Image processing | `flutter_image_compress` (resize ≤2000px, JPEG, **strip EXIF/GPS**) |
| Push | `firebase_messaging` (FCM; APNs via FCM), `flutter_local_notifications` |
| Biometrics (optional) | `local_auth` |
| i18n | `flutter_localizations`, `intl`, ARB |
| Testing | `flutter_test`, `mocktail`, `integration_test`, golden tests |

### 9.4 Session handling

1. Login returns `{ accessToken (15 min), refreshToken (opaque, 30 days sliding, 90 days absolute) }`. The mobile client sends `X-Client: ios|android` so the server returns the refresh token in the body (web receives an httpOnly cookie instead).
2. The access token is held in memory only. The refresh token is in secure storage.
3. On a `401 TOKEN_EXPIRED`, a **single-flight** refresh interceptor queues concurrent requests, rotates once, and replays them. On `401` from refresh (expired, revoked or reused), it clears storage and routes to login with a "Session ended" message.
4. App lock: after N minutes in background (school setting, default 5), require biometric or PIN re-entry before showing student data. Clinical screens use `secure_screen` to block screenshots on Android and blur the iOS app-switcher snapshot.
5. Logout calls `/auth/logout`, deletes the device push token, clears secure storage and in-memory caches.

### 9.5 Push and deep links

- Push payloads are **data-only and generic**: `{ type: "review_request", id: "<notificationId>" }`, displayed as "You have a new item in Allergy School". The app fetches details after authentication.
- Deep links: `https://app.<domain>/invite/:token`, `/n/:notificationId`, `/schools/:sid/students/:id`, `/schools/:sid/cafeteria/reviews/:id`. The same paths are used by the PWA so one link works on every client.

### 9.6 Ingredient scanner flow

`Capture (camera with framing guide, torch toggle) → Preview & crop → Compress/strip metadata → Upload (multipart, progress, Idempotency-Key) → POST extract → poll or SSE until ready → Edit ingredients → Matches → Decision (5 options) → Reference number`. Failed AI keeps the image and text and offers manual entry. The camera is never auto-started without user action.

### 9.7 Mobile testing

Widget tests for each screen state (loading, empty, error, data); golden tests for core widgets; repository tests with mocked dio; `integration_test` against a seeded local API for login, refresh, expiry, scan-to-decision and the guardian question flow; accessibility checks (`meetsGuideline(textContrastGuideline)`, tap targets).
