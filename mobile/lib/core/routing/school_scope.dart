import 'package:material_ui/material_ui.dart';

import '../authentication/models.dart';

/// Makes the school in the current URL (`/s/:schoolId/...`) available to screens below it.
/// The router only builds it for a school the person belongs to.
class SchoolScope extends InheritedWidget {
  const SchoolScope({super.key, required this.membership, required super.child});
  final Membership membership;

  static Membership of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<SchoolScope>();
    assert(scope != null, 'SchoolScope.of() used outside a school route');
    return scope!.membership;
  }

  @override
  bool updateShouldNotify(SchoolScope old) => old.membership != membership;
}

extension SchoolContext on BuildContext {
  Membership get school => SchoolScope.of(this);

  /// `/schools/:id` API prefix for the current school.
  String get api => '/schools/${SchoolScope.of(this).schoolId}';

  /// `/s/:id` app route prefix for the current school.
  String get base => '/s/${SchoolScope.of(this).schoolId}';
}
