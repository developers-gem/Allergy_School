import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/authentication/session_controller.dart';
import '../../../core/l10n/format.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/networking/queries.dart';
import '../../../core/providers.dart';
import '../../../core/routing/links.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/routing/tabs.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';

/// Notifications and conversations.
class InboxScreen extends ConsumerWidget {
  const InboxScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Inbox'),
          bottom: const TabBar(
            tabs: [
              Tab(text: 'Notifications'),
              Tab(text: 'Messages'),
            ],
          ),
        ),
        body: const TabBarView(children: [NotificationsList(), ThreadsList()]),
      ),
    );
  }
}

Future<void> openNotification(BuildContext context, WidgetRef ref, Map<String, dynamic> n) async {
  final school = context.school;
  final router = GoRouter.of(context);
  if (n.sn('readAt') == null) {
    try {
      await ref
          .read(apiClientProvider)
          .post('/schools/${school.schoolId}/notifications/${n.s('id')}/read');
    } on ApiFailure {
      // Opening still works; the unread mark stays until next time.
    }
    ref.invalidate(apiList('/schools/${school.schoolId}/notifications'));
  }
  final target = appLocationFor(n.s('link'));
  router.go(target ?? '/s/${school.schoolId}/inbox');
}

class NotificationsList extends ConsumerWidget {
  const NotificationsList({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/notifications';
    return AsyncView(
      value: ref.watch(apiList(path)),
      onRetry: () => ref.invalidate(apiList(path)),
      isEmpty: (e) => asMaps(e['data']).isEmpty,
      empty: const EmptyState(title: 'No notifications', icon: Icons.notifications_none),
      builder: (env) => ScreenList(
        onRefresh: () => ref.refresh(apiList(path).future),
        children: [
          for (final n in asMaps(env['data']))
            Card(
              child: ListTile(
                leading: Icon(
                  n.sn('readAt') == null ? Icons.circle : Icons.circle_outlined,
                  size: 12,
                  color: n.sn('readAt') == null ? AppColors.navy800 : AppColors.textSubtle,
                  semanticLabel: n.sn('readAt') == null ? 'Unread' : 'Read',
                ),
                title: Text(
                  n.s('title'),
                  style: TextStyle(fontWeight: n.sn('readAt') == null ? FontWeight.w600 : null),
                ),
                subtitle: Text('${n.s('body')}\n${Fmt.dateTime(n.sn('createdAt'))}'),
                isThreeLine: true,
                onTap: () => openNotification(context, ref, n),
              ),
            ),
        ],
      ),
    );
  }
}

class ThreadsList extends ConsumerWidget {
  const ThreadsList({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/threads';
    return AsyncView(
      value: ref.watch(apiList(path)),
      onRetry: () => ref.invalidate(apiList(path)),
      isEmpty: (e) => asMaps(e['data']).isEmpty,
      empty: const EmptyState(title: 'No conversations', icon: Icons.forum_outlined),
      builder: (env) => ScreenList(
        onRefresh: () => ref.refresh(apiList(path).future),
        children: [
          for (final t in asMaps(env['data']))
            Card(
              child: ListTile(
                title: Text(t.s('subject')),
                subtitle: Text(
                  '${Fmt.person(t.m('student'))} · ${Fmt.dateTime(t.sn('lastMessageAt'))}',
                ),
                trailing: t.i('unread') > 0
                    ? StatusChip('${t.i('unread')} new', tone: Tone.navy)
                    : null,
                onTap: () => context.go('${context.base}/messages/${t.s('id')}'),
              ),
            ),
        ],
      ),
    );
  }
}

/// Conversations (the Messages tab for families). Families can start one about their child.
class ThreadsScreen extends ConsumerWidget {
  const ThreadsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final guardian = layoutFor(context.school) == Layout.guardian;
    return Scaffold(
      appBar: AppBar(title: const Text('Messages')),
      floatingActionButton: guardian
          ? FloatingActionButton.extended(
              icon: const Icon(Icons.edit_outlined),
              label: const Text('New message'),
              onPressed: () => _newThread(context, ref),
            )
          : null,
      body: const ThreadsList(),
    );
  }

  Future<void> _newThread(BuildContext context, WidgetRef ref) async {
    final schoolId = context.school.schoolId;
    final base = context.base;
    final children = asMaps(await ref.read(apiClientProvider).get('/me/children'))
        .where((c) => c['schoolId'] == schoolId)
        .toList();
    if (!context.mounted || children.isEmpty) return;
    final result = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      builder: (_) => _NewThreadSheet(children: children),
    );
    if (result == null) return;
    try {
      final t = asMap(
        await ref
            .read(apiClientProvider)
            .post('/schools/$schoolId/threads', body: {'kind': 'family_school', ...result}),
      );
      ref.invalidate(apiList('/schools/$schoolId/threads'));
      if (context.mounted) context.go('$base/messages/${t.s('id')}');
    } on ApiFailure catch (f) {
      if (context.mounted) showFailure(context, f);
    }
  }
}

class _NewThreadSheet extends StatefulWidget {
  const _NewThreadSheet({required this.children});
  final List<Map<String, dynamic>> children;

  @override
  State<_NewThreadSheet> createState() => _NewThreadSheetState();
}

class _NewThreadSheetState extends State<_NewThreadSheet> {
  late String _studentId = widget.children.first.m('student').s('id');
  final _subject = TextEditingController();
  final _body = TextEditingController();

  @override
  Widget build(BuildContext context) {
    final ok = _subject.text.trim().isNotEmpty && _body.text.trim().isNotEmpty;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        Space.lg,
        Space.lg,
        Space.lg,
        MediaQuery.viewInsetsOf(context).bottom + Space.lg,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Message the school', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: Space.md),
          DropdownButtonFormField<String>(
            initialValue: _studentId,
            decoration: const InputDecoration(labelText: 'About'),
            items: [
              for (final c in widget.children)
                DropdownMenuItem(
                  value: c.m('student').s('id'),
                  child: Text(Fmt.person(c.m('student'))),
                ),
            ],
            onChanged: (v) => setState(() => _studentId = v ?? _studentId),
          ),
          const SizedBox(height: Space.md),
          TextField(
            controller: _subject,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(labelText: 'Subject'),
          ),
          const SizedBox(height: Space.md),
          TextField(
            controller: _body,
            minLines: 3,
            maxLines: 8,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(labelText: 'Message', alignLabelWithHint: true),
          ),
          const SizedBox(height: Space.md),
          FilledButton(
            onPressed: ok
                ? () => Navigator.pop(context, {
                    'studentId': _studentId,
                    'subject': _subject.text.trim(),
                    'body': _body.text.trim(),
                  })
                : null,
            child: const Text('Send'),
          ),
        ],
      ),
    );
  }
}

class ThreadScreen extends ConsumerStatefulWidget {
  const ThreadScreen({super.key, required this.threadId});
  final String threadId;

  @override
  ConsumerState<ThreadScreen> createState() => _ThreadScreenState();
}

class _ThreadScreenState extends ConsumerState<ThreadScreen> {
  final _body = TextEditingController();
  bool _busy = false;
  bool _marked = false;

  String get _path => '${context.api}/threads/${widget.threadId}';

  @override
  void dispose() {
    _body.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final text = _body.text.trim();
    if (text.isEmpty) return;
    setState(() => _busy = true);
    try {
      await ref.read(apiClientProvider).post('$_path/messages', body: {'body': text});
      _body.clear();
      ref.invalidate(apiGet('$_path/messages'));
    } on ApiFailure catch (f) {
      if (mounted) showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final me = session is SignedIn ? session.user.id : '';
    final thread = ref.watch(apiGet(_path));
    final messages = ref.watch(apiGet('$_path/messages'));
    if (!_marked && messages.hasValue) {
      _marked = true;
      final list = '${context.api}/threads';
      ref
          .read(apiClientProvider)
          .post('$_path/read')
          .then((_) => ref.invalidate(apiList(list)), onError: (_) {});
    }
    return Scaffold(
      appBar: AppBar(
        title: Text(thread.whenData((t) => asMap(t).s('subject')).value ?? 'Conversation'),
      ),
      body: Column(
        children: [
          Expanded(
            child: AsyncView(
              value: messages,
              onRetry: () => ref.invalidate(apiGet('$_path/messages')),
              builder: (raw) {
                final items = asMap(raw).l('items');
                return ListView(
                  padding: const EdgeInsets.all(Space.lg),
                  children: [
                    for (final m in items)
                      Align(
                        alignment: m.s('senderId') == me
                            ? Alignment.centerRight
                            : Alignment.centerLeft,
                        child: Container(
                          constraints: const BoxConstraints(maxWidth: 320),
                          margin: const EdgeInsets.only(bottom: Space.sm),
                          padding: const EdgeInsets.all(Space.md),
                          decoration: BoxDecoration(
                            color: m.s('senderId') == me ? AppColors.navy100 : AppColors.surface,
                            border: Border.all(color: AppColors.border),
                            borderRadius: const BorderRadius.all(Radii.lg),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '${m.s('senderName')} · ${Fmt.dateTime(m.sn('createdAt'))}',
                                style: Theme.of(context).textTheme.labelSmall
                                    ?.copyWith(color: AppColors.textMuted),
                              ),
                              const SizedBox(height: Space.xs),
                              Text(m.s('body')),
                            ],
                          ),
                        ),
                      ),
                  ],
                );
              },
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(Space.sm),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _body,
                      minLines: 1,
                      maxLines: 5,
                      decoration: const InputDecoration(labelText: 'Write a message'),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Send',
                    icon: const Icon(Icons.send),
                    onPressed: _busy ? null : _send,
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

/// Opened from a push notification: fetches the notification (the server checks it is this
/// person's, in this school) and goes to its screen. Nothing from the push payload is shown.
class OpenNotificationScreen extends ConsumerWidget {
  const OpenNotificationScreen({super.key, required this.schoolId, required this.notificationId});
  final String schoolId;
  final String notificationId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '/schools/$schoolId/notifications/$notificationId';
    final value = ref.watch(apiGet(path));
    ref.listen(apiGet(path), (_, next) {
      final n = next.value;
      if (n == null) return;
      final m = asMap(n);
      ref.read(sessionProvider.notifier).selectSchool(schoolId);
      ref.read(apiClientProvider).post('$path/read').ignore();
      context.go(appLocationFor(m.s('link')) ?? '/s/$schoolId/inbox');
    });
    return Scaffold(
      appBar: AppBar(title: const Text('Opening…')),
      body: value.hasError
          ? Column(
              children: [
                Expanded(
                  child: ErrorState(
                    error: value.error!,
                    onRetry: () => ref.invalidate(apiGet(path)),
                  ),
                ),
                TextButton(
                  onPressed: () => context.go('/s/$schoolId/home'),
                  child: const Text('Go to home'),
                ),
              ],
            )
          : const LoadingState(),
    );
  }
}
