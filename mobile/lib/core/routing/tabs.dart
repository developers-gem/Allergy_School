import 'package:material_ui/material_ui.dart';

import '../authentication/models.dart';

/// Which layout a membership gets. Only the layout depends on the role; every screen and
/// action is still gated by the permissions the server returned, and the server re-checks.
enum Layout { admin, nurse, teacher, cafeteria, guardian, staff }

Layout layoutFor(Membership m) {
  final r = m.roles;
  if (r.contains('school_admin')) return Layout.admin;
  if (r.contains('nurse')) return Layout.nurse;
  if (r.contains('cafeteria')) return Layout.cafeteria;
  if (r.contains('teacher')) return Layout.teacher;
  if (r.contains('guardian') && !m.can('student.read')) return Layout.guardian;
  return Layout.staff;
}

class TabSpec {
  const TabSpec(this.label, this.icon, this.path, {this.permission});
  final String label;
  final IconData icon;

  /// Relative to `/s/:schoolId`.
  final String path;
  final String? permission;
}

const _home = TabSpec('Home', Icons.home_outlined, 'home');
const _today = TabSpec('Today', Icons.today_outlined, 'home');
const _students = TabSpec('Students', Icons.people_outline, 'students', permission: 'student.read');
const _tasks = TabSpec('Tasks', Icons.checklist_outlined, 'tasks', permission: 'task.update_own');
const _inbox = TabSpec('Inbox', Icons.inbox_outlined, 'inbox');
const _more = TabSpec('More', Icons.menu, 'more');

List<TabSpec> tabsFor(Membership m) {
  final all = switch (layoutFor(m)) {
    Layout.admin => [_home, _students, _tasks, _inbox, _more],
    Layout.nurse => [_today, _students, _tasks, _inbox, _more],
    Layout.teacher => [
      _today,
      _students,
      const TabSpec('Training', Icons.school_outlined, 'training', permission: 'training.take'),
      _inbox,
      const TabSpec('Report', Icons.report_outlined, 'report', permission: 'incident.report'),
    ],
    Layout.cafeteria => [
      _today,
      const TabSpec(
        'Scan',
        Icons.document_scanner_outlined,
        'scan',
        permission: 'cafeteria.review',
      ),
      const TabSpec('Menu', Icons.restaurant_menu, 'menu', permission: 'cafeteria.review'),
      const TabSpec('History', Icons.history, 'cafeteria/reviews', permission: 'cafeteria.review'),
      _more,
    ],
    Layout.guardian => [
      _home,
      const TabSpec('Children', Icons.child_care_outlined, 'children'),
      const TabSpec('Messages', Icons.forum_outlined, 'messages'),
      const TabSpec(
        'Questions',
        Icons.help_outline,
        'plan-questions',
        permission: 'planQuestion.ask',
      ),
      const TabSpec('Profile', Icons.person_outline, 'more'),
    ],
    Layout.staff => [_today, _students, _inbox, _more],
  };
  return [
    for (final t in all)
      if (t.permission == null || m.can(t.permission!)) t,
  ];
}
