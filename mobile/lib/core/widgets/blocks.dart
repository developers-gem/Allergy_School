import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

enum Tone { neutral, navy, teal, amber, red, indigo }

({Color fg, Color bg}) toneColors(Tone tone) => switch (tone) {
  Tone.navy => (fg: AppColors.navy800, bg: AppColors.navy100),
  Tone.teal => (fg: AppColors.teal700, bg: AppColors.teal50),
  Tone.amber => (fg: AppColors.amber700, bg: AppColors.amber50),
  Tone.red => (fg: AppColors.red700, bg: AppColors.red50),
  Tone.indigo => (fg: AppColors.indigo600, bg: AppColors.indigo50),
  Tone.neutral => (fg: AppColors.textMuted, bg: AppColors.canvas),
};

/// A status shown as text in a tinted, outlined box: never colour alone.
class StatusChip extends StatelessWidget {
  const StatusChip(this.label, {super.key, this.tone = Tone.neutral});
  final String label;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = toneColors(tone);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: Space.sm, vertical: 2),
      decoration: BoxDecoration(
        color: c.bg,
        borderRadius: const BorderRadius.all(Radii.sm),
        border: Border.all(color: c.fg.withValues(alpha: 0.4)),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelMedium
            ?.copyWith(color: c.fg, fontWeight: FontWeight.w600),
      ),
    );
  }
}

/// Frames content an AI produced that no person has reviewed. Indigo is reserved for this.
class AiDraftFrame extends StatelessWidget {
  const AiDraftFrame({
    super.key,
    required this.child,
    this.title = 'AI draft — not reviewed',
    this.note = 'Check it against the source before you rely on it. It is not part of any record.',
  });

  final Widget child;
  final String title;
  final String note;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Semantics(
      container: true,
      label: title,
      child: Container(
        decoration: const BoxDecoration(
          color: AppColors.indigo50,
          borderRadius: BorderRadius.all(Radii.lg),
          border: Border(left: BorderSide(color: AppColors.indigo600, width: 4)),
        ),
        padding: const EdgeInsets.all(Space.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const ExcludeSemantics(
                  child: Icon(Icons.auto_awesome_outlined, size: 18, color: AppColors.indigo600),
                ),
                const SizedBox(width: Space.xs),
                Expanded(
                  child: Text(
                    title,
                    style: t.titleSmall?.copyWith(
                      color: AppColors.indigo600,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: Space.xs),
            Text(note, style: t.bodySmall?.copyWith(color: AppColors.textMuted)),
            const SizedBox(height: Space.sm),
            child,
          ],
        ),
      ),
    );
  }
}

/// A coloured notice (information, warning or danger) with an icon and text.
class Notice extends StatelessWidget {
  const Notice({super.key, required this.text, this.tone = Tone.navy, this.title});
  final String text;
  final String? title;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = toneColors(tone);
    final icon = switch (tone) {
      Tone.red => Icons.warning_amber_rounded,
      Tone.amber => Icons.info_outline,
      Tone.teal => Icons.check_circle_outline,
      _ => Icons.info_outline,
    };
    final t = Theme.of(context).textTheme;
    return Semantics(
      container: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(Space.md),
        decoration: BoxDecoration(
          color: c.bg,
          borderRadius: const BorderRadius.all(Radii.md),
          border: Border.all(color: c.fg.withValues(alpha: 0.35)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ExcludeSemantics(child: Icon(icon, color: c.fg, size: 20)),
            const SizedBox(width: Space.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (title != null)
                    Text(
                      title!,
                      style: t.titleSmall?.copyWith(color: c.fg, fontWeight: FontWeight.w700),
                    ),
                  Text(text, style: t.bodyMedium),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// A titled white panel.
class Panel extends StatelessWidget {
  const Panel({super.key, this.title, required this.child, this.trailing});
  final String? title;
  final Widget child;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(Space.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (title != null) ...[
            Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(title!, style: Theme.of(context).textTheme.titleMedium),
                  ),
                ),
                ?trailing,
              ],
            ),
            const SizedBox(height: Space.md),
          ],
          child,
        ],
      ),
    ),
  );
}

/// Approved plan sections (`[{key, title, paragraphs: [{pid, text}]}]`), read-only.
class PlanSections extends StatelessWidget {
  const PlanSections({super.key, required this.sections, this.highlightKey});
  final List<Map<String, dynamic>> sections;
  final String? highlightKey;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context).textTheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final s in sections) ...[
          Semantics(
            header: true,
            child: Text(
              s['title'] as String? ?? '',
              style: t.titleSmall?.copyWith(
                fontWeight: FontWeight.w700,
                color: s['key'] == highlightKey ? AppColors.red700 : AppColors.navy800,
              ),
            ),
          ),
          const SizedBox(height: Space.xs),
          for (final p in (s['paragraphs'] as List? ?? const []).cast<Map>())
            Padding(
              padding: const EdgeInsets.only(bottom: Space.sm),
              child: Text(p['text'] as String? ?? '', style: t.bodyLarge),
            ),
          const SizedBox(height: Space.sm),
        ],
      ],
    );
  }
}

/// Padding and spacing for a scrolling screen body.
class ScreenList extends StatelessWidget {
  const ScreenList({super.key, required this.children, this.onRefresh});
  final List<Widget> children;
  final Future<void> Function()? onRefresh;

  @override
  Widget build(BuildContext context) {
    final list = ListView.separated(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(Space.lg),
      itemCount: children.length,
      separatorBuilder: (_, _) => const SizedBox(height: Space.md),
      itemBuilder: (_, i) => children[i],
    );
    return onRefresh == null ? list : RefreshIndicator(onRefresh: onRefresh!, child: list);
  }
}
