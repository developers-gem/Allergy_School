import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../theme/tokens.dart';

/// Hides the screen while the app is not in the foreground, so the app switcher does not show
/// student or health details. iOS also adds a native blur (see ios/Runner/AppDelegate.swift),
/// because the system can take its snapshot before Flutter draws this cover. Android blocks
/// screenshots and switcher previews with FLAG_SECURE.
class PrivacyCover extends StatefulWidget {
  const PrivacyCover({super.key, required this.child});

  final Widget child;

  @override
  State<PrivacyCover> createState() => _PrivacyCoverState();
}

class _PrivacyCoverState extends State<PrivacyCover> with WidgetsBindingObserver {
  bool _covered = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final covered = state != AppLifecycleState.resumed;
    if (covered != _covered) setState(() => _covered = covered);
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      textDirection: TextDirection.ltr,
      children: [
        // Removed from the semantics tree while covered, so nothing is read out either.
        ExcludeSemantics(excluding: _covered, child: widget.child),
        if (_covered)
          Positioned.fill(
            key: const Key('privacy-cover'),
            child: ColoredBox(
              color: AppColors.navy800,
              child: Center(
                child: Semantics(
                  label: AppLocalizations.of(context).privacyCover,
                  child: const Icon(Icons.shield_outlined, color: Colors.white, size: 48),
                ),
              ),
            ),
          ),
      ],
    );
  }
}
