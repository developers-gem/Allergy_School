import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/authentication/session_controller.dart';
import '../../../core/l10n/format.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/networking/queries.dart';
import '../../../core/providers.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/routing/tabs.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';

/// Account, school switcher, links to screens that are not tabs for this role, and sign-out.
class MoreScreen extends ConsumerWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    final m = context.school;
    final user = session is SignedIn ? session.user : null;
    final many = session is SignedIn && session.memberships.length > 1;
    final tabs = tabsFor(m).map((t) => t.path).toSet();
    final links = <(String, IconData, String, bool)>[
      ('Tasks', Icons.checklist_outlined, 'tasks', m.can('task.update_own')),
      ('Training', Icons.school_outlined, 'training', m.can('training.take')),
      (
        'Emergency guides and briefings',
        Icons.menu_book_outlined,
        'guides',
        m.can('guide.acknowledge') || m.can('briefing.receive'),
      ),
      (
        'Plan assistant',
        Icons.question_answer_outlined,
        'plan-assistant',
        m.can('staffPlanQuestion.ask'),
      ),
      ('Report an incident', Icons.report_outlined, 'report', m.can('incident.report')),
      (
        'Messages',
        Icons.forum_outlined,
        'messages',
        m.can('message.family') || layoutFor(m) == Layout.guardian,
      ),
      ('Inbox', Icons.inbox_outlined, 'inbox', layoutFor(m) == Layout.guardian),
    ];
    return Scaffold(
      appBar: AppBar(title: Text(layoutFor(m) == Layout.guardian ? 'Profile' : 'More')),
      body: ScreenList(
        children: [
          Panel(
            title: 'Signed in as',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(user?.displayName ?? '', style: Theme.of(context).textTheme.titleMedium),
                Text(user?.email ?? ''),
                const SizedBox(height: 4),
                Text(m.schoolName),
              ],
            ),
          ),
          Card(
            child: Column(
              children: [
                for (final l in links)
                  if (l.$4 && !tabs.contains(l.$3))
                    ListTile(
                      leading: Icon(l.$2),
                      title: Text(l.$1),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => context.go('${context.base}/${l.$3}'),
                    ),
                if (many)
                  ListTile(
                    leading: const Icon(Icons.swap_horiz),
                    title: const Text('Switch school'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => context.go('/schools'),
                  ),
                ListTile(
                  leading: const Icon(Icons.devices_outlined),
                  title: const Text('Signed-in devices'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.go('${context.base}/more/sessions'),
                ),
              ],
            ),
          ),
          OutlinedButton.icon(
            key: const Key('sign-out'),
            icon: const Icon(Icons.logout),
            label: const Text('Sign out'),
            onPressed: () => ref.read(sessionProvider.notifier).logout(),
          ),
        ],
      ),
    );
  }
}

/// The person's active sessions, with the option to end any of them.
class SessionsScreen extends ConsumerWidget {
  const SessionsScreen({super.key});
  static const _path = '/auth/sessions';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final value = ref.watch(apiGet(_path));
    return Scaffold(
      appBar: AppBar(title: const Text('Signed-in devices')),
      body: AsyncView(
        value: value,
        onRetry: () => ref.invalidate(apiGet(_path)),
        builder: (data) {
          final items = asMaps(data);
          return ScreenList(
            onRefresh: () => ref.refresh(apiGet(_path).future),
            children: [
              for (final s in items)
                Card(
                  child: ListTile(
                    leading: Icon(s.s('client') == 'web' ? Icons.computer : Icons.phone_iphone),
                    title: Text(
                      s.s('deviceLabel').isNotEmpty ? s.s('deviceLabel') : _client(s.s('client')),
                    ),
                    subtitle: Text('Last used ${Fmt.dateTime(s.sn('lastUsedAt'))}'),
                    trailing: s.b('current')
                        ? const StatusChip('This device', tone: Tone.teal)
                        : TextButton(
                            onPressed: () async {
                              try {
                                await ref
                                    .read(apiClientProvider)
                                    .delete('/auth/sessions/${s.s('id')}');
                                ref.invalidate(apiGet(_path));
                              } on ApiFailure catch (f) {
                                if (context.mounted) showFailure(context, f);
                              }
                            },
                            child: const Text('Sign out'),
                          ),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

String _client(String c) => switch (c) {
  'ios' => 'iPhone or iPad',
  'android' => 'Android',
  _ => 'Web browser',
};
