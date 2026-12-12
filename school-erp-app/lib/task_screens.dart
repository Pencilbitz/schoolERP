import 'dart:async';

import 'package:flutter/material.dart';

import 'app_state.dart';
import 'task_data.dart';
import 'theme.dart';
import 'widgets.dart';

final _app = AppState.I;

/* ==========================================================================
 * Tasks — staff hand each other work and follow it to done.
 *
 * Three screens: the module (a dashboard and three lists behind one lens
 * row), one task with its trail, and the form that creates or edits one.
 * Every rule about who may see or change a task is the database's (0644's
 * `task_standing`); these screens draw the controls a task's own flags allow
 * and show the server's sentence when something is refused anyway.
 *
 * Statuses and projects are SET UP on the web (Settings → Tasks) — a status
 * editor with stages, and a team picker with coordinators, are browser work.
 * The phone files work under them and moves it along.
 * ========================================================================== */

InputDecoration _field(SRColors c, String hint, {Widget? prefix}) => InputDecoration(
      hintText: hint,
      hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
      prefixIcon: prefix,
      filled: true,
      fillColor: c.canvas,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
      enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
      focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
    );

/// The lens chip the Tickets screen uses, with an optional colour dot.
Widget _chip(SRColors c, String label, bool on, VoidCallback onTap, {Color? dot}) =>
    GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: on ? c.brandSolid : c.hairline, width: 1.5),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          if (dot != null) ...[
            Container(
                width: 7, height: 7, decoration: BoxDecoration(color: dot, shape: BoxShape.circle)),
            const SizedBox(width: 6),
          ],
          Flexible(
            child: Text(label,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: 12, fontWeight: FontWeight.w600, color: on ? c.brandInk : c.muted)),
          ),
        ]),
      ),
    );

/// A project's colour, from the hue the web stores for it.
Color taskHueColor(int? hue) =>
    HSLColor.fromAHSL(1, ((hue ?? 260) % 360).toDouble(), 0.55, 0.5).toColor();

/// A status pill that cannot push its row off the screen: a school may name
/// a status "Waiting for the principal's signature".
Widget _statusPill(String label, String stage, {double maxWidth = 150}) => ConstrainedBox(
      constraints: BoxConstraints(maxWidth: maxWidth),
      child: FittedBox(
        fit: BoxFit.scaleDown,
        alignment: Alignment.centerRight,
        child: Pill(label, dot: true, tone: stageTone(stage)),
      ),
    );

const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _monthNames = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

String _when(DateTime? d) {
  if (d == null) return '';
  final now = DateTime.now();
  final sameDay = d.year == now.year && d.month == now.month && d.day == now.day;
  final hh = d.hour % 12 == 0 ? 12 : d.hour % 12;
  final mm = d.minute.toString().padLeft(2, '0');
  final ampm = d.hour < 12 ? 'am' : 'pm';
  if (sameDay) return '$hh:$mm $ampm';
  return '${d.day} ${_monthNames[d.month - 1]} · $hh:$mm $ampm';
}

String _initials(String name) {
  final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return '?';
  if (parts.length == 1) return parts.first.substring(0, 1).toUpperCase();
  return '${parts.first[0]}${parts.last[0]}'.toUpperCase();
}

void _sayIn(BuildContext context, String m) =>
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

Widget _spinner() =>
    const Center(child: Padding(padding: EdgeInsets.all(28), child: CircularProgressIndicator()));

Widget _rule(SRColors c) => Container(height: 1, color: c.hairline);

/// The module's empty and refused states: a bold line and a muted sentence.
class _Note extends StatelessWidget {
  const _Note(this.title, this.body, {this.action, this.onAction, this.accent});
  final String title, body;
  final String? action;
  final VoidCallback? onAction;
  final Tone? accent;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      accent: accent == null ? null : c.tone[accent],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
        const SizedBox(height: 6),
        Text(body, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
        if (action != null) ...[
          const SizedBox(height: 12),
          BrandButton(action!, ghost: true, icon: Icons.refresh, onTap: onAction),
        ],
      ]),
    );
  }
}

/// A thin progress bar.
class TaskBar extends StatelessWidget {
  const TaskBar({super.key, required this.value, this.tone = Tone.brand, this.height = 5});
  final double value;
  final Tone tone;
  final double height;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ClipRRect(
      borderRadius: BorderRadius.circular(99),
      child: Container(
        height: height,
        color: c.toneBg[Tone.neutral],
        child: FractionallySizedBox(
          alignment: Alignment.centerLeft,
          widthFactor: value.isNaN ? 0 : value.clamp(0.0, 1.0),
          child: Container(color: c.tone[tone]),
        ),
      ),
    );
  }
}

/// A project's dot and name.
class _ProjectTag extends StatelessWidget {
  const _ProjectTag(this.name, this.hue);
  final String name;
  final int? hue;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Container(
        width: 8,
        height: 8,
        decoration: BoxDecoration(color: taskHueColor(hue), shape: BoxShape.circle),
      ),
      const SizedBox(width: 5),
      Flexible(
        child: Text(name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: c.muted)),
      ),
    ]);
  }
}

Widget _meta(IconData icon, String text, Color color, {bool strong = false}) =>
    Row(mainAxisSize: MainAxisSize.min, children: [
      Icon(icon, size: 13, color: color),
      const SizedBox(width: 4),
      Flexible(
        child: Text(text,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
                fontSize: 11.5,
                fontWeight: strong ? FontWeight.w600 : FontWeight.w500,
                color: color)),
      ),
    ]);

/* ────────────────────────────── One card ──────────────────────────────── */

/// One task in a list.
///
/// [showAssigner] is for "My tasks", where every card is the reader's own and
/// the useful name is who GAVE it; every other list names who is doing it.
class TaskCardTile extends StatelessWidget {
  const TaskCardTile({
    super.key,
    required this.task,
    required this.today,
    this.onTap,
    this.showAssigner = false,
  });

  final TaskCard task;
  final String today;
  final VoidCallback? onTap;
  final bool showAssigner;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final t = task;
    final due = duePhrase(t.dueOn, today, open: t.isOpen);
    final late = t.isOpen && (t.isOverdue || (due?.startsWith('Overdue') ?? false));
    final who = showAssigner
        ? 'From ${t.creatorName ?? 'someone'}'
        : t.assigneeName == null
            ? 'Nobody holds it'
            : 'For ${t.assigneeName}';

    return SRCard(
      accent: late
          ? c.tone[Tone.destructive]
          : t.isOpen
              ? c.tone[stageTone(t.stage)]
              : null,
      onTap: onTap,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Text(t.title,
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w600,
                  height: 1.3,
                  color: t.isOpen ? c.ink : c.muted,
                  decoration: t.stage == 'dropped' ? TextDecoration.lineThrough : null,
                )),
          ),
          const SizedBox(width: 8),
          _statusPill(t.statusText, t.stage, maxWidth: 130),
        ]),
        const SizedBox(height: 5),
        Text('${t.number} · $who',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 11.5, color: c.faint)),
        const SizedBox(height: 9),
        Wrap(
          spacing: 10,
          runSpacing: 6,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            if (t.priority == 'high' || t.priority == 'urgent')
              Pill(priorityLabel(t.priority), tone: priorityTone(t.priority)),
            if (due != null)
              _meta(Icons.event, due, late ? c.tone[Tone.destructive]! : c.muted, strong: late),
            // 0647: only when an update is owed now; days away says nothing here.
            if (t.reportOwed)
              _meta(
                  Icons.edit_note,
                  reportPhrase(t.reportState, t.nextReportOn, today, short: true) ?? 'Update due',
                  c.tone[t.reportState == 'late' ? Tone.destructive : Tone.warning]!,
                  strong: true),
            if (t.projectName != null) _ProjectTag(t.projectName!, t.projectHue),
            if (t.notes > 0)
              _meta(Icons.chat_bubble_outline, '${t.notes}', c.faint),
          ],
        ),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(child: TaskBar(value: t.progress / 100, tone: stageTone(t.stage))),
          const SizedBox(width: 8),
          Text('${t.progress}%',
              style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: c.faint)),
        ]),
      ]),
    );
  }
}

/* ───────────────────────────── The dashboard ──────────────────────────── */

class _Stat {
  const _Stat(this.label, this.value, this.color, this.onTap);
  final String label;
  final int value;
  final Color color;
  final VoidCallback? onTap;
}

/// The dashboard lens, drawn from one `task_dashboard` read.
///
/// Every figure that names a list opens it: a tile opens the box it counts
/// with the matching filter, a person or project opens their tasks, a task or
/// an update opens the task.
class TaskDashboardBody extends StatelessWidget {
  const TaskDashboardBody({
    super.key,
    required this.dash,
    this.showMine = true,
    this.showGiven = true,
    this.onTile,
    this.onTask,
    this.onProject,
    this.onPerson,
  });

  final TaskDashboard dash;
  final bool showMine, showGiven;

  /// A tile was tapped: the box it counts, the stage and the due filter.
  final void Function(String box, String stage, String? due)? onTile;
  final ValueChanged<String>? onTask;
  final ValueChanged<TaskProjectLoad>? onProject;
  final ValueChanged<TaskPersonLoad>? onPerson;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final d = dash;
    final school = d.scope == 'school';
    final red = c.tone[Tone.destructive]!;
    final amber = c.tone[Tone.warning]!;
    final green = c.tone[Tone.success]!;

    void tile(String box, String stage, [String? due]) => onTile?.call(box, stage, due);

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (school) ...[
        _heading(c, 'Whole school', 'Every task, whoever holds it'),
        _statRow(c, [
          _Stat('Open', d.all.open, c.ink, () => tile('all', 'open')),
          _Stat('Overdue', d.all.overdue, d.all.overdue > 0 ? red : c.ink,
              () => tile('all', 'open', 'overdue')),
          _Stat('Done this week', d.all.doneWeek, green, () => tile('all', 'closed')),
          _Stat('All tasks', d.all.total, c.muted, () => tile('all', 'all')),
        ]),
        const SizedBox(height: 18),
      ],
      if (showMine) ...[
        _heading(c, 'Given to me'),
        _statRow(c, [
          _Stat('My open', d.mine.open, c.ink, () => tile('mine', 'open')),
          _Stat('Overdue', d.mine.overdue, d.mine.overdue > 0 ? red : c.ink,
              () => tile('mine', 'open', 'overdue')),
          _Stat('Due today', d.mine.dueToday, d.mine.dueToday > 0 ? amber : c.ink,
              () => tile('mine', 'open', 'today')),
          _Stat('Done this week', d.mine.doneWeek, green, () => tile('mine', 'closed')),
        ]),
        const SizedBox(height: 18),
      ],
      if (showGiven) ...[
        _heading(c, 'Assigned by me'),
        _statRow(c, [
          _Stat('Open', d.given.open, c.ink, () => tile('assigned', 'open')),
          _Stat('Overdue', d.given.overdue, d.given.overdue > 0 ? red : c.ink,
              () => tile('assigned', 'open', 'overdue')),
          _Stat('On hold', d.given.waiting, d.given.waiting > 0 ? amber : c.ink,
              () => tile('assigned', 'waiting')),
          _Stat('Done this week', d.given.doneWeek, green, () => tile('assigned', 'closed')),
        ]),
        const SizedBox(height: 18),
      ],
      // 0647: drawn only when an update is owed — an "all reported" card on
      // every visit would be furniture.
      if (d.reports.isNotEmpty) ...[
        _heading(
            c,
            'Progress updates',
            school
                ? '${d.all.reportLate} overdue across the school'
                : [
                    if (d.mine.reportDue > 0) '${d.mine.reportDue} owed by you',
                    if (d.given.reportLate > 0) '${d.given.reportLate} overdue from others',
                  ].join(' · ')),
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: Column(children: [
            for (final (i, t) in d.reports.indexed) ...[
              if (i > 0) _rule(c),
              _reportRow(c, t),
            ],
          ]),
        ),
        const SizedBox(height: 18),
      ],
      _heading(c, 'Due soon', 'Open work due in the next seven days'),
      if (d.dueSoon.isEmpty)
        _quiet(c, 'Nothing is due this week.')
      else
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: Column(children: [
            for (final (i, t) in d.dueSoon.indexed) ...[
              if (i > 0) _rule(c),
              _dueRow(c, t),
            ],
          ]),
        ),
      const SizedBox(height: 18),
      if (d.people.isNotEmpty) ...[
        _heading(c, school ? 'Who is carrying the work' : 'People you gave work to',
            'Open tasks per person'),
        _people(c),
        const SizedBox(height: 18),
      ],
      if (d.projects.isNotEmpty) ...[
        _heading(c, 'Projects'),
        _projects(c),
        const SizedBox(height: 18),
      ],
      if (d.byStatus.any((s) => s.count > 0)) ...[
        _heading(c, 'Where the work stands'),
        _statuses(c),
        const SizedBox(height: 18),
      ],
      _heading(c, 'Recent updates'),
      if (d.recent.isEmpty)
        _quiet(c, 'Nothing has moved yet.')
      else
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            for (final (i, u) in d.recent.indexed) ...[
              if (i > 0) _rule(c),
              _recentRow(c, u),
            ],
          ]),
        ),
    ]);
  }

  Widget _heading(SRColors c, String title, [String? sub]) => Padding(
        padding: const EdgeInsets.only(left: 2, bottom: 9),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
          if (sub != null) Text(sub, style: TextStyle(fontSize: 11.5, color: c.muted)),
        ]),
      );

  Widget _quiet(SRColors c, String text) => SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
        child: Text(text, style: TextStyle(fontSize: 12.5, color: c.muted)),
      );

  Widget _statRow(SRColors c, List<_Stat> stats) => SRCard(
        padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 4),
        child: IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            for (final (i, s) in stats.indexed) ...[
              if (i > 0) Container(width: 1, color: c.hairline),
              Expanded(
                child: GestureDetector(
                  onTap: s.onTap,
                  behavior: HitTestBehavior.opaque,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 4),
                    child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Text('${s.value}',
                          style: TextStyle(
                              fontSize: 20, fontWeight: FontWeight.w700, color: s.color)),
                      const SizedBox(height: 2),
                      Text(s.label,
                          textAlign: TextAlign.center,
                          maxLines: 2,
                          style: TextStyle(fontSize: 11, height: 1.2, color: c.muted)),
                    ]),
                  ),
                ),
              ),
            ],
          ]),
        ),
      );

  Widget _dueRow(SRColors c, TaskCard t) {
    final due = duePhrase(t.dueOn, dash.today, open: t.isOpen) ?? '';
    final late = t.isOverdue || due.startsWith('Overdue');
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTask == null ? null : () => onTask!(t.id),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(children: [
          Container(
            width: 4,
            height: 30,
            decoration: BoxDecoration(
              color: c.tone[late ? Tone.destructive : stageTone(t.stage)],
              borderRadius: BorderRadius.circular(99),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(t.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              Text('${t.number} · ${t.assigneeName ?? 'Nobody holds it'}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, color: c.faint)),
            ]),
          ),
          const SizedBox(width: 8),
          Text(due,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: late
                    ? c.tone[Tone.destructive]
                    : due == 'Due today'
                        ? c.tone[Tone.warning]
                        : c.muted,
              )),
        ]),
      ),
    );
  }

  /// One update owed (0647): whose it is, and since when.
  Widget _reportRow(SRColors c, TaskCard t) {
    final late = t.reportState == 'late';
    final who = t.isMine ? 'Yours to post' : 'From ${t.assigneeName ?? 'nobody'}';
    final last = t.lastReportAt == null ? 'no update yet' : 'last ${_when(t.lastReportAt)}';
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTask == null ? null : () => onTask!(t.id),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(children: [
          Container(
            width: 4,
            height: 30,
            decoration: BoxDecoration(
              color: c.tone[late ? Tone.destructive : Tone.warning],
              borderRadius: BorderRadius.circular(99),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(t.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              Text('${t.number} · $who · $last',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, color: c.faint)),
            ]),
          ),
          const SizedBox(width: 8),
          Text(reportPhrase(t.reportState, t.nextReportOn, dash.today, short: true) ?? '',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: c.tone[late ? Tone.destructive : Tone.warning],
              )),
        ]),
      ),
    );
  }

  Widget _people(SRColors c) {
    final most = dash.people.fold<int>(1, (m, p) => p.open > m ? p.open : m);
    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
      child: Column(children: [
        for (final (i, p) in dash.people.indexed) ...[
          if (i > 0) _rule(c),
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onPerson == null ? null : () => onPerson!(p),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Row(children: [
                Avatar(_initials(p.name), size: 30, hueShift: i % 3),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(p.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                    Text(
                        [
                          '${p.open} open',
                          if (p.overdue > 0) '${p.overdue} overdue',
                          if (p.doneWeek > 0) '${p.doneWeek} done this week',
                        ].join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: 11.5,
                            color: p.overdue > 0 ? c.tone[Tone.destructive] : c.muted)),
                  ]),
                ),
                const SizedBox(width: 10),
                SizedBox(
                  width: 64,
                  child: TaskBar(
                      value: p.open / most,
                      tone: p.overdue > 0 ? Tone.destructive : Tone.info),
                ),
              ]),
            ),
          ),
        ],
      ]),
    );
  }

  Widget _projects(SRColors c) => SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
        child: Column(children: [
          for (final (i, p) in dash.projects.indexed) ...[
            if (i > 0) _rule(c),
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: onProject == null ? null : () => onProject!(p),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 11),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Container(
                      width: 10,
                      height: 10,
                      decoration:
                          BoxDecoration(color: taskHueColor(p.hue), shape: BoxShape.circle),
                    ),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Text(p.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                    ),
                    Icon(Icons.chevron_right, size: 17, color: c.faint),
                  ]),
                  const SizedBox(height: 3),
                  Text(
                      [
                        '${p.open} open',
                        if (p.overdue > 0) '${p.overdue} overdue',
                        '${p.done} of ${p.total} done',
                      ].join(' · '),
                      style: TextStyle(
                          fontSize: 11.5,
                          color: p.overdue > 0 ? c.tone[Tone.destructive] : c.muted)),
                  const SizedBox(height: 7),
                  TaskBar(value: p.total == 0 ? 0 : p.done / p.total, tone: Tone.success),
                ]),
              ),
            ),
          ],
        ]),
      );

  Widget _statuses(SRColors c) {
    final shown = [for (final s in dash.byStatus) if (s.count > 0) s];
    final most = shown.fold<int>(1, (m, s) => s.count > m ? s.count : m);
    final prio = dash.byPriority;
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        for (final s in shown)
          Padding(
            padding: const EdgeInsets.only(bottom: 9),
            child: Row(children: [
              Expanded(
                flex: 5,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Pill(s.label, dot: true, tone: stageTone(s.stage)),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(flex: 4, child: TaskBar(value: s.count / most, tone: stageTone(s.stage))),
              SizedBox(
                width: 34,
                child: Text('${s.count}',
                    textAlign: TextAlign.right,
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              ),
            ]),
          ),
        if (prio.values.any((v) => v > 0)) ...[
          const SizedBox(height: 4),
          const KLabel('Open, by priority'),
          const SizedBox(height: 8),
          Wrap(spacing: 7, runSpacing: 7, children: [
            for (final p in taskPriorities.reversed)
              if ((prio[p] ?? 0) > 0) Pill('${priorityLabel(p)} · ${prio[p]}', tone: priorityTone(p)),
          ]),
        ],
      ]),
    );
  }

  Widget _recentRow(SRColors c, TaskUpdate u) {
    final who = u.mine ? 'You' : (u.authorName ?? 'Someone');
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: (onTask == null || u.taskId == null) ? null : () => onTask!(u.taskId!),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(
              [if (u.taskNo != null) 'T-${u.taskNo}', if (u.title != null) u.title!].join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
          const SizedBox(height: 2),
          Text('$who ${u.line}',
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, height: 1.35, color: c.muted)),
          if (u.body != null)
            Text('“${u.body}”',
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: 12, height: 1.35, fontStyle: FontStyle.italic, color: c.faint)),
          const SizedBox(height: 2),
          Text(_when(u.createdAt), style: TextStyle(fontSize: 10.5, color: c.faint)),
        ]),
      ),
    );
  }
}

/* ───────────────────────────── The module ─────────────────────────────── */

/// The filters a list is narrowed by, beyond its box and stage.
class _Filters {
  const _Filters({
    this.statusId,
    this.priority,
    this.projectId,
    this.personId,
    this.personName,
    this.due,
  });

  final String? statusId, priority, projectId, due;

  /// A PROFILE id on "My tasks" (who gave it), a STAFF id elsewhere (who
  /// holds it) — the two lists ask different questions about people.
  final String? personId, personName;

  int get count => [statusId, priority, projectId, personId, due].where((v) => v != null).length;

  _Filters withoutPerson() =>
      _Filters(statusId: statusId, priority: priority, projectId: projectId, due: due);

  _Filters withoutProject() => _Filters(
      statusId: statusId, priority: priority, personId: personId, personName: personName, due: due);
}

const _dueOptions = [
  ('overdue', 'Overdue'),
  ('today', 'Today'),
  ('week', 'This week'),
  ('none', 'No date'),
  // 0647: not a due date — the holder's next update, due today or overdue.
  ('report', 'Update due'),
];

/// `/staff/tasks`: the dashboard, my tasks, what I gave out, and — for an
/// overseer — everything.
class StaffTasksScreen extends StatefulWidget {
  const StaffTasksScreen({super.key});

  @override
  State<StaffTasksScreen> createState() => _StaffTasksScreenState();
}

class _StaffTasksScreenState extends State<StaffTasksScreen> {
  TaskSetup? _setup;
  String? _setupError;
  bool _booting = true;

  /// 'dash' · 'mine' · 'assigned' · 'all' · 'project'.
  String _lens = 'dash';
  ({String id, String name})? _project;

  TaskDashboard? _dash;
  String? _dashError;
  bool _dashLoading = false;
  String _scope = 'me';

  List<TaskCard> _cards = const [];
  String? _listError;
  bool _listLoading = false;

  /// 'open' · 'closed' · 'all' — or 'waiting', reached from the dashboard.
  String _stage = 'open';
  _Filters _filters = const _Filters();
  final _search = TextEditingController();
  Timer? _debounce;

  /// Drops an answer that arrives after the reader has moved on.
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) _boot();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _boot() async {
    setState(() {
      _booting = true;
      _setupError = null;
    });
    final r = await TaskData.setup();
    if (!mounted) return;
    setState(() {
      _setup = r.setup;
      _setupError = r.error;
      _booting = false;
    });
    if (r.setup != null) await _reload();
  }

  Future<void> _reload() => _lens == 'dash' ? _loadDash() : _loadList();

  Future<void> _loadDash() async {
    final seq = ++_seq;
    setState(() {
      _dashLoading = true;
      _dashError = null;
    });
    final r = await TaskData.dashboard(_scope);
    if (!mounted || seq != _seq) return;
    setState(() {
      _dash = r.dashboard ?? _dash;
      _dashError = r.error;
      _dashLoading = false;
    });
  }

  TaskQuery get _query {
    final f = _filters;
    final mine = _lens == 'mine';
    return TaskQuery(
      box: switch (_lens) {
        'assigned' => 'assigned',
        'all' => 'all',
        'project' => 'project',
        _ => 'mine',
      },
      stage: _stage == 'all' ? null : _stage,
      statusId: f.statusId,
      priority: f.priority,
      projectId: _lens == 'project' ? _project?.id : f.projectId,
      assigneeId: mine ? null : f.personId,
      assignerId: mine ? f.personId : null,
      due: f.due,
      search: _search.text,
    );
  }

  Future<void> _loadList() async {
    final seq = ++_seq;
    setState(() {
      _listLoading = true;
      _listError = null;
    });
    final r = await TaskData.list(_query);
    if (!mounted || seq != _seq) return;
    setState(() {
      _cards = r.cards;
      _listError = r.error;
      _listLoading = false;
    });
  }

  void _setLens(
    String lens, {
    String? stage,
    _Filters? filters,
    ({String id, String name})? project,
  }) {
    _debounce?.cancel();
    setState(() {
      var f = filters ?? _filters;
      // "Who" means the giver on My tasks and the holder everywhere else.
      if ((lens == 'mine') != (_lens == 'mine')) f = f.withoutPerson();
      if (lens == 'project') f = f.withoutProject();
      if (filters != null) _search.clear();
      if (lens != _lens) _cards = const [];
      _lens = lens;
      _filters = f;
      if (stage != null) _stage = stage;
      _project = lens == 'project' ? (project ?? _project) : null;
    });
    _reload();
  }

  void _onSearch(String _) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () {
      if (mounted) _loadList();
    });
  }

  Future<void> _open(String taskId) async {
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => TaskDetailScreen(taskId: taskId, setup: _setup),
    ));
    // It may have moved, been reassigned or been deleted while open.
    if (mounted) await _reload();
  }

  Future<void> _new() async {
    final made = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => TaskFormScreen(setup: _setup)),
    );
    if (made == true && mounted) await _reload();
  }

  Future<void> _openFilters(TaskSetup s) async {
    final picked = await showModalBottomSheet<_Filters>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _FilterSheet(
        setup: s,
        initial: _filters,
        byGiver: _lens == 'mine',
        showProject: _lens != 'project',
      ),
    );
    if (picked == null || !mounted) return;
    setState(() {
      _filters = picked;
      // A status names its own stage; the Open/Done split would only hide it.
      if (picked.statusId != null) _stage = 'all';
    });
    await _loadList();
  }

  void _clearFilters() {
    _search.clear();
    setState(() => _filters = const _Filters());
    _loadList();
  }

  String get _sub {
    if (_booting) return 'Loading…';
    final s = _setup;
    if (s == null) return 'Not open';
    final d = _dash;
    if (d != null) {
      final parts = [
        if (s.linked) '${d.mine.open} open for you',
        if (s.canCreate || d.given.total > 0) '${d.given.open} you gave',
      ];
      if (parts.isNotEmpty) return parts.join(' · ');
    }
    return 'Work staff hand each other';
  }

  @override
  Widget build(BuildContext context) {
    if (_app.isShowroom) return _showroom(context);

    final c = context.sr;
    final s = _setup;
    return SRScaffold(
      header: PageHead(
        title: 'Tasks',
        sub: _sub,
        glyph: 'forms',
        trailing: s == null
            ? null
            : GestureDetector(
                onTap: _reload,
                child: Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(
                    color: c.card,
                    borderRadius: BorderRadius.circular(11),
                    border: Border.all(color: c.hairline),
                  ),
                  child: Icon(Icons.refresh, size: 18, color: c.muted),
                ),
              ),
      ),
      dock: staffDock,
      children: [
        if (_booting)
          _spinner()
        else if (s == null)
          _Note('Tasks could not open', _setupError ?? 'Something went wrong. Please try again.',
              action: 'Try again', onAction: _boot)
        else ...[
          if (s.canCreate) ...[
            BrandButton('New task', icon: Icons.add, onTap: _new),
            const SizedBox(height: 14),
          ],
          _lensRow(c, s),
          const SizedBox(height: 14),
          if (_lens == 'dash') ..._dashBlocks(c, s) else ..._listBlocks(c, s),
        ],
      ],
    );
  }

  Widget _lensRow(SRColors c, TaskSetup s) => SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
        child: Wrap(spacing: 8, runSpacing: 8, children: [
          for (final (key, label) in [
            ('dash', 'Dashboard'),
            ('mine', 'My tasks'),
            ('assigned', 'Assigned by me'),
            if (s.oversees) ('all', 'Everything'),
          ])
            _chip(c, label, key == _lens, () => _setLens(key)),
          if (_lens == 'project' && _project != null)
            GestureDetector(
              onTap: () => _setLens('dash'),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                decoration: BoxDecoration(
                  color: c.toneBg[Tone.brand],
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: c.brandSolid, width: 1.5),
                ),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Flexible(
                    child: Text(_project!.name,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
                  ),
                  const SizedBox(width: 5),
                  Icon(Icons.close, size: 14, color: c.brandInk),
                ]),
              ),
            ),
        ]),
      );

  Widget _notLinked(SRColors c, TaskSetup s) => _Note(
        'This login is not linked to a staff record',
        'Tasks are given to people on the staff list, so nothing can be given to '
            'this login and My tasks stays empty. The office links a login to its '
            'staff record on the web, under Staff.'
            '${s.canCreate ? ' You can still hand work out and follow it under Assigned by me.' : ''}',
        accent: Tone.warning,
      );

  List<Widget> _dashBlocks(SRColors c, TaskSetup s) {
    final d = _dash;
    return [
      if (s.oversees) ...[
        // A Wrap, never a Row: `_chip` holds a Flexible, which needs the
        // bounded width a Wrap gives each child.
        Wrap(spacing: 7, runSpacing: 7, crossAxisAlignment: WrapCrossAlignment.center, children: [
          Padding(
            padding: const EdgeInsets.only(right: 2),
            child: Text('Show', style: TextStyle(fontSize: 12, color: c.muted)),
          ),
          _chip(c, 'Mine', _scope == 'me', () {
            if (_scope == 'me') return;
            setState(() => _scope = 'me');
            _loadDash();
          }),
          _chip(c, 'Whole school', _scope == 'school', () {
            if (_scope == 'school') return;
            setState(() => _scope = 'school');
            _loadDash();
          }),
        ]),
        const SizedBox(height: 14),
      ],
      if (!s.linked) ...[
        _notLinked(c, s),
        const SizedBox(height: 14),
      ],
      if (d == null && _dashLoading)
        _spinner()
      else if (d == null)
        _Note('The dashboard could not be read',
            _dashError ?? 'Something went wrong. Please try again.',
            action: 'Try again', onAction: _loadDash)
      else ...[
        if (_dashError != null) ...[
          Text(_dashError!, style: TextStyle(fontSize: 12, color: c.tone[Tone.destructive])),
          const SizedBox(height: 10),
        ],
        if (_dashLoading) ...[
          const LinearProgressIndicator(minHeight: 2),
          const SizedBox(height: 10),
        ],
        TaskDashboardBody(
          dash: d,
          showMine: s.linked,
          showGiven: s.canCreate || d.given.total > 0,
          onTile: (box, stage, due) {
            if (box == 'all' && !s.oversees) return;
            _setLens(box, stage: stage, filters: _Filters(due: due));
          },
          onTask: _open,
          onProject: (p) => _setLens('project', stage: 'open', project: (id: p.id, name: p.name)),
          onPerson: (p) {
            final box = d.scope == 'school' ? 'all' : 'assigned';
            _setLens(box,
                stage: 'open', filters: _Filters(personId: p.staffId, personName: p.name));
          },
        ),
      ],
      if (s.oversees) ...[
        const SizedBox(height: 16),
        Center(
          child: Text('Statuses and projects are set up on the web, Settings → Tasks.',
              textAlign: TextAlign.center, style: TextStyle(fontSize: 11.5, color: c.faint)),
        ),
      ],
    ];
  }

  (String, String) _emptyLine(TaskSetup s) {
    if (_filters.count > 0 || _search.text.trim().isNotEmpty) {
      return ('No task matches', 'Clear a filter or the search to see more.');
    }
    final closed = _stage == 'closed';
    final waiting = _stage == 'waiting';
    return switch (_lens) {
      'mine' => (
          closed
              ? 'Nothing finished yet'
              : waiting
                  ? 'Nothing of yours is on hold'
                  : 'Nothing on your plate',
          'When a colleague hands you a task it appears here, and this phone is told.',
        ),
      'assigned' => (
          closed
              ? 'Nothing you gave is finished yet'
              : waiting
                  ? 'Nothing you gave is on hold'
                  : 'Nothing you gave is open',
          s.canCreate
              ? 'Tap New task to give a colleague a piece of work and follow it to done.'
              : 'Your role can follow tasks but not hand them out.',
        ),
      'project' => (
          closed ? 'Nothing finished in this project' : 'No open tasks in this project',
          'Tasks filed under ${_project?.name ?? 'this project'} show here.',
        ),
      _ => (
          closed ? 'Nothing finished yet' : 'No open tasks in the school',
          'Every task in the school shows here, whoever holds it.',
        ),
    };
  }

  List<Widget> _listBlocks(SRColors c, TaskSetup s) {
    if (_lens == 'mine' && !s.linked) return [_notLinked(c, s)];

    final active = _filters.count + (_search.text.trim().isEmpty ? 0 : 1);
    final stages = [
      ('open', 'Open'),
      ('closed', 'Done'),
      ('all', 'All'),
      if (_stage == 'waiting') ('waiting', 'On hold'),
    ];
    final (emptyTitle, emptyBody) = _emptyLine(s);

    return [
      SRCard(
        padding: const EdgeInsets.fromLTRB(12, 11, 12, 11),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final (key, label) in stages)
              _chip(c, label, key == _stage, () {
                if (key == _stage) return;
                setState(() => _stage = key);
                _loadList();
              }),
          ]),
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: TextField(
                controller: _search,
                onChanged: _onSearch,
                textInputAction: TextInputAction.search,
                style: const TextStyle(fontSize: 13.5),
                decoration: _field(c, 'Search a title or T-12',
                    prefix: Icon(Icons.search, size: 18, color: c.faint)),
              ),
            ),
            const SizedBox(width: 8),
            GestureDetector(
              onTap: () => _openFilters(s),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
                decoration: BoxDecoration(
                  color: _filters.count > 0 ? c.toneBg[Tone.brand] : c.card,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                      color: _filters.count > 0 ? c.brandSolid : c.hairline, width: 1.2),
                ),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Icon(Icons.tune, size: 17, color: _filters.count > 0 ? c.brandInk : c.muted),
                  const SizedBox(width: 6),
                  Text(_filters.count > 0 ? 'Filters · ${_filters.count}' : 'Filters',
                      style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: _filters.count > 0 ? c.brandInk : c.muted)),
                ]),
              ),
            ),
          ]),
          if (active > 0) ...[
            const SizedBox(height: 9),
            Row(children: [
              Expanded(
                child: Text(
                    [
                      if (_filters.personName != null)
                        _lens == 'mine'
                            ? 'from ${_filters.personName}'
                            : 'for ${_filters.personName}',
                      if (_filters.due != null)
                        _dueOptions.firstWhere((o) => o.$1 == _filters.due).$2.toLowerCase(),
                      if (_filters.priority != null) priorityLabel(_filters.priority!).toLowerCase(),
                      if (_filters.statusId != null)
                        s.status(_filters.statusId)?.label ?? 'one status',
                      if (_filters.projectId != null)
                        s.project(_filters.projectId)?.name ?? 'one project',
                      if (_search.text.trim().isNotEmpty) '“${_search.text.trim()}”',
                    ].join(' · '),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11.5, color: c.muted)),
              ),
              GestureDetector(
                onTap: _clearFilters,
                child: Padding(
                  padding: const EdgeInsets.only(left: 10),
                  child: Text('Clear',
                      style: TextStyle(
                          fontSize: 12, fontWeight: FontWeight.w700, color: c.brandInk)),
                ),
              ),
            ]),
          ],
        ]),
      ),
      const SizedBox(height: 14),
      if (_listLoading && _cards.isEmpty)
        _spinner()
      else if (_listError != null)
        _Note('The tasks could not be read', _listError!, action: 'Try again', onAction: _loadList)
      else if (_cards.isEmpty)
        _Note(emptyTitle, emptyBody)
      else ...[
        if (_listLoading) ...[
          const LinearProgressIndicator(minHeight: 2),
          const SizedBox(height: 10),
        ],
        for (final t in _cards) ...[
          TaskCardTile(
            task: t,
            today: s.today,
            showAssigner: _lens == 'mine',
            onTap: () => _open(t.id),
          ),
          const SizedBox(height: 12),
        ],
        if (_cards.length >= 300)
          Text('The first 300 are shown. Narrow them with a filter or the search.',
              style: TextStyle(fontSize: 11.5, color: c.faint)),
      ],
    ];
  }

  /// The showroom: no session, so no school to read a task from. A few
  /// still examples of what the module holds, and nothing to tap through to.
  Widget _showroom(BuildContext context) {
    final c = context.sr;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final todayText =
        '${today.year.toString().padLeft(4, '0')}-${today.month.toString().padLeft(2, '0')}-${today.day.toString().padLeft(2, '0')}';
    final samples = [
      TaskCard(
        id: 'demo-1',
        taskNo: 14,
        title: 'Print the annual-day invitations',
        priority: 'high',
        progress: 40,
        statusLabel: 'In progress',
        stage: 'doing',
        dueOn: today.add(const Duration(days: 2)),
        projectName: 'Annual Day',
        projectHue: 28,
        assigneeName: 'Fatima Khan',
        creatorName: 'Priya Menon',
        notes: 3,
      ),
      TaskCard(
        id: 'demo-2',
        taskNo: 12,
        title: 'Collect the Class 8 science project files',
        priority: 'normal',
        progress: 0,
        statusLabel: 'To do',
        stage: 'todo',
        dueOn: today.subtract(const Duration(days: 1)),
        isOverdue: true,
        assigneeName: 'Rahul Verma',
        creatorName: 'Priya Menon',
      ),
      TaskCard(
        id: 'demo-3',
        taskNo: 9,
        title: 'Book the hall for the NAAC visit',
        priority: 'urgent',
        progress: 100,
        statusLabel: 'Done',
        stage: 'done',
        dueOn: today,
        projectName: 'NAAC visit',
        projectHue: 200,
        assigneeName: 'Anil Kumar',
        creatorName: 'Priya Menon',
        notes: 2,
      ),
    ];
    return SRScaffold(
      header: const PageHead(title: 'Tasks', sub: 'Demo data · 2 open', glyph: 'forms'),
      dock: staffDock,
      children: [
        SRCard(
          padding: const EdgeInsets.symmetric(vertical: 13),
          child: Row(children: [
            for (final (i, (label, value, tone)) in const [
              ('Open', '2', Tone.brand),
              ('Overdue', '1', Tone.destructive),
              ('Due today', '0', Tone.warning),
              ('Done this week', '1', Tone.success),
            ].indexed) ...[
              if (i > 0) Container(width: 1, height: 40, color: c.hairline),
              Expanded(
                child: Column(children: [
                  Text(value,
                      style: TextStyle(
                          fontSize: 20, fontWeight: FontWeight.w700, color: c.tone[tone])),
                  Text(label,
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 11, color: c.muted)),
                ]),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 14),
        for (final t in samples) ...[
          TaskCardTile(task: t, today: todayText),
          const SizedBox(height: 12),
        ],
        Center(
          child: Text(
              'Demo data. Signed in, staff hand each other work here and follow it to done.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: c.faint)),
        ),
      ],
    );
  }
}

/* ─────────────────────────── The filter sheet ─────────────────────────── */

class _FilterSheet extends StatefulWidget {
  const _FilterSheet({
    required this.setup,
    required this.initial,
    required this.byGiver,
    required this.showProject,
  });

  final TaskSetup setup;
  final _Filters initial;

  /// On My tasks the person is who GAVE it (a login); elsewhere, who holds it.
  final bool byGiver;
  final bool showProject;

  @override
  State<_FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends State<_FilterSheet> {
  late String? _status = widget.initial.statusId;
  late String? _priority = widget.initial.priority;
  late String? _project = widget.initial.projectId;
  late String? _personId = widget.initial.personId;
  late String? _personName = widget.initial.personName;
  late String? _due = widget.initial.due;

  _Filters get _now => _Filters(
        statusId: _status,
        priority: _priority,
        projectId: widget.showProject ? _project : null,
        personId: _personId,
        personName: _personName,
        due: _due,
      );

  Future<void> _pickPerson() async {
    final s = widget.setup;
    final people = widget.byGiver ? [for (final p in s.staff) if (p.profileId != null) p] : s.staff;
    final picked = await pickTaskPerson(
      context,
      people,
      title: widget.byGiver ? 'Given by' : 'Given to',
      selectedId: widget.byGiver
          ? people.where((p) => p.profileId == _personId).firstOrNull?.id
          : _personId,
      me: s.me,
    );
    if (picked == null || !mounted) return;
    setState(() {
      _personId = widget.byGiver ? picked.profileId : picked.id;
      _personName = picked.name;
    });
  }

  Widget _group(SRColors c, String label, List<Widget> chips) => Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          KLabel(label),
          const SizedBox(height: 8),
          Wrap(spacing: 7, runSpacing: 7, children: chips),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final s = widget.setup;
    final statuses = [for (final st in s.statuses) if (st.isActive || st.id == _status) st];
    final projects = [for (final p in s.projects) if (!p.isArchived || p.id == _project) p];

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: SafeArea(
          top: false,
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Center(
              child: Container(
                width: 38,
                height: 4,
                decoration:
                    BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
              ),
            ),
            const SizedBox(height: 14),
            Row(children: [
              const Expanded(
                child: Text('Filters', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
              ),
              GestureDetector(
                onTap: () => Navigator.of(context).pop(),
                child: Icon(Icons.close, size: 20, color: c.faint),
              ),
            ]),
            const SizedBox(height: 14),
            Flexible(
              child: SingleChildScrollView(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  _group(c, widget.byGiver ? 'Given by' : 'Given to', [
                    _chip(c, _personName ?? 'Anybody', _personId != null, _pickPerson),
                    if (_personId != null)
                      _chip(c, 'Anybody', false, () => setState(() {
                            _personId = null;
                            _personName = null;
                          })),
                  ]),
                  _group(c, 'Due', [
                    _chip(c, 'Any time', _due == null, () => setState(() => _due = null)),
                    for (final (key, label) in _dueOptions)
                      _chip(c, label, _due == key, () => setState(() => _due = key)),
                  ]),
                  _group(c, 'Priority', [
                    _chip(c, 'Any', _priority == null, () => setState(() => _priority = null)),
                    for (final p in taskPriorities.reversed)
                      _chip(c, priorityLabel(p), _priority == p,
                          () => setState(() => _priority = p)),
                  ]),
                  if (statuses.isNotEmpty)
                    _group(c, 'Status', [
                      _chip(c, 'Any', _status == null, () => setState(() => _status = null)),
                      for (final st in statuses)
                        _chip(c, st.label, _status == st.id, () => setState(() => _status = st.id),
                            dot: c.tone[stageTone(st.stage)]),
                    ]),
                  if (widget.showProject && projects.isNotEmpty)
                    _group(c, 'Project', [
                      _chip(c, 'Any', _project == null, () => setState(() => _project = null)),
                      for (final p in projects)
                        _chip(c, p.isArchived ? '${p.name} (archived)' : p.name,
                            _project == p.id, () => setState(() => _project = p.id),
                            dot: taskHueColor(p.hue)),
                    ]),
                ]),
              ),
            ),
            const SizedBox(height: 6),
            Row(children: [
              Expanded(
                child: BrandButton('Clear', ghost: true, onTap: () {
                  Navigator.of(context).pop(const _Filters());
                }),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: BrandButton('Show tasks', onTap: () => Navigator.of(context).pop(_now)),
              ),
            ]),
          ]),
        ),
      ),
    );
  }
}

/* ─────────────────────────── The person picker ────────────────────────── */

/// One person on the staff list, searched by name or role line.
Future<TaskPerson?> pickTaskPerson(
  BuildContext context,
  List<TaskPerson> people, {
  String title = 'Who will do it?',
  String? selectedId,
  String? me,
}) =>
    showModalBottomSheet<TaskPerson>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) =>
          _PersonPicker(people: people, title: title, selectedId: selectedId, me: me),
    );

class _PersonPicker extends StatefulWidget {
  const _PersonPicker({required this.people, required this.title, this.selectedId, this.me});
  final List<TaskPerson> people;
  final String title;
  final String? selectedId, me;

  @override
  State<_PersonPicker> createState() => _PersonPickerState();
}

class _PersonPickerState extends State<_PersonPicker> {
  final _search = TextEditingController();
  String _q = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final q = _q.trim().toLowerCase();
    final rows = q.isEmpty
        ? widget.people
        : [
            for (final p in widget.people)
              if (p.name.toLowerCase().contains(q) || (p.sub ?? '').toLowerCase().contains(q)) p,
          ];

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.85),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 12),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: Text(widget.title,
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ),
            GestureDetector(
              onTap: () => Navigator.of(context).pop(),
              child: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
          const SizedBox(height: 12),
          TextField(
            controller: _search,
            onChanged: (v) => setState(() => _q = v),
            style: const TextStyle(fontSize: 13.5),
            decoration: _field(c, 'Search by name or role',
                prefix: Icon(Icons.search, size: 18, color: c.faint)),
          ),
          const SizedBox(height: 8),
          Flexible(
            child: rows.isEmpty
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 24),
                    child: Text(
                        widget.people.isEmpty
                            ? 'The staff list is empty.'
                            : 'Nobody on the staff matches “${_q.trim()}”.',
                        style: TextStyle(fontSize: 12.5, color: c.muted)),
                  )
                : ListView.builder(
                    shrinkWrap: true,
                    itemCount: rows.length,
                    itemBuilder: (context, i) {
                      final p = rows[i];
                      final on = p.id == widget.selectedId;
                      final line = [
                        if (p.sub != null) p.sub!,
                        if (!p.hasLogin) 'no login yet',
                      ].join(' · ');
                      return GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => Navigator.of(context).pop(p),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 9),
                          child: Row(children: [
                            Avatar(p.initials, size: 32, hueShift: i % 3),
                            const SizedBox(width: 11),
                            Expanded(
                              child:
                                  Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                Text(p.id == widget.me ? '${p.name} (you)' : p.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        fontSize: 13.5, fontWeight: FontWeight.w600)),
                                if (line.isNotEmpty)
                                  Text(line,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(fontSize: 11.5, color: c.muted)),
                              ]),
                            ),
                            if (on) Icon(Icons.check_circle, size: 19, color: c.brandSolid),
                          ]),
                        ),
                      );
                    },
                  ),
          ),
        ]),
      ),
    );
  }
}

/* ─────────────────────────────── One task ─────────────────────────────── */

/// The head of a task: what it is, who holds it, when, how far along.
class TaskHeaderCard extends StatelessWidget {
  const TaskHeaderCard({super.key, required this.task, required this.today, this.standing});
  final TaskCard task;
  final String today;
  final String? standing;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final t = task;
    final now = DateTime.now();
    final ref = parseDay(today) ?? DateTime(now.year, now.month, now.day);
    final due = duePhrase(t.dueOn, today, open: t.isOpen);
    final late = t.isOpen && (t.isOverdue || (due?.startsWith('Overdue') ?? false));
    final line = standing == null ? '' : standingLine(standing!);

    String dueText() {
      final d = t.dueOn;
      if (d == null) return 'No due date';
      final date = '${_weekdays[d.weekday - 1]} ${dayLabel(d, ref)}';
      if (due == 'Due today') return '$date · today';
      if (due == 'Due tomorrow') return '$date · tomorrow';
      if (due != null && due.startsWith('Overdue')) return '$date · ${due.toLowerCase()}';
      return date;
    }

    Widget fact(String label, String value, {Color? color}) => Padding(
          padding: const EdgeInsets.only(bottom: 7),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SizedBox(
              width: 92,
              child: Text(label, style: TextStyle(fontSize: 12, color: c.faint)),
            ),
            Expanded(
              child: Text(value,
                  style: TextStyle(
                      fontSize: 13, fontWeight: FontWeight.w500, color: color ?? c.ink)),
            ),
          ]),
        );

    return SRCard(
      accent: c.tone[late ? Tone.destructive : stageTone(t.stage)],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Text(t.title,
                style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, height: 1.3)),
          ),
          const SizedBox(width: 8),
          _statusPill(t.statusText, t.stage),
        ]),
        const SizedBox(height: 8),
        Wrap(spacing: 7, runSpacing: 7, crossAxisAlignment: WrapCrossAlignment.center, children: [
          Pill(t.number, tone: Tone.neutral),
          Pill(priorityLabel(t.priority), tone: priorityTone(t.priority)),
          if (t.projectName != null) _ProjectTag(t.projectName!, t.projectHue),
        ]),
        const SizedBox(height: 13),
        fact('Assigned to', t.assigneeName ?? 'Nobody holds it'),
        fact('Assigned by', t.creatorName ?? '—'),
        if (t.startOn != null)
          fact('Starts', '${_weekdays[t.startOn!.weekday - 1]} ${dayLabel(t.startOn!, ref)}'),
        fact('Due', dueText(), color: late ? c.tone[Tone.destructive] : null),
        if (t.reportEvery != null)
          fact(
            'Updates',
            [
              reportEveryLabel(t.reportEvery),
              ?reportPhrase(t.reportState, t.nextReportOn, today),
            ].join(' · '),
            color: t.reportState == 'late'
                ? c.tone[Tone.destructive]
                : t.reportState == 'due'
                    ? c.tone[Tone.warning]
                    : null,
          ),
        if (t.reportEvery != null)
          fact(
              'Last update',
              t.lastReportAt == null
                  ? 'None from ${t.isMine ? 'you' : (t.assigneeName ?? 'them')} yet'
                  : '${_when(t.lastReportAt)} · ${t.isMine ? 'you' : (t.assigneeName ?? 'them')}'),
        if (t.completedAt != null && !t.isOpen)
          fact('Finished', _when(t.completedAt)),
        const SizedBox(height: 6),
        Row(children: [
          const KLabel('Progress'),
          const Spacer(),
          Text('${t.progress}%',
              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
        ]),
        const SizedBox(height: 6),
        TaskBar(value: t.progress / 100, tone: stageTone(t.stage), height: 6),
        if (t.details != null) ...[
          const SizedBox(height: 13),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(color: c.canvas, borderRadius: BorderRadius.circular(14)),
            child: Text(t.details!, style: TextStyle(fontSize: 13, height: 1.45, color: c.muted)),
          ),
        ],
        if (line.isNotEmpty) ...[
          const SizedBox(height: 11),
          Text(line, style: TextStyle(fontSize: 11.5, color: c.faint)),
        ],
      ]),
    );
  }
}

/// One row of the trail, sided like a conversation: mine on the right.
class TaskUpdateBubble extends StatelessWidget {
  const TaskUpdateBubble({super.key, required this.update});
  final TaskUpdate update;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final u = update;
    final mine = u.mine;
    final who = mine ? 'You' : (u.authorName ?? 'Someone');
    final stage = u.toStage;
    return Row(
      mainAxisAlignment: mine ? MainAxisAlignment.end : MainAxisAlignment.start,
      children: [
        Flexible(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Column(
              crossAxisAlignment: mine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                  decoration: BoxDecoration(
                    color: mine ? c.toneBg[Tone.brand] : c.card,
                    borderRadius: BorderRadius.only(
                      topLeft: const Radius.circular(16),
                      topRight: const Radius.circular(16),
                      bottomLeft: Radius.circular(mine ? 16 : 5),
                      bottomRight: Radius.circular(mine ? 5 : 16),
                    ),
                    border: Border.all(color: c.hairline.withValues(alpha: 0.7)),
                  ),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(mainAxisSize: MainAxisSize.min, children: [
                      if (u.kind == 'status' && stage != null) ...[
                        Container(
                          width: 7,
                          height: 7,
                          decoration: BoxDecoration(
                              color: c.tone[stageTone(stage)], shape: BoxShape.circle),
                        ),
                        const SizedBox(width: 6),
                      ],
                      Flexible(
                        child: Text(u.line,
                            style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                height: 1.35,
                                color: mine ? c.brandInk : c.ink)),
                      ),
                    ]),
                    if (u.body != null) ...[
                      const SizedBox(height: 5),
                      Text(u.body!,
                          style: TextStyle(
                              fontSize: 13, height: 1.45, color: mine ? c.brandInk : c.ink)),
                    ],
                  ]),
                ),
                const SizedBox(height: 4),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: Text([who, _when(u.createdAt)].where((s) => s.isNotEmpty).join(' · '),
                      style: TextStyle(fontSize: 10.5, color: c.faint)),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// One task: its head, its trail, and the update composer.
///
/// [setup] is passed by the list so the status chips need no second read;
/// opened from anywhere else, the screen reads it itself.
class TaskDetailScreen extends StatefulWidget {
  const TaskDetailScreen({super.key, required this.taskId, this.setup});
  final String taskId;
  final TaskSetup? setup;

  @override
  State<TaskDetailScreen> createState() => _TaskDetailScreenState();
}

class _TaskDetailScreenState extends State<TaskDetailScreen> {
  final _note = TextEditingController();
  TaskDetail? _detail;
  TaskSetup? _setup;
  String? _error;
  bool _loading = true, _sending = false;

  /// What the composer is set to — compared against the task on send, so
  /// only what changed is posted.
  String? _status;
  double _progress = 0;

  @override
  void initState() {
    super.initState();
    _setup = widget.setup;
    _load();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final detailRead = TaskData.detail(widget.taskId);
    final setupRead = _setup == null ? TaskData.setup() : null;
    final d = await detailRead;
    final s = setupRead == null ? null : await setupRead;
    if (!mounted) return;
    setState(() {
      _detail = d.detail;
      _error = d.error;
      _loading = false;
      if (s?.setup != null) _setup = s!.setup;
      final t = d.detail?.task;
      if (t != null) {
        _status = t.statusId;
        _progress = t.progress.toDouble();
      }
    });
  }

  void _say(String m) => _sayIn(context, m);

  void _pick(TaskStatus s) => setState(() {
        _status = s.id;
        // Done is all of it — the server says so too.
        if (s.stage == 'done') _progress = 100;
      });

  Future<void> _send() async {
    final d = _detail;
    if (d == null) return;
    final t = d.task;
    final statusId = d.canMove && _status != null && _status != t.statusId ? _status : null;
    final progress = d.canMove && _progress.round() != t.progress ? _progress.round() : null;
    final note = _note.text.trim();
    if (statusId == null && progress == null && note.isEmpty) {
      _say(d.canMove
          ? 'Write a note, or change the status or progress'
          : 'Write a note first');
      return;
    }
    setState(() => _sending = true);
    final r = await TaskData.postUpdate(t.id, statusId: statusId, progress: progress, note: note);
    if (!mounted) return;
    setState(() => _sending = false);
    if (!r.ok) {
      _say(r.error!);
      return;
    }
    _note.clear();
    FocusScope.of(context).unfocus();
    await _load();
    if (mounted) _say('Update posted');
  }

  Future<void> _edit() async {
    final d = _detail;
    if (d == null) return;
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(
      builder: (_) => TaskFormScreen(setup: _setup, editing: d.task),
    ));
    if (saved == true && mounted) await _load();
  }

  Future<void> _delete() async {
    final t = _detail?.task;
    if (t == null) return;
    final sure = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('Delete ${t.number}?'),
        content: Text('“${t.title}” goes for good, with its whole trail of updates. '
            'Nobody is told.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: const Text('Keep it')),
          TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: const Text('Delete')),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    final err = await TaskData.delete(t.id);
    if (!mounted) return;
    if (err != null) {
      _say(err);
      return;
    }
    Navigator.of(context).pop(true);
    _say('Deleted ${t.number}');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final d = _detail;
    final t = d?.task;

    return SRScaffold(
      header: PageHead(
        title: t?.number ?? 'Task',
        sub: _loading && d == null
            ? 'Opening…'
            : t == null
                ? 'Not on file'
                : t.statusText,
        glyph: 'forms',
      ),
      dock: staffDock,
      children: [
        if (_loading && d == null)
          _spinner()
        else if (d == null || t == null)
          _error != null
              ? _Note('This task could not be opened', _error!,
                  action: 'Try again', onAction: _load)
              : const _Note('This task is not on file',
                  'It may have been deleted, or it is not one this login can see.')
        else ...[
          TaskHeaderCard(task: t, today: _setup?.today ?? '', standing: d.standing),
          if (d.canManage || d.canDelete) ...[
            const SizedBox(height: 12),
            Row(children: [
              if (d.canManage)
                Expanded(
                    child: BrandButton('Edit', ghost: true, icon: Icons.edit_outlined, onTap: _edit)),
              if (d.canManage && d.canDelete) const SizedBox(width: 10),
              if (d.canDelete)
                Expanded(
                  child: BrandButton('Delete',
                      ghost: true, icon: Icons.delete_outline, onTap: _delete),
                ),
            ]),
          ],
          const SizedBox(height: 18),
          Padding(
            padding: const EdgeInsets.only(left: 2, bottom: 10),
            child: Text(
                d.updates.isEmpty
                    ? 'Updates'
                    : 'Updates · ${d.updates.length}',
                style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
          ),
          if (d.updates.isEmpty)
            Text('Nothing on the trail yet.', style: TextStyle(fontSize: 12.5, color: c.muted))
          else
            for (final u in d.updates) ...[
              TaskUpdateBubble(update: u),
              const SizedBox(height: 10),
            ],
          const SizedBox(height: 6),
          _composer(c, d),
        ],
      ],
    );
  }

  Widget _composer(SRColors c, TaskDetail d) {
    final t = d.task;
    final statuses = [
      for (final s in _setup?.statuses ?? const <TaskStatus>[])
        if (s.isActive || s.id == t.statusId) s,
    ];
    // 0647: said to the person doing it when the update the task asks for is
    // owed. Nobody else is prompted — it is not theirs to post.
    final owed = t.isMine && t.reportOwed;
    final late = t.reportState == 'late';
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(d.canMove ? 'Post an update' : 'Add a note',
            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
        if (owed) ...[
          const SizedBox(height: 9),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: c.toneBg[late ? Tone.destructive : Tone.warning],
              borderRadius: BorderRadius.circular(12),
            ),
            child: Text(
                late && t.nextReportOn != null
                    ? 'Your update has been overdue since '
                        '${dayLabel(t.nextReportOn!, parseDay(_setup?.today))}. '
                        'Write what is going on.'
                    : 'Your update is due today. Write what you did and what comes next.',
                style: TextStyle(
                    fontSize: 12.5,
                    height: 1.4,
                    fontWeight: FontWeight.w600,
                    color: c.tone[late ? Tone.destructive : Tone.warning])),
          ),
        ],
        const SizedBox(height: 4),
        Text(
            d.canMove
                ? 'Move the status, set the progress, add a note — any of them goes on the '
                    'trail as one update, and the other person is told.'
                : 'Only the person doing it, or whoever assigned it, can move it. '
                    'Anybody on it can add a note.',
            style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
        if (d.canMove) ...[
          const SizedBox(height: 13),
          const KLabel('Status'),
          const SizedBox(height: 8),
          if (statuses.isEmpty)
            Text('The statuses could not be read.', style: TextStyle(fontSize: 12, color: c.muted))
          else
            Wrap(spacing: 7, runSpacing: 7, children: [
              for (final s in statuses)
                _chip(c, s.label, s.id == _status, () {
                  if (s.isActive) _pick(s);
                }, dot: c.tone[stageTone(s.stage)]),
            ]),
          const SizedBox(height: 14),
          Row(children: [
            const KLabel('Progress'),
            const Spacer(),
            Text('${_progress.round()}%',
                style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
          ]),
          Slider(
            value: _progress.clamp(0, 100).toDouble(),
            min: 0,
            max: 100,
            divisions: 20,
            label: '${_progress.round()}%',
            activeColor: c.brandSolid,
            inactiveColor: c.hairline,
            onChanged: (v) => setState(() => _progress = v),
          ),
        ],
        const SizedBox(height: 6),
        TextField(
          controller: _note,
          minLines: 2,
          maxLines: 6,
          maxLength: 2000,
          decoration: _field(c, 'What happened? A note for the trail…'),
        ),
        const SizedBox(height: 4),
        BrandButton(_sending ? 'Posting…' : 'Post update', icon: Icons.send, onTap: () {
          if (!_sending) _send();
        }),
      ]),
    );
  }
}

/* ──────────────────────────── Create and edit ─────────────────────────── */

/// The form, for a new task or an existing one. Pops `true` once saved.
///
/// Edit sends the WHOLE form back (`task_edit`'s contract), so every field
/// starts from the task as it stands and a cleared date is sent as no date.
class TaskFormScreen extends StatefulWidget {
  const TaskFormScreen({super.key, this.setup, this.editing});
  final TaskSetup? setup;

  /// The task being edited, with its description — null for a new one.
  final TaskCard? editing;

  @override
  State<TaskFormScreen> createState() => _TaskFormScreenState();
}

class _TaskFormScreenState extends State<TaskFormScreen> {
  final _title = TextEditingController();
  final _details = TextEditingController();
  TaskSetup? _setup;
  String? _setupError;
  bool _loading = false, _saving = false;

  String? _assigneeId, _assigneeName;
  String _priority = 'normal';
  DateTime? _start, _due;
  String? _projectId, _statusId;

  /// 0647: days between the holder's updates; 0 asks for none. [_reportWas] is
  /// what the task had, so an edit sends the frequency only when it changed.
  int _reportEvery = 0, _reportWas = 0;

  bool get _isEdit => widget.editing != null;

  @override
  void initState() {
    super.initState();
    final e = widget.editing;
    if (e != null) {
      _title.text = e.title;
      _details.text = e.details ?? '';
      _assigneeId = e.assignedTo;
      _assigneeName = e.assigneeName;
      _priority = taskPriorities.contains(e.priority) ? e.priority : 'normal';
      _start = e.startOn;
      _due = e.dueOn;
      _projectId = e.projectId;
      _reportEvery = _reportWas = e.reportEvery ?? 0;
    }
    final s = widget.setup;
    if (s != null) {
      _adopt(s);
    } else {
      _loading = true;
      _load();
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _details.dispose();
    super.dispose();
  }

  void _adopt(TaskSetup s) {
    _setup = s;
    if (!_isEdit) _statusId ??= s.defaultStatus?.id;
  }

  Future<void> _load() async {
    final r = await TaskData.setup();
    if (!mounted) return;
    setState(() {
      _loading = false;
      _setupError = r.error;
      if (r.setup != null) _adopt(r.setup!);
    });
  }

  void _say(String m) => _sayIn(context, m);

  DateTime get _today {
    final now = DateTime.now();
    return parseDay(_setup?.today) ?? DateTime(now.year, now.month, now.day);
  }

  Future<void> _pickDate(DateTime? current, ValueChanged<DateTime?> set) async {
    final today = _today;
    final base = current ?? today;
    final first = DateTime((base.year < today.year - 1 ? base.year : today.year - 1), 1, 1);
    final last = DateTime((base.year > today.year + 3 ? base.year : today.year + 3), 12, 31);
    final picked = await showDatePicker(
      context: context,
      initialDate: base,
      firstDate: first,
      lastDate: last,
    );
    if (picked == null || !mounted) return;
    setState(() => set(DateTime(picked.year, picked.month, picked.day)));
  }

  Future<void> _pickAssignee() async {
    final s = _setup;
    if (s == null) return;
    final p = await pickTaskPerson(context, s.staff, selectedId: _assigneeId, me: s.me);
    if (p == null || !mounted) return;
    setState(() {
      _assigneeId = p.id;
      _assigneeName = p.name;
    });
  }

  Future<void> _save() async {
    final title = _title.text.trim();
    if (title.isEmpty) {
      _say('Give the task a title');
      return;
    }
    final assignee = _assigneeId;
    if (assignee == null) {
      _say('Choose who will do it');
      return;
    }
    if (_start != null && _due != null && _due!.isBefore(_start!)) {
      _say('The due date is before the start date');
      return;
    }
    setState(() => _saving = true);
    final e = widget.editing;
    final r = e != null
        ? await TaskData.edit(
            e.id,
            title: title,
            assigneeId: assignee,
            details: _details.text,
            priority: _priority,
            dueOn: _due,
            startOn: _start,
            projectId: _projectId,
            reportEvery: _reportEvery != _reportWas ? _reportEvery : null,
          )
        : await TaskData.create(
            title: title,
            assigneeId: assignee,
            details: _details.text,
            priority: _priority,
            dueOn: _due,
            startOn: _start,
            projectId: _projectId,
            statusId: _statusId,
            reportEvery: _reportEvery,
          );
    if (!mounted) return;
    setState(() => _saving = false);
    if (!r.ok) {
      _say(r.error!);
      return;
    }
    Navigator.of(context).pop(true);
    _say(e != null
        ? 'Saved ${e.number}'
        : 'Created ${r.number ?? 'the task'}${_assigneeName == null ? '' : ' for $_assigneeName'}');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final s = _setup;
    final e = widget.editing;
    return SRScaffold(
      header: PageHead(
        title: e != null ? 'Edit ${e.number}' : 'New task',
        sub: e != null ? 'The change goes on its trail' : 'Hand a colleague a piece of work',
        glyph: 'forms',
      ),
      dock: staffDock,
      children: [
        if (_loading)
          _spinner()
        else if (s == null)
          _Note('The form could not open', _setupError ?? 'Something went wrong. Please try again.',
              action: 'Try again', onAction: () {
            setState(() => _loading = true);
            _load();
          })
        else if (e == null && !s.canCreate)
          const _Note('Your role cannot create tasks',
              'The office can give it the Tasks edit tick under Settings → Roles on the web.')
        else ...[
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const KLabel('What needs doing'),
              const SizedBox(height: 9),
              TextField(
                controller: _title,
                maxLength: 160,
                textCapitalization: TextCapitalization.sentences,
                decoration: _field(c, 'Print the annual-day invitations'),
              ),
              const SizedBox(height: 4),
              const KLabel('Details'),
              const SizedBox(height: 9),
              TextField(
                controller: _details,
                minLines: 3,
                maxLines: 8,
                maxLength: 4000,
                textCapitalization: TextCapitalization.sentences,
                decoration: _field(c, 'Anything they need to know — how many, where, who to ask…'),
              ),
            ]),
          ),
          const SizedBox(height: 12),
          _assigneeCard(c, s),
          const SizedBox(height: 12),
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const KLabel('Priority'),
              const SizedBox(height: 9),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final p in taskPriorities)
                  _chip(c, priorityLabel(p), p == _priority, () => setState(() => _priority = p),
                      dot: c.tone[priorityTone(p)]),
              ]),
              const SizedBox(height: 16),
              const KLabel('Dates'),
              const SizedBox(height: 9),
              _dateRow(c, 'Starts', _start, (v) => _start = v),
              const SizedBox(height: 8),
              _dateRow(c, 'Due', _due, (v) => _due = v),
              const SizedBox(height: 16),
              const KLabel('Progress updates'),
              const SizedBox(height: 9),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final n in [
                  ...taskReportChoices,
                  // A frequency the chips do not offer stays choosable, so
                  // saving another change does not quietly reset it.
                  if (!taskReportChoices.contains(_reportEvery)) _reportEvery,
                ])
                  _chip(c, reportEveryLabel(n), n == _reportEvery,
                      () => setState(() => _reportEvery = n)),
              ]),
              const SizedBox(height: 8),
              Text(
                  _reportEvery > 0
                      ? 'They are reminded at 3 pm on a working day when an update is due, '
                          'and you hear if one is missed. A note, a status or a progress '
                          'change from them counts.'
                      : 'Ask the person doing it to post what is going on, on a schedule.',
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            ]),
          ),
          const SizedBox(height: 12),
          _projectCard(c, s),
          const SizedBox(height: 14),
          BrandButton(
              _saving
                  ? 'Saving…'
                  : e != null
                      ? 'Save changes'
                      : 'Create task',
              icon: Icons.check, onTap: () {
            if (!_saving) _save();
          }),
        ],
      ],
    );
  }

  Widget _assigneeCard(SRColors c, TaskSetup s) {
    final person = s.person(_assigneeId);
    final name = person?.name ?? _assigneeName;
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const Expanded(child: KLabel('Who will do it')),
          if (s.me != null && _assigneeId != s.me)
            GestureDetector(
              onTap: () => setState(() {
                _assigneeId = s.me;
                _assigneeName = s.person(s.me)?.name;
              }),
              child: Text('Give it to myself',
                  style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
            ),
        ]),
        const SizedBox(height: 9),
        GestureDetector(
          onTap: _pickAssignee,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: c.hairline),
            ),
            child: Row(children: [
              if (name != null)
                Avatar(_initials(name), size: 32)
              else
                Icon(Icons.person_add_alt, size: 22, color: c.faint),
              const SizedBox(width: 11),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name ?? 'Choose somebody on the staff',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                          color: name == null ? c.faint : c.ink)),
                  if (person?.sub != null)
                    Text(person!.sub!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 11.5, color: c.muted)),
                ]),
              ),
              Icon(Icons.expand_more, size: 20, color: c.faint),
            ]),
          ),
        ),
        if (person != null && !person.hasLogin) ...[
          const SizedBox(height: 8),
          Text(
              'No login yet. The task waits on their record, and they see it once the '
              'office gives them one.',
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.tone[Tone.warning])),
        ],
      ]),
    );
  }

  Widget _dateRow(SRColors c, String label, DateTime? value, void Function(DateTime?) set) {
    final today = _today;
    return Row(children: [
      SizedBox(
        width: 58,
        child: Text(label, style: TextStyle(fontSize: 13, color: c.muted)),
      ),
      Expanded(
        child: GestureDetector(
          onTap: () => _pickDate(value, set),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: c.hairline),
            ),
            child: Row(children: [
              Icon(Icons.event, size: 16, color: c.faint),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                    value == null
                        ? 'No date'
                        : '${_weekdays[value.weekday - 1]} ${dayLabel(value, today)}',
                    style: TextStyle(fontSize: 13.5, color: value == null ? c.faint : c.ink)),
              ),
            ]),
          ),
        ),
      ),
      SizedBox(
        width: 40,
        child: value == null
            ? null
            : IconButton(
                tooltip: 'Clear the date',
                icon: Icon(Icons.close, size: 18, color: c.faint),
                onPressed: () => setState(() => set(null)),
              ),
      ),
    ]);
  }

  Widget _projectCard(SRColors c, TaskSetup s) {
    final options = [...s.fileableProjects];
    // A task already filed under a project this login could not file into —
    // archived since, or a team they are not on — keeps it as an option, so
    // saving an unrelated change does not take it out of its project.
    final current = _projectId;
    final keep = current != null && !options.any((p) => p.id == current)
        ? (s.project(current) ??
            TaskProject(
              id: current,
              name: widget.editing?.projectName ?? 'Its project',
              hue: widget.editing?.projectHue ?? 260,
            ))
        : null;
    if (keep != null) options.insert(0, keep);
    final statuses = s.activeStatuses;

    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const KLabel('Project'),
        const SizedBox(height: 9),
        Wrap(spacing: 8, runSpacing: 8, children: [
          _chip(c, 'No project', _projectId == null, () => setState(() => _projectId = null)),
          for (final p in options)
            _chip(c, p.name, _projectId == p.id, () => setState(() => _projectId = p.id),
                dot: taskHueColor(p.hue)),
        ]),
        if (options.isEmpty) ...[
          const SizedBox(height: 8),
          Text(
              s.oversees
                  ? 'No projects yet. They are set up on the web, Settings → Tasks.'
                  : 'You are not on any project team, so this task stands on its own.',
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
        ],
        if (!_isEdit && statuses.isNotEmpty) ...[
          const SizedBox(height: 16),
          const KLabel('Starts as'),
          const SizedBox(height: 9),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final st in statuses)
              _chip(c, st.label, st.id == _statusId, () => setState(() => _statusId = st.id),
                  dot: c.tone[stageTone(st.stage)]),
          ]),
        ],
      ]),
    );
  }
}
