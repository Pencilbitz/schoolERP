/// The parent portal, as the database actually holds it.
///
/// ── Why this file exists ──────────────────────────────────────────────────
/// Ten of the sixteen parent screens drew `AppState.childData` — a pair of
/// hand-written `ChildData` fixtures — and they drew them under a REAL login,
/// with no marker. A signed-in family saw their own child's name in the header,
/// because that much was live, and Aarav Sharma's fee lines, marks, attendance
/// calendar, bus stop, library loans and profile rows underneath it. The
/// fixtures were not labelled anywhere, so the screen did not read as a demo;
/// it read as the school's answer about their child.
///
/// Every source below already serves the web portal. Nothing here is new
/// behaviour — it is the same question, asked from the phone.
///
/// ── What is a definer and what is a plain read ────────────────────────────
/// Results, transport and the library go through caller-scoped definers
/// (`my_child_*`, `library_portal_summary`): they take a student id, check it
/// against `guardian_student_ids()`, and refuse anything else. Attendance,
/// documents, the calendar, the profile row and the forms are plain reads,
/// because their own policies already scope to this family and adding a
/// definer would be a second place for the same rule to be wrong.
///
/// Notices are the interesting one. The web reads `portal_notice_board`, but
/// that function is `service_role` only ON PURPOSE — it takes a school and a
/// class and asks nothing about the viewer, which is what makes it cacheable
/// and what would make it a leak in a client's hands. So the phone reads
/// `communications` directly and lets `notice_visible_to_me` (0117) do the
/// scoping, which is the same predicate the cached function re-implements.
library;

import 'dart:typed_data';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'theme.dart';

/* -------------------------------------------------------------------------- */
/* Readers                                                                    */
/* -------------------------------------------------------------------------- */

double _num(Object? v, [double fallback = 0]) {
  if (v == null) return fallback;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString()) ?? fallback;
}

int _int(Object? v, [int fallback = 0]) => _num(v, fallback.toDouble()).round();

String _str(Object? v) => (v ?? '').toString();

String? _strOrNull(Object? v) {
  final s = (v ?? '').toString().trim();
  return s.isEmpty ? null : s;
}

DateTime? _date(Object? v) {
  final s = _str(v);
  if (s.length < 10) return null;
  return DateTime.tryParse(s.substring(0, 10));
}

const _mon = [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/// IST, as a constant. There is no timezone column on `schools`, and the web
/// keeps the same constant for the same reason — inventing one sideways in the
/// mobile client would be a schema decision made in the wrong place.
const _schoolOffset = Duration(hours: 5, minutes: 30);

/// The school's calendar day — not the handset's.
///
/// Every "is this overdue, has this form closed, is that ride over" test in
/// this file took the local midnight of `DateTime.now()`, which is the DEVICE's
/// idea of today. The school's day is Asia/Kolkata and so is the database's:
/// `parent_form_is_open()` is `(now() at time zone 'Asia/Kolkata')::date`, the
/// web's forms list computes today as `toLocaleDateString('en-CA', { timeZone:
/// 'Asia/Kolkata' })`, and the leave panel is handed `schoolToday()` as a prop
/// rather than reading the browser clock. A family abroad — common for this
/// product's schools — therefore got a different answer on the phone than in
/// the browser on the boundary day: east of IST the app could call a form shut,
/// or not yet open, a day early and lock them out of a consent the school was
/// still collecting, and the refusal that came back was the RLS wording rather
/// than this app's own sentence.
///
/// Same arithmetic as the web's `schoolToday()` (`lib/school-time.ts`): the UTC
/// instant moved onto the school's wall clock. `Register.schoolToday` in
/// `register_data.dart` holds the same offset for the register's future-date
/// guard; the two must stay in step.
DateTime schoolToday() {
  final d = DateTime.now().toUtc().add(_schoolOffset);
  return DateTime(d.year, d.month, d.day);
}

/// The school's calendar date for an instant — the clock a notice's same-day
/// edit / delete window is read on (0653).
DateTime schoolDayOf(DateTime at) {
  final d = at.toUtc().add(_schoolOffset);
  return DateTime(d.year, d.month, d.day);
}

/// Whether [at] falls on today, on the school's clock.
bool isSchoolToday(DateTime? at) => at != null && schoolDayOf(at) == schoolToday();

/// "5 Nov", and "5 Nov 2025" for a day outside the school's current year.
///
/// The year used to be left off always, which merged two different days under
/// one label. A receipts list spanning a promotion — an arrear settled at a
/// later counter — printed "12 Jun" twice with nothing to tell them apart, and
/// the Messages pane groups by this very string: its day list is built by
/// MEMBERSHIP rather than as consecutive runs, so last year's 5 November rows
/// were drawn under this year's "5 Nov" divider. The web prints `dd MMM yyyy`
/// everywhere (`formatDate`).
///
/// The year is added only when it is not the current one. These lines are read
/// at a glance on a phone, and five more characters on every row of a list that
/// is nearly all this year's is noise; the ambiguity is what had to go, not the
/// brevity.
String dayMon(DateTime? d) => d == null
    ? '—'
    : d.year == schoolToday().year
        ? '${d.day} ${_mon[d.month]}'
        : '${d.day} ${_mon[d.month]} ${d.year}';

/// A mark as a person writes it: `50`, not `50.0`, and `12.5` when it really
/// is a half.
String marks0(double v) =>
    v == v.roundToDouble() ? v.round().toString() : v.toStringAsFixed(1);

/// `₹1,250` — the rupee grouping the rest of the app uses, kept here because
/// `inr()` lives in `widgets.dart` and the store must not import the widgets.
String rupees(num v) {
  // Paise when there are paise, and never otherwise — the web's `formatRupees`,
  // which keeps two decimals on a figure that has them and omits ".00" on one
  // that does not.
  //
  // This used to `round()` first, and a rounded ₹1,250.50 is a different
  // number. At a tax-inclusive school allocations land on paise routinely, so
  // the same receipt read ₹1,250.50 in the browser and ₹1,251 on the phone —
  // and ₹1,251 on the PDF the family keeps, which is the copy they produce
  // when the two figures are argued about.
  //
  // All-or-nothing on the two digits, for the reason the web states beside its
  // own pair of formatters: one decimal place ("₹10,903.2") is not how money
  // is written anywhere and makes a column of totals look like typos.
  final paise = (v * 100).round();
  final sign = paise < 0 ? '-' : '';
  final abs = paise.abs();
  final frac = abs % 100;
  final tail = frac == 0 ? '' : '.${frac.toString().padLeft(2, '0')}';
  final s = (abs ~/ 100).toString();
  if (s.length <= 3) return '₹$sign$s$tail';
  final last3 = s.substring(s.length - 3);
  var rest = s.substring(0, s.length - 3);
  final buf = <String>[];
  while (rest.length > 2) {
    buf.insert(0, rest.substring(rest.length - 2));
    rest = rest.substring(0, rest.length - 2);
  }
  if (rest.isNotEmpty) buf.insert(0, rest);
  return '₹$sign${buf.join(',')},$last3$tail';
}

/// `2026-11-21`, from the LOCAL fields. Never `toIso8601String()` — IST makes
/// local midnight serialise to the day before. See `toisostring-shifts-the-date`.
String isoDay(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-'
    '${d.day.toString().padLeft(2, '0')}';

/// "9:05 am" from a Postgres `time` — which arrives as `09:05:00`.
String? clockTime(Object? v) {
  final s = _str(v);
  if (s.length < 4) return null;
  final h = int.tryParse(s.substring(0, 2));
  final m = s.substring(3, 5);
  if (h == null) return null;
  final suffix = h < 12 ? 'am' : 'pm';
  final h12 = h % 12 == 0 ? 12 : h % 12;
  return '$h12:$m $suffix';
}

/// A PostgREST failure's own sentence, which is usually written to be read.
///
/// With one exception. A policy refusal arrives as "new row violates row-level
/// security policy for table X" — true, and useless to the person holding the
/// phone. Every caller here has already checked the thing the policy is
/// checking, so reaching this means the two disagreed; it is reported as a
/// shut door rather than as database grammar.
String reasonOf(Object e) {
  if (e is PostgrestException) {
    final m = e.message.trim();
    if (m.toLowerCase().contains('row-level security')) {
      return 'The school is not accepting this just now.';
    }
    if (m.isNotEmpty) return m;
  }
  if (e is StorageException) {
    final m = e.message.trim();
    if (m.isNotEmpty) return m;
  }
  final s = e.toString();
  return s.length > 200 ? '${s.substring(0, 200)}…' : s;
}

/// Why a message did not reach this family, said to the FAMILY.
///
/// A port of `familyReason` in `src/features/parents/message-history.ts`, in
/// the same order, because the raw column is the wrong vocabulary here. It
/// holds whatever the provider or the sender said, and the two sentences it
/// produces most often on this database end in an instruction a parent has no
/// key for —
///
///     "SMS is not switched on — set it up under Settings → Integrations."
///
/// — which on a family's screen is worse than saying nothing: it hands them a
/// door they cannot open and implies the failure was theirs to fix. The phone
/// printed that verbatim in a tinted card, alongside raw DLT template
/// rejections, while the browser said "The mobile network refused this
/// message. Your school has been told." for the same row.
///
/// A parent needs one of two answers — "the school has not set this up" or
/// "the network refused it" — and in both cases the next move is to tell the
/// office. An unrecognised error still comes through, because it is the one
/// most worth reading verbatim and it is about this family's own post; what is
/// stripped from it is only the trailing staff instruction.
String? _familyReason(Object? value) {
  final raw = _str(value).trim();
  if (raw.isEmpty) return null;
  final lower = raw.toLowerCase();

  if (RegExp(r'not switched on|not configured|no provider|disabled')
      .hasMatch(lower)) {
    return 'Your school has not switched this channel on yet.';
  }
  if (lower.contains('template')) {
    return 'The mobile network refused this message. Your school has been told.';
  }
  if (RegExp(r'not verified|identities failed|sandbox').hasMatch(lower)) {
    return "The school's mail service could not deliver to this address.";
  }
  if (RegExp(r'no[_ ]?(phone|number)').hasMatch(lower)) {
    return 'The school has no phone number on file for you.';
  }
  if (RegExp(r'no[_ ]?email').hasMatch(lower)) {
    return 'The school has no email address on file for you.';
  }
  if (RegExp(r'no[_ ]?device|no app').hasMatch(lower)) {
    return 'No device of yours has notifications switched on.';
  }
  if (RegExp(r'dnd|do not disturb').hasMatch(lower)) {
    return 'Your number is on the Do Not Disturb list, so texts cannot be '
        'sent to it.';
  }
  if (lower.contains('quota')) {
    return "The school's message allowance for the month was used up.";
  }
  if (RegExp(r'invalid.*(phone|number)|unreachable').hasMatch(lower)) {
    return 'The number the school has on file could not be dialled.';
  }
  if (RegExp(r'invalid.*(email|address)').hasMatch(lower)) {
    return 'The email address the school has on file is not a valid one.';
  }

  // Unrecognised: tidied the way `describeReason` tidies — underscores out, a
  // capital at the front — minus any "set it up under …" the sender appended.
  final tidy = raw
      .replaceAll(
          RegExp(r'\s*—\s*set it up under[^.]*\.?$', caseSensitive: false), '')
      .replaceAll('_', ' ')
      .trim();
  if (tidy.isEmpty) return null;
  return tidy[0].toUpperCase() + tidy.substring(1);
}

/// Everything in this file answers in this shape.
///
/// `loaded` false with `error` set is a read that FAILED; `loaded` true with
/// nothing in it is the honest "the school holds nothing here". A screen that
/// cannot tell those apart shows a dead network as an empty page, which reads
/// as the school having no record rather than the phone having no signal.
class Loaded<T> {
  const Loaded({this.value, this.loaded = false, this.error});
  final T? value;
  final bool loaded;
  final String? error;

  bool get ok => loaded && error == null;
  static Loaded<T> fail<T>(Object e) => Loaded<T>(error: reasonOf(e));
  static Loaded<T> of<T>(T v) => Loaded<T>(value: v, loaded: true);
}

/* ========================================================================== */
/* Results                                                                    */
/* ========================================================================== */

class SubjectMark {
  const SubjectMark({
    required this.subject,
    required this.max,
    required this.scored,
    required this.absent,
    this.grade,
  });
  final String subject;
  final double max, scored;
  final bool absent;

  /// The letter the teacher awarded, where the school recorded one.
  ///
  /// `my_child_results` has returned `grade` since 0352 and this class had
  /// nowhere to put it, so the column was read and dropped. That is what made
  /// the co-scholastic subjects unreadable: 0352's second leg emits Art &
  /// Craft, Music and PE with `max_marks` 0, a NULL mark and a grade, and with
  /// the grade discarded the only thing the school had recorded about them
  /// became "0/0" in destructive red — against the same child's "A" in the
  /// browser, on the same afternoon.
  final String? grade;

  /// A subject that was never out of a number.
  ///
  /// `max_marks` 0 is 0352's own signal for it, and the web tests exactly this
  /// (`graded = line.maxMarks <= 0`): grade badge alone, no bar, and the line
  /// "Graded by the teacher, because this subject is not marked out of a
  /// number" — written there with the note that "0 / 0 for a subject that was
  /// never out of a number is worse than no figure".
  bool get graded => max <= 0;

  double get percent => max <= 0 ? 0 : (scored / max) * 100;

  /// What the figure beside the subject should say — the three states the
  /// web's `SubjectRow` draws, decided here so every reader draws the same
  /// three. A screen that formats `scored/max` itself prints "0/0" for a
  /// graded subject, which is the defect this getter exists to close.
  String get figure => absent
      ? 'Absent'
      : graded
          ? (grade ?? '—')
          : '${marks0(scored)}/${marks0(max)}';

  /// Colour by how far through the paper the child got, which is the only
  /// thing a mark out of a maximum says without the school's own pass rule.
  ///
  /// A graded subject has no paper to be part way through, so it is neutral —
  /// the same `secondary` badge the web gives it. It used to fall through 75
  /// and 40 to `destructive` on a `percent` of 0 that only meant "not marked
  /// out of a number".
  Tone get tone => absent || graded
      ? Tone.neutral
      : percent >= 75
          ? Tone.success
          : percent >= 40
              ? Tone.warning
              : Tone.destructive;
}

class ExamResult {
  ExamResult({
    required this.examId,
    required this.examName,
    required this.startsOn,
    required this.publishedOn,
    required this.subjects,
  });

  final String examId, examName;
  final DateTime? startsOn, publishedOn;
  final List<SubjectMark> subjects;

  /* filled by the summary read */

  /// The percentage, on a 0–100 scale — `p.total * 100 / p.out_of` through
  /// `round_result_percent` (0337), stored verbatim. It is already a
  /// percentage: 81.5 means 81.5%, and dividing it by 100 before printing it
  /// with a `%` sign reads "0.8%", which is what the Results screen showed for
  /// every child until the reader stopped doing that.
  double? percent;
  double? total, outOf;
  String? grade, status;
  int? rank, rankOf;

  String get publishedLabel =>
      publishedOn == null ? 'Published' : 'Published ${dayMon(publishedOn)}';

  /// "1 of 24", or null when the school does not rank this exam.
  String? get rankLabel =>
      rank == null ? null : '$rank${rankOf == null ? '' : ' of $rankOf'}';
}

class ResultsBoard {
  const ResultsBoard({this.exams = const [], this.remarks = const {}});

  /// Newest first — a family opens this for the exam that just came out.
  final List<ExamResult> exams;

  /// exam_id → the class teacher's words, when there are any; the highest
  /// version of another remark type where the school filed nothing under that
  /// name. One slot per exam, where the web draws a titled block per type —
  /// see the read in [Portal.results] for which row wins and why.
  ///
  /// NOTE: no screen reads this yet. The round trip is spent, the text is
  /// here, and `ChildData` has no field for it — so the remark, which is the
  /// one part of a report card written about this child as a person, is
  /// fetched and dropped. Giving it a home is work on the results screen, not
  /// on this reader.
  final Map<String, String> remarks;

  static const empty = ResultsBoard();
  bool get isEmpty => exams.isEmpty;
}

/* ========================================================================== */
/* Attendance                                                                 */
/* ========================================================================== */

class AttendanceBoard {
  const AttendanceBoard({
    required this.month,
    required this.year,
    this.marks = const {},
    this.notes = const {},
    this.present = 0,
    this.absent = 0,
    this.late = 0,
    this.leave = 0,
    this.holidays = 0,
    this.lastMarked,
    this.totalPresent = 0,
    this.totalMarked = 0,
  });

  /// Which month this board describes. The screen moves through months and
  /// re-reads, rather than filtering one hard-coded October in Dart.
  final int month, year;

  /// day-of-month → `P` present · `A` absent · `L` leave · `T` late ·
  /// `F` half day · `H` holiday. The same letters the fixture used, so the
  /// calendar's own painting did not have to change.
  final Map<int, String> marks;
  final Map<int, String> notes;

  final int present, absent, late, leave, holidays;
  final DateTime? lastMarked;

  /// The YEAR's figures, not the month's.
  ///
  /// A child is one `students` row per academic year, so every row this family
  /// may read for them belongs to the year on screen — which is what makes the
  /// unbounded second read in [Portal.attendance] bounded in practice.
  ///
  /// Worth being precise about, because the register screen labels [termPct]
  /// "Term" and it is neither a term nor the month: the web headlines the
  /// MONTH's own percentage, repeats it as a sentence and appends a verdict
  /// below the 75% the school looks for. Two surfaces, two different figures
  /// for the same child. Fixing that is screen work — a month percentage, the
  /// threshold sentence and the month trail all live on the register page.
  /// Days attended — a double since 0630: a half-day status counts half, the
  /// same rule as the web's `attendanceCredit`.
  final double totalPresent;
  final int totalMarked;

  String get termPct =>
      totalMarked == 0 ? '—' : '${(totalPresent * 100 / totalMarked).round()}%';

  String get markedLabel =>
      lastMarked == null ? 'Not marked yet' : 'Marked ${dayMon(lastMarked)}';

  // The school's month, not the device's — a phone an hour either side of
  // midnight on the 1st would otherwise open the placeholder on a different
  // month than the register it is standing in. See [schoolToday].
  static final empty =
      AttendanceBoard(month: schoolToday().month, year: schoolToday().year);
}

/* ========================================================================== */
/* Transport                                                                  */
/* ========================================================================== */

class TransportRide {
  const TransportRide({
    required this.route,
    required this.vehicle,
    required this.stop,
    required this.landmark,
    required this.pickup,
    required this.drop,
    required this.direction,
    required this.startsOn,
    required this.endsOn,
  });

  final String route, vehicle, stop, landmark, direction;
  final String? pickup, drop;
  final DateTime? startsOn, endsOn;

  /// A ride that ended yesterday is over; one ending TODAY is still running.
  /// See `transport-bulk-assign` — the same boundary the web uses, measured on
  /// the school's day rather than the handset's. See [schoolToday].
  bool get isOver =>
      endsOn != null && endsOn!.isBefore(schoolToday());
}

/// Today's run for a child, from `my_child_transport_today` (0663): the stop,
/// its time, the bus, who is on it and how to reach them, and what the bus
/// register says about the child this morning or afternoon.
class TransportToday {
  const TransportToday({
    required this.kind,
    required this.route,
    required this.vehicle,
    required this.stop,
    required this.landmark,
    required this.stopTime,
    required this.driverName,
    required this.driverPhone,
    required this.attendantName,
    required this.attendantPhone,
    required this.managerName,
    required this.managerPhone,
    required this.tripStatus,
    required this.startedAt,
    required this.completedAt,
    required this.mark,
    required this.markedAt,
    this.vehicleChanged = false,
    this.driverChanged = false,
    this.attendantChanged = false,
    this.usualVehicle = '',
    this.usualDriverName = '',
    this.changeReason = '',
  });
  final String kind, route, vehicle, stop, landmark;
  final String? stopTime;
  final String driverName, driverPhone, attendantName, attendantPhone;
  final String managerName, managerPhone;

  /// `not_started`, `scheduled`, `started` or `completed`.
  final String tripStatus;
  final DateTime? startedAt, completedAt;

  /// `present`, `absent`, or null when the bus has not marked the child.
  final String? mark;
  final DateTime? markedAt;

  /// 0664 — today's bus or crew is not the usual one.
  final bool vehicleChanged, driverChanged, attendantChanged;
  final String usualVehicle, usualDriverName, changeReason;

  bool get isPickup => kind == 'pickup';
  bool get isSwapped => vehicleChanged || driverChanged || attendantChanged;
}

/* ========================================================================== */
/* Notices and messages                                                       */
/* ========================================================================== */

/// A file a notice carries.
///
/// `communications.attachments` holds PATHS inside the private
/// `communication-attachments` bucket and never URLs — see `attachments.ts`
/// for the argument, which is that a stored signed URL is a link that rots and
/// the circular somebody digs up two terms later is exactly the one whose link
/// has died. [Portal.noticeAttachmentLink] mints a fresh one when the family
/// asks to open it.
class NoticeAttachment {
  const NoticeAttachment({
    required this.path,
    required this.name,
    this.size = 0,
    this.type = '',
  });

  /// The object's key inside the bucket. Never shown to anybody — it carries
  /// the school's uuid and a generated file name.
  final String path;

  /// What the office called the file when they attached it.
  final String name;

  /// Bytes, and the declared mime — both stored on the column (0150's
  /// `[{path,name,size,type}]`) and both read because the card's second line
  /// is the only thing that tells a family on a phone bill whether this is a
  /// 90 KB circular or a 7 MB scan before they tap it. The fixture's card has
  /// printed "PDF · 212 KB" since the day it was written; a live notice had no
  /// way to say the same thing.
  final double size;
  final String type;

  /// "PDF · 212 KB" — the fixture's own caption, from the real columns.
  /// Empty when the office's upload recorded neither, which is a card with one
  /// line rather than a card asserting "0 B".
  String get note {
    final bits = <String>[];
    final kind = _kindLabel();
    if (kind.isNotEmpty) bits.add(kind);
    if (size >= 1) bits.add(_sizeLabel());
    return bits.join(' · ');
  }

  String _kindLabel() {
    final dot = name.lastIndexOf('.');
    if (dot > 0 && dot < name.length - 1) {
      return name.substring(dot + 1).toUpperCase();
    }
    // No extension on the name, so the declared type is all there is.
    final slash = type.lastIndexOf('/');
    return slash < 0 ? '' : type.substring(slash + 1).toUpperCase();
  }

  String _sizeLabel() {
    if (size < 1024) return '${size.round()} B';
    if (size < 1024 * 1024) return '${(size / 1024).round()} KB';
    return '${(size / (1024 * 1024)).toStringAsFixed(1)} MB';
  }
}

/// What sits under a notice, the way it sits under a feed post (0651).
class NoticeEngagement {
  const NoticeEngagement({this.views = 0, this.likes = 0, this.liked = false});

  /// People who have opened it — one `communication_reads` row each.
  final int views;
  final int likes;

  /// Whether THIS login has liked it.
  final bool liked;

  NoticeEngagement copyWith({int? views, int? likes, bool? liked}) => NoticeEngagement(
        views: views ?? this.views,
        likes: likes ?? this.likes,
        liked: liked ?? this.liked,
      );
}

class PortalNotice {
  PortalNotice({
    required this.id,
    required this.title,
    required this.body,
    required this.audience,
    required this.sentAt,
    required this.read,
    this.tag,
    this.attachments = const [],
  });

  final String id, title, body, audience;

  /// What the office pinned to it, usually a circular as a PDF. Empty on
  /// nearly every row, because the composer's paperclip is newer than most of
  /// the boards it can post to.
  final List<NoticeAttachment> attachments;

  /// What the office filed it under — "Holiday", "PTM", "Fee reminder". Null
  /// where nobody tagged it, which until the composer put the chips in front
  /// of the sender was every row in every tenant.
  final String? tag;

  final DateTime? sentAt;
  bool read;

  /// The word the board groups and filters this notice by.
  ///
  /// The tag where there is one, and the audience as the fallback. It used to
  /// be the audience ALWAYS, and that made the filter chips useless: nearly
  /// every notice is addressed to the whole school, so "Whole school" was a
  /// lens holding the entire board and the lenses for Holiday, Exam and Event
  /// — which the pane has offered since it was a fixture — could never match
  /// anything at all.
  String get category =>
      (tag != null && tag!.trim().isNotEmpty) ? tag!.trim() : audienceLabel;

  /// "Whole school" / "Parents" / "Class V · A" — what the school aimed it at,
  /// in the words a family would use.
  String get audienceLabel => switch (audience) {
        'all' => 'Whole school',
        'parents' => 'Parents',
        'students' => 'Students',
        'class' => 'Your child’s class',
        _ => audience.isEmpty ? 'Whole school' : audience,
      };
}

/// The purposes whose wording is a SECRET, named rather than pattern-matched.
///
/// ── Why a message log must not print these ────────────────────────────────
/// `sendParentCredentials` builds its send target without `secret: true`, so
/// `send.ts` records `preview: redact(body)` — and `redact` masks only
/// `\b[A-Z0-9]{8,}\b`, while `generatePassword()` makes four lowercase letters
/// and four digits ('mkqr4783'), which that pattern cannot match. The whole
/// sentence therefore survives into the log:
///
///     "Dear Parent, your school portal login for DEMO is 9840022317 and
///      password is mkqr4783"
///
/// This reader used to hand that straight to the Messages screen, which
/// printed it and offered "Copy the message" into the clipboard — a working
/// credential, legible for ever, to anyone holding an unlocked phone. The web
/// refuses the same row (`body: isCredential ? null : preview`) and prints
/// "The school does not keep a copy of this message's wording." instead; this
/// is the same list, in the same order, from `message-history.ts`.
///
/// The ROW stays. "Your portal password was reset on the 14th" is a thing a
/// family should see, and it is the row that matters most if they did not do
/// it. It is the body that goes.
///
/// ── Nine, not five ───────────────────────────────────────────────────────
/// This set held the five PORTAL purposes and stopped there, which left four
/// of the web's nine out — and every one of the four can land in a family's
/// own message window:
///
///  * `staff.login` and `staff.password_reset` come off the credential desk.
///    They are not a staff-only concern here because `my_message_history`
///    matches `recipient_profile_id` BEFORE it looks at any address, so when
///    one person is both a teacher and a parent her own password SMS appears
///    inside this very list — and was printed in full, with "Copy the
///    message" under it.
///  * `auth.password_reset_code` and `auth.sign_in_code` are the one-time
///    codes. Their call sites do pass `secret: true`, but the flag has no
///    spelling in the QUEUE — `OutboxMessage` carries no such field and the
///    drain sets none — so a queued code keeps its preview however carefully
///    the sender asked.
///
/// The list is `SECRET_PURPOSES` from `src/lib/messaging/secret-purposes.ts`,
/// in the same order, which the web split out of two hand-kept copies for
/// exactly this reason: "a purpose added to the sender and not to the reader
/// is a password back on a family's screen". The same sentence applies across
/// the two languages, and this is the copy it applies to.
const credentialPurposes = <String>{
  /* Portal credentials, per surface. */
  'parent.login',
  'parent.password_reset',
  'student.login',
  'admission.login',
  'admission.credentials',
  /* Staff credentials, from the credential desk. */
  'staff.login',
  'staff.password_reset',
  /* The one-time codes. */
  'auth.password_reset_code',
  'auth.sign_in_code',
};

class PortalDelivery {
  const PortalDelivery({
    required this.id,
    required this.channel,
    required this.status,
    required this.preview,
    required this.recipient,
    required this.error,
    required this.about,
    required this.sentAt,
    required this.campaignTitle,
    required this.purposeKey,
    this.campaignTag,
    this.campaignSender,
  });

  final String id, channel, status, preview, recipient, about;

  /// The alert catalogue's own key for the event — `alert.fee.due_reminder`.
  /// Not a sentence to show anybody; the screen turns it into one.
  final String purposeKey;

  /// Why it did not land, in words written for the family rather than for the
  /// office — see [_familyReason], which is where the gateway's own sentence
  /// is translated. Null when the attempt carried no error at all.
  final String? error;
  final String? campaignTitle;

  /// What the office filed the campaign under — "Fee reminder", "PTM". Null for
  /// an automatic alert, which nobody filed, and null for every campaign sent
  /// before the composer put the tag chips in front of the sender. Added by
  /// 0589 so the family's own history can be narrowed the way the staff
  /// mailbox is.
  final String? campaignTag;

  /// The colleague who composed the campaign. Null for an automatic alert,
  /// which nobody wrote — see `PortalMessage.from`, which turns that into a
  /// sentence rather than leaving a gap where a sender should be. Added by
  /// 0590.
  final String? campaignSender;
  final DateTime? sentAt;

  /// Whether this row is a login or a password, and therefore has no body to
  /// show. [preview] is already empty for these; the flag is here so a screen
  /// can say WHY it is empty rather than leaving a gap where a message should
  /// be. See [credentialPurposes].
  bool get isCredential => credentialPurposes.contains(purposeKey);

  /// Whether the school's attempt to reach this family did not land. The
  /// school is told too — this is not news the app invents.
  bool get troubled =>
      status == 'failed' || status == 'bounced' || status == 'undelivered';

  String get channelLabel => switch (channel) {
        'sms' => 'SMS',
        'email' => 'Email',
        'whatsapp' => 'WhatsApp',
        'push' => 'App alert',
        'notice' => 'Notice',
        _ => channel,
      };
}

/* ========================================================================== */
/* Library                                                                    */
/* ========================================================================== */

class LibraryLoan {
  const LibraryLoan({
    required this.title,
    required this.code,
    required this.dueOn,
    required this.overdue,
    required this.overdueDays,
    required this.fine,
    required this.renewals,
  });
  final String title, code;
  final DateTime? dueOn;
  final bool overdue;
  final int overdueDays, renewals;
  final double fine;

  Tone get tone => overdue ? Tone.destructive : Tone.success;
  String get dueLabel => overdue
      ? '$overdueDays day${overdueDays == 1 ? '' : 's'} overdue'
      : 'Due ${dayMon(dueOn)}';
}

class LibraryBoard {
  const LibraryBoard({
    this.memberOf,
    this.maxBooks = 0,
    this.loanDays = 0,
    this.current = const [],
    this.fineDue = 0,
    this.denied = false,
  });

  /// The membership type's name, or null when this child is not a member —
  /// which is a real answer and not an empty shelf.
  final String? memberOf;
  final int maxBooks, loanDays;
  final List<LibraryLoan> current;
  final double fineDue;

  /// The school has switched the library off for families.
  final bool denied;

  static const empty = LibraryBoard();
  int get overdue => current.where((l) => l.overdue).length;
}

/* ========================================================================== */
/* Calendar                                                                   */
/* ========================================================================== */

/// `holidays.holiday_type` → the word the school's own form puts on it.
///
/// The eleven values of `EVENT_TYPES` in `src/features/calendar/constants.ts`,
/// with the labels that file gives them. The phone printed the raw column
/// instead, so an exam window was badged "exam" and an optional holiday
/// "optional" in lowercase database spelling — the type badge being the only
/// thing that distinguishes two events on the same day, and reading as
/// unfinished besides.
const _eventTypeLabels = <String, String>{
  'holiday': 'Holiday',
  'vacation': 'Vacation',
  'optional': 'Optional holiday',
  'exam': 'Examination',
  'academic': 'Academic event',
  'sports': 'Sports',
  'cultural': 'Cultural',
  'meeting': 'Meeting',
  'activity': 'Activity',
  'event': 'School event',
  'other': 'Miscellaneous',
};

class CalendarEntry {
  const CalendarEntry({
    required this.id,
    required this.name,
    required this.from,
    required this.to,
    required this.type,
    required this.description,
    required this.closesSchool,
    required this.schoolWide,
  });

  final String id, name, description;
  final DateTime from, to;

  /// The stored word — 'holiday', 'optional', 'exam'. Kept raw because [tone]
  /// matches on it and because an unrecognised value is still the school's own
  /// spelling; [kind] is what a person reads.
  final String type;

  /// The type as the office named it — "Optional holiday", "Examination".
  ///
  /// `eventTypeLabel(row.holidayType)` on the web. Empty when the row carries
  /// no type at all, which leaves the caller's own fallback ("Event") in
  /// charge rather than printing a blank badge. A word this build has not met
  /// is tidied rather than replaced: a future migration's new type should show
  /// as itself and not as "Event".
  String get kind {
    if (type.isEmpty) return '';
    final known = _eventTypeLabels[type.toLowerCase()];
    if (known != null) return known;
    final tidy = type.replaceAll('_', ' ');
    return tidy[0].toUpperCase() + tidy.substring(1);
  }

  /// The TYPE is a label; only `closes_school` stops the register. See
  /// `school-calendar-closes-school` — an "Event" may close the school and a
  /// "Holiday" may not.
  final bool closesSchool, schoolWide;

  /// On the STORED word, not on [kind]: these arms are the database's
  /// vocabulary ('exam', 'ptm'), and matching them against a label would paint
  /// every examination week info-blue the day the label changed.
  Tone get tone => closesSchool
      ? Tone.destructive
      : switch (type.toLowerCase()) {
          'exam' || 'exams' => Tone.warning,
          'meeting' || 'ptm' => Tone.success,
          _ => Tone.info,
        };

  bool covers(DateTime day) {
    final d = DateTime(day.year, day.month, day.day);
    return !d.isBefore(DateTime(from.year, from.month, from.day)) &&
        !d.isAfter(DateTime(to.year, to.month, to.day));
  }

  String get span => from == to
      ? dayMon(from)
      : '${dayMon(from)} – ${dayMon(to)}';
}

/* ========================================================================== */
/* Documents                                                                  */
/* ========================================================================== */

class PortalDocument {
  const PortalDocument({
    required this.id,
    required this.name,
    required this.status,
    required this.fileUrl,
    required this.note,
    required this.issuedOn,
    required this.expiresOn,
  });

  final String id, name, status, note;
  final String? fileUrl;
  final DateTime? issuedOn, expiresOn;

  bool get onFile => fileUrl != null && fileUrl!.isNotEmpty;
}


/// What the office will take from a family, and how big.
///
/// The bucket itself stops at 30 MB (`storage.buckets.file_size_limit`), but
/// the PRODUCT stops at 10 — `MAX_BYTES` in `parent-document-actions.ts`, with
/// the web's own advice beside it: photograph one page at a time. The phone
/// uses the product's number so a file the browser refuses is not quietly
/// accepted here.
///
/// The mime list is the bucket's `allowed_mime_types`. It matters because an
/// upload with no declared content type is sent as `application/octet-stream`,
/// which is not on it — so the upload fails naming a type the family never
/// chose.
const studentDocsMaxBytes = 10 * 1024 * 1024;

const _docMimes = <String, String>{
  'pdf': 'application/pdf',
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'webp': 'image/webp',
  'heic': 'image/heic',
  'doc': 'application/msword',
  'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'xls': 'application/vnd.ms-excel',
  'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/// The extensions the file picker should offer — kept beside the map so the
/// two cannot drift apart and offer a type the bucket then refuses.
const studentDocExtensions = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'heic', 'doc', 'docx', 'xls', 'xlsx'];

/// The mime for a file name, or null when the bucket would not accept it.
String? studentDocMime(String fileName) {
  final dot = fileName.lastIndexOf('.');
  if (dot < 0 || dot == fileName.length - 1) return null;
  return _docMimes[fileName.substring(dot + 1).toLowerCase()];
}

/* ========================================================================== */
/* Forms                                                                      */
/* ========================================================================== */

class PortalFormQuestion {
  const PortalFormQuestion({
    required this.id,
    required this.kind,
    required this.label,
    required this.help,
    required this.required_,
    required this.options,
    this.position = 0,
    this.showWhenQuestionId,
    this.showWhenValues = const [],
    this.settings = const {},
  });
  final String id, kind, label, help;
  final bool required_;
  final List<String> options;

  /// Dense and 1-based, rewritten wholesale by the builder on every save.
  ///
  /// Needed, not decorative: conditional display is resolved in POSITION
  /// ORDER, and a question whose controller sits above it is the only shape
  /// the cascade can be read in one pass.
  final int position;

  /// "Show this only when that question was answered with one of these."
  ///
  /// Both columns were missing from this class and from the select that fills
  /// it, so every question was drawn unconditionally and — worse — every
  /// required one was demanded. On the repo's own worked example ("Does your
  /// child travel by school bus?" → "Which stop?" required → "Who collects
  /// them?") a family that answered No was shown both follow-ups and the Send
  /// button stayed dead, with a message naming no way out. The form was
  /// unsendable from the phone.
  final String? showWhenQuestionId;
  final List<String> showWhenValues;

  /// The per-kind knobs: `{"min":0,"max":100}`, `{"scale":5}`,
  /// `{"maxFiles":3}`. Read as a document because that is how 0308 stores it,
  /// rather than as eleven mostly-null fields.
  final Map<String, dynamic> settings;

  /// `section` is a titled break, not a question. Almost every count excludes
  /// it, and so does the required-answer check — the web's `isAnswerable`.
  bool get answerable => kind != 'section';
}

class PortalForm {
  PortalForm({
    required this.id,
    required this.title,
    required this.description,
    required this.opensOn,
    required this.closesOn,
    required this.allowEdit,
    required this.questions,
    required this.responseId,
    required this.submittedAt,
    required this.answers,
    this.status = 'published',
  });

  final String id, title, description;

  /// `published` or `closed` — the two states a family's policy admits
  /// (0308's `parent_forms` family SELECT). Read because the list carries
  /// closed forms now: see [closed]. Defaulted rather than required so a
  /// caller that cannot say falls OPEN, which is the dates' own answer.
  final String status;
  final DateTime? opensOn, closesOn, submittedAt;
  final bool allowEdit;
  final List<PortalFormQuestion> questions;

  /// The response row, when this family has one. Null means nothing has been
  /// started — the answer sheet is created on first save.
  final String? responseId;

  /// question_id → what was answered, for redrawing a saved form.
  final Map<String, String> answers;

  bool get submitted => submittedAt != null;

  /// Both windows are judged on the SCHOOL's day — see [schoolToday]. The
  /// authority is `parent_form_is_open()`, which is `(now() at time zone
  /// 'Asia/Kolkata')::date`, and the web's list mirrors it; the handset's own
  /// midnight would disagree with both for any family outside IST.
  bool get pending {
    final o = opensOn;
    if (o == null) return false;
    return DateTime(o.year, o.month, o.day).isAfter(schoolToday());
  }

  /// Shut — because its last date has passed, OR because the school closed it.
  ///
  /// [status] is the second half, and it used to be unreachable: the list read
  /// `status = 'published'` and dropped a closed form on the floor, so a family
  /// lost the record of the consent they had given the moment the office closed
  /// the form. The browser still shows it, with "No longer open" and the date
  /// they answered, and 0308's family SELECT policy admits `status in
  /// ('published','closed')` for exactly that reason.
  bool get closed {
    if (status.isNotEmpty && status != 'published') return true;
    final c = closesOn;
    if (c == null) return false;
    return DateTime(c.year, c.month, c.day).isBefore(schoolToday());
  }

  /// Whether the family may still write. A submitted form reopens only if the
  /// school said it may be edited, which is `allow_edit` and not a guess.
  bool get answerable => !pending && !closed && (!submitted || allowEdit);

  String? get opensLabel => opensOn == null ? null : dayMon(opensOn);
  String? get closesLabel => closesOn == null ? null : dayMon(closesOn);

  /// The questions on screen, given what has been answered so far.
  ///
  /// A port of the web's `visibleQuestionIds`, line for line, because the rule
  /// only holds if both surfaces compute it the same way:
  ///
  ///  * Resolved in POSITION ORDER, and a question whose controller is itself
  ///    hidden is hidden. "Does your child travel by school bus?" → "Which
  ///    stop?" → "Who collects them?": answer No to the first and the third
  ///    must go too, even though its own condition says nothing about the bus.
  ///  * An unresolvable controller — deleted, or sitting below this question —
  ///    fails OPEN. A question that should not have been asked is something a
  ///    parent can ignore; one hidden for ever is a form that can never be
  ///    sent, and nothing on the screen says why.
  ///  * A condition with no values chosen is "not configured yet", not "match
  ///    nothing".
  ///
  /// The app holds one string per answer rather than the web's five-field
  /// `AnswerValue`, and a condition is written against the words the parent
  /// saw, so the string IS the comparable value.
  Set<String> visibleQuestionIds(Map<String, String> answers) {
    final ordered = [...questions]
      ..sort((a, b) => a.position.compareTo(b.position));
    final byId = {for (final q in ordered) q.id: q};
    final visible = <String>{};
    final settled = <String>{};

    for (final q in ordered) {
      settled.add(q.id);
      final controller = q.showWhenQuestionId;
      final wanted = q.showWhenValues;
      if (controller == null || controller.isEmpty || wanted.isEmpty) {
        visible.add(q.id);
        continue;
      }
      if (!settled.contains(controller) || !byId.containsKey(controller)) {
        visible.add(q.id);
        continue;
      }
      if (!visible.contains(controller)) continue;
      final given = (answers[controller] ?? '').trim();
      if (given.isNotEmpty && wanted.contains(given)) visible.add(q.id);
    }
    return visible;
  }

  /// The questions still owed an answer before this can be sent.
  ///
  /// A HIDDEN question is never required — that is the whole point of the
  /// column, and both the Send button and the submit preflight used to demand
  /// every `is_required` question whether it was on screen or not.
  List<PortalFormQuestion> missingRequired(Map<String, String> answers) {
    final visible = visibleQuestionIds(answers);
    return [
      for (final q in questions)
        if (q.answerable &&
            q.required_ &&
            visible.contains(q.id) &&
            (answers[q.id] ?? '').trim().isEmpty)
          q,
    ];
  }
}

/* ========================================================================== */
/* The reads and the writes                                                   */
/* ========================================================================== */

class Portal {
  Portal._();

  static SupabaseClient? get _c => AppState.I.client;
  static bool get _live => AppState.I.session != null && !AppState.I.isShowroom;

  /// Reads that are running right now, by what they are asking.
  ///
  /// The home screen, `loadChildRecord` and the screen a parent taps into
  /// next all ask for the same fees and the same calendar within a second of
  /// each other. A second caller asking the same question while the first is
  /// still on the wire now waits on that answer instead of sending its own.
  /// Nothing is kept once the read lands: this saves duplicate requests
  /// without ever serving a stale answer.
  static final _inFlight = <String, Future<Object?>>{};

  static Future<T> _shared<T>(String what, Future<T> Function() read) {
    final app = AppState.I;
    final key = '$what|${app.session?.user.id}|${app.liveSchoolId}'
        '|${app.activeYearId}';
    final running = _inFlight[key];
    if (running != null) return running as Future<T>;
    final run = read();
    _inFlight[key] = run;
    run.whenComplete(() {
      if (identical(_inFlight[key], run)) _inFlight.remove(key);
    }).ignore();
    return run;
  }

  /* ------------------------------- results ------------------------------ */

  /// Every published exam for one child, each with its own summary.
  ///
  /// Two waves rather than one: `my_child_results` answers the marks for all
  /// exams at once, and `my_child_result_summary` is per exam because the
  /// percentage, grade, pass decision and rank are resolved against that exam's
  /// own result rules. Doing the arithmetic here instead would put four
  /// school-configurable rules into Dart and let all four drift.
  static Future<Loaded<ResultsBoard>> results(String? studentId) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    try {
      final rows = await c.rpc('my_child_results',
          params: {'p_student_id': studentId}) as List<dynamic>;

      final byExam = <String, ExamResult>{};
      for (final r in rows) {
        final m = (r as Map).cast<String, dynamic>();
        final id = _str(m['exam_id']);
        if (id.isEmpty) continue;
        final e = byExam[id] ??= ExamResult(
          examId: id,
          examName: _str(m['exam_name']),
          startsOn: _date(m['starts_on']),
          publishedOn: _date(m['published_on']),
          subjects: [],
        );
        e.subjects.add(SubjectMark(
          subject: _str(m['subject_label']),
          max: _num(m['max_marks']),
          scored: _num(m['marks_obtained']),
          absent: m['is_absent'] == true,
          // 0352's second leg returns a grade and no mark for the subjects
          // that are graded rather than marked. This used not to be read at
          // all; see [SubjectMark.grade].
          grade: _strOrNull(m['grade']),
        ));
      }

      final exams = byExam.values.toList()
        ..sort((a, b) => (b.startsOn ?? DateTime(1970))
            .compareTo(a.startsOn ?? DateTime(1970)));

      // The remarks depend only on the child, so they are asked for alongside
      // the summaries rather than after them. Caught inside the future: it may
      // fail before anything is listening to it, and an error with no
      // listener would be reported as a crash.
      final remarksRead = Future<List<dynamic>?>(() async {
        try {
          return await c.rpc('my_child_remarks',
              params: {'p_student_id': studentId}) as List<dynamic>;
        } catch (e3) {
          debugPrint('[portal] remarks failed: $e3');
          return null;
        }
      });

      // The summaries, concurrently — one round trip's worth of waiting
      // instead of one per exam.
      await Future.wait(exams.map((e) async {
        try {
          final s = await c.rpc('my_child_result_summary', params: {
            'p_student_id': studentId,
            'p_exam_id': e.examId,
          }) as List<dynamic>;
          if (s.isEmpty) return;
          final m = (s.first as Map).cast<String, dynamic>();
          e.percent = _num(m['percent']);
          e.total = _num(m['total']);
          e.outOf = _num(m['out_of']);
          e.grade = _strOrNull(m['grade']);
          e.status = _strOrNull(m['result_status']);
          e.rank = m['rank'] == null ? null : _int(m['rank']);
          e.rankOf = m['rank_of'] == null ? null : _int(m['rank_of']);
        } catch (e2) {
          debugPrint('[portal] summary failed: $e2');
        }
      }));

      final remarks = <String, String>{};
      try {
        final rs = await remarksRead ?? const <dynamic>[];
        /*
         * The CLASS TEACHER's words win, not whichever type happened to carry
         * the highest version number.
         *
         * `exam_remarks` holds one row per (exam, child, TYPE) — class
         * teacher, principal, and whatever else the card is built from — and
         * `my_child_remarks` orders only by `version desc` with no tiebreak on
         * the type. Keyed by `exam_id` alone, the surviving text was therefore
         * arbitrary: a principal's signature line re-saved once outranked the
         * class teacher's paragraph, and this map's own documentation (and
         * mobile/README.md, which promises "the class teacher's remark") said
         * it was the teacher's.
         *
         * The web keys by `${exam_id}:${remark_type}` and draws one titled
         * block per type; this app has one slot per exam, so it picks the type
         * that slot is named after and keeps the rest only as a fallback — a
         * school that files its remarks under one other name still gets its
         * sentence through rather than an empty block.
         */
        final otherTypes = <String, String>{};
        for (final r in rs) {
          final m = (r as Map).cast<String, dynamic>();
          final id = _str(m['exam_id']);
          final text = _str(m['text']).trim();
          if (id.isEmpty || text.isEmpty) continue;
          // Ordered newest version first by the function, so the first one of
          // a kind wins and later versions do not overwrite it.
          if (_str(m['remark_type']).trim().toLowerCase() == 'class_teacher') {
            remarks.putIfAbsent(id, () => text);
          } else {
            otherTypes.putIfAbsent(id, () => text);
          }
        }
        for (final e in otherTypes.entries) {
          remarks.putIfAbsent(e.key, () => e.value);
        }
      } catch (e3) {
        debugPrint('[portal] remarks failed: $e3');
      }

      return Loaded.of(ResultsBoard(exams: exams, remarks: remarks));
    } catch (e) {
      debugPrint('[portal] results failed: $e');
      return Loaded.fail(e);
    }
  }

  /* ----------------------------- attendance ----------------------------- */

  /// One month's register for one child, plus the year's running figure.
  ///
  /// The month is an argument because the screen moves through months. The
  /// fixture filtered a hard-coded October in Dart, which is why the calendar
  /// was still showing October in November.
  static Future<Loaded<AttendanceBoard>> attendance(
    String? studentId, {
    required int year,
    required int month,
  }) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    try {
      final first = DateTime(year, month, 1);
      final last = DateTime(year, month + 1, 0);

      final monthRead = c
          .from('attendance')
          // `day_value`: 0.5 on a half-day status (0630). Null is a whole day.
          .select('date, status, day_value, remark')
          .eq('student_id', studentId)
          .gte('date', isoDay(first))
          .lte('date', isoDay(last))
          .order('date');

      // The year's figure comes from every row this family may see, which is
      // what "92% this term" means. Asked separately because the month read is
      // bounded and this one is not — but at the same time, not after it.
      final allRead = c
          .from('attendance')
          .select('status, day_value')
          .eq('student_id', studentId);

      final both = await Future.wait<dynamic>([monthRead, allRead],
          eagerError: true);
      final rows = both[0] as List<dynamic>;
      final all = both[1] as List<dynamic>;

      final marks = <int, String>{};
      final notes = <int, String>{};
      var present = 0, absent = 0, late = 0, leave = 0, holidays = 0;
      DateTime? lastMarked;

      for (final r in rows) {
        final m = (r as Map).cast<String, dynamic>();
        final d = _date(m['date']);
        if (d == null) continue;
        var letter = _letter(_str(m['status']));
        // Nothing is painted for a word this app cannot read. An unrecognised
        // status used to come back as 'P', so a row the phone did not
        // understand was shown to the family as a day their child was present.
        if (letter.isEmpty) continue;
        // A present day the school recorded as half (0630) is painted with the
        // half-day letter the calendar already knows. A late half day stays
        // 'T' — arriving late is the thing a family is told about — and is
        // still credited half in the year's figure below.
        if (letter == 'P' && _dayCredit(letter, m['day_value']) < 1) letter = 'F';
        marks[d.day] = letter;
        final note = _str(m['remark']).trim();
        if (note.isNotEmpty) notes[d.day] = note;
        switch (letter) {
          case 'P':
            present++;
          case 'A':
            absent++;
          case 'T':
            late++;
            present++;
          case 'L':
            leave++;
          case 'F':
            present++;
          case 'H':
            holidays++;
        }
        if (lastMarked == null || d.isAfter(lastMarked)) lastMarked = d;
      }

      var totalPresent = 0.0;
      var totalMarked = 0;
      for (final r in all) {
        final row = (r as Map).cast<String, dynamic>();
        final letter = _letter(_str(row['status']));
        // A word nobody recognises is not a day the child attended and not a
        // day they missed either, so it goes in neither half of the fraction.
        // `_letter` used to answer 'P' for anything it did not know, which
        // credited the child for a row the app could not read.
        if (letter.isEmpty || letter == 'H') continue;
        totalMarked++;
        // How much of the day, not just whether (0630).
        totalPresent += _dayCredit(letter, row['day_value']);
      }

      return Loaded.of(AttendanceBoard(
        month: month,
        year: year,
        marks: marks,
        notes: notes,
        present: present,
        absent: absent,
        late: late,
        leave: leave,
        holidays: holidays,
        lastMarked: lastMarked,
        totalPresent: totalPresent,
        totalMarked: totalMarked,
      ));
    } catch (e) {
      debugPrint('[portal] attendance failed: $e');
      return Loaded.fail(e);
    }
  }

  /// How much of a present day one row is worth — the phone's copy of the
  /// web's `attendanceCredit` and the database's `attendance_credit()` (0630).
  ///
  /// Present and late are worth their `day_value`, null meaning a whole day;
  /// a legacy half-day word ('F') is a half; everything else is nothing. One
  /// rule in three languages, so the phone's percentage cannot drift from the
  /// browser's for the same child.
  static double _dayCredit(String letter, Object? dayValue) {
    if (letter == 'F') return dayValue == null ? 0.5 : _num(dayValue, 0.5);
    if (letter != 'P' && letter != 'T') return 0;
    return dayValue == null ? 1 : _num(dayValue, 1);
  }

  /// The stored word → the calendar's letter.
  ///
  /// ── The five words first, by name ─────────────────────────────────────────
  /// `attendance.status` is CHECKed to ('present','absent','late','leave',
  /// 'holiday') — 0008 — and two of those five begin with the same letter.
  /// This function matched on the first letter only, and tested 'l' BEFORE
  /// 't', so `late` returned the LEAVE letter and the 'T' branch was dead for
  /// the whole real vocabulary. Every late morning was then reported to the
  /// family as leave the class teacher had approved, counted in the month's
  /// "Excused" tile, left out of "Present", and — worst — put in the
  /// denominator of the term percentage without being credited in the
  /// numerator. A child with 100 present, 10 late and 5 absent read 95.7% in
  /// the browser (`attended = present + late`, /parent/attendance) and 87.0%
  /// on the phone.
  ///
  /// ── Why the initial test is still here ───────────────────────────────────
  /// Schools spell these differently in older data ('P' / 'Present' /
  /// 'tardy'), and a list of exact spellings is a list a new tenant falls
  /// straight through. So the five CHECKed words are named, and the initial is
  /// the fallback — with 't' ahead of 'l' there too, for the same reason.
  ///
  /// An unknown word answers '' and NOT 'P'. Reporting a word nobody
  /// recognised as "present" is the one wrong answer that cannot be noticed by
  /// the person reading it.
  static String _letter(String status) {
    final s = status.trim().toLowerCase();
    if (s.isEmpty) return '';
    switch (s) {
      case 'present':
        return 'P';
      case 'absent':
        return 'A';
      case 'late':
        return 'T';
      case 'leave':
        return 'L';
      case 'holiday':
        return 'H';
      case 'half_day' || 'half-day' || 'halfday':
        return 'F';
    }
    if (s.startsWith('p')) return 'P';
    if (s.startsWith('a')) return 'A';
    if (s.startsWith('t')) return 'T';
    if (s.startsWith('l')) return 'L';
    if (s.startsWith('h')) return s.startsWith('ha') ? 'F' : 'H';
    if (s.startsWith('f')) return 'F';
    return '';
  }

  /* ------------------------------ transport ----------------------------- */

  static Future<Loaded<List<TransportRide>>> transport(String? studentId) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    try {
      final rows = await c.rpc('my_child_transport',
          params: {'p_student_id': studentId}) as List<dynamic>;
      final rides = [
        for (final r in rows)
          TransportRide(
            route: _str((r as Map)['route_name']),
            vehicle: _str(r['vehicle_no']),
            stop: _str(r['stop_name']),
            landmark: _str(r['landmark']),
            pickup: clockTime(r['pickup_time']),
            drop: clockTime(r['drop_time']),
            direction: _str(r['direction']),
            startsOn: _date(r['starts_on']),
            endsOn: _date(r['ends_on']),
          ),
      ];
      return Loaded.of(rides.where((r) => !r.isOver).toList());
    } catch (e) {
      debugPrint('[portal] transport failed: $e');
      return Loaded.fail(e);
    }
  }

  /// Today's pick-up and drop, with the crew's numbers. A school that has not
  /// applied 0663 answers with an error; the caller then simply leaves the
  /// section out.
  static Future<Loaded<List<TransportToday>>> transportToday(
      String? studentId) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    DateTime? ts(Object? v) {
      final s = _str(v);
      return s.isEmpty ? null : DateTime.tryParse(s)?.toLocal();
    }

    try {
      final rows = await c.rpc('my_child_transport_today',
          params: {'p_student_id': studentId}) as List<dynamic>;
      return Loaded.of([
        for (final r in rows)
          TransportToday(
            kind: _str((r as Map)['kind']),
            route: _str(r['route_name']),
            vehicle: _str(r['vehicle_no']),
            stop: _str(r['stop_name']),
            landmark: _str(r['landmark']),
            stopTime: clockTime(r['stop_time']),
            driverName: _str(r['driver_name']),
            driverPhone: _str(r['driver_phone']),
            attendantName: _str(r['attendant_name']),
            attendantPhone: _str(r['attendant_phone']),
            managerName: _str(r['manager_name']),
            managerPhone: _str(r['manager_phone']),
            tripStatus: _str(r['trip_status']),
            startedAt: ts(r['started_at']),
            completedAt: ts(r['completed_at']),
            mark: _str(r['mark']).isEmpty ? null : _str(r['mark']),
            markedAt: ts(r['marked_at']),
            vehicleChanged: r['vehicle_changed'] == true,
            driverChanged: r['driver_changed'] == true,
            attendantChanged: r['attendant_changed'] == true,
            usualVehicle: _str(r['usual_vehicle_no']),
            usualDriverName: _str(r['usual_driver_name']),
            changeReason: _str(r['change_reason']),
          ),
      ]);
    } catch (e) {
      debugPrint('[portal] transport today failed: $e');
      return Loaded.fail(e);
    }
  }

  /* ------------------------------- notices ------------------------------ */

  /// The board, and which of them this login has already opened.
  ///
  /// A plain read on purpose — see the header. `notice_visible_to_me` is what
  /// decides whether a row may be read AT ALL, so the permission lives in
  /// exactly one place.
  ///
  /// ── Why there is a class filter here as well ─────────────────────────────
  /// Because the policy is a CEILING and not a scope, and this comment used to
  /// treat the two as the same thing. Since 0319 the policy's class arm is
  /// `s.id = any (iam.guardian_student_ids())` — ANY child of this guardian —
  /// which is the right answer to "may this login read this row" and the wrong
  /// one for a board. A family with a child in LKG and a child in Grade 5 was
  /// shown both classrooms' notices merged into one list on the phone, and one
  /// of them in the browser, so the two counts could never agree and "bring
  /// swimming kit on Thursday" sat under a header naming the other child.
  ///
  /// The web writes the rule down at `parent/notices/notice-scope.ts`: the
  /// ACTIVE child's class and only that class, because a class notice is read
  /// as being about the child on screen, and the sibling's board is one tap of
  /// the child chip away. `portal_notice_board` takes the class and the section
  /// as arguments for the same reason — and the phone cannot call it (it is
  /// `service_role` only, on purpose: it asks nothing about the viewer), so the
  /// narrowing is applied here to the rows the policy let through.
  ///
  /// The section is a FILTER and not a requirement, exactly as 0117's
  /// predicate has it: a class-wide notice (`section_id is null`) belongs to
  /// every section, and a child with a class but no section is a real state
  /// that must not silently empty the board.
  static Future<Loaded<List<PortalNotice>>> notices() async {
    final c = _c;
    if (c == null || !_live) return const Loaded();
    try {
      final rows = await c
          .from('communications')
          // `tag` since 0589's companion work: the board's own filter chips
          // used to be built from the AUDIENCE, which is three words a family
          // cannot usefully narrow by ("Whole school" on nearly every row).
          // The tag is what the office actually filed it under.
          // `attachments` because a notice can carry files and nothing on
          // either surface ever showed them. The composer's paperclip is not
          // gated on the channel (compose-wizard.tsx), so a school that posts
          // the Annual Day circular as a PDF on a notice has published it to
          // nobody: the board RPC the web reads does not return the column and
          // this select did not ask for it. The app's own notice screen has
          // carried an attachment card the whole time — reachable only from
          // the showroom fixtures, because no live row ever had one.
          // `class_id` and `section_id` because the narrowing below needs
          // them; the policy reads the same two columns to decide whether the
          // row may be seen at all.
          .select('id, title, body, audience, tag, sent_at, attachments, '
              'class_id, section_id')
          .eq('channel', 'notice')
          .order('sent_at', ascending: false)
          .limit(60) as List<dynamic>;

      // Whose board this is. The same choice the web makes
      // (`noticeBoardScopeForChild(session.activeChild)`) and the same one
      // `calendar()` makes above, asked once for the whole list.
      final childId = AppState.I.child.id;
      final ({String? classId, String? sectionId}) mine =
          childId == null || childId.isEmpty
              ? (classId: null, sectionId: null)
              : await _enrolmentOf(childId);

      // Whether a class-scoped notice is about the child on screen.
      //
      // Fails OPEN when the child's own class is unknown — a preview login, or
      // an enrolment with no class yet. Everything in `rows` has already
      // passed `notice_visible_to_me`, so the worst an open failure can show
      // is a sibling's notice, which is what this filter is tightening;
      // failing closed would empty the board of the one family whose record
      // could not be read, and nothing on the screen would say why.
      bool concernsMyChild(Map<String, dynamic> m) {
        if (_str(m['audience']) != 'class') return true;
        final mineClass = mine.classId;
        if (mineClass == null) return true;
        final noticeClass = _strOrNull(m['class_id']);
        if (noticeClass != null && noticeClass != mineClass) return false;
        final noticeSection = _strOrNull(m['section_id']);
        if (noticeSection == null) return true;
        return noticeSection == mine.sectionId;
      }

      final read = <String>{};
      try {
        final reads = await c
            .from('communication_reads')
            .select('communication_id') as List<dynamic>;
        for (final r in reads) {
          read.add(_str((r as Map)['communication_id']));
        }
      } catch (e2) {
        debugPrint('[portal] reads failed: $e2');
      }

      return Loaded.of([
        for (final r in rows)
          if (concernsMyChild((r as Map).cast<String, dynamic>()))
          PortalNotice(
            id: _str(r['id']),
            title: _str(r['title']),
            body: _str(r['body']),
            audience: _str(r['audience']),
            tag: _strOrNull(r['tag']),
            sentAt: DateTime.tryParse(_str(r['sent_at'])),
            read: read.contains(_str(r['id'])),
            attachments: _attachmentsOf(r['attachments']),
          ),
      ]);
    } catch (e) {
      debugPrint('[portal] notices failed: $e');
      return Loaded.fail(e);
    }
  }

  /// What the attachments column holds, loosely — a malformed row must not
  /// stop a board from rendering. The web's `readAttachments` is as forgiving,
  /// and for the same reason.
  static List<NoticeAttachment> _attachmentsOf(Object? value) {
    if (value is! List) return const [];
    final out = <NoticeAttachment>[];
    for (final entry in value) {
      if (entry is! Map) continue;
      final path = _str(entry['path']).trim();
      if (path.isEmpty) continue;
      out.add(NoticeAttachment(
        path: path,
        name: _strOrNull(entry['name']) ?? 'Attachment',
        size: _num(entry['size']),
        type: _str(entry['type']),
      ));
    }
    return out;
  }

  /// A link to one of a notice's files, valid for an hour.
  ///
  /// The bucket is private and the policy is the tenant's own folder
  /// (`communication_attachments_select`, 0150), which a family login passes
  /// for its own school — so this needs no definer and no elevation.
  static Future<String?> noticeAttachmentLink(String path) async {
    final c = _c;
    if (c == null || path.isEmpty) return null;
    if (path.startsWith('http')) return path;
    try {
      return await c.storage
          .from('communication-attachments')
          .createSignedUrl(path, 60 * 60);
    } catch (e) {
      debugPrint('[portal] notice attachment url failed: $e');
      return null;
    }
  }

  /// Mark one as read. Best effort — a board that will not record the read is
  /// still a board worth showing, so the failure is logged and not shown.
  static Future<void> markNoticeRead(String id) => markNoticesRead([id]);

  /// Record that these notices have been read.
  ///
  /// ── Why the first stamp is kept ──────────────────────────────────────────
  /// `ignoreDuplicates` makes this ON CONFLICT DO NOTHING, and `read_at` is
  /// left to the column's own `default now()`. It used to send an explicit
  /// `read_at` with no `ignoreDuplicates`, i.e. DO UPDATE — so re-opening a
  /// notice moved its receipt forward and the office's own "who read it, and
  /// when" report (0596 reads this very column) answered "when did they last
  /// look" instead of "when did they see it". The web says the same thing in
  /// one line: `{ onConflict: 'communication_id,profile_id', ignoreDuplicates:
  /// true }`.
  ///
  /// ── Why it takes a list ──────────────────────────────────────────────────
  /// Because the board has a "Mark all read" control, and that control emptied
  /// a Dart set and showed a SnackBar saying every notice was marked read
  /// without writing a single row. One upsert for the lot is also one round
  /// trip rather than fifty.
  static Future<void> markNoticesRead(Iterable<String> ids) async {
    final c = _c;
    final app = AppState.I;
    final school = app.liveSchoolId;
    final me = app.session?.user.id;
    if (c == null || !_live || school == null || me == null) return;
    final rows = [
      for (final id in ids.toSet())
        if (id.trim().isNotEmpty)
          {
            'communication_id': id,
            'profile_id': me,
            'school_id': school,
          },
    ];
    if (rows.isEmpty) return;
    try {
      await c.from('communication_reads').upsert(
            rows,
            onConflict: 'communication_id,profile_id',
            ignoreDuplicates: true,
          );
    } catch (e) {
      debugPrint('[portal] mark read failed: $e');
    }
  }

  /// Withdraw this login's read receipt for one notice.
  ///
  /// The inverse of [markNoticeRead], and the thing its absence made
  /// impossible: the notice detail's "Mark unread" could move this phone's own
  /// badge and nothing else, so it had to be labelled "Mark unread on this
  /// phone" while the school's own report went on saying the family had read
  /// the circular. A person putting a notice back on their list has decided
  /// they have NOT dealt with it, and the office's list should agree.
  ///
  /// A plain DELETE of this person's own row. `communication_reads` is keyed
  /// `(communication_id, profile_id)` and `profile_id` is pinned to the caller
  /// here as well as by the policy, so the worst a wrong id can do is delete a
  /// receipt the caller had themselves written.
  ///
  /// Best effort, exactly like the write: a badge is not worth an error
  /// dialogue, and the next open re-stamps the receipt anyway. Note that this
  /// does mean the FIRST-seen timestamp is gone — `markNoticesRead` keeps the
  /// original stamp through `ignoreDuplicates`, but it has nothing to keep
  /// once the row has been deleted, so a re-open dates the read from then.
  /// That is the honest consequence of the family saying they had not read it.
  static Future<void> markNoticeUnread(String id) async {
    final c = _c;
    final app = AppState.I;
    final me = app.session?.user.id;
    if (c == null || !_live || me == null || id.trim().isEmpty) return;
    try {
      await c
          .from('communication_reads')
          .delete()
          .eq('communication_id', id)
          .eq('profile_id', me);
    } catch (e) {
      debugPrint('[portal] mark unread failed: $e');
    }
  }

  /// Views, likes and whether this login liked each notice — `notice_engagement`
  /// (0651), the same numbers the web draws under a post. Notices the caller
  /// may not read are left out by the server. Empty on any failure: the counts
  /// decorate the board, they are not the board.
  static Future<Map<String, NoticeEngagement>> noticeEngagement(
      Iterable<String> ids) async {
    final c = _c;
    final list = ids.where((id) => id.trim().isNotEmpty).toSet().toList();
    if (c == null || !_live || list.isEmpty) return const {};
    try {
      final rows = await c.rpc('notice_engagement', params: {'p_ids': list});
      final out = <String, NoticeEngagement>{};
      for (final r in (rows as List)) {
        final m = Map<String, dynamic>.from(r as Map);
        out['${m['communication_id']}'] = NoticeEngagement(
          views: (m['view_count'] as num?)?.toInt() ?? 0,
          likes: (m['like_count'] as num?)?.toInt() ?? 0,
          liked: m['liked_by_me'] == true,
        );
      }
      return out;
    } catch (e) {
      debugPrint('[portal] notice engagement failed: $e');
      return const {};
    }
  }

  /// Like a notice or take the like back — `toggle_notice_like` (0651), which
  /// answers with where it now stands. Null on failure, so the caller can put
  /// its optimistic heart back.
  static Future<NoticeEngagement?> toggleNoticeLike(
      String id, NoticeEngagement before) async {
    final c = _c;
    if (c == null || !_live || id.trim().isEmpty) return null;
    try {
      final rows = await c.rpc('toggle_notice_like', params: {'p_id': id});
      final list = rows as List;
      if (list.isEmpty) return null;
      final m = Map<String, dynamic>.from(list.first as Map);
      return NoticeEngagement(
        views: before.views,
        likes: (m['like_count'] as num?)?.toInt() ?? before.likes,
        liked: m['liked'] == true,
      );
    } catch (e) {
      debugPrint('[portal] toggle like failed: $e');
      return null;
    }
  }

  /* ------------------------------ messages ------------------------------ */

  /// Everything the school SENT this family, and whether it landed.
  ///
  /// `my_message_history` (0568) is a definer because "is this message mine"
  /// is a question about address spellings — a phone number stored six ways —
  /// and resolving that in a policy would be a join per row. 0589 widened it
  /// with the campaign's filing tag, which is what the pane's tag chips read.
  /// The default window is the web's `LIMIT`, not a smaller one.
  ///
  /// It was 80 while `loadMessageHistory` reads 300, and the Messages pane
  /// counts its three tiles over whatever came back — so a family the school
  /// has messaged two hundred times was told "DIDN'T ARRIVE 4" on the phone
  /// and "Did not reach you 11" in the browser, for the same inbox on the same
  /// afternoon, with nothing on screen saying the phone was looking at the
  /// newest eighty. Same window, same figures. (The web also prints "Older
  /// messages than these are not kept on this page." when the window is full;
  /// that sentence belongs to the pane and is not here yet.)
  static Future<Loaded<List<PortalDelivery>>> messages({int limit = 300}) async {
    final c = _c;
    if (c == null || !_live) return const Loaded();
    try {
      final rows =
          await c.rpc('my_message_history', params: {'p_limit': limit}) as List<dynamic>;
      return Loaded.of([
        for (final r in rows)
          PortalDelivery(
            id: _str((r as Map)['id']),
            channel: _str(r['channel']),
            status: _str(r['status']),
            // A credential message's wording is not carried off this reader.
            // See [credentialPurposes]: the preview of a login SMS contains
            // the family's working password in cleartext, and this screen
            // printed it and offered to copy it to the clipboard.
            preview: credentialPurposes.contains(_str(r['purpose']))
                ? ''
                : _str(r['preview']),
            recipient: _str(r['recipient']),
            // Translated here, not printed raw: the screen shows this sentence
            // in a tinted card under the message. See [_familyReason].
            error: _familyReason(r['error']),
            about: _str(r['about']),
            purposeKey: _str(r['purpose']),
            campaignTitle: _strOrNull(r['campaign_title']),
            campaignTag: _strOrNull(r['campaign_tag']),
            campaignSender: _strOrNull(r['campaign_sender']),
            sentAt: DateTime.tryParse(_str(r['created_at'])),
          ),
      ]);
    } catch (e) {
      debugPrint('[portal] messages failed: $e');
      return Loaded.fail(e);
    }
  }

  /* ------------------------------- library ------------------------------ */

  static Future<Loaded<LibraryBoard>> library(String? studentId) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    try {
      final raw = await c
          .rpc('library_portal_summary', params: {'p_student_id': studentId});
      final m = (raw as Map?)?.cast<String, dynamic>() ?? const {};
      if (m['denied'] == true) {
        return Loaded.of(const LibraryBoard(denied: true));
      }
      final member = (m['member'] as Map?)?.cast<String, dynamic>();
      final current = (m['current'] as List?) ?? const [];

      final loans = [
        for (final l in current)
          LibraryLoan(
            title: _str((l as Map)['book_title']),
            code: _str(l['book_code']),
            dueOn: _date(l['due_date']),
            overdue: l['is_overdue'] == true,
            overdueDays: _int(l['overdue_days']),
            fine: _num(l['fine_amount']),
            renewals: _int(l['renewal_count']),
          ),
      ];

      return Loaded.of(LibraryBoard(
        memberOf: member == null ? null : _strOrNull(member['membership_type']),
        maxBooks: _int(member?['max_books']),
        loanDays: _int(member?['loan_period_days']),
        current: loans,
        // `pending_fine_total`, not a sum of the loans above.
        //
        // This used to be `loans.fold(… + l.fine)`, and the two sets are
        // disjoint by construction: `loans` is built from the RPC's `current`
        // array, which is `status = 'issued'`, and `fine_outstanding` — what
        // `pending_fine_total` sums — is non-zero only for `status in
        // ('returned','lost')` (0214). An open loan's `fine_amount` is an
        // ESTIMATE that is not collectible until the book is back. So the
        // phone asked for ₹50 the web said was not owed, and showed ₹0 on the
        // ₹50 the web was asking for, and the two could agree only at nought.
        // `pending_fine_total` is also net of `fine_paid` and approved
        // `fine_waived`; a fold over estimates is net of neither.
        fineDue: _num(m['pending_fine_total']),
      ));
    } catch (e) {
      debugPrint('[portal] library failed: $e');
      return Loaded.fail(e);
    }
  }

  /* ------------------------------ calendar ------------------------------ */

  /// Where this child sits — the class and the section — for the two audience
  /// tests that need it: the calendar's, and the notice board's.
  ///
  /// From `students` rather than from `my_children()`: the row is one this
  /// family may read (it is what [profile] reads), it is one round trip, and
  /// the app's own `Child` carries neither id.
  ///
  /// It used to answer the class alone, which was all the calendar asked for.
  /// `holiday_classes` is keyed on the class and nothing finer; a notice can
  /// be aimed at one SECTION of a class, so the board needs both.
  static Future<({String? classId, String? sectionId})> _enrolmentOf(
      String studentId) async {
    final c = _c;
    const none = (classId: null, sectionId: null);
    if (c == null) return none;
    try {
      final rows = await c
          .from('students')
          .select('class_id, section_id')
          .eq('id', studentId)
          .limit(1) as List<dynamic>;
      if (rows.isEmpty) return none;
      final m = (rows.first as Map).cast<String, dynamic>();
      return (
        classId: _strOrNull(m['class_id']),
        sectionId: _strOrNull(m['section_id']),
      );
    } catch (e) {
      debugPrint('[portal] enrolment of child failed: $e');
      return none;
    }
  }

  /// The school's own calendar for a year, as it concerns ONE child.
  ///
  /// Read whole rather than per month: `holidays` carries ranges, and a
  /// Diwali break that starts in October and ends in November belongs to both
  /// months. Filtering by month in the query would drop it from one of them.
  ///
  /// ── Why the audience test is here ────────────────────────────────────────
  /// A parent's SELECT on `holidays` is role-based and unscoped — 00971 sets
  /// `self_select_expr` to `current_role() in ('parent','student')` — so this
  /// query returns the WHOLE school's calendar: Grade 10's exam week and the
  /// Administration department's staff meeting included. Nothing downstream
  /// narrowed it, and every row that was not school-wide was then captioned
  /// "Your child's year", which asserted of another class's exam dates exactly
  /// the thing that was not true of them.
  ///
  /// The web filters the same read: `is_school_wide` passes, and anything else
  /// has to NAME this child's class (`event.classIds.includes(classId)`). A
  /// department-scoped staff meeting is deliberately excluded — it has no
  /// class rows at all, so it falls out here too. 0322 granted a family read
  /// on `holiday_classes` for precisely this reason: "without the exception
  /// here the portal could read the event and not the classes it is for, and
  /// would have to choose between showing every department meeting to every
  /// family or showing nothing scoped at all."
  static Future<Loaded<List<CalendarEntry>>> calendar() =>
      _shared('calendar|${AppState.I.child.id}', _calendarNow);

  static Future<Loaded<List<CalendarEntry>>> _calendarNow() async {
    final c = _c;
    final app = AppState.I;
    final school = app.liveSchoolId;
    if (c == null || !_live || school == null) return const Loaded();
    try {
      var q = c
          .from('holidays')
          .select('id, name, start_date, end_date, holiday_type, description, '
              'closes_school, is_school_wide, academic_session_id, '
              'holiday_classes(class_id)')
          .eq('school_id', school);

      // Year-OR-UNFILED, not a strict `eq`.
      //
      // `holidays.academic_session_id` is nullable and the office's own form
      // leaves it optional, so a school can file Republic Day under no year at
      // all. A strict `eq` dropped every one of those rows from EVERY year —
      // the phone would hide a declared closure the browser was showing, and
      // the register screen would go back to blaming a teacher for a day the
      // school shut. The web admits them in every year on purpose
      // (`portal-cache.ts`), the same way `parent-session.ts` lets an
      // enrolment with no session ride along with the active one.
      final year = app.activeYearId;
      if (year != null) {
        q = q.or('academic_session_id.is.null,academic_session_id.eq.$year');
      }

      // The child on screen is whose calendar this is, which is the same
      // choice the web makes (`session.activeChild`). Asked once for the whole
      // list, not once per row — and alongside the calendar read rather than
      // after it, since neither answer depends on the other.
      final childId = app.child.id;
      final enrolmentRead = childId == null || childId.isEmpty
          ? Future<({String? classId, String? sectionId})>.value(
              (classId: null, sectionId: null))
          : _enrolmentOf(childId);
      final rows = await q.order('start_date') as List<dynamic>;
      final classId = (await enrolmentRead).classId;

      final out = <CalendarEntry>[];
      for (final r in rows) {
        final m = (r as Map).cast<String, dynamic>();
        final from = _date(m['start_date']);
        if (from == null) continue;
        final wide = m['is_school_wide'] != false;
        final classIds = <String>{
          for (final k in (m['holiday_classes'] as List?) ?? const [])
            _str((k as Map)['class_id']),
        }..removeWhere((s) => s.isEmpty);
        if (!wide && (classId == null || !classIds.contains(classId))) continue;
        out.add(CalendarEntry(
          id: _str(m['id']),
          name: _str(m['name']),
          from: from,
          to: _date(m['end_date']) ?? from,
          type: _str(m['holiday_type']),
          description: _str(m['description']),
          closesSchool: m['closes_school'] == true,
          schoolWide: wide,
        ));
      }
      return Loaded.of(out);
    } catch (e) {
      debugPrint('[portal] calendar failed: $e');
      return Loaded.fail(e);
    }
  }

  /* ------------------------------ documents ----------------------------- */

  static Future<Loaded<List<PortalDocument>>> documents(String? studentId) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    try {
      final rows = await c
          .from('student_documents')
          .select('id, name, status, file_url, note, issued_on, expires_on')
          .eq('student_id', studentId)
          .order('name') as List<dynamic>;
      return Loaded.of([
        for (final r in rows)
          PortalDocument(
            id: _str((r as Map)['id']),
            name: _str(r['name']),
            status: _str(r['status']),
            fileUrl: _strOrNull(r['file_url']),
            note: _str(r['note']),
            issuedOn: _date(r['issued_on']),
            expiresOn: _date(r['expires_on']),
          ),
      ]);
    } catch (e) {
      debugPrint('[portal] documents failed: $e');
      return Loaded.fail(e);
    }
  }

  /// Send a paper in. Returns null on success, or a sentence.
  ///
  /// The old screen opened the picker, kept the FILE NAME in a Dart map and
  /// told the family "the office will verify it". Nothing was uploaded and no
  /// row was touched, so the office never saw it.
  ///
  /// The bytes go to `student-docs` under the school and student, and the row
  /// is then pointed at them and moved to `submitted` — in that order, because
  /// a row claiming a file that is not there is worse than a file nobody has
  /// linked yet.
  static Future<String?> uploadDocument({
    required PortalDocument doc,
    required String studentId,
    required String fileName,
    required Uint8List bytes,
  }) async {
    final c = _c;
    final school = AppState.I.liveSchoolId;
    if (c == null || !_live) return 'Not signed in.';
    if (school == null) return 'The school is not known yet.';

    // Before anything is uploaded, not after: the bytes would land in the
    // bucket and the checklist row they were filed against would belong to a
    // year nobody is working in. `requestMyChildsDocumentUpload` refuses at
    // the same point, for the same reason.
    final stale = _readOnlyYearRefusal('send a document');
    if (stale != null) return stale;

    // The bucket's own ceiling — 30 MB, read off `storage.buckets` — said
    // before the upload rather than discovered by it.
    if (bytes.length > studentDocsMaxBytes) {
      return 'That file is ${(bytes.length / (1024 * 1024)).toStringAsFixed(1)} MB. '
          'Files must be under 10 MB — try photographing one page at a time.';
    }

    // The bucket also enforces a mime allow-list, and a binary upload with no
    // content type is sent as `application/octet-stream` — which is not on it.
    // The upload then fails with "mime type … is not supported", naming a type
    // the family never chose. So the type is derived from the name, and a name
    // that does not resolve to an accepted one is refused here, in words.
    final contentType = studentDocMime(fileName);
    if (contentType == null) {
      return 'The office accepts PDFs, Word or Excel files, and photographs. '
          'That file is none of those.';
    }

    final safe = fileName.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');
    final stamp = DateTime.now().millisecondsSinceEpoch;
    final path = '$school/$studentId/${doc.id}-$stamp-$safe';

    try {
      await c.storage.from('student-docs').uploadBinary(
            path,
            bytes,
            fileOptions: FileOptions(upsert: true, contentType: contentType),
          );
    } catch (e) {
      debugPrint('[portal] document upload failed: $e');
      return reasonOf(e);
    }

    // The row goes through 0586, NOT through an update.
    //
    // `student_documents_update` admits only staff holding `students.list`
    // edit, so a guardian's UPDATE matches zero rows — and PostgREST reports
    // an update that matched nothing as success. The file would land, the
    // checklist would not move, and the screen would say "sent" either way.
    // The definer checks the guardianship, the grant, the path and that the
    // school actually asked for this document, exactly as the web's server
    // action does.
    try {
      await c.rpc('record_my_childs_document', params: {
        'p_student_id': studentId,
        'p_document_name': doc.name,
        'p_path': path,
      });
      return null;
    } catch (e) {
      debugPrint('[portal] document record failed: $e');
      /*
       * The bytes go back out of the bucket.
       *
       * This used to report the refusal and leave the object where it was,
       * under a comment arguing that saying so beat sending the family off to
       * photograph the page again. The sentence was right and the cleanup was
       * missing: the upload happens BEFORE the filing, so a refused filing
       * leaves an object nobody can reach — invisible to the family, absent
       * from the checklist, permanent, and still counted against the school's
       * storage. The web's `recordMyChildsDocument` removes its own orphan on
       * every refusal path for exactly this reason.
       *
       * Safe to delete because the path was built here a moment ago out of
       * this school's id and this child's id, so the worst a wrong one can
       * reach is bytes this call itself put there.
       *
       * Best effort and never allowed to mask the real refusal: a bucket that
       * will not take the delete is a tidying problem, while the thing the
       * family needs to be told is that the document was not filed.
       */
      try {
        await c.storage.from('student-docs').remove([path]);
      } catch (e2) {
        debugPrint('[portal] orphan cleanup failed: $e2');
      }
      // Said as a refusal now, not as a half-success. With the object gone
      // there is no "the file reached the school" left to claim — the school
      // holds nothing, and the family's next move is to send it again.
      return 'The school would not file that against “${doc.name}”, '
          'so nothing has been sent: ${reasonOf(e)}';
    }
  }

  /// A link the system viewer can open, valid for an hour.
  static Future<String?> documentLink(String path) async {
    final c = _c;
    if (c == null || path.isEmpty) return null;
    if (path.startsWith('http')) return path;
    try {
      return await c.storage.from('student-docs').createSignedUrl(path, 60 * 60);
    } catch (e) {
      debugPrint('[portal] signed url failed: $e');
      return null;
    }
  }

  /* ------------------------------- profile ------------------------------ */

  /// The child's record, as rows a family would recognise.
  ///
  /// Field by field from `students`, skipping anything the school left blank —
  /// a profile printing "Blood group: —" for every child says less than one
  /// that does not print the row at all.
  static Future<Loaded<List<(String, String)>>> profile(String? studentId) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    try {
      final rows = await c
          .from('students')
          .select('admission_no, first_name, last_name, dob, gender, '
              'blood_group, class_name, section, roll_no, religion, '
              'date_of_admission, guardian_name, guardian_phone, '
              'father_name, mother_name, email, phone')
          .eq('id', studentId)
          .limit(1) as List<dynamic>;
      if (rows.isEmpty) return Loaded.of(const []);
      final m = (rows.first as Map).cast<String, dynamic>();

      String? dateOf(Object? v) {
        final d = _date(v);
        return d == null ? null : '${d.day} ${_mon[d.month]} ${d.year}';
      }

      final out = <(String, String)>[];
      void row(String label, String? value) {
        final v = (value ?? '').trim();
        if (v.isNotEmpty) out.add((label, v));
      }

      row('Name',
          '${_str(m['first_name'])} ${_str(m['last_name'])}'.trim());
      row('Admission number', _strOrNull(m['admission_no']));
      row('Class',
          [_str(m['class_name']), _str(m['section'])]
              .where((x) => x.isNotEmpty)
              .join(' · '));
      row('Roll number', _strOrNull(m['roll_no']));
      row('Date of birth', dateOf(m['dob']));
      row('Gender', _strOrNull(m['gender']));
      row('Blood group', _strOrNull(m['blood_group']));
      row('Religion', _strOrNull(m['religion']));
      row('Admitted on', dateOf(m['date_of_admission']));
      row('Father', _strOrNull(m['father_name']));
      row('Mother', _strOrNull(m['mother_name']));
      row('Guardian', _strOrNull(m['guardian_name']));
      row('Guardian phone', _strOrNull(m['guardian_phone']));
      row('Email', _strOrNull(m['email']));
      row('Phone', _strOrNull(m['phone']));
      return Loaded.of(out);
    } catch (e) {
      debugPrint('[portal] profile failed: $e');
      return Loaded.fail(e);
    }
  }

  /* -------------------------------- forms ------------------------------- */

  /// How many forms are still waiting on this family's answer, across
  /// [studentIds] — for the home Forms tile.
  ///
  /// The same three tables, in the same order, with the same filters as
  /// [forms] (the audience frozen at publish, `published`/`closed`, the
  /// child's own response row), but without the questions and answers the
  /// tile has no use for — this runs every time the family comes home. A
  /// form counts when [PortalForm.answerable] would offer it AND nothing has
  /// been submitted: open today, not shut, no `submitted_at`. A form a family
  /// has answered and may still edit is not "awaiting" anybody. One per
  /// child it was sent to, because each child is answered for separately.
  ///
  /// Null on any failure, so the caller keeps its last figure.
  static Future<int?> formsAwaiting(List<String> studentIds) async {
    final c = _c;
    if (c == null || !_live) return null;
    if (studentIds.isEmpty) return 0;
    try {
      final recips = await c
          .from('parent_form_recipients')
          .select('form_id, student_id')
          .inFilter('student_id', studentIds) as List<dynamic>;
      final pairs = <(String, String)>{
        for (final r in recips)
          (_str((r as Map)['form_id']), _str(r['student_id'])),
      }..removeWhere((p) => p.$1.isEmpty || p.$2.isEmpty);
      if (pairs.isEmpty) return 0;

      final forms = await c
          .from('parent_forms')
          .select('id, opens_on, closes_on, allow_edit, status')
          .inFilter('id', {for (final p in pairs) p.$1}.toList())
          .inFilter('status', const ['published', 'closed']) as List<dynamic>;
      final open = <String>{
        for (final f in forms)
          if (PortalForm(
            id: _str((f as Map)['id']),
            title: '',
            description: '',
            opensOn: _date(f['opens_on']),
            closesOn: _date(f['closes_on']),
            allowEdit: f['allow_edit'] == true,
            questions: const [],
            responseId: null,
            submittedAt: null,
            answers: const {},
            status: _str(f['status']),
          ).answerable)
            _str(f['id']),
      };
      if (open.isEmpty) return 0;

      final responses = await c
          .from('parent_form_responses')
          .select('form_id, student_id, submitted_at')
          .inFilter('student_id', studentIds)
          .inFilter('form_id', open.toList()) as List<dynamic>;
      final done = <(String, String)>{
        for (final r in responses)
          if ((r as Map)['submitted_at'] != null)
            (_str(r['form_id']), _str(r['student_id'])),
      };
      return pairs
          .where((p) => open.contains(p.$1) && !done.contains(p))
          .length;
    } catch (e) {
      debugPrint('[portal] forms awaiting failed: $e');
      return null;
    }
  }


  /// The forms this child was actually sent, with any answer already given.
  ///
  /// `parent_form_recipients` is the audience FROZEN at publish, which is why
  /// it is the list and `parent_forms` is only the detail: a form sent to LKG
  /// in September is still that child's form in November, whatever class they
  /// sit in now.
  static Future<Loaded<List<PortalForm>>> forms(String? studentId) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    try {
      final recips = await c
          .from('parent_form_recipients')
          .select('form_id')
          .eq('student_id', studentId) as List<dynamic>;
      final ids = <String>{
        for (final r in recips) _str((r as Map)['form_id']),
      }..removeWhere((s) => s.isEmpty);
      if (ids.isEmpty) return Loaded.of(const []);

      final forms = await c
          .from('parent_forms')
          .select('id, title, description, opens_on, closes_on, allow_edit, status')
          .inFilter('id', ids.toList())
          // `published` AND `closed`, not published alone.
          //
          // The moment a school closed a form it vanished from this list, so a
          // family lost the record of the consent they had given — the
          // browser still shows it, labelled "No longer open" with the date
          // they answered, and 0308's family SELECT policy admits
          // `status in ('published','closed')` precisely so both surfaces can.
          // A closed row is safe to carry because [PortalForm.closed] reads
          // `status` as well as the dates, so the screen draws it as finished
          // and `ParentForms.save` refuses it with a sentence rather than
          // letting the family type into a form the policy would then refuse.
          // Anything else — a draft, an archived form — is still none of the
          // family's business.
          .inFilter('status', const ['published', 'closed'])
          .order('opens_on', ascending: false) as List<dynamic>;

      final liveIds = <String>[
        for (final f in forms) _str((f as Map)['id']),
      ];
      if (liveIds.isEmpty) return Loaded.of(const []);

      final questions = await c
          .from('parent_form_questions')
          // `show_when_question_id`, `show_when_values` and `settings` were all
          // missing here. Without the first two every question is drawn and
          // demanded whether the family's own answers put it on screen or not
          // (see [PortalForm.visibleQuestionIds]); without `settings` a rating
          // question has no scale and a number's min/max is unenforceable.
          .select('id, form_id, position, kind, label, help_text, is_required, '
              'options, show_when_question_id, show_when_values, settings')
          .inFilter('form_id', liveIds)
          .order('position') as List<dynamic>;

      final responses = await c
          .from('parent_form_responses')
          .select('id, form_id, status, submitted_at')
          .eq('student_id', studentId)
          .inFilter('form_id', liveIds) as List<dynamic>;

      final responseIds = <String>[
        for (final r in responses) _str((r as Map)['id']),
      ];
      final answers = responseIds.isEmpty
          ? const <dynamic>[]
          : await c
              .from('parent_form_answers')
              .select('response_id, question_id, answer_text, answer_number, '
                  'answer_date, answer_options')
              .inFilter('response_id', responseIds) as List<dynamic>;

      final qByForm = <String, List<PortalFormQuestion>>{};
      for (final q in questions) {
        final m = (q as Map).cast<String, dynamic>();
        (qByForm[_str(m['form_id'])] ??= []).add(PortalFormQuestion(
          id: _str(m['id']),
          kind: _str(m['kind']),
          label: _str(m['label']),
          help: _str(m['help_text']),
          required_: m['is_required'] == true,
          options: [
            for (final o in (m['options'] as List?) ?? const []) _str(o),
          ],
          position: _int(m['position']),
          showWhenQuestionId: _strOrNull(m['show_when_question_id']),
          showWhenValues: [
            for (final v in (m['show_when_values'] as List?) ?? const [])
              _str(v),
          ],
          settings:
              (m['settings'] as Map?)?.cast<String, dynamic>() ?? const {},
        ));
      }

      final answerByResponse = <String, Map<String, String>>{};
      for (final a in answers) {
        final m = (a as Map).cast<String, dynamic>();
        final text = _strOrNull(m['answer_text']) ??
            (m['answer_number'] == null ? null : _str(m['answer_number'])) ??
            (m['answer_date'] == null ? null : _str(m['answer_date'])) ??
            [
              for (final o in (m['answer_options'] as List?) ?? const []) _str(o),
            ].join(', ');
        (answerByResponse[_str(m['response_id'])] ??= {})[_str(m['question_id'])] =
            text;
      }

      final respByForm = <String, Map<String, dynamic>>{
        for (final r in responses) _str((r as Map)['form_id']): r.cast<String, dynamic>(),
      };

      return Loaded.of([
        for (final f in forms)
          () {
            final m = (f as Map).cast<String, dynamic>();
            final id = _str(m['id']);
            final resp = respByForm[id];
            final respId = resp == null ? null : _strOrNull(resp['id']);
            return PortalForm(
              id: id,
              title: _str(m['title']),
              description: _str(m['description']),
              opensOn: _date(m['opens_on']),
              closesOn: _date(m['closes_on']),
              status: _str(m['status']),
              allowEdit: m['allow_edit'] == true,
              questions: qByForm[id] ?? const [],
              responseId: respId,
              submittedAt: resp == null ? null : _date(resp['submitted_at']),
              answers: respId == null
                  ? const {}
                  : (answerByResponse[respId] ?? const {}),
            );
          }(),
      ]);
    } catch (e) {
      debugPrint('[portal] forms failed: $e');
      return Loaded.fail(e);
    }
  }

  /* -------------------------------- fees -------------------------------- */

  /// What the school has billed this child, what has been paid, and where
  /// every online attempt got to.
  ///
  /// Three reads, none of which needs rights a family does not have:
  /// `fee_challans` and `fee_receipts` are scoped to their own children by
  /// their own policies, and `my_child_payment_orders` is a caller-scoped
  /// definer. See the note above [FeeChallan] for why this is not a fee card.
  static Future<Loaded<FeesBoard>> fees(String? studentId) =>
      _shared('fees|$studentId', () => _feesNow(studentId));

  static Future<Loaded<FeesBoard>> _feesNow(String? studentId) async {
    final c = _c;
    if (c == null || !_live || studentId == null) return const Loaded();
    try {
      // The bills, the receipts and the online orders are three independent
      // questions — asked together rather than one after another.
      final challanRead = c
          .from('fee_challans')
          // `status` was not read AT ALL, and it is the only column that says
          // whether a bill is still a bill. A school that reissues a term slip
          // — the normal path when a concession or a bus stop changes — leaves
          // the old one `superseded` and on file (`challan-print.ts`: "leaving
          // it issued would give the register two live demands for one
          // child"), and cancelled and paid slips stay too. All of them were
          // listed as bills to pay and all of them were added into the hero
          // figure, so ₹28,800 of fee read ₹57,600 "BILLED THIS YEAR". The web
          // screen exists specifically to stop a family paying a retired slip.
          .select('id, challan_no, amount, status, valid_till, lines')
          .eq('student_id', studentId)
          .order('valid_till', ascending: false);

      final receiptRead = c
          .from('fee_receipts')
          // `wallet_credit` because a receipt's `amount` is what reached the
          // drawer and not what the school earned — see [FeesBoard.paid].
          .select('id, receipt_no, fee_for, amount, payment_mode, paid_on, '
              'created_at, fine_amount, concession_amount, wallet_credit, '
              'deleted_at, cancellation_no')
          .eq('student_id', studentId)
          // A receipt the school withdrew is not shown, as on the web
          // (`loadMyChildsReceiptRows`): `deleted_at` is how it is withdrawn.
          .isFilter('deleted_at', null)
          .order('created_at', ascending: false)
          .limit(60);

      // Optional: a school without online payments answers nothing here, and
      // that must not fail the bills.
      final orderRead = Future<List<dynamic>>(() async {
        try {
          return await c.rpc('my_child_payment_orders',
              params: {'p_student_id': studentId}) as List<dynamic>;
        } catch (e2) {
          debugPrint('[portal] payment orders failed: $e2');
          return const <dynamic>[];
        }
      });

      // `eagerError`, so a failed bills or receipts read fails the board
      // straight away, as the sequential version did.
      final both = await Future.wait<dynamic>(
          [challanRead, receiptRead, orderRead],
          eagerError: true);
      final challanRows = both[0] as List<dynamic>;
      final receiptRows = both[1] as List<dynamic>;
      final orderRows = both[2] as List<dynamic>;

      final challans = <FeeChallan>[];
      for (final r in challanRows) {
        final m = (r as Map).cast<String, dynamic>();
        challans.add(FeeChallan(
          id: _str(m['id']),
          number: _str(m['challan_no']),
          amount: _num(m['amount']),
          status: _str(m['status']),
          validTill: _date(m['valid_till']),
          lines: [
            for (final l in (m['lines'] as List?) ?? const [])
              ChallanLine(
                head: _str((l as Map)['head']),
                instalment: _str(l['installment']),
                // `amount` alone. It is tax-INCLUSIVE by contract — "what the
                // bank collects for this line … a challan's lines add up to
                // the amount stamped on it" — and `tax` is the tax INSIDE it,
                // not beside it. Adding the two made every line at a GST
                // school read higher than the slip in the family's hand, and
                // stopped the expanded lines summing to the total printed one
                // row above them: an 18% head of ₹10,000 showed ₹11,800.
                amount: _num(l['amount']),
                dueOn: _date(l['dueOn']),
              ),
          ],
        ));
      }

      final receipts = [
        for (final r in receiptRows)
          FeeReceiptRow(
            id: _str((r as Map)['id']),
            number: _str(r['receipt_no']),
            forWhat: _str(r['fee_for']),
            amount: _num(r['amount']),
            mode: _str(r['payment_mode']),
            // `paid_on` is the receipt's own date; `created_at` only says when
            // it was keyed. See `receipt-paid-on-column`.
            paidOn: _date(r['paid_on']) ?? _date(r['created_at']),
            fine: _num(r['fine_amount']),
            concession: _num(r['concession_amount']),
            walletCredit: _num(r['wallet_credit']),
            cancelled: r['deleted_at'] != null ||
                _strOrNull(r['cancellation_no']) != null,
          ),
      ];

      final online = [
        for (final r in orderRows)
          OnlinePayment(
            id: _str((r as Map)['id']),
            // `amount` is what the parent was charged and it ALREADY contains
            // the convenience fee: `payment-order.ts` stores `amount:
            // surcharge.total` and `convenience_fee: surcharge.surcharge`
            // beside it, where `total = fee + surcharge`. Adding them again
            // overstated every online row by the surcharge at any school that
            // passes the gateway charge on (0315) — a ₹10,236 charge read
            // ₹10,472, on a row marked "Paid" next to a receipt for ₹10,000.
            amount: _num(r['amount']),
            convenienceFee: _num(r['convenience_fee']),
            status: _str(r['status']),
            description: _str(r['description']),
            provider: _str(r['provider']),
            failureReason: _strOrNull(r['failure_reason']),
            receiptNo: _strOrNull(r['receipt_no']),
            createdAt: DateTime.tryParse(_str(r['created_at'])),
            settledAt: DateTime.tryParse(_str(r['settled_at'])),
          ),
      ];

      return Loaded.of(FeesBoard(
        challans: challans,
        receipts: receipts,
        online: online,
      ));
    } catch (e) {
      debugPrint('[portal] fees failed: $e');
      return Loaded.fail(e);
    }
  }

  /// The boxes a `multi_choice` answer has ticked.
  ///
  /// The app keeps one STRING per answer, and this file's reader joins
  /// `answer_options` with ", " to produce it — so a form answered in the
  /// browser and re-sent from the phone arrives here as "By bus, On foot".
  /// Writing that as one option would file a choice the school never offered.
  /// Anything that splits back into the question's own options is sent as
  /// those; anything else is sent whole, because a value this function does
  /// not recognise is still what the parent chose.
  ///
  /// The phone's renderer draws this kind as radio buttons today, so the
  /// common case is one value either way.
  static List<String> _ticked(String value, List<String> options) {
    if (options.contains(value)) return [value];
    final parts = [
      for (final p in value.split(',')) p.trim(),
    ]..removeWhere((p) => p.isEmpty);
    if (parts.length > 1 && parts.every(options.contains)) return parts;
    return [value];
  }

  /// The refusal for a write aimed at a year the family is only LOOKING at,
  /// or null when there is nothing to refuse.
  ///
  /// ── Why the app has to say this ──────────────────────────────────────────
  /// The year switcher makes the whole portal readable in another session, and
  /// a child is a different `students` row in each one. Every portal write on
  /// the web checks `isReadOnlyYear` — forms, documents, leave, tickets, fees
  /// — and refuses with a sentence naming the year. The database does NOT:
  /// `parent_form_responses_insert` re-checks only that the form is open and
  /// whose child this is, and 0586 checks the guardianship, the grant, the
  /// path prefix and that the school asked for the document. Neither looks at
  /// the session.
  ///
  /// So a parent who switched to last year to look up an old report card and
  /// then answered a form, or photographed a certificate, wrote a row against
  /// an enrolment the child was promoted out of. No clerk will ever look for
  /// it, and the app reported success.
  ///
  /// The sentence names the year the way the leave refusal does, because
  /// "switch back" is only an instruction if the reader knows where they are.
  static String? _readOnlyYearRefusal(String act) {
    final year = AppState.I.activeYear;
    if (year == null || year.isCurrent) return null;
    return 'You are looking at ${year.label}. Switch back to the current year '
        'to $act.';
  }

  /// Answer a form. Returns null on success, or a sentence.
  ///
  /// The response row first, then the answers against it. Upserted on
  /// (response, question) so editing an allowed form replaces the answer
  /// rather than filing a second one beside it.
  ///
  /// ── NO CALLER. Do not give it one ───────────────────────────────────────
  /// The live answer path is `ParentForms.save` in `parent_forms_data.dart`,
  /// which the form filler goes through: it takes typed `FormAnswer`s rather
  /// than a `Map<String, String>`, writes a real `draft` row for "Save for
  /// later", and owns the upload path that `files` belongs to. Every refusal
  /// below is ported there verbatim — `_closedRefusal` is this method's
  /// pending/closed/already-answered block, and it has its own read-only-year
  /// check.
  ///
  /// This is kept only for the reasoning in the comments below, which is the
  /// record of what the five typed columns are for and what writing only
  /// `answer_text` cost the office. Two writers for one table is how they
  /// drift: if something needs to answer a form, extend `ParentForms.save` —
  /// do not re-point a screen at this.
  @Deprecated('Use ParentForms.save in parent_forms_data.dart — see the note above.')
  static Future<String?> submitForm({
    required PortalForm form,
    required String studentId,
    required Map<String, String> answers,
  }) async {
    final c = _c;
    final school = AppState.I.liveSchoolId;
    if (c == null || !_live) return 'Not signed in.';
    if (school == null) return 'The school is not known yet.';

    // Refused here rather than by the policy, because the policy's refusal is
    // not a sentence a family can act on. `parent_form_responses_insert`
    // re-checks `parent_form_is_open` and answers "new row violates row-level
    // security policy", which tells a parent nothing about WHY the form would
    // not take their answer.
    if (form.pending) {
      return 'This form opens on ${form.opensLabel ?? 'a later date'}. '
          'You can answer it from then.';
    }
    if (form.closed) {
      return 'The school stopped collecting answers on '
          '${form.closesLabel ?? 'an earlier date'}.';
    }
    if (form.submitted && !form.allowEdit) {
      return 'You have already answered this one, and the school did not '
          'allow answers to be changed.';
    }

    // Not into a year the family has left, or has not started. See
    // [_readOnlyYearRefusal] — the database does not check this and will take
    // the row.
    final stale = _readOnlyYearRefusal('answer this form');
    if (stale != null) return stale;

    // Said here as well as on screen: a required question left blank is
    // refused by nothing in the database, so this is the only guard.
    //
    // Through `missingRequired`, which skips the questions this family's own
    // answers have taken off the screen. It used to walk every question, so a
    // hidden required one — "Which stop?" under a No to the bus — refused the
    // whole form with a sentence naming a question the parent could not see.
    final missing = form.missingRequired(answers);
    if (missing.isNotEmpty) {
      return 'Please answer “${missing.first.label}”.';
    }

    // The questions this family's own answers put on screen, and whether what
    // was typed can go in the column its kind belongs to. BEFORE the response
    // row is touched: the row is upserted as `submitted`, so a refusal raised
    // after it would leave the school's worklist saying this family had
    // replied while the answer that failed was never written.
    final visible = form.visibleQuestionIds(answers);
    for (final q in form.questions) {
      if (!q.answerable || q.kind == 'file') continue;
      final value = (answers[q.id] ?? '').trim();
      if (value.isEmpty || !visible.contains(q.id)) continue;
      // `answer_number` is numeric and `answer_date` is a date, so a word in
      // either has nowhere to go. Filing it as text instead would put it in a
      // column no reader of that kind ever looks at, which is the whole defect
      // this split exists to close. The app draws both kinds as a plain field
      // today, so a sentence naming the question beats a 22P02 from Postgres.
      if (q.kind == 'number' || q.kind == 'rating') {
        if (double.tryParse(value) == null) {
          return 'Please answer “${q.label}” with a number.';
        }
      } else if (q.kind == 'date' &&
          !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(value)) {
        return 'Please answer “${q.label}” as a date, like 2026-11-25.';
      }
    }

    try {
      final now = DateTime.now().toUtc().toIso8601String();
      final saved = await c
          .from('parent_form_responses')
          .upsert({
            if (form.responseId != null) 'id': form.responseId,
            'school_id': school,
            'form_id': form.id,
            'student_id': studentId,
            'status': 'submitted',
            'submitted_by': AppState.I.session?.user.id,
            'submitted_at': now,
            'updated_at': now,
          }, onConflict: 'form_id,student_id')
          .select('id')
          .single();

      final responseId = _str(saved['id']);
      if (responseId.isEmpty) return 'The answer sheet could not be opened.';

      /*
       * One row per answer, split across the five typed columns by KIND.
       *
       * ── What this used to do ─────────────────────────────────────────────
       * It built one shape for every question and put the whole answer in
       * `answer_text`, with no kind test anywhere. `answer_number`,
       * `answer_date` and `answer_options` were never written by the phone at
       * all — and those are the columns the staff responses table and the
       * Excel export READ for a number, a rating, a date and a checkbox
       * question (`responses-table.tsx`, `workbook.ts`). So the response row
       * said "Replied" and the office's screen and spreadsheet showed "—" in
       * the column for every one of them. On a trip-consent form built from a
       * date and a head-count, that is the whole answer gone.
       *
       * It looked self-consistent on the phone because this file's own reader
       * coalesces the four columns back into one string.
       *
       * ── Why every column is named on every row ───────────────────────────
       * The upsert names only the keys it is given, so naming `answer_text`
       * alone left a previously web-written `answer_options` in place: the
       * office kept seeing the old ticked boxes after the family changed the
       * answer on the phone. Writing all four — null or empty where this kind
       * does not use them — is what makes an edit replace an answer instead of
       * half-replacing it. `files` is NOT written: it belongs to the upload
       * path, exactly as `persistAnswers` says.
       */
      final rows = <Map<String, dynamic>>[];
      final clear = <String>[];

      for (final q in form.questions) {
        if (!q.answerable) continue; // `section` is a heading, not a question.
        if (q.kind == 'file') continue; // Owned by the upload path.

        final value = (answers[q.id] ?? '').trim();

        // An answer to a question that is no longer on screen is DISCARDED,
        // not kept — the web's `clear` list, for the reason it gives: a parent
        // who ticks "travels by bus", names a stop and then changes their mind
        // would otherwise leave a stop in the export against a child who does
        // not ride the bus, and the school would act on it.
        if (!visible.contains(q.id) || value.isEmpty) {
          clear.add(q.id);
          continue;
        }

        final isMulti = q.kind == 'multi_choice';
        final isNumber = q.kind == 'number' || q.kind == 'rating';
        final isDate = q.kind == 'date';
        // Checked in the pre-pass above, before the response row was written.
        final number = isNumber ? double.tryParse(value) : null;

        rows.add({
          'school_id': school,
          'response_id': responseId,
          'question_id': q.id,
          'answer_text': isMulti || isNumber || isDate ? null : value,
          'answer_number': number,
          'answer_date': isDate ? value : null,
          // `not null default '{}'` on the column, so empty rather than null.
          'answer_options': isMulti ? _ticked(value, q.options) : const <String>[],
          'updated_at': now,
        });
      }

      if (clear.isNotEmpty) {
        await c
            .from('parent_form_answers')
            .delete()
            .eq('response_id', responseId)
            .inFilter('question_id', clear);
      }
      if (rows.isNotEmpty) {
        await c
            .from('parent_form_answers')
            .upsert(rows, onConflict: 'response_id,question_id');
      }
      return null;
    } catch (e) {
      debugPrint('[portal] form submit failed: $e');
      return reasonOf(e);
    }
  }
}


/// Where the school's own web portal lives.
///
/// Overridable per build (`--dart-define=PORTAL_URL=https://…`) because a
/// school on its own domain is not on the product's. The default is the web
/// app's Vercel deployment; www.schooldemo.com is not used.
const portalBaseUrl = String.fromEnvironment(
  'PORTAL_URL',
  defaultValue: 'https://school-erp-d6qr.vercel.app',
);

/// The page that takes a payment for one child, or null when no host is known.
///
/// A hand-off rather than a native sheet, and deliberately so: the amount a
/// family owes is decided by an elevated card build that only the server can
/// do. A phone that opened its own payment sheet would have to invent the
/// figure — which is the bug this replaced.
///
/// ── What `?student=` does ────────────────────────────────────────────────
/// It names the child, and the portal honours it. That is worth stating
/// precisely, because for a while it did not and this comment said so.
///
/// `ParentFeePayPage` took no props and read no search params: the child came
/// solely from the httpOnly `parent_child` cookie, falling back to
/// `children[0]` — the first sibling. So a parent of three tapping Pay on the
/// youngest met the eldest's amount, and an order raised there went against
/// the eldest's `students` row, which is the wrong family ledger rather than
/// merely the wrong screen. The app could say which child it meant and
/// nothing on the other side was listening.
///
/// The page reads the parameter now and honours it by SWITCHING the portal,
/// not by rendering one child inside a shell that names another: it hands the
/// id to `pay/open/route.ts`, because only a route handler may set the cookie
/// the whole shell reads, and that route sends the browser back with `?child=`
/// saying which child it switched to. The page verifies that rather than
/// trusting it — if the portal is somehow still on a different child it says
/// so and draws no pay control, and a hand-off it cannot place at all comes
/// back `?handoff=unknown`.
///
/// So this is a hand-off to ONE child's checkout, and the app may describe it
/// as one. What the app must still not do is assume the browser is signed in:
/// see `requireParentPortal`, which sends an unauthenticated visitor to
/// `/login` — the family signs in and the page they asked for is where they
/// resume only if that redirect carries them back.
String? portalPayUrl(String? studentId) {
  if (portalBaseUrl.isEmpty) return null;
  final base = portalBaseUrl.endsWith('/')
      ? portalBaseUrl.substring(0, portalBaseUrl.length - 1)
      : portalBaseUrl;
  return studentId == null || studentId.isEmpty
      ? '$base/parent/fees'
      : '$base/parent/fees/pay?student=$studentId';
}

/* ========================================================================== */
/* Fees                                                                       */
/* ========================================================================== */
//
// ── Why this is challans and receipts, and not a fee card ─────────────────
// The web's `/parent/fees` builds a full card — every head, every instalment,
// concessions, fines, the wallet, adhoc charges and transport — through
// `loadStudentFeeCard`, 3,485 lines of TypeScript run SERVER-SIDE with an
// elevated client. It has to be elevated: `fee_types`, `fee_structures`,
// `fee_schedule_installments` and `fee_receipt_allocations` all come back
// EMPTY for a guardian, which was verified against DEMO before this was
// written. A card assembled from a family's own session is a card with no
// money on it.
//
// There is no `my_child_fee_card()` definer, and writing one means porting
// that engine into SQL. That is not a mechanical translation — it is the
// school's pricing, discounting and penalty rules, and a subtle error there
// quotes a family the wrong amount owed. Shipping that risk to get a prettier
// screen is the wrong trade.
//
// So the phone shows what the school has actually ISSUED, which a family can
// read under their own RLS and which is authoritative:
//
//   • `fee_challans` — the bills, each carrying its own `lines` array with the
//     head, the instalment, the due date and the amount the school printed.
//   • `fee_receipts`  — what has been paid, and against what.
//   • `my_child_payment_orders` — every online attempt and where it got to.
//
// And paying goes to the school's own web checkout, which runs the elevated
// card build and raises a real order. See `FeesBoard.payUrl`.

class ChallanLine {
  const ChallanLine({
    required this.head,
    required this.instalment,
    required this.amount,
    required this.dueOn,
  });
  final String head, instalment;
  final double amount;
  final DateTime? dueOn;

  /// Past its due date on the SCHOOL's calendar, not the device's — see
  /// [schoolToday]. A phone set to another timezone used to be able to call a
  /// line overdue a day early, which is a red "was due" on a bill nobody is
  /// late on yet.
  bool get overdue => dueOn != null && dueOn!.isBefore(schoolToday());
}

class FeeChallan {
  const FeeChallan({
    required this.id,
    required this.number,
    required this.amount,
    required this.validTill,
    required this.lines,
    this.status = 'issued',
  });
  final String id, number;
  final double amount;
  final DateTime? validTill;
  final List<ChallanLine> lines;

  /// issued · paid · cancelled · superseded (0063).
  ///
  /// The only four, and the difference matters to a family holding the paper:
  /// a cancelled bill was withdrawn by the school, a superseded one was
  /// reissued with different figures, and a paid one is finished.
  final String status;

  /// Whether this is a bill the family can still do anything about.
  ///
  /// `issued` and nothing else — the web's own split (`open` is
  /// `status === 'issued'`, everything else is `closed`). This is the test
  /// [FeesBoard.billed] sums over and the test the screen's two panels should
  /// be drawn from.
  bool get open => status == 'issued';

  /// What a finished bill actually says, in the family's words. Null while it
  /// is still open. The same three sentences as the web's `CLOSED_WORDS`;
  /// "Replaced by a new bill" is the one that stops a parent paying a retired
  /// challan they still have in the drawer.
  String? get closedWords => switch (status) {
        'paid' => 'Paid',
        'cancelled' => 'Cancelled by the school',
        'superseded' => 'Replaced by a new bill',
        _ => null,
      };

  /// Past its last date. The WORDS change and the money does not — see
  /// [FeesBoard.billed].
  bool get expired => validTill != null && validTill!.isBefore(schoolToday());
}

class FeeReceiptRow {
  const FeeReceiptRow({
    required this.id,
    required this.number,
    required this.forWhat,
    required this.amount,
    required this.mode,
    required this.paidOn,
    required this.fine,
    required this.concession,
    required this.cancelled,
    this.walletCredit = 0,
  });
  final String id, number, forWhat, mode;
  final double amount, fine, concession;

  /// How much of [amount] was taken to be HELD rather than to settle a fee
  /// (0281). Zero on every receipt written before 0281 and on nearly every one
  /// since. The receipt itself still says [amount] — that is the money the
  /// family handed over and what the paper in their hand reads — and this is
  /// what [FeesBoard.paid] has to take back out of it.
  final double walletCredit;
  final DateTime? paidOn;
  final bool cancelled;

  String get modeLabel => switch (mode.toLowerCase()) {
        'cash' => 'Cash',
        'online' => 'Online',
        'cheque' => 'Cheque',
        'dd' => 'Demand draft',
        'upi' => 'UPI',
        'card' => 'Card',
        'neft' || 'rtgs' => mode.toUpperCase(),
        _ => mode.isEmpty ? 'Paid' : mode,
      };
}

class OnlinePayment {
  const OnlinePayment({
    required this.id,
    required this.amount,
    required this.status,
    required this.description,
    required this.provider,
    required this.failureReason,
    required this.receiptNo,
    required this.createdAt,
    required this.settledAt,
    this.convenienceFee = 0,
  });
  final String id, status, description, provider;
  final String? failureReason, receiptNo;

  /// What the parent was charged, gateway surcharge included.
  final double amount;

  /// How much of [amount] is NOT fee income (0315).
  ///
  /// Carried so the row can explain the part of the charge the receipt does
  /// not show, which is what the web prints under it: "Includes ₹236.00
  /// convenience fee, which the receipt excludes". A family reconciling a bank
  /// statement against a receipt finds two different figures otherwise, and
  /// this is the sentence that tells them neither is wrong.
  final double convenienceFee;

  final DateTime? createdAt, settledAt;

  /// The sentence the web prints under the figure, or null when the school
  /// absorbs the gateway charge and there is nothing to explain.
  String? get convenienceNote => convenienceFee <= 0
      ? null
      : 'Includes ${rupees(convenienceFee)} convenience fee, which the '
          'receipt excludes';

  bool get settled => status == 'settled' || status == 'paid';
  bool get failed => status == 'failed' || status == 'expired';

  /// What the row says happened, in the words the web portal uses.
  ///
  /// Two of these were wrong in a way that costs a family money. `created` is
  /// an OPEN checkout — the link is live and one tap from being paid — and it
  /// read "Not completed", which is what a declined card reads as, so a parent
  /// whose bank OTP page got closed was told the payment had not worked
  /// instead of that it was still waiting for them. `expired` read "Expired",
  /// which sounds like the family let something lapse; usually the school
  /// raised a newer link, which is why the web calls it "Link replaced" and
  /// says in as many words that it is "a retired link, not a failure".
  ///
  /// `failed` keeps the web's own "Not completed" — with the provider's reason
  /// printed under it, which is the row where that sentence belongs.
  String get statusLabel => switch (status) {
        'settled' || 'paid' => 'Paid',
        'created' => 'Awaiting payment',
        'expired' => 'Link replaced',
        'failed' => 'Not completed',
        _ => status,
      };
}

class FeesBoard {
  const FeesBoard({
    this.challans = const [],
    this.receipts = const [],
    this.online = const [],
  });

  final List<FeeChallan> challans;
  final List<FeeReceiptRow> receipts;
  final List<OnlinePayment> online;

  static const empty = FeesBoard();

  bool get isEmpty => challans.isEmpty && receipts.isEmpty && online.isEmpty;

  /// The bills a family can still act on — `issued` and nothing else.
  List<FeeChallan> get openChallans =>
      challans.where((c) => c.open).toList();

  /// The ones that are finished, each with [FeeChallan.closedWords] to say
  /// what happened to it. Kept rather than hidden, because a parent holding a
  /// retired challan needs to find out it was replaced rather than pay it.
  List<FeeChallan> get closedChallans =>
      challans.where((c) => !c.open).toList();

  /// What the school is still demanding on OPEN challans.
  ///
  /// ── Two corrections live in this one line ────────────────────────────────
  /// It used to be `challans.where((c) => !c.expired)`, which was wrong twice.
  ///
  /// It summed every challan ever raised on the row, whatever its status, so a
  /// reissued term bill was counted together with the slip that replaced it
  /// and a bill the family had already paid was counted as still owing.
  ///
  /// And it took expiry for payment. Expiry changes the WORDS and never the
  /// money: the web sums every open challan with no date test and keeps `late`
  /// as a separate flag that turns the band red and prints "4 days late". A
  /// family whose only bill had gone past its last date — the exact family
  /// that most needs the figure — was shown "BILLED THIS YEAR ₹0" directly
  /// above a card listing "CHL0002 · ₹28,800 · was payable by 15 Nov".
  double get billed => openChallans.fold(0.0, (s, c) => s + c.amount);

  /// Whether any open bill is past its last date. The web's `billsLate`: it
  /// colours the band and chooses the words, and it is not arithmetic.
  bool get late => openChallans.any((c) => c.expired);

  /// What has actually been receipted. Cancelled receipts are not money, and
  /// neither is a deposit.
  ///
  /// ── Why `amount - wallet_credit` and not `amount` ────────────────────────
  /// This summed the gross, and a wallet deposit is a LIABILITY rather than
  /// income (0281). A family that handed over ₹60,000 in June to be held on
  /// account was shown that ₹60,000 as fees receipted and their dues cleared,
  /// for a year the school had not been paid for — while the browser showed
  /// the year unpaid, because `loadStudentFeeCard` computes `collected` as
  /// `amount - wallet_credit` for exactly this reason. The same rupee was then
  /// counted a second time when the deposit was finally spent, because
  /// spending it writes a second receipt in `wallet` mode, which IS income and
  /// IS summed here.
  ///
  /// Still missing, and not fixable from this reader: an approved `fee_refunds`
  /// row is money given back, and the web subtracts it from what was received.
  /// The app reads no refunds at all, so a family refunded ₹4,000 still reads
  /// as having paid it. That needs its own read.
  ///
  /// ── Not a balance, and never to be subtracted from [billed] ──────────────
  /// These are two different registers. "A bill is a DEMAND somebody chose to
  /// raise; a receipt is money the office acknowledges … inventing a single
  /// balance across them is how a family ends up being shown a figure the
  /// school cannot reproduce" — `/parent/fees/bills`, which is where the web
  /// states the rule, having measured the contradiction on a real family
  /// (₹13,500 beside ₹28,550). Receipts here are every non-cancelled receipt
  /// on the row, arrears paid at a later counter included, while [billed] is
  /// this year's open slips; the difference between them is not what anybody
  /// owes. The web's "to pay" comes from the elevated fee card, which the
  /// phone has no definer for — see the note above [ChallanLine].
  double get paid => receipts
      .where((r) => !r.cancelled)
      .fold(0.0, (s, r) => s + r.amount - r.walletCredit);
}
