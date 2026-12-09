// ignore: unused_import
import 'package:intl/intl.dart' as intl;

import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get appTitle => 'Allergy School';

  @override
  String get signInPrompt => 'Sign in with your school account.';

  @override
  String get emailLabel => 'Email';

  @override
  String get emailRequired => 'Enter your email address.';

  @override
  String get passwordLabel => 'Password';

  @override
  String get passwordRequired => 'Enter your password.';

  @override
  String get showPassword => 'Show password';

  @override
  String get hidePassword => 'Hide password';

  @override
  String get signIn => 'Sign in';

  @override
  String get signingIn => 'Signing in…';

  @override
  String get accountHelp =>
      'Forgot your password or need an account? Use the Allergy School website.';

  @override
  String get privacyCover => 'Allergy School is hidden while the app is in the background.';

  @override
  String callNumber(String name) {
    return 'Call $name';
  }

  @override
  String callFailed(String phone) {
    return 'This device cannot place calls. The number is $phone.';
  }

  @override
  String get photoUnavailable =>
      'The photo cannot be shown. It may have been removed or blocked by the virus scan.';

  @override
  String get photoLoading => 'Loading photo';

  @override
  String get mfaTitle => 'Two-step sign-in';

  @override
  String get mfaCodePrompt => 'Enter the 6-digit code from your authenticator app.';

  @override
  String get mfaRecoveryPrompt =>
      'Enter one of the recovery codes you saved. Each code works once.';

  @override
  String get mfaCodeLabel => 'Code';

  @override
  String get mfaRecoveryLabel => 'Recovery code';

  @override
  String get mfaVerify => 'Verify and sign in';

  @override
  String get mfaUseRecovery => 'Use a recovery code';

  @override
  String get mfaUseApp => 'Use a code from the app instead';

  @override
  String get mfaStartAgain => 'Start again';
}
