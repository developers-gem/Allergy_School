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
import '../../inbox/presentation/inbox_screens.dart';

/// Family home: each child's plan status, plus recent notifications.
class FamilyHomeScreen extends ConsumerWidget {
  const FamilyHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/family/overview';
    return Scaffold(
      appBar: AppBar(title: Text(context.school.schoolName, overflow: TextOverflow.ellipsis)),
      body: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        builder: (raw) {
          final o = asMap(raw);
          return ScreenList(
            onRefresh: () => ref.refresh(apiGet(path).future),
            children: [
              if (o.i('unreadMessages') > 0)
                Card(
                  child: ListTile(
                    leading: const Icon(Icons.forum_outlined),
                    title: Text('${o.i('unreadMessages')} unread message(s)'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => context.go('${context.base}/messages'),
                  ),
                ),
              for (final c in o.l('children')) ChildSummaryCard(child: c),
              if (o.l('children').isEmpty)
                const EmptyState(
                  title: 'No children linked',
                  message: 'The school links your child to your account.',
                ),
              Semantics(
                header: true,
                child: Text('Notifications', style: Theme.of(context).textTheme.titleMedium),
              ),
              const SizedBox(height: 360, child: NotificationsList()),
            ],
          );
        },
      ),
    );
  }
}

class ChildSummaryCard extends StatelessWidget {
  const ChildSummaryCard({super.key, required this.child});
  final Map<String, dynamic> child;

  @override
  Widget build(BuildContext context) {
    final s = child.m('student');
    final plan = child.mn('plan');
    final incidents = child.m('incidents');
    return Card(
      child: InkWell(
        borderRadius: const BorderRadius.all(Radii.lg),
        onTap: () => context.go('${context.base}/children/${s.s('id')}'),
        child: Padding(
          padding: const EdgeInsets.all(Space.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(Fmt.person(s), style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: Space.sm),
              Wrap(
                spacing: Space.sm,
                runSpacing: Space.xs,
                children: [
                  plan?.s('status') == 'approved'
                      ? StatusChip('Plan approved (v${plan!.i('versionNumber')})', tone: Tone.teal)
                      : const StatusChip('No approved plan', tone: Tone.amber),
                  StatusChip(
                    '${child.i('verifiedAllergies')} verified allerg${child.i('verifiedAllergies') == 1 ? 'y' : 'ies'}',
                  ),
                  if (child.m('questions').i('answered') > 0)
                    StatusChip('${child.m('questions').i('answered')} answer(s)', tone: Tone.navy),
                  if (incidents.i('inReview') + incidents.i('reviewed') > 0)
                    StatusChip('Incident notices', tone: Tone.amber),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class ChildrenScreen extends ConsumerWidget {
  const ChildrenScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/family/overview';
    return Scaffold(
      appBar: AppBar(title: const Text('Children')),
      body: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        isEmpty: (d) => asMap(d).l('children').isEmpty,
        empty: const EmptyState(
          title: 'No children linked',
          message: 'The school links your child to your account.',
        ),
        builder: (raw) => ScreenList(
          onRefresh: () => ref.refresh(apiGet(path).future),
          children: [for (final c in asMap(raw).l('children')) ChildSummaryCard(child: c)],
        ),
      ),
    );
  }
}

/// A child's approved plan and verified allergies (read-only), incident notices from the
/// school, and plan questions.
class ChildScreen extends ConsumerWidget {
  const ChildScreen({super.key, required this.studentId});
  final String studentId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final base = '${context.api}/family/students/$studentId';
    return Scaffold(
      appBar: AppBar(title: const Text('Child')),
      body: AsyncView(
        value: ref.watch(apiGet(base)),
        onRetry: () => ref.invalidate(apiGet(base)),
        builder: (raw) {
          final d = asMap(raw);
          final current = d.m('plan').mn('current');
          return ScreenList(
            onRefresh: () async {
              ref.invalidate(apiGet('$base/incidents'));
              ref.invalidate(apiGet('$base/plan-questions'));
              ref.invalidate(apiGet(base));
              await ref.read(apiGet(base).future);
            },
            children: [
              Semantics(
                header: true,
                child: Text(
                  Fmt.person(d.m('student')),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              Panel(
                title: 'Verified allergies',
                child: d.l('allergies').isEmpty
                    ? const Text('No verified allergies yet.')
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          for (final a in d.l('allergies'))
                            Padding(
                              padding: const EdgeInsets.only(bottom: Space.sm),
                              child: Text(
                                '${a.s('allergenLabel')} — ${a.s('avoidanceInstructions')}',
                              ),
                            ),
                        ],
                      ),
              ),
              Panel(
                title: 'Approved plan',
                child: current == null
                    ? const Text('The school has not approved a plan yet.')
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Version ${current.i('versionNumber')} · review by ${Fmt.date(current.sn('reviewDate'))}',
                            style: const TextStyle(color: AppColors.textMuted),
                          ),
                          const SizedBox(height: Space.md),
                          PlanSections(sections: current.m('content').l('sections')),
                        ],
                      ),
              ),
              _IncidentNotices(path: '$base/incidents'),
              _ChildQuestions(
                path: '$base/plan-questions',
                canAsk: context.school.can('planQuestion.ask'),
              ),
              const Text(
                'To change allergy information or the plan, use the Allergy School website.',
                style: TextStyle(color: AppColors.textMuted),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _IncidentNotices extends ConsumerWidget {
  const _IncidentNotices({required this.path});
  final String path;

  @override
  Widget build(BuildContext context, WidgetRef ref) => Panel(
    title: 'Incident notices',
    child: AsyncView(
      value: ref.watch(apiGet(path)),
      onRetry: () => ref.invalidate(apiGet(path)),
      builder: (raw) {
        final items = asMaps(raw);
        if (items.isEmpty) return const Text('No incidents have been recorded.');
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (final i in items) ...[
              Wrap(
                spacing: Space.sm,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    'Incident on ${Fmt.date(i.sn('occurredAt'))}',
                    style: Theme.of(context).textTheme.titleSmall,
                  ),
                  i.s('status') == 'reviewed'
                      ? const StatusChip('Reviewed by the school', tone: Tone.teal)
                      : const StatusChip('The school is reviewing it', tone: Tone.amber),
                ],
              ),
              const SizedBox(height: Space.xs),
              if (i.s('summary').isNotEmpty)
                Notice(tone: Tone.teal, title: 'Summary from the school', text: i.s('summary'))
              else
                Text(
                  i.s('status') == 'reviewed'
                      ? 'The school did not add a written summary. Contact the school with any questions.'
                      : 'The school will contact you and may share a summary here.',
                  style: const TextStyle(color: AppColors.textMuted),
                ),
              for (final u in i.l('updates'))
                Padding(
                  padding: const EdgeInsets.only(top: Space.xs),
                  child: Text('Update ${Fmt.dateTime(u.sn('createdAt'))}: ${u.s('text')}'),
                ),
              const SizedBox(height: Space.md),
            ],
          ],
        );
      },
    ),
  );
}

class _ChildQuestions extends ConsumerStatefulWidget {
  const _ChildQuestions({required this.path, required this.canAsk});
  final String path;
  final bool canAsk;

  @override
  ConsumerState<_ChildQuestions> createState() => _ChildQuestionsState();
}

class _ChildQuestionsState extends ConsumerState<_ChildQuestions> {
  final _q = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _ask() async {
    setState(() => _busy = true);
    try {
      await ref.read(apiClientProvider).post(widget.path, body: {'question': _q.text.trim()});
      _q.clear();
      ref.invalidate(apiGet(widget.path));
      if (mounted) showDone(context, 'Question sent to the school nurse');
    } on ApiFailure catch (f) {
      if (mounted) showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Panel(
    title: 'Questions about the plan',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AsyncView(
          value: ref.watch(apiGet(widget.path)),
          onRetry: () => ref.invalidate(apiGet(widget.path)),
          builder: (raw) {
            final items = asMaps(raw);
            if (items.isEmpty) return const Text('No questions yet.');
            return Column(children: [for (final q in items) QuestionCard(question: q)]);
          },
        ),
        if (widget.canAsk) ...[
          const SizedBox(height: Space.md),
          TextField(
            key: const Key('family-question'),
            controller: _q,
            minLines: 2,
            maxLines: 5,
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(
              labelText: 'Ask the school nurse about the plan',
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: Space.sm),
          FilledButton(
            onPressed: _busy || _q.text.trim().isEmpty ? null : _ask,
            child: Text(_busy ? 'Sending…' : 'Send question'),
          ),
        ],
      ],
    ),
  );
}

/// A family plan question and, once the nurse released it, the reviewed answer.
class QuestionCard extends StatelessWidget {
  const QuestionCard({super.key, required this.question});
  final Map<String, dynamic> question;

  @override
  Widget build(BuildContext context) {
    final st = Labels.of(Labels.questionStatus, question.s('status'));
    final answer = question['answer'];
    return Padding(
      padding: const EdgeInsets.only(bottom: Space.md),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(question.s('question'), style: Theme.of(context).textTheme.titleSmall),
              ),
              StatusChip(st.$1, tone: st.$2),
            ],
          ),
          Text(
            Fmt.dateTime(question.sn('createdAt')),
            style: const TextStyle(color: AppColors.textMuted),
          ),
          if (answer is Map) ...[
            const SizedBox(height: Space.xs),
            Notice(
              tone: Tone.teal,
              title: 'Answer from the school nurse',
              text: '${answer['text'] ?? answer['answer'] ?? ''}',
            ),
          ],
          if (question.s('closedReason').isNotEmpty) Text(question.s('closedReason')),
        ],
      ),
    );
  }
}

/// All plan questions across the family's children.
class FamilyQuestionsScreen extends ConsumerWidget {
  const FamilyQuestionsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/family/overview';
    return Scaffold(
      appBar: AppBar(title: const Text('Questions')),
      body: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        isEmpty: (d) => asMap(d).l('children').isEmpty,
        empty: const EmptyState(title: 'No children linked'),
        builder: (raw) => ScreenList(
          children: [
            const Notice(
              text: 'Questions go to the school nurse. Answers are written or reviewed by the nurse before you see them.',
            ),
            for (final c in asMap(raw).l('children'))
              Builder(
                builder: (context) {
                  final s = c.m('student');
                  return Panel(
                    title: Fmt.person(s),
                    trailing: TextButton(
                      onPressed: () => context.go('${context.base}/children/${s.s('id')}'),
                      child: const Text('Ask'),
                    ),
                    child: _QuestionList(
                      path: '${context.api}/family/students/${s.s('id')}/plan-questions',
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

class _QuestionList extends ConsumerWidget {
  const _QuestionList({required this.path});
  final String path;

  @override
  Widget build(BuildContext context, WidgetRef ref) => AsyncView(
    value: ref.watch(apiGet(path)),
    onRetry: () => ref.invalidate(apiGet(path)),
    builder: (raw) {
      final items = asMaps(raw);
      if (items.isEmpty) return const Text('No questions yet.');
      return Column(children: [for (final q in items) QuestionCard(question: q)]);
    },
  );
}
