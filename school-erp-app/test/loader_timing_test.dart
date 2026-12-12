import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// A loader may not be called from `initState` directly.
///
/// ── Why this is a guard and not a widget test ────────────────────────────────
/// Because the failure is invisible to a widget test. Every `AppState` loader
/// opens with `if (client == null || session == null) return;` and only reaches
/// its `notifyListeners()` after that — so with no session it returns on the
/// first line and nothing happens. A test has no session. The showroom has no
/// session. The crash belongs exclusively to a signed-in reader on a real
/// phone, which is the one configuration neither CI nor the demo tour covers.
///
/// What goes wrong there: a loader is `async`, but everything above its first
/// `await` runs SYNCHRONOUSLY on the calling stack. `notifyListeners()` sits
/// above that line. Called straight from `initState` it therefore fires while
/// the tree is still building, marking every mounted `ListenableBuilder` on
/// `AppState` dirty mid-build — the dock, the shell, the launcher underneath.
/// Flutter answers that with "setState() or markNeedsBuild() called during
/// build" and paints the red screen.
///
/// `StaffMyLeaveScreen` was the only screen in the app that did it, against 29
/// that use the post-frame callback — including `StaffMyAttendanceScreen`, the
/// same shape two screens up. Fixed 2026-11-23; this stops it coming back, in
/// any screen rather than only that one.
void main() {
  test('no screen calls an AppState loader during build', () {
    final lib = Directory('lib');
    expect(lib.existsSync(), isTrue,
        reason: 'run this from the `mobile` package root');

    // A loader call sitting on its own in an initState body. The post-frame
    // form puts `addPostFrameCallback` on the same line or the line above, and
    // both are accepted — what is rejected is the bare call.
    final loaderCall = RegExp(r'_app\.(load|refresh)[A-Za-z]*\s*\(');
    final offenders = <String>[];

    for (final file in lib.listSync().whereType<File>()) {
      if (!file.path.endsWith('.dart')) continue;
      final lines = file.readAsLinesSync();

      for (var i = 0; i < lines.length; i++) {
        if (!lines[i].contains('void initState()')) continue;

        // The body, to its closing brace — initState is short enough that a
        // brace count is honest and a fixed window would not be.
        //
        // `postFrame` holds the depth at which each open `addPostFrameCallback`
        // began, so a call is accepted while any of them is still open. A
        // fixed look-back got this wrong: in `StaffSettingsScreen` two loaders
        // and a comment sit inside one callback, and the second loader is four
        // lines below the `addPostFrameCallback` that already covers it.
        // Two counters, because the two callback forms are delimited
        // differently. `addPostFrameCallback((_) { … })` is a brace block, but
        // `addPostFrameCallback(\n  (_) => f());` is closed by a PAREN and
        // never opens a brace at all — a brace-only count walks straight past
        // it and reports the wrapped call as bare.
        var braces = 0; // the initState body's own extent
        var span = 0; // braces AND parens, for the callback's extent
        var started = false;
        final postFrame = <int>[];

        for (var j = i; j < lines.length && j < i + 60; j++) {
          final line = lines[j];

          // A single-expression callback opens and closes on one line and
          // still covers a call sitting on it.
          final covered = postFrame.isNotEmpty || line.contains('addPostFrameCallback');

          if (j > i && loaderCall.hasMatch(line) && !covered) {
            offenders.add('${file.path}:${j + 1}: ${line.trim()}');
          }

          if (line.contains('addPostFrameCallback')) postFrame.add(span);

          final openBrace = '{'.allMatches(line).length;
          final closeBrace = '}'.allMatches(line).length;
          span += openBrace + '('.allMatches(line).length;
          span -= closeBrace + ')'.allMatches(line).length;

          braces += openBrace;
          if (braces > 0) started = true;
          braces -= closeBrace;

          // Drop any callback whose extent the count has now left.
          while (postFrame.isNotEmpty && span <= postFrame.last) {
            postFrame.removeLast();
          }

          if (started && braces <= 0) break;
        }
      }
    }

    expect(offenders, isEmpty,
        reason: 'wrap these in WidgetsBinding.instance.addPostFrameCallback — '
            'a loader notifies its listeners before its first await, so calling '
            'it from initState rebuilds the tree during build:\n'
            '${offenders.join('\n')}');
  });
}
