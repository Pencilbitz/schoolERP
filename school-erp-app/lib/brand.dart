import 'package:flutter/material.dart';

import 'theme.dart';

/// The product's name and mark, set once for the whole app.
///
/// ⚠️ MIRRORED BY HAND from the website. Dart cannot import it, so this file is
/// the one place the app repeats it:
///
/// - the name is the web sign-in page's "School ERP"
///   (`school-erp/src/app/(signin)/login/page.tsx`), the second word in the
///   accent, and [kBrandSlogan] is that page's line under it;
/// - the mark is `school-erp/public/brand/school-demo-logo.png`, copied byte for
///   byte to `assets/brand/logo.png`. Replace both files together, and rerun
///   `scripts/generate-launcher-icons.mjs` for the launcher icons;
/// - [kSignInNavy] and [kSignInSky] are that page's two colours
///   (`signin.module.css`, `--navy` and `--gold`).
///
/// The launcher label and the store listing say "VisionBitz" (was "SchoolDemo"
/// until 2026-12-16): those are set in `AndroidManifest.xml`, `Info.plist` and
/// the store consoles, whose drafts are under `store/`.
const String kBrandName = 'School ERP';
const String _brandLead = 'School';
const String _brandAccent = 'ERP';

const String kBrandLogoAsset = 'assets/brand/logo.png';

/// The line under the name on the splash: the website sign-in page's own,
/// under "Welcome to School ERP" (`page.tsx`, `.lead`). The Play Store banner
/// (`store/tools/graphics.py`) carries it too; change the two together.
///
/// Not the website's `BRAND_TAGLINE` ("Smarter Schools. One Intelligent
/// Ecosystem.", `src/lib/brand.ts`), which the app carried until 2026-12-16:
/// the app now introduces itself the way the sign-in page does, by the same
/// name and the same line.
const String kBrandSlogan = 'A smarter way to manage your school activities.';

/// The company behind the product, named in the "Powered by" line on the
/// splash, the sign-in and school-chooser screens and the fee receipt, and
/// under the support chat's title. VisionBitz since 2026-12-16; it was
/// EduOrbiq. The app id followed on the same day (`com.visionbitz.schoolerp`,
/// was `com.eduorbiq.schoolradar_mobile`). The signing key and the support
/// email keep the old name.
const String kCompanyName = 'VisionBitz';
const String kPoweredBy = 'POWERED BY VISIONBITZ';

const Color kSignInNavy = Color(0xFF0C3558);
const Color kSignInSky = Color(0xFF40A2E3);

/// The book-and-graduates mark. Transparent, so it sits on whatever is behind
/// it; on navy the web shows it bare, and so does this.
class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.size = 40});
  final double size;

  @override
  Widget build(BuildContext context) => Image.asset(
        kBrandLogoAsset,
        width: size,
        height: size,
        fit: BoxFit.contain,
        filterQuality: FilterQuality.medium,
        // Decorative: every caller sets the name beside it.
        excludeFromSemantics: true,
      );
}

/// "School ERP", the second word in the accent, as the website sets it.
///
/// [color] is the first word's colour (the text colour when null); [accent]
/// is the second's (the brand ink when null).
class BrandName extends StatelessWidget {
  const BrandName({
    super.key,
    this.size = 20,
    this.color,
    this.accent,
    this.weight = FontWeight.w700,
  });

  final double size;
  final Color? color, accent;
  final FontWeight weight;

  @override
  Widget build(BuildContext context) {
    return Text.rich(
      TextSpan(children: [
        const TextSpan(text: '$_brandLead '),
        TextSpan(
            text: _brandAccent,
            style: TextStyle(color: accent ?? context.sr.brandInk)),
      ]),
      maxLines: 1,
      semanticsLabel: kBrandName,
      style: TextStyle(
        fontSize: size,
        fontWeight: weight,
        letterSpacing: -0.02 * size,
        height: 1.1,
        color: color,
      ),
    );
  }
}

/// The website's signed-out ground: navy, lit a little left of centre, with
/// two waves along the bottom (`signin.module.css` `.root` and `.wave`).
///
/// It is navy in both themes, as the web's is.
class SignedOutGround extends StatelessWidget {
  const SignedOutGround({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: const BoxDecoration(
        // linear-gradient(160deg, #115087 0%, navy 50%, #06233d 100%)
        gradient: LinearGradient(
          begin: Alignment(-0.34, -0.94),
          end: Alignment(0.34, 0.94),
          colors: [Color(0xFF115087), kSignInNavy, Color(0xFF06233D)],
          stops: [0, 0.5, 1],
        ),
      ),
      child: Stack(children: [
        // radial-gradient(60% 55% at 38% 62%, rgb(64 162 227 / .12), transparent 70%)
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: RadialGradient(
                center: const Alignment(-0.24, 0.24),
                radius: 0.8,
                colors: [
                  kSignInSky.withValues(alpha: 0.12),
                  kSignInSky.withValues(alpha: 0),
                ],
                stops: const [0, 0.7],
              ),
            ),
          ),
        ),
        const Positioned(
          left: 0,
          right: 0,
          bottom: 0,
          height: 203, // 290 mock-up px at the phone scale of 0.7
          child: RepaintBoundary(child: CustomPaint(painter: _WavePainter())),
        ),
        Positioned.fill(child: child),
      ]),
    );
  }
}

/// The two waves, drawn from the web's SVG path (viewBox 1821 x 290,
/// stretched to fit, 110% wide and centred).
class _WavePainter extends CustomPainter {
  const _WavePainter();

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width * 1.1;
    final left = -size.width * 0.05;
    double x(double v) => left + v * w / 1821;
    double y(double v) => v * size.height / 290;

    Path crest(double y0, List<double> c1, List<double> c2, double y1) => Path()
      ..moveTo(x(0), y(y0))
      ..cubicTo(x(c1[0]), y(c1[1]), x(c1[2]), y(c1[3]), x(910), y(c1[4]))
      ..cubicTo(x(c2[0]), y(c2[1]), x(c2[2]), y(c2[3]), x(1821), y(y1));

    // M0 90 C300 10 610 10 910 90 S1520 170 1821 90
    final back = crest(90, [300, 10, 610, 10, 90], [1210, 170, 1520, 170], 90);
    // M0 180 C300 260 610 240 910 170 S1520 100 1821 180
    final front = crest(180, [300, 260, 610, 240, 170], [1210, 100, 1520, 100], 180);

    Path filled(Path top) => Path.from(top)
      ..lineTo(x(1821), size.height)
      ..lineTo(x(0), size.height)
      ..close();

    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1
      ..color = kSignInSky;
    canvas.drawPath(filled(back), Paint()..color = const Color(0xFF0F4572));
    canvas.drawPath(back, stroke);
    canvas.drawPath(filled(front), Paint()..color = const Color(0xFF0A3050));
    canvas.drawPath(front, stroke);
  }

  @override
  bool shouldRepaint(_WavePainter oldDelegate) => false;
}
