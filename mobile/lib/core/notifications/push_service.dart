import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

import '../networking/api_client.dart';
import '../networking/api_error.dart';

/// Where a tapped push notification should go. The payload carries only ids: the app fetches
/// the notification from the API (which checks access) before showing anything.
class PushTarget {
  const PushTarget({required this.schoolId, required this.notificationId, required this.type});
  final String schoolId;
  final String notificationId;
  final String type;

  /// Reads `{type, notificationId, schoolId}` from a push data payload; null if incomplete.
  static PushTarget? fromData(Map<String, dynamic> data) {
    final s = data['schoolId'];
    final n = data['notificationId'];
    final t = data['type'];
    final id = RegExp(r'^[a-f0-9]{24}$');
    if (s is! String || n is! String || !id.hasMatch(s) || !id.hasMatch(n)) return null;
    return PushTarget(schoolId: s, notificationId: n, type: t is String ? t : '');
  }

  /// The in-app route that resolves this notification.
  String get location => '/open/$schoolId/$notificationId';
}

abstract class PushService {
  /// Asks for permission (iOS), gets the device token and registers it for this session.
  Future<void> register(ApiClient api);

  /// Removes this device's token before sign-out, so the next person is not notified.
  Future<void> unregister(ApiClient api);

  /// Notifications the person tapped (including the one that launched the app).
  Stream<PushTarget> get opened;
}

/// Used when push is not configured (development, tests).
class NoopPushService implements PushService {
  @override
  Future<void> register(ApiClient api) async {}
  @override
  Future<void> unregister(ApiClient api) async {}
  @override
  Stream<PushTarget> get opened => const Stream.empty();
}

/// Firebase Cloud Messaging. The Firebase app identifiers are public configuration supplied
/// with `--dart-define`; no server key is ever in the app.
class FirebasePushService implements PushService {
  FirebasePushService(this._platform);

  final String _platform;
  final _opened = StreamController<PushTarget>.broadcast();
  String? _token;
  StreamSubscription<String>? _refreshSub;
  bool _ready = false;

  static const _options = FirebaseOptions(
    apiKey: String.fromEnvironment('FIREBASE_API_KEY'),
    appId: String.fromEnvironment('FIREBASE_APP_ID'),
    messagingSenderId: String.fromEnvironment('FIREBASE_SENDER_ID'),
    projectId: String.fromEnvironment('FIREBASE_PROJECT_ID'),
  );

  Future<void> _init() async {
    if (_ready) return;
    await Firebase.initializeApp(options: _options);
    FirebaseMessaging.onMessageOpenedApp.listen(_emit);
    final initial = await FirebaseMessaging.instance.getInitialMessage();
    if (initial != null) _emit(initial);
    _ready = true;
  }

  void _emit(RemoteMessage m) {
    final t = PushTarget.fromData(m.data);
    if (t != null) _opened.add(t);
  }

  @override
  Future<void> register(ApiClient api) async {
    try {
      await _init();
      final messaging = FirebaseMessaging.instance;
      await messaging.requestPermission();
      // The token arrives (and later changes) on onRegistered; each one is sent to the API
      // for the current session.
      await _refreshSub?.cancel();
      _refreshSub = messaging.onRegistered.listen((t) {
        _token = t;
        _send(api, t).catchError((Object _) {});
      });
      await messaging.register();
    } on ApiFailure {
      // Push is a convenience: in-app notifications still work without it.
    } on FirebaseException {
      // Same: no Google Play services, permission denied, and so on.
    }
  }

  Future<void> _send(ApiClient api, String token) =>
      api.post('/me/devices', body: {'token': token, 'platform': _platform});

  @override
  Future<void> unregister(ApiClient api) async {
    await _refreshSub?.cancel();
    final t = _token;
    if (t == null) return;
    try {
      await api.post('/me/devices/unregister', body: {'token': t});
    } on ApiFailure {
      // The server also stops pushing to a device once its session ends.
    }
  }

  @override
  Stream<PushTarget> get opened => _opened.stream;
}
