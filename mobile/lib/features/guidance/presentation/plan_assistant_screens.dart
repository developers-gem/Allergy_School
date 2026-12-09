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
import '../../emergency/presentation/student_search.dart';
import 'guidance_screens.dart';

/// Ask a question about a student's approved plan. The answer is an unreviewed AI draft that
/// cites the plan; the person can send it to the nurse for review. During an active emergency
/// the server refuses and points to emergency mode.
class PlanAssistantScreen extends ConsumerStatefulWidget {
  const PlanAssistantScreen({super.key, this.studentId});
  final String? studentId;

  @override
  ConsumerState<PlanAssistantScreen> createState() => _PlanAssistantScreenState();
}

class _PlanAssistantScreenState extends ConsumerState<PlanAssistantScreen> {
  Map<String, dynamic>? _student;
  final _question = TextEditingController();
  bool _busy = false;
  ApiFailure? _refusal;

  @override
  void initState() {
    super.initState();
    if (widget.studentId != null) _student = {'id': widget.studentId};
  }

  @override
  void dispose() {
    _question.dispose();
    super.dispose();
  }

  Future<void> _ask() async {
    setState(() {
      _busy = true;
      _refusal = null;
    });
    try {
      final r = asMap(
        await ref
            .read(apiClientProvider)
            .post(
              '${context.api}/staff-plan-questions',
              body: {'studentId': _student!['id'], 'question': _question.text.trim()},
            ),
      );
      if (!mounted) return;
      ref.invalidate(apiList('${context.api}/staff-plan-questions'));
      context.go('${context.base}/plan-assistant/${r.m('question').s('id')}');
    } on ApiFailure catch (f) {
      if (!mounted) return;
      if (f.code == 'INCIDENT_ACTIVE') {
        setState(() => _refusal = f);
      } else {
        showFailure(context, f);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final listPath = '${context.api}/staff-plan-questions';
    return Scaffold(
      appBar: AppBar(title: const Text('Plan assistant')),
      body: ScreenList(
        children: [
          const Notice(
            text:
                'Answers come only from the approved plan and are unreviewed drafts until the nurse reviews them. '
                'For an emergency, use emergency mode.',
          ),
          if (_refusal != null) ...[
            Notice(tone: Tone.red, title: 'Emergency active', text: _refusal!.message),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: AppColors.red700),
              onPressed: () => context.go('${context.base}/emergency?studentId=${_student!['id']}'),
              child: const Text('Open emergency mode'),
            ),
          ],
          if (_student == null)
            StudentSearch(label: 'Which student?', onSelected: (s) => setState(() => _student = s))
          else ...[
            if (_student!['firstName'] != null)
              Panel(
                title: Fmt.person(_student),
                trailing: TextButton(
                  onPressed: () => setState(() => _student = null),
                  child: const Text('Change'),
                ),
                child: const SizedBox.shrink(),
              ),
            TextField(
              key: const Key('assistant-question'),
              controller: _question,
              minLines: 2,
              maxLines: 6,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                labelText: 'Your question about the plan',
                alignLabelWithHint: true,
              ),
            ),
            FilledButton(
              key: const Key('assistant-ask'),
              onPressed: _busy || _question.text.trim().isEmpty ? null : _ask,
              child: Text(_busy ? 'Reading the plan…' : 'Ask'),
            ),
          ],
          Semantics(
            header: true,
            child: Text('My questions', style: Theme.of(context).textTheme.titleMedium),
          ),
          AsyncView(
            value: ref.watch(apiList(listPath)),
            onRetry: () => ref.invalidate(apiList(listPath)),
            builder: (env) {
              final items = asMaps(env['data']);
              if (items.isEmpty) return const Text('You have not asked anything yet.');
              return Column(
                children: [
                  for (final q in items)
                    Card(
                      margin: const EdgeInsets.only(bottom: Space.sm),
                      child: ListTile(
                        title: Text(q.s('question'), maxLines: 2, overflow: TextOverflow.ellipsis),
                        subtitle: Text(q.m('student').s('name')),
                        trailing: Builder(
                          builder: (_) {
                            final st = Labels.of(Labels.questionStatus, q.s('status'));
                            return StatusChip(st.$1, tone: st.$2);
                          },
                        ),
                        onTap: () => context.go('${context.base}/plan-assistant/${q.s('id')}'),
                      ),
                    ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}

class StaffQuestionScreen extends ConsumerWidget {
  const StaffQuestionScreen({super.key, required this.questionId});
  final String questionId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/staff-plan-questions/$questionId';
    return Scaffold(
      appBar: AppBar(title: const Text('Plan question')),
      body: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        builder: (raw) {
          final q = asMap(raw);
          final st = Labels.of(Labels.questionStatus, q.s('status'));
          final draft = q.mn('draft');
          final review = q.mn('review');
          return ScreenList(
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      q.m('student').s('name'),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                  StatusChip(st.$1, tone: st.$2),
                ],
              ),
              Panel(title: 'Question', child: Text(q.s('question'))),
              if (review != null)
                Panel(
                  title: q.s('status') == 'approved' ? 'Reviewed answer' : 'Nurse’s note',
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (review.s('answer').isNotEmpty) Text(review.s('answer')),
                      if (review.s('note').isNotEmpty) Text(review.s('note')),
                      Citations(items: review.l('citations')),
                      const SizedBox(height: Space.sm),
                      Text(
                        '${review.s('reviewedBy')} · ${Fmt.dateTime(review.sn('reviewedAt'))}',
                        style: const TextStyle(color: AppColors.textMuted),
                      ),
                    ],
                  ),
                )
              else if (draft != null)
                AiDraftFrame(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(draft.s('answer')),
                      Citations(items: draft.l('citations')),
                      for (final n in draft.ls('reviewNotes'))
                        Padding(
                          padding: const EdgeInsets.only(top: Space.xs),
                          child: Text('Note: $n'),
                        ),
                    ],
                  ),
                )
              else
                const Notice(
                  tone: Tone.amber,
                  text: 'No draft could be produced. Send the question to the nurse.',
                ),
              if (q.b('planChanged'))
                const Notice(
                  tone: Tone.amber,
                  text: 'The plan has changed since this question was asked.',
                ),
              if (q.m('can').b('submit'))
                FilledButton(
                  key: const Key('assistant-submit'),
                  onPressed: () async {
                    try {
                      await ref.read(apiClientProvider).post('$path/submit');
                      ref.invalidate(apiGet(path));
                      if (context.mounted) showDone(context, 'Sent to the nurse for review');
                    } on ApiFailure catch (f) {
                      if (context.mounted) showFailure(context, f);
                    }
                  },
                  child: const Text('Send to the nurse for review'),
                ),
            ],
          );
        },
      ),
    );
  }
}
