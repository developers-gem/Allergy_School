import 'package:allergy_school/app.dart';
import 'package:allergy_school/core/authentication/token_store.dart';
import 'package:allergy_school/core/config/env.dart';
import 'package:allergy_school/core/networking/api_client.dart';
import 'package:allergy_school/core/notifications/push_service.dart';
import 'package:allergy_school/core/providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'fake_api.dart';

final testEnv = AppEnv(
  flavor: 'dev',
  apiBaseUrl: Uri.parse('https://api.example.test/api/v1'),
  pushEnabled: false,
);

/// Runs the whole app against [api]. With [signedIn], a refresh token is stored and the fake
/// API answers refresh and /me, so the app opens straight into the school.
class AppHarness {
  AppHarness({
    FakeApi? api,
    this.signedIn = true,
    List<String> roles = const ['nurse'],
    List<String>? permissions,
  }) : api = api ?? FakeApi(),
       store = MemoryTokenStore(signedIn ? 'refresh-1' : null) {
    var n = 1;
    this.api.on('POST /auth/refresh', (c) {
      if ((c.body as Map)['refreshToken'] != 'refresh-$n') {
        return Reply.error(401, 'SESSION_REVOKED', 'Your session has ended. Please sign in again.');
      }
      n++;
      return Reply.data(tokenPayload('access-$n', 'refresh-$n'));
    });
    this.api.on('POST /auth/login', (c) {
      final b = c.body as Map;
      if (b['password'] != 'correct-password') {
        return Reply.error(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
      }
      n++;
      return Reply.data(tokenPayload('access-$n', 'refresh-$n'));
    });
    this.api.on('GET /me', (_) => Reply.data(mePayload(roles: roles, permissions: permissions)));
    this.api.on('POST /auth/logout', (_) => Reply.empty);
    this.api.on(
      'GET /schools/$fakeSchoolId/notifications',
      (_) => Reply.data([], meta: {'total': 0, 'unread': 0}),
    );
  }

  final FakeApi api;
  final MemoryTokenStore store;
  final bool signedIn;

  static const base = '/schools/$fakeSchoolId';

  Future<void> pump(WidgetTester tester) async {
    // A typical phone: 412 × 915 logical pixels.
    tester.view.physicalSize = const Size(1236, 2745);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final client = ApiClient(
      baseUrl: testEnv.apiBaseUrl,
      tokenStore: store,
      clientType: 'android',
      adapter: api,
    );
    await tester.pumpWidget(
      ProviderScope(
        retry: noAutomaticRetry,
        overrides: [
          envProvider.overrideWithValue(testEnv),
          tokenStoreProvider.overrideWithValue(store),
          clientTypeProvider.overrideWithValue('android'),
          apiClientProvider.overrideWithValue(client),
          pushServiceProvider.overrideWithValue(NoopPushService()),
        ],
        child: const AllergySchoolApp(listenForLinks: false),
      ),
    );
    await settle(tester);
  }
}

/// pumpAndSettle with a bound, for screens that poll.
Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 50));
    if (!tester.binding.hasScheduledFrame) break;
  }
}

/// Navigates with the app's router (as a deep link or tab tap would).
Future<void> go(WidgetTester tester, String location) async {
  final ctx = tester.element(find.byType(Navigator).first);
  GoRouterHelper(ctx).go(location);
  await settle(tester);
}

/// Scrolls [finder] into view, taps it and settles.
Future<void> tapOn(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.pump();
  await tester.tap(finder);
  await settle(tester);
}
