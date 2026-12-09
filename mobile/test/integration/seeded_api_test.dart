// End-to-end tests of the app's API layer against the real, seeded development API.
//
//   cd server && node scripts/e2e-api.js        # in another terminal
//   cd mobile && E2E_API_URL=http://localhost:4100/api/v1 flutter test test/integration
//
// Skipped when E2E_API_URL is not set. All accounts and records are fictional seed data.
@Tags(['integration'])
library;

import 'dart:convert';
import 'dart:io';

import 'package:allergy_school/core/authentication/token_store.dart';
import 'package:allergy_school/core/networking/api_client.dart';
import 'package:allergy_school/core/networking/api_error.dart';
import 'package:allergy_school/core/networking/queries.dart';
import 'package:allergy_school/features/cafeteria/data/cafeteria_repository.dart';
import 'package:allergy_school/features/emergency/data/emergency_repository.dart';
import 'package:allergy_school/features/tasks/data/tasks_repository.dart';
import 'package:flutter_test/flutter_test.dart';

final _url = Platform.environment['E2E_API_URL'];
// Development-only password of the fictional seed accounts (see server/scripts/e2e-api.js).
const _password = 'e2e-only-password-not-secret';

/// A 1×1 JPEG, so the upload passes the server's type check.
final _jpeg = base64Decode(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////'
  '////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
);

class Signed {
  Signed(this.api, this.schoolId, this.userId);
  final ApiClient api;
  final String schoolId;
  final String userId;
  String get base => '/schools/$schoolId';
}

final _clients = <ApiClient>[];

ApiClient _client({TokenStore? store, DateTime Function()? clock}) {
  final c = ApiClient(
    baseUrl: Uri.parse(_url!),
    tokenStore: store ?? MemoryTokenStore(),
    clientType: 'android',
    clock: clock,
  );
  _clients.add(c);
  return c;
}

Future<Signed> signIn(String who, {TokenStore? store, DateTime Function()? clock}) async {
  final api = _client(store: store, clock: clock);
  final t = await api.login('$who@example.test', _password, deviceLabel: 'Integration test');
  final me = asMap(await api.get('/me'));
  final school = me.l('memberships').first.m('school').s('id');
  return Signed(api, school, t.user.id);
}

Future<String> studentId(Signed s, String q) async =>
    asMaps((await s.api.getEnvelope('${s.base}/students', query: {'q': q}))['data']).first.s('id');

void main() {
  final skip = _url == null ? 'Set E2E_API_URL to run against the seeded API.' : null;

  tearDownAll(() {
    for (final c in _clients) {
      c.dispose();
    }
  });

  test(
    'sign in → approved plan → emergency mode step (plan assistant refused meanwhile)',
    () async {
      final teacher = await signIn('teacher');
      final ada = await studentId(teacher, 'Ada');
      final plan = asMap(await teacher.api.get('${teacher.base}/students/$ada/plan'));
      expect(plan.m('current').s('status'), 'approved');

      final repo = EmergencyRepository(teacher.api, teacher.schoolId);
      final found = await repo.search('Ada');
      expect(found.map((s) => s.s('id')), contains(ada));
      final incidentId = await repo.start(ada, 'Room 21');
      var view = await repo.view(incidentId);
      expect(view.m('incident').s('status'), 'active');
      expect(view.mn('plan'), isNotNull, reason: 'emergency mode shows the approved plan');
      expect(view.l('allergies').map((a) => a.s('allergen')), contains('Peanut'));

      await repo.record(incidentId, 'emergency_services_called');
      view = await repo.view(incidentId);
      expect(
        view.m('incident').l('events').map((e) => e.s('type')),
        contains('emergency_services_called'),
      );

      // The plan assistant is refused while the emergency is active.
      await expectLater(
        teacher.api.post(
          '${teacher.base}/staff-plan-questions',
          body: {'studentId': ada, 'question': 'What now?'},
        ),
        throwsA(isA<ApiFailure>().having((f) => f.code, 'code', 'INCIDENT_ACTIVE')),
      );

      await repo.end(incidentId, '');
      view = await repo.view(incidentId);
      expect(view.m('incident').s('status'), 'ended');

      // Afterwards it answers with an unreviewed, cited draft that is not an official record.
      final q = asMap(
        await teacher.api.post(
          '${teacher.base}/staff-plan-questions',
          body: {'studentId': ada, 'question': 'What are the warning signs?'},
        ),
      );
      expect(q.m('question').s('status'), 'private_draft');
      expect(q.m('question').mn('draft'), isNotNull);
      expect(q.m('question').mn('review'), isNull);
    },
    skip: skip,
  );

  test(
    'cafeteria: photo → signed upload → unreviewed AI draft → person confirms → server decision',
    () async {
      final caf = await signIn('cafeteria');
      final repo = CafeteriaRepository(caf.api, caf.schoolId);
      final fileId = await repo.uploadLabelPhoto(
        _jpeg,
        mimeType: 'image/jpeg',
        filename: 'label.jpg',
      );
      final review = await repo.createLabel(
        source: 'photo',
        productName: 'Test bar (FICTIONAL)',
        imageFileId: fileId,
      );
      expect(review.s('status'), 'ready_for_review');
      expect(review.mn('aiDraft'), isNotNull);
      expect(review.mn('confirmed'), isNull, reason: 'an AI draft is never confirmed by itself');
      expect(review.l('matches'), isEmpty, reason: 'nothing is matched before a person confirms');

      // The server insists the person checked the AI draft.
      await expectLater(
        repo.confirm(
          review.s('id'),
          productName: 'Test bar',
          ingredientsText: 'Oats, peanuts',
          allergenStatement: 'Contains peanuts',
          readable: true,
          acknowledgedAiDraft: false,
        ),
        throwsA(
          isA<ApiFailure>().having(
            (f) => f.fieldErrors.keys,
            'fields',
            contains('acknowledgedAiDraft'),
          ),
        ),
      );
      final confirmed = await repo.confirm(
        review.s('id'),
        productName: 'Test bar',
        ingredientsText: 'Oats, peanuts',
        allergenStatement: 'Contains peanuts',
        readable: true,
        acknowledgedAiDraft: true,
      );
      expect(confirmed.l('matches').map((m) => m.s('allergen')), contains('Peanut'));

      // The server, not the app, refuses an outcome that contradicts the matches.
      await expectLater(
        repo.decide(review.s('id'), 'no_allergen_identified', '', CafeteriaRepository.newKey()),
        throwsA(isA<ApiFailure>().having((f) => f.code, 'code', 'MATCHES_PRESENT')),
      );
      final key = CafeteriaRepository.newKey();
      final d = await repo.decide(review.s('id'), 'potential_allergen', '', key);
      expect(d.s('reference'), startsWith('CAF-'));
      final again = await repo.decide(review.s('id'), 'potential_allergen', '', key);
      expect(again.s('id'), d.s('id'), reason: 'a retried decision is recorded once');
    },
    skip: skip,
  );

  test(
    'task: blocked (with a reason) → in progress → completed, with a comment and a photo',
    () async {
      final teacher = await signIn('teacher');
      final admin = await signIn('school.admin');
      // Administrators assign tasks; this one goes to the teacher (fictional).
      final due = DateTime.now().add(const Duration(days: 7)).toIso8601String().substring(0, 10);
      final created = asMap(
        await admin.api.post(
          '${admin.base}/tasks',
          body: {
            'title': 'Restock the classroom first-aid kit (FICTIONAL)',
            'ownerId': teacher.userId,
            'priority': 'medium',
            'dueDate': due,
          },
        ),
      );
      final tasks = asMaps(
        (await teacher.api.getEnvelope(
          '${teacher.base}/tasks',
          query: {'ownerId': 'me', 'status': 'active'},
        ))['data'],
      );
      final task = tasks.firstWhere((t) => t.s('id') == created.s('id'));
      final repo = TasksRepository(teacher.api, teacher.schoolId);

      await expectLater(
        repo.setStatus(task.s('id'), 'blocked', ''),
        throwsA(isA<ApiFailure>().having((f) => f.fieldErrors.keys, 'fields', contains('note'))),
      );
      var t = await repo.setStatus(task.s('id'), 'blocked', 'Waiting for supplies (FICTIONAL)');
      expect(t.s('status'), 'blocked');
      expect(
        t.m('can').ls('nextStatuses'),
        isNot(contains('completed')),
        reason: 'the server lists the allowed moves',
      );
      await repo.comment(task.s('id'), 'Supplies ordered.');
      await repo.attachPhoto(task.s('id'), _jpeg, 'photo.jpg');
      t = await repo.setStatus(task.s('id'), 'in_progress', '');
      t = await repo.setStatus(task.s('id'), 'completed', 'Kit restocked.');
      expect(t.s('status'), 'completed');
      final detail = await repo.task(task.s('id'));
      expect(detail.l('attachments'), hasLength(1));
      final history = asMaps(
        await teacher.api.get('${teacher.base}/tasks/${task.s('id')}/history'),
      );
      expect(
        history.map((h) => h.s('action')),
        containsAll(['status_changed', 'commented', 'attachment_added']),
      );
    },
    skip: skip,
  );

  test('briefing: nurse approves and sends it; the teacher reads and acknowledges', () async {
    final nurse = await signIn('nurse');
    final teacher = await signIn('teacher');
    final ada = await studentId(nurse, 'Ada');
    final created = asMap(
      await nurse.api.post(
        '${nurse.base}/staff-briefings',
        body: {'studentId': ada, 'targetRole': 'Classroom teacher', 'useAi': true},
      ),
    );
    final id = created.m('briefing').s('id');
    await nurse.api.post(
      '${nurse.base}/staff-briefings/$id/approve',
      body: {'confirmedNurse': true},
    );
    await nurse.api.post(
      '${nurse.base}/staff-briefings/$id/distribute',
      body: {
        'userIds': [teacher.userId],
      },
    );

    final inbox = asMaps(
      (await teacher.api.getEnvelope('${teacher.base}/staff-briefings/inbox'))['data'],
    );
    expect(inbox.map((b) => b.s('id')), contains(id));
    final before = asMap(await teacher.api.get('${teacher.base}/staff-briefings/$id'));
    expect(before.m('can').b('acknowledge'), isTrue);
    await teacher.api.post('${teacher.base}/staff-briefings/$id/acknowledge');
    final after = asMap(await teacher.api.get('${teacher.base}/staff-briefings/$id'));
    expect(after.sn('acknowledgedAt'), isNotNull);
    expect(after.m('can').b('acknowledge'), isFalse);

    // The teacher was notified; the notification resolves only for its owner.
    final notes = asMaps((await teacher.api.getEnvelope('${teacher.base}/notifications'))['data']);
    final n = notes.firstWhere((n) => n.s('link').contains(id));
    expect(
      asMap(await teacher.api.get('${teacher.base}/notifications/${n.s('id')}')).s('id'),
      n.s('id'),
    );
    await expectLater(
      nurse.api.get('${nurse.base}/notifications/${n.s('id')}'),
      throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.notFound)),
    );
  }, skip: skip);

  test('session expiry: proactive refresh, then refresh-token reuse ends the session', () async {
    var now = DateTime.now();
    final store = MemoryTokenStore();
    final s = await signIn('teacher', store: store, clock: () => now);
    final first = await store.readRefreshToken();

    // 20 minutes later the 15-minute access token has expired: the client refreshes first.
    now = now.add(const Duration(minutes: 20));
    expect(asMap(await s.api.get('/me')).m('user').s('email'), 'teacher@example.test');
    expect(await store.readRefreshToken(), isNot(first));

    // A stolen copy of the old refresh token is replayed: the server ends the whole session.
    final thief = _client(store: MemoryTokenStore(first));
    await expectLater(
      thief.restore(),
      throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.sessionEnded)),
    );

    // The real app's next refresh fails too, and it signs the person out.
    now = now.add(const Duration(minutes: 20));
    final ended = expectLater(s.api.sessionEnded, emits(isA<ApiFailure>()));
    await expectLater(
      s.api.get('/me'),
      throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.sessionEnded)),
    );
    await ended;
    expect(await store.readRefreshToken(), isNull);
  }, skip: skip);

  test('push: a device token is registered for the session and removed on request', () async {
    final s = await signIn('guardian');
    const token = 'integration-test-device-token-0123456789';
    await s.api.post('/me/devices', body: {'token': token, 'platform': 'android'});
    await s.api.post('/me/devices/unregister', body: {'token': token});
    await s.api.logout();
    expect(s.api.hasAccessToken, isFalse);
  }, skip: skip);
}
