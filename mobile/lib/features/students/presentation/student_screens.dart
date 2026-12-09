import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/l10n/format.dart';
import '../../../core/networking/queries.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';
import '../../home/presentation/home_screen.dart';

/// Students this person may see (the server applies classroom scope).
class StudentsScreen extends ConsumerStatefulWidget {
  const StudentsScreen({super.key});

  @override
  ConsumerState<StudentsScreen> createState() => _StudentsScreenState();
}

class _StudentsScreenState extends ConsumerState<StudentsScreen> {
  String _q = '';
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final path = Uri(
      path: '${context.api}/students',
      queryParameters: {if (_q.isNotEmpty) 'q': _q},
    ).toString();
    final value = ref.watch(apiList(path));
    return Scaffold(
      appBar: AppBar(title: const Text('Students')),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Space.lg, Space.lg, Space.lg, 0),
            child: TextField(
              decoration: const InputDecoration(
                labelText: 'Search by name or student number',
                prefixIcon: Icon(Icons.search),
              ),
              onChanged: (v) {
                _debounce?.cancel();
                _debounce = Timer(
                  const Duration(milliseconds: 300),
                  () => setState(() => _q = v.trim()),
                );
              },
            ),
          ),
          Expanded(
            child: AsyncView(
              value: value,
              onRetry: () => ref.invalidate(apiList(path)),
              isEmpty: (env) => asMaps(env['data']).isEmpty,
              empty: EmptyState(
                title: _q.isEmpty ? 'No students' : 'No students match “$_q”',
                message: _q.isEmpty ? 'Students you can see will appear here.' : null,
              ),
              builder: (env) => ScreenList(
                onRefresh: () => ref.refresh(apiList(path).future),
                children: [
                  for (final s in asMaps(env['data']))
                    Card(
                      child: ListTile(
                        title: Text(Fmt.person(s)),
                        subtitle: Text(
                          [
                            'Grade ${s.s('grade')}',
                            s.s('classroomName'),
                          ].where((x) => x.trim().isNotEmpty).join(' · '),
                        ),
                        trailing: const Icon(Icons.chevron_right),
                        onTap: () => context.go('${context.base}/students/${s.s('id')}'),
                      ),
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

/// A student's verified allergies and approved plan, read-only. Edits happen on the web app.
class StudentScreen extends ConsumerWidget {
  const StudentScreen({super.key, required this.studentId});
  final String studentId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final m = context.school;
    final base = '${context.api}/students/$studentId';
    final student = ref.watch(apiGet(base));
    return Scaffold(
      appBar: AppBar(title: Text(student.whenData((s) => Fmt.person(asMap(s))).value ?? 'Student')),
      body: AsyncView(
        value: student,
        onRetry: () => ref.invalidate(apiGet(base)),
        builder: (raw) {
          final s = asMap(raw);
          return ScreenList(
            onRefresh: () async {
              ref.invalidate(apiGet('$base/allergies'));
              ref.invalidate(apiGet('$base/plan'));
              ref.invalidate(apiGet(base));
              await ref.read(apiGet(base).future);
            },
            children: [
              Text(
                [
                  'Grade ${s.s('grade')}',
                  s.s('classroomName'),
                  s.s('studentNumber'),
                ].where((x) => x.trim().isNotEmpty).join(' · '),
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: AppColors.textMuted),
              ),
              if (m.can('incident.report')) EmergencyButton(studentId: studentId),
              _Allergies(path: '$base/allergies'),
              if (m.can('plan.read')) _Plan(path: '$base/plan'),
              Wrap(
                spacing: Space.sm,
                runSpacing: Space.sm,
                children: [
                  if (m.can('staffPlanQuestion.ask'))
                    OutlinedButton.icon(
                      icon: const Icon(Icons.question_answer_outlined),
                      label: const Text('Ask about this plan'),
                      onPressed: () =>
                          context.go('${context.base}/plan-assistant?studentId=$studentId'),
                    ),
                ],
              ),
              _Contacts(contacts: s.l('emergencyContacts')),
            ],
          );
        },
      ),
    );
  }
}

class _Allergies extends ConsumerWidget {
  const _Allergies({required this.path});
  final String path;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Panel(
      title: 'Allergies',
      child: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        builder: (raw) {
          final items = asMaps(raw);
          if (items.isEmpty) return const Text('No allergies recorded.');
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final a in items)
                Padding(
                  padding: const EdgeInsets.only(bottom: Space.md),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: Space.sm,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(a.s('allergenLabel'), style: Theme.of(context).textTheme.titleSmall),
                          a.s('verificationStatus') == 'verified'
                              ? const StatusChip('Verified', tone: Tone.teal)
                              : const StatusChip('Not verified', tone: Tone.amber),
                        ],
                      ),
                      if (a.m('recordedSeverity').s('asRecorded').isNotEmpty)
                        Text('As recorded: ${a.m('recordedSeverity').s('asRecorded')}'),
                      if (a.s('avoidanceInstructions').isNotEmpty)
                        Text(a.s('avoidanceInstructions')),
                    ],
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

class _Plan extends ConsumerWidget {
  const _Plan({required this.path});
  final String path;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Panel(
      title: 'Approved emergency plan',
      child: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        builder: (raw) {
          final current = raw == null ? null : asMap(raw).mn('current');
          if (current == null) {
            return const Notice(
              tone: Tone.amber,
              text: 'There is no approved plan. Follow school policy and contact the nurse.',
            );
          }
          final authority = current.m('approvingAuthority');
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Version ${current.i('versionNumber')} · approved ${Fmt.date(current.sn('approvedAt'))}'
                '${authority.s('name').isEmpty ? '' : ' · ${authority.s('name')}'}',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(color: AppColors.textMuted),
              ),
              const SizedBox(height: Space.md),
              PlanSections(sections: current.m('content').l('sections')),
            ],
          );
        },
      ),
    );
  }
}

class _Contacts extends StatelessWidget {
  const _Contacts({required this.contacts});
  final List<Map<String, dynamic>> contacts;

  @override
  Widget build(BuildContext context) {
    if (contacts.isEmpty) return const SizedBox.shrink();
    return Panel(
      title: 'Emergency contacts',
      child: Column(
        children: [
          for (final c in contacts)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(c.s('name')),
              subtitle: Text(c.s('relationship')),
              trailing: SelectableText(c.s('phone')),
            ),
        ],
      ),
    );
  }
}
