import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../providers.dart';
import '../theme/tokens.dart';

/// The bytes of a school file, fetched through a short-lived signed URL. Each request is audited
/// by the server (`file.download_issued`). Kept in memory and dropped when no screen uses it.
final signedImageProvider = FutureProvider.autoDispose.family<Uint8List, (String, String)>((
  ref,
  key,
) async {
  final (schoolId, fileId) = key;
  final api = ref.read(apiClientProvider);
  final issued = await api.post('/schools/$schoolId/files/$fileId/download-url');
  return api.getSigned((issued as Map)['url'] as String);
});

/// A preview of an image file. Shows a clear message, not a broken image, when the file was
/// removed, purged or blocked by the virus scan.
class SignedImage extends ConsumerWidget {
  const SignedImage({
    super.key,
    required this.schoolId,
    required this.fileId,
    required this.semanticLabel,
    this.height = 160,
  });

  final String schoolId;
  final String fileId;
  final String semanticLabel;
  final double height;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    Widget unavailable() => Container(
      height: height,
      alignment: Alignment.center,
      padding: const EdgeInsets.all(Space.md),
      color: AppColors.canvas,
      child: Text(l10n.photoUnavailable, textAlign: TextAlign.center),
    );
    return ref
        .watch(signedImageProvider((schoolId, fileId)))
        .when(
          loading: () => SizedBox(
            height: height,
            child: Center(child: CircularProgressIndicator(semanticsLabel: l10n.photoLoading)),
          ),
          error: (_, _) => unavailable(),
          data: (bytes) => ClipRRect(
            borderRadius: const BorderRadius.all(Radii.md),
            child: Image.memory(
              bytes,
              height: height,
              fit: BoxFit.cover,
              semanticLabel: semanticLabel,
              gaplessPlayback: true,
              errorBuilder: (_, _, _) => unavailable(),
            ),
          ),
        );
  }
}
