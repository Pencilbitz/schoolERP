import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'app_state.dart';
import 'portal_data.dart' show portalBaseUrl;

/// The phone's door to a student's or a colleague's whole record.
///
/// ── Why this asks the web server rather than the database ────────────────
/// Everything else on the phone reads Supabase directly. A record is the
/// exception, for two reasons the web settled long ago:
///
///  * **The money.** A child's fee position is `loadStudentFeeCard` — the
///    school's pricing, concession and fine rules, run in Node. `portal_data`
///    explains why the phone must not port it. The 360 asks the server for the
///    same card the browser's dashboard draws.
///  * **The form.** Each school arranges its own student and staff form —
///    which fields, under which headings, which are required — and saving one
///    runs the school's required-field check, its custom fields, the section's
///    seats and the fee-category lock. A phone with its own copy of the form
///    and its own save would be a second set of rules to drift. So the server
///    describes the school's form, and saves go back through the web's own
///    `createStudent` / `updateStudent` / `createStaff` / `updateStaff`.
///
/// The routes live under `src/app/api/mobile/{students,staff}/…` and prove the
/// caller's token before running anything as them. Every refusal comes back
/// 200 with `ok: false` and a sentence (the `/api/mobile` convention), and the
/// sentence is what the screens print.
class RecordApi {
  RecordApi._();

  static const _timeout = Duration(seconds: 30);

  static String get _base => portalBaseUrl.endsWith('/')
      ? portalBaseUrl.substring(0, portalBaseUrl.length - 1)
      : portalBaseUrl;

  /// A token that has not run out. The server proves it with the auth server,
  /// so a stale one is refused rather than trusted; refreshing first saves a
  /// round trip that could only fail.
  static Future<String?> _token() async {
    final app = AppState.I;
    var session = app.session;
    if (session == null) return null;
    if (session.isExpired) {
      try {
        final res = await app.client?.auth.refreshSession().timeout(_timeout);
        session = res?.session ?? app.session;
      } catch (e) {
        debugPrint('[records] refresh failed: $e');
      }
    }
    final token = session?.accessToken;
    return token == null || token.isEmpty ? null : token;
  }

  /// One POST, answered as `{ok, …}`. Never throws: a network failure is a
  /// refusal with a sentence, like any other.
  static Future<Map<String, dynamic>> _post(String path, Map<String, dynamic> body,
      {Map<String, String>? headers}) async {
    if (AppState.I.isShowroom) {
      return {'ok': false, 'message': 'Sign in to your school to open records.'};
    }
    final token = await _token();
    if (token == null) return {'ok': false, 'message': 'Sign in again to open records.'};

    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final req = await client.openUrl('POST', Uri.parse('$_base$path')).timeout(_timeout);
      req.headers.set(HttpHeaders.acceptHeader, 'application/json');
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      req.headers.contentType = ContentType.json;
      headers?.forEach(req.headers.set);
      req.add(utf8.encode(jsonEncode(body)));
      final res = await req.close().timeout(_timeout);
      final text = await res.transform(utf8.decoder).join().timeout(_timeout);
      final decoded = jsonDecode(text);
      if (decoded is! Map) {
        return {'ok': false, 'message': 'The school\'s server did not answer properly.'};
      }
      final m = decoded.cast<String, dynamic>();
      if (res.statusCode == 404 && m['ok'] == null) {
        // A server older than this app: the routes are not there yet.
        return {'ok': false, 'message': 'The school\'s server does not offer this yet.', 'missing': true};
      }
      return m;
    } on TimeoutException {
      return {'ok': false, 'message': 'The school\'s server took too long to answer.'};
    } on SocketException {
      return {'ok': false, 'message': 'No connection. Check the internet and try again.'};
    } on FormatException {
      return {'ok': false, 'message': 'The school\'s server did not answer properly.', 'missing': true};
    } catch (e) {
      debugPrint('[records] $path failed: $e');
      return {'ok': false, 'message': 'Could not reach the school\'s server.'};
    } finally {
      client.close(force: true);
    }
  }

  /// The web app's address, for anything that resolves links against it.
  static String get baseUrl => _base;

  /// Any `/api/mobile` route, with the same token refresh and error wording.
  static Future<Map<String, dynamic>> post(String path, Map<String, dynamic> body,
          {Map<String, String>? headers}) =>
      _post(path, body, headers: headers);

  static Future<Loaded360> studentOverview(String id) async =>
      Loaded360.from(await _post('/api/mobile/students/overview', {'studentId': id}));

  static Future<Loaded360> staffOverview(String id) async =>
      Loaded360.from(await _post('/api/mobile/staff/overview', {'staffId': id}));

  static String _path(RecordKind kind, String act) => switch (kind) {
        RecordKind.student => '/api/mobile/students/$act',
        RecordKind.staff => '/api/mobile/staff/$act',
        RecordKind.admission => '/api/mobile/admission/$act',
      };

  static String _key(RecordKind kind) => switch (kind) {
        RecordKind.student => 'studentId',
        RecordKind.staff => 'staffId',
        RecordKind.admission => 'enquiryId',
      };

  /// [stage] is read only for a new admission record: which stage's form —
  /// the enquiry's, or the application's longer one — to draw and to save.
  static Future<LoadedForm> form(RecordKind kind, String? id, {String? stage, bool quick = false}) async {
    final res = await _post(_path(kind, 'form'), {_key(kind): ?id, 'stage': ?stage, if (quick) 'quick': true});
    if (res['ok'] == true && res['form'] is Map) {
      final notice = res['enrolNotice'];
      return LoadedForm(
        form: RecordForm.fromJson((res['form'] as Map).cast<String, dynamic>()),
        enrolOpenRecords: notice is Map ? ((notice['openRecords'] as num?)?.toInt() ?? 0) : null,
      );
    }
    return LoadedForm(error: res['message']?.toString() ?? 'Could not open the form.');
  }

  static Future<SaveResult> save(RecordKind kind, String? id, Map<String, Object?> values, {String? stage}) async {
    final res = await _post(_path(kind, 'save'), {_key(kind): ?id, 'stage': ?stage, 'values': values});
    return SaveResult.fromJson(res);
  }
}

enum RecordKind { student, staff, admission }

/// A 360 answer: the overview as the server built it, or the sentence why not.
class Loaded360 {
  Loaded360({this.overview, this.error, this.serverMissing = false});
  final Map<String, dynamic>? overview;
  final String? error;

  /// The server answered but has no such route — an app newer than the site.
  final bool serverMissing;

  factory Loaded360.from(Map<String, dynamic> res) {
    if (res['ok'] == true && res['overview'] is Map) {
      return Loaded360(overview: (res['overview'] as Map).cast<String, dynamic>());
    }
    return Loaded360(
      error: res['message']?.toString() ?? 'Could not open the record.',
      serverMissing: res['missing'] == true,
    );
  }
}

class LoadedForm {
  LoadedForm({this.form, this.error, this.enrolOpenRecords});
  final RecordForm? form;
  final String? error;

  /// Set when a blank student form must first ask which door was meant: the
  /// school admits through the Admission Desk (the web's `AddStudentButton`).
  /// The number is the year's admissions still open, which the question
  /// names. Null: just open the form.
  final int? enrolOpenRecords;
}

class SaveResult {
  SaveResult({required this.ok, this.id, this.number, this.message, this.fieldErrors = const {}});
  final bool ok;
  final String? id;

  /// The admission or employee number the register gave a new record.
  final String? number;
  final String? message;
  final Map<String, String> fieldErrors;

  factory SaveResult.fromJson(Map<String, dynamic> j) {
    final errors = <String, String>{};
    final raw = j['fieldErrors'];
    if (raw is Map) {
      raw.forEach((k, v) {
        if (v != null) errors[k.toString()] = v.toString();
      });
    }
    return SaveResult(
      ok: j['ok'] == true,
      id: j['id']?.toString(),
      number: j['number']?.toString(),
      message: j['message']?.toString(),
      fieldErrors: errors,
    );
  }
}

// ═══════════════════════════ The form ═══════════════════════════

class FieldOption {
  const FieldOption(this.label, this.value);
  final String label, value;
}

/// One input, as the school has placed it. See `features/custom-fields/mobile-form.ts`.
class RecordField {
  RecordField({
    required this.id,
    required this.source,
    required this.key,
    required this.label,
    required this.type,
    required this.required,
    required this.wide,
    this.placeholder,
    this.options,
    this.dependsOn,
    this.optionsBy,
    this.readOnly = false,
    this.hint,
  });

  final String id, source, key, label, type;
  final bool required, wide, readOnly;
  final String? placeholder, hint;
  final List<FieldOption>? options;
  final List<String>? dependsOn;
  final Map<String, List<FieldOption>>? optionsBy;

  bool get isSelect => type == 'select';
  bool get isBool => type == 'boolean';
  bool get isDate => type == 'date';

  static List<FieldOption> _options(Object? raw) => [
        if (raw is List)
          for (final o in raw)
            if (o is Map) FieldOption(o['label']?.toString() ?? '', o['value']?.toString() ?? ''),
      ];

  factory RecordField.fromJson(Map<String, dynamic> j) {
    final by = j['optionsBy'];
    return RecordField(
      id: j['id']?.toString() ?? '',
      source: j['source']?.toString() ?? 'column',
      key: j['key']?.toString() ?? '',
      label: j['label']?.toString() ?? '',
      type: j['type']?.toString() ?? 'text',
      required: j['required'] == true,
      wide: j['wide'] == true,
      placeholder: j['placeholder']?.toString(),
      hint: j['hint']?.toString(),
      readOnly: j['readOnly'] == true,
      options: j['options'] is List ? _options(j['options']) : null,
      dependsOn: j['dependsOn'] is List ? [for (final d in j['dependsOn'] as List) d.toString()] : null,
      optionsBy: by is Map
          ? {for (final e in by.entries) e.key.toString(): _options(e.value)}
          : null,
    );
  }

  /// The choices right now, given what the fields this one depends on hold.
  ///
  /// A stored value the list does not offer (a section since renamed, a gender
  /// recorded as "M" before the list said "Male") is kept as a choice of its
  /// own rather than silently dropped — dropping it would blank the field on
  /// the next save.
  List<FieldOption> choices(Map<String, Object?> values) {
    List<FieldOption> list;
    if (dependsOn != null && optionsBy != null) {
      final key = dependsOn!.map((d) => values[d]?.toString() ?? '').join('|');
      list = optionsBy![key] ?? const [];
    } else {
      list = options ?? const [];
    }
    final current = values[id]?.toString() ?? '';
    if (current.isNotEmpty && !list.any((o) => o.value == current)) {
      return [...list, FieldOption(current, current)];
    }
    return list;
  }
}

class RecordGroup {
  RecordGroup({required this.key, required this.title, this.description, required this.fields});
  final String key, title;
  final String? description;
  final List<RecordField> fields;

  factory RecordGroup.fromJson(Map<String, dynamic> j) => RecordGroup(
        key: j['key']?.toString() ?? '',
        title: j['title']?.toString() ?? '',
        description: j['description']?.toString(),
        fields: [
          if (j['fields'] is List)
            for (final f in j['fields'] as List)
              if (f is Map) RecordField.fromJson(f.cast<String, dynamic>()),
        ],
      );
}

class RecordForm {
  RecordForm({
    required this.canEdit,
    this.readOnlyReason,
    required this.groups,
    required this.values,
  });

  final bool canEdit;
  final String? readOnlyReason;
  final List<RecordGroup> groups;

  /// `source:key` → the stored value. The screen edits a copy.
  final Map<String, Object?> values;

  factory RecordForm.fromJson(Map<String, dynamic> j) => RecordForm(
        canEdit: j['canEdit'] == true,
        readOnlyReason: j['readOnlyReason']?.toString(),
        groups: [
          if (j['groups'] is List)
            for (final g in j['groups'] as List)
              if (g is Map) RecordGroup.fromJson(g.cast<String, dynamic>()),
        ],
        values: j['values'] is Map ? (j['values'] as Map).cast<String, Object?>() : {},
      );

  Iterable<RecordField> get fields => groups.expand((g) => g.fields);

  /// The fields whose value differs from what was loaded — the only ones sent.
  /// The server lays them over the stored record, so nothing untouched can be
  /// blanked by a phone that never showed it.
  static Map<String, Object?> changes(Map<String, Object?> before, Map<String, Object?> after) {
    String norm(Object? v) => v == null ? '' : v.toString();
    return {
      for (final e in after.entries)
        if (norm(before[e.key]) != norm(e.value)) e.key: e.value,
    };
  }

  /// Required fields left empty, by id → message. The server checks the same
  /// list (`enforceRequiredFields`); asking here first saves a round trip and
  /// lets the screen point at the box.
  Map<String, String> missing(Map<String, Object?> values) => {
        for (final f in fields)
          if (f.required && !f.readOnly && (values[f.id] == null || values[f.id].toString().trim().isEmpty))
            f.id: '${f.label} is required.',
      };
}
