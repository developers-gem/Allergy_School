import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../networking/api_error.dart';
import '../theme/tokens.dart';

class LoadingState extends StatelessWidget {
  const LoadingState({super.key, this.label = 'Loading'});
  final String label;

  @override
  Widget build(BuildContext context) => Center(
    child: Semantics(
      liveRegion: true,
      child: Padding(
        padding: const EdgeInsets.all(Space.xl),
        child: CircularProgressIndicator(semanticsLabel: label),
      ),
    ),
  );
}

class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.title,
    this.message,
    this.icon = Icons.inbox_outlined,
  });
  final String title;
  final String? message;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(Space.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ExcludeSemantics(child: Icon(icon, size: 40, color: AppColors.textSubtle)),
            const SizedBox(height: Space.md),
            Text(title, style: t.titleMedium, textAlign: TextAlign.center),
            if (message != null) ...[
              const SizedBox(height: Space.xs),
              Text(
                message!,
                style: t.bodyMedium?.copyWith(color: AppColors.textMuted),
                textAlign: TextAlign.center,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class ErrorState extends StatelessWidget {
  const ErrorState({super.key, required this.error, this.onRetry});
  final Object error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    final f = error is ApiFailure ? error as ApiFailure : null;
    final title = switch (f?.kind) {
      FailureKind.network => 'You appear to be offline',
      FailureKind.forbidden => 'You do not have access to this',
      FailureKind.notFound => 'This is no longer available',
      _ => 'Something went wrong',
    };
    final message = f?.message ?? 'Try again in a moment.';
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(Space.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ExcludeSemantics(
              child: Icon(Icons.error_outline, size: 40, color: AppColors.red700),
            ),
            const SizedBox(height: Space.md),
            Semantics(
              liveRegion: true,
              child: Text(title, style: t.titleMedium, textAlign: TextAlign.center),
            ),
            const SizedBox(height: Space.xs),
            Text(
              message,
              style: t.bodyMedium?.copyWith(color: AppColors.textMuted),
              textAlign: TextAlign.center,
            ),
            if (f?.requestId != null) ...[
              const SizedBox(height: Space.xs),
              SelectableText(
                'Reference: ${f!.requestId}',
                style: t.bodySmall?.copyWith(color: AppColors.textMuted),
              ),
            ],
            if (onRetry != null &&
                f?.kind != FailureKind.forbidden &&
                f?.kind != FailureKind.notFound) ...[
              const SizedBox(height: Space.lg),
              OutlinedButton(onPressed: onRetry, child: const Text('Try again')),
            ],
          ],
        ),
      ),
    );
  }
}

/// Loading, error (with retry) and data states for an [AsyncValue], with an optional empty state.
class AsyncView<T> extends StatelessWidget {
  const AsyncView({
    super.key,
    required this.value,
    required this.builder,
    this.onRetry,
    this.isEmpty,
    this.empty,
  });

  final AsyncValue<T> value;
  final Widget Function(T data) builder;
  final VoidCallback? onRetry;
  final bool Function(T data)? isEmpty;
  final Widget? empty;

  @override
  Widget build(BuildContext context) {
    return switch (value) {
      AsyncData(:final value) =>
        (isEmpty?.call(value) ?? false) && empty != null ? empty! : builder(value),
      AsyncError(:final error) => ErrorState(error: error, onRetry: onRetry),
      _ => const LoadingState(),
    };
  }
}

/// Shows a failure as a snack bar (for actions; screens use [ErrorState]).
void showFailure(BuildContext context, Object error) {
  final message = error is ApiFailure ? error.message : 'Something went wrong. Try again.';
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));
}

void showDone(BuildContext context, String message) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));
}
