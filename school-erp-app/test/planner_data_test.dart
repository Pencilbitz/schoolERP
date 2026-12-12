import 'package:flutter_test/flutter_test.dart';
import 'package:schoolradar_mobile/planner_data.dart';

void main() {
  group('PlannerReminder rows (planner_reminders, 0643)', () {
    test('a timed row reads its day, time and done flag', () {
      final r = PlannerReminder.fromRow({
        'id': '7b1c6a2e-0000-4000-8000-000000000001',
        'remind_on': '2026-12-07',
        'remind_at': '15:30:00',
        'title': 'Collect Unit Test sheets',
        'note': 'Room 4',
        'is_done': true,
      })!;
      expect(r.id, '7b1c6a2e-0000-4000-8000-000000000001');
      expect(r.date, DateTime(2026, 12, 7));
      expect((r.hour, r.minute), (15, 30));
      expect(r.timeLabel, '3:30 pm');
      expect(r.done, isTrue);
    });

    test('an untimed row has no time and sorts first', () {
      final r = PlannerReminder.fromRow({
        'id': 'x',
        'remind_on': '2026-12-07',
        'remind_at': null,
        'title': 'Bring the register',
      })!;
      expect(r.hour, isNull);
      expect(r.at, isNull);
      expect(r.sortKey, -1);
      expect(r.done, isFalse);
    });

    test('a row without a title or day is skipped', () {
      expect(PlannerReminder.fromRow({'id': 'x', 'remind_on': '2026-12-07', 'title': '  '}), isNull);
      expect(PlannerReminder.fromRow({'id': 'x', 'title': 'No day'}), isNull);
    });

    test('toRow writes the columns the table checks, never the owner', () {
      final r = PlannerReminder(id: '', date: DateTime(2026, 12, 7), title: 'PTM', hour: 9, minute: 5);
      final row = r.toRow();
      expect(row['remind_on'], '2026-12-07');
      expect(row['remind_at'], '09:05');
      expect(row['is_done'], isFalse);
      expect(row['done_at'], isNull);
      expect(row.containsKey('profile_id'), isFalse);
      expect(row.containsKey('school_id'), isFalse);
      expect(row.containsKey('id'), isFalse);

      r.done = true;
      expect(r.toRow()['done_at'], isNotNull);
      r.hour = null;
      expect(r.toRow()['remind_at'], isNull);
    });
  });

  group('PlannerNote rows (planner_notes, 0643)', () {
    test('reads a row, keeping a known colour', () {
      final n = PlannerNote.fromRow({
        'id': 'n1',
        'note_on': '2026-12-07',
        'title': 'PTM',
        'body': 'Bring the folder',
        'colour': 'green',
        'updated_at': '2026-12-05T10:00:00+00:00',
      })!;
      expect(n.date, DateTime(2026, 12, 7));
      expect(n.colour, 'green');
      expect(n.updatedAt, isNotNull);
    });

    test('an unknown colour falls back to yellow', () {
      final n = PlannerNote.fromRow({'id': 'n1', 'note_on': '2026-12-07', 'body': 'x', 'colour': 'orange'})!;
      expect(n.colour, 'yellow');
    });

    test('toRow carries day, words and colour only', () {
      final row = PlannerNote(id: 'n1', date: DateTime(2026, 1, 2), body: 'x', colour: 'pink').toRow();
      expect(row, {'note_on': '2026-01-02', 'title': '', 'body': 'x', 'colour': 'pink'});
    });

    test('the picker offers exactly the colours the table admits', () {
      expect(plannerNoteColours, ['yellow', 'green', 'blue', 'pink', 'purple', 'grey']);
    });

    test('phone copies round-trip; an empty one is dropped', () {
      final n = PlannerNote(id: 'local-1', date: DateTime(2026, 12, 7), title: 'T', body: 'B', colour: 'blue');
      final back = PlannerNote.fromJson(n.toJson())!;
      expect((back.id, back.title, back.body, back.colour), ('local-1', 'T', 'B', 'blue'));
      expect(PlannerNote.fromJson({'id': 'e', 'date': '2026-12-07', 'title': ' ', 'body': ''}), isNull);
    });
  });
}
