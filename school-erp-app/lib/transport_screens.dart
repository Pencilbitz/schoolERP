/// Transport on the staff side: the day's bus runs, the register each bus
/// takes, the fleet, and the day's swaps.
///
/// Who sees what is decided in the database (0663, 0664), not here:
///   * the `transport` grant sees every run and the fleet;
///   * `transport` edit marks any run, any past day, and swaps a bus or its
///     crew for a day, a range of days, or permanently;
///   * a driver or attendant sees and marks only their own bus, today —
///     after any swap, so the person covering a run is the one who gets it.
/// The screen reads `can_mark`, `my_role` and the `*_changed` flags off each
/// run and draws from them, so a phone never offers what the server refuses.
library;

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'parent_screens.dart' show Meter;
import 'portal_data.dart' show dayMon, schoolToday;
import 'staff_modules.dart';
import 'theme.dart';
import 'widgets.dart';

final _app = AppState.I;

/// Dials [phone]; quietly nothing when there is no number.
Future<void> dialNumber(BuildContext context, String phone) async {
  final digits = phone.replaceAll(RegExp(r'[^0-9+]'), '');
  if (digits.isEmpty) return;
  final ok = await launchUrl(Uri(scheme: 'tel', path: digits));
  if (!ok && context.mounted) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text('Could not dial $phone')));
  }
}

String _hm(DateTime? t) {
  if (t == null) return '';
  final h12 = t.hour % 12 == 0 ? 12 : t.hour % 12;
  return '$h12:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'am' : 'pm'}';
}

(String, Tone, IconData) tripState(String status, DateTime? started, DateTime? done) =>
    switch (status) {
      'started' => ('On the way · ${_hm(started)}', Tone.info, Icons.directions_bus),
      'completed' => ('Completed · ${_hm(done)}', Tone.success, Icons.check_circle),
      _ => ('Not started', Tone.neutral, Icons.schedule),
    };

/// A pill with a leading icon — the status language of these screens.
class _IconPill extends StatelessWidget {
  const _IconPill(this.label, this.icon, this.tone);
  final String label;
  final IconData icon;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.fromLTRB(8, 4, 10, 4),
      decoration: BoxDecoration(
          color: c.toneBg[tone], borderRadius: BorderRadius.circular(999)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 13, color: c.tone[tone]),
        const SizedBox(width: 4),
        Text(label,
            style: TextStyle(
                fontSize: 11.5, fontWeight: FontWeight.w700, color: c.tone[tone])),
      ]),
    );
  }
}

/// The amber "alternate today" notice. [lines] say what changed.
class SwapBanner extends StatelessWidget {
  const SwapBanner({
    super.key,
    required this.title,
    required this.lines,
    this.reason = '',
    this.dense = false,
  });
  final String title;
  final List<String> lines;
  final String reason;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final ink = c.tone[Tone.warning];
    return Container(
      width: double.infinity,
      padding: EdgeInsets.all(dense ? 9 : 12),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.warning],
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: ink!.withValues(alpha: 0.35)),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(Icons.swap_horiz, size: dense ? 17 : 20, color: ink),
        const SizedBox(width: 8),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title,
                style: TextStyle(
                    fontSize: dense ? 12 : 13, fontWeight: FontWeight.w800, color: ink)),
            for (final l in lines)
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Text(l,
                    style: TextStyle(
                        fontSize: dense ? 12 : 12.5,
                        fontWeight: FontWeight.w600,
                        color: c.ink)),
              ),
            if (reason.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 3),
                child: Text('Reason: $reason',
                    style: TextStyle(
                        fontSize: 11.5, fontStyle: FontStyle.italic, color: c.muted)),
              ),
          ]),
        ),
      ]),
    );
  }
}

/* ========================================================================== */
/* The day's runs, and the fleet                                              */
/* ========================================================================== */

class StaffTransportScreen extends StatefulWidget {
  const StaffTransportScreen({super.key});
  @override
  State<StaffTransportScreen> createState() => _StaffTransportScreenState();
}

class _StaffTransportScreenState extends State<StaffTransportScreen> {
  ModuleBoard<FleetRow> _fleet = const ModuleBoard();
  ModuleBoard<TransportRun> _runs = const ModuleBoard();
  bool _loading = true;
  DateTime _day = schoolToday();

  /// The fleet is a module read; crew without the grant never see it.
  bool get _seesFleet => _app.can('transport');

  @override
  void initState() {
    super.initState();
    if (_app.isShowroom) {
      _loading = false;
    } else {
      WidgetsBinding.instance.addPostFrameCallback((_) => _load());
    }
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final results = await Future.wait([
      StaffModules.runs(_day),
      if (_seesFleet) StaffModules.fleet(),
    ]);
    if (!mounted) return;
    setState(() {
      _runs = results[0] as ModuleBoard<TransportRun>;
      if (results.length > 1) _fleet = results[1] as ModuleBoard<FleetRow>;
      _loading = false;
    });
  }

  Future<void> _reloadRuns() async {
    final r = await StaffModules.runs(_day);
    if (mounted) setState(() => _runs = r);
  }

  void _shiftDay(int by) {
    final next = _day.add(Duration(days: by));
    if (next.isAfter(schoolToday())) return;
    setState(() => _day = next);
    _reloadRuns();
  }

  Future<void> _open(TransportRun run) async {
    await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => TransportRunScreen(run: run, day: _day)));
    if (mounted) _reloadRuns();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final demo = _app.isShowroom;
    final runs = demo ? _demoRuns : _runs.rows;
    final isToday = _day == schoolToday();
    final crewOnly = !demo && !_seesFleet;
    final swapped = runs.where((r) => r.isSwapped).length;

    return SRScaffold(
      header: PageHead(
          title: 'Transport',
          sub: demo
              ? 'Demo data'
              : _loading
                  ? 'Reading the buses…'
                  : crewOnly
                      ? 'Your bus${runs.length == 1 ? '' : 'es'} · ${isToday ? 'today' : dayMon(_day)}'
                      : '${runs.length} run${runs.length == 1 ? '' : 's'}'
                          '${swapped > 0 ? ' · $swapped swapped' : ''}',
          glyph: 'transport'),
      dock: staffDock,
      children: [
        _dayBar(c, demo, isToday),
        const SizedBox(height: 10),
        if (!demo && _loading)
          const Center(
              child: Padding(
                  padding: EdgeInsets.all(28),
                  child: CircularProgressIndicator()))
        else if (!demo && _runs.error != null)
          _errorCard(c, 'The buses could not be read', _runs.error!)
        else if (runs.isEmpty)
          _emptyCard(c, crewOnly, isToday)
        else ...[
          if (runs.length > 1) ...[
            _summary(c, runs),
            const SizedBox(height: 14),
          ],
          _sectionLabel(c, crewOnly ? 'YOUR RUNS' : 'RUNS'),
          for (final r in runs) ...[
            _RunCard(run: r, onTap: demo ? null : () => _open(r)),
            const SizedBox(height: 10),
          ],
        ],
        if (demo || _seesFleet) ...[
          const SizedBox(height: 8),
          _sectionLabel(c, 'FLEET'),
          _fleetCard(c, demo),
        ],
        if (demo) ...[
          const SizedBox(height: 10),
          Center(
            child: Text('Demo data — sign in to read your school’s buses.',
                style: TextStyle(fontSize: 12, color: c.faint)),
          ),
        ],
      ],
    );
  }

  Widget _dayBar(SRColors c, bool demo, bool isToday) => SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
        child: Row(children: [
          IconButton(
              tooltip: 'Previous day',
              icon: const Icon(Icons.chevron_left),
              onPressed: demo ? null : () => _shiftDay(-1)),
          Expanded(
            child: Column(children: [
              Text(isToday ? 'Today' : dayMon(_day),
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
              if (isToday)
                Text(dayMon(_day), style: TextStyle(fontSize: 11.5, color: c.muted)),
            ]),
          ),
          if (!isToday && !demo)
            TextButton(
                onPressed: () {
                  setState(() => _day = schoolToday());
                  _reloadRuns();
                },
                child: const Text('Today')),
          IconButton(
              tooltip: 'Next day',
              icon: const Icon(Icons.chevron_right),
              onPressed: demo || isToday ? null : () => _shiftDay(1)),
        ]),
      );

  /// The day at a glance: runs, riders, marks, trips under way.
  Widget _summary(SRColors c, List<TransportRun> runs) {
    int sum(int Function(TransportRun) f) => runs.fold(0, (s, r) => s + f(r));
    final riders = sum((r) => r.riders);
    final present = sum((r) => r.present);
    final absent = sum((r) => r.absent);
    final unmarked = sum((r) => r.unmarked);
    final started = runs.where((r) => r.tripStatus == 'started' || r.tripStatus == 'completed').length;
    Widget cell(String label, String value, Tone tone) => Expanded(
          child: Column(children: [
            Text(value,
                style: TextStyle(
                    fontSize: 18, fontWeight: FontWeight.w800, color: c.tone[tone])),
            const SizedBox(height: 2),
            Text(label,
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: c.faint)),
          ]),
        );
    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 14),
      child: Column(children: [
        Row(children: [
          cell('Runs', '${runs.length}', Tone.neutral),
          cell('Riders', '$riders', Tone.brand),
          cell('Present', '$present', Tone.success),
        ]),
        const SizedBox(height: 12),
        Row(children: [
          cell('Absent', '$absent', Tone.destructive),
          cell('Not marked', '$unmarked', Tone.warning),
          cell('Trips started', '$started/${runs.length}', Tone.info),
        ]),
      ]),
    );
  }

  Widget _sectionLabel(SRColors c, String text) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
        child: Text(text,
            style: TextStyle(
                fontSize: 11.5,
                letterSpacing: 0.6,
                fontWeight: FontWeight.w700,
                color: c.faint)),
      );

  Widget _emptyCard(SRColors c, bool crewOnly, bool isToday) => SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
        child: Column(children: [
          Icon(Icons.directions_bus_outlined, size: 30, color: c.faint),
          const SizedBox(height: 10),
          Text(
              crewOnly
                  ? 'No bus is assigned to you ${isToday ? 'today' : 'on this day'}'
                  : 'No bus runs on this day',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
          const SizedBox(height: 4),
          Text(
              crewOnly
                  ? 'The transport office puts you on a route, or swaps you onto one for a day.'
                  : 'Routes and their crews are set up under Transport on the web.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12.5, color: c.muted)),
        ]),
      );

  Widget _errorCard(SRColors c, String title, String why) => SRCard(
        accent: c.tone[Tone.destructive],
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title,
              style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
          const SizedBox(height: 6),
          Text(why, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
          const SizedBox(height: 12),
          BrandButton('Try again', ghost: true, icon: Icons.refresh, onTap: _load),
        ]),
      );

  Widget _fleetCard(SRColors c, bool demo) {
    const demoFleet = [
      ('Route 7 · TN-39-BX-4821', 'K. Murugan · 42 riders', 'On route', Tone.success),
      ('Route 3 · TN-39-BY-1104', 'S. Selvam · 38 riders', 'On route', Tone.success),
      ('Route 5 · TN-39-BZ-2216', 'P. Raja · 29 riders', 'In depot', Tone.neutral),
    ];
    if (!demo && _fleet.error != null) {
      return _errorCard(c, 'The fleet could not be read', _fleet.error!);
    }
    final fleet = _fleet.rows;
    if (!demo && fleet.isEmpty) {
      return SRCard(
        child: Text('No vehicles on the books. Buses are added under Transport on the web.',
            style: TextStyle(fontSize: 12.5, color: c.muted)),
      );
    }
    return SRCard(
      child: Column(children: [
        if (demo)
          for (final (i, b) in demoFleet.indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            _fleetRow(c, b.$1, b.$2, b.$3, b.$4),
          ]
        else
          for (final (i, f) in fleet.indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            _fleetRow(
              c,
              f.registration.isEmpty ? f.name : f.registration,
              [
                if (f.name.isNotEmpty) f.name,
                if (f.capacity > 0) '${f.capacity} seats',
                if (f.routes.isNotEmpty) f.routes.join(', '),
              ].join(' · '),
              !f.active
                  ? 'Off the road'
                  : f.routes.isEmpty
                      ? 'In depot'
                      : 'On a route',
              !f.active
                  ? Tone.destructive
                  : f.routes.isEmpty
                      ? Tone.neutral
                      : Tone.success,
            ),
          ],
      ]),
    );
  }

  Widget _fleetRow(SRColors c, String title, String sub, String state, Tone tone) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(children: [
          const NavChip(glyph: 'transport', size: 38, radius: 12),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
              Text(sub,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: c.muted)),
            ]),
          ),
          Pill(state, tone: tone, dot: true),
        ]),
      );
}

const _demoRuns = [
  TransportRun(
    routeId: 'demo-7', routeName: 'Route 7 · Anna Nagar', routeCode: 'R7',
    kind: 'pickup', vehicleNo: 'TN-39-AB-1234',
    driverName: 'S. Ravi', driverPhone: '', attendantName: 'R. Lakshmi',
    attendantPhone: '', riders: 42, present: 38, absent: 2,
    tripStatus: 'completed', startedAt: null, completedAt: null,
    myRole: 'manager', canMark: false,
    vehicleChanged: true, driverChanged: true,
    usualVehicleNo: 'TN-39-BX-4821', usualDriverName: 'K. Murugan',
    overrideId: 'demo', overrideReason: 'Bus in for service'),
  TransportRun(
    routeId: 'demo-7', routeName: 'Route 7 · Anna Nagar', routeCode: 'R7',
    kind: 'drop', vehicleNo: 'TN-39-BX-4821',
    driverName: 'K. Murugan', driverPhone: '', attendantName: 'R. Lakshmi',
    attendantPhone: '', riders: 42, present: 0, absent: 0,
    tripStatus: 'not_started', startedAt: null, completedAt: null,
    myRole: 'manager', canMark: false),
];

class _RunCard extends StatelessWidget {
  const _RunCard({required this.run, this.onTap});
  final TransportRun run;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final r = run;
    final (state, tone, icon) = tripState(r.tripStatus, r.startedAt, r.completedAt);
    final done = r.riders == 0 ? 0.0 : (r.present + r.absent) / r.riders;
    return SRCard(
      onTap: onTap,
      accent: r.isSwapped
          ? c.tone[Tone.warning]
          : r.mine
              ? c.tone[Tone.brand]
              : null,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: c.toneBg[r.isPickup ? Tone.success : Tone.warning],
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(r.isPickup ? Icons.wb_sunny_outlined : Icons.nights_stay_outlined,
                size: 20, color: c.tone[r.isPickup ? Tone.success : Tone.warning]),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(r.routeName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
              const SizedBox(height: 1),
              Text(
                  '${r.kindLabel} · ${r.vehicleNo.isEmpty ? 'No bus assigned' : r.vehicleNo}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: c.muted)),
            ]),
          ),
          if (onTap != null) Icon(Icons.chevron_right, color: c.faint),
        ]),
        const SizedBox(height: 10),
        Wrap(spacing: 6, runSpacing: 6, children: [
          _IconPill(state, icon, tone),
          if (r.covering)
            const _IconPill('Covering today', Icons.swap_horiz, Tone.warning)
          else if (r.mine)
            const _IconPill('My bus', Icons.person, Tone.brand),
          if (r.isSwapped && !r.covering)
            const _IconPill('Alternate today', Icons.swap_horiz, Tone.warning),
        ]),
        if (r.isSwapped) ...[
          const SizedBox(height: 10),
          SwapBanner(
              title: r.hasDaySwap ? 'Alternate for this day' : 'Changed for this day',
              lines: r.swapLines,
              reason: r.overrideReason,
              dense: true),
        ],
        const SizedBox(height: 12),
        Row(children: [
          Expanded(
              child: Meter(value: done, tone: tone == Tone.neutral ? Tone.brand : tone)),
          const SizedBox(width: 10),
          Text('${(done * 100).round()}%',
              style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: c.muted)),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          _stat(c, '${r.riders}', 'riders', Tone.neutral),
          _stat(c, '${r.present}', 'present', Tone.success),
          _stat(c, '${r.absent}', 'absent', Tone.destructive),
          _stat(c, '${r.unmarked}', 'not marked', Tone.warning),
        ]),
        if (r.driverName.isNotEmpty || r.attendantName.isNotEmpty) ...[
          const SizedBox(height: 8),
          Container(height: 1, color: c.hairline),
          const SizedBox(height: 4),
          if (r.driverName.isNotEmpty)
            _CrewLine(
                role: 'Driver',
                name: r.driverName,
                phone: r.driverPhone,
                swapped: r.driverChanged),
          if (r.attendantName.isNotEmpty)
            _CrewLine(
                role: 'Attendant',
                name: r.attendantName,
                phone: r.attendantPhone,
                swapped: r.attendantChanged),
        ],
      ]),
    );
  }

  Widget _stat(SRColors c, String value, String label, Tone tone) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(value,
              style: TextStyle(
                  fontSize: 15.5, fontWeight: FontWeight.w800, color: c.tone[tone])),
          Text(label, style: TextStyle(fontSize: 10.5, color: c.faint)),
        ]),
      );
}

/// "Driver · K. Murugan · 98…" with a call button when there is a number.
class _CrewLine extends StatelessWidget {
  const _CrewLine({
    required this.role,
    required this.name,
    required this.phone,
    this.swapped = false,
  });
  final String role, name, phone;
  final bool swapped;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: const EdgeInsets.only(top: 2),
      child: Row(children: [
        SizedBox(
            width: 74,
            child: Text(role, style: TextStyle(fontSize: 12, color: c.faint))),
        Expanded(
          child: Text.rich(
            TextSpan(children: [
              TextSpan(text: name),
              if (phone.isNotEmpty)
                TextSpan(text: ' · $phone', style: TextStyle(color: c.muted)),
            ]),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
          ),
        ),
        if (swapped) ...[
          Icon(Icons.swap_horiz, size: 16, color: c.tone[Tone.warning]),
          const SizedBox(width: 2),
        ],
        if (phone.isNotEmpty)
          IconButton(
            visualDensity: VisualDensity.compact,
            icon: Icon(Icons.call, size: 18, color: c.tone[Tone.success]),
            tooltip: 'Call $role',
            onPressed: () => dialNumber(context, phone),
          ),
      ]),
    );
  }
}

/* ========================================================================== */
/* One bus's register                                                         */
/* ========================================================================== */

class TransportRunScreen extends StatefulWidget {
  const TransportRunScreen({super.key, required this.run, required this.day});
  final TransportRun run;
  final DateTime day;
  @override
  State<TransportRunScreen> createState() => _TransportRunScreenState();
}

class _TransportRunScreenState extends State<TransportRunScreen> {
  ModuleBoard<RosterRow> _roster = const ModuleBoard();
  bool _loading = true;
  bool _saving = false;
  bool _tripBusy = false;

  /// The run as last read — replaced after a swap so the banner follows.
  late TransportRun _run = widget.run;

  /// Marks as they stand on the phone: student id → present / absent / null.
  final Map<String, String?> _marks = {};

  /// What the server last said, so Save sends only what changed.
  final Map<String, String?> _saved = {};

  late String _tripStatus = widget.run.tripStatus;
  late DateTime? _startedAt = widget.run.startedAt;
  late DateTime? _completedAt = widget.run.completedAt;

  TransportRun get run => _run;
  bool get _isToday => widget.day == schoolToday();
  bool get _canMark => run.canMark;

  /// Swapping a bus or its crew is the transport office's (0664).
  bool get _canSwap => _app.can('transport', 'edit');

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final b = await StaffModules.roster(run.routeId, run.kind, widget.day);
    if (!mounted) return;
    setState(() {
      _roster = b;
      _marks.clear();
      _saved.clear();
      for (final r in b.rows) {
        _marks[r.studentId] = r.status;
        _saved[r.studentId] = r.status;
      }
      _loading = false;
    });
  }

  /// Re-reads this run's header (crew, swap) after a change.
  Future<void> _reloadRun() async {
    final b = await StaffModules.runs(widget.day);
    if (!mounted) return;
    final fresh = b.rows
        .where((r) => r.routeId == run.routeId && r.kind == run.kind)
        .firstOrNull;
    if (fresh != null) setState(() => _run = fresh);
  }

  Map<String, String?> get _changes => {
        for (final e in _marks.entries)
          if (_saved[e.key] != e.value) e.key: e.value,
      };

  void _set(String id, String status) =>
      setState(() => _marks[id] = _marks[id] == status ? null : status);

  void _allPresent() => setState(() {
        for (final k in _marks.keys) {
          _marks[k] = 'present';
        }
      });

  void _restAbsent() => setState(() {
        for (final k in _marks.keys) {
          _marks[k] ??= 'absent';
        }
      });

  void _say(String s) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(s)));

  Future<void> _save() async {
    final changes = _changes;
    if (changes.isEmpty) return;
    setState(() => _saving = true);
    final err = await StaffModules.markRun(run.routeId, run.kind, widget.day, changes);
    if (!mounted) return;
    setState(() => _saving = false);
    _say(err ?? 'Saved ${changes.length} mark${changes.length == 1 ? '' : 's'}.');
    await _load();
  }

  Future<void> _trip(String status) async {
    setState(() => _tripBusy = true);
    final res = await StaffModules.setTripStatus(run.routeId, run.kind, status);
    if (!mounted) return;
    setState(() {
      _tripBusy = false;
      final t = res.trip;
      if (t != null) {
        _tripStatus = t.status;
        _startedAt = t.startedAt;
        _completedAt = t.completedAt;
      }
    });
    if (res.error != null) _say(res.error!);
  }

  Future<void> _openSwap() async {
    final changed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => _SwapSheet(run: run, day: widget.day),
    );
    if (changed == true && mounted) {
      _say('Bus and crew updated.');
      await _reloadRun();
    }
  }

  Future<void> _removeSwap() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Remove the swap?'),
        content: Text(
            '${run.kindLabel} on ${dayMon(widget.day)} goes back to the usual bus and crew.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Remove')),
        ],
      ),
    );
    if (ok != true) return;
    final err = await StaffModules.clearSwap(run.routeId, run.kind, widget.day);
    if (!mounted) return;
    _say(err ?? 'Back to the usual bus and crew.');
    if (err == null) await _reloadRun();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final rows = _roster.rows;
    final present = _marks.values.where((v) => v == 'present').length;
    final absent = _marks.values.where((v) => v == 'absent').length;
    final unmarked = rows.length - present - absent;
    final dirty = _changes.length;
    final (state, tone, icon) = tripState(_tripStatus, _startedAt, _completedAt);

    // Stops in run order, each with its children.
    final stops = <String, List<RosterRow>>{};
    for (final r in rows) {
      (stops[r.stopId] ??= []).add(r);
    }
    final stopList = stops.values.toList();

    return SRScaffold(
      header: PageHead(
          title: '${run.routeName} · ${run.kindLabel}',
          sub: [
            if (run.vehicleNo.isNotEmpty) run.vehicleNo,
            _isToday ? 'Today' : dayMon(widget.day),
          ].join(' · '),
          glyph: 'transport'),
      dock: (_canMark && rows.isNotEmpty) ? null : staffDock,
      bottom: (_canMark && rows.isNotEmpty) ? _saveBar(c, dirty) : null,
      children: [
        // ---- trip and crew -------------------------------------------------
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(
                child: Text('TRIP',
                    style: TextStyle(
                        fontSize: 11,
                        letterSpacing: 0.6,
                        fontWeight: FontWeight.w700,
                        color: c.faint)),
              ),
              if (run.covering) ...[
                const _IconPill('Covering today', Icons.swap_horiz, Tone.warning),
                const SizedBox(width: 6),
              ],
              _IconPill(state, icon, tone),
            ]),
            if (run.isSwapped) ...[
              const SizedBox(height: 10),
              SwapBanner(
                title: run.hasDaySwap
                    ? 'Alternate bus / crew on ${_isToday ? 'today' : dayMon(widget.day)}'
                    : 'Changed for this day',
                lines: run.swapLines,
                reason: run.overrideReason,
              ),
            ],
            const SizedBox(height: 8),
            _CrewLine(
                role: 'Bus',
                name: run.vehicleNo.isEmpty ? 'Not assigned' : run.vehicleNo,
                phone: '',
                swapped: run.vehicleChanged),
            if (run.driverName.isNotEmpty)
              _CrewLine(
                  role: 'Driver',
                  name: run.driverName,
                  phone: run.driverPhone,
                  swapped: run.driverChanged),
            if (run.attendantName.isNotEmpty)
              _CrewLine(
                  role: 'Attendant',
                  name: run.attendantName,
                  phone: run.attendantPhone,
                  swapped: run.attendantChanged),
            if (_canSwap && !_app.isShowroom) ...[
              const SizedBox(height: 10),
              Row(children: [
                Expanded(
                  child: BrandButton('Change bus / crew',
                      icon: Icons.swap_horiz, ghost: true, onTap: _openSwap),
                ),
                if (run.hasDaySwap) ...[
                  const SizedBox(width: 8),
                  Expanded(
                    child: BrandButton('Remove swap',
                        icon: Icons.undo, ghost: true, onTap: _removeSwap),
                  ),
                ],
              ]),
            ],
            if (_canMark && _isToday) ...[
              const SizedBox(height: 10),
              Row(children: [
                Expanded(
                  child: BrandButton(
                    _tripStatus == 'started' || _tripStatus == 'completed'
                        ? 'Started ${_hm(_startedAt)}'
                        : 'Start trip',
                    icon: Icons.play_arrow,
                    ghost: _tripStatus == 'started' || _tripStatus == 'completed',
                    onTap: _tripBusy ||
                            _tripStatus == 'started' ||
                            _tripStatus == 'completed'
                        ? null
                        : () => _trip('started'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: BrandButton(
                    _tripStatus == 'completed'
                        ? 'Done ${_hm(_completedAt)}'
                        : 'Complete trip',
                    icon: Icons.flag_outlined,
                    ghost: true,
                    onTap: _tripBusy || _tripStatus == 'completed'
                        ? null
                        : () => _trip('completed'),
                  ),
                ),
              ]),
            ],
          ]),
        ),
        const SizedBox(height: 10),
        // ---- tally ---------------------------------------------------------
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              _big(c, '$present', 'Present', Tone.success),
              _big(c, '$absent', 'Absent', Tone.destructive),
              _big(c, '$unmarked', 'Not marked', Tone.warning),
              _big(c, '${rows.length}', 'Riders', Tone.neutral),
            ]),
            const SizedBox(height: 10),
            Meter(value: rows.isEmpty ? 0 : (present + absent) / rows.length),
            if (_canMark && rows.isNotEmpty) ...[
              const SizedBox(height: 12),
              Row(children: [
                Expanded(child: _action(c, 'All present', Icons.done_all, _allPresent)),
                const SizedBox(width: 8),
                Expanded(
                    child: _action(c, 'Rest absent', Icons.person_off_outlined,
                        unmarked > 0 ? _restAbsent : null)),
              ]),
            ],
            if (!_canMark) ...[
              const SizedBox(height: 10),
              Text(
                  run.mine
                      ? 'Drivers and attendants mark today’s trip only. Ask the transport office to correct an earlier day.'
                      : 'You can see this bus but not mark it. Marking needs the transport edit grant, or being on its crew.',
                  style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
            ],
          ]),
        ),
        const SizedBox(height: 14),
        // ---- stops ---------------------------------------------------------
        if (_loading)
          const Center(
              child: Padding(
                  padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (_roster.error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('The bus list could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(_roster.error!,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              const SizedBox(height: 12),
              BrandButton('Try again', ghost: true, icon: Icons.refresh, onTap: _load),
            ]),
          )
        else if (rows.isEmpty)
          SRCard(
            child: Text('No child rides this run on this day.',
                style: TextStyle(fontSize: 13, color: c.muted)),
          )
        else
          for (final (i, stop) in stopList.indexed)
            _stopBlock(c, stop, first: i == 0, last: i == stopList.length - 1),
      ],
    );
  }

  /// One stop on the run's timeline: a dot and a line down the left, the
  /// stop's name and time, then its children.
  Widget _stopBlock(SRColors c, List<RosterRow> stop,
      {required bool first, required bool last}) {
    final here = stop.where((r) => _marks[r.studentId] == 'present').length;
    final allDone = stop.every((r) => _marks[r.studentId] != null);
    final dot = allDone ? c.tone[Tone.success]! : c.tone[Tone.brand]!;
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(
          width: 22,
          child: Column(children: [
            Container(width: 2, height: 10, color: first ? Colors.transparent : c.hairline),
            Container(
              width: 12,
              height: 12,
              decoration: BoxDecoration(
                color: allDone ? dot : c.card,
                shape: BoxShape.circle,
                border: Border.all(color: dot, width: 2.5),
              ),
            ),
            Expanded(
                child: Container(width: 2, color: last ? Colors.transparent : c.hairline)),
          ]),
        ),
        const SizedBox(width: 6),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(2, 4, 2, 8),
                child: Row(children: [
                  Expanded(
                    child: Text(stop.first.stopName,
                        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                  ),
                  if (stop.first.stopTime != null) ...[
                    Icon(Icons.schedule, size: 13, color: c.muted),
                    const SizedBox(width: 3),
                    Text(stop.first.stopTime!,
                        style: TextStyle(
                            fontSize: 12.5, fontWeight: FontWeight.w600, color: c.muted)),
                    const SizedBox(width: 10),
                  ],
                  Pill('$here/${stop.length}', tone: allDone ? Tone.success : Tone.neutral),
                ]),
              ),
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
                child: Column(children: [
                  for (final (i, r) in stop.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    _childRow(c, r),
                  ],
                ]),
              ),
            ]),
          ),
        ),
      ]),
    );
  }

  Widget _saveBar(SRColors c, int dirty) => Container(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
        decoration: BoxDecoration(
          color: c.card,
          border: Border(top: BorderSide(color: c.hairline)),
        ),
        child: SafeArea(
          top: false,
          child: Row(children: [
            Expanded(
              child: Text(
                  dirty == 0
                      ? 'All marks saved'
                      : '$dirty unsaved change${dirty == 1 ? '' : 's'}',
                  style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: dirty == 0 ? c.muted : c.tone[Tone.warning])),
            ),
            SizedBox(
              width: 150,
              child: BrandButton(
                _saving ? 'Saving…' : 'Save',
                icon: Icons.check,
                onTap: _saving || dirty == 0 ? null : _save,
              ),
            ),
          ]),
        ),
      );

  Widget _childRow(SRColors c, RosterRow r) {
    final mark = _marks[r.studentId];
    final changed = _saved[r.studentId] != mark;
    final initials = r.name
        .split(RegExp(r'\s+'))
        .where((p) => p.isNotEmpty)
        .take(2)
        .map((p) => p[0].toUpperCase())
        .join();
    final avatarTone = mark == 'present'
        ? Tone.success
        : mark == 'absent'
            ? Tone.destructive
            : Tone.neutral;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 9),
      child: Row(children: [
        Container(
          width: 34,
          height: 34,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: c.toneBg[avatarTone], shape: BoxShape.circle),
          child: Text(initials.isEmpty ? '?' : initials,
              style: TextStyle(
                  fontSize: 12, fontWeight: FontWeight.w800, color: c.tone[avatarTone])),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Flexible(
                child: Text(r.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
              ),
              if (changed) ...[
                const SizedBox(width: 5),
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                      color: c.tone[Tone.warning], shape: BoxShape.circle),
                ),
              ],
            ]),
            Text(
                [
                  if (r.classLabel.isNotEmpty) r.classLabel,
                  if (r.admissionNo.isNotEmpty) r.admissionNo,
                  if (r.markedAt != null && !changed) 'marked ${_hm(r.markedAt)}',
                ].join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, color: c.muted)),
          ]),
        ),
        if (r.guardianPhone.isNotEmpty)
          IconButton(
            visualDensity: VisualDensity.compact,
            tooltip: 'Call parent',
            icon: Icon(Icons.call_outlined, size: 18, color: c.muted),
            onPressed: () => dialNumber(context, r.guardianPhone),
          ),
        _chip(c, 'P', 'Present', Tone.success, mark == 'present',
            _canMark ? () => _set(r.studentId, 'present') : null),
        const SizedBox(width: 6),
        _chip(c, 'A', 'Absent', Tone.destructive, mark == 'absent',
            _canMark ? () => _set(r.studentId, 'absent') : null),
      ]),
    );
  }

  /// The register's own chip, so the bus and the classroom look alike.
  Widget _chip(SRColors c, String code, String name, Tone tone, bool on,
          VoidCallback? tap) =>
      Semantics(
        button: tap != null,
        selected: on,
        label: name,
        excludeSemantics: true,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: tap,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 120),
            constraints: const BoxConstraints(minWidth: 40, minHeight: 34),
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(
              color: on ? c.tone[tone] : c.card,
              borderRadius: BorderRadius.circular(9),
              border: Border.all(
                  color: on ? c.tone[tone]! : c.hairline, width: on ? 1.4 : 1),
            ),
            child: Center(
              widthFactor: 1,
              heightFactor: 1,
              child: Text(code,
                  style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: on ? Colors.white : c.tone[tone])),
            ),
          ),
        ),
      );

  Widget _big(SRColors c, String value, String label, Tone tone) => Expanded(
        child: Column(children: [
          Text(value,
              style: TextStyle(
                  fontSize: 19, fontWeight: FontWeight.w800, color: c.tone[tone])),
          Text(label, style: TextStyle(fontSize: 10.5, color: c.faint)),
        ]),
      );

  Widget _action(SRColors c, String label, IconData icon, VoidCallback? onTap) =>
      GestureDetector(
        onTap: onTap,
        child: Opacity(
          opacity: onTap == null ? 0.45 : 1,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
            decoration: BoxDecoration(
              color: c.toneBg[Tone.brand],
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(icon, size: 15, color: c.brandInk),
              const SizedBox(width: 6),
              Text(label,
                  style: TextStyle(
                      fontSize: 12.5, fontWeight: FontWeight.w700, color: c.brandInk)),
            ]),
          ),
        ),
      );
}

/* ========================================================================== */
/* Swapping a bus or its crew                                                 */
/* ========================================================================== */

enum _SwapMode { day, range, permanent }

class _SwapSheet extends StatefulWidget {
  const _SwapSheet({required this.run, required this.day});
  final TransportRun run;
  final DateTime day;
  @override
  State<_SwapSheet> createState() => _SwapSheetState();
}

class _SwapSheetState extends State<_SwapSheet> {
  SwapOptions? _options;
  _SwapMode _mode = _SwapMode.day;
  late String _kind = widget.run.kind;
  late DateTime _from = _minDate(widget.day);
  DateTime? _to;
  String? _vehicle, _driver, _attendant;
  final _reason = TextEditingController();
  bool _busy = false;
  String? _error;

  static DateTime _minDate(DateTime d) => d;

  @override
  void initState() {
    super.initState();
    StaffModules.swapOptions().then((o) {
      if (mounted) setState(() => _options = o);
    });
  }

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<DateTime?> _pick(DateTime initial, DateTime first) => showDatePicker(
        context: context,
        initialDate: initial.isBefore(first) ? first : initial,
        firstDate: first,
        lastDate: schoolToday().add(const Duration(days: 365)),
      );

  Future<void> _submit() async {
    if (_vehicle == null && _driver == null && _attendant == null) {
      setState(() => _error = 'Choose the bus, the driver or the attendant to swap in.');
      return;
    }
    if (_mode == _SwapMode.range && _to == null) {
      setState(() => _error = 'Choose the last day.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final r = widget.run;
    final err = _mode == _SwapMode.permanent
        ? await StaffModules.setUsualCrew(
            routeId: r.routeId,
            kind: _kind,
            from: _from,
            vehicleId: _vehicle,
            driverId: _driver,
            attendantId: _attendant)
        : await StaffModules.setSwap(
            routeId: r.routeId,
            kind: _kind,
            from: _from,
            to: _mode == _SwapMode.range ? _to : null,
            vehicleId: _vehicle,
            driverId: _driver,
            attendantId: _attendant,
            reason: _reason.text);
    if (!mounted) return;
    if (err == null) {
      Navigator.of(context).pop(true);
    } else {
      setState(() {
        _busy = false;
        _error = err;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final o = _options;
    final today = schoolToday();
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(18, 0, 18, 20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Change bus / crew',
              style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
          const SizedBox(height: 2),
          Text(widget.run.routeName, style: TextStyle(fontSize: 12.5, color: c.muted)),
          const SizedBox(height: 14),
          SegmentedButton<_SwapMode>(
            segments: const [
              ButtonSegment(value: _SwapMode.day, label: Text('One day')),
              ButtonSegment(value: _SwapMode.range, label: Text('From – to')),
              ButtonSegment(value: _SwapMode.permanent, label: Text('Permanent')),
            ],
            selected: {_mode},
            showSelectedIcon: false,
            onSelectionChanged: (s) => setState(() {
              _mode = s.first;
              _error = null;
              if (_mode == _SwapMode.permanent && _from.isBefore(today)) _from = today;
            }),
          ),
          const SizedBox(height: 8),
          Text(
              switch (_mode) {
                _SwapMode.day => 'Only this day. The usual bus and crew come back the next day.',
                _SwapMode.range => 'Every day in the range (up to 62 days), then back to the usual.',
                _SwapMode.permanent =>
                  'Becomes the route’s usual bus / crew from the start date. Earlier days keep who ran them.',
              },
              style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: _dateField(
                c,
                _mode == _SwapMode.permanent
                    ? 'Starting from'
                    : _mode == _SwapMode.range
                        ? 'From'
                        : 'Day',
                _from,
                () async {
                  final first = _mode == _SwapMode.permanent
                      ? today
                      : today.subtract(const Duration(days: 60));
                  final d = await _pick(_from, first);
                  if (d != null) {
                    setState(() {
                      _from = d;
                      if (_to != null && _to!.isBefore(d)) _to = d;
                    });
                  }
                },
              ),
            ),
            if (_mode == _SwapMode.range) ...[
              const SizedBox(width: 10),
              Expanded(
                child: _dateField(c, 'To', _to, () async {
                  final d = await _pick(_to ?? _from, _from);
                  if (d != null) setState(() => _to = d);
                }),
              ),
            ],
          ]),
          const SizedBox(height: 14),
          Text('Run', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.muted)),
          const SizedBox(height: 6),
          SegmentedButton<String>(
            segments: const [
              ButtonSegment(value: 'pickup', label: Text('Pick-up')),
              ButtonSegment(value: 'drop', label: Text('Drop')),
              ButtonSegment(value: 'both', label: Text('Both')),
            ],
            selected: {_kind},
            showSelectedIcon: false,
            onSelectionChanged: (s) => setState(() => _kind = s.first),
          ),
          const SizedBox(height: 16),
          if (o == null)
            const Center(
                child: Padding(padding: EdgeInsets.all(16), child: CircularProgressIndicator()))
          else if (o.error != null)
            Text(o.error!, style: TextStyle(color: c.tone[Tone.destructive]))
          else ...[
            _picker('Bus', widget.run.vehicleNo, o.vehicles, _vehicle,
                (v) => setState(() => _vehicle = v)),
            const SizedBox(height: 10),
            _picker('Driver', widget.run.driverName, [...o.drivers, ...o.attendants],
                _driver, (v) => setState(() => _driver = v)),
            const SizedBox(height: 10),
            _picker('Attendant', widget.run.attendantName, [...o.attendants, ...o.drivers],
                _attendant, (v) => setState(() => _attendant = v)),
          ],
          if (_mode != _SwapMode.permanent) ...[
            const SizedBox(height: 10),
            TextField(
              controller: _reason,
              decoration: const InputDecoration(
                labelText: 'Reason (shown to parents)',
                hintText: 'e.g. Bus in for service',
                border: OutlineInputBorder(),
                isDense: true,
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 10),
            Text(_error!,
                style: TextStyle(fontSize: 12.5, color: c.tone[Tone.destructive])),
          ],
          const SizedBox(height: 16),
          BrandButton(
            _busy
                ? 'Saving…'
                : _mode == _SwapMode.permanent
                    ? 'Make permanent'
                    : 'Save swap',
            icon: Icons.swap_horiz,
            onTap: _busy || o == null || o.error != null ? null : _submit,
          ),
        ]),
      ),
    );
  }

  Widget _dateField(SRColors c, String label, DateTime? value, VoidCallback onTap) =>
      InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(8),
        child: InputDecorator(
          decoration: InputDecoration(
            labelText: label,
            border: const OutlineInputBorder(),
            isDense: true,
            suffixIcon: const Icon(Icons.calendar_today, size: 16),
          ),
          child: Text(value == null ? 'Choose' : dayMon(value),
              style: const TextStyle(fontSize: 14)),
        ),
      );

  Widget _picker(String label, String usual, List<SwapChoice> choices, String? value,
      ValueChanged<String?> onChanged) {
    // A person can be both on the lists; keep the first of each id.
    final seen = <String>{};
    final unique = [for (final ch in choices) if (seen.add(ch.id)) ch];
    return DropdownButtonFormField<String?>(
      initialValue: value,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: label,
        border: const OutlineInputBorder(),
        isDense: true,
      ),
      items: [
        DropdownMenuItem<String?>(
            value: null,
            child: Text(usual.isEmpty ? 'Keep usual' : 'Keep usual ($usual)',
                overflow: TextOverflow.ellipsis)),
        for (final ch in unique)
          DropdownMenuItem<String?>(
              value: ch.id, child: Text(ch.label, overflow: TextOverflow.ellipsis)),
      ],
      onChanged: onChanged,
    );
  }
}
