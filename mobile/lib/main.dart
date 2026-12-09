import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'app.dart';
import 'core/config/env.dart';
import 'core/providers.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  final env = AppEnv.fromDefines();
  runApp(
    ProviderScope(
      retry: noAutomaticRetry,
      overrides: [envProvider.overrideWithValue(env)],
      child: const AllergySchoolApp(),
    ),
  );
}
