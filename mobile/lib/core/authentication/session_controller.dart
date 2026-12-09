import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../networking/api_error.dart';
import '../providers.dart';
import 'models.dart';

/// Where the app's session stands. Screens and the router read this; only
/// [SessionController] changes it.
sealed class SessionState {
  const SessionState();
}

/// Starting up: looking for a stored session.
class SessionRestoring extends SessionState {
  const SessionRestoring();
}

/// The stored session could not be checked (offline). The token is kept; the person can retry.
class SessionUnreachable extends SessionState {
  const SessionUnreachable(this.failure);
  final ApiFailure failure;
}

class SignedOut extends SessionState {
  const SignedOut({this.notice});

  /// Why the person was signed out, when it was not their choice (for example the session
  /// expired or was ended from another device).
  final String? notice;
}

class SignedIn extends SessionState {
  const SignedIn({required this.user, required this.memberships, required this.activeSchoolId});

  final AppUser user;
  final List<Membership> memberships;
  final String? activeSchoolId;

  Membership? get school {
    for (final m in memberships) {
      if (m.schoolId == activeSchoolId) return m;
    }
    return null;
  }

  SignedIn copyWith({List<Membership>? memberships, String? activeSchoolId}) => SignedIn(
    user: user,
    memberships: memberships ?? this.memberships,
    activeSchoolId: activeSchoolId ?? this.activeSchoolId,
  );
}

class SessionController extends Notifier<SessionState> {
  StreamSubscription<ApiFailure>? _ended;

  @override
  SessionState build() {
    final api = ref.watch(apiClientProvider);
    _ended = api.sessionEnded.listen((f) {
      state = SignedOut(notice: f.message);
    });
    ref.onDispose(() => _ended?.cancel());
    Future.microtask(restore);
    return const SessionRestoring();
  }

  Future<void> restore() async {
    state = const SessionRestoring();
    try {
      final tokens = await ref.read(apiClientProvider).restore();
      if (tokens == null) {
        state = const SignedOut();
        return;
      }
      await _loadMe(tokens.user);
    } on ApiFailure catch (f) {
      state = f.kind == FailureKind.sessionEnded
          ? SignedOut(notice: f.message)
          : SessionUnreachable(f);
    }
  }

  /// Signs in. Throws [ApiFailure] (for example `INVALID_CREDENTIALS`) for the form to show, or
  /// [MfaRequired] when a code from an authenticator app is needed next ([verifyMfa]).
  Future<void> login(String email, String password) async {
    final tokens = await ref
        .read(apiClientProvider)
        .login(email.trim(), password, deviceLabel: ref.read(deviceLabelProvider));
    await _loadMe(tokens.user);
  }

  /// Second sign-in step. Throws [ApiFailure]: `MFA_INVALID` (try again) or
  /// `MFA_CHALLENGE_EXPIRED` (start again with the password).
  Future<void> verifyMfa(String mfaToken, {String? code, String? recoveryCode}) async {
    final tokens = await ref
        .read(apiClientProvider)
        .verifyMfa(
          mfaToken,
          code: code,
          recoveryCode: recoveryCode,
          deviceLabel: ref.read(deviceLabelProvider),
        );
    await _loadMe(tokens.user);
  }

  Future<void> _loadMe(AppUser fallback) async {
    final me = await ref.read(apiClientProvider).get('/me') as Map<String, dynamic>;
    final user = AppUser.fromJson((me['user'] as Map).cast<String, dynamic>());
    final memberships = (me['memberships'] as List)
        .cast<Map<String, dynamic>>()
        .map(Membership.fromJson)
        .toList();
    final previous = state is SignedIn ? (state as SignedIn).activeSchoolId : null;
    final keep = memberships.any((m) => m.schoolId == previous);
    state = SignedIn(
      user: user,
      memberships: memberships,
      activeSchoolId: keep
          ? previous
          : (memberships.length == 1 ? memberships.first.schoolId : null),
    );
    unawaited(ref.read(pushServiceProvider).register(ref.read(apiClientProvider)));
  }

  /// Reloads `/me` (for example after roles changed).
  Future<void> reload() async {
    final s = state;
    if (s is SignedIn) await _loadMe(s.user);
  }

  void selectSchool(String schoolId) {
    final s = state;
    if (s is SignedIn && s.memberships.any((m) => m.schoolId == schoolId)) {
      state = s.copyWith(activeSchoolId: schoolId);
    }
  }

  Future<void> logout() async {
    final api = ref.read(apiClientProvider);
    await ref.read(pushServiceProvider).unregister(api);
    await api.logout();
    state = const SignedOut();
  }
}
