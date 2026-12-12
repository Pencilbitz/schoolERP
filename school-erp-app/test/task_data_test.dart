import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'package:schoolradar_mobile/app_state.dart';
import 'package:schoolradar_mobile/task_data.dart';
import 'package:schoolradar_mobile/task_screens.dart';
import 'package:schoolradar_mobile/theme.dart';

/// Tasks (0644), in the parts that have no database in them.
///
/// The samples below are shaped exactly as the migration's functions build
/// their JSON — `task_setup`, `task_card`, `task_detail`, `task_dashboard` —
/// with some integers deliberately arriving as doubles or strings, because
/// the mappers promise to read either.

const _today = '2026-12-05';

final Map<String, dynamic> _setupJson = {
  'me': 'staff-me',
  'uid': 'profile-me',
  'linked': true,
  'can_create': true,
  'oversees': false,
  'today': _today,
  'statuses': [
    {'id': 's-todo', 'label': 'To do', 'stage': 'todo', 'sort_order': 10, 'is_default': true, 'is_active': true, 'in_use': 4},
    {'id': 's-doing', 'label': 'In progress', 'stage': 'doing', 'sort_order': 20.0, 'is_default': false, 'is_active': true, 'in_use': '2'},
    {'id': 's-wait', 'label': 'Waiting for the principal', 'stage': 'waiting', 'sort_order': 30, 'is_default': false, 'is_active': true, 'in_use': 0},
    {'id': 's-done', 'label': 'Done', 'stage': 'done', 'sort_order': 40, 'is_default': false, 'is_active': true, 'in_use': 7},
    {'id': 's-old', 'label': 'Parked', 'stage': 'waiting', 'sort_order': 45, 'is_default': false, 'is_active': false, 'in_use': 1},
    {'id': 's-drop', 'label': 'Cancelled', 'stage': 'dropped', 'sort_order': 50, 'is_default': false, 'is_active': true, 'in_use': 0},
  ],
  'projects': [
    {
      'id': 'p-annual', 'name': 'Annual Day', 'description': null, 'hue': 28,
      'starts_on': '2026-11-20', 'ends_on': '2026-12-20', 'is_archived': false,
      'my_role': 'coordinator', 'open_tasks': 3, 'total_tasks': 5,
      'members': [
        {'staff_id': 'staff-me', 'name': 'Priya Menon', 'role': 'coordinator'},
        {'staff_id': 'staff-fk', 'name': 'Fatima Khan', 'role': 'member'},
      ],
    },
    {
      'id': 'p-naac', 'name': 'NAAC visit', 'hue': '200', 'is_archived': false,
      'my_role': null, 'open_tasks': 1, 'total_tasks': 1, 'members': [],
    },
    {
      'id': 'p-old', 'name': 'Sports Day 2025', 'hue': 120, 'is_archived': true,
      'my_role': 'member', 'open_tasks': 0, 'total_tasks': 9, 'members': [],
    },
  ],
  'staff': [
    {'id': 'staff-fk', 'profile_id': 'profile-fk', 'name': 'Fatima Khan', 'sub': 'Teacher · Science', 'has_login': true},
    {'id': 'staff-me', 'profile_id': 'profile-me', 'name': 'Priya Menon', 'sub': null, 'has_login': true},
    {'id': 'staff-rv', 'profile_id': null, 'name': 'Rahul Verma', 'sub': 'Driver', 'has_login': false},
  ],
};

Map<String, dynamic> _cardJson({
  String id = 't-14',
  Object taskNo = 14,
  String stage = 'doing',
  String? dueOn = '2026-12-07',
  bool overdue = false,
}) =>
    {
      'id': id,
      'task_no': taskNo,
      'title': 'Print the annual-day invitations',
      'priority': 'high',
      'progress': 40.0,
      'status_id': 's-doing',
      'status_label': 'In progress',
      'stage': stage,
      'start_on': '2026-12-01',
      'due_on': dueOn,
      'project_id': 'p-annual',
      'project_name': 'Annual Day',
      'project_hue': 28,
      'assigned_to': 'staff-fk',
      'assignee_name': 'Fatima Khan',
      'created_by': 'profile-me',
      'creator_name': 'Priya Menon',
      'created_at': '2026-12-01T04:30:00+00:00',
      'updated_at': '2026-12-04T09:15:00.123456+00:00',
      'completed_at': null,
      'is_overdue': overdue,
      'is_mine': false,
      'is_given': true,
      'notes': '3',
    };

final Map<String, dynamic> _detailJson = {
  'task': {..._cardJson(), 'details': '300 copies, on the cream card stock.'},
  'standing': 'creator',
  'can_manage': true,
  'can_move': true,
  'can_delete': true,
  'updates': [
    {
      'id': 'u1', 'kind': 'created', 'note': null, 'author': 'profile-me',
      'author_name': 'Priya Menon', 'mine': true, 'from_status': null,
      'to_status': 'To do', 'to_stage': 'todo', 'progress': null,
      'assignee_name': 'Fatima Khan', 'created_at': '2026-12-01T04:30:00+00:00',
    },
    {
      'id': 'u2', 'kind': 'status', 'note': 'Started on the proofs.', 'author': 'profile-fk',
      'author_name': 'Fatima Khan', 'mine': false, 'from_status': 'To do',
      'to_status': 'In progress', 'to_stage': 'doing', 'progress': 40,
      'assignee_name': null, 'created_at': '2026-12-04T09:15:00+00:00',
    },
  ],
};

final Map<String, dynamic> _dashJson = {
  'today': _today,
  'scope': 'me',
  'oversees': false,
  'linked': true,
  'mine': {'open': 4, 'overdue': 1, 'due_today': 2, 'due_week': 3, 'waiting': 1, 'done_week': 5, 'total': 11},
  'given': {'open': '6', 'overdue': 2, 'due_today': 0, 'waiting': 1, 'done_week': 3.0, 'total': 12},
  'all': {'open': 10, 'overdue': 3, 'done_week': 8, 'total': 23},
  'by_status': [
    {'id': 's-todo', 'label': 'To do', 'stage': 'todo', 'count': 5},
    {'id': 's-doing', 'label': 'In progress', 'stage': 'doing', 'count': 3},
    {'id': 's-wait', 'label': 'Waiting for the principal', 'stage': 'waiting', 'count': 2},
    {'id': 's-done', 'label': 'Done', 'stage': 'done', 'count': 13},
    {'id': 's-drop', 'label': 'Cancelled', 'stage': 'dropped', 'count': 0},
  ],
  'by_priority': {'urgent': 1, 'high': 3, 'normal': 5, 'low': 1},
  'projects': [
    {'id': 'p-annual', 'name': 'Annual Day', 'hue': 28, 'open': 3, 'overdue': 1, 'done': 2, 'total': 5},
  ],
  'people': [
    {'staff_id': 'staff-fk', 'name': 'Fatima Khan', 'open': 4, 'overdue': 1, 'done_week': 2},
    {'staff_id': 'staff-rv', 'name': 'Rahul Verma', 'open': 2, 'overdue': 0, 'done_week': 0},
  ],
  'due_soon': [_cardJson(), _cardJson(id: 't-12', taskNo: 12, stage: 'todo', dueOn: '2026-12-02', overdue: true)],
  'recent': [
    {
      'id': 'u2', 'task_id': 't-14', 'task_no': 14, 'title': 'Print the annual-day invitations',
      'kind': 'status', 'note': 'Started on the proofs.', 'author_name': 'Fatima Khan',
      'mine': false, 'to_status': 'In progress', 'to_stage': 'doing', 'progress': 40,
      'assignee_name': null, 'created_at': '2026-12-04T09:15:00+00:00',
    },
  ],
};

TaskUpdate _u(String kind, {String? note, String? from, String? to, int? progress, String? who}) =>
    TaskUpdate(
      id: 'x',
      kind: kind,
      note: note,
      fromStatus: from,
      toStatus: to,
      progress: progress,
      assigneeName: who,
    );

void main() {
  // `AppState.I` is read below, and it reaches for the binding.
  TestWidgetsFlutterBinding.ensureInitialized();

  group('mapping task_setup', () {
    final s = TaskData.parseSetup(_setupJson)!;

    test('reads who I am and what I may do', () {
      expect(s.me, 'staff-me');
      expect(s.uid, 'profile-me');
      expect(s.linked, isTrue);
      expect(s.canCreate, isTrue);
      expect(s.oversees, isFalse);
      expect(s.today, _today);
    });

    test('reads statuses, tolerating numbers in any shape', () {
      expect(s.statuses, hasLength(6));
      final doing = s.status('s-doing')!;
      expect(doing.label, 'In progress');
      expect(doing.stage, 'doing');
      expect(doing.sortOrder, 20);
      expect(doing.inUse, 2);
      expect(s.status('s-old')!.isActive, isFalse);
      expect(s.activeStatuses.map((x) => x.id), isNot(contains('s-old')));
    });

    test('reads projects with their teams and my place on them', () {
      final annual = s.project('p-annual')!;
      expect(annual.hue, 28);
      expect(annual.isCoordinator, isTrue);
      expect(annual.startsOn, DateTime(2026, 11, 20));
      expect(annual.members, hasLength(2));
      expect(annual.members.first.isCoordinator, isTrue);
      expect(s.project('p-naac')!.hue, 200, reason: 'a hue sent as a string still reads');
      expect(s.project('p-naac')!.myRole, isNull);
    });

    test('reads the staff list, login or not', () {
      expect(s.staff, hasLength(3));
      final rahul = s.person('staff-rv')!;
      expect(rahul.hasLogin, isFalse);
      expect(rahul.profileId, isNull);
      expect(rahul.sub, 'Driver');
      expect(rahul.initials, 'RV');
      expect(s.person('staff-fk')!.profileId, 'profile-fk');
    });

    test('a new task starts in the default status', () {
      expect(s.defaultStatus?.id, 's-todo');
      // With the default switched off, the first open "todo" stands in — the
      // fallback task_create itself uses.
      final noDefault = TaskData.parseSetup({
        ..._setupJson,
        'statuses': [
          {'id': 'a', 'label': 'Doing', 'stage': 'doing', 'is_default': false, 'is_active': true},
          {'id': 'b', 'label': 'Old default', 'stage': 'todo', 'is_default': true, 'is_active': false},
          {'id': 'c', 'label': 'Backlog', 'stage': 'todo', 'is_default': false, 'is_active': true},
        ],
      })!;
      expect(noDefault.defaultStatus?.id, 'c');
    });

    test('only live projects on my teams take a task, unless I oversee', () {
      expect(s.fileableProjects.map((p) => p.id), ['p-annual']);
      final over = TaskData.parseSetup({..._setupJson, 'oversees': true})!;
      expect(over.fileableProjects.map((p) => p.id), ['p-annual', 'p-naac'],
          reason: 'an overseer files anywhere live, never into an archived project');
    });

    test('an answer that is not an object is nothing, not a crash', () {
      expect(TaskData.parseSetup(null), isNull);
      expect(TaskData.parseSetup('nonsense'), isNull);
      expect(TaskData.parseSetup(jsonEncode(_setupJson))?.me, 'staff-me',
          reason: 'a JSON string is decoded rather than refused');
    });
  });

  group('mapping a task card', () {
    test('reads every field of task_card', () {
      final t = TaskData.parseList([_cardJson()]).single;
      expect(t.id, 't-14');
      expect(t.taskNo, 14);
      expect(t.number, 'T-14');
      expect(t.priority, 'high');
      expect(t.progress, 40, reason: 'progress arrives as 40.0');
      expect(t.statusText, 'In progress');
      expect(t.isOpen, isTrue);
      expect(t.startOn, DateTime(2026, 12, 1));
      expect(t.dueOn, DateTime(2026, 12, 7));
      expect(t.projectName, 'Annual Day');
      expect(t.projectHue, 28);
      expect(t.assigneeName, 'Fatima Khan');
      expect(t.creatorName, 'Priya Menon');
      expect(t.isGiven, isTrue);
      expect(t.isMine, isFalse);
      expect(t.notes, 3, reason: 'a count sent as a string still reads');
      expect(t.createdAt, isNotNull);
      expect(t.completedAt, isNull);
    });

    test('a task number sent as a string still reads', () {
      expect(TaskData.parseList([_cardJson(taskNo: '7')]).single.number, 'T-7');
    });

    test('a card from before 0647 asks for no updates', () {
      final t = TaskData.parseList([_cardJson()]).single;
      expect(t.reportEvery, isNull);
      expect(t.reportState, isNull);
      expect(t.reportOwed, isFalse);
    });

    test('reads the update a task asks for (0647)', () {
      final t = TaskData.parseList([
        {
          ..._cardJson(),
          'report_every': '2',
          'last_report_at': '2026-12-03T10:00:00+00:00',
          'next_report_on': '2026-12-05',
          'report_state': 'due',
        }
      ]).single;
      expect(t.reportEvery, 2, reason: 'sent as a string');
      expect(t.lastReportAt, isNotNull);
      expect(t.nextReportOn, DateTime(2026, 12, 5));
      expect(t.reportState, 'due');
      expect(t.reportOwed, isTrue);
      final odd = TaskData.parseList([
        {..._cardJson(), 'report_every': 0, 'report_state': 'weird'}
      ]).single;
      expect(odd.reportEvery, isNull, reason: '0 is none');
      expect(odd.reportState, isNull, reason: 'an unknown state is no state');
    });

    test('a list may arrive as a JSON string, or as nothing', () {
      expect(TaskData.parseList(jsonEncode([_cardJson(), _cardJson(id: 'b')])), hasLength(2));
      expect(TaskData.parseList(null), isEmpty);
      expect(TaskData.parseList({'not': 'a list'}), isEmpty);
    });
  });

  group('mapping task_detail', () {
    final d = TaskData.parseDetail(_detailJson)!;

    test('reads the task, its description and my standing', () {
      expect(d.task.number, 'T-14');
      expect(d.task.details, '300 copies, on the cream card stock.');
      expect(d.standing, 'creator');
      expect(d.canManage, isTrue);
      expect(d.canMove, isTrue);
      expect(d.canDelete, isTrue);
    });

    test('reads the trail oldest first, sided by author', () {
      expect(d.updates.map((u) => u.id), ['u1', 'u2']);
      expect(d.updates.first.mine, isTrue);
      expect(d.updates.first.line, 'created it for Fatima Khan');
      final moved = d.updates.last;
      expect(moved.mine, isFalse);
      expect(moved.authorName, 'Fatima Khan');
      expect(moved.line, 'moved it To do → In progress');
      expect(moved.body, 'Started on the proofs.');
      expect(moved.toStage, 'doing');
      expect(moved.progress, 40);
    });

    test('null is a task this login may not see', () {
      expect(TaskData.parseDetail(null), isNull);
      expect(TaskData.parseDetail({'standing': 'creator'}), isNull);
    });
  });

  group('mapping task_dashboard', () {
    final d = TaskData.parseDashboard(_dashJson)!;

    test('reads the three sets of counts', () {
      expect(d.mine.open, 4);
      expect(d.mine.overdue, 1);
      expect(d.mine.dueToday, 2);
      expect(d.mine.doneWeek, 5);
      expect(d.given.open, 6, reason: 'sent as a string');
      expect(d.given.doneWeek, 3, reason: 'sent as a double');
      expect(d.given.waiting, 1);
      expect(d.all.total, 23);
    });

    test('reads the breakdowns, the lists and the feed', () {
      expect(d.byStatus, hasLength(5));
      expect(d.byStatus[2].label, 'Waiting for the principal');
      expect(d.byPriority, {'low': 1, 'normal': 5, 'high': 3, 'urgent': 1});
      expect(d.projects.single.done, 2);
      expect(d.people.first.name, 'Fatima Khan');
      expect(d.dueSoon.map((t) => t.number), ['T-14', 'T-12']);
      expect(d.dueSoon.last.isOverdue, isTrue);
      final r = d.recent.single;
      expect(r.taskId, 't-14');
      expect(r.taskNo, 14);
      expect(r.title, 'Print the annual-day invitations');
      expect(r.line, 'moved it to In progress',
          reason: 'the feed carries no "from" status, so the line says only where it went');
    });

    test('missing sections read as empty, not as a crash', () {
      final bare = TaskData.parseDashboard({'today': _today})!;
      expect(bare.mine.open, 0);
      expect(bare.dueSoon, isEmpty);
      expect(bare.byPriority['urgent'], 0);
      expect(bare.reports, isEmpty);
      expect(bare.mine.reportDue, 0);
    });

    test('reads the updates owed (0647)', () {
      final d = TaskData.parseDashboard({
        'today': _today,
        'mine': {'report_due': 1},
        'given': {'report_late': '2'},
        'reports': [
          {..._cardJson(), 'report_every': 1, 'next_report_on': '2026-12-03', 'report_state': 'late'}
        ],
      })!;
      expect(d.mine.reportDue, 1);
      expect(d.given.reportLate, 2);
      expect(d.reports.single.reportState, 'late');
    });
  });

  group('stages and priorities', () {
    test('todo, doing and waiting are open; done and dropped are not', () {
      expect(isOpenStage('todo'), isTrue);
      expect(isOpenStage('doing'), isTrue);
      expect(isOpenStage('waiting'), isTrue);
      expect(isOpenStage('done'), isFalse);
      expect(isOpenStage('dropped'), isFalse);
    });

    test('a stage has a tone, and the five are told apart', () {
      expect(stageTone('todo'), Tone.neutral);
      expect(stageTone('doing'), Tone.info);
      expect(stageTone('waiting'), Tone.warning);
      expect(stageTone('done'), Tone.success);
      expect(stageTone('dropped'), Tone.destructive);
      expect({for (final s in ['todo', 'doing', 'waiting', 'done', 'dropped']) stageTone(s)},
          hasLength(5));
    });

    test('priorities read and colour as the web does', () {
      expect(taskPriorities, ['low', 'normal', 'high', 'urgent']);
      expect(priorityLabel('urgent'), 'Urgent');
      expect(priorityLabel('normal'), 'Normal');
      expect(priorityLabel('anything else'), 'Normal');
      expect(priorityTone('urgent'), Tone.destructive);
      expect(priorityTone('high'), Tone.warning);
      expect(priorityTone('low'), Tone.neutral);
    });
  });

  group('regular updates (0647), as the web says them', () {
    test('the frequency', () {
      expect(taskReportChoices, [0, 1, 2, 3, 7]);
      expect(reportEveryLabel(0), 'Not needed');
      expect(reportEveryLabel(null), 'Not needed');
      expect(reportEveryLabel(1), 'Every day');
      expect(reportEveryLabel(2), 'Every 2 days');
      expect(reportEveryLabel(7), 'Every week');
    });

    test('where the next update stands', () {
      expect(reportPhrase('due', DateTime(2026, 12, 5), _today), 'Update due today');
      expect(reportPhrase('late', DateTime(2026, 12, 3), _today), 'Update overdue since 3 Dec');
      expect(reportPhrase('late', DateTime(2026, 12, 3), _today, short: true), 'Update overdue');
      expect(reportPhrase('ok', DateTime(2026, 12, 6), _today), 'Next update tomorrow');
      expect(reportPhrase('ok', DateTime(2026, 12, 8), _today), 'Next update 8 Dec');
      expect(reportPhrase(null, null, _today), isNull);
    });
  });

  group('the due phrase, on the school\'s today', () {
    test('today, tomorrow and a date', () {
      expect(duePhrase(DateTime(2026, 12, 5), _today), 'Due today');
      expect(duePhrase(DateTime(2026, 12, 6), _today), 'Due tomorrow');
      expect(duePhrase(DateTime(2026, 12, 12), _today), 'Due 12 Dec');
      expect(duePhrase(DateTime(2027, 1, 3), _today), 'Due 3 Jan 2027',
          reason: 'a date in another year says which');
    });

    test('late open work says by how much', () {
      expect(duePhrase(DateTime(2026, 12, 4), _today), 'Overdue by 1 day');
      expect(duePhrase(DateTime(2026, 12, 2), _today), 'Overdue by 3 days');
    });

    test('finished work is never overdue', () {
      expect(duePhrase(DateTime(2026, 12, 2), _today, open: false), 'Due 2 Dec');
    });

    test('counts calendar days across a month end', () {
      expect(duePhrase(DateTime(2026, 4, 1), '2026-03-31'), 'Due tomorrow');
      expect(duePhrase(DateTime(2026, 2, 28), '2026-03-02'), 'Overdue by 2 days');
    });

    test('no due date is no phrase', () {
      expect(duePhrase(null, _today), isNull);
    });

    test('a date column parses as a calendar day', () {
      expect(parseDay('2026-12-05'), DateTime(2026, 12, 5));
      expect(parseDay('2026-12-05T00:00:00'), DateTime(2026, 12, 5));
      expect(parseDay(null), isNull);
      expect(parseDay('soon'), isNull);
    });
  });

  group('one line per update', () {
    test('each kind says what it did', () {
      expect(describeUpdate(_u('created', who: 'Fatima')), 'created it for Fatima');
      expect(describeUpdate(_u('created')), 'created it');
      expect(describeUpdate(_u('note', note: 'Done the first 100.')), 'added a note');
      expect(describeUpdate(_u('status', from: 'To do', to: 'In progress')),
          'moved it To do → In progress');
      expect(describeUpdate(_u('status', to: 'Done')), 'moved it to Done');
      expect(describeUpdate(_u('progress', progress: 40)), 'set progress to 40%');
      expect(describeUpdate(_u('assigned', who: 'Fatima')), 'reassigned it to Fatima');
      expect(describeUpdate(_u('assigned')), 'reassigned it');
      expect(describeUpdate(_u('edited', note: 'Due 12 Dec → 15 Dec 2026')),
          'edited: Due 12 Dec → 15 Dec 2026');
      expect(describeUpdate(_u('edited')), 'edited it');
    });

    test('an edit carries its note in the line, so it has no body', () {
      expect(_u('edited', note: 'Priority Normal → High').body, isNull);
      expect(_u('note', note: '  Called the printer.  ').body, 'Called the printer.');
      expect(_u('assigned', who: 'Asha', note: 'Priority Normal → High').body,
          'Priority Normal → High');
      expect(_u('note', note: '   ').body, isNull);
    });
  });

  group('the list query', () {
    test('sends only what is set, so the function\'s defaults apply', () {
      expect(const TaskQuery().toParams(), {'p_box': 'mine', 'p_stage': 'open'});
      expect(const TaskQuery(box: 'all', stage: null, search: '   ').toParams(), {'p_box': 'all'});
    });

    test('names every filter the way task_list does', () {
      expect(
        const TaskQuery(
          box: 'project',
          stage: 'closed',
          statusId: 's1',
          priority: 'urgent',
          projectId: 'p1',
          assigneeId: 'staff-1',
          assignerId: 'profile-1',
          due: 'overdue',
          search: ' T-12 ',
          limit: 50,
        ).toParams(),
        {
          'p_box': 'project',
          'p_stage': 'closed',
          'p_status': 's1',
          'p_priority': 'urgent',
          'p_project': 'p1',
          'p_assignee': 'staff-1',
          'p_assigner': 'profile-1',
          'p_due': 'overdue',
          'p_search': 'T-12',
          'p_limit': 50,
        },
      );
    });
  });

  group('a refusal', () {
    test('passes the migration\'s sentences through, 42501 included', () {
      expect(
          TaskData.reason(const PostgrestException(
              message: 'Only whoever created this task can delete it.', code: '42501')),
          'Only whoever created this task can delete it.');
      expect(
          TaskData.reason(
              const PostgrestException(message: 'Give the task a title.', code: 'P0001')),
          'Give the task a title.');
    });

    test('replaces a technical message with a human one', () {
      expect(
          TaskData.reason(const PostgrestException(
              message: 'permission denied for function task_setup', code: '42501')),
          'Your login is not allowed to do that here.');
      expect(
          TaskData.reason(const PostgrestException(
              message: 'Could not find the function public.task_setup without parameters '
                  'in the schema cache',
              code: 'PGRST202')),
          'Tasks is not switched on for this school yet.');
    });

    test('says the network, not the code, when the school is unreachable', () {
      expect(TaskData.reason(const SocketException('Failed host lookup')),
          contains('Could not reach the school'));
      expect(TaskData.reason(StateError('boom')), 'Something went wrong. Please try again.');
    });

    test('sees through package:http wrapping the socket error', () {
      // The words the emulator logged on 2026-12-07 when its DNS was down.
      expect(
          TaskData.reason(const _Wrapped(
              'ClientException with SocketException: Failed host lookup: '
              "'qyjgjphpeghjnsqvmqzj.supabase.co' (OS Error: No address associated "
              'with hostname, errno = 7), '
              'uri=https://qyjgjphpeghjnsqvmqzj.supabase.co/rest/v1/rpc/task_setup')),
          contains('Could not reach the school'));
      expect(TaskData.reason(const _Wrapped('ClientException: Connection reset by peer')),
          contains('Could not reach the school'));
    });
  });

  group('the doors', () {
    test('both addresses are governed by the tasks grant', () {
      expect(pageKeyForRoute('/staff/tasks'), 'tasks');
      expect(pageKeyForRoute('/tasks'), 'tasks');
    });

    test('a task push lands on the Tasks screen, not the bell', () {
      // The web writes `/tasks/<uuid>`. The app takes no id in a path, so the
      // id falls away to the module — the way `/helpdesk/<id>` lands on the
      // desk.
      expect(AppState.appRouteForLink('/tasks/0b778103-1111-4c2e-9f00-123456789abc'), '/tasks');
      expect(AppState.appRouteForLink('https://app.example/tasks/abc?from=push'), '/tasks');
    });
  });

  group('with no database', () {
    test('every call answers a sentence instead of throwing', () async {
      expect(AppState.I.client, isNull);
      expect((await TaskData.setup()).error, isNotNull);
      expect((await TaskData.list(const TaskQuery())).cards, isEmpty);
      expect((await TaskData.detail('t-1')).detail, isNull);
      expect((await TaskData.dashboard('me')).error, isNotNull);
      expect((await TaskData.create(title: 'x', assigneeId: 'y')).ok, isFalse);
      expect((await TaskData.postUpdate('t-1', note: 'x')).ok, isFalse);
      expect((await TaskData.edit('t-1', title: 'x', assigneeId: 'y')).ok, isFalse);
      expect(await TaskData.delete('t-1'), isNotNull);
      // And the bell, with nobody signed in, is a quiet no-op.
      await TaskData.ring('u-1');
    });
  });

  /* ──────────────────────────────────────────────────────────────────────────
   * The screens, drawn on a phone-sized window. Nothing else under test/
   * imports `task_screens.dart`, so this group is also what compiles it.
   * ────────────────────────────────────────────────────────────────────────── */
  group('the screens', () {
    void phone(WidgetTester tester) {
      tester.view.physicalSize = const Size(1080, 2340);
      tester.view.devicePixelRatio = 3.0;
      addTearDown(tester.view.reset);
    }

    Widget app(Widget home) => MaterialApp(theme: srTheme(Brightness.light), home: home);

    testWidgets('the module opens on its demo with no session, and does not hang',
        (tester) async {
      phone(tester);
      await tester.pumpWidget(app(const StaffTasksScreen()));
      await tester.pumpAndSettle();
      expect(find.text('Tasks'), findsWidgets);
      expect(find.text('Print the annual-day invitations'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('a task with no database says so, rather than spinning', (tester) async {
      phone(tester);
      await tester.pumpWidget(app(const TaskDetailScreen(taskId: 'nothing-here')));
      await tester.pumpAndSettle();
      expect(find.text('This task could not be opened'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsNothing);
    });

    testWidgets('the form draws from a setup it is handed', (tester) async {
      phone(tester);
      final setup = TaskData.parseSetup(_setupJson)!;
      await tester.pumpWidget(app(TaskFormScreen(setup: setup)));
      await tester.pumpAndSettle();
      expect(find.text('New task'), findsOneWidget);
      expect(find.text('WHAT NEEDS DOING'), findsOneWidget);
      expect(find.text('Choose somebody on the staff'), findsOneWidget);

      await tester.scrollUntilVisible(find.text('Create task'), 300,
          scrollable: find.byType(Scrollable).first);
      // Only the project this login is on is offered, never the archived one.
      expect(find.text('Annual Day'), findsOneWidget);
      expect(find.text('NAAC visit'), findsNothing);
      expect(find.text('Sports Day 2025'), findsNothing);
      // The status chips offer active statuses only.
      expect(find.text('Parked'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('editing prefills the form, and offers no starting status', (tester) async {
      phone(tester);
      final setup = TaskData.parseSetup(_setupJson)!;
      final task = TaskData.parseDetail(_detailJson)!.task;
      await tester.pumpWidget(app(TaskFormScreen(setup: setup, editing: task)));
      await tester.pumpAndSettle();
      expect(find.text('Edit T-14'), findsOneWidget);
      // Read off the controller: the field's hint is the same example sentence.
      expect(tester.widget<TextField>(find.byType(TextField).first).controller!.text,
          'Print the annual-day invitations');
      expect(tester.widget<TextField>(find.byType(TextField).at(1)).controller!.text,
          '300 copies, on the cream card stock.');
      expect(find.text('Fatima Khan'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Save changes'), 300,
          scrollable: find.byType(Scrollable).first);
      expect(find.text('STARTS AS'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('the form offers the update frequency, and keeps an odd one', (tester) async {
      phone(tester);
      final setup = TaskData.parseSetup(_setupJson)!;
      final task = TaskData.parseList([
        {..._cardJson(), 'report_every': 5}
      ]).single;
      await tester.pumpWidget(app(TaskFormScreen(setup: setup, editing: task)));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('PROGRESS UPDATES'), 200,
          scrollable: find.byType(Scrollable).first);
      for (final label in ['Not needed', 'Every day', 'Every 2 days', 'Every 3 days', 'Every week']) {
        expect(find.text(label), findsOneWidget, reason: label);
      }
      expect(find.text('Every 5 days'), findsOneWidget,
          reason: 'a frequency the chips do not offer stays choosable');
      expect(tester.takeException(), isNull);
    });

    testWidgets('an overdue update shows on the card, the head and the composer', (tester) async {
      phone(tester);
      final late = {
        ..._cardJson(),
        'is_mine': true,
        'report_every': 1,
        'last_report_at': null,
        'next_report_on': '2026-12-03',
        'report_state': 'late',
      };
      final t = TaskData.parseList([late]).single;
      await tester.pumpWidget(app(Scaffold(
        body: ListView(padding: const EdgeInsets.all(20), children: [
          TaskCardTile(task: t, today: _today),
          TaskHeaderCard(task: t, today: _today, standing: 'assignee'),
        ]),
      )));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('Update overdue'), findsOneWidget);
      expect(find.text('Every day · Update overdue since 3 Dec'), findsOneWidget);
      expect(find.text('None from you yet'), findsOneWidget);
    });

    testWidgets('the dashboard draws every section and opens what it counts',
        (tester) async {
      phone(tester);
      final dash = TaskData.parseDashboard(_dashJson)!;
      final tiles = <String>[];
      final opened = <String>[];
      await tester.pumpWidget(app(Scaffold(
        body: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: TaskDashboardBody(
            dash: dash,
            onTile: (box, stage, due) => tiles.add('$box/$stage/${due ?? '-'}'),
            onTask: opened.add,
          ),
        ),
      )));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      for (final heading in [
        'Given to me',
        'Assigned by me',
        'Due soon',
        'People you gave work to',
        'Projects',
        'Where the work stands',
        'Recent updates',
      ]) {
        expect(find.text(heading), findsOneWidget, reason: heading);
      }
      expect(find.text('Overdue by 3 days'), findsOneWidget);

      await tester.tap(find.text('Due today').first);
      expect(tiles, ['mine/open/today']);

      await tester.tap(find.text('On hold'));
      expect(tiles.last, 'assigned/waiting/-');

      await tester.ensureVisible(find.text('Fatima Khan moved it to In progress'));
      await tester.tap(find.text('Fatima Khan moved it to In progress'));
      expect(opened, ['t-14']);
    });

    testWidgets('a card and a trail draw on a phone without overflowing', (tester) async {
      phone(tester);
      final d = TaskData.parseDetail(_detailJson)!;
      await tester.pumpWidget(app(Scaffold(
        body: ListView(padding: const EdgeInsets.all(20), children: [
          TaskCardTile(task: d.task, today: _today),
          TaskCardTile(task: d.task, today: _today, showAssigner: true),
          TaskHeaderCard(task: d.task, today: _today, standing: d.standing),
          for (final u in d.updates) TaskUpdateBubble(update: u),
        ]),
      )));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('T-14 · For Fatima Khan'), findsOneWidget);
      expect(find.text('T-14 · From Priya Menon'), findsOneWidget);
      // Due 7 Dec on a school day of 5 Dec: a date on the cards, and the
      // weekday with it in the head.
      expect(find.text('Due 7 Dec'), findsNWidgets(2));
      expect(find.text('Mon 7 Dec'), findsOneWidget);
      expect(find.text('You assigned this'), findsOneWidget);
      // The list is lazy: the trail is below the fold until scrolled to.
      await tester.scrollUntilVisible(find.text('moved it To do → In progress'), 200,
          scrollable: find.byType(Scrollable).first);
      expect(find.text('moved it To do → In progress'), findsOneWidget);
      expect(find.text('Started on the proofs.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });
}

/// Stands in for package:http's ClientException, which supabase does not
/// export: only its words matter to [TaskData.reason].
class _Wrapped implements Exception {
  const _Wrapped(this.message);
  final String message;
  @override
  String toString() => message;
}
