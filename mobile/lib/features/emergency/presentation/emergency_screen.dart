import 'dart:async';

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
import '../data/emergency_repository.dart';
import 'student_search.dart';

final _emergencyView = FutureProvider.autoDispose.family<Map<String, dynamic>, (String, String)>(
  (ref, k) => EmergencyRepository(ref.watch(apiClientProvider), k.$1).view(k.$2),
);

/// Choose the student, then start (or join) emergency mode.
class EmergencyStartScreen extends ConsumerStatefulWidget {
  const EmergencyStartScreen({super.key});

  @override
  ConsumerState<EmergencyStartScreen> createState() => _EmergencyStartScreenState();
}

class _EmergencyStartScreenState extends ConsumerState<EmergencyStartScreen> {
  Map<String, dynamic>? _student;
  final _location = TextEditingController();
  bool _busy = false;
  bool _loadedFromLink = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final id = GoRouterState.of(context).uri.queryParameters['studentId'];
    if (!_loadedFromLink && id != null) {
      _loadedFromLink = true;
      ref.read(apiClientProvider).get('${context.api}/students/$id').then((s) {
        if (mounted) setState(() => _student = asMap(s));
      }, onError: (_) {});
    }
  }

  @override
  void dispose() {
    _location.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    final s = _student!;
    setState(() => _busy = true);
    try {
      final id = await EmergencyRepository(
        ref.read(apiClientProvider),
        context.school.schoolId,
      ).start(s['id'] as String, _location.text.trim());
      if (mounted) context.go('${context.base}/emergency/$id');
    } on ApiFailure catch (f) {
      if (mounted) showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = _student;
    return Scaffold(
      appBar: AppBar(title: const Text('Emergency mode'), backgroundColor: AppColors.red50),
      body: ScreenList(
        children: [
          const Notice(
            tone: Tone.red,
            title: 'Call emergency services first if the child is in danger.',
            text: 'Emergency mode shows the approved plan and records what you do, with times.',
          ),
          if (s == null)
            StudentSearch(onSelected: (st) => setState(() => _student = st))
          else ...[
            Panel(
              title: Fmt.person(s),
              trailing: TextButton(
                onPressed: () => setState(() => _student = null),
                child: const Text('Change'),
              ),
              child: Text('Grade ${s['grade'] ?? ''}'),
            ),
            TextField(
              controller: _location,
              decoration: const InputDecoration(labelText: 'Where are you? (optional)'),
            ),
            FilledButton(
              key: const Key('confirm-emergency'),
              style: FilledButton.styleFrom(
                backgroundColor: AppColors.red700,
                minimumSize: const Size.fromHeight(56),
              ),
              onPressed: _busy ? null : _start,
              child: Text(_busy ? 'Starting…' : 'Start emergency mode'),
            ),
          ],
        ],
      ),
    );
  }
}

/// The live checklist. Shows the approved plan (never AI) and records each step with a time.
class EmergencyScreen extends ConsumerStatefulWidget {
  const EmergencyScreen({super.key, required this.incidentId});
  final String incidentId;

  @override
  ConsumerState<EmergencyScreen> createState() => _EmergencyScreenState();
}

class _EmergencyScreenState extends ConsumerState<EmergencyScreen> {
  Timer? _poll;
  String? _busyType;

  /// Shown inline (not as a snack bar, which would cover the controls) and announced.
  String? _lastRecorded;

  (String, String) get _key => (context.school.schoolId, widget.incidentId);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // Others may be recording steps on their phones; refresh while the screen is open.
    _poll ??= Timer.periodic(const Duration(seconds: 15), (_) {
      if (mounted) ref.invalidate(_emergencyView(_key));
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  EmergencyRepository get _repo =>
      EmergencyRepository(ref.read(apiClientProvider), context.school.schoolId);

  Future<void> _record(String type, {String device = '', String to = '', String text = ''}) async {
    setState(() => _busyType = type);
    try {
      await _repo.record(widget.incidentId, type, device: device, to: to, text: text);
      ref.invalidate(_emergencyView(_key));
      if (mounted) {
        setState(
          () => _lastRecorded =
              '${Labels.eventType[type]} — recorded at ${Fmt.time(DateTime.now().toIso8601String())}',
        );
      }
    } on ApiFailure catch (f) {
      if (mounted) showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busyType = null);
    }
  }

  Future<void> _askAndRecord(
    String type,
    String label,
    String field, {
    bool required = false,
  }) async {
    final value = await _prompt(context, label, required: required);
    if (value == null) return;
    await _record(
      type,
      device: field == 'device' ? value : '',
      to: field == 'to' ? value : '',
      text: field == 'text' ? value : '',
    );
  }

  Future<void> _end() async {
    final text = await _prompt(
      context,
      'Anything to add before ending? (optional)',
      confirm: 'End emergency mode',
    );
    if (text == null) return;
    try {
      await _repo.end(widget.incidentId, text);
      ref.invalidate(_emergencyView(_key));
    } on ApiFailure catch (f) {
      if (mounted) showFailure(context, f);
    }
  }

  @override
  Widget build(BuildContext context) {
    final value = ref.watch(_emergencyView(_key));
    return Scaffold(
      appBar: AppBar(title: const Text('Emergency mode'), backgroundColor: AppColors.red50),
      body: AsyncView(
        value: value,
        onRetry: () => ref.invalidate(_emergencyView(_key)),
        builder: (v) {
          final inc = v.m('incident');
          final active = inc.s('status') == 'active';
          final canRecord = active && inc.b('canRecord');
          final plan = v.mn('plan');
          final status = Labels.of(Labels.incidentStatus, inc.s('status'));
          final steps = <(String, String, IconData)>[
            ('emergency_services_called', 'Emergency services called', Icons.call),
            ('epinephrine_given', 'Epinephrine given', Icons.medication_outlined),
            ('family_contacted', 'Family contacted', Icons.family_restroom),
            ('nurse_arrived', 'Nurse arrived', Icons.medical_services_outlined),
          ];
          final done = inc.l('events').map((e) => e.s('type')).toSet();
          return ScreenList(
            onRefresh: () => ref.refresh(_emergencyView(_key).future),
            children: [
              Row(
                children: [
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text(
                        Fmt.person(inc.m('student')),
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                    ),
                  ),
                  StatusChip(status.$1, tone: status.$2),
                ],
              ),
              Text(
                '${inc.s('reference')} · started ${Fmt.time(inc.sn('startedAt'))} by ${inc.m('startedBy').s('name')}',
              ),
              if (v.l('allergies').isNotEmpty)
                Notice(
                  tone: Tone.red,
                  title: 'Verified allergies',
                  text: v.l('allergies').map((a) => a.s('allergen')).join(', '),
                ),
              if (plan == null)
                const Notice(
                  tone: Tone.amber,
                  title: 'No approved plan',
                  text: 'Follow school policy: call emergency services and the school nurse.',
                )
              else
                Panel(
                  title: 'Approved plan (version ${plan.i('versionNumber')})',
                  child: PlanSections(
                    sections: _responseFirst(plan.l('sections')),
                    highlightKey: 'response_steps',
                  ),
                ),
              if (canRecord)
                Panel(
                  title: 'Record what you did',
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_lastRecorded != null)
                        Padding(
                          padding: const EdgeInsets.only(bottom: Space.sm),
                          child: Semantics(
                            liveRegion: true,
                            child: Notice(tone: Tone.teal, text: _lastRecorded!),
                          ),
                        ),
                      for (final step in steps)
                        Padding(
                          padding: const EdgeInsets.only(bottom: Space.sm),
                          child: OutlinedButton.icon(
                            key: Key('step-${step.$1}'),
                            icon: Icon(
                              done.contains(step.$1) ? Icons.check_circle : step.$3,
                              color: done.contains(step.$1) ? AppColors.teal700 : null,
                            ),
                            label: Align(alignment: Alignment.centerLeft, child: Text(step.$2)),
                            onPressed: _busyType != null
                                ? null
                                : () => step.$1 == 'epinephrine_given'
                                      ? _askAndRecord(
                                          step.$1,
                                          'Device or product used (optional)',
                                          'device',
                                        )
                                      : _record(step.$1),
                          ),
                        ),
                      OutlinedButton.icon(
                        icon: const Icon(Icons.swap_horiz),
                        label: const Align(
                          alignment: Alignment.centerLeft,
                          child: Text('Handed over to…'),
                        ),
                        onPressed: _busyType != null
                            ? null
                            : () =>
                                  _askAndRecord('handover', 'Who took over?', 'to', required: true),
                      ),
                      const SizedBox(height: Space.sm),
                      OutlinedButton.icon(
                        icon: const Icon(Icons.edit_note),
                        label: const Align(
                          alignment: Alignment.centerLeft,
                          child: Text('Add a note'),
                        ),
                        onPressed: _busyType != null
                            ? null
                            : () => _askAndRecord('note', 'Note', 'text', required: true),
                      ),
                    ],
                  ),
                ),
              Panel(
                title: 'Timeline',
                child: Column(
                  children: [
                    for (final e in inc.l('events'))
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        leading: Text(
                          Fmt.time(e.sn('occurredAt')),
                          style: const TextStyle(fontFeatures: [FontFeature.tabularFigures()]),
                        ),
                        title: Text(Labels.eventType[e.s('type')] ?? e.s('type')),
                        subtitle: Text(
                          [
                            if (e.s('device').isNotEmpty) 'Device: ${e.s('device')}',
                            if (e.s('to').isNotEmpty) 'To: ${e.s('to')}',
                            if (e.s('text').isNotEmpty) e.s('text'),
                            e.m('recordedBy').s('name'),
                          ].join(' · '),
                        ),
                      ),
                  ],
                ),
              ),
              if (v.l('contacts').isNotEmpty)
                Panel(
                  title: 'Emergency contacts',
                  child: Column(
                    children: [
                      for (final c in v.l('contacts'))
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(c.s('name')),
                          subtitle: Text(c.s('relationship')),
                          trailing: SelectableText(c.s('phone')),
                        ),
                    ],
                  ),
                ),
              if (active && inc.b('canEnd'))
                OutlinedButton(
                  style: OutlinedButton.styleFrom(foregroundColor: AppColors.red700),
                  onPressed: _end,
                  child: const Text('End emergency mode'),
                ),
              if (!active)
                const Notice(
                  tone: Tone.navy,
                  text: 'Emergency mode has ended. The nurse or an administrator completes the report on the web app.',
                ),
            ],
          );
        },
      ),
    );
  }
}

List<Map<String, dynamic>> _responseFirst(List<Map<String, dynamic>> sections) => [
  ...sections.where((s) => s['key'] == 'response_steps'),
  ...sections.where((s) => s['key'] != 'response_steps'),
];

Future<String?> _prompt(
  BuildContext context,
  String label, {
  bool required = false,
  String confirm = 'Record',
}) {
  final c = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setState) => AlertDialog(
        title: Text(label),
        content: TextField(
          controller: c,
          autofocus: true,
          onChanged: (_) => setState(() {}),
          maxLines: null,
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Back')),
          FilledButton(
            onPressed: required && c.text.trim().isEmpty
                ? null
                : () => Navigator.pop(ctx, c.text.trim()),
            child: Text(confirm),
          ),
        ],
      ),
    ),
  );
}
