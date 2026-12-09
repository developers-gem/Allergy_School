import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/authentication/models.dart';
import '../../../core/networking/api_client.dart';
import '../../../core/networking/queries.dart';
import '../../../core/providers.dart';
import '../../../core/widgets/blocks.dart';

class TodayItem {
  const TodayItem(this.label, this.icon, this.path, this.count, {this.tone = Tone.amber});
  final String label;
  final IconData icon;
  final String path;
  final int count;
  final Tone tone;
}

class Today {
  const Today(this.items);
  final List<TodayItem> items;
}

/// Counts for the staff home screen, each read from the list endpoint the person can use.
final todayProvider = FutureProvider.autoDispose.family<Today, Membership>((ref, m) async {
  final api = ref.watch(apiClientProvider);
  return loadToday(api, m);
});

Future<Today> loadToday(ApiClient api, Membership m) async {
  final base = '/schools/${m.schoolId}';
  Future<int> count(String path, Map<String, dynamic> q, [String key = 'total']) async {
    final env = await api.getEnvelope(path, query: q);
    return (env['meta'] as Map?)?[key] as int? ?? 0;
  }

  final futures = <Future<TodayItem>>[
    count('$base/notifications', {}, 'unread').then(
      (n) =>
          TodayItem('Unread notifications', Icons.notifications_none, 'inbox', n, tone: Tone.navy),
    ),
    if (m.can('task.update_own'))
      count('$base/tasks', {'ownerId': 'me', 'status': 'active'}).then(
        (n) => TodayItem('My open tasks', Icons.checklist_outlined, 'tasks', n, tone: Tone.navy),
      ),
    if (m.can('guide.acknowledge'))
      api.get('$base/emergency-guides').then((d) {
        final n = asMaps(d)
            .where((g) => g['status'] == 'approved' && g['acknowledgedAt'] == null)
            .length;
        return TodayItem('Emergency guides to read', Icons.menu_book_outlined, 'guides', n);
      }),
    if (m.can('briefing.receive'))
      api.get('$base/staff-briefings/inbox').then((d) {
        final n = asMaps(d).where((b) => b['acknowledgedAt'] == null).length;
        return TodayItem('Briefings to read', Icons.campaign_outlined, 'briefings', n);
      }),
    if (m.can('training.take'))
      api.get('$base/training/mine').then((d) {
        final n = asMaps(d).where((c) => c['status'] != 'completed').length;
        return TodayItem('Training to complete', Icons.school_outlined, 'training', n);
      }),
  ];
  return Today(await Future.wait(futures));
}
