import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/sessions.dart';
import 'package:schoolradar_mobile/staff_screens2.dart';
import 'package:schoolradar_mobile/theme.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The Admission screen used to be a mock-up — 64 enquiries, 20 verified, 12
/// admitted, and three named candidates, printed to every school for ever.
/// These tests are about the thing that replaced it: every figure on the
/// screen comes out of the `admission_dashboard()` payload, and nothing is
/// asserted while that payload has not arrived.
///
/// The board shape below is DEMO's real answer, trimmed — Greenwood
/// International School's 2026-2027 season as the RPC returned it.
const _board = <String, dynamic>{
  'total': 26,
  'online': 0,
  'converted': 1,
  'season': {'name': '2026-2027', 'starts_on': '2026-04-01', 'ends_on': '2027-03-31'},
  'by_stage': {'enquiry': 11, 'application': 5, 'evaluation': 5, 'confirmation': 5},
  'by_outcome': {'shortlist': 2, 'waitlist': 1, 'confirmed': 1, 'rejected': 1},
  'by_source': [
    {'name': 'Walk In', 'value': 12},
    {'name': 'Referral', 'value': 5},
  ],
  'by_class': [
    {'name': 'Nursery', 'value': 2},
    {'name': 'Grade 1', 'value': 8},
  ],
  // The months add up to `total`; `by_class` and `by_source` are the real
  // answer's top rows only, which is what the RPC itself returns for sources.
  'by_month': [
    {'label': 'Apr', 'value': 0},
    {'label': 'Aug', 'value': 20},
    {'label': 'Sep', 'value': 6},
    {'label': 'Nov', 'value': 0},
  ],
  'followups_due': 0,
  'followups_overdue': 7,
  'seats': {'capacity': 920, 'enrolled': 144, 'available': 776, 'in_pipeline': 0},
};

const _recent = <Map<String, dynamic>>[
  {
    'id': 'e-1',
    'enquiry_no': 'ENQ0042',
    'student_name': 'Ishita Kapoor',
    'class_applied': 'Grade 1',
    'status': 'enquiry',
    'outcome': null,
    'submitted_online': false,
    'created_at': '2026-08-30T16:52:07.166802+00:00',
  },
  {
    'id': 'e-2',
    'enquiry_no': 'ENQ0031',
    'student_name': 'Vivaan Subramani',
    'class_applied': 'Grade 5',
    'status': 'confirmation',
    'outcome': 'confirmed',
    'submitted_online': true,
    'created_at': '2026-08-12T04:10:00.000000+00:00',
  },
];

/// A phone's WIDTH, which is what any overflow would come off, on a viewport
/// tall enough that the whole board builds in one pass — `SRScaffold` draws
/// into a `ListView`, so a panel below the fold is never built and a finder
/// looking for it would report it missing rather than off-screen.
Future<void> _pump(WidgetTester tester, {double height = 2800}) async {
  tester.view.physicalSize = Size(390 * 3, height * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: srTheme(Brightness.light),
    home: const StaffAdmissionScreen(),
  ));
  await tester.pump();
}

void main() {
  final app = AppState.I;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    // An account in the vault is what makes this not the showroom. Without
    // one the screen is entitled to draw its fixtures, and a test that pumped
    // the showroom would have passed against the mock-up it replaced.
    await SessionStore.save(
        [SavedAccount(id: 'u-1', email: 'admin@demo.school', refreshToken: 'rt')],
        'u-1');
    await app.loadSavedAccounts();
    app.admissionBoard = null;
    app.admissionRecent = const [];
    app.admissionBoardLoading = false;
    app.admissionBoardError = null;
  });

  testWidgets('the season\'s figures are the RPC\'s, not the old fixtures',
      (tester) async {
    app.admissionBoard = _board;
    app.admissionRecent = _recent;
    await _pump(tester);

    // The header states the season the function says it counted.
    expect(find.text('2026-2027 intake'), findsOneWidget);
    // The hero: 26 enquiries, 1 admitted, 4% of them.
    expect(find.text('26'), findsOneWidget);
    expect(find.text('1 admitted · 4% converted'), findsOneWidget);

    // All four stages are drawn, each saying what its count counts.
    for (final what in [
      'first contact',
      'form handed in',
      'entrance papers',
      'decision taken',
    ]) {
      expect(find.text(what), findsOneWidget);
    }
    expect(find.text('11'), findsOneWidget);

    // Follow-ups, split: today's list and the apology.
    expect(find.text('7'), findsOneWidget);
    expect(find.text('a call was promised'), findsOneWidget);

    // Seats, from the matrix — not a sum of class capacities.
    expect(find.text('144 of 920'), findsOneWidget);
    expect(find.text('776'), findsOneWidget);

    // The decisions, and what is left undecided: 26 - (2+1+1+1).
    expect(find.text('Shortlisted'), findsOneWidget);
    expect(find.text('No decision yet'), findsOneWidget);
    expect(find.text('21'), findsOneWidget);

    // The breakdowns and the season's months.
    expect(find.text('Walk In'), findsOneWidget);
    expect(find.text('Nursery'), findsOneWidget);
    expect(find.text('Aug'), findsOneWidget);
    expect(find.text('20'), findsOneWidget);

    // And none of the mock-up survives.
    expect(find.text('64'), findsNothing);
    expect(find.text('Nila Karthik'), findsNothing);
    expect(find.text('Recent candidates'), findsNothing);
  });

  testWidgets('a candidate reads by their decision, or by their stage',
      (tester) async {
    app.admissionBoard = _board;
    app.admissionRecent = _recent;
    await _pump(tester);

    expect(find.text('Ishita Kapoor'), findsOneWidget);
    // No outcome yet, so the pill is the stage; the subtitle carries the
    // local day the record was taken — 30 August, not the UTC one.
    expect(find.text('Grade 1 · Enquiry · 30 Aug'), findsOneWidget);
    // Decided, so the pill is the decision, and the portal is noted.
    expect(find.text('Grade 5 · Confirmation · 12 Aug · portal'), findsOneWidget);
    expect(find.text('Confirmed'), findsWidgets);
  });

  testWidgets('before the board answers, nothing is claimed', (tester) async {
    app.admissionBoardLoading = true;
    await _pump(tester);

    expect(find.text('Reading the school\'s admission records…'), findsOneWidget);
    // The figure a confident zero would have put here is absent entirely.
    expect(find.text('0'), findsNothing);
    expect(find.text('No enquiries taken for this year yet.'), findsNothing);
  });

  testWidgets('a failed read keeps the figures and offers a retry',
      (tester) async {
    app.admissionBoard = _board;
    app.admissionBoardError = 'Could not reach the school\'s admission records.';
    await _pump(tester);

    expect(find.text('26'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
  });

  testWidgets('an empty season says so rather than showing a dead board',
      (tester) async {
    app.admissionBoard = const <String, dynamic>{
      'total': 0,
      'season': {'name': '2027-2028'},
      'seats': {'capacity': 0},
    };
    await _pump(tester);

    expect(find.text('No enquiries taken for this year yet.'), findsOneWidget);
    expect(find.text('Nobody has enquired for this year yet.'), findsOneWidget);
    expect(
        find.text('This school has not published a capacity, so there is no '
            'figure to fill.'),
        findsOneWidget);
  });
}
