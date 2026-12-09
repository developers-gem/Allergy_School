import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/l10n/format.dart';
import '../../../core/l10n/labels.dart';
import '../../../core/networking/api_error.dart';
import '../../../core/networking/queries.dart';
import '../../../core/networking/uploads.dart';
import '../../../core/providers.dart';
import '../../../core/routing/school_scope.dart';
import '../../../core/theme/tokens.dart';
import '../../../core/widgets/blocks.dart';
import '../../../core/widgets/states.dart';
import '../data/cafeteria_repository.dart';

/// Lets tests replace the camera.
final imagePickerProvider = Provider<ImagePicker>((ref) => ImagePicker());

/// Photograph a food label (or type the ingredients) to start a review.
class ScanScreen extends ConsumerStatefulWidget {
  const ScanScreen({super.key});

  @override
  ConsumerState<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends ConsumerState<ScanScreen> {
  final _product = TextEditingController();
  final _text = TextEditingController();
  XFile? _photo;
  bool _typing = false;
  String? _step;

  @override
  void dispose() {
    _product.dispose();
    _text.dispose();
    super.dispose();
  }

  Future<void> _take(ImageSource source) async {
    try {
      final x = await ref
          .read(imagePickerProvider)
          .pickImage(source: source, maxWidth: 2000, maxHeight: 2000, imageQuality: 85);
      if (x != null) setState(() => _photo = x);
    } catch (_) {
      if (!mounted) return;
      showFailure(
        context,
        const ApiFailure(
          kind: FailureKind.validation,
          code: 'CAMERA',
          message: 'Could not open the camera. Check the app\'s camera permission.',
        ),
      );
    }
  }

  Future<void> _submit() async {
    final repo = CafeteriaRepository(ref.read(apiClientProvider), context.school.schoolId);
    try {
      Map<String, dynamic> review;
      if (_typing) {
        if (_text.text.trim().isEmpty) {
          showFailure(
            context,
            const ApiFailure(
              kind: FailureKind.validation,
              code: 'X',
              message: 'Type the ingredient list.',
            ),
          );
          return;
        }
        setState(() => _step = 'Creating the review…');
        review = await repo.createLabel(
          source: 'manual',
          productName: _product.text.trim(),
          rawText: _text.text.trim(),
        );
      } else {
        final photo = _photo!;
        setState(() => _step = 'Uploading the photo…');
        final bytes = await photo.readAsBytes();
        final type = imageType(photo.name, 'label');
        final fileId = await repo.uploadLabelPhoto(bytes, mimeType: type.mime, filename: type.name);
        setState(() => _step = 'Reading the label…');
        review = await repo.createLabel(
          source: 'photo',
          productName: _product.text.trim(),
          imageFileId: fileId,
        );
      }
      if (mounted) context.go('${context.base}/cafeteria/reviews/${review.s('id')}');
    } on ApiFailure catch (f) {
      if (mounted) showFailure(context, f);
    } finally {
      if (mounted) setState(() => _step = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final busy = _step != null;
    return Scaffold(
      appBar: AppBar(title: const Text('Check a food label')),
      body: ScreenList(
        children: [
          const Notice(
            text:
                'An AI reads the photo into a draft. You check it against the label and confirm the '
                'ingredients; the decision is always yours.',
          ),
          TextField(
            controller: _product,
            decoration: const InputDecoration(labelText: 'Product name (optional)'),
          ),
          SegmentedButton<bool>(
            segments: const [
              ButtonSegment(
                value: false,
                label: Text('Photo'),
                icon: Icon(Icons.photo_camera_outlined),
              ),
              ButtonSegment(
                value: true,
                label: Text('Type it'),
                icon: Icon(Icons.keyboard_outlined),
              ),
            ],
            selected: {_typing},
            onSelectionChanged: (s) => setState(() => _typing = s.first),
          ),
          if (_typing)
            TextField(
              controller: _text,
              minLines: 5,
              maxLines: 12,
              decoration: const InputDecoration(
                labelText: 'Ingredients and allergen statement',
                alignLabelWithHint: true,
              ),
            )
          else ...[
            if (_photo != null)
              Panel(
                title: 'Photo ready',
                trailing: TextButton(
                  onPressed: () => setState(() => _photo = null),
                  child: const Text('Retake'),
                ),
                child: Text(_photo!.name),
              ),
            Row(
              children: [
                Expanded(
                  child: FilledButton.tonalIcon(
                    key: const Key('take-photo'),
                    icon: const Icon(Icons.photo_camera_outlined),
                    label: const Text('Take photo'),
                    onPressed: busy ? null : () => _take(ImageSource.camera),
                  ),
                ),
                const SizedBox(width: Space.sm),
                Expanded(
                  child: OutlinedButton.icon(
                    icon: const Icon(Icons.photo_library_outlined),
                    label: const Text('Choose photo'),
                    onPressed: busy ? null : () => _take(ImageSource.gallery),
                  ),
                ),
              ],
            ),
          ],
          FilledButton(
            key: const Key('start-review'),
            onPressed: busy || (!_typing && _photo == null) ? null : _submit,
            child: Text(_step ?? 'Continue to review'),
          ),
        ],
      ),
    );
  }
}

/// Today's menu, with each item's latest recorded decision.
class MenuScreen extends ConsumerWidget {
  const MenuScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/cafeteria/menu-items';
    return Scaffold(
      appBar: AppBar(title: const Text('Menu')),
      body: AsyncView(
        value: ref.watch(apiList(path)),
        onRetry: () => ref.invalidate(apiList(path)),
        isEmpty: (e) => asMaps(e['data']).isEmpty,
        empty: const EmptyState(
          title: 'No menu items',
          message: 'Menu items are added on the web app.',
        ),
        builder: (env) => ScreenList(
          onRefresh: () => ref.refresh(apiList(path).future),
          children: [
            for (final item in asMaps(env['data']))
              Card(
                child: ListTile(
                  title: Text(item.s('name')),
                  subtitle: Text([Fmt.date(item.sn('servedOn')), item.s('mealPeriod')].join(' · ')),
                  trailing: item.mn('latestDecision') == null
                      ? const StatusChip('Not reviewed', tone: Tone.amber)
                      : const StatusChip('Decided', tone: Tone.teal),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// Reviews this school has started, newest first.
class ReviewHistoryScreen extends ConsumerWidget {
  const ReviewHistoryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final path = '${context.api}/cafeteria/reviews';
    return Scaffold(
      appBar: AppBar(title: const Text('Label reviews')),
      body: AsyncView(
        value: ref.watch(apiList(path)),
        onRetry: () => ref.invalidate(apiList(path)),
        isEmpty: (e) => asMaps(e['data']).isEmpty,
        empty: const EmptyState(title: 'No reviews yet', message: 'Scan a label to start one.'),
        builder: (env) => ScreenList(
          onRefresh: () => ref.refresh(apiList(path).future),
          children: [
            for (final r in asMaps(env['data']))
              Builder(
                builder: (context) {
                  final st = Labels.of(Labels.reviewStatus, r.s('status'));
                  final name = r.mn('confirmed')?.s('productName') ?? '';
                  return Card(
                    child: ListTile(
                      title: Text(
                        name.isEmpty ? 'Label from ${Fmt.dateTime(r.sn('createdAt'))}' : name,
                      ),
                      subtitle: Text('${r.l('matches').length} allergen match(es)'),
                      trailing: StatusChip(st.$1, tone: st.$2),
                      onTap: () => context.go('${context.base}/cafeteria/reviews/${r.s('id')}'),
                    ),
                  );
                },
              ),
          ],
        ),
      ),
    );
  }
}
