import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

/// A recorded request.
class Call {
  Call(this.method, this.path, this.headers, this.body, this.query);
  final String method;
  final String path;
  final Map<String, dynamic> headers;
  final Object? body;
  final Map<String, dynamic> query;

  String? get auth => headers['Authorization'] as String?;
  @override
  String toString() => '$method $path';
}

/// What a route handler returns.
class Reply {
  const Reply(this.status, [this.body]);
  final int status;
  final Object? body;

  static Reply data(Object? data, {Map<String, dynamic>? meta}) =>
      Reply(200, {'data': data, 'meta': ?meta});
  static Reply error(
    int status,
    String code,
    String message, {
    List<Map<String, String>>? details,
  }) => Reply(status, {
    'error': {'code': code, 'message': message, 'requestId': 'req-1', 'details': ?details},
  });
  static const empty = Reply(204);
}

typedef Handler = FutureOr<Reply> Function(Call call);

/// In-memory HTTP for the API client: routes are `METHOD /path` (path relative to /api/v1).
/// Unknown routes return 404. Set [offline] to simulate no connection.
class FakeApi implements HttpClientAdapter {
  final routes = <String, Handler>{};
  final calls = <Call>[];
  bool offline = false;

  void on(String route, Handler h) => routes[route] = h;

  List<Call> callsTo(String route) => calls.where((c) => '${c.method} ${c.path}' == route).toList();

  @override
  Future<ResponseBody> fetch(
    RequestOptions o,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    if (offline) {
      throw DioException.connectionError(requestOptions: o, reason: 'offline');
    }
    var path = o.uri.path;
    if (path.startsWith('/api/v1')) path = path.substring(7);
    Object? body = o.data;
    if (requestStream != null) {
      final bytes = await requestStream.expand((c) => c).toList();
      // JSON bodies are recorded as sent (decoded); raw uploads by their length.
      if (o.data is! Map && o.data is! List) body = bytes.length;
    }
    final call = Call(o.method, path, Map.of(o.headers), body, o.uri.queryParameters);
    calls.add(call);
    final h = routes['${o.method} $path'];
    final reply = h == null ? Reply.error(404, 'NOT_FOUND', 'Route not found.') : await h(call);
    if (reply.body == null) return ResponseBody.fromString('', reply.status);
    return ResponseBody.fromString(
      jsonEncode(reply.body),
      reply.status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// Login/refresh payload as the API returns it to a mobile client.
Map<String, dynamic> tokenPayload(
  String access,
  String refresh, {
  int expiresIn = 900,
  String userId = 'u1',
}) => {
  'accessToken': access,
  'expiresIn': expiresIn,
  'sessionId': '00000000-0000-4000-8000-000000000001',
  'refreshToken': refresh,
  'refreshExpiresAt': '2030-01-01T00:00:00.000Z',
  'user': {
    'id': userId,
    'email': 'nurse@example.test',
    'firstName': 'Riley',
    'lastName': 'Nurse (Fictional)',
    'platformRole': null,
  },
};

const fakeSchoolId = 'aaaaaaaaaaaaaaaaaaaaaaaa';

Map<String, dynamic> mePayload({List<String> roles = const ['nurse'], List<String>? permissions}) =>
    {
      'user': tokenPayload('', '')['user'],
      'memberships': [
        {
          'membershipId': 'bbbbbbbbbbbbbbbbbbbbbbbb',
          'school': {
            'id': fakeSchoolId,
            'name': 'Maple Grove Demo School (FICTIONAL)',
            'slug': 'demo',
            'timezone': 'America/Chicago',
            'status': 'active',
          },
          'roles': roles,
          'title': '',
          'permissions':
              permissions ??
              [
                'student.read',
                'plan.read',
                'incident.report',
                'task.update_own',
                'training.take',
                'school.read',
              ],
        },
      ],
    };
