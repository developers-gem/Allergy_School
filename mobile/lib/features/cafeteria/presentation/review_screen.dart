import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/l10n/format.dart';
import '../../../core/l10n/labels.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/networking/queries.dart';
import '../../../core/providers.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';
import '../data/cafeteria_repository.dart';

final _review = FutureProvider.autoDispose.family<Map<String, dynamic>, (String, String)>(
  (ref, k) => CafeteriaRepository(ref.watch(apiClientProvider), k.$1).review(k.$2),
);

class ReviewScreen extends ConsumerWidget {
  const ReviewScreen({super.key, required this.reviewId});
  final String reviewId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = (context.school.schoolId, reviewId);
    return Scaffold(
      appBar: AppBar(title: const Text('Label review')),
      body: AsyncView(
        value: ref.watch(_review(key)),
        onRetry: () => ref.invalidate(_review(key)),
        builder: (r) {
          final st = Labels.of(Labels.reviewStatus, r.s('status'));
          final draft = r.mn('aiDraft');
          final run = r.m('aiRun');
          return ScreenList(
            onRefresh: () => ref.refresh(_review(key).future),
            children: [
              Row(
                children: [
                  Expanded(child: Text('Started ${Fmt.dateTime(r.sn('createdAt'))}')),
                  StatusChip(st.$1, tone: st.$2),
                ],
              ),
              if (draft != null) _DraftView(draft: draft),
              if (draft == null && run.s('status') == 'failed')
                const Notice(
                  tone: Tone.amber,
                  text: 'The AI could not read this label. Type the ingredients from the label.',
                ),
              if (r.mn('confirmed') == null)
                _ConfirmForm(review: r, onDone: () => ref.invalidate(_review(key)))
              else ...[
                _Confirmed(review: r),
                if (r.sn('decisionId') == null && r.s('status') != 'decided')
                  _DecisionForm(review: r, onDone: () => ref.invalidate(_review(key)))
                else
                  const Notice(
                    tone: Tone.teal,
                    text: 'A decision has been recorded for this label.',
                  ),
              ],
            ],
          );
        },
      ),
    );
  }
}

class _DraftView extends StatelessWidget {
  const _DraftView({required this.draft});
  final Map<String, dynamic> draft;

  @override
  Widget build(BuildContext context) {
    return AiDraftFrame(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final w in draft.ls('warnings'))
            Padding(
              padding: const EdgeInsets.only(bottom: Space.xs),
              child: Text('• $w'),
            ),
          if (draft.s('productName').isNotEmpty) Text('Product: ${draft.s('productName')}'),
          if (draft.s('ingredients').isNotEmpty) Text('Ingredients: ${draft.s('ingredients')}'),
          if (draft.s('allergenStatement').isNotEmpty)
            Text('Allergen statement: ${draft.s('allergenStatement')}'),
          if (draft.s('ingredients').isEmpty && draft.ls('warnings').isEmpty)
            const Text('The draft is empty.'),
        ],
      ),
    );
  }
}

class _ConfirmForm extends ConsumerStatefulWidget {
  const _ConfirmForm({required this.review, required this.onDone});
  final Map<String, dynamic> review;
  final VoidCallback onDone;

  @override
  ConsumerState<_ConfirmForm> createState() => _ConfirmFormState();
}

class _ConfirmFormState extends ConsumerState<_ConfirmForm> {
  final _product = TextEditingController();
  final _ingredients = TextEditingController();
  final _statement = TextEditingController();
  bool _readable = false;
  bool _ack = false;
  bool _busy = false;
  Map<String, String> _errors = const {};

  @override
  void dispose() {
    _product.dispose();
    _ingredients.dispose();
    _statement.dispose();
    super.dispose();
  }

  void _copyDraft(Map<String, dynamic> d) {
    // Only copies text into the form: nothing is confirmed until the person submits it.
    setState(() {
      if (d.s('productName').isNotEmpty) _product.text = d.s('productName');
      if (d.s('ingredients').isNotEmpty) _ingredients.text = d.s('ingredients');
      if (d.s('allergenStatement').isNotEmpty) _statement.text = d.s('allergenStatement');
    });
  }

  Future<void> _submit() async {
    setState(() => _busy = true);
    try {
      await CafeteriaRepository(ref.read(apiClientProvider), context.school.schoolId).confirm(
        widget.review.s('id'),
        productName: _product.text.trim(),
        ingredientsText: _ingredients.text.trim(),
        allergenStatement: _statement.text.trim(),
        readable: _readable,
        acknowledgedAiDraft: _ack,
      );
      widget.onDone();
      if (mounted) {
        showDone(context, 'Ingredients confirmed and checked against verified allergies');
      }
    } on ApiFailure catch (f) {
      if (!mounted) return;
      setState(() => _errors = f.fieldErrors);
      showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final draft = widget.review.mn('aiDraft');
    return Panel(
      title: 'Confirm the ingredients',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text('Type or correct the text exactly as printed on the label.'),
          const SizedBox(height: Space.md),
          if (draft != null && draft.s('ingredients').isNotEmpty)
            OutlinedButton(
              onPressed: () => _copyDraft(draft),
              child: const Text('Copy AI draft into the form'),
            ),
          const SizedBox(height: Space.sm),
          TextField(
            controller: _product,
            decoration: const InputDecoration(labelText: 'Product name'),
          ),
          const SizedBox(height: Space.md),
          TextField(
            key: const Key('confirm-ingredients'),
            controller: _ingredients,
            minLines: 3,
            maxLines: 10,
            decoration: InputDecoration(
              labelText: 'Ingredients',
              alignLabelWithHint: true,
              errorText: _errors['ingredientsText'],
            ),
          ),
          const SizedBox(height: Space.md),
          TextField(
            controller: _statement,
            minLines: 2,
            maxLines: 5,
            decoration: const InputDecoration(
              labelText: 'Allergen statement (contains / may contain)',
              alignLabelWithHint: true,
            ),
          ),
          CheckboxListTile(
            key: const Key('confirm-readable'),
            contentPadding: EdgeInsets.zero,
            value: _readable,
            onChanged: (v) => setState(() => _readable = v ?? false),
            title: const Text('I read the whole label and it was legible'),
          ),
          if (draft != null)
            CheckboxListTile(
              key: const Key('confirm-ack'),
              contentPadding: EdgeInsets.zero,
              value: _ack,
              onChanged: (v) => setState(() => _ack = v ?? false),
              title: const Text('I checked the AI draft against the label'),
              subtitle: _errors['acknowledgedAiDraft'] == null
                  ? null
                  : Text(
                      _errors['acknowledgedAiDraft']!,
                      style: const TextStyle(color: AppColors.red700),
                    ),
            ),
          const SizedBox(height: Space.sm),
          FilledButton(
            key: const Key('confirm-submit'),
            onPressed: _busy ? null : _submit,
            child: Text(_busy ? 'Checking…' : 'Confirm and check allergies'),
          ),
        ],
      ),
    );
  }
}

class _Confirmed extends StatelessWidget {
  const _Confirmed({required this.review});
  final Map<String, dynamic> review;

  @override
  Widget build(BuildContext context) {
    final c = review.m('confirmed');
    final matches = review.l('matches');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Panel(
          title: 'Confirmed ingredients',
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (c.s('productName').isNotEmpty)
                Text(c.s('productName'), style: Theme.of(context).textTheme.titleSmall),
              Text(c.s('ingredientsText')),
              if (c.s('allergenStatement').isNotEmpty) Text(c.s('allergenStatement')),
              if (!c.b('readable'))
                const Padding(
                  padding: EdgeInsets.only(top: Space.sm),
                  child: StatusChip('Label not fully readable', tone: Tone.amber),
                ),
            ],
          ),
        ),
        const SizedBox(height: Space.md),
        if (matches.isEmpty)
          const Notice(
            tone: Tone.navy,
            text: 'No verified allergy matched the confirmed text. This is not a statement that the food is safe.',
          )
        else
          Notice(
            tone: Tone.red,
            title: '${matches.length} student allergy match(es)',
            text: matches
                .map(
                  (x) =>
                      '${x.s('displayName')} (${x.s('classroom')}): ${x.s('allergen')} — “${x.s('term')}”',
                )
                .join('\n'),
          ),
      ],
    );
  }
}

class _DecisionForm extends ConsumerStatefulWidget {
  const _DecisionForm({required this.review, required this.onDone});
  final Map<String, dynamic> review;
  final VoidCallback onDone;

  @override
  ConsumerState<_DecisionForm> createState() => _DecisionFormState();
}

class _DecisionFormState extends ConsumerState<_DecisionForm> {
  String? _decision;
  String _key = CafeteriaRepository.newKey();
  final _notes = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() => _busy = true);
    try {
      final d = await CafeteriaRepository(
        ref.read(apiClientProvider),
        context.school.schoolId,
      ).decide(widget.review.s('id'), _decision!, _notes.text.trim(), _key);
      widget.onDone();
      if (mounted) showDone(context, 'Decision recorded: ${d.s('reference')}');
    } on ApiFailure catch (f) {
      // The server decides which outcomes are allowed (for example not "no allergen" when
      // matches were found) and says why.
      if (mounted) showFailure(context, f);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Panel(
      title: 'Record the outcome',
      child: RadioGroup<String>(
        groupValue: _decision,
        onChanged: (v) => setState(() {
          if (v != _decision) _key = CafeteriaRepository.newKey();
          _decision = v;
        }),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'Your decision is recorded with a reference and cannot be changed afterwards.',
            ),
            for (final e in Labels.cafeteriaDecision.entries)
              RadioListTile<String>(
                key: Key('decision-${e.key}'),
                contentPadding: EdgeInsets.zero,
                value: e.key,
                title: Text(e.value),
              ),
            TextField(
              controller: _notes,
              decoration: const InputDecoration(labelText: 'Notes (optional)'),
            ),
            const SizedBox(height: Space.md),
            FilledButton(
              key: const Key('decision-submit'),
              onPressed: _busy || _decision == null ? null : _submit,
              child: Text(_busy ? 'Recording…' : 'Record decision'),
            ),
          ],
        ),
      ),
    );
  }
}
