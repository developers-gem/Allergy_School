import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/authentication/session_controller.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/providers.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../l10n/app_localizations.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  bool _obscure = true;
  ApiFailure? _failure;
  String? _mfaToken;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() {
      _busy = true;
      _failure = null;
    });
    try {
      await ref.read(sessionProvider.notifier).login(_email.text, _password.text);
    } on MfaRequired catch (m) {
      _password.clear();
      if (mounted) setState(() => _mfaToken = m.mfaToken);
    } on ApiFailure catch (f) {
      if (mounted) setState(() => _failure = f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final notice = session is SignedOut ? session.notice : null;
    final t = Theme.of(context).textTheme;
    final l10n = AppLocalizations.of(context);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(Space.xl),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: _mfaToken != null
                  ? MfaStep(
                      mfaToken: _mfaToken!,
                      onRestart: (failure) => setState(() {
                        _mfaToken = null;
                        _failure = failure;
                      }),
                    )
                  : AutofillGroup(
                      child: Form(
                        key: _form,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Semantics(
                              header: true,
                              child: Text(
                                l10n.appTitle,
                                style: t.headlineSmall?.copyWith(
                                  fontWeight: FontWeight.w700,
                                  color: AppColors.navy800,
                                ),
                              ),
                            ),
                            const SizedBox(height: Space.xs),
                            Text(
                              l10n.signInPrompt,
                              style: t.bodyMedium?.copyWith(color: AppColors.textMuted),
                            ),
                            const SizedBox(height: Space.xl),
                            if (notice != null) ...[
                              Notice(text: notice, tone: Tone.amber),
                              const SizedBox(height: Space.lg),
                            ],
                            if (_failure != null) ...[
                              Semantics(
                                liveRegion: true,
                                child: Notice(text: _failure!.message, tone: Tone.red),
                              ),
                              const SizedBox(height: Space.lg),
                            ],
                            TextFormField(
                              key: const Key('login-email'),
                              controller: _email,
                              decoration: InputDecoration(labelText: l10n.emailLabel),
                              keyboardType: TextInputType.emailAddress,
                              autofillHints: const [AutofillHints.username, AutofillHints.email],
                              textInputAction: TextInputAction.next,
                              validator: (v) =>
                                  (v == null || !v.contains('@')) ? l10n.emailRequired : null,
                            ),
                            const SizedBox(height: Space.md),
                            TextFormField(
                              key: const Key('login-password'),
                              controller: _password,
                              decoration: InputDecoration(
                                labelText: l10n.passwordLabel,
                                suffixIcon: IconButton(
                                  tooltip: _obscure ? l10n.showPassword : l10n.hidePassword,
                                  icon: Icon(
                                    _obscure
                                        ? Icons.visibility_outlined
                                        : Icons.visibility_off_outlined,
                                  ),
                                  onPressed: () => setState(() => _obscure = !_obscure),
                                ),
                              ),
                              obscureText: _obscure,
                              autofillHints: const [AutofillHints.password],
                              onFieldSubmitted: (_) => _submit(),
                              validator: (v) =>
                                  (v == null || v.isEmpty) ? l10n.passwordRequired : null,
                            ),
                            const SizedBox(height: Space.xl),
                            FilledButton(
                              key: const Key('login-submit'),
                              onPressed: _busy ? null : _submit,
                              child: Text(_busy ? l10n.signingIn : l10n.signIn),
                            ),
                            const SizedBox(height: Space.lg),
                            Text(
                              l10n.accountHelp,
                              style: t.bodySmall?.copyWith(color: AppColors.textMuted),
                              textAlign: TextAlign.center,
                            ),
                          ],
                        ),
                      ),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The second sign-in step: a 6-digit code from an authenticator app, or a recovery code.
class MfaStep extends ConsumerStatefulWidget {
  const MfaStep({super.key, required this.mfaToken, required this.onRestart});

  final String mfaToken;

  /// Back to the password form, with the reason when the step timed out.
  final void Function(ApiFailure? failure) onRestart;

  @override
  ConsumerState<MfaStep> createState() => _MfaStepState();
}

class _MfaStepState extends ConsumerState<MfaStep> {
  final _code = TextEditingController();
  bool _recovery = false;
  bool _busy = false;
  ApiFailure? _failure;

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  bool get _valid => _recovery
      ? _code.text.replaceAll(RegExp(r'[^A-Za-z0-9]'), '').length >= 8
      : RegExp(r'^\d{6}$').hasMatch(_code.text);

  Future<void> _submit() async {
    if (!_valid) return;
    setState(() {
      _busy = true;
      _failure = null;
    });
    try {
      await ref
          .read(sessionProvider.notifier)
          .verifyMfa(
            widget.mfaToken,
            code: _recovery ? null : _code.text,
            recoveryCode: _recovery ? _code.text : null,
          );
    } on ApiFailure catch (f) {
      if (f.code == 'MFA_CHALLENGE_EXPIRED' || f.code == 'INVALID_CREDENTIALS') {
        widget.onRestart(f);
        return;
      }
      _code.clear();
      if (mounted) setState(() => _failure = f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final l10n = AppLocalizations.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          header: true,
          child: Text(
            l10n.mfaTitle,
            style: t.headlineSmall?.copyWith(fontWeight: FontWeight.w700, color: AppColors.navy800),
          ),
        ),
        const SizedBox(height: Space.xs),
        Text(
          _recovery ? l10n.mfaRecoveryPrompt : l10n.mfaCodePrompt,
          style: t.bodyMedium?.copyWith(color: AppColors.textMuted),
        ),
        const SizedBox(height: Space.xl),
        if (_failure != null) ...[
          Semantics(
            liveRegion: true,
            child: Notice(text: _failure!.message, tone: Tone.red),
          ),
          const SizedBox(height: Space.lg),
        ],
        TextField(
          key: const Key('mfa-code'),
          controller: _code,
          autofocus: true,
          decoration: InputDecoration(
            labelText: _recovery ? l10n.mfaRecoveryLabel : l10n.mfaCodeLabel,
          ),
          keyboardType: _recovery ? TextInputType.text : TextInputType.number,
          autofillHints: const [AutofillHints.oneTimeCode],
          maxLength: _recovery ? 20 : 6,
          onChanged: (_) => setState(() {}),
          onSubmitted: (_) => _submit(),
        ),
        const SizedBox(height: Space.md),
        FilledButton(
          key: const Key('mfa-submit'),
          onPressed: _busy || !_valid ? null : _submit,
          child: Text(l10n.mfaVerify),
        ),
        const SizedBox(height: Space.sm),
        TextButton(
          onPressed: () => setState(() {
            _recovery = !_recovery;
            _code.clear();
            _failure = null;
          }),
          child: Text(_recovery ? l10n.mfaUseApp : l10n.mfaUseRecovery),
        ),
        TextButton(onPressed: () => widget.onRestart(null), child: Text(l10n.mfaStartAgain)),
      ],
    );
  }
}
