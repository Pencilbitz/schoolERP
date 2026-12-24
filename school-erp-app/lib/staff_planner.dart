import 'package:flutter/material.dart';

import 'app_state.dart';
import 'chat_screens.dart' show contentSheet, fieldDeco;
import 'parent_screens2.dart' show eventKindIcon, eventKindLabel;
import 'planner_data.dart';
import 'push.dart';
import 'register_data.dart';
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

final _app = AppState.I;

const _wkShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _wkLong = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const _monLong = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const _monShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

DateTime _d(DateTime x) => DateTime(x.year, x.month, x.day);
bool _same(DateTime a, DateTime b) => a.year == b.year && a.month == b.month && a.day == b.day;
String _monthKey(DateTime d) => '${d.year}-${d.month}';

/// What the day list is narrowed to.
enum _Show { all, calendar, exams, reminders, notes }

// ═════════════════════════ Planner ═════════════════════════

/// One day of the school, for a member of staff: what the calendar says,
/// which papers are being written, and the reminders and notes they keep for
/// themselves. Any day is a swipe, a tap or a date picker away.
class StaffPlannerScreen extends StatefulWidget {
  const StaffPlannerScreen({super.key});
  @override
  State<StaffPlannerScreen> createState() => _StaffPlannerScreenState();
}

class _StaffPlannerScreenState extends State<StaffPlannerScreen>
    with YearAware<StaffPlannerScreen> {
  /// The school's date, not the handset's — the showroom keeps its own
  /// Friday 23 October, which its whole fixture is built around.
  DateTime get _today => _app.isShowroom ? DateTime(2026, 10, 23) : Register.schoolToday;

  late DateTime _day = _today;
  _Show _show = _Show.all;

  /// +1 when the last move went forward in time, -1 back: which way the day
  /// slides in.
  int _dir = 1;

  List<PlannerEvent> _events = const [];
  bool _eventsLoading = true;
  String? _eventsError;

  final Map<String, List<PlannerPaper>> _papers = {};
  final Set<String> _papersLoading = {};
  String? _papersError;

  /// The person's own reminders and notes — in the account, or on this phone
  /// where the account cannot hold them. See [PlannerBook].
  final _book = PlannerBook();
  // A person's own reminders and notes are not on the web ("nothing in the
  // product lists it", 0643), so the planner shows the school's calendar and
  // papers only, unless the app-only extras are on. The rows stay in the
  // account. See `web_parity.dart`.
  List<PlannerReminder> get _reminders =>
      appOnlyExtras ? _book.reminders : const <PlannerReminder>[];
  List<PlannerNote> get _notes =>
      appOnlyExtras ? _book.notes : const <PlannerNote>[];

  @override
  void initState() {
    super.initState();
    _loadCalendar();
    _ensurePapers();
    _loadBook();
  }

  Future<void> _loadBook() async {
    await _book.load();
    if (!mounted) return;
    setState(() {});
    await _book.rearm();
  }

  @override
  void onYearChanged() {
    _papers.clear();
    _loadCalendar();
    _ensurePapers();
  }

  Future<void> _loadCalendar() async {
    setState(() => _eventsLoading = true);
    final r = await Planner.calendar(_today);
    if (!mounted) return;
    setState(() {
      _events = r.events;
      _eventsError = r.error;
      _eventsLoading = false;
    });
  }

  /// Papers are read a month at a time, for every month the week strip and
  /// the "coming up" list can show.
  void _ensurePapers() {
    // The web's calendar does not read the date sheet, so neither does this
    // one unless the app-only extras are on. See `web_parity.dart`.
    if (!appOnlyExtras) return;
    final monday = _weekStart(_day);
    for (final d in [monday, monday.add(const Duration(days: 6)), _day.add(const Duration(days: 7))]) {
      final key = _monthKey(d);
      if (_papers.containsKey(key) || _papersLoading.contains(key)) continue;
      _papersLoading.add(key);
      final from = DateTime(d.year, d.month, 1);
      final to = DateTime(d.year, d.month + 1, 0);
      Planner.papers(from, to).then((r) {
        if (!mounted) return;
        setState(() {
          _papersLoading.remove(key);
          _papers[key] = r.papers;
          if (r.error != null) _papersError = r.error;
        });
      });
    }
  }

  Future<void> _refresh() async {
    _papers.clear();
    _papersError = null;
    _ensurePapers();
    // The book too: what was added or ticked on another phone shows here.
    await Future.wait([_loadBook(), _loadCalendar()]);
  }

  // ── What is on a day ──

  List<PlannerEvent> _eventsOn(DateTime day) => [
        for (final e in _events)
          if (e.covers(day)) e,
      ]..sort((a, b) => (b.closesSchool ? 1 : 0).compareTo(a.closesSchool ? 1 : 0));

  List<PlannerPaper> _papersOn(DateTime day) => [
        if (appOnlyExtras)
        for (final p in _papers[_monthKey(day)] ?? const <PlannerPaper>[])
          if (_same(p.date, day)) p,
      ];

  List<PlannerReminder> _remindersOn(DateTime day) => [
        for (final r in _reminders)
          if (_same(r.date, day)) r,
      ]..sort((a, b) {
          if (a.done != b.done) return a.done ? 1 : -1;
          return a.sortKey.compareTo(b.sortKey);
        });

  /// Oldest first, so a day's notes read in the order they were written.
  List<PlannerNote> _notesOn(DateTime day) => [
        for (final n in _notes)
          if (_same(n.date, day)) n,
      ];

  bool _papersReady(DateTime day) =>
      !appOnlyExtras || _papers.containsKey(_monthKey(day));

  // ── Moving through time ──

  DateTime _weekStart(DateTime d) => _d(d).subtract(Duration(days: d.weekday - 1));

  void _go(DateTime to) {
    final next = _d(to);
    if (_same(next, _day)) return;
    setState(() {
      _dir = next.isAfter(_day) ? 1 : -1;
      _day = next;
    });
    _ensurePapers();
  }

  Future<void> _pickDate() async {
    final t = _today;
    final picked = await showDatePicker(
      context: context,
      initialDate: _day,
      firstDate: DateTime(t.year - 2, 1, 1),
      lastDate: DateTime(t.year + 2, 12, 31),
      helpText: 'Go to a day',
      confirmText: 'Open',
    );
    if (picked != null) _go(picked);
  }

  String _relative(DateTime day) {
    final n = _d(day).difference(_today).inDays;
    return switch (n) {
      0 => 'Today',
      1 => 'Tomorrow',
      -1 => 'Yesterday',
      > 1 => 'In $n days',
      _ => '${-n} days ago',
    };
  }

  // ═════════════════════════ Build ═════════════════════════

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final events = _eventsOn(_day);
    final papers = _papersOn(_day);
    final reminders = _remindersOn(_day);
    final notes = _notesOn(_day);
    final total = events.length + papers.length + reminders.length + notes.length;
    final onToday = _same(_day, _today);

    return SRScaffold(
      header: PageHead(
        // The web's name for the module: Calendar & Events.
        title: 'Calendar & Events',
        sub: total == 0
            ? '${_wkLong[_day.weekday - 1]} ${_day.day} ${_monShort[_day.month - 1]} · nothing planned'
            : '${_wkLong[_day.weekday - 1]} ${_day.day} ${_monShort[_day.month - 1]} · '
                '$total thing${total == 1 ? '' : 's'} on',
        glyph: 'calendar',
        trailing: _IconBtn(icon: Icons.calendar_month_outlined, onTap: _pickDate, tooltip: 'Pick a date'),
      ),
      dock: staffDock,
      dockIndex: 1,
      children: [
        _monthBar(c, onToday),
        const SizedBox(height: 10),
        _weekStrip(c),
        const SizedBox(height: 14),
        AnimatedSwitcher(
          duration: const Duration(milliseconds: 260),
          switchInCurve: Curves.easeOutCubic,
          switchOutCurve: Curves.easeInCubic,
          transitionBuilder: (child, anim) {
            final incoming = child.key == ValueKey(_day);
            final from = Offset(0.06 * _dir * (incoming ? 1 : -1), 0);
            return FadeTransition(
              opacity: anim,
              child: SlideTransition(
                position: Tween(begin: from, end: Offset.zero).animate(anim),
                child: child,
              ),
            );
          },
          layoutBuilder: (current, previous) => Stack(
            alignment: Alignment.topCenter,
            children: [...previous, ?current],
          ),
          child: Column(
            key: ValueKey(_day),
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _hero(c, events, papers, reminders, notes),
              const SizedBox(height: 14),
              // The filter chips and the week ahead are not on the web's
              // calendar. See `web_parity.dart`.
              if (appOnlyExtras) ...[
                _filters(c, events.length, papers.length, reminders.length, notes.length),
                const SizedBox(height: 14),
              ],
              ..._body(c, events, papers, reminders, notes),
              if (appOnlyExtras && _show == _Show.all) ..._comingUp(c),
            ],
          ),
        ),
      ],
    );
  }

  // ── Month bar: ‹ December 2026 ▾ ›   [Today] ──

  Widget _monthBar(SRColors c, bool onToday) {
    final monday = _weekStart(_day);
    final sunday = monday.add(const Duration(days: 6));
    final label = monday.month == sunday.month
        ? '${_monLong[monday.month - 1]} ${monday.year}'
        : monday.year == sunday.year
            ? '${_monShort[monday.month - 1]} – ${_monShort[sunday.month - 1]} ${sunday.year}'
            : '${_monShort[monday.month - 1]} ${monday.year} – ${_monShort[sunday.month - 1]} ${sunday.year}';
    return Row(children: [
      _IconBtn(
        icon: Icons.chevron_left,
        tooltip: 'Previous week',
        onTap: () => _go(_day.subtract(const Duration(days: 7))),
      ),
      const SizedBox(width: 8),
      Expanded(
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: _pickDate,
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Flexible(
              child: Text(label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700, letterSpacing: -0.3)),
            ),
            const SizedBox(width: 3),
            Icon(Icons.expand_more_rounded, size: 20, color: c.brandInk),
          ]),
        ),
      ),
      AnimatedOpacity(
        duration: const Duration(milliseconds: 200),
        opacity: onToday ? 0.0 : 1.0,
        child: IgnorePointer(
          ignoring: onToday,
          child: GestureDetector(
            onTap: () => _go(_today),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
              decoration: BoxDecoration(
                color: c.toneBg[Tone.brand],
                borderRadius: BorderRadius.circular(99),
                border: Border.all(color: c.brandSolid.withValues(alpha: 0.25)),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(Icons.today_rounded, size: 14, color: c.brandInk),
                const SizedBox(width: 5),
                Text('Today',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: c.brandInk)),
              ]),
            ),
          ),
        ),
      ),
      const SizedBox(width: 8),
      _IconBtn(
        icon: Icons.chevron_right,
        tooltip: 'Next week',
        onTap: () => _go(_day.add(const Duration(days: 7))),
      ),
    ]);
  }

  // ── Week strip: seven days, swipe for the next ──

  Widget _weekStrip(SRColors c) {
    final monday = _weekStart(_day);
    return GestureDetector(
      onHorizontalDragEnd: (d) {
        final v = d.primaryVelocity ?? 0;
        if (v.abs() < 200) return;
        _go(_day.add(Duration(days: v < 0 ? 7 : -7)));
      },
      child: SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
        child: Row(children: [
          for (var i = 0; i < 7; i++)
            Expanded(child: _dayCell(c, monday.add(Duration(days: i)))),
        ]),
      ),
    );
  }

  Widget _dayCell(SRColors c, DateTime day) {
    final selected = _same(day, _day);
    final today = _same(day, _today);
    final weekend = day.weekday >= 6;
    final evs = _eventsOn(day);
    final closed = evs.any((e) => e.closesSchool);
    final dayNotes = _notesOn(day);
    // One dot per KIND first, so a day with a closure and a note shows both
    // rather than two calendar dots; a second calendar entry fills any room.
    final dots = <Color>[
      if (evs.isNotEmpty) c.tone[evs.first.tone]!,
      if (_papersOn(day).isNotEmpty) c.tone[Tone.warning]!,
      if (_remindersOn(day).any((r) => !r.done)) c.brandSolid,
      if (dayNotes.isNotEmpty) _NoteSwatch.of(dayNotes.first.colour).ink,
      if (evs.length > 1) c.tone[evs[1].tone]!,
    ].take(3).toList();

    final ink = selected
        ? Colors.white
        : closed
            ? c.tone[Tone.destructive]!
            : today
                ? c.brandInk
                : weekend
                    ? c.faint
                    : c.ink;

    return Semantics(
      button: true,
      selected: selected,
      label: '${_wkLong[day.weekday - 1]} ${day.day} ${_monLong[day.month - 1]}',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => _go(day),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 240),
          curve: Curves.easeOutCubic,
          margin: const EdgeInsets.symmetric(horizontal: 2),
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(SRGap.control),
            gradient: selected
                ? LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [c.brandSolid, c.brandSolid2],
                  )
                : null,
            color: selected
                ? null
                : closed
                    ? c.toneBg[Tone.destructive]!.withValues(alpha: 0.6)
                    : null,
            border: Border.all(
              color: selected
                  ? Colors.transparent
                  : today
                      ? c.brandSolid.withValues(alpha: 0.55)
                      : Colors.transparent,
              width: 1.5,
            ),
            boxShadow: selected
                ? [
                    BoxShadow(
                      blurRadius: 14,
                      offset: const Offset(0, 6),
                      color: c.brandSolid.withValues(alpha: 0.32),
                    ),
                  ]
                : null,
          ),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(_wkShort[day.weekday - 1].toUpperCase(),
                style: TextStyle(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.6,
                  color: selected ? Colors.white.withValues(alpha: 0.85) : (today ? c.brandInk : c.faint),
                )),
            const SizedBox(height: 3),
            Text('${day.day}',
                style: TextStyle(
                  fontSize: 18,
                  height: 1.1,
                  fontWeight: selected || today ? FontWeight.w800 : FontWeight.w600,
                  color: ink,
                )),
            const SizedBox(height: 5),
            SizedBox(
              height: 5,
              child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                for (final col in dots)
                  Container(
                    width: 5,
                    height: 5,
                    margin: const EdgeInsets.symmetric(horizontal: 1.2),
                    decoration: BoxDecoration(
                      color: selected ? Colors.white : col,
                      shape: BoxShape.circle,
                    ),
                  ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  // ── The day itself, large ──

  Widget _hero(SRColors c, List<PlannerEvent> events, List<PlannerPaper> papers,
      List<PlannerReminder> reminders, List<PlannerNote> notes) {
    final closure = events.where((e) => e.closesSchool).firstOrNull;
    final weekend = _day.weekday >= 6;
    final status = closure != null
        ? 'School closed · ${closure.title}'
        : weekend
            ? 'Weekend'
            : papers.isNotEmpty
                ? 'Exam day · ${papers.length} paper${papers.length == 1 ? '' : 's'}'
                : 'Regular school day';
    final pending = reminders.where((r) => !r.done).length;

    return GestureDetector(
      onHorizontalDragEnd: (d) {
        final v = d.primaryVelocity ?? 0;
        if (v.abs() < 200) return;
        _go(_day.add(Duration(days: v < 0 ? 1 : -1)));
      },
      child: Hero1(
        padding: const EdgeInsets.fromLTRB(18, 16, 14, 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
            Text('${_day.day}',
                style: const TextStyle(
                  fontSize: 46,
                  height: 1,
                  fontWeight: FontWeight.w800,
                  letterSpacing: -1.5,
                  color: Colors.white,
                )),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(_wkLong[_day.weekday - 1],
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: Colors.white)),
                Text('${_monLong[_day.month - 1]} ${_day.year}',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500, color: Colors.white.withValues(alpha: 0.82))),
              ]),
            ),
            _HeroArrow(icon: Icons.chevron_left, onTap: () => _go(_day.subtract(const Duration(days: 1)))),
            const SizedBox(width: 6),
            _HeroArrow(icon: Icons.chevron_right, onTap: () => _go(_day.add(const Duration(days: 1)))),
          ]),
          // The relative-day pill, the day's status and the stat toggles are
          // not on the web's calendar. See `web_parity.dart`.
          if (appOnlyExtras) ...[
          const SizedBox(height: 12),
          Row(children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.2),
                borderRadius: BorderRadius.circular(99),
              ),
              child: Text(_relative(_day),
                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: Colors.white)),
            ),
            const SizedBox(width: 8),
            Icon(
              closure != null
                  ? Icons.event_busy_outlined
                  : weekend
                      ? Icons.weekend_outlined
                      : papers.isNotEmpty
                          ? Icons.edit_note_rounded
                          : Icons.school_outlined,
              size: 15,
              color: Colors.white.withValues(alpha: 0.9),
            ),
            const SizedBox(width: 5),
            Expanded(
              child: Text(status,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Colors.white.withValues(alpha: 0.95))),
            ),
          ]),
          const SizedBox(height: 14),
          Row(children: [
            _HeroStat(
              icon: Icons.event_outlined,
              value: _eventsLoading ? '–' : '${events.length}',
              label: events.length == 1 ? 'Event' : 'Events',
              active: _show == _Show.calendar,
              onTap: () => _toggle(_Show.calendar),
            ),
            const SizedBox(width: 8),
            _HeroStat(
              icon: Icons.fact_check_outlined,
              value: _papersReady(_day) ? '${papers.length}' : '–',
              label: papers.length == 1 ? 'Exam' : 'Exams',
              active: _show == _Show.exams,
              onTap: () => _toggle(_Show.exams),
            ),
            if (appOnlyExtras) ...[
              const SizedBox(width: 8),
              _HeroStat(
                icon: Icons.alarm_outlined,
                value: _book.loaded ? '$pending' : '–',
                label: pending == 1 ? 'Reminder' : 'Reminders',
                active: _show == _Show.reminders,
                onTap: () => _toggle(_Show.reminders),
              ),
              const SizedBox(width: 8),
              _HeroStat(
                icon: Icons.sticky_note_2_outlined,
                value: _book.loaded ? '${notes.length}' : '–',
                label: notes.length == 1 ? 'Note' : 'Notes',
                active: _show == _Show.notes,
                onTap: () => _toggle(_Show.notes),
              ),
            ],
          ]),
          ],
        ]),
      ),
    );
  }

  void _toggle(_Show s) => setState(() => _show = _show == s ? _Show.all : s);

  // ── All · Calendar · Exams · Reminders · Notes ──

  Widget _filters(SRColors c, int events, int papers, int reminders, int notes) {
    final items = [
      (_Show.all, 'All', events + papers + reminders + notes),
      (_Show.calendar, 'Calendar', events),
      (_Show.exams, 'Exams', papers),
      if (appOnlyExtras) (_Show.reminders, 'Reminders', reminders),
      if (appOnlyExtras) (_Show.notes, 'Notes', notes),
    ];
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(children: [
        for (final (s, label, n) in items) ...[
          GestureDetector(
            onTap: () => setState(() => _show = s),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 200),
              padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 8),
              decoration: BoxDecoration(
                color: _show == s ? c.ink : c.card,
                borderRadius: BorderRadius.circular(99),
                border: Border.all(color: _show == s ? c.ink : c.hairline),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Text(label,
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: _show == s ? c.card : c.muted,
                    )),
                if (n > 0) ...[
                  const SizedBox(width: 6),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                    decoration: BoxDecoration(
                      color: _show == s ? c.card.withValues(alpha: 0.2) : c.toneBg[Tone.brand],
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Text('$n',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: _show == s ? c.card : c.brandInk,
                        )),
                  ),
                ],
              ]),
            ),
          ),
          const SizedBox(width: 8),
        ],
      ]),
    );
  }

  // ── The sections ──

  List<Widget> _body(SRColors c, List<PlannerEvent> events, List<PlannerPaper> papers,
      List<PlannerReminder> reminders, List<PlannerNote> notes) {
    final showCal = _show == _Show.all || _show == _Show.calendar;
    final showExams =
        appOnlyExtras && (_show == _Show.all || _show == _Show.exams);
    final showRem =
        appOnlyExtras && (_show == _Show.all || _show == _Show.reminders);
    final showNotes =
        appOnlyExtras && (_show == _Show.all || _show == _Show.notes);
    final loading = _eventsLoading ||
        !_papersReady(_day) ||
        (appOnlyExtras && !_book.loaded);

    // Nothing at all, everything read: one calm card, not four empty ones.
    if (_show == _Show.all &&
        !loading &&
        events.isEmpty &&
        papers.isEmpty &&
        reminders.isEmpty &&
        notes.isEmpty &&
        _eventsError == null &&
        _papersError == null &&
        _book.error == null) {
      return [
        _EmptyDay(
          weekend: _day.weekday >= 6,
          label: '${_wkLong[_day.weekday - 1]} ${_day.day} ${_monLong[_day.month - 1]}',
          onAdd: appOnlyExtras ? () => _editReminder() : null,
          onAddNote: appOnlyExtras ? () => _editNote() : null,
        ),
        const SizedBox(height: 16),
      ];
    }

    return [
      if (showCal) ...[
        _SectionHead(
          icon: Icons.event_outlined,
          tone: Tone.info,
          title: 'School calendar',
          count: events.length,
        ),
        const SizedBox(height: 8),
        if (_eventsLoading)
          const _Skeleton()
        else if (_eventsError != null)
          _Notice(text: _eventsError!, onRetry: _refresh)
        else if (events.isEmpty)
          _Quiet(
            icon: _day.weekday >= 6 ? Icons.weekend_outlined : Icons.school_outlined,
            text: _day.weekday >= 6 ? 'Weekend — nothing on the calendar' : 'Nothing on the school calendar',
          )
        else
          for (final e in events) ...[
            _EventCard(event: e, day: _day),
            const SizedBox(height: 10),
          ],
        const SizedBox(height: 16),
      ],
      if (showExams) ...[
        _SectionHead(
          icon: Icons.fact_check_outlined,
          tone: Tone.warning,
          title: 'Exams',
          count: papers.length,
        ),
        const SizedBox(height: 8),
        if (!_papersReady(_day))
          const _Skeleton()
        else if (_papersError != null && papers.isEmpty)
          _Notice(text: _papersError!, onRetry: _refresh)
        else if (papers.isEmpty)
          const _Quiet(icon: Icons.edit_off_outlined, text: 'No papers on the date sheet')
        else
          for (final group in _byExam(papers).entries) ...[
            _ExamCard(exam: group.key, papers: group.value),
            const SizedBox(height: 10),
          ],
        const SizedBox(height: 16),
      ],
      if (showRem) ...[
        _SectionHead(
          icon: Icons.alarm_outlined,
          tone: Tone.brand,
          title: 'My reminders',
          count: reminders.where((r) => !r.done).length,
          action: _AddChip(onTap: () => _editReminder()),
        ),
        const SizedBox(height: 8),
        if (!_book.loaded)
          const _Skeleton()
        else if (_book.error != null)
          _Notice(text: _book.error!, onRetry: _loadBook)
        else if (reminders.isEmpty)
          _Quiet(
            icon: Icons.add_alarm_outlined,
            text: 'No reminders — tap Add to set one',
            onTap: () => _editReminder(),
          )
        else
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
            child: Column(children: [
              for (final (i, r) in reminders.indexed) ...[
                if (i > 0) Padding(
                  padding: const EdgeInsets.only(left: 52),
                  child: Container(height: 1, color: c.hairline),
                ),
                _ReminderRow(
                  key: ValueKey(r.id),
                  reminder: r,
                  onToggle: () => _toggleDone(r),
                  onTap: () => _editReminder(existing: r),
                  onDelete: () => _delete(r),
                ),
              ],
            ]),
          ),
        const SizedBox(height: 16),
      ],
      if (showNotes) ...[
        _SectionHead(
          icon: Icons.sticky_note_2_outlined,
          tone: Tone.info,
          title: 'My notes',
          count: notes.length,
          action: _AddChip(onTap: () => _editNote()),
        ),
        const SizedBox(height: 8),
        if (!_book.loaded)
          const _Skeleton()
        else if (_book.error != null)
          _Notice(text: _book.error!, onRetry: _loadBook)
        else if (notes.isEmpty)
          _Quiet(
            icon: Icons.edit_note_outlined,
            text: 'No notes — tap Add to write one',
            onTap: () => _editNote(),
          )
        else
          _NoteBoard(notes: notes, onOpen: (n) => _editNote(existing: n)),
        const SizedBox(height: 16),
      ],
      if ((showRem || showNotes) && _book.loaded && _book.error == null) ...[
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(_book.cloud ? Icons.cloud_done_outlined : Icons.smartphone_outlined,
              size: 13, color: c.faint),
          const SizedBox(width: 5),
          Flexible(
            child: Text(
                _book.cloud
                    ? 'Saved to your account · timed reminders ring on this phone'
                    : 'Saved on this phone only · timed reminders ring here',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 11, color: c.faint)),
          ),
        ]),
        const SizedBox(height: 16),
      ],
    ];
  }

  Map<String, List<PlannerPaper>> _byExam(List<PlannerPaper> papers) {
    final out = <String, List<PlannerPaper>>{};
    for (final p in papers) {
      (out[p.examName] ??= []).add(p);
    }
    return out;
  }

  // ── Coming up: the next week after the day in view ──

  List<Widget> _comingUp(SRColors c) {
    final items = <({DateTime day, String title, String sub, IconData icon, Tone tone})>[];
    for (var i = 1; i <= 7; i++) {
      final day = _day.add(Duration(days: i));
      for (final e in _events) {
        // A range is listed on its first day only, or on the first day of
        // the window when it is already under way.
        if (!e.covers(day)) continue;
        if (!_same(e.from, day) && i > 1) continue;
        if (e.covers(_day)) continue;
        items.add((
          day: day,
          title: e.title,
          sub: e.closesSchool ? 'School closed' : eventKindLabel(e.type.isEmpty ? 'Event' : e.type),
          icon: eventKindIcon(e.type),
          tone: e.tone,
        ));
      }
      final ps = _papersOn(day);
      if (ps.isNotEmpty) {
        items.add((
          day: day,
          title: ps.length == 1 ? '${ps.first.subject} paper' : '${ps.length} papers',
          sub: ps.map((p) => p.examName).toSet().join(', '),
          icon: Icons.fact_check_outlined,
          tone: Tone.warning,
        ));
      }
      for (final r in _remindersOn(day).where((r) => !r.done)) {
        items.add((
          day: day,
          title: r.title,
          sub: r.timeLabel ?? 'Reminder',
          icon: Icons.alarm_outlined,
          tone: Tone.brand,
        ));
      }
    }
    if (items.isEmpty) return const [];
    return [
      const _SectionHead(icon: Icons.upcoming_outlined, tone: Tone.neutral, title: 'Coming up this week'),
      const SizedBox(height: 8),
      SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
        child: Column(children: [
          for (final (i, it) in items.take(6).indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => _go(it.day),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Row(children: [
                  SizedBox(
                    width: 40,
                    child: Column(children: [
                      Text(_wkShort[it.day.weekday - 1].toUpperCase(),
                          style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w700, letterSpacing: 0.5, color: c.faint)),
                      Text('${it.day.day}',
                          style: const TextStyle(fontSize: 16, height: 1.15, fontWeight: FontWeight.w700)),
                    ]),
                  ),
                  const SizedBox(width: 10),
                  NavChip(icon: it.icon, tone: it.tone, size: 34, radius: 11),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(it.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                      Text(it.sub,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 11.5, color: c.muted)),
                    ]),
                  ),
                  Icon(Icons.chevron_right, size: 18, color: c.faint),
                ]),
              ),
            ),
          ],
        ]),
      ),
      const SizedBox(height: 8),
    ];
  }

  // ── Reminders: add, edit, tick, delete ──

  /// A short message under the dock. One with an action (Undo, Ring on
  /// time) gets longer, but still goes by itself: Flutter keeps such a bar
  /// up until it is tapped unless told not to, and it would sit on the dock.
  void _say(String text, {SnackBarAction? action, int? seconds}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(
        duration: Duration(seconds: seconds ?? (action == null ? 4 : 6)),
        persist: false,
        content: Text(text),
        action: action,
      ));
  }

  /// Place (or take down) one reminder's alarm, and keep the book's record
  /// of what this phone has placed in step.
  Future<bool> _arm(PlannerReminder r) async {
    final rings = await Planner.arm(r);
    await _book.noteArmed(r, rings);
    return rings;
  }

  Future<void> _toggleDone(PlannerReminder r) async {
    setState(() => r.done = !r.done);
    final err = await _book.saveReminder(r, isNew: false);
    if (err != null) {
      if (mounted) setState(() => r.done = !r.done);
      _say('Not saved — $err');
      return;
    }
    await _arm(r);
  }

  Future<void> _delete(PlannerReminder r) async {
    // Out of the list at once: a swiped row has to leave the tree this frame.
    final at = _reminders.indexOf(r);
    setState(() => _reminders.remove(r));
    final err = await _book.deleteReminder(r);
    if (err != null) {
      if (mounted) setState(() => _reminders.insert(at.clamp(0, _reminders.length), r));
      _say('Not deleted — $err');
      return;
    }
    await Planner.disarm(r);
    await _book.noteArmed(r, false);
    _say(
      'Reminder deleted — ${r.title}',
      action: SnackBarAction(
        label: 'Undo',
        onPressed: () async {
          // Back in as a new row; its alarm follows the new id.
          final again = await _book.saveReminder(r, isNew: true);
          if (again != null) {
            _say('Could not bring it back — $again');
            return;
          }
          if (mounted) setState(() => _reminders.insert(at.clamp(0, _reminders.length), r));
          await _arm(r);
        },
      ),
    );
  }

  Future<void> _editReminder({PlannerReminder? existing}) async {
    final title = TextEditingController(text: existing?.title ?? '');
    final note = TextEditingController(text: existing?.note ?? '');
    var date = existing?.date ?? _day;
    var time = existing?.hour == null
        ? null
        : TimeOfDay(hour: existing!.hour!, minute: existing.minute);
    String? problem;
    var busy = false;

    // Set by the Save button once the reminder is saved and its alarm placed.
    PlannerReminder? kept;
    var rings = false;

    // Saved before the sheet closes, so a refusal is shown in the sheet,
    // beside what the person typed, rather than behind it.
    Future<String?> commit() async {
      final r = existing ?? PlannerReminder(id: '', date: date, title: '');
      final was = (r.title, r.note, r.date, r.hour, r.minute);
      r
        ..title = title.text.trim()
        ..note = note.text.trim()
        ..date = date
        ..hour = time?.hour
        ..minute = time?.minute ?? 0;
      final err = await _book.saveReminder(r, isNew: existing == null);
      if (err != null) {
        r
          ..title = was.$1
          ..note = was.$2
          ..date = was.$3
          ..hour = was.$4
          ..minute = was.$5;
        if (mounted) setState(() {});
        return err;
      }
      if (existing == null) _reminders.add(r);
      if (mounted) setState(() {});
      rings = await _arm(r);
      kept = r;
      return null;
    }

    final result = await contentSheet<String>(
      context,
      title: existing == null ? 'New reminder' : 'Edit reminder',
      sub: _book.cloud
          ? 'Only you see it. Saved to your account; with a time set, this phone rings then.'
          : 'Only you see it. With a time set, this phone rings then.',
      builder: (ctx, setSheet) {
        final c = ctx.sr;
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          TextField(
            controller: title,
            autofocus: existing == null,
            textCapitalization: TextCapitalization.sentences,
            maxLength: 120,
            decoration: fieldDeco(c, 'What to remember — e.g. Collect Unit Test sheets')
                .copyWith(counterText: ''),
            style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
            onChanged: (_) {
              if (problem != null) setSheet(() => problem = null);
            },
          ),
          const SizedBox(height: 10),
          TextField(
            controller: note,
            minLines: 2,
            maxLines: 4,
            maxLength: 1000,
            textCapitalization: TextCapitalization.sentences,
            decoration: fieldDeco(c, 'A note (optional)').copyWith(counterText: ''),
            style: const TextStyle(fontSize: 13.5),
          ),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              child: _PickTile(
                icon: Icons.event_outlined,
                label: 'Day',
                value: '${_wkShort[date.weekday - 1]} ${date.day} ${_monShort[date.month - 1]} ${date.year}',
                onTap: () async {
                  final t = _today;
                  final picked = await showDatePicker(
                    context: ctx,
                    initialDate: date,
                    firstDate: DateTime(t.year - 2, 1, 1),
                    lastDate: DateTime(t.year + 2, 12, 31),
                  );
                  if (picked != null) setSheet(() => date = _d(picked));
                },
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _PickTile(
                icon: Icons.alarm_outlined,
                label: 'Ring at',
                value: time == null
                    ? 'No time'
                    : plannerTime('${time!.hour.toString().padLeft(2, '0')}:${time!.minute.toString().padLeft(2, '0')}'),
                muted: time == null,
                onTap: () async {
                  final picked = await showTimePicker(
                    context: ctx,
                    initialTime: time ?? const TimeOfDay(hour: 9, minute: 0),
                  );
                  if (picked != null) setSheet(() => time = picked);
                },
                onClear: time == null ? null : () => setSheet(() => time = null),
              ),
            ),
          ]),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final (label, h, m) in const [
              ('8:00 am', 8, 0),
              ('Lunch', 13, 0),
              ('After school', 15, 30),
              ('Evening', 19, 0),
            ])
              GestureDetector(
                onTap: () => setSheet(() => time = TimeOfDay(hour: h, minute: m)),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                  decoration: BoxDecoration(
                    color: time?.hour == h && time?.minute == m ? c.toneBg[Tone.brand] : c.canvas,
                    borderRadius: BorderRadius.circular(99),
                    border: Border.all(
                        color: time?.hour == h && time?.minute == m
                            ? c.brandSolid.withValues(alpha: 0.4)
                            : c.hairline),
                  ),
                  child: Text(label,
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.muted)),
                ),
              ),
          ]),
          if (problem != null) ...[
            const SizedBox(height: 10),
            Text(problem!,
                style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.tone[Tone.destructive])),
          ],
          const SizedBox(height: 16),
          Row(children: [
            if (existing != null) ...[
              Expanded(
                child: BrandButton('Delete',
                    ghost: true,
                    icon: Icons.delete_outline,
                    onTap: busy ? null : () => Navigator.of(ctx).pop('delete')),
              ),
              const SizedBox(width: 10),
            ],
            Expanded(
              flex: 2,
              child: BrandButton(
                busy
                    ? 'Saving…'
                    : existing == null
                        ? 'Save reminder'
                        : 'Save changes',
                icon: busy ? null : Icons.check_rounded,
                onTap: busy
                    ? null
                    : () async {
                        if (title.text.trim().isEmpty) {
                          setSheet(() => problem = 'Give the reminder a title first.');
                          return;
                        }
                        setSheet(() {
                          busy = true;
                          problem = null;
                        });
                        final err = await commit();
                        if (!ctx.mounted) return;
                        if (err != null) {
                          setSheet(() {
                            busy = false;
                            problem = 'Not saved — $err';
                          });
                          return;
                        }
                        Navigator.of(ctx).pop('saved');
                      },
              ),
            ),
          ]),
          // Clear of the gesture bar. Zero while the keyboard is up, which
          // already lifts the sheet above it.
          SizedBox(height: MediaQuery.of(ctx).padding.bottom),
        ]);
      },
    );

    if (!mounted) return;
    if (result == 'delete' && existing != null) {
      await _delete(existing);
      return;
    }
    final r = kept;
    if (r == null) return;

    final exact = rings && await PushService.exactAllowed();
    if (!mounted) return;
    if (!_same(r.date, _day)) _go(r.date);
    final when = r.at;
    _say(
      when == null
          ? 'Reminder saved'
          : rings
              ? exact
                  ? 'Reminder set — this phone rings at ${r.timeLabel}'
                  : 'Reminder set for ${r.timeLabel} — Android may ring it a little late'
              : when.isBefore(DateTime.now())
                  ? 'Reminder saved — that time has already passed'
                  : 'Reminder saved — notifications are off on this phone',
      // Android 14+ holds exact alarms back until the person allows them.
      // Opening the planner again re-places every reminder, exactly once the
      // switch is on — see [PlannerBook.rearm].
      action: rings && !exact
          ? SnackBarAction(label: 'Ring on time', onPressed: PushService.askForExact)
          : null,
    );
  }

  // ── Notes: write, edit, delete ──

  Future<void> _deleteNote(PlannerNote n) async {
    final at = _notes.indexOf(n);
    setState(() => _notes.remove(n));
    final err = await _book.deleteNote(n);
    if (err != null) {
      if (mounted) setState(() => _notes.insert(at.clamp(0, _notes.length), n));
      _say('Not deleted — $err');
      return;
    }
    _say(
      'Note deleted',
      action: SnackBarAction(
        label: 'Undo',
        onPressed: () async {
          final again = await _book.saveNote(n, isNew: true);
          if (again != null) {
            _say('Could not bring it back — $again');
            return;
          }
          if (mounted) setState(() => _notes.insert(at.clamp(0, _notes.length), n));
        },
      ),
    );
  }

  Future<void> _editNote({PlannerNote? existing}) async {
    final title = TextEditingController(text: existing?.title ?? '');
    final body = TextEditingController(text: existing?.body ?? '');
    var date = existing?.date ?? _day;
    var colour = existing?.colour ?? 'yellow';
    String? problem;
    var busy = false;
    PlannerNote? kept;

    Future<String?> commit() async {
      final n = existing ?? PlannerNote(id: '', date: date);
      final was = (n.title, n.body, n.date, n.colour);
      n
        ..title = title.text.trim()
        ..body = body.text.trim()
        ..date = date
        ..colour = colour;
      final err = await _book.saveNote(n, isNew: existing == null);
      if (err != null) {
        n
          ..title = was.$1
          ..body = was.$2
          ..date = was.$3
          ..colour = was.$4;
        if (mounted) setState(() {});
        return err;
      }
      if (existing == null) _notes.add(n);
      if (mounted) setState(() {});
      kept = n;
      return null;
    }

    final result = await contentSheet<String>(
      context,
      title: existing == null ? 'New note' : 'Edit note',
      sub: _book.cloud
          ? 'Only you see it. Saved to your account, on the day you pick.'
          : 'Only you see it. Kept on this phone, on the day you pick.',
      builder: (ctx, setSheet) {
        final c = ctx.sr;
        final sw = _NoteSwatch.of(colour);
        final plain = InputDecoration(
          isDense: true,
          filled: false,
          border: InputBorder.none,
          enabledBorder: InputBorder.none,
          focusedBorder: InputBorder.none,
          contentPadding: EdgeInsets.zero,
          counterText: '',
        );
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          // The note itself, in its colour: what is typed here is the card.
          AnimatedContainer(
            duration: const Duration(milliseconds: 200),
            padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
            decoration: BoxDecoration(
              color: sw.paperFor(ctx),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: sw.ink.withValues(alpha: 0.28)),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              TextField(
                controller: title,
                maxLength: 120,
                textCapitalization: TextCapitalization.sentences,
                decoration: plain.copyWith(
                  hintText: 'Title (optional)',
                  hintStyle: TextStyle(color: c.faint, fontWeight: FontWeight.w600),
                ),
                style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700, color: c.ink),
                onChanged: (_) {
                  if (problem != null) setSheet(() => problem = null);
                },
              ),
              const SizedBox(height: 8),
              TextField(
                controller: body,
                autofocus: existing == null,
                minLines: 4,
                maxLines: 9,
                maxLength: 4000,
                textCapitalization: TextCapitalization.sentences,
                keyboardType: TextInputType.multiline,
                decoration: plain.copyWith(
                  hintText: 'Write your note — a plan, a list, anything for this day',
                  hintStyle: TextStyle(color: c.faint),
                ),
                style: TextStyle(fontSize: 14, height: 1.45, color: c.ink),
                onChanged: (_) {
                  if (problem != null) setSheet(() => problem = null);
                },
              ),
            ]),
          ),
          const SizedBox(height: 12),
          _PickTile(
            icon: Icons.event_outlined,
            label: 'Day',
            value: '${_wkShort[date.weekday - 1]} ${date.day} ${_monShort[date.month - 1]} ${date.year}',
            onTap: () async {
              final t = _today;
              final picked = await showDatePicker(
                context: ctx,
                initialDate: date,
                firstDate: DateTime(t.year - 2, 1, 1),
                lastDate: DateTime(t.year + 2, 12, 31),
              );
              if (picked != null) setSheet(() => date = _d(picked));
            },
          ),
          const SizedBox(height: 14),
          Row(children: [
            Text('Colour',
                style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: c.muted)),
            const Spacer(),
            for (final name in plannerNoteColours)
              Padding(
                padding: const EdgeInsets.only(left: 8),
                child: Semantics(
                  button: true,
                  selected: colour == name,
                  label: '${name[0].toUpperCase()}${name.substring(1)} note',
                  child: GestureDetector(
                    onTap: () => setSheet(() => colour = name),
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 160),
                      width: 30,
                      height: 30,
                      decoration: BoxDecoration(
                        color: _NoteSwatch.of(name).paperFor(ctx),
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: _NoteSwatch.of(name).ink.withValues(alpha: colour == name ? 1 : 0.45),
                          width: colour == name ? 2.4 : 1.2,
                        ),
                      ),
                      child: colour == name
                          ? Icon(Icons.check_rounded, size: 16, color: _NoteSwatch.of(name).ink)
                          : null,
                    ),
                  ),
                ),
              ),
          ]),
          if (problem != null) ...[
            const SizedBox(height: 10),
            Text(problem!,
                style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.tone[Tone.destructive])),
          ],
          const SizedBox(height: 16),
          Row(children: [
            if (existing != null) ...[
              Expanded(
                child: BrandButton('Delete',
                    ghost: true,
                    icon: Icons.delete_outline,
                    onTap: busy ? null : () => Navigator.of(ctx).pop('delete')),
              ),
              const SizedBox(width: 10),
            ],
            Expanded(
              flex: 2,
              child: BrandButton(
                busy
                    ? 'Saving…'
                    : existing == null
                        ? 'Save note'
                        : 'Save changes',
                icon: busy ? null : Icons.check_rounded,
                onTap: busy
                    ? null
                    : () async {
                        if (title.text.trim().isEmpty && body.text.trim().isEmpty) {
                          setSheet(() => problem = 'Write something on the note first.');
                          return;
                        }
                        setSheet(() {
                          busy = true;
                          problem = null;
                        });
                        final err = await commit();
                        if (!ctx.mounted) return;
                        if (err != null) {
                          setSheet(() {
                            busy = false;
                            problem = 'Not saved — $err';
                          });
                          return;
                        }
                        Navigator.of(ctx).pop('saved');
                      },
              ),
            ),
          ]),
          SizedBox(height: MediaQuery.of(ctx).padding.bottom),
        ]);
      },
    );

    if (!mounted) return;
    if (result == 'delete' && existing != null) {
      await _deleteNote(existing);
      return;
    }
    final n = kept;
    if (n == null) return;
    if (!_same(n.date, _day)) _go(n.date);
    _say(existing == null ? 'Note saved' : 'Note updated');
  }
}

// ═════════════════════════ Pieces ═════════════════════════

class _IconBtn extends StatelessWidget {
  const _IconBtn({required this.icon, required this.onTap, this.tooltip});
  final IconData icon;
  final VoidCallback onTap;
  final String? tooltip;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final btn = GestureDetector(
      onTap: onTap,
      child: Container(
        width: 40,
        height: 40,
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: BorderRadius.circular(SRGap.control),
          border: Border.all(color: c.cardLine.withValues(alpha: 0.7)),
        ),
        child: Icon(icon, size: 22, color: c.brandInk),
      ),
    );
    return tooltip == null ? btn : Tooltip(message: tooltip!, child: btn);
  }
}

class _HeroArrow extends StatelessWidget {
  const _HeroArrow({required this.icon, required this.onTap});
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: 0.18),
            borderRadius: BorderRadius.circular(11),
            border: Border.all(color: Colors.white.withValues(alpha: 0.22)),
          ),
          child: Icon(icon, size: 20, color: Colors.white),
        ),
      );
}

class _HeroStat extends StatelessWidget {
  const _HeroStat({
    required this.icon,
    required this.value,
    required this.label,
    required this.active,
    required this.onTap,
  });
  final IconData icon;
  final String value, label;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        // Four across a phone: the icon and the figure share a line and the
        // word sits under them, shrinking rather than clipping at large text.
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          padding: const EdgeInsets.fromLTRB(9, 8, 6, 8),
          decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: active ? 0.3 : 0.14),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: Colors.white.withValues(alpha: active ? 0.55 : 0.2)),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(icon, size: 15, color: Colors.white.withValues(alpha: 0.9)),
              const SizedBox(width: 6),
              Text(value,
                  style: const TextStyle(fontSize: 17, height: 1.1, fontWeight: FontWeight.w800, color: Colors.white)),
            ]),
            const SizedBox(height: 2),
            FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(label,
                  maxLines: 1,
                  style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: Colors.white.withValues(alpha: 0.85))),
            ),
          ]),
        ),
      ),
    );
  }
}

class _SectionHead extends StatelessWidget {
  const _SectionHead({required this.icon, required this.tone, required this.title, this.count, this.action});
  final IconData icon;
  final Tone tone;
  final String title;
  final int? count;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 2),
      child: Row(children: [
        Container(
          width: 26,
          height: 26,
          decoration: BoxDecoration(color: c.toneBg[tone], borderRadius: BorderRadius.circular(8)),
          child: Icon(icon, size: 15, color: c.tone[tone]),
        ),
        const SizedBox(width: 9),
        Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, letterSpacing: -0.1)),
        if (count != null && count! > 0) ...[
          const SizedBox(width: 7),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1.5),
            decoration: BoxDecoration(color: c.toneBg[tone], borderRadius: BorderRadius.circular(99)),
            child: Text('$count',
                style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: c.tone[tone])),
          ),
        ],
        const Spacer(),
        ?action,
      ]),
    );
  }
}

class _AddChip extends StatelessWidget {
  const _AddChip({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
        decoration: BoxDecoration(
          gradient: LinearGradient(colors: [c.brandSolid, c.brandSolid2]),
          borderRadius: BorderRadius.circular(99),
          boxShadow: [
            BoxShadow(blurRadius: 10, offset: const Offset(0, 4), color: c.brandSolid.withValues(alpha: 0.3)),
          ],
        ),
        child: const Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.add_rounded, size: 16, color: Colors.white),
          SizedBox(width: 3),
          Text('Add', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: Colors.white)),
        ]),
      ),
    );
  }
}

class _EventCard extends StatelessWidget {
  const _EventCard({required this.event, required this.day});
  final PlannerEvent event;
  final DateTime day;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final e = event;
    final span = e.dayOfSpan(day);
    return SRCard(
      accent: c.tone[e.tone],
      padding: const EdgeInsets.fromLTRB(16, 14, 14, 14),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        NavChip(icon: eventKindIcon(e.type), tone: e.tone, size: 42, radius: 13),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(
                child: Text(e.title,
                    style: const TextStyle(fontSize: 14.5, height: 1.3, fontWeight: FontWeight.w700)),
              ),
              const SizedBox(width: 8),
              Pill(eventKindLabel(e.type.isEmpty ? 'Event' : e.type), tone: e.tone),
            ]),
            if (e.closesSchool) ...[
              const SizedBox(height: 5),
              Row(children: [
                Icon(Icons.event_busy_outlined, size: 13, color: c.tone[Tone.destructive]),
                const SizedBox(width: 5),
                Text('School closed',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: c.tone[Tone.destructive])),
              ]),
            ],
            if (e.description.isNotEmpty && e.description != 'School closed') ...[
              const SizedBox(height: 4),
              Text(e.description, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
            ],
            const SizedBox(height: 8),
            Wrap(spacing: 6, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
              Pill(e.scope ?? 'Whole school', tone: e.scope == null ? Tone.neutral : Tone.brand),
              if (span != null) Pill(span, tone: Tone.neutral),
              if (e.spanDays > 1)
                Text('${_monShort[e.from.month - 1]} ${e.from.day} – ${_monShort[e.to.month - 1]} ${e.to.day}',
                    style: TextStyle(fontSize: 11, color: c.faint)),
            ]),
          ]),
        ),
      ]),
    );
  }
}

class _ExamCard extends StatelessWidget {
  const _ExamCard({required this.exam, required this.papers});
  final String exam;
  final List<PlannerPaper> papers;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final draft = papers.any((p) => p.draft);
    return SRCard(
      padding: const EdgeInsets.fromLTRB(14, 13, 14, 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const NavChip(glyph: 'exams', size: 38, radius: 12, tone: Tone.warning),
          const SizedBox(width: 11),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(exam,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
              Text('${papers.length} paper${papers.length == 1 ? '' : 's'} today',
                  style: TextStyle(fontSize: 11.5, color: c.muted)),
            ]),
          ),
          if (draft) const Pill('Draft', tone: Tone.neutral),
        ]),
        const SizedBox(height: 8),
        for (final (i, p) in papers.indexed) ...[
          if (i > 0) Container(height: 1, color: c.hairline),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SizedBox(
                width: 66,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(p.starts == null ? 'TBA' : plannerTime(p.starts!),
                      style: TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: c.tone[Tone.warning])),
                  if (p.ends != null)
                    Text('to ${plannerTime(p.ends!)}', style: TextStyle(fontSize: 11, color: c.faint)),
                ]),
              ),
              Container(
                width: 3,
                height: 34,
                margin: const EdgeInsets.only(right: 11),
                decoration: BoxDecoration(
                  color: c.tone[Tone.warning]!.withValues(alpha: 0.5),
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(p.subject, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  Text(
                    p.classes.isEmpty
                        ? 'Class not named'
                        : '${p.classes.length == 1 ? 'Class' : 'Classes'} ${p.classes.join(', ')}',
                    style: TextStyle(fontSize: 12, height: 1.35, color: c.muted),
                  ),
                ]),
              ),
            ]),
          ),
        ],
      ]),
    );
  }
}

class _ReminderRow extends StatelessWidget {
  const _ReminderRow({
    super.key,
    required this.reminder,
    required this.onToggle,
    required this.onTap,
    required this.onDelete,
  });
  final PlannerReminder reminder;
  final VoidCallback onToggle, onTap, onDelete;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final r = reminder;
    final past = r.at != null && r.at!.isBefore(DateTime.now()) && !r.done;
    return Dismissible(
      key: ValueKey('dismiss-${r.id}'),
      direction: DismissDirection.endToStart,
      onDismissed: (_) => onDelete(),
      background: Container(
        alignment: Alignment.centerRight,
        padding: const EdgeInsets.only(right: 18),
        decoration: BoxDecoration(
          color: c.toneBg[Tone.destructive],
          borderRadius: BorderRadius.circular(14),
        ),
        child: Icon(Icons.delete_outline, color: c.tone[Tone.destructive]),
      ),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 11),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            GestureDetector(
              onTap: onToggle,
              child: Padding(
                padding: const EdgeInsets.only(top: 1),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 200),
                  width: 24,
                  height: 24,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: r.done ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
                    border: r.done ? null : Border.all(color: c.brandSolid.withValues(alpha: 0.5), width: 2),
                  ),
                  child: r.done ? const Icon(Icons.check_rounded, size: 16, color: Colors.white) : null,
                ),
              ),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(r.title,
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: r.done ? c.faint : c.ink,
                      decoration: r.done ? TextDecoration.lineThrough : null,
                      decorationColor: c.faint,
                    )),
                if (r.note.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(r.note,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
                ],
              ]),
            ),
            if (r.timeLabel != null) ...[
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3.5),
                decoration: BoxDecoration(
                  color: r.done
                      ? c.toneBg[Tone.neutral]
                      : past
                          ? c.toneBg[Tone.warning]
                          : c.toneBg[Tone.brand],
                  borderRadius: BorderRadius.circular(99),
                ),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Icon(Icons.alarm_rounded,
                      size: 12,
                      color: r.done
                          ? c.faint
                          : past
                              ? c.tone[Tone.warning]
                              : c.brandInk),
                  const SizedBox(width: 4),
                  Text(r.timeLabel!,
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w700,
                        color: r.done
                            ? c.faint
                            : past
                                ? c.tone[Tone.warning]
                                : c.brandInk,
                      )),
                ]),
              ),
            ],
          ]),
        ),
      ),
    );
  }
}

class _PickTile extends StatelessWidget {
  const _PickTile({
    required this.icon,
    required this.label,
    required this.value,
    required this.onTap,
    this.onClear,
    this.muted = false,
  });
  final IconData icon;
  final String label, value;
  final VoidCallback onTap;
  final VoidCallback? onClear;
  final bool muted;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
        decoration: BoxDecoration(
          color: c.canvas,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: c.hairline),
        ),
        child: Row(children: [
          Icon(icon, size: 18, color: c.brandInk),
          const SizedBox(width: 9),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              KLabel(label),
              Text(value,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                    color: muted ? c.faint : c.ink,
                  )),
            ]),
          ),
          if (onClear != null)
            GestureDetector(
              onTap: onClear,
              child: Padding(
                padding: const EdgeInsets.all(4),
                child: Icon(Icons.close_rounded, size: 16, color: c.faint),
              ),
            ),
        ]),
      ),
    );
  }
}

class _EmptyDay extends StatelessWidget {
  const _EmptyDay({
    required this.weekend,
    required this.label,
    required this.onAdd,
    required this.onAddNote,
  });
  final bool weekend;
  final String label;

  /// Null when the app-only extras are off: a person's own reminders and
  /// notes are not on the web. See `web_parity.dart`.
  final VoidCallback? onAdd, onAddNote;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      padding: const EdgeInsets.fromLTRB(20, 26, 20, 20),
      child: Column(children: [
        NavChip(
          icon: weekend ? Icons.weekend_outlined : Icons.wb_sunny_outlined,
          tone: weekend ? Tone.neutral : Tone.brand,
          size: 60,
          radius: 20,
        ),
        const SizedBox(height: 14),
        Text(weekend ? 'A quiet weekend' : 'Nothing planned',
            style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
        const SizedBox(height: 4),
        Text(
          onAdd == null
              ? (weekend
                  ? 'No school events on $label.'
                  : 'Nothing on the school calendar on $label.')
              : weekend
                  ? 'No school events, exams, reminders or notes on $label.'
                  : 'No calendar entries, papers, reminders or notes on $label — a regular school day.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
        ),
        if (onAdd != null && onAddNote != null) ...[
        const SizedBox(height: 16),
        Row(children: [
          Expanded(
            child: BrandButton('Reminder', icon: Icons.add_alarm_outlined, onTap: onAdd),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: BrandButton('Note', ghost: true, icon: Icons.edit_note_outlined, onTap: onAddNote),
          ),
        ]),
        ],
      ]),
    );
  }
}

/// A note's colour: [paper] behind the words in the light theme, [ink] for
/// its edge, its dot on the week strip, and its tint in the dark theme.
class _NoteSwatch {
  const _NoteSwatch(this.paper, this.ink);
  final Color paper, ink;

  static const _all = {
    'yellow': _NoteSwatch(Color(0xFFFFF3BF), Color(0xFFC08F00)),
    'green': _NoteSwatch(Color(0xFFDDF5E3), Color(0xFF2B9150)),
    'blue': _NoteSwatch(Color(0xFFDDEBFF), Color(0xFF3A72CF)),
    'pink': _NoteSwatch(Color(0xFFFFE1EC), Color(0xFFCF4A82)),
    'purple': _NoteSwatch(Color(0xFFEDE4FF), Color(0xFF7D52CF)),
    'grey': _NoteSwatch(Color(0xFFECEFF2), Color(0xFF6A7581)),
  };

  static _NoteSwatch of(String colour) => _all[colour] ?? _all['yellow']!;

  /// Pastel paper in the light theme; in the dark one a pastel would glare,
  /// so the card takes a tint of the ink instead.
  Color paperFor(BuildContext context) => Theme.of(context).brightness == Brightness.dark
      ? Color.alphaBlend(ink.withValues(alpha: 0.22), context.sr.card)
      : paper;
}

/// A day's notes as sticky notes: one across the width, more in two columns
/// that fill side by side.
class _NoteBoard extends StatelessWidget {
  const _NoteBoard({required this.notes, required this.onOpen});
  final List<PlannerNote> notes;
  final void Function(PlannerNote) onOpen;

  @override
  Widget build(BuildContext context) {
    if (notes.length == 1) return _NoteCard(note: notes.first, onTap: () => onOpen(notes.first));
    Widget column(int parity) => Column(children: [
          for (final (i, n) in notes.indexed)
            if (i % 2 == parity)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _NoteCard(key: ValueKey(n.id), note: n, onTap: () => onOpen(n)),
              ),
        ]);
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Expanded(child: column(0)),
      const SizedBox(width: 10),
      Expanded(child: column(1)),
    ]);
  }
}

class _NoteCard extends StatelessWidget {
  const _NoteCard({super.key, required this.note, required this.onTap});
  final PlannerNote note;
  final VoidCallback onTap;

  static const _mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  String? get _edited {
    final u = note.updatedAt;
    if (u == null) return null;
    final now = DateTime.now();
    if (u.year == now.year && u.month == now.month && u.day == now.day) {
      return 'Edited ${plannerTime('${u.hour.toString().padLeft(2, '0')}:${u.minute.toString().padLeft(2, '0')}')}';
    }
    return 'Edited ${u.day} ${_mon[u.month - 1]}';
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final sw = _NoteSwatch.of(note.colour);
    final hasTitle = note.title.trim().isNotEmpty;
    final hasBody = note.body.trim().isNotEmpty;
    return Material(
      color: sw.paperFor(context),
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 11),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: sw.ink.withValues(alpha: 0.22)),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (hasTitle)
              Text(note.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, height: 1.3, color: c.ink)),
            if (hasTitle && hasBody) const SizedBox(height: 4),
            if (hasBody)
              Text(note.body,
                  maxLines: 7,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: hasTitle ? c.muted : c.ink)),
            if (_edited != null) ...[
              const SizedBox(height: 8),
              Row(children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(color: sw.ink, shape: BoxShape.circle),
                ),
                const SizedBox(width: 6),
                Text(_edited!, style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: c.faint)),
              ]),
            ],
          ]),
        ),
      ),
    );
  }
}

class _Quiet extends StatelessWidget {
  const _Quiet({required this.icon, required this.text, this.onTap});
  final IconData icon;
  final String text;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        decoration: BoxDecoration(
          color: c.card.withValues(alpha: 0.6),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: c.hairline),
        ),
        child: Row(children: [
          Icon(icon, size: 18, color: c.faint),
          const SizedBox(width: 10),
          Expanded(child: Text(text, style: TextStyle(fontSize: 12.5, color: c.muted))),
        ]),
      ),
    );
  }
}

class _Notice extends StatelessWidget {
  const _Notice({required this.text, required this.onRetry});
  final String text;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.warning],
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(children: [
        Icon(Icons.cloud_off_outlined, size: 18, color: c.tone[Tone.warning]),
        const SizedBox(width: 10),
        Expanded(child: Text(text, style: TextStyle(fontSize: 12.5, color: c.tone[Tone.warning]))),
        GestureDetector(
          onTap: onRetry,
          child: Text('Retry',
              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: c.tone[Tone.warning])),
        ),
      ]),
    );
  }
}

class _Skeleton extends StatelessWidget {
  const _Skeleton();

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      height: 64,
      decoration: BoxDecoration(
        color: c.card.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: c.hairline),
      ),
      child: Center(
        child: SizedBox(
          width: 18,
          height: 18,
          child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
        ),
      ),
    );
  }
}
