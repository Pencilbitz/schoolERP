import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// The six tone buckets the web app's nav chips use (globals.css .nav-chip):
/// brand green for modules, the rest carry meaning (warning, destructive…).
enum Tone { brand, success, warning, info, destructive, neutral }

/// SchoolRadar's design tokens, converted from the web app's oklch values
/// (globals.css) to sRGB. One set per brightness.
class SRColors extends ThemeExtension<SRColors> {
  const SRColors({
    required this.canvas,
    required this.page,
    required this.card,
    required this.hairline,
    required this.cardLine,
    required this.ink,
    required this.muted,
    required this.faint,
    required this.brandInk,
    required this.brandSolid,
    required this.brandSolid2,
    required this.washA,
    required this.washB,
    required this.glass,
    required this.tone,
    required this.toneBg,
    required this.chipTop,
    required this.chipBot,
    required this.chipInk,
  });

  final Color canvas, page, card, hairline, ink, muted, faint;

  /// The rim around a card, and deliberately NOT `hairline`.
  ///
  /// `hairline` is a divider — a rule drawn between two things that are
  /// already on the same surface, and it is near-invisible on purpose. A card
  /// is a different job: it is lifted off the canvas, and on a page tinted as
  /// softly as this one the shadow alone was doing all the work, so the edge
  /// read as a smudge rather than a border. This is the rim that states it,
  /// the same move `NavChip` makes with a tone-tinted edge at 0.24.
  ///
  /// It goes the other way in the dark theme. "Darker" there would sink into
  /// the page, which is already darker than the card; what makes the edge
  /// definite is a lighter line, so that is what this holds.
  final Color cardLine;
  final Color brandInk, brandSolid, brandSolid2, washA, washB, glass;
  final Map<Tone, Color> tone, toneBg, chipTop, chipBot, chipInk;

  static const light = SRColors(
    canvas: Color(0xFFF6FAF8),
    page: Color(0xFFF1F7F4),
    card: Color(0xFFFFFFFF),
    hairline: Color(0xFFD7E1DC),
    cardLine: Color(0xFF8FA49C),
    ink: Color(0xFF1B262B),
    muted: Color(0xFF59656C),
    faint: Color(0xFF7E888D),
    brandInk: Color(0xFF006842),
    brandSolid: Color(0xFF00784E),
    brandSolid2: Color(0xFF005F44),
    washA: Color(0xFFCEF2DF),
    washB: Color(0xFFD1F1FF),
    glass: Color(0xB8FFFFFF),
    tone: {
      Tone.brand: Color(0xFF006E47),
      Tone.success: Color(0xFF217541),
      Tone.warning: Color(0xFF915C00),
      Tone.info: Color(0xFF3460A1),
      Tone.destructive: Color(0xFFA7434E),
      Tone.neutral: Color(0xFF526068),
    },
    toneBg: {
      Tone.brand: Color(0xFFCBFAE2),
      Tone.success: Color(0xFFD7F9DE),
      Tone.warning: Color(0xFFFFEBC8),
      Tone.info: Color(0xFFDCF0FF),
      Tone.destructive: Color(0xFFFFE2E3),
      Tone.neutral: Color(0xFFE8F0F5),
    },
    chipTop: {
      Tone.brand: Color(0xFFCBFAE2),
      Tone.success: Color(0xFFD1F9DA),
      Tone.warning: Color(0xFFFFE7C3),
      Tone.info: Color(0xFFD5EFFF),
      Tone.destructive: Color(0xFFFFDCDE),
      Tone.neutral: Color(0xFFE6EEF3),
    },
    chipBot: {
      Tone.brand: Color(0xFFF0FFF7),
      Tone.success: Color(0xFFF2FFF5),
      Tone.warning: Color(0xFFFFF9ED),
      Tone.info: Color(0xFFF3FCFF),
      Tone.destructive: Color(0xFFFFF5F6),
      Tone.neutral: Color(0xFFF9FCFD),
    },
    chipInk: {
      Tone.brand: Color(0xFF006E47),
      Tone.success: Color(0xFF106D38),
      Tone.warning: Color(0xFF824D00),
      Tone.info: Color(0xFF2D5A9B),
      Tone.destructive: Color(0xFF973240),
      Tone.neutral: Color(0xFF4F5D65),
    },
  );

  static const dark = SRColors(
    canvas: Color(0xFF0D1418),
    page: Color(0xFF070D11),
    card: Color(0xFF171F25),
    hairline: Color(0xFF2D373D),
    cardLine: Color(0xFF3F4D57),
    ink: Color(0xFFE3EAE6),
    muted: Color(0xFF89949A),
    faint: Color(0xFF6A7378),
    brandInk: Color(0xFF7AD3AA),
    brandSolid: Color(0xFF00784E),
    brandSolid2: Color(0xFF005F44),
    washA: Color(0x4D00402B),
    washB: Color(0x401D3559),
    glass: Color(0xD9171F25),
    tone: {
      Tone.brand: Color(0xFF9ADEBD),
      Tone.success: Color(0xFF85CA98),
      Tone.warning: Color(0xFFE6B374),
      Tone.info: Color(0xFF94B9F1),
      Tone.destructive: Color(0xFFF09DA2),
      Tone.neutral: Color(0xFFA5B0B6),
    },
    toneBg: {
      Tone.brand: Color(0xFF00402B),
      Tone.success: Color(0xFF1B3B25),
      Tone.warning: Color(0xFF473012),
      Tone.info: Color(0xFF22334C),
      Tone.destructive: Color(0xFF50282B),
      Tone.neutral: Color(0xFF282F33),
    },
    chipTop: {
      Tone.brand: Color(0xFF00402B),
      Tone.success: Color(0xFF124022),
      Tone.warning: Color(0xFF4B2E00),
      Tone.info: Color(0xFF1D3559),
      Tone.destructive: Color(0xFF582127),
      Tone.neutral: Color(0xFF2F373B),
    },
    chipBot: {
      Tone.brand: Color(0xFF0C261B),
      Tone.success: Color(0xFF112617),
      Tone.warning: Color(0xFF2C1D09),
      Tone.info: Color(0xFF142133),
      Tone.destructive: Color(0xFF331719),
      Tone.neutral: Color(0xFF1D2123),
    },
    chipInk: {
      Tone.brand: Color(0xFF9ADEBD),
      Tone.success: Color(0xFFA4DCB2),
      Tone.warning: Color(0xFFEEC490),
      Tone.info: Color(0xFFABCEFF),
      Tone.destructive: Color(0xFFFFB3B7),
      Tone.neutral: Color(0xFFC2CED5),
    },
  );

  @override
  SRColors copyWith() => this;

  @override
  SRColors lerp(SRColors? other, double t) => t < 0.5 ? this : (other ?? this);
}

extension SRContext on BuildContext {
  SRColors get sr => Theme.of(this).extension<SRColors>()!;
}

ThemeData srTheme(Brightness brightness) {
  final c = brightness == Brightness.light ? SRColors.light : SRColors.dark;
  final base = ThemeData(
    useMaterial3: true,
    brightness: brightness,
    scaffoldBackgroundColor: c.canvas,
    colorScheme: ColorScheme.fromSeed(
      seedColor: c.brandSolid,
      brightness: brightness,
      surface: c.canvas,
      primary: c.brandSolid,
    ),
    dividerColor: c.hairline,
    splashFactory: InkSparkle.splashFactory,
    // Soft fade-forward route transitions app-wide (M3 motion); iOS keeps
    // its native slide.
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: FadeForwardsPageTransitionsBuilder(),
      TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
    }),
  );
  final text = GoogleFonts.outfitTextTheme(base.textTheme).apply(
    bodyColor: c.ink,
    displayColor: c.ink,
  );
  // Buttons are themed explicitly. `fromSeed` derives `onPrimary` from the
  // seed's tonal palette, and in the dark scheme that is a near-black green
  // while `primary` is pinned to the brand's mid green — so every
  // FilledButton read as dark text on a dark fill, and every TextButton /
  // OutlinedButton as mid green on a near-black page. The label colour now
  // comes from the tokens, never from the seed.
  const radius = RoundedRectangleBorder(
      borderRadius: BorderRadius.all(Radius.circular(14)));
  const label = TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5);
  final disabledBg = c.muted.withValues(alpha: 0.22);
  final disabledFg = c.muted;
  return base.copyWith(
    textTheme: text,
    colorScheme: base.colorScheme.copyWith(
      onPrimary: Colors.white,
      primaryContainer: c.toneBg[Tone.brand],
      onPrimaryContainer: c.tone[Tone.brand],
      secondaryContainer: c.toneBg[Tone.brand],
      onSecondaryContainer: c.tone[Tone.brand],
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: c.brandSolid,
        foregroundColor: Colors.white,
        disabledBackgroundColor: disabledBg,
        disabledForegroundColor: disabledFg,
        textStyle: label,
        shape: radius,
      ),
    ),
    elevatedButtonTheme: ElevatedButtonThemeData(
      style: ElevatedButton.styleFrom(
        backgroundColor: c.brandSolid,
        foregroundColor: Colors.white,
        disabledBackgroundColor: disabledBg,
        disabledForegroundColor: disabledFg,
        textStyle: label,
        shape: radius,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: ButtonStyle(
        foregroundColor: WidgetStateProperty.resolveWith((s) =>
            s.contains(WidgetState.disabled) ? disabledFg : c.brandInk),
        backgroundColor: WidgetStatePropertyAll(c.card),
        side: WidgetStateProperty.resolveWith((s) => BorderSide(
            color: s.contains(WidgetState.disabled)
                ? c.hairline
                : c.brandInk.withValues(alpha: 0.55),
            width: 1.3)),
        textStyle: const WidgetStatePropertyAll(label),
        shape: const WidgetStatePropertyAll(radius),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: c.brandInk,
        disabledForegroundColor: disabledFg,
        textStyle: label,
      ),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: c.brandSolid,
      foregroundColor: Colors.white,
    ),
    extensions: [c],
  );
}
