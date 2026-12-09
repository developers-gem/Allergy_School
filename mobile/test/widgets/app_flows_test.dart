import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_api.dart';
import '../support/harness.dart';

const base = AppHarness.base;
const studentId = '0123456789abcdef01234567';
const incidentId = '1123456789abcdef01234567';
const taskId = '2123456789abcdef01234567';
const reviewId = '3123456789abcdef01234567';

Map<String, dynamic> student() => {
  'id': studentId,
  'firstName': 'Ada',
  'lastName': 'Example',
  'preferredName': '',
  'grade': '5',
  'classroomName': 'Room 21',
  'studentNumber': 'DEMO-0001',
  'emergencyContacts': [],
};

void main() {
  group('sign-in and session', () {
    testWidgets('signs in, shows the role tabs and signs out', (tester) async {
      final h = AppHarness(signedIn: false);
      await h.pump(tester);
      expect(find.text('Sign in with your school account.'), findsOneWidget);

      await tester.enterText(find.byKey(const Key('login-email')), 'nurse@example.test');
      await tester.enterText(find.byKey(const Key('login-password')), 'wrong');
      await tapOn(tester, find.byKey(const Key('login-submit')));
      expect(find.text('Email or password is incorrect.'), findsOneWidget);

      await tester.enterText(find.byKey(const Key('login-password')), 'correct-password');
      await tapOn(tester, find.byKey(const Key('login-submit')));
      expect(find.text('Hello Riley'), findsOneWidget);
      for (final tab in ['Today', 'Students', 'Tasks', 'Inbox', 'More']) {
        expect(
          find.descendant(of: find.byType(NavigationBar), matching: find.text(tab)),
          findsOneWidget,
        );
      }
      expect(
        h.api.callsTo('POST /auth/login').last.body,
        containsPair('deviceLabel', 'Android app'),
      );

      await tapOn(tester, find.text('More'));
      await tapOn(tester, find.byKey(const Key('sign-out')));
      expect(find.text('Sign in with your school account.'), findsOneWidget);
      expect(await h.store.readRefreshToken(), isNull);
      expect(h.api.callsTo('POST /auth/logout'), hasLength(1));
    });

    testWidgets('when the session ends on the server the app returns to sign-in with a notice', (
      tester,
    ) async {
      final h = AppHarness();
      await h.pump(tester);
      expect(find.text('Hello Riley'), findsOneWidget);

      // The session is revoked elsewhere: the access token is refused and refresh fails.
      h.api.on(
        'GET $base/students',
        (_) => Reply.error(401, 'UNAUTHENTICATED', 'Sign in to continue.'),
      );
      await h.store.writeRefreshToken('revoked');
      await tapOn(tester, find.text('Students'));

      expect(find.text('Sign in with your school account.'), findsOneWidget);
      expect(find.text('Your session has ended. Please sign in again.'), findsOneWidget);
      expect(await h.store.readRefreshToken(), isNull);
    });

    testWidgets('offline at start keeps the session and offers a retry', (tester) async {
      final h = AppHarness()..api.offline = true;
      await h.pump(tester);
      expect(find.text('You appear to be offline'), findsOneWidget);
      expect(await h.store.readRefreshToken(), 'refresh-1');
      h.api.offline = false;
      await tapOn(tester, find.text('Try again'));
      expect(find.text('Hello Riley'), findsOneWidget);
    });

    testWidgets('a deep link to another school is refused', (tester) async {
      final h = AppHarness();
      await h.pump(tester);
      await go(tester, '/s/cccccccccccccccccccccccc/students');
      expect(find.text('That link is for a school you are not a member of.'), findsOneWidget);
    });
  });

  group('loading, empty and error states', () {
    testWidgets('students list: loading, then empty', (tester) async {
      final h = AppHarness();
      final gate = Completer<Reply>();
      h.api.on('GET $base/students', (_) => gate.future);
      await h.pump(tester);
      await tester.tap(find.text('Students'));
      await tester.pump(const Duration(milliseconds: 50));
      final semantics = tester.ensureSemantics();
      await tester.pump(const Duration(milliseconds: 500));
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      expect(find.bySemanticsLabel('Loading'), findsOneWidget);
      semantics.dispose();
      gate.complete(Reply.data([], meta: {'total': 0}));
      await settle(tester);
      expect(find.text('No students'), findsOneWidget);
    });

    testWidgets('students list: server error shows a retry that recovers', (tester) async {
      final h = AppHarness();
      var fail = true;
      h.api.on(
        'GET $base/students',
        (_) => fail
            ? Reply.error(500, 'INTERNAL', 'Something went wrong on our side.')
            : Reply.data([student()], meta: {'total': 1}),
      );
      await h.pump(tester);
      await tapOn(tester, find.text('Students'));
      expect(find.text('Something went wrong'), findsOneWidget);
      expect(find.text('Reference: req-1'), findsOneWidget);
      fail = false;
      await tapOn(tester, find.text('Try again'));
      expect(find.text('Ada Example'), findsOneWidget);
    });

    testWidgets('forbidden shows no retry', (tester) async {
      final h = AppHarness();
      h.api.on(
        'GET $base/tasks',
        (_) => Reply.error(403, 'FORBIDDEN', 'You do not have permission to do this.'),
      );
      await h.pump(tester);
      await tapOn(tester, find.text('Tasks'));
      expect(find.text('You do not have access to this'), findsOneWidget);
      expect(find.text('Try again'), findsNothing);
    });
  });

  group('flows', () {
    testWidgets('student plan → emergency mode → record a step', (tester) async {
      final h = AppHarness();
      h.api.on('GET $base/students/$studentId', (_) => Reply.data(student()));
      h.api.on('GET $base/students/$studentId/allergies', (_) => Reply.data([]));
      h.api.on(
        'GET $base/students/$studentId/plan',
        (_) => Reply.data({
          'current': {
            'versionNumber': 1,
            'approvedAt': '2026-01-01T00:00:00Z',
            'approvingAuthority': {'name': 'Dr. Example (FICTIONAL)'},
            'content': {
              'sections': [
                {
                  'key': 'response_steps',
                  'title': 'What to do',
                  'paragraphs': [
                    {'pid': 'p1', 'text': 'FICTIONAL: call emergency services.'},
                  ],
                },
              ],
            },
          },
        }),
      );
      h.api.on(
        'POST $base/emergency',
        (_) => Reply(201, {
          'data': {'incidentId': incidentId, 'joined': false},
        }),
      );
      final events = <Map<String, dynamic>>[
        {
          'type': 'started',
          'occurredAt': '2026-01-01T10:00:00Z',
          'recordedBy': {'name': 'Riley'},
          'text': '',
        },
      ];
      h.api.on(
        'GET $base/incidents/$incidentId/emergency',
        (_) => Reply.data({
          'incident': {
            'reference': 'INC-2026-000001',
            'status': 'active',
            'startedAt': '2026-01-01T10:00:00Z',
            'startedBy': {'name': 'Riley'},
            'student': student(),
            'events': events,
            'canRecord': true,
            'canEnd': true,
          },
          'plan': {
            'versionNumber': 1,
            'sections': [
              {
                'key': 'response_steps',
                'title': 'What to do',
                'paragraphs': [
                  {'pid': 'p1', 'text': 'FICTIONAL: call emergency services.'},
                ],
              },
            ],
          },
          'allergies': [
            {'allergen': 'Peanut', 'category': 'food'},
          ],
          'contacts': [],
        }),
      );
      h.api.on('POST $base/incidents/$incidentId/events', (c) {
        final b = c.body as Map;
        events.add({
          'type': b['type'],
          'occurredAt': '2026-01-01T10:01:00Z',
          'recordedBy': {'name': 'Riley'},
          'text': '',
        });
        return const Reply(201, {'data': {}});
      });

      await h.pump(tester);
      await go(tester, '/s/$fakeSchoolId/students/$studentId');
      expect(find.text('FICTIONAL: call emergency services.'), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('start-emergency')));
      expect(find.text('Ada Example'), findsOneWidget);
      await tapOn(tester, find.byKey(const Key('confirm-emergency')));

      expect(find.text('Verified allergies'), findsOneWidget);
      expect(find.text('FICTIONAL: call emergency services.'), findsOneWidget);
      await tapOn(tester, find.byKey(const Key('step-emergency_services_called')));
      final post = h.api.callsTo('POST $base/incidents/$incidentId/events').single.body as Map;
      expect(post['type'], 'emergency_services_called');
      expect(post['clientEventId'], matches(RegExp(r'^[0-9a-f-]{36}$')));
      expect(find.text('Emergency services called'), findsWidgets);
    });

    testWidgets('task: blocked needs a note, then completed', (tester) async {
      final h = AppHarness();
      var status = 'open';
      Map<String, dynamic> task() => {
        'id': taskId,
        'title': 'Check the first-aid kit (FICTIONAL)',
        'description': '',
        'status': status,
        'priority': 'medium',
        'dueDate': '2026-01-10',
        'overdue': false,
        'blockedReason': status == 'blocked' ? 'Waiting for supplies' : '',
        'owner': {'name': 'Riley'},
        'attachments': [],
        'can': {
          'changeStatus': true,
          'comment': true,
          'nextStatuses': status == 'open'
              ? ['in_progress', 'blocked', 'completed']
              : status == 'blocked'
              ? ['open', 'in_progress']
              : status == 'in_progress'
              ? ['completed']
              : [],
        },
      };
      h.api.on('GET $base/tasks/$taskId', (_) => Reply.data(task()));
      h.api.on('GET $base/tasks/$taskId/comments', (_) => Reply.data([]));
      h.api.on('GET $base/tasks/$taskId/history', (_) => Reply.data([]));
      h.api.on('POST $base/tasks/$taskId/status', (c) {
        status = (c.body as Map)['status'] as String;
        return Reply.data(task());
      });
      await h.pump(tester);
      await go(tester, '/s/$fakeSchoolId/tasks/$taskId');

      await tapOn(tester, find.byKey(const Key('move-blocked')));
      final confirm = find.byKey(const Key('status-confirm'));
      expect(tester.widget<FilledButton>(confirm).onPressed, isNull);
      await tester.enterText(find.byKey(const Key('status-note')), 'Waiting for supplies');
      await tester.pump();
      await tapOn(tester, confirm);
      expect(find.text('Waiting for supplies'), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('move-in_progress')));
      await tapOn(tester, find.byKey(const Key('status-confirm')));
      await tapOn(tester, find.byKey(const Key('move-completed')));
      await tapOn(tester, find.byKey(const Key('status-confirm')));
      final moves = h.api
          .callsTo('POST $base/tasks/$taskId/status')
          .map((c) => (c.body as Map)['status']);
      expect(moves, ['blocked', 'in_progress', 'completed']);
      expect(find.byKey(const Key('move-open')), findsNothing);
    });

    testWidgets('cafeteria review: AI draft is framed and only the person confirms', (
      tester,
    ) async {
      final h = AppHarness(
        roles: ['cafeteria'],
        permissions: ['cafeteria.review', 'cafeteria.decide', 'school.read'],
      );
      Map<String, dynamic>? confirmed;
      h.api.on(
        'GET $base/cafeteria/reviews/$reviewId',
        (_) => Reply.data({
          'id': reviewId,
          'status': confirmed == null ? 'ready_for_review' : 'confirmed',
          'createdAt': '2026-01-01T10:00:00Z',
          'aiDraft': {
            'productName': 'Bar',
            'ingredients': 'Oats, peanuts',
            'allergenStatement': '',
            'warnings': [],
            'possibleAllergens': [],
          },
          'aiRun': {'status': 'succeeded'},
          'confirmed': confirmed,
          'matches': confirmed == null
              ? []
              : [
                  {
                    'displayName': 'Ada E.',
                    'classroom': 'Room 21',
                    'allergen': 'Peanut',
                    'term': 'peanuts',
                  },
                ],
          'decisionId': null,
        }),
      );
      h.api.on('POST $base/cafeteria/reviews/$reviewId/confirm', (c) {
        final b = c.body as Map;
        if (b['acknowledgedAiDraft'] != true) {
          return Reply.error(
            422,
            'VALIDATION_FAILED',
            'Some fields are invalid.',
            details: [
              {'path': 'acknowledgedAiDraft', 'message': 'Confirm that you checked the AI draft.'},
            ],
          );
        }
        confirmed = {...b.cast<String, dynamic>(), 'confirmedAt': '2026-01-01T10:02:00Z'};
        return Reply.data({});
      });
      await h.pump(tester);
      await go(tester, '/s/$fakeSchoolId/cafeteria/reviews/$reviewId');

      expect(find.text('AI draft — not reviewed'), findsOneWidget);
      await tester.tap(find.text('Copy AI draft into the form'));
      await tester.pump();
      await tapOn(tester, find.byKey(const Key('confirm-readable')));
      await tapOn(tester, find.byKey(const Key('confirm-submit')));
      expect(find.text('Confirm that you checked the AI draft.'), findsOneWidget);

      await tapOn(tester, find.byKey(const Key('confirm-ack')));
      await tapOn(tester, find.byKey(const Key('confirm-submit')));
      expect(confirmed!['ingredientsText'], 'Oats, peanuts');
      expect(find.text('1 student allergy match(es)'), findsOneWidget);
      expect(find.byKey(const Key('decision-potential_allergen')), findsOneWidget);
    });
  });
}
