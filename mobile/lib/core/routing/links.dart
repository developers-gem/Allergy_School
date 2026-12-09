/// Maps a link from a notification, an email or a universal link (web paths such as
/// `/s/:schoolId/guides/:id`) to a route this app has. Unknown paths fall back to the inbox,
/// where the notification itself is shown.
String? appLocationFor(String link) {
  final uri = Uri.tryParse(link);
  if (uri == null) return null;
  final seg = uri.pathSegments.where((s) => s.isNotEmpty).toList();
  if (seg.length < 2 || seg[0] != 's' || !_id.hasMatch(seg[1])) return null;
  final base = '/s/${seg[1]}';
  final rest = seg.sublist(2);
  if (rest.isEmpty) return '$base/home';
  final known = <List<String>>[
    ['home'],
    ['students'],
    ['students', '*'],
    ['children'],
    ['children', '*'],
    ['emergency', '*'],
    ['incidents', '*'],
    ['guides'],
    ['guides', '*'],
    ['briefings'],
    ['briefings', '*'],
    ['tasks'],
    ['tasks', '*'],
    ['training'],
    ['training', 'courses', '*'],
    ['messages'],
    ['messages', '*'],
    ['plan-questions'],
    ['plan-questions', '*'],
    ['plan-assistant'],
    ['plan-assistant', '*'],
    ['cafeteria', 'reviews'],
    ['cafeteria', 'reviews', '*'],
    ['notifications'],
  ];
  for (final pattern in known) {
    if (_matches(pattern, rest)) {
      if (rest[0] == 'incidents') return '$base/emergency/${rest[1]}';
      if (rest[0] == 'notifications') return '$base/inbox';
      return '$base/${rest.join('/')}';
    }
  }
  return '$base/inbox';
}

final _id = RegExp(r'^[a-f0-9]{24}$');

bool _matches(List<String> pattern, List<String> path) {
  if (pattern.length != path.length) return false;
  for (var i = 0; i < pattern.length; i++) {
    if (pattern[i] == '*') {
      if (!_id.hasMatch(path[i])) return false;
    } else if (pattern[i] != path[i]) {
      return false;
    }
  }
  return true;
}
