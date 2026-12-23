import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'directory_filters.dart' show ClassChoice, StaffFilter, StudentFilter;
import 'doors.dart';
import 'leave_data.dart';
import 'portal_data.dart';
import 'push.dart';
// For `Register.schoolToday` — the SCHOOL's wall clock, not the handset's.
// The offset lives there because the register's future-date guard needed it
// first; every other "what day is it" in the app has to agree with that one
// answer rather than keep a second copy of the arithmetic.
import 'register_data.dart' show Register;
import 'sessions.dart';
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart' show NavChip;

/// Supabase project (edu-erp, Mumbai). The publishable key is the client key
/// the web app ships too; override per flavour with --dart-define.
const supabaseUrl = String.fromEnvironment(
  'SUPABASE_URL',
  defaultValue: 'https://qyjgjphpeghjnsqvmqzj.supabase.co',
);
const supabaseAnonKey = String.fromEnvironment(
  'SUPABASE_ANON_KEY',
  defaultValue: 'sb_publishable_XByvJoT7x3C91nJQIv1_2g_L9r__LBD',
);

/// The self-hosted GlitchTip this build reports crashes to — 0604.
///
/// EMPTY BY DEFAULT, and that is the whole configuration story: with no DSN
/// `main.dart` never initialises the Sentry SDK, so a developer checkout and
/// every build made before the instance existed behave exactly as they did
/// before. There is no key to leak in this file and nothing to switch off.
///
/// Pass it at build time, the same way the Supabase pair is passed:
///
///   flutter build apk --dart-define=SENTRY_DSN=https://…@glitchtip.example/1
///
/// The in-house reporter in `lib/error_report.dart` does NOT read this. It
/// writes to `record_app_error` over the session the app already holds, so it
/// works whether or not GlitchTip is configured — which is deliberate: the
/// tenant-attributed log must not depend on a third-party service being set up.
const sentryDsn = String.fromEnvironment('SENTRY_DSN');

/// Which deployment a crash came from — 'production' unless told otherwise.
/// A debug build overrides it below, so a developer's own crashes never bury a
/// school's in the same issue list.
const sentryEnvironment = String.fromEnvironment(
  'SENTRY_ENVIRONMENT',
  defaultValue: 'production',
);

/// One academic session this login can actually look at.
///
/// For a parent that is **a year their own child was enrolled in**, taken
/// from `my_children()` — not the school's calendar. A family whose child
/// joined last year has no business being offered the four sessions before
/// that: every one would open an empty portal, and an empty portal reads as a
/// fault rather than as an absence. This is the rule the web portal already
/// applies (`lib/auth/parent-session.ts`).
///
/// For staff it IS the school's calendar, from `my_page_session().years` —
/// they work across the school, not through one child.
class AcademicYear {
  const AcademicYear({
    required this.id,
    required this.name,
    required this.isCurrent,
    this.isClosed = false,
    this.startsOn,
    this.tense = 'past',
  });

  final String id;
  final String name;
  final bool isCurrent;

  /// Whether this year is CLOSED — a record only, nothing left to do in it.
  ///
  /// Never true of a year that has not happened yet. For a parent it is read
  /// from `my_children().is_closed`, which 0342 selects as `s.promoted` — one
  /// child's promotion flag, taken from whichever of the family's rows for that
  /// session was seen first. A school that has opened next session and promoted
  /// children INTO it therefore answered true for next year, and the picker's
  /// third line read "Closed — a record only" over a year the school had just
  /// opened. [tense] is the guard: a future year is never described as closed,
  /// whatever the promotion flag says.
  final bool isClosed;

  /// `academic_sessions.start_date`, when the read carried it.
  ///
  /// The only ordering the sessions table actually guarantees, and therefore
  /// the only honest way to answer [tense].
  final DateTime? startsOn;

  /// Where this year sits relative to the one the school is living in.
  ///
  /// NOT the same question as [isCurrent], and getting it wrong is a visible
  /// lie — the web's `PortalYear.tense` exists for this and states the reason
  /// in as many words: a school that has already created next year's session
  /// and promoted children into it gives a family a year that is neither
  /// current nor past, and a banner reading "you are looking at a PAST academic
  /// year" over next year's class list is worse than no banner.
  ///
  /// Answered by [AppState._setYears] once the whole list is known, because
  /// the answer depends on the OTHER years and not on this one. Unanswerable —
  /// no current year in the list, or no start dates to compare — reads 'past',
  /// which is the safer of the two: it is the one that reads as a closed
  /// record.
  final String tense;

  /// A year whose records are a historical read rather than this year's work.
  bool get isPast => tense == 'past';

  /// A year the school has opened AHEAD. Records only, like a past year, but
  /// it has not closed and must not be described as though it had.
  bool get isFuture => tense == 'future';

  /// The same year with its place in time filled in.
  ///
  /// [isClosed] is narrowed here rather than at the read because this is the
  /// one place that knows the answer: a year that has not started cannot have
  /// closed, however the promotion flag behind it reads.
  AcademicYear withTense(String t) => AcademicYear(
        id: id,
        name: name,
        isCurrent: isCurrent,
        isClosed: isClosed && t == 'past',
        startsOn: startsOn,
        tense: t,
      );

  /// The database spells these by hand, so one school holds "2026-2027",
  /// "2026 -2027" and "2027 - 2028" at once. Print them all the same way.
  String get label => name.replaceAll(RegExp(r'\s*[-–—]\s*'), '–').trim();

  /// The compact form for a header chip: "26–27".
  String get shortLabel {
    final m = RegExp(r'(\d{4})\D+(\d{2,4})').firstMatch(name);
    if (m == null) return label;
    return '${m.group(1)!.substring(2)}–${m.group(2)!.substring(m.group(2)!.length - 2)}';
  }
}

class Child {
  const Child(this.initials, this.name, this.klass,
      {this.id, this.photoUrl, this.relation, this.classId, this.admissionNo});
  final String initials, name, klass;

  /// `students.admission_no` — the one column that survives a promotion.
  ///
  /// A child is one `students` row PER YEAR, so [id] changes when the family
  /// switches the year chip and cannot carry a selection across it. The
  /// admission number can, and it is the join the web portal makes for exactly
  /// this: "a parent of three who switches year should still be looking at the
  /// child they were looking at" (`lib/auth/parent-session.ts`). Null on the
  /// showroom fixtures, which have no row.
  final String? admissionNo;

  /// What the SIGNED-IN login is to this child — 'father', 'mother' or
  /// 'guardian', straight from `my_children()`.
  ///
  /// It is how the family card knows which of the three names on the
  /// student's record is the person holding the phone, without reading the
  /// `guardians` table: `guardians_select` lets a login see its OWN row and
  /// no other, so the other parent's row is not readable and asking for it
  /// would return nothing rather than fail loudly.
  final String? relation;

  /// The `students` row behind this child. Null for the demo fixtures, which
  /// have no row — every live read is guarded on it.
  final String? id;
  final String? photoUrl;

  /// `students.class_id`, straight from `my_children()` (0342 returns it).
  ///
  /// It is read for ONE question: which calendar entries are this child's.
  /// The portal calendar filters `holiday_classes` on exactly this id — see
  /// `AppState.eventsForChild`, which used to return the whole school's list
  /// and caption every non-school-wide row "Your child's year".
  final String? classId;

  String get first => name.split(' ').first;
}

/// One subject on a published result, with everything the row needs to draw
/// itself — including the two states a bar cannot express.
///
/// This replaced a `(String, int, String, Tone)` tuple that could only carry
/// a percentage. A co-scholastic subject arrives out of `my_child_results`
/// with `max_marks = 0`, a null mark and a LETTER (0352's second leg), and
/// through the tuple it came out as 0%, "0/0" and `Tone.destructive` — Art &
/// Craft reported to the family as a red zero while the browser showed "A".
/// The web's `SubjectRow` detects `maxMarks <= 0`, prints the grade alone and
/// draws no bar at all, because "0 / 0 for a subject that was never out of a
/// number is worse than no figure".
class SubjectLine {
  const SubjectLine({
    required this.subject,
    required this.scored,
    required this.max,
    required this.tone,
    this.grade = '',
    this.absent = false,
  });

  final String subject;

  /// Null when the school recorded no mark — a graded subject, or an absence.
  final double? scored;

  /// Zero or less means "not marked out of a number". NOT a zero total.
  final double max;
  final Tone tone;

  /// The letter the teacher gave, for a subject that was graded rather than
  /// marked. Empty when the result carries none.
  final String grade;
  final bool absent;

  /// Graded by the teacher rather than marked out of a number.
  bool get graded => max <= 0;

  /// A percentage, or null when there is nothing to take a percentage OF.
  /// The screens use the null to decide whether to draw a bar.
  double? get percent =>
      graded || scored == null ? null : (scored! / max) * 100;
}

/// Everything on the parent portal that belongs to ONE child. Switching the
/// child on Home (or the app-bar chip) swaps this whole object, so every
/// page shows that child's own records.
class ChildData {
  ChildData({
    required this.term,
    required this.due,
    required this.dueBy,
    required this.fees,
    required this.receipts,
    required this.resultTitle,
    required this.resultPub,
    this.examName = '',
    this.examNote = '',
    this.papers = const [],
    required this.overall,
    required this.grade,
    required this.rank,
    required this.subjects,
    this.subjectLines = const [],
    this.owing,
    required this.awaited,
    required this.present,
    required this.absent,
    required this.holidays,
    required this.termPct,
    required this.markedAt,
    required this.cal,
    this.calNotes = const {},
    required this.hasBus,
    required this.route,
    required this.stop,
    required this.drop,
    required this.busNo,
    required this.books,
    required this.libStats,
    required this.leaves,
    required this.profile,
  });

  final String term, dueBy;
  final int due;
  final List<FeeItem> fees;
  final List<FeeReceipt> receipts;

  /// What the school has billed and not yet receipted, in rupees — or null
  /// when the fee card has not been read.
  ///
  /// NULL IS NOT ZERO, and that distinction is the whole reason this field
  /// exists. `feePaid` was `fees.every((f) => f.paid)`, and the live record
  /// was built with `fees: const []` — which in Dart makes `every` vacuously
  /// TRUE. So the Home screen's "Fees due" tile printed "₹0 · settled" in
  /// the success tone, and the Fees launcher tile dropped its badge, for
  /// every signed-in family on every account however much the school had
  /// billed. The browser told them the opposite on the same day.
  final int? owing;

  /// Has anybody actually ASKED what this family owes? The screens use it to
  /// tell "nothing is due" from "we do not know yet"; a tile that cannot tell
  /// those apart is the defect above.
  bool get feeCardKnown => owing != null || fees.isNotEmpty;

  bool get feePaid =>
      owing != null ? owing == 0 : fees.every((f) => f.paid);

  int get dueNow =>
      owing ?? fees.where((f) => !f.paid).fold(0, (s, f) => s + f.payable);
  final String resultTitle, resultPub, grade, rank, awaited;
  final String examName, examNote;
  final List<(String, String, String, String, String)> papers; // date, dow, subject, time, portions

  /// The headline percentage, as a figure OUT OF A HUNDRED — 81.5 means
  /// 81.5%, which is how both fixtures write it and how the Results screen
  /// prints it (`'${d.overall.toStringAsFixed(1)}%'`).
  ///
  /// `loadChildRecord` used to divide `my_child_result_summary.percent` by
  /// 100 on the way in. That column is already a 0-100 figure
  /// (`p.total * 100 / p.out_of`, 0337), so a child the school recorded at
  /// 81.5% was shown "0.8%" as the one number the Results screen exists for,
  /// while the browser showed 81.5%.
  final double overall;
  final List<(String, int, String, Tone)> subjects;

  /// The same subjects, in the shape a graded one survives — see
  /// [SubjectLine]. `subjects` above is the showroom fixture's tuple and is
  /// kept for it; every live record fills this.
  final List<SubjectLine> subjectLines;
  final int present, absent, holidays;
  final String termPct, markedAt;
  final Map<int, String> cal; // day -> P|A|H|F(half)|L(leave)
  final Map<int, String> calNotes; // day -> what happened, for the tap detail
  final bool hasBus;
  final String route, stop, drop, busNo;
  final List<(String, String, String, Tone, String)> books;
  final (String, String, String) libStats; // borrowed, overdue, fine
  final List<LeaveReq> leaves;
  final List<(String, String)> profile;
}

class RegRow {
  RegRow(this.initials, this.name, this.note, this.state);
  final String initials, name, note;
  String state; // P | L | A
}

/// One application a staff member made for herself. Separate from `LeaveReq`,
/// which is a child's: a teacher's leave is decided a level up, against a
/// balance, and names who signed it.
class StaffLeave {
  StaffLeave(this.ref, this.kind, this.dates, this.days, this.reason, this.status,
      {this.decidedBy = '', this.note = '', this.attachment});
  final String ref, kind, dates, reason;
  final int days;
  final String? attachment;
  String status; // Waiting | Approved | Rejected
  String decidedBy, note;
}

class Approval {
  Approval(this.initials, this.title, this.sub, this.body, {this.isMoney = false, this.leave});
  final String initials, title, sub, body;
  final bool isMoney;
  final LeaveReq? leave;
  String? decision; // 'ok' | 'no'
  /// What the family is told alongside the decision.
  String note = '';
  String? get attachment => leave?.attachment;
}

/// One billable line on the family's fee card — head, due date, and the
/// adjustments a parent must SEE before paying: the concession the office
/// assigned and the fine the calendar added.
class FeeItem {
  FeeItem({
    required this.id,
    required this.title,
    required this.sub,
    required this.amount,
    required this.dueDate,
    this.glyph,
    this.fine = 0,
    this.concession = 0,
    this.concessionName = '',
    this.paid = false,
  });
  final String id, title, sub, dueDate;
  final String? glyph;
  final int amount, fine, concession;
  final String concessionName;
  bool paid;
  int get payable => amount + fine - concession;
  bool get overdue => fine > 0;
}

class FeeReceipt {
  const FeeReceipt(this.no, this.sub, this.amount, this.via, this.on, this.lines);
  final String no, sub, via, on;
  final int amount;
  final List<(String, int)> lines;
}

/// The school's configured gateway — 0581. Provider decides the checkout
/// door; the key id is the publishable half only.
class GatewayConfig {
  const GatewayConfig({required this.provider, required this.mode, required this.name, required this.keyId});
  final String provider, mode, name, keyId;
}

/// One scheduled paper as the portal reads it — 0580.
class LivePaper {
  const LivePaper({required this.examName, required this.subject, required this.date, this.starts, this.ends});
  final String examName, subject, date;
  final String? starts, ends;
}

class LeaveReq {
  LeaveReq(this.reason, this.dates, this.days, {this.attachment, this.half});
  final String reason, dates;
  final int days;
  /// The optional proof a parent attached — a certificate's file name.
  final String? attachment;
  /// null = full day(s) · 'first' · 'second' — a half-day absence (the
  /// register's ½ state) names which half the child is away.
  final String? half;
  String get daysLabel => half == null
      ? '$days day${days > 1 ? 's' : ''}'
      : '½ day · ${half == 'first' ? 'first' : 'second'} half';
  String status = 'Waiting'; // Waiting | Approved | Rejected
}

class Ticket {
  Ticket(
    this.ref,
    this.subject,
    this.opened,
    this.status, {
    this.category = 'Other',
    this.body = '',
    this.answer = '',
    this.answeredOn = '',
  });

  /// What a parent reads out on the phone. A ticket with no reference is a
  /// ticket the office cannot find.
  final String ref;
  final String subject, opened, category;
  final String body;
  String answer, answeredOn;
  String status; // Open | Answered | Closed
}

/// One login that is signed in right now. Several may be at once, and each
/// keeps its own unread count — an alert belongs to an account, not to the
/// device.
class Account {
  Account(this.id, this.initials, this.name, this.role, this.school, this.sub,
      this.home, this.hueShift, {this.unread = 0});
  final String id, initials, name, role, school, sub, home;
  final int hueShift;
  int unread;

  bool get isStaff => role == 'Staff';
}

/// One thing the app told this family, kept so the bell has something to open.
class AppAlert {
  AppAlert(
    this.title,
    this.body,
    this.glyph,
    this.at, {
    required this.accountId,
    this.route,
    this.notificationId,
  });

  final String title, body, glyph, at;

  /// The `notifications` row this came out of, when it came out of one.
  ///
  /// Null for an alert the app raised itself — a chat banner, a save
  /// confirmation — which has no row anywhere and nothing to mark read.
  /// A row id is what lets the read receipt go back to the database, so that
  /// "mark all read" on the phone and the web bell stop disagreeing.
  final String? notificationId;

  /// Which login on this phone this was raised for.
  ///
  /// An alert used to belong to the device: one list, no owner, so a fee
  /// reminder for one family was still on screen after switching to another
  /// login — and an alert that arrived for an account nobody was looking at
  /// reached nothing at all. It belongs to an account now, which is what
  /// lets the switcher say where something is waiting.
  final String accountId;

  /// Where tapping it lands. The server's own `link` when the push carried
  /// one (`PushPayload.link`), otherwise worked out from the bucket at the
  /// moment it is opened — because the same bucket means `/attendance` to a
  /// family and `/staff/attendance` to a teacher.
  final String? route;

  bool read = false;
}

/// One place this phone can be.
///
/// The switcher used to draw two lists under two headings — the logins
/// signed in on this phone, and the schools the login you were already in
/// could also open. They are two different acts underneath, but to the
/// person holding the phone they are one question: which of these am I
/// being, right now. So they are one list, and each row answers it the same
/// way — a name, a school and what that school calls you.
class SwitchTarget {
  const SwitchTarget({
    required this.key,
    required this.initials,
    required this.name,
    required this.school,
    required this.roles,
    required this.kindLabel,
    required this.isStaff,
    required this.hueShift,
    required this.current,
    required this.accountIndex,
    this.door,
    this.unread = 0,
    this.needsPassword = false,
  });

  /// Stable across rebuilds, so a row can show its own spinner.
  final String key;
  final String initials, name, school, roles, kindLabel;
  final bool isStaff, current, needsPassword;
  final int hueShift, unread;

  /// Which signed-in login this row belongs to.
  final int accountIndex;

  /// Set when the row is a DOOR of the login that is already live — the same
  /// person, another school or another hat. Null when the row is a different
  /// login altogether.
  final Door? door;
}

/// What became of a message I sent. Nothing is claimed about one I received —
/// it is here, which is the whole of what can be known about it.
enum ChatState { sending, sent, read }

class ChatMsg {
  const ChatMsg(
    this.text, {
    required this.mine,
    this.time = '',
    this.daysAgo = 0,
    this.state = ChatState.read,
    this.attachment,
    this.attachmentNote = '',
  });

  final String text, time;
  final bool mine;

  /// 0 is today, 1 yesterday — what the day separator is drawn from. The
  /// thread used to print one "TODAY" over every message it held, whatever
  /// week it came from.
  final int daysAgo;
  final ChatState state;
  final String? attachment;
  final String attachmentNote;
}

class Thread {
  Thread(this.initials, this.name, this.sub, this.msgs,
      {this.online = true, this.hueShift = 0, this.unread = 0, this.lastAt = ''});
  final String initials, name, sub;
  final List<ChatMsg> msgs;
  final bool online;
  final int hueShift;

  /// Messages from the other side this login has not opened yet.
  int unread;
  final String lastAt;
  ChatMsg? get last => msgs.isEmpty ? null : msgs.last;

  /// "Mrs. Rachel D'Souza" greeted as "Mrs." — the composer took the first
  /// word of the full name. Honorifics are not names.
  ///
  /// A first name is only pulled out of something shaped like a person's
  /// name: an initial or a title in front of it. "School office" is a desk,
  /// not a person, and shortening it to "School" is the same mistake again.
  String get shortName {
    const titles = {'mr.', 'mrs.', 'ms.', 'miss', 'dr.', 'sri', 'smt.'};
    final parts = name.split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    if (parts.isEmpty) return name;
    final head = parts.first.toLowerCase();
    final personal = titles.contains(head) || parts.first.endsWith('.');
    if (!personal) return name;
    for (final p in parts) {
      if (!titles.contains(p.toLowerCase()) && !p.endsWith('.')) return p;
    }
    return parts.last;
  }
}

class Visitor {
  Visitor(this.initials, this.name, this.purpose, this.inAt, {this.pass = ''});
  final String initials, name, purpose, inAt, pass;
  String? outAt;
}

/// One entry on the school calendar. `scope` is null for the whole school,
/// or names the class / section / department it belongs to — the calendar
/// shows a family only what concerns their child, and staff their department.
class SchoolEvent {
  const SchoolEvent(this.month, this.day, this.title, this.sub, this.tone, this.kind,
      {this.time, this.hour, this.minute = 0, this.scope, this.year, this.endMonth,
      this.endDay, this.classIds = const [], this.closesSchool = false});
  final int month, day;

  /// The real year, for a live event. Null on the fixtures, which were written
  /// as a day-of-October and nothing more — which is how the calendar came to
  /// show October in November.
  final int? year;

  /// The last day, when the entry is a range (a Diwali break, an exam week).
  /// Null means a single day. `holidays` carries ranges and the fixture never
  /// did, so a break that straddles two months belongs to both of them.
  final int? endMonth, endDay;
  final String title, sub, kind;
  final Tone tone;
  final String? time; // display form, e.g. '9:30–11:00'
  final int? hour; // event-time reminder fires here (school local)
  final int minute;
  final String? scope; // null = whole school · 'V A' · 'LKG A' · 'Pre-primary' · a department
  String get scopeLabel => scope ?? 'Whole school';

  /// The classes a non-school-wide live entry belongs to — `holiday_classes`.
  ///
  /// This is the fact the portal calendar filters on, and the app never read
  /// it: `Portal.calendar()` selects `holidays` with no join, so every entry
  /// came back scopeless and the whole school's list was handed to every
  /// family. Empty on the fixtures, which use [scope] strings instead.
  final List<String> classIds;

  /// Whether this entry concerns a child in [classId], by the web's rule
  /// (`src/features/calendar/portal-cache.ts`): school-wide is everybody's,
  /// and anything else has to NAME the class. A department-scoped staff
  /// meeting is deliberately excluded by the same test, because it names no
  /// class at all.
  bool concernsClass(String? classId) {
    if (schoolWide) return true;
    if (classId == null || classId.isEmpty) return false;
    return classIds.contains(classId);
  }

  /// Whether the school is SHUT on this entry — `holidays.closes_school`,
  /// which is a different question from what the entry is called (0322: an
  /// entry typed "Event" may close the school and one typed "Holiday" may
  /// not).
  ///
  /// Read off `CalendarEntry` and dropped on the floor here until now, which
  /// is why [AppState.scheduleCalendarReminders] could not tell a closure
  /// from a sports day. False on the fixtures, which is harmless: the
  /// showroom schedules nothing.
  final bool closesSchool;

  /// A live entry that belongs to the whole school. The fixtures say the same
  /// thing with a null [scope].
  bool get schoolWide => scope == null;

  /// Whether this entry covers a given day of a given month.
  bool coversDay(int y, int m, int dd) {
    // A day that does not exist in the month asked about cannot be covered by
    // anything. Without this, `DateTime(2026, 11, 31)` normalises to 1
    // December in Dart, so a "31 November" cell — which the month grid used
    // to draw, having looped 1..31 unconditionally — answered with the 1
    // December event.
    if (dd < 1 || dd > DateTime(y, m + 1, 0).day) return false;
    final from = DateTime(year ?? y, month, day);
    final to = DateTime(year ?? y, endMonth ?? month, endDay ?? day);
    final probe = DateTime(y, m, dd);
    return !probe.isBefore(from) && !probe.isAfter(to);
  }
}

/// One store for the whole app. Demo data mirrors the DEMO tenant's fixtures;
/// when a Supabase session exists the same screens read live rows instead.
/// Every route in the app against the page key that governs it — the same
/// keys `role_permissions.page_key` holds, so a grant ticked on the web's
/// /settings/roles screen moves this app too.
///
/// A route mapped to null is ungoverned and always open: the shells
/// themselves (a launcher that showed nothing would be a dead end), the
/// sign-in flow, and a staff member's own attendance and leave, which are
/// records ABOUT them rather than a module they administer.
///
/// Parent routes take the `parent_*` keys, which the same RPC returns for a
/// parent session — the portal has its own matrix, not the staff one.
const Map<String, String?> routePageKeys = {
  '/': null,
  '/login': null,
  '/choose': null,
  // About the login itself, not a module: anybody signed in may change their
  // own password, as anybody signed in may open the web's /change-password.
  '/change-password': null,
  '/home': null,
  '/staff': null,
  '/accounts': null,
  '/alerts': null,
  // Chat with SchoolDemo support (0702): staff only — see `canRoute`.
  '/support': null,

  // ── Parent portal ──
  '/attendance': 'parent_attendance',
  '/calendar': 'parent_calendar',
  '/chat': 'parent_chat',
  // A shell over two governed halves rather than a screen of its own — see
  // `routeShellPageKeys` below, which is what actually opens it.
  '/communication': null,
  // The web's `/parent/conduct`: incidents the school shared with the family.
  '/conduct': 'parent_conduct',
  '/documents': 'parent_documents',
  '/fees': 'parent_fees',
  '/forms': 'parent_forms',
  '/helpdesk': 'parent_helpdesk',
  '/leave': 'parent_leave',
  '/library': 'parent_library',
  '/messages': 'parent_messages',
  '/notices': 'parent_notices',
  '/profile': 'parent_profile',
  '/results': 'parent_results',
  // The web's "Exam timetable" (`/parent/exams`), on the same grant.
  '/exams': 'parent_results',
  '/transport': 'parent_transport',

  // ── Staff shell ──
  '/staff/admission': 'admissions',
  // A caller-scoped QUEUE, not the module — so ungoverned, for the reason 0585
  // exists. `leave_queue_students` returns only rows naming the caller as class
  // teacher and `leave_queue_staff` only those whose chain names her, so a
  // login with nothing waiting sees an empty screen rather than somebody
  // else's. `decide_student_leave` and `decide_leave_approval` both re-check
  // the caller, so a row that should not have been drawn is refused on the way
  // in. It carried `leave_management`, which the product's own Teacher template
  // does not grant — closing the queue to exactly the people 0585 opened it
  // for, and now to the certificate a family attached for them to read.
  '/staff/approvals': null,
  // Ungoverned, for the same reason '/staff/leave' below is. It is a FRAME,
  // and the first row inside it is `/staff/my-attendance` — deliberately
  // ungoverned, because a teacher's own biometric record is not a module she
  // runs (0587 built `my_attendance_days()` for the phone precisely because
  // `staff_attendance_days` sits behind a key the product's own Teacher
  // template does not grant). It carried `attendance`, which made `_guard`
  // answer "Not your screen" to the hub and `_mod(...)` drop the Attendance
  // tile, so an accountant, a clerk or a driver had no door to the one row on
  // it that is theirs — while the web shows every staff member "My
  // attendance" on their dashboard. The rows inside are drawn only when their
  // own destination opens (`_StaffHub`), so opening the frame exposes nothing.
  '/staff/attendance': null,
  // The Communication hub: messages, notice board and forms, as the web's
  // one Communication module. Each row also asks its own key.
  '/staff/communication': 'communication',
  '/staff/comms': 'communication',
  // The board is the same module and the same grant: a school that lets
  // somebody read its communication lets them read its notices.
  '/staff/notices': 'communication',
  '/staff/comms/approvals': 'communication',
  // Composing IS the write, so the screen behind this one additionally checks
  // `communication:edit` and says so — this guard only answers `view`, and a
  // read-only visitor who reached the composer from a back stack would
  // otherwise fill the whole form in before the save refused it. The same
  // division the web makes: `requirePage('communication')` for the mailbox,
  // `canEdit(...)` before `/communication/compose` will render.
  '/staff/comms/new': 'communication',
  '/staff/notices/new': 'communication',
  '/staff/fees': 'fees',
  // The same grant the web's form builder sits behind: a form is something
  // the school SENDS, and sending is `communication`. Not `admissions`,
  // which the tile's glyph might suggest — the glyph is borrowed from the
  // parent portal's Forms tile and says nothing about who may open it.
  '/staff/forms': 'communication',
  // There is deliberately no '/staff/counter'. Taking a payment is a web-only
  // act: a parent pays online from this app, but a member of staff collecting
  // money does it at the browser, where the receipt, the counter session and
  // the audit trail live. The screen was removed rather than gated, so there
  // is no door to grant by accident.
  '/staff/frontdesk': 'front_office',
  // A frame, not a screen — and the reason it is ungoverned is 0584's own.
  // It held `leave_management`, the key HR holds to ADMINISTER leave, while
  // the first thing inside it is `/staff/my-leave`, deliberately ungoverned
  // because applying for your own leave is not administering the module. So
  // the Leave tile answered "Not your screen" to every teacher, and the one
  // screen she was meant to reach was behind the door she could not open.
  // Each row inside carries its own grant and says so — see `_StaffHub`.
  '/staff/leave': null,
  '/staff/library': 'library',
  '/staff/exams': 'exams',
  '/staff/marks': 'exams',
  '/staff/remarks': 'exams',
  // Her OWN payslips, not the school's payroll — ungoverned for exactly the
  // reason 0587 exists.
  //
  // This carried 'payroll', the module key HR holds to RUN the payroll, and
  // 0587 says in as many words that `payroll_items` sits behind that key
  // "neither given to a Teacher by the starting role template". So the
  // migration written so that a teacher could read her own net pay was wired
  // to a door only HR can open: `_mod()` dropped the Payroll tile from her
  // launcher and `_guard` answered "Not your screen" to the route. The screen
  // behind it reads `my_payslips()` and nothing else — a definer with no staff
  // argument, where `iam.current_staff_id()` IS the authorisation — so there
  // is no row here that is not the caller's own, exactly like
  // '/staff/my-attendance' below.
  '/staff/payroll': null,
  // Calendar & Events. The web's menu entry asks for the `timetable` grant
  // (`navigation.ts`), so this does too, and the dock tab goes with it. The
  // reminders, notes and date-sheet papers are app-only extras
  // (`web_parity.dart`).
  '/staff/planner': 'timetable',
  '/staff/register': 'attendance',
  // NOT the `settings` module key. The web's `settings` grant governs the
  // school's configuration — roles, subjects, localisation. THIS screen is
  // the person's own: change my password, my theme, the version, and sign
  // out. Gating it put the only sign-out door behind a module grant, so a
  // teacher without it was signed in with no way back out.
  '/staff/settings': null,
  '/staff/staff': 'staff',
  // The staffroom's register, read-only. `staff`, not `attendance`, for the
  // web's own reason (`/attendance/staff` calls `requirePage('staff')`): when
  // a colleague arrived is a staff record, and a class teacher who marks the
  // children's register has no business reading the staffroom's times. The
  // tables behind it — `staff_attendance_days` and the school's own staff
  // statuses — sit behind the same key.
  '/staff/staff-attendance': 'staff',
  '/staff/students': 'students',
  '/staff/tickets': 'helpdesk',
  // 0644. `view` opens it; `edit` hands work out; `approve` is oversight of
  // every task in the school. The two `edit`/`approve` halves are asked of
  // the task itself (`task_setup`, `task_detail`), not of this map.
  '/staff/tasks': 'tasks',
  // The web's address, which a task push's `/tasks/<id>` link reduces to.
  '/tasks': 'tasks',
  '/staff/transport': 'transport',
  // A teacher's own record, not a module she runs.
  '/staff/my-attendance': null,
  // Punching your OWN attendance with your face (0646), ungoverned for the
  // same reason: every call behind it is a definer keyed on
  // `iam.current_staff_id()`, and the screen draws nothing for a login that
  // is not staff or a school that has not switched faces on.
  '/staff/face-attendance': null,
  '/staff/my-leave': null,
};

/// The key governing a route, or null when the route is ungoverned.
String? pageKeyForRoute(String route) => routePageKeys[route];

/// A person's search text, as an `ilike` operand — quotes included.
///
/// The web's `src/lib/db/filter-text.ts`, ported verbatim, and for the reason
/// that file was written: `.or()` takes a filter EXPRESSION, and the comma,
/// the bracket and the dot in it are PostgREST's own grammar. Interpolating
/// raw text — which both directory searches in this file did — means a search
/// for `Kumar, R` sends a tree PostgREST cannot parse:
///
///     400  PGRST100  failed to parse logic tree
///
/// and a caller that answers that with its empty state tells the teacher the
/// school has no such child. It reports an absence, which is worse than
/// reporting a failure.
///
/// Double quotes are the mechanism PostgREST documents: inside them a comma, a
/// bracket, a dot and a `%` are literal. Only `"` and `\` must go, because
/// they would end the quoted string. `*` is DROPPED rather than quoted — it
/// survives quoting as an `ilike` wildcard, so `a*b` would match far more than
/// the person typing it meant.
String likeOperand(String raw, {int maxLength = 80}) {
  var clean = raw
      .replaceAll(RegExp(r'["\\*]'), '')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
  if (clean.length > maxLength) clean = clean.substring(0, maxLength);
  return '"%$clean%"';
}

/// Routes that are a frame around several governed screens.
///
/// `/communication` holds the notice board and the delivery log, which carry
/// one grant each. The frame opens when the login may open EITHER half, and
/// the screen itself drops the half it has no grant for — mapping it to one
/// page key would have shut a parent granted only messages out of their own
/// post, and mapping it to null would have put an empty screen behind a tile
/// nobody may open.
const Map<String, List<String>> routeShellPageKeys = {
  '/communication': ['parent_notices', 'parent_messages'],
};

/// Routes that ONE screen serves on both sides of the product, and whose
/// grant is therefore a different key depending on which side is asking.
///
/// `/chat` is the only one. It was mapped to `parent_chat` flat, with no role
/// branch — and `parent_chat` is seeded on the parent role alone (0133), so
/// `grants['parent_chat']` is simply absent for a Teacher, an Accountant or
/// the front desk. The Chat tile vanished from the staff launcher and the
/// guard answered "Not your screen", leaving the messenger — a headline
/// feature — open to admins only, who get in through the bypass. The web
/// keys the same screen on `communication_chat` for staff
/// (`src/app/(dashboard)/chat/page.tsx`) and hard-codes the portal build for
/// a family; this is that pair, in the one place that decides.
const Map<String, ({String portal, String staff})> routeSidedPageKeys = {
  '/chat': (portal: 'parent_chat', staff: 'communication_chat'),
};

/// The grant decision itself, with nothing around it: no session, no
/// singleton, no demo shell. `AppState.can()` adds those; this is the part
/// that has to agree with the web's `can()` and the database's `can_do()`,
/// so it is kept separate and tested directly against real role maps.
///
/// Order is load-bearing and matches the web exactly: admin bypass first,
/// then `view`, then the specific action. Every action other than `view`
/// additionally requires `view` — you cannot export a page you cannot open.
bool evaluateGrant({
  required String role,
  required Map<String, Map<String, bool>> grants,
  required String? page,
  String action = 'view',
}) {
  if (page == null) return true;
  if (role == 'admin' || role == 'super_admin') return true;

  final g = grants[page];
  if (g == null || g['view'] != true) return false;
  return switch (action) {
    'view' => true,
    'edit' => g['edit'] == true,
    'approve' => g['approve'] == true,
    'export' => g['export'] == true,
    'print' => g['print'] == true,
    _ => false,
  };
}

class AppState extends ChangeNotifier {
  AppState._();
  static final AppState I = AppState._();

  /// Set by main() once Supabase.initialize succeeded.
  bool supabaseReady = false;
  // ---- several logins, signed in at once -----------------------------------
  //
  // The chooser at sign-in picked ONE workspace and the rest of the app
  // forgot the others existed: a mother who is also a teacher had to sign out
  // of one to reach the other, and an alert arriving for the account she was
  // not in reached nothing at all. Every signed-in account stays live here.
  //
  // "Signed in" means signed in until somebody taps Sign out, for every
  // account on the phone: the vault in `sessions.dart` keeps each account's
  // refresh token across restarts, nothing here is on a timer, and a failed
  // refresh is treated as a network to retry rather than as a sign-out.

  /// The showroom's two-workspace family — "Explore with demo data" only.
  /// Shown when no real account is signed in on this phone.
  final _demoAccounts = <Account>[
    Account('ac-parent', 'PS', 'Priya Sharma', 'Parent',
        'Greenwood High School', 'Aarav (V A) · Myra (LKG A)', '/home', 1),
    // Two approvals landed on the teacher while the parent shell was open.
    // Before this they reached nothing — the account was not running.
    Account('ac-staff', 'SN', 'Sunita Nair', 'Staff',
        'Greenwood High School', 'Class teacher V A · Maths IV–VII', '/staff', 2,
        unread: 2),
  ];

  /// Which of the showroom pair is being looked at. A real sign-in is indexed
  /// by identity instead — see [accountIndex].
  int _demoIndex = 0;

  /// Every real login signed in on this phone, in the order they were added.
  final _signed = <SavedAccount>[];

  /// `auth.users.id` of the one the Supabase client is holding.
  String? _activeId;

  /// True once the vault has been read, so the splash cannot decide where to
  /// go while the answer is still coming.
  bool accountsLoaded = false;

  /// A stored account whose token could not be exchanged yet — almost always
  /// a dead network at start-up. The person stays signed in; the shell says
  /// it is reconnecting and tries again.
  bool sessionOffline = false;

  /// A token exchange is in flight: a cold start restoring, or a switch.
  bool sessionBusy = false;

  List<SavedAccount> get savedAccounts => List.unmodifiable(_signed);

  /// How many logins may be signed in on one phone at once.
  ///
  /// Each one costs a live refresh token in the vault, a `device_tokens` row
  /// per school it opens, and its own slice of the alert store — and every
  /// one of them is a session that stays valid until somebody signs it out
  /// by hand. Ten is generous for the case this exists for (a teacher who is
  /// also a parent, at one or two schools) and is a ceiling rather than a
  /// target: a phone quietly accumulating twenty live sessions is a lost
  /// phone with twenty schools on it.
  static const maxAccounts = 10;

  /// Room for another login. A row already on the phone signing in again —
  /// the `needsPassword` case — does not need a slot and is never refused.
  bool get canAddAccount => _signed.length < maxAccounts;

  int get accountSlotsLeft => (maxAccounts - _signed.length).clamp(0, maxAccounts);

  /// Is this user id already on the phone? Re-authenticating one of these
  /// takes no slot.
  bool holdsAccount(String userId) => _signed.any((a) => a.id == userId);

  /// The sentence a refusal shows. Named once so the login screen, the
  /// switcher and the guard below cannot drift apart.
  static const accountsFullMessage =
      'This phone is already holding $maxAccounts signed-in accounts — the most '
      'it will keep. Sign one out from Accounts to make room for another.';

  SavedAccount? get activeSaved {
    if (_signed.isEmpty) return null;
    final i = _signed.indexWhere((a) => a.id == _activeId);
    return i < 0 ? _signed.first : _signed[i];
  }

  /// Is anybody signed in? Deliberately NOT "does the client hold a session":
  /// offline, or mid-refresh, there is no session and the answer is still yes.
  bool get isSignedIn => session != null || _signed.isNotEmpty;

  /// The showroom — "Explore with demo data". No session AND no account on
  /// the phone; the two are mutually exclusive.
  bool get isShowroom => session == null && _signed.isEmpty;

  /// What the switcher lists: the real accounts when there are any, the
  /// showroom pair otherwise.
  List<Account> get accounts => _signed.isEmpty
      ? [for (final a in _demoAccounts) a..unread = unreadFor(a.id)]
      // `unread` is the count of this account's own waiting alerts, read off
      // the store rather than off a counter — `SavedAccount.unread` was
      // incremented by nothing at all, so "waiting elsewhere" was always 0
      // under a real login however much had arrived.
      : [for (final a in _signed) a.toAccount()..unread = unreadFor(a.id)];

  /// The door this session is actually standing in.
  ///
  /// `activeDoor` is only set when the server reports the session PINNED —
  /// and `refreshDoors()` overwrites whatever `enterDoor` set locally with
  /// that answer, so a moment after walking through a door the app could no
  /// longer say which one it was in and every row lost its tick. When the
  /// server will not say, the session itself does: it resolved to one school
  /// and one shell, and that is a door in the list.
  Door? get standingDoor {
    if (activeDoor != null) return activeDoor;
    final id = liveSchoolId;
    if (id == null || id.isEmpty) return null;
    /*
      A session that has not entered a door is not standing in one.

      Everything below reads the role to pick between this school's doors,
      and for an UNPINNED session that role is `profiles.role` — one value
      per login, which is exactly what cannot tell a staff door from a
      parent door at the same school. Answering from it put a
      teacher-and-parent into whichever shell her last sign-in anywhere
      happened to name, and silently: `mustChooseDoor` was false, so the
      chooser she was owed never opened. The browser never guesses here —
      `(chooser)/choose-school` lists every door and lets the role decide
      only which row is TICKED — and neither does this now.

      The fallback still earns its place for a pinned session, which is the
      case it was written for: offline, on a build with no portal host, and
      in the moment between `enterDoor` and the next session read, where the
      role IS this session's own.
    */
    if (!sessionPinned) return null;
    // The role says which SIDE of the product this session is on and no more
    // than that. It cannot tell a pupil's door from their guardian's: a
    // student login's `profiles.role` is 'parent' too, because
    // `activate_membership` writes the coarse role and the web depends on it
    // (`enter-door.ts`). So the fallback narrows to the family doors or the
    // staff ones and then insists on there being exactly one.
    //
    // Exactly one, not the first: a login holding both a parent and a student
    // door at one school — a pupil who is also a guardian's account, which
    // `listDoors` builds independently on purpose — is a session this app
    // genuinely cannot place from the role. Guessing would tick the wrong row
    // in the switcher and open the wrong portal; answering null sends them to
    // the chooser, which is the question they are owed. `mobileSessionState`
    // resolves it the same way and in the same order.
    final family = roleKey == 'parent' || roleKey == 'student';
    Door? only;
    for (final d in doors) {
      if (d.schoolId != id || d.isFamily != family) continue;
      if (only != null) return null;
      only = d;
    }
    return only;
  }

  /// Everywhere this phone can go, as one list.
  ///
  /// The live login contributes one row per door it holds — a teacher who is
  /// also a parent at the same school is two places, and `doors.dart` says
  /// why that is not one. Every OTHER login contributes a single row: this
  /// phone knows their last-known school from the vault and nothing more,
  /// because enumerating another login's memberships needs that login's own
  /// token.
  List<SwitchTarget> get switchTargets {
    final out = <SwitchTarget>[];
    final saved = _signed;
    for (final (i, a) in accounts.indexed) {
      final live = i == accountIndex;
      final needs = i < saved.length && saved[i].needsPassword;
      if (live && doors.length > 1) {
        for (final d in doors) {
          out.add(SwitchTarget(
            key: '${a.id}:${d.schoolId}:${d.kind}',
            initials: a.initials,
            name: a.name,
            school: d.schoolName,
            roles: d.subtitle,
            kindLabel: d.kindLabel,
            // `isFamily`, not `isParent`. A student door is not a staff door,
            // and read through `isParent` it was drawn as one — a colleague's
            // tint and a "Staff" pill on a pupil's own row.
            isStaff: !d.isFamily,
            hueShift: d.isFamily ? 1 : 2,
            current: d.sameAs(standingDoor),
            accountIndex: i,
            door: d,
          ));
        }
        continue;
      }
      out.add(SwitchTarget(
        key: a.id,
        initials: a.initials,
        name: a.name,
        school: a.school.isEmpty ? schoolName : a.school,
        roles: live && roleNames.isNotEmpty ? roleNames.join(' · ') : a.sub,
        kindLabel: a.role,
        isStaff: a.isStaff,
        hueShift: a.hueShift,
        current: live,
        accountIndex: i,
        unread: live ? 0 : a.unread,
        needsPassword: needs,
      ));
    }
    return out;
  }

  /// Step to one row of [switchTargets] — whichever of the two acts it is.
  /// Returns null on success, else a sentence to show.
  Future<String?> goTo(SwitchTarget t) async {
    if (t.current) return null;
    if (t.accountIndex != accountIndex) {
      final err = await switchAccount(t.accountIndex);
      if (err != null) return err;
    }
    final d = t.door;
    // Compared against `standingDoor` for the reason `mustChooseDoor` is:
    // `activeDoor` is null whenever the server did not NAME a pin, which is
    // always — so a tap on the row the switcher had already ticked re-entered
    // the door it was in, resetting the whole store for nothing.
    if (d != null && !d.sameAs(standingDoor)) return enterDoor(d);
    return null;
  }

  int get accountIndex {
    if (_signed.isEmpty) return _demoIndex;
    final i = _signed.indexWhere((a) => a.id == _activeId);
    return i < 0 ? 0 : i;
  }

  /// Who is ACTUALLY signed in, from `my_page_session()`.
  ///
  /// The showroom list is a fixture. A real session is one person in one
  /// school, and every header in both shells reads `account` — so until this
  /// existed an administrator signing in was greeted "Good morning, Priya"
  /// under a school she had never heard of.
  Account? liveAccount;

  /// Falls back to the vault before the fixtures: offline, and in the moment
  /// just after a switch, the saved row is who this is — printing the
  /// showroom's Priya there would be a lie, not a placeholder.
  Account get account =>
      liveAccount ??
      activeSaved?.toAccount() ??
      _demoAccounts[_demoIndex.clamp(0, _demoAccounts.length - 1)];

  /// Initials from a full name: "Ravi Kulkarni" → "RK", "Madonna" → "MA".
  static String initialsOf(String name) {
    final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) {
      return parts.first.substring(0, parts.first.length >= 2 ? 2 : 1).toUpperCase();
    }
    return (parts.first[0] + parts.last[0]).toUpperCase();
  }

  /// Alerts waiting in the accounts this login is NOT currently looking at.
  /// The switcher carries this, so a fee reminder landing on the parent side
  /// is visible from the staff side rather than silently queuing.
  int get unreadElsewhere => [
        for (final (i, a) in accounts.indexed)
          if (i != accountIndex) a.unread,
      ].fold(0, (x, y) => x + y);

  // ─────────── the vault: read, write, restore ───────────

  Future<void> _persistAccounts() =>
      SessionStore.save(_signed, _activeId ?? activeSaved?.id);

  /// Read the accounts back. Fast — a preferences read, no network — so the
  /// splash can await it before it decides between a shell and the login.
  Future<void> loadSavedAccounts() async {
    final stored = await SessionStore.load();
    _signed
      ..clear()
      ..addAll(stored.accounts);
    _activeId = stored.activeId;

    // A session `Supabase.initialize` restored that the vault has never seen:
    // an app updated from a build that had no vault. Adopt it rather than
    // make the person sign in again to be enrolled.
    final live = session;
    if (live != null && !_signed.any((a) => a.id == live.user.id)) {
      _signed.add(SavedAccount.fromSession(live));
      _activeId ??= live.user.id;
      await _persistAccounts();
    }

    // Offline, this is all that is known about the active account — apply it
    // so the shell, the launcher and the header are right before any RPC.
    final a = activeSaved;
    if (a != null) _applySaved(a);

    // The silencing switches live in the same store, and for the same reason:
    // a setting that does not survive a restart is not a setting.
    await loadAlertPrefs();

    accountsLoaded = true;
    notifyListeners();
  }

  /// The last-known role and grants for a saved account, used while the
  /// network is being waited on. `permsLoaded` stays false on purpose: these
  /// are remembered, not answered, and `loadPermissions()` overwrites them.
  ///
  /// [permsRemembered] is what makes them COUNT in the meantime. Only when
  /// there are grants to remember: an account the vault knows the role of but
  /// not the grants of would otherwise be refused every page, which is the
  /// opposite mistake and just as bad.
  void _applySaved(SavedAccount a) {
    if (a.roleKey.isEmpty) return;
    roleKey = a.roleKey;
    roleNames = a.roleNames;
    if (a.grants.isNotEmpty) {
      grants = a.grants;
      permsRemembered = true;
    }
    if (a.school.isNotEmpty) liveSchoolName = a.school;
  }

  /// Write back whatever this session now knows: the rotated refresh token
  /// above all. Supabase mints a new one on every refresh and invalidates the
  /// old, so missing one of these is what would eventually lock an account
  /// out — hence it is called from the auth stream as well.
  Future<void> _rememberSession(Session? s) async {
    if (s == null) return;
    final token = s.refreshToken;
    if (token == null || token.isEmpty) return;
    final i = _signed.indexWhere((a) => a.id == s.user.id);
    if (i < 0) {
      // The backstop. `_refuseIfFull` turns a sign-in away at the door with
      // a sentence; this is here so no other path — a restored session, a
      // token refresh for a login that was removed — can slip an eleventh
      // row into the vault silently.
      if (!canAddAccount) {
        debugPrint('not keeping ${s.user.id}: the phone holds $maxAccounts');
        return;
      }
      _signed.add(SavedAccount.fromSession(s));
    } else {
      _signed[i]
        ..refreshToken = token
        ..email = s.user.email ?? _signed[i].email
        ..needsPassword = false;
    }
    _activeId = s.user.id;
    await _persistAccounts();
  }

  /// Fold what `loadPermissions()` just learned into the active row, so the
  /// switcher and an offline start have a name, a school and a role to show.
  Future<void> _rememberIdentity() async {
    final a = activeSaved;
    if (a == null) return;
    a
      ..name = liveAccount?.name ?? a.name
      ..school = liveSchoolName ?? a.school
      ..sub = roleNames.isEmpty ? a.sub : roleNames.join(' · ')
      ..roleKey = roleKey.isEmpty ? a.roleKey : roleKey
      ..roleNames = roleNames.isEmpty ? a.roleNames : roleNames
      ..grants = grants.isEmpty ? a.grants : grants;
    await _persistAccounts();
  }

  /// Refuse an eleventh login, and put the phone back how it was.
  ///
  /// The check cannot happen before the password is checked — the server is
  /// the only party that knows WHICH login these credentials are, and a login
  /// already on this phone re-authenticating takes no slot. So it happens at
  /// the first moment the id is known, and the session that was just minted
  /// is handed back: the account that was open before is restored, rather
  /// than the person being dropped into a half-signed-in state.
  Future<String?> _refuseIfFull(String? newUserId, String? previousId) async {
    if (newUserId == null) return null;
    if (holdsAccount(newUserId) || canAddAccount) return null;

    final previous =
        _signed.where((a) => a.id == previousId).firstOrNull ?? activeSaved;
    try {
      await client?.auth.signOut();
    } catch (e) {
      debugPrint('backing out of an over-limit sign-in failed: $e');
    }
    _resetLiveData();
    if (previous != null) {
      _activeId = previous.id;
      _applySaved(previous);
      // Best effort: if this cannot be re-established the person is still
      // signed in on the vault and the splash will restore them.
      await _adopt(previous);
    }
    notifyListeners();
    return accountsFullMessage;
  }

  /// Hear about every token the client gets, from wherever it got it.
  ///
  /// Two things ride on this. A refreshed token is written back, so the vault
  /// never goes stale. And a `signedOut` the app did not ask for — which
  /// gotrue also emits when a refresh fails — is answered by trying to get
  /// the session back, NOT by forgetting the account.
  /// `Supabase.initialize` has finished — possibly long after the first frame
  /// (see main()). Everything that needs a client starts here rather than at
  /// start-up, so a slow init delays the session rather than losing it.
  void markSupabaseReady() {
    if (supabaseReady) return;
    supabaseReady = true;
    startAuthWatch();
    startRealtime();
    notifyListeners();
    if (_signed.isNotEmpty) unawaited(ensureActiveSession());
  }

  void startAuthWatch() {
    final c = client;
    if (c == null || _authSub != null) return;
    _authSub = c.auth.onAuthStateChange.listen((data) {
      final s = data.session;
      switch (data.event) {
        case AuthChangeEvent.signedIn:
        case AuthChangeEvent.tokenRefreshed:
        case AuthChangeEvent.initialSession:
        case AuthChangeEvent.userUpdated:
          if (s != null) {
            sessionOffline = false;
            unawaited(_rememberSession(s));
          }
        case AuthChangeEvent.signedOut:
          if (!_signingOut && _signed.isNotEmpty) {
            // Not our doing. The account stays; get the session back.
            sessionOffline = true;
            notifyListeners();
            unawaited(ensureActiveSession());
          }
        default:
          break;
      }
    });
  }

  StreamSubscription<AuthState>? _authSub;

  /// True only while [signOutAccount] is running — the one sign-out that is
  /// allowed to shorten the vault.
  bool _signingOut = false;

  /// Retry a restore when the app comes back to the foreground. A phone that
  /// was offline at start-up is usually online by the time it is picked up
  /// again, and nobody should have to restart the app to get there.
  void startLifecycleWatch() {
    _lifecycle ??= AppLifecycleListener(
      onPause: () => _leftAt = DateTime.now(),
      onResume: () {
        if (_signed.isEmpty) return;
        // ── Coming back from the browser ────────────────────────────────────
        //
        // Paying online hands the family off: `_pay()` opens the checkout with
        // `LaunchMode.externalApplication`, which backgrounds the app with the
        // Fees screen still on top of it. Every parent screen reads in
        // `initState` and then only when the active child changes, there is no
        // `RefreshIndicator` anywhere in the app, and the only manual path back
        // is the "Try again" button inside the error card — which does not
        // render unless the read FAILED. So a parent who paid in the browser and
        // switched back got a screen that agreed with them: same bills, no new
        // receipt, no new online-payment row, and nothing to pull. "I paid and it
        // is not showing" is the commonest support call a school takes about
        // online fees.
        //
        // The web cannot produce this state — `/pay/<order>` is `force-dynamic`
        // and every parent fee page re-reads per request.
        //
        // Only after a REAL absence, and only the child's own record. A resume
        // fires for a permission sheet and a notification shade too, and
        // `loadChildRecord(force: true)` is six round trips; the gap is what
        // tells "came back from somewhere" from "the shade closed again".
        final left = _leftAt;
        if (left != null &&
            DateTime.now().difference(left) >= const Duration(seconds: 10)) {
          _leftAt = null;
          if (!isShowroom && (child.id ?? '').isNotEmpty) {
            unawaited(loadChildRecord(force: true));
          }
        }
        // `session == null` counts: offline, or with Supabase still starting,
        // there is no session object to ask about expiry — and that is exactly
        // the state a retry is for.
        // `!permsLoaded` counts too. A session can be perfectly valid while
        // every RPC behind it failed on a dead network — that is what an app
        // reopened after a flight looks like, and without this nothing ever
        // asked again: the shell sat on zeroes until it was force-stopped.
        if (sessionOffline ||
            session == null ||
            session!.isExpired ||
            !permsLoaded) {
          unawaited(ensureActiveSession());
        }
      },
    );
  }

  AppLifecycleListener? _lifecycle;

  /// When the app was last backgrounded, so [startLifecycleWatch] can tell a
  /// return from the browser from a notification shade being pulled down.
  DateTime? _leftAt;

  /// Make sure the client is holding the active account's session.
  ///
  /// Called at every start-up and whenever a refresh is suspected to have
  /// failed. It never signs anybody out: a server that cannot be reached
  /// leaves the account in place with [sessionOffline] set.
  Future<void> ensureActiveSession() async {
    final want = activeSaved;
    if (want == null || want.needsPassword) return;
    final c = client;
    if (c == null) {
      // Supabase has not finished starting (or failed to). The account stays;
      // `markSupabaseReady` calls back here the moment there is a client.
      sessionOffline = true;
      notifyListeners();
      return;
    }

    // The client's OWN restored session is preferred over the vault's copy of
    // the token wherever it exists: Supabase rotates refresh tokens and
    // refuses a reused one, so the freshest holder of the token must be the
    // one that spends it. The vault is the fallback, not the first resort.
    final live = c.auth.currentSession;
    if (live != null && live.user.id == want.id) {
      if (!live.isExpired) {
        await _rememberSession(live);
        if (!permsLoaded && !permsLoading) {
          // Clearing the flag is `loadPermissions`'s job now: it is the call
          // that finds out whether the network is really back, and it sets
          // the flag again if it is not.
          await loadPermissions();
          await _rememberIdentity();
        } else {
          sessionOffline = false;
        }
        _afterSessionChange();
        return;
      }
      // Expired but present: a refresh, not a sign-out.
      try {
        final res = await c.auth.refreshSession().timeout(_authTimeout);
        await _rememberSession(res.session);
        sessionOffline = false;
        await loadPermissions();
        await _rememberIdentity();
        _afterSessionChange();
        return;
      } on AuthException catch (e) {
        if (_tokenIsDead(e)) {
          await _markNeedsPassword(want, e.message);
          return;
        }
        debugPrint('refresh failed, trying the stored token: ${e.message}');
      } catch (e) {
        debugPrint('refresh failed, trying the stored token: $e');
      }
    }
    await _adopt(want);
  }

  /// Hand the client a saved account's refresh token. This is what makes a
  /// switch, and a cold start, need no password.
  Future<String?> _adopt(SavedAccount a) async {
    final c = client;
    if (c == null) return 'Supabase is not configured on this build.';
    sessionBusy = true;
    notifyListeners();
    try {
      final res = await c.auth.setSession(a.refreshToken).timeout(_authTimeout);
      _activeId = a.id;
      sessionOffline = false;
      await _rememberSession(res.session);
      _applySaved(a);
      await loadPermissions();
      await _rememberIdentity();
      _afterSessionChange();
      return null;
    } on AuthException catch (e) {
      debugPrint('adopt ${a.email} failed: ${e.message}');
      if (_tokenIsDead(e)) {
        await _markNeedsPassword(a, e.message);
        return 'Your session has ended on the server — sign in again.';
      }
      sessionOffline = true;
      return e.message;
    } on TimeoutException {
      sessionOffline = true;
      return 'The server did not answer — you are still signed in; '
          'this will retry.';
    } catch (e) {
      debugPrint('adopt ${a.email} failed: $e');
      sessionOffline = true;
      return 'Could not reach the server — you are still signed in.';
    } finally {
      sessionBusy = false;
      notifyListeners();
    }
  }

  /// The ONE case an account cannot be kept signed in: the server says the
  /// refresh token is gone — the password was changed, or an administrator
  /// revoked the session. The row stays in the switcher and asks for a
  /// password; it is not deleted behind the person's back.
  Future<void> _markNeedsPassword(SavedAccount a, String why) async {
    a.needsPassword = true;
    await _persistAccounts();
    notify('Accounts', '${a.displayName} needs signing in again — $why',
        'students');
    notifyListeners();
  }

  /// The sentence a deactivated account is shown, held for the login screen.
  /// Cleared the moment anybody signs in again.
  String? deactivatedMessage;

  /// The SECOND case an account cannot be kept signed in: the school has
  /// switched the person off.
  ///
  /// Unlike [_markNeedsPassword] this does not leave a row asking for a
  /// password, because a password would not help — the account is closed, and
  /// a row that keeps asking for one reads as a bug in the app rather than as
  /// a decision the office took. The browser's answer is the same shape:
  /// `signOut()` and back to the login screen with a sentence
  /// (`src/lib/supabase/middleware.ts`).
  Future<void> _signOutDeactivated(String why) async {
    // Once per account, however many readers notice.
    //
    // There are two of them now — `loadPermissions` reading `is_active` off
    // `my_page_session`, and `refreshDoors` reading `reason: 'deactivated'`
    // off the session route — and the second runs unawaited, so they can
    // arrive together. Without this guard the second call would read
    // `activeSaved` AFTER the first had already stepped to the next login on
    // the phone, and sign a perfectly good account out as well.
    if (_signingOut) {
      deactivatedMessage = why;
      notifyListeners();
      return;
    }
    deactivatedMessage = why;
    final target = activeSaved;
    permsLoaded = false;
    permsRemembered = false;
    grants = {};
    roleKey = '';
    // `signOutAccount` is the one path allowed to shorten the vault, and it
    // already revokes the live session on the server, steps to whichever
    // other login is on the phone, and lands on '/login' when there is none.
    await signOutAccount(id: target?.id);
    notify('Accounts', why, 'students');
    notifyListeners();
  }

  /// A refresh token the server will never accept again, told apart from a
  /// network that simply did not answer. Only the first may cost an account
  /// its session.
  static bool _tokenIsDead(AuthException e) {
    final code = (e.code ?? '').toLowerCase();
    if (code.contains('refresh_token') ||
        code == 'session_not_found' ||
        code == 'user_not_found' ||
        code == 'session_expired') {
      return true;
    }
    final m = e.message.toLowerCase();
    return m.contains('refresh token') ||
        m.contains('invalid refresh') ||
        m.contains('already used') ||
        m.contains('session not found') ||
        m.contains('user not found');
  }

  /// Everything a new session has to (re)start. Split out because a cold
  /// start, a sign-in and a switch all need exactly this and used to each
  /// remember a different subset.
  void _afterSessionChange() {
    startRealtime();
    unawaited(loadLiveExamData());
    unawaited(loadGateway());
    unawaited(loadStaffBoard());
    // ── Gated, the way `_reloadForYear` already gates them ────────────────
    //
    // These two were fired unconditionally for EVERY login, parents included,
    // on every sign-in and every cold start — while the app's own year-change
    // path asks `can('fees')` and `can('admissions')` first, so the two paths
    // disagreed about the same question. Nothing leaked (both functions are
    // SECURITY INVOKER, so RLS still narrows the answer to nothing for a
    // family), but every parent sign-in ran the school's fee aggregate for
    // nothing — this project's own notes record `fees_dashboard` taking
    // 5.3–5.7s before 0568 — on the critical path of the slowest moment in the
    // app, on a two-vCPU instance, and it could leave `feesBoardError` set for
    // a login that has no fee screen to show it on. The web states the rule:
    // `canView(ctx,'fees') ? cached('fees_dashboard', …) : none()`, because a
    // class teacher's board should not pay for the fee aggregate on every page
    // load.
    //
    // Safe to ask here: every caller awaits `loadPermissions()` before this
    // runs, and a read that FAILED leaves `can()` answering true, so a grant
    // the network could not confirm still fires the read rather than losing it.
    if (can('fees')) unawaited(loadFeesDashboard());
    // So a switch made while standing ON the Admission screen refills it —
    // `initState` has already run and will not run again.
    if (can('admissions')) unawaited(loadAdmissionDashboard());
    unawaited(registerDevice());
    // The bell. Read here rather than from the Alerts screen because the
    // screen is where a notification is OPENED, not where it arrives: a
    // result published while the phone was shut has to be in the list before
    // anybody taps the bell, or the badge says nothing is waiting.
    unawaited(loadBellNotifications());
    // Drafts are keyed by login, so they are read when the login changes —
    // and emptied first, so one family's half-answered consent form cannot
    // appear under another's.
    unawaited(loadFormDrafts());
    notifyListeners();
  }

  /// Forget everything the PREVIOUS account answered.
  ///
  /// Without this a switch left the other person's children, grants, fee
  /// board and register on screen until each RPC answered again — and a
  /// screen that fails to reload would have kept them.
  void _resetLiveData() {
    // A driver in one school is nobody's driver in the next.
    transportCrew = false;
    _chatChannel?.unsubscribe();
    _chatChannel = null;
    // Which threads are quietened is a fact about one login in one school —
    // `conversation_state` is keyed `(conversation_id, profile_id)` — so it
    // cannot survive an account switch or a door change.
    _chatPrefs.clear();
    _chatPrefsAt = null;
    liveAccount = null;
    liveChildren = [];
    childIndex = 0;
    liveSheets.clear();
    liveChildLabel.clear();
    liveSchoolName = liveSchoolCode = liveSchoolId = null;
    grants = {};
    roleKey = '';
    roleNames = [];
    permsLoaded = false;
    permsRemembered = false;
    gateway = null;
    feesBoard = null;
    feesBoardError = null;
    feesFrom = feesTo = null;
    feesClassId = feesClassName = feesMode = null;
    feesCollectorId = feesCollectorName = null;
    feesFilterOptions = null;
    // The season belongs to the school that was just left. Without this, an
    // administrator of two schools stepping across kept the first one's 26
    // enquiries and its waiting candidates on screen.
    admissionBoard = null;
    admissionRecent = const [];
    admissionBoardError = null;
    attendanceBoard = null;
    pendingApprovals = 0;
    studentRecords.clear();
    // A half-filled form, and the alerts' read state, belong to the login
    // that was looking at them.
    formResponses.clear();
    formSubmitted.clear();
    formReopened.clear();
    // The staff room belongs to the school that was just left — list, records,
    // counts and the department labels alike. A teacher who is also a teacher
    // somewhere else would otherwise read the other school's establishment.
    staffDirectory = [];
    staffDirectoryError = null;
    staffOnRolls = staffWithLogin = 0;
    staffRecords.clear();
    staffRecordError = null;
    _labelMaps.clear();
    _classChoices.clear();
    studentFilter = StudentFilter.none;
    staffFilter = StaffFilter.none;
    years = [];
    activeYearId = null;
    // Doors belong to the LOGIN, and this phone holds several. Leaving them
    // would offer one person's schools to another and — worse — let a tap on
    // "Switch school or role" call `enter-door` with a school id the live
    // session has no membership in. They are read again by `loadPermissions`.
    doors = const [];
    activeDoor = null;
    // "Change at next sign-in" is about ONE login's password. Left standing
    // across an account switch it would hold the next account on a screen
    // that changes a password nobody asked it to; the session read that
    // follows every switch sets it again for the login that owns it.
    mustChangePassword = false;
    firstPassword = false;
    // Whether a session stands anywhere on purpose is a fact about THAT
    // session. Carried across a door change it would let `standingDoor`
    // answer from the role again in the one moment the role is stalest.
    sessionPinned = false;

    // ── A person's OWN record, which is the most personal thing here ──────
    //
    // This list used to stop at the line above, and everything below it was
    // cleared in exactly one place: `_forgetYearScopedData`, whose only
    // caller is `selectYear`. So an account switch — the whole reason the
    // multi-account vault exists — left the PREVIOUS login's payslips (with
    // their net pay), their punch log, their leave ledger, their `staff` row
    // behind "My profile", the school's roll and the school's calendar
    // sitting in the store. Worse, every one of those loaders bails on its
    // own `loaded` flag and every screen calls the unforced form from
    // `initState`, so a rebuild after the switch could not recover: the only
    // cure was restarting the app. A door change between two schools had the
    // same effect on the roll and the calendar.
    //
    // A year switch and an account switch want the same forgetting; it is
    // written once, there, and called from both.
    _forgetYearScopedData();
    // ...and the one thing a year switch must NOT drop, because a staff row
    // is the same row in every year of one school — but IS another person
    // entirely after a switch.
    myStaff = null;
    _myStaffId = null;
  }

  /// Step into another account that is already signed in. No password: the
  /// vault has its refresh token.
  Future<String?> switchAccount(int i) async {
    if (i < 0 || i >= accounts.length) return null;
    if (_signed.isEmpty) {
      // The showroom's two fixtures.
      if (i == _demoIndex) return null;
      _demoIndex = i;
      _demoAccounts[i].unread = 0;
      notifyListeners();
      return null;
    }
    final a = _signed[i];
    // Opening an account is what clears the count that drew you to it.
    a.unread = 0;
    if (a.id == _activeId && session != null && !(session!.isExpired)) {
      notifyListeners();
      return null;
    }
    if (a.needsPassword) return 'needs-password';
    _resetLiveData();
    _activeId = a.id;
    _applySaved(a);
    await _persistAccounts();
    notifyListeners();
    return _adopt(a);
  }

  /// The only door out. Signs ONE account out — by hand, which is the single
  /// thing that ever removes an account — and leaves every other account on
  /// the phone signed in. Returns the route to open next.
  Future<String> signOutAccount({String? id}) async {
    final target = id == null
        ? activeSaved
        : _signed.where((a) => a.id == id).firstOrNull ?? activeSaved;
    _signingOut = true;
    try {
      if (_signed.isEmpty || target == null) {
        // The showroom, or a session the vault never saw.
        await client?.auth.signOut();
        _resetLiveData();
        demoMode = true;
        return '/login';
      }

      if (target.id == _activeId || _signed.length == 1) {
        // The live one: revoke it on the server too.
        try {
          await client?.auth.signOut();
        } catch (e) {
          debugPrint('signOut call failed (forgetting locally anyway): $e');
        }
      }
      // A background account's token is only forgotten here; revoking it
      // would mean adopting it first, which would disturb the session the
      // person is actually using. It expires on the server by itself.
      _signed.removeWhere((a) => a.id == target.id);

      if (_signed.isEmpty) {
        _activeId = null;
        _resetLiveData();
        demoMode = true;
        await _persistAccounts();
        return '/login';
      }

      final next = _signed.first;
      if (target.id == _activeId) {
        _resetLiveData();
        _activeId = next.id;
        _applySaved(next);
        await _persistAccounts();
        await _adopt(next);
      } else {
        await _persistAccounts();
      }
      return next.home;
    } finally {
      _signingOut = false;
      notifyListeners();
    }
  }

  bool demoMode = true;
  RealtimeChannel? _chatChannel;

  SupabaseClient? get client => supabaseReady ? Supabase.instance.client : null;
  Session? get session => client?.auth.currentSession;

  // ---- family -------------------------------------------------------------
  static const _demoChildren = [
    Child('AS', 'Aarav Sharma', 'Class V · A'),
    Child('MS', 'Myra Sharma', 'LKG · A'),
  ];

  /// The real children behind this login, for the year being looked at.
  /// Empty until `loadLiveExamData()` answers, or when there is no session.
  List<Child> liveChildren = [];

  /// Stands in under a real login whose children have not been read, whose
  /// read failed, or which holds nobody in this year: blank rather than a
  /// name. One entry, not none, because `child` indexes into the list.
  static const _noChild = [Child('', '', '')];

  /// Live when there is anything live to show. The fixtures only in the
  /// showroom ("Explore with demo data"), so it still has a family to render.
  ///
  /// It fell back to the fixtures under a real login too, so Fees, Exams,
  /// Library, Leave, Documents, Calendar and Transport headed a real family's
  /// screens "Aarav Sharma · Class V · A" until their own read answered —
  /// for ever, when it failed or the login had no child in the year.
  List<Child> get children => liveChildren.isNotEmpty
      ? liveChildren
      : (isShowroom ? _demoChildren : _noChild);

  /// What the signed-in guardian IS to the children on this login, in place
  /// of the bare word "Parent": "Father of Aarav", "Mother of Aarav & Diya",
  /// "Father of Aarav · Guardian of Myra".
  ///
  /// Off `my_children().relation` ([Child.relation]) — the same fact the
  /// profile's Relation row prints. Null for a staff login, for the pupil's
  /// own login (who is nobody's parent), and while the children or their
  /// relation have not been read, and in the showroom, so a caller keeps its
  /// own word rather than printing half a sentence.
  String? get familyRelationLine {
    // The showroom keeps its own fixture wording: it has no relation to read.
    if (isShowroom || (roleKey != 'parent' && roleKey != 'student')) return null;
    if ((standingDoor?.isStudent ?? false) || roleKey == 'student') return null;
    if (liveChildren.isEmpty) return null;
    // Grouped by relation, in the order the children are listed.
    final byRelation = <String, List<String>>{};
    for (final k in liveChildren) {
      final r = (k.relation ?? '').trim().toLowerCase();
      if (r.isEmpty) continue;
      (byRelation[r] ??= []).add(k.first);
    }
    if (byRelation.isEmpty) return null;
    return [
      for (final e in byRelation.entries)
        '${e.key[0].toUpperCase()}${e.key.substring(1)} of ${_joinNames(e.value)}',
    ].join(' · ');
  }

  /// "Aarav", "Aarav & Diya", "Aarav, Diya & Myra".
  static String _joinNames(List<String> names) {
    if (names.length <= 1) return names.join();
    return '${names.sublist(0, names.length - 1).join(', ')} & ${names.last}';
  }

  int childIndex = 0;
  Child get child => children[childIndex.clamp(0, children.length - 1)];
  void pickChild(int i) {
    childIndex = children.isEmpty ? 0 : i % children.length;
    notifyListeners();
    // Switching the child swaps the whole record, so the new one is read the
    // moment it is chosen rather than when some screen happens to ask. A child
    // already read is served from `_liveChild` and costs nothing.
    unawaited(loadChildRecord());
    // The calendar is per-CHILD now, so it has to be re-read and not reused.
    //
    // `Portal.calendar()` joins `holiday_classes(class_id)` and drops every
    // scoped row that does not name the ACTIVE child's class, which is what
    // stopped the register showing a family every other class's events. The
    // consequence is that the cached answer belongs to whoever was selected
    // when it was fetched: a parent of two switching to the younger child kept
    // the elder's class events, and `calendarLoaded` meant nothing would ever
    // correct it. `force` is the only way past that guard — see [loadCalendar]
    // — and this is one of the two places that genuinely needs it.
    unawaited(loadCalendar(force: true));
  }

  late final childData = <ChildData>[
    // Aarav · Class V A
    ChildData(
      term: 'Term 2',
      due: 12500,
      dueBy: 'Due 15 November · Term 1 settled in full',
      fees: [
        FeeItem(
            id: 'a-tuition',
            title: 'Tuition — Term 2',
            sub: 'Class V schedule',
            amount: 9000,
            dueDate: '15 Nov',
            glyph: 'fees',
            concession: 500,
            concessionName: 'Sibling concession'),
        FeeItem(
            id: 'a-transport',
            title: 'Transport — Term 2',
            sub: 'Route 7 · Anna Nagar Gate',
            amount: 2400,
            dueDate: '15 Nov',
            glyph: 'transport'),
        FeeItem(
            id: 'a-breakage',
            title: 'Breakage charge',
            sub: 'Science lab · 12 Oct',
            amount: 1100,
            dueDate: '20 Oct',
            fine: 50),
      ],
      receipts: [
        FeeReceipt('RCP0042', 'Term 1 · Paid 12 Jul · UPI', 12500, 'UPI', '12 Jul 2026',
            [('Tuition — Term 1', 9000), ('Transport — Term 1', 2400), ('Exam fee', 1100)]),
        FeeReceipt('RCP0018', 'Admission kit · Paid 2 Jun · Card', 3200, 'Card', '2 Jun 2026',
            [('Admission kit', 3200)]),
      ],
      resultTitle: 'Term 1 Examination',
      resultPub: 'Published 28 Sep',
      examName: 'Unit Test 2 · 10–13 November',
      examNote: 'Admit slip prints from Documents once the office releases it; the full syllabus note is on Notices.',
      papers: [
        ('10 Nov', 'TUE', 'Mathematics', '9:30–11:00', 'Fractions, decimals, basic geometry'),
        ('11 Nov', 'WED', 'English', '9:30–11:00', 'Comprehension, letter writing, grammar ch. 4–6'),
        ('12 Nov', 'THU', 'EVS', '9:30–11:00', 'Our environment, water cycle, community helpers'),
        ('13 Nov', 'FRI', 'Hindi', '9:30–11:00', 'पाठ 5–8 · व्याकरण'),
      ],
      overall: 81.5,
      grade: 'A',
      rank: '4/32',
      subjects: [
        ('Mathematics', 91, 'A+', Tone.success),
        ('EVS', 84, 'A', Tone.success),
        ('English', 78, 'A', Tone.brand),
        ('Hindi', 73, 'B+', Tone.info),
      ],
      awaited: 'Unit Test 2 · runs 10–13 Nov, publishes after review',
      present: 19,
      absent: 1,
      holidays: 2,
      termPct: '95%',
      markedAt: 'marked 8:55 am',
      cal: {1:'P',2:'H',5:'P',6:'P',7:'P',8:'P',9:'F',12:'P',13:'P',14:'L',15:'P',16:'A',19:'P',20:'H',21:'P',22:'P',23:'P'},
      calNotes: {
        2: 'Gandhi Jayanti — school closed',
        9: 'Left 12:30 pm after lunch — dental appointment, father collected',
        14: 'Sick leave, approved by Mrs. D\'Souza — "Fever"',
        16: 'No leave on record — apply retroactively from the Leave page',
        20: 'Local festival holiday — school closed',
        23: 'Marked present 8:55 am by Mrs. D\'Souza',
      },
      hasBus: true,
      route: 'Route 7 · Palladam',
      stop: 'Anna Nagar Gate',
      drop: '4:10 pm',
      busNo: 'TN-39-BX-4821',
      books: [
        ('The Blue Umbrella', 'Ruskin Bond', 'Due Mon 27 Oct', Tone.success, 'On time'),
        ("Charlotte's Web", 'E. B. White', 'Due 18 Oct · 5 days over', Tone.destructive, 'Fine ₹10'),
        ('Tales of Panchatantra', '—', 'Returned 10 Oct', Tone.neutral, 'Returned'),
      ],
      libStats: ('2', '1', '₹10'),
      leaves: [LeaveReq('Fever', '14 Oct', 1)..status = 'Approved'],
      profile: [
        ('Admission no', 'ADM-2021-0114'),
        ('Date of birth', '14 Mar 2016'),
        ('Blood group', 'B+'),
        ('Class teacher', "Mrs. Rachel D'Souza"),
        ('Transport', 'Route 7 · Anna Nagar Gate'),
        ('House', 'Cauvery'),
      ],
    ),
    // Myra · LKG A
    ChildData(
      term: 'Term 2',
      due: 8200,
      dueBy: 'Due 15 November · Term 1 settled in full',
      fees: [
        FeeItem(
            id: 'm-tuition',
            title: 'Tuition — Term 2',
            sub: 'LKG schedule',
            amount: 7000,
            dueDate: '15 Nov',
            glyph: 'fees'),
        FeeItem(
            id: 'm-kit',
            title: 'Activity kit — Term 2',
            sub: 'Craft, rhymes & play material',
            amount: 1200,
            dueDate: '15 Nov',
            glyph: 'library'),
      ],
      receipts: [
        FeeReceipt('RCP0051', 'Term 1 · Paid 14 Jul · Cash', 8200, 'Cash', '14 Jul 2026',
            [('Tuition — Term 1', 7000), ('Activity kit — Term 1', 1200)]),
        FeeReceipt('RCP0022', 'Admission kit · Paid 5 Jun · UPI', 2600, 'UPI', '5 Jun 2026',
            [('Admission kit', 2600)]),
      ],
      resultTitle: 'Term 1 Assessment',
      resultPub: 'Published 30 Sep',
      examName: 'Term 2 Assessment · mid-December',
      examNote: 'LKG assesses through classroom activities — rhymes, numbers and craft observed over the week. No written papers, nothing to prepare at home.',
      overall: 88.0,
      grade: 'A+',
      rank: '—',
      subjects: [
        ('Rhymes & English', 92, 'A+', Tone.success),
        ('Numbers', 90, 'A+', Tone.success),
        ('EVS & Stories', 84, 'A', Tone.brand),
        ('Art & Craft', 88, 'A+', Tone.info),
      ],
      awaited: 'Term 2 Assessment · expected mid-December',
      present: 18,
      absent: 2,
      holidays: 2,
      termPct: '92%',
      markedAt: 'marked 9:02 am',
      cal: {1:'P',2:'H',5:'P',6:'P',7:'P',8:'L',9:'P',12:'P',13:'F',14:'A',15:'P',16:'P',19:'P',20:'H',21:'P',22:'P',23:'P'},
      calNotes: {
        2: 'Gandhi Jayanti — school closed',
        8: 'Sick leave, approved by Mrs. Joseph — "Cold & rest"',
        13: 'Went home 12:00 — unwell after lunch, mother collected',
        14: 'No leave on record — apply retroactively from the Leave page',
        20: 'Local festival holiday — school closed',
        23: 'Marked present 9:02 am by Mrs. Joseph',
      },
      hasBus: false,
      route: '',
      stop: '',
      drop: '',
      busNo: '',
      books: [
        ('The Very Hungry Caterpillar', 'Eric Carle', 'Due Fri 31 Oct', Tone.success, 'On time'),
      ],
      libStats: ('1', '0', '₹0'),
      leaves: [LeaveReq('Cold & rest', '8 Oct', 1)..status = 'Approved'],
      profile: [
        ('Admission no', 'ADM-2025-0031'),
        ('Date of birth', '2 Aug 2021'),
        ('Blood group', 'O+'),
        ('Class teacher', 'Mrs. Anitha Joseph'),
        ('Transport', 'Walker — no bus opted'),
        ('House', 'Vaigai'),
      ],
    ),
  ];

  /// The data behind every child-scoped page — always the picked child's.
  /// The fixture bundle behind the parent screens.
  ///
  /// Clamped: `children` is live now and may hold one child where the
  /// fixtures hold two, so an un-clamped index threw the moment a real
  /// family with a single child signed in.
  /* ────────────────── the child's record, live ────────────────────────── */
  //
  // `d` is what every ChildData-driven parent screen reads — fees, results,
  // attendance, transport, library and the profile rows all come off it. It
  // used to return a fixture ALWAYS, which is how a signed-in family came to
  // see their own child's name in the header and Aarav Sharma's marks under
  // it. The switch is here rather than in nine screens so the markup each one
  // already has did not have to change, and so there is one place to be sure
  // the fixture cannot leak into a real session.

  /* ── the attendance month on screen ─────────────────────────────────── */
  //
  // The register screen used to be October 2026 and nothing else: `selected`
  // started at 23, the weekday arithmetic was written around "1 Oct 2026 is a
  // Thursday", and the header said October in words. In November it showed
  // October; in April it would have shown October.
  //
  // The month is held here rather than in the screen because the read that
  // fills it is here, and because switching the child has to keep the month
  // the family was looking at rather than snapping back to today.

  // ── Whose clock decides what "this month" is ─────────────────────────────
  //
  // `DateTime.now()` is the HANDSET's wall clock, and these two defaults plus
  // the guard in `setAttendanceMonth` were the app's whole idea of the date. A
  // family abroad, or a phone left on a zone behind IST, opened the register on
  // the PREVIOUS month on the 1st, read today's already-marked day as
  // "Upcoming — the register has not reached this day yet", and could not page
  // forward into the real current month because the forward chevron is
  // disabled off this same comparison.
  //
  // The web routes every date decision through `schoolToday()` for exactly
  // this reason, and says so on the attendance page: a family travelling, or a
  // phone left on the wrong zone, must not be shown a time the school never
  // recorded. `Register.schoolToday` is that function, already ported.
  late int attendanceYear = Register.schoolToday.year;
  late int attendanceMonth = Register.schoolToday.month;

  /// The board for [attendanceYear] / [attendanceMonth], per child id.
  final _attendance = <String, AttendanceBoard>{};
  bool attendanceLoading = false;

  AttendanceBoard get attendanceBoardForChild =>
      _attendance['${child.id}-$attendanceYear-$attendanceMonth'] ??
      AttendanceBoard(month: attendanceMonth, year: attendanceYear);

  bool get attendanceMonthLoaded =>
      _attendance.containsKey('${child.id}-$attendanceYear-$attendanceMonth');

  /// Move the register a month at a time, and read what is there.
  ///
  /// Refuses to walk into the future beyond the current month — a register
  /// cannot have been taken for a day that has not happened, and a screen that
  /// pages into 2027 showing nothing reads as broken rather than as empty.
  Future<void> setAttendanceMonth(int year, int month) async {
    // The school's calendar, not the device's — see the defaults above.
    final now = Register.schoolToday;
    var y = year, m = month;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (DateTime(y, m).isAfter(DateTime(now.year, now.month))) return;
    attendanceYear = y;
    attendanceMonth = m;
    notifyListeners();
    await loadAttendanceMonth();
  }

  Future<void> loadAttendanceMonth({bool force = false}) async {
    if (isShowroom) return;
    final id = child.id;
    if (id == null || id.isEmpty) return;
    final key = '$id-$attendanceYear-$attendanceMonth';
    if (!force && _attendance.containsKey(key)) return;
    attendanceLoading = true;
    notifyListeners();
    final r = await Portal.attendance(id,
        year: attendanceYear, month: attendanceMonth);
    _attendance[key] = r.value ??
        AttendanceBoard(month: attendanceMonth, year: attendanceYear);
    if (r.error != null) childRecordError[id] = r.error!;
    attendanceLoading = false;
    notifyListeners();
  }

  /// The live record per child id, filled by [loadChildRecord].
  final _liveChild = <String, ChildData>{};

  /// Every published exam for a child, as `Portal.results` read it.
  ///
  /// `loadChildRecord` kept `board.exams.first` and flattened it into the
  /// scalar `ChildData` fields, so the whole list — one
  /// `my_child_result_summary` round trip per exam, already paid for — was
  /// discarded. The web renders a panel per exam with a count badge and an
  /// "Exam by exam" trail of the last eight; the phone showed one, and the
  /// moment a school released a second exam the first became unreachable.
  final _liveResults = <String, ResultsBoard>{};

  /// The whole results board for the child on screen: the showroom has none,
  /// so it answers empty and the fixture's flat fields still drive the demo.
  ResultsBoard get resultsBoard =>
      _liveResults[child.id ?? ''] ?? ResultsBoard.empty;

  /// Which child ids are being read right now, so a rebuild during the read
  /// does not fire a second one.
  final _childLoading = <String>{};

  /// Whether the child on screen has been read yet. The screens use this to
  /// tell "still loading" from "the school holds nothing", which otherwise
  /// look identical and turn a slow network into a blank record.
  bool get childRecordLoaded =>
      isShowroom || _liveChild.containsKey(child.id ?? '');

  bool get childRecordLoading => _childLoading.contains(child.id ?? '');

  /// What went wrong reading it, if anything.
  final childRecordError = <String, String>{};

  /// One child's whole portal record, in one wave.
  ///
  /// Every part is optional and none of them fails the others: a school with
  /// no library answers an empty library and still has results, and a results
  /// read that times out still leaves the attendance calendar drawn. The
  /// alternative — one await chain — makes the slowest module decide whether
  /// the page renders at all.
  Future<void> loadChildRecord({bool force = false}) async {
    if (isShowroom) return;
    final kid = child;
    final id = kid.id;
    if (id == null || id.isEmpty) return;
    if (!force && (_liveChild.containsKey(id) || _childLoading.contains(id))) {
      return;
    }
    _childLoading.add(id);
    notifyListeners();

    // The SCHOOL's month, for the same reason `attendanceYear` is: the key
    // seeded below has to be the key `attendanceBoardForChild` then looks up,
    // and a handset an hour the wrong side of midnight on the 1st would seed
    // one month and read another — a free read thrown away and a register that
    // opens empty.
    final now = Register.schoolToday;
    // All six at once. They were awaited one after another, so the home
    // screen waited for the SUM of six round trips instead of the slowest.
    // Every `Portal` read catches its own failure and answers a `Loaded`, so
    // one module failing still cannot fail the others.
    final (results, attendance, transport, library, profile, feeCard) = await (
      Portal.results(id),
      Portal.attendance(id, year: now.year, month: now.month),
      Portal.transport(id),
      Portal.library(id),
      Portal.profile(id),
      Portal.fees(id),
    ).wait;
    // The register screen reads this cache directly so it can page months;
    // seeding it here means opening the screen on the current month is free.
    _attendance['$id-${now.year}-${now.month}'] =
        attendance.value ?? AttendanceBoard(month: now.month, year: now.year);

    final board = results.value ?? ResultsBoard.empty;
    // Every exam the school has released, newest first — kept whole, because
    // the Results screen has an exam picker and a term-on-term trail to draw
    // from it. Only `.first` used to survive this line, so the moment a
    // second exam was published the earlier term became unreachable from the
    // phone although its marks had already been fetched and thrown away.
    _liveResults[id] = board;
    final exam = board.exams.isEmpty ? null : board.exams.first;
    final att = attendance.value ?? AttendanceBoard.empty;
    final ride = (transport.value ?? const <TransportRide>[]).firstOrNull;
    final lib = library.value ?? LibraryBoard.empty;

    /*
     * What the school is still demanding: the OPEN challans' own total.
     *
     * This was `(fc.billed - fc.paid)`, and `FeesBoard.paid` carries the
     * instruction not to do that in its own doc comment — "two different
     * registers … never to be subtracted from [billed]". A bill is a demand
     * somebody chose to raise and a receipt is money the office acknowledges;
     * the web states the rule on `/parent/fees/bills` having measured the
     * contradiction on a real family, ₹13,500 beside ₹28,550.
     *
     * The subtraction was not merely unprincipled here, it was double
     * counting. `billed` is now the `issued` challans ALONE — a slip the
     * family has paid is no longer `issued`, and neither is a cancelled or a
     * superseded one — so the payment has already left the left-hand side,
     * and taking the year's receipts off it again removed it twice. A family
     * with one live ₹5,000 bill and ₹28,800 of receipts behind them came out
     * at nothing owed, and the one live demand vanished off the tile.
     *
     * So: one register, no arithmetic across the join, and the same figure
     * the web prints as "Total due". Null when the read failed, which is not
     * a zero — see `ChildData.owing`. The clamp stays only because `amount`
     * is a free numeric column and a negative challan is somebody's typo, not
     * a credit this tile may act on.
     */
    final fc = feeCard.value;
    final owing = fc?.billed.round().clamp(0, 1 << 31);

    _liveChild[id] = ChildData(
      // `fees` stays empty: `FeeItem` is a BILLABLE LINE with a head, a due
      // date, a concession and a fine on it, and `fee_challans` carries no
      // such breakdown per line that this app may read. The figure the Home
      // tile needs is the total, and that is `owing` below — read, not
      // assumed.
      term: '',
      due: owing ?? 0,
      dueBy: '',
      owing: owing,
      fees: const [],
      receipts: const [],

      resultTitle: exam?.examName ?? '',
      resultPub: exam?.publishedLabel ?? '',
      grade: exam?.grade ?? '—',
      rank: exam?.rankLabel ?? '—',
      awaited: board.isEmpty
          ? 'Nothing has been published yet.'
          : (exam != null && exam.subjects.isEmpty
              ? 'No marks on this one yet.'
              : ''),
      // NOT `/ 100`. `my_child_result_summary.percent` is already a 0-100
      // figure — see `ChildData.overall`.
      overall: exam?.percent ?? 0,
      subjects: [
        for (final s in exam?.subjects ?? const <SubjectMark>[])
          (s.subject, s.percent.round(), s.absent ? 'Absent' : '${marks0(s.scored)}/${marks0(s.max)}', s.tone),
      ],
      subjectLines: [
        for (final s in exam?.subjects ?? const <SubjectMark>[])
          SubjectLine(
            subject: s.subject,
            // A graded subject arrives with max 0 and no mark at all; passing
            // the mark through as given is what lets the row say so instead
            // of printing a red "0/0". See [SubjectLine].
            scored: s.max <= 0 ? null : s.scored,
            max: s.max,
            absent: s.absent,
            // 0352's letter, which used to be read and dropped on the floor:
            // `SubjectMark` had nowhere to put it, so a graded row said
            // "graded by the teacher" without naming what the teacher gave.
            // It carries `grade` now, so the row can say "A".
            grade: s.grade ?? '',
            tone: s.max <= 0 ? Tone.info : s.tone,
          ),
      ],

      present: att.present,
      absent: att.absent,
      holidays: att.holidays,
      termPct: att.termPct,
      markedAt: att.markedLabel,
      cal: att.marks,
      calNotes: att.notes,

      hasBus: ride != null,
      route: ride == null
          ? ''
          : [ride.route, if (ride.vehicle.isNotEmpty) ride.vehicle].join(' · '),
      stop: ride == null
          ? ''
          : [ride.stop, if (ride.pickup != null) ride.pickup!].join(' · '),
      drop: ride?.drop ?? '',
      busNo: ride?.vehicle ?? '',

      books: [
        for (final l in lib.current)
          (l.title, l.code, l.dueLabel, l.tone, l.renewals > 0 ? 'Renewed ${l.renewals}×' : ''),
      ],
      libStats: (
        '${lib.current.length}',
        '${lib.overdue}',
        lib.fineDue == 0 ? '₹0' : rupees(lib.fineDue),
      ),

      // Leave is read by its own screen through `LeaveData`, which has been
      // live since the leave work. Nothing to mirror here.
      leaves: [],
      profile: profile.value ?? const [],
    );

    final failure = results.error ??
        attendance.error ??
        transport.error ??
        library.error ??
        profile.error;
    if (failure != null) {
      childRecordError[id] = failure;
    } else {
      childRecordError.remove(id);
    }

    _childLoading.remove(id);
    notifyListeners();
  }

  /// The child's record: live under a real session, the fixture in the
  /// showroom, and NEVER the fixture under a real session.
  ///
  /// A signed-in family whose read has not landed yet gets an empty record
  /// rather than somebody else's — `childRecordLoaded` is how the screens
  /// tell that apart from a school that holds nothing.
  ChildData get d {
    if (isShowroom) {
      return childData[childIndex.clamp(0, childData.length - 1)];
    }
    return _liveChild[child.id ?? ''] ?? _emptyChild;
  }

  static final _emptyChild = ChildData(
    term: '',
    due: 0,
    dueBy: '',
    fees: const [],
    receipts: const [],
    resultTitle: '',
    resultPub: '',
    overall: 0,
    grade: '—',
    rank: '—',
    subjects: const [],
    awaited: '',
    present: 0,
    absent: 0,
    holidays: 0,
    termPct: '—',
    markedAt: '',
    cal: const {},
    hasBus: false,
    route: '',
    stop: '',
    drop: '',
    busNo: '',
    books: const [],
    libStats: ('0', '0', '₹0'),
    leaves: const [],
    profile: const [],
  );

  // ---- fees ---------------------------------------------------------------

  // ---- staff register -----------------------------------------------------
  final reg = <RegRow>[
    RegRow('AS', 'Aarav Sharma', 'Roll 1', 'P'),
    RegRow('DK', 'Diya Krishnan', 'Roll 2', 'P'),
    RegRow('FH', 'Farhan Hussain', 'Roll 3', 'A'),
    RegRow('IV', 'Ishaan Verma', 'Roll 4', 'P'),
    RegRow('KN', 'Kavya Nair', 'Roll 5 · came late Tue', 'L'),
    RegRow('MR', 'Meera Raghavan', 'Roll 6', 'P'),
    RegRow('RP', 'Rohan Pillai', 'Roll 7', 'P'),
    RegRow('ZA', 'Zara Ahmed', 'Roll 8 · leave approved', 'A'),
  ];
  bool regSubmitted = false;
  int get regPresent => reg.where((r) => r.state != 'A').length;
  /// The move a teacher makes every morning: everyone is here, then correct
  /// the two who are not. Cycling eight rows one tap at a time was the only
  /// way to mark a register.
  void markAllPresent() {
    for (final r in reg) {
      r.state = 'P';
    }
    notifyListeners();
  }

  void cycle(RegRow r) {
    const order = ['P', 'L', 'A'];
    r.state = order[(order.indexOf(r.state) + 1) % order.length];
    notifyListeners();
  }

  void submitRegister() {
    regSubmitted = true;
    notifyListeners();
    notify('Attendance', 'V A register submitted — $regPresent/${reg.length} present', 'attendance');
  }

  // ---- a staff member's OWN attendance and leave ---------------------------
  //
  // The staff shell had the class register and the student approvals queue,
  // and nothing about the teacher standing in front of the class: no record
  // of her own days, no way to apply for her own leave, and no sight of who
  // decides it. A register is what she does TO a class; this is what the
  // school holds ABOUT her.

  /// Sunita's own October, by the same letters the student calendar uses.
  /// 'P' present · 'L' on leave · 'F' half day · 'H' holiday · 'T' late
  final staffCal = <int, String>{
    1: 'P', 2: 'H', 5: 'P', 6: 'P', 7: 'T', 8: 'P', 9: 'H',
    12: 'P', 13: 'P', 14: 'P', 15: 'L', 16: 'L', 19: 'P',
    20: 'H', 21: 'P', 22: 'T', 23: 'P',
  };

  /// When the biometric reader saw her, per day.
  final staffPunches = <int, (String, String)>{
    23: ('8:12 am', '—'),
    22: ('9:04 am', '4:38 pm'),
    21: ('8:09 am', '4:31 pm'),
    19: ('8:14 am', '4:29 pm'),
  };

  // ── Her real leave, off the grant ───────────────────────────────────────
  //
  // Held here rather than in the screen's own state because two places need
  // it: `/staff/my-leave` draws the whole thing, and the Leave tile on the
  // staff home prints how many days are left under the label. When those two
  // asked separately they disagreed — the tile read a Dart constant while the
  // screen read the database.

  /// What `my_leave_types()` and the ledger answered for this login.
  ///
  /// `StaffLeaveBoard.empty` until the first read lands; `loaded` false with
  /// `error` set is a read that failed, and `loaded` true with no kinds is the
  /// honest answer "HR has assigned you nothing". The screen tells those apart.
  StaffLeaveBoard staffLeave = StaffLeaveBoard.empty;
  bool staffLeaveLoading = false;

  /// Read it once per session unless something has changed it.
  ///
  /// `force` after an apply or a withdraw: both move a balance, and a screen
  /// that keeps showing the number from before the write is the bug this
  /// caching would otherwise introduce.
  Future<void> loadStaffLeave({bool force = false}) async {
    if (client == null || session == null) return;
    if (staffLeaveLoading) return;
    if (staffLeave.loaded && !force) return;
    staffLeaveLoading = true;
    notifyListeners();
    try {
      staffLeave = await LeaveData.loadStaff();
    } finally {
      staffLeaveLoading = false;
      notifyListeners();
    }
  }

  /// "8 casual days left", for the tile on the staff home.
  ///
  /// Falls back to the fixture's own words only in the showroom, where there
  /// is no session to ask and the tour would otherwise show a blank subtitle.
  String get staffLeaveTileSub {
    if (!isShowroom) {
      // ── A live login never reads the fixture ──────────────────────────────
      //
      // This was `if (!isShowroom && staffLeave.loaded) { … }` followed by an
      // UNCONDITIONAL read of `staffLeaveBalance['Casual']!`, so the fall-
      // through caught two live states as well as the showroom: a read that had
      // not landed yet, and a read that FAILED — `loadStaffLeave` leaves
      // `loaded` false in both. A real teacher whose leave read threw was told
      // "8 casual days left", an entitlement from a Dart constant that her
      // school may never have granted her, on the screen she goes to in order
      // to decide whether she can book the 14th.
      if (!staffLeave.loaded) {
        return staffLeave.error != null
            ? 'Could not read your balance'
            : 'Reading your balance…';
      }
      final counted = staffLeave.kinds.where((k) => k.countsTowardBalance).toList();
      if (counted.isEmpty) return 'Nothing assigned yet';
      final first = counted.first;
      return '${days1(first.available)} ${first.name.toLowerCase()} days left';
    }
    final casual = staffLeaveBalance['Casual']!;
    return '${casual.$2 - casual.$1} casual days left';
  }

  /// The three kinds of leave a school grants, with what is left of each.
  ///
  /// The SHOWROOM's three, now. "Explore with demo data" signs nobody in, so
  /// there is no grant to resolve and no ledger to read — and a tour that opens
  /// on an empty screen shows the module as broken rather than as unconfigured.
  /// Every signed-in reader goes through [staffLeave] above.
  final staffLeaveBalance = <String, (int taken, int total)>{
    'Casual': (4, 12),
    'Sick': (2, 8),
    'Earned': (0, 15),
  };

  final staffLeaves = <StaffLeave>[
    StaffLeave('SL-0042', 'Sick', '15–16 Oct', 2,
        'Viral fever — certificate attached.', 'Approved',
        decidedBy: 'Principal', note: 'Get well. Cover arranged for V A.',
        attachment: 'medical-15Oct.pdf'),
    StaffLeave('SL-0031', 'Casual', '2 Sep', 1, 'Bank work.', 'Rejected',
        decidedBy: 'Principal',
        note: 'Unit Test 1 was running that day — please re-apply for another date.'),
  ];

  int _staffLeaveSeq = 43;

  void applyStaffLeave(String kind, String dates, int days, String reason,
      {String? attachment}) {
    final ref = 'SL-${(_staffLeaveSeq++).toString().padLeft(4, '0')}';
    staffLeaves.insert(0,
        StaffLeave(ref, kind, dates, days, reason, 'Waiting', attachment: attachment));
    final b = staffLeaveBalance[kind];
    if (b != null) staffLeaveBalance[kind] = (b.$1 + days, b.$2);
    notifyListeners();
    notify('Approvals', '$ref sent — with the Principal', 'staff');
  }

  void withdrawStaffLeave(StaffLeave l) {
    if (l.status != 'Waiting') return;
    final b = staffLeaveBalance[l.kind];
    if (b != null) staffLeaveBalance[l.kind] = (b.$1 - l.days, b.$2);
    staffLeaves.remove(l);
    notifyListeners();
  }

  // ---- approvals ----------------------------------------------------------
  final approvals = <Approval>[
    Approval('ZA', 'Zara Ahmed · V A', 'Sick leave · 23–24 Oct · 2 days',
        '"Fever since last night, doctor has advised two days of rest. Certificate attached."'),
    Approval('RP', 'Rohan Pillai · V A', 'Family function · 27 Oct · 1 day', ''),
    Approval('₹', 'Receipt cancellation · RCP0067',
        '₹4,800 · keyed twice at the counter · banded: needs 2 of 2', '',
        isMoney: true),
  ];
  /// A decision, with the sentence that goes back to the family.
  ///
  /// Reject used to be a bare flag. A parent then saw "Rejected" and nothing
  /// else — no reason, nothing to answer. The note is optional on an approval
  /// and asked for on a rejection.
  void decide(Approval a, bool ok, {String note = ''}) {
    a.decision = ok ? 'ok' : 'no';
    a.note = note.trim();
    a.leave?.status = ok ? 'Approved' : 'Rejected';
    notifyListeners();
    notify('Approvals', '${ok ? 'Approved' : 'Rejected'} — ${a.title}', 'staff');
  }

  /// Within the same sitting a decision can be taken back; the audit trail
  /// keeps both, which is why this does not pretend it never happened.
  void undecide(Approval a) {
    a.decision = null;
    a.note = '';
    a.leave?.status = 'Waiting';
    notifyListeners();
  }

  // ---- leave ----------------------------------------------------------------
  void applyLeave(String reason, String dates, int days, {String? attachment, String? half}) {
    final req = LeaveReq(reason, dates, days, attachment: attachment, half: half);
    d.leaves.insert(0, req);
    approvals.insert(
      0,
      Approval(child.initials, '${child.name} · ${child.klass.replaceAll(' ·', '')}',
          '$reason · $dates · ${req.daysLabel}', '', leave: req),
    );
    notifyListeners();
    notify('Leave', 'Application sent — $reason · $dates (${req.daysLabel})', 'attendance');
  }

  // ---- forms ----------------------------------------------------------------

  /// One answer per QUESTION, per form: `formResponses[formId][questionId]`.
  ///
  /// This was `formAnswers<String, String>` — one answer per form — which is
  /// why the zoo-trip card asked two things in one sentence and recorded a
  /// single "Yes": there was nowhere to put the second answer.
  final formResponses = <String, Map<String, String>>{};

  /// The forms that have been sent in, and the day each one went.
  final formSubmitted = <String, String>{};

  Map<String, String> answersFor(String formId) =>
      formResponses.putIfAbsent(formId, () => <String, String>{});

  /// Seed the draft from the answers the school already holds.
  ///
  /// `Portal.forms` reads `parent_form_answers` and hands every answered form
  /// its `answers` map, and nothing looked at it: the filler seeded itself
  /// from `formResponses` — an in-memory Dart map — alone. So a parent who
  /// answered on the browser opened the same form on the phone and found
  /// every field empty, which reads as an answer that was lost. The web loads
  /// them into the filler's initial state
  /// (`src/app/(parent)/parent/forms/[formId]/page.tsx`).
  ///
  /// A draft already in hand WINS: something typed on this phone and not yet
  /// sent must not be overwritten by the older answer on the server.
  void primeFormAnswers(String formId, Map<String, String> answers) {
    if (answers.isEmpty) return;
    final mine = answersFor(formId);
    var added = false;
    for (final e in answers.entries) {
      if (!mine.containsKey(e.key)) {
        mine[e.key] = e.value;
        added = true;
      }
    }
    if (added) notifyListeners();
  }

  static const _formDraftsKey = 'sr.form.drafts.v1';

  /// A draft: kept on the device.
  ///
  /// "On the device" now means ON THE DEVICE and not merely in RAM. Twenty
  /// answers and a tap on "Save for later" used to live in a Dart map that
  /// Android reclaims with the process, so the answers were simply gone the
  /// next time the app opened — and the school saw no draft either, so nobody
  /// knew the family had started.
  ///
  /// The school still is not told. The web's "Save for later" calls
  /// `saveParentFormDraft`, which writes a real row the office reads as
  /// "Started, not sent"; there is no mobile path to that yet — see the
  /// handoff note on `Portal.answerForm`. Until there is, the toast must not
  /// claim more than this does.
  void saveFormAnswer(String formId, String questionId, String value) {
    answersFor(formId)[questionId] = value;
    notifyListeners();
    unawaited(_persistFormDrafts());
  }

  Future<void> _persistFormDrafts() async {
    try {
      final p = await SharedPreferences.getInstance();
      // Keyed by login: one phone holds several, and one family's half-filled
      // consent form is not another's.
      await p.setString('$_formDraftsKey.${account.id}', jsonEncode(formResponses));
    } catch (e) {
      debugPrint('form drafts save failed: $e');
    }
  }

  /// Read the drafts for the login being looked at. Called after every
  /// session change, because the key is the account's.
  Future<void> loadFormDrafts() async {
    try {
      final p = await SharedPreferences.getInstance();
      final raw = p.getString('$_formDraftsKey.${account.id}');
      formResponses.clear();
      if (raw == null || raw.isEmpty) return;
      final m = jsonDecode(raw);
      if (m is! Map) return;
      for (final form in m.entries) {
        final answers = form.value;
        if (answers is! Map) continue;
        formResponses[form.key.toString()] = {
          for (final a in answers.entries) a.key.toString(): '${a.value}',
        };
      }
      notifyListeners();
    } catch (e) {
      debugPrint('form drafts load failed: $e');
    }
  }

  void submitForm(String formId, String title, String whenLabel) {
    formSubmitted[formId] = whenLabel;
    notifyListeners();
    // The web confirms on the page and raises no notification for it.
    if (appOnlyExtras) notify('Forms', 'Answer sent — $title', 'admission');
  }

  /// Forms whose answer the family has asked to change in this sitting.
  ///
  /// `reopenForm` removed the `formSubmitted` entry and nothing else, while
  /// the filler's `_submitted` was
  /// `form.answeredOn != null || formSubmitted.containsKey(id)` — and
  /// `answeredOn` is non-null for every form the school has actually
  /// received. So the first half could never go false: "Change my answer"
  /// was drawn on every open, editable, already-answered form and did
  /// nothing at all, leaving a family with no way to amend a consent from
  /// the phone. The web keeps the fields live while `allow_edit` holds and
  /// offers "Send the change"
  /// (`src/app/(parent)/parent/forms/[formId]/form-filler.tsx`).
  final formReopened = <String>{};

  bool isFormReopened(String formId) => formReopened.contains(formId);

  /// Back to a draft, for a form still open.
  void reopenForm(String formId) {
    formSubmitted.remove(formId);
    formReopened.add(formId);
    notifyListeners();
  }

  /// A change that has gone in — or a fresh answer. Either way the form is
  /// not "being amended" any more.
  void closeFormReopen(String formId) {
    if (formReopened.remove(formId)) notifyListeners();
  }

  // ---- helpdesk -------------------------------------------------------------
  final tickets = <Ticket>[
    Ticket('HD-0114', 'Bus pass photocopy — is the office copy enough?', 'Mon 20 Oct', 'Answered',
        category: 'Transport',
        body: 'The bus pass asks for a photocopy of the ID. The office already '
            'took one at admission — do I need to send it again?',
        answer: 'Yes — the office keeps a scan; no need to send another.',
        answeredOn: 'Tue 21 Oct'),
    Ticket('HD-0108', 'Tuck shop balance not showing in the app', 'Fri 17 Oct', 'Closed',
        category: 'Other',
        body: 'The balance showed zero all week even after a top-up on Monday.',
        answer: 'Fixed on Saturday — balances refresh nightly.',
        answeredOn: 'Sat 18 Oct'),
  ];

  int _ticketSeq = 115;

  void raiseTicket(String subject, {String category = 'Other', String body = ''}) {
    if (subject.trim().isEmpty) return;
    final ref = 'HD-${(_ticketSeq++).toString().padLeft(4, '0')}';
    tickets.insert(0,
        Ticket(ref, subject.trim(), 'Today', 'Open', category: category, body: body.trim()));
    notifyListeners();
    notify('Help Desk', '$ref raised — the office replies here', 'communication');
  }

  /// A parent's own move when an answer did not settle it. `closeTicket`
  /// below already existed for the staff side and serves both.
  void reopenTicket(Ticket t) {
    t.status = 'Open';
    t.answer = '';
    t.answeredOn = '';
    notifyListeners();
    notify('Help Desk', '${t.ref} reopened — the office has it again', 'communication');
  }

  /// Staff side of the same queue — the leave shape: parent raises, staff
  /// answers, the parent's screen updates and gets the banner.
  void answerTicket(Ticket t, String answer) {
    if (answer.trim().isEmpty) return;
    t.answer = answer.trim();
    t.answeredOn = 'Today';
    t.status = 'Answered';
    notifyListeners();
    notify('Help Desk', 'The office replied — ${t.subject}', 'communication');
  }

  void closeTicket(Ticket t) {
    t.status = 'Closed';
    notifyListeners();
    notify('Help Desk', 'Ticket closed — ${t.subject}', 'communication');
  }

  // ---- school calendar (class/department scoped) ----------------------------
  final schoolEvents = const <SchoolEvent>[
    SchoolEvent(10, 2, 'Gandhi Jayanti', 'School closed', Tone.destructive, 'Holiday'),
    SchoolEvent(10, 9, 'Half day — staff training', 'Classes end 12:30; buses run early',
        Tone.warning, 'Notice', time: '12:30 pm', hour: 12, minute: 30),
    SchoolEvent(10, 20, 'Local festival holiday', 'School closed', Tone.destructive, 'Holiday'),
    SchoolEvent(10, 23, 'Library week begins', 'Reading challenge till 31 Oct', Tone.info, 'Event'),
    SchoolEvent(10, 24, 'Fancy-dress day', 'Come dressed from home', Tone.info, 'Event',
        time: '9:30 am', hour: 9, minute: 30, scope: 'Pre-primary'),
    SchoolEvent(10, 24, 'Maths revision test', 'Unit Test 2 practice paper', Tone.success, 'Exams',
        time: '10:00 am', hour: 10, scope: 'V A'),
    SchoolEvent(10, 25, 'Term 1 PTM', 'Your slot 10:10 · with the class teacher', Tone.success,
        'Meeting', time: '9:30–11:00', hour: 9, minute: 30),
    SchoolEvent(10, 28, 'Rhymes recital', 'Parents welcome in the activity hall', Tone.info, 'Event',
        time: '10:30 am', hour: 10, minute: 30, scope: 'LKG A'),
    SchoolEvent(10, 29, 'Diwali break begins', 'Closed 29 Oct – 2 Nov · reopens Tue 3 Nov',
        Tone.destructive, 'Holiday'),
    SchoolEvent(10, 30, 'Diwali break', 'School closed', Tone.destructive, 'Holiday'),
    SchoolEvent(10, 31, 'Diwali break', 'School closed', Tone.destructive, 'Holiday'),
  ];

  /// The school's own calendar, live. Empty until [loadCalendar] answers.
  List<SchoolEvent> liveEvents = [];
  bool calendarLoaded = false, calendarLoading = false;
  String? calendarError;

  /// Read `holidays` for the year being looked at.
  ///
  /// The calendar screen used to filter `schoolEvents` — nine `const` entries,
  /// all stamped October, with `e.month == 10` hard-coded into the screen. In
  /// November it showed an empty October and could not be paged out of it.
  ///
  /// `closes_school` is the fact that matters and `holiday_type` is only a
  /// label: an entry typed "Event" may close the school and one typed
  /// "Holiday" may not. See `school-calendar-closes-school`.
  Future<void> loadCalendar({bool force = false}) async {
    if (isShowroom) return;
    if (!force && (calendarLoaded || calendarLoading)) return;
    calendarLoading = true;
    notifyListeners();
    final r = await Portal.calendar();
    final rows = r.value ?? const <CalendarEntry>[];
    liveEvents = [
      for (final e in rows)
        SchoolEvent(
          e.from.month,
          e.from.day,
          e.name,
          // The closure is stated IN WORDS by the day card, which draws it
          // from `closesSchool` on its own line — and suppresses this subtitle
          // when it is the same sentence. `closes_school` is the flag that
          // stops the attendance register, so it must not be left to a tint to
          // convey; this slot stays the DESCRIPTION, and prefixing it here
          // would print the closure twice.
          e.description.isEmpty
              ? (e.closesSchool ? 'School closed' : e.kind)
              : e.description,
          e.tone,
          // The RAW `holiday_type`. `eventKindLabel` / `eventKindIcon` in
          // `parent_screens2.dart` map it for display and key off the database
          // spelling, so mapping it here would hand them a word they have no
          // arm for and cost every type its glyph.
          e.kind.isEmpty ? 'Event' : e.kind,
          year: e.from.year,
          endMonth: e.to.month,
          endDay: e.to.day,
          // 'For your class' is the web's own caption for a surviving
          // non-school-wide row, and it is only ever drawn on a row that
          // named this child's class — see `eventsForChild`, which drops the
          // rest.
          //
          // It used to read "Your child’s year" on EVERY non-school-wide row,
          // which was an assertion about data this query had not read: a
          // parent's plain SELECT on `holidays` is unscoped (00971 grants it
          // role-wide), so Grade 10's exam week and the Administration
          // department's staff meeting were both captioned as the child's.
          scope: e.schoolWide ? null : 'For your class',
          closesSchool: e.closesSchool,
          // TODO(handoff): `Portal.calendar()` selects `holidays` with no
          // join to `holiday_classes`, so there is nothing to put here yet
          // and `concernsClass` therefore drops every non-school-wide row.
          // That is the SAFE direction — a strictly smaller set than the
          // browser's, never a larger one — and it becomes the browser's
          // exact set the moment `CalendarEntry` carries `classIds`.
        ),
    ];
    calendarError = r.error;
    calendarLoaded = true;
    calendarLoading = false;
    notifyListeners();
  }

  /// Place the event reminders from the school's own calendar.
  ///
  /// Called after the calendar is read, not at launch: the calendar needs a
  /// session and the launch path has none. `scheduleEventReminders` drops
  /// anything already past by itself, so re-running is harmless and the
  /// stable ids make it idempotent.
  Future<void> scheduleCalendarReminders() async {
    if (isShowroom) return;
    // The web calendar places no reminders, so the phone does not either,
    // and any it placed in an earlier version are taken back. See
    // `web_parity.dart`.
    if (!appOnlyExtras) {
      await PushService.cancelEventReminders();
      return;
    }
    await loadCalendar();
    final events = <({
      DateTime day,
      int? hour,
      int minute,
      String title,
      String detail,
      String scope
    })>[];
    // `eventsForChild`, NOT `liveEvents`.
    //
    // This walked the unfiltered school list and placed two local
    // notifications (8:00 and 9:00) for every row on it, so a family was
    // woken twice about another class's exam week and about the
    // Administration department's staff meeting — each one captioned "Your
    // child's year" in the body. Reminders are only worth placing for the
    // events the child's own calendar shows, which is what this asks for.
    for (final e in eventsForChild(childIndex)) {
      final y = e.year;
      if (y == null) continue;
      // ── Closures only ─────────────────────────────────────────────────
      //
      // The scoping above fixed WHOSE events these are; this fixes whether
      // the app should be sending anything about them at all. A closure is
      // the one calendar entry a school actively TELLS a family about: the
      // web announces it on creation and on the two edits that change it
      // (`src/features/calendar/actions.ts`), through the
      // `academics.holiday_announced` event, and nothing else on the
      // calendar generates a message of any kind.
      //
      // So two local pushes per sports day, per PTM and per exam week was
      // the app volunteering announcements the school never approved, on a
      // channel a parent cannot decline — `notification_preferences` governs
      // what the SENDER sends, and a notification this phone schedules for
      // itself is outside it entirely. The local digest stays for a closure
      // because it is a same-day reminder of something the family was
      // already told, not the telling.
      if (!e.closesSchool) continue;
      events.add((
        day: DateTime(y, e.month, e.day),
        hour: e.hour,
        minute: e.minute,
        title: e.title,
        detail: e.sub,
        scope: e.scopeLabel,
      ));
    }
    if (events.isEmpty) return;
    await PushService.scheduleEventReminders(events);
  }

  /// What this child's family sees: whole-school entries plus the child's own
  /// class and its stage group.
  ///
  /// Live under a real session, the fixture in the showroom. The fixture's
  /// scope strings are its own ("V A", "Pre-primary"); a live entry names the
  /// classes it belongs to, and one that names none is the whole school's.
  ///
  /// This used to be `if (!isShowroom) return liveEvents;` — the school's
  /// entire list, unfiltered, with every non-school-wide row captioned "Your
  /// child's year". A parent of a Grade 1 child was shown another class's
  /// exam week and the staff room's meetings as their own, because a
  /// parent's SELECT on `holidays` is role-based and unscoped. The web has
  /// always filtered (`portal-cache.ts`): school-wide, or the row names the
  /// child's class. Same rule, same place in the chain.
  List<SchoolEvent> eventsForChild(int childIdx) {
    if (!isShowroom) {
      final kid = liveChildren.length > childIdx ? liveChildren[childIdx] : null;
      return [
        for (final e in liveEvents)
          if (e.concernsClass(kid?.classId)) e,
      ];
    }
    final groups = childIdx == 0 ? {'V A', 'Class V'} : {'LKG A', 'LKG', 'Pre-primary'};
    return schoolEvents.where((e) => e.scope == null || groups.contains(e.scope)).toList();
  }

  // ---- front desk -------------------------------------------------------------
  final visitors = <Visitor>[
    Visitor('VK', 'Venkat Krishnan', 'Admission enquiry · LKG', '9:12 am', pass: 'GP-114'),
    Visitor('SM', 'Shalini Menon', 'Fee counter', '9:04 am', pass: 'GP-113')..outAt = '9:26 am',
    Visitor('CT', 'Courier · BlueDart', 'Office post', '8:51 am', pass: 'GP-112')..outAt = '8:55 am',
  ];
  void checkInVisitor(String name, String purpose) {
    if (name.trim().isEmpty) return;
    final initials = name.trim().split(RegExp(r'\s+')).take(2).map((w) => w[0].toUpperCase()).join();
    visitors.insert(0, Visitor(initials, name.trim(), purpose, 'now', pass: 'GP-${115 + visitors.length}'));
    notifyListeners();
    notify('Front desk', 'Visitor in — ${name.trim()} ($purpose)', 'front-office');
  }

  void checkOutVisitor(Visitor v) {
    v.outAt = 'now';
    notifyListeners();
  }

  // ---- chat (threads) -------------------------------------------------------
  final threads = <Thread>[
    Thread('RD', "Mrs. Rachel D'Souza", 'Class teacher · V A', [
      const ChatMsg('Good morning! A reminder that the Term 1 PTM is this Saturday, 9:30–11:00. Your slot is 10:10.',
          mine: false, time: '8:12 am', daysAgo: 1),
      const ChatMsg("Aarav's maths worksheet is pending — could he bring it along?",
          mine: false, time: '8:13 am', daysAgo: 1),
      const ChatMsg("Good morning ma'am. We'll be there at 10:10 — and yes, the worksheet is done, he'll carry it tomorrow.",
          mine: true, time: '8:40 am', daysAgo: 1, state: ChatState.read),
      const ChatMsg("Perfect, thank you. He's been doing very well in EVS this term. 😊",
          mine: false, time: '9:06 am'),
      const ChatMsg("That's lovely to hear. See you Saturday!",
          mine: true, time: '9:11 am', state: ChatState.read),
    ], lastAt: '9:11 am'),
    Thread('OF', 'School office', 'Front desk · replies in hours', [
      const ChatMsg('Bonafide certificate is ready — collect at the front desk, or request the PDF here.',
          mine: false, time: '10:02 am', attachment: 'Bonafide-Aarav.pdf', attachmentNote: 'PDF · 88 KB'),
    ], hueShift: 2, unread: 1, lastAt: '10:02 am'),
    Thread('SD', 'S. Devi', 'Bus attender · Route 7', [
      const ChatMsg('Bus is 10 minutes late this afternoon — roadwork on Kamaraj Road.',
          mine: false, time: '4:05 pm', daysAgo: 16),
      const ChatMsg('Thank you for letting us know!',
          mine: true, time: '4:09 pm', daysAgo: 16, state: ChatState.sent),
    ], online: false, hueShift: 1, lastAt: '7 Oct'),
  ];

  /// Who this login is allowed to open a thread with. The web settles the
  /// same way: a parent may reach the staff who teach their child and the
  /// desks that serve them — not the whole school directory.
  static const chatDirectory = [
    ('RD', "Mrs. Rachel D'Souza", 'Class teacher · V A'),
    ('OF', 'School office', 'Front desk · replies in hours'),
    ('SD', 'S. Devi', 'Bus attender · Route 7'),
    ('VK', 'Mr. V. Kannan', 'Maths · IV–VII'),
    ('LP', 'Mrs. L. Priya', 'EVS · V A'),
    ('AC', 'Accounts office', 'Fees and receipts'),
    ('LB', 'Library desk', 'Issues and returns'),
  ];

  /// Opened from the composer. A thread that already exists is raised rather
  /// than duplicated — two threads with one teacher is how a reply gets lost.
  Thread startThread(String initials, String name, String sub) {
    final existing = threads.where((t) => t.name == name);
    if (existing.isNotEmpty) return existing.first;
    final t = Thread(initials, name, sub, [], lastAt: 'new', hueShift: threads.length % 3);
    threads.insert(0, t);
    notifyListeners();
    return t;
  }

  /// A group, with the three switches 0295 put on the web's groups: who may
  /// post, who may add people, and whether someone added today can read what
  /// was said before they arrived.
  Thread createGroup(String name, List<String> members,
      {bool anyoneCanPost = true,
      bool anyoneCanAdd = false,
      bool historyForNew = true}) {
    final initials = name.trim().isEmpty
        ? 'GR'
        : name.trim().split(RegExp(r'\s+')).take(2).map((w) => w[0].toUpperCase()).join();
    final t = Thread(
      initials,
      name.trim(),
      '${members.length} member${members.length == 1 ? '' : 's'} · '
          '${anyoneCanPost ? 'anyone can post' : 'only admins post'}',
      [
        ChatMsg('Group created. ${historyForNew ? 'Anyone added later can read from here.' : 'New members start from today.'}',
            mine: true, time: 'now', state: ChatState.sent),
      ],
      lastAt: 'now',
      hueShift: 2,
    );
    threads.insert(0, t);
    notifyListeners();
    notify('Chat', 'Group created — ${t.name}', 'chat');
    return t;
  }

  /// Opening a thread is what clears its badge.
  void markThreadRead(Thread t) {
    if (t.unread == 0) return;
    t.unread = 0;
    notifyListeners();
  }

  /// The SHOWROOM's send — a bubble, and nothing behind it.
  ///
  /// It used to also try `insert into messages (body)`, which every real
  /// session refused: the table wants a school, a conversation and a sender,
  /// and the row was never going to land. A real send is
  /// `chat_data.sendMessage`, which writes all of them and then fans the push
  /// out; this is only what "Explore with demo data" draws.
  void sendChat(Thread t, String text, {String? attachment}) {
    if (text.trim().isEmpty && attachment == null) return;
    t.msgs.add(ChatMsg(
      text.trim(),
      mine: true,
      time: 'now',
      state: ChatState.sent,
      attachment: attachment,
      attachmentNote: attachment == null ? '' : 'Sent from this device',
    ));
    notifyListeners();
  }

  /// The conversation whose thread is on screen right now, if any.
  ///
  /// Set by the live thread so an arriving message does not raise a banner
  /// over the very bubble it just drew.
  String? openChatConversationId;

  /// A message arriving anywhere this login can see it, raised as the glass
  /// banner and the system tray notification.
  ///
  /// Subscribed AFTER auth, or RLS drops every row — SUBSCRIBED, and silence
  /// (realtime-subscribe-before-auth). No `conversation_id` filter is needed:
  /// Realtime only ever delivers rows `messages_select` would return, so this
  /// is exactly "every message that touches me".
  ///
  /// It no longer touches the fixture threads. The chat screens read the real
  /// tables and carry their own live channels (`chat_data.dart`); this one's
  /// whole job is the notification a person gets while they are somewhere
  /// else in the app.
  /// This login's own `conversation_state` preferences, by conversation id.
  ///
  /// Cached with a short life rather than loaded once: mute is written from the
  /// chat row menu in this same app, and a set read at sign-in would go on
  /// bannering a thread the person had just quietened. A minute is the longest
  /// anybody should have to wait for a switch they just flicked, and it bounds
  /// the read to one per minute however busy the school's chat is.
  final _chatPrefs = <String, String>{};
  DateTime? _chatPrefsAt;

  /// Should this message be kept off the banner and out of the tray?
  ///
  /// The same rule `listConversations()` applies to the unread tally, so the
  /// badge and the banner cannot disagree: a `muted` thread counts nothing, and
  /// a `mentions` thread counts only the messages that actually name the
  /// reader. `@[Full Name](uuid)` is how a mention is stored, so the uuid in
  /// the body IS the test.
  ///
  /// Fails OPEN. A `conversation_state` read that cannot be made is not
  /// evidence that a thread was muted, and silently swallowing a message from
  /// the class teacher is far worse than one banner too many.
  Future<bool> _chatIsQuiet(String conversationId, String body) async {
    final c = client;
    final uid = session?.user.id;
    if (c == null || uid == null) return false;
    final at = _chatPrefsAt;
    if (at == null ||
        DateTime.now().difference(at) > const Duration(minutes: 1)) {
      try {
        final rows = await c
            .from('conversation_state')
            .select('conversation_id, muted, notification_preference')
            .eq('profile_id', uid);
        _chatPrefs.clear();
        for (final r in rows as List) {
          final m = (r as Map).cast<String, dynamic>();
          final id = (m['conversation_id'] ?? '').toString();
          if (id.isEmpty) continue;
          // `notification_preference` is the column that decides; `muted` is
          // the older boolean it replaced and is still written alongside it,
          // so a row from before the preference existed reads correctly.
          final pref = (m['notification_preference'] ?? '').toString().trim();
          _chatPrefs[id] =
              pref.isNotEmpty ? pref : (m['muted'] == true ? 'muted' : 'all');
        }
        _chatPrefsAt = DateTime.now();
      } catch (e) {
        debugPrint('chat preferences read failed: $e');
        return false;
      }
    }
    // Rows are created lazily (0111), so a missing one reads as the defaults —
    // never muted — rather than as a thread nobody may be told about.
    final pref = _chatPrefs[conversationId] ?? 'all';
    if (pref == 'muted') return true;
    if (pref == 'mentions') return !body.contains(uid);
    return false;
  }

  void startRealtime() {
    final c = client;
    if (c == null || session == null || _chatChannel != null) return;
    _chatChannel = c
        .channel('chat-banner:${session!.user.id}')
        .onPostgresChanges(
          event: PostgresChangeEvent.insert,
          schema: 'public',
          table: 'messages',
          callback: (payload) async {
            final body = payload.newRecord['body'];
            final sender = payload.newRecord['sender_id'];
            final conversation = payload.newRecord['conversation_id']?.toString();
            if (sender == session?.user.id) return;
            // Somebody else wrote: the home screen's Chat badge re-counts now,
            // not on the next visit to home. Before the mute and open-thread
            // checks below, because those decide the BANNER; the count is
            // `listConversations()`'s, which applies its own rules.
            onChatActivity?.call();
            // The thread on screen has already drawn it.
            if (conversation != null && conversation == openChatConversationId) return;
            // ── The thread the reader has quietened ─────────────────────────
            //
            // Mute is a per-caller `conversation_state.notification_preference`
            // and this channel never consulted it. `listConversations()` does,
            // so the BADGE went quiet the moment somebody muted a busy class
            // group — which is the whole confirmation they get that the control
            // worked — while every message in it went on raising the glass
            // banner and posting to the notification shade through `notify()`.
            // The only thing that actually stopped it was
            // `alertPrefs['Chat'] = false`, which silences every chat in every
            // thread, the class teacher's included.
            if (conversation != null &&
                await _chatIsQuiet(conversation, body is String ? body : '')) {
              return;
            }
            // `@[Full Name](uuid)` is how a mention is stored. A banner is
            // the last place to print a uuid at somebody.
            final text = body is String
                ? body.replaceAllMapped(
                    RegExp(r'@\[([^\]]+)\]\([0-9a-fA-F-]{36}\)'), (m) => '@${m.group(1)}')
                : '';
            notify('Chat', text.trim().isEmpty ? 'Sent you an attachment' : text, 'chat');
          },
        )
        // ── The bell, while somebody is looking ───────────────────────────
        //
        // This channel carried `messages` and nothing else, so an in-app
        // notification raised while the app was open did not appear until the
        // next session change. 0523 published `notifications` to realtime for
        // exactly this, and said why it is safe: realtime applies RLS before
        // it sends, and `notifications_read` has been
        // `user_id = auth.uid() and school_id = current_school_id()` since
        // 0508. The `user_id` filter below is belt and braces over that.
        .onPostgresChanges(
          event: PostgresChangeEvent.insert,
          schema: 'public',
          table: 'notifications',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'user_id',
            value: session!.user.id,
          ),
          callback: (payload) {
            final row = payload.newRecord;
            final id = (row['id'] ?? '').toString();
            // A new row in this person's own inbox: the home Messages badge
            // re-counts now. Before the duplicate check, which is about the
            // banner, not the count.
            if (id.isNotEmpty) onInboxActivity?.call();
            if (id.isEmpty ||
                _alerts.any((a) => a.notificationId == id)) {
              return;
            }
            final bucket = _bucketOfCategory((row['category'] ?? '').toString());
            final title = (row['title'] ?? '').toString().trim();
            // Through `notify()` rather than straight into the list, so the
            // banner, the tray and the silencing switches all behave as they
            // do for any other alert — and then the row id is attached, so
            // the read receipt can go back.
            notify(title.isEmpty ? bucket : title,
                (row['body'] ?? '').toString(), _glyphOf(bucket),
                route: _routeForBucket(bucket));
            final placed = _alerts.firstOrNull;
            if (placed != null && placed.notificationId == null) {
              _alerts[0] = AppAlert(placed.title, placed.body, placed.glyph,
                  placed.at,
                  accountId: placed.accountId,
                  route: placed.route,
                  notificationId: id);
              notifyListeners();
            }
          },
        )
        .subscribe();
  }

  // ---- live exam date sheet (0580) ------------------------------------------
  /// Papers the school actually scheduled, per child — from
  /// `my_exam_timetable()`, the portal definer behind /exams/timetable.
  final liveSheets = <String, List<LivePaper>>{}; // student_id → papers
  final liveChildLabel = <String, String>{}; // student_id → "Nitya Agarwal · LKG"

  Future<void> loadLiveExamData() async {
    final c = client;
    if (c == null || session == null) return;
    try {
      // The date sheet is asked for at the same time as the children instead
      // of after them, and the child record below no longer waits on it.
      // `ignore()` only keeps an early failure from being reported as a
      // crash before the `await` further down reaches it; that `await` still
      // throws it into the catch below, as before.
      final sheetRead =
          c.rpc('my_exam_timetable').then((r) => r as List<dynamic>);
      sheetRead.ignore();
      final kids = await c.rpc('my_children') as List<dynamic>;
      liveChildLabel
        ..clear()
        ..addEntries(kids.map((k) {
          final m = k as Map<String, dynamic>;
          final name = '${m['first_name'] ?? ''} ${m['last_name'] ?? ''}'.trim();
          final klass = (m['class_name'] ?? '') as String;
          return MapEntry(m['id'] as String, klass.isEmpty ? name : '$name · $klass');
        }));

      // The years THIS family has a child in — deduped, newest first, which
      // is the order `my_children()` already returns. A session the family
      // was never enrolled in is never offered: it would open an empty
      // portal, and an empty portal reads as a fault.
      if (roleKey == 'parent' || roleKey == 'student' || roleKey.isEmpty) {
        final seen = <String, AcademicYear>{};
        for (final k in kids) {
          final m = k as Map<String, dynamic>;
          final id = (m['academic_session_id'] ?? '').toString();
          final name = (m['session_name'] ?? '').toString();
          if (id.isEmpty || name.isEmpty || seen.containsKey(id)) continue;
          seen[id] = AcademicYear(
            id: id,
            name: name,
            isCurrent: m['is_current_session'] == true,
            isClosed: m['is_closed'] == true,
            // 0342 returns `session_start`. It is what `_setYears` answers
            // `tense` from, so a year the school has opened AHEAD is not
            // described to the family as one that has closed.
            startsOn: DateTime.tryParse((m['session_start'] ?? '').toString()),
          );
        }
        _setYears(seen.values.toList());

        // The children of the year being looked at — the same filter the web
        // portal applies. This is what makes the year switcher mean
        // something: a child enrolled in one session simply is not in the
        // other, so the list changes rather than the label alone.
        final mine = <Child>[];
        for (final k in kids) {
          final m = k as Map<String, dynamic>;
          final sid = (m['academic_session_id'] ?? '').toString();
          if (activeYearId != null && sid.isNotEmpty && sid != activeYearId) continue;
          final name =
              '${m['first_name'] ?? ''} ${m['last_name'] ?? ''}'.trim();
          if (name.isEmpty) continue;
          final klass = (m['class_name'] ?? '').toString();
          final section = (m['section'] ?? '').toString();
          mine.add(Child(
            initialsOf(name),
            name,
            [klass, if (section.isNotEmpty) section].join(' · '),
            id: (m['id'] ?? '').toString(),
            photoUrl: (m['photo_url'] ?? '').toString().isEmpty
                ? null
                : m['photo_url'].toString(),
            relation: (m['relation'] ?? '').toString().trim().isEmpty
                ? null
                : m['relation'].toString().trim().toLowerCase(),
            // 0342 returns `class_id`; it is what the calendar filters on.
            classId: (m['class_id'] ?? '').toString().trim().isEmpty
                ? null
                : m['class_id'].toString(),
            // ...and `admission_no`, which is how the selection survives a
            // year switch — see below.
            admissionNo: (m['admission_no'] ?? '').toString().trim().isEmpty
                ? null
                : m['admission_no'].toString().trim(),
          ));
        }

        // ── Keep the SAME CHILD on screen, not the same list position ──────
        //
        // This was `if (childIndex >= mine.length) childIndex = 0;` — a
        // positional clamp with no identity carried over at all. `my_children()`
        // orders `ases.start_date desc, s.first_name`, so a sibling who was not
        // enrolled in the year being switched TO shifts every later sibling up
        // one slot: a parent reading Myra at index 1 switched year and landed
        // on Zara, and a parent reading Zara at index 2 was reset to Aarav. The
        // chip updated, so nothing on screen said the subject had changed, and
        // a parent who switched year to fetch one child's old record was handed
        // a sibling's.
        //
        // The admission number is the join, for the reason `Child.admissionNo`
        // records: a promotion copies a child into a new `students` row with a
        // new id, and the number is what survives it. Same recovery order as
        // the web's — the row itself, then the same admission number in the new
        // year, then the first child.
        final wasOn =
            childIndex >= 0 && childIndex < liveChildren.length
                ? liveChildren[childIndex]
                : null;
        liveChildren = mine;
        var landed = -1;
        if (wasOn != null) {
          final id = wasOn.id;
          final adm = wasOn.admissionNo;
          if (id != null && id.isNotEmpty) {
            landed = mine.indexWhere((c) => c.id == id);
          }
          if (landed < 0 && adm != null && adm.isNotEmpty) {
            landed = mine.indexWhere((c) => c.admissionNo == adm);
          }
        }
        // Not in the new year at all — a sibling who simply was not enrolled
        // then. The web lands on `children[0]` in that case and so does this;
        // the one thing it must not do is keep a position that now belongs to
        // somebody else.
        childIndex = landed >= 0 ? landed : 0;
      }

      // The children are known now, so the child on screen can be read. Fired
      // and not awaited: the date sheet below does not depend on it, and a
      // slow record read must not hold the exam tab empty.
      unawaited(loadChildRecord());

      final rows = await sheetRead;
      liveSheets.clear();
      for (final r in rows) {
        final m = r as Map<String, dynamic>;
        (liveSheets[m['student_id'] as String] ??= []).add(LivePaper(
          examName: (m['exam_name'] ?? '') as String,
          subject: (m['subject_name'] ?? '') as String,
          date: (m['exam_date'] ?? '') as String,
          starts: (m['starts_at'] as String?)?.substring(0, 5),
          ends: (m['ends_at'] as String?)?.substring(0, 5),
        ));
      }
      notifyListeners();
      // The phone raised this itself on every load that found a timetable;
      // nothing on the web sends it. See `web_parity.dart`.
      if (appOnlyExtras && liveSheets.isNotEmpty) {
        notify('Exams', 'The school published a date sheet — see Exams', 'exams');
      }
    } catch (e) {
      debugPrint('live exam data failed: $e');
    }
  }

  // ---- auth ---------------------------------------------------------------
  // ---- fees: policy, gateway, settlement ----------------------------------
  /// The school's setting: selected fees are paid in full ('full') or any
  /// amount may be put down ('partial'). DEMO runs full-only.
  String payPolicy = 'full';

  /// The school's configured gateway (0581) — null until a real session
  /// loads it; the demo pretends the DEMO school's Razorpay test merchant.
  GatewayConfig? gateway;
  GatewayConfig get effectiveGateway =>
      gateway ??
      const GatewayConfig(
          provider: 'razorpay',
          mode: 'test',
          name: 'School merchant — Razorpay',
          keyId: 'rzp_test_TXpZXf6zZBZare');

  // ─────────────────────── Roles and permissions ───────────────────────

  /// What this login may open, read from `my_page_session()` — the SAME RPC
  /// the web shell calls, so the phone and the browser agree about who may
  /// see what instead of each keeping its own idea.
  ///
  /// The payload carries the grants already OR-ed across every role the
  /// membership holds (`bool_or`, 0376), so an Accountant who also teaches
  /// keeps fee editing rather than losing it to the Teacher row.
  Map<String, Map<String, bool>> grants = {};

  /// `admin` / `super_admin` / `staff` / `parent` — the role of THIS
  /// SESSION (`my_session_context().role`), falling back to the account's own
  /// when it stands in no door. Not `profiles.role`, which is one value per
  /// login and is rewritten by every door this account enters anywhere: see
  /// the note in `loadPermissions`.
  String roleKey = '';

  /// Whether this login is on the PORTAL side — a parent or a student.
  ///
  /// The one question chat asks before it decides what to offer: the web
  /// portal switches off send-later, voice notes, saved replies, blocking,
  /// group creation and removing a thread from your own list, and opens its
  /// recipient picker on the four people a family escalates through rather
  /// than on the school roll. Mirrored here so the app offers a family the
  /// same doors the browser does, no more.
  ///
  /// AN UNKNOWN ROLE ANSWERS "PORTAL", under a real session, on purpose.
  ///
  /// `roleKey` is only ever assigned by `loadPermissions()` or from the
  /// vault, and it is the EMPTY STRING when neither has answered — a first
  /// sign-in on a bad connection, where the `my_page_session` RPC threw. An
  /// `==` against two role names makes that empty string come out as STAFF,
  /// and `ChatCaps.forSession()` reads nothing else: a family in that moment
  /// was handed the staff messenger — Block, "remove from my list", send
  /// later, voice notes, saved replies — and a recipient picker on
  /// `chat_directory`, which lists every other parent and every student in
  /// the school by name. `chat_settings_allow_conversation` answers a bare
  /// `else return true` for a parent-to-parent pair, so the DM was created
  /// too. Withholding is the only safe answer to "we do not know yet": the
  /// cost of being wrong this way is a missing Block button for a few
  /// seconds.
  ///
  /// The showroom keeps the old answer — it has no role either, and "Explore
  /// with demo data" is a tour of the staff shell as well as the family's.
  bool get isPortalRole {
    if (roleKey.isNotEmpty) return roleKey == 'parent' || roleKey == 'student';
    return !isShowroom;
  }

  /// A pupil signed in as themselves, rather than a guardian.
  bool get isStudentLogin =>
      (standingDoor?.isStudent ?? false) || roleKey == 'student';

  /// The family screens a pupil's own login may open: the web's student
  /// menu (`(student)/portal-sidebar.tsx` — Dashboard, Library, Leave,
  /// Calendar, Notices, Chat, My profile) plus Results, which its dashboard
  /// links to. `/communication` is the same notice board as `/notices`, and
  /// is where a notice's push lands. Fees, Attendance, Transport, Messages,
  /// Forms, Documents and Help Desk are the parent's menu, not the pupil's.
  static const studentRoutes = {
    '/library',
    '/leave',
    '/calendar',
    '/notices',
    '/communication',
    '/chat',
    '/profile',
    '/results',
  };

  /// May this login apply for, withdraw or cancel a child's leave, or
  /// remove a document from it? The web's own test (`attendance/page.tsx`,
  /// `/parent/leave`): the `parent_leave` edit grant, in a year that is not
  /// closed. A pupil's own leave page on the web is read-only.
  bool get canEditChildLeave =>
      !isStudentLogin && can('parent_leave', 'edit') && !activeYearIsHistorical;

  /// Whether anybody has actually said which side of the product this is.
  /// A capability set computed while this is false must be recomputed when
  /// it turns true — see `ChatCaps.forSession()`.
  bool get roleKnown => isShowroom || roleKey.isNotEmpty;

  /// The named roles behind it ("Administrator", "Front Desk"), for display.
  List<String> roleNames = [];

  /// The school the SESSION actually stands in — not the demo fixture's
  /// "Greenwood High School". Null until the first load answers.
  String? liveSchoolName, liveSchoolCode, liveSchoolId;

  /// Whether this session has ENTERED a door, as against inheriting one.
  ///
  /// `my_session_context().is_pinned` (0343): true when a `session_identity`
  /// row exists for this session's `session_id` claim, false when the school
  /// and the role are being resolved through the account-wide `profiles`
  /// columns. [standingDoor] is the one reader, and the distinction is the
  /// whole of what it needs: a pinned session's role names which of this
  /// school's doors it is in, and an unpinned one's role is a fact about the
  /// LOGIN that cannot tell two doors at one school apart.
  bool sessionPinned = false;

  bool permsLoaded = false;
  bool permsLoading = false;

  /// The permission read has been MADE and FAILED. Not the same as
  /// `!permsLoaded`, which also covers "nobody has asked yet", and the
  /// difference is what `can()` turns on below.
  bool permsFailed = false;

  /// `grants` are the VAULT's memory of the account that is live now —
  /// written by `_applySaved`, not answered by the server.
  ///
  /// It exists because `can()` opens everything while nothing is known, and
  /// "nothing is known" was being claimed in a moment when something very
  /// much was. Stepping into another account on this phone resets the live
  /// state and then restores that account's last-known role and grants from
  /// the vault — and `can()` ignored them, because `permsLoaded` was false
  /// until the network answered. For the seconds in between, a parent was
  /// handed the administrator's launcher: every staff tile drawn, every
  /// `/staff/*` route open. See test/account_switch_grants_test.dart.
  bool permsRemembered = false;

  Future<void> loadPermissions() async {
    final c = client;
    if (c == null || session == null) return;
    permsLoading = true;
    notifyListeners();
    try {
      final res = await c.rpc('my_page_session');
      final m = (res as Map?)?.cast<String, dynamic>();
      final raw = (m?['grants'] as Map?)?.cast<String, dynamic>() ?? {};
      grants = {
        for (final e in raw.entries)
          if (e.value is Map)
            e.key: {
              for (final g in (e.value as Map).entries)
                g.key.toString(): g.value == true,
            },
      };
      final profile = (m?['profile'] as Map?)?.cast<String, dynamic>();

      // ── Has this login been switched off? ───────────────────────────────
      //
      // `profiles.is_active` was in this payload all along — `my_page_session`
      // returns the whole row (0376) — and nothing on the app's live path
      // ever looked at it. The web re-reads it on EVERY request and signs a
      // deactivated account out on the spot
      // (`src/lib/supabase/middleware.ts`: signOut + /login?error=deactivated),
      // and `src/lib/auth/session.ts` records that as the contract the page
      // layer relies on. The phone relied on nothing: a sacked clerk or a
      // deactivated parent kept a working session for ever, because the only
      // things that ever ended one were a tap on Sign out and a refresh token
      // the server refused. RLS is no backstop either — `active_role()` falls
      // back to `profiles.role` with no activity test (0343), so a
      // deactivated ADMIN still satisfied `is_school_admin()` and
      // `can_access()` short-circuited to true for every page.
      //
      // `false` only, never a missing key: a payload shape that changes must
      // not sign a school out.
      if (profile != null && profile['is_active'] == false) {
        final who = activeSaved;
        debugPrint('profile is not active — signing ${who?.email} out');
        await _signOutDeactivated(
            'This account has been deactivated. Ask your school office.');
        return;
      }
      /*
        ── The SESSION's role, not the ACCOUNT's ───────────────────────────
        This read `profile['role']`, and that column is one value per LOGIN
        while a door is one school AND one side of the product inside it. So
        a teacher whose own child attends the school she teaches at — the
        case the whole door model exists for — had her phone re-roled by
        whatever she last did in a BROWSER: `enter_parent_door` writes
        `profiles.role = 'parent'`, `activate_membership` writes 'staff', and
        both write the account-wide row. Opening the family portal on a
        laptop therefore flipped this app into the parent shell on her next
        read, however firmly its own session was pinned to the staff door —
        `homeRoute` sent her to '/home', `standingDoor` resolved to the
        parent door, the switcher ticked it, and `registerDevice` filed the
        phone under 'parents'. 0343 moved the identity into
        `session_identity` precisely so two devices could stand in two
        different places; `my_page_session()` has carried the resolved answer
        in `context` ever since (0376) and this was the one reader still
        going to the profile for it.

        `src/lib/auth/session.ts` does the same thing and says why at
        length: it OVERWRITES `profile.role` with `context.role` on the way
        out, so that no call site downstream has to know sessions exist.
        There is nothing new to be afraid of in the fallback either —
        `my_session_context()` answers the profile's own role for a session
        that is not pinned, so an ordinary one-door login reads exactly what
        it read before.
      */
      final context = (m?['context'] as Map?)?.cast<String, dynamic>();
      sessionPinned = context?['is_pinned'] == true;
      final sessionRole = (context?['role'] ?? '').toString();
      roleKey = sessionRole.isEmpty ? (profile?['role'] ?? '').toString() : sessionRole;
      roleNames = [
        for (final r in (m?['role_names'] as List? ?? const [])) r.toString(),
      ];
      final school = (m?['school'] as Map?)?.cast<String, dynamic>();
      liveSchoolName = school?['name']?.toString();
      liveSchoolCode = school?['code']?.toString();
      liveSchoolId = school?['id']?.toString();

      // Staff read the school's calendar. A parent's list is narrower and is
      // built from their own child's enrolments in `loadLiveExamData()`, so
      // this must not overwrite it.
      if (roleKey != 'parent' && roleKey != 'student') {
        _setYears([
          for (final y in (m?['years'] as List? ?? const []))
            if (y is Map)
              AcademicYear(
                id: (y['id'] ?? '').toString(),
                name: (y['name'] ?? '').toString(),
                isCurrent: y['is_active'] == true,
                // `my_page_session()` carries `start_date` on every year
                // (0376) and it was read by nothing, so a staff login had no
                // way to tell a year the school had opened AHEAD from one it
                // had finished with. `_setYears` answers `tense` from it.
                startsOn:
                    DateTime.tryParse((y['start_date'] ?? '').toString()),
              ),
        ]);
      }
      permsLoaded = true;
      permsFailed = false;
      sessionOffline = false;
      // Whatever this session was opened by, it is a real one.
      demoMode = false;
      // The one place every path converges: sign-in, a cold start, an account
      // switch and a door change all end here. Reading the doors from here
      // rather than from each caller is what keeps `AppState.doors` describing
      // the login that is actually live — `_resetLiveData` having just emptied
      // it. Unawaited: no screen's first paint depends on it, and the
      // "Switch school or role" control simply appears when it lands.
      unawaited(refreshDoors());
      // And what this person has asked not to be sent, from the one place
      // the sender reads it. Here for the same reason the doors are: the
      // school is only known from this payload, and `notification_preferences`
      // is scoped `(school_id, profile_id)` — so an account switch and a door
      // change both have to re-ask, and neither caller should have to
      // remember to.
      unawaited(loadServerAlertPrefs());
      // Whether this login drives or attends a bus — see [transportCrew].
      unawaited(loadTransportCrew());

      final fullName = (profile?['full_name'] ?? '').toString().trim();
      if (fullName.isNotEmpty) {
        liveAccount = Account(
          (profile?['id'] ?? 'live').toString(),
          initialsOf(fullName),
          fullName,
          // The switcher keys its staff/parent styling off this exact word.
          roleKey == 'parent' || roleKey == 'student' ? 'Parent' : 'Staff',
          liveSchoolName ?? '',
          roleNames.isEmpty ? '' : roleNames.join(' · '),
          homeRoute,
          roleKey == 'parent' || roleKey == 'student' ? 1 : 2,
        );
      }
      debugPrint('permissions: role=$roleKey roles=$roleNames '
          'school=$liveSchoolName/$liveSchoolCode grants=${grants.length} '
          '(${grants.keys.toList()..sort()})');
    } catch (e) {
      debugPrint('permissions load failed: $e');
      // The session is fine; the network is not. Saying so is what puts the
      // "Reconnecting — nobody has been signed out" line on the Accounts
      // screen instead of leaving a silently empty app.
      sessionOffline = true;
      // Deliberately NOT a blank slate. `permsLoaded` stays false, and `can()`
      // opens everything while it is false — a failed read must not lock a
      // teacher out of her own register. The database is still the real gate:
      // every table is behind RLS and every screen that writes goes through a
      // definer function that re-checks, so the worst case here is a tile that
      // opens onto an empty screen, not an escalation.
      //
      // Which was true of the PAGES and false of the capability sets built on
      // top of them. Saying that the read failed — as against "nobody has
      // asked yet" — is what lets `can()` close the one case where nothing at
      // all is known, including which side of the product this is. See the
      // exception in `can()`.
      permsFailed = true;
    } finally {
      permsLoading = false;
      notifyListeners();
    }
  }

  /// Mirrors the web's `can()` in `lib/auth/permissions.ts`, which in turn
  /// mirrors the database's `can_do()`. The three must agree; the database
  /// wins, and a disagreement shows up as an empty screen rather than a
  /// refusal, which is why this is kept deliberately literal.
  ///
  /// Order matters: demo first, then the admin bypass, then the matrix.
  bool can(String? page, [String action = 'view']) {
    // The showroom — "Explore with demo data" — has no session and no grants,
    // so it shows everything.
    //
    // Deliberately keyed on the SESSION and not on `demoMode`: that flag
    // starts life `true` and was only ever cleared by `signIn`, so an app
    // reopened on a restored session still called itself a demo and waved
    // every tile through. A session and a showroom are mutually exclusive;
    // this asks the question that cannot drift.
    //
    // `isShowroom`, not `session == null`: an account restored on a dead
    // network has no session for a moment, and that moment must not turn a
    // teacher's phone into the showroom with every tile unlocked.
    if (isShowroom) return true;
    // An ungoverned route is ungoverned in every state — the shells, the
    // sign-in flow, a person's own record, and above all Settings, which
    // holds the only Sign out button on the phone. Answered before the rule
    // below so that a login nothing is known about is not left signed in
    // with no way back out.
    if (page == null) return true;
    // Until the first answer arrives, nothing is hidden — see loadPermissions.
    //
    // "No answer" means no answer from anywhere: a vault row carrying this
    // account's last-known grants IS an answer, and a good one. Without the
    // second half of this condition, every account switch opened every page
    // on the phone until the network came back.
    if (!permsLoaded && !permsRemembered) {
      // ...with ONE exception, and it is the only place this app is more
      // generous than the browser. The web's `getSession()` reads the same
      // RPC and a failure there is not open-everything, it is
      // `requireSession()` → redirect to /login: the browser fails CLOSED.
      // Here the open window was unbounded, because `loadPermissions`'s
      // catch leaves `permsLoaded` false for good — so a first sign-in whose
      // read threw stayed in "nothing is known, so nothing is hidden" until
      // the app was restarted, with every page in both shells open and
      // `roleKey` empty.
      //
      // The narrow version: a read that was ATTEMPTED and FAILED while the
      // vault remembers nothing and not even the role is known is not an
      // unanswered question, it is a refusal. Everything else is untouched —
      // the pre-first-read window (`permsFailed` false), a transient failure
      // on an account the vault has grants for (`permsRemembered` true), and
      // a row that knows its role but not its grants, which is the escape
      // hatch test/account_switch_grants_test.dart pins.
      if (permsFailed && roleKey.isEmpty) return false;
      return true;
    }
    return evaluateGrant(
        role: roleKey, grants: grants, page: page, action: action);
  }

  // ─────────────────────── Push registration ───────────────────────

  /// Tell the server this phone exists.
  ///
  /// Without this nothing the school sends can arrive. Firebase was already
  /// initialised, permission already asked for, and both handlers already
  /// wired — but the token was only ever `debugPrint`ed, so `device_tokens`
  /// stayed empty and every push had nowhere to go. The server's own comment
  /// in `features/communication/deliver.ts` records the symptom: the table is
  /// empty in all eight schools.
  ///
  /// Idempotent on `token`, which is unique, so a re-run refreshes `last_seen`
  /// rather than piling up rows. A token survives reinstalls and moves between
  /// accounts, hence the upsert rather than an insert.
  /// Wired once at start-up; see `PushService.onTokenReady`.
  void watchForPushToken() {
    PushService.onTokenReady = () => unawaited(registerDevice());
    PushService.onPush = _onPush;
    PushService.onTap = _onPushTap;
  }

  /// The app route a server `link` names, or null when it names none.
  ///
  /// ── Why a translation is needed at all ────────────────────────────────────
  /// The `link` on a push is a WEB path, because the thing that wrote it was
  /// the website: `/parent/helpdesk/<uuid>`, `/parent/fees`, `/helpdesk/<uuid>`.
  /// This app's routes are a flat set of screen names (`routePageKeys`), it has
  /// no `/parent` shell, and it takes no id in the path. So the link and the
  /// route were never the same alphabet, and every place that treated them as
  /// one was passing an address this app has no entry for — `pushNamed` on an
  /// unregistered route throws, which is why the bell's own
  /// `nav.pushNamed(r.route!)` could not be trusted with a server link either.
  ///
  /// Three things are stripped: the origin if the link is absolute, the query
  /// and fragment, and the web shell segment (`/parent`, `/my`) that this app
  /// expresses as *which account is signed in* rather than as a path.
  ///
  /// Then the LONGEST match wins, so `/staff/marks` is found before `/staff`,
  /// and a trailing record id — which no app route carries — falls away on the
  /// way down. Null means "nothing here corresponds", and the caller sends the
  /// reader to the bell rather than guessing.
  static String? appRouteForLink(String? link) {
    var path = (link ?? '').trim();
    if (path.isEmpty) return null;

    if (path.startsWith('http://') || path.startsWith('https://')) {
      try {
        path = Uri.parse(path).path;
      } catch (_) {
        return null;
      }
    }
    path = path.split('?').first.split('#').first;
    if (!path.startsWith('/')) return null;

    final segments = path.split('/').where((s) => s.isNotEmpty).toList();
    if (segments.isNotEmpty &&
        (segments.first == 'parent' || segments.first == 'my')) {
      segments.removeAt(0);
    }
    if (segments.isEmpty) return null;

    for (var take = segments.length; take > 0; take--) {
      final candidate = '/${segments.take(take).join('/')}';
      if (routePageKeys.containsKey(candidate)) return candidate;
    }
    return null;
  }

  /// Somebody tapped a notification. Put them where it was about.
  ///
  /// ── Why the account is checked before the route ───────────────────────────
  /// One phone holds several logins at once, and a push names the one it was
  /// sent to. Opening the Fees screen because a notification about ANOTHER
  /// account's fees was tapped would show the wrong family's money — so a push
  /// for an account that is not the one on screen goes to the switcher, which
  /// is where the waiting count for it already lives. It is a door, not a
  /// refusal.
  ///
  /// ── Why `canRoute` is consulted ───────────────────────────────────────────
  /// A link is written by whichever server path raised the notice and is not
  /// checked against this login's grants. A teacher's push about approvals is
  /// not openable by a parent, and the bell is the honest landing for anything
  /// this session may not see.
  /// Set by `main.dart` to reload the family notice board. A callback for the
  /// same reason as `PushService.onPush`: the board lives in
  /// `parent_screens.dart`, which imports this file.
  static void Function()? onNoticePosted;

  /// Set by `main.dart`: a chat message from somebody else has just arrived
  /// over realtime, so the home Chat badge should re-count. A callback for the
  /// same reason as [onNoticePosted].
  static void Function()? onChatActivity;

  /// Set by `main.dart`: a new in-app notification (a row of this person's
  /// inbox) arrived over realtime, so the home Messages badge should re-count.
  static void Function()? onInboxActivity;

  /// A notice went up (`purpose: notice.posted`, sent by the web's
  /// `features/communication/notice-push.ts`). The board is loaded once per
  /// session, so without this the notice the phone just announced would not be
  /// on it until the app was restarted.
  static void _refreshBoardFor(Map<String, String> data) {
    if (data['purpose'] == 'notice.posted') onNoticePosted?.call();
  }

  void _onPushTap(Map<String, String> data) {
    final nav = navigatorKey.currentState;
    if (nav == null) return;
    _refreshBoardFor(data);

    final sentTo = (data['profile_id'] ?? '').trim();
    if (sentTo.isNotEmpty &&
        sentTo != account.id &&
        accounts.any((a) => a.id == sentTo)) {
      nav.pushNamed('/accounts');
      return;
    }

    // A notice for staff links to the web inbox, which has no app page of
    // its own; staff read notices under Staff → Notices here.
    if (data['purpose'] == 'notice.posted' && canRoute('/staff/notices') &&
        !canRoute('/notices')) {
      nav.pushNamed('/staff/notices');
      return;
    }

    final route = appRouteForLink(data['link']);
    nav.pushNamed(route != null && canRoute(route)
        ? route
        : canRoute('/alerts')
            ? '/alerts'
            : '/home');
  }

  /// A push that arrived with the app open.
  ///
  /// `profile_id` is the account it was sent to, so a push for the mother and
  /// a push for the teacher are not indistinguishable on arrival. An unknown
  /// or absent id falls back to whoever is signed in, which is the old
  /// behaviour and right for every single-account phone.
  ///
  /// This comment used to say that one phone holds "a row per account, all of
  /// them against the SAME FCM token". It does not and cannot:
  /// `device_tokens` is `unique (token)`, so a token is one row with one
  /// owner — see [pushRegistrationError]. The routing below is still the
  /// right shape, and becomes true of more than one account the moment the
  /// server can hand the row over.
  void _onPush(String title, String body, Map<String, String> data) {
    final sentTo = (data['profile_id'] ?? '').trim();
    _refreshBoardFor(data);

    // A chat message for the account on screen is already announced by
    // `startRealtime`'s chat banner, with the thread's mute applied. Filing the
    // push too would raise every message twice. That channel only listens as
    // the current login, so a chat for ANOTHER account on this phone still
    // falls through and is filed under it below.
    if (data['purpose'] == 'chat.message' && (sentTo.isEmpty || sentTo == account.id)) {
      return;
    }

    final known = sentTo.isNotEmpty && accounts.any((a) => a.id == sentTo);
    notify(
      title,
      body,
      (data['glyph'] ?? '').trim().isEmpty
          ? _glyphOf(title)
          : data['glyph']!.trim(),
      // The server's own `link` — "where tapping it should land", the one
      // thing it knows and the app cannot work out (PushPayload.link).
      route: (data['link'] ?? '').trim().isEmpty ? null : data['link']!.trim(),
      accountId: known ? sentTo : null,
    );
  }

  /// The 3D nav glyph a bucket draws with, for a push that named none.
  static String _glyphOf(String title) => switch (_bucketOf(title)) {
        'Fees' => 'fees',
        'Attendance' => 'attendance',
        'Exams' => 'exams',
        'Chat' => 'chat',
        'Transport' => 'transport',
        _ => 'communication',
      };

  /// Why this phone is not registered for push, when it is not.
  ///
  /// `device_tokens` is `unique (token)` and `device_tokens_update` is
  /// `using (profile_id = auth.uid())`, so the second account on a phone
  /// cannot take over the row the first one owns: its `ON CONFLICT DO UPDATE`
  /// is refused by RLS. That refusal was swallowed into a `debugPrint`, which
  /// meant push silently reached exactly one of the logins on the phone —
  /// whichever registered last — and the "n waiting elsewhere" badge on the
  /// account switcher could never be fed for the other. Nothing said so.
  ///
  /// It is still refused; what changed is that it is now a fact the app
  /// holds and can show, rather than a line in a log nobody reads. The real
  /// repair is server-side — see the note in this method.
  String? pushRegistrationError;

  Future<void> registerDevice() async {
    final c = client;
    final token = PushService.fcmToken;
    if (c == null || session == null) return;
    if (token == null || token.isEmpty) return;
    final uid = session?.user.id;
    if (uid == null || liveSchoolId == null) return;
    try {
      final row = {
        'school_id': liveSchoolId,
        'profile_id': uid,
        'token': token,
        // `Platform.isIOS`, not the constant 'android' this sent on every
        // device. The column is checked `web|ios|android`, so an iPhone was
        // not refused — it was recorded as an Android handset, and anything
        // reading the estate's platform mix was simply wrong.
        'platform': Platform.isIOS ? 'ios' : 'android',
        // The cascade routes by audience; a parent must not be counted as
        // reachable staff.
        'audience': (roleKey == 'parent' || roleKey == 'student') ? 'parents' : 'staff',
        'last_seen': DateTime.now().toUtc().toIso8601String(),
      };

      /*
       * ── Two schemas, one client ──────────────────────────────────────────
       * 0613 re-keys this table from `(token)` to `(profile_id, token)` so that
       * every account signed in on one phone can hold the same install's token
       * instead of the first one owning it — which is the TODO below, and the
       * cause of the error message this method sets.
       *
       * It is not applied everywhere. So the correct target is tried first and
       * 42P10 — PostgREST's "no unique constraint matching" — is read as "this
       * database is still on the old key", not as a failure. The day 0613
       * lands, the first attempt succeeds and the fallback stops being used
       * without anybody editing this file. `src/features/communication/
       * actions.ts` straddles it the same way, for the same reason.
       */
      try {
        await c
            .from('device_tokens')
            .upsert(row, onConflict: 'profile_id,token');
      } on PostgrestException catch (e) {
        if (e.code != '42P10') rethrow;
        await c.from('device_tokens').upsert(row, onConflict: 'token');
      }
      pushRegistrationError = null;
      debugPrint('device registered for push ($roleKey)');
    } catch (e) {
      // Never fatal: a phone that cannot register still reads everything in
      // the app, it just will not be rung.
      debugPrint('device token registration failed: $e');
      // ...but it is said out loud now. The overwhelmingly likely cause is
      // the second-account case above: one FCM token can be one
      // `device_tokens` row, and that row belongs to whoever claimed it
      // first.
      //
      // TODO(handoff): a migration adding a definer —
      // `register_device_token(school, token, platform, audience)` — that
      // re-points an existing row at `auth.uid()` would let every account on
      // a phone hold the token in turn, which is what `_onPush`'s routing by
      // `data['profile_id']` already assumes. Nothing in the app can fix it:
      // `device_tokens_update` and `device_tokens_delete` are both
      // `profile_id = auth.uid()`, so account B can neither update nor
      // delete account A's row.
      pushRegistrationError =
          'This phone could not be registered for notifications on this '
          'account. Another signed-in account on it holds the registration.';
    }
  }

  // ─────────────────── The staff home's figures ───────────────────

  /// `attendance_dashboard` plus the two pending-approval counts. The staff
  /// home used to print `₹84,250`, `3 waiting` and `8 students` to everyone,
  /// in every school, for ever — numbers that looked like the day's work and
  /// were nobody's.
  Map<String, dynamic>? attendanceBoard;
  int pendingApprovals = 0;
  bool staffBoardLoading = false;

  int _asIntOf(Object? v) => v is int ? v : int.tryParse('${v ?? ''}') ?? 0;

  int get rollToday => _asIntOf(attendanceBoard?['roll']);
  int get markedToday => _asIntOf(attendanceBoard?['marked_today']);

  /// Has a register been taken anywhere in the school today?
  ///
  /// NOT "is my own class done". `marked_today` is a row count, not a count of
  /// sections closed: `attendance_dashboard` selects every `public.attendance`
  /// row for the school on today's date with no class filter and counts them
  /// (0461). So this is school-wide, and a teacher reading "Marked" on the home
  /// strip may be reading somebody else's register. The comment here said
  /// "counts the sections closed", which is what it would have to count for the
  /// strip to mean what it looks like it means.
  bool get registerTaken => markedToday > 0;

  Future<void> loadStaffBoard() async {
    final c = client;
    if (c == null || session == null) return;
    staffBoardLoading = true;
    notifyListeners();
    // The approvals count (see below) is started alongside the register
    // strip rather than after it: the two tiles answer separate questions.
    // `ignore()` only keeps an early failure from being reported as a crash
    // before the `await` below; that `await` still throws it, as before.
    final approvals = LeaveDesk.load()..ignore();
    try {
      // The year being looked at, named.
      //
      // `attendance_dashboard(p_session_id uuid DEFAULT NULL)` falls back to
      // the school's CURRENT session when it is not told, and it was never
      // told — so the register strip answered for 2026-27 whatever the year
      // chip said, and switching the year moved the chip and nothing else.
      // `loadAdmissionDashboard` has always passed it; these two had not.
      final sid = activeYearId;
      final res = await c.rpc('attendance_dashboard',
          params: {if (sid != null && sid.isNotEmpty) 'p_session_id': sid});
      attendanceBoard = (res as Map).cast<String, dynamic>();
    } catch (e) {
      debugPrint('attendance board load failed: $e');
    }
    // The SAME read the Approvals screen draws from, and for the reason the
    // tile was wrong: counting the two tables counted what this login may
    // READ, and the screen lists what she may DECIDE. Those are different
    // sets, and RLS makes them differ in four ordinary ways — her own pending
    // application is readable and is not hers to answer; a chain that names
    // her at level 2 is readable while level 1 is still open; `students:view`
    // shows every child's application while only her own class's is hers; and
    // `leave_management:view` shows the whole school's. Each one printed a
    // number on the home screen that opened an empty queue.
    //
    // So the tile asks `LeaveDesk` rather than restating the rule: one
    // definition of "waiting on me", in the file that already owns it.
    pendingApprovals = (await approvals).waitingCount;
    staffBoardLoading = false;
    notifyListeners();
  }

  // ─────────────────── The student's own record ───────────────────

  /// The full `students` row, by student id.
  ///
  /// Read straight from the table rather than through an RPC, which is what
  /// the web's profile page does too. RLS does the scoping: a parent's select
  /// returns their own child and nobody else's, and a staff select returns
  /// the school's — so the SAME query serves both sides and neither can widen
  /// it by asking differently.
  final studentRecords = <String, Map<String, dynamic>>{};
  final _studentLoading = <String>{};
  String? studentRecordError;

  Map<String, dynamic>? studentRecord(String? id) =>
      id == null ? null : studentRecords[id];

  Future<void> loadStudentRecord(String? id) async {
    final c = client;
    if (c == null || session == null) return;
    if (id == null || id.isEmpty) return;
    if (studentRecords.containsKey(id) || _studentLoading.contains(id)) return;
    _studentLoading.add(id);
    try {
      final res = await c.from('students').select().eq('id', id).maybeSingle();
      if (res != null) {
        studentRecords[id] = (res as Map).cast<String, dynamic>();
        studentRecordError = null;
      }
    } catch (e) {
      debugPrint('student record load failed: $e');
      studentRecordError = 'Could not read the record.';
    } finally {
      _studentLoading.remove(id);
      notifyListeners();
    }
  }

  bool isLoadingStudent(String? id) => id != null && _studentLoading.contains(id);

  /// The staff directory. RLS scopes the select to the reader's school, and
  /// the `students` grant decides whether the screen opens at all — so this
  /// never has to name a school or a permission itself.
  List<Map<String, dynamic>> studentDirectory = [];
  bool directoryLoading = false;
  String? directoryError;
  int directoryTotal = 0;

  /// How many children are actually on the roll, which is NOT
  /// [directoryTotal]: that is the length of a list capped at 60, and a header
  /// must not quote a cap as the size of a school. Counted separately over the
  /// same two predicates the list uses — active, and in the academic year on
  /// screen — so the number and the list are answers to one question. The web
  /// prints an exact `{ count: 'exact' }` for the same header.
  ///
  /// Zero means "not counted yet" as well as "nobody", which is why the
  /// screen may only print it once a read has landed.
  int studentsOnRolls = 0;
  String _directoryQuery = '';

  /// What the list is narrowed to beside the search — the web's filter bar.
  /// Held here rather than on the screen because the list is reloaded from
  /// here too (a year switch, a student just added), and a reload that forgot
  /// the filter would show the whole school under a strip that says "UKG".
  StudentFilter studentFilter = StudentFilter.none;

  /// Which read is the newest. A search, a filter and a year switch can all
  /// be in flight at once; only the last one asked may land.
  int _directorySeq = 0;

  /// The columns a student search actually looks in, as one `.or()` expression.
  ///
  /// ── What was missing, and why each one matters ────────────────────────────
  /// The search box's hint reads "Name, roll or admission number" and the
  /// filter covered `first_name`, `last_name` and `admission_no` only — so a
  /// teacher with the register in front of her typed "17" and got nothing back,
  /// on a column that was already being SELECTED and simply never searched.
  ///
  /// `roll_no` is an integer, so it takes an `eq` and not an `ilike` — a cast
  /// in a PostgREST logic tree is the kind of thing that comes back 400 and is
  /// read as "no such child" — and the clause is added only when the text is a
  /// whole number, which is the only time it could match anything.
  ///
  /// `guardian_name` and `father_name` are the web's (`students/page.tsx`
  /// searches all five and its empty state names them). They are the search a
  /// desk actually makes: the parent rang, give me the child by the father's
  /// name. Not selected into the list — nothing on screen prints them — but a
  /// filter does not need the column projected.
  static String _studentSearchOr(String query, String op) {
    final roll = int.tryParse(query.trim());
    return [
      'first_name.ilike.$op',
      'last_name.ilike.$op',
      'admission_no.ilike.$op',
      'guardian_name.ilike.$op',
      'father_name.ilike.$op',
      if (roll != null) 'roll_no.eq.$roll',
    ].join(',');
  }

  /// [query] left out keeps the search already on screen: a reload after a
  /// year switch or an add must not quietly drop what the box still says.
  Future<void> loadStudentDirectory({String? query}) async {
    final c = client;
    if (c == null || session == null) return;
    query ??= _directoryQuery;
    _directoryQuery = query;
    final seq = ++_directorySeq;
    directoryLoading = true;
    notifyListeners();
    try {
      // ── Who is on the roll, and in WHICH year ─────────────────────────
      //
      // Both filters were missing and both show up as a longer list than
      // the browser's. A child is one `students` row PER YEAR, so a
      // promoted pupil appeared once per year they were ever enrolled —
      // with last year's class name on one of the rows, and no way for
      // the teacher to tell which was current. And `status` was selected
      // and never used, so a transferred-out or struck-off child sat in
      // the directory looking enrolled, with live contact details and a
      // tappable record behind them. `apply_tenant_rls('students')` adds
      // neither predicate; the web applies both
      // (`src/app/(dashboard)/students/page.tsx`), defaulting to active
      // and treating "all academic years" as a separate explicit answer.
      //
      // The 60-row cap made the duplicates worse than untidy: the oldest
      // could push current pupils out of the list altogether.
      //
      // The status is now the filter's (active by default, as on the
      // web), alongside its class, section, gender and admission type.
      var sel = studentFilter.applyTo(c
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, '
              'section, roll_no, status, academic_session_id, gender'));
      final year = activeYearId;
      if (year != null && year.isNotEmpty) {
        sel = sel.eq('academic_session_id', year);
      }
      final q = query.trim();
      if (q.isNotEmpty) {
        // Name, admission number, roll number, or a PARENT's name — the five
        // things a desk actually has to hand, and the five the web searches
        // (`students/page.tsx`, whose own empty state names them).
        //
        // QUOTED, because `.or()` takes a filter EXPRESSION and the comma,
        // the bracket and the dot are PostgREST's own grammar: searching
        // "Kumar, R" sent a tree PostgREST cannot parse and the answer came
        // back 400 PGRST100, which this catch turned into "No student
        // matches" — reporting an absence instead of a failure. Same rule as
        // the web's `likeOperand`.
        final op = likeOperand(q);
        sel = sel.or(_studentSearchOr(q, op));
      }
      final rows = await sel
          .order('class_name', ascending: true)
          .order('first_name', ascending: true)
          .limit(60);
      // A later keystroke or filter may have overtaken this one in flight;
      // its answer is the stale one and must not replace the newer list.
      if (seq != _directorySeq) return;
      studentDirectory = [
        for (final r in rows as List) (r as Map).cast<String, dynamic>(),
      ];
      directoryTotal = studentDirectory.length;
      directoryError = null;
      // Alongside the list, exactly as the staff room counts its own — see
      // `_countStaff`. Not awaited: the list is what the screen is waiting
      // for, and a header figure arriving a moment later is better than a
      // list that does.
      unawaited(_countStudents(query, seq));
    } catch (e) {
      debugPrint('student directory load failed: $e');
      if (seq != _directorySeq) return;
      // ── The database's own sentence, not a generic one ──────────────────
      //
      // This read the exception, threw it away and set a literal, with the real
      // reason going only to `debugPrint`. Everywhere else in the app the
      // server's words reach the screen — `reasonOf` is written for exactly
      // this and folds only the useless row-level-security wording into a human
      // sentence — and this is one of the two screens most likely to meet a
      // scope refusal, where the message is the only thing that would tell a
      // teacher WHICH grant is missing.
      directoryError = reasonOf(e);
    } finally {
      if (seq == _directorySeq) directoryLoading = false;
      notifyListeners();
    }
  }

  /// The exact size of the roll behind the capped list.
  ///
  /// `count()` on the table rather than `select('id').count()`: a HEAD request
  /// that fetches no rows at all, which is the whole point of asking for a
  /// number. The predicates are deliberately the SAME three the list applies
  /// — active, this academic year, and the search if there is one — because a
  /// count taken over a wider set than the list would contradict it, which is
  /// the defect `directoryTotal` already had in the other direction.
  ///
  /// Left at whatever it was if the count fails. A header that blinks to zero
  /// reads as a school that has lost its pupils.
  Future<void> _countStudents(String query, int seq) async {
    final c = client;
    if (c == null || session == null) return;
    try {
      var sel = studentFilter.applyTo(c.from('students').count());
      final year = activeYearId;
      if (year != null && year.isNotEmpty) {
        sel = sel.eq('academic_session_id', year);
      }
      final q = query.trim();
      if (q.isNotEmpty) {
        // The SAME expression the list builds — a count taken over a wider or
        // narrower set than the list would contradict it, which is the whole
        // reason `_studentSearchOr` is one function and not two literals.
        final op = likeOperand(q);
        sel = sel.or(_studentSearchOr(q, op));
      }
      final n = await sel;
      // A later keystroke or filter may have overtaken this one in flight.
      if (seq != _directorySeq) return;
      studentsOnRolls = n;
      notifyListeners();
    } catch (e) {
      debugPrint('student count failed: $e');
    }
  }

  /// The classes the Students filter offers for the year on screen, in the
  /// school's own order (`classes.sort_order`, as the web's filter bar sorts
  /// them), each with its sections by name — `students.section` is text.
  ///
  /// Cached per year for the session: a school sets its classes once a year,
  /// and the strip asks every time the screen opens. An empty answer is not
  /// cached, for the reason [_labelMap] gives.
  final _classChoices = <String, List<ClassChoice>>{};

  Future<List<ClassChoice>> studentClassChoices() async {
    final year = activeYearId ?? '';
    final cached = _classChoices[year];
    if (cached != null) return cached;
    final c = client;
    if (c == null) return const [];
    try {
      var classQuery = c.from('classes').select('id, name');
      if (year.isNotEmpty) classQuery = classQuery.eq('academic_session_id', year);
      final classes = await classQuery.order('sort_order').order('name');
      final ids = [for (final r in classes as List) '${(r as Map)['id']}'];
      final sections = ids.isEmpty
          ? const []
          : await c
              .from('sections')
              .select('name, class_id')
              .inFilter('class_id', ids)
              .order('sort_order')
              .order('name');
      final sectionNames = <String, Set<String>>{};
      for (final r in sections) {
        final row = (r as Map).cast<String, dynamic>();
        final name = '${row['name'] ?? ''}'.trim();
        if (name.isEmpty) continue;
        (sectionNames['${row['class_id']}'] ??= <String>{}).add(name);
      }
      // One entry per class NAME: with no year on screen, last year's "UKG"
      // and this year's are one choice, as `class_name = 'UKG'` is one filter.
      final byName = <String, Set<String>>{};
      for (final r in classes) {
        final row = (r as Map).cast<String, dynamic>();
        final name = '${row['name'] ?? ''}'.trim();
        if (name.isEmpty) continue;
        (byName[name] ??= <String>{}).addAll(sectionNames['${row['id']}'] ?? const {});
      }
      final out = [for (final e in byName.entries) ClassChoice(e.key, e.value.toList())];
      if (out.isNotEmpty) _classChoices[year] = out;
      return out;
    } catch (e) {
      debugPrint('class choices load failed: $e');
      return const [];
    }
  }


  // ─────────────────── The staff room, from the database ───────────────────

  /// The school's own people, newest-joined last. Deliberately the same shape
  /// as the student directory above: a plain select that RLS scopes to the
  /// reader's school, with the `staff` grant deciding whether the screen
  /// opens at all — so this names neither a school nor a permission.
  List<Map<String, dynamic>> staffDirectory = [];
  bool staffDirectoryLoading = false;
  String? staffDirectoryError;

  /// How many are on the establishment, which is NOT the length of the list:
  /// the select is capped, and the roster header must not quote a cap as the
  /// size of the staff room. Counted separately, over active rows only.
  int staffOnRolls = 0;
  int staffWithLogin = 0;

  String _staffQuery = '';

  /// Department, gender and status — the web roster's strip and status
  /// select, plus gender. Held here for the reason [studentFilter] is.
  StaffFilter staffFilter = StaffFilter.none;
  int _staffSeq = 0;

  /// [query] left out keeps the search already on screen.
  Future<void> loadStaffDirectory({String? query}) async {
    final c = client;
    if (c == null || session == null) return;
    query ??= _staffQuery;
    _staffQuery = query;
    final seq = ++_staffSeq;
    staffDirectoryLoading = true;
    notifyListeners();
    try {
      var sel = staffFilter.applyTo(c.from('staff').select(
          'id, employee_no, first_name, last_name, phone, email, department, '
          'designation, department_id, designation_id, date_of_joining, '
          'status, username, login_enabled, gender'));
      final q = query.trim();
      if (q.isNotEmpty) {
        // Name, employee number or telephone — the three things somebody
        // looking for a colleague actually has to hand. Quoted for the reason
        // `likeOperand` exists: a surname with a comma in it used to come
        // back 400 PGRST100.
        final op = likeOperand(q);
        sel = sel.or('first_name.ilike.$op,last_name.ilike.$op,'
            'employee_no.ilike.$op,phone.ilike.$op');
      }
      final rows = await sel
          .order('status', ascending: true)
          .order('first_name', ascending: true)
          .limit(80);
      // A later keystroke or filter may have overtaken this one in flight;
      // its answer is the stale one and must not replace the newer list.
      if (seq != _staffSeq) return;

      /*
       * `staff.department` and `staff.designation` are labels the staff FORM
       * writes alongside the ids. A row written by anything else — a seed, a
       * bulk import, a migration — carries the id and no label, and renaming a
       * department updates `departments.name` and nothing else, so a cached
       * label can also simply be out of date. The id is the truth in both
       * cases; the stored text stays as the fallback for a row whose
       * department has since been deleted. This is what the web's roster does
       * (`app/(dashboard)/staff/page.tsx`).
       *
       * Both lookups sit behind the `departments` grant, which a class teacher
       * does not hold. RLS then returns no rows rather than an error: the maps
       * come back empty, every label falls back to the stored text, and there
       * is nothing to special-case.
       */
      final labels = await Future.wait([
        _labelMap('departments'),
        _labelMap('designations'),
      ]);
      final departments = labels[0], designations = labels[1];

      final list = <Map<String, dynamic>>[];
      for (final r in rows as List) {
        final row = (r as Map).cast<String, dynamic>();
        final dept = departments[row['department_id']];
        final desig = designations[row['designation_id']];
        if (dept != null && dept.isNotEmpty) row['department'] = dept;
        if (desig != null && desig.isNotEmpty) row['designation'] = desig;
        list.add(row);
      }
      if (seq != _staffSeq) return;
      staffDirectory = list;
      staffDirectoryError = null;
    } catch (e) {
      debugPrint('staff directory load failed: $e');
      if (seq != _staffSeq) return;
      // The server's own words — see the student directory above, which threw
      // the same exception away for the same reason.
      staffDirectoryError = reasonOf(e);
    } finally {
      // Only the newest request may put the screen back on its feet: a stale
      // answer landing late must not report "loaded" over a search that is
      // still in flight.
      if (seq == _staffSeq) staffDirectoryLoading = false;
      notifyListeners();
    }
    // The header only quotes the counts when nothing is being searched for,
    // and they do not depend on the query, so a keystroke does not re-count.
    if (query.trim().isEmpty) unawaited(_countStaff());
  }

  /// id → name for one of the two label tables, or an empty map if this login
  /// may not read it. Never throws: a refused lookup must not lose the list it
  /// was only decorating.
  ///
  /// Cached for the life of the session. A school writes its departments once
  /// and the directory re-reads on every debounced keystroke; without this,
  /// typing a name costs three round trips instead of one. Cleared with the
  /// rest of the account's data on sign-out.
  final _labelMaps = <String, Map<String, String>>{};

  Future<Map<String, String>> _labelMap(String table) async {
    final cached = _labelMaps[table];
    if (cached != null) return cached;
    final c = client;
    if (c == null) return const {};
    try {
      final rows = await c.from(table).select('id, name');
      final out = <String, String>{};
      for (final r in rows as List) {
        final row = (r as Map).cast<String, dynamic>();
        out['${row['id']}'] = '${row['name'] ?? ''}';
      }
      // An empty answer is not cached: it is what a login with no
      // `departments` grant gets, and it is also what a network that failed
      // gets, and the second one is worth asking again.
      if (out.isNotEmpty) _labelMaps[table] = out;
      return out;
    } catch (e) {
      debugPrint('$table labels load failed: $e');
      return const {};
    }
  }

  /// The departments the Staff filter offers, by name. Empty for a login
  /// that may not read them — the strip then leaves the chip out.
  Future<List<(String, String)>> staffDepartmentChoices() async {
    final map = await _labelMap('departments');
    final list = [for (final e in map.entries) if (e.value.trim().isNotEmpty) (e.key, e.value)];
    list.sort((a, b) => a.$2.toLowerCase().compareTo(b.$2.toLowerCase()));
    return list;
  }

  /// The two figures in the roster header. Counted rather than measured, and
  /// left at whatever they were if the count fails — a header that blinks to
  /// zero reads as a school that has lost its staff.
  Future<void> _countStaff() async {
    final c = client;
    if (c == null || session == null) return;
    try {
      // `count()` on the table rather than `select('id').count()`: it is a
      // HEAD request that fetches no rows at all, which is the whole point of
      // asking for a number.
      staffOnRolls = await c.from('staff').count().eq('status', 'active');
      staffWithLogin = await c
          .from('staff')
          .count()
          .eq('status', 'active')
          .eq('login_enabled', true);
      notifyListeners();
    } catch (e) {
      debugPrint('staff count failed: $e');
    }
  }

  /// One colleague's whole `staff` row, by id.
  ///
  /// Read straight from the table for the same reason the student record is:
  /// RLS does the scoping, so the query cannot be widened by asking
  /// differently, and the record screen cannot become a side door into another
  /// school's staff room.
  final staffRecords = <String, Map<String, dynamic>>{};
  final _staffLoading = <String>{};
  String? staffRecordError;

  Map<String, dynamic>? staffRecord(String? id) =>
      id == null ? null : staffRecords[id];

  bool isLoadingStaff(String? id) => id != null && _staffLoading.contains(id);

  /* ── my own attendance and my own payslips (0587) ───────────────────── */

  /// day-of-month → the same letters the student calendar uses, for the month
  /// in [myAttYear] / [myAttMonth].
  final myAttendance = <int, String>{};

  /// day → (in, out), as the reader saw it.
  final myPunches = <int, (String, String)>{};

  /// day → minutes late, for the days the reader saw somebody arrive late.
  ///
  /// Lateness is NOT a status: the check constraint on `staff_attendance_days`
  /// is present/absent/leave/holiday, and 0382 put the minutes on the row
  /// instead, with the reasoning for not making it a status written out there.
  /// `my_attendance_days` has returned `late_minutes` since 0587 and
  /// `loadMyAttendance` read neither it nor `early_minutes` — so every late
  /// morning the school recorded about this person arrived in the result set
  /// and was dropped on the floor, while the web gives the same person a
  /// Late-days column and counts `late` beside the mark totals.
  ///
  /// Only the days with a figure on them are in here, so `containsKey` is the
  /// question "was this person late that day" and the value is by how much.
  final myLateMinutes = <int, int>{};

  // The school's clock, not the handset's — the same rule, and the same
  // reasoning, as `attendanceYear` on the family side. `staff_screens.dart`
  // already dates the register itself off `Register.schoolToday`, so the month
  // this screen opens on has to come from the same answer or a teacher on a
  // phone set to another zone reads her own month off by one.
  late int myAttYear = Register.schoolToday.year;
  late int myAttMonth = Register.schoolToday.month;
  bool myAttendanceLoaded = false, myAttendanceLoading = false;
  String? myAttendanceError;

  /// Payslips from cycles the school has finished.
  List<Map<String, dynamic>> myPayslips = [];
  bool myPayslipsLoaded = false, myPayslipsLoading = false;
  String? myPayslipsError;

  static String _attLetter(String status) {
    final x = status.trim().toLowerCase();
    if (x.isEmpty) return '';
    if (x.startsWith('ha')) return 'F';
    if (x.startsWith('p')) return 'P';
    if (x.startsWith('a')) return 'A';
    if (x.startsWith('l')) return 'L';
    if (x.startsWith('t')) return 'T';
    if (x.startsWith('h') || x.startsWith('w') || x.startsWith('o')) return 'H';
    return 'P';
  }

  static String _clock(Object? v) {
    final t = (v ?? '').toString();
    if (t.length < 5) return '—';
    final h = int.tryParse(t.substring(0, 2)) ?? 0;
    final mm = t.substring(3, 5);
    final h12 = h % 12 == 0 ? 12 : h % 12;
    return '$h12:$mm ${h < 12 ? 'am' : 'pm'}';
  }

  Future<void> setMyAttendanceMonth(int year, int month) async {
    var y = year, m = month;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    if (m > 12) {
      m = 1;
      y += 1;
    }
    final now = Register.schoolToday;
    if (DateTime(y, m).isAfter(DateTime(now.year, now.month))) return;
    myAttYear = y;
    myAttMonth = m;
    myAttendanceLoaded = false;
    notifyListeners();
    await loadMyAttendance(force: true);
  }

  Future<void> loadMyAttendance({bool force = false}) async {
    final c = client;
    if (c == null || session == null || isShowroom) return;
    if (!force && (myAttendanceLoaded || myAttendanceLoading)) return;
    myAttendanceLoading = true;
    notifyListeners();
    try {
      final first = DateTime(myAttYear, myAttMonth, 1);
      final last = DateTime(myAttYear, myAttMonth + 1, 0);
      String iso(DateTime d) =>
          '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-'
          '${d.day.toString().padLeft(2, '0')}';
      final rows = await c.rpc('my_attendance_days',
          params: {'p_from': iso(first), 'p_to': iso(last)}) as List<dynamic>;
      myAttendance.clear();
      myPunches.clear();
      myLateMinutes.clear();
      for (final r in rows) {
        final m = (r as Map).cast<String, dynamic>();
        final d = DateTime.tryParse((m['date'] ?? '').toString());
        if (d == null) continue;
        // ── The flag is carried ALONGSIDE the status, never over it ────────
        //
        // This was `is_weekly_off == true ? 'H' : _attLetter(status)`, so the
        // flag beat the status: a weekly-off day the office had marked
        // `present` — somebody who came in on their Sunday — rendered as
        // "Holiday · School closed" and was dropped from both the PRESENT count
        // and the month-percentage denominator. The web keeps the two apart
        // (`isWeeklyOff` sits beside `mark` in `staff-register.ts`) and counts
        // the stored status, so the same day reads Present there and is
        // counted. 0382's own note says why the day matters: it is the row that
        // lets somebody notice they worked and owe them the day back — and this
        // was the surface erasing it.
        //
        // The flag still decides a day with NO status on it, which is what it
        // is for: a rostered weekly off nobody marked is a holiday, not a
        // blank.
        final letter = _attLetter((m['status'] ?? '').toString());
        myAttendance[d.day] =
            letter.isEmpty && m['is_weekly_off'] == true ? 'H' : letter;
        if (m['first_in'] != null) {
          myPunches[d.day] = (_clock(m['first_in']), _clock(m['last_out']));
        }
        // Read rather than discarded — see [myLateMinutes]. Zero is not
        // lateness, so it is left out rather than stored as a nought a screen
        // would then have to test for.
        final late = m['late_minutes'];
        final mins = late is int ? late : int.tryParse('${late ?? ''}') ?? 0;
        if (mins > 0) myLateMinutes[d.day] = mins;
      }
      myAttendanceError = null;
    } catch (e) {
      debugPrint('my attendance failed: $e');
      myAttendanceError = e is PostgrestException ? e.message : e.toString();
    } finally {
      myAttendanceLoaded = true;
      myAttendanceLoading = false;
      notifyListeners();
    }
  }

  Future<void> loadMyPayslips({bool force = false}) async {
    final c = client;
    if (c == null || session == null || isShowroom) return;
    if (!force && (myPayslipsLoaded || myPayslipsLoading)) return;
    myPayslipsLoading = true;
    notifyListeners();
    try {
      final rows = await c.rpc('my_payslips') as List<dynamic>;
      myPayslips = [
        for (final r in rows) (r as Map).cast<String, dynamic>(),
      ];
      myPayslipsError = null;
    } catch (e) {
      debugPrint('my payslips failed: $e');
      myPayslipsError = e is PostgrestException ? e.message : e.toString();
    } finally {
      myPayslipsLoaded = true;
      myPayslipsLoading = false;
      notifyListeners();
    }
  }

  /* ── the signed-in staff member's OWN row ───────────────────────────── */
  //
  // `/staff/settings` is called "My profile" and printed `const Text('Sunita
  // Nair')`, "Greenwood High · 2026–27" and "Class teacher V A · Maths IV–VII"
  // to whoever signed in. `/staff/payroll` was headed "Sunita Nair · your
  // payslips" over a net pay of ₹48,250. Both were somebody else's identity
  // shown to a real person as their own.

  /// This login's own `staff` row, or null until it is read.
  Map<String, dynamic>? myStaff;
  bool _myStaffLoading = false;

  String? get myStaffId => _myStaffId;
  String? _myStaffId;

  /// The signed-in person's name, as the school holds it.
  ///
  /// Falls back to the account label — which comes from the profile — and
  /// only then to the showroom's fixture. Never a literal.
  String get myName {
    final f = (myStaff?['first_name'] ?? '').toString().trim();
    final l = (myStaff?['last_name'] ?? '').toString().trim();
    final full = [f, l].where((x) => x.isNotEmpty).join(' ');
    if (full.isNotEmpty) return full;
    return account.name;
  }

  /// "Teacher · Academics", or the account's own subtitle when the staff row
  /// says nothing.
  String get myRoleLine {
    final d = (myStaff?['designation'] ?? '').toString().trim();
    final dept = (myStaff?['department'] ?? '').toString().trim();
    final line = [d, dept].where((x) => x.isNotEmpty).join(' · ');
    if (line.isNotEmpty) return line;
    if (roleNames.isNotEmpty) return roleNames.join(' · ');
    return account.sub;
  }

  /// Read `my_staff_id()` and then the row it names.
  ///
  /// The id comes from the definer rather than from a `staff` lookup on the
  /// profile, because a teacher holds no grant on `staff` — the same wall
  /// `/staff/approvals` hit. The row itself IS readable: a staff member can
  /// always see their own.
  Future<void> loadMyStaff({bool force = false}) async {
    final c = client;
    if (c == null || session == null || isShowroom) return;
    if (!force && (myStaff != null || _myStaffLoading)) return;
    _myStaffLoading = true;
    try {
      final id = (await c.rpc('my_staff_id'))?.toString();
      _myStaffId = (id == null || id.isEmpty) ? null : id;
      if (_myStaffId != null) {
        final res =
            await c.from('staff').select().eq('id', _myStaffId!).maybeSingle();
        if (res != null) myStaff = (res as Map).cast<String, dynamic>();
      }
    } catch (e) {
      debugPrint('my staff row failed: $e');
    } finally {
      _myStaffLoading = false;
      notifyListeners();
    }
  }

  Future<void> loadStaffRecord(String? id) async {
    final c = client;
    if (c == null || session == null) return;
    if (id == null || id.isEmpty) return;
    if (staffRecords.containsKey(id) || _staffLoading.contains(id)) return;
    _staffLoading.add(id);
    try {
      final res = await c.from('staff').select().eq('id', id).maybeSingle();
      if (res != null) {
        final row = (res as Map).cast<String, dynamic>();
        // The label pair again, for the one row. Resolved here as well as in
        // the list because the record is also reached from a notification tap
        // and from a back stack, neither of which has been through the list.
        final labels = await Future.wait([
          _labelMap('departments'),
          _labelMap('designations'),
        ]);
        final dept = labels[0][row['department_id']];
        final desig = labels[1][row['designation_id']];
        if (dept != null && dept.isNotEmpty) row['department'] = dept;
        if (desig != null && desig.isNotEmpty) row['designation'] = desig;
        // Who they report to is a staff id, and an id on a profile screen is
        // no use to anybody. Resolved to a name, and left out when the lookup
        // finds nothing rather than printed as a uuid.
        final head = row['reporting_head_id'];
        if (head != null) row['reporting_head_name'] = await _staffName(head.toString());
        staffRecords[id] = row;
        staffRecordError = null;
      }
    } catch (e) {
      debugPrint('staff record load failed: $e');
      staffRecordError = 'Could not read the record.';
    } finally {
      _staffLoading.remove(id);
      notifyListeners();
    }
  }

  Future<String?> _staffName(String id) async {
    final c = client;
    if (c == null) return null;
    try {
      final r = await c
          .from('staff')
          .select('first_name, last_name')
          .eq('id', id)
          .maybeSingle();
      if (r == null) return null;
      final row = (r as Map).cast<String, dynamic>();
      final name =
          '${row['first_name'] ?? ''} ${row['last_name'] ?? ''}'.trim();
      return name.isEmpty ? null : name;
    } catch (e) {
      debugPrint('reporting head lookup failed: $e');
      return null;
    }
  }

  // ─────────────────────── Academic year ───────────────────────

  /// The years this login may look at, newest first. Empty until a load
  /// answers — the header simply shows nothing rather than guessing.
  List<AcademicYear> years = [];

  /// The one being looked at. Defaults to the current session; falls back to
  /// the newest the account actually has.
  String? activeYearId;

  AcademicYear? get activeYear {
    if (years.isEmpty) return null;
    return years.firstWhere((y) => y.id == activeYearId,
        orElse: () => years.firstWhere((y) => y.isCurrent, orElse: () => years.first));
  }

  /// Offer the control only when there is somewhere to go. One year is not a
  /// choice, and a switcher that cannot switch is furniture.
  bool get canSwitchYear => years.length > 1;

  /// The modules whose RECORDS belong to a year, and are therefore read-only
  /// while a past year is selected — the web's `YEAR_LOCKED_PAGES`
  /// (`src/lib/academic-year.ts`), spelt the same.
  ///
  /// Configuration is deliberately absent, for the web's own reason: locking
  /// Settings would mean selecting 2024-25 also locks the screen that marks a
  /// year active, so the way out of the lock would be inside it.
  static const yearLockedPages = {
    'students',
    'student_letters',
    'admissions',
    'admission_fees',
    'attendance',
    // A result belongs to the year it was sat in. Once that year closes the
    // marks are history: a report card already sent home cannot be quietly
    // re-keyed from a session nobody is teaching any more.
    'exams',
    'fees',
    'promotion',
  };

  /// The year being looked at is a PAST one — its records are read-only.
  ///
  /// The web's `isHistorical`: a year that is not the active one and does not
  /// come after it. Future years are writable, because everything a school
  /// does in one is preparation.
  ///
  /// `is_active` decides it, not `is_closed`: `loadPermissions` builds the
  /// staff list without the closed flag at all, so a rule written on
  /// `isClosed` would never fire for staff — which is whose writes this
  /// guards.
  ///
  /// The ordering comes off `start_date` where the read carried one — see
  /// [AcademicYear.tense], which is the same derivation the web portal makes.
  /// The NAME is the fallback and used to be the only answer, parsed exactly
  /// as `shortLabel` parses it; it is still what a school whose sessions are
  /// not named as four-digit spans gets.
  bool get activeYearIsHistorical {
    final selected = activeYear;
    if (selected == null || selected.isCurrent) return false;
    final current = years.where((y) => y.isCurrent).firstOrNull;
    // A school with no year marked active has nothing to be historical
    // against; calling that read-only would lock the whole app over a
    // missing flag — the web says the same.
    if (current == null) return false;
    if (selected.isFuture) return false; // next year, prepared ahead
    final mine = _yearStart(selected.name);
    final now = _yearStart(current.name);
    if (mine != null && now != null && mine > now) return false; // next year
    return true;
  }

  static int? _yearStart(String name) {
    final m = RegExp(r'(\d{4})').firstMatch(name);
    return m == null ? null : int.tryParse(m.group(1)!);
  }

  /// Why a write on [page] is refused right now, or null when it is not.
  ///
  /// The phone had NO year lock at all. The app bar offers past years and
  /// labels them "Closed — a record only", switching to one re-boots the exam
  /// pickers for that year, and `_readOnlyWhy` on the marks screen tested the
  /// grant, `exams.status`, `board.keyable` and the batch status and had no
  /// year clause — so the boxes were enabled and Save worked, writing into a
  /// year the school had closed. The database is no backstop either: its
  /// guards read `exams.status`, so a past-year assessment still marked open
  /// accepts the row. On the web `requirePage('exams', 'edit')` throws
  /// `readOnlyMessage(year)` before any of that can happen.
  ///
  /// The sentence is the web's, word for word, so a teacher reads the same
  /// refusal on both surfaces.
  String? yearReadOnlyWhy(String page) {
    if (!yearLockedPages.contains(page)) return null;
    if (!activeYearIsHistorical) return null;
    final selected = activeYear?.label ?? 'That year';
    final current = years.where((y) => y.isCurrent).firstOrNull?.label;
    return current == null
        ? '$selected is not the current academic year, so its records are '
            'read-only.'
        : '$selected is a closed academic year, so its records are read-only. '
            'Switch to $current to make changes.';
  }

  /// Bumped every time the academic year actually changes.
  ///
  /// A screen cannot tell a year change from any other `notifyListeners()` —
  /// and there are hundreds — so watching `activeYearId` means remembering
  /// the last one you saw. This is that, once, for everybody: see the
  /// `YearAware` mixin in `widgets.dart`.
  int yearEpoch = 0;

  void selectYear(String id) {
    if (id == activeYearId || !years.any((y) => y.id == id)) return;
    activeYearId = id;
    yearEpoch++;
    // Everything read for the OLD year is now wrong, and most of it was
    // being kept.
    //
    // Three loaders were re-fired here and the rest were left alone, so a
    // year change moved the chip and the dashboards and nothing else: the
    // calendar kept the previous session's holidays, a teacher's leave
    // balances kept the previous year's ledger, the student roll kept the
    // previous year's roll, and every one of those screens guards its read
    // behind a `loaded` flag that was still true. Worse, the flag is checked
    // in `initState`, so a screen already OPEN never re-read even after the
    // flag was cleared — which is exactly the case a year switch is made in.
    //
    // So: forget, then re-read. See `_forgetYearScopedData`.
    _forgetYearScopedData();
    notifyListeners();
    _reloadForYear();
  }

  /// Drop everything whose answer depends on which academic year is being
  /// looked at, so nothing can be served from a cache that belongs to the
  /// year just left.
  ///
  /// Deliberately NOT everything `_resetLiveData` drops: the school, the
  /// login, its grants, its doors and the staff establishment are the same
  /// in every year, and clearing them would make a year switch flicker
  /// through an empty shell for no reason.
  void _forgetYearScopedData() {
    // A child is one `students` row PER YEAR, so these are keyed on an id
    // that changes with the year and would mostly self-invalidate. Mostly is
    // not a guarantee, and they are cheap to drop.
    _liveChild.clear();
    _liveResults.clear();
    _childLoading.clear();
    childRecordError.clear();
    _attendance.clear();
    liveSheets.clear();
    liveChildLabel.clear();
    studentRecords.clear();
    studentRecordError = null;

    // The ones that were plain `bool loaded` with no year in them at all —
    // every one of these was stale after a switch.
    calendarLoaded = false;
    calendarLoading = false;
    calendarError = null;
    liveEvents = [];

    staffLeave = StaffLeaveBoard.empty;
    staffLeaveLoading = false;

    // The rows as well as the flags. Clearing the flag alone makes the loader
    // ask again, which is necessary and not sufficient: until the answer
    // lands the screen goes on drawing what it already had — and after an
    // account switch what it already had is somebody else's payslip.
    //
    // TODO(handoff): the PAYSLIPS do not belong in this method at all — they
    // belong in `_resetLiveData`, which is the caller that actually needs them
    // dropped. `payroll_cycles` has no `academic_session_id`: it is keyed
    // `unique (school_id, month)` on a normalised first-of-month date (0172),
    // and `my_payslips()` takes no session argument, returning the last 36
    // locked cycles whatever the year chip says. So a year switch blanks the
    // list, re-reads, and gets the identical 36 rows back — the chip moves the
    // heading and nothing under it, plus a wasted round trip. Moving them needs
    // `mobile/test/year_switch_test.dart:60`, which asserts
    // `myPayslipsLoaded` is false after `selectYear`, and the YearAware comment
    // at `staff_screens2.dart:740-747`, which claims payslips are session-
    // stamped, to move with it.
    myAttendance.clear();
    myPunches.clear();
    myLateMinutes.clear();
    myAttendanceError = null;
    myPayslips = [];
    myPayslipsError = null;
    myAttendanceLoaded = false;
    myAttendanceLoading = false;
    myPayslipsLoaded = false;
    myPayslipsLoading = false;

    // The roll belongs to a session: a student enrolled in one is simply not
    // in another.
    studentDirectory = [];
    directoryTotal = 0;
    studentsOnRolls = 0;
    directoryError = null;

    attendanceBoard = null;
    pendingApprovals = 0;
    feesBoard = null;
    feesBoardError = null;
    // A class belongs to a session, and so does the list of who collected:
    // a filter carried into another year would name a class that is not in it.
    feesFrom = feesTo = null;
    feesClassId = feesClassName = feesMode = null;
    feesCollectorId = feesCollectorName = null;
    feesFilterOptions = null;
    admissionBoard = null;
    admissionRecent = const [];
    admissionBoardError = null;
  }

  /// Re-read what the person is most likely looking at RIGHT NOW.
  ///
  /// A screen that reads in `initState` will not read again on its own — it
  /// is already mounted — so clearing its flag is not enough on its own and
  /// the read has to be fired from here. Gated by grant so a parent does not
  /// fire four staff RPCs that the database would refuse anyway.
  void _reloadForYear() {
    unawaited(loadLiveExamData());
    unawaited(loadCalendar(force: true));
    if (can('fees')) unawaited(loadFeesDashboard());
    // 'admissions', with the S. The key spelt 'admission' is not in the
    // product's vocabulary at all — `src/lib/auth/permissions.ts` has
    // `admissions`, and this file's own route table says
    // `'/staff/admission': 'admissions'` two hundred lines up. So
    // `evaluateGrant` found no `grants['admission']` and refused everyone
    // but an admin: a clerk standing on the admission board who switched the
    // year chip had the board cleared by `_forgetYearScopedData` and never
    // re-read, leaving a funnel of zeroes and "No enquiries taken for this
    // year yet" over a season the browser showed in full.
    if (can('admissions')) unawaited(loadAdmissionDashboard());
    if (can('attendance')) unawaited(loadStaffBoard());
    if (can('students')) unawaited(loadStudentDirectory());
    // Own-record reads: a teacher's own leave and attendance need no page
    // grant — see `applying-for-own-leave-needs-no-page-key`.
    if (!account.isStaff) return;
    unawaited(loadStaffLeave(force: true));
    unawaited(loadMyAttendance(force: true));
  }

  /// Keep [years] in step with whatever just answered, without ever losing a
  /// selection the person made by hand.
  void _setYears(List<AcademicYear> next) {
    // ── Where each year sits in time ─────────────────────────────────────
    //
    // Answered here because it is the only place that sees the whole list:
    // "past" and "future" are statements about this year RELATIVE to the one
    // the school is living in, and a single row cannot answer them. The anchor
    // is the current year's `start_date`; a list with no current year in it
    // (a family with no child enrolled this session) has no anchor, and every
    // year they do have is then simply "not now" — reported as past, the safer
    // of the two since it is the one that reads as a closed record.
    //
    // Without this, `isClosed` — which for a parent is one child's `promoted`
    // flag (0342) — was the only thing any screen had to go on, so a school
    // that had opened next session and promoted children into it told the
    // family on the phone that next year "has closed".
    final anchor = next.where((y) => y.isCurrent).firstOrNull?.startsOn;
    final placed = [
      for (final y in next)
        y.withTense(y.isCurrent
            ? 'current'
            : (anchor != null &&
                    y.startsOn != null &&
                    y.startsOn!.isAfter(anchor))
                ? 'future'
                : 'past'),
    ];
    years = placed;
    if (placed.isEmpty) {
      activeYearId = null;
    } else if (!placed.any((y) => y.id == activeYearId)) {
      // A stored year the account no longer has is ignored rather than
      // honoured — the alternative is a screen that opens empty with a
      // control the reader has to discover to fix it.
      activeYearId =
          placed.firstWhere((y) => y.isCurrent, orElse: () => placed.first).id;
    }
  }

  /// Today, as a header prints it: "Friday 23 October".
  ///
  /// The fixtures are written around a demo "today" of Friday 23 October, so
  /// the showroom keeps that date and a real session gets the real one —
  /// a header that says Friday on a Tuesday is the first thing that gives a
  /// live app away as a mock-up.
  String get todayLabel {
    if (isShowroom) return 'Friday 23 October';
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
        'August', 'September', 'October', 'November', 'December'];
    // The school's day, not the handset's. A parent abroad opening the portal
    // is reading the school's records, so the date over them has to be the
    // school's — the same reason the web's greeting and "today" ring both go
    // through `schoolToday()` rather than the browser's zone.
    final n = Register.schoolToday;
    return '${days[n.weekday - 1]} ${n.day} ${months[n.month - 1]}';
  }

  /// The same, abbreviated for a header that also carries the school name.
  String get todayShort {
    if (isShowroom) return 'Friday 23 Oct';
    final full = todayLabel.split(' ');
    return '${full[0]} ${full[1]} ${full[2].substring(0, 3)}';
  }

  /// The school to PRINT. The live name when a session has answered, the
  /// fixture's otherwise — never a hard-coded "Greenwood High School" under
  /// an administrator who works somewhere else.
  String get schoolName =>
      (liveSchoolName != null && liveSchoolName!.isNotEmpty)
          ? liveSchoolName!
          : 'Greenwood High School';

  /// Which shell this login belongs in. Parents and students get the portal;
  /// everyone else is staff. Read after `loadPermissions()`, which is what
  /// learns the role — before that it answers for the portal, because an
  /// unknown role is far more likely to be a parent than a principal.
  ///
  /// A restored account that has not reached the network yet has no role, so
  /// the vault's remembered one answers first — without that, a cold start
  /// offline put every teacher in the parent portal.
  String get homeRoute {
    if (roleKey.isEmpty) {
      final saved = activeSaved;
      if (saved != null && saved.roleKey.isNotEmpty) return saved.home;
    }
    return (roleKey == 'parent' || roleKey == 'student' || roleKey.isEmpty)
        ? '/home'
        : '/staff';
  }

  /// Where a sign-in lands: a shell, or the chooser first.
  ///
  /// The web's rule, verbatim — one door signs straight in, several open the
  /// picker (`features/auth/actions.ts`). The app used to go straight to a
  /// shell every time, which is how an account in two schools silently landed
  /// in whichever one it last stood in.
  String get postSignInRoute => mustChooseDoor ? '/choose' : homeRoute;

  /// "May this login open the screen behind this route?" — the same question
  /// `can()` answers, asked by path so the route guard and the launcher tile
  /// cannot drift apart.
  bool canRoute(String route) {
    // The bus register is opened by being ON the bus as well as by the
    // `transport` grant. A driver or attendant holds no module grant, and
    // every read behind `/staff/transport` is a definer (0663) that scopes
    // the caller to their own run, so opening the door shows them nothing
    // else. See [transportCrew].
    //
    // App-only: the web's bus register asks for the `transport` grant and has
    // no crew door, so this is off with the other extras (`web_parity.dart`).
    if (appOnlyExtras &&
        route == '/staff/transport' &&
        transportCrew &&
        !isPortalRole) {
      return true;
    }
    // SchoolDemo Support (0702) is for school staff only; families raise
    // things with their school through Help Desk instead.
    //
    // Off with the other extras: the web took its support chat out of the
    // header on 2026-12-12 (`features/support-chat` is no longer mounted).
    if (route == '/support') return appOnlyExtras && !isPortalRole;
    // The web's student portal has no notification bell or list
    // (`(student)/my/layout.tsx` shows live toasts only), so a pupil's own
    // login has no Alerts screen either. Off with the other extras.
    if (isStudentLogin && route == '/alerts') return appOnlyExtras;
    // A pupil's own login opens the web's student menu, not the parent's.
    if (isStudentLogin && !studentRoutes.contains(route)) {
      final key = pageKeyForRoute(route);
      if (key != null && key.startsWith('parent_')) return false;
    }
    final shell = routeShellPageKeys[route];
    if (shell != null) return shell.any((p) => can(p));
    // A screen that serves both sides asks the key for the side this login is
    // on — see `routeSidedPageKeys`. `pageKeyForRoute` keeps answering the
    // portal key, which is what the route table documents and what the
    // launcher tests read.
    final sided = routeSidedPageKeys[route];
    if (sided != null) return can(isPortalRole ? sided.portal : sided.staff);
    final page = pageKeyForRoute(route);
    return page == null ? true : can(page);
  }

  // ─────────── The school's own fee collection, from the database ───────────

  /// What `fees_dashboard()` last answered, or null before the first load.
  ///
  /// The same RPC the web's fee dashboard reads, so the two screens quote one
  /// number. Everything on the staff Fees screen used to be a literal in the
  /// Dart file; this is where the real figures come from.
  Map<String, dynamic>? feesBoard;

  /// Null until the first attempt finishes; the screen shows its skeleton
  /// while this is true rather than a confident zero.
  bool feesBoardLoading = false;
  String? feesBoardError;

  // ── The board's filters (0655) ──
  //
  // All null is the unfiltered board, read from `fees_dashboard` and its
  // rollup. Any one set switches the read to `fees_dashboard_filtered`, which
  // counts receipts directly because the rollup has no collector. The names
  // are kept beside the ids only so the chips can say what is applied.
  DateTime? feesFrom, feesTo;
  String? feesClassId, feesClassName;
  String? feesMode;
  String? feesCollectorId, feesCollectorName;

  bool get feesFiltered =>
      feesFrom != null ||
      feesTo != null ||
      feesClassId != null ||
      feesMode != null ||
      feesCollectorId != null;

  /// What `fees_dashboard_filter_options` last answered: classes, modes and
  /// collectors for the year on the chip. Null until the sheet first opens.
  Map<String, dynamic>? feesFilterOptions;
  bool feesFilterOptionsLoading = false;

  /// Bumped on every read, so an answer to an older filter that arrives after
  /// a newer one is dropped instead of painting the wrong figures.
  int _feesReadSeq = 0;

  static String _ymd(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  void setFeesFilters({
    required DateTime? from,
    required DateTime? to,
    required String? classId,
    required String? className,
    required String? mode,
    required String? collectorId,
    required String? collectorName,
  }) {
    feesFrom = from;
    feesTo = to;
    feesClassId = classId;
    feesClassName = classId == null ? null : className;
    feesMode = mode;
    feesCollectorId = collectorId;
    feesCollectorName = collectorId == null ? null : collectorName;
    // The chips change at once; the figures follow when the read answers.
    notifyListeners();
    unawaited(loadFeesDashboard());
  }

  void clearFeesFilters() => setFeesFilters(
      from: null,
      to: null,
      classId: null,
      className: null,
      mode: null,
      collectorId: null,
      collectorName: null);

  Future<void> loadFeesFilterOptions({bool force = false}) async {
    final c = client;
    if (c == null || session == null) return;
    if (feesFilterOptionsLoading || (feesFilterOptions != null && !force)) return;
    feesFilterOptionsLoading = true;
    notifyListeners();
    try {
      final sid = activeYearId;
      final res = await c.rpc('fees_dashboard_filter_options',
          params: {if (sid != null && sid.isNotEmpty) 'p_session_id': sid});
      feesFilterOptions = (res as Map).cast<String, dynamic>();
    } catch (e) {
      debugPrint('fees filter options load failed: $e');
    } finally {
      feesFilterOptionsLoading = false;
      notifyListeners();
    }
  }

  Future<void> loadFeesDashboard() async {
    final c = client;
    if (c == null || session == null) return;
    final seq = ++_feesReadSeq;
    feesBoardLoading = true;
    feesBoardError = null;
    notifyListeners();
    try {
      final sid = activeYearId;
      final year = {if (sid != null && sid.isNotEmpty) 'p_session_id': sid};
      final res = feesFiltered
          ? await c.rpc('fees_dashboard_filtered', params: {
              ...year,
              if (feesFrom != null) 'p_from': _ymd(feesFrom!),
              if (feesTo != null) 'p_to': _ymd(feesTo!),
              if (feesClassId != null) 'p_class_id': feesClassId,
              if (feesMode != null) 'p_mode': feesMode,
              if (feesCollectorId != null) 'p_collector': feesCollectorId,
            })
          : await c.rpc('fees_dashboard', params: year);
      if (seq != _feesReadSeq) return;
      feesBoard = (res as Map).cast<String, dynamic>();
      feesBoardError = null;
    } catch (e) {
      if (seq != _feesReadSeq) return;
      debugPrint('fees dashboard load failed: $e');
      // Deliberately leaves `feesBoard` alone: a failed refresh should keep
      // showing the figures it last had rather than blanking the screen.
      feesBoardError = 'Could not reach the school\'s fee records.';
    } finally {
      if (seq == _feesReadSeq) {
        feesBoardLoading = false;
        notifyListeners();
      }
    }
  }

  /// `by_mode` / `by_class` as a plain list, newest RPC shape tolerated:
  /// an absent key is an empty board, not a crash.
  List<(String, int)> feesBreakdown(String key) {
    final raw = feesBoard?[key];
    if (raw is! List) return const [];
    return [
      for (final r in raw)
        if (r is Map)
          ((r['name'] ?? '—').toString(), _asInt(r['value'])),
    ];
  }

  /// A jsonb number can arrive as int, double or string depending on the
  /// driver; every money figure on the board goes through this.
  static int _asInt(Object? v) => switch (v) {
    int n => n,
    double d => d.round(),
    String s => (num.tryParse(s) ?? 0).round(),
    _ => 0,
  };

  int feesNum(String key) => _asInt(feesBoard?[key]);

  /// `by_month` as (label, amount), oldest first. The RPC writes one bucket
  /// per month of the session whether or not money came in, so a quiet month
  /// is a zero here rather than a missing bar.
  List<(String, int)> feesMonths() {
    final raw = feesBoard?['by_month'];
    if (raw is! List) return const [];
    return [
      for (final r in raw)
        if (r is Map) ((r['label'] ?? '—').toString(), _asInt(r['value'])),
    ];
  }

  /// One bucket out of the `challans` / `refunds` objects: (count, amount).
  (int, int) feesBucket(String group, String status) {
    final g = feesBoard?[group];
    if (g is! Map) return (0, 0);
    final b = g[status];
    if (b is! Map) return (0, 0);
    return (_asInt(b['n']), _asInt(b['amount']));
  }

  // ─────────────────── The admission board ───────────────────

  /// What `admission_dashboard()` last answered, or null before the first
  /// load. The same RPC `/admission/dashboard` reads, so the phone and the
  /// web quote one season's figures rather than two.
  ///
  /// The screen behind this used to be three hard-coded pipeline counts and
  /// three invented candidates — "Nila Karthik · LKG · verified 21 Oct" —
  /// printed to every school for ever.
  Map<String, dynamic>? admissionBoard;

  /// The season's newest records, for the list at the foot of the screen.
  /// Read straight from the table, like the web list page: RLS scopes it to
  /// the school, and a reader without the grant gets nothing rather than a
  /// name they may not see.
  List<Map<String, dynamic>> admissionRecent = const [];

  bool admissionBoardLoading = false;
  String? admissionBoardError;

  Future<void> loadAdmissionDashboard() async {
    final c = client;
    if (c == null || session == null) return;
    admissionBoardLoading = true;
    admissionBoardError = null;
    notifyListeners();

    // The year on the chip, not whatever the server thinks is active: the
    // header says 2026-27 and the figures under it must be that season's.
    // Absent, the RPC coalesces to the active session itself.
    final sid = activeYearId;
    try {
      final res = await c.rpc('admission_dashboard',
          params: {if (sid != null && sid.isNotEmpty) 'p_session_id': sid});
      admissionBoard = (res as Map).cast<String, dynamic>();
      admissionBoardError = null;
    } catch (e) {
      debugPrint('admission dashboard load failed: $e');
      // Leaves the last good board on screen, as the fee board does: a failed
      // refresh is not news that the season has emptied.
      admissionBoardError = 'Could not reach the school\'s admission records.';
    }

    // A separate read, and a separately forgiving one. The counts come from a
    // function; the names come from a table whose RLS can refuse this reader
    // while the counts still answer — so an empty list here must not blank
    // the figures above it.
    try {
      var q = c
          .from('admission_enquiries')
          .select('id, enquiry_no, student_name, class_applied, status, '
              'outcome, submitted_online, created_at');
      if (sid != null && sid.isNotEmpty) q = q.eq('academic_session_id', sid);
      final rows = await q.order('created_at', ascending: false).limit(6);
      admissionRecent = [
        for (final r in rows) (r as Map).cast<String, dynamic>(),
      ];
    } catch (e) {
      debugPrint('admission recent load failed: $e');
    }

    admissionBoardLoading = false;
    notifyListeners();
  }

  int admissionNum(String key) => _asInt(admissionBoard?[key]);

  /// `by_stage` / `by_outcome` — a jsonb object keyed by the stored spelling.
  /// An absent key is nought of that thing, which is what the stage with
  /// nobody in it means.
  int admissionCount(String group, String key) {
    final g = admissionBoard?[group];
    return g is Map ? _asInt(g[key]) : 0;
  }

  /// `by_source` / `by_class` / `by_month` as a plain list. `by_month` names
  /// its column `label` where the others say `name`; both are read here so
  /// the screen does not have to know which panel it is drawing.
  List<(String, int)> admissionBreakdown(String key) {
    final raw = admissionBoard?[key];
    if (raw is! List) return const [];
    return [
      for (final r in raw)
        if (r is Map)
          ((r['label'] ?? r['name'] ?? '—').toString(), _asInt(r['value'])),
    ];
  }

  /// One figure out of the `seats` object — capacity, enrolled, in_pipeline
  /// or available. Already clamped by the RPC, so an over-subscribed class
  /// cannot make "places left" negative.
  int admissionSeat(String key) {
    final s = admissionBoard?['seats'];
    return s is Map ? _asInt(s[key]) : 0;
  }

  /// The season the RPC actually counted, in its own words. Printed rather
  /// than guessed at: the function is handed a nullable id and coalesces, so
  /// the screen states the answer it was given.
  String? get admissionSeason {
    final s = admissionBoard?['season'];
    if (s is! Map) return null;
    final name = (s['name'] ?? '').toString().trim();
    return name.isEmpty ? null : name;
  }

  Future<void> loadGateway() async {
    final c = client;
    if (c == null || session == null) return;
    try {
      final rows = await c.rpc('my_payment_gateway') as List<dynamic>;
      if (rows.isNotEmpty) {
        final m = rows.first as Map<String, dynamic>;
        gateway = GatewayConfig(
          provider: (m['provider'] ?? '') as String,
          mode: (m['mode'] ?? '') as String,
          name: (m['name'] ?? '') as String,
          keyId: (m['key_id'] ?? '') as String,
        );
        notifyListeners();
      }
    } catch (e) {
      debugPrint('gateway load failed: $e');
    }
  }

  // `settle()` lived here: it marked the fixture's fee lines paid, minted an
  // `RCP00nn` in Dart and pushed it onto the fixture's receipt list — the
  // in-memory half of a payment path that opened a REAL gateway sheet. The
  // screen hands over to the school's own checkout now, which raises a real
  // order and mints a real receipt, so there is nothing left for this to
  // pretend about. Removed rather than left unused: a function that writes a
  // receipt nobody paid is not a thing to keep lying around.

  /// Every auth call gets a hard deadline: a dead network should answer in
  /// seconds with words, not hang the button for minutes.
  static const _authTimeout = Duration(seconds: 12);

  // ───────────────────────────── Doors ─────────────────────────────
  //
  // Every school × kind this login holds, and which one it is standing in.
  // Empty until a sign-in or a cold start has asked, and empty FOREVER on a
  // build with no portal host — in which case the app behaves exactly as it
  // did before doors existed, landing wherever `my_page_session()` says.

  /// Every way in this login holds. One entry is the ordinary case.
  List<Door> doors = const [];

  /// The school set this login's password and asked for it to be changed at
  /// the next sign-in (0639). While true, every guarded route shows the
  /// change screen instead of itself — the app's version of the web proxy
  /// holding a browser on `/change-password`. See `_guard` in `main.dart`.
  ///
  /// Never decided here: the sign-in answer sets it, and so does every session
  /// read, from `issued_passwords.must_change` on the server — which the 0639
  /// trigger clears the moment the password hash changes, by any screen.
  bool mustChangePassword = false;

  /// The hold above is a NEW login choosing its first password: the school
  /// created it by OTP, the owner signed in with that OTP on the ordinary
  /// code screen, and nobody has picked a password for it yet. Same hold,
  /// different words on the screen — see `ChangePasswordScreen`.
  bool firstPassword = false;

  /// Bumped by every password change made on this phone. A session read that
  /// was SENT before the change can still be answered after it, carrying the
  /// server's old "must change" — and applying that would put the change
  /// screen back over a password that has just been changed.
  int _passwordChanges = 0;

  /// The door this session is pinned to, or null when it is standing
  /// somewhere by inheritance rather than by choice.
  Door? activeDoor;

  /// A sign-in found several doors and entered none. The login screen sends
  /// this to the chooser instead of to a shell.
  ///
  /// `standingDoor`, NOT `activeDoor`, and that one word is the difference
  /// between the chooser being for the few and the chooser being for every
  /// launch. `/api/mobile/auth/session` used to answer `active: {schoolId,
  /// role}` for a pinned session — no `kind` key — and `Door.fromJson`
  /// requires a kind, so `activeDoor` came back null from every
  /// `refreshDoors()` however firmly the server had pinned the session. A
  /// teacher whose own child attends the school she teaches at — the case the
  /// door model exists for — was asked "Choose a workspace" every single time
  /// she opened the app. The route answers a whole door now and the pin is
  /// read, but the fallback stays for a session that HAS been pinned: it is
  /// still the only answer available offline, on a build with no portal
  /// host, and in the moment between `enterDoor` and the next session read.
  /// For one that has not, [standingDoor] answers null and this screen opens
  /// — see the note there on why a role may not stand in for a door.
  bool get mustChooseDoor => doors.length > 1 && standingDoor == null;

  /// Worth offering a switcher at all. One door is not a choice.
  bool get canSwitchDoor => doors.length > 1;

  /// Pin this session to one door, then re-read everything that depends on
  /// which school we are in.
  ///
  /// The order matters. `enter-door` rewrites `session_identity` for THIS
  /// session id, and `my_page_session()` resolves through that row — so the
  /// permissions read has to come after, or the app would carry the previous
  /// school's grants into the new one's shell.
  Future<String?> enterDoor(Door door) async {
    final token = session?.accessToken;
    if (token == null) return 'Sign in again.';
    final err = await DoorsApi.enter(token, door);
    if (err != null) return err;
    // Reset FIRST, then re-state where we now are. `_resetLiveData` empties
    // `doors`/`activeDoor` on purpose (they belong to a login, and this phone
    // holds several), so setting the door before it would throw the answer
    // away and leave the chooser briefly claiming no schools.
    //
    // A different school is a different world: the child, the register, the
    // fees and the roll all belong to the one we are leaving.
    final held = doors;
    // Same login, same password: a door change is not an account switch.
    final mustChange = mustChangePassword;
    final first = firstPassword;
    _resetLiveData();
    doors = held;
    mustChangePassword = mustChange;
    firstPassword = first;
    activeDoor = door;
    // Deliberately NOT notified here.
    //
    // `_resetLiveData` has just emptied the grants, and the new school's are
    // not known yet — nothing in the vault remembers them, because the vault
    // is keyed on the LOGIN and a door is a school inside one. A rebuild in
    // this moment is a rebuild with `can()` wide open, which is how an
    // administrator at one school saw the staff launcher at the school they
    // were stepping into as a parent. Holding the last frame until
    // `loadPermissions` answers costs nothing: the caller is sitting on a
    // spinner, and that call notifies in its own `finally`.
    await loadPermissions();
    await _rememberIdentity();
    // ── Re-arm the channels the reset above tore down ─────────────────────
    //
    // `_resetLiveData()` unsubscribes `_chatChannel` and nulls it, which is
    // right: it was joined with the token standing in the school just left.
    // `_afterSessionChange()` calls `startRealtime()` afterwards for exactly
    // that reason — and this path did not, so a teacher-at-two-schools who
    // walked through a door got no glass banner and no tray notification for
    // an incoming chat message for the rest of the app's life. Silently, which
    // is the failure mode the "joined AFTER auth" note warns about, and only a
    // restart recovered it. `startRealtime` is the only thing that re-arms the
    // subscription and it returns early unless `_chatChannel` is null, so
    // calling it here is both necessary and safe.
    //
    // The same reload an account switch runs, not a shorter copy of it: this
    // list had drifted — no admission board, no bell, no form drafts — so a
    // school switch left those reading the school just left (2026-12-10).
    _afterSessionChange();
    return null;
  }

  /// Ask the server which doors this token holds and where it stands.
  ///
  /// Called on a cold start as well as after sign-in, because the answer is
  /// not in the token: a session that was pinned on another device, or before
  /// this app knew about doors, only shows up here.
  ///
  /// One read per token at a time: `loadPermissions` fires this unawaited and
  /// the splash then awaits it again on every cold start, which used to send
  /// the same request twice back to back. A second caller with the same token
  /// now waits on the read already running.
  Future<void> refreshDoors() {
    final token = session?.accessToken;
    final running = _doorsRun;
    if (running != null && running.$1 == token) return running.$2;
    late final Future<void> run;
    run = _refreshDoorsNow().whenComplete(() {
      if (identical(_doorsRun?.$2, run)) _doorsRun = null;
    });
    _doorsRun = (token, run);
    return run;
  }

  (String?, Future<void>)? _doorsRun;

  Future<void> _refreshDoorsNow() async {
    final token = session?.accessToken;
    if (token == null || !DoorsApi.configured) return;
    final changesBefore = _passwordChanges;
    final state = await DoorsApi.state(token);
    // Null, and ONLY null, is "the host did not answer" — leave everything
    // standing. The app works offline on the session it already holds.
    if (state == null) return;
    // The answer is about the token it was asked with. An account switch, a
    // door change or a sign-out may have landed while this was in flight, and
    // this is the read `_resetLiveData` deliberately empties `doors` ahead of
    // — so a stale answer would refill the list with the login we have just
    // left, and a refusal belonging to it would sign the NEW one out.
    if (session?.accessToken != token) return;
    // ── A refusal is not silence ────────────────────────────────────────
    //
    // This was a bare `if (state == null) return;` covering both, because
    // `DoorsApi.state` flattened every refusal to null. So the one answer
    // that has to end a session — the school has switched this person off —
    // was indistinguishable from a flaky network, and a deactivated account
    // kept a working phone for as long as its refresh token lasted. The
    // server revokes that token globally the first time it sees the account
    // now, so the session dies either way; without this it died silently and
    // mid-gesture, with the person's password no longer being accepted and
    // nothing on screen saying why. The sign-out is the app's job, and the
    // sentence to show is the server's own.
    if (!state.ok) {
      if (state.deactivated) {
        debugPrint('session refused: ${state.reason} — signing out');
        await _signOutDeactivated(state.message ??
            'This account has been deactivated. Ask your school office.');
        return;
      }
      // `expired` is the ordinary stale-access-token case and is not ours to
      // act on: gotrue refreshes on its own, and a refresh token the server
      // has truly finished with comes back through `_tokenIsDead` and
      // `_markNeedsPassword`, which asks for a password instead of throwing
      // the account away.
      debugPrint('session read refused: ${state.reason}');
      return;
    }
    doors = state.doors;
    // Read on every session answer, not only at sign-in: an app closed on the
    // change screen must open on it again, and a password changed on the web
    // must let the phone go without a sign-out. An answer to a question asked
    // before this phone changed the password is about the old one.
    if (changesBefore == _passwordChanges) {
      mustChangePassword = state.mustChangePassword;
      firstPassword = state.firstPassword;
    }
    // Only overwrite the pin when the server actually NAMES one.
    //
    // This was a flat `activeDoor = state.active`, and `loadPermissions`
    // fires `refreshDoors()` unawaited — so moments after `enterDoor` pinned
    // a door locally, this threw it away and every row in the switcher lost
    // its tick. The route does name a pin now (a whole door, not a
    // `{schoolId, role}` the parser had to reject), so this is usually the
    // server's answer winning; a local pin is kept only while the server
    // says nothing, and dropped if it names a door this login no longer
    // holds.
    final said = state.active;
    if (said != null) {
      activeDoor = said;
    } else if (activeDoor != null && !doors.any((d) => d.sameAs(activeDoor))) {
      activeDoor = null;
    }
    notifyListeners();
  }

  /// Sign a login in. If another account is already signed in on this phone
  /// it STAYS signed in — this adds one rather than replacing it, and the
  /// switcher is how you go back.
  ///
  /// ── Two ways in, and why ──────────────────────────────────────────────
  /// The school's own server is asked first. It is the only party that may
  /// enumerate doors (`memberships_for` is revoked from `authenticated`), it
  /// resolves a username or a mobile number into a login where
  /// `signInWithPassword` can only take an email, and it enters the single
  /// door for the ordinary account so nothing changes for them.
  ///
  /// If that host cannot be reached at all we fall back to signing in against
  /// Supabase directly — the behaviour this app shipped with. A school whose
  /// web host is down should not lose its phone app as well; what it loses is
  /// the chooser, and a one-door account never sees that anyway.
  Future<String?> signIn(String email, String password) async {
    final viaPortal = await DoorsApi.signIn(email.trim(), password,
        deviceLabel: Platform.isIOS ? 'iPhone' : 'Android phone');
    if (viaPortal.reachedServer) {
      if (!viaPortal.ok) {
        return viaPortal.message ?? 'That email and password do not match.';
      }
      return _adoptPortalSession(viaPortal);
    }
    debugPrint('portal sign-in unreachable — falling back to Supabase');
    return _signInDirect(email, password);
  }

  /// Take the tokens the route minted and make them this app's session.
  ///
  /// `setSession` exchanges the refresh token rather than planting the access
  /// token, so the client ends up holding a session it can refresh on its own
  /// — and the `session_id` claim is unchanged by that exchange, which is what
  /// lets `enter-door` pin the session the app is actually holding.
  Future<String?> _adoptPortalSession(DoorSignIn result) async {
    final c = client;
    if (c == null) return 'Supabase is not configured on this build.';
    final refresh = result.refreshToken;
    if (refresh == null || refresh.isEmpty) {
      return 'The school signed you in but sent no session. Try again.';
    }
    final previous = _activeId;
    try {
      final res = await c.auth.setSession(refresh).timeout(_authTimeout);
      final full = await _refuseIfFull(res.session?.user.id, previous);
      if (full != null) return full;
      demoMode = false;
      deactivatedMessage = null;
      if (res.session?.user.id != previous) _resetLiveData();
      await _rememberSession(res.session);
      startRealtime();
      doors = result.doors;
      // After `_resetLiveData`, which clears it: this is the new login's own.
      mustChangePassword = result.mustChangePassword;
      firstPassword = result.firstPassword;
      // Not entered yet when there is a choice to make — `mustChooseDoor`
      // turns on exactly here, and the chooser is what turns it off.
      activeDoor = result.needsDoor
          ? null
          : (result.doors.length == 1 ? result.doors.first : null);
      if (result.needsDoor) {
        notifyListeners();
        return null;
      }
      await loadPermissions();
      await _rememberIdentity();
      unawaited(loadLiveExamData());
      unawaited(loadGateway());
      unawaited(loadStaffBoard());
      // Behind the grant — see `_afterSessionChange`.
      if (can('fees')) unawaited(loadFeesDashboard());
      unawaited(registerDevice());
      notifyListeners();
      return null;
    } on TimeoutException {
      return 'The server did not answer — check your internet and try again.';
    } catch (e) {
      debugPrint('adopting the portal session failed: $e');
      return 'Could not open your session. Try again.';
    }
  }

  /// Write the school's sign-in history, from the app.
  ///
  /// `record_login` is a definer granted to `anon` as well as `authenticated`
  /// — a failed sign-in has no session — so the phone can and must write the
  /// same row the browser writes. The fallback path below used to write
  /// nothing at all, for any outcome: a sign-in that took it left no success
  /// row and no failure row, so an administrator reading the history saw an
  /// account that had apparently never signed in.
  ///
  /// Best effort throughout. An audit write that fails must not stop somebody
  /// getting into the app.
  Future<void> _recordLogin(String email, String status, {String? reason}) async {
    final c = client;
    if (c == null) return;
    try {
      await c.rpc('record_login', params: {
        'p_email': email,
        'p_status': status,
        'p_reason': reason,
        'p_user_agent': Platform.isIOS ? 'VisionBitz iOS app' : 'VisionBitz Android app',
      });
    } catch (e) {
      debugPrint('record_login failed: $e');
    }
  }

  /// Sign in straight against Supabase, when the school's own host is down.
  ///
  /// ── What this path still cannot do ──────────────────────────────────────
  /// It cannot enumerate doors: `memberships_for` is revoked from
  /// `authenticated` precisely so that only the school's server may answer
  /// "which schools is this login in". So `doors` stays empty, the chooser
  /// does not appear, and a multi-school login lands in whichever school
  /// `profiles.school_id` names. That is the documented cost of the fallback.
  ///
  /// It used to cost three more things, none of them documented and none of
  /// them a cost anybody chose: the deactivated-account check, the operator
  /// refusal, and the audit row. `reachedServer` is false for a timeout, a
  /// 5xx, a 404 or any non-JSON body — anything somebody can induce by
  /// blocking one host — so those three gates were skippable from outside.
  /// They are asked here now, against `profiles`, which every session may
  /// read its own row of.
  Future<String?> _signInDirect(String email, String password) async {
    final c = client;
    if (c == null) return 'Supabase is not configured on this build.';
    final t = Stopwatch()..start();
    // Whatever answered for the account that was open belongs to that
    // account, not to this one.
    final previous = _activeId;
    try {
      final res = await c.auth
          .signInWithPassword(email: email, password: password)
          .timeout(_authTimeout);
      debugPrint('signIn ok in ${t.elapsedMilliseconds}ms');
      final full = await _refuseIfFull(res.session?.user.id, previous);
      if (full != null) return full;

      // The two gates the web applies the instant the password is accepted
      // (`src/features/auth/actions.ts`, `src/lib/auth/mobile-auth.ts`), each
      // with the audit row that goes with it.
      final uid = res.session?.user.id;
      if (uid != null) {
        Map<String, dynamic>? prof;
        try {
          final row = await c
              .from('profiles')
              .select('role, is_active')
              .eq('id', uid)
              .maybeSingle();
          prof = row == null ? null : (row as Map).cast<String, dynamic>();
        } catch (e) {
          // A profile that cannot be read is not a profile that said "no".
          // The portal path is the one that must be authoritative; this
          // fallback refuses only on a definite answer.
          debugPrint('profile check on the direct sign-in failed: $e');
        }
        if (prof != null && prof['is_active'] == false) {
          await c.auth.signOut();
          await _recordLogin(email, 'locked',
              reason: 'Account deactivated (app, direct)');
          return 'This account has been deactivated. '
              'Contact your administrator.';
        }
        if (prof != null && prof['role'] == 'super_admin') {
          await c.auth.signOut();
          await _recordLogin(email, 'failed',
              reason: 'Operator in the app (direct)');
          return 'Platform administrators sign in on the web console, '
              'not in the app.';
        }
      }
      unawaited(_recordLogin(email, 'success',
          reason: 'Password, direct to Supabase (portal host unreachable)'));
      demoMode = false;
      deactivatedMessage = null;
      if (res.session?.user.id != previous) _resetLiveData();
      // Written before anything else is asked of the network: from here on
      // this account is signed in, and only a manual sign-out undoes that.
      await _rememberSession(res.session);
      startRealtime();
      // Awaited, not fired and forgotten: the answer carries the ROLE, and
      // the role decides which shell the sign-in lands in. Firing this off
      // meant a teacher reached the parent launcher before anyone knew she
      // was staff — and then saw it empty, because her grants hold no
      // `parent_*` key. The spinner on the button covers the wait.
      await loadPermissions();
      await _rememberIdentity();
      unawaited(loadLiveExamData());
      unawaited(loadGateway());
      unawaited(loadStaffBoard());
      // Behind the grant — see `_afterSessionChange`.
      if (can('fees')) unawaited(loadFeesDashboard());
      unawaited(registerDevice());
      notifyListeners();
      return null;
    } on TimeoutException {
      debugPrint('signIn timeout after ${t.elapsedMilliseconds}ms');
      return 'The server did not answer — check your internet and try again.';
    } on AuthException catch (e) {
      debugPrint('signIn auth error in ${t.elapsedMilliseconds}ms: ${e.message}');
      unawaited(_recordLogin(email, 'failed', reason: e.message));
      return e.message;
    } catch (e) {
      debugPrint('signIn failed in ${t.elapsedMilliseconds}ms: $e');
      return 'Could not reach the server.';
    }
  }

  void enterDemo() {
    demoMode = true;
    notifyListeners();
  }

  /* ---- one-time codes, and a forgotten password ------------------------ */

  /// "Send me a code to sign in."
  ///
  /// ── What this replaced, and why ──────────────────────────────────────────
  /// `signInWithOtp(email:)` straight to Supabase. That reaches a real mailbox
  /// and nothing else, so it refused by name every account carrying a
  /// synthetic `.staff.local` / `.student.local` / `.parent.local` address —
  /// which is most of the accounts a school mints — and a parent whose only
  /// identifier is a mobile number could not use the screen at all. The code
  /// never arrived, and nothing said why.
  ///
  /// The school's own server resolves the identifier — a mobile number, an
  /// address or a username — across every tenant and mails the code to the
  /// real address on that person's record. There is no Supabase fallback here
  /// on purpose — falling back to the thing that could not reach these people
  /// is how the silence came back.
  ///
  /// When what was typed is linked to several schools the server sends nothing
  /// and answers with the list (`AuthCode.needsSchool`); asked again with
  /// [schoolId], it searches that school alone and sends from it.
  Future<AuthCode> requestSignInCode(String identifier, {String? schoolId}) =>
      DoorsApi.requestCode(
          purpose: 'sign_in',
          identifier: identifier.trim(),
          schoolId: schoolId,
          offerSchools: true);

  /// "I did not get it." Same challenge, new code.
  Future<String?> resendCode(String purpose, String challengeId) =>
      DoorsApi.resendCode(purpose: purpose, challengeId: challengeId);

  /// Prove a sign-in code and hold the session it mints.
  ///
  /// Everything past the code is the password path's own chain — the doors are
  /// enumerated server-side and the single door is entered there — so this
  /// lands exactly where a password sign-in lands, chooser included.
  Future<String?> verifySignInCode(String challengeId, String code) async {
    final result = await DoorsApi.signInWithCode(challengeId, code,
        deviceLabel: Platform.isIOS ? 'iPhone' : 'Android phone');
    if (!result.reachedServer) {
      return 'Could not reach the school — check your internet and try again.';
    }
    if (!result.ok) return result.message ?? 'That code is incorrect or has expired.';
    return _adoptPortalSession(result);
  }

  /// "I have forgotten my password" — step one: where should the code go.
  ///
  /// The identifier is the same one sign-in takes, so what gets somebody in is
  /// what gets them back in. `resetPasswordForEmail` used to be the whole of
  /// this, and it mailed a link to an address most of these accounts do not
  /// have.
  Future<AuthCode> startPasswordReset(String identifier) =>
      DoorsApi.requestCode(purpose: 'password_reset', identifier: identifier.trim());

  /// Step two: prove the code. What comes back is a ticket, not a session —
  /// proving a mailbox is not the same as having chosen a password.
  Future<ResetTicket> verifyPasswordResetCode(String challengeId, String code) =>
      DoorsApi.verifyResetCode(challengeId, code);

  /// Step three: spend the ticket on the new password. Null means it worked,
  /// and nothing is signed in — the screen sends them back to sign in with it,
  /// which is also the only proof it is the password they meant.
  Future<String?> completePasswordReset({
    required String challengeId,
    required String ticket,
    required String password,
    required String confirmPassword,
  }) =>
      DoorsApi.setPassword(
        challengeId: challengeId,
        ticket: ticket,
        password: password,
        confirmPassword: confirmPassword,
      );

  /// Change the password of the login this phone is signed in as. Null means
  /// it worked.
  ///
  /// The web's `updatePassword`, and the same single call: GoTrue's
  /// `updateUser`, which authenticates from the live session — so, like the
  /// web's card, this does not ask for the old password. A box nothing checks
  /// would only teach people that it is decoration.
  ///
  /// Two screens use it: the one a school-set password is held on at first
  /// sign-in, and the plain "Change password" row on the profile. The 0639
  /// trigger drops the school's sealed copy as the hash changes, which is also
  /// what clears "change at next sign-in" on the server; the local flag is
  /// cleared here so the guard lets go without waiting for a session read.
  Future<String?> changeOwnPassword(String password) async {
    final c = client;
    if (c == null || session == null) {
      return 'Sign in first — this changes the password of the account you are signed in as.';
    }
    try {
      await c.auth.updateUser(UserAttributes(password: password)).timeout(_authTimeout);
    } on TimeoutException {
      return 'The server did not answer — check your internet and try again.';
    } on AuthException catch (e) {
      debugPrint('password change refused: ${e.code} ${e.message}');
      // A project with "secure password change" on refuses a session older
      // than a day without a reauthentication nonce. The sentence GoTrue
      // sends is about a mechanism; this one is about what to do.
      if (e.code == 'reauthentication_needed') {
        return 'For your safety, sign out and sign in again, then change the password straight away.';
      }
      if (e.code == 'same_password') {
        return 'That is the password you already have. Choose a different one.';
      }
      // "Password should be at least …", "found in a data breach" — things a
      // person can act on, so they are shown as the auth server said them.
      return e.message;
    } catch (e) {
      debugPrint('password change failed: $e');
      return 'Could not change the password. Try again.';
    }
    _passwordChanges++;
    mustChangePassword = false;
    firstPassword = false;
    notifyListeners();
    return null;
  }

  // ---- alerts: the bell, the banner and the tray --------------------------

  /// Everything the app has told this family, newest first.
  ///
  /// The bell on the home screen used to carry a hard-coded "3" and open the
  /// notices board — so a banner that flashed past was gone for good and the
  /// badge never moved. Every `notify()` lands here now, and the bell opens
  /// the list.
  /// The in-app notification list.
  ///
  /// Everything `notify()` raises lands here and the bell opens it. The three
  /// seeded entries — a consent form, a ₹12,500 instalment and a date sheet —
  /// are the showroom's, and they are seeded only there: under a real login
  /// they were an invented fee demand with a figure and a date on it, sitting
  /// in the same list as the school's real messages.
  late final _alerts = <AppAlert>[
    if (isShowroom) ...[
      AppAlert('Forms', 'Annual Day consent — a reply is needed by Friday',
          'admission', '8:41 am', accountId: 'ac-parent', route: '/forms'),
      AppAlert('Fees', 'Term 2 instalment of ₹12,500 is due 15 November',
          'fees', '9:02 am', accountId: 'ac-parent', route: '/fees'),
      AppAlert('Exams', 'Unit Test 2 timetable published — from 10 November',
          'exams', '9:04 am', accountId: 'ac-parent', route: '/exams'),
      // The two that used to be a hard-coded `unread: 2` on the showroom's
      // teacher, with nothing behind them to open.
      AppAlert('Approvals', 'Leave application from R. Mehta — 2 days',
          'staff', '8:12 am', accountId: 'ac-staff', route: '/staff/approvals'),
      AppAlert('Approvals', 'Gate pass request — Class VII B',
          'staff', '8:50 am', accountId: 'ac-staff', route: '/staff/approvals'),
    ],
  ];

  /// What the bell opens: the alerts belonging to the login being looked at.
  List<AppAlert> get alerts => alertsFor(account.id);

  /// One account's alerts, newest first — including an account nobody is
  /// standing in, which is the whole point of keeping them separate.
  List<AppAlert> alertsFor(String accountId) =>
      [for (final a in _alerts) if (a.accountId == accountId) a];

  int unreadFor(String accountId) {
    var n = 0;
    for (final a in _alerts) {
      if (a.accountId == accountId && !a.read) n++;
    }
    return n;
  }

  int get unreadAlerts => unreadFor(account.id);

  void markAlertsRead() {
    final id = account.id;
    var moved = false;
    final receipts = <String>[];
    for (final a in _alerts) {
      if (a.accountId == id && !a.read) {
        a.read = true;
        moved = true;
        final row = a.notificationId;
        if (row != null) receipts.add(row);
      }
    }
    // The read goes back to the database for every alert that came from one.
    // It did not before, so "mark all read" on the phone left every row
    // unread on the web bell, and clearing the bell on the web did not quiet
    // this list — the two surfaces disagreed in both directions.
    if (receipts.isNotEmpty) unawaited(_markNotificationsRead(receipts));
    if (moved) notifyListeners();
  }

  /// Clears THIS account's list and no other's. Another login's alerts are
  /// not this one's to throw away.
  void clearAlerts() {
    final id = account.id;
    final rows = [
      for (final a in _alerts)
        if (a.accountId == id && a.notificationId != null) a.notificationId!,
    ];
    _alerts.removeWhere((a) => a.accountId == id);
    // A dismissal is a dismissal on both surfaces. `notifications_delete` is
    // `user_id = auth.uid() and school_id = current_school_id()`, so this can
    // only ever reach this person's own rows in this school.
    if (rows.isNotEmpty) unawaited(_deleteNotifications(rows));
    notifyListeners();
  }

  /// ── The school's own in-app notifications ───────────────────────────────
  ///
  /// `notifications` has been written since 0012 — every result published,
  /// every bounced payment, every alert the catalogue fires with the `notice`
  /// channel lands there, one row per recipient — and the parent surface of
  /// this app had never read it. `/alerts` drew a Dart list seeded only
  /// `if (isShowroom)` and appended to only by `notify()` during the running
  /// session, so anything that happened while the phone was shut was
  /// invisible for ever, and the Messages screen's "IN YOUR APP" figure was
  /// permanently 0 (`my_message_history` reads `message_log`, whose status
  /// vocabulary is sent/failed/skipped and has never held a bell row).
  ///
  /// A plain select is all this needs: `notifications_read` is
  /// `user_id = auth.uid() and school_id = current_school_id()` (0508), so
  /// the query names neither and cannot reach another person or another
  /// school. The staff mailbox reaches the same rows through
  /// `my_staff_inbox`, which folds in deliveries and notices as well; this is
  /// the bell alone, which is what `/alerts` is.
  bool bellLoading = false;
  String? bellError;

  Future<void> loadBellNotifications() async {
    final c = client;
    if (c == null || session == null || isShowroom) return;
    bellLoading = true;
    notifyListeners();
    try {
      final rows = await c
          .from('notifications')
          .select('id, title, body, category, read_at, created_at')
          .order('created_at', ascending: false)
          .limit(50) as List<dynamic>;
      final owner = account.id;
      final held = {
        for (final a in _alerts)
          if (a.notificationId != null) a.notificationId!,
      };
      // Oldest first on the way in, because `notify()` inserts at the head —
      // so the newest row ends up at the top of the list.
      for (final r in rows.reversed) {
        final m = (r as Map).cast<String, dynamic>();
        final id = (m['id'] ?? '').toString();
        if (id.isEmpty || held.contains(id)) continue;
        final bucket = _bucketOfCategory((m['category'] ?? '').toString());
        final alert = AppAlert(
          (m['title'] ?? '').toString().trim().isEmpty
              ? bucket
              : (m['title'] ?? '').toString().trim(),
          (m['body'] ?? '').toString(),
          _glyphOf(bucket),
          _timeLabel(DateTime.tryParse((m['created_at'] ?? '').toString())),
          accountId: owner,
          notificationId: id,
          route: _routeForBucket(bucket),
        )..read = m['read_at'] != null;
        _alerts.add(alert);
      }
      bellError = null;
    } catch (e) {
      debugPrint('bell notifications failed: $e');
      bellError = 'Could not read the school’s notifications.';
    } finally {
      bellLoading = false;
      notifyListeners();
    }
  }

  /// `notifications.category` is the module that raised it — the alert
  /// catalogue's own vocabulary. The switches and the glyphs here are keyed
  /// on the app's buckets, so one is read as the other.
  static String _bucketOfCategory(String category) =>
      switch (category.trim().toLowerCase()) {
        'fees' => 'Fees',
        'attendance' => 'Attendance',
        'exams' || 'academics' => 'Exams',
        'transport' => 'Transport',
        'helpdesk' => 'Help desk',
        'portal' || 'communication' => 'Notices',
        _ => 'Notices',
      };

  /// "8:41 am" for today, "21 Nov" for anything older — the list is newest
  /// first and a bare clock time on a three-day-old row reads as today.
  static String _timeLabel(DateTime? utc) {
    if (utc == null) return '';
    final t = utc.toLocal();
    final now = DateTime.now();
    if (t.year == now.year && t.month == now.month && t.day == now.day) {
      final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
      return '$h:${t.minute.toString().padLeft(2, '0')} '
          '${t.hour < 12 ? 'am' : 'pm'}';
    }
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug',
        'Sep', 'Oct', 'Nov', 'Dec'];
    return '${t.day} ${months[t.month - 1]}';
  }

  Future<void> _markNotificationsRead(List<String> ids) async {
    final c = client;
    if (c == null || ids.isEmpty) return;
    try {
      await c
          .from('notifications')
          .update({'read_at': DateTime.now().toUtc().toIso8601String()})
          .inFilter('id', ids);
    } catch (e) {
      // Best effort: a list that will not record the read is still worth
      // reading.
      debugPrint('marking notifications read failed: $e');
    }
  }

  Future<void> _deleteNotifications(List<String> ids) async {
    final c = client;
    if (c == null || ids.isEmpty) return;
    try {
      await c.from('notifications').delete().inFilter('id', ids);
    } catch (e) {
      debugPrint('clearing notifications failed: $e');
    }
  }

  /// Open an alert — from the bell, or from the switcher where it may belong
  /// to an account nobody is standing in.
  ///
  /// Stepping into that account is part of opening it, not a separate chore
  /// the person has to work out for themselves: a fee reminder that arrived
  /// for the mother is opened from the teacher's shell by tapping it, and
  /// the app does the switch on the way.
  Future<({String? route, String? error})> openAlert(AppAlert a) async {
    if (a.accountId != account.id) {
      final i = accounts.indexWhere((x) => x.id == a.accountId);
      // An alert whose account has since been signed out: mark it read and
      // go nowhere, rather than throwing on an index of -1.
      if (i < 0) {
        a.read = true;
        notifyListeners();
        return (route: null, error: 'That account is not signed in any more.');
      }
      final err = await switchAccount(i);
      if (err != null) {
        return (
          route: null,
          error: err == 'needs-password'
              ? '${a.accountId == account.id ? 'This' : 'That'} account needs its password again.'
              : err,
        );
      }
    }
    a.read = true;
    final row = a.notificationId;
    if (row != null) unawaited(_markNotificationsRead([row]));
    notifyListeners();
    /*
     * `a.route` is the server's `link` — a WEB path — so it is translated
     * before it is trusted, and the bucket remains the fallback for a link
     * that names no screen this app has. Until the translation existed this
     * line preferred the raw path, which `pushNamed` cannot resolve: an alert
     * carrying a link navigated nowhere and threw on the way.
     */
    return (
      route: appRouteForLink(a.route) ?? _routeForBucket(a.title),
      error: null,
    );
  }

  /// Where a bucket lands, in the shell of whoever is being looked at now.
  /// Called after any switch, so `account` is already the right person.
  String? _routeForBucket(String title) {
    final staff = account.isStaff;
    return switch (_bucketOf(title)) {
      'Fees' => staff ? '/staff/fees' : '/fees',
      'Attendance' => staff ? '/staff/attendance' : '/attendance',
      'Exams' => staff ? '/staff/marks' : '/results',
      'Chat' => '/chat',
      'Transport' => staff ? '/staff/transport' : '/transport',
      // The desk itself, which is where a bucket with no usable link lands.
      // `notifications.link` carries the exact row ('/parent/helpdesk/<id>')
      // and `appRouteForLink` now reduces that to this same screen — the app
      // takes no record id in a path, so the list is as close as it gets.
      'Help desk' => staff ? '/staff/tickets' : '/helpdesk',
      'Notices' => staff ? '/staff/comms' : '/communication',
      _ => staff ? '/staff' : '/alerts',
    };
  }

  /// Which kinds of alert this device wants. A switch that is off silences
  /// the banner, the tray AND the bell — anything less would be a setting
  /// that does not settle anything.
  final alertPrefs = <String, bool>{
    'Fees': true,
    'Attendance': true,
    'Exams': true,
    'Notices': true,
    'Help desk': true,
    'Chat': true,
    'Transport': true,
  };

  /// The staff shell's own switches. A teacher wants the approvals queue to
  /// interrupt them and the fee counter not to; a parent's buckets do not fit.
  final staffAlertPrefs = <String, bool>{
    'Approvals': true,
    'Attendance': true,
    'Fees': true,
    'Messages': true,
    'Help desk': true,
    'Admissions': false,
  };

  /* ── Turning a switch into something that lasts ────────────────────────── */
  //
  // Both maps above were plain `final Map<String, bool>`s with no persistence
  // and no server write, and the Settings screens mutated them inside
  // `setState`. So a teacher who silenced "Fees" was still texted, still
  // e-mailed, and had the switch back on at the next app launch; a parent who
  // wanted the fee SMS to stop had nowhere in the product to say so, because
  // `NotificationPreferencesCard` — the one real surface over
  // `notification_preferences` (0525) — is mounted on a STAFF dashboard route
  // and the parent portal has no entry for it at all.
  //
  // Two things happen on a toggle now. It is written to the device, so it
  // survives a restart. And where the bucket names a module the alert
  // catalogue knows, it is written to `notification_preferences` for both
  // declinable channels — which the sender honours (`preferences.ts`), so the
  // email really does stop. `notification_preferences_own` is
  // `profile_id = auth.uid() and school_id = current_school_id()`, so this
  // reaches nothing but the signed-in person's own rows in their own school.

  static const _alertPrefsKey = 'sr.alert.prefs.v1';
  static const _staffAlertPrefsKey = 'sr.alert.prefs.staff.v1';

  /// A bucket's module in `ALERT_MODULES`, or null when it has none.
  ///
  /// 'Chat' and 'Messages' have no module: the catalogue has no chat events,
  /// and `notification_preferences_module_check` would refuse the row. Those
  /// two stay device-only, and the Settings footnote has to say so rather
  /// than implying every switch reaches the school.
  static String? alertPrefModule(String bucket) => switch (bucket) {
        'Fees' => 'fees',
        'Attendance' => 'attendance',
        'Exams' => 'exams',
        'Transport' => 'transport',
        'Notices' => 'portal',
        'Help desk' => 'helpdesk',
        'Approvals' => 'staff',
        'Admissions' => 'admission',
        _ => null,
      };

  /// Whether turning this switch off stops anything leaving the school, or
  /// only quiets the phone. The screens draw the difference.
  bool alertPrefReachesSchool(String bucket) =>
      alertPrefModule(bucket) != null && !isShowroom;

  /// Whether Settings draws this switch at all.
  ///
  /// 'Chat' and 'Messages' only ever quieted this phone: the web's
  /// notification choices have no such topic. They are hidden with the other
  /// app-only extras (`web_parity.dart`), and a hidden switch is heard as on
  /// (see [_wantsAlert]), so nobody is left silenced by a control they can no
  /// longer reach.
  static bool showsAlertSwitch(String bucket) =>
      appOnlyExtras || alertPrefModule(bucket) != null;

  /// The channels a person may decline (0525). `notice` is deliberately not
  /// one of them: the bell is the RECORD of what a school sent, and switching
  /// it off would leave somebody with no way to find a message they were told
  /// about.
  ///
  /// SMS and WhatsApp were declinable too until both were withdrawn on
  /// 2026-12-18. Rows a person saved for them before then are left where they
  /// are and read past: nothing is sent on either, so they decide nothing.
  static const _declinableChannels = ['email', 'push'];

  /// Set one switch — the only way either map should be written.
  Future<void> setAlertPref(String bucket, bool on, {bool staff = false}) async {
    (staff ? staffAlertPrefs : alertPrefs)[bucket] = on;
    notifyListeners();
    await _persistAlertPrefs();
    await _pushAlertPref(bucket, on);
  }

  Future<void> _persistAlertPrefs() async {
    try {
      final p = await SharedPreferences.getInstance();
      await p.setString(_alertPrefsKey, jsonEncode(alertPrefs));
      await p.setString(_staffAlertPrefsKey, jsonEncode(staffAlertPrefs));
    } catch (e) {
      debugPrint('alert prefs save failed: $e');
    }
  }

  /// Read them back at start-up. Called from `loadSavedAccounts`, which the
  /// splash already awaits, so the Settings screen never draws a switch in a
  /// position the person did not leave it in.
  Future<void> loadAlertPrefs() async {
    try {
      final p = await SharedPreferences.getInstance();
      void apply(String key, Map<String, bool> into) {
        final raw = p.getString(key);
        if (raw == null || raw.isEmpty) return;
        final m = jsonDecode(raw);
        if (m is! Map) return;
        for (final e in m.entries) {
          // Only keys this build still has. A bucket that was renamed or
          // removed must not reappear as a switch nothing reads.
          if (into.containsKey(e.key.toString()) && e.value is bool) {
            into[e.key.toString()] = e.value as bool;
          }
        }
      }

      apply(_alertPrefsKey, alertPrefs);
      apply(_staffAlertPrefsKey, staffAlertPrefs);
    } catch (e) {
      debugPrint('alert prefs load failed: $e');
    }
  }

  /// What this person has already declined, read back from the school.
  ///
  /// ── Why the device copy is not the answer ─────────────────────────────
  /// It was the only answer: both maps were seeded from their defaults and
  /// then overwritten from `SharedPreferences`, so a preference set anywhere
  /// else did not exist as far as the phone was concerned. The web has the
  /// parent-facing control now
  /// (`src/app/(parent)/parent/profile/notification-choices.tsx`) and the
  /// staff one has been on the dashboard for longer, so a parent who declines
  /// the fee SMS in a browser would open this app and find the switch on —
  /// and the first toggle of any OTHER switch would not correct it. A fresh
  /// install said the same thing about every setting the person had ever made.
  ///
  /// ── Absence means enabled ─────────────────────────────────────────────
  /// 0525 stores disagreements only, for the reason its header gives, so the
  /// rows this reads are exactly the declines and everything else is on. The
  /// `is_enabled = false` filter is the sender's own
  /// (`src/features/communication/preferences.ts`), so the phone and the
  /// sender are reading one question.
  ///
  /// ── Why BOTH channels have to be off ──────────────────────────────────
  /// One switch here stands for two rows, and the web can write them
  /// individually. Somebody who has declined only the email has not declined
  /// the bell or the push, and drawing that as "off" would both silence this
  /// phone on their behalf and make the screen's footnote — which promises
  /// the switch stops the push AND the e-mail — untrue. A partial decline is
  /// a state one switch cannot express, so it reads as on, which is the half
  /// that is true of it. An old SMS or WhatsApp row counts for nothing here.
  ///
  /// The server wins where the two disagree, and the device copy is rewritten
  /// to match. That is not arbitrary: the table is what the SENDER reads, so a
  /// decline only this phone knows about stops no message, and showing it as
  /// off would be the app claiming an effect it does not have.
  /// `prefSyncError` is what tells somebody their last change did not reach
  /// the school.
  ///
  /// ── What this does to `staffAlertPrefs['Admissions']` ─────────────────
  /// It starts ON now, where the map's literal says false. That default was
  /// a claim the app could not keep: nothing was stored anywhere, so the
  /// sender went on texting every admission alert to a teacher whose screen
  /// said they were silenced. Absence means enabled, so "nobody has declined
  /// admissions" is the truth about this account and the switch now says it —
  /// and switching it off is, for the first time, an act that stops the
  /// message rather than a position a Dart map remembers until the next
  /// launch.
  /// True when this login is an active driver or attendant in this school
  /// (`transport_my_crew_ids()`, 0663). Opens `/staff/transport` without the
  /// module grant; the screen then lists only their own bus.
  bool transportCrew = false;

  Future<void> loadTransportCrew() async {
    final c = client;
    if (c == null || session == null || isShowroom) return;
    try {
      final res = await c.rpc('transport_my_crew_ids');
      final crew = res is List && res.isNotEmpty;
      if (crew != transportCrew) {
        transportCrew = crew;
        notifyListeners();
      }
    } catch (e) {
      // Before 0663 is applied the function does not exist; the door stays
      // where the grant puts it.
      debugPrint('[transport] crew check failed: $e');
    }
  }

  Future<void> loadServerAlertPrefs() async {
    final c = client;
    final uid = session?.user.id;
    final school = liveSchoolId;
    if (c == null || uid == null || school == null || isShowroom) return;
    try {
      final rows = await c
          .from('notification_preferences')
          .select('module, channel')
          .eq('profile_id', uid)
          .eq('school_id', school)
          .eq('is_enabled', false) as List<dynamic>;
      final declined = <String, Set<String>>{};
      for (final r in rows) {
        final m = (r as Map).cast<String, dynamic>();
        final module = (m['module'] ?? '').toString();
        final channel = (m['channel'] ?? '').toString();
        if (module.isEmpty || channel.isEmpty) continue;
        (declined[module] ??= <String>{}).add(channel);
      }
      var moved = false;
      void apply(Map<String, bool> into) {
        for (final bucket in into.keys.toList()) {
          final module = alertPrefModule(bucket);
          // A device-only bucket ('Chat', 'Messages') has no module and no row
          // to read; it keeps whatever the person left it at.
          if (module == null) continue;
          final off = declined[module] ?? const <String>{};
          final want = !_declinableChannels.every(off.contains);
          if (into[bucket] == want) continue;
          into[bucket] = want;
          moved = true;
        }
      }

      apply(alertPrefs);
      apply(staffAlertPrefs);
      if (moved) {
        await _persistAlertPrefs();
        notifyListeners();
      }
    } catch (e) {
      // The device copy is already on screen and is the better of the two
      // things to show. Not surfaced: nobody asked for this read, and a
      // banner about preferences on the home screen would be noise.
      debugPrint('notification preference read failed: $e');
    }
  }

  Future<void> _pushAlertPref(String bucket, bool on) async {
    final c = client;
    final module = alertPrefModule(bucket);
    final uid = session?.user.id;
    final school = liveSchoolId;
    if (c == null || module == null || uid == null || school == null) return;
    try {
      if (on) {
        /*
         * Switching ON removes the objection; it does not record agreement.
         *
         * This upserted `is_enabled: true`, four rows per bucket, and that is
         * precisely the row 0525's shape exists so as never to store: 15
         * modules x 4 channels is 60 rows per person saying "yes, as usual",
         * and at the 500 schools this is built for that is tens of millions
         * of them. Absence means enabled — the table is meant to stay the
         * size of the disagreements. The sender reads `is_enabled = false`,
         * so a true row was never WRONG, only permanent litter that nothing
         * would ever clear. `setNotificationPreference` deletes, and this is
         * the same act from the other surface.
         */
        await c
            .from('notification_preferences')
            .delete()
            .eq('profile_id', uid)
            .eq('school_id', school)
            .eq('module', module)
            .inFilter('channel', _declinableChannels);
      } else {
        await c.from('notification_preferences').upsert([
          for (final channel in _declinableChannels)
            {
              'school_id': school,
              'profile_id': uid,
              'module': module,
              'channel': channel,
              'is_enabled': false,
            },
        ], onConflict: 'school_id,profile_id,module,channel');
      }
      // The school has been told. Clearing this is what stops a warning from
      // one failed write standing over every later one that worked.
      prefSyncError = null;
    } catch (e) {
      // Not fatal, and not silent either: the device half has already been
      // written, so the phone is quiet even when the school could not be
      // told.
      debugPrint('notification preference write failed ($module): $e');
      prefSyncError =
          'Saved on this phone. The school could not be told yet — it will '
          'be asked again next time you change this.';
    }
  }

  /// Set when a preference reached the device but not the database.
  String? prefSyncError;

  /// Does the person being interrupted want to hear this one?
  ///
  /// A bucket with no switch of its own is heard: the maps hold the things
  /// somebody may decline, not an allow-list, so a new kind of alert arrives
  /// rather than being swallowed by a key nobody added.
  bool _wantsAlert(String title) {
    if (account.isStaff) {
      final bucket = _staffBucketOf(title);
      return !showsAlertSwitch(bucket) || staffAlertPrefs[bucket] != false;
    }
    final bucket = _bucketOf(title);
    return !showsAlertSwitch(bucket) || alertPrefs[bucket] != false;
  }

  /// The staff shell's own five buckets.
  static String _staffBucketOf(String title) => switch (title) {
        'Approvals' || 'Leave' => 'Approvals',
        'Attendance' => 'Attendance',
        'Fees' || 'Payment' || 'Receipt' => 'Fees',
        'Chat' || 'Messages' || 'Notices' => 'Messages',
        'Admissions' || 'Admission' => 'Admissions',
        _ => title,
      };

  /// The bucket a `notify()` title belongs to, for the switch above.
  static String _bucketOf(String title) => switch (title) {
        'Fees' || 'Payment' || 'Receipt' => 'Fees',
        'Attendance' || 'Leave' => 'Attendance',
        'Exams' || 'Results' => 'Exams',
        // 'Help Desk' used to answer 'Notices' here, so a reply on a ticket
        // was glyphed as a circular and opened the notice board — a family
        // tapping the bell for an answer to their own complaint landed on a
        // list of school announcements. `notify.ts` writes these with
        // `category: 'helpdesk'`, so the bucket has always been nameable.
        'Help desk' || 'Help Desk' => 'Help desk',
        'Notices' || 'Forms' || 'Front desk' => 'Notices',
        'Chat' || 'Messages' => 'Chat',
        'Transport' => 'Transport',
        _ => 'Notices',
      };

  final navigatorKey = GlobalKey<NavigatorState>();
  OverlayEntry? _banner;

  /// Raise an alert.
  ///
  /// [accountId] names the login it is FOR, and defaults to the one being
  /// looked at — which is every in-app caller, because they all run inside
  /// one session. A push names its own: see `PushService`.
  void notify(String title, String body, String glyph,
      {String? route, String? accountId}) {
    final owner = accountId ?? account.id;
    final mine = owner == account.id;
    // The silencing switches belong to the person being interrupted, and
    // they are only ever loaded for the one who is signed in — so they may
    // not be used to drop somebody else's alert on the floor.
    //
    // A STAFF login is asked the staff map. This consulted `alertPrefs`
    // whatever shell was open, and the two maps hold different keys
    // ('Approvals', 'Messages', 'Admissions' exist only on the staff side),
    // so a teacher's five switches silenced nothing at all — not even the
    // in-app banner the screen's own footnote promised they would.
    if (mine && !_wantsAlert(title)) return;
    _alerts.insert(0,
        AppAlert(title, body, glyph, 'now', accountId: owner, route: route));
    notifyListeners();
    // An alert raised while another account is open still has to be counted
    // somewhere, or switching back shows nothing happened. It is: it is
    // filed under its own account above, the switcher carries the count, and
    // the tray says so — but the in-app banner does not fire, because a
    // banner interrupts the person who is HERE about something that is not
    // theirs to act on.
    if (!mine) {
      PushService.showLocal(title, body);
      return;
    }

    // The tray is for when nobody is looking. Firing it alongside the in-app
    // banner put the same sentence on screen twice.
    final foreground =
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;
    if (!foreground) {
      PushService.showLocal(title, body);
      return;
    }

    final overlay = navigatorKey.currentState?.overlay;
    if (overlay == null) return;
    _banner?.remove();
    late final OverlayEntry entry;
    entry = OverlayEntry(
      builder: (context) => _PushBanner(
        title: title,
        body: body,
        glyph: glyph,
        onDone: () {
          if (_banner == entry) _banner = null;
          entry.remove();
        },
      ),
    );
    _banner = entry;
    overlay.insert(entry);
  }
}

class _PushBanner extends StatefulWidget {
  const _PushBanner({
    required this.title,
    required this.body,
    required this.glyph,
    required this.onDone,
  });
  final String title, body, glyph;
  final VoidCallback onDone;

  @override
  State<_PushBanner> createState() => _PushBannerState();
}

class _PushBannerState extends State<_PushBanner> with SingleTickerProviderStateMixin {
  late final AnimationController _ac = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 320),
  );

  @override
  void initState() {
    super.initState();
    _ac.forward();
    Future.delayed(const Duration(milliseconds: 3800), () async {
      if (!mounted) return;
      await _ac.reverse();
      widget.onDone();
    });
  }

  @override
  void dispose() {
    _ac.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final sr = Theme.of(context).extension<SRColors>() ?? SRColors.light;
    final c = (sr.glass, sr.hairline, sr.ink, sr.muted);
    return Positioned(
      top: MediaQuery.of(context).padding.top + 8,
      left: 14,
      right: 14,
      child: SlideTransition(
        position: Tween(begin: const Offset(0, -1.4), end: Offset.zero).animate(
          CurvedAnimation(parent: _ac, curve: Curves.easeOutBack, reverseCurve: Curves.easeIn),
        ),
        child: Material(
          color: Colors.transparent,
          child: GestureDetector(
            onTap: () async {
              await _ac.reverse();
              widget.onDone();
            },
            child: Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: c.$1,
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: c.$2),
                boxShadow: const [BoxShadow(blurRadius: 28, offset: Offset(0, 14), color: Color(0x40000000))],
              ),
              child: Row(children: [
                NavChip(glyph: widget.glyph, size: 38, radius: 12),
                const SizedBox(width: 11),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(
                        child: Text(widget.title,
                            style: TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5, color: c.$3)),
                      ),
                      Text('now', style: TextStyle(fontSize: 11, color: c.$4)),
                    ]),
                    Text(widget.body,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12.5, color: c.$4)),
                  ]),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }

}
