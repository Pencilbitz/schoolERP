import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

/// Runs before every test file (Flutter picks this file up by name).
///
/// Outfit is bundled in `assets/google_fonts/`, so `google_fonts` now loads
/// it from the asset bundle instead of failing a download in the test
/// sandbox. Loaded lazily, the font finished arriving after a test had torn
/// its tree down, and the "system fonts changed" frame it scheduled tripped
/// the "animation still running after the widget tree was disposed" check.
/// Loading every bundled weight once, up front, means no test ever sees it
/// arrive.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  TestWidgetsFlutterBinding.ensureInitialized();
  await GoogleFonts.pendingFonts([
    for (final w in const [
      FontWeight.w400,
      FontWeight.w500,
      FontWeight.w600,
      FontWeight.w700,
      FontWeight.w800,
    ])
      GoogleFonts.outfit(fontWeight: w),
  ]);
  await testMain();
}
