import 'package:dio/dio.dart';

/// What went wrong, in terms a screen can act on.
enum FailureKind {
  /// No connection or the server did not answer in time.
  network,

  /// The session ended (expired, revoked, or the refresh token was reused). Sign in again.
  sessionEnded,

  /// Signed in, but this person may not do or see this.
  forbidden,

  notFound,

  /// The request was refused because of the input; see [ApiFailure.fieldErrors].
  validation,

  /// The server refused because of the current state (for example an emergency is active).
  conflict,

  rateLimited,
  server,
}

/// A typed failure built from the API's `{error: {code, message, details, requestId}}` envelope.
class ApiFailure implements Exception {
  const ApiFailure({
    required this.kind,
    required this.code,
    required this.message,
    this.status,
    this.requestId,
    this.fieldErrors = const {},
  });

  final FailureKind kind;
  final String code;
  final String message;
  final int? status;
  final String? requestId;

  /// Field path → message, from validation details.
  final Map<String, String> fieldErrors;

  static const networkMessage =
      'Could not reach Allergy School. Check your connection and try again.';

  factory ApiFailure.network() =>
      const ApiFailure(kind: FailureKind.network, code: 'NETWORK', message: networkMessage);

  factory ApiFailure.sessionEnded([String? message]) => ApiFailure(
    kind: FailureKind.sessionEnded,
    code: 'SESSION_ENDED',
    status: 401,
    message: message ?? 'Your session has ended. Please sign in again.',
  );

  factory ApiFailure.fromResponse(int status, Object? body) {
    String code = 'HTTP_$status';
    String message = 'Something went wrong. Try again.';
    String? requestId;
    final fields = <String, String>{};
    if (body is Map && body['error'] is Map) {
      final e = body['error'] as Map;
      code = (e['code'] as String?) ?? code;
      message = (e['message'] as String?) ?? message;
      requestId = e['requestId'] as String?;
      final details = e['details'];
      if (details is List) {
        for (final d in details) {
          if (d is Map && d['path'] is String && d['message'] is String) {
            fields.putIfAbsent(d['path'] as String, () => d['message'] as String);
          }
        }
      }
    }
    return ApiFailure(
      kind: _kindFor(status, code),
      code: code,
      message: message,
      status: status,
      requestId: requestId,
      fieldErrors: fields,
    );
  }

  factory ApiFailure.fromDio(DioException e) {
    if (e.error is ApiFailure) return e.error as ApiFailure;
    final res = e.response;
    if (res == null) return ApiFailure.network();
    return ApiFailure.fromResponse(res.statusCode ?? 0, res.data);
  }

  static FailureKind _kindFor(int status, String code) {
    if (status == 401) return FailureKind.sessionEnded;
    if (status == 403) return FailureKind.forbidden;
    if (status == 404) return FailureKind.notFound;
    if (status == 422 || status == 400) return FailureKind.validation;
    if (status == 409) return FailureKind.conflict;
    if (status == 429) return FailureKind.rateLimited;
    if (status >= 500) return FailureKind.server;
    return FailureKind.conflict;
  }

  @override
  String toString() => 'ApiFailure($code, $status): $message';
}

/// Thrown by sign-in when the account has two-step sign-in on: the password was right, and
/// [mfaToken] (valid for five minutes) is exchanged with a code at `POST /auth/mfa/verify`.
class MfaRequired implements Exception {
  const MfaRequired(this.mfaToken);
  final String mfaToken;
}
