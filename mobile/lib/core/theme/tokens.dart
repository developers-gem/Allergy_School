import 'package:material_ui/material_ui.dart';

/// Design tokens shared with the web app (docs/phase-1/03-design-and-mobile.md §8.3).
abstract final class AppColors {
  static const navy950 = Color(0xFF0A1628);
  static const navy800 = Color(0xFF16305A);
  static const navy600 = Color(0xFF2A4F86);
  static const navy100 = Color(0xFFE6ECF5);
  static const teal700 = Color(0xFF0F766E);
  static const teal50 = Color(0xFFE7F4F2);
  static const amber700 = Color(0xFFB45309);
  static const amber50 = Color(0xFFFDF3E7);
  static const red700 = Color(0xFFB42318);
  static const red50 = Color(0xFFFCECEA);

  /// Used only to mark unreviewed AI drafts.
  static const indigo600 = Color(0xFF4F46E5);
  static const indigo50 = Color(0xFFEEF0FD);

  static const canvas = Color(0xFFF4F6F9);
  static const surface = Color(0xFFFFFFFF);
  static const border = Color(0xFFE2E7EE);
  static const borderStrong = Color(0xFFC9D2DE);
  static const text = Color(0xFF0F1B2D);
  static const textMuted = Color(0xFF45556C);
  static const textSubtle = Color(0xFF66768C);
}

/// 4-point spacing scale.
abstract final class Space {
  static const xs = 4.0;
  static const sm = 8.0;
  static const md = 12.0;
  static const lg = 16.0;
  static const xl = 24.0;
  static const xxl = 32.0;
}

abstract final class Radii {
  static const sm = Radius.circular(4);
  static const md = Radius.circular(6);
  static const lg = Radius.circular(8);
}

/// Minimum touch target (Android and iOS guidance; 48 dp).
const kMinTarget = 48.0;
