import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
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

/// Courses assigned to me, with status and due date.
class TrainingScreen extends ConsumerWidget {
  const TrainingScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/training/mine';
    return Scaffold(
      appBar: AppBar(title: const Text('Training')),
      body: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        isEmpty: (d) => asMaps(d).isEmpty,
        empty: const EmptyState(title: 'No training assigned', icon: Icons.school_outlined),
        builder: (raw) => ScreenList(
          onRefresh: () => ref.refresh(apiGet(path).future),
          children: [
            for (final a in asMaps(raw))
              Builder(
                builder: (context) {
                  final c = a.m('course');
                  final st = Labels.of(Labels.trainingStatus, a.s('status'));
                  return Card(
                    child: ListTile(
                      title: Text(c.s('title')),
                      subtitle: Text(
                        [
                          '${c.i('minutes')} min',
                          if (a.sn('dueDate') != null) 'due ${Fmt.date(a.sn('dueDate'))}',
                          if (a.mn('completion') != null)
                            'record ${a.m('completion').s('recordNumber')}',
                        ].join(' · '),
                      ),
                      trailing: StatusChip(st.$1, tone: st.$2),
                      onTap: () => context.go('${context.base}/training/courses/${c.s('id')}'),
                    ),
                  );
                },
              ),
          ],
        ),
      ),
    );
  }
}

/// Read the modules and answer the questions. The server marks the attempt.
class CourseScreen extends ConsumerStatefulWidget {
  const CourseScreen({super.key, required this.courseId});
  final String courseId;

  @override
  ConsumerState<CourseScreen> createState() => _CourseScreenState();
}

class _CourseScreenState extends ConsumerState<CourseScreen> {
  final Map<String, Set<String>> _answers = {};
  Map<String, dynamic>? _result;
  bool _busy = false;

  String get _path => '${context.api}/training/courses/${widget.courseId}';

  Future<void> _submit(List<Map<String, dynamic>> questions) async {
    final mine = '${context.api}/training/mine';
    setState(() => _busy = true);
    try {
      final r = asMap(
        await ref
            .read(apiClientProvider)
            .post(
              '$_path/attempts',
              body: {
                'answers': [
                  for (final q in questions)
                    {'questionId': q.s('id'), 'optionIds': (_answers[q.s('id')] ?? {}).toList()},
                ],
              },
            ),
      );
      setState(() => _result = r);
      ref.invalidate(apiGet(mine));
    } on ApiFailure catch (f) {
      if (mounted) showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Course')),
      body: AsyncView(
        value: ref.watch(apiGet(_path)),
        onRetry: () => ref.invalidate(apiGet(_path)),
        builder: (raw) {
          final c = asMap(raw);
          final modules = c.l('modules');
          final questions = [for (final m in modules) ...m.l('questions')];
          final r = _result;
          return ScreenList(
            children: [
              Semantics(
                header: true,
                child: Text(c.s('title'), style: Theme.of(context).textTheme.titleLarge),
              ),
              Text(c.s('description')),
              Text(
                'Pass mark: ${c.i('passMark')}%',
                style: const TextStyle(color: AppColors.textMuted),
              ),
              for (final m in modules)
                Panel(
                  title: m.s('title'),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(m.s('body')),
                      for (final q in m.l('questions')) ...[
                        const SizedBox(height: Space.lg),
                        Text(q.s('prompt'), style: Theme.of(context).textTheme.titleSmall),
                        if (q.b('multiple'))
                          const Text(
                            'Choose all that apply.',
                            style: TextStyle(color: AppColors.textMuted),
                          ),
                        _QuestionOptions(
                          question: q,
                          selected: _answers[q.s('id')] ?? const {},
                          enabled: r == null,
                          onChanged: (s) => setState(() => _answers[q.s('id')] = s),
                        ),
                      ],
                    ],
                  ),
                ),
              if (r == null)
                FilledButton(
                  onPressed: _busy || questions.any((q) => (_answers[q.s('id')] ?? {}).isEmpty)
                      ? null
                      : () => _submit(questions),
                  child: Text(_busy ? 'Sending…' : 'Submit answers'),
                )
              else
                Notice(
                  tone: r.b('passed') ? Tone.teal : Tone.amber,
                  title: r.b('passed')
                      ? 'Passed — ${r.i('score')}%'
                      : 'Not passed — ${r.i('score')}%',
                  text: r.b('passed')
                      ? 'Completion record ${r.m('completion').s('recordNumber')}. It renews on ${Fmt.date(r.m('completion').sn('expiresOn'))}.'
                      : '${r.i('correctCount')} of ${r.i('questionCount')} correct. Read the modules again and retry.',
                ),
              if (r != null && !r.b('passed'))
                OutlinedButton(
                  onPressed: () => setState(() {
                    _result = null;
                    _answers.clear();
                  }),
                  child: const Text('Try again'),
                ),
            ],
          );
        },
      ),
    );
  }
}

class _QuestionOptions extends StatelessWidget {
  const _QuestionOptions({
    required this.question,
    required this.selected,
    required this.enabled,
    required this.onChanged,
  });
  final Map<String, dynamic> question;
  final Set<String> selected;
  final bool enabled;
  final ValueChanged<Set<String>> onChanged;

  @override
  Widget build(BuildContext context) {
    final options = question.l('options');
    if (question.b('multiple')) {
      return Column(
        children: [
          for (final o in options)
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: selected.contains(o.s('id')),
              title: Text(o.s('text')),
              onChanged: enabled
                  ? (v) => onChanged(
                      v == true ? {...selected, o.s('id')} : ({...selected}..remove(o.s('id'))),
                    )
                  : null,
            ),
        ],
      );
    }
    return RadioGroup<String>(
      groupValue: selected.isEmpty ? null : selected.first,
      onChanged: (v) {
        if (enabled && v != null) onChanged({v});
      },
      child: Column(
        children: [
          for (final o in options)
            RadioListTile<String>(
              contentPadding: EdgeInsets.zero,
              value: o.s('id'),
              enabled: enabled,
              title: Text(o.s('text')),
            ),
        ],
      ),
    );
  }
}
