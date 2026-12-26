import 'dart:ui';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show SystemUiOverlayStyle;

import 'app_state.dart';
import 'home_badges.dart' show HomeBadges;
import 'theme.dart';
import 'web_parity.dart';

/// The web app's `.nav-chip`: a lit gradient tile in the tone's hue with a
/// white stroke glyph (see [LitChip]). A module passes its [glyph] name and is
/// drawn with that module's line icon ([navGlyphIcon]); anything else passes
/// an [icon].
class NavChip extends StatelessWidget {
  const NavChip({
    super.key,
    this.glyph,
    this.icon,
    this.tone = Tone.brand,
    this.size = 58,
    this.radius = 18,
  });

  final String? glyph; // a module name, see navGlyphIcon
  final IconData? icon;
  final Tone tone;
  final double size, radius;

  @override
  Widget build(BuildContext context) {
    final lit = LitChip.of(tone);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(radius),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [lit.top, lit.bottom],
        ),
        // The lit rim along the top of the tile, then the drop in its own hue.
        border: Border.all(color: Colors.white.withValues(alpha: 0.18)),
        boxShadow: [
          BoxShadow(
            color: lit.glow.withValues(alpha: 0.38),
            blurRadius: size * 0.2,
            spreadRadius: -size * 0.05,
            offset: Offset(0, size * 0.08),
          ),
        ],
      ),
      child: Center(
        child: Icon(glyph != null ? navGlyphIcon(glyph!) : icon,
            size: size * 0.48, color: Colors.white),
      ),
    );
  }
}

/// The redesign's spacing and shape scale. Every screen draws from these so
/// the app reads as one system: cards 22, controls 14, chips 12, pills round.
class SRGap {
  SRGap._();
  static const double xs = 4, sm = 8, md = 12, lg = 16, xl = 24;
  static const double card = 24, control = 14, chip = 12, page = 20;

  /// The corner of a WELL — a recessed panel inside a card. See [wellDecoration].
  static const double well = 16;
}

/// The page's side margin for a body of [width]: 20 on a phone, and on a
/// tablet whatever centres a 600dp column. The band, the hero and the list
/// all use it, so their edges line up.
double pageSide(double width) => width > 640 ? (width - 600) / 2 + 20 : 20;

/// A section's heading: its title in sentence case, an optional count, a
/// status pill and a sentence under it.
///
/// Inside an [SRScaffold] a label and everything after it, up to the next
/// label or a [SectionBreak], become one [PageSection]. Anywhere else it draws
/// on its own as the same heading.
class SectionLabel extends StatelessWidget {
  const SectionLabel(this.text,
      {super.key,
      this.trailing,
      this.count,
      this.hint,
      this.pill,
      this.pillTone = Tone.warning});
  final String text;
  final Widget? trailing;
  final int? count;

  /// A sentence under the title, and a status pill beside it.
  final String? hint, pill;
  final Tone pillTone;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: SectionHeading(
          title: text,
          count: pill == null ? count : null,
          pill: pill,
          pillTone: pillTone,
          hint: hint,
          trailing: trailing,
        ),
      );
}

/// The one heading every section in the app wears: title, count chip, status
/// pill, a control of its own, and a sentence under it.
class SectionHeading extends StatelessWidget {
  const SectionHeading({
    super.key,
    required this.title,
    this.count,
    this.pill,
    this.pillTone = Tone.warning,
    this.hint,
    this.trailing,
  });

  final String title;
  final int? count;
  final String? pill, hint;
  final Tone pillTone;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Expanded(
          child: Row(children: [
            Flexible(
              child: Semantics(
                header: true,
                child: Text(title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                        fontSize: 16,
                        height: 1.2,
                        fontWeight: FontWeight.w700,
                        letterSpacing: -0.2,
                        color: c.ink)),
              ),
            ),
            if (count != null) ...[
              const SizedBox(width: 8),
              CountChip(count!),
            ],
          ]),
        ),
        if (pill != null) ...[
          const SizedBox(width: 8),
          Pill(pill!, tone: pillTone),
        ],
        if (trailing != null) ...[const SizedBox(width: 8), trailing!],
      ]),
      if (hint != null && hint!.isNotEmpty) ...[
        const SizedBox(height: 3),
        Text(hint!, style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted)),
      ],
    ]);
  }
}

/// A small rounded count beside a heading.
class CountChip extends StatelessWidget {
  const CountChip(this.count, {super.key});
  final int count;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      constraints: const BoxConstraints(minWidth: 24),
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.brand],
        borderRadius: BorderRadius.circular(99),
      ),
      child: Text('$count',
          textAlign: TextAlign.center,
          style: TextStyle(
              fontSize: 11.5, fontWeight: FontWeight.w700, color: c.tone[Tone.brand])),
    );
  }
}

/// Ends the section above it. [SRScaffold] gathers everything between one
/// [SectionLabel] and the next into that section; put this where the section
/// should stop and loose content (a Sign out button, a footnote) begin.
class SectionBreak extends StatelessWidget {
  const SectionBreak({super.key});
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

/// One section of a page: its heading, then its contents, always open.
///
/// Only the layout is the section's — the body is whatever the screen already
/// drew, so every tap, route and read inside it behaves exactly as before.
class PageSection extends StatelessWidget {
  const PageSection({
    super.key,
    required this.title,
    required this.children,
    this.count,
    this.pill,
    this.pillTone = Tone.warning,
    this.hint,
    this.trailing,
  });

  final String title;
  final List<Widget> children;
  final int? count;
  final String? pill, hint;
  final Tone pillTone;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 24),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SectionHeading(
          title: title,
          count: count,
          pill: pill,
          pillTone: pillTone,
          hint: hint,
          trailing: trailing,
        ),
        const SizedBox(height: 12),
        ...children,
      ]),
    );
  }
}

/// The launcher: every module the login may open, in titled groups that are
/// always open — nothing is folded away behind a tap. Each [ModuleTile] keeps
/// its own label, badge and `onTap`; this only decides which group it sits in.
class LauncherGroups extends StatelessWidget {
  const LauncherGroups({super.key, required this.tiles});
  final List<ModuleTile> tiles;

  static const _groups = [
    ('People', Icons.groups_outlined,
        {'admission', 'students', 'staff'}),
    ('Academics', Icons.school_outlined,
        {'attendance', 'exams', 'calendar', 'leave', 'library', 'conduct'}),
    ('Fees & finance', Icons.account_balance_wallet_outlined,
        {'fees', 'payroll', 'transport'}),
    ('Communication', Icons.forum_outlined,
        {'chat', 'communication', 'messages', 'forms', 'ticket'}),
  ];

  @override
  Widget build(BuildContext context) {
    final used = <ModuleTile>{};
    final groups = <Widget>[];
    void add(String title, IconData icon, List<ModuleTile> list) {
      if (list.isEmpty) return;
      groups.add(_LauncherGroup(title: title, icon: icon, tiles: list));
    }

    for (final (title, icon, glyphs) in _groups) {
      final list = [for (final t in tiles) if (glyphs.contains(t.glyph)) t];
      used.addAll(list);
      add(title, icon, list);
    }
    add('Office & settings', Icons.tune_rounded,
        [for (final t in tiles) if (!used.contains(t)) t]);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: groups);
  }
}

/// One launcher group: a small heading with the group's icon and how many
/// modules it holds, over a white card of tiles.
class _LauncherGroup extends StatelessWidget {
  const _LauncherGroup({required this.title, required this.icon, required this.tiles});
  final String title;
  final IconData icon;
  final List<ModuleTile> tiles;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final waiting = tiles.any((t) => t.badge != null);
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 0, 4, 10),
          child: Row(children: [
            Icon(icon, size: 18, color: c.brandInk),
            const SizedBox(width: 8),
            Flexible(
              child: Semantics(
                header: true,
                child: Text(title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontSize: 15.5, fontWeight: FontWeight.w700, letterSpacing: -0.2)),
              ),
            ),
            const SizedBox(width: 8),
            CountChip(tiles.length),
            const Spacer(),
            // Something inside wants attention; the tile itself carries the
            // count.
            if (waiting)
              Container(
                width: 8,
                height: 8,
                decoration: const BoxDecoration(
                    color: Color(0xFFD64545), shape: BoxShape.circle),
              ),
          ]),
        ),
        Container(
          padding: const EdgeInsets.fromLTRB(8, 16, 8, 6),
          decoration: cardDecoration(c),
          child: ResponsiveGrid(children: tiles),
        ),
      ]),
    );
  }
}

/// The surface every card in the app is drawn on. Exposed so a screen's own
/// container can match.
///
/// A card FLOATS: white, no outline, a big round corner, and a soft navy
/// shadow pooled under it — the same lift the floating tab bar has. Its edge
/// is the shadow's tight first layer, not a drawn line. The dark theme cannot
/// lift with a shadow on a near-black page, so there a faint light rim draws
/// the edge instead. A translucent card (a pane on the navy band) gets the
/// rim and no shadow, which would show through it.
BoxDecoration cardDecoration(SRColors c, {double radius = SRGap.card}) {
  final pane = c.card.a < 1;
  final dark = !pane && c.card.computeLuminance() < 0.3;
  return BoxDecoration(
    color: c.card,
    borderRadius: BorderRadius.circular(radius),
    border: pane
        ? Border.all(color: c.cardLine)
        : dark
            ? Border.all(color: Colors.white.withValues(alpha: 0.07))
            : null,
    boxShadow: pane
        ? null
        : dark
            ? [
                BoxShadow(
                  blurRadius: 26,
                  spreadRadius: -4,
                  offset: const Offset(0, 12),
                  color: Colors.black.withValues(alpha: 0.32),
                ),
              ]
            : [
                // The pool: wide, soft, pulled in at the sides.
                BoxShadow(
                  blurRadius: 34,
                  spreadRadius: -8,
                  offset: const Offset(0, 16),
                  color: c.bandA.withValues(alpha: 0.13),
                ),
                // The contact: close and faint, so the edge is crisp.
                BoxShadow(
                  blurRadius: 4,
                  offset: const Offset(0, 1),
                  color: c.bandA.withValues(alpha: 0.07),
                ),
              ],
  );
}

/// A WELL: a panel sunk into a card — a quoted message, a figure box, a
/// picked file, a row of details. Filled a shade under the canvas, with no
/// outline; the fill is the shape.
BoxDecoration wellDecoration(SRColors c, {double radius = SRGap.well}) =>
    BoxDecoration(color: c.page, borderRadius: BorderRadius.circular(radius));

/// Shrinks a touch while it is held, so a tap on a tile or a tab is felt.
class PressScale extends StatefulWidget {
  const PressScale({super.key, required this.child, this.onTap, this.scale = 0.94});
  final Widget child;
  final VoidCallback? onTap;
  final double scale;

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _down = false;

  void _set(bool v) {
    if (_down != v) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onTap != null;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: widget.onTap,
      onTapDown: enabled ? (_) => _set(true) : null,
      onTapUp: enabled ? (_) => _set(false) : null,
      onTapCancel: enabled ? () => _set(false) : null,
      child: AnimatedScale(
        scale: _down ? widget.scale : 1,
        duration: const Duration(milliseconds: 110),
        curve: Curves.easeOut,
        child: widget.child,
      ),
    );
  }
}

class SRCard extends StatelessWidget {
  const SRCard({super.key, required this.child, this.padding = const EdgeInsets.all(16), this.onTap, this.accent});
  final Widget child;
  final EdgeInsets padding;
  final VoidCallback? onTap;
  final Color? accent;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final card = Container(
      padding: padding,
      // One soft lift and a hairline rim: a card sits on the page, it does
      // not float over it. See [cardDecoration].
      decoration: cardDecoration(c),
      foregroundDecoration: accent == null
          ? null
          : BoxDecoration(
              borderRadius: BorderRadius.circular(SRGap.card),
              border: Border(left: BorderSide(color: accent!, width: 3.5)),
            ),
      child: child,
    );
    if (onTap == null) return card;
    return GestureDetector(onTap: onTap, behavior: HitTestBehavior.opaque, child: card);
  }
}

class Pill extends StatelessWidget {
  const Pill(this.label, {super.key, this.tone = Tone.neutral, this.dot = false});
  final String label;
  final Tone tone;
  final bool dot;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3.5),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(999),
      ),
      // One text span, not a Row of dot + Text: a Row's Text cannot shrink, so
      // a long label (a class name beside an avatar) overflowed its Wrap. A
      // span ellipsizes when the width is bounded and sizes to the label when
      // it is not — a `Flexible` would throw in the many unbounded Rows that
      // hold a pill.
      child: Text.rich(
        TextSpan(children: [
          if (dot)
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: Padding(
                padding: const EdgeInsets.only(right: 5),
                child: Container(
                    width: 6,
                    height: 6,
                    decoration: BoxDecoration(color: c.tone[tone], shape: BoxShape.circle)),
              ),
            ),
          TextSpan(text: label),
        ]),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: c.tone[tone]),
      ),
    );
  }
}

class BrandButton extends StatefulWidget {
  const BrandButton(this.label, {super.key, this.onTap, this.ghost = false, this.icon});
  final String label;
  final VoidCallback? onTap;
  final bool ghost;
  final IconData? icon;

  @override
  State<BrandButton> createState() => _BrandButtonState();
}

class _BrandButtonState extends State<BrandButton> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final ghost = widget.ghost;
    final enabled = widget.onTap != null;
    final ink = ghost ? (enabled ? c.brandInk : c.faint) : Colors.white;
    return GestureDetector(
      onTap: widget.onTap,
      onTapDown: enabled ? (_) => setState(() => _down = true) : null,
      onTapUp: enabled ? (_) => setState(() => _down = false) : null,
      onTapCancel: enabled ? () => setState(() => _down = false) : null,
      child: AnimatedScale(
        scale: _down ? 0.97 : 1,
        duration: const Duration(milliseconds: 110),
        curve: Curves.easeOut,
        child: Container(
          // One height for every button, so Approve | Reject and Add | Sign
          // out sit level whichever of them is filled and whichever outlined.
          constraints: const BoxConstraints(minHeight: 50),
          padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 20),
          // A pill, filled flat in the brand blue; a ghost is the card with a
          // brand rim.
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(999),
            color: ghost
                ? c.card
                : c.brandSolid.withValues(alpha: enabled ? 1 : 0.5),
            // A ghost button with no `onTap` used to look exactly like one
            // that worked: the solid variant dims its fill, the ghost variant
            // dimmed nothing and kept its brand-ink label. Anywhere a ghost
            // button is conditionally enabled that was a control that simply
            // ignored taps.
            border: ghost
                ? Border.all(
                    color: enabled
                        ? c.brandInk.withValues(alpha: 0.45)
                        : c.hairline,
                    width: 1.3)
                : null,
            boxShadow: ghost || !enabled
                ? null
                : [
                    BoxShadow(
                        blurRadius: _down ? 8 : 16,
                        offset: Offset(0, _down ? 3 : 6),
                        color: c.brandSolid.withValues(alpha: 0.32)),
                  ],
          ),
          child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (widget.icon != null) ...[
                  Icon(widget.icon, size: 18, color: ink),
                  const SizedBox(width: 8),
                ],
                Flexible(
                  child: Text(widget.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontWeight: FontWeight.w600,
                        fontSize: 15,
                        letterSpacing: 0.1,
                        color: ink,
                      )),
                ),
              ]),
        ),
      ),
    );
  }
}

/// A key/value label in the web app's uppercase "k" style.
class KLabel extends StatelessWidget {
  const KLabel(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => Text(
        text.toUpperCase(),
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w600,
          letterSpacing: 0.8,
          color: context.sr.faint,
        ),
      );
}

class Avatar extends StatelessWidget {
  const Avatar(this.initials, {super.key, this.size = 34, this.hueShift = 0});
  final String initials;
  final double size;
  final int hueShift; // 0 blue, 1 sky, 2 navy — the web's brand family

  @override
  Widget build(BuildContext context) {
    // The website's brand blues only (--primary #1b76b8, --ring #40a2e3,
    // the sidebar navy #0c3558): three shades so a list of people is not one
    // flat colour, none of them the old green or orange.
    const gradients = [
      [Color(0xFF40A2E3), Color(0xFF1B76B8)],
      [Color(0xFF69A5FD), Color(0xFF175FC0)],
      [Color(0xFF1B76B8), Color(0xFF0C3558)],
    ];
    final g = gradients[hueShift % 3];
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: LinearGradient(colors: g),
      ),
      child: Center(
        child: Text(initials,
            style: TextStyle(
              color: Colors.white,
              fontWeight: FontWeight.w700,
              fontSize: size * 0.36,
            )),
      ),
    );
  }
}

/// The headline card a page leads with (fees due, the bus today): the band's
/// navy, with two soft rings in its corner. Whatever sits on it is drawn in
/// the band's colours ([OnBand]), so its text is white.
class Hero1 extends StatelessWidget {
  const Hero1({super.key, required this.child, this.padding = const EdgeInsets.all(18)});
  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    final c = context.srBase;
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(SRGap.card),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [c.bandA, c.bandB],
        ),
        boxShadow: [
          BoxShadow(
            blurRadius: 22,
            offset: const Offset(0, 10),
            color: c.bandA.withValues(alpha: 0.22),
          ),
        ],
      ),
      child: Stack(children: [
        const Positioned(right: -56, top: -70, child: _Ring(190, 0.10)),
        const Positioned(right: 36, bottom: -84, child: _Ring(140, 0.06)),
        Padding(padding: padding, child: OnBand(child: child)),
      ]),
    );
  }
}

/// A soft white disc, for the rings on the band and the headline cards.
class _Ring extends StatelessWidget {
  const _Ring(this.size, this.alpha);
  final double size, alpha;

  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: Colors.white.withValues(alpha: alpha),
        ),
      );
}

/// Draws [child] in the band's colours: white ink, frosted panes, white
/// brand pills. See [SRBandScope].
class OnBand extends StatelessWidget {
  const OnBand({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final band = context.srBase.onBand();
    return SRBandScope(
      colors: band,
      child: DefaultTextStyle.merge(style: TextStyle(color: band.ink), child: child),
    );
  }
}

/// Steps back off the band: [child] is drawn in the page's own colours —
/// the white card that straddles the hero's lower edge.
class OffBand extends StatelessWidget {
  const OffBand({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final base = context.srBase;
    return SRBandScope(
      colors: null,
      child: DefaultTextStyle.merge(style: TextStyle(color: base.ink), child: child),
    );
  }
}

/// The band's navy: a left-to-right gradient, so the pinned band and the
/// hero under it are the same colour at every height and meet without a seam.
class _BandPaint extends StatelessWidget {
  const _BandPaint({this.rounded = false, this.rings = false, this.shadow = false});
  final bool rounded, rings, shadow;

  @override
  Widget build(BuildContext context) {
    final c = context.srBase;
    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        gradient: LinearGradient(colors: [c.bandA, c.bandB]),
        borderRadius: rounded
            ? const BorderRadius.vertical(bottom: Radius.circular(_Band.radius))
            : BorderRadius.zero,
        boxShadow: shadow
            ? [
                BoxShadow(
                  color: c.bandA.withValues(alpha: 0.22),
                  blurRadius: 20,
                  offset: const Offset(0, 8),
                ),
              ]
            : null,
      ),
      // Anchored to the foot, never the top: the hero meets the pinned band
      // along its top edge, and a ring cut off there reads as a seam.
      child: rings
          ? const Stack(children: [
              Positioned(right: -70, bottom: -140, child: _Ring(220, 0.06)),
              Positioned(left: -60, bottom: -150, child: _Ring(200, 0.045)),
            ])
          : null,
    );
  }
}

/// The top of a home screen: the band's navy carried on down the page with
/// the greeting on it, and an optional white card ([floating]) that straddles
/// its lower edge — the day's figures.
///
/// It scrolls with the page and slides up under the pinned band, which is the
/// same gradient, so the two never show a seam.
class HeroHeader extends StatelessWidget {
  const HeroHeader({super.key, required this.child, this.floating});
  final Widget child;
  final Widget? floating;

  /// How far [floating] hangs below the navy.
  static const double _overlap = 40;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      final side = pageSide(box.maxWidth);
      return Stack(children: [
        Positioned(
          left: 0,
          right: 0,
          top: 0,
          bottom: floating == null ? 0 : _overlap,
          child: const _BandPaint(rounded: true, rings: true),
        ),
        Padding(
          padding: EdgeInsets.fromLTRB(side, 4, side, floating == null ? 28 : 0),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            OnBand(child: child),
            if (floating != null) ...[
              const SizedBox(height: 20),
              OffBand(child: floating!),
            ],
          ]),
        ),
      ]);
    });
  }
}

class DockItem {
  const DockItem(this.label, this.icon, this.route,
      {this.glyph, this.avatar = false, this.also = const {}});
  final String label;

  /// The flat fallback, drawn only when the tab has neither [glyph] nor
  /// [avatar].
  final IconData icon;
  final String? route;

  /// A module name (see `navGlyphIcon`): the same glyph the launcher's
  /// tiles wear, so a tab looks like the module it opens. A tab whose glyph
  /// is `chat` is drawn as the bar's raised centre button.
  final String? glyph;

  /// Draws the signed-in account's own avatar, the one at the right of
  /// [SRAppBar], so the Profile tab is recognisably you.
  final bool avatar;

  /// Other addresses that open the same screen, so the tab is lit there too
  /// (`/communication` is the notice board under its older name).
  final Set<String> also;
}

/// Chat in the middle, as the raised button, with two tabs either side.
/// Notices is the family's most-read page and the board their unread count is
/// about, so it has a tab of its own.
const parentDock = [
  DockItem('Home', Icons.home_outlined, '/home', glyph: 'dashboard'),
  DockItem('Fees', Icons.account_balance_wallet_outlined, '/fees', glyph: 'fees'),
  DockItem('Chat', Icons.forum_outlined, '/chat', glyph: 'chat'),
  DockItem('Notices', Icons.campaign_outlined, '/notices',
      glyph: 'communication', also: {'/communication'}),
  DockItem('Profile', Icons.person_outline_rounded, '/profile', avatar: true),
];

/// Chat sits in the middle. "Profile" is the screen that was this tab's
/// "Settings": it is titled "My profile", and the tab now says what it opens.
const staffDock = [
  DockItem('Home', Icons.home_outlined, '/staff', glyph: 'dashboard'),
  // 'Calendar', after the web's Calendar & Events.
  DockItem('Calendar', Icons.calendar_month_outlined, '/staff/planner',
      glyph: 'calendar'),
  DockItem('Chat', Icons.forum_outlined, '/chat', glyph: 'chat'),
  DockItem('Approvals', Icons.fact_check_outlined, '/staff/approvals',
      glyph: 'forms'),
  DockItem('Profile', Icons.person_outline_rounded, '/staff/settings',
      avatar: true),
];

/// Launcher grid that re-counts its columns from the width it actually gets:
/// 4 on phones, up to 6 on tablets/landscape. Every cell is the same size.
class ResponsiveGrid extends StatelessWidget {
  const ResponsiveGrid({super.key, required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      final cols = (box.maxWidth / 88).floor().clamp(4, 6);
      return GridView.count(
        crossAxisCount: cols,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        // Zero, not the default: a grid left to pick its own padding takes
        // the window's safe-area insets, and a launcher card is not a window.
        padding: EdgeInsets.zero,
        mainAxisSpacing: 10,
        crossAxisSpacing: 4,
        childAspectRatio: 0.78,
        children: children,
      );
    });
  }
}

/// A module on the launcher: the lit chip with its name under it, no card of
/// its own — the group's card is the surface, so the grid reads as one set.
class ModuleTile extends StatelessWidget {
  const ModuleTile({
    super.key,
    required this.label,
    required this.glyph,
    required this.onTap,
    this.badge,
    this.icon,
  });

  final String label, glyph;
  final VoidCallback onTap;
  final String? badge;

  /// A plain icon in place of the 3D glyph, for a tile with no asset of its
  /// own (School ERP Support).
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Semantics(
      button: true,
      label: badge == null ? label : '$label, $badge new',
      excludeSemantics: true,
      child: PressScale(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Column(children: [
            Stack(clipBehavior: Clip.none, children: [
              icon != null
                  ? NavChip(icon: icon, size: 50, radius: 17)
                  : NavChip(glyph: glyph, size: 50, radius: 17),
              if (badge != null)
                Positioned(top: -5, right: -8, child: CountBubble(badge!, ring: c.card)),
            ]),
            const SizedBox(height: 7),
            Expanded(
                child: Align(alignment: Alignment.topCenter, child: _TileLabel(label))),
          ]),
        ),
      ),
    );
  }
}

/// The red unread count on a tile, a tab or an avatar, ringed in the colour
/// of what it sits on so it reads as cut out of it.
class CountBubble extends StatelessWidget {
  const CountBubble(this.text, {super.key, required this.ring});
  final String text;
  final Color ring;

  @override
  Widget build(BuildContext context) => Container(
        constraints: const BoxConstraints(minWidth: 19),
        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
        decoration: BoxDecoration(
          color: const Color(0xFFD64545),
          borderRadius: BorderRadius.circular(99),
          border: Border.all(color: ring, width: 1.5),
        ),
        child: Text(
          text,
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 10,
            fontWeight: FontWeight.w700,
          ),
        ),
      );
}

/// A launcher label that never breaks a word in half: it wraps to two lines at
/// spaces and, when one word is still wider than the tile ("Communication"),
/// steps the type down until it fits.
class _TileLabel extends StatelessWidget {
  const _TileLabel(this.text);
  final String text;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final scaler = MediaQuery.textScalerOf(context);
    return LayoutBuilder(builder: (context, box) {
      // One size for every tile; only a word that cannot fit steps it down.
      final base = DefaultTextStyle.of(context).style;
      var size = 11.0;
      final words = text.split(RegExp(r'\s+'));
      while (size > 9) {
        final widest = words.fold<double>(0, (m, w) {
          final tp = TextPainter(
            text: TextSpan(
                text: w,
                style: base.copyWith(fontSize: size, fontWeight: FontWeight.w600)),
            textDirection: TextDirection.ltr,
            textScaler: scaler,
          )..layout();
          return tp.width > m ? tp.width : m;
        });
        if (widest <= box.maxWidth) break;
        size -= 0.5;
      }
      return Text(
        text,
        maxLines: 2,
        textAlign: TextAlign.center,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: size,
          height: 1.18,
          fontWeight: FontWeight.w600,
          color: c.ink.withValues(alpha: 0.9),
        ),
      );
    });
  }
}

/// The greeting at the top of a home screen's hero: the date, "Good morning,
/// Priya", and the login's role as a tag. Drawn on the navy, so in white.
class WorkspaceGreeting extends StatelessWidget {
  const WorkspaceGreeting({
    super.key,
    required this.date,
    required this.name,
    this.subtitle,
    this.trailing,
  });

  final String date, name;
  final String? subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final hour = DateTime.now()
        .toUtc()
        .add(const Duration(hours: 5, minutes: 30))
        .hour;
    final greeting = hour < 12
        ? 'Good morning'
        : hour < 17
        ? 'Good afternoon'
        : 'Good evening';
    final firstName = name.trim().split(RegExp(r'\s+')).first;

    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          KLabel(date),
          const SizedBox(height: 4),
          Text(
            firstName.isEmpty ? greeting : '$greeting, $firstName',
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
                fontSize: 27, height: 1.15, fontWeight: FontWeight.w700, letterSpacing: -0.6),
          ),
          if (subtitle case final line? when line.isNotEmpty) ...[
            const SizedBox(height: 9),
            // The role is a tag, not a sentence: it names who is looking.
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 4),
              decoration: BoxDecoration(
                color: c.toneBg[Tone.brand],
                borderRadius: BorderRadius.circular(999),
                border:
                    Border.all(color: c.tone[Tone.brand]!.withValues(alpha: 0.18)),
              ),
              child: Text(
                line,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: c.tone[Tone.brand]),
              ),
            ),
          ],
        ]),
      ),
      ?trailing,
    ]);
  }
}

/// Page scaffold: the navy band pinned at the top (who, where, which year —
/// and the page's own title), the scrolling body on the light canvas, and the
/// floating tab bar over it.
///
/// A home screen passes a [hero] instead of a header: the band's navy carried
/// on into the top of the scroll, holding the greeting and the day's figures.
class SRScaffold extends StatelessWidget {
  const SRScaffold({
    super.key,
    required this.children,
    this.header,
    this.hero,
    this.dock,
    this.dockIndex = -1,
    this.bottom,
    this.bar = true,
  });

  final List<Widget> children;

  /// The page's title row, drawn on the band under the identity bar.
  final Widget? header;

  /// A home screen's [HeroHeader]: full width at the top of the scroll, and
  /// carried away with the page.
  final Widget? hero;
  final List<DockItem>? dock;
  final int dockIndex;
  final Widget? bottom; // replaces the dock (chat composer)

  /// The fixed identity bar — school, login, year, child. Every screen
  /// behind a sign-in carries it; the splash, the sign-in form and the
  /// workspace chooser pass `false`, because none of them has an account to
  /// name yet and the bar would be stating a school nobody has chosen.
  final bool bar;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final tabs = dock ?? const <DockItem>[];
    final visibleTabs = [
      for (final tab in tabs)
        if (tab.route == null || AppState.I.canRoute(tab.route!)) tab,
    ];
    final currentRoute = ModalRoute.of(context)?.settings.name;
    // The page's own address first. Every tab's screen is opened by that
    // tab's route, so the route names the tab without counting positions;
    // a count goes stale the moment a tab is added in the middle, as Chat
    // was. `dockIndex` is the fallback for a page standing at another
    // address.
    DockItem? activeTab;
    for (final tab in tabs) {
      if (tab.route != null &&
          (tab.route == currentRoute || tab.also.contains(currentRoute))) {
        activeTab = tab;
      }
    }
    activeTab ??= dockIndex >= 0 && dockIndex < tabs.length
        ? tabs[dockIndex]
        : null;
    final media = MediaQuery.of(context);
    final banded = bar || header != null;
    // Clear of the floating bar (and its raised button) and the home
    // indicator, or of the floating composer — and a little air under the
    // last card.
    final bottomPadding = visibleTabs.isNotEmpty
        ? FloatingDock.reach + media.padding.bottom + 26
        : bottom != null
            ? 120.0
            : 28.0 + media.padding.bottom;

    // The band handles the status bar itself; nothing under it should pad for
    // it again (a grid left to its own padding would).
    final body = MediaQuery.removePadding(
      context: context,
      removeTop: true,
      child: LayoutBuilder(builder: (context, box) {
        final side = pageSide(box.maxWidth);
        return ListView(
          padding: EdgeInsets.only(
            top: hero != null
                ? 0
                : banded
                    ? 18
                    : media.padding.top + 12,
            bottom: bottomPadding,
          ),
          children: [
            if (hero != null) ...[hero!, const SizedBox(height: 22)],
            for (final (i, child) in foldSections(children).indexed)
              Padding(
                padding: EdgeInsets.symmetric(horizontal: side),
                child: _Entrance(index: i, child: child),
              ),
          ],
        );
      }),
    );

    final dark = Theme.of(context).brightness == Brightness.dark;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      // Light status-bar icons over the navy band; dark ones over the bare
      // light canvas of the sign-in screens.
      value: SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness:
            banded || dark ? Brightness.light : Brightness.dark,
        statusBarBrightness: banded || dark ? Brightness.dark : Brightness.light,
      ),
      child: _DockedSnackBars(
        docked: bottom == null && visibleTabs.isNotEmpty,
        child: Scaffold(
        backgroundColor: c.canvas,
        body: SafeArea(
          top: false,
          bottom: false,
          child: Stack(
            children: [
              Positioned.fill(
                child: banded
                    ? CustomMultiChildLayout(
                        delegate: _BandLayout(),
                        children: [
                          // The list first and the band second, so the
                          // band's shadow falls on the page.
                          LayoutId(id: _BandSlot.body, child: body),
                          LayoutId(
                            id: _BandSlot.band,
                            child: _Band(
                              rounded: hero == null,
                              children: [if (bar) const SRAppBar(), ?header],
                            ),
                          ),
                        ],
                      )
                    : body,
              ),
              if (bottom != null)
                _ComposerBar(child: bottom!)
              else if (visibleTabs.isNotEmpty)
                FloatingDock(tabs: visibleTabs, active: activeTab),
            ],
          ),
        ),
      ),
      ),
    );
  }
}

/// Lifts this page's snackbars clear of the floating tab bar, which sits in
/// the page's own stack where the Scaffold cannot see it. A snackbar is built
/// inside the Scaffold that shows it, so it reads this theme; a page without
/// the bar keeps the app-wide inset.
class _DockedSnackBars extends StatelessWidget {
  const _DockedSnackBars({required this.docked, required this.child});
  final bool docked;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (!docked) return child;
    final theme = Theme.of(context);
    return Theme(
      data: theme.copyWith(
        snackBarTheme: theme.snackBarTheme.copyWith(
          // The bar floats 10 above the home indicator and its raised
          // button reaches [FloatingDock.reach] above that; the Scaffold
          // already lifts a floating snackbar over the indicator.
          insetPadding: const EdgeInsets.fromLTRB(16, 5, 16, FloatingDock.reach + 22),
        ),
      ),
      child: child,
    );
  }
}

enum _BandSlot { body, band }

/// The band at its own height across the top, and the list in the rest.
///
/// The list starts at the band's foot, never under it: "scroll this into
/// view" (a tab strip, a focused text field) aligns to the list's top edge,
/// and anything parked beneath the band there could be neither seen nor
/// tapped. The band is still laid out second in paint order, so its shadow
/// falls on the page rather than under it.
class _BandLayout extends MultiChildLayoutDelegate {
  @override
  void performLayout(Size size) {
    final band = layoutChild(
      _BandSlot.band,
      BoxConstraints(minWidth: size.width, maxWidth: size.width, maxHeight: size.height),
    );
    positionChild(_BandSlot.band, Offset.zero);
    final top = band.height.clamp(0.0, size.height);
    layoutChild(_BandSlot.body, BoxConstraints.tight(Size(size.width, size.height - top)));
    positionChild(_BandSlot.body, Offset(0, top));
  }

  @override
  bool shouldRelayout(_BandLayout old) => false;
}

/// The navy band pinned at the top of every signed-in page: the identity bar,
/// then the page's title. Its lower edge is curved, unless a hero carries the
/// navy on below it.
class _Band extends StatelessWidget {
  const _Band({required this.children, required this.rounded});
  static const double radius = 28;
  final List<Widget> children;
  final bool rounded;

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top;
    return Stack(children: [
      Positioned.fill(child: _BandPaint(rounded: rounded, shadow: rounded)),
      Padding(
        padding: EdgeInsets.only(top: top, bottom: rounded ? 8 : 0),
        child: OnBand(
          child: Center(
            heightFactor: 1,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: children,
              ),
            ),
          ),
        ),
      ),
    ]);
  }
}

/// Gathers every [SectionLabel] and the widgets after it — up to the next
/// label, a [SectionBreak], or the end — into one [PageSection]. Spacers at
/// either end of a section are dropped (the section brings its own gaps);
/// every other widget is kept, in order, untouched.
List<Widget> foldSections(List<Widget> kids) {
  bool spacer(Widget w) => w is SizedBox && w.child == null;
  final out = <Widget>[];
  var i = 0;
  while (i < kids.length) {
    final k = kids[i];
    if (k is! SectionLabel) {
      if (k is! SectionBreak) out.add(k);
      i++;
      continue;
    }
    final body = <Widget>[];
    i++;
    while (i < kids.length && kids[i] is! SectionLabel && kids[i] is! SectionBreak) {
      body.add(kids[i]);
      i++;
    }
    while (body.isNotEmpty && spacer(body.last)) {
      body.removeLast();
    }
    while (body.isNotEmpty && spacer(body.first)) {
      body.removeAt(0);
    }
    out.add(PageSection(
      title: k.text,
      count: k.pill == null ? k.count : null,
      pill: k.pill,
      pillTone: k.pillTone,
      hint: k.hint,
      trailing: k.trailing,
      children: body,
    ));
  }
  return out;
}

/// The chat composer's bar: frosted glass floating over the foot of the page,
/// in the page's own ink.
class _ComposerBar extends StatelessWidget {
  const _ComposerBar({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final inset = MediaQuery.paddingOf(context).bottom;
    final radius = BorderRadius.circular(26);
    return Positioned(
      left: 14,
      right: 14,
      bottom: inset + 10,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 572),
          child: DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: radius,
              boxShadow: [
                BoxShadow(
                  color: c.bandA.withValues(alpha: 0.14),
                  blurRadius: 24,
                  offset: const Offset(0, 8),
                ),
              ],
            ),
            child: ClipRRect(
              borderRadius: radius,
              child: BackdropFilter(
                filter: ImageFilter.blur(sigmaX: 20, sigmaY: 20),
                child: Container(
                  height: 76,
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  decoration: BoxDecoration(
                    color: c.glass,
                    borderRadius: radius,
                    border: Border.all(color: c.hairline),
                  ),
                  // The bar already sits above the home indicator, so a
                  // SafeArea inside it must not add the inset again — that
                  // squeezed a form's Cancel/Add out of view.
                  child: MediaQuery.removePadding(
                      context: context, removeBottom: true, child: child),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The tab bar: a rounded card floating over the foot of the page, with Chat
/// raised out of its middle as a round button. The open tab sits in a soft
/// brand pill.
class FloatingDock extends StatelessWidget {
  const FloatingDock({super.key, required this.tabs, required this.active});
  final List<DockItem> tabs;
  final DockItem? active;

  /// The bar's own height, and how far the raised button stands above it.
  static const double barHeight = 64, rise = 20;
  static const double reach = barHeight + rise;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final inset = MediaQuery.paddingOf(context).bottom;
    return Positioned(
      left: 14,
      right: 14,
      bottom: inset + 10,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 560),
          child: SizedBox(
            height: reach,
            child: Stack(children: [
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                height: barHeight,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: c.card,
                    borderRadius: BorderRadius.circular(24),
                    // Rimless in the light, like a card; a faint light rim in
                    // the dark, where a shadow cannot draw the edge.
                    border: dark
                        ? Border.all(color: Colors.white.withValues(alpha: 0.08))
                        : null,
                    boxShadow: [
                      BoxShadow(
                        color: (dark ? Colors.black : c.bandA)
                            .withValues(alpha: dark ? 0.35 : 0.14),
                        blurRadius: 26,
                        offset: const Offset(0, 10),
                      ),
                      BoxShadow(
                        color: Colors.black.withValues(alpha: 0.05),
                        blurRadius: 4,
                        offset: const Offset(0, 1),
                      ),
                    ],
                  ),
                ),
              ),
              Positioned.fill(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    for (final tab in tabs)
                      Expanded(
                        child: tab.glyph == 'chat'
                            ? _RaisedTab(item: tab, active: identical(tab, active))
                            : SizedBox(
                                height: barHeight,
                                child: _DockTab(item: tab, active: identical(tab, active)),
                              ),
                      ),
                  ]),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Opens a tab's screen in place of this one — unless this is it already.
void _openTab(BuildContext context, DockItem item) {
  if (item.route == null) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('${item.label} — not built yet')),
    );
  } else if (ModalRoute.of(context)?.settings.name != item.route) {
    Navigator.of(context).pushReplacementNamed(item.route!);
  }
}

class _DockTab extends StatelessWidget {
  const _DockTab({required this.item, required this.active});
  final DockItem item;
  final bool active;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final ink = active ? c.brandInk : c.muted;
    return Semantics(
      button: true,
      selected: active,
      label: item.label,
      excludeSemantics: true,
      child: PressScale(
        onTap: () => _openTab(context, item),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            // Every tab has the same icon in the same slot; the open one sits
            // in a soft brand pill and its label goes bold.
            AnimatedContainer(
              duration: const Duration(milliseconds: 200),
              curve: Curves.easeOutCubic,
              width: 50,
              height: 30,
              decoration: BoxDecoration(
                color: active ? c.toneBg[Tone.brand] : Colors.transparent,
                borderRadius: BorderRadius.circular(99),
              ),
              child: Center(
                child: item.avatar
                    ? _DockAvatar(active: active)
                    : Icon(
                        item.glyph != null ? navGlyphIcon(item.glyph!) : item.icon,
                        size: 22,
                        color: ink,
                      ),
              ),
            ),
            const SizedBox(height: 3),
            Text(
              item.label,
              maxLines: 1,
              softWrap: false,
              overflow: TextOverflow.fade,
              style: TextStyle(
                fontSize: 11,
                height: 1.1,
                fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                color: ink,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Chat, raised out of the middle of the bar: a lit round button ringed in
/// the bar's own colour, with the unread count on it.
class _RaisedTab extends StatelessWidget {
  const _RaisedTab({required this.item, required this.active});
  final DockItem item;
  final bool active;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final lit = LitChip.of(Tone.brand);
    final ink = active ? c.brandInk : c.muted;
    return Semantics(
      button: true,
      selected: active,
      label: item.label,
      excludeSemantics: true,
      child: PressScale(
        onTap: () => _openTab(context, item),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            Stack(clipBehavior: Clip.none, children: [
              Container(
                width: 58,
                height: 58,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [lit.top, lit.bottom],
                  ),
                  border: Border.all(color: c.card, width: 4),
                  boxShadow: [
                    BoxShadow(
                      color: lit.glow.withValues(alpha: active ? 0.5 : 0.35),
                      blurRadius: 16,
                      offset: const Offset(0, 6),
                    ),
                  ],
                ),
                child: Icon(
                  item.glyph != null ? navGlyphIcon(item.glyph!) : item.icon,
                  size: 24,
                  color: Colors.white,
                ),
              ),
              Positioned(
                top: -2,
                right: -6,
                child: ValueListenableBuilder<int>(
                  valueListenable: HomeBadges.chat,
                  builder: (context, n, _) {
                    final label = HomeBadges.label(n);
                    return label == null
                        ? const SizedBox.shrink()
                        : CountBubble(label, ring: c.card);
                  },
                ),
              ),
            ]),
            const SizedBox(height: 2),
            Text(
              item.label,
              maxLines: 1,
              softWrap: false,
              overflow: TextOverflow.fade,
              style: TextStyle(
                fontSize: 11,
                height: 1.1,
                fontWeight: active ? FontWeight.w700 : FontWeight.w500,
                color: ink,
              ),
            ),
            const SizedBox(height: 9),
          ],
        ),
      ),
    );
  }
}

/// The Profile tab's face: the same avatar [AccountSwitcher] shows at the top
/// right, in a ring that brightens when the tab is the page you are on.
class _DockAvatar extends StatelessWidget {
  const _DockAvatar({required this.active});
  final bool active;

  @override
  Widget build(BuildContext context) {
    final app = AppState.I;
    return ListenableBuilder(
      listenable: app,
      builder: (context, _) {
        final a = app.account;
        final c = context.sr;
        return AnimatedContainer(
          duration: const Duration(milliseconds: 220),
          padding: const EdgeInsets.all(1.5),
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(
              width: 1.5,
              color: active ? c.brandInk : c.cardLine,
            ),
          ),
          child: Avatar(a.initials, size: 20, hueShift: a.hueShift),
        );
      },
    );
  }
}

/// Shared page header: back chevron, glyph chip, title + subtitle, and an
/// optional trailing widget — a control that belongs to this page and
/// nowhere else. Who and which year are [SRAppBar]'s job, one line above.
/// The academic year, as a header chip.
///
/// Tappable only when there is more than one year to go to — otherwise it is
/// a label, because a control that cannot do anything invites a tap that
/// does nothing. Renders nothing at all until a load has answered.
class YearChip extends StatelessWidget {
  const YearChip({super.key, this.short = true});

  /// `true` gives "26–27" for a cramped header; `false` the full "2026–2027".
  final bool short;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: AppState.I,
      builder: (context, _) {
        final app = AppState.I;
        final year = app.activeYear;
        if (year == null) return const SizedBox.shrink();
        // The web's student portal shows no year (only the parent header
        // carries a switcher), so a pupil's own login has no chip.
        if (app.isStudentLogin && !appOnlyExtras) {
          return const SizedBox.shrink();
        }
        final c = context.sr;
        final switchable = app.canSwitchYear;
        final past = !year.isCurrent;
        // A year that is not the live one is worth noticing: it is the
        // difference between today's register and a closed record.
        final tone = past ? Tone.warning : Tone.brand;
        return GestureDetector(
          onTap: switchable ? () => showYearPicker(context) : null,
          child: Container(
            padding: EdgeInsets.fromLTRB(11, 6, switchable ? 7 : 11, 6),
            decoration: BoxDecoration(
              color: c.toneBg[tone],
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: c.tone[tone]!.withValues(alpha: 0.22)),
            ),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text(short ? year.shortLabel : year.label,
                  style: TextStyle(
                      fontSize: 12, fontWeight: FontWeight.w700, color: c.tone[tone])),
              if (switchable) ...[
                const SizedBox(width: 2),
                Icon(Icons.expand_more, size: 16, color: c.tone[tone]),
              ],
            ]),
          ),
        );
      },
    );
  }
}

/// The year picker, as a sheet. Lists only what this login actually has.
Future<void> showYearPicker(BuildContext context) async {
  final app = AppState.I;
  if (!app.canSwitchYear) return;
  // The theme's colours, not the band's: the chip that opens this sits on
  // the navy, and the sheet does not.
  final c = context.srBase;
  await showModalBottomSheet<void>(
    context: context,
    backgroundColor: c.canvas,
    shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
    builder: (sheet) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Center(
            child: Container(
              width: 38, height: 4,
              decoration: BoxDecoration(
                  color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          const Text('Academic year',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, letterSpacing: -0.2)),
          const SizedBox(height: 2),
          Text('Only the years you have records in are listed.',
              style: TextStyle(fontSize: 12.5, color: c.muted)),
          const SizedBox(height: 14),
          for (final y in app.years) ...[
            _YearOption(
              label: y.label,
              note: y.isCurrent
                  ? 'The year running now'
                  : (y.isClosed ? 'Closed — a record only' : 'Not the current year'),
              current: y.isCurrent,
              selected: y.id == app.activeYearId,
              onTap: () {
                app.selectYear(y.id);
                Navigator.of(sheet).pop();
              },
            ),
            const SizedBox(height: 10),
          ],
        ]),
      ),
    ),
  );
}

/// One academic year in the picker. The chosen year is filled and ringed in the
/// brand blue with a ticked radio; the running year carries a "Now" pill.
class _YearOption extends StatelessWidget {
  const _YearOption({
    required this.label,
    required this.note,
    required this.current,
    required this.selected,
    required this.onTap,
  });
  final String label, note;
  final bool current, selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        decoration: BoxDecoration(
          color: selected ? c.toneBg[Tone.brand] : c.card,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(
              color: selected ? c.brandSolid : c.cardLine.withValues(alpha: 0.7),
              width: selected ? 1.6 : 1),
        ),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label,
                  style: const TextStyle(
                      fontSize: 16, fontWeight: FontWeight.w700, letterSpacing: -0.1)),
              const SizedBox(height: 2),
              Text(note, style: TextStyle(fontSize: 12, color: c.muted)),
            ]),
          ),
          if (current) ...[
            const Pill('Now', tone: Tone.success, dot: true),
            const SizedBox(width: 10),
          ],
          Container(
            width: 22,
            height: 22,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: selected ? c.brandSolid : Colors.transparent,
              border: Border.all(
                  color: selected ? c.brandSolid : c.cardLine, width: 1.6),
            ),
            child: selected
                ? const Icon(Icons.check_rounded, size: 15, color: Colors.white)
                : null,
          ),
        ]),
      ),
    );
  }
}

// ═══════════════════════ The fixed app bar ═══════════════════════

/// The bar every signed-in screen carries, pinned above the scroll.
///
/// It answers, without a tap and without leaving the page, the four questions
/// that decide what everything below it MEANS:
///
///  * **Which school.** One login can hold several (`doors.dart`), and
///    "₹12,500 due" is a different sentence in each of them.
///  * **Which login.** Several accounts stay signed in on one phone, and a
///    mother who is also a teacher reads the same screens as two people.
///  * **Which year.** A closed year's register is a record, not today's.
///  * **Which child**, for a family — a parent of two reads every page twice,
///    and before this the answer was buried in a chip on some screens only.
///
/// It is drawn in the scaffold's [Column] rather than stacked over the list,
/// so it is genuinely fixed: the page scrolls beneath it and nothing of it
/// scrolls away.
class SRAppBar extends StatelessWidget {
  const SRAppBar({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppState.I;
    return ListenableBuilder(
      listenable: app,
      builder: (context, _) {
        final c = context.sr;
        final a = app.account;
        // ── Which school, and never a guess ──────────────────────────────
        //
        // `AppState.schoolName` falls back to the literal "Greenwood High
        // School", which was tolerable when it appeared on one staff header
        // and is not now that it is chrome on 60 screens. The live name
        // first, then the door this session walked through, then the vault's
        // memory of it — and if nobody knows, say nobody knows rather than
        // naming somebody else's school on every page.
        //
        // `standingDoor`, not `activeDoor`: the latter is set only when the
        // server reports the session PINNED, so a session resolving through
        // the `profiles.school_id` fallback has no active door at all and
        // this fallback was skipped on exactly the launches that needed it.
        // `standingDoor` is `activeDoor` when there is one and otherwise the
        // door the session itself resolved to — same school, same shell —
        // which is the door whose name belongs in the header either way.
        var school = (app.liveSchoolName ?? '').trim();
        if (school.isEmpty) school = (app.standingDoor?.schoolName ?? '').trim();
        if (school.isEmpty) school = a.school.trim();
        if (school.isEmpty) school = app.isShowroom ? app.schoolName : 'Your school';

        // ── Whose records these are, and never the showroom's ────────────
        //
        // `AppState.children` falls back to the demo family whenever the live
        // list is empty — fine for the fixture shell, a lie under a real
        // login. A parent whose children have not been read yet gets no band
        // rather than Aarav Sharma's, and it appears the moment the read
        // lands. See test/no_fixture_leak_test.dart.
        final realKids = app.isShowroom || app.liveChildren.isNotEmpty;
        // `isStaff` is `role == 'Staff'`, and a saved account whose `roleKey`
        // has not been answered yet reports 'Parent' (sessions.dart
        // `roleLabel`). Requiring children to actually exist is what keeps a
        // teacher in that window from being handed a family.
        final family = !a.isStaff && realKids;
        // What this login IS here, in the school's own words. `roleNames` is
        // what the server granted; the account's subtitle is the vault's
        // memory of it, which is all there is on a cold start with no signal.
        // `a.sub` is NOT a fallback here. For the showroom's parent it is the
        // children list — "Aarav (V A) · Myra (LKG A)" — and the bar would
        // have printed a family where a role belongs. `a.role` is always one
        // of two honest words, and the children are in the band below anyway.
        var roles =
            app.roleNames.isNotEmpty ? app.roleNames.join(' · ') : a.role;
        // Plenty of real logins are named for their job — a school whose
        // administrator account is literally called "Administrator". Saying
        // it twice with a dot between reads as a bug, because it is one.
        if (roles.trim().toLowerCase() == a.name.trim().toLowerCase()) roles = '';
        // A family's bar carries their name alone: no "Father of Aarav" and no
        // "Parent" word. Who they are to the child is on Profile and in the
        // account sheet.
        if (family) roles = '';
        final kids = app.children;
        // Drawn straight on the navy band (see `_Band`): no sheet of its own,
        // and every colour here is the band's.
        return Container(
          width: double.infinity,
          alignment: Alignment.center,
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 572),
            child: Column(children: [
            Row(children: [
              // The school's own mark when the door carried one, its
              // initials otherwise — never a blank square. `standingDoor` for
              // the same reason as the name above: an unpinned session holds
              // no `activeDoor`, and its crest is not therefore unknown.
              _SchoolMark(name: school, logoUrl: app.standingDoor?.logoUrl),
              const SizedBox(width: 10),
              Expanded(
                child: GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onTap: () => showAccountSheet(context),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(school,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontSize: 15,
                                fontWeight: FontWeight.w700,
                                letterSpacing: -0.2,
                                height: 1.2)),
                        Text(roles.isEmpty ? a.name : '${a.name} · $roles',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                fontSize: 11.5, height: 1.3, color: c.muted)),
                      ]),
                ),
              ),
              const SizedBox(width: 8),
              const YearChip(),
              // Whose records the pages below are showing, as a circle in
              // the bar rather than a full-width band under it: the band cost
              // every screen a row. Home carries the full strip of names
              // under the greeting ([ChildStrip]).
              // Only when there is a sibling to switch to: one child is not a
              // choice, and the bar has no room to spare for a label.
              if (family && kids.length > 1) ...[
                const SizedBox(width: 6),
                const _ChildCircle(),
              ],
              const SizedBox(width: 6),
              const AccountSwitcher(),
            ]),
          ]),
          ),
        );
      },
    );
  }
}

/// The school's logo, or its initials on the brand gradient.
class _SchoolMark extends StatelessWidget {
  const _SchoolMark({required this.name, this.logoUrl});
  static const size = 36.0;
  final String name;
  final String? logoUrl;

  /// "Greenwood High School" → "GH". The first letter of up to two words,
  /// which reads as a crest; [AppState.initialsOf] takes first-and-LAST and
  /// would give "GS" here, which reads as a typo.
  static String crest(String name) {
    final words = name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    if (words.isEmpty) return 'SE';
    if (words.length == 1) {
      return words.first.substring(0, words.first.length >= 2 ? 2 : 1).toUpperCase();
    }
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final url = logoUrl?.trim() ?? '';
    return Container(
      width: size,
      height: size,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [c.brandSolid, c.brandSolid2],
        ),
        // A light rim, so the crest stands off the navy it sits on.
        border: Border.all(color: Colors.white.withValues(alpha: 0.28)),
        boxShadow: [
          BoxShadow(
              blurRadius: 8,
              offset: const Offset(0, 3),
              color: Colors.black.withValues(alpha: 0.18)),
        ],
      ),
      child: url.isEmpty
          ? Center(
              child: Text(crest(name),
                  style: TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w700,
                      fontSize: size * 0.34,
                      letterSpacing: 0.3)),
            )
          : Image.network(url,
              width: size,
              height: size,
              fit: BoxFit.cover,
              // A logo that will not load must not leave a hole where the
              // school's name should be.
              errorBuilder: (context, _, _) => Center(
                    child: Text(crest(name),
                        style: TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w700,
                            fontSize: size * 0.34)),
                  )),
    );
  }
}

/// The child in the app bar: a circle with their initials, ringed in the
/// brand colour, and a small count when there are siblings to switch to.
class _ChildCircle extends StatelessWidget {
  const _ChildCircle();

  @override
  Widget build(BuildContext context) {
    // Its own listener for the same reason as [ChildStrip]: a const child of
    // SRAppBar's builder is never rebuilt by it.
    return ListenableBuilder(
      listenable: AppState.I,
      builder: (context, _) {
        final app = AppState.I;
        final c = context.sr;
        final kid = app.child;
        final n = app.children.length;
        final at = app.childIndex.clamp(0, n - 1);
        return Semantics(
          button: n > 1,
          label: '${kid.name}, ${kid.klass}${n > 1 ? ', ${at + 1} of $n' : ''}',
          excludeSemantics: true,
          child: Tooltip(
            message: '${kid.name} · ${kid.klass}',
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: n > 1 ? () => showChildPicker(context) : null,
              child: SizedBox(
                width: 38,
                height: 38,
                child: Stack(clipBehavior: Clip.none, children: [
                  Container(
                    padding: const EdgeInsets.all(2),
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(color: c.brandInk, width: 1.6),
                    ),
                    child: Avatar(kid.initials, size: 30, hueShift: at + 1),
                  ),
                  if (n > 1)
                    Positioned(
                      right: -3,
                      bottom: -2,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                        decoration: BoxDecoration(
                          color: c.brandSolid,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: c.card, width: 1.4),
                        ),
                        child: Row(mainAxisSize: MainAxisSize.min, children: [
                          Text('$n',
                              style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 9,
                                  fontWeight: FontWeight.w700,
                                  height: 1.1)),
                          const Icon(Icons.swap_horiz, size: 9, color: Colors.white),
                        ]),
                      ),
                    ),
                ]),
              ),
            ),
          ),
        );
      },
    );
  }
}

/// The children, under the home greeting — the old design's row of pills.
/// The one being shown is filled; tapping another switches every page to it.
class ChildStrip extends StatelessWidget {
  const ChildStrip({super.key});

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: AppState.I,
      builder: (context, _) {
        final app = AppState.I;
        // The fixture family must never stand in for a real one that has not
        // been read yet — same rule as the bar.
        if (!app.isShowroom && app.liveChildren.isEmpty) {
          return const SizedBox.shrink();
        }
        final kids = app.children;
        // One child is not a choice — nothing to switch, so nothing drawn.
        if (kids.length < 2) return const SizedBox.shrink();
        final at = app.childIndex.clamp(0, kids.length - 1);
        return Padding(
          padding: const EdgeInsets.only(top: 12),
          child: SizedBox(
            height: 44,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: kids.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (context, i) => _ChildPill(
                kid: kids[i],
                hue: i + 1,
                selected: i == at,
                onTap: i == at ? null : () => app.pickChild(i),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _ChildPill extends StatelessWidget {
  const _ChildPill({
    required this.kid,
    required this.hue,
    required this.selected,
    this.onTap,
  });
  final Child kid;
  final int hue;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final ink = c.chipInk[Tone.brand]!;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.fromLTRB(4, 4, 14, 4),
        decoration: BoxDecoration(
          gradient: selected
              ? LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [c.chipTop[Tone.brand]!, c.chipBot[Tone.brand]!],
                )
              : null,
          color: selected ? null : c.card,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
              color: selected ? ink.withValues(alpha: 0.4) : c.hairline,
              width: selected ? 1.4 : 1),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Avatar(kid.initials, size: 34, hueShift: hue),
          const SizedBox(width: 9),
          Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(kid.name,
                  style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      height: 1.15,
                      color: selected ? ink : null)),
              Text(kid.klass,
                  style: TextStyle(
                      fontSize: 10.5,
                      height: 1.2,
                      color: selected ? ink.withValues(alpha: 0.78) : c.muted)),
            ],
          ),
          if (selected) ...[
            const SizedBox(width: 8),
            Icon(Icons.check_circle, size: 15, color: ink),
          ],
        ]),
      ),
    );
  }
}

/// A page's title row, on the navy band under the identity bar: a round back
/// button, the module's glyph on a frosted tile, the title and the line under
/// it, and an optional trailing control that belongs to this page and nowhere
/// else. Who and which year are [SRAppBar]'s job, one row above.
class PageHead extends StatelessWidget {
  const PageHead({
    super.key,
    required this.title,
    required this.sub,
    this.glyph,
    this.tone = Tone.brand,
    this.icon,
    this.trailing,
  });
  final String title, sub;
  final String? glyph;
  final IconData? icon;
  final Tone tone;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 14),
      child: Row(children: [
        BandBackButton(onTap: () => Navigator.of(context).maybePop()),
        const SizedBox(width: 12),
        // A module's glyph on a frosted tile; a page that carries a meaning
        // of its own (a warning) keeps its lit chip in that tone.
        if (tone == Tone.brand)
          Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
              color: c.card,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: c.hairline),
            ),
            child: Icon(glyph != null ? navGlyphIcon(glyph!) : (icon ?? Icons.apps_rounded),
                size: 21, color: c.ink),
          )
        else
          NavChip(glyph: glyph, icon: icon, tone: tone, size: 42, radius: 14),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Semantics(
              header: true,
              child: Text(
                title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 21,
                  height: 1.15,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.4,
                  color: c.ink,
                ),
              ),
            ),
            const SizedBox(height: 2),
            Text(
              sub,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12.5, color: c.muted),
            ),
          ]),
        ),
        if (trailing != null) ...[const SizedBox(width: 8), trailing!],
      ]),
    );
  }
}

/// The round back button on the band. Shared with the screens that build a
/// header of their own (a chat thread, the monitor), so every page goes back
/// from the same place.
class BandBackButton extends StatelessWidget {
  const BandBackButton({super.key, required this.onTap, this.size = 40});
  final VoidCallback onTap;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Semantics(
      button: true,
      label: 'Back',
      child: PressScale(
        onTap: onTap,
        child: Container(
          width: size,
          height: size,
          decoration: BoxDecoration(
            color: c.card,
            shape: BoxShape.circle,
            border: Border.all(color: c.hairline),
          ),
          child: Icon(Icons.arrow_back_rounded, size: size * 0.5, color: c.ink),
        ),
      ),
    );
  }
}

/// The heading of one half of a split screen.
///
/// The portal used to carry Notices and Messages as two launcher tiles, so a
/// parent hunting for the fee reminder had two piles to search and no way to
/// tell which held what. They are one Communication screen now — the shape
/// the staff shell has always had — and a tab strip on its own does not say
/// what the difference between two nouns is. This does: each half states what
/// it holds in a sentence, and keeps its own control beside it rather than in
/// the page header, which would have to change meaning as the tab changed.
class PaneHead extends StatelessWidget {
  const PaneHead({
    super.key,
    required this.title,
    required this.sub,
    required this.icon,
    this.tone = Tone.brand,
    this.action,
    this.onAction,
  });

  final String title, sub;
  final IconData icon;
  final Tone tone;

  /// The pane's own control — "Mark all read", say. A label with no
  /// `onAction` is drawn spent rather than dropped, so a control does not
  /// vanish from under a thumb already reaching for it.
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: const EdgeInsets.only(left: 2, right: 2, bottom: 13),
      child: Row(children: [
        NavChip(icon: icon, tone: tone, size: 34, radius: 11),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title,
                style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
            Text(sub, style: TextStyle(fontSize: 11.5, height: 1.35, color: c.muted)),
          ]),
        ),
        if (action != null) ...[
          const SizedBox(width: 8),
          GestureDetector(
            onTap: onAction,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: c.hairline),
              ),
              child: Text(action!,
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    color: onAction == null ? c.faint : c.brandInk,
                  )),
            ),
          ),
        ],
      ]),
    );
  }
}

/// Content arrives, it does not pop: each top-level block fades up a few
/// pixels with a per-index delay. Honors the reduce-motion setting.
class _Entrance extends StatelessWidget {
  const _Entrance({required this.index, required this.child});
  final int index;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (MediaQuery.of(context).disableAnimations) return child;
    // Quick, with a short stagger. This was 320 ms plus 45 ms a row up to the
    // ninth, so the lower half of every page stayed invisible for up to
    // 0.7 s after it had been built — every screen felt slower than the
    // network that fed it. Now the last staggered row is in by 0.3 s, and a
    // row scrolled into view later (index past the fold) only fades briefly.
    final delay = (index.clamp(0, 5)) * 20;
    const run = 180;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Duration(milliseconds: run + delay),
      curve: Interval(delay / (run + delay), 1, curve: Curves.easeOutCubic),
      // The tree keeps one shape for the whole run: swapping `Opacity` out at
      // the end would rebuild a stateful child (a search box would lose its
      // focus). At opacity 1 it paints straight through, at no extra cost.
      builder: (context, t, child) => Opacity(
        opacity: t,
        child: Transform.translate(offset: Offset(0, 8 * (1 - t)), child: child),
      ),
      child: child,
    );
  }
}

/// INR without intl: 1234567 -> ₹12,34,567, and -15000 -> -₹15,000.
///
/// ── Why the sign comes off before anything is grouped ──────────────────
/// This used to group `n.toString()` whole: the last three characters came off
/// as the tail and the head was grouped in pairs from the right. The head of
/// "-15000" is "-15", so the minus sign was counted as a digit and
/// `inr(-15000)` printed "₹-,15,000" — a figure a reader has to decode. It
/// showed wherever the app prints a negative amount, which is every place that
/// matters most: a refund, a credit balance, a wallet deposit, a write-off.
///
/// So the magnitude is grouped on its own and the sign is put back in FRONT of
/// the symbol. That is what `Intl` gives the web — `formatRupees(-15000)` is
/// "-₹15,000" (src/lib/format.ts) — and the two surfaces have to print a
/// refund the same way, because the same family reads both.
String inr(int n) {
  final neg = n < 0;
  // The digits taken off the STRING rather than with `abs()`: Dart's int is
  // 64-bit two's complement, so `(-9223372036854775808).abs()` is itself and
  // the sign would have survived into the grouping again by another door.
  final s = neg ? n.toString().substring(1) : n.toString();
  final sign = neg ? '-' : '';
  if (s.length <= 3) return '$sign₹$s';
  final head = s.substring(0, s.length - 3);
  final tail = s.substring(s.length - 3);
  final grouped = StringBuffer();
  for (var i = 0; i < head.length; i++) {
    if (i > 0 && (head.length - i) % 2 == 0) grouped.write(',');
    grouped.write(head[i]);
  }
  return '$sign₹$grouped,$tail';
}

/// The account this login is looking at, and a way to any other that is also
/// signed in.
///
/// Sign-in used to pick one workspace and drop the rest: a mother who is also
/// a teacher signed out of one shell to reach the other. The badge carries
/// what is waiting in the accounts she is NOT in, which is the half that was
/// invisible before.
class AccountSwitcher extends StatelessWidget {
  const AccountSwitcher({super.key});

  @override
  Widget build(BuildContext context) {
    final app = AppState.I;
    return ListenableBuilder(
      listenable: app,
      builder: (context, _) {
        final c = context.sr;
        final a = app.account;
        final elsewhere = app.unreadElsewhere;
        return GestureDetector(
          onTap: () => showAccountSheet(context),
          child: Stack(clipBehavior: Clip.none, children: [
            Container(
              padding: const EdgeInsets.fromLTRB(3, 3, 4, 3),
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: c.hairline),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Avatar(a.initials, size: 28, hueShift: a.hueShift),
                Icon(Icons.expand_more, size: 16, color: c.faint),
              ]),
            ),
            if (elsewhere > 0)
              Positioned(
                top: -4,
                right: -4,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                  decoration: BoxDecoration(
                      color: const Color(0xFFD64545),
                      borderRadius: BorderRadius.circular(99)),
                  child: Text('$elsewhere',
                      style: const TextStyle(
                          color: Colors.white,
                          fontSize: 10,
                          fontWeight: FontWeight.w700)),
                ),
              ),
          ]),
        );
      },
    );
  }
}

// ═════════════════════ The app bar's two popups ═════════════════════

/// The chrome every sheet in the app bar shares: the grab handle, a title
/// and the sentence under it that says what choosing does.
Widget _sheetFrame(
  BuildContext context, {
  required String title,
  required String sub,
  required List<Widget> children,
  List<Widget> footer = const [],
}) {
  final c = context.sr;
  return SafeArea(
    child: Padding(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
      child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 38,
                height: 4,
                decoration: BoxDecoration(
                    color: c.hairline, borderRadius: BorderRadius.circular(99)),
              ),
            ),
            const SizedBox(height: 14),
            Text(title,
                style: const TextStyle(
                    fontSize: 18, fontWeight: FontWeight.w700, letterSpacing: -0.2)),
            const SizedBox(height: 2),
            Text(sub, style: TextStyle(fontSize: 12.5, height: 1.35, color: c.muted)),
            const SizedBox(height: 14),
            // Several accounts and several schools on one phone is a long
            // list on a short screen; it scrolls rather than overflowing.
            Flexible(
              child: SingleChildScrollView(
                child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: children),
              ),
            ),
            // Outside the scroll on purpose: "Add account" is the way out of
            // a list that did not hold the account you wanted, and scrolling
            // to the bottom of that list to find it is backwards.
            ...footer,
          ]),
    ),
  );
}

Future<void> _showSRSheet(BuildContext context, WidgetBuilder builder) {
  // The theme's colours: the avatar and the child circle that open these
  // sheets sit on the navy band, and a sheet is a surface of its own.
  final c = context.srBase;
  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: c.canvas,
    isScrollControlled: true,
    // 0.86 of what is LEFT, not of the window. `size.height` ignores the
    // keyboard, so a sheet opened over a composer was measured against room
    // it did not have and pushed its pinned footer off the bottom.
    constraints: BoxConstraints(
      maxWidth: 600,
      maxHeight: (MediaQuery.of(context).size.height -
              MediaQuery.of(context).viewInsets.bottom) *
          0.86,
    ),
    shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(26))),
    builder: builder,
  );
}

/// Re-read when the academic year changes.
///
/// A screen that loads in `initState` and keeps the rows in its own State
/// never looks again — it is already mounted. That is exactly the state
/// somebody is in when they reach for the year chip in the app bar, so the
/// year moved and the screen under it did not: the register kept the
/// previous session's roll, the leave board kept the previous year's ledger.
///
/// `AppState` clears everything it holds itself (see `_forgetYearScopedData`)
/// and re-reads it; this is for the screens that hold their own.
///
/// ```dart
/// class _FooState extends State<Foo> with YearAware<Foo> {
///   @override
///   void onYearChanged() => _load(force: true);
/// }
/// ```
mixin YearAware<T extends StatefulWidget> on State<T> {
  int _seenYear = AppState.I.yearEpoch;

  /// Called once per year change, never for the hundreds of other
  /// notifications `AppState` raises.
  void onYearChanged();

  void _watchYear() {
    if (!mounted) return;
    final now = AppState.I.yearEpoch;
    if (now == _seenYear) return;
    _seenYear = now;
    onYearChanged();
  }

  @override
  void initState() {
    super.initState();
    AppState.I.addListener(_watchYear);
  }

  @override
  void dispose() {
    AppState.I.removeListener(_watchYear);
    super.dispose();
  }
}

/// The one list the switcher is made of: every place this phone can be.
///
/// Shared by the popup and the Accounts page on purpose. They used to draw
/// near-identical rows from two different pieces of markup, which is how one
/// of them ended up 4px out and carrying a state the other did not.
class AccountSwitchList extends StatelessWidget {
  const AccountSwitchList({
    super.key,
    required this.onTap,
    this.busyKey,
    this.onSignOut,
  });

  /// The row that was tapped.
  final void Function(SwitchTarget) onTap;

  /// Which row is mid-exchange — one at a time, since a token swap and a
  /// door change both rewrite the same session.
  final String? busyKey;

  /// When given, each row carries its own sign-out. The page does; the popup
  /// keeps a single button for the login you are in, so a tap meant for the
  /// switch cannot sign somebody out by accident.
  final void Function(SwitchTarget)? onSignOut;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final app = AppState.I;
    return ListenableBuilder(
      listenable: app,
      builder: (context, _) {
        final rows = app.switchTargets;
        // Signing out is per LOGIN, not per row. A login holding two doors
        // is two rows, and a sign-out button on each would offer the same
        // act twice and read as though one door could be left while the
        // other stayed — so only the first row of each login carries it.
        final seen = <int>{};
        return SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
          child: Column(children: [
            for (final (i, t) in rows.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              _SwitchRow(
                target: t,
                busy: busyKey == t.key,
                locked: busyKey != null,
                onTap: () => onTap(t),
                onSignOut: onSignOut == null || !seen.add(t.accountIndex)
                    ? null
                    : () => onSignOut!(t),
              ),
            ],
          ]),
        );
      },
    );
  }
}

/// One row: who you would be, where, and what they call you there.
class _SwitchRow extends StatelessWidget {
  const _SwitchRow({
    required this.target,
    required this.busy,
    required this.locked,
    required this.onTap,
    this.onSignOut,
  });

  final SwitchTarget target;
  final bool busy, locked;
  final VoidCallback onTap;
  final VoidCallback? onSignOut;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final t = target;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: locked ? null : onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(children: [
          Avatar(t.initials, size: 40, hueShift: t.hueShift),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(
                  child: Text(t.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontSize: 14, fontWeight: FontWeight.w600)),
                ),
                const SizedBox(width: 7),
                Pill(t.kindLabel, tone: t.isStaff ? Tone.info : Tone.brand),
              ]),
              // The school, said plainly and never abbreviated away: it is
              // the fact that makes two otherwise identical rows different.
              if (t.school.trim().isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(t.school,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, color: c.muted)),
                ),
              // Dropped when it only repeats the name above it or the pill
              // beside it: "Administrator / Demo / Administrator" is three
              // lines saying two things.
              if (t.roles.trim().isNotEmpty &&
                  t.roles.trim().toLowerCase() != t.name.trim().toLowerCase() &&
                  t.roles.trim().toLowerCase() != t.kindLabel.trim().toLowerCase())
                Text(t.roles,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11, color: c.faint)),
              if (t.needsPassword)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text('Signed out on the server — tap to sign in again',
                      style: TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w600,
                          color: c.tone[Tone.warning])),
                ),
            ]),
          ),
          const SizedBox(width: 8),
          if (busy)
            SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
            )
          else ...[
            if (t.needsPassword)
              Icon(Icons.error_outline, size: 19, color: c.tone[Tone.warning])
            else if (t.unread > 0)
              Container(
                constraints: const BoxConstraints(minWidth: 20),
                height: 20,
                alignment: Alignment.center,
                padding: const EdgeInsets.symmetric(horizontal: 6),
                decoration: BoxDecoration(
                  color: const Color(0xFFD64545),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text('${t.unread}',
                    style: const TextStyle(
                        color: Colors.white,
                        fontSize: 10.5,
                        fontWeight: FontWeight.w700)),
              )
            else if (t.current)
              Icon(Icons.check_circle, size: 20, color: c.tone[Tone.success])
            else
              Icon(Icons.chevron_right, size: 18, color: c.faint),
            if (onSignOut != null) ...[
              const SizedBox(width: 10),
              GestureDetector(
                onTap: locked ? null : onSignOut,
                child: Container(
                  width: 32,
                  height: 32,
                  decoration: BoxDecoration(
                    color: c.card,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(
                        color: c.tone[Tone.destructive]!.withValues(alpha: 0.4)),
                  ),
                  child: Icon(Icons.logout,
                      size: 15, color: c.tone[Tone.destructive]),
                ),
              ),
            ],
          ],
        ]),
      ),
    );
  }
}

/// The popup behind the app bar's avatar, reachable from every page.
///
/// Two different acts live here and they are labelled as two, because
/// confusing them is how somebody ends up in the wrong school:
///
///  * **An account** is another LOGIN signed in on this phone. Stepping into
///    it needs no password — the vault holds its refresh token.
///  * **A door** is another school, or another role at the same school, that
///    the login you are already in holds (`doors.dart`).
Future<void> showAccountSheet(BuildContext context) {
  final nav = Navigator.of(context);
  return _showSRSheet(context, (sheet) => _AccountSheet(nav: nav));
}

class _AccountSheet extends StatefulWidget {
  const _AccountSheet({required this.nav});

  /// The page's navigator, captured before the sheet opened: every route
  /// change below happens AFTER the sheet has popped itself.
  final NavigatorState nav;

  @override
  State<_AccountSheet> createState() => _AccountSheetState();
}

class _AccountSheetState extends State<_AccountSheet> {
  final _app = AppState.I;

  /// Which row is mid-exchange. One at a time: a token swap and a door
  /// change both rewrite the same session.
  String? _busy;

  /// Pop the sheet if it is still up. After an `await` it may not be — the
  /// person can swipe it away while the token is being exchanged.
  void _close() {
    if (mounted) Navigator.of(context).pop();
  }

  void _say(String s) {
    final m = ScaffoldMessenger.maybeOf(widget.nav.context);
    m
      ?..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(s)));
  }

  Future<void> _go(SwitchTarget t) async {
    if (_busy != null) return;
    if (t.current) {
      _close();
      return;
    }
    if (t.needsPassword) {
      _close();
      widget.nav.pushNamed('/login');
      return;
    }
    setState(() => _busy = t.key);
    final err = await _app.goTo(t);
    // `mounted` guards the setState and NOTHING else: the session has
    // already changed, so a sheet swiped away mid-exchange must not take
    // the re-home down with it.
    if (mounted) setState(() => _busy = null);
    if (err == 'needs-password') {
      _close();
      widget.nav.pushNamed('/login');
      return;
    }
    if (err != null) {
      _say(err);
      return;
    }
    _close();
    // A row that names a DOOR lands where that door goes, not where the role
    // cache thinks this login belongs. `goTo` calls `enterDoor`, which clears
    // `roleKey` before re-reading the permissions — and when that read fails
    // (offline, a refused RPC: swallowed, `sessionOffline` set) `homeRoute`
    // falls back to the vault's row for the login, which is the shell of the
    // door just LEFT. A teacher-and-parent tapping her Parent row landed in
    // the staff shell with every screen reading empty. `Door.home` is the
    // same answer the web's `enterDoor` derives from `door.kind` alone.
    // A row with no door is a different LOGIN, and the vault's home for it is
    // then the only thing that knows where it goes.
    widget.nav.pushNamedAndRemoveUntil(t.door?.home ?? _app.homeRoute, (_) => false);
    _say('Now in ${t.name} · ${t.school}');
  }

  Future<void> _signOut() async {
    final name = _app.account.name;
    final next = await _app.signOutAccount();
    _close();
    widget.nav.pushNamedAndRemoveUntil(next, (_) => false);
    _say(next == '/login'
        ? '$name signed out'
        : '$name signed out · now in ${_app.account.name}');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        return _sheetFrame(
          context,
          title: 'Accounts',
          sub: _app.isShowroom
              ? 'The demo pair. Sign in to put a real account here.'
              : '${_app.savedAccounts.length} of ${AppState.maxAccounts} signed in'
                  '${_app.accountSlotsLeft == 0 ? ' — this phone is full' : ' · room for ${_app.accountSlotsLeft} more'}'
                  '. Switching needs no password.',
          children: [
            if (_app.sessionOffline)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Row(children: [
                  Icon(Icons.wifi_off, size: 15, color: c.tone[Tone.warning]),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text('Reconnecting. Nobody has been signed out.',
                        style: TextStyle(fontSize: 11.5, color: c.muted)),
                  ),
                ]),
              ),
            AccountSwitchList(busyKey: _busy, onTap: _go),
          ],
          footer: [
            const SizedBox(height: 14),
            Row(children: [
              Expanded(
                // Drawn spent when the phone is full rather than opening a
                // sign-in form that would take a password and then refuse it.
                child: BrandButton('Add account',
                    ghost: true,
                    icon: Icons.person_add_alt,
                    onTap: _app.canAddAccount || _app.isShowroom
                        ? () {
                            _close();
                            widget.nav.pushNamed('/login');
                          }
                        : null),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: BrandButton('Sign out',
                    ghost: true,
                    icon: Icons.logout,
                    onTap: _busy == null ? _signOut : null),
              ),
            ]),
            const SizedBox(height: 8),
            Text(
                _app.canAddAccount || _app.isShowroom
                    ? 'Sign out leaves this account only — every other one on '
                        'the phone stays signed in.'
                    : AppState.accountsFullMessage,
                style: TextStyle(fontSize: 11, height: 1.45, color: c.faint)),
          ],
        );
      },
    );
  }
}

/// One tappable row in either sheet: an avatar or a crest, a name with a
/// badge beside it, two lines under it, and whatever the row's state is on
/// the right — a spinner, a count, a tick or a chevron.
class _SheetRow extends StatelessWidget {
  const _SheetRow({
    required this.leading,
    required this.title,
    required this.sub,
    required this.onTap,
    this.titleTrailing,
    this.foot = '',
    this.selected = false,
    this.badge = 0,
  });

  final Widget leading;
  final String title, sub, foot;
  final Widget? titleTrailing;
  final bool selected;
  final int badge;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(children: [
          leading,
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(
                  child: Text(title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontSize: 14, fontWeight: FontWeight.w600)),
                ),
                if (titleTrailing != null) ...[
                  const SizedBox(width: 7),
                  titleTrailing!,
                ],
              ]),
              if (sub.trim().isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(sub,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 11.5, color: c.muted)),
                ),
              if (foot.trim().isNotEmpty)
                Text(foot,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 10.5, color: c.faint)),
            ]),
          ),
          const SizedBox(width: 8),
          if (badge > 0)
            Container(
              constraints: const BoxConstraints(minWidth: 20),
              height: 20,
              alignment: Alignment.center,
              padding: const EdgeInsets.symmetric(horizontal: 6),
              decoration: BoxDecoration(
                color: const Color(0xFFD64545),
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text('$badge',
                  style: const TextStyle(
                      color: Colors.white,
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700)),
            )
          else if (selected)
            Icon(Icons.check_circle, size: 20, color: c.tone[Tone.success])
          else
            Icon(Icons.chevron_right, size: 18, color: c.faint),
        ]),
      ),
    );
  }
}

/// The signed-in account, as a row inside a settings card.
///
/// The same facts the app bar's avatar stands for, written out: who this is,
/// what the school calls them, which school, and how many alerts are waiting
/// in the OTHER logins on this phone. Tapping it opens [showAccountSheet].
class AccountRow extends StatelessWidget {
  const AccountRow({super.key, this.onTap});
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final app = AppState.I;
    return ListenableBuilder(
      listenable: app,
      builder: (context, _) {
        final a = app.account;
        final roles = app.roleNames.join(' · ');
        // The pill already says "Parent". Repeating it under the name wastes
        // the one line that could have said WHICH children — which is what
        // the account's own subtitle holds.
        // A guardian's line says whose parent they are ("Father of Aarav")
        // rather than repeating the pill's "Parent".
        final relation = a.isStaff ? null : app.familyRelationLine;
        final sub = relation ??
            (roles.isEmpty || roles.toLowerCase() == a.role.toLowerCase()
                ? a.sub
                : roles);
        final others = app.accounts.length - 1;
        return _SheetRow(
          leading: Avatar(a.initials, size: 40, hueShift: a.hueShift),
          title: a.name,
          // "Father" rather than "Parent" once the relation is known; the
          // line underneath names the children.
          titleTrailing: Pill(
              relation == null ? a.role : _relationWord(relation, a.role),
              tone: a.isStaff ? Tone.info : Tone.brand),
          sub: sub,
          foot: others > 0
              ? '${a.school} · $others more on this phone'
              : a.school,
          badge: app.unreadElsewhere,
          onTap: onTap ?? () => showAccountSheet(context),
        );
      },
    );
  }
}

/// "Father" out of "Father of Aarav & Diya"; [fallback] when one login is
/// two things to different children ("Father of Aarav · Guardian of Myra").
String _relationWord(String line, String fallback) {
  if (line.contains(' · ')) return fallback;
  final i = line.indexOf(' of ');
  return i <= 0 ? fallback : line.substring(0, i);
}

/// The sibling picker behind the app bar's child band.
///
/// Every child this login has in the year being looked at, named with the
/// class and section they sit in — which is what tells two siblings apart on
/// a screen that is about to show one of them's marks.
Future<void> showChildPicker(BuildContext context) {
  final app = AppState.I;
  if (app.children.length < 2) return Future<void>.value();
  return _showSRSheet(context, (sheet) {
    final c = sheet.sr;
    return ListenableBuilder(
      listenable: app,
      builder: (context, _) => _sheetFrame(
        sheet,
        title: 'Your children',
        sub: 'Every page shows the one picked here.',
        children: [
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
            child: Column(children: [
              for (final (i, kid) in app.children.indexed) ...[
                if (i > 0) Container(height: 1, color: c.hairline),
                _SheetRow(
                  leading: Avatar(kid.initials, size: 40, hueShift: i + 1),
                  title: kid.name,
                  sub: kid.klass,
                  selected: i == app.childIndex.clamp(0, app.children.length - 1),
                  onTap: () {
                    app.pickChild(i);
                    Navigator.of(sheet).pop();
                  },
                ),
              ],
            ]),
          ),
        ],
        footer: [
          const SizedBox(height: 10),
          Text(
              'Fees, marks, attendance and the register all follow this '
              'choice — nothing on the phone mixes two children together.',
              style: TextStyle(fontSize: 11.5, height: 1.45, color: c.faint)),
        ],
      ),
    );
  });
}

// ═════════════════════ The student's record, on file ═════════════════════

/// One labelled value in a record panel. Prints an em dash when the school
/// holds nothing, rather than hiding the row: "we have no blood group for
/// your child" is information, and a row that silently vanishes is not.
class Fact extends StatelessWidget {
  const Fact(this.label, this.value, {super.key});
  final String label;
  final String? value;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final v = (value ?? '').trim();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(label.toUpperCase(),
          style: TextStyle(
              fontSize: 9.5,
              fontWeight: FontWeight.w600,
              letterSpacing: 0.7,
              color: c.faint)),
      const SizedBox(height: 2),
      Text(v.isEmpty ? '—' : v,
          style: TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w500,
              color: v.isEmpty ? c.faint : c.ink)),
    ]);
  }
}

/// A titled group of facts, two to a row.
class FactGroup extends StatelessWidget {
  const FactGroup({super.key, required this.title, required this.facts});
  final String title;
  final List<Fact> facts;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Text(title.toUpperCase(),
            style: TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.9,
                color: c.muted)),
        const SizedBox(width: 10),
        Expanded(child: Container(height: 1, color: c.hairline)),
      ]),
      const SizedBox(height: 10),
      SRCard(
        child: LayoutBuilder(builder: (context, box) {
          // Two columns on a phone, three once there is room — the same step
          // the web's fact grids take.
          final cols = box.maxWidth > 520 ? 3 : 2;
          final gap = 12.0;
          final w = (box.maxWidth - gap * (cols - 1)) / cols;
          return Wrap(
            spacing: gap,
            runSpacing: 14,
            children: [for (final f in facts) SizedBox(width: w, child: f)],
          );
        }),
      ),
    ]);
  }
}

/// Everything the school holds on one student, from the `students` row.
///
/// Shared by the parent's profile and the staff student record on purpose:
/// they are the same facts, and keeping one widget means a field added for
/// the office cannot quietly go missing for the family.
class StudentRecord extends StatefulWidget {
  const StudentRecord({
    super.key,
    required this.studentId,
    this.showContact = true,
    this.showFamily = true,
  });

  final String? studentId;

  /// Addresses and parent telephone numbers. Staff who may read the directory
  /// see them; it is the family's own data, so the family does too.
  final bool showContact;

  /// The Father / Mother / Guardian facts. The parent portal draws them in
  /// its own Guardians card — with the call and chat buttons, and with this
  /// login marked — so printing them here as well said the same three names
  /// twice on one screen.
  final bool showFamily;

  @override
  State<StudentRecord> createState() => _StudentRecordState();
}

class _StudentRecordState extends State<StudentRecord> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback(
        (_) => AppState.I.loadStudentRecord(widget.studentId));
  }

  @override
  void didUpdateWidget(StudentRecord old) {
    super.didUpdateWidget(old);
    if (old.studentId != widget.studentId) {
      AppState.I.loadStudentRecord(widget.studentId);
    }
  }

  /// `details` is a JSONB bag the importer fills; the address lives there.
  String? _detail(Map<String, dynamic> r, String key) {
    final d = r['details'];
    if (d is Map && d[key] != null) return d[key].toString();
    return null;
  }

  String _date(Object? v) {
    if (v == null) return '';
    final t = DateTime.tryParse(v.toString());
    if (t == null) return v.toString();
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return '${t.day} ${months[t.month - 1]} ${t.year}';
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: AppState.I,
      builder: (context, _) {
        final app = AppState.I;
        final c = context.sr;
        final r = app.studentRecord(widget.studentId);

        if (r == null) {
          if (app.isLoadingStudent(widget.studentId)) {
            return SRCard(
              child: Row(children: [
                SizedBox(
                    width: 15, height: 15,
                    child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid)),
                const SizedBox(width: 11),
                Text('Reading the record…',
                    style: TextStyle(fontSize: 13, color: c.muted)),
              ]),
            );
          }
          return SRCard(
            child: Text(
                app.studentRecordError ??
                    'The school holds no record for this student yet.',
                style: TextStyle(fontSize: 13, color: c.muted)),
          );
        }

        String? f(String k) => r[k]?.toString();

        final name = '${f('first_name') ?? ''} ${f('last_name') ?? ''}'.trim();
        final klass = [f('class_name'), f('section')]
            .where((e) => (e ?? '').isNotEmpty).join(' · ');
        final address = [
          _detail(r, 'current_address'),
          _detail(r, 'city'),
          _detail(r, 'pincode'),
        ].where((e) => (e ?? '').trim().isNotEmpty).join(', ');

        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          SRCard(
            child: Row(children: [
              Avatar(AppState.initialsOf(name.isEmpty ? '?' : name), size: 46),
              const SizedBox(width: 13),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name.isEmpty ? 'Student' : name,
                      maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
                  Text(klass.isEmpty ? '—' : klass,
                      style: TextStyle(fontSize: 12.5, color: c.muted)),
                ]),
              ),
              if ((f('status') ?? '').isNotEmpty)
                Pill(f('status')!, tone: f('status') == 'active' ? Tone.success : Tone.neutral),
            ]),
          ),
          const SizedBox(height: 16),
          FactGroup(title: 'At school', facts: [
            Fact('Admission no.', f('admission_no')),
            Fact('Roll no.', f('roll_no')),
            Fact('Class', f('class_name')),
            Fact('Section', f('section')),
            Fact('Admitted', _date(r['date_of_admission'])),
            Fact('Promoted', r['promoted'] == true ? 'Yes' : 'No'),
          ]),
          const SizedBox(height: 16),
          FactGroup(title: 'The child', facts: [
            Fact('Date of birth', _date(r['dob'])),
            Fact('Gender', f('gender')),
            Fact('Blood group', f('blood_group')),
            Fact('Religion', f('religion')),
            Fact('Mother tongue', _detail(r, 'mother_tongue')),
            Fact('Nationality', _detail(r, 'nationality')),
          ]),
          if (widget.showFamily) ...[
            const SizedBox(height: 16),
            FactGroup(title: 'Family', facts: [
              Fact('Father', f('father_name')),
              Fact('Mother', f('mother_name')),
              Fact('Guardian', f('guardian_name')),
              if (widget.showContact) Fact('Guardian phone', f('guardian_phone')),
              if (widget.showContact) Fact('Phone', f('phone')),
              if (widget.showContact) Fact('Email', f('email')),
            ]),
          ],
          if (widget.showContact && address.isNotEmpty) ...[
            const SizedBox(height: 16),
            FactGroup(title: 'Where they live', facts: [
              Fact('Address', address),
            ]),
          ],
          const SizedBox(height: 12),
          Text(
              'This is what the school holds on file. Tell the office if '
              'anything here is wrong.',
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
        ]);
      },
    );
  }
}

/// Everything the school holds on one member of staff, from the `staff` row.
///
/// The staff twin of [StudentRecord], and read the same way: a plain select
/// that RLS scopes to the reader's school, so one widget serves the record
/// wherever it is opened from and a field added for the office cannot quietly
/// go missing from the phone.
///
/// Three things it does that the student record does not:
///
///  * **Payroll & bank sits behind the `payroll` grant**, not the `staff` one.
///    A class teacher who may open the directory to ring a colleague has no
///    business reading their salary or account number, and RLS cannot draw
///    that line — the whole row comes back under a single `staff` select, so
///    the screen is where those columns are withheld.
///  * **Aadhaar is left out for everybody.** It is on the web form because
///    somebody has to type it in once; there is no reason to put a national
///    identity number on a phone screen read in a staff room.
///  * **An empty group is not printed.** `staff.details` is the JSONB bag the
///    web form fills, and on a record that was seeded or bulk-imported it
///    holds nothing at all — five of the six groups here would be a heading
///    over a ruled row of em-dashes, which reads as a screen that failed to
///    load rather than as fields nobody has filled in. The facts a colleague
///    came for stay put whether or not they have an answer; the rest appear
///    only when there is something to show.
class StaffRecord extends StatefulWidget {
  const StaffRecord({super.key, required this.staffId});

  final String? staffId;

  @override
  State<StaffRecord> createState() => _StaffRecordState();
}

class _StaffRecordState extends State<StaffRecord> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance
        .addPostFrameCallback((_) => AppState.I.loadStaffRecord(widget.staffId));
  }

  @override
  void didUpdateWidget(StaffRecord old) {
    super.didUpdateWidget(old);
    if (old.staffId != widget.staffId) {
      AppState.I.loadStaffRecord(widget.staffId);
    }
  }

  /// `details` is the JSONB bag the staff form fills; everything outside the
  /// handful of real columns lives there.
  String? _detail(Map<String, dynamic> r, String key) {
    final d = r['details'];
    if (d is Map && d[key] != null) return d[key].toString();
    return null;
  }

  String _date(Object? v) {
    if (v == null) return '';
    final t = DateTime.tryParse(v.toString());
    if (t == null) return v.toString();
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return '${t.day} ${months[t.month - 1]} ${t.year}';
  }

  /// The pairs that have an answer, as facts.
  List<Fact> _kept(List<(String, String?)> pairs) => [
        for (final (label, value) in pairs)
          if ((value ?? '').trim().isNotEmpty) Fact(label, value),
      ];

  /// A group that prints only if something in it is filled in.
  List<Widget> _optional(String title, List<(String, String?)> pairs) {
    final facts = _kept(pairs);
    if (facts.isEmpty) return const [];
    return [const SizedBox(height: 16), FactGroup(title: title, facts: facts)];
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: AppState.I,
      builder: (context, _) {
        final app = AppState.I;
        final c = context.sr;
        final r = app.staffRecord(widget.staffId);

        if (r == null) {
          if (app.isLoadingStaff(widget.staffId)) {
            return SRCard(
              child: Row(children: [
                SizedBox(
                    width: 15,
                    height: 15,
                    child: CircularProgressIndicator(
                        strokeWidth: 2, color: c.brandSolid)),
                const SizedBox(width: 11),
                Text('Reading the record…',
                    style: TextStyle(fontSize: 13, color: c.muted)),
              ]),
            );
          }
          return SRCard(
            child: Text(
                app.staffRecordError ??
                    'The school holds no record for this employee.',
                style: TextStyle(fontSize: 13, color: c.muted)),
          );
        }

        String? f(String k) => r[k]?.toString();

        final name = '${f('first_name') ?? ''} ${f('last_name') ?? ''}'.trim();
        final post = [f('designation'), f('department')]
            .where((e) => (e ?? '').trim().isNotEmpty)
            .join(' · ');
        final active = f('status') != 'inactive';
        final address = [
          _detail(r, 'current_address'),
          _detail(r, 'city'),
          _detail(r, 'state'),
          _detail(r, 'pincode'),
        ].where((e) => (e ?? '').trim().isNotEmpty).join(', ');
        final experience = _detail(r, 'previous_experience_years');

        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          SRCard(
            child: Row(children: [
              Avatar(AppState.initialsOf(name.isEmpty ? '?' : name), size: 46),
              const SizedBox(width: 13),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name.isEmpty ? 'Employee' : name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
                  Text(post.isEmpty ? '—' : post,
                      style: TextStyle(fontSize: 12.5, color: c.muted)),
                ]),
              ),
              Pill(active ? 'Active' : 'Relieved',
                  tone: active ? Tone.success : Tone.neutral),
            ]),
          ),
          const SizedBox(height: 16),
          // The four always printed: an employee with no number, no department
          // or no designation is a record something downstream cannot use —
          // leave approval walks the department, a letter prints the
          // designation, a payslip quotes the number — so the gap is the point
          // and the dash is the answer.
          FactGroup(title: 'At work', facts: [
            Fact('Employee no.', f('employee_no')),
            Fact('Department', f('department')),
            Fact('Designation', f('designation')),
            Fact('Joined', _date(r['date_of_joining'])),
            // Not a login screen: it answers whether this person can sign in
            // at all, which is what a colleague whose message bounced wants.
            Fact('ERP login',
                r['login_enabled'] == true
                    ? ((f('username') ?? '').isNotEmpty ? f('username') : 'Enabled')
                    : 'No login'),
            ..._kept([
              ('Reports to', f('reporting_head_name')),
              ('Employment', _detail(r, 'employment_type')),
              ('Shift', _detail(r, 'work_shift')),
              ('Contract ends', _date(_detail(r, 'contract_end_date'))),
            ]),
          ]),
          const SizedBox(height: 16),
          // Phone and email stay whether or not they are filled in: this group
          // is the reason most people open the record at all, and "we have no
          // number for her" is the answer it has to be able to give.
          FactGroup(title: 'Reaching them', facts: [
            Fact('Phone', f('phone')),
            Fact('Email', f('email')),
            ..._kept([
              ('Alternate phone', _detail(r, 'alternate_phone')),
              ('Personal email', _detail(r, 'personal_email')),
              ('Emergency contact', _detail(r, 'emergency_contact_name')),
              ('Emergency phone', _detail(r, 'emergency_contact_phone')),
            ]),
          ]),
          ..._optional('The person', [
            ('Date of birth', _date(r['dob'])),
            ('Gender', f('gender')),
            ('Blood group', _detail(r, 'blood_group')),
            ('Marital status', _detail(r, 'marital_status')),
            ('Spouse', _detail(r, 'spouse_name')),
            ('Father', _detail(r, 'father_name')),
            ('Mother', _detail(r, 'mother_name')),
            ('Nationality', _detail(r, 'nationality')),
            ('Religion', _detail(r, 'religion')),
            ('Category', _detail(r, 'category')),
          ]),
          ..._optional('Qualifications', [
            ('Highest qualification', _detail(r, 'highest_qualification')),
            ('Specialisation', _detail(r, 'specialisation')),
            ('University / board', _detail(r, 'university')),
            ('Year of passing', _detail(r, 'year_of_passing')),
            ('Prior experience',
                (experience == null || experience.isEmpty) ? null : '$experience years'),
            ('Certifications', _detail(r, 'certifications')),
          ]),
          ..._optional('Where they live', [
            ('Current address', address),
            ('Permanent address', _detail(r, 'permanent_address')),
          ]),
          if (app.can('payroll'))
            ..._optional('Payroll & bank', [
              ('Basic salary', _detail(r, 'basic_salary')),
              ('PAN', _detail(r, 'pan_number')),
              ('PF number', _detail(r, 'pf_number')),
              ('ESI number', _detail(r, 'esi_number')),
              ('Bank', _detail(r, 'bank_name')),
              ('Account number', _detail(r, 'bank_account_number')),
              ('IFSC', _detail(r, 'bank_ifsc')),
            ]),
          if (!active)
            ..._optional('Leaving', [
              ('Last day', _date(_detail(r, 'date_of_leaving'))),
              ('Reason', _detail(r, 'reason_for_leaving')),
            ]),
          const SizedBox(height: 12),
          Text(
              'This is the office\'s copy of the record. A correction is a '
              'request to HR, not an edit here.',
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
        ]);
      },
    );
  }
}

/// The banner a ChildData-driven parent screen puts above its own content
/// while the child's record is being read, or when reading it failed.
///
/// ── Why this exists ──────────────────────────────────────────────────────
/// `AppState.d` used to return a fixture always, so there was no such thing as
/// "not read yet" — a screen always had something to draw, and what it drew
/// was somebody else's child. Now it returns the real record, and an empty one
/// until the read lands. Without this, those two seconds look exactly like a
/// school that holds no marks, no attendance and no library loans, and a
/// failed read looks the same again but for ever.
///
/// Returns an empty list when there is nothing to say, so a screen can splice
/// it into its `children:` unconditionally:
///
///     children: [ ...recordGate(context), ...the screen ]
List<Widget> recordGate(BuildContext context) {
  final app = AppState.I;
  if (app.isShowroom) return const [];

  final c = context.sr;
  final id = app.child.id ?? '';
  final failure = app.childRecordError[id];

  if (failure != null) {
    return [
      SRCard(
        accent: c.tone[Tone.destructive],
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(Icons.cloud_off, size: 17, color: c.tone[Tone.destructive]),
            const SizedBox(width: 8),
            const Expanded(
              child: Text('Your child’s record could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            ),
          ]),
          const SizedBox(height: 6),
          Text(failure,
              style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
          const SizedBox(height: 12),
          BrandButton('Try again',
              ghost: true,
              icon: Icons.refresh,
              onTap: () => app.loadChildRecord(force: true)),
        ]),
      ),
      const SizedBox(height: 12),
    ];
  }

  if (!app.childRecordLoaded || app.childRecordLoading) {
    return [
      SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
        child: Row(children: [
          SizedBox(
            width: 17,
            height: 17,
            child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text('Reading ${app.child.first}’s record from the school…',
                style: TextStyle(fontSize: 13, color: c.muted)),
          ),
        ]),
      ),
      const SizedBox(height: 12),
    ];
  }

  return const [];
}
