/**
 * The Tasks module's words: due dates read relative to the SCHOOL's today, the
 * open/closed split that every count rests on, and the one-line description of
 * each update on a task's trail. The Flutter app has its own copy of these in
 * `mobile/lib/task_data.dart`, tested in `mobile/test/task_data_test.dart`.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { toTaskCard, toTaskDashboard, toTaskDetail, type RawTaskDashboard } from '@/features/tasks/types';
import {
  daysBetween,
  describeUpdate,
  duePhrase,
  isDueFilter,
  isOpenStage,
  reportEveryLabel,
  reportPhrase,
  shortDate,
  taskNo,
} from '@/features/tasks/vocabulary';

describe('regular updates (0647)', () => {
  const today = '2026-12-07';

  test('name the frequency', () => {
    assert.equal(reportEveryLabel(null), 'Not asked');
    assert.equal(reportEveryLabel(0), 'Not asked');
    assert.equal(reportEveryLabel(1), 'Every day');
    assert.equal(reportEveryLabel(2), 'Every 2 days');
    assert.equal(reportEveryLabel(7), 'Every week');
    assert.equal(reportEveryLabel(10), 'Every 10 days');
  });

  test('say where the next update stands', () => {
    assert.deepEqual(reportPhrase('due', today, today), { text: 'Update due today', tone: 'soon' });
    assert.deepEqual(reportPhrase('late', '2026-12-05', today), {
      text: 'Update overdue since 5 Dec',
      tone: 'late',
    });
    assert.deepEqual(reportPhrase('late', '2026-12-05', today, true), { text: 'Update overdue', tone: 'late' });
    assert.deepEqual(reportPhrase('ok', '2026-12-08', today), { text: 'Next update tomorrow', tone: 'calm' });
    assert.deepEqual(reportPhrase('ok', '2026-12-10', today), { text: 'Next update 10 Dec', tone: 'calm' });
  });

  test('a task that asks for none says nothing', () => {
    assert.equal(reportPhrase(null, null, today), null);
    assert.equal(reportPhrase('ok', null, today), null);
  });

  test('"report" is a filter the list understands', () => {
    assert.equal(isDueFilter('report'), true);
  });
});

describe('due dates', () => {
  const today = '2026-12-05';

  test('count whole days across a month end', () => {
    assert.equal(daysBetween('2026-11-30', '2026-12-01'), 1);
    assert.equal(daysBetween('2026-12-05', '2026-12-05'), 0);
    assert.equal(daysBetween('2026-12-05', '2026-12-02'), -3);
  });

  test('read as late, today, tomorrow, soon or a date', () => {
    assert.deepEqual(duePhrase('2026-12-04', today, 'doing'), { text: 'Overdue by 1 day', tone: 'late' });
    assert.deepEqual(duePhrase('2026-12-01', today, 'todo'), { text: 'Overdue by 4 days', tone: 'late' });
    assert.deepEqual(duePhrase('2026-12-05', today, 'waiting'), { text: 'Due today', tone: 'soon' });
    assert.deepEqual(duePhrase('2026-12-06', today, 'todo'), { text: 'Due tomorrow', tone: 'soon' });
    assert.deepEqual(duePhrase('2026-12-09', today, 'todo'), { text: 'Due in 4 days', tone: 'calm' });
    assert.deepEqual(duePhrase('2026-12-20', today, 'todo'), { text: 'Due 20 Dec', tone: 'calm' });
    assert.deepEqual(duePhrase('2027-01-20', today, 'todo'), { text: 'Due 20 Jan 2027', tone: 'calm' });
  });

  test('a closed task is never overdue', () => {
    assert.deepEqual(duePhrase('2026-11-01', today, 'done'), { text: 'Was due 1 Nov', tone: 'settled' });
    assert.equal(duePhrase('2026-11-01', today, 'dropped')?.tone, 'settled');
  });

  test('no date says nothing', () => {
    assert.equal(duePhrase(null, today, 'todo'), null);
  });

  test('short dates drop the year only in the same year', () => {
    assert.equal(shortDate('2026-03-07', today), '7 Mar');
    assert.equal(shortDate('2026-03-07'), '7 Mar 2026');
  });
});

describe('stages', () => {
  test('todo, doing and waiting are open; done and dropped are not', () => {
    assert.deepEqual(
      ['todo', 'doing', 'waiting', 'done', 'dropped', 'nonsense'].map(isOpenStage),
      [true, true, true, false, false, false],
    );
  });
});

describe('the trail', () => {
  const base = { note: null, fromStatus: null, toStatus: null, progress: null, assigneeName: null };

  test('says what somebody did in a few words', () => {
    assert.equal(describeUpdate({ ...base, kind: 'created', assigneeName: 'Tom Two' }), 'created it for Tom Two');
    assert.equal(
      describeUpdate({ ...base, kind: 'status', fromStatus: 'To do', toStatus: 'In progress' }),
      'moved it To do → In progress',
    );
    assert.equal(describeUpdate({ ...base, kind: 'progress', progress: 40 }), 'set progress to 40%');
    assert.equal(describeUpdate({ ...base, kind: 'assigned', assigneeName: 'Fatima' }), 'handed it to Fatima');
    assert.equal(describeUpdate({ ...base, kind: 'edited' }), 'changed the task');
    assert.equal(describeUpdate({ ...base, kind: 'note' }), 'posted an update');
  });

  test('numbers tasks T-n', () => {
    assert.equal(taskNo(12), 'T-12');
  });
});

describe('mapping what the database returns', () => {
  const raw = {
    id: 'a',
    task_no: 3,
    title: 'Stage lights',
    priority: 'high',
    progress: '40' as unknown as number,
    status_id: 's',
    status_label: 'In progress',
    stage: 'doing',
    start_on: null,
    due_on: '2026-12-06',
    project_id: 'p',
    project_name: 'Annual Day',
    project_hue: 30,
    assigned_to: 'st',
    assignee_name: 'Tia Three',
    created_by: 'pr',
    creator_name: 'Tom Two',
    created_at: '2026-12-05T10:00:00Z',
    updated_at: '2026-12-05T10:00:00Z',
    completed_at: null,
    is_overdue: false,
    is_mine: true,
    is_given: false,
    notes: 2,
  };

  test('a card, tolerating a number sent as text', () => {
    const card = toTaskCard(raw);
    assert.equal(card.progress, 40);
    assert.equal(card.stage, 'doing');
    assert.equal(card.details, null);
  });

  test('a card from a database before 0647 asks for no updates', () => {
    const card = toTaskCard(raw);
    assert.equal(card.reportEvery, null);
    assert.equal(card.reportState, null);
    assert.equal(card.nextReportOn, null);
  });

  test('a card with updates asked', () => {
    const card = toTaskCard({
      ...raw,
      report_every: 2,
      last_report_at: '2026-12-05T10:00:00Z',
      next_report_on: '2026-12-07',
      report_state: 'due',
    });
    assert.equal(card.reportEvery, 2);
    assert.equal(card.reportState, 'due');
    assert.equal(card.nextReportOn, '2026-12-07');
    assert.equal(toTaskCard({ ...raw, report_every: 1, report_state: 'weird' }).reportState, null);
  });

  test('a dashboard before 0647 owes nothing', () => {
    const counts = { open: 1, overdue: 0, done_week: 0, total: 1 };
    const dash = toTaskDashboard({
      today: '2026-12-07',
      scope: 'me',
      oversees: false,
      linked: true,
      mine: counts,
      given: counts,
      all: counts,
      by_status: [],
      by_priority: { urgent: 0, high: 0, normal: 1, low: 0 },
      projects: [],
      people: [],
      due_soon: [],
      recent: [],
    } as RawTaskDashboard);
    assert.equal(dash.mine.reportDue, 0);
    assert.equal(dash.given.reportLate, 0);
    assert.deepEqual(dash.reports, []);
  });

  test('an unknown stage or standing falls back rather than crashing', () => {
    assert.equal(toTaskCard({ ...raw, stage: 'archived' }).stage, 'todo');
    const detail = toTaskDetail({
      task: raw,
      standing: 'stranger',
      can_manage: false,
      can_move: true,
      can_delete: false,
      updates: [],
    });
    assert.equal(detail.standing, 'member');
    assert.equal(detail.canMove, true);
  });
});
