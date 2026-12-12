import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/theme.dart';
import 'package:schoolradar_mobile/widgets.dart';

void main() {
  testWidgets('Launcher keeps its previous four-column phone layout', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(390, 800);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    var opened = false;
    await tester.pumpWidget(
      MaterialApp(
        theme: srTheme(Brightness.light),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(1)),
          child: child!,
        ),
        home: SRScaffold(
          bar: false,
          children: [
            ResponsiveGrid(
              children: [
                ModuleTile(
                  label: 'Attendance',
                  glyph: 'attendance',
                  onTap: () => opened = true,
                ),
                ModuleTile(
                  label: 'Documents',
                  glyph: 'documents',
                  onTap: () {},
                ),
                ModuleTile(
                  label: 'Front desk',
                  glyph: 'front-office',
                  onTap: () {},
                ),
                ModuleTile(
                  label: 'Transport',
                  glyph: 'transport',
                  onTap: () {},
                ),
              ],
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();

    final grid = tester.widget<GridView>(find.byType(GridView));
    expect(
      (grid.gridDelegate as SliverGridDelegateWithFixedCrossAxisCount)
          .crossAxisCount,
      4,
    );
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Attendance'));
    expect(opened, isTrue);
  });
}
