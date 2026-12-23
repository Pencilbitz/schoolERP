import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schooldemo_mobile/parent_comms.dart';
import 'package:schooldemo_mobile/parent_screens.dart';
import 'package:schooldemo_mobile/theme.dart';
import 'package:schooldemo_mobile/web_parity.dart';

/// The portal's Notices and Messages have been three shapes: two launcher
/// tiles, then one screen with a switcher, then two tiles again.
///
/// The switcher was built on a real observation — a parent should not have to
/// know which pile a fee reminder landed in — and answered it the wrong way
/// round. It did not remove the question; it asked it on every visit, in a
/// strip two words wide, and left the answer as app state the reader had to
/// carry. The two piles really are different things: a page the school put up,
/// and post aimed at this family down a wire that may not have arrived.
///
/// What these guard is that the split is two SCREENS and stayed legible —
/// each one named by its own header, each naming the other, and neither
/// introducing itself twice.
void main() {
  Widget host(Widget child) => MaterialApp(
        theme: srTheme(Brightness.light),
        home: child,
      );

  setUp(() => noticeUnread.value = {1, 2});

  testWidgets('the board is its own screen, named once', (tester) async {
    await tester.pumpWidget(host(const ParentNoticesScreen()));
    await tester.pump(const Duration(milliseconds: 400));

    // The page header carries the name. The pane below it used to repeat the
    // same two sentences; "Notice board" appearing twice was the symptom.
    expect(find.text('Notice board'), findsOneWidget);
    expect(find.text('What the school has put up'), findsOneWidget);

    // And the board's own control survives the head it used to hang off.
    // App-only: the web marks the board read as it is viewed.
    expect(find.text('Mark all read'),
        appOnlyExtras ? findsOneWidget : findsNothing);

    // Messages is not on this screen — it is the other door.
    expect(find.text('Sent to you'), findsNothing);
  });

  testWidgets('Messages is its own screen, and says what it holds',
      (tester) async {
    await tester.pumpWidget(host(const ParentMessagesScreen()));
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('Messages'), findsWidgets);
    // The hub is app-only; the web opens on the list itself.
    expect(
        find.text(appOnlyExtras
            ? 'What the school sent you'
            : 'Every email and app notification the school sent you'),
        findsOneWidget);
    // The board's figures and its control belong to the other screen.
    expect(find.text('Mark all read'), findsNothing);
  });

  testWidgets('each screen names the other, so neither is a dead end',
      (tester) async {
    await tester.pumpWidget(host(const ParentNoticesScreen()));
    await tester.pump(const Duration(milliseconds: 400));
    // The cross-link. Its subtitle is the other half's count, which is also
    // what makes the link worth drawing rather than a bare word.
    expect(find.textContaining('sent to you'), findsWidgets);

    await tester.pumpWidget(host(const ParentMessagesScreen()));
    await tester.pump(const Duration(milliseconds: 400));
    // The board is the last tile on the hub, below the fold of a test screen.
    await tester.drag(find.byType(ListView).last, const Offset(0, -1400));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Notice board'), findsOneWidget);
  }, skip: !appOnlyExtras);

  testWidgets('Messages opens on a list of every folder', (tester) async {
    await tester.pumpWidget(host(const ParentMessagesScreen()));
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('RECEIVED'), findsOneWidget);
    expect(find.text('Inbox'), findsOneWidget);
    expect(find.text('From the school'), findsOneWidget);
    expect(find.text('Alerts'), findsOneWidget);
  }, skip: !appOnlyExtras);

  testWidgets('a hub tile opens its folder, with the channel tabs',
      (tester) async {
    await tester.pumpWidget(host(const ParentMessagesScreen()));
    await tester.pump(const Duration(milliseconds: 400));

    await tester.tap(find.text('Inbox'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('Everything, on every channel'), findsWidgets);
    expect(find.text('Everything'), findsOneWidget);
    expect(find.text('Notification'), findsWidgets);
    expect(find.text('Email'), findsWidgets);
    // SMS and WhatsApp were withdrawn on 2026-12-18 and have no tab.
    expect(find.text('SMS'), findsNothing);
    expect(find.text('WhatsApp'), findsNothing);
  }, skip: !appOnlyExtras);

  // The web's Messages page is the list, with its channel tabs, at once.
  testWidgets('Messages opens straight on the list, with the channel tabs',
      (tester) async {
    await tester.pumpWidget(host(const ParentMessagesScreen()));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pump(const Duration(milliseconds: 400));

    // No hub of folders in front of it.
    expect(find.text('From the school'), findsNothing);
    expect(find.text('Notification'), findsWidgets);
    expect(find.text('Email'), findsWidgets);
    expect(find.text('SMS'), findsNothing);
    expect(find.text('WhatsApp'), findsNothing);
  }, skip: appOnlyExtras);

  testWidgets('a link written before the split still lands on the board',
      (tester) async {
    // `/communication` was the merged screen's route and is still named by
    // older notification payloads. The board is what a parent means by "the
    // school said", so that is where it goes.
    await tester.pumpWidget(host(const ParentCommsScreen()));
    await tester.pump(const Duration(milliseconds: 400));

    expect(find.text('What the school has put up'), findsOneWidget);
  });

  testWidgets('the board carries its own control, and it moves the badge',
      (tester) async {
    await tester.pumpWidget(host(const ParentNoticesScreen()));
    await tester.pump(const Duration(milliseconds: 400));

    expect(noticeUnread.value.length, 2);
    await tester.tap(find.text('Mark all read'));
    await tester.pump(const Duration(milliseconds: 400));

    // The count lives outside the pane on purpose: the other screen's link and
    // the home launcher both print it, and a set mutated in place would tell
    // neither.
    expect(noticeUnread.value, isEmpty);
  }, skip: !appOnlyExtras);

  testWidgets('nothing is left to mark once everything is read',
      (tester) async {
    noticeUnread.value = <int>{};
    await tester.pumpWidget(host(const ParentNoticesScreen()));
    await tester.pump(const Duration(milliseconds: 400));

    // A button that does nothing is worse than no button. It used to be drawn
    // greyed out by `PaneHead`; standing alone it is simply absent.
    expect(find.text('Mark all read'), findsNothing);
  });

  // The half-granted case is a grant decision, not a layout: it is tested as
  // one in permissions_test.dart, where the rule can be asked without a
  // signed-in session. A test harness has neither a session nor a saved
  // account, which is the showroom — and the showroom waves every tile
  // through by design, so a widget test cannot see a grant refused.
}
