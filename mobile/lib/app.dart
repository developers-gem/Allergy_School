import 'dart:async';

import 'package:app_links/app_links.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'core/providers.dart';
import 'core/routing/links.dart';
import 'core/routing/router.dart';
import 'core/theme/theme.dart';
import 'core/widgets/privacy_cover.dart';
import 'l10n/app_localizations.dart';

class AllergySchoolApp extends ConsumerStatefulWidget {
  const AllergySchoolApp({super.key, this.listenForLinks = true});

  /// Off in tests (no platform channel for app links).
  final bool listenForLinks;

  @override
  ConsumerState<AllergySchoolApp> createState() => _AppState();
}

class _AppState extends ConsumerState<AllergySchoolApp> {
  final _subs = <StreamSubscription<Object?>>[];

  @override
  void initState() {
    super.initState();
    _subs.add(
      ref.read(pushServiceProvider).opened.listen((t) => ref.read(routerProvider).go(t.location)),
    );
    if (widget.listenForLinks) {
      // Universal links / app links to the web app (https://<web host>/s/...). Only the path
      // is used; the router then checks the session and school membership.
      _subs.add(
        AppLinks().uriLinkStream.listen((uri) {
          final target = appLocationFor(uri.path);
          if (target != null) ref.read(routerProvider).go(target);
        }),
      );
    }
  }

  @override
  void dispose() {
    for (final s in _subs) {
      s.cancel();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      onGenerateTitle: (context) => AppLocalizations.of(context).appTitle,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      debugShowCheckedModeBanner: false,
      theme: buildTheme(),
      routerConfig: ref.watch(routerProvider),
      builder: (context, child) => PrivacyCover(child: child ?? const SizedBox.shrink()),
    );
  }
}
