// The real app, driven through its UI, against the seeded development API.
// Skipped unless E2E_API_URL is set (see seeded_api_test.dart).
@Tags(['integration'])
library;

import 'dart:io';

import 'package:allergy_school/app.dart';
import 'package:allergy_school/core/authentication/token_store.dart';
import 'package:allergy_school/core/config/env.dart';
import 'package:allergy_school/core/notifications/push_service.dart';
import 'package:allergy_school/core/providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

final _url = Platform.environment['E2E_API_URL'];

/// Lets real network I/O finish between frames until [finder] appears.
Future<void> waitFor(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 20),
}) async {
  final end = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(end)) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
    await tester.pump(const Duration(milliseconds: 50));
    if (finder.evaluate().isNotEmpty) return;
  }
  final texts = find
      .byType(Text, skipOffstage: false)
      .evaluate()
      .map((e) => (e.widget as Text).data)
      .join(' | ');
  throw TestFailure('Timed out waiting for $finder. On screen: $texts');
}

Future<void> tapAndWait(WidgetTester tester, Finder target, Finder then) async {
  // Let page transitions finish, so the previous page is gone.
  for (var i = 0; i < 4; i++) {
    await tester.pump(const Duration(milliseconds: 200));
  }
  // A confirmation snack bar can cover the bottom of the screen; a person would wait or swipe it.
  for (final m in tester.stateList<ScaffoldMessengerState>(find.byType(ScaffoldMessenger))) {
    m.clearSnackBars();
  }
  await tester.pump(const Duration(milliseconds: 300));
  if (target.evaluate().isEmpty) {
    // Lists build lazily: scroll until the target exists.
    await tester.scrollUntilVisible(
      target,
      300,
      scrollable: find.byType(Scrollable).hitTestable().first,
    );
  }
  await tester.ensureVisible(target);
  await tester.pump();
  await tester.tap(target);
  await waitFor(tester, then);
}

void main() {
  testWidgets('teacher: sign in → student plan → emergency mode → record a step → end', (
    tester,
  ) async {
    HttpOverrides.global = null; // flutter_test blocks real HTTP by default
    tester.view.physicalSize = const Size(1236, 2745);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      ProviderScope(
        retry: noAutomaticRetry,
        overrides: [
          envProvider.overrideWithValue(
            AppEnv(flavor: 'dev', apiBaseUrl: Uri.parse(_url!), pushEnabled: false),
          ),
          tokenStoreProvider.overrideWithValue(MemoryTokenStore()),
          clientTypeProvider.overrideWithValue('android'),
          pushServiceProvider.overrideWithValue(NoopPushService()),
        ],
        child: const AllergySchoolApp(listenForLinks: false),
      ),
    );
    await waitFor(tester, find.byKey(const Key('login-email')));

    await tester.enterText(find.byKey(const Key('login-email')), 'teacher@example.test');
    await tester.enterText(find.byKey(const Key('login-password')), 'e2e-only-password-not-secret');
    await tapAndWait(tester, find.byKey(const Key('login-submit')), find.text('Hello Casey'));

    await tapAndWait(
      tester,
      find.descendant(of: find.byType(NavigationBar), matching: find.text('Students')),
      find.text('Ada Example'),
    );
    await tapAndWait(tester, find.text('Ada Example').first, find.text('Approved emergency plan'));
    await waitFor(tester, find.textContaining('FICTIONAL EXAMPLE: coughing'));

    await tapAndWait(
      tester,
      find.byKey(const Key('start-emergency')),
      find.byKey(const Key('confirm-emergency')),
    );
    await tapAndWait(
      tester,
      find.byKey(const Key('confirm-emergency')),
      find.text('Verified allergies'),
    );
    expect(find.textContaining('FICTIONAL EXAMPLE: call emergency services'), findsOneWidget);

    await tapAndWait(
      tester,
      find.byKey(const Key('step-family_contacted')),
      find.textContaining('Family contacted — recorded'),
    );
    // The step now shows as done in the checklist, and then in the timeline further down
    // (the list builds lazily, so each is checked where it is on screen).
    expect(find.text('Family contacted'), findsAtLeastNWidgets(1));
    await tester.scrollUntilVisible(
      find.text('Timeline'),
      300,
      scrollable: find.byType(Scrollable).hitTestable().first,
    );
    await tester.pump();
    await tester.scrollUntilVisible(
      find.text('Family contacted').last,
      200,
      scrollable: find.byType(Scrollable).hitTestable().first,
    );
    expect(find.text('Family contacted'), findsAtLeastNWidgets(1));

    await tapAndWait(
      tester,
      find.widgetWithText(OutlinedButton, 'End emergency mode'),
      find.widgetWithText(FilledButton, 'End emergency mode'),
    );
    await tester.tap(find.widgetWithText(FilledButton, 'End emergency mode'));
    await waitFor(tester, find.textContaining('Emergency mode has ended'));
  }, skip: _url == null);
}
