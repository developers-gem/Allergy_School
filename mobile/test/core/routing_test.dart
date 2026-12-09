import 'package:allergy_school/core/authentication/models.dart';
import 'package:allergy_school/core/authentication/session_controller.dart';
import 'package:allergy_school/core/networking/api_error.dart';
import 'package:allergy_school/core/notifications/push_service.dart';
import 'package:allergy_school/core/routing/links.dart';
import 'package:allergy_school/core/routing/router.dart';
import 'package:allergy_school/core/routing/tabs.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/fake_api.dart';

const sid = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const other = 'cccccccccccccccccccccccc';
const id = '0123456789abcdef01234567';

Membership membership(List<String> roles, List<String> perms) => Membership.fromJson({
  ...(mePayload()['memberships'] as List).first as Map<String, dynamic>,
  'roles': roles,
  'permissions': perms,
});

SignedIn signedIn({String? active = sid}) => SignedIn(
  user: AppUser.fromJson((tokenPayload('', '')['user'] as Map).cast()),
  memberships: [
    membership(['nurse'], ['student.read']),
  ],
  activeSchoolId: active,
);

void main() {
  group('redirectFor', () {
    test('signed out: any page goes to sign-in and remembers where it was going', () {
      expect(
        redirectFor(const SignedOut(), Uri.parse('/s/$sid/guides/$id')),
        '/login?from=${Uri.encodeComponent('/s/$sid/guides/$id')}',
      );
      expect(redirectFor(const SignedOut(), Uri.parse('/login')), isNull);
    });

    test('restoring and offline states hold the target', () {
      expect(
        redirectFor(const SessionRestoring(), Uri.parse('/s/$sid/home')),
        startsWith('/start?from='),
      );
      expect(
        redirectFor(SessionUnreachable(ApiFailure.network()), Uri.parse('/start')),
        startsWith('/offline'),
      );
    });

    test('after sign-in: goes to the remembered page, else the active school', () {
      expect(
        redirectFor(
          signedIn(),
          Uri.parse('/login?from=${Uri.encodeComponent('/s/$sid/tasks/$id')}'),
        ),
        '/s/$sid/tasks/$id',
      );
      expect(redirectFor(signedIn(), Uri.parse('/login')), '/s/$sid/home');
      expect(redirectFor(signedIn(active: null), Uri.parse('/start')), '/schools');
    });

    test('a link to another school is refused', () {
      expect(redirectFor(signedIn(), Uri.parse('/s/$other/students')), '/schools?denied=1');
      expect(redirectFor(signedIn(), Uri.parse('/open/$other/$id')), '/schools?denied=1');
      expect(redirectFor(signedIn(), Uri.parse('/s/$sid/students')), isNull);
    });
  });

  group('appLocationFor', () {
    test('maps web links to app routes', () {
      expect(appLocationFor('/s/$sid/guides/$id'), '/s/$sid/guides/$id');
      expect(appLocationFor('/s/$sid/incidents/$id'), '/s/$sid/emergency/$id');
      expect(appLocationFor('/s/$sid/training/courses/$id'), '/s/$sid/training/courses/$id');
      expect(
        appLocationFor('https://app.example.test/s/$sid/messages/$id'),
        '/s/$sid/messages/$id',
      );
    });

    test('unknown pages fall back to the inbox; malformed links are ignored', () {
      expect(appLocationFor('/s/$sid/analytics'), '/s/$sid/inbox');
      expect(appLocationFor('/s/$sid/guides/not-an-id'), '/s/$sid/inbox');
      expect(appLocationFor('/s/nope/home'), isNull);
      expect(appLocationFor('/account'), isNull);
    });
  });

  group('tabsFor', () {
    test('a teacher gets Today, Students, Training, Inbox, Report', () {
      final m = membership(['teacher'], ['student.read', 'training.take', 'incident.report']);
      expect(tabsFor(m).map((t) => t.label), ['Today', 'Students', 'Training', 'Inbox', 'Report']);
    });

    test('tabs needing a permission the person lacks are hidden', () {
      final m = membership(['teacher'], ['student.read']);
      expect(tabsFor(m).map((t) => t.label), ['Today', 'Students', 'Inbox']);
    });

    test('a guardian gets the family layout', () {
      final m = membership(['guardian'], ['school.read', 'planQuestion.ask']);
      expect(layoutFor(m), Layout.guardian);
      expect(tabsFor(m).map((t) => t.label), [
        'Home',
        'Children',
        'Messages',
        'Questions',
        'Profile',
      ]);
    });

    test('cafeteria staff get Scan, Menu and History', () {
      final m = membership(['cafeteria'], ['cafeteria.review']);
      expect(tabsFor(m).map((t) => t.label), ['Today', 'Scan', 'Menu', 'History', 'More']);
    });
  });

  group('PushTarget', () {
    test('reads only ids from the payload', () {
      final t = PushTarget.fromData({
        'type': 'guide_approved',
        'notificationId': id,
        'schoolId': sid,
      });
      expect(t!.location, '/open/$sid/$id');
    });

    test('rejects payloads without valid ids', () {
      expect(PushTarget.fromData({'notificationId': id}), isNull);
      expect(PushTarget.fromData({'notificationId': '../x', 'schoolId': sid}), isNull);
    });
  });
}
