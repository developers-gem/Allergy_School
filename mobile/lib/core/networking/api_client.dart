import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../authentication/models.dart';
import '../authentication/token_store.dart';
import 'api_error.dart';

/// HTTP client for `/api/v1`.
///
/// * Sends `X-Client: android|ios`, so the server returns the refresh token in the body.
/// * Keeps the access token in memory only; the refresh token is in [TokenStore].
/// * Refreshes before the access token expires and once on a 401, with a single request in
///   flight however many calls are waiting (the server treats a reused refresh token as theft
///   and ends the session).
/// * When the session cannot be refreshed (expired, revoked or reuse detected) it clears the
///   stored token and emits on [sessionEnded].
class ApiClient {
  ApiClient({
    required Uri baseUrl,
    required TokenStore tokenStore,
    required String clientType,
    HttpClientAdapter? adapter,
    DateTime Function()? clock,
    Duration timeout = const Duration(seconds: 20),
  }) : _store = tokenStore,
       _clock = clock ?? DateTime.now,
       _origin = baseUrl.replace(path: '', query: null) {
    BaseOptions options() => BaseOptions(
      baseUrl: baseUrl.toString(),
      connectTimeout: timeout,
      receiveTimeout: timeout,
      sendTimeout: timeout,
      headers: {'X-Client': clientType, 'Accept': 'application/json'},
      contentType: Headers.jsonContentType,
    );
    _dio = Dio(options());
    _bare = Dio(options());
    _uploads = Dio(BaseOptions(connectTimeout: timeout, sendTimeout: const Duration(minutes: 2)));
    if (adapter != null) {
      _dio.httpClientAdapter = adapter;
      _bare.httpClientAdapter = adapter;
      _uploads.httpClientAdapter = adapter;
    }
    _dio.interceptors.add(InterceptorsWrapper(onRequest: _onRequest, onError: _onError));
  }

  /// Refresh this long before the access token's expiry, so a request never races it.
  static const refreshMargin = Duration(seconds: 30);

  final TokenStore _store;
  final DateTime Function() _clock;
  final Uri _origin;
  late final Dio _dio;
  late final Dio _bare;
  late final Dio _uploads;

  String? _accessToken;
  DateTime? _accessExpiresAt;
  String? _sessionId;
  Future<AuthTokens>? _refreshing;
  final _sessionEnded = StreamController<ApiFailure>.broadcast();
  final _tokens = StreamController<AuthTokens>.broadcast();

  /// Emits when the session is over and the person must sign in again.
  Stream<ApiFailure> get sessionEnded => _sessionEnded.stream;

  /// Emits after every sign-in and refresh (the user record may have changed).
  Stream<AuthTokens> get tokensIssued => _tokens.stream;

  bool get hasAccessToken => _accessToken != null;
  String? get sessionId => _sessionId;

  // ---- Session ------------------------------------------------------------------------------

  Future<AuthTokens> login(String email, String password, {String? deviceLabel}) async {
    final res = await _send(
      () => _bare.post(
        '/auth/login',
        data: {'email': email, 'password': password, 'deviceLabel': ?deviceLabel},
      ),
    );
    final data = _data(res) as Map<String, dynamic>;
    // Two-step sign-in: no tokens yet. The caller asks for a code and calls [verifyMfa].
    if (data['mfaRequired'] == true) throw MfaRequired(data['mfaToken'] as String);
    final tokens = AuthTokens.fromJson(data);
    await _accept(tokens);
    return tokens;
  }

  /// Second sign-in step: a code from the authenticator app, or a single-use recovery code.
  Future<AuthTokens> verifyMfa(
    String mfaToken, {
    String? code,
    String? recoveryCode,
    String? deviceLabel,
  }) async {
    final res = await _send(
      () => _bare.post(
        '/auth/mfa/verify',
        data: {
          'mfaToken': mfaToken,
          'code': ?code,
          'recoveryCode': ?recoveryCode,
          'deviceLabel': ?deviceLabel,
        },
      ),
    );
    final tokens = AuthTokens.fromJson(_data(res) as Map<String, dynamic>);
    await _accept(tokens);
    return tokens;
  }

  /// Uses the stored refresh token to start a session. Returns null when there is none.
  Future<AuthTokens?> restore() async {
    if (await _store.readRefreshToken() == null) return null;
    return refresh();
  }

  /// Rotates the refresh token. Concurrent callers share one request.
  Future<AuthTokens> refresh() =>
      _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);

  Future<AuthTokens> _doRefresh() async {
    final raw = await _store.readRefreshToken();
    if (raw == null) throw await _endSession(ApiFailure.sessionEnded());
    try {
      final res = await _bare.post('/auth/refresh', data: {'refreshToken': raw});
      final tokens = AuthTokens.fromJson(_data(res) as Map<String, dynamic>);
      await _accept(tokens);
      return tokens;
    } on DioException catch (e) {
      final failure = ApiFailure.fromDio(e);
      // A network problem keeps the session: the person may simply be offline.
      if (failure.kind == FailureKind.network || failure.kind == FailureKind.server) {
        throw failure;
      }
      throw await _endSession(ApiFailure.sessionEnded(failure.message));
    }
  }

  /// Ends this session on the server (best effort) and forgets it here.
  Future<void> logout() async {
    final raw = await _store.readRefreshToken();
    try {
      await _bare.post(
        '/auth/logout',
        data: {'refreshToken': ?raw},
        options: Options(
          headers: {if (_accessToken != null) 'Authorization': 'Bearer $_accessToken'},
        ),
      );
    } on DioException {
      // Offline: the refresh token is still forgotten locally and expires on the server.
    }
    await _clear();
  }

  Future<void> _accept(AuthTokens t) async {
    await _store.writeRefreshToken(t.refreshToken);
    _accessToken = t.accessToken;
    _accessExpiresAt = _clock().add(Duration(seconds: t.expiresIn));
    _sessionId = t.sessionId;
    _tokens.add(t);
  }

  Future<void> _clear() async {
    _accessToken = null;
    _accessExpiresAt = null;
    _sessionId = null;
    await _store.clear();
  }

  Future<ApiFailure> _endSession(ApiFailure failure) async {
    final hadSession = _accessToken != null || await _store.readRefreshToken() != null;
    await _clear();
    if (hadSession) _sessionEnded.add(failure);
    return failure;
  }

  // ---- Interceptor --------------------------------------------------------------------------

  bool get _accessExpiring {
    final exp = _accessExpiresAt;
    return exp == null || !_clock().isBefore(exp.subtract(refreshMargin));
  }

  Future<void> _onRequest(RequestOptions options, RequestInterceptorHandler handler) async {
    try {
      if (_accessToken == null || _accessExpiring) await refresh();
    } on ApiFailure catch (f) {
      return handler.reject(DioException(requestOptions: options, error: f));
    }
    options.headers['Authorization'] = 'Bearer $_accessToken';
    handler.next(options);
  }

  Future<void> _onError(DioException err, ErrorInterceptorHandler handler) async {
    final options = err.requestOptions;
    if (err.response?.statusCode != 401 || options.extra['retried'] == true) {
      return handler.next(err);
    }
    // The server rejected the access token (for example after a password change elsewhere).
    // Refresh once and retry; a second 401 is final.
    final sent = options.headers['Authorization'];
    try {
      if (sent == 'Bearer $_accessToken') await refresh();
      options.extra['retried'] = true;
      options.headers['Authorization'] = 'Bearer $_accessToken';
      final res = await _dio.fetch<dynamic>(options);
      return handler.resolve(res);
    } on ApiFailure catch (f) {
      return handler.reject(DioException(requestOptions: options, error: f));
    } on DioException catch (e) {
      if (e.response?.statusCode == 401) {
        final f = await _endSession(ApiFailure.fromDio(e));
        return handler.reject(DioException(requestOptions: options, error: f));
      }
      return handler.reject(e);
    }
  }

  // ---- Requests -----------------------------------------------------------------------------

  /// GET and return the `data` member of the envelope.
  Future<dynamic> get(String path, {Map<String, dynamic>? query}) async =>
      _data(await _send(() => _dio.get<dynamic>(path, queryParameters: _clean(query))));

  /// GET and return the whole envelope (`data` and `meta`), for paged lists.
  Future<Map<String, dynamic>> getEnvelope(String path, {Map<String, dynamic>? query}) async {
    final res = await _send(() => _dio.get<dynamic>(path, queryParameters: _clean(query)));
    return (res.data as Map).cast<String, dynamic>();
  }

  /// POST and return the `data` member, or null for 204.
  Future<dynamic> post(String path, {Object? body}) async =>
      _data(await _send(() => _dio.post<dynamic>(path, data: body)));

  Future<dynamic> patch(String path, {Object? body}) async =>
      _data(await _send(() => _dio.patch<dynamic>(path, data: body)));

  Future<dynamic> delete(String path) async => _data(await _send(() => _dio.delete<dynamic>(path)));

  /// Reads bytes from a signed download URL (from `POST /files/:id/download-url`). Like
  /// [putSigned], the URL may be relative to the API origin and no access token is sent. The
  /// bytes are kept in memory only; nothing is written to the device's storage.
  Future<Uint8List> getSigned(String url) async {
    final res = await _send(
      () => _uploads.get<List<int>>(
        _origin.resolve(url).toString(),
        options: Options(responseType: ResponseType.bytes),
      ),
    );
    return Uint8List.fromList(res.data ?? const []);
  }

  /// Sends bytes to a signed upload URL from `POST /files`. The URL may be relative to the API
  /// origin (local storage in development) or absolute (object storage). It carries its own
  /// signature, so no access token is sent with it.
  Future<void> putSigned(
    String url,
    Uint8List bytes,
    Map<String, String> headers, {
    String method = 'PUT',
  }) async {
    final target = _origin.resolve(url);
    await _send(
      () => _uploads.request<dynamic>(
        target.toString(),
        data: Stream.fromIterable([bytes]),
        options: Options(
          method: method,
          headers: {...headers, Headers.contentLengthHeader: bytes.length},
        ),
      ),
    );
  }

  Future<Response<dynamic>> _send(Future<Response<dynamic>> Function() call) async {
    try {
      return await call();
    } on DioException catch (e) {
      throw ApiFailure.fromDio(e);
    }
  }

  static dynamic _data(Response<dynamic> res) {
    final body = res.data;
    if (body is Map && body.containsKey('data')) return body['data'];
    return null;
  }

  static Map<String, dynamic>? _clean(Map<String, dynamic>? q) {
    if (q == null) return null;
    return {
      for (final e in q.entries)
        if (e.value != null && e.value != '') e.key: e.value,
    };
  }

  void dispose() {
    _sessionEnded.close();
    _tokens.close();
    _dio.close();
    _bare.close();
    _uploads.close();
  }
}
