import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../features/auth/presentation/login_screen.dart';
import '../../features/auth/presentation/more_screen.dart';
import '../../features/auth/presentation/school_picker_screen.dart';
import '../../features/auth/presentation/startup_screens.dart';
import '../../features/cafeteria/presentation/cafeteria_screens.dart';
import '../../features/cafeteria/presentation/review_screen.dart';
import '../../features/emergency/presentation/emergency_screen.dart';
import '../../features/emergency/presentation/quick_report_screen.dart';
import '../../features/family/presentation/family_screens.dart';
import '../../features/guidance/presentation/guidance_screens.dart';
import '../../features/guidance/presentation/plan_assistant_screens.dart';
import '../../features/home/presentation/home_screen.dart';
import '../../features/inbox/presentation/inbox_screens.dart';
import '../../features/students/presentation/student_screens.dart';
import '../../features/tasks/presentation/task_screens.dart';
import '../../features/training/presentation/training_screens.dart';
import '../authentication/session_controller.dart';
import '../providers.dart';
import 'shell.dart';

final routerProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier<int>(0);
  ref.listen(sessionProvider, (_, _) => refresh.value++);
  ref.onDispose(refresh.dispose);
  final router = GoRouter(
    initialLocation: '/start',
    refreshListenable: refresh,
    redirect: (context, state) => redirectFor(ref.read(sessionProvider), state.uri),
    routes: buildRoutes(),
  );
  ref.onDispose(router.dispose);
  return router;
});

/// The whole access policy of the router, kept pure so it can be unit-tested.
String? redirectFor(SessionState session, Uri uri) {
  final path = uri.path;
  const startup = {'/start', '/offline'};
  switch (session) {
    case SessionRestoring():
      return path == '/start' ? null : '/start?from=${Uri.encodeComponent(_target(uri))}';
    case SessionUnreachable():
      return path == '/offline' ? null : '/offline?from=${Uri.encodeComponent(_target(uri))}';
    case SignedOut():
      if (path == '/login') return null;
      final from = _target(uri);
      return from == '/' ? '/login' : '/login?from=${Uri.encodeComponent(from)}';
    case SignedIn(:final memberships, :final activeSchoolId):
      if (path == '/login' || startup.contains(path) || path == '/') {
        final from = uri.queryParameters['from'];
        if (from != null && from.startsWith('/') && from != '/') return from;
        if (activeSchoolId != null) return '/s/$activeSchoolId/home';
        return '/schools';
      }
      final seg = uri.pathSegments;
      if ((seg.isNotEmpty && seg[0] == 's' || seg.isNotEmpty && seg[0] == 'open') &&
          seg.length >= 2) {
        final ok = memberships.any((m) => m.schoolId == seg[1]);
        if (!ok) return '/schools?denied=1';
        if (seg[0] == 's' && seg.length == 2) return '/s/${seg[1]}/home';
      }
      return null;
  }
}

/// The page someone was trying to reach (kept across sign-in), or `/`.
String _target(Uri uri) {
  if (uri.path == '/login' || uri.path == '/start' || uri.path == '/offline') {
    return uri.queryParameters['from'] ?? '/';
  }
  return uri.toString();
}

List<RouteBase> buildRoutes() {
  GoRoute page(
    String path,
    Widget Function(GoRouterState s) build, {
    List<RouteBase> routes = const [],
  }) => GoRoute(path: path, builder: (_, s) => build(s), routes: routes);
  String p(GoRouterState s, String name) => s.pathParameters[name]!;

  return [
    page('/start', (_) => const SplashScreen()),
    page('/offline', (_) => const OfflineScreen()),
    page('/login', (_) => const LoginScreen()),
    page('/schools', (s) => SchoolPickerScreen(denied: s.uri.queryParameters['denied'] == '1')),
    page(
      '/open/:sid/:nid',
      (s) => OpenNotificationScreen(schoolId: p(s, 'sid'), notificationId: p(s, 'nid')),
    ),
    ShellRoute(
      builder: (context, state, child) => SchoolShell(location: state.uri, child: child),
      routes: [
        GoRoute(
          path: '/s/:sid',
          builder: (_, _) => const SizedBox.shrink(),
          routes: [
            page('home', (_) => const HomeScreen()),
            page(
              'more',
              (_) => const MoreScreen(),
              routes: [page('sessions', (_) => const SessionsScreen())],
            ),
            page(
              'students',
              (_) => const StudentsScreen(),
              routes: [page(':studentId', (s) => StudentScreen(studentId: p(s, 'studentId')))],
            ),
            page(
              'emergency',
              (_) => const EmergencyStartScreen(),
              routes: [page(':incidentId', (s) => EmergencyScreen(incidentId: p(s, 'incidentId')))],
            ),
            page('report', (_) => const QuickReportScreen()),
            page('scan', (_) => const ScanScreen()),
            page('menu', (_) => const MenuScreen()),
            page(
              'cafeteria/reviews',
              (_) => const ReviewHistoryScreen(),
              routes: [page(':reviewId', (s) => ReviewScreen(reviewId: p(s, 'reviewId')))],
            ),
            page(
              'training',
              (_) => const TrainingScreen(),
              routes: [page('courses/:courseId', (s) => CourseScreen(courseId: p(s, 'courseId')))],
            ),
            page('inbox', (_) => const InboxScreen()),
            page(
              'messages',
              (_) => const ThreadsScreen(),
              routes: [page(':threadId', (s) => ThreadScreen(threadId: p(s, 'threadId')))],
            ),
            page(
              'tasks',
              (_) => const TasksScreen(),
              routes: [page(':taskId', (s) => TaskScreen(taskId: p(s, 'taskId')))],
            ),
            page(
              'guides',
              (_) => const GuidanceScreen(),
              routes: [page(':guideId', (s) => GuideScreen(guideId: p(s, 'guideId')))],
            ),
            page(
              'briefings',
              (_) => const GuidanceScreen(initialTab: 1),
              routes: [page(':briefingId', (s) => BriefingScreen(briefingId: p(s, 'briefingId')))],
            ),
            page(
              'plan-assistant',
              (s) => PlanAssistantScreen(studentId: s.uri.queryParameters['studentId']),
              routes: [
                page(':questionId', (s) => StaffQuestionScreen(questionId: p(s, 'questionId'))),
              ],
            ),
            page(
              'children',
              (_) => const ChildrenScreen(),
              routes: [page(':studentId', (s) => ChildScreen(studentId: p(s, 'studentId')))],
            ),
            page(
              'plan-questions',
              (_) => const FamilyQuestionsScreen(),
              routes: [page(':questionId', (_) => const FamilyQuestionsScreen())],
            ),
          ],
        ),
      ],
    ),
  ];
}
