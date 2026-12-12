import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/staff_screens.dart';
import 'package:schoolradar_mobile/theme.dart';
import 'package:schoolradar_mobile/widgets.dart';

/// The staff home's figures strip: three tiles that line up whatever is
/// written in them, on a narrow phone and under a large system font.
void main() {
  Widget strip({required VoidCallback onApprovals}) => StaffStatStrip(stats: [
        StaffStat(
          label: 'Register today',
          value: 'Unmarked',
          sub: '240 of 480, whole school',
          tone: Tone.warning,
          onTap: () {},
        ),
        StaffStat(
          label: 'Approvals',
          value: '5 waiting',
          sub: 'leave, staff and students',
          tone: Tone.destructive,
          onTap: onApprovals,
        ),
        StaffStat(
          label: 'Collected',
          // Longer than any one tile is wide at this size: it must shrink,
          // not wrap or overflow.
          value: '₹1,24,86,250',
          sub: '1,204 receipts today',
          tone: Tone.brand,
          onTap: () {},
        ),
      ]);

  for (final width in [320.0, 360.0, 412.0]) {
    for (final scale in [1.0, 1.3]) {
      testWidgets('fits a ${width.toInt()}-wide phone at text scale $scale',
          (tester) async {
        tester.view.devicePixelRatio = 1;
        tester.view.physicalSize = Size(width, 800);
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);

        var opened = false;
        await tester.pumpWidget(MaterialApp(
          theme: srTheme(Brightness.light),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
          home: SRScaffold(
            bar: false,
            children: [strip(onApprovals: () => opened = true)],
          ),
        ));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);

        // One height for the row, so the figures line up across it.
        final heights = tester
            .widgetList<StaffStat>(find.byType(StaffStat))
            .map((w) => tester.getSize(find.byWidget(w)).height)
            .toSet();
        expect(heights, hasLength(1));

        await tester.tap(find.text('5 waiting'));
        expect(opened, isTrue);
      });
    }
  }
}
