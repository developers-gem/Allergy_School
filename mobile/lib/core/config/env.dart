/// Build-time configuration. Values come from `--dart-define` (or `--dart-define-from-file`
/// with one of the files in `mobile/config/`). Nothing here is a secret: the API keeps every
/// credential, and the app only knows where the API is.
class AppEnv {
  const AppEnv({required this.flavor, required this.apiBaseUrl, required this.pushEnabled});

  /// `dev` or `prod`.
  final String flavor;

  /// For example `https://api.example.org/api/v1`. Development defaults to the Android
  /// emulator's address for the host machine.
  final Uri apiBaseUrl;

  /// Whether to ask Firebase Cloud Messaging for a device token. Off unless the build provides
  /// the (public) Firebase app identifiers.
  final bool pushEnabled;

  bool get isProd => flavor == 'prod';

  /// The API origin (scheme, host, port), used to resolve relative upload URLs.
  Uri get apiOrigin => apiBaseUrl.replace(path: '', query: null);

  static AppEnv fromDefines() {
    const flavor = String.fromEnvironment('FLAVOR', defaultValue: 'dev');
    const base = String.fromEnvironment(
      'API_BASE_URL',
      defaultValue: 'http://10.0.2.2:4000/api/v1',
    );
    const push = bool.fromEnvironment('PUSH_ENABLED');
    final uri = Uri.parse(base);
    if (flavor == 'prod' && uri.scheme != 'https') {
      throw StateError('Production builds must use an https API_BASE_URL.');
    }
    return AppEnv(flavor: flavor, apiBaseUrl: uri, pushEnabled: push);
  }
}
