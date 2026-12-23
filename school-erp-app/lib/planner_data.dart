/// The staff planner's reads: one day of the school, as a member of staff
/// sees it.
///
/// Three sources, each governed where it lives:
///
///  * the school calendar — `holidays`, which `apply_tenant_rls('holidays',
///    'timetable')` gates (0015/0099). Unlike the family portal's read
///    (`Portal.calendar`), nothing is narrowed to one child's class here:
///    staff see the whole school's calendar, with the classes a scoped entry
///    belongs to named on it.
///  * the date sheet — `exam_timetable_slots` (0579), behind the `exams`
///    grant. A login without it simply reads no papers.
///  * the person's own reminders and notes — `planner_reminders` and
///    `planner_notes` (0643), own rows only in the session's school, so they
///    follow the person to any phone. Each phone rings for the timed
///    reminders itself, with a local notification. See [PlannerBook].
library;

import 'dart:convert';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'push.dart';
import 'theme.dart';
import 'web_parity.dart';

final _app = AppState.I;

DateTime _dayOf(DateTime d) => DateTime(d.year, d.month, d.day);

String _ymd(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-'
    '${d.day.toString().padLeft(2, '0')}';

DateTime? _parseDay(Object? raw) {
  if (raw == null) return null;
  final d = DateTime.tryParse('$raw');
  return d == null ? null : _dayOf(d);
}

String _s(Object? v) => v == null ? '' : '$v';

/// `HH:MM:SS` → `HH:MM`; null stays null.
String? _hm(Object? v) {
  final s = _s(v);
  return s.length >= 5 ? s.substring(0, 5) : null;
}

/// "10:00" → "10:00 am", the way the rest of the app prints a time.
String plannerTime(String hm) {
  final parts = hm.split(':');
  final h = int.tryParse(parts.first) ?? 0;
  final m = parts.length > 1 ? parts[1] : '00';
  final h12 = h % 12 == 0 ? 12 : h % 12;
  return '$h12:$m ${h < 12 ? 'am' : 'pm'}';
}

// ═════════════════════════ Calendar ═════════════════════════

class PlannerEvent {
  const PlannerEvent({
    required this.id,
    required this.title,
    required this.description,
    required this.type,
    required this.from,
    required this.to,
    required this.closesSchool,
    this.scope,
  });

  final String id, title, description;

  /// The stored `holiday_type` — 'holiday', 'exam', 'meeting'. Kept raw so
  /// `eventKindLabel` / `eventKindIcon` can map it, as the family calendar
  /// does.
  final String type;
  final DateTime from, to;

  /// `closes_school` — the fact that stops the register, which the type
  /// alone does not decide (an "Event" may close the school).
  final bool closesSchool;

  /// Null for the whole school, else the classes it names.
  final String? scope;

  Tone get tone => closesSchool
      ? Tone.destructive
      : switch (type.toLowerCase()) {
          'exam' || 'exams' => Tone.warning,
          'meeting' || 'ptm' => Tone.success,
          'holiday' || 'vacation' || 'optional' => Tone.destructive,
          _ => Tone.info,
        };

  bool covers(DateTime day) {
    final d = _dayOf(day);
    return !d.isBefore(from) && !d.isAfter(to);
  }

  int get spanDays => to.difference(from).inDays + 1;

  /// "Day 2 of 5" on a range, null on a single day.
  String? dayOfSpan(DateTime day) {
    if (spanDays <= 1) return null;
    return 'Day ${_dayOf(day).difference(from).inDays + 1} of $spanDays';
  }
}

// ═════════════════════════ Date sheet ═════════════════════════

/// One paper on one day, with every class sitting it at that hour.
class PlannerPaper {
  const PlannerPaper({
    required this.examName,
    required this.subject,
    required this.classes,
    required this.date,
    this.starts,
    this.ends,
    this.draft = false,
  });

  final String examName, subject;
  final List<String> classes;
  final DateTime date;

  /// `HH:MM`, or null when the office dated the paper without an hour.
  final String? starts, ends;

  /// The assessment is still a draft — dates may yet move.
  final bool draft;

  int get sortKey {
    final s = starts;
    if (s == null) return 24 * 60;
    final p = s.split(':');
    return (int.tryParse(p[0]) ?? 0) * 60 + (int.tryParse(p.length > 1 ? p[1] : '0') ?? 0);
  }

  String get timeLabel {
    final s = starts, e = ends;
    if (s == null) return 'Time to be set';
    if (e == null) return plannerTime(s);
    return '${plannerTime(s)} – ${plannerTime(e)}';
  }
}

// ═════════════════════════ Reminders ═════════════════════════

/// Something to do on a day, optionally at a time — a `planner_reminders`
/// row (0643), or an entry on this phone where the table cannot be reached.
class PlannerReminder {
  PlannerReminder({
    required this.id,
    required this.date,
    required this.title,
    this.note = '',
    this.hour,
    this.minute = 0,
    this.done = false,
  });

  /// The row's uuid; a phone-made id until the first save reaches the table.
  String id;
  DateTime date;
  String title, note;
  int? hour;
  int minute;
  bool done;

  bool get timed => hour != null;

  DateTime? get at => hour == null
      ? null
      : DateTime(date.year, date.month, date.day, hour!, minute);

  String? get timeLabel => hour == null
      ? null
      : plannerTime('${hour!.toString().padLeft(2, '0')}:${minute.toString().padLeft(2, '0')}');

  int get sortKey => hour == null ? -1 : hour! * 60 + minute;

  /// A stable id in a band nothing else in the app uses (the calendar's
  /// digests start at 5000, `showLocal` counts up from 0).
  int get notificationId => 700000 + (id.hashCode & 0x3FFFF);

  Map<String, dynamic> toJson() => {
        'id': id,
        'date': _ymd(date),
        'title': title,
        'note': note,
        'hour': hour,
        'minute': minute,
        'done': done,
      };

  static PlannerReminder? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final date = _parseDay(raw['date']);
    final title = _s(raw['title']).trim();
    if (date == null || title.isEmpty) return null;
    return PlannerReminder(
      id: _s(raw['id']),
      date: date,
      title: title,
      note: _s(raw['note']),
      hour: raw['hour'] is int ? raw['hour'] as int : null,
      minute: raw['minute'] is int ? raw['minute'] as int : 0,
      done: raw['done'] == true,
    );
  }

  static PlannerReminder? fromRow(Map<String, dynamic> m) {
    final date = _parseDay(m['remind_on']);
    final title = _s(m['title']).trim();
    if (date == null || title.isEmpty) return null;
    final at = _hm(m['remind_at']);
    return PlannerReminder(
      id: _s(m['id']),
      date: date,
      title: title,
      note: _s(m['note']),
      hour: at == null ? null : int.tryParse(at.substring(0, 2)),
      minute: at == null ? 0 : int.tryParse(at.substring(3, 5)) ?? 0,
      done: m['is_done'] == true,
    );
  }

  /// The columns a save writes. Owner and school are added by the book.
  Map<String, dynamic> toRow() => {
        'remind_on': _ymd(date),
        'remind_at': hour == null
            ? null
            : '${hour!.toString().padLeft(2, '0')}:${minute.toString().padLeft(2, '0')}',
        'title': title,
        'note': note,
        'is_done': done,
        'done_at': done ? DateTime.now().toUtc().toIso8601String() : null,
      };
}

// ═════════════════════════ Notes ═════════════════════════

/// The six colours `planner_notes_colour_check` admits, in picker order.
const plannerNoteColours = ['yellow', 'green', 'blue', 'pink', 'purple', 'grey'];

/// A note pinned to a day — a `planner_notes` row (0643).
class PlannerNote {
  PlannerNote({
    required this.id,
    required this.date,
    this.title = '',
    this.body = '',
    this.colour = 'yellow',
    this.updatedAt,
  });

  String id;
  DateTime date;
  String title, body, colour;
  DateTime? updatedAt;

  Map<String, dynamic> toJson() => {
        'id': id,
        'date': _ymd(date),
        'title': title,
        'body': body,
        'colour': colour,
        'updated': updatedAt?.toIso8601String(),
      };

  static PlannerNote? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final date = _parseDay(raw['date']);
    if (date == null) return null;
    final n = PlannerNote(
      id: _s(raw['id']),
      date: date,
      title: _s(raw['title']),
      body: _s(raw['body']),
      colour: plannerNoteColours.contains(raw['colour']) ? _s(raw['colour']) : 'yellow',
      updatedAt: DateTime.tryParse(_s(raw['updated'])),
    );
    return n.title.trim().isEmpty && n.body.trim().isEmpty ? null : n;
  }

  static PlannerNote? fromRow(Map<String, dynamic> m) {
    final date = _parseDay(m['note_on']);
    if (date == null) return null;
    return PlannerNote(
      id: _s(m['id']),
      date: date,
      title: _s(m['title']),
      body: _s(m['body']),
      colour: plannerNoteColours.contains(m['colour']) ? _s(m['colour']) : 'yellow',
      updatedAt: DateTime.tryParse(_s(m['updated_at']))?.toLocal(),
    );
  }

  Map<String, dynamic> toRow() => {
        'note_on': _ymd(date),
        'title': title,
        'body': body,
        'colour': colour,
      };
}

// ═════════════════════════ The book ═════════════════════════

/// The person's own reminders and notes, and where they are kept.
///
/// In the account (`planner_reminders` / `planner_notes`, 0643) whenever the
/// tables answer — so they follow the person to any phone they sign in on.
/// On this phone only where they cannot: the showroom, a build pointed at a
/// database without 0643. Anything a phone kept before 0643 is moved up into
/// the account on the first read that can, then dropped from the phone.
class PlannerBook {
  List<PlannerReminder> reminders = [];
  List<PlannerNote> notes = [];

  /// True when the account holds them; false when this phone does.
  bool cloud = false;
  bool loaded = false;

  /// A read that failed for a reason other than a missing table.
  String? error;

  SupabaseClient? get _c => _app.client;
  String? get _uid => _app.session?.user.id;
  String? get _school => _app.liveSchoolId;
  bool get _live => _app.session != null && !_app.isShowroom && _school != null;

  /// Per login AND per school: a teacher at two schools on one phone keeps
  /// two books, and the showroom keeps its own.
  String get _key => 'planner.book.${_uid ?? 'showroom'}.${_school ?? 'demo'}';

  /// The pre-0643 key, which held reminders only.
  String get _oldKey => 'planner.reminders.${_uid ?? 'showroom'}.${_school ?? 'demo'}';

  static bool _missingTable(Object e) {
    if (e is! PostgrestException) return false;
    return e.code == 'PGRST205' || e.code == '42P01' ||
        e.message.contains('Could not find the table');
  }

  Future<void> load() async {
    error = null;
    final c = _c;
    if (c != null && _live) {
      try {
        final rows = await Future.wait([
          c
              .from('planner_reminders')
              .select('id, remind_on, remind_at, title, note, is_done')
              .eq('school_id', _school!)
              .eq('profile_id', _uid!)
              .order('remind_on', ascending: true)
              .order('remind_at', ascending: true, nullsFirst: true),
          c
              .from('planner_notes')
              .select('id, note_on, title, body, colour, updated_at')
              .eq('school_id', _school!)
              .eq('profile_id', _uid!)
              .order('note_on', ascending: true)
              .order('created_at', ascending: true),
        ]);
        reminders = [
          for (final r in rows[0] as List<dynamic>)
            ?PlannerReminder.fromRow((r as Map).cast<String, dynamic>()),
        ];
        notes = [
          for (final r in rows[1] as List<dynamic>)
            ?PlannerNote.fromRow((r as Map).cast<String, dynamic>()),
        ];
        cloud = true;
        loaded = true;
        await _moveUp();
        return;
      } catch (e) {
        if (!_missingTable(e)) {
          debugPrint('[planner] book read failed: $e');
          error = 'Your reminders and notes could not be read.';
          loaded = true;
          return;
        }
        debugPrint('[planner] 0643 not on this database — keeping the book on the phone');
      }
    }
    cloud = false;
    await _readDevice();
    loaded = true;
  }

  /// Phone-kept entries, up into the account — once. Anything that fails to
  /// go stays on the phone and is tried again on the next read.
  Future<void> _moveUp() async {
    final local = await _deviceEntries();
    if (local.reminders.isEmpty && local.notes.isEmpty) return;
    final leftR = <PlannerReminder>[];
    final leftN = <PlannerNote>[];
    for (final r in local.reminders) {
      final old = r.notificationId;
      if (await saveReminder(r, isNew: true) == null) {
        await PushService.cancelOne(old);
        reminders.add(r);
      } else {
        leftR.add(r);
      }
    }
    for (final n in local.notes) {
      if (await saveNote(n, isNew: true) == null) {
        notes.add(n);
      } else {
        leftN.add(n);
      }
    }
    await _writeDevice(leftR, leftN);
    try {
      final p = await SharedPreferences.getInstance();
      await p.remove(_oldKey);
    } catch (_) {}
  }

  Future<({List<PlannerReminder> reminders, List<PlannerNote> notes})> _deviceEntries() async {
    final outR = <PlannerReminder>[];
    final outN = <PlannerNote>[];
    try {
      final p = await SharedPreferences.getInstance();
      final raw = p.getString(_key);
      if (raw != null && raw.isNotEmpty) {
        final m = jsonDecode(raw);
        if (m is Map) {
          for (final r in (m['reminders'] as List?) ?? const []) {
            final x = PlannerReminder.fromJson(r);
            if (x != null) outR.add(x);
          }
          for (final n in (m['notes'] as List?) ?? const []) {
            final x = PlannerNote.fromJson(n);
            if (x != null) outN.add(x);
          }
        }
      }
      // What the first planner build kept, under its own key.
      final old = p.getString(_oldKey);
      if (old != null && old.isNotEmpty) {
        final list = jsonDecode(old);
        if (list is List) {
          for (final r in list) {
            final x = PlannerReminder.fromJson(r);
            if (x != null && !outR.any((y) => y.id == x.id)) outR.add(x);
          }
        }
      }
    } catch (e) {
      debugPrint('[planner] phone book unreadable: $e');
    }
    return (reminders: outR, notes: outN);
  }

  Future<void> _readDevice() async {
    final d = await _deviceEntries();
    reminders = d.reminders;
    notes = d.notes;
  }

  Future<String?> _writeDevice(List<PlannerReminder> rs, List<PlannerNote> ns) async {
    try {
      final p = await SharedPreferences.getInstance();
      if (rs.isEmpty && ns.isEmpty) {
        await p.remove(_key);
      } else {
        await p.setString(_key, jsonEncode({
          'reminders': [for (final r in rs) r.toJson()],
          'notes': [for (final n in ns) n.toJson()],
        }));
      }
      await p.remove(_oldKey);
      return null;
    } catch (e) {
      debugPrint('[planner] phone book not saved: $e');
      return 'This phone could not save it.';
    }
  }

  String _why(Object e) =>
      e is PostgrestException ? e.message : 'There is no connection to the school.';

  String _localId() => 'local-${DateTime.now().microsecondsSinceEpoch}';

  /// Insert or update one reminder. Null on success, else what went wrong.
  /// The caller adds a new one to [reminders] itself, after this answers.
  Future<String?> saveReminder(PlannerReminder r, {required bool isNew}) async {
    if (!cloud) {
      if (isNew && r.id.isEmpty) r.id = _localId();
      return _writeDevice([...reminders.where((x) => x != r), r], notes);
    }
    final c = _c;
    if (c == null) return 'There is no connection to the school.';
    try {
      if (isNew) {
        final row = await c
            .from('planner_reminders')
            .insert({...r.toRow(), 'school_id': _school, 'profile_id': _uid})
            .select('id')
            .single();
        r.id = _s(row['id']);
      } else {
        await c.from('planner_reminders').update(r.toRow()).eq('id', r.id);
      }
      return null;
    } catch (e) {
      debugPrint('[planner] reminder not saved: $e');
      return _why(e);
    }
  }

  Future<String?> deleteReminder(PlannerReminder r) async {
    if (!cloud) return _writeDevice(reminders.where((x) => x != r).toList(), notes);
    final c = _c;
    if (c == null) return 'There is no connection to the school.';
    try {
      await c.from('planner_reminders').delete().eq('id', r.id);
      return null;
    } catch (e) {
      debugPrint('[planner] reminder not deleted: $e');
      return _why(e);
    }
  }

  Future<String?> saveNote(PlannerNote n, {required bool isNew}) async {
    n.updatedAt = DateTime.now();
    if (!cloud) {
      if (isNew && n.id.isEmpty) n.id = _localId();
      return _writeDevice(reminders, [...notes.where((x) => x != n), n]);
    }
    final c = _c;
    if (c == null) return 'There is no connection to the school.';
    try {
      if (isNew) {
        final row = await c
            .from('planner_notes')
            .insert({...n.toRow(), 'school_id': _school, 'profile_id': _uid})
            .select('id')
            .single();
        n.id = _s(row['id']);
      } else {
        await c.from('planner_notes').update(n.toRow()).eq('id', n.id);
      }
      return null;
    } catch (e) {
      debugPrint('[planner] note not saved: $e');
      return _why(e);
    }
  }

  Future<String?> deleteNote(PlannerNote n) async {
    if (!cloud) return _writeDevice(reminders, notes.where((x) => x != n).toList());
    final c = _c;
    if (c == null) return 'There is no connection to the school.';
    try {
      await c.from('planner_notes').delete().eq('id', n.id);
      return null;
    } catch (e) {
      debugPrint('[planner] note not deleted: $e');
      return _why(e);
    }
  }

  // ── The phone's alarms ──

  String get _armedKey => 'planner.armed.${_uid ?? 'showroom'}.${_school ?? 'demo'}';

  /// Re-place the alert for every reminder still to come, and take down any
  /// this phone placed for a reminder that is gone — deleted here or on
  /// another phone, or ticked off there. Idempotent: stable ids,
  /// cancel-then-place.
  Future<void> rearm() async {
    final now = DateTime.now();
    final live = <int>{};
    // With the planner's own reminders hidden (`web_parity.dart`) nothing
    // is placed, so every alarm this phone placed earlier is taken down
    // below. The reminders themselves stay in the account.
    for (final r in appOnlyExtras ? reminders : const <PlannerReminder>[]) {
      final at = r.at;
      if (at == null || r.done || at.isBefore(now)) continue;
      if (await Planner.arm(r)) live.add(r.notificationId);
    }
    try {
      final p = await SharedPreferences.getInstance();
      for (final s in p.getStringList(_armedKey) ?? const <String>[]) {
        final id = int.tryParse(s);
        if (id != null && !live.contains(id)) await PushService.cancelOne(id);
      }
      await p.setStringList(_armedKey, [for (final id in live) '$id']);
    } catch (_) {}
  }

  /// Keep the record of placed alarms in step after a single change.
  Future<void> noteArmed(PlannerReminder r, bool armed) async {
    try {
      final p = await SharedPreferences.getInstance();
      final set = {...?p.getStringList(_armedKey)};
      if (armed) {
        set.add('${r.notificationId}');
      } else {
        set.remove('${r.notificationId}');
      }
      await p.setStringList(_armedKey, set.toList());
    } catch (_) {}
  }
}

// ═════════════════════════ Loader ═════════════════════════

class Planner {
  static SupabaseClient? get _c => _app.client;
  static bool get _live => _app.session != null && !_app.isShowroom;

  /// The school's calendar around [around] — two years either side, which
  /// is as far as the planner's date picker reaches.
  ///
  /// By DATE, not by the academic year in the header chip. The planner asks
  /// "what is on this day", and a day belongs to whichever year it falls in:
  /// with next year's chip selected, a strict year filter hid every entry of
  /// the December on screen. Ranges are kept whole — an entry is read when
  /// any part of it overlaps the window.
  static Future<({List<PlannerEvent> events, String? error})> calendar(
      DateTime around) async {
    if (_app.isShowroom) return (events: _showroomEvents(), error: null);
    final c = _c;
    final school = _app.liveSchoolId;
    if (c == null || !_live || school == null) {
      return (events: const <PlannerEvent>[], error: null);
    }
    try {
      final q = c
          .from('holidays')
          .select('id, name, start_date, end_date, holiday_type, description, '
              'closes_school, is_school_wide, holiday_classes(class_id)')
          .eq('school_id', school)
          .lte('start_date', _ymd(DateTime(around.year + 2, 12, 31)))
          .gte('end_date', _ymd(DateTime(around.year - 2, 1, 1)));
      final rows = (await q.order('start_date') as List<dynamic>)
          .map((r) => (r as Map).cast<String, dynamic>())
          .toList();

      // The classes a scoped entry names, by name, in the school's order.
      final classIds = <String>{
        for (final m in rows)
          if (m['is_school_wide'] == false)
            for (final k in (m['holiday_classes'] as List?) ?? const [])
              _s((k as Map)['class_id']),
      }..removeWhere((s) => s.isEmpty);
      final classes = await _classNames(classIds);

      final out = <PlannerEvent>[];
      for (final m in rows) {
        final from = _parseDay(m['start_date']);
        if (from == null) continue;
        final to = _parseDay(m['end_date']) ?? from;
        final wide = m['is_school_wide'] != false;
        String? scope;
        if (!wide) {
          final ids = [
            for (final k in (m['holiday_classes'] as List?) ?? const [])
              _s((k as Map)['class_id']),
          ];
          final names = [
            for (final e in classes.entries)
              if (ids.contains(e.key)) e.value,
          ];
          scope = names.isEmpty
              ? 'Some classes'
              : names.length <= 3
                  ? names.join(', ')
                  : '${names.take(2).join(', ')} +${names.length - 2} more';
        }
        out.add(PlannerEvent(
          id: _s(m['id']),
          title: _s(m['name']),
          description: _s(m['description']),
          type: _s(m['holiday_type']),
          from: from,
          to: to.isBefore(from) ? from : to,
          closesSchool: m['closes_school'] == true,
          scope: scope,
        ));
      }
      return (events: out, error: null);
    } catch (e) {
      debugPrint('[planner] calendar failed: $e');
      return (events: const <PlannerEvent>[], error: 'The calendar could not be read.');
    }
  }

  /// Every paper dated between [from] and [to], both inclusive.
  ///
  /// Flat selects and lookups, the way the web's date sheet reads them
  /// (`timetable-data.ts`): PostgREST declares no relationship on
  /// `class_subjects`, so a subject's name is walked to by hand.
  static Future<({List<PlannerPaper> papers, String? error})> papers(
      DateTime from, DateTime to) async {
    if (_app.isShowroom) {
      return (
        papers: [
          for (final p in _showroomPapers())
            if (!p.date.isBefore(_dayOf(from)) && !p.date.isAfter(_dayOf(to))) p,
        ],
        error: null,
      );
    }
    final c = _c;
    final school = _app.liveSchoolId;
    if (c == null || !_live || school == null) {
      return (papers: const <PlannerPaper>[], error: null);
    }
    try {
      final slots = (await c
              .from('exam_timetable_slots')
              .select('exam_id, class_id, exam_subject_map_id, exam_date, starts_at, ends_at')
              .eq('school_id', school)
              .gte('exam_date', _ymd(from))
              .lte('exam_date', _ymd(to)) as List<dynamic>)
          .map((r) => (r as Map).cast<String, dynamic>())
          .toList();
      if (slots.isEmpty) return (papers: const <PlannerPaper>[], error: null);

      final examIds = {for (final s in slots) _s(s['exam_id'])}.toList();
      final mapIds = {for (final s in slots) _s(s['exam_subject_map_id'])}.toList();
      final classIds = {for (final s in slots) _s(s['class_id'])};

      final results = await Future.wait([
        c.from('exams').select('id, name, status').inFilter('id', examIds),
        c.from('exam_subject_maps').select('id, class_subject_id').inFilter('id', mapIds),
      ]);
      final exams = {
        for (final r in results[0] as List<dynamic>)
          _s((r as Map)['id']): (name: _s(r['name']), draft: r['status'] == 'draft'),
      };
      final allocationOfMap = {
        for (final r in results[1] as List<dynamic>)
          _s((r as Map)['id']): _s(r['class_subject_id']),
      };
      final subjectOf = await _subjectNames(allocationOfMap.values.toSet());
      final classNames = await _classNames(classIds);
      final classOrder = classNames.keys.toList();

      // One card line per exam · subject · day · hour, with every class
      // sitting it then — forty classes writing the same English paper is one
      // line, not forty.
      final grouped = <String, ({PlannerPaper paper, List<String> classIds})>{};
      for (final s in slots) {
        final date = _parseDay(s['exam_date']);
        if (date == null) continue;
        final examId = _s(s['exam_id']);
        final exam = exams[examId];
        final subject = subjectOf[allocationOfMap[_s(s['exam_subject_map_id'])] ?? ''] ?? 'Subject';
        final starts = _hm(s['starts_at']), ends = _hm(s['ends_at']);
        final key = '$examId|$subject|${_ymd(date)}|$starts|$ends';
        final cls = _s(s['class_id']);
        final prior = grouped[key];
        if (prior == null) {
          grouped[key] = (
            paper: PlannerPaper(
              examName: exam?.name ?? 'Examination',
              subject: subject,
              classes: const [],
              date: date,
              starts: starts,
              ends: ends,
              draft: exam?.draft ?? false,
            ),
            classIds: [cls],
          );
        } else {
          prior.classIds.add(cls);
        }
      }
      final out = [
        for (final g in grouped.values)
          PlannerPaper(
            examName: g.paper.examName,
            subject: g.paper.subject,
            classes: [
              for (final id in classOrder)
                if (g.classIds.contains(id)) classNames[id]!,
            ],
            date: g.paper.date,
            starts: g.paper.starts,
            ends: g.paper.ends,
            draft: g.paper.draft,
          ),
      ]..sort((a, b) => a.sortKey.compareTo(b.sortKey));
      return (papers: out, error: null);
    } catch (e) {
      debugPrint('[planner] papers failed: $e');
      return (papers: const <PlannerPaper>[], error: 'The date sheet could not be read.');
    }
  }

  /// Class id → name, in the school's own order (sort_order, then name).
  static Future<Map<String, String>> _classNames(Set<String> ids) async {
    final c = _c;
    if (c == null || ids.isEmpty) return const {};
    try {
      final rows = (await c
              .from('classes')
              .select('id, name, sort_order')
              .inFilter('id', ids.toList()) as List<dynamic>)
          .map((r) => (r as Map).cast<String, dynamic>())
          .toList()
        ..sort((a, b) {
          final x = (a['sort_order'] as num?)?.toInt() ?? 0;
          final y = (b['sort_order'] as num?)?.toInt() ?? 0;
          return x != y ? x.compareTo(y) : _s(a['name']).compareTo(_s(b['name']));
        });
      return {for (final r in rows) _s(r['id']): _s(r['name'])};
    } catch (e) {
      debugPrint('[planner] class names failed: $e');
      return const {};
    }
  }

  /// `class_subjects` id → subject name.
  static Future<Map<String, String>> _subjectNames(Set<String> allocationIds) async {
    final c = _c;
    final ids = allocationIds.where((s) => s.isNotEmpty).toList();
    if (c == null || ids.isEmpty) return const {};
    try {
      final allocations = await c
          .from('class_subjects')
          .select('id, subject_id')
          .inFilter('id', ids) as List<dynamic>;
      final subjectOf = {
        for (final r in allocations) _s((r as Map)['id']): _s(r['subject_id']),
      };
      final subjectIds = subjectOf.values.where((s) => s.isNotEmpty).toSet().toList();
      if (subjectIds.isEmpty) return const {};
      final subjects = await c
          .from('subjects')
          .select('id, name')
          .inFilter('id', subjectIds) as List<dynamic>;
      final nameOf = {for (final r in subjects) _s((r as Map)['id']): _s(r['name'])};
      return {
        for (final e in subjectOf.entries)
          if (nameOf[e.value] != null) e.key: nameOf[e.value]!,
      };
    } catch (e) {
      debugPrint('[planner] subject names failed: $e');
      return const {};
    }
  }

  /// Place (or re-place) the phone's alert for one reminder. Returns whether
  /// one is now waiting: an untimed, done or past reminder places nothing.
  static Future<bool> arm(PlannerReminder r) async {
    await PushService.cancelOne(r.notificationId);
    final at = r.at;
    if (at == null || r.done) return false;
    return PushService.scheduleOne(
      id: r.notificationId,
      at: at,
      title: '⏰ ${r.title}',
      body: r.note.isEmpty ? 'Your reminder from the planner' : r.note,
      link: '/staff/planner',
    );
  }

  static Future<void> disarm(PlannerReminder r) => PushService.cancelOne(r.notificationId);

  // ── The showroom's day (Friday 23 October 2026) ──

  static List<PlannerEvent> _showroomEvents() => [
        for (final (i, e) in _app.schoolEvents.indexed)
          PlannerEvent(
            id: 'demo-$i',
            title: e.title,
            description: e.sub,
            type: e.kind,
            from: DateTime(2026, e.month, e.day),
            to: DateTime(2026, e.endMonth ?? e.month, e.endDay ?? e.day),
            closesSchool: e.kind == 'Holiday',
            scope: e.scope,
          ),
      ];

  static List<PlannerPaper> _showroomPapers() => [
        PlannerPaper(
            examName: 'Unit Test 2',
            subject: 'Science',
            classes: const ['VI', 'VII'],
            date: DateTime(2026, 10, 23),
            starts: '09:30',
            ends: '11:00'),
        PlannerPaper(
            examName: 'Unit Test 2',
            subject: 'Hindi',
            classes: const ['III', 'IV'],
            date: DateTime(2026, 10, 23),
            starts: '11:30',
            ends: '12:30'),
        PlannerPaper(
            examName: 'Unit Test 2',
            subject: 'Mathematics',
            classes: const ['V'],
            date: DateTime(2026, 10, 24),
            starts: '10:00',
            ends: '11:30'),
        PlannerPaper(
            examName: 'Unit Test 2',
            subject: 'English',
            classes: const ['V', 'VI', 'VII'],
            date: DateTime(2026, 10, 26),
            starts: '10:00',
            ends: '11:30'),
      ];
}
