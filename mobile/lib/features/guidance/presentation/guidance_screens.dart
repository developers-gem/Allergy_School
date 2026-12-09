import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/l10n/format.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/networking/queries.dart';
import '../../../core/providers.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';

/// Nurse-approved emergency guides and role briefings to read and acknowledge.
/// Drafting and approval happen on the web app.
class GuidanceScreen extends ConsumerWidget {
  const GuidanceScreen({super.key, this.initialTab = 0});
  final int initialTab;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final m = context.school;
    final tabs = [
      if (m.can('guide.acknowledge'))
        ('Emergency guides', '${context.api}/emergency-guides', 'guides'),
      if (m.can('briefing.receive'))
        ('Briefings', '${context.api}/staff-briefings/inbox', 'briefings'),
    ];
    if (tabs.isEmpty) {
      return Scaffold(
        appBar: AppBar(title: const Text('Guides')),
        body: const ErrorState(error: 'forbidden'),
      );
    }
    return DefaultTabController(
      length: tabs.length,
      initialIndex: initialTab.clamp(0, tabs.length - 1),
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Guides and briefings'),
          bottom: TabBar(tabs: [for (final t in tabs) Tab(text: t.$1)]),
        ),
        body: TabBarView(
          children: [for (final t in tabs) _GuidanceList(path: t.$2, route: t.$3)],
        ),
      ),
    );
  }
}

class _GuidanceList extends ConsumerWidget {
  const _GuidanceList({required this.path, required this.route});
  final String path;
  final String route;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return AsyncView(
      value: ref.watch(apiList(path)),
      onRetry: () => ref.invalidate(apiList(path)),
      isEmpty: (e) => asMaps(e['data']).where((g) => g['status'] != 'draft').isEmpty,
      empty: const EmptyState(title: 'Nothing to read', icon: Icons.menu_book_outlined),
      builder: (env) => ScreenList(
        onRefresh: () => ref.refresh(apiList(path).future),
        children: [
          for (final g in asMaps(env['data']).where((g) => g['status'] != 'draft'))
            Card(
              child: ListTile(
                title: Text(g.m('student').s('name')),
                subtitle: Text(g.sn('targetRole') ?? 'Emergency guide'),
                trailing: g.sn('acknowledgedAt') == null
                    ? const StatusChip('To read', tone: Tone.amber)
                    : const StatusChip('Read', tone: Tone.teal),
                onTap: () => context.go('${context.base}/$route/${g.s('id')}'),
              ),
            ),
        ],
      ),
    );
  }
}

class _AckButton extends ConsumerStatefulWidget {
  const _AckButton({required this.path, required this.onDone});
  final String path;
  final VoidCallback onDone;

  @override
  ConsumerState<_AckButton> createState() => _AckButtonState();
}

class _AckButtonState extends ConsumerState<_AckButton> {
  bool _busy = false;

  @override
  Widget build(BuildContext context) => FilledButton.icon(
    key: const Key('acknowledge'),
    icon: const Icon(Icons.done_all),
    label: Text(_busy ? 'Saving…' : 'I have read this'),
    onPressed: _busy
        ? null
        : () async {
            setState(() => _busy = true);
            try {
              await ref.read(apiClientProvider).post(widget.path);
              widget.onDone();
              if (context.mounted) {
                showDone(context, 'Thank you — your acknowledgement was recorded');
              }
            } on ApiFailure catch (f) {
              if (context.mounted) showFailure(context, f);
            } finally {
              if (mounted) setState(() => _busy = false);
            }
          },
  );
}

class GuideScreen extends ConsumerWidget {
  const GuideScreen({super.key, required this.guideId});
  final String guideId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/emergency-guides/$guideId';
    return Scaffold(
      appBar: AppBar(title: const Text('Emergency guide')),
      body: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        builder: (raw) {
          final g = asMap(raw);
          return ScreenList(
            children: [
              Semantics(
                header: true,
                child: Text(
                  g.m('student').s('name'),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              Text(
                'Approved by the nurse ${Fmt.date(g.sn('approvedAt'))} · plan version ${g.i('planVersionNumber')}',
              ),
              const Notice(
                text: 'The approved plan takes precedence. In an emergency, open emergency mode.',
              ),
              if (g.b('planChanged'))
                const Notice(
                  tone: Tone.amber,
                  text:
                      'The plan has changed since this guide was approved. Check the current plan.',
                ),
              Panel(child: PlanSections(sections: g.l('sections'))),
              if (g.m('can').b('acknowledge'))
                _AckButton(path: '$path/acknowledge', onDone: () => ref.invalidate(apiGet(path)))
              else if (g.sn('acknowledgedAt') != null)
                Notice(
                  tone: Tone.teal,
                  text: 'You confirmed you read this on ${Fmt.date(g.sn('acknowledgedAt'))}.',
                ),
            ],
          );
        },
      ),
    );
  }
}

class BriefingScreen extends ConsumerWidget {
  const BriefingScreen({super.key, required this.briefingId});
  final String briefingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/staff-briefings/$briefingId';
    return Scaffold(
      appBar: AppBar(title: const Text('Briefing')),
      body: AsyncView(
        value: ref.watch(apiGet(path)),
        onRetry: () => ref.invalidate(apiGet(path)),
        builder: (raw) {
          final b = asMap(raw);
          final byFocus = <String, List<Map<String, dynamic>>>{};
          for (final p in b.l('paragraphs')) {
            byFocus.putIfAbsent(p.s('focus'), () => []).add(p);
          }
          return ScreenList(
            children: [
              Semantics(
                header: true,
                child: Text(
                  b.m('student').s('name'),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
              ),
              Text('For: ${b.s('targetRole')} · sent ${Fmt.date(b.sn('deliveredAt'))}'),
              const Notice(
                text: 'Text taken from the approved plan and approved by the nurse. The plan takes precedence.',
              ),
              if (b.b('planChanged'))
                const Notice(
                  tone: Tone.amber,
                  text: 'The plan has changed since this briefing was approved.',
                ),
              for (final e in byFocus.entries)
                Panel(
                  title: e.key,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      for (final p in e.value)
                        Padding(
                          padding: const EdgeInsets.only(bottom: Space.sm),
                          child: Text(p.s('text')),
                        ),
                    ],
                  ),
                ),
              if (b.m('can').b('acknowledge'))
                _AckButton(path: '$path/acknowledge', onDone: () => ref.invalidate(apiGet(path)))
              else if (b.sn('acknowledgedAt') != null)
                Notice(
                  tone: Tone.teal,
                  text: 'You confirmed you read this on ${Fmt.date(b.sn('acknowledgedAt'))}.',
                ),
            ],
          );
        },
      ),
    );
  }
}

/// Paragraphs the AI or the nurse cited (`[{pid, text, ...}]`), quoted from the plan.
class Citations extends StatelessWidget {
  const Citations({super.key, required this.items});
  final List<Map<String, dynamic>> items;

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: Space.sm),
        const Text('From the approved plan:', style: TextStyle(fontWeight: FontWeight.w600)),
        for (final c in items)
          Container(
            margin: const EdgeInsets.only(top: Space.xs),
            padding: const EdgeInsets.all(Space.sm),
            decoration: const BoxDecoration(
              color: AppColors.surface,
              border: Border(left: BorderSide(color: AppColors.navy600, width: 3)),
            ),
            child: Text(c.s('text')),
          ),
      ],
    );
  }
}
