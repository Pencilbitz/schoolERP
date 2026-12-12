import 'dart:async' show unawaited;

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'alert_ping.dart';
import 'app_state.dart';

/* ==========================================================================
 * The help desk and the form desk, read and written live.
 *
 * A SEPARATE file from `app_state.dart` for the same reason `exam_data.dart`
 * is one: this is a data layer, not state. Nothing here is held in memory
 * between screens — every screen asks, and the answer is whatever the
 * database says now. The fixtures in `AppState` stay exactly where they are
 * and are still what the showroom ("Explore with demo data") draws, because
 * a signed-out phone has no school to read from.
 *
 * ── Why this talks to tables and not to the web's server actions ──────────
 * It cannot reach them. A `'use server'` function is an HTTP endpoint the
 * Next app authorises through a cookie session this app does not hold, and
 * the portal logins cannot reach `/api` at all. So every call here is either
 * PostgREST against a table whose RLS already says yes, or a `security
 * definer` RPC that re-asks the same question. The rules are the database's,
 * which is the only place both the web and this app agree.
 *
 * ── The one rule that is easy to get wrong ────────────────────────────────
 * A PARENT session must never ask for an embed it cannot read. PostgREST
 * answers an unreadable embed with an error on the WHOLE row rather than a
 * null column, so a family asking for the staff shape gets an empty list and
 * a screen that says "you have raised nothing" over a ticket raised this
 * morning. `_ticketSelect` is therefore the shape BOTH doors can read, and
 * what it leaves out it leaves out on purpose — see the note above it. (It
 * was once two constants, `_parentSelect` and `_staffSelect`; one select that
 * both doors can read is why there is now one.)
 * ========================================================================== */

SupabaseClient? get _c => AppState.I.client;
String? get _uid => AppState.I.session?.user.id;
String? get _schoolId => AppState.I.liveSchoolId;

String _s(dynamic v) => (v ?? '').toString();
String? _sOrNull(dynamic v) {
  final s = (v ?? '').toString().trim();
  return s.isEmpty ? null : s;
}

/// An integer column, which PostgREST hands back as an int, a double or a
/// string depending on the driver and the width. Parsed rather than cast, so a
/// comparison on it cannot throw into a reply that already saved.
int _count(dynamic v) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse((v ?? '').toString()) ?? 0;
}

/// The first element of a PostgREST embed, which arrives as a map or as a
/// one-element list depending on how the relationship was resolved.
Map<String, dynamic>? _one(dynamic v) {
  if (v == null) return null;
  if (v is List) return v.isEmpty ? null : (v.first as Map).cast<String, dynamic>();
  if (v is Map) return v.cast<String, dynamic>();
  return null;
}

/// A date column, formatted from the LOCAL fields.
///
/// Never `toIso8601String()`: in IST that turns local midnight into the
/// previous day, so a form the office closes on Friday shuts on Thursday.
String ymd(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// What a human is told when a write is refused.
///
/// `PostgrestException.message` carries the sentence a `raise exception`
/// wrote — "Add at least one question before publishing this form." — and
/// throwing that away leaves a toast the office cannot act on. Only the
/// bare permission code gets a sentence of our own, because `42501` is not
/// English.
String describeWriteError(Object e) {
  if (e is PostgrestException) {
    if (e.code == '42501') {
      return 'Your login is not allowed to do that here.';
    }
    final m = e.message.trim();
    if (m.isNotEmpty) return m;
  }
  return 'Something went wrong. Please try again.';
}

/* ==========================================================================
 * 1. The help desk
 * ========================================================================== */

class DeskCategory {
  const DeskCategory(this.id, this.name);
  final String id, name;
}

class DeskQueue {
  const DeskQueue({
    required this.id,
    required this.name,
    this.description,
    this.defaultPriority = 'medium',
    this.categories = const <DeskCategory>[],
  });

  final String id, name;
  final String? description;
  final String defaultPriority;
  final List<DeskCategory> categories;
}

class DeskStatus {
  const DeskStatus({
    required this.slug,
    required this.name,
    required this.isDefault,
    required this.isTerminal,
  });

  final String slug, name;
  final bool isDefault, isTerminal;
}

class DeskTicket {
  const DeskTicket({
    required this.id,
    required this.ticketNo,
    required this.subject,
    required this.status,
    required this.priority,
    required this.createdAt,
    required this.updatedAt,
    this.description,
    this.queueId,
    this.queueName,
    this.categoryName,
    this.aboutChild,
    this.contactName,
    this.raisedAs = 'staff',
    this.raisedBy,
    this.replyCount = 0,
  });

  final String id, ticketNo, subject, status, priority, raisedAs;
  final String? description, queueId, queueName, categoryName, aboutChild, contactName, raisedBy;
  final DateTime createdAt, updatedAt;
  final int replyCount;

  /// Raised by whoever is holding the phone.
  bool get mine => raisedBy != null && raisedBy == _uid;

  /// The line under the subject on a desk list: who it came from.
  String get fromLine {
    final who = contactName?.trim();
    final door = switch (raisedAs) {
      'parent' => 'parent',
      'office' => 'logged at the office',
      'student' => 'student',
      _ => 'staff',
    };
    final child = aboutChild?.trim();
    return [
      if (who != null && who.isNotEmpty) who else door,
      if (child != null && child.isNotEmpty) 'about $child',
    ].join(' · ');
  }
}

class DeskPost {
  const DeskPost({
    required this.id,
    required this.body,
    required this.createdAt,
    required this.fromMe,
    this.authorName,
  });

  final String id, body;
  final DateTime createdAt;
  final bool fromMe;
  final String? authorName;
}

/// A file on a ticket — a `ticket_attachments` row whose bytes are in the
/// private `helpdesk-attachments` bucket (0548). Only files that belong to the
/// ticket itself (`note_id is null`) are read here; a file on an internal
/// note is the web's business and RLS hides it from a family anyway.
class DeskFile {
  const DeskFile({
    required this.id,
    required this.label,
    required this.path,
    required this.createdAt,
    required this.fromMe,
    this.mimeType,
    this.sizeBytes,
    this.authorName,
  });

  final String id, label, path;
  final String? mimeType, authorName;
  final int? sizeBytes;
  final DateTime createdAt;
  final bool fromMe;

  bool get isImage => (mimeType ?? '').startsWith('image/');
}

/// Everything the thread screen draws, in one read.
class DeskThread {
  const DeskThread({required this.ticket, required this.posts, this.files = const []});
  final DeskTicket ticket;
  final List<DeskPost> posts;
  final List<DeskFile> files;
}

/// The help desk's bucket and ceiling. Kept in step with
/// `school-erp/src/features/helpdesk/storage.ts` and the bucket's own
/// `file_size_limit` (0657) — the bucket is the rule, these are the courtesy
/// that refuses a file before the upload rather than after it.
const deskBucket = 'helpdesk-attachments';
const deskMaxFileBytes = 25 * 1024 * 1024;
const deskMaxFileLabel = '25 MB';

/// A file name storage will take and a person can still read — the web's
/// `safeFileName`, so a file attached from either side lands under the same
/// shape of key.
String deskSafeFileName(String name) {
  var cleaned = name
      .replaceAll(RegExp(r'[^\w.\- ]+'), '_')
      .replaceAll(RegExp(r'\s+'), ' ')
      .replaceFirst(RegExp(r'^[.\s_]+'), '')
      .trim();
  if (cleaned.isEmpty) cleaned = 'file';
  return cleaned.length > 120 ? cleaned.substring(cleaned.length - 120) : cleaned;
}

/// The mime type a file name implies. Storage records what the upload says,
/// and a phone's picker does not always say anything.
String deskMimeOf(String name) {
  final dot = name.lastIndexOf('.');
  final ext = dot < 0 ? '' : name.substring(dot + 1).toLowerCase();
  return const {
        'pdf': 'application/pdf',
        'png': 'image/png',
        'jpg': 'image/jpeg',
        'jpeg': 'image/jpeg',
        'webp': 'image/webp',
        'gif': 'image/gif',
        'heic': 'image/heic',
        'heif': 'image/heif',
        'txt': 'text/plain',
        'csv': 'text/csv',
        'doc': 'application/msword',
        'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xls': 'application/vnd.ms-excel',
        'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'ppt': 'application/vnd.ms-powerpoint',
        'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'zip': 'application/zip',
        'mp3': 'audio/mpeg',
        'm4a': 'audio/mp4',
        'aac': 'audio/aac',
        'wav': 'audio/wav',
        'mp4': 'video/mp4',
        'mov': 'video/quicktime',
      }[ext] ??
      'application/octet-stream';
}

/*
 * The one select, which both doors use.
 *
 * `student` is embedded because a family may read their own child and the
 * desk may read every one. `staff` and `departments` are NOT: a parent holds
 * no grant on either table, and an embed a parent cannot read fails the whole
 * row rather than nulling the column — so asking for an assignee's name here
 * would empty the family's own list of tickets. That is also why the desk
 * cannot yet show who has picked a ticket up; doing it needs a second, staff
 * -only select or a definer, and is recorded as a handover rather than bolted
 * on to the select the family shares.
 */
const _ticketSelect = '''
  id, ticket_no, subject, description, status, priority, queue_id,
  raised_as, raised_by, contact_name, created_at, updated_at,
  queue:ticket_queues!tickets_queue_id_school_id_fkey ( name ),
  category:ticket_categories!tickets_category_id_school_id_fkey ( name ),
  student:students!tickets_student_id_fkey ( first_name, last_name ),
  messages:ticket_messages ( count )
''';

DeskTicket _mapTicket(Map<String, dynamic> m) {
  final child = _one(m['student']);
  final childName = child == null
      ? null
      : [_s(child['first_name']), _s(child['last_name'])]
          .where((p) => p.trim().isNotEmpty)
          .join(' ')
          .trim();
  final counts = m['messages'];
  final replyCount = counts is List && counts.isNotEmpty
      ? int.tryParse(_s((counts.first as Map)['count'])) ?? 0
      : 0;

  return DeskTicket(
    id: _s(m['id']),
    ticketNo: _s(m['ticket_no']),
    subject: _s(m['subject']),
    description: _sOrNull(m['description']),
    status: _s(m['status']),
    priority: _s(m['priority']).isEmpty ? 'medium' : _s(m['priority']),
    queueId: _sOrNull(m['queue_id']),
    queueName: _sOrNull(_one(m['queue'])?['name']),
    categoryName: _sOrNull(_one(m['category'])?['name']),
    aboutChild: (childName == null || childName.isEmpty) ? null : childName,
    contactName: _sOrNull(m['contact_name']),
    raisedAs: _s(m['raised_as']).isEmpty ? 'staff' : _s(m['raised_as']),
    raisedBy: _sOrNull(m['raised_by']),
    replyCount: replyCount,
    createdAt: DateTime.tryParse(_s(m['created_at']))?.toLocal() ?? DateTime.now(),
    updatedAt: DateTime.tryParse(_s(m['updated_at']))?.toLocal() ?? DateTime.now(),
  );
}

/* --------------------------------------------------------------------------
 * Ringing somebody's bell from the phone
 *
 * The web does this in `features/helpdesk/notify.ts`, with the SERVICE ROLE,
 * and that module's header says why: `notifications` is insert-gated on the
 * row's own `user_id` being the caller, so nobody can ring anybody else's bell
 * through their own client.
 *
 * This app cannot hold the service role and cannot reach the server action
 * that does. What it CAN reach is `notify_users()` — 0012's `security definer`
 * fan-out, granted to `authenticated`, which writes one `notifications` row
 * per recipient inside the caller's own school. That is the whole of the bell,
 * for a recipient this login can NAME.
 *
 * So the directions split, and the split is not arbitrary:
 *
 *   * an agent answering a family → the family's login is `tickets.raised_by`,
 *     a column the agent already reads. That one works, and it is the one the
 *     ticket screen's own caption promises ("The family is told when the
 *     status changes"), which until now was false.
 *
 *   * a family writing to the desk → the people to tell are the queue's
 *     roster, and `ticket_queue_members` is readable only behind
 *     `helpdesk:view`, which no parent holds. A family computes an empty list,
 *     exactly as notify.ts predicts. That half needs a definer of its own and
 *     is recorded as such; it is deliberately not guessed at here.
 *
 * And the school's CONFIGURABLE alert — the armed SMS/WhatsApp/e-mail rule
 * behind `notifyAlert` — is not attempted HERE, and must not be. Its decision
 * (is this rule on, who did this school aim it at, in what words, on which
 * channels) lives in `features/communication/alert-dispatch.ts` and ends in
 * rows in `message_outbox`. Reimplementing that judgement in Dart would be a
 * second rulebook, and the one in Dart would be the wrong one.
 *
 * That seam exists now: `src/app/api/mobile/alerts/route.ts`, reached through
 * [AlertPing]. This file names an event and a ticket id and nothing else; the
 * route re-reads the ticket, proves the caller caused the event — raised it,
 * wrote the newest message, moved it into a finished status — and hands it to
 * the same `fireAlert` the browser uses. So the bell below is still the free,
 * always-on working notification, and the armed alert is the route's, which
 * is why the two do not duplicate each other: nothing here fires an alert and
 * nothing there rings a bell this file already rang.
 * -------------------------------------------------------------------------- */

/// Ring one login's bell. Best-effort by design: it never returns a failure,
/// so no caller can branch on one.
///
/// A bell that failed to ring must not undo a reply that was saved — there is
/// no version of "your answer is on the thread but we could not notify them"
/// that a clerk can act on. So this swallows and logs, exactly as notify.ts
/// does.
Future<void> _ringBell({
  required String? userId,
  required String title,
  required String body,
  required String link,
  required String ticketId,
  String kind = 'info',
}) async {
  final c = _c;
  final me = _uid;
  if (c == null || userId == null || userId.isEmpty) return;
  // Nobody is told about their own act. The web drops the actor from every
  // audience it builds for the same reason.
  if (userId == me) return;
  try {
    await c.rpc('notify_users', params: {
      'p_user_ids': [userId],
      'p_title': title,
      'p_body': body,
      'p_kind': kind,
      // The alert catalogue's own module name, so the row reads the same in
      // the web bell as one written by notify.ts.
      'p_category': 'helpdesk',
      'p_link': link,
      'p_entity_type': 'tickets',
      'p_entity_id': ticketId,
    });
  } catch (e) {
    debugPrint('[desk] bell failed: $e');
  }
}

/// Where the bell should land for whoever raised the ticket.
///
/// Not one path. A parent tapping a bell that opens `/helpdesk/<id>` is a
/// parent bounced off a page their session cannot reach, which is why
/// notify.ts branches on the same two words.
String _ticketLinkFor(String raisedAs, String ticketId) =>
    (raisedAs == 'parent' || raisedAs == 'student')
        ? '/parent/helpdesk/$ticketId'
        : '/helpdesk/$ticketId';

/// The first 160 characters of a reply, which is what the bell carries. The
/// web slices at exactly this length.
String _excerpt(String body) =>
    body.length <= 160 ? body : body.substring(0, 160);

/// Why a FAMILY may not write to the desk right now, or null when it may.
///
/// The portal is fully readable in another academic year — that is what the
/// switcher is for — but nothing may be written into one. A parent who
/// switched to last year to look up an old attendance record and then asked
/// the school a question filed it against the enrolment the child has been
/// promoted out of: `trg_tickets_stamp_session` stamps the row with whatever
/// session is active, so the ticket landed in a queue nobody filters to, and
/// the family got a ticket number for a question that will never be answered.
/// The web refuses the same act in `raiseFamilyTicket` ("You are looking at an
/// earlier year…"), and every other family write in this app already refuses
/// it twice — once on the screen and once in the data layer
/// (`ParentForms.readOnlyYearRefusal`, `Portal._readOnlyYearRefusal`).
///
/// This is the second layer, not a duplicate of the screen's. The Help Desk
/// screen draws its own notice instead of the form; this one still answers
/// when a caller forgets to, which is the state the screen was in.
///
/// Written out here rather than imported, because a data layer reaching into
/// another data layer for one sentence is how the two start to disagree about
/// which year is read-only.
String? _familyReadOnlyYear(String act) {
  final year = AppState.I.activeYear;
  if (year == null || year.isCurrent) return null;
  return 'You are looking at ${year.label}. Switch back to the current year '
      'to $act.';
}

/// Who the person holding the phone IS, for the four contact columns on a
/// ticket they raise.
///
/// `my_parent_session()` (0401) is the portal's own one-round-trip session and
/// is where `raiseFamilyTicket` gets the same four values from — the guardian
/// row's id, name, phone and e-mail, with the profile's own name as the
/// fallback when this login has no `guardians` row (a 0093-era student login).
/// Reading `guardians` directly would be the wrong instinct even where RLS
/// allows it: the web reads it through this function, and one source means the
/// two surfaces cannot disagree about which of three names on a record is the
/// person who just typed.
///
/// Every field is nullable and a failure answers all-null, because a ticket
/// that exists without a phone number beats a ticket refused for want of one.
Future<({String? id, String? name, String? phone, String? email})>
    _familyContact() async {
  final c = _c;
  if (c == null) return (id: null, name: null, phone: null, email: null);
  try {
    final payload = await c.rpc('my_parent_session');
    final m = payload is Map ? payload.cast<String, dynamic>() : null;
    final guardian = _one(m?['guardian']);
    final profile = _one(m?['profile']);
    return (
      id: _sOrNull(guardian?['id']),
      name: _sOrNull(guardian?['full_name']) ?? _sOrNull(profile?['full_name']),
      phone: _sOrNull(guardian?['phone']),
      email: _sOrNull(guardian?['email']),
    );
  } catch (e) {
    debugPrint('[desk] family contact lookup failed: $e');
    return (id: null, name: null, phone: null, email: null);
  }
}

class Desk {
  Desk._();

  /// The school's configured statuses, in the order it put them.
  ///
  /// Nothing in this app compares a status against a literal — "Closed" is a
  /// row a school may rename to "Settled" — so every decision asks
  /// `isTerminal` instead.
  static Future<List<DeskStatus>> statuses() async {
    final c = _c;
    if (c == null) return const [];
    try {
      final rows = await c
          .from('ticket_statuses')
          .select('slug, name, is_default, is_terminal, is_active')
          .eq('is_active', true)
          .order('sort_order') as List<dynamic>;
      return [
        for (final r in rows)
          DeskStatus(
            slug: _s((r as Map)['slug']),
            name: _s(r['name']),
            isDefault: r['is_default'] == true,
            isTerminal: r['is_terminal'] == true,
          ),
      ];
    } catch (e) {
      debugPrint('[desk] statuses read failed: $e');
      return const [];
    }
  }

  /// The queues this login may raise into, with their categories.
  ///
  /// `forParents` narrows to the queues the school opened to families. The
  /// RLS policy says the same thing; the explicit filter is what stops an
  /// admin previewing the family door from being offered a staff-only queue
  /// their grant would otherwise admit.
  static Future<List<DeskQueue>> queues({required bool forParents}) async {
    final c = _c;
    if (c == null) return const [];
    try {
      var q = c
          .from('ticket_queues')
          .select('id, name, description, default_priority')
          .eq('is_active', true);
      if (forParents) q = q.eq('open_to_parents', true);
      final rows = await q.order('sort_order') as List<dynamic>;

      final cats = await c
          .from('ticket_categories')
          .select('id, name, queue_id')
          .eq('is_active', true)
          .order('sort_order') as List<dynamic>;

      final byQueue = <String, List<DeskCategory>>{};
      for (final r in cats) {
        final m = (r as Map).cast<String, dynamic>();
        byQueue
            .putIfAbsent(_s(m['queue_id']), () => <DeskCategory>[])
            .add(DeskCategory(_s(m['id']), _s(m['name'])));
      }

      return [
        for (final r in rows)
          if (r is Map)
            DeskQueue(
              id: _s(r['id']),
              name: _s(r['name']),
              description: _sOrNull(r['description']),
              defaultPriority: _s(r['default_priority']).isEmpty
                  ? 'medium'
                  : _s(r['default_priority']),
              categories: byQueue[_s(r['id'])] ?? const <DeskCategory>[],
            ),
      ];
    } catch (e) {
      debugPrint('[desk] queue read failed: $e');
      return const [];
    }
  }

  /// Ticket → when somebody else last wrote on it, for every ticket whose
  /// NEWEST public message is not this login's own.
  ///
  /// For the family home's Help Desk badge: "the school has written back and
  /// the ball is in your court". `ticket_messages` is the public thread only
  /// (staff-only notes live in `ticket_internal_notes`), and RLS already
  /// narrows it to the tickets this login can see, so there is no filter
  /// here. A ticket the family wrote on last is absent: nothing new for them.
  ///
  /// The newest 300 messages are enough to find the latest one on any ticket
  /// still moving. Null on failure, so a caller keeps its last figure.
  static Future<Map<String, DateTime>?> repliesAwaitingMe() async {
    final c = _c;
    final me = _uid;
    if (c == null || me == null) return null;
    try {
      final rows = await c
          .from('ticket_messages')
          .select('ticket_id, author_id, created_at')
          .order('created_at', ascending: false)
          .limit(300) as List<dynamic>;
      final seen = <String>{};
      final out = <String, DateTime>{};
      for (final r in rows) {
        if (r is! Map) continue;
        final t = _s(r['ticket_id']);
        // Newest first, so the first row met for a ticket is its last word.
        if (t.isEmpty || !seen.add(t)) continue;
        if (_s(r['author_id']) == me) continue;
        final at = DateTime.tryParse(_s(r['created_at']));
        if (at != null) out[t] = at.toLocal();
      }
      return out;
    } catch (e) {
      debugPrint('[desk] reply scan failed: $e');
      return null;
    }
  }

  /// Every ticket this login can see, newest first.
  ///
  /// There is no `.eq('school_id', …)` and no "only mine" filter: RLS has
  /// already decided, and it decides differently for the two doors — a
  /// family sees its own correspondence, an agent sees the queues they hold
  /// a seat on plus anything assigned to them.
  ///
  /// ── Why 500 and not 100 ──────────────────────────────────────────────────
  /// The screen does not page: /staff/tickets derives the "N open" figure in
  /// its header AND all four lens counts from whatever this slice contains
  /// (`staff_screens3.dart`), so the bound is not a bound on a page, it is a
  /// bound on the arithmetic. At 100 a busy desk reported fewer open tickets
  /// on the phone than in the browser — `getTickets` bounds at 500 — and an
  /// old open ticket beyond the newest hundred was unreachable, because the
  /// phone has no queue/status/assignee filters to narrow towards it. 500 is
  /// the web's own ceiling, so the two surfaces now count the same rows.
  static Future<List<DeskTicket>> tickets() async {
    final c = _c;
    if (c == null || AppState.I.session == null) return const [];
    try {
      final rows = await c
          .from('tickets')
          .select(_ticketSelect)
          .order('created_at', ascending: false)
          .limit(500) as List<dynamic>;
      return [
        for (final r in rows)
          if (r is Map) _mapTicket(r.cast<String, dynamic>()),
      ];
    } catch (e) {
      debugPrint('[desk] ticket list failed: $e');
      return const [];
    }
  }

  /// One ticket and its conversation.
  static Future<DeskThread?> thread(String ticketId) async {
    final c = _c;
    if (c == null || ticketId.isEmpty) return null;
    try {
      final row = await c
          .from('tickets')
          .select(_ticketSelect)
          .eq('id', ticketId)
          .maybeSingle();
      if (row == null) return null;

      final posts = await c
          .from('ticket_messages')
          .select(
              'id, author_id, body, created_at, author:profiles!ticket_messages_author_id_fkey ( full_name )')
          .eq('ticket_id', ticketId)
          .order('created_at') as List<dynamic>;

      // The files are a second read that must not cost the conversation: a
      // school still on a database without 0548 has no bucket policy, and the
      // thread is worth more than its attachments.
      var files = const <DeskFile>[];
      try {
        final rows = await c
            .from('ticket_attachments')
            .select(
                'id, label, storage_path, mime_type, size_bytes, uploaded_by, created_at, uploader:profiles!ticket_attachments_uploaded_by_fkey ( full_name )')
            .eq('ticket_id', ticketId)
            .isFilter('note_id', null)
            .order('created_at') as List<dynamic>;
        files = [
          for (final f in rows)
            if (f is Map)
              DeskFile(
                id: _s(f['id']),
                label: _s(f['label']),
                path: _s(f['storage_path']),
                mimeType: _sOrNull(f['mime_type']),
                sizeBytes: f['size_bytes'] == null ? null : _count(f['size_bytes']),
                authorName: _sOrNull(_one(f['uploader'])?['full_name']),
                fromMe: _s(f['uploaded_by']) == (_uid ?? ''),
                createdAt:
                    DateTime.tryParse(_s(f['created_at']))?.toLocal() ?? DateTime.now(),
              ),
        ];
      } catch (e) {
        debugPrint('[desk] attachment read failed: $e');
      }

      return DeskThread(
        ticket: _mapTicket(row.cast<String, dynamic>()),
        files: files,
        posts: [
          for (final p in posts)
            if (p is Map)
              DeskPost(
                id: _s(p['id']),
                body: _s(p['body']),
                authorName: _sOrNull(_one(p['author'])?['full_name']),
                fromMe: _s(p['author_id']) == (_uid ?? ''),
                createdAt:
                    DateTime.tryParse(_s(p['created_at']))?.toLocal() ?? DateTime.now(),
              ),
        ],
      );
    } catch (e) {
      debugPrint('[desk] thread read failed: $e');
      return null;
    }
  }

  /// Add to a conversation. Null on success, a sentence on refusal.
  ///
  /// This is the parent's ONLY write, and it is also what reopens a ticket
  /// the desk had settled — `ticket_messages_after_insert()` does that as its
  /// definer, because a family holds no grant `tickets_update` would accept.
  /// So there is deliberately no "reopen" call anywhere in this file: the
  /// reply IS the reopen.
  static Future<String?> reply(String ticketId, String body) async {
    final c = _c;
    final uid = _uid;
    if (c == null || uid == null) return 'You are not signed in.';
    final text = body.trim();
    if (text.isEmpty) return 'Write something first.';

    try {
      // The school stamped on the message must be the ticket's own, and the
      // ticket is the only thing that knows it — a staff login that works
      // across sessions could otherwise stamp the wrong one.
      //
      // The three columns beside it are read for the bell below, in the same
      // round trip rather than a second one — and read BEFORE the insert,
      // because `ticket_messages_after_insert()` may move the row underneath
      // us.
      //
      // `reopened_count` rides along for the alert below: it is what says
      // whether THIS reply put a settled ticket back on somebody's plate.
      final t = await c
          .from('tickets')
          .select('id, school_id, ticket_no, raised_by, raised_as, reopened_count')
          .eq('id', ticketId)
          .maybeSingle();
      if (t == null) return 'That request is no longer on file.';
      final reopensBefore = _count(t['reopened_count']);

      await c.from('ticket_messages').insert({
        'school_id': t['school_id'],
        'ticket_id': ticketId,
        'author_id': uid,
        'body': text,
      });

      /*
       * Tell the other side.
       *
       * This used to end at the insert and return. The reply landed in the
       * thread — so somebody who opened the app saw it — but no bell rang on
       * either surface, while the same reply typed in the browser rings one
       * through `notifyTicketReply`. An agent answering from the phone was
       * silently giving a worse service than an agent answering from a desk,
       * and the ticket screen's own caption told them otherwise.
       *
       * Only the agent → family direction is rung here. The reverse needs the
       * queue roster, which a family cannot read; see the note above
       * `_ringBell` and the handover it records. Awaited rather than fired and
       * forgotten because the screen reloads the thread the moment this
       * returns, and a torn-down future on a phone that is being navigated
       * away from is a bell that never rang at all.
       */
      final raiser = _sOrNull(t['raised_by']);
      if (raiser != null && raiser != uid) {
        await _ringBell(
          userId: raiser,
          title: 'Reply on ticket ${_s(t['ticket_no'])}',
          body: _excerpt(text),
          link: _ticketLinkFor(_s(t['raised_as']), ticketId),
          ticketId: ticketId,
        );
      }

      /*
       * And the school's armed alert, which the bell above is not.
       *
       * Two different events, decided the way `notifyTicketReply` decides
       * them — by WHO wrote the reply, because the desk and the family are
       * not told the same thing:
       *
       *  * an agent answered a family → `helpdesk.ticket_replied`, aimed at
       *    the family. The route refuses it unless the ticket really was
       *    raised through a family door and carries a child on it.
       *
       *  * the requester answered → nothing, UNLESS the reply reopened a
       *    ticket the desk had called done. That is the web's own rule: the
       *    desk sees an ordinary back-and-forth in the bell and on the Open
       *    tab either way, and a school that armed an alert for every reply
       *    would be billed for the whole conversation. Only the REOPEN is
       *    news, and it goes to the staff side.
       *
       * The reopen is detected rather than assumed. There is no "reopen" call
       * anywhere in this file — `ticket_messages_after_insert()` does it as
       * its definer, because a family holds no grant `tickets_update` would
       * accept — so the only honest test is whether the counter moved. Asking
       * `ticket_statuses` instead would need a grant a parent does not hold,
       * and asking for the status alone cannot tell a reply that reopened the
       * ticket from the second reply after it.
       */
      if (raiser != null && raiser != uid) {
        unawaited(AlertPing.fire('helpdesk.ticket_replied', {'ticket_id': ticketId}));
      } else if (raiser != null && raiser == uid) {
        // Its OWN try. This read is for the alert and nothing else, and it is
        // inside the method's main try — so a refusal here would be caught
        // below and returned as a sentence, telling the family their reply
        // failed when it is already on the thread. The one thing an alert
        // must never do.
        try {
          final after = await c
              .from('tickets')
              .select('reopened_count')
              .eq('id', ticketId)
              .maybeSingle();
          if (after != null && _count(after['reopened_count']) > reopensBefore) {
            unawaited(AlertPing.fire('helpdesk.ticket_reopened', {'ticket_id': ticketId}));
          }
        } catch (e) {
          debugPrint('[desk] reopen check failed: $e');
        }
      }
      return null;
    } catch (e) {
      debugPrint('[desk] reply failed: $e');
      return describeWriteError(e);
    }
  }

  /// Put a file on a ticket: the bytes straight to Storage, then the row.
  /// Null on success, a sentence on refusal.
  ///
  /// The web's order and the web's clean-up (`recordFamilyTicketFile`): an
  /// object with no row is invisible, permanent and still counts against the
  /// school's storage, so a refused row removes the object it was for. Both
  /// writes are checked by policy — `ticket_is_mine` for a family,
  /// `can_respond_ticket` for an agent — so this is not a back door.
  static Future<String?> attach(String ticketId, String name, Uint8List bytes,
      {String? mimeType}) async {
    final c = _c;
    final school = _schoolId;
    final uid = _uid;
    if (c == null || school == null || uid == null) {
      return 'This login is not attached to a school yet.';
    }
    if (bytes.isEmpty) return '$name is empty.';
    if (bytes.length > deskMaxFileBytes) {
      return '$name is larger than $deskMaxFileLabel. Please attach a smaller copy.';
    }
    final safe = deskSafeFileName(name);
    final token = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
    final path = '$school/$ticketId/f/$token-$safe';
    final mime = mimeType ?? deskMimeOf(name);
    try {
      await c.storage.from(deskBucket).uploadBinary(
            path,
            bytes,
            fileOptions: FileOptions(contentType: mime),
          );
    } on StorageException catch (e) {
      debugPrint('[desk] upload refused: ${e.statusCode} ${e.message}');
      if (e.statusCode == '413' || e.message.toLowerCase().contains('size')) {
        return '$name is larger than the desk accepts.';
      }
      if (e.message.toLowerCase().contains('mime')) {
        return 'The desk does not take this kind of file yet.';
      }
      return '$name could not be uploaded. Please try again.';
    } catch (e) {
      debugPrint('[desk] upload failed: $e');
      return '$name could not be uploaded. Please try again.';
    }
    try {
      await c.from('ticket_attachments').insert({
        'school_id': school,
        'ticket_id': ticketId,
        'note_id': null,
        'label': name.length > 240 ? name.substring(0, 240) : name,
        'storage_path': path,
        'mime_type': mime,
        'size_bytes': bytes.length,
        'uploaded_by': uid,
      });
    } catch (e) {
      debugPrint('[desk] attachment row refused: $e');
      try {
        await c.storage.from(deskBucket).remove([path]);
      } catch (_) {}
      return '$name was uploaded but could not be attached, so it was removed. '
          'Please try again.';
    }
    return null;
  }

  /// A short-lived link to a file's bytes, for the system viewer — or null.
  static Future<String?> fileUrl(String path) async {
    final c = _c;
    if (c == null || path.isEmpty) return null;
    try {
      return await c.storage.from(deskBucket).createSignedUrl(path, 60 * 10);
    } catch (e) {
      debugPrint('[desk] signed url failed: $e');
      return null;
    }
  }

  /// A family raises one.
  ///
  /// The child is stamped from the switcher rather than asked for — it is
  /// already the answer, and asking a parent of three twice is how a request
  /// gets filed against the wrong one. `tickets_insert` independently checks
  /// the child is this login's own.
  ///
  /// The family does not choose a priority. A desk where every requester may
  /// mark their own request Urgent has no priority field, it has a formality.
  ///
  /// ── What this still does not do ──────────────────────────────────────────
  /// Wake the queue's BELL. `raiseFamilyTicket` awaits `notifyTicketRaised`,
  /// which rings every answerable seat on the roster — and it needs the
  /// service role to do it, because `ticket_queue_members` is readable only
  /// behind `helpdesk:view` and a parent holds no such grant. A family
  /// computing that list through their own client gets an empty one, so there
  /// is deliberately no attempt at it here: the row would be told to nobody
  /// twice over. It needs a `security definer` of its own, which is recorded
  /// as a handover rather than guessed at — see the note above `_ringBell`.
  ///
  /// The family's own ACKNOWLEDGEMENT is sent, which is the half that was
  /// reaching nobody: `helpdesk.ticket_raised` is addressed to the family, not
  /// to the desk, and the route fires it with `staffIds: []` so the rule's
  /// staff audience cannot sweep the school into a complaint about it.
  static Future<({String? error, String? ticketNo, String? ticketId})> raiseAsFamily({
    required DeskQueue queue,
    required String subject,
    required String description,
    String? categoryId,
    String? studentId,
  }) async {
    final c = _c;
    final uid = _uid;
    final school = _schoolId;
    if (c == null || uid == null) {
      return (error: 'You are not signed in.', ticketNo: null, ticketId: null);
    }
    if (school == null) {
      return (error: 'This login is not attached to a school yet.', ticketNo: null, ticketId: null);
    }
    // Not into a year the school has closed. See [_familyReadOnlyYear]: the
    // row would be stamped with the session the switcher is on, and the child
    // id below comes from the same switcher, so both halves of the ticket
    // would point at an enrolment nobody works from.
    final stale = _familyReadOnlyYear('ask the school something');
    if (stale != null) return (error: stale, ticketNo: null, ticketId: null);
    /*
     * The child, resolved rather than demanded.
     *
     * The caller passes the one the switcher is on — but `liveChildren` is
     * filled by `loadLiveExamData()`, which is fired UNAWAITED at sign-in. A
     * parent who opens the Help Desk in the second after signing in is still
     * looking at the demo fixtures, whose ids are null, and refusing them
     * here would read as "the school has no record of your child" on the one
     * screen they went to for help. So ask the database directly before
     * giving up; the message below is then the truthful one.
     */
    var child = studentId;
    if (child == null || child.isEmpty) {
      try {
        final kids = await c.rpc('my_children') as List<dynamic>;
        for (final k in kids) {
          final id = _s((k as Map)['id']);
          if (id.isNotEmpty) {
            child = id;
            break;
          }
        }
      } catch (e) {
        debugPrint('[desk] child lookup for raise failed: $e');
      }
    }
    if (child == null || child.isEmpty) {
      return (
        error: 'This login is not linked to a child yet. Please contact the school office.',
        ticketNo: null,
        ticketId: null,
      );
    }

    /*
     * Who the desk is to call back.
     *
     * These four columns were simply absent from this insert, and nothing
     * fills them in behind it: `tickets_before_write()` derives the
     * department, the SLA clocks and the progress floor, and touches none of
     * them. So a ticket raised from the phone reached the desk with no
     * guardian on it, no name, no number and no address — and `fromLine`
     * above, having no `contact_name`, printed the generic word "parent" over
     * a request from a named person with a mobile number the school already
     * holds. The browser's `raiseFamilyTicket` has always stamped all four.
     */
    final contact = await _familyContact();

    try {
      final row = await c
          .from('tickets')
          .insert({
            'school_id': school,
            'subject': subject.trim(),
            'description': description.trim(),
            'queue_id': queue.id,
            if (categoryId != null && categoryId.isNotEmpty) 'category_id': categoryId,
            'priority': queue.defaultPriority,
            'raised_by': uid,
            'raised_as': 'parent',
            'student_id': child,
            // Null is a legitimate value for every one of these — a student
            // login has no guardian row — and sending the key explicitly is
            // what keeps "we could not find it" distinct from "we never
            // asked", which is the state this insert used to be in.
            'guardian_id': contact.id,
            'contact_name': contact.name,
            'contact_phone': contact.phone,
            'contact_email': contact.email,
          })
          .select('id, ticket_no')
          .single();

      /*
       * "We have your request" — the acknowledgement the browser sends and
       * this path did not.
       *
       * Only the id travels: the ticket number the trigger drew, the subject
       * and the queue's name are all re-read server-side, and the route
       * refuses the firing unless `raised_by` is this login and the row
       * really is a family's with a child on it.
       *
       * Unawaited. The ticket is filed and its number is already on its way
       * back to the screen; an acknowledgement that could not be queued must
       * not turn that into "your request could not be raised".
       */
      final id = _sOrNull(row['id']);
      if (id != null) {
        unawaited(AlertPing.fire('helpdesk.ticket_raised', {'ticket_id': id}));
      }

      return (error: null, ticketNo: _s(row['ticket_no']), ticketId: _sOrNull(row['id']));
    } catch (e) {
      debugPrint('[desk] family raise failed: $e');
      return (error: describeWriteError(e), ticketNo: null, ticketId: null);
    }
  }

  /// A member of staff raises one.
  ///
  /// One box, not two. The subject is DERIVED from the details by the same
  /// rule the web uses (`deriveSubject`), because a subject box above a
  /// details box gets the same sentence twice or the word "issue".
  static Future<({String? error, String? ticketNo, String? ticketId})> raiseAsStaff({
    required DeskQueue queue,
    required String description,
    String? categoryId,
    String priority = 'medium',
  }) async {
    final c = _c;
    final uid = _uid;
    final school = _schoolId;
    if (c == null || uid == null) {
      return (error: 'You are not signed in.', ticketNo: null, ticketId: null);
    }
    if (school == null) {
      return (error: 'This login is not attached to a school yet.', ticketNo: null, ticketId: null);
    }

    try {
      final row = await c
          .from('tickets')
          .insert({
            'school_id': school,
            'subject': deriveSubject(description),
            'description': description.trim(),
            'queue_id': queue.id,
            if (categoryId != null && categoryId.isNotEmpty) 'category_id': categoryId,
            'priority': priority,
            'raised_by': uid,
            'raised_as': 'staff',
          })
          .select('id, ticket_no')
          .single();
      return (error: null, ticketNo: _s(row['ticket_no']), ticketId: _sOrNull(row['id']));
    } catch (e) {
      debugPrint('[desk] staff raise failed: $e');
      return (error: describeWriteError(e), ticketNo: null, ticketId: null);
    }
  }

  /// Move a ticket to another status. Agents only — RLS refuses a family.
  ///
  /// ── Why this asks for the row back ───────────────────────────────────────
  /// An UPDATE that the SELECT arm of a policy filters out does not fail. It
  /// matches zero rows and returns 204, so a caller who checks only for an
  /// exception is told the move worked and shows the new status over a row
  /// that never changed. `tickets_update` admits an agent on the queue and
  /// nobody else, so that empty result is the normal shape of a refusal here,
  /// not an edge case — and `.select()` is the only way to tell it from a
  /// success.
  ///
  /// ── The two grants, which this used not to ask for at all ────────────────
  /// `changeTicketStatus` opens with `requirePage('helpdesk','edit')`, and for
  /// a move OFF a finished status it demands a second, higher one:
  /// `requirePage('helpdesk','approve')`, refusing with "Reopening a finished
  /// ticket needs the desk manager's permission". Neither was asked here, and
  /// nothing else asks on this app's behalf: the route gate establishes
  /// `helpdesk:view` only, and `tickets_update` admits anybody holding a
  /// `respond` or `manage` seat on the queue — which `ticket_roster_grant`
  /// gives for being ON the roster, whatever page grants the person holds. So
  /// a rostered agent with nothing but `view` could close, settle and REOPEN
  /// tickets from the phone, past the gate the browser puts in front of the
  /// last of those, and `reopened_count` is a number the school reports on.
  ///
  /// Both are asked here, in the order the web asks them. A reopen is defined
  /// as the web defines it (`isReopenTransition`): leaving a terminal status
  /// for a non-terminal one. Nothing compares against the word "reopened" —
  /// a school that renames its finished status gets the same behaviour.
  static Future<String?> setStatus(String ticketId, DeskStatus status) async {
    final c = _c;
    if (c == null) return 'You are not signed in.';

    if (!AppState.I.can('helpdesk', 'edit')) {
      return 'Your login can read the desk but not move a ticket on it.';
    }

    try {
      // Read before the write: the move's legality depends on where the ticket
      // STANDS, and the destination chip cannot know that.
      final t = await c
          .from('tickets')
          .select('id, status, ticket_no, raised_by, raised_as')
          .eq('id', ticketId)
          .maybeSingle();
      if (t == null) return 'That request is no longer on file.';

      final from = _s(t['status']);
      // Already there. The chip list excludes the current status, so this is
      // only reachable when somebody else moved it there first — and ringing
      // the family's bell for a move that did not happen is worse than quiet.
      if (from == status.slug) return null;

      /*
       * Is the ticket leaving a finished status?
       *
       * Asked of `ticket_statuses` by slug rather than of the list the screen
       * holds, which is filtered to `is_active`: a ticket sitting in a status
       * the school has since switched off would be absent from that list, read
       * as not terminal, and reopened with no grant at all. The whole point of
       * this gate is the case nobody thought about.
       */
      final fromRow = await c
          .from('ticket_statuses')
          .select('name, is_terminal')
          .eq('slug', from)
          // `limit(1)`, because `maybeSingle()` THROWS on more than one row and
          // a throw here would be reported as "the move was refused". The slug
          // is unique per school and RLS scopes the read to one, so the second
          // row cannot exist — but a gate that fails into a refusal must not
          // depend on that being true for ever.
          .limit(1)
          .maybeSingle();
      final leavingTerminal = fromRow?['is_terminal'] == true;

      /*
       * Is the DESTINATION still a status this school offers?
       *
       * The last of `canTransition`'s three clauses (`features/helpdesk/
       * status-rules.ts`): a move is legal when `from != to` — asked above —
       * and `to` is one of the statuses that are still switched ON. The first
       * two were checked here and this one was not, and the gap is a real one
       * rather than a tidy-up: [DeskStatus] arrives from [statuses], which
       * filters `is_active`, but it arrives from the list the SCREEN read,
       * which may be minutes old. A desk manager switching a status off while
       * an agent has the ticket open left that agent able to park the ticket
       * on it, where the browser answers "That status is no longer configured
       * on this school's desk" and refuses.
       *
       * Asked by slug, so a status deleted outright is caught by the same
       * line as one merely switched off.
       */
      final toRow = await c
          .from('ticket_statuses')
          .select('is_active')
          .eq('slug', status.slug)
          .limit(1)
          .maybeSingle();
      if (toRow == null || toRow['is_active'] != true) {
        return 'That status is no longer configured on this school’s desk.';
      }

      if (leavingTerminal &&
          !status.isTerminal &&
          !AppState.I.can('helpdesk', 'approve')) {
        return 'Reopening a finished ticket needs the desk manager’s '
            'permission.';
      }

      final rows = await c
          .from('tickets')
          .update({'status': status.slug})
          .eq('id', ticketId)
          .select('id') as List<dynamic>;
      if (rows.isEmpty) {
        return 'Your login cannot move this ticket — it is on a queue you do '
            'not hold a seat on.';
      }

      /*
       * The trail, and the bell.
       *
       * `tickets_audit_write()` writes `ticket_status_history` and the activity
       * line from inside the trigger, so the evidence of the move exists
       * however it was made. What did NOT exist for a move made on the phone
       * was the `audit_logs` entry the web's `recordAudit` writes beside it,
       * and the notification — so /staff/tickets printed "The family is told
       * when the status changes" over a path that told nobody.
       *
       * `log_audit` is 0011's definer and is granted to `authenticated`, so
       * the same line can be written from here; every argument is named
       * because it is OVERLOADED and PostgREST cannot choose between two
       * candidates that both accept the names it was given.
       */
      final fromLabel = _sOrNull(fromRow?['name']) ?? from;
      try {
        await c.rpc('log_audit', params: {
          'p_action': 'update',
          'p_entity_type': 'tickets',
          'p_entity_id': ticketId,
          'p_entity_label': _s(t['ticket_no']),
          'p_before': {'status': from},
          'p_after': {'status': status.slug},
          'p_summary': 'Ticket ${_s(t['ticket_no'])}: '
              '$fromLabel → ${status.name}',
          'p_ip': null,
          'p_user_agent': null,
          'p_school_id': null,
        });
      } catch (e) {
        // A trail line that would not write must not undo a move that did.
        debugPrint('[desk] status audit line refused: $e');
      }

      await _ringBell(
        userId: _sOrNull(t['raised_by']),
        title: 'Ticket ${_s(t['ticket_no'])} is now ${status.name}',
        // The web carries the clerk's optional note here. This screen has no
        // note field, so the body is empty rather than a sentence invented on
        // their behalf.
        body: '',
        kind: status.isTerminal ? 'success' : 'info',
        link: _ticketLinkFor(_s(t['raised_as']), ticketId),
        ticketId: ticketId,
      );

      /*
       * The armed alert, on the ENDING only.
       *
       * `notifyTicketStatus`'s own rule, and it is about the SMS bill as much
       * as about taste: a family does not need a message for "Acknowledged"
       * and then another for "In Progress". `isTerminal` is the test rather
       * than the word "closed", because a school may rename its finished
       * status — the same reason nothing else in this file compares a status
       * against a literal.
       *
       * The route gates the rest: the ticket must be a family's with a child
       * on it, the caller must not be the person who raised it, and the
       * ticket's status must ACTUALLY read terminal server-side — which is
       * what stops a settled ticket being re-announced by anybody who still
       * holds its id.
       */
      if (status.isTerminal) {
        unawaited(AlertPing.fire('helpdesk.ticket_resolved', {'ticket_id': ticketId}));
      }
      return null;
    } catch (e) {
      debugPrint('[desk] status move failed: $e');
      return describeWriteError(e);
    }
  }
}

/// The web's rule, transcribed, so a ticket raised from the phone gets the
/// same headline as one raised from the browser.
///
/// Somebody who types a paragraph usually opens with the point — "Bus was
/// late again. Third time this week…" — so the first SENTENCE beats the first
/// line, which beats the whole text. A truncated subject is ellipsised so it
/// reads as cut rather than as a sentence that simply stops.
String deriveSubject(String description) {
  final whole = description.trim().replaceAll(RegExp(r'\s+'), ' ');
  final firstLine = description.trim().split(RegExp(r'\r?\n')).first.trim();
  final firstSentence = firstLine.split(RegExp(r'(?<=[.!?])\s')).first.trim();

  final candidate = [firstSentence, firstLine, whole]
          .cast<String?>()
          .firstWhere((o) => (o ?? '').length >= 5, orElse: () => null) ??
      whole;

  if (candidate.length <= 120) {
    return candidate.substring(0, candidate.length.clamp(0, 200));
  }
  final cut = candidate.substring(0, 120);
  final lastSpace = cut.lastIndexOf(' ');
  return '${(lastSpace > 80 ? cut.substring(0, lastSpace) : cut).trimRight()}…';
}

/* ==========================================================================
 * 2. The form desk
 *
 * A form is a questionnaire the school ISSUES TO FAMILIES. The parent side of
 * it already exists in this app (`/forms`); this is the other half — the
 * office writing one and sending it out, which until now could only be done
 * at a browser.
 *
 * ── Three tables and one RPC ──────────────────────────────────────────────
 * `parent_forms` is the header, `parent_form_questions` the ordered blocks,
 * and `parent_form_recipients` the audience FROZEN at publish. The freezing
 * is why publishing is an RPC rather than an update: the denominator on
 * "312 of 400 replied" must not move when a child is admitted in November.
 * `parent_form_publish()` does the whole act — recipients, status, audience,
 * published_at — and is additive, so the same call re-issues to children
 * admitted since without orphaning an answer already given.
 *
 * ── Why a draft may be rewritten and a published form may not ─────────────
 * An answer row points at a question id. Re-ordering or deleting a question
 * under a form that already has answers re-attaches every answer to the
 * wrong column of the export, silently. A draft has never been visible to a
 * family, so there is nothing to re-attach and the builder may rewrite it
 * wholesale. That is the whole of the rule, and it is the database's as much
 * as it is this screen's.
 * ========================================================================== */

/// What a question asks for. A subset of the eleven kinds the table allows —
/// the ones that can be built and answered on a phone without a file picker
/// or a conditional-display editor. A form needing the other kinds is still
/// built at the browser, and this app reads and lists it perfectly well.
enum FormKind { yesNo, shortText, longText, number, date, singleChoice, multiChoice, file, section }

extension FormKindX on FormKind {
  /// The `parent_form_questions.kind` value. These strings are a CHECK
  /// constraint, not a convention.
  String get slug => switch (this) {
        FormKind.yesNo => 'yes_no',
        FormKind.shortText => 'short_text',
        FormKind.longText => 'long_text',
        FormKind.number => 'number',
        FormKind.date => 'date',
        FormKind.singleChoice => 'single_choice',
        FormKind.multiChoice => 'multi_choice',
        FormKind.file => 'file',
        FormKind.section => 'section',
      };

  String get label => switch (this) {
        FormKind.yesNo => 'Yes / No',
        FormKind.shortText => 'Short answer',
        FormKind.longText => 'Long answer',
        FormKind.number => 'Number',
        FormKind.date => 'Date',
        FormKind.singleChoice => 'Pick one',
        FormKind.multiChoice => 'Pick any',
        FormKind.file => 'File upload',
        FormKind.section => 'Heading',
      };

  /// A heading is not a question: it carries no choices and can never be
  /// required, whatever the builder had in those fields before the kind was
  /// switched.
  bool get answerable => this != FormKind.section;
  bool get hasOptions =>
      this == FormKind.singleChoice || this == FormKind.multiChoice;
}

/// One block of a form being built.
class FormBlock {
  FormBlock({
    this.kind = FormKind.yesNo,
    this.label = '',
    this.helpText = '',
    this.required = true,
    List<String>? options,
    this.maxFiles = 1,
    List<String>? accept,
  })  : options = options ?? <String>[],
        accept = accept ?? <String>[];

  FormKind kind;
  String label, helpText;
  bool required;
  List<String> options;

  /// A file question's limits, written to `settings` the way the web builder
  /// writes them: `maxFiles`, and `accept` as extensions (`.pdf`). An empty
  /// [accept] takes any file.
  int maxFiles;
  List<String> accept;
}

class SchoolForm {
  const SchoolForm({
    required this.id,
    required this.title,
    required this.status,
    this.description,
    this.opensOn,
    this.closesOn,
    this.allowEdit = true,
    this.questionCount = 0,
    this.issued = 0,
    this.submitted = 0,
    this.drafted = 0,
  });

  final String id, title, status;
  final String? description;
  final DateTime? opensOn, closesOn;
  final bool allowEdit;
  final int questionCount, issued, submitted, drafted;

  bool get isDraft => status == 'draft';
  bool get isPublished => status == 'published';
  bool get isClosed => status == 'closed';

  /// "48 of 120 replied" — and the honest denominator, which is the frozen
  /// recipient list rather than the school's roll today.
  String get replyLine => issued == 0
      ? (isDraft ? 'Not issued yet' : 'Issued to nobody')
      : '$submitted of $issued replied';

  /// A half-filled form on somebody's phone is not a reply. It is counted
  /// separately so the office can tell "nobody has looked" from "people are
  /// stuck halfway".
  String? get draftLine => drafted == 0 ? null : '$drafted started but not sent';
}

class FormsDesk {
  FormsDesk._();

  /// Every form the school has, newest first, with its three counts.
  ///
  /// The counts come from `parent_form_counts()` in ONE call rather than a
  /// round trip per form — a list of twenty forms is twenty round trips
  /// otherwise, or one query that drags every recipient row in the school
  /// back to the phone to count them here.
  static Future<List<SchoolForm>> list() async {
    final c = _c;
    if (c == null || AppState.I.session == null) return const [];
    try {
      final rows = await c
          .from('parent_forms')
          .select(
              'id, title, description, status, opens_on, closes_on, allow_edit, created_at, questions:parent_form_questions ( count )')
          .order('created_at', ascending: false)
          .limit(100) as List<dynamic>;

      final ids = [
        for (final r in rows)
          if (r is Map) _s(r['id']),
      ].where((id) => id.isNotEmpty).toList();

      final counts = <String, ({int issued, int submitted, int drafted})>{};
      if (ids.isNotEmpty) {
        try {
          final cr = await c.rpc('parent_form_counts', params: {'p_form_ids': ids})
              as List<dynamic>;
          for (final r in cr) {
            final m = (r as Map).cast<String, dynamic>();
            counts[_s(m['form_id'])] = (
              issued: int.tryParse(_s(m['issued'])) ?? 0,
              submitted: int.tryParse(_s(m['submitted'])) ?? 0,
              drafted: int.tryParse(_s(m['drafted'])) ?? 0,
            );
          }
        } catch (e) {
          // A list with no counts still lists. Better than no screen.
          debugPrint('[forms] counts failed: $e');
        }
      }

      return [
        for (final r in rows)
          if (r is Map)
            () {
              final m = r.cast<String, dynamic>();
              final id = _s(m['id']);
              final n = counts[id];
              final qc = m['questions'];
              return SchoolForm(
                id: id,
                title: _s(m['title']),
                description: _sOrNull(m['description']),
                status: _s(m['status']).isEmpty ? 'draft' : _s(m['status']),
                opensOn: DateTime.tryParse(_s(m['opens_on'])),
                closesOn: DateTime.tryParse(_s(m['closes_on'])),
                allowEdit: m['allow_edit'] != false,
                questionCount: qc is List && qc.isNotEmpty
                    ? int.tryParse(_s((qc.first as Map)['count'])) ?? 0
                    : 0,
                issued: n?.issued ?? 0,
                submitted: n?.submitted ?? 0,
                drafted: n?.drafted ?? 0,
              );
            }(),
      ];
    } catch (e) {
      debugPrint('[forms] list failed: $e');
      return const [];
    }
  }

  /// The class names the audience picker offers.
  ///
  /// Distinct `students.class_name`, NOT the `classes` table — because that
  /// is what `parent_form_publish` matches on. Offering a name from `classes`
  /// that no student record carries would issue a form to nobody, silently.
  static Future<List<String>> classNames() async {
    final c = _c;
    if (c == null) return const [];
    try {
      final rows = await c
          .from('students')
          .select('class_name')
          .eq('status', 'active')
          .eq('promoted', false)
          .not('class_name', 'is', null) as List<dynamic>;
      final names = <String>{};
      for (final r in rows) {
        final n = _s((r as Map)['class_name']).trim();
        if (n.isNotEmpty) names.add(n);
      }
      final out = names.toList()..sort(_naturalCompare);
      return out;
    } catch (e) {
      debugPrint('[forms] class names failed: $e');
      return const [];
    }
  }

  /// Write a new draft and its questions.
  ///
  /// Two statements rather than one, and the order matters: the header first,
  /// because the questions need its id. A header with no questions is a valid
  /// draft — it simply cannot be published, and `parent_form_publish` says so
  /// in a sentence rather than failing a constraint.
  static Future<({String? error, String? id})> createDraft({
    required String title,
    String description = '',
    DateTime? opensOn,
    DateTime? closesOn,
    bool allowEdit = true,
    required List<FormBlock> blocks,
  }) async {
    final c = _c;
    final uid = _uid;
    final school = _schoolId;
    if (c == null || uid == null) return (error: 'You are not signed in.', id: null);
    if (school == null) {
      return (error: 'This login is not attached to a school yet.', id: null);
    }

    try {
      final header = await c
          .from('parent_forms')
          .insert({
            'school_id': school,
            'title': title.trim(),
            'description': description.trim().isEmpty ? null : description.trim(),
            'opens_on': opensOn == null ? null : ymd(opensOn),
            'closes_on': closesOn == null ? null : ymd(closesOn),
            'allow_edit': allowEdit,
            'created_by': uid,
          })
          .select('id')
          .single();

      final id = _s(header['id']);
      final err = await replaceQuestions(id, blocks);
      if (err != null) return (error: err, id: id);
      return (error: null, id: id);
    } catch (e) {
      debugPrint('[forms] create failed: $e');
      return (error: describeWriteError(e), id: null);
    }
  }

  /// Rewrite a DRAFT's question list wholesale.
  ///
  /// Delete-then-insert, which is only safe because this runs on a draft: a
  /// draft has never been visible to a family, so no answer row points at a
  /// question id this is about to drop. The screen never offers it on a
  /// published form, and `parent_forms` policies would let it through — the
  /// restraint is the caller's, exactly as it is in the web builder.
  ///
  /// ── Why the delete is read back ──────────────────────────────────────────
  /// A DELETE the SELECT arm of a policy filters out does not fail. It matches
  /// zero rows, returns 204, and this method then inserted the new list on top
  /// of the old one and returned null — i.e. reported success for a form that
  /// had just DOUBLED, every question asked twice. That is the same lie
  /// [Desk.setStatus] and [FormsDesk.close] carry a comment about, and the
  /// reason both of those ask for their rows back.
  ///
  /// The test is not "did the delete return rows" — a draft whose question
  /// list is empty legitimately deletes nothing. It is "is anything still
  /// there afterwards", which is the invariant the insert below depends on and
  /// is true of both shapes. `school_id` is pinned on the delete for the same
  /// reason every other write here pins it: the id came from a screen, and a
  /// filter the policy would have applied anyway costs nothing.
  static Future<String?> replaceQuestions(String formId, List<FormBlock> blocks) async {
    final c = _c;
    final school = _schoolId;
    if (c == null || school == null) return 'You are not signed in.';
    try {
      await c
          .from('parent_form_questions')
          .delete()
          .eq('form_id', formId)
          .eq('school_id', school);

      final survivors = await c
          .from('parent_form_questions')
          .select('id')
          .eq('form_id', formId)
          .limit(1) as List<dynamic>;
      if (survivors.isNotEmpty) {
        return 'This form\u2019s existing questions could not be removed, so the '
            'new ones were not saved. Your login may not edit this form.';
      }

      if (blocks.isEmpty) return null;

      final rows = <Map<String, dynamic>>[];
      for (final (i, b) in blocks.indexed) {
        rows.add({
          'school_id': school,
          'form_id': formId,
          'position': i + 1,
          'kind': b.kind.slug,
          'label': b.label.trim(),
          'help_text': b.helpText.trim().isEmpty ? null : b.helpText.trim(),
          'is_required': b.kind.answerable && b.required,
          'options': b.kind.hasOptions
              ? [for (final o in b.options) o.trim()].where((o) => o.isNotEmpty).toList()
              : <String>[],
          'settings': b.kind == FormKind.file
              ? <String, dynamic>{'maxFiles': b.maxFiles, 'accept': b.accept}
              : <String, dynamic>{},
        });
      }
      await c.from('parent_form_questions').insert(rows);
      return null;
    } catch (e) {
      debugPrint('[forms] question write failed: $e');
      return describeWriteError(e);
    }
  }

  /// Send it out — or re-issue it to children admitted since.
  ///
  /// `audience` is the shape the RPC reads: `{"kind":"all"}` or
  /// `{"kind":"classes","classes":[…]}`. The RPC raises sentences written for
  /// a human ("Add at least one question before publishing this form."), and
  /// `describeWriteError` passes them through rather than flattening every
  /// refusal into one unhelpful toast.
  ///
  /// Returns how many recipients were newly added, or an error sentence.
  static Future<({String? error, int added})> publish(
    String formId,
    Map<String, dynamic> audience,
  ) async {
    final c = _c;
    if (c == null) return (error: 'You are not signed in.', added: 0);
    try {
      final res = await c.rpc('parent_form_publish', params: {
        'p_form_id': formId,
        'p_audience': audience,
      });
      return (error: null, added: int.tryParse(_s(res)) ?? 0);
    } catch (e) {
      debugPrint('[forms] publish failed: $e');
      return (error: describeWriteError(e), added: 0);
    }
  }

  /// Stop accepting answers. Everything stays readable, to the school and to
  /// the family — a closed form is not a deleted one.
  static Future<String?> close(String formId) async {
    final c = _c;
    if (c == null) return 'You are not signed in.';
    try {
      // `.select()` for the reason given on `Desk.setStatus`: a filtered
      // UPDATE is a silent no-op, and "Closed" over a form still taking
      // answers is the worst of the possible lies.
      final rows = await c
          .from('parent_forms')
          .update({'status': 'closed', 'closed_at': DateTime.now().toUtc().toIso8601String()})
          .eq('id', formId)
          .select('id') as List<dynamic>;
      if (rows.isEmpty) return 'Your login cannot close this form.';
      return null;
    } catch (e) {
      debugPrint('[forms] close failed: $e');
      return describeWriteError(e);
    }
  }

  /// Delete a draft that was never issued.
  static Future<String?> deleteDraft(String formId) async {
    final c = _c;
    if (c == null) return 'You are not signed in.';
    try {
      final rows = await c
          .from('parent_forms')
          .delete()
          .eq('id', formId)
          .eq('status', 'draft')
          .select('id') as List<dynamic>;
      // Either the grant refused it, or somebody published it from a browser
      // while this screen was open. Both deserve saying out loud rather than
      // a list that quietly still has the form on it.
      if (rows.isEmpty) {
        return 'That draft could not be deleted — it may have been published '
            'already.';
      }
      return null;
    } catch (e) {
      debugPrint('[forms] delete failed: $e');
      return describeWriteError(e);
    }
  }
}

/// "LKG" before "I" before "II" before "X" is not what a plain sort gives, and
/// neither is "Class 2" after "Class 10". Numbers inside a name compare as
/// numbers; everything else compares as text.
int _naturalCompare(String a, String b) {
  final re = RegExp(r'(\d+)|(\D+)');
  final ax = re.allMatches(a).map((m) => m.group(0)!).toList();
  final bx = re.allMatches(b).map((m) => m.group(0)!).toList();
  for (var i = 0; i < ax.length && i < bx.length; i++) {
    final an = int.tryParse(ax[i]), bn = int.tryParse(bx[i]);
    final cmp = (an != null && bn != null)
        ? an.compareTo(bn)
        : ax[i].toLowerCase().compareTo(bx[i].toLowerCase());
    if (cmp != 0) return cmp;
  }
  return ax.length.compareTo(bx.length);
}
