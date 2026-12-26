import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// The six tone buckets the web app's nav chips use (globals.css .nav-chip):
/// brand blue for modules, the rest carry meaning (warning, destructive…).
enum Tone { brand, success, warning, info, destructive, neutral }

/// The web's `.nav-chip` (globals.css, VisionBitz 2026-12-15): a lit gradient
/// tile, light at the top-left and deep at the bottom-right, with a white
/// glyph and a soft drop in the tile's own hue. The stops are the oklch values
/// the CSS computes per hue — `oklch(0.72 c·1.25 h)` to `oklch(0.5 c·1.45 h)`,
/// glow `oklch(0.35 c h)` — written out as sRGB, so a module tile on the phone
/// is the same colour as the same module's tile on the website.
///
/// The web keeps the gradient in dark mode too (`.dark .nav-chip` changes the
/// ink and the rim, not the image), so there is one set for both themes.
class LitChip {
  const LitChip(this.top, this.bottom, this.glow);
  final Color top, bottom, glow;

  static const _byTone = {
    Tone.brand: LitChip(Color(0xFF49ABFD), Color(0xFF0065BF), Color(0xFF003C74)),
    Tone.success: LitChip(Color(0xFF53BE76), Color(0xFF007C2C), Color(0xFF004A18)),
    Tone.warning: LitChip(Color(0xFFDB9424), Color(0xFF9A4C00), Color(0xFF5D2C00)),
    Tone.info: LitChip(Color(0xFF69A5FD), Color(0xFF175FC0), Color(0xFF0B3875)),
    Tone.destructive: LitChip(Color(0xFFFA7381), Color(0xFFB6123C), Color(0xFF6F0922)),
    Tone.neutral: LitChip(Color(0xFF94A8B3), Color(0xFF516773), Color(0xFF2F3D44)),
  };

  static LitChip of(Tone tone) => _byTone[tone]!;
}

/// A module's glyph, as a stroke icon — the website draws every module as a
/// line icon on its chip (`nav-icon.tsx`, "Hugeicons, everywhere"), so the
/// app's tiles do the same. Keyed by the module names the screens already
/// pass as `glyph:`; the nearest Material outline to the web's icon.
IconData navGlyphIcon(String glyph) => switch (glyph) {
      'dashboard' => Icons.space_dashboard_outlined,
      'admission' => Icons.menu_book_outlined,
      'students' => Icons.groups_outlined,
      'staff' => Icons.badge_outlined,
      'attendance' => Icons.checklist_rounded,
      'exams' => Icons.school_outlined,
      'calendar' => Icons.calendar_month_outlined,
      'fees' => Icons.currency_rupee_rounded,
      'transport' => Icons.directions_bus_outlined,
      'chat' => Icons.chat_bubble_outline_rounded,
      'communication' => Icons.campaign_outlined,
      'messages' => Icons.mail_outline_rounded,
      'payroll' => Icons.account_balance_wallet_outlined,
      'settings' => Icons.settings_outlined,
      'library' => Icons.local_library_outlined,
      'leave' => Icons.event_busy_outlined,
      'forms' => Icons.assignment_outlined,
      'tasks' => Icons.task_alt_rounded,
      'documents' => Icons.description_outlined,
      'front-office' => Icons.room_service_outlined,
      'ticket' => Icons.headset_mic_outlined,
      // The web's parent nav draws Conduct with ShieldAlert.
      'conduct' => Icons.shield_outlined,
      _ => Icons.apps_rounded,
    };

/// School ERP's design tokens, taken from the web app's `globals.css`. One set
/// per brightness.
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
    required this.bandA,
    required this.bandB,
  });

  final Color canvas, page, card, hairline, ink, muted, faint;

  /// The navy band every signed-in page wears at the top, and the home hero
  /// that continues it: a left-to-right gradient, so a band and the hero
  /// under it meet without a seam at any height.
  final Color bandA, bandB;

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

  // Navy and blue, as the website has been since its rebrand: the brand
  // tokens are the web's own hex (`globals.css` --primary #1b76b8,
  // --primary-strong #0f5f9e, the sidebar navy #0c3558, --ring #40a2e3), the
  // neutrals its blue-grey. Green survives only where it MEANS something —
  // Tone.success, "present", "paid".
  // `page` is the WELL: the recessed fill of a field, an inner panel or a
  // figure box. It sits a shade under the canvas, so it reads as sunk into a
  // white card and still shows on the bare canvas.
  static const light = SRColors(
    canvas: Color(0xFFEEF2F8),
    page: Color(0xFFE5EBF3),
    card: Color(0xFFFFFFFF),
    hairline: Color(0xFFDCE3EC),
    cardLine: Color(0xFFC9D3DF),
    bandA: Color(0xFF0C3558),
    bandB: Color(0xFF1A649F),
    ink: Color(0xFF1F252D),
    muted: Color(0xFF5F6671),
    faint: Color(0xFF81878F),
    brandInk: Color(0xFF0F5F9E),
    brandSolid: Color(0xFF1B76B8),
    brandSolid2: Color(0xFF0C3558),
    washA: Color(0xFFD1EAFF),
    washB: Color(0xFFD9ECFF),
    glass: Color(0xB8FFFFFF),
    tone: {
      Tone.brand: Color(0xFF0F5F9E),
      Tone.success: Color(0xFF217541),
      Tone.warning: Color(0xFF915C00),
      Tone.info: Color(0xFF0369A1),
      Tone.destructive: Color(0xFFA7434E),
      Tone.neutral: Color(0xFF526068),
    },
    toneBg: {
      Tone.brand: Color(0xFFE3EFFF),
      Tone.success: Color(0xFFD7F9DE),
      Tone.warning: Color(0xFFFFEBC8),
      Tone.info: Color(0xFFE0F2FE),
      Tone.destructive: Color(0xFFFFE2E3),
      Tone.neutral: Color(0xFFE8EEF5),
    },
    chipTop: {
      Tone.brand: Color(0xFFD6ECFF),
      Tone.success: Color(0xFFD1F9DA),
      Tone.warning: Color(0xFFFFE7C3),
      Tone.info: Color(0xFFD4EEFD),
      Tone.destructive: Color(0xFFFFDCDE),
      Tone.neutral: Color(0xFFE6EDF4),
    },
    chipBot: {
      Tone.brand: Color(0xFFF4FBFF),
      Tone.success: Color(0xFFF2FFF5),
      Tone.warning: Color(0xFFFFF9ED),
      Tone.info: Color(0xFFF0F9FF),
      Tone.destructive: Color(0xFFFFF5F6),
      Tone.neutral: Color(0xFFF9FBFD),
    },
    chipInk: {
      Tone.brand: Color(0xFF0F5F9E),
      Tone.success: Color(0xFF106D38),
      Tone.warning: Color(0xFF824D00),
      Tone.info: Color(0xFF075985),
      Tone.destructive: Color(0xFF973240),
      Tone.neutral: Color(0xFF4F5D65),
    },
  );

  // The web's `.dark` navy (`globals.css`): background #0d1e42, card #122854,
  // border #27427a, primary #5bb4ee and its subtle #173a5e.
  static const dark = SRColors(
    canvas: Color(0xFF0D1E42),
    page: Color(0xFF0A1836),
    card: Color(0xFF122854),
    hairline: Color(0xFF1E3566),
    cardLine: Color(0xFF27427A),
    // Clearly lighter and bluer than the dark page, so the band and the hero
    // still read as a surface of their own.
    bandA: Color(0xFF10305E),
    bandB: Color(0xFF1D5592),
    ink: Color(0xFFE8EBF4),
    muted: Color(0xFFB4BED8),
    faint: Color(0xFF7F8BAD),
    brandInk: Color(0xFFA9D8F7),
    brandSolid: Color(0xFF1B76B8),
    brandSolid2: Color(0xFF0F5F9E),
    washA: Color(0x4D173A5E),
    washB: Color(0x401D3559),
    glass: Color(0xD9122854),
    tone: {
      Tone.brand: Color(0xFFA9D8F7),
      Tone.success: Color(0xFF85CA98),
      Tone.warning: Color(0xFFE6B374),
      Tone.info: Color(0xFF7FA2E0),
      Tone.destructive: Color(0xFFF09DA2),
      Tone.neutral: Color(0xFFA5B0C8),
    },
    toneBg: {
      Tone.brand: Color(0xFF173A5E),
      Tone.success: Color(0xFF1B3B25),
      Tone.warning: Color(0xFF473012),
      Tone.info: Color(0xFF1D3566),
      Tone.destructive: Color(0xFF50282B),
      Tone.neutral: Color(0xFF26304A),
    },
    chipTop: {
      Tone.brand: Color(0xFF173A5E),
      Tone.success: Color(0xFF124022),
      Tone.warning: Color(0xFF4B2E00),
      Tone.info: Color(0xFF1D3566),
      Tone.destructive: Color(0xFF582127),
      Tone.neutral: Color(0xFF2A3550),
    },
    chipBot: {
      Tone.brand: Color(0xFF0E2447),
      Tone.success: Color(0xFF112617),
      Tone.warning: Color(0xFF2C1D09),
      Tone.info: Color(0xFF13254A),
      Tone.destructive: Color(0xFF331719),
      Tone.neutral: Color(0xFF18213A),
    },
    chipInk: {
      Tone.brand: Color(0xFFA9D8F7),
      Tone.success: Color(0xFFA4DCB2),
      Tone.warning: Color(0xFFEEC490),
      Tone.info: Color(0xFFA3BDEC),
      Tone.destructive: Color(0xFFFFB3B7),
      Tone.neutral: Color(0xFFC2CEE0),
    },
  );

  /// The same tokens restated for something drawn ON the navy band: ink goes
  /// white, a "card" is a pane of frosted white, and a brand pill is white on
  /// white. Meaningful tones (warning, success, destructive…) keep their
  /// light pills, which read clearly against navy and still say what they say.
  ///
  /// Never put in a [Theme]: see [SRBandScope] for why.
  SRColors onBand() {
    const white = Colors.white;
    final pane = white.withValues(alpha: 0.14);
    return SRColors(
      canvas: bandA,
      page: bandA,
      card: pane,
      hairline: white.withValues(alpha: 0.18),
      cardLine: white.withValues(alpha: 0.24),
      ink: white,
      muted: white.withValues(alpha: 0.76),
      faint: white.withValues(alpha: 0.6),
      brandInk: white,
      brandSolid: brandSolid,
      brandSolid2: brandSolid2,
      washA: washA,
      washB: washB,
      glass: pane,
      tone: {...tone, Tone.brand: white, Tone.info: white, Tone.neutral: white},
      toneBg: {
        ...toneBg,
        Tone.brand: pane,
        Tone.info: pane,
        Tone.neutral: pane,
      },
      chipTop: chipTop,
      chipBot: chipBot,
      chipInk: chipInk,
      bandA: bandA,
      bandB: bandB,
    );
  }

  @override
  SRColors copyWith() => this;

  @override
  SRColors lerp(SRColors? other, double t) => t < 0.5 ? this : (other ?? this);
}

/// Marks a subtree as sitting on the navy band, so every `context.sr` inside
/// it answers with [SRColors.onBand].
///
/// ── Why this is not a [Theme] ────────────────────────────────────────────
/// A dialog, a sheet or a popup menu copies the [Theme]s (every
/// `InheritedTheme`) above the widget that opened it. Headers open plenty of
/// them — the account sheet from the avatar, the year picker from its chip —
/// and a band theme carried into those would have drawn white ink on a white
/// sheet. A plain [InheritedWidget] is not copied, so a popup opened from the
/// band is drawn in the app's ordinary colours.
class SRBandScope extends InheritedWidget {
  const SRBandScope({super.key, required this.colors, required super.child});

  /// The colours inside, or null to step back OFF the band (a white card
  /// that straddles the hero's lower edge).
  final SRColors? colors;

  static SRColors? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<SRBandScope>()?.colors;

  @override
  bool updateShouldNotify(SRBandScope old) => old.colors != colors;
}

extension SRContext on BuildContext {
  /// The colours for wherever this context sits: the band's when it is on
  /// the navy band, the theme's everywhere else.
  SRColors get sr => SRBandScope.maybeOf(this) ?? srBase;

  /// The theme's own colours, whatever this context sits on. For anything
  /// that opens a surface of its own (a sheet's background) from a widget
  /// that may be on the band.
  SRColors get srBase => Theme.of(this).extension<SRColors>()!;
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
  // seed's tonal palette, and in the dark scheme that is a near-black shade
  // while `primary` is pinned to the brand's mid tone — so every
  // FilledButton read as dark text on a dark fill, and every TextButton /
  // OutlinedButton as a mid tone on a near-black page. The label colour now
  // comes from the tokens, never from the seed.
  // Pill-shaped, as every button in the redesign is (see `BrandButton`).
  const radius = StadiumBorder();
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
    // ── The surfaces Material draws itself, in the card language ──────────
    // Big radii and no tint wash. Fields are NOT themed here: the composers
    // and search bars set only `border: InputBorder.none`, and a theme's
    // fill and focus ring would reach into them. `fieldDeco` styles fields.
    dialogTheme: DialogThemeData(
      backgroundColor: c.card,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(26))),
    ),
    // Most sheets pass a transparent background and draw their own white
    // body with a 24 top corner; this is that, for the ones that do not.
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: c.card,
      surfaceTintColor: Colors.transparent,
      dragHandleColor: c.cardLine,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
    ),
    // Floating, rounded and navy. A page with the floating tab bar lifts it
    // clear of the bar (`_DockedSnackBars` in widgets.dart).
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: c.bandA,
      // From the text theme, so it keeps the app's font: a snackbar's
      // DefaultTextStyle replaces the inherited style rather than merging.
      contentTextStyle: text.bodyMedium!.copyWith(
          color: Colors.white, fontSize: 14, fontWeight: FontWeight.w500),
      actionTextColor: const Color(0xFFA9D8F7),
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(16))),
      insetPadding: const EdgeInsets.fromLTRB(16, 5, 16, 12),
    ),
    chipTheme: ChipThemeData(
      backgroundColor: c.card,
      selectedColor: c.toneBg[Tone.brand],
      // A rim at rest; a picked chip is its fill alone.
      side: WidgetStateBorderSide.resolveWith((s) => s.contains(WidgetState.selected)
          ? const BorderSide(color: Colors.transparent)
          : BorderSide(color: c.hairline)),
      shape: const StadiumBorder(),
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: c.card,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(18))),
    ),
    extensions: [c],
  );
}
