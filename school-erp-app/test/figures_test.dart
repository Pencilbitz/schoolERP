import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/chat_screens.dart';
import 'package:schoolradar_mobile/desk_data.dart' show ymd;
import 'package:schoolradar_mobile/portal_data.dart';
import 'package:schoolradar_mobile/widgets.dart';

/// The figures the app PRINTS — money, percentages and days.
///
/// The app's twin of `scripts/test/unit/format.test.ts`, and here for the same
/// reason that file exists: every defect pinned below was shipped, every one
/// of them was invisible to the person who wrote it, and not one of them
/// crashes anything. A mis-grouped rupee, a percentage divided by a hundred
/// and a date serialised through UTC all render perfectly happily; they are
/// simply not the number the browser shows the same family on the same
/// afternoon.
void main() {
  // `AppState.I` is touched below for the showroom child's record, and
  // anything on it that notifies reaches for `WidgetsBinding.instance` — the
  // same reason `no_fixture_leak_test.dart` opens this way.
  TestWidgetsFlutterBinding.ensureInitialized();

  /* ======================================================================= *
   * Money
   * ======================================================================= */

  group('inr — the Indian grouping, including below zero', () {
    test('groups in lakhs and crores, not in thousands', () {
      // The whole reason this is hand-rolled rather than `Intl`: 12,34,567,
      // never 1,234,567.
      expect(inr(1234567), '₹12,34,567');
      expect(inr(100000), '₹1,00,000');
      expect(inr(19600), '₹19,600');
      expect(inr(999), '₹999');
      expect(inr(0), '₹0');
    });

    test('a negative amount is not grouped through its minus sign', () {
      /*
       * The defect, which is why this group exists.
       *
       * `inr` used to group `n.toString()` whole: the last three characters
       * came off as the tail and the HEAD was grouped in pairs from the
       * right. The head of "-15000" is "-15" — three characters, odd — so the
       * loop emitted a comma straight after the sign and the figure read
       * "₹-,15,000". A reader has to decode that, and it showed up in every
       * place a negative amount matters most: a refund, a credit balance, a
       * wallet deposit, a write-off, a payslip net below zero.
       *
       * The web prints "-₹15,000.00" through `Intl.NumberFormat`, which
       * handles sign and grouping together — so the sign belongs in FRONT of
       * the symbol here too.
       */
      expect(inr(-15000), '-₹15,000');
      expect(inr(-15000), isNot(contains('-,')));

      // 7 digits broke the same way ("₹-,12,34,567"); 4 and 6 did not, which
      // is why it survived so long. All four are asserted so a future rewrite
      // cannot fix the loud case and leave the quiet ones.
      expect(inr(-1234567), '-₹12,34,567');
      expect(inr(-1500), '-₹1,500');
      expect(inr(-123456), '-₹1,23,456');
      expect(inr(-999), '-₹999');
      expect(inr(-100), '-₹100');
    });

    test('every negative figure is its positive self with a sign in front', () {
      // The invariant behind the cases above, asserted over a spread of
      // magnitudes so a new grouping rule cannot pass the table and still be
      // wrong at some width nobody listed.
      for (final n in [1, 9, 10, 99, 100, 999, 1000, 15000, 123456, 1234567, 123456789]) {
        expect(inr(-n), '-${inr(n)}', reason: 'the sign may not change the grouping of $n');
      }
    });

    test('rupees() groups a figure the same way inr() does', () {
      // Two formatters, one grouping. `rupees` lives in `portal_data.dart`
      // because the store must not import the widgets, and a grouping
      // divergence between them would print one figure on a tile and another
      // in a bubble about that tile. (They do still differ on where the minus
      // goes — `₹-15,000` against `-₹15,000` — which is a divergence from the
      // web's `-₹15,000.00` in `portal_data.dart`, not here.)
      expect(rupees(1234567), startsWith('₹12,34,567'));
      expect(rupees(-15000), isNot(contains('-,')));
      expect(rupees(1250.5), '₹1,250.50', reason: 'paise when there are paise');
    });
  });

  /* ======================================================================= *
   * Percentages
   * ======================================================================= */

  group('a percentage is a figure out of a hundred, all the way through', () {
    test('ChildData.overall round-trips a 0-100 value with no scaling', () {
      /*
       * `loadChildRecord` used to divide `my_child_result_summary.percent` by
       * 100 on the way in. That column is already a 0-100 figure
       * (`p.total * 100 / p.out_of`, 0337), so a child the school recorded at
       * 81.5% was shown "0.8%" — as the one number the Results screen exists
       * for — while the browser showed 81.5% on the same afternoon.
       *
       * The showroom record is asserted because it is the one `ChildData`
       * reachable without a session, and it carries the same contract: 81.5
       * MEANS 81.5%, and the screen prints it with `toStringAsFixed(1)` and a
       * per-cent sign.
       */
      final d = AppState.I.d;
      expect(d.overall, closeTo(81.5, 0.001));
      expect('${d.overall.toStringAsFixed(1)}%', '81.5%');

      // The shape of the regression rather than its value: anything that
      // re-divides lands under 1.0 and prints "0.8%".
      expect(d.overall, greaterThan(1.0),
          reason: 'a /100 anywhere on this path prints 81.5% as "0.8%"');
      expect(d.overall, lessThanOrEqualTo(100.0),
          reason: 'and anything that re-multiplies prints "8150.0%"');
    });

    test('a subject mark is scaled to a hundred exactly once', () {
      const marked = SubjectMark(subject: 'Mathematics', max: 200, scored: 163, absent: false);
      expect(marked.percent, closeTo(81.5, 0.001));
      expect(marked.figure, '163/200');
    });

    test('a subject that was never out of a number has no percentage to colour by', () {
      // 0352 emits Art & Craft, Music and PE with `max_marks` 0 and a grade.
      // `percent` is 0 for them, which must not be read as "scored nothing".
      const graded = SubjectMark(
          subject: 'Art & Craft', max: 0, scored: 0, absent: false, grade: 'A');
      expect(graded.graded, isTrue);
      expect(graded.percent, 0);
      expect(graded.figure, 'A', reason: '"0/0" is worse than no figure');
    });
  });

  /* ======================================================================= *
   * Days
   * ======================================================================= */

  group('a date is formatted from the LOCAL fields, never through UTC', () {
    /*
     * The app's half of the web's timezone contract.
     *
     * `toIso8601String()` serialises through UTC, so in IST a local midnight
     * becomes the previous day: a register marked on the 21st is written as
     * the 20th, and a form the office closes on Friday shuts on Thursday
     * (`toisostring-shifts-the-date`). Every date the app SENDS goes through
     * `isoDay`/`ymd`, which read `.year`, `.month` and `.day` off the local
     * DateTime and never convert anything.
     *
     * Unlike the web's test this cannot sweep three zones — Dart has no
     * writable TZ — so it pins the two times of day a UTC round trip moves,
     * which is what the zone sweep was there to catch.
     */
    test('local midnight keeps its own day', () {
      final midnight = DateTime(2026, 11, 21);
      expect(isoDay(midnight), '2026-11-21');
      expect(ymd(midnight), '2026-11-21');
      // The exact comparison the rule is about.
      expect(isoDay(midnight), isNot(midnight.toUtc().toIso8601String().substring(0, 10)),
          reason: 'this assertion is vacuous outside IST — see the group comment');
    }, skip: DateTime(2026, 11, 21).timeZoneOffset.inMinutes <= 0
        ? 'the UTC round trip only moves a local midnight east of UTC'
        : null);

    test('a date late in the evening keeps its own day', () {
      final evening = DateTime(2026, 4, 1, 23, 30);
      expect(isoDay(evening), '2026-04-01');
      expect(ymd(evening), '2026-04-01');
    });

    test('a single-digit day and month are padded, not run together', () {
      // '2026-4-1' is not a date column, and PostgREST does not say so
      // politely.
      expect(isoDay(DateTime(2026, 4, 1)), '2026-04-01');
      expect(ymd(DateTime(2026, 4, 1)), '2026-04-01');
    });

    test('a bubble clock reads noon and midnight the way a person says them', () {
      // `h24 % 12` is 0 at both ends, and printing "0:05 pm" is the one
      // mistake a 12-hour clock can make.
      expect(clockOf(DateTime(2026, 11, 21, 12, 5)), '12:05 pm');
      expect(clockOf(DateTime(2026, 11, 21, 0, 5)), '12:05 am');
      expect(clockOf(DateTime(2026, 11, 21, 9, 5)), '9:05 am');
      expect(clockOf(DateTime(2026, 11, 21, 21, 5)), '9:05 pm');
    });

    test('a day label is relative to the local day, not to a UTC boundary', () {
      // In IST a UTC day boundary moves everything sent before 5:30am onto
      // the day before — "Yesterday" over a message from this morning.
      final now = DateTime.now();
      expect(dayLabel(DateTime(now.year, now.month, now.day, 1, 15)), 'Today');
      final yesterday = now.subtract(const Duration(days: 1));
      expect(dayLabel(DateTime(yesterday.year, yesterday.month, yesterday.day, 23, 45)),
          'Yesterday');
    });
  });
}
