import 'dart:typed_data';

import 'package:allergy_school/core/authentication/token_store.dart';
import 'package:allergy_school/core/networking/api_client.dart';
import 'package:allergy_school/core/networking/api_error.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fake_api.dart';

void main() {
  late FakeApi http;
  late MemoryTokenStore store;
  late DateTime now;
  late ApiClient api;
  var refreshes = 0;

  ApiClient client() => ApiClient(
    baseUrl: Uri.parse('https://api.example.test/api/v1'),
    tokenStore: store,
    clientType: 'android',
    adapter: http,
    clock: () => now,
  );

  setUp(() {
    http = FakeApi();
    store = MemoryTokenStore();
    now = DateTime.utc(2026, 1, 1, 12);
    refreshes = 0;
    http.on('POST /auth/login', (_) => Reply.data(tokenPayload('access-1', 'refresh-1')));
    http.on('POST /auth/refresh', (c) {
      refreshes++;
      final raw = (c.body as Map)['refreshToken'];
      if (raw == 'refresh-1') return Reply.data(tokenPayload('access-2', 'refresh-2'));
      return Reply.error(401, 'SESSION_REVOKED', 'Your session has ended. Please sign in again.');
    });
    http.on(
      'GET /me',
      (c) => c.auth == 'Bearer access-2' || c.auth == 'Bearer access-1'
          ? Reply.data({'ok': c.auth})
          : Reply.error(401, 'UNAUTHENTICATED', 'Sign in to continue.'),
    );
    api = client();
  });

  tearDown(() => api.dispose());

  test(
    'login sends X-Client, keeps the access token in memory and the refresh token in the store',
    () async {
      await api.login('nurse@example.test', 'pw', deviceLabel: 'Android app');
      final call = http.callsTo('POST /auth/login').single;
      expect(call.headers['X-Client'], 'android');
      expect(call.auth, isNull);
      expect(await store.readRefreshToken(), 'refresh-1');
      expect(api.hasAccessToken, isTrue);
      expect(await api.get('/me'), {'ok': 'Bearer access-1'});
    },
  );

  test('invalid credentials become a typed failure', () async {
    http.on(
      'POST /auth/login',
      (_) => Reply.error(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.'),
    );
    await expectLater(
      api.login('x@example.test', 'bad'),
      throwsA(isA<ApiFailure>().having((f) => f.code, 'code', 'INVALID_CREDENTIALS')),
    );
    expect(await store.readRefreshToken(), isNull);
  });

  test('a 401 refreshes once and retries the request', () async {
    await api.login('nurse@example.test', 'pw');
    http.on(
      'GET /me',
      (c) => c.auth == 'Bearer access-2'
          ? Reply.data({'ok': true})
          : Reply.error(401, 'UNAUTHENTICATED', 'Sign in to continue.'),
    );
    expect(await api.get('/me'), {'ok': true});
    expect(refreshes, 1);
    expect(await store.readRefreshToken(), 'refresh-2');
    expect(http.callsTo('GET /me'), hasLength(2));
  });

  test('concurrent 401s share a single refresh request (no token reuse)', () async {
    await api.login('nurse@example.test', 'pw');
    http.on(
      'GET /me',
      (c) => c.auth == 'Bearer access-2'
          ? Reply.data({'ok': true})
          : Reply.error(401, 'UNAUTHENTICATED', 'Sign in to continue.'),
    );
    final results = await Future.wait(List.generate(5, (_) => api.get('/me')));
    expect(results, everyElement({'ok': true}));
    expect(refreshes, 1);
  });

  test('refreshes before the access token expires, without a failed request first', () async {
    await api.login('nurse@example.test', 'pw');
    now = now.add(const Duration(seconds: 900 - 10)); // inside the 30 s margin
    expect(await api.get('/me'), {'ok': 'Bearer access-2'});
    expect(refreshes, 1);
    expect(http.callsTo('GET /me').single.auth, 'Bearer access-2');
  });

  test(
    'refresh-token reuse ends the session: store cleared, sessionEnded emitted, call fails',
    () async {
      await api.login('nurse@example.test', 'pw');
      // Another copy of the app already rotated refresh-1.
      await store.writeRefreshToken('refresh-stale');
      now = now.add(const Duration(hours: 1));
      final ended = expectLater(api.sessionEnded, emits(isA<ApiFailure>()));
      await expectLater(
        api.get('/me'),
        throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.sessionEnded)),
      );
      await ended;
      expect(await store.readRefreshToken(), isNull);
      expect(api.hasAccessToken, isFalse);
    },
  );

  test('a second 401 after a successful refresh ends the session', () async {
    await api.login('nurse@example.test', 'pw');
    http.on('GET /me', (_) => Reply.error(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
    final ended = expectLater(api.sessionEnded, emits(anything));
    await expectLater(api.get('/me'), throwsA(isA<ApiFailure>()));
    await ended;
    expect(await store.readRefreshToken(), isNull);
  });

  test('a network failure during refresh keeps the stored session', () async {
    await store.writeRefreshToken('refresh-1');
    http.offline = true;
    await expectLater(
      api.restore(),
      throwsA(isA<ApiFailure>().having((f) => f.kind, 'kind', FailureKind.network)),
    );
    expect(await store.readRefreshToken(), 'refresh-1');
    http.offline = false;
    final t = await api.restore();
    expect(t!.accessToken, 'access-2');
  });

  test('restore without a stored token returns null and makes no request', () async {
    expect(await api.restore(), isNull);
    expect(http.calls, isEmpty);
  });

  test('validation errors carry field messages and the request id', () async {
    await api.login('nurse@example.test', 'pw');
    http.on(
      'POST /things',
      (_) => Reply.error(
        422,
        'VALIDATION_FAILED',
        'Some fields are invalid.',
        details: [
          {'location': 'body', 'path': 'note', 'message': 'Say what is blocking it.'},
        ],
      ),
    );
    try {
      await api.post('/things', body: {});
      fail('expected a failure');
    } on ApiFailure catch (f) {
      expect(f.kind, FailureKind.validation);
      expect(f.fieldErrors, {'note': 'Say what is blocking it.'});
      expect(f.requestId, 'req-1');
    }
  });

  test('logout revokes on the server and forgets the session locally', () async {
    await api.login('nurse@example.test', 'pw');
    http.on('POST /auth/logout', (_) => Reply.empty);
    await api.logout();
    final call = http.callsTo('POST /auth/logout').single;
    expect(call.body, {'refreshToken': 'refresh-1'});
    expect(call.auth, 'Bearer access-1');
    expect(await store.readRefreshToken(), isNull);
    expect(api.hasAccessToken, isFalse);
  });

  test(
    'signed uploads resolve relative URLs against the API origin and send no access token',
    () async {
      await api.login('nurse@example.test', 'pw');
      http.on('PUT /storage/objects/abc', (_) => Reply.empty);
      await api.putSigned('/api/v1/storage/objects/abc', Uint8List.fromList([1, 2, 3]), {
        'Content-Type': 'image/jpeg',
      });
      final call = http.callsTo('PUT /storage/objects/abc').single;
      expect(call.auth, isNull);
      expect(call.body, 3);
    },
  );
}
