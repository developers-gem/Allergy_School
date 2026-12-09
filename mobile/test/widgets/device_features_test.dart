import 'package:allergy_school/core/widgets/phone_link.dart';
import 'package:allergy_school/core/widgets/privacy_cover.dart';
import 'package:allergy_school/l10n/app_localizations.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_api.dart';
import '../support/harness.dart';

Widget localized(Widget child, {List overrides = const []}) => ProviderScope(
  overrides: [...overrides],
  child: MaterialApp(
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: Scaffold(body: child),
  ),
);

void main() {
  group('tap-to-call', () {
    test('builds tel: URIs from numbers as staff type them', () {
      expect(telUri('+44 (0)20 7946-0000').toString(), 'tel:+440207946 0000'.replaceAll(' ', ''));
      expect(telUri('0161 496 0000').toString(), 'tel:01614960000');
      expect(telUri(''), isNull);
      expect(telUri('n/a'), isNull);
    });

    testWidgets('the call button opens the dialler with the contact number', (tester) async {
      final dialled = <Uri>[];
      await tester.pumpWidget(
        localized(
          const ContactTile(name: 'Sam Example', relationship: 'Parent', phone: '0161 496 0000'),
          overrides: [
            dialerProvider.overrideWithValue((uri) async {
              dialled.add(uri);
              return true;
            }),
          ],
        ),
      );
      await tester.tap(find.byTooltip('Call Sam Example'));
      await tester.pump();
      expect(dialled, [Uri.parse('tel:01614960000')]);
      expect(find.byType(SnackBar), findsNothing);
    });

    testWidgets('a device that cannot call shows the number and copies it', (tester) async {
      final copied = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (
        call,
      ) async {
        if (call.method == 'Clipboard.setData') {
          copied.add((call.arguments as Map)['text'] as String);
        }
        return null;
      });
      addTearDown(
        () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          null,
        ),
      );
      await tester.pumpWidget(
        localized(
          const ContactTile(name: 'Sam Example', relationship: 'Parent', phone: '0161 496 0000'),
          overrides: [dialerProvider.overrideWithValue((uri) async => false)],
        ),
      );
      await tester.tap(find.byTooltip('Call Sam Example'));
      await tester.pump();
      expect(find.text('This device cannot place calls. The number is 0161 496 0000.'), findsOne);
      expect(copied, ['0161 496 0000']);
    });

    testWidgets('no call button when the number is not callable', (tester) async {
      await tester.pumpWidget(
        localized(const ContactTile(name: 'Sam Example', relationship: 'Parent', phone: 'unknown')),
      );
      expect(find.byIcon(Icons.call), findsNothing);
    });
  });

  testWidgets('privacy cover hides the screen while the app is in the background', (tester) async {
    final semantics = tester.ensureSemantics();
    await tester.pumpWidget(
      localized(const PrivacyCover(child: Text('Peanut allergy (FICTIONAL)'))),
    );
    expect(find.byKey(const Key('privacy-cover')), findsNothing);

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    expect(find.byKey(const Key('privacy-cover')), findsOneWidget);
    // The screen underneath is removed from the semantics tree; only the cover is read out.
    final excluded = find.ancestor(
      of: find.text('Peanut allergy (FICTIONAL)'),
      matching: find.byType(ExcludeSemantics),
    );
    expect(tester.widget<ExcludeSemantics>(excluded.first).excluding, isTrue);
    expect(
      find.bySemanticsLabel('Allergy School is hidden while the app is in the background.'),
      findsOneWidget,
    );

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(find.byKey(const Key('privacy-cover')), findsNothing);
    semantics.dispose();
  });

  group('task photo previews through signed URLs', () {
    const base = AppHarness.base;
    const taskId = '64b000000000000000000a01';
    Map<String, dynamic> task() => {
      'id': taskId,
      'title': 'Check the first-aid kit (FICTIONAL)',
      'description': '',
      'status': 'open',
      'priority': 'medium',
      'dueDate': null,
      'overdue': false,
      'blockedReason': '',
      'owner': {'name': 'Riley'},
      'attachments': [
        {
          'id': 'f1',
          'filename': 'shelf.jpg',
          'mimeType': 'image/jpeg',
          'uploadedBy': 'Riley',
          'createdAt': '2026-01-10T09:00:00Z',
        },
        {
          'id': 'f2',
          'filename': 'notes.pdf',
          'mimeType': 'application/pdf',
          'uploadedBy': 'Riley',
          'createdAt': '2026-01-10T09:00:00Z',
        },
      ],
      'can': {'changeStatus': false, 'comment': false, 'nextStatuses': []},
    };

    AppHarness harness() {
      final h = AppHarness();
      h.api.on('GET $base/tasks/$taskId', (_) => Reply.data(task()));
      h.api.on('GET $base/tasks/$taskId/comments', (_) => Reply.data([]));
      h.api.on('GET $base/tasks/$taskId/history', (_) => Reply.data([]));
      return h;
    }

    testWidgets('an image attachment asks for a signed URL and loads it without the token', (
      tester,
    ) async {
      final h = harness();
      h.api.on(
        'POST $base/files/f1/download-url',
        (_) => Reply.data({'url': '/api/v1/storage/objects/signed-token', 'expiresAt': 'x'}),
      );
      h.api.on('GET /storage/objects/signed-token', (_) => const Reply(200, 'image-bytes'));
      await h.pump(tester);
      await go(tester, '/s/$fakeSchoolId/tasks/$taskId');

      expect(h.api.callsTo('POST $base/files/f1/download-url'), hasLength(1));
      expect(h.api.callsTo('POST $base/files/f2/download-url'), isEmpty);
      final fetch = h.api.callsTo('GET /storage/objects/signed-token');
      expect(fetch, hasLength(1));
      expect(fetch.single.auth, isNull);
      expect(find.byKey(const Key('preview-f1')), findsOneWidget);
      expect(find.byKey(const Key('preview-f2')), findsNothing);
    });

    testWidgets('a blocked or removed file shows a message, not a broken image', (tester) async {
      final h = harness();
      h.api.on(
        'POST $base/files/f1/download-url',
        (_) => Reply.error(409, 'FILE_NOT_READY', 'This file is not available.'),
      );
      await h.pump(tester);
      await go(tester, '/s/$fakeSchoolId/tasks/$taskId');
      await tester.ensureVisible(find.byKey(const Key('preview-f1')));
      expect(
        find.text(
          'The photo cannot be shown. It may have been removed or blocked by the virus scan.',
        ),
        findsOneWidget,
      );
    });
  });

  testWidgets('two-step sign-in: a code from the app completes sign-in', (tester) async {
    final h = AppHarness(signedIn: false);
    h.api.on(
      'POST /auth/login',
      (_) => Reply.data({
        'mfaRequired': true,
        'mfaToken': 'challenge-0123456789abcdef',
        'expiresIn': 300,
      }),
    );
    var attempts = 0;
    h.api.on('POST /auth/mfa/verify', (c) {
      attempts++;
      if ((c.body as Map)['code'] != '123456') {
        return Reply.error(401, 'MFA_INVALID', 'The code is not correct.');
      }
      return Reply.data(tokenPayload('access-9', 'refresh-9'));
    });
    await h.pump(tester);
    await tester.enterText(find.byKey(const Key('login-email')), 'nurse@example.test');
    await tester.enterText(find.byKey(const Key('login-password')), 'correct-password');
    await tapOn(tester, find.byKey(const Key('login-submit')));
    expect(find.text('Two-step sign-in'), findsOneWidget);
    expect(await h.store.readRefreshToken(), isNull);

    final submit = find.byKey(const Key('mfa-submit'));
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    await tester.enterText(find.byKey(const Key('mfa-code')), '000000');
    await tester.pump();
    await tapOn(tester, submit);
    expect(find.text('The code is not correct.'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('mfa-code')), '123456');
    await tester.pump();
    await tapOn(tester, submit);
    expect(find.text('Hello Riley'), findsOneWidget);
    expect(attempts, 2);
    expect(await h.store.readRefreshToken(), 'refresh-9');
    final sent = h.api.callsTo('POST /auth/mfa/verify').last.body as Map;
    expect(sent['mfaToken'], 'challenge-0123456789abcdef');
    expect(sent['deviceLabel'], 'Android app');
  });

  testWidgets('two-step sign-in: a timed-out step goes back to the password form', (tester) async {
    final h = AppHarness(signedIn: false);
    h.api.on(
      'POST /auth/login',
      (_) => Reply.data({
        'mfaRequired': true,
        'mfaToken': 'challenge-0123456789abcdef',
        'expiresIn': 300,
      }),
    );
    h.api.on(
      'POST /auth/mfa/verify',
      (_) => Reply.error(
        401,
        'MFA_CHALLENGE_EXPIRED',
        'Your sign-in has timed out. Enter your password again.',
      ),
    );
    await h.pump(tester);
    await tester.enterText(find.byKey(const Key('login-email')), 'nurse@example.test');
    await tester.enterText(find.byKey(const Key('login-password')), 'correct-password');
    await tapOn(tester, find.byKey(const Key('login-submit')));
    await tapOn(tester, find.text('Use a recovery code'));
    await tester.enterText(find.byKey(const Key('mfa-code')), 'ABCD-EFGH');
    await tester.pump();
    await tapOn(tester, find.byKey(const Key('mfa-submit')));
    expect(find.text('Your sign-in has timed out. Enter your password again.'), findsOneWidget);
    expect(find.byKey(const Key('login-password')), findsOneWidget);
    expect(
      (h.api.callsTo('POST /auth/mfa/verify').single.body as Map)['recoveryCode'],
      'ABCD-EFGH',
    );
  });
}
