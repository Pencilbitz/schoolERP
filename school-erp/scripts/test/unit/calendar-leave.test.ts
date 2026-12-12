/**
 * The school calendar's leave rule, and the template columns that carry it.
 *
 * Leave and a working-day event may not land on the same classes on the same
 * day; whichever comes second is refused. Whole-school leave stops every event,
 * leave for Class 1 stops only events that include Class 1, and leave over an
 * event already saved for the same classes is refused with the event named. A
 * repeating working-day event keeps its other dates. The same functions judge
 * the add/edit form, the import preview and the server write, so they are
 * pinned here once.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { applyCalendarRule, readCalendarSheet } from '@/features/calendar/import';
import {
  audiencesMeet,
  byAudience,
  covers,
  eventsRefusal,
  judgeEntry,
  leaveDayMap,
  leaveRefusal,
  nameBookOf,
  overlapping,
  planRemovals,
  refusalOf,
  removalLabel,
  schoolLeaveOn,
  type CalendarSpan,
} from '@/features/calendar/leave-days';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const C3 = '33333333-3333-4333-8333-333333333333';

const LOOKUPS = {
  classes: [
    { id: C1, name: 'Class 1' },
    { id: C2, name: 'Class 2' },
    { id: C3, name: 'Class 3' },
  ],
  departments: [],
};
const NAMES = nameBookOf(LOOKUPS);

const span = (
  name: string,
  start_date: string,
  end_date: string,
  leave: boolean,
  classIds: string[] = [],
): CalendarSpan => ({ name, start_date, end_date, leave, classIds, departmentIds: [], seriesId: name });

const DIWALI = span('Diwali', '2026-11-07', '2026-11-11', true);
const XMAS = span('Christmas', '2026-12-25', '2026-12-25', true);
/** Class 1 only. */
const STUDY_LEAVE = span('Study leave', '2027-02-01', '2027-02-05', true, [C1]);
const SPORTS_DAY = span('Sports Day', '2027-02-10', '2027-02-10', false, [C1, C2]);
const ANNUAL_DAY = span('Annual Day', '2027-03-01', '2027-03-01', false);

const one = (date: string) => [{ start_date: date, end_date: date }];
const working = (classIds: string[] = [], repeats = false) => ({
  leave: false,
  repeats,
  classIds,
  departmentIds: [],
});
const leave = (classIds: string[] = []) => ({
  leave: true,
  repeats: false,
  classIds,
  departmentIds: [],
});

const HEADER = [
  'Event *',
  'Type *',
  'From *',
  'To',
  'Leave / working day',
  'Colour',
  'Repeats',
  'Repeat until',
  'Classes',
  'Departments',
  'Notes',
];

const row = (cells: Partial<Record<(typeof HEADER)[number], string>>) =>
  HEADER.map((header) => cells[header] ?? '');

describe('audiences', () => {
  test('the whole school meets everybody; two class lists meet when they share one', () => {
    assert.equal(audiencesMeet({ classIds: [], departmentIds: [] }, { classIds: [C1], departmentIds: [] }), true);
    assert.equal(audiencesMeet({ classIds: [C1, C2], departmentIds: [] }, { classIds: [C2], departmentIds: [] }), true);
    assert.equal(audiencesMeet({ classIds: [C1], departmentIds: [] }, { classIds: [C2], departmentIds: [] }), false);
  });
});

describe('overlapping and schoolLeaveOn', () => {
  test('a range that ends on leave clashes on the first leave day inside it', () => {
    const [first] = overlapping('2026-11-05', '2026-11-08', [DIWALI, XMAS]);
    assert.equal(first.date, '2026-11-07');
    assert.equal(first.span.name, 'Diwali');
  });

  test('a range that starts inside leave clashes on its own first day', () => {
    assert.equal(overlapping('2026-11-10', '2026-11-14', [DIWALI])[0].date, '2026-11-10');
  });

  test('the day after leave is free', () => {
    assert.deepEqual(overlapping('2026-11-12', '2026-11-12', [DIWALI, XMAS]), []);
  });

  test('leave for one class is not a whole-school leave day', () => {
    assert.equal(schoolLeaveOn('2027-02-02', '2027-02-02', [STUDY_LEAVE]), null);
    assert.equal(schoolLeaveOn('2026-11-08', '2026-11-08', [DIWALI])?.span.name, 'Diwali');
  });

  test('byAudience sorts leave into whole school and per class', () => {
    const grouped = byAudience(overlapping('2027-02-01', '2027-02-02', [STUDY_LEAVE]));
    assert.deepEqual(grouped.wholeSchool, []);
    assert.deepEqual([...grouped.classes.keys()], [C1]);
  });
});

describe('judgeEntry: a working-day event', () => {
  test('a one-off on whole-school leave is refused', () => {
    const verdict = judgeEntry(working([C2]), one('2026-11-09'), [DIWALI]);
    assert.equal(verdict.kind, 'on-leave');
    assert.match(refusalOf(verdict, working([C2]), NAMES) ?? '', /already a leave day \(Diwali\)/);
  });

  test('a one-off for another class goes ahead on Class 1 leave', () => {
    assert.equal(judgeEntry(working([C2, C3]), one('2027-02-02'), [STUDY_LEAVE]).kind, 'ok');
  });

  test('a one-off that includes Class 1 on Class 1 leave is refused, naming Class 1', () => {
    const verdict = judgeEntry(working([C1, C2]), one('2027-02-02'), [STUDY_LEAVE]);
    assert.equal(verdict.kind, 'on-leave');
    const message = refusalOf(verdict, working([C1, C2]), NAMES) ?? '';
    assert.match(message, /^Class 1 is on leave/);
    assert.match(message, /Take it off this event/);
  });

  test('a whole-school one-off on Class 1 leave is refused: it includes Class 1', () => {
    const verdict = judgeEntry(working(), one('2027-02-02'), [STUDY_LEAVE]);
    assert.equal(verdict.kind, 'on-leave');
    assert.match(refusalOf(verdict, working(), NAMES) ?? '', /cannot be for the whole school/);
  });

  test('a repeating one keeps the dates that miss leave and names the ones that do not', () => {
    const verdict = judgeEntry(
      working([], true),
      [
        { start_date: '2026-11-02', end_date: '2026-11-02' },
        { start_date: '2026-11-09', end_date: '2026-11-09' },
        { start_date: '2026-11-16', end_date: '2026-11-16' },
      ],
      [DIWALI],
    );
    assert.equal(verdict.kind, 'ok');
    if (verdict.kind !== 'ok') return;
    assert.deepEqual(verdict.kept.map((o) => o.start_date), ['2026-11-02', '2026-11-16']);
    assert.deepEqual(verdict.skipped.map((o) => o.clash.date), ['2026-11-09']);
  });

  test('other working-day events on the same day are no obstacle', () => {
    assert.equal(judgeEntry(working([C1]), one('2027-02-10'), [SPORTS_DAY]).kind, 'ok');
  });
});

describe('judgeEntry: leave', () => {
  test('leave over a working-day event for the same class is refused, naming the event', () => {
    const verdict = judgeEntry(leave([C1]), one('2027-02-10'), [SPORTS_DAY]);
    assert.equal(verdict.kind, 'events-in-the-way');
    assert.match(refusalOf(verdict, leave([C1])) ?? '', /^Sports Day \(10 Feb\) is a working-day event/);
  });

  test('whole-school leave over any event that day is refused', () => {
    assert.equal(judgeEntry(leave(), one('2027-02-10'), [SPORTS_DAY]).kind, 'events-in-the-way');
  });

  test('leave for a class the event is not for goes ahead', () => {
    assert.equal(judgeEntry(leave([C3]), one('2027-02-10'), [SPORTS_DAY]).kind, 'ok');
  });

  test('leave for one class is refused under a whole-school event', () => {
    assert.equal(judgeEntry(leave([C3]), one('2027-03-01'), [ANNUAL_DAY]).kind, 'events-in-the-way');
  });

  test('leave over leave is fine', () => {
    assert.equal(judgeEntry(leave(), one('2026-11-08'), [DIWALI, STUDY_LEAVE]).kind, 'ok');
  });

  test('the sentences', () => {
    assert.match(
      eventsRefusal([{ date: '2027-02-10', span: SPORTS_DAY }]),
      /move or delete it first, or pick other dates\.$/,
    );
    assert.match(
      leaveRefusal({ date: '2027-02-02', span: STUDY_LEAVE }, working(), NAMES),
      /^Class 1 is on leave on .* \(Study leave\), so this cannot be for the whole school/,
    );
  });
});

describe('planRemovals: the "remove these events" tick-box', () => {
  const withId = (s: CalendarSpan, id: string): CalendarSpan => ({ ...s, id });
  const sports = withId(SPORTS_DAY, 'row-sports');
  const annual = withId(ANNUAL_DAY, 'row-annual');
  /** 09–11 Feb, Class 1 and Class 2: runs past a one-day leave on the 10th. */
  const sportsWeek = withId(
    span('Sports week', '2027-02-09', '2027-02-11', false, [C1, C2]),
    'row-week',
  );

  const plan = (entry: ReturnType<typeof leave>, date: string, spans: CalendarSpan[]) => {
    const verdict = judgeEntry(entry, one(date), spans);
    assert.equal(verdict.kind, 'events-in-the-way');
    if (verdict.kind !== 'events-in-the-way') return [];
    return planRemovals(entry, one(date), verdict.clashes);
  };

  test('covers: the whole school covers anyone; a class list covers only its own', () => {
    assert.equal(covers(leave(), leave([C1])), true);
    assert.equal(covers(leave([C1]), leave()), false);
    assert.equal(covers(leave([C1, C2]), leave([C2])), true);
    assert.equal(covers(leave([C1]), leave([C1, C2])), false);
  });

  test('whole-school leave deletes the event on that date', () => {
    const [removal] = plan(leave(), '2027-02-10', [sports]);
    assert.equal(removal.kind, 'delete');
    assert.equal(removal.clash.span.id, 'row-sports');
    assert.equal(removalLabel(removal, NAMES), 'Removed from this date');
  });

  test('leave for every class of the event deletes it', () => {
    const [removal] = plan(leave([C1, C2, C3]), '2027-02-10', [sports]);
    assert.equal(removal.kind, 'delete');
  });

  test('leave for some of its classes takes only those off', () => {
    const [removal] = plan(leave([C1]), '2027-02-10', [sports]);
    assert.equal(removal.kind, 'narrow');
    if (removal.kind !== 'narrow') return;
    assert.deepEqual(removal.drop.classIds, [C1]);
    assert.equal(removalLabel(removal, NAMES), 'Class 1 taken off; stays for the rest');
  });

  test('class leave over a whole-school event takes those classes off it', () => {
    const [removal] = plan(leave([C2]), '2027-03-01', [annual]);
    assert.equal(removal.kind, 'narrow');
    if (removal.kind !== 'narrow') return;
    assert.deepEqual(removal.drop.classIds, [C2]);
  });

  test('an event running past the leave dates is left for a person', () => {
    const [removal] = plan(leave(), '2027-02-10', [sportsWeek]);
    assert.equal(removal.kind, 'manual');
    assert.match(removalLabel(removal), /Runs past the leave dates/);
  });

  test('an event with no row id is never removed', () => {
    const [removal] = plan(leave(), '2027-02-10', [SPORTS_DAY]);
    assert.equal(removal.kind, 'manual');
  });

  test('one plan per event in the way', () => {
    const removals = plan(leave([C1]), '2027-02-10', [sports, sportsWeek]);
    assert.deepEqual(
      removals.map((removal) => removal.kind),
      ['narrow', 'manual'],
    );
  });
});

describe('leaveDayMap', () => {
  test('explodes whole-school leave onto every day it covers, and skips class leave', () => {
    const map = leaveDayMap([DIWALI, STUDY_LEAVE, SPORTS_DAY]);
    assert.equal(map.size, 5);
    assert.equal(map.get('2026-11-09'), 'Diwali');
    assert.equal(map.has('2026-11-12'), false);
    assert.equal(map.has('2027-02-02'), false);
  });
});

describe('template: the Leave / working day column', () => {
  test('reads Leave and Working day, and a starred header', () => {
    const rows = readCalendarSheet(
      [
        HEADER,
        row({ 'Event *': 'Diwali', 'Type *': 'Holiday', 'From *': '07/11/2026', To: '11/11/2026', 'Leave / working day': 'Leave' }),
        row({ 'Event *': 'Sports Day', 'Type *': 'Sports', 'From *': '14/11/2026', 'Leave / working day': 'Working day', Classes: 'Class 1; Class 2' }),
      ],
      LOOKUPS,
    );
    assert.equal(rows[0].values?.closes_school, true);
    assert.equal(rows[0].values?.end_date, '2026-11-11');
    assert.equal(rows[0].display.day, 'Leave');
    assert.equal(rows[1].values?.closes_school, false);
    assert.equal(rows[1].values?.class_ids.length, 2);
  });

  test('still reads a file made from the old template', () => {
    const rows = readCalendarSheet(
      [
        ['Event', 'Type', 'From', 'To', 'Closes school'],
        ['Holi', 'Holiday', '04/03/2026', '', 'Yes'],
      ],
      LOOKUPS,
    );
    assert.equal(rows[0].values?.closes_school, true);
  });

  test('leave for some classes only is read', () => {
    const [only] = readCalendarSheet(
      [HEADER, row({ 'Event *': 'Study leave', 'Type *': 'Holiday', 'From *': '01/02/2027', 'Leave / working day': 'Leave', Classes: 'Class 1' })],
      LOOKUPS,
    );
    assert.equal(only.values?.closes_school, true);
    assert.deepEqual(only.values?.class_ids, [C1]);
  });
});

describe('applyCalendarRule', () => {
  test('a one-off working-day row on leave already on the calendar is refused', () => {
    const rows = applyCalendarRule(
      readCalendarSheet(
        [HEADER, row({ 'Event *': 'PTM', 'Type *': 'Meeting', 'From *': '09/11/2026' })],
        LOOKUPS,
      ),
      [DIWALI],
      NAMES,
    );
    assert.equal(rows[0].values, null);
    assert.match(rows[0].errors[0], /already a leave day \(Diwali\)/);
  });

  test('leave declared in the same file counts, whatever its row — and only for its classes', () => {
    const rows = applyCalendarRule(
      readCalendarSheet(
        [
          HEADER,
          row({ 'Event *': 'Exam', 'Type *': 'Exam', 'From *': '02/02/2027', Classes: 'Class 1' }),
          row({ 'Event *': 'Quiz', 'Type *': 'Activity', 'From *': '02/02/2027', Classes: 'Class 2' }),
          row({ 'Event *': 'Study leave', 'Type *': 'Holiday', 'From *': '01/02/2027', To: '05/02/2027', 'Leave / working day': 'Leave', Classes: 'Class 1' }),
        ],
        LOOKUPS,
      ),
      [],
      NAMES,
    );
    assert.equal(rows[0].values, null);
    assert.match(rows[0].errors[0], /^Class 1 is on leave/);
    assert.notEqual(rows[1].values, null);
    assert.notEqual(rows[2].values, null);
  });

  test('a leave row over a saved event for the same class is refused', () => {
    const rows = applyCalendarRule(
      readCalendarSheet(
        [HEADER, row({ 'Event *': 'Off day', 'Type *': 'Holiday', 'From *': '10/02/2027', 'Leave / working day': 'Leave', Classes: 'Class 2' })],
        LOOKUPS,
      ),
      [SPORTS_DAY],
      NAMES,
    );
    assert.equal(rows[0].values, null);
    assert.match(rows[0].errors[0], /Sports Day \(10 Feb\)/);
  });

  test('more leave on a leave day is allowed', () => {
    const rows = applyCalendarRule(
      readCalendarSheet(
        [HEADER, row({ 'Event *': 'Bhai Dooj', 'Type *': 'Holiday', 'From *': '11/11/2026', 'Leave / working day': 'Leave' })],
        LOOKUPS,
      ),
      [DIWALI],
      NAMES,
    );
    assert.notEqual(rows[0].values, null);
    assert.deepEqual(rows[0].warnings, []);
  });

  test('a repeating working-day row keeps its other dates and says which it leaves out', () => {
    const rows = applyCalendarRule(
      readCalendarSheet(
        [
          HEADER,
          row({
            'Event *': 'Assembly',
            'Type *': 'Activity',
            'From *': '02/11/2026',
            'Leave / working day': 'Working day',
            Repeats: 'Every week',
            'Repeat until': '30/11/2026',
          }),
        ],
        LOOKUPS,
      ),
      [DIWALI],
      NAMES,
    );
    assert.notEqual(rows[0].values, null);
    assert.equal(rows[0].warnings.length, 1);
    assert.match(rows[0].warnings[0], /1 date falls on leave and is left out/);
  });
});
