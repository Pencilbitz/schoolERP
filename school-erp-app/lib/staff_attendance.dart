import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'portal_data.dart' show isoDay, reasonOf;
import 'register_data.dart' show Register;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

/// The staffroom's day, as the web's Staff attendance page shows it.
///
/// ── Why this replaced "Staff directory" on the Attendance hub ────────────────
/// The hub's third row opened the staff DIRECTORY — names, phones,
/// designations — on a hub whose other two rows are attendance. The web's
/// Attendance menu has the staff register there (`/attendance/staff`, the
/// Staff tab of Mark Attendance), and that is what somebody tapping
/// "Attendance" then the staff row is looking for: who is in today. The
/// directory still has its own door, the Staff tile on the home screen.
///
/// ── What it reads, and under whose rights ─────────────────────────────────
/// The same tables the web's `loadStaffDay` reads, under the reader's own
/// grant: `staff`, `staff_attendance_days` and the school's own statuses
/// (`staff_attendance_status_types`, 0627) all sit behind the `staff` key,
/// which is exactly the key `/staff/staff-attendance` is guarded on. Leave
/// sits behind `leave_management`, so for most readers it comes back empty
/// and the screen is built to work without it — the web's choice too.
///
/// ── Biometric or marked by hand ────────────────────────────────────────────
/// A school with a reader on the wall gets times: in, out, punches, late
/// minutes. A school that marks its staffroom by hand gets the status and who
/// marked it is the office's word, with no clock column pretending to be
/// empty. Which kind of school this is is decided from the school's own
/// records — see [StaffAttendanceData.load].
///
/// ── The school's own statuses ─────────────────────────────────────────────
/// A day marked "On duty" (an OD the school created in Settings) is stored as
/// `status = present` with `status_type_id` naming the OD row. It is shown by
/// the school's name for it, coloured by what it counts as, and counted under
/// its own chip — the register a school designed should read back the way it
/// was designed.
///
/// Read-only. Marking the staffroom stays on the web, where the manual-punch
/// and holiday tools live.
class StaffAttendanceScreen extends StatefulWidget {
  const StaffAttendanceScreen({super.key});
  @override
  State<StaffAttendanceScreen> createState() => _StaffAttendanceScreenState();
}

/// One of the school's own staff statuses (0627).
class StaffStatusType {
  const StaffStatusType({
    required this.id,
    required this.name,
    required this.code,
    required this.countsAs,
    required this.isActive,
    required this.sortOrder,
  });
  final String id, name, code, countsAs;
  final bool isActive;
  final int sortOrder;
}

/// A leave application covering the day — approved wins over pending.
class StaffDayLeave {
  const StaffDayLeave(this.status, this.leaveType);
  final String status, leaveType;
}

/// One person on the day.
class StaffDayEntry {
  StaffDayEntry({
    required this.staffId,
    required this.name,
    required this.meta,
    required this.status,
    required this.statusTypeId,
    required this.firstIn,
    required this.lastOut,
    required this.punches,
    required this.lateMinutes,
    required this.dayValue,
    required this.isWeeklyOff,
    required this.remark,
    required this.leave,
  });
  final String staffId, name, meta;

  /// present · absent · leave · holiday, or null when nothing is recorded.
  final String? status;
  final String? statusTypeId;
  final DateTime? firstIn, lastOut;
  final int punches;
  final int? lateMinutes;
  final double? dayValue;
  final bool isWeeklyOff;
  final String? remark;
  final StaffDayLeave? leave;

  bool get recorded => status != null;
  bool get punched => punches > 0 || firstIn != null;
  bool get late => (lateMinutes ?? 0) > 0;
  bool get halfDay => dayValue != null && dayValue! > 0 && dayValue! < 1;
}

/// What the screen holds for one date.
class StaffAttendanceDay {
  const StaffAttendanceDay({
    required this.date,
    required this.entries,
    required this.types,
    required this.biometric,
    this.error,
  });
  final DateTime date;
  final List<StaffDayEntry> entries;
  final Map<String, StaffStatusType> types;

  /// Whether this school records its staffroom off a biometric reader.
  final bool biometric;
  final String? error;
}

class StaffAttendanceData {
  static SupabaseClient? get _c => AppState.I.client;

  static const _ist = Duration(hours: 5, minutes: 30);

  /// A `timestamptz` moved onto the school's wall clock — the same constant
  /// offset `Register.schoolToday` uses, for the same reason.
  static DateTime? schoolTime(Object? v) {
    final t = DateTime.tryParse((v ?? '').toString());
    return t?.toUtc().add(_ist);
  }

  static Future<StaffAttendanceDay> load(DateTime date) async {
    final c = _c;
    if (c == null || AppState.I.session == null) {
      return StaffAttendanceDay(
          date: date, entries: const [], types: const {}, biometric: false);
    }
    final day = isoDay(date);
    try {
      final results = await Future.wait<dynamic>([
        c
            .from('staff')
            .select('id, first_name, last_name, employee_no, department, designation')
            .eq('status', 'active')
            .order('first_name'),
        c
            .from('staff_attendance_days')
            .select('staff_id, status, status_type_id, first_in, last_out, punches, '
                'remark, late_minutes, day_value, is_weekly_off')
            .eq('date', day),
        // Archived statuses too: a day marked "OD" last month still has to be
        // named after the school retires OD.
        c
            .from('staff_attendance_status_types')
            .select('id, name, code, counts_as, is_active, sort_order')
            .order('sort_order'),
        _optional(() => c
            .from('leave_requests')
            .select('staff_id, leave_type, status')
            .lte('start_date', day)
            .gte('end_date', day)
            .inFilter('status', ['approved', 'pending'])),
        _biometric(c, date),
      ]);

      final staff = (results[0] as List).cast<Map>();
      final days = {
        for (final r in (results[1] as List).cast<Map>())
          (r['staff_id'] ?? '').toString(): r.cast<String, dynamic>(),
      };
      final types = <String, StaffStatusType>{
        for (final r in (results[2] as List).cast<Map>())
          (r['id'] ?? '').toString(): StaffStatusType(
            id: (r['id'] ?? '').toString(),
            name: (r['name'] ?? '').toString(),
            code: (r['code'] ?? '').toString(),
            countsAs: (r['counts_as'] ?? '').toString(),
            isActive: r['is_active'] != false,
            sortOrder: (r['sort_order'] as num?)?.toInt() ?? 0,
          ),
      };
      final leaves = <String, StaffDayLeave>{};
      for (final r in ((results[3] as List?) ?? const []).cast<Map>()) {
        final id = (r['staff_id'] ?? '').toString();
        // Approved is the school's answer; pending is still a question.
        if (leaves[id]?.status == 'approved') continue;
        leaves[id] = StaffDayLeave(
            (r['status'] ?? '').toString(), (r['leave_type'] ?? '').toString());
      }

      final entries = <StaffDayEntry>[];
      for (final p in staff) {
        final id = (p['id'] ?? '').toString();
        final d = days[id];
        final name =
            '${p['first_name'] ?? ''} ${p['last_name'] ?? ''}'.trim();
        final meta = [p['employee_no'], p['designation'] ?? p['department']]
            .where((e) => (e ?? '').toString().trim().isNotEmpty)
            .join(' · ');
        final status = (d?['status'] ?? '').toString();
        entries.add(StaffDayEntry(
          staffId: id,
          name: name.isEmpty ? 'Unnamed record' : name,
          meta: meta,
          status: status.isEmpty ? null : status,
          statusTypeId: d?['status_type_id']?.toString(),
          firstIn: schoolTime(d?['first_in']),
          lastOut: schoolTime(d?['last_out']),
          punches: (d?['punches'] as num?)?.toInt() ?? 0,
          lateMinutes: (d?['late_minutes'] as num?)?.toInt(),
          dayValue: (d?['day_value'] as num?)?.toDouble(),
          isWeeklyOff: d?['is_weekly_off'] == true,
          remark: (d?['remark'] ?? '').toString().trim().isEmpty
              ? null
              : d!['remark'].toString().trim(),
          leave: leaves[id],
        ));
      }

      final biometric = (results[4] as bool) ||
          entries.any((e) => e.punched);

      return StaffAttendanceDay(
          date: date, entries: entries, types: types, biometric: biometric);
    } catch (e) {
      debugPrint('staff attendance load failed: $e');
      return StaffAttendanceDay(
          date: date,
          entries: const [],
          types: const {},
          biometric: false,
          error: reasonOf(e));
    }
  }

  /// A read that may be refused without failing the screen.
  static Future<List?> _optional(Future<dynamic> Function() read) async {
    try {
      return (await read()) as List?;
    } catch (_) {
      return null;
    }
  }

  /// Does this school take staff attendance off a biometric reader?
  ///
  /// There is no switch for it on `schools`: a school is a reader school
  /// because it registered a reader. `biometric_devices` sits behind the
  /// `attendance` key, which a `staff` holder may not have — RLS then answers
  /// with no rows, not an error — so the register itself is asked as well:
  /// any punch in the last sixty days means the times are real. A school that
  /// hung a reader yesterday and has no punch yet is caught by the first read.
  static Future<bool> _biometric(SupabaseClient c, DateTime date) async {
    final devices = await _optional(() => c
        .from('biometric_devices')
        .select('id')
        .eq('is_active', true)
        .limit(1));
    if ((devices ?? const []).isNotEmpty) return true;
    final recent = await _optional(() => c
        .from('staff_attendance_days')
        .select('staff_id')
        .gt('punches', 0)
        .gte('date', isoDay(date.subtract(const Duration(days: 60))))
        .lte('date', isoDay(date))
        .limit(1));
    return (recent ?? const []).isNotEmpty;
  }
}

/// A chip filter: a built-in status, "No record", "Late", or one of the
/// school's own statuses by id.
const _all = 'all';
const _none = 'none';
const _late = 'late';

class _StaffAttendanceScreenState extends State<StaffAttendanceScreen> {
  late DateTime _day = Register.schoolToday;
  StaffAttendanceDay? _data;
  bool _loading = false;
  String _filter = _all;
  String _q = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (AppState.I.isShowroom) return;
    setState(() => _loading = true);
    final asked = _day;
    final data = await StaffAttendanceData.load(asked);
    if (!mounted || asked != _day) return;
    setState(() {
      _data = data;
      _loading = false;
    });
  }

  void _go(DateTime d) {
    final today = Register.schoolToday;
    if (d.isAfter(today)) return;
    setState(() {
      _day = DateTime(d.year, d.month, d.day);
      _filter = _all;
    });
    _load();
  }

  Future<void> _pickDay() async {
    final now = Register.schoolToday;
    final picked = await showDatePicker(
      context: context,
      initialDate: _day,
      firstDate: DateTime(now.year - 1, now.month, now.day),
      lastDate: now,
    );
    if (picked != null && mounted) _go(picked);
  }

  static const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  static const _months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  String _dayLabel(DateTime d) {
    final today = Register.schoolToday;
    final base = '${_weekdays[d.weekday - 1]} ${d.day} ${_months[d.month - 1]}';
    if (d == today) return 'Today · $base';
    if (d == DateTime(today.year, today.month, today.day - 1)) return 'Yesterday · $base';
    return '$base ${d.year}';
  }

  static String clock(DateTime? t) {
    if (t == null) return '—';
    final h12 = t.hour % 12 == 0 ? 12 : t.hour % 12;
    return '$h12:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'am' : 'pm'}';
  }

  static Tone _toneOf(String? status) => switch (status) {
        'present' => Tone.success,
        'absent' => Tone.destructive,
        'leave' => Tone.info,
        'holiday' => Tone.neutral,
        _ => Tone.warning,
      };

  static String _wordOf(String? status) => switch (status) {
        'present' => 'Present',
        'absent' => 'Absent',
        'leave' => 'Leave',
        'holiday' => 'Holiday',
        _ => 'No record',
      };

  /// The label a row wears: the school's own name for the status when it
  /// marked one, the built-in word otherwise.
  (String, Tone) _labelOf(StaffDayEntry e) {
    final type = e.statusTypeId == null ? null : _data?.types[e.statusTypeId];
    final tone = _toneOf(e.status);
    if (type != null) return (type.name, tone);
    if (e.status == 'present' && e.halfDay) return ('Half day', Tone.warning);
    return (_wordOf(e.status), tone);
  }

  bool _matches(StaffDayEntry e) {
    if (_q.isNotEmpty) {
      final q = _q.toLowerCase();
      if (!e.name.toLowerCase().contains(q) && !e.meta.toLowerCase().contains(q)) {
        return false;
      }
    }
    return switch (_filter) {
      _all => true,
      _none => !e.recorded,
      _late => e.late,
      final f when f.startsWith('type:') => e.statusTypeId == f.substring(5),
      // A built-in chip counts the days with no custom status on them, so the
      // chips add up to the staffroom without counting anybody twice.
      final f => e.status == f && (e.statusTypeId == null || _data?.types[e.statusTypeId] == null),
    };
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final data = _data;
    final entries = data?.entries ?? const <StaffDayEntry>[];
    final showroom = AppState.I.isShowroom;

    // Counts for the chips.
    int count(bool Function(StaffDayEntry) test) => entries.where(test).length;
    bool plain(StaffDayEntry e) =>
        e.statusTypeId == null || data?.types[e.statusTypeId] == null;
    final chips = <(String, String, int, Tone)>[
      (_all, 'All', entries.length, Tone.brand),
      ('present', 'Present', count((e) => e.status == 'present' && plain(e)), Tone.success),
      ('absent', 'Absent', count((e) => e.status == 'absent' && plain(e)), Tone.destructive),
      ('leave', 'Leave', count((e) => e.status == 'leave' && plain(e)), Tone.info),
      ('holiday', 'Holiday', count((e) => e.status == 'holiday' && plain(e)), Tone.neutral),
      // The school's own statuses, in the order the school sorted them —
      // only those somebody was marked with today, plus every live one so a
      // school can see its OD chip reading 0.
      for (final t in (data?.types.values.toList() ?? <StaffStatusType>[])
        ..sort((a, b) => a.sortOrder.compareTo(b.sortOrder)))
        if (t.isActive || entries.any((e) => e.statusTypeId == t.id))
          ('type:${t.id}', t.code.isEmpty ? t.name : '${t.name} (${t.code})',
              count((e) => e.statusTypeId == t.id), _toneOf(t.countsAs)),
      if (data?.biometric == true) (_late, 'Late', count((e) => e.late), Tone.warning),
      (_none, 'No record', count((e) => !e.recorded), Tone.warning),
    ];

    final visible = entries.where(_matches).toList();
    final present = count((e) => e.status == 'present');
    final recorded = count((e) => e.recorded && e.status != 'holiday');

    return SRScaffold(
      header: PageHead(
        title: 'Staff attendance',
        sub: showroom
            ? 'Sign in to see your school\'s staffroom'
            : data == null
                ? 'Reading the day…'
                : data.biometric
                    ? 'Biometric · $present of ${entries.length} in'
                    : 'Marked by the office · $present of ${entries.length} present',
        glyph: 'attendance',
      ),
      dock: staffDock,
      children: [
        // ── The day ──
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          child: Row(children: [
            // The web's staffroom day has a date field and no day arrows, so
            // the picker below is the way to another day unless the app-only
            // extras are on. See `web_parity.dart`.
            if (!appOnlyExtras) const SizedBox(height: 48),
            if (appOnlyExtras)
            IconButton(
              tooltip: 'Previous day',
              onPressed: () => _go(DateTime(_day.year, _day.month, _day.day - 1)),
              icon: Icon(Icons.chevron_left, color: c.brandInk),
            ),
            Expanded(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: _pickDay,
                child: Column(children: [
                  Text(_dayLabel(_day),
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                          fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  Text('Tap to pick a date',
                      style: TextStyle(fontSize: 11, color: c.faint)),
                ]),
              ),
            ),
            if (appOnlyExtras)
            IconButton(
              tooltip: 'Next day',
              onPressed: _day == Register.schoolToday
                  ? null
                  : () => _go(DateTime(_day.year, _day.month, _day.day + 1)),
              icon: Icon(Icons.chevron_right,
                  color: _day == Register.schoolToday ? c.faint : c.brandInk),
            ),
          ]),
        ),
        const SizedBox(height: 12),

        if (showroom)
          _note(c, 'The demo shell has no school behind it, so there is no '
              'staffroom to read. Sign in to see yours.')
        else if (data?.error != null)
          _note(c, data!.error!)
        else if (data == null)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: CircularProgressIndicator()),
          )
        else ...[
          // ── The tally ──
          SRCard(
            padding: const EdgeInsets.symmetric(vertical: 13),
            child: Row(children: [
              _figure(c, 'PRESENT', '$present', c.tone[Tone.success]!),
              Container(width: 1, height: 38, color: c.hairline),
              _figure(c, 'ABSENT', '${count((e) => e.status == 'absent')}',
                  c.tone[Tone.destructive]!),
              Container(width: 1, height: 38, color: c.hairline),
              _figure(c, 'LEAVE', '${count((e) => e.status == 'leave')}',
                  c.tone[Tone.info]!),
              Container(width: 1, height: 38, color: c.hairline),
              _figure(c, 'NO RECORD', '${count((e) => !e.recorded)}',
                  c.tone[Tone.warning]!),
            ]),
          ),
          const SizedBox(height: 12),

          // ── Filter chips ──
          // Not on the web's staffroom day, which has the tally and the search
          // only; `_filter` stays on All. See `web_parity.dart`.
          if (appOnlyExtras) ...[
          SizedBox(
            height: 34,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: chips.length,
              separatorBuilder: (_, _) => const SizedBox(width: 7),
              itemBuilder: (_, i) {
                final (key, label, n, tone) = chips[i];
                final on = _filter == key;
                return GestureDetector(
                  onTap: () => setState(() => _filter = key),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: on ? c.toneBg[tone] : c.card,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                          color: on ? c.tone[tone]! : c.hairline,
                          width: on ? 1.5 : 1),
                    ),
                    child: Text('$label · $n',
                        style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: on ? c.tone[tone] : c.muted)),
                  ),
                );
              },
            ),
          ),
          const SizedBox(height: 10),
          ],

          TextField(
            onChanged: (v) => setState(() => _q = v.trim()),
            decoration: InputDecoration(
              hintText: 'Name, employee number or designation',
              hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
              prefixIcon: Icon(Icons.search, size: 18, color: c.faint),
              isDense: true,
              filled: true,
              fillColor: c.card,
              border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                  borderSide: BorderSide(color: c.hairline)),
              enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                  borderSide: BorderSide(color: c.hairline)),
              focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                  borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
            ),
          ),
          const SizedBox(height: 12),

          // ── The staffroom ──
          SRCard(
            child: Column(children: [
              for (final (i, e) in visible.indexed) ...[
                if (i > 0) Container(height: 1, color: c.hairline),
                _row(c, e, i),
              ],
              if (visible.isEmpty)
                Padding(
                  padding: const EdgeInsets.all(14),
                  child: Text(
                      entries.isEmpty
                          ? 'The school has no active staff on its rolls.'
                          : 'Nobody here for this filter.',
                      style: TextStyle(fontSize: 13, color: c.muted)),
                ),
            ]),
          ),
          if (_loading) ...[
            const SizedBox(height: 10),
            Center(
              child: SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(
                      strokeWidth: 2, color: c.brandSolid)),
            ),
          ],
          const SizedBox(height: 12),
          Center(
            child: Text(
              data.biometric
                  ? 'Times come from the biometric reader. '
                      '$recorded of ${entries.length} have a record for the day. '
                      'Corrections are made on the web.'
                  : 'This school marks its staffroom by hand. '
                      'Marking is done on the web, under Mark Attendance → Staff.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 11.5, height: 1.45, color: c.faint),
            ),
          ),
        ],
      ],
    );
  }

  Widget _note(SRColors c, String text) => SRCard(
        child: Text(text,
            style: TextStyle(fontSize: 13, height: 1.45, color: c.muted)),
      );

  Widget _figure(SRColors c, String l, String v, Color col) => Expanded(
        child: Column(children: [
          Text(l,
              style: TextStyle(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 0.6,
                  color: c.faint)),
          const SizedBox(height: 3),
          Text(v,
              style: TextStyle(
                  fontSize: 19,
                  fontWeight: FontWeight.w700,
                  height: 1.1,
                  color: col)),
        ]),
      );

  /// What sits under the name: the reader's times on a biometric school, the
  /// office's remark or the leave on file otherwise.
  String _detail(StaffDayEntry e) {
    final bits = <String>[];
    final bio = _data?.biometric == true;
    if (e.punched) {
      bits.add(e.lastOut != null && e.lastOut != e.firstIn
          ? 'In ${clock(e.firstIn)} · Out ${clock(e.lastOut)}'
          : 'In ${clock(e.firstIn)}');
      if (e.late) bits.add('${e.lateMinutes} min late');
    } else if (e.recorded && e.status != 'holiday') {
      bits.add(bio ? 'Marked by the office' : 'Marked');
    } else if (!e.recorded) {
      if (e.isWeeklyOff) {
        bits.add('Weekly off');
      } else {
        bits.add(bio ? 'Not seen at the reader' : 'Not marked yet');
      }
    }
    if (e.halfDay && e.statusTypeId != null) bits.add('half day');
    if (!e.recorded && e.leave != null) {
      bits.add('${e.leave!.leaveType} leave ${e.leave!.status}');
    }
    if (e.remark != null) bits.add(e.remark!);
    return bits.join(' · ');
  }

  Widget _row(SRColors c, StaffDayEntry e, int i) {
    final (label, tone) = _labelOf(e);
    final detail = _detail(e);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Row(children: [
        Avatar(AppState.initialsOf(e.name), size: 36, hueShift: i % 3),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(e.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    fontSize: 13.5, fontWeight: FontWeight.w600)),
            if (e.meta.isNotEmpty)
              Text(e.meta,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, color: c.faint)),
            if (detail.isNotEmpty) ...[
              const SizedBox(height: 2),
              Row(children: [
                if (e.punched) ...[
                  Icon(Icons.fingerprint, size: 13, color: c.muted),
                  const SizedBox(width: 4),
                ],
                Expanded(
                  child: Text(detail,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 12,
                          color: e.late ? c.tone[Tone.warning] : c.muted)),
                ),
              ]),
            ],
          ]),
        ),
        const SizedBox(width: 8),
        Pill(label, tone: tone, dot: true),
      ]),
    );
  }
}
