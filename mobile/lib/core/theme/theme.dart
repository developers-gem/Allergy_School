import 'package:material_ui/material_ui.dart';

import 'tokens.dart';

/// IBM Plex Sans when installed on the device; otherwise the platform sans-serif.
const _font = 'IBM Plex Sans';

ThemeData buildTheme() {
  const scheme = ColorScheme(
    brightness: Brightness.light,
    primary: AppColors.navy800,
    onPrimary: Colors.white,
    primaryContainer: AppColors.navy100,
    onPrimaryContainer: AppColors.navy950,
    secondary: AppColors.teal700,
    onSecondary: Colors.white,
    error: AppColors.red700,
    onError: Colors.white,
    errorContainer: AppColors.red50,
    onErrorContainer: AppColors.red700,
    surface: AppColors.surface,
    onSurface: AppColors.text,
    onSurfaceVariant: AppColors.textMuted,
    outline: AppColors.borderStrong,
    outlineVariant: AppColors.border,
    surfaceContainerLowest: AppColors.surface,
    surfaceContainerLow: AppColors.canvas,
    surfaceContainer: AppColors.canvas,
  );
  final base = ThemeData(colorScheme: scheme, fontFamily: _font, useMaterial3: true);
  final text = base.textTheme.apply(bodyColor: AppColors.text, displayColor: AppColors.text);
  const shape = RoundedRectangleBorder(borderRadius: BorderRadius.all(Radii.md));
  return base.copyWith(
    scaffoldBackgroundColor: AppColors.canvas,
    textTheme: text.copyWith(
      titleLarge: text.titleLarge?.copyWith(fontWeight: FontWeight.w600, fontSize: 20),
      titleMedium: text.titleMedium?.copyWith(fontWeight: FontWeight.w600),
      bodyMedium: text.bodyMedium?.copyWith(height: 1.45),
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: AppColors.surface,
      foregroundColor: AppColors.text,
      elevation: 0,
      scrolledUnderElevation: 1,
      centerTitle: false,
    ),
    cardTheme: const CardThemeData(
      color: AppColors.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.all(Radii.lg),
        side: BorderSide(color: AppColors.border),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(kMinTarget, kMinTarget),
        shape: shape,
        textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 16),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(kMinTarget, kMinTarget),
        shape: shape,
        side: const BorderSide(color: AppColors.borderStrong),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(minimumSize: const Size(kMinTarget, kMinTarget)),
    ),
    inputDecorationTheme: const InputDecorationTheme(
      filled: true,
      fillColor: AppColors.surface,
      border: OutlineInputBorder(borderRadius: BorderRadius.all(Radii.md)),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.all(Radii.md),
        borderSide: BorderSide(color: AppColors.borderStrong),
      ),
    ),
    navigationBarTheme: const NavigationBarThemeData(
      backgroundColor: AppColors.surface,
      indicatorColor: AppColors.navy100,
    ),
    dividerTheme: const DividerThemeData(color: AppColors.border, space: 1),
  );
}
