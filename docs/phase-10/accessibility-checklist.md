# Manual accessibility checklist

Automated checks catch only part of what matters. This checklist is for a person to run on each changed screen before a release. It targets WCAG 2.2 level AA as a design goal. **It is not a conformance claim**: no accessibility audit by an independent assessor has been done.

## What is automated today

| Check | Where |
| --- | --- |
| axe-core (WCAG 2.0/2.1/2.2 A and AA rules); serious and critical issues fail the test | Every Playwright flow (`web/e2e/*.spec.js`), including the two-step sign-in screens added in Phase 10 |
| Lighthouse accessibility score | `/login`: 100 on mobile and desktop (Phase 10 run) |
| Flutter tap-target size, labelled tap targets, text contrast | `mobile/test/widgets/golden_and_a11y_test.dart` (sign-in, staff home, emergency entry) |
| Semantics: privacy cover hides the screen from screen readers while the app is in the background | `mobile/test/widgets/device_features_test.dart` |

## Manual checks (web)

Run with a keyboard only, then with a screen reader (NVDA + Firefox or VoiceOver + Safari), then at 200% and 400% zoom.

- [ ] **Keyboard**: every action can be reached and used with Tab, Shift+Tab, Enter, Space and Escape. Focus is always visible. Dialogs trap focus and return it to the control that opened them.
- [ ] **Skip link** goes to the main content.
- [ ] **Headings**: one `h1` per page; levels do not skip.
- [ ] **Forms**: every field has a visible label; errors are announced and say how to fix the problem; required fields are marked in text, not only by colour.
- [ ] **Two-step sign-in**: the code field accepts paste and the browser's one-time-code autofill; the QR code has a text alternative and the key is shown as text.
- [ ] **Emergency mode**: the step buttons are large; the unsent-steps message and the offline alert are announced (`role=status` / `role=alert`) without moving focus; the screen works at 400% zoom without horizontal scrolling.
- [ ] **Status and colour**: plan status, severity labels from the approved plan and AI-draft frames are told apart by text and icon, not by colour alone.
- [ ] **Motion**: nothing flashes; animations respect "reduce motion".
- [ ] **Time limits**: the five-minute two-step sign-in window explains what to do when it runs out (it returns to the password form with a message).
- [ ] **Language**: the page `lang` matches the content; translated plans set `lang` on the translated text.

## Manual checks (mobile)

Run with TalkBack (Android) and VoiceOver (iOS), and with the largest system text size.

- [ ] Every control has a spoken label; the call button says "Call <name>".
- [ ] Reading order follows the visual order on the student plan and emergency screens.
- [ ] Text at the largest size does not overlap or cut off on the emergency and sign-in screens.
- [ ] The app-switcher cover appears (iOS blur, and the Flutter cover on both platforms) and screen readers do not read the screen underneath.
- [ ] Photo previews have a label; when a photo cannot be shown, the message is read out.

## Recording results

Record the date, the screens checked, the assistive technology and browser or device versions, and every issue found (with its WCAG criterion) in the release ticket. Fix serious issues before release.
