import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/l10n/format.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/providers.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/theme/tokens.dart';
import '../data/emergency_repository.dart';

/// Search field that lists matching students (uses the emergency search, which every
/// reporter can use and which returns names only).
class StudentSearch extends ConsumerStatefulWidget {
  const StudentSearch({super.key, required this.onSelected, this.label = 'Student name'});
  final void Function(Map<String, dynamic> student) onSelected;
  final String label;

  @override
  ConsumerState<StudentSearch> createState() => _StudentSearchState();
}

class _StudentSearchState extends ConsumerState<StudentSearch> {
  Timer? _debounce;
  List<Map<String, dynamic>> _results = const [];
  String? _error;
  bool _searched = false;

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  void _changed(String q) {
    _debounce?.cancel();
    if (q.trim().length < 2) {
      setState(() {
        _results = const [];
        _searched = false;
      });
      return;
    }
    final repo = EmergencyRepository(ref.read(apiClientProvider), context.school.schoolId);
    _debounce = Timer(const Duration(milliseconds: 250), () async {
      try {
        final r = await repo.search(q.trim());
        if (!mounted) return;
        setState(() {
          _results = r;
          _error = null;
          _searched = true;
        });
      } on ApiFailure catch (f) {
        if (mounted) setState(() => _error = f.message);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          key: const Key('student-search'),
          autofocus: true,
          decoration: InputDecoration(
            labelText: widget.label,
            prefixIcon: const Icon(Icons.search),
          ),
          onChanged: _changed,
        ),
        if (_error != null)
          Padding(
            padding: const EdgeInsets.only(top: Space.sm),
            child: Text(_error!, style: const TextStyle(color: AppColors.red700)),
          ),
        if (_searched && _results.isEmpty)
          const Padding(
            padding: EdgeInsets.only(top: Space.sm),
            child: Text('No matching students.'),
          ),
        for (final s in _results)
          Card(
            margin: const EdgeInsets.only(top: Space.sm),
            child: ListTile(
              title: Text(Fmt.person(s)),
              subtitle: Text(
                [
                  'Grade ${s['grade'] ?? ''}',
                  '${s['classroom'] ?? ''}',
                ].where((x) => x.trim().isNotEmpty).join(' · '),
              ),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => widget.onSelected(s),
            ),
          ),
      ],
    );
  }
}
