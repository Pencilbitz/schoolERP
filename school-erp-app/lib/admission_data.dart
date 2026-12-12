import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart'
    show FileOptions, PostgrestException, StorageException;

import 'alert_ping.dart';
import 'app_state.dart';

/// The admission desk on the phone: the season's records, and every act the
/// web's `features/admission/actions.ts` performs on one of them.
///
/// ── Same tables, same rules ───────────────────────────────────────────────
/// The web's server actions are thin: they write `admission_enquiries` and
/// `admission_enquiry_followups` through the caller's own client and call the
/// `confirm_admission` RPC. RLS is the `admissions` grant, and the pipeline's
/// rules (forward only, where a record may start, what a stage needs, a
/// confirmed record is final) are triggers. So the phone makes the same calls
/// and the database refuses the same things in the same words. The checks
/// repeated here exist only so a refusal reads as a sentence before the
/// round trip.
///
/// The family's acknowledgement and refusal go through `AlertPing`, which is
/// how every other act on this phone reaches `notifyAlert`.

const admStages = ['enquiry', 'application', 'evaluation', 'confirmation'];

const admStageLabels = {
  'enquiry': 'Enquiry',
  'application': 'Application',
  'evaluation': 'Entrance exam',
  'confirmation': 'Confirmation',
};

const admOutcomeLabels = {
  'shortlist': 'Shortlisted',
  'waitlist': 'Waitlisted',
  'confirmed': 'Confirmed',
  'rejected': 'Rejected',
};

/// The outcomes a person may set. `confirmed` only comes from conversion.
const admSelectableOutcomes = ['shortlist', 'waitlist', 'rejected'];

/// `ENQUIRY_SOURCES`, stored spelling.
const admSources = [
  'walk-in',
  'referral',
  'website',
  'phone',
  'advertisement',
  'social-media',
  'other',
];

const admGenders = ['Male', 'Female', 'Other'];

/// `sourceLabel` on the web: `walk-in` → "Walk In".
String admSourceLabel(String? s) {
  if (s == null || s.trim().isEmpty) return 'Not recorded';
  return s
      .replaceAll(RegExp(r'[_-]'), ' ')
      .split(' ')
      .map((w) => w.isEmpty ? w : w[0].toUpperCase() + w.substring(1))
      .join(' ');
}

String admStageLabel(String key) =>
    admStageLabels[key] ??
    (key.isEmpty ? '—' : key[0].toUpperCase() + key.substring(1));

int admStageIndex(String key) => admStages.indexOf(key);

String _s(Object? v) => v == null ? '' : v.toString().trim();
String? _n(Object? v) {
  final s = _s(v);
  return s.isEmpty ? null : s;
}

DateTime? _date(Object? v) => DateTime.tryParse(_s(v))?.toLocal();

/// `yyyy-MM-dd` of a local day.
String admIsoDay(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// One `admission_enquiries` row, as the desk reads it.
@immutable
class AdmRecord {
  const AdmRecord(this.raw);
  final Map<String, dynamic> raw;

  String get id => _s(raw['id']);
  String get name =>
      _s(raw['student_name']).isEmpty ? 'Unnamed' : _s(raw['student_name']);
  String? get enquiryNo => _n(raw['enquiry_no']);
  String? get applicationNo => _n(raw['application_no']);
  String? get admissionNo => _n(raw['admission_no']);
  String? get parentName => _n(raw['parent_name']);
  String? get phone => _n(raw['phone']);
  String? get email => _n(raw['email']);
  String? get className => _n(raw['class_applied']);
  String? get section => _n(raw['section']);
  String? get gender => _n(raw['gender']);
  String? get dob => _n(raw['dob']);
  String? get address => _n(raw['address']);
  String? get previousSchool => _n(raw['previous_school']);
  String? get notes => _n(raw['notes']);
  String? get source => _n(raw['source']);
  String get status =>
      _s(raw['status']).isEmpty ? 'enquiry' : _s(raw['status']);
  String? get outcome => _n(raw['outcome']);
  bool get online => raw['submitted_online'] == true;
  String? get followUpDate => _n(raw['follow_up_date']);
  String? get dateOfAdmission => _n(raw['date_of_admission']);
  String? get studentId => _n(raw['student_id']);
  String? get sessionId => _n(raw['academic_session_id']);
  String? get feeCategoryId => _n(raw['fee_category_id']);
  DateTime? get createdAt => _date(raw['created_at']);
  DateTime? get updatedAt => _date(raw['updated_at']);

  /// Confirmed and on the roll: the database refuses any further change.
  bool get locked => outcome == 'confirmed' || studentId != null;

  /// The number a person quotes: the furthest one the record has been given.
  String? get number => admissionNo ?? applicationNo ?? enquiryNo;
}

/// One `admission_enquiry_followups` row.
@immutable
class AdmFollowup {
  const AdmFollowup({
    required this.id,
    required this.followedOn,
    this.nextDate,
    this.remark,
    this.stage,
  });
  final String id;
  final String followedOn;
  final String? nextDate;
  final String? remark;
  final String? stage;
}

/// What the Confirm admission sheet offers: the sections of the class, the
/// fee categories it may join, and the number the register would issue.
@immutable
class AdmConfirmOptions {
  const AdmConfirmOptions({
    required this.sections,
    required this.feeCategories,
    required this.previewNo,
  });
  final List<String> sections;
  final List<(String, String)> feeCategories;
  final String previewNo;
}

/// The answer from an act: null message means it worked.
@immutable
class AdmResult<T> {
  const AdmResult.ok(this.value) : error = null;
  const AdmResult.fail(this.error) : value = null;
  final T? value;
  final String? error;
  bool get ok => error == null;
}

/// A Postgres refusal in the database's own words where it has some. The
/// triggers raise sentences meant for the clerk ("A section is needed…").
String admError(Object e, String fallback) {
  if (e is PostgrestException) {
    final msg = e.message.trim();
    // A refusal the policies raise ("new row violates row-level security")
    // is not a sentence for a clerk; the grant is.
    if (e.code == '42501' || msg.contains('row-level security')) {
      return 'Your login is not allowed to change admission records.';
    }
    if (msg.isNotEmpty) return msg;
  }
  return fallback;
}

class AdmissionDesk extends ChangeNotifier {
  AdmissionDesk._();
  static final AdmissionDesk I = AdmissionDesk._();

  AppState get _app => AppState.I;

  /// Every record of the year on the chip, newest first.
  List<AdmRecord> season = const [];

  /// The next promised call per record: the newest follow-up's next date,
  /// else the date on the record itself.
  Map<String, String> nextFollowup = const {};

  /// Which stages this school lets a new record start at.
  List<String> entryStages = const ['enquiry'];

  /// Stages the school has switched off; a record moves past them.
  List<String> skippedStages = const [];

  bool loading = false;
  bool loaded = false;
  String? error;

  /// The year the season was read for, so a stale list is never shown as
  /// another year's.
  String? _loadedFor;

  bool get canEdit => _app.can('admissions', 'edit');

  void forget() {
    season = const [];
    nextFollowup = const {};
    loaded = false;
    _loadedFor = null;
    notifyListeners();
  }

  /// Reads the season. Cheap enough to call on every visit: one select of the
  /// columns the list, the filters and the analytics read.
  Future<void> load({bool force = false}) async {
    final c = _app.client;
    if (c == null || _app.session == null) return;
    final sid = _app.activeYearId;
    if (!force && loaded && _loadedFor == sid) return;
    if (_loadedFor != sid) {
      season = const [];
      loaded = false;
    }
    loading = true;
    error = null;
    notifyListeners();
    try {
      var q = c
          .from('admission_enquiries')
          .select(
            'id, academic_session_id, enquiry_no, application_no, admission_no, '
            'student_name, parent_name, phone, email, class_applied, section, '
            'gender, dob, address, previous_school, notes, source, status, '
            'outcome, submitted_online, follow_up_date, date_of_admission, '
            'student_id, fee_category_id, created_at, updated_at',
          );
      if (sid != null && sid.isNotEmpty) q = q.eq('academic_session_id', sid);
      final rows = await q.order('created_at', ascending: false).limit(3000);
      season = [
        for (final r in rows) AdmRecord((r as Map).cast<String, dynamic>()),
      ];

      // Follow-ups for the season, newest first, so the first one seen per
      // record is its latest promise.
      final next = <String, String>{};
      try {
        final ids = [for (final r in season) r.id];
        if (ids.isNotEmpty) {
          final fu = await c
              .from('admission_enquiry_followups')
              .select('enquiry_id, next_followup_date, created_at')
              .inFilter('enquiry_id', ids.take(1000).toList())
              .order('created_at', ascending: false);
          final seen = <String>{};
          for (final f in fu) {
            final m = (f as Map);
            final id = _s(m['enquiry_id']);
            if (!seen.add(id)) continue;
            final d = _s(m['next_followup_date']);
            if (d.isNotEmpty) next[id] = d;
          }
        }
      } catch (e) {
        debugPrint('admission follow-ups load failed: $e');
      }
      for (final r in season) {
        if (!next.containsKey(r.id) && r.followUpDate != null) {
          next[r.id] = r.followUpDate!;
        }
      }
      nextFollowup = next;

      try {
        final s = await c
            .from('admission_settings')
            .select('entry_stages, skipped_stages, direct_entry_enabled')
            .maybeSingle();
        entryStages = _entryStagesFor(s);
        skippedStages = [
          for (final x in (s?['skipped_stages'] as List?) ?? const []) _s(x),
        ];
      } catch (e) {
        debugPrint('admission settings load failed: $e');
      }

      loaded = true;
      _loadedFor = sid;
    } catch (e) {
      debugPrint('admission season load failed: $e');
      error = 'Could not reach the school\'s admission records.';
    }
    loading = false;
    notifyListeners();
  }

  /// `entryStagesFor` on the web.
  static List<String> _entryStagesFor(Map<String, dynamic>? s) {
    if (s == null || s['direct_entry_enabled'] == false) {
      return const ['enquiry'];
    }
    final chosen = [
      for (final x in (s['entry_stages'] as List?) ?? const []) _s(x),
    ];
    final skipped = [
      for (final x in (s['skipped_stages'] as List?) ?? const []) _s(x),
    ];
    final use = chosen.isEmpty ? const ['enquiry'] : chosen;
    final out = [
      for (final st in admStages)
        if (use.contains(st) && !skipped.contains(st)) st,
    ];
    return out.isEmpty ? const ['enquiry'] : out;
  }

  /// The stages a record may move forward to from where it stands.
  List<String> nextStagesFor(AdmRecord r) {
    final at = admStageIndex(r.status);
    return [
      for (final (i, st) in admStages.indexed)
        if (i > at && !skippedStages.contains(st)) st,
    ];
  }

  AdmRecord? byId(String id) {
    for (final r in season) {
      if (r.id == id) return r;
    }
    return null;
  }

  /// One record, fresh from the table.
  Future<AdmRecord?> fetch(String id) async {
    final c = _app.client;
    if (c == null) return byId(id);
    try {
      final row = await c
          .from('admission_enquiries')
          .select('*')
          .eq('id', id)
          .maybeSingle();
      if (row == null) return null;
      final rec = AdmRecord(row);
      _replace(rec);
      return rec;
    } catch (e) {
      debugPrint('admission record load failed: $e');
      return byId(id);
    }
  }

  void _replace(AdmRecord rec) {
    final i = season.indexWhere((r) => r.id == rec.id);
    if (i < 0) return;
    season = [...season]..[i] = AdmRecord({...season[i].raw, ...rec.raw});
    notifyListeners();
  }

  // ───────────────────────────── Acts ─────────────────────────────

  /// The checks `enquiryFormSchema` makes before anything is sent.
  static String? validate(Map<String, dynamic> v) {
    final name = _s(v['student_name']);
    if (name.length < 2) return 'Enter the student\'s name.';
    final phone = _s(v['phone']);
    final email = _s(v['email']);
    if (phone.isEmpty && email.isEmpty) {
      return 'Enter a phone number or an email address. An enquiry with neither cannot be followed up.';
    }
    if (phone.isNotEmpty &&
        !RegExp(
          r'^(\+?91[\s-]?)?[6-9]\d{9}$',
        ).hasMatch(phone.replaceAll(' ', ''))) {
      return 'Enter a 10-digit mobile number.';
    }
    if (email.isNotEmpty &&
        !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email)) {
      return 'Enter a valid email address.';
    }
    final dob = _s(v['dob']);
    if (dob.isNotEmpty && dob.compareTo(admIsoDay(DateTime.now())) > 0) {
      return 'A date of birth cannot be in the future.';
    }
    return null;
  }

  /// `advanceStage`: the decision is taken with the move into Confirmation.
  Future<AdmResult<void>> advance(
    AdmRecord r,
    String status, {
    String? outcome,
  }) async {
    final c = _app.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    if (admStageIndex(status) <= admStageIndex(r.status)) {
      return const AdmResult.fail('The admission pipeline only moves forward.');
    }
    final decision = status == 'confirmation' ? (outcome ?? 'shortlist') : null;
    try {
      await c
          .from('admission_enquiries')
          .update({'status': status, 'outcome': ?decision})
          .eq('id', r.id);
      if (decision == 'rejected') {
        unawaited(AlertPing.fire('admission.declined', {'enquiry_id': r.id}));
      }
      await fetch(r.id);
      return const AdmResult.ok(null);
    } catch (e) {
      debugPrint('advanceStage failed: $e');
      return AdmResult.fail(admError(e, 'The record could not be moved.'));
    }
  }

  /// `setOutcome`.
  Future<AdmResult<void>> setOutcome(AdmRecord r, String outcome) async {
    final c = _app.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    try {
      await c
          .from('admission_enquiries')
          .update({'outcome': outcome})
          .eq('id', r.id);
      if (outcome == 'rejected') {
        unawaited(AlertPing.fire('admission.declined', {'enquiry_id': r.id}));
      }
      await fetch(r.id);
      return const AdmResult.ok(null);
    } catch (e) {
      debugPrint('setOutcome failed: $e');
      return AdmResult.fail(admError(e, 'The decision could not be saved.'));
    }
  }

  Future<List<AdmFollowup>> followups(String enquiryId) async {
    final c = _app.client;
    if (c == null) return const [];
    try {
      final rows = await c
          .from('admission_enquiry_followups')
          .select(
            'id, stage, followed_on, next_followup_date, remark, created_at',
          )
          .eq('enquiry_id', enquiryId)
          .order('followed_on', ascending: false)
          .order('created_at', ascending: false);
      return [
        for (final r in rows)
          AdmFollowup(
            id: _s(r['id']),
            followedOn: _s(r['followed_on']),
            nextDate: _n(r['next_followup_date']),
            remark: _n(r['remark']),
            stage: _n(r['stage']),
          ),
      ];
    } catch (e) {
      debugPrint('follow-ups load failed: $e');
      return const [];
    }
  }

  /// `addFollowup`.
  Future<AdmResult<void>> addFollowup(
    AdmRecord r, {
    required String remark,
    required String followedOn,
    String? nextDate,
  }) async {
    final c = _app.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    if (remark.trim().isEmpty) return const AdmResult.fail('Add a short note.');
    final school = _app.liveSchoolId;
    if (school == null) {
      return const AdmResult.fail('The school is still loading. Try again.');
    }
    try {
      await c.from('admission_enquiry_followups').insert({
        'school_id': school,
        'enquiry_id': r.id,
        'stage': r.status,
        'followed_on': followedOn,
        'next_followup_date': (nextDate ?? '').isEmpty ? null : nextDate,
        'remark': remark.trim(),
        'created_by': _app.client?.auth.currentUser?.id,
      });
      final next = {...nextFollowup};
      if ((nextDate ?? '').isNotEmpty) {
        next[r.id] = nextDate!;
      } else {
        next.remove(r.id);
      }
      nextFollowup = next;
      notifyListeners();
      return const AdmResult.ok(null);
    } catch (e) {
      debugPrint('addFollowup failed: $e');
      return AdmResult.fail(admError(e, 'The follow-up could not be saved.'));
    }
  }

  /// What the confirm sheet needs for [className].
  Future<AdmConfirmOptions> confirmOptions(
    AdmRecord r,
    String? className,
  ) async {
    final c = _app.client;
    final sid = r.sessionId ?? _app.activeYearId;
    if (c == null) {
      return const AdmConfirmOptions(
        sections: [],
        feeCategories: [],
        previewNo: '',
      );
    }
    String? classId;
    final sections = <String>[];
    if ((className ?? '').isNotEmpty) {
      try {
        var q = c.from('classes').select('id').ilike('name', className!.trim());
        if (sid != null) q = q.eq('academic_session_id', sid);
        final k = await q.limit(1).maybeSingle();
        classId = k == null ? null : _s(k['id']);
        if (classId != null) {
          final secs = await c
              .from('sections')
              .select('name')
              .eq('class_id', classId)
              .order('sort_order')
              .order('name');
          for (final s in secs) {
            final n = _s(s['name']);
            if (n.isNotEmpty) sections.add(n);
          }
        }
      } catch (e) {
        debugPrint('confirm class lookup failed: $e');
      }
    }

    final cats = <(String, String)>[];
    try {
      var q = c
          .from('student_fee_categories')
          .select('id, name')
          .isFilter('archived_at', null);
      q = sid != null
          ? q.eq('academic_session_id', sid)
          : q.isFilter('academic_session_id', null);
      final rows = await q.order('name');
      var allowed = <String>{};
      if (sid != null && classId != null) {
        final links = await c
            .from('fee_category_classes')
            .select('category_id')
            .eq('class_id', classId)
            .eq('academic_session_id', sid);
        allowed = {for (final l in links) _s(l['category_id'])};
      }
      for (final row in rows) {
        final id = _s(row['id']);
        if (allowed.isEmpty || allowed.contains(id)) {
          cats.add((id, _s(row['name'])));
        }
      }
    } catch (e) {
      debugPrint('confirm fee categories failed: $e');
    }

    var preview = '';
    try {
      final school = _app.liveSchoolId;
      if (school != null) {
        final res = await c.rpc(
          'preview_series_no',
          params: {
            'p_school_id': school,
            'p_doc_type': 'admission',
            'p_template': null,
            'p_class': (className ?? '').isEmpty ? null : className,
            'p_fee_type': null,
            'p_fee_category': null,
            'p_template_id': null,
            'p_class_id': classId,
            'p_session_id': sid,
          },
        );
        preview = _s(res);
      }
    } catch (e) {
      debugPrint('admission number preview failed: $e');
    }

    return AdmConfirmOptions(
      sections: sections,
      feeCategories: cats,
      previewNo: preview,
    );
  }

  /// `confirmAdmission`: one transaction in `confirm_admission` creates the
  /// student, links the record and finalises the outcome. Answers the
  /// admission number the child actually got.
  Future<AdmResult<String>> confirm(
    AdmRecord r, {
    required bool autoNumber,
    String? admissionNo,
    String? section,
    String? dateOfAdmission,
    String? feeCategoryId,
    String? className,
  }) async {
    final c = _app.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    if (!autoNumber && (admissionNo ?? '').trim().isEmpty) {
      return const AdmResult.fail(
        'Enter the admission number, or let the register issue one.',
      );
    }
    try {
      final res = await c.rpc(
        'confirm_admission',
        params: {
          'p_enquiry_id': r.id,
          'p_admission_no': autoNumber ? '' : admissionNo!.trim(),
          'p_section': (section ?? '').isEmpty ? null : section,
          'p_session_id': r.sessionId ?? _app.activeYearId,
          'p_date_of_admission': (dateOfAdmission ?? '').isEmpty
              ? null
              : dateOfAdmission,
          'p_fee_category_id': (feeCategoryId ?? '').isEmpty
              ? null
              : feeCategoryId,
          'p_class_applied': (className ?? '').isEmpty ? null : className,
        },
      );
      final studentId = _s(res);
      var no = admissionNo ?? '';
      try {
        final s = await c
            .from('students')
            .select('admission_no')
            .eq('id', studentId)
            .maybeSingle();
        no = _s(s?['admission_no']).isEmpty ? no : _s(s?['admission_no']);
      } catch (_) {}
      await fetch(r.id);
      unawaited(_app.loadAdmissionDashboard());
      return AdmResult.ok(no);
    } catch (e) {
      debugPrint('confirmAdmission failed: $e');
      return AdmResult.fail(
        admError(e, 'This admission could not be confirmed.'),
      );
    }
  }
}

// ═════════════════════════════ Filters ═════════════════════════════

/// The pipeline filters the web's `pipeline-filters.tsx` builds, less the ones
/// that need the fee, document and evaluation tables.
@immutable
class AdmFilter {
  const AdmFilter({
    this.stage,
    this.classes = const [],
    this.sources = const [],
    this.outcome,
    this.channel,
    this.gender,
    this.followUp,
    this.from,
    this.to,
    this.query = '',
  });

  /// A stage key, or null for every stage.
  final String? stage;
  final List<String> classes;
  final List<String> sources;

  /// An outcome key, `none` for undecided, or null.
  final String? outcome;

  /// `online` / `counter` / null.
  final String? channel;
  final String? gender;

  /// `overdue` / `today` / `week` / `none` / null.
  final String? followUp;

  /// Created between, inclusive, `yyyy-MM-dd`.
  final String? from, to;
  final String query;

  static const none = AdmFilter();

  int get count =>
      (classes.isEmpty ? 0 : 1) +
      (sources.isEmpty ? 0 : 1) +
      (outcome == null ? 0 : 1) +
      (channel == null ? 0 : 1) +
      (gender == null ? 0 : 1) +
      (followUp == null ? 0 : 1) +
      (from == null && to == null ? 0 : 1);

  AdmFilter copy({
    Object? stage = _keep,
    List<String>? classes,
    List<String>? sources,
    Object? outcome = _keep,
    Object? channel = _keep,
    Object? gender = _keep,
    Object? followUp = _keep,
    Object? from = _keep,
    Object? to = _keep,
    String? query,
  }) => AdmFilter(
    stage: stage == _keep ? this.stage : stage as String?,
    classes: classes ?? this.classes,
    sources: sources ?? this.sources,
    outcome: outcome == _keep ? this.outcome : outcome as String?,
    channel: channel == _keep ? this.channel : channel as String?,
    gender: gender == _keep ? this.gender : gender as String?,
    followUp: followUp == _keep ? this.followUp : followUp as String?,
    from: from == _keep ? this.from : from as String?,
    to: to == _keep ? this.to : to as String?,
    query: query ?? this.query,
  );

  /// Everything but the stage and the search: what the stage tabs count over.
  AdmFilter get withoutStage => copy(stage: null);

  /// Within a question the values are ORed; between questions they narrow.
  bool matches(AdmRecord r, Map<String, String> nextFollowup, String today) {
    if (stage != null && r.status != stage) return false;
    if (classes.isNotEmpty && !classes.contains(r.className ?? '')) {
      return false;
    }
    if (sources.isNotEmpty && !sources.contains(r.source ?? '')) return false;
    if (outcome != null && (r.outcome ?? 'none') != outcome) return false;
    if (channel == 'online' && !r.online) return false;
    if (channel == 'counter' && r.online) return false;
    if (gender != null &&
        (r.gender ?? '').toLowerCase() != gender!.toLowerCase()) {
      return false;
    }
    if (followUp != null) {
      final d = nextFollowup[r.id];
      final open = !r.locked && r.outcome != 'rejected';
      switch (followUp) {
        case 'none':
          if (d != null && open) return false;
        case 'overdue':
          if (d == null || !open || d.compareTo(today) >= 0) return false;
        case 'today':
          if (d == null || !open || d != today) return false;
        case 'week':
          final end = admIsoDay(
            DateTime.parse(today).add(const Duration(days: 7)),
          );
          if (d == null ||
              !open ||
              d.compareTo(today) < 0 ||
              d.compareTo(end) > 0) {
            return false;
          }
      }
    }
    final created = r.createdAt == null ? null : admIsoDay(r.createdAt!);
    if (from != null && (created == null || created.compareTo(from!) < 0)) {
      return false;
    }
    if (to != null && (created == null || created.compareTo(to!) > 0)) {
      return false;
    }
    final q = query.trim().toLowerCase();
    if (q.isNotEmpty) {
      final hay = [
        r.name,
        r.parentName,
        r.phone,
        r.email,
        r.enquiryNo,
        r.applicationNo,
        r.admissionNo,
      ].whereType<String>().join(' ').toLowerCase();
      if (!hay.contains(q)) return false;
    }
    return true;
  }
}

const _keep = Object();

// ═════════════════════════════ Analytics ═════════════════════════════

/// One source's or class's conversion.
@immutable
class AdmConversion {
  const AdmConversion(this.name, this.total, this.converted);
  final String name;
  final int total, converted;
  int get rate => total == 0 ? 0 : (converted * 100 / total).round();
}

/// How long the open records have stood in a stage.
@immutable
class AdmStageAge {
  const AdmStageAge(this.stage, this.open, this.medianDays, this.stale);
  final String stage;
  final int open;
  final int? medianDays;
  final int stale;
}

/// The web dashboard's derived panels (`dashboard-analytics.ts`), computed
/// over whatever records the filters leave.
@immutable
class AdmAnalytics {
  const AdmAnalytics({
    required this.total,
    required this.converted,
    required this.online,
    required this.byStage,
    required this.byOutcome,
    required this.sources,
    required this.classes,
    required this.gender,
    required this.stageAges,
    required this.stalled,
    required this.dueToday,
    required this.dueWeek,
    required this.overdue,
    required this.weekly,
    required this.decisionMedian,
  });

  final int total, converted, online;
  final Map<String, int> byStage, byOutcome;
  final List<AdmConversion> sources, classes;
  final List<(String, int)> gender;
  final List<AdmStageAge> stageAges;
  final List<(AdmRecord, int)> stalled;
  final int dueToday, dueWeek, overdue;
  final List<(String, int)> weekly;
  final int? decisionMedian;

  int get undecided => total - byOutcome.values.fold(0, (a, b) => a + b);
  int get rate => total == 0 ? 0 : (converted * 100 / total).round();

  /// Records with no move for this many days are called stalled, as the web's
  /// `STALE_AFTER_DAYS` does.
  static const staleDays = 14;

  static int? _median(List<int> xs) {
    if (xs.isEmpty) return null;
    final s = [...xs]..sort();
    return s[s.length ~/ 2];
  }

  factory AdmAnalytics.of(
    List<AdmRecord> rows,
    Map<String, String> next,
    DateTime now,
  ) {
    final today = admIsoDay(now);
    final weekEnd = admIsoDay(now.add(const Duration(days: 7)));
    final byStage = <String, int>{};
    final byOutcome = <String, int>{};
    final src = <String, List<int>>{};
    final cls = <String, List<int>>{};
    final gen = <String, int>{};
    final ages = <String, List<int>>{};
    final decisions = <int>[];
    final stalled = <(AdmRecord, int)>[];
    var converted = 0, online = 0, dueToday = 0, dueWeek = 0, overdue = 0;

    for (final r in rows) {
      byStage[r.status] = (byStage[r.status] ?? 0) + 1;
      if (r.outcome != null) {
        byOutcome[r.outcome!] = (byOutcome[r.outcome!] ?? 0) + 1;
      }
      final won = r.outcome == 'confirmed' || r.studentId != null;
      if (won) converted++;
      if (r.online) online++;
      final s = src.putIfAbsent(admSourceLabel(r.source), () => [0, 0]);
      s[0]++;
      if (won) s[1]++;
      final k = cls.putIfAbsent(r.className ?? 'No class named', () => [0, 0]);
      k[0]++;
      if (won) k[1]++;
      final g = (r.gender ?? '').isEmpty ? 'Not recorded' : r.gender!;
      gen[g] = (gen[g] ?? 0) + 1;

      final open = !r.locked && r.outcome != 'rejected';
      final touched = r.updatedAt ?? r.createdAt;
      if (open && touched != null) {
        final days = now.difference(touched).inDays;
        (ages[r.status] ??= []).add(days);
        if (days >= staleDays) stalled.add((r, days));
      }
      if (won && r.createdAt != null) {
        final end = r.dateOfAdmission != null
            ? DateTime.tryParse(r.dateOfAdmission!)
            : r.updatedAt;
        if (end != null) {
          decisions.add(end.difference(r.createdAt!).inDays.clamp(0, 9999));
        }
      }
      final d = next[r.id];
      if (open && d != null) {
        if (d.compareTo(today) < 0) {
          overdue++;
        } else if (d == today) {
          dueToday++;
          dueWeek++;
        } else if (d.compareTo(weekEnd) <= 0) {
          dueWeek++;
        }
      }
    }

    List<AdmConversion> conv(Map<String, List<int>> m) => [
      for (final e in m.entries) AdmConversion(e.key, e.value[0], e.value[1]),
    ]..sort((a, b) => b.total.compareTo(a.total));

    // Twelve weeks, oldest first, ending with this one.
    final monday = DateTime(
      now.year,
      now.month,
      now.day,
    ).subtract(Duration(days: now.weekday - 1));
    final weekly = <(String, int)>[];
    for (var w = 11; w >= 0; w--) {
      final start = monday.subtract(Duration(days: 7 * w));
      final end = start.add(const Duration(days: 7));
      final n = rows.where((r) {
        final t = r.createdAt;
        return t != null && !t.isBefore(start) && t.isBefore(end);
      }).length;
      const months = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      weekly.add(('${start.day} ${months[start.month - 1]}', n));
    }

    stalled.sort((a, b) => b.$2.compareTo(a.$2));

    return AdmAnalytics(
      total: rows.length,
      converted: converted,
      online: online,
      byStage: byStage,
      byOutcome: byOutcome,
      sources: conv(src),
      classes: conv(cls),
      gender: (gen.entries.map((e) => (e.key, e.value)).toList()
        ..sort((a, b) => b.$2.compareTo(a.$2))),
      stageAges: [
        for (final st in admStages)
          AdmStageAge(
            st,
            ages[st]?.length ?? 0,
            _median(ages[st] ?? const []),
            (ages[st] ?? const []).where((d) => d >= staleDays).length,
          ),
      ],
      stalled: stalled.take(8).toList(),
      dueToday: dueToday,
      dueWeek: dueWeek,
      overdue: overdue,
      weekly: weekly,
      decisionMedian: _median(decisions),
    );
  }
}

// ═══════════════════════════ Documents & application fees ═══════════════════════════

/// One line of the admission checklist (`admission_documents`) that applies
/// to this record's class, with what the family has handed over against it.
@immutable
class AdmDocument {
  const AdmDocument({
    required this.documentId,
    required this.name,
    required this.required,
    required this.status,
    this.filePath,
    this.extra = false,
  });

  /// Null for a line recorded against the record that is no longer on the
  /// school's checklist.
  final String? documentId;
  final String name;
  final bool required;

  /// `pending` / `soft_copy` / `collected`.
  final String status;

  /// A storage PATH in the private `admission-docs` bucket (0394).
  final String? filePath;

  /// Recorded on the record but not (or no longer) on the checklist.
  final bool extra;
}

const admDocumentStatusLabels = {
  'pending': 'Pending',
  'soft_copy': 'Soft copy',
  'collected': 'Collected',
};

/// A named application fee (0233) this record owes, and what is paid on it.
@immutable
class AdmFee {
  const AdmFee({
    required this.id,
    required this.name,
    required this.amount,
    required this.paid,
    required this.collectAt,
    required this.hasDesign,
  });
  final String id, name;
  final double amount, paid;

  /// The stage the fee is collected from, or null for any stage.
  final String? collectAt;

  /// Whether the school has a receipt design to print it on (0245). Money is
  /// not taken without one, as on the web.
  final bool hasDesign;

  double get outstanding => math.max(0, amount - paid);
}

@immutable
class AdmReceipt {
  const AdmReceipt({
    required this.id,
    required this.receiptNo,
    required this.feeFor,
    required this.amount,
    required this.mode,
    required this.createdAt,
    this.reference,
    this.cancelled = false,
  });
  final String id;
  final String? receiptNo;
  final String feeFor;
  final double amount;
  final String mode;
  final DateTime? createdAt;
  final String? reference;
  final bool cancelled;
}

/// The money side of one record.
@immutable
class AdmMoney {
  const AdmMoney({required this.fees, required this.receipts, this.classId, this.problem});
  final List<AdmFee> fees;
  final List<AdmReceipt> receipts;
  final String? classId;

  /// Why nothing can be charged at all (no year, no class), when that is so.
  final String? problem;

  double get due => fees.fold(0, (a, f) => a + f.amount);
  double get paid => fees.fold(0, (a, f) => a + math.min(f.paid, f.amount));
}

/// `PAYMENT_MODES` for application fees.
const admPaymentModes = ['cash', 'online', 'cheque', 'card'];

double _num(Object? v) => v is num ? v.toDouble() : double.tryParse('${v ?? ''}') ?? 0;

/// `stageCollectsDocuments`: papers are asked for from Application onward.
bool admStageCollectsDocuments(String stage) => admStageIndex(stage) >= admStageIndex('application');

extension AdmissionDeskPapersAndMoney on AdmissionDesk {
  bool get canCollectFees => AppState.I.can('admission_fees', 'edit');
  bool get canSeeFees => AppState.I.can('admission_fees');

  /// The checklist for [r]'s class, merged with what is recorded against it.
  Future<List<AdmDocument>> documents(AdmRecord r) async {
    final c = AppState.I.client;
    if (c == null) return const [];
    try {
      final results = await Future.wait([
        c.from('admission_documents').select('id, name, is_required, class_names').order('sort_order').order('name'),
        c.from('admission_enquiry_documents').select('document_id, name, status, file_url').eq('enquiry_id', r.id),
      ]);
      final held = <String, Map>{};
      for (final h in results[1]) {
        held[_s((h as Map)['name']).toLowerCase()] = h;
      }
      final out = <AdmDocument>[];
      final used = <String>{};
      for (final d in results[0]) {
        final m = d as Map;
        final classes = [for (final x in (m['class_names'] as List?) ?? const []) _s(x)];
        if (classes.isNotEmpty && (r.className == null || !classes.contains(r.className))) continue;
        final key = _s(m['name']).toLowerCase();
        final h = held[key];
        used.add(key);
        out.add(AdmDocument(
          documentId: _s(m['id']),
          name: _s(m['name']),
          required: m['is_required'] == true,
          status: h == null ? 'pending' : (_n(h['status']) ?? 'pending'),
          filePath: h == null ? null : _n(h['file_url']),
        ));
      }
      for (final e in held.entries) {
        if (used.contains(e.key)) continue;
        out.add(AdmDocument(
          documentId: _n(e.value['document_id']),
          name: _s(e.value['name']),
          required: false,
          status: _n(e.value['status']) ?? 'pending',
          filePath: _n(e.value['file_url']),
          extra: true,
        ));
      }
      return out;
    } catch (e) {
      debugPrint('admission documents load failed: $e');
      return const [];
    }
  }

  /// `setEnquiryDocument`: one line's status, and its file when one is sent.
  Future<AdmResult<void>> setDocument(AdmRecord r, AdmDocument d, String status, {String? filePath}) async {
    final c = AppState.I.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    if (r.locked) return const AdmResult.fail('This admission is confirmed and can no longer be edited.');
    final school = AppState.I.liveSchoolId;
    if (school == null) return const AdmResult.fail('The school is still loading. Try again.');
    try {
      await c.from('admission_enquiry_documents').upsert({
        'school_id': school,
        'enquiry_id': r.id,
        'document_id': d.documentId,
        'name': d.name,
        'status': status,
        'file_url': filePath ?? d.filePath,
      }, onConflict: 'enquiry_id,name');
      return const AdmResult.ok(null);
    } catch (e) {
      debugPrint('setEnquiryDocument failed: $e');
      return AdmResult.fail(admError(e, 'The document could not be saved.'));
    }
  }

  /// Uploads a scan to `admission-docs/<school>/<record>/…`, the web's path,
  /// and marks the line a soft copy.
  Future<AdmResult<void>> uploadDocument(AdmRecord r, AdmDocument d,
      {required List<int> bytes, required String fileName, String? contentType}) async {
    final c = AppState.I.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    if (bytes.length > 10 * 1024 * 1024) return const AdmResult.fail('Files must be under 10 MB.');
    final school = AppState.I.liveSchoolId;
    if (school == null) return const AdmResult.fail('The school is still loading. Try again.');
    final dot = fileName.lastIndexOf('.');
    final ext = dot > 0 ? fileName.substring(dot + 1).toLowerCase() : 'pdf';
    final safe = d.name.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]+'), '-');
    final path = '$school/${r.id}/$safe-${DateTime.now().millisecondsSinceEpoch}.$ext';
    try {
      await c.storage.from('admission-docs').uploadBinary(
            path,
            Uint8List.fromList(bytes),
            fileOptions: FileOptions(contentType: contentType),
          );
    } catch (e) {
      debugPrint('admission document upload failed: $e');
      return AdmResult.fail('The file could not be uploaded. ${e is StorageException ? e.message : ''}'.trim());
    }
    return setDocument(r, d, 'soft_copy', filePath: path);
  }

  /// A short-lived link to a stored scan.
  Future<String?> documentLink(String path) async {
    final c = AppState.I.client;
    if (c == null) return null;
    if (path.startsWith('http')) return path;
    try {
      return await c.storage.from('admission-docs').createSignedUrl(path, 300);
    } catch (e) {
      debugPrint('admission document link failed: $e');
      return null;
    }
  }

  /// The fees that apply to [r], what is paid on each, and its receipts —
  /// `getEnquiryWorkspace`'s money half.
  Future<AdmMoney> money(AdmRecord r) async {
    final c = AppState.I.client;
    if (c == null) return const AdmMoney(fees: [], receipts: []);
    final receipts = <AdmReceipt>[];
    try {
      final rows = await c
          .from('fee_receipts')
          .select('id, receipt_no, fee_for, amount, payment_mode, reference_no, created_at, deleted_at')
          .eq('enquiry_id', r.id)
          .order('created_at', ascending: false);
      for (final x in rows) {
        receipts.add(AdmReceipt(
          id: _s(x['id']),
          receiptNo: _n(x['receipt_no']),
          feeFor: _s(x['fee_for']),
          amount: _num(x['amount']),
          mode: _s(x['payment_mode']),
          reference: _n(x['reference_no']),
          createdAt: _date(x['created_at']),
          cancelled: x['deleted_at'] != null,
        ));
      }
    } catch (e) {
      debugPrint('admission receipts load failed: $e');
    }

    final sid = r.sessionId;
    if (sid == null) {
      return AdmMoney(
          fees: const [],
          receipts: receipts,
          problem: 'This record is not attached to an academic year, so no fee applies to it.');
    }
    try {
      String? classId;
      if (r.className != null) {
        final k = await c
            .from('classes')
            .select('id')
            .eq('academic_session_id', sid)
            .eq('name', r.className!)
            .maybeSingle();
        classId = k == null ? null : _s(k['id']);
      }
      final fees = await c
          .from('application_fees')
          .select('id, name, amount, collect_at_stage')
          .eq('academic_session_id', sid)
          .order('name');
      final ids = [for (final f in fees) _s(f['id'])];
      final byFee = <String, List<String>>{};
      if (ids.isNotEmpty) {
        final maps = await c
            .from('application_fee_classes')
            .select('application_fee_id, class_id')
            .inFilter('application_fee_id', ids);
        for (final m in maps) {
          (byFee[_s(m['application_fee_id'])] ??= []).add(_s(m['class_id']));
        }
      }
      final paidBy = <String, double>{};
      if (ids.isNotEmpty) {
        final settled = await c
            .from('fee_receipts')
            .select('application_fee_id, amount')
            .eq('enquiry_id', r.id)
            .isFilter('deleted_at', null)
            .not('application_fee_id', 'is', null);
        for (final s in settled) {
          final id = _s(s['application_fee_id']);
          paidBy[id] = (paidBy[id] ?? 0) + _num(s['amount']);
        }
      }
      final out = <AdmFee>[];
      for (final f in fees) {
        final id = _s(f['id']);
        final mapped = byFee[id] ?? const [];
        if (mapped.isNotEmpty && (classId == null || !mapped.contains(classId))) continue;
        var design = false;
        try {
          final t = await c.rpc('admission_receipt_template_for', params: {
            'p_school_id': AppState.I.liveSchoolId,
            'p_class_id': classId,
            'p_application_fee': id,
          });
          design = t != null && _s(t).isNotEmpty;
        } catch (e) {
          debugPrint('receipt design lookup failed: $e');
        }
        out.add(AdmFee(
          id: id,
          name: _s(f['name']),
          amount: _num(f['amount']),
          paid: paidBy[id] ?? 0,
          collectAt: _n(f['collect_at_stage']),
          hasDesign: design,
        ));
      }
      return AdmMoney(
        fees: out,
        receipts: receipts,
        classId: classId,
        problem: r.className == null
            ? 'Record the class applied for first — it decides which fees apply.'
            : (classId == null ? '“${r.className}” is not a class in this year, so its fees cannot be worked out.' : null),
      );
    } catch (e) {
      debugPrint('application fees load failed: $e');
      return AdmMoney(fees: const [], receipts: receipts, problem: 'Could not read the application fees.');
    }
  }

  /// `collectApplicationFee`, with every refusal the web makes, in its words.
  /// Answers the new receipt's id.
  Future<AdmResult<String>> collectFee(
    AdmRecord r,
    AdmFee fee, {
    required double amount,
    required String mode,
    String? reference,
    String? remark,
    required String? classId,
  }) async {
    final c = AppState.I.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    if (r.locked) {
      return const AdmResult.fail('This admission is already confirmed. Collect anything still owed '
          'through Fees, against the student\'s own account.');
    }
    if (r.sessionId == null) {
      return const AdmResult.fail('This enquiry is not attached to an academic session, so no fee applies to it.');
    }
    if (classId == null) {
      return AdmResult.fail('“${r.className ?? ''}” is not a class in this session. Correct the class applied for first.');
    }
    if (fee.collectAt != null && admStageIndex(r.status) < admStageIndex(fee.collectAt!)) {
      return AdmResult.fail('“${fee.name}” is collected at the ${admStageLabel(fee.collectAt!)} step, and this '
          'record is still at ${admStageLabel(r.status)}.');
    }
    if (!fee.hasDesign) {
      return AdmResult.fail('No admission fee receipt has been designed for ${r.className} and “${fee.name}”. '
          'Design one under Settings → Admission fee receipts on the web before collecting.');
    }
    if (amount <= 0) return const AdmResult.fail('Enter an amount greater than zero.');
    if ((amount * 100).round() > (fee.outstanding * 100).round()) {
      return AdmResult.fail('That is more than is outstanding on “${fee.name}”. '
          '₹${fee.outstanding.toStringAsFixed(fee.outstanding % 1 == 0 ? 0 : 2)} is still due.');
    }
    final school = AppState.I.liveSchoolId;
    if (school == null) return const AdmResult.fail('The school is still loading. Try again.');
    try {
      // The fee's bank account, as the web takes it (0312).
      final f = await c.from('application_fees').select('bank_account_id').eq('id', fee.id).maybeSingle();
      final row = await c
          .from('fee_receipts')
          .insert({
            'school_id': school,
            'enquiry_id': r.id,
            'academic_session_id': r.sessionId,
            'class_id': classId,
            'application_fee_id': fee.id,
            'fee_for': fee.name,
            'bank_account_id': f?['bank_account_id'],
            'amount': amount,
            'payment_mode': mode,
            'reference_no': (reference ?? '').trim().isEmpty ? null : reference!.trim(),
            'remark': (remark ?? '').trim().isEmpty ? null : remark!.trim(),
            'created_by': c.auth.currentUser?.id,
          })
          .select('id, receipt_no')
          .single();
      return AdmResult.ok(_s(row['id']));
    } catch (e) {
      debugPrint('collectApplicationFee failed: $e');
      return AdmResult.fail(admError(e, 'The payment could not be recorded.'));
    }
  }

  /// `cancelReceipt`: soft-deleted, so who took it and who cancelled it both
  /// survive.
  Future<AdmResult<void>> cancelReceipt(AdmReceipt receipt) async {
    final c = AppState.I.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    try {
      await c
          .from('fee_receipts')
          .update({
            'deleted_at': DateTime.now().toUtc().toIso8601String(),
            'deleted_by': c.auth.currentUser?.id,
          })
          .eq('id', receipt.id)
          .isFilter('deleted_at', null);
      return const AdmResult.ok(null);
    } catch (e) {
      debugPrint('cancelReceipt failed: $e');
      return AdmResult.fail(admError(e, 'The receipt could not be cancelled.'));
    }
  }
}

// ═══════════════════════════ Entrance exam ═══════════════════════════

/// One paper the class sits (`admission_exam_subjects`).
@immutable
class AdmPaper {
  const AdmPaper({required this.id, required this.name, required this.max, required this.pass, this.duration});
  final String id, name;
  final double max, pass;
  final String? duration;
}

/// `not_started` / `in_progress` / `pass` / `fail`, the database's four
/// answers (0232).
const admVerdictLabels = {
  'not_started': 'No marks entered',
  'in_progress': 'Marking in progress',
  'pass': 'Passed',
  'fail': 'Did not pass',
};

/// The result of a marks sheet, worked out exactly as the web's evaluation
/// tab does: absent counts as entered and scores nothing; a half-filled sheet
/// is in progress, never a fail.
@immutable
class AdmExamResult {
  const AdmExamResult(this.obtained, this.total, this.entered, this.failedPapers, this.verdict);
  final double obtained, total;
  final int entered, failedPapers;
  final String verdict;
  double get percent => total > 0 ? obtained * 100 / total : 0;

  static AdmExamResult of(
    List<AdmPaper> papers,
    Map<String, double?> marks,
    Set<String> absent, {
    required bool requireEach,
    double? passPercent,
  }) {
    double obtained = 0, total = 0;
    var entered = 0, failed = 0;
    for (final p in papers) {
      total += p.max;
      if (absent.contains(p.id)) {
        entered++;
        failed++;
        continue;
      }
      final v = marks[p.id];
      if (v == null) continue;
      obtained += v;
      entered++;
      if (v < p.pass) failed++;
    }
    final pct = total > 0 ? obtained * 100 / total : 0;
    final verdict = entered == 0
        ? 'not_started'
        : entered < papers.length
            ? 'in_progress'
            : (requireEach && failed > 0) || (passPercent != null && pct < passPercent)
                ? 'fail'
                : 'pass';
    return AdmExamResult(obtained, total, entered, failed, verdict);
  }
}

/// A record's entrance exam: the papers, the class's rule, and the marks.
@immutable
class AdmExam {
  const AdmExam({
    required this.papers,
    required this.marks,
    required this.absent,
    required this.requireEach,
    this.passPercent,
    this.remark,
  });
  final List<AdmPaper> papers;
  final Map<String, double?> marks;
  final Set<String> absent;
  final bool requireEach;
  final double? passPercent;
  final String? remark;

  AdmExamResult get result =>
      AdmExamResult.of(papers, marks, absent, requireEach: requireEach, passPercent: passPercent);
}

extension AdmissionDeskExam on AdmissionDesk {
  Future<AdmExam?> exam(AdmRecord r) async {
    final c = AppState.I.client;
    if (c == null) return null;
    final klass = r.className;
    if (klass == null) {
      return const AdmExam(papers: [], marks: {}, absent: {}, requireEach: true);
    }
    try {
      final results = await Future.wait([
        c
            .from('admission_exam_subjects')
            .select('id, subject_name, max_marks, pass_marks, duration')
            .eq('class_name', klass)
            .order('sort_order'),
        c.from('admission_exam_marks').select('subject_id, marks_obtained, is_absent').eq('enquiry_id', r.id),
      ]);
      final rule = await c
          .from('admission_exam_rules')
          .select('pass_percent, require_each_subject')
          .eq('class_name', klass)
          .maybeSingle();
      final marks = <String, double?>{};
      final absent = <String>{};
      for (final m in results[1]) {
        final id = _s(m['subject_id']);
        if (m['is_absent'] == true) {
          absent.add(id);
        } else if (m['marks_obtained'] != null) {
          marks[id] = _num(m['marks_obtained']);
        }
      }
      final details = r.raw['details'];
      final eval = details is Map ? details['evaluation'] : null;
      return AdmExam(
        papers: [
          for (final p in results[0])
            AdmPaper(
              id: _s(p['id']),
              name: _s(p['subject_name']),
              max: _num(p['max_marks']),
              pass: _num(p['pass_marks']),
              duration: _n(p['duration']),
            ),
        ],
        marks: marks,
        absent: absent,
        requireEach: rule?['require_each_subject'] != false,
        passPercent: rule?['pass_percent'] == null ? null : _num(rule!['pass_percent']),
        remark: eval is Map ? _n(eval['remark']) : null,
      );
    } catch (e) {
      debugPrint('entrance exam load failed: $e');
      return null;
    }
  }

  /// `saveEvaluation`: upsert what was entered, clear what was blanked, keep
  /// the remark in `details.evaluation`.
  Future<AdmResult<void>> saveExam(
    AdmRecord r,
    List<AdmPaper> papers,
    Map<String, double?> marks,
    Set<String> absent,
    String? remark,
  ) async {
    final c = AppState.I.client;
    if (c == null) return const AdmResult.fail('You are offline.');
    if (r.locked) return const AdmResult.fail('This admission is confirmed and can no longer be edited.');
    final school = AppState.I.liveSchoolId;
    if (school == null) return const AdmResult.fail('The school is still loading. Try again.');
    final uid = c.auth.currentUser?.id;
    final rows = <Map<String, dynamic>>[];
    for (final p in papers) {
      final isAbsent = absent.contains(p.id);
      final v = marks[p.id];
      if (!isAbsent && v == null) continue;
      if (!isAbsent && (v! < 0 || v > p.max)) {
        return AdmResult.fail('${p.name} is out of ${_fmt(p.max)}, so ${_fmt(v)} cannot be right.');
      }
      rows.add({
        'school_id': school,
        'enquiry_id': r.id,
        'subject_id': p.id,
        'marks_obtained': isAbsent ? null : v,
        'is_absent': isAbsent,
        'max_marks': p.max,
        'entered_by': uid,
      });
    }
    try {
      if (rows.isNotEmpty) {
        await c.from('admission_exam_marks').upsert(rows, onConflict: 'enquiry_id,subject_id');
      }
      final keep = [for (final x in rows) x['subject_id'] as String];
      var clear = c.from('admission_exam_marks').delete().eq('enquiry_id', r.id);
      if (keep.isNotEmpty) clear = clear.not('subject_id', 'in', '(${keep.join(',')})');
      await clear;
      // Read fresh, never from the list's copy: the season list does not carry
      // `details`, and merging onto an empty bag would wipe every other answer.
      final cur = await c.from('admission_enquiries').select('details').eq('id', r.id).maybeSingle();
      final details = cur?['details'] is Map ? Map<String, dynamic>.from(cur!['details'] as Map) : <String, dynamic>{};
      details['evaluation'] = {'remark': (remark ?? '').trim().isEmpty ? null : remark!.trim()};
      await c.from('admission_enquiries').update({'details': details}).eq('id', r.id);
      await fetch(r.id);
      return const AdmResult.ok(null);
    } catch (e) {
      debugPrint('saveEvaluation failed: $e');
      return AdmResult.fail(admError(e, 'The marks could not be saved.'));
    }
  }
}

String _fmt(double v) => v % 1 == 0 ? v.toStringAsFixed(0) : v.toStringAsFixed(1);
