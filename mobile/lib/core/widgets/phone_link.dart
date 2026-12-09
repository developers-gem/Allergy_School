import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../l10n/app_localizations.dart';

/// Opens the phone dialler. Swapped out in tests.
typedef Dialer = Future<bool> Function(Uri uri);

final dialerProvider = Provider<Dialer>(
  (ref) =>
      (uri) => launchUrl(uri, mode: LaunchMode.externalApplication),
);

/// A `tel:` URI for a phone number as typed by school staff: keeps digits and a leading +,
/// drops spaces, dashes, dots and brackets. Returns null when nothing callable is left.
Uri? telUri(String raw) {
  final trimmed = raw.trim();
  final digits = trimmed.replaceAll(RegExp(r'[^0-9]'), '');
  if (digits.length < 3) return null;
  return Uri(scheme: 'tel', path: trimmed.startsWith('+') ? '+$digits' : digits);
}

/// An emergency-contact row: name, relationship and a call button. Opens the dialler only;
/// the person still confirms the call there. If the device cannot call (a tablet), the number
/// is shown in a message and can be copied.
class ContactTile extends ConsumerWidget {
  const ContactTile({
    super.key,
    required this.name,
    required this.relationship,
    required this.phone,
  });

  final String name;
  final String relationship;
  final String phone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final uri = telUri(phone);
    return ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text(name),
      subtitle: Text(relationship.isEmpty ? phone : '$relationship · $phone'),
      trailing: uri == null
          ? null
          : IconButton.filledTonal(
              tooltip: l10n.callNumber(name),
              icon: const Icon(Icons.call),
              onPressed: () async {
                final messenger = ScaffoldMessenger.maybeOf(context);
                var opened = false;
                try {
                  opened = await ref.read(dialerProvider)(uri);
                } on PlatformException {
                  opened = false;
                }
                if (!opened) {
                  await Clipboard.setData(ClipboardData(text: phone));
                  messenger?.showSnackBar(SnackBar(content: Text(l10n.callFailed(phone))));
                }
              },
            ),
    );
  }
}
