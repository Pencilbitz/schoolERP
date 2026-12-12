/// Tasks: work one member of staff hands another, and the trail of updates on
/// it until it is done.
///
/// ── Where the rules live ──────────────────────────────────────────────────
/// Nowhere in this file. 0644 put every read and write behind `security
/// definer` functions over tables with no policies at all, so "who may see
/// this task" is answered once, by `task_standing()`, for the web and for this
/// app alike. Everything below is a call to one of those functions and a
/// tolerant reading of the JSON it hands back — ints that may arrive as num or
/// string, dates that arrive as `YYYY-MM-DD`, a missing key read as nothing.
///
/// What a caller may DO to one task comes back with the task (`can_manage`,
/// `can_move`, `can_delete`), so the screens draw only the controls the server
/// would accept rather than re-deriving the rule in Dart.
///
/// ── Refusals are sentences ────────────────────────────────────────────────
/// Every `raise exception` in 0644 is written for the person reading it —
/// "Only whoever created this task can delete it." — including the ones
/// raised with 42501. So [TaskData.reason] passes the server's own words
/// through, and only a TECHNICAL message (a policy name, a missing function)
/// is replaced with one of ours.
///
/// ── Who is told ───────────────────────────────────────────────────────────
/// Not the database. Each write returns the id of the update row it wrote, and
/// that id goes to the web's `/api/mobile/tasks/notify`, which rings the bell
/// and pushes to the phone — fire and forget, after the write has landed, the
/// way [AlertPing] and the chat's notify call already work.
library;

import 'dart:async' show TimeoutException, unawaited;
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'desk_data.dart' show ymd;
import 'portal_data.dart' show portalBaseUrl;
import 'theme.dart';

/* -------------------------------------------------------------------------- */
/* Small readers                                                              */
/* -------------------------------------------------------------------------- */

String _s(Object? v) => (v ?? '').toString();

String? _sOrNull(Object? v) {
  final s = (v ?? '').toString().trim();
  return s.isEmpty ? null : s;
}

/// An integer the JSON may hand back as an int, a double or a string.
int _int(Object? v, [int fallback = 0]) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse((v ?? '').toString().trim()) ?? fallback;
}

int? _intOrNull(Object? v) {
  if (v == null) return null;
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse(v.toString().trim());
}

bool _bool(Object? v) => v == true || v == 'true' || v == 't';

/// A timestamp, in the phone's own time.
DateTime? _stamp(Object? v) => DateTime.tryParse(_s(v))?.toLocal();

/// A JSON object, whether the client decoded it already or not.
Map<String, dynamic>? _map(Object? v) {
  if (v is Map) return v.cast<String, dynamic>();
  if (v is String && v.trim().startsWith('{')) {
    try {
      final d = jsonDecode(v);
      if (d is Map) return d.cast<String, dynamic>();
    } catch (_) {/* not JSON after all */}
  }
  return null;
}

/// A JSON array of objects; anything that is not an object is skipped.
List<Map<String, dynamic>> _rows(Object? v) {
  Object? list = v;
  if (v is String && v.trim().startsWith('[')) {
    try {
      list = jsonDecode(v);
    } catch (_) {
      return const [];
    }
  }
  if (list is! List) return const [];
  return [
    for (final r in list)
      if (r is Map) r.cast<String, dynamic>(),
  ];
}

const _months = [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/// A `date` column as a calendar day — local midnight, no zone to shift it.
DateTime? parseDay(Object? v) {
  final s = _s(v).trim();
  if (s.length < 10) return null;
  final d = DateTime.tryParse(s.substring(0, 10));
  return d == null ? null : DateTime(d.year, d.month, d.day);
}

/// Whole days from [from] to [to], counted on the calendar. UTC on purpose: a
/// local `difference` across a clock change is 23 or 25 hours, and `inDays`
/// would round one of them down to the wrong day.
int _daysBetween(DateTime from, DateTime to) => DateTime.utc(to.year, to.month, to.day)
    .difference(DateTime.utc(from.year, from.month, from.day))
    .inDays;

/// "12 Dec", with the year only when it is not [relativeTo]'s.
String dayLabel(DateTime d, [DateTime? relativeTo]) {
  final base = '${d.day} ${_months[d.month]}';
  return relativeTo != null && relativeTo.year != d.year ? '$base ${d.year}' : base;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers the screens share                                             */
/* -------------------------------------------------------------------------- */

/// todo, doing and waiting are open work; done and dropped are not. The only
/// split the dashboards and "overdue" read — a status's NAME is the school's.
bool isOpenStage(String stage) =>
    stage == 'todo' || stage == 'doing' || stage == 'waiting';

/// A status's colour, from what it MEANS rather than what it is called.
Tone stageTone(String stage) => switch (stage) {
      'doing' => Tone.info,
      'waiting' => Tone.warning,
      'done' => Tone.success,
      'dropped' => Tone.destructive,
      _ => Tone.neutral,
    };

/// What a stage is called when the school's own word is not to hand.
String stageLabel(String stage) => switch (stage) {
      'todo' => 'To do',
      'doing' => 'In progress',
      'waiting' => 'On hold',
      'done' => 'Done',
      'dropped' => 'Cancelled',
      _ => stage.isEmpty ? 'Open' : stage,
    };

const taskPriorities = ['low', 'normal', 'high', 'urgent'];

String priorityLabel(String p) => switch (p) {
      'urgent' => 'Urgent',
      'high' => 'High',
      'low' => 'Low',
      _ => 'Normal',
    };

Tone priorityTone(String p) => switch (p) {
      'urgent' => Tone.destructive,
      'high' => Tone.warning,
      'low' => Tone.neutral,
      _ => Tone.info,
    };

/// "Due today", "Due tomorrow", "Overdue by 3 days", "Due 12 Dec" — relative
/// to the SCHOOL's today (`task_setup().today`), never the phone's, so a phone
/// left on another timezone does not call a task late a day early.
///
/// A task that is no longer open is never "overdue": finished late is still
/// finished, and the dashboards count it the same way. Null when there is no
/// due date at all.
String? duePhrase(DateTime? due, String today, {bool open = true}) {
  if (due == null) return null;
  final now = DateTime.now();
  final t = parseDay(today) ?? DateTime(now.year, now.month, now.day);
  final d = _daysBetween(t, due);
  if (open && d < 0) return 'Overdue by ${-d} day${d == -1 ? '' : 's'}';
  if (d == 0) return 'Due today';
  if (d == 1) return 'Due tomorrow';
  return 'Due ${dayLabel(due, t)}';
}

/// The frequencies the form offers for "post an update every…" (0647). The
/// server takes any 1–30 days; 0 is "not asked", and on an edit it is how the
/// form says "stop asking".
const taskReportChoices = [0, 1, 2, 3, 7];

/// "Every day", "Every 2 days", "Every week" — or [none] when none is asked.
String reportEveryLabel(int? days, {String none = 'Not needed'}) {
  if (days == null || days <= 0) return none;
  if (days == 1) return 'Every day';
  if (days == 7) return 'Every week';
  return 'Every $days days';
}

/// Where the holder's next update stands, relative to the SCHOOL's today:
/// "Update due today", "Update overdue since 5 Dec", "Next update tomorrow".
/// Null when the task asks for none, or is closed (the server sends no state
/// for closed work). [short] is for a list card.
String? reportPhrase(String? state, DateTime? next, String today, {bool short = false}) {
  if (state == null || next == null) return null;
  final now = DateTime.now();
  final t = parseDay(today) ?? DateTime(now.year, now.month, now.day);
  if (state == 'late') return short ? 'Update overdue' : 'Update overdue since ${dayLabel(next, t)}';
  if (state == 'due') return 'Update due today';
  if (_daysBetween(t, next) == 1) return 'Next update tomorrow';
  return 'Next update ${dayLabel(next, t)}';
}

/// One line saying what an update did — the author is drawn beside it.
String describeUpdate(TaskUpdate u) {
  switch (u.kind) {
    case 'created':
      final who = u.assigneeName;
      return who == null ? 'created it' : 'created it for $who';
    case 'note':
      return 'added a note';
    case 'status':
      final to = u.toStatus ?? 'a new status';
      final from = u.fromStatus;
      return from == null ? 'moved it to $to' : 'moved it $from → $to';
    case 'progress':
      return u.progress == null ? 'updated the progress' : 'set progress to ${u.progress}%';
    case 'assigned':
      final who = u.assigneeName;
      return who == null ? 'reassigned it' : 'reassigned it to $who';
    case 'edited':
      final n = u.note?.trim();
      return (n == null || n.isEmpty) ? 'edited it' : 'edited: $n';
    default:
      return 'updated it';
  }
}

/// Where the caller stands on a task, said to them.
String standingLine(String standing) => switch (standing) {
      'oversight' => 'You oversee Tasks for the school',
      'creator' => 'You assigned this',
      'coordinator' => 'You coordinate its project',
      'assignee' => 'This one is yours to do',
      'member' => 'You are on its project team',
      _ => '',
    };

/* -------------------------------------------------------------------------- */
/* The shapes                                                                 */
/* -------------------------------------------------------------------------- */

class TaskStatus {
  const TaskStatus({
    required this.id,
    required this.label,
    required this.stage,
    this.sortOrder = 0,
    this.isDefault = false,
    this.isActive = true,
    this.inUse = 0,
  });

  final String id, label, stage;
  final int sortOrder, inUse;
  final bool isDefault, isActive;

  bool get isOpen => isOpenStage(stage);
}

class TaskMember {
  const TaskMember({required this.staffId, required this.name, required this.role});
  final String staffId, name, role;
  bool get isCoordinator => role == 'coordinator';
}

class TaskProject {
  const TaskProject({
    required this.id,
    required this.name,
    this.description,
    this.hue = 260,
    this.startsOn,
    this.endsOn,
    this.isArchived = false,
    this.myRole,
    this.openTasks = 0,
    this.totalTasks = 0,
    this.members = const [],
  });

  final String id, name;
  final String? description;
  final int hue, openTasks, totalTasks;
  final DateTime? startsOn, endsOn;
  final bool isArchived;

  /// 'coordinator', 'member', or null when this login is not on the team
  /// (an overseer sees every project, on the team or not).
  final String? myRole;
  final List<TaskMember> members;

  bool get isCoordinator => myRole == 'coordinator';
}

/// Somebody on the staff, as the assignee picker draws them.
class TaskPerson {
  const TaskPerson({
    required this.id,
    required this.name,
    this.profileId,
    this.sub,
    this.hasLogin = false,
  });

  /// The STAFF row's id — what a task is assigned to.
  final String id;

  /// The LOGIN's id — what "assigned by" filters on. Null without a login.
  final String? profileId;
  final String name;
  final String? sub;
  final bool hasLogin;

  String get initials {
    final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first.substring(0, 1).toUpperCase();
    return '${parts.first[0]}${parts.last[0]}'.toUpperCase();
  }
}

/// Everything a Tasks screen needs before it can draw a form or a filter.
class TaskSetup {
  const TaskSetup({
    required this.today,
    this.me,
    this.uid,
    this.linked = false,
    this.canCreate = false,
    this.oversees = false,
    this.statuses = const [],
    this.projects = const [],
    this.staff = const [],
  });

  /// This login's STAFF row, or null when it is not linked to one.
  final String? me;
  final String? uid;
  final bool linked, canCreate, oversees;

  /// The school's today, `YYYY-MM-DD`.
  final String today;
  final List<TaskStatus> statuses;
  final List<TaskProject> projects;
  final List<TaskPerson> staff;

  List<TaskStatus> get activeStatuses => [for (final s in statuses) if (s.isActive) s];

  /// Where a new task starts: the school's default, else its first open
  /// status — the same fallback `task_create` uses.
  TaskStatus? get defaultStatus {
    final active = activeStatuses;
    return active.where((s) => s.isDefault).firstOrNull ??
        active.where((s) => s.stage == 'todo').firstOrNull ??
        active.where((s) => s.isOpen).firstOrNull;
  }

  /// The projects a task may be filed under: live ones whose team this login
  /// is on — or every live one, for an overseer. `task_create` and
  /// `task_edit` refuse anything else.
  List<TaskProject> get fileableProjects => [
        for (final p in projects)
          if (!p.isArchived && (oversees || p.myRole != null)) p,
      ];

  TaskStatus? status(String? id) =>
      id == null ? null : statuses.where((s) => s.id == id).firstOrNull;

  TaskProject? project(String? id) =>
      id == null ? null : projects.where((p) => p.id == id).firstOrNull;

  TaskPerson? person(String? staffId) =>
      staffId == null ? null : staff.where((p) => p.id == staffId).firstOrNull;
}

/// One task, as a list draws it.
class TaskCard {
  const TaskCard({
    required this.id,
    required this.taskNo,
    required this.title,
    this.priority = 'normal',
    this.progress = 0,
    this.statusId = '',
    this.statusLabel = '',
    this.stage = 'todo',
    this.startOn,
    this.dueOn,
    this.projectId,
    this.projectName,
    this.projectHue,
    this.assignedTo,
    this.assigneeName,
    this.createdBy,
    this.creatorName,
    this.createdAt,
    this.updatedAt,
    this.completedAt,
    this.isOverdue = false,
    this.isMine = false,
    this.isGiven = false,
    this.notes = 0,
    this.details,
    this.reportEvery,
    this.lastReportAt,
    this.nextReportOn,
    this.reportState,
  });

  final String id, title, priority, statusId, statusLabel, stage;
  final int taskNo, progress, notes;
  final DateTime? startOn, dueOn, createdAt, updatedAt, completedAt;
  final String? projectId, projectName, assignedTo, assigneeName, createdBy, creatorName;
  final int? projectHue;
  final bool isOverdue, isMine, isGiven;

  /// The description — on a detail read only; a list leaves it out.
  final String? details;

  /// 0647: days between the updates the holder should post; null asks for none.
  final int? reportEvery;

  /// The holder's own last update.
  final DateTime? lastReportAt;

  /// The school day the next update is due — open work that asks for one only.
  final DateTime? nextReportOn;

  /// 'due' (today) · 'late' (the day passed without one) · 'ok' · null.
  final String? reportState;

  /// An update is owed now: due today or overdue.
  bool get reportOwed => reportState == 'due' || reportState == 'late';

  /// "T-12".
  String get number => 'T-$taskNo';
  bool get isOpen => isOpenStage(stage);
  String get statusText => statusLabel.isEmpty ? stageLabel(stage) : statusLabel;
}

/// One row of a task's trail — or of the dashboard's "recent" feed, which
/// carries the task's number and title as well.
class TaskUpdate {
  const TaskUpdate({
    required this.id,
    required this.kind,
    this.note,
    this.author,
    this.authorName,
    this.mine = false,
    this.fromStatus,
    this.toStatus,
    this.toStage,
    this.progress,
    this.assigneeName,
    this.createdAt,
    this.taskId,
    this.taskNo,
    this.title,
  });

  final String id, kind;
  final String? note, author, authorName, fromStatus, toStatus, toStage, assigneeName;
  final bool mine;
  final int? progress;
  final DateTime? createdAt;
  final String? taskId, title;
  final int? taskNo;

  /// The note to draw under the line — not for an edit, whose note IS the
  /// line ("edited: Due 12 Dec → 15 Dec 2026").
  String? get body {
    if (kind == 'edited') return null;
    final n = note?.trim();
    return (n == null || n.isEmpty) ? null : n;
  }

  String get line => describeUpdate(this);
}

/// One task, its trail, and what the caller may do to it.
class TaskDetail {
  const TaskDetail({
    required this.task,
    required this.standing,
    this.canManage = false,
    this.canMove = false,
    this.canDelete = false,
    this.updates = const [],
  });

  final TaskCard task;
  final String standing;
  final bool canManage, canMove, canDelete;

  /// Oldest first.
  final List<TaskUpdate> updates;
}

class TaskCounts {
  const TaskCounts({
    this.open = 0,
    this.overdue = 0,
    this.dueToday = 0,
    this.dueWeek = 0,
    this.waiting = 0,
    this.doneWeek = 0,
    this.total = 0,
    this.reportDue = 0,
    this.reportLate = 0,
  });

  final int open, overdue, dueToday, dueWeek, waiting, doneWeek, total;

  /// 0647. Mine: my updates due today or overdue. Given / all: overdue ones.
  final int reportDue, reportLate;
  static const zero = TaskCounts();
}

class TaskStatusCount {
  const TaskStatusCount({required this.id, required this.label, required this.stage, this.count = 0});
  final String id, label, stage;
  final int count;
}

class TaskProjectLoad {
  const TaskProjectLoad({
    required this.id,
    required this.name,
    this.hue = 260,
    this.open = 0,
    this.overdue = 0,
    this.done = 0,
    this.total = 0,
  });
  final String id, name;
  final int hue, open, overdue, done, total;
}

class TaskPersonLoad {
  const TaskPersonLoad({
    required this.staffId,
    required this.name,
    this.open = 0,
    this.overdue = 0,
    this.doneWeek = 0,
  });
  final String staffId, name;
  final int open, overdue, doneWeek;
}

class TaskDashboard {
  const TaskDashboard({
    required this.today,
    this.scope = 'me',
    this.oversees = false,
    this.linked = false,
    this.mine = TaskCounts.zero,
    this.given = TaskCounts.zero,
    this.all = TaskCounts.zero,
    this.byStatus = const [],
    this.byPriority = const {},
    this.projects = const [],
    this.people = const [],
    this.dueSoon = const [],
    this.reports = const [],
    this.recent = const [],
  });

  final String today, scope;
  final bool oversees, linked;
  final TaskCounts mine, given, all;
  final List<TaskStatusCount> byStatus;

  /// Open tasks per priority: urgent, high, normal, low.
  final Map<String, int> byPriority;
  final List<TaskProjectLoad> projects;
  final List<TaskPersonLoad> people;
  final List<TaskCard> dueSoon;

  /// 0647: updates owed — mine due today or overdue, anybody else's overdue.
  final List<TaskCard> reports;

  /// Newest first.
  final List<TaskUpdate> recent;
}

/// The filters on a list, as `task_list` takes them.
class TaskQuery {
  const TaskQuery({
    this.box = 'mine',
    this.stage = 'open',
    this.statusId,
    this.priority,
    this.projectId,
    this.assigneeId,
    this.assignerId,
    this.due,
    this.search,
    this.limit,
  });

  /// 'mine' · 'assigned' · 'project' (needs [projectId]) · 'all'.
  final String box;

  /// 'open' · 'closed' · one stage · null for every stage.
  final String? stage;
  final String? statusId, priority, projectId;

  /// A STAFF id.
  final String? assigneeId;

  /// A PROFILE id — whoever created it is a login, not a staff row.
  final String? assignerId;

  /// 'overdue' · 'today' · 'week' · 'none'.
  final String? due;
  final String? search;
  final int? limit;

  /// The RPC's arguments, with every unset one left out so the function's
  /// own default applies.
  Map<String, dynamic> toParams() {
    final q = search?.trim();
    return {
      'p_box': box,
      if (stage != null) 'p_stage': stage,
      if (statusId != null) 'p_status': statusId,
      if (priority != null) 'p_priority': priority,
      if (projectId != null) 'p_project': projectId,
      if (assigneeId != null) 'p_assignee': assigneeId,
      if (assignerId != null) 'p_assigner': assignerId,
      if (due != null) 'p_due': due,
      if (q != null && q.isNotEmpty) 'p_search': q,
      if (limit != null) 'p_limit': limit,
    };
  }
}

/// What a write answered: the new task's id and number on a create, the
/// update row it wrote, or the sentence it was refused with.
class TaskWrite {
  const TaskWrite({this.id, this.taskNo, this.updateId, this.stage, this.progress, this.error});
  const TaskWrite.failed(String this.error)
      : id = null,
        taskNo = null,
        updateId = null,
        stage = null,
        progress = null;

  final String? id, updateId, stage, error;
  final int? taskNo, progress;

  bool get ok => error == null;
  String? get number => taskNo == null ? null : 'T-$taskNo';
}

/* -------------------------------------------------------------------------- */
/* Mappers                                                                    */
/* -------------------------------------------------------------------------- */

TaskStatus _status(Map<String, dynamic> m) => TaskStatus(
      id: _s(m['id']),
      label: _s(m['label']),
      stage: _s(m['stage']).isEmpty ? 'todo' : _s(m['stage']),
      sortOrder: _int(m['sort_order']),
      isDefault: _bool(m['is_default']),
      isActive: m['is_active'] == null ? true : _bool(m['is_active']),
      inUse: _int(m['in_use']),
    );

TaskProject _project(Map<String, dynamic> m) => TaskProject(
      id: _s(m['id']),
      name: _s(m['name']),
      description: _sOrNull(m['description']),
      hue: _int(m['hue'], 260),
      startsOn: parseDay(m['starts_on']),
      endsOn: parseDay(m['ends_on']),
      isArchived: _bool(m['is_archived']),
      myRole: _sOrNull(m['my_role']),
      openTasks: _int(m['open_tasks']),
      totalTasks: _int(m['total_tasks']),
      members: [
        for (final r in _rows(m['members']))
          TaskMember(
            staffId: _s(r['staff_id']),
            name: _sOrNull(r['name']) ?? 'Somebody',
            role: _s(r['role']).isEmpty ? 'member' : _s(r['role']),
          ),
      ],
    );

TaskPerson _person(Map<String, dynamic> m) => TaskPerson(
      id: _s(m['id']),
      profileId: _sOrNull(m['profile_id']),
      name: _sOrNull(m['name']) ?? 'Unnamed',
      sub: _sOrNull(m['sub']),
      hasLogin: _bool(m['has_login']),
    );

TaskCard _card(Map<String, dynamic> m) => TaskCard(
      id: _s(m['id']),
      taskNo: _int(m['task_no']),
      title: _s(m['title']),
      priority: _s(m['priority']).isEmpty ? 'normal' : _s(m['priority']),
      progress: _int(m['progress']).clamp(0, 100),
      statusId: _s(m['status_id']),
      statusLabel: _s(m['status_label']),
      stage: _s(m['stage']).isEmpty ? 'todo' : _s(m['stage']),
      startOn: parseDay(m['start_on']),
      dueOn: parseDay(m['due_on']),
      projectId: _sOrNull(m['project_id']),
      projectName: _sOrNull(m['project_name']),
      projectHue: _intOrNull(m['project_hue']),
      assignedTo: _sOrNull(m['assigned_to']),
      assigneeName: _sOrNull(m['assignee_name']),
      createdBy: _sOrNull(m['created_by']),
      creatorName: _sOrNull(m['creator_name']),
      createdAt: _stamp(m['created_at']),
      updatedAt: _stamp(m['updated_at']),
      completedAt: _stamp(m['completed_at']),
      isOverdue: _bool(m['is_overdue']),
      isMine: _bool(m['is_mine']),
      isGiven: _bool(m['is_given']),
      notes: _int(m['notes']),
      details: _sOrNull(m['details']),
      reportEvery: (_intOrNull(m['report_every']) ?? 0) > 0 ? _intOrNull(m['report_every']) : null,
      lastReportAt: _stamp(m['last_report_at']),
      nextReportOn: parseDay(m['next_report_on']),
      reportState: switch (_sOrNull(m['report_state'])) {
        final s? when s == 'ok' || s == 'due' || s == 'late' => s,
        _ => null,
      },
    );

TaskUpdate _update(Map<String, dynamic> m) => TaskUpdate(
      id: _s(m['id']),
      kind: _s(m['kind']),
      note: _sOrNull(m['note']),
      author: _sOrNull(m['author']),
      authorName: _sOrNull(m['author_name']),
      mine: _bool(m['mine']),
      fromStatus: _sOrNull(m['from_status']),
      toStatus: _sOrNull(m['to_status']),
      toStage: _sOrNull(m['to_stage']),
      progress: _intOrNull(m['progress']),
      assigneeName: _sOrNull(m['assignee_name']),
      createdAt: _stamp(m['created_at']),
      taskId: _sOrNull(m['task_id']),
      taskNo: _intOrNull(m['task_no']),
      title: _sOrNull(m['title']),
    );

TaskCounts _counts(Object? v) {
  final m = _map(v);
  if (m == null) return TaskCounts.zero;
  return TaskCounts(
    open: _int(m['open']),
    overdue: _int(m['overdue']),
    dueToday: _int(m['due_today']),
    dueWeek: _int(m['due_week']),
    waiting: _int(m['waiting']),
    doneWeek: _int(m['done_week']),
    total: _int(m['total']),
    reportDue: _int(m['report_due']),
    reportLate: _int(m['report_late']),
  );
}

/* -------------------------------------------------------------------------- */
/* The calls                                                                  */
/* -------------------------------------------------------------------------- */

class TaskData {
  TaskData._();

  static SupabaseClient? get _c => AppState.I.client;

  static const _offline = 'The school is not connected yet. Try again in a moment.';

  /// What a person is told when a call is refused.
  ///
  /// 0644's refusals are sentences, 42501 included ("Only whoever created this
  /// task can delete it."), so the message is passed through as it stands.
  /// Only a technical one — a policy, a missing function — is replaced.
  static String reason(Object e) {
    if (e is PostgrestException) {
      final m = e.message.trim();
      // The functions are not on this database yet: an older school build.
      if (e.code == 'PGRST202' ||
          RegExp(r'could not find the function|does not exist', caseSensitive: false)
              .hasMatch(m)) {
        return 'Tasks is not switched on for this school yet.';
      }
      final technical = m.isEmpty ||
          RegExp(r'permission denied|row-level security|violates|syntax error|schema cache',
                  caseSensitive: false)
              .hasMatch(m);
      if (!technical) return m;
      if (e.code == '42501') return 'Your login is not allowed to do that here.';
      return 'Something went wrong. Please try again.';
    }
    if (e is SocketException ||
        e is TimeoutException ||
        e is HttpException ||
        _unreachable.hasMatch(e.toString())) {
      return 'Could not reach the school. Check the connection and try again.';
    }
    return 'Something went wrong. Please try again.';
  }

  /// A dropped connection as it actually arrives. package:http wraps the
  /// socket error in its own ClientException — "ClientException with
  /// SocketException: Failed host lookup: '….supabase.co'" — which is none of
  /// the dart:io types above, and supabase does not export the class. So it
  /// is recognised by its words; without this, a phone with no DNS was told
  /// "Something went wrong" when the cause was the network (2026-12-07).
  static final _unreachable = RegExp(
      r'SocketException|Failed host lookup|Network is unreachable|'
      r'Connection (refused|reset|closed|timed out)|HandshakeException',
      caseSensitive: false);

  /* ---------------------------- parsing ---------------------------------- */
  // Public so the tests run the same code the calls do, on a JSON sample.

  static TaskSetup? parseSetup(Object? raw) {
    final m = _map(raw);
    if (m == null) return null;
    return TaskSetup(
      me: _sOrNull(m['me']),
      uid: _sOrNull(m['uid']),
      linked: _bool(m['linked']),
      canCreate: _bool(m['can_create']),
      oversees: _bool(m['oversees']),
      today: _sOrNull(m['today']) ?? ymd(DateTime.now()),
      statuses: [for (final r in _rows(m['statuses'])) _status(r)],
      projects: [for (final r in _rows(m['projects'])) _project(r)],
      staff: [for (final r in _rows(m['staff'])) _person(r)],
    );
  }

  static List<TaskCard> parseList(Object? raw) => [for (final r in _rows(raw)) _card(r)];

  static TaskDetail? parseDetail(Object? raw) {
    final m = _map(raw);
    if (m == null) return null;
    final task = _map(m['task']);
    if (task == null) return null;
    return TaskDetail(
      task: _card(task),
      standing: _s(m['standing']),
      canManage: _bool(m['can_manage']),
      canMove: _bool(m['can_move']),
      canDelete: _bool(m['can_delete']),
      updates: [for (final r in _rows(m['updates'])) _update(r)],
    );
  }

  static TaskDashboard? parseDashboard(Object? raw) {
    final m = _map(raw);
    if (m == null) return null;
    final prio = _map(m['by_priority']) ?? const <String, dynamic>{};
    return TaskDashboard(
      today: _sOrNull(m['today']) ?? ymd(DateTime.now()),
      scope: _sOrNull(m['scope']) ?? 'me',
      oversees: _bool(m['oversees']),
      linked: _bool(m['linked']),
      mine: _counts(m['mine']),
      given: _counts(m['given']),
      all: _counts(m['all']),
      byStatus: [
        for (final r in _rows(m['by_status']))
          TaskStatusCount(
            id: _s(r['id']),
            label: _s(r['label']),
            stage: _s(r['stage']),
            count: _int(r['count']),
          ),
      ],
      byPriority: {for (final p in taskPriorities) p: _int(prio[p])},
      projects: [
        for (final r in _rows(m['projects']))
          TaskProjectLoad(
            id: _s(r['id']),
            name: _s(r['name']),
            hue: _int(r['hue'], 260),
            open: _int(r['open']),
            overdue: _int(r['overdue']),
            done: _int(r['done']),
            total: _int(r['total']),
          ),
      ],
      people: [
        for (final r in _rows(m['people']))
          TaskPersonLoad(
            staffId: _s(r['staff_id']),
            name: _sOrNull(r['name']) ?? 'Somebody',
            open: _int(r['open']),
            overdue: _int(r['overdue']),
            doneWeek: _int(r['done_week']),
          ),
      ],
      dueSoon: [for (final r in _rows(m['due_soon'])) _card(r)],
      reports: [for (final r in _rows(m['reports'])) _card(r)],
      recent: [for (final r in _rows(m['recent'])) _update(r)],
    );
  }

  /* ----------------------------- reads ----------------------------------- */

  /// Who I am, what I may do, the statuses, projects and staff list.
  static Future<({TaskSetup? setup, String? error})> setup() async {
    final c = _c;
    if (c == null) return (setup: null, error: _offline);
    try {
      final s = parseSetup(await c.rpc('task_setup'));
      if (s == null) return (setup: null, error: 'Tasks did not answer. Try again.');
      return (setup: s, error: null);
    } catch (e) {
      debugPrint('[tasks] setup failed: $e');
      return (setup: null, error: reason(e));
    }
  }

  static Future<({List<TaskCard> cards, String? error})> list(TaskQuery q) async {
    final c = _c;
    if (c == null) return (cards: const <TaskCard>[], error: _offline);
    try {
      final raw = await c.rpc('task_list', params: q.toParams());
      return (cards: parseList(raw), error: null);
    } catch (e) {
      debugPrint('[tasks] list failed: $e');
      return (cards: const <TaskCard>[], error: reason(e));
    }
  }

  /// One task. A null detail with no error means it is not this login's to
  /// see — deleted, or never theirs — which the function answers as nothing
  /// rather than as a refusal.
  static Future<({TaskDetail? detail, String? error})> detail(String taskId) async {
    final c = _c;
    if (c == null) return (detail: null, error: _offline);
    if (taskId.isEmpty) return (detail: null, error: null);
    try {
      final raw = await c.rpc('task_detail', params: {'p_task': taskId});
      return (detail: parseDetail(raw), error: null);
    } catch (e) {
      debugPrint('[tasks] detail failed: $e');
      return (detail: null, error: reason(e));
    }
  }

  /// 'me', or 'school' — which the function honours only for an overseer.
  static Future<({TaskDashboard? dashboard, String? error})> dashboard(String scope) async {
    final c = _c;
    if (c == null) return (dashboard: null, error: _offline);
    try {
      final raw = await c.rpc('task_dashboard', params: {'p_scope': scope});
      final d = parseDashboard(raw);
      if (d == null) return (dashboard: null, error: 'Tasks did not answer. Try again.');
      return (dashboard: d, error: null);
    } catch (e) {
      debugPrint('[tasks] dashboard failed: $e');
      return (dashboard: null, error: reason(e));
    }
  }

  /* ----------------------------- writes ---------------------------------- */

  static Future<TaskWrite> create({
    required String title,
    required String assigneeId,
    String? details,
    String priority = 'normal',
    DateTime? dueOn,
    DateTime? startOn,
    String? projectId,
    String? statusId,
    int? reportEvery,
  }) async {
    final c = _c;
    if (c == null) return const TaskWrite.failed(_offline);
    try {
      final raw = await c.rpc('task_create', params: {
        'p_title': title.trim(),
        'p_assignee': assigneeId,
        'p_priority': priority,
        if (details != null && details.trim().isNotEmpty) 'p_details': details.trim(),
        if (dueOn != null) 'p_due_on': ymd(dueOn),
        if (startOn != null) 'p_start_on': ymd(startOn),
        'p_project': ?projectId,
        'p_status': ?statusId,
        // Left out when none is asked, so a school whose database predates
        // 0647 can still take a task without a frequency.
        if (reportEvery != null && reportEvery > 0) 'p_report_every': reportEvery,
      });
      final m = _map(raw) ?? const <String, dynamic>{};
      final updateId = _sOrNull(m['update_id']);
      unawaited(ring(updateId));
      return TaskWrite(id: _sOrNull(m['id']), taskNo: _intOrNull(m['task_no']), updateId: updateId);
    } catch (e) {
      debugPrint('[tasks] create failed: $e');
      return TaskWrite.failed(reason(e));
    }
  }

  /// A status, a progress figure, a note — whichever are given, as one row
  /// of the trail. Pass only what changed.
  static Future<TaskWrite> postUpdate(
    String taskId, {
    String? statusId,
    int? progress,
    String? note,
  }) async {
    final c = _c;
    if (c == null) return const TaskWrite.failed(_offline);
    final text = note?.trim();
    try {
      final raw = await c.rpc('task_post_update', params: {
        'p_task': taskId,
        'p_status': ?statusId,
        if (progress != null) 'p_progress': progress.clamp(0, 100),
        if (text != null && text.isNotEmpty) 'p_note': text,
      });
      final m = _map(raw) ?? const <String, dynamic>{};
      final updateId = _sOrNull(m['update_id']);
      unawaited(ring(updateId));
      return TaskWrite(
        id: taskId,
        updateId: updateId,
        stage: _sOrNull(m['stage']),
        progress: _intOrNull(m['progress']),
      );
    } catch (e) {
      debugPrint('[tasks] update failed: $e');
      return TaskWrite.failed(reason(e));
    }
  }

  /// Change what the task IS. The WHOLE form goes back, every time: a null
  /// date or project here means "none", not "unchanged".
  ///
  /// The one exception is [reportEvery] (0647): null leaves the frequency as
  /// it is, 0 stops asking, 1–30 sets it. Pass it only when the form changed
  /// it, so an edit still works against a database that predates it.
  static Future<TaskWrite> edit(
    String taskId, {
    required String title,
    required String assigneeId,
    String? details,
    String priority = 'normal',
    DateTime? dueOn,
    DateTime? startOn,
    String? projectId,
    int? reportEvery,
  }) async {
    final c = _c;
    if (c == null) return const TaskWrite.failed(_offline);
    final d = details?.trim();
    try {
      final raw = await c.rpc('task_edit', params: {
        'p_task': taskId,
        'p_title': title.trim(),
        'p_assignee': assigneeId,
        'p_details': (d == null || d.isEmpty) ? null : d,
        'p_priority': priority,
        'p_due_on': dueOn == null ? null : ymd(dueOn),
        'p_start_on': startOn == null ? null : ymd(startOn),
        'p_project': projectId,
        'p_report_every': ?reportEvery,
      });
      final m = _map(raw) ?? const <String, dynamic>{};
      final updateId = _sOrNull(m['update_id']);
      unawaited(ring(updateId));
      return TaskWrite(id: taskId, updateId: updateId);
    } catch (e) {
      debugPrint('[tasks] edit failed: $e');
      return TaskWrite.failed(reason(e));
    }
  }

  /// Null on success, a sentence on refusal.
  static Future<String?> delete(String taskId) async {
    final c = _c;
    if (c == null) return _offline;
    try {
      await c.rpc('task_delete', params: {'p_task': taskId});
      return null;
    } catch (e) {
      debugPrint('[tasks] delete failed: $e');
      return reason(e);
    }
  }

  /* --------------------------- the bell ---------------------------------- */

  /// Ask the web to tell the other person about the update this phone just
  /// wrote — the bell and the push, decided server-side.
  ///
  /// Fire and forget, the way `chat_data`'s notify call is: the write has
  /// already landed, and a push that could not go is a line in the device
  /// log, never a toast. Every route under `/api/mobile` answers 200 with
  /// `ok`, so `ok` is what is read rather than the status code.
  static Future<void> ring(String? updateId) async {
    if (updateId == null || updateId.isEmpty) return;
    if (portalBaseUrl.isEmpty) return;
    final token = AppState.I.session?.accessToken;
    if (token == null || token.isEmpty) return;

    final base = portalBaseUrl.endsWith('/')
        ? portalBaseUrl.substring(0, portalBaseUrl.length - 1)
        : portalBaseUrl;
    const timeout = Duration(seconds: 15);
    final http = HttpClient()..connectionTimeout = timeout;
    try {
      final req = await http
          .openUrl('POST', Uri.parse('$base/api/mobile/tasks/notify'))
          .timeout(timeout);
      req.headers.set(HttpHeaders.acceptHeader, 'application/json');
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      req.headers.contentType = ContentType.json;
      req.write(jsonEncode({'updateId': updateId}));
      final res = await req.close().timeout(timeout);
      final text = await res.transform(utf8.decoder).join().timeout(timeout);
      final decoded = jsonDecode(text);
      if (decoded is! Map || decoded['ok'] != true) {
        debugPrint('[tasks] notify refused: ${decoded is Map ? decoded['message'] : res.statusCode}');
      }
    } catch (e) {
      debugPrint('[tasks] notify failed: $e');
    } finally {
      http.close(force: true);
    }
  }
}
