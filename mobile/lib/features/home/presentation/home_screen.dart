import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/authentication/session_controller.dart';
import '../../../core/providers.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/routing/tabs.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';
import '../../family/presentation/family_screens.dart';
import '../data/home_repository.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final m = context.school;
    if (layoutFor(m) == Layout.guardian) return const FamilyHomeScreen();
    final session = ref.watch(sessionProvider);
    final name = session is SignedIn ? session.user.firstName : '';
    final value = ref.watch(todayProvider(m));
    return Scaffold(
      appBar: AppBar(title: Text(m.schoolName, overflow: TextOverflow.ellipsis)),
      body: ScreenList(
        onRefresh: () => ref.refresh(todayProvider(m).future),
        children: [
          Semantics(
            header: true,
            child: Text('Hello $name', style: Theme.of(context).textTheme.titleLarge),
          ),
          if (m.can('incident.report')) const EmergencyButton(),
          if (m.can('cafeteria.review'))
            FilledButton.tonalIcon(
              icon: const Icon(Icons.document_scanner_outlined),
              label: const Text('Scan a food label'),
              onPressed: () => context.go('${context.base}/scan'),
            ),
          AsyncView(
            value: value,
            onRetry: () => ref.invalidate(todayProvider(m)),
            builder: (t) => Card(
              child: Column(
                children: [
                  for (final item in t.items)
                    ListTile(
                      leading: Icon(
                        item.icon,
                        color: item.count > 0 ? AppColors.navy800 : AppColors.textSubtle,
                      ),
                      title: Text(item.label),
                      trailing: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          StatusChip(
                            '${item.count}',
                            tone: item.count > 0 ? item.tone : Tone.neutral,
                          ),
                          const Icon(Icons.chevron_right),
                        ],
                      ),
                      onTap: () => context.go('${context.base}/${item.path}'),
                    ),
                  if (t.items.isEmpty)
                    const Padding(
                      padding: EdgeInsets.all(Space.lg),
                      child: Text('Nothing needs your attention right now.'),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Large, high-contrast entry to emergency mode. Opens the checklist from the approved plan.
class EmergencyButton extends StatelessWidget {
  const EmergencyButton({super.key, this.studentId});
  final String? studentId;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: 'Start emergency mode',
      excludeSemantics: true,
      child: FilledButton.icon(
        key: const Key('start-emergency'),
        style: FilledButton.styleFrom(
          backgroundColor: AppColors.red700,
          minimumSize: const Size.fromHeight(64),
        ),
        icon: const Icon(Icons.emergency_outlined),
        label: const Text('Emergency mode'),
        onPressed: () => context.go(
          studentId == null
              ? '${context.base}/emergency'
              : '${context.base}/emergency?studentId=$studentId',
        ),
      ),
    );
  }
}
