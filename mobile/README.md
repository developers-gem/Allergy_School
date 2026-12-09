# Allergy School mobile app

A Flutter app for iOS and Android that uses the same `/api/v1` as the web app. It holds no business rules. Matching, scoring, state machines, permissions and validation all happen on the server. The app shows what the server decides: its `can` flags, its decisions and its error messages.

## Requirements

- Flutter 3.50 or later (Dart 3.14 or later). The code uses `package:material_ui`, Riverpod 3, go_router 18 and dio 5.
- To build for Android: an Android SDK with its licences accepted. To build for iOS: macOS with Xcode.

## Configuration

The build settings come from `--dart-define-from-file`. The files contain no secrets.

| File               | FLAVOR | API_BASE_URL                                                                      | PUSH_ENABLED |
| ------------------ | ------ | --------------------------------------------------------------------------------- | ------------ |
| `config/dev.json`  | dev    | `http://10.0.2.2:4000/api/v1` (the host machine, as the Android emulator sees it) | false        |
| `config/prod.json` | prod   | an https URL (the app refuses to start in prod without https)                     | false        |

Push is off until a Firebase project exists. To turn it on:

1. Set `PUSH_ENABLED=true`.
2. Pass the public Firebase client options as dart-defines: `FIREBASE_API_KEY`, `FIREBASE_APP_ID`, `FIREBASE_SENDER_ID` and `FIREBASE_PROJECT_ID`. These are client identifiers, not server secrets. Keep them in your CI variables all the same.
3. On the server, set `PUSH_PROVIDER=fcm` and the `FCM_*` credentials.

## Running

```bash
flutter pub get
```

```bash
flutter run --flavor dev --dart-define-from-file=config/dev.json
```

Start the API first. Use `npm run dev:server` with the dev seed, or the throwaway seeded API:

```bash
node ../server/scripts/e2e-api.js
```

That API listens on port 4100. To use it, change `API_BASE_URL` in a copy of `config/dev.json`.

## Checks

```bash
flutter analyze
```

```bash
dart format --set-exit-if-changed .
```

```bash
flutter test
```

Integration tests run against a seeded API. Start `node server/scripts/e2e-api.js` in another terminal, then run:

```bash
E2E_API_URL=http://localhost:4100/api/v1 flutter test test/integration
```

Golden images live in `test/widgets/goldens/` and were rendered with Flutter's test font on Linux. To regenerate them after an intentional visual change, run:

```bash
flutter test --update-goldens test/widgets/golden_and_a11y_test.dart
```

## Builds

```bash
flutter build apk --flavor dev --dart-define-from-file=config/dev.json
```

```bash
flutter build appbundle --flavor prod --release --dart-define-from-file=config/prod.json
```

For release builds, set up signing in `android/app/build.gradle.kts` through your CI's keystore secrets. Never commit a keystore.

## Localisation and fonts

- Strings live in `lib/l10n/app_en.arb` (English only so far). `flutter gen-l10n` (or any build, since `generate: true`) writes `lib/l10n/app_localizations*.dart`. The sign-in, two-step, call, photo and privacy strings use it; other screens still have inline English and move over as they are translated.
- IBM Plex Sans 2.0.0 is bundled in `assets/fonts` under the SIL Open Font License 1.1 (`assets/fonts/OFL.txt`). The TTF files were converted losslessly from the WOFF2 files in the `@ibm/plex-sans` npm package.

## Structure

- `lib/core/`: configuration, the API client (token refresh, typed failures), session state, routing with deep links, theme tokens, shared widgets, formatting and labels.
- `lib/features/<feature>/{data,presentation}`: one folder per area. The areas are auth, home, students, emergency, cafeteria, training, inbox, tasks, guidance and family.
- `test/`: API client unit tests, routing tests, widget flows, golden and accessibility checks, and integration tests (`test/integration`, which are skipped unless `E2E_API_URL` is set).

## Security

- The access token is kept in memory only. The refresh token is kept in `flutter_secure_storage`: the Android Keystore, or the iOS Keychain set to "after first unlock, this device only".
- Refresh is single-flight. If the server detects that a refresh token was reused, it revokes the session and the app signs out.
- Android: `FLAG_SECURE` blocks screenshots, `allowBackup` is false, and cleartext traffic is allowed only to the emulator host in debug builds.
- A push message carries only a type and ids. Opening one loads the notification from the server, which checks access, and then goes to the screen it links to.
- iOS: a native blur covers the app in the app switcher (`ios/Runner/AppDelegate.swift`); on both platforms a Flutter cover hides the screen whenever the app is not in the foreground (`lib/core/widgets/privacy_cover.dart`).
- Photos (task attachments) are fetched through short-lived signed URLs, kept in memory only and never written to the device.
- Two-step sign-in: when an account has it on, sign-in asks for a code from an authenticator app or a recovery code. Setting it up is done on the website.
