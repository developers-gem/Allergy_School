import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../authentication/session_controller.dart';
import '../providers.dart';
import '../widgets/states.dart';
import 'school_scope.dart';
import 'tabs.dart';

/// The tab bar for the school in the URL. The router has already checked that the person
/// belongs to this school.
class SchoolShell extends ConsumerWidget {
  const SchoolShell({super.key, required this.location, required this.child});
  final Uri location;
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    final sid = location.pathSegments.length > 1 ? location.pathSegments[1] : '';
    if (session is! SignedIn) return const Scaffold(body: LoadingState());
    final m = session.memberships.where((m) => m.schoolId == sid).firstOrNull;
    if (m == null) return const Scaffold(body: LoadingState());
    if (session.activeSchoolId != sid) {
      WidgetsBinding.instance.addPostFrameCallback(
        (_) => ref.read(sessionProvider.notifier).selectSchool(sid),
      );
    }
    final tabs = tabsFor(m);
    final rest = location.pathSegments.skip(2).join('/');
    var index = -1;
    var best = -1;
    for (var i = 0; i < tabs.length; i++) {
      final t = tabs[i].path;
      if ((rest == t || rest.startsWith('$t/')) && t.length > best) {
        index = i;
        best = t.length;
      }
    }
    return SchoolScope(
      membership: m,
      child: Scaffold(
        body: child,
        bottomNavigationBar: NavigationBar(
          selectedIndex: index < 0 ? 0 : index,
          indicatorColor: index < 0 ? Colors.transparent : null,
          onDestinationSelected: (i) => context.go('/s/$sid/${tabs[i].path}'),
          destinations: [
            for (final t in tabs) NavigationDestination(icon: Icon(t.icon), label: t.label),
          ],
        ),
      ),
    );
  }
}
