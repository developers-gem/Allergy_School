import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/l10n/format.dart';
import '../../../core/l10n/labels.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/providers.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';
import '../../home/presentation/home_screen.dart';
import '../data/emergency_repository.dart';
import 'student_search.dart';

/// A short report written after the fact (near miss, possible exposure). For a reaction
/// happening now, use emergency mode instead.
class QuickReportScreen extends ConsumerStatefulWidget {
  const QuickReportScreen({super.key});

  @override
  ConsumerState<QuickReportScreen> createState() => _QuickReportScreenState();
}

class _QuickReportScreenState extends ConsumerState<QuickReportScreen> {
  static const _categories = [
    'near_miss',
    'suspected_exposure',
    'allergy_incident',
    'cafeteria',
    'other',
  ];
  Map<String, dynamic>? _student;
  String _category = 'near_miss';
  DateTime _occurredAt = DateTime.now();
  final _location = TextEditingController();
  final _description = TextEditingController();
  Map<String, String> _errors = const {};
  bool _busy = false;

  @override
  void dispose() {
    _location.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _pickTime() async {
    final d = await showDatePicker(
      context: context,
      initialDate: _occurredAt,
      firstDate: DateTime.now().subtract(const Duration(days: 30)),
      lastDate: DateTime.now(),
    );
    if (d == null || !mounted) return;
    final t = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_occurredAt),
    );
    if (t == null) return;
    setState(() => _occurredAt = DateTime(d.year, d.month, d.day, t.hour, t.minute));
  }

  Future<void> _submit() async {
    final errors = <String, String>{
      if (_student == null) 'studentId': 'Choose the student.',
      if (_description.text.trim().isEmpty) 'description': 'Describe what happened.',
    };
    setState(() => _errors = errors);
    if (errors.isNotEmpty) return;
    setState(() => _busy = true);
    try {
      final r = await EmergencyRepository(ref.read(apiClientProvider), context.school.schoolId)
          .report(
            studentId: _student!['id'] as String,
            category: _category,
            occurredAt: _occurredAt,
            location: _location.text.trim(),
            description: _description.text.trim(),
          );
      if (!mounted) return;
      showDone(context, 'Report ${r['reference'] ?? ''} sent to the nurse');
      context.go('${context.base}/home');
    } on ApiFailure catch (f) {
      if (!mounted) return;
      setState(() => _errors = f.fieldErrors);
      showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Report an incident')),
      body: ScreenList(
        children: [
          const Notice(
            tone: Tone.red,
            text: 'Is a child reacting right now? Use emergency mode instead.',
          ),
          const EmergencyButton(),
          if (_student == null) ...[
            StudentSearch(label: 'Which student?', onSelected: (s) => setState(() => _student = s)),
            if (_errors['studentId'] != null)
              Text(_errors['studentId']!, style: const TextStyle(color: AppColors.red700)),
          ] else
            Panel(
              title: Fmt.person(_student),
              trailing: TextButton(
                onPressed: () => setState(() => _student = null),
                child: const Text('Change'),
              ),
              child: Text('Grade ${_student!['grade'] ?? ''}'),
            ),
          DropdownButtonFormField<String>(
            initialValue: _category,
            decoration: const InputDecoration(labelText: 'What kind of incident?'),
            items: [
              for (final c in _categories)
                DropdownMenuItem(value: c, child: Text(Labels.incidentCategory[c]!)),
            ],
            onChanged: (v) => setState(() => _category = v ?? _category),
          ),
          ListTile(
            shape: const RoundedRectangleBorder(
              side: BorderSide(color: AppColors.borderStrong),
              borderRadius: BorderRadius.all(Radii.md),
            ),
            tileColor: AppColors.surface,
            title: const Text('When did it happen?'),
            subtitle: Text(Fmt.dateTime(_occurredAt.toIso8601String())),
            trailing: const Icon(Icons.edit_calendar_outlined),
            onTap: _pickTime,
          ),
          TextField(
            controller: _location,
            decoration: const InputDecoration(labelText: 'Where? (optional)'),
          ),
          TextField(
            key: const Key('report-description'),
            controller: _description,
            minLines: 4,
            maxLines: 10,
            decoration: InputDecoration(
              labelText: 'What happened?',
              alignLabelWithHint: true,
              errorText: _errors['description'],
            ),
          ),
          FilledButton(
            onPressed: _busy ? null : _submit,
            child: Text(_busy ? 'Sending…' : 'Send report'),
          ),
        ],
      ),
    );
  }
}
