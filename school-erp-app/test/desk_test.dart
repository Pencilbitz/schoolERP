import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/desk_data.dart';
import 'package:schoolradar_mobile/desk_screens.dart';
import 'package:schoolradar_mobile/theme.dart';

/// The help desk and the form desk, in the parts that have no database in them.
///
/// Three of the four groups below guard a rule this app TRANSCRIBED from
/// somewhere else, which is the kind that drifts silently:
///
///  * `deriveSubject` is the web's rule (`src/features/helpdesk/schema.ts`),
///    copied line for line. A ticket raised from the phone must get the same
///    heading as the same words typed into the browser, or the desk's list
///    reads as two different products.
///  * `FormKind.slug` is a CHECK constraint on `parent_form_questions.kind`.
///    A wrong string there is not a type error; it is a 23514 at the moment
///    somebody presses Send, on a form they have just spent five minutes
///    typing on a phone.
///  * `describeWriteError` is the only thing standing between a `raise
///    exception` sentence written for a human and a toast that says
///    "Something went wrong".
///
/// All four ran green against the live project's own behaviour on 2026-11-19:
/// `parent_form_publish` was called on DEMO with an empty form and answered
/// "Add at least one question before publishing this form.", which is the
/// sentence the third group asserts survives the journey.
void main() {
  group('deriveSubject', () {
    test('takes the opening sentence, not the whole paragraph', () {
      expect(
        deriveSubject('Bus was late again. Third time this week, and nobody '
            'rang to say so.'),
        'Bus was late again.',
      );
    });

    test('takes the first line when there is no full stop in it', () {
      expect(
        deriveSubject('Projector in Lab 2 will not switch on\n\nIt was fine on '
            'Monday.'),
        'Projector in Lab 2 will not switch on',
      );
    });

    test('widens past a first line too short to be a heading', () {
      // "Help" is four characters, so it loses to the whole text — the column
      // would otherwise get a subject of "Help" on a paragraph of detail.
      expect(deriveSubject('Help\nThe gate was locked at pickup today.'),
          'Help The gate was locked at pickup today.');
    });

    test('ellipsises a long one, and cuts on a word boundary', () {
      final long = 'The side gate biometric reader has been refusing every '
          'member of the junior school staff since the power cut on Monday '
          'morning and nobody can sign in';
      final out = deriveSubject(long);
      expect(out.length, lessThanOrEqualTo(121));
      expect(out, endsWith('…'));
      // Cut between words, not through one.
      expect(out.substring(0, out.length - 1), isNot(endsWith(' ')));
      expect(long, startsWith(out.substring(0, out.length - 1)));
    });

    test('never exceeds the column, which stops at 200', () {
      expect(deriveSubject('x' * 400).length, lessThanOrEqualTo(200));
    });

    test('collapses whitespace only on the fallback, exactly as the web does', () {
      // Worth pinning, because the asymmetry looks like a bug and is not.
      // Only the `whole` candidate is space-collapsed; the first sentence and
      // first line are taken verbatim. So a one-line subject keeps its own
      // spacing…
      expect(deriveSubject('The   bus\t\tis  late'), 'The   bus\t\tis  late');
      // …and a sheet whose first line is too short to be a heading falls
      // through to the collapsed whole, which is the only path that tidies.
      expect(deriveSubject('Late\nThe   bus   did   not   come'),
          'Late The bus did not come');
    });
  });

  group('a date column', () {
    test('is formatted from the local fields, so IST does not shift it back', () {
      // 00:30 on the 1st, Indian Standard Time. `toIso8601String()` on a UTC
      // conversion of this is the 31st of the month before — a form the
      // office closes on the 1st would stop taking answers the day before.
      expect(ymd(DateTime(2026, 11, 1, 0, 30)), '2026-11-01');
      expect(ymd(DateTime(2026, 1, 9)), '2026-01-09');
      expect(ymd(DateTime(2026, 12, 31, 23, 59)), '2026-12-31');
    });
  });

  group('a refused write', () {
    test('passes a raise-exception sentence through to the human', () {
      expect(
        describeWriteError(PostgrestException(
            message: 'Add at least one question before publishing this form.',
            code: 'P0001')),
        'Add at least one question before publishing this form.',
      );
    });

    test('says something actionable about a bare permission code', () {
      final said = describeWriteError(
          PostgrestException(message: 'new row violates row-level security '
              'policy for table "tickets"', code: '42501'));
      expect(said, isNot(contains('row-level')));
      expect(said, contains('not allowed'));
    });

    test('falls back rather than showing a Dart exception to a parent', () {
      expect(describeWriteError(StateError('socket closed')),
          'Something went wrong. Please try again.');
    });
  });

  group('FormKind', () {
    // The exact `check (kind in (…))` list on parent_form_questions, 0308.
    const allowed = {
      'short_text', 'long_text', 'number', 'date',
      'single_choice', 'multi_choice', 'dropdown',
      'yes_no', 'rating', 'file', 'section',
    };

    test('every kind this app can build is one the column accepts', () {
      for (final k in FormKind.values) {
        expect(allowed, contains(k.slug), reason: '${k.name} → ${k.slug}');
      }
    });

    test('slugs are distinct, so two kinds cannot collapse into one column', () {
      final slugs = FormKind.values.map((k) => k.slug).toList();
      expect(slugs.toSet().length, slugs.length);
    });

    test('a heading asks nothing and carries no choices', () {
      expect(FormKind.section.answerable, isFalse);
      expect(FormKind.section.hasOptions, isFalse);
    });

    test('only the two choice kinds carry options', () {
      final withOptions =
          FormKind.values.where((k) => k.hasOptions).map((k) => k.slug).toSet();
      expect(withOptions, {'single_choice', 'multi_choice'});
    });

    test('every kind has a label a person can read', () {
      for (final k in FormKind.values) {
        expect(k.label.trim(), isNotEmpty);
      }
    });
  });

  /* ──────────────────────────────────────────────────────────────────────────
   * The doors, and what happens behind them with no database at all.
   *
   * This group is also what COMPILES `desk_screens.dart` in CI. Nothing else
   * under test/ imports it — `widget_test.dart` reaches for `splash_login`,
   * not `main` — so without these two cases a screen could be added with a
   * real compile error in it and the suite would still go green.
   * ────────────────────────────────────────────────────────────────────────── */
  group('the doors', () {
    test('every route these screens live on is governed by a grant', () {
      // A route missing from `routePageKeys` is UNGOVERNED: `canRoute` waves
      // it through, the launcher tile is drawn for everybody, and the only
      // thing left between a teacher and the office's screen is RLS. The map
      // is the app's half of that contract, so a new route belongs in it the
      // same day it is added to `main.dart`.
      expect(pageKeyForRoute('/staff/forms'), 'communication');
      expect(pageKeyForRoute('/staff/tickets'), 'helpdesk');
      expect(pageKeyForRoute('/helpdesk'), 'parent_helpdesk');
      expect(pageKeyForRoute('/forms'), 'parent_forms');
    });

    test('a read-only login is refused the form desk', () {
      // The screen hides its buttons on `communication` + edit; this is the
      // grant rule underneath it, asked the same way the screen asks.
      expect(
        evaluateGrant(
            role: 'teacher',
            grants: {'communication': {'view': true}},
            page: 'communication',
            action: 'edit'),
        isFalse,
      );
      expect(
        evaluateGrant(
            role: 'teacher',
            grants: {'communication': {'view': true, 'edit': true}},
            page: 'communication',
            action: 'edit'),
        isTrue,
      );
    });

    testWidgets('the form desk renders its empty state, not a spinner',
        (tester) async {
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const StaffFormsScreen(),
      ));
      await tester.pumpAndSettle();
      // No session, so `FormsDesk.list` answers nothing. What must NOT happen
      // is the screen sitting on a spinner — the office would read that as
      // the school having forms it cannot see.
      //
      // The screen opens on the "Out now" lens rather than on everything,
      // so this is that lens's own empty line, not the whole-module one.
      expect(find.text('Nothing is out with families'), findsOneWidget);
      expect(find.text('New form'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsNothing);
    });

    testWidgets('the builder opens on one question, ready to type',
        (tester) async {
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const StaffFormBuilderScreen(),
      ));
      await tester.pumpAndSettle();
      expect(find.text('New form'), findsOneWidget);
      // An empty builder with no block on it reads as broken; it opens on a
      // Yes/No question because that is what most consents are. `KLabel`
      // upper-cases, so the label on screen is not the string passed to it.
      expect(find.text('QUESTION 1'), findsOneWidget);
      expect(find.text('Yes / No'), findsOneWidget);

      // The two save buttons sit below the fold, and `SRScaffold`'s ListView
      // is lazy — an unbuilt widget is not findable at all, offstage or
      // otherwise — so reaching them means scrolling. Worth doing rather
      // than dropping: a sheet you can fill in and cannot send is the one
      // failure this screen must never have.
      await tester.scrollUntilVisible(find.text('Save & send'), 300,
          scrollable: find.byType(Scrollable).first);
      expect(find.text('Save & send'), findsOneWidget);
      // The draft button is the one beneath it, so it may still be below the
      // fold once 'Save & send' has come into view (text is drawn in the
      // bundled Outfit now, which sets a little larger than the test font).
      await tester.scrollUntilVisible(find.text('Save as a draft'), 300,
          scrollable: find.byType(Scrollable).first);
      expect(find.text('Save as a draft'), findsOneWidget);
    });

    testWidgets('a thread with no database says so, rather than hanging',
        (tester) async {
      // No Supabase in a test, so `AppState.client` is null and `Desk.thread`
      // answers null. The screen has to land on its "not on file" card: a
      // spinner that never stops is the failure mode worth guarding, because
      // it is also what a dead network looks like on a real phone.
      await tester.pumpWidget(MaterialApp(
        theme: srTheme(Brightness.light),
        home: const TicketThreadScreen(ticketId: 'nothing-here'),
      ));
      await tester.pumpAndSettle();
      expect(find.text('This request is not on file'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsNothing);
    });
  });
}
