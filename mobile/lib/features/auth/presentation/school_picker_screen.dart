import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/authentication/session_controller.dart';
import '../../../core/providers.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';

/// Choose which school to work in (people can belong to more than one).
class SchoolPickerScreen extends ConsumerWidget {
  const SchoolPickerScreen({super.key, this.denied = false});
  final bool denied;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(sessionProvider);
    if (s is! SignedIn) return const Scaffold(body: LoadingState());
    return Scaffold(
      appBar: AppBar(
        title: const Text('Choose a school'),
        actions: [
          TextButton(
            onPressed: () => ref.read(sessionProvider.notifier).logout(),
            child: const Text('Sign out'),
          ),
        ],
      ),
      body: s.memberships.isEmpty
          ? const EmptyState(
              title: 'No school yet',
              message: 'Ask your school administrator to invite you, then sign in again.',
              icon: Icons.school_outlined,
            )
          : ScreenList(
              children: [
                if (denied)
                  const Notice(
                    tone: Tone.amber,
                    text: 'That link is for a school you are not a member of.',
                  ),
                for (final m in s.memberships)
                  Card(
                    child: ListTile(
                      title: Text(m.schoolName),
                      subtitle: Text(m.roles.map(_role).join(', ')),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () {
                        ref.read(sessionProvider.notifier).selectSchool(m.schoolId);
                        context.go('/s/${m.schoolId}/home');
                      },
                    ),
                  ),
              ],
            ),
    );
  }
}

String _role(String r) => switch (r) {
  'school_admin' => 'Administrator',
  'nurse' => 'Nurse',
  'teacher' => 'Teacher',
  'cafeteria' => 'Cafeteria',
  'guardian' => 'Family',
  _ => r.replaceAll('_', ' '),
};
