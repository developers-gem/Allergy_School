import 'package:intl/intl.dart';

/// Date and time formatting. Text is English for now; see docs/phase-9/README.md (gaps).
abstract final class Fmt {
  static String date(String? iso) {
    if (iso == null || iso.isEmpty) return '—';
    final d = DateTime.tryParse(iso);
    return d == null ? iso : DateFormat.yMMMd().format(d.toLocal());
  }

  static String dateTime(String? iso) {
    if (iso == null || iso.isEmpty) return '—';
    final d = DateTime.tryParse(iso);
    return d == null ? iso : DateFormat.yMMMd().add_Hm().format(d.toLocal());
  }

  static String time(String? iso) {
    if (iso == null) return '—';
    final d = DateTime.tryParse(iso);
    return d == null ? iso : DateFormat.Hm().format(d.toLocal());
  }

  /// "Ada Example" from `{firstName, lastName, preferredName}`.
  static String person(Map<String, dynamic>? p) {
    if (p == null) return '';
    final first = (p['preferredName'] as String?)?.isNotEmpty == true
        ? p['preferredName']
        : p['firstName'];
    return '${first ?? ''} ${p['lastName'] ?? ''}'.trim();
  }
}
