import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/l10n/format.dart';
import '../../../core/l10n/labels.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/networking/queries.dart';
import '../../../core/providers.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';
import '../../../core/widgets/signed_image.dart';
import '../../cafeteria/presentation/cafeteria_screens.dart' show imagePickerProvider;
import '../data/tasks_repository.dart';

/// Tasks assigned to me (administrators see every active task).
class TasksScreen extends ConsumerStatefulWidget {
  const TasksScreen({super.key});

  @override
  ConsumerState<TasksScreen> createState() => _TasksScreenState();
}

class _TasksScreenState extends ConsumerState<TasksScreen> {
  String _status = 'active';

  @override
  Widget build(BuildContext context) {
    final mine = !context.school.can('task.manage');
    final q = {'status': _status, if (mine) 'ownerId': 'me'};
    final path = Uri(path: '${context.api}/tasks', queryParameters: q).toString();
    return Scaffold(
      appBar: AppBar(title: Text(mine ? 'My tasks' : 'Tasks')),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Space.lg, Space.md, Space.lg, 0),
            child: SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'active', label: Text('Active')),
                ButtonSegment(value: 'overdue', label: Text('Overdue')),
                ButtonSegment(value: 'completed', label: Text('Done')),
              ],
              selected: {_status},
              onSelectionChanged: (s) => setState(() => _status = s.first),
            ),
          ),
          Expanded(
            child: AsyncView(
              value: ref.watch(apiList(path)),
              onRetry: () => ref.invalidate(apiList(path)),
              isEmpty: (e) => asMaps(e['data']).isEmpty,
              empty: const EmptyState(title: 'No tasks here', icon: Icons.checklist_outlined),
              builder: (env) => ScreenList(
                onRefresh: () => ref.refresh(apiList(path).future),
                children: [for (final t in asMaps(env['data'])) TaskTile(task: t)],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class TaskTile extends StatelessWidget {
  const TaskTile({super.key, required this.task});
  final Map<String, dynamic> task;

  @override
  Widget build(BuildContext context) {
    final st = Labels.of(Labels.taskStatus, task.s('status'));
    final pr = Labels.of(Labels.priority, task.s('priority'));
    return Card(
      child: ListTile(
        title: Text(task.s('title')),
        subtitle: Padding(
          padding: const EdgeInsets.only(top: Space.xs),
          child: Wrap(
            spacing: Space.sm,
            runSpacing: Space.xs,
            children: [
              StatusChip(st.$1, tone: st.$2),
              StatusChip('${pr.$1} priority', tone: pr.$2),
              if (task.b('overdue')) const StatusChip('Overdue', tone: Tone.red),
              Text('Due ${Fmt.date(task.sn('dueDate'))}'),
            ],
          ),
        ),
        onTap: () => context.go('${context.base}/tasks/${task.s('id')}'),
      ),
    );
  }
}

final _task = FutureProvider.autoDispose.family<Map<String, dynamic>, (String, String)>(
  (ref, k) => TasksRepository(ref.watch(apiClientProvider), k.$1).task(k.$2),
);

class TaskScreen extends ConsumerStatefulWidget {
  const TaskScreen({super.key, required this.taskId});
  final String taskId;

  @override
  ConsumerState<TaskScreen> createState() => _TaskScreenState();
}

class _TaskScreenState extends ConsumerState<TaskScreen> {
  final _comment = TextEditingController();
  bool _busy = false;

  (String, String) get _key => (context.school.schoolId, widget.taskId);
  TasksRepository get _repo =>
      TasksRepository(ref.read(apiClientProvider), context.school.schoolId);
  String get _sub => '${context.api}/tasks/${widget.taskId}';

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  void _reload() {
    ref.invalidate(_task(_key));
    ref.invalidate(apiGet('$_sub/comments'));
    ref.invalidate(apiGet('$_sub/history'));
  }

  Future<void> _run(Future<void> Function() action, String done) async {
    setState(() => _busy = true);
    try {
      await action();
      _reload();
      if (mounted) showDone(context, done);
    } on ApiFailure catch (f) {
      if (mounted) showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _move(String status) async {
    final needsNote = status == 'blocked' || status == 'cancelled';
    final note = await showDialog<String>(
      context: context,
      builder: (ctx) {
        final c = TextEditingController();
        return StatefulBuilder(
          builder: (ctx, setState) => AlertDialog(
            title: Text(Labels.taskAction[status] ?? status),
            content: TextField(
              key: const Key('status-note'),
              controller: c,
              autofocus: true,
              maxLines: 4,
              minLines: 2,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: status == 'blocked'
                    ? 'What is blocking it?'
                    : status == 'cancelled'
                    ? 'Why is it cancelled?'
                    : status == 'completed'
                    ? 'Completion notes (optional)'
                    : 'Note (optional)',
              ),
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Back')),
              FilledButton(
                key: const Key('status-confirm'),
                onPressed: needsNote && c.text.trim().isEmpty
                    ? null
                    : () => Navigator.pop(ctx, c.text.trim()),
                child: Text(Labels.taskAction[status] ?? 'Save'),
              ),
            ],
          ),
        );
      },
    );
    if (note == null) return;
    await _run(() => _repo.setStatus(widget.taskId, status, note), 'Task updated');
  }

  Future<void> _attach() async {
    final x = await ref
        .read(imagePickerProvider)
        .pickImage(source: ImageSource.camera, maxWidth: 2000, imageQuality: 85);
    if (x == null) return;
    final bytes = await x.readAsBytes();
    await _run(() => _repo.attachPhoto(widget.taskId, bytes, x.name), 'Photo attached');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Task')),
      body: AsyncView(
        value: ref.watch(_task(_key)),
        onRetry: _reload,
        builder: (t) {
          final st = Labels.of(Labels.taskStatus, t.s('status'));
          final can = t.m('can');
          final next = can.b('changeStatus') ? can.ls('nextStatuses') : const <String>[];
          return ScreenList(
            onRefresh: () async => _reload(),
            children: [
              Semantics(
                header: true,
                child: Text(t.s('title'), style: Theme.of(context).textTheme.titleLarge),
              ),
              Wrap(
                spacing: Space.sm,
                runSpacing: Space.xs,
                children: [
                  StatusChip(st.$1, tone: st.$2),
                  if (t.b('overdue')) const StatusChip('Overdue', tone: Tone.red),
                  Text('Due ${Fmt.date(t.sn('dueDate'))} · ${t.m('owner').s('name')}'),
                ],
              ),
              if (t.s('description').isNotEmpty) Text(t.s('description')),
              if (t.s('status') == 'blocked' && t.s('blockedReason').isNotEmpty)
                Notice(tone: Tone.amber, title: 'Blocked', text: t.s('blockedReason')),
              if (next.isNotEmpty)
                Wrap(
                  spacing: Space.sm,
                  runSpacing: Space.sm,
                  children: [
                    for (final s in next)
                      OutlinedButton(
                        key: Key('move-$s'),
                        onPressed: _busy ? null : () => _move(s),
                        child: Text(Labels.taskAction[s] ?? s),
                      ),
                  ],
                ),
              Panel(
                title: 'Attachments',
                trailing: can.b('comment')
                    ? IconButton(
                        key: const Key('attach-photo'),
                        tooltip: 'Attach a photo',
                        icon: const Icon(Icons.add_a_photo_outlined),
                        onPressed: _busy ? null : _attach,
                      )
                    : null,
                child: t.l('attachments').isEmpty
                    ? const Text('No attachments.')
                    : Column(
                        children: [
                          for (final a in t.l('attachments')) ...[
                            ListTile(
                              contentPadding: EdgeInsets.zero,
                              leading: const Icon(Icons.attach_file),
                              title: Text(a.s('filename')),
                              subtitle: Text(
                                '${a.s('uploadedBy')} · ${Fmt.dateTime(a.sn('createdAt'))}',
                              ),
                            ),
                            if (a.s('mimeType').startsWith('image/'))
                              SignedImage(
                                key: Key('preview-${a.s('id')}'),
                                schoolId: context.school.schoolId,
                                fileId: a.s('id'),
                                semanticLabel: 'Photo: ${a.s('filename')}',
                              ),
                          ],
                        ],
                      ),
              ),
              Panel(
                title: 'Comments',
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    AsyncView(
                      value: ref.watch(apiGet('$_sub/comments')),
                      builder: (raw) {
                        final items = asMaps(raw);
                        if (items.isEmpty) return const Text('No comments yet.');
                        return Column(
                          children: [
                            for (final c in items)
                              ListTile(
                                contentPadding: EdgeInsets.zero,
                                title: Text(c.s('body')),
                                subtitle: Text(
                                  '${c.m('author').s('name')} · ${Fmt.dateTime(c.sn('createdAt'))}',
                                ),
                              ),
                          ],
                        );
                      },
                    ),
                    if (can.b('comment')) ...[
                      const SizedBox(height: Space.sm),
                      TextField(
                        key: const Key('task-comment'),
                        controller: _comment,
                        minLines: 1,
                        maxLines: 4,
                        decoration: const InputDecoration(labelText: 'Add a comment'),
                      ),
                      const SizedBox(height: Space.sm),
                      FilledButton.tonal(
                        onPressed: _busy
                            ? null
                            : () {
                                final body = _comment.text.trim();
                                if (body.isEmpty) return;
                                _run(() async {
                                  await _repo.comment(widget.taskId, body);
                                  _comment.clear();
                                }, 'Comment added');
                              },
                        child: const Text('Post comment'),
                      ),
                    ],
                  ],
                ),
              ),
              Panel(
                title: 'History',
                child: AsyncView(
                  value: ref.watch(apiGet('$_sub/history')),
                  builder: (raw) => Column(
                    children: [
                      for (final h in asMaps(raw))
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          dense: true,
                          title: Text(_historyLine(h)),
                          subtitle: Text('${h.m('actor').s('name')} · ${Fmt.dateTime(h.sn('at'))}'),
                        ),
                    ],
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

String _historyLine(Map<String, dynamic> h) {
  final to = h.sn('to');
  final label = to == null ? '' : Labels.of(Labels.taskStatus, to).$1;
  final base = switch (h.s('action')) {
    'created' => 'Created',
    'status_changed' => 'Status: $label',
    'commented' => 'Commented',
    'attachment_added' => 'Attached ${to ?? 'a file'}',
    'updated' => 'Changed ${h.s('field')}',
    'reassigned' => 'Reassigned',
    _ => h.s('action').replaceAll('_', ' '),
  };
  return h.s('note').isEmpty ? base : '$base — ${h.s('note')}';
}
