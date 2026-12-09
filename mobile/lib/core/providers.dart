import 'package:flutter/foundation.dart' show TargetPlatform, defaultTargetPlatform;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'authentication/session_controller.dart';
import 'authentication/token_store.dart';
import 'config/env.dart';
import 'networking/api_client.dart';
import 'notifications/push_service.dart';

/// Failed requests are not retried behind the person's back: the API client already refreshes
/// the session, and screens show the error with a "Try again" button.
Duration? noAutomaticRetry(int retryCount, Object error) => null;

/// Overridden in `main.dart` (and in tests).
final envProvider = Provider<AppEnv>((ref) => AppEnv.fromDefines());

final tokenStoreProvider = Provider<TokenStore>((ref) => SecureTokenStore());

/// `android` or `ios`: sent as `X-Client` and with the device token.
final clientTypeProvider = Provider<String>(
  (ref) => defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android',
);

/// Shown in the person's session list on the web ("Android app").
final deviceLabelProvider = Provider<String>(
  (ref) => ref.watch(clientTypeProvider) == 'ios' ? 'iOS app' : 'Android app',
);

final apiClientProvider = Provider<ApiClient>((ref) {
  final api = ApiClient(
    baseUrl: ref.watch(envProvider).apiBaseUrl,
    tokenStore: ref.watch(tokenStoreProvider),
    clientType: ref.watch(clientTypeProvider),
  );
  ref.onDispose(api.dispose);
  return api;
});

final pushServiceProvider = Provider<PushService>((ref) {
  final env = ref.watch(envProvider);
  return env.pushEnabled ? FirebasePushService(ref.watch(clientTypeProvider)) : NoopPushService();
});

final sessionProvider = NotifierProvider<SessionController, SessionState>(SessionController.new);

/// The active school membership; null when signed out or no school is chosen.
final currentSchoolProvider = Provider((ref) {
  final s = ref.watch(sessionProvider);
  return s is SignedIn ? s.school : null;
});
