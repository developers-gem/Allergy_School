import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/authentication/session_controller.dart';
import '../../../core/providers.dart';
import '../../../core/widgets/states.dart';

class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      const Scaffold(body: LoadingState(label: 'Opening Allergy School'));
}

class OfflineScreen extends ConsumerWidget {
  const OfflineScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider);
    return Scaffold(
      body: SafeArea(
        child: ErrorState(
          error: s is SessionUnreachable ? s.failure : 'offline',
          onRetry: () => ref.read(sessionProvider.notifier).restore(),
        ),
      ),
    );
  }
}
