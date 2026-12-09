/// The signed-in person, as `/me` and the auth endpoints return them.
class AppUser {
  const AppUser({
    required this.id,
    required this.email,
    required this.firstName,
    required this.lastName,
    this.platformRole,
  });

  final String id;
  final String email;
  final String firstName;
  final String lastName;
  final String? platformRole;

  String get displayName => '$firstName $lastName'.trim();

  factory AppUser.fromJson(Map<String, dynamic> j) => AppUser(
    id: j['id'] as String,
    email: j['email'] as String,
    firstName: (j['firstName'] as String?) ?? '',
    lastName: (j['lastName'] as String?) ?? '',
    platformRole: j['platformRole'] as String?,
  );
}

/// A school the person belongs to, with the roles and permissions the server computed.
/// The app never derives permissions itself: it only reads this list.
class Membership {
  const Membership({
    required this.membershipId,
    required this.schoolId,
    required this.schoolName,
    required this.timezone,
    required this.roles,
    required this.permissions,
  });

  final String membershipId;
  final String schoolId;
  final String schoolName;
  final String timezone;
  final List<String> roles;
  final Set<String> permissions;

  bool can(String permission) => permissions.contains(permission);

  factory Membership.fromJson(Map<String, dynamic> j) {
    final school = (j['school'] as Map).cast<String, dynamic>();
    return Membership(
      membershipId: j['membershipId'] as String,
      schoolId: school['id'] as String,
      schoolName: school['name'] as String,
      timezone: (school['timezone'] as String?) ?? 'UTC',
      roles: (j['roles'] as List).cast<String>(),
      permissions: (j['permissions'] as List).cast<String>().toSet(),
    );
  }
}

/// What a successful sign-in or refresh returns.
class AuthTokens {
  const AuthTokens({
    required this.accessToken,
    required this.expiresIn,
    required this.sessionId,
    required this.refreshToken,
    required this.user,
  });

  final String accessToken;
  final int expiresIn;
  final String sessionId;
  final String refreshToken;
  final AppUser user;

  factory AuthTokens.fromJson(Map<String, dynamic> j) => AuthTokens(
    accessToken: j['accessToken'] as String,
    expiresIn: (j['expiresIn'] as num).toInt(),
    sessionId: j['sessionId'] as String,
    refreshToken: j['refreshToken'] as String,
    user: AppUser.fromJson((j['user'] as Map).cast<String, dynamic>()),
  );
}
