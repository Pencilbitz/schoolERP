/// Answering a parent form the way the school's own tables store an answer.
///
/// ── Why this exists beside `Portal.forms` ────────────────────────────────
/// `parent_form_answers` has five typed columns — `answer_text`,
/// `answer_number`, `answer_date`, `answer_options` and `files` — and 0308's
/// own comment says why: the answer leaves the building as a spreadsheet, and
/// a date in a text column arrives in Excel as the characters "2026-09-02" and
/// does not sort. `Portal.submitForm` wrote EVERY answer into `answer_text`
/// and took a `Map<String, String>`, so a number, a rating, a date, a tick
/// list and a file all reached the school either blank or in the wrong column:
/// the web's exporter reads `answer_options` for a `multi_choice` and
/// `answer_number` for a `rating`, and both were empty.
///
/// It also reads the two columns `Portal.forms` never selected — `settings`
/// and `show_when_question_id` / `show_when_values`. Without the first a
/// rating has no scale and a number has no range; without the second the
/// phone asked questions the web hides, REQUIRED answers to them (so a
/// conditional form could not be sent from the phone at all), and filed
/// answers the web deliberately deletes.
///
/// Every rule here is a port of a named function on the web side rather than
/// a second opinion:
///   * [FormAnswer.comparable] ← `comparableValues`      (parent-forms/schema.ts)
///   * [FormAnswer.answersQuestion] ← `isAnswered`              ( — " — )
///   * [visibleFormQuestions] ← `visibleQuestionIds`            ( — " — )
///   * [ParentForms.save] ← `openForWriting` + `persistAnswers` + `submitParentForm`
///     (parent-forms/portal-actions.ts)
/// If the two drifted, a family would meet a form that refuses to send and
/// does not say which question is missing, because the question is not on
/// their screen.
library;

import 'package:flutter/foundation.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:uuid/uuid.dart';

import 'app_state.dart';
import 'desk_data.dart' show deskMimeOf;
import 'portal_data.dart';

/* -------------------------------------------------------------------------- */
/* Small readers, local on purpose                                            */
/* -------------------------------------------------------------------------- */

String _str(Object? v) => (v ?? '').toString();

String? _strOrNull(Object? v) {
  final s = _str(v).trim();
  return s.isEmpty ? null : s;
}

num? _numOrNull(Object? v) {
  if (v == null) return null;
  if (v is num) return v;
  return num.tryParse(_str(v));
}

int? _intOrNull(Object? v) {
  final n = _numOrNull(v);
  return n?.round();
}

List<String> _strList(Object? v) => [
      for (final e in (v as List?) ?? const []) _str(e),
    ];

/* -------------------------------------------------------------------------- */
/* One file attached to one question                                          */
/* -------------------------------------------------------------------------- */

/// A file in the private `parent-form-uploads` bucket.
///
/// `path` is a key, never a URL — 0308's comment on the column is explicit
/// about it: a stored signed URL is a link that rots, and the file somebody
/// digs up two terms later is exactly the one whose link has died. `name` is
/// only so the parent recognises their own upload; the office's download is
/// renamed from the child.
class FormUpload {
  const FormUpload({
    required this.path,
    required this.name,
    required this.size,
    required this.type,
  });

  final String path, name, type;
  final int size;

  Map<String, dynamic> toJson() =>
      {'path': path, 'name': name, 'size': size, 'type': type};

  static FormUpload? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final path = _str(raw['path']);
    if (path.isEmpty) return null;
    return FormUpload(
      path: path,
      name: _str(raw['name']).isEmpty ? 'Attachment' : _str(raw['name']),
      size: _intOrNull(raw['size']) ?? 0,
      type: _str(raw['type']),
    );
  }

  /// "420 KB". The same arithmetic as the leave attachments' own label.
  String get sizeLabel => size >= 1024 * 1024
      ? '${(size / (1024 * 1024)).toStringAsFixed(1)} MB'
      : '${(size / 1024).ceil()} KB';
}

/* -------------------------------------------------------------------------- */
/* An answer in flight                                                       */
/* -------------------------------------------------------------------------- */

/// One answer, before it is split across the five typed columns.
///
/// Every field optional and every field present in one shape rather than a
/// union per kind, for the reason `AnswerValue` in `parent-forms/schema.ts`
/// gives: a renderer holding a map of these keyed by question id has to look
/// the question up separately anyway, at which point a union buys nothing but
/// casts.
@immutable
class FormAnswer {
  const FormAnswer({
    this.text,
    this.number,
    this.date,
    this.options = const <String>[],
    this.files = const <FormUpload>[],
  });

  static const empty = FormAnswer();

  final String? text;
  final num? number;

  /// ISO `yyyy-MM-dd`, which is what a `date` column takes.
  final String? date;

  final List<String> options;
  final List<FormUpload> files;

  FormAnswer copyWith({
    String? text,
    num? number,
    String? date,
    List<String>? options,
    List<FormUpload>? files,
  }) =>
      FormAnswer(
        text: text ?? this.text,
        number: number ?? this.number,
        date: date ?? this.date,
        options: options ?? this.options,
        files: files ?? this.files,
      );

  /// What this answer is worth when a CONDITION reads it.
  ///
  /// A condition is written against the words the parent saw — "Yes", "By
  /// bus" — so every kind reduces to a list of strings. Port of
  /// `comparableValues`, in the same order, so the two surfaces resolve the
  /// same question to the same answer.
  List<String> get comparable {
    if (options.isNotEmpty) return options;
    final t = text;
    if (t != null && t.isNotEmpty) return [t];
    if (number != null) return [_numberText(number!)];
    final d = date;
    if (d != null && d.isNotEmpty) return [d];
    return const [];
  }

  /// Whether the parent has put anything at all in this question. Port of
  /// `isAnswered`, which is per-kind: a file question is answered by bytes and
  /// a tick list by at least one tick, not by a comparable value.
  bool answersQuestion(FormQKindWire kind) {
    if (kind == FormQKindWire.file) return files.isNotEmpty;
    if (kind == FormQKindWire.multiChoice) return options.isNotEmpty;
    return comparable.isNotEmpty;
  }
}

/// `3` not `3.0`.
///
/// A rating stored as numeric comes back from PostgREST as a double, and a
/// condition written in the builder against "3" would never match "3.0" — so
/// the comparable form drops a whole number's decimal tail.
String _numberText(num n) =>
    n is int || n == n.roundToDouble() ? n.round().toString() : n.toString();

/* -------------------------------------------------------------------------- */
/* The kinds, and the per-kind knobs                                          */
/* -------------------------------------------------------------------------- */

/// The eleven `parent_form_questions.kind` values, as the CHECK constraint
/// spells them.
///
/// Named `…Wire` because the screen has its own render-side enum; this one is
/// the database's vocabulary and must stay exactly the eleven strings 0308
/// admits. An unknown string resolves to [shortText], which is a text box —
/// the one control every kind can at least be typed into.
enum FormQKindWire {
  shortText('short_text'),
  longText('long_text'),
  number('number'),
  date('date'),
  singleChoice('single_choice'),
  multiChoice('multi_choice'),
  dropdown('dropdown'),
  yesNo('yes_no'),
  rating('rating'),
  file('file'),
  section('section');

  const FormQKindWire(this.wire);
  final String wire;

  static FormQKindWire of(String kind) {
    for (final k in values) {
      if (k.wire == kind) return k;
    }
    // Legacy spellings the app's own `_kindOf` used to accept, kept so a row
    // written by an older build still renders as something answerable.
    return switch (kind) {
      'yesno' || 'boolean' => FormQKindWire.yesNo,
      'choice' || 'select' => FormQKindWire.singleChoice,
      _ => FormQKindWire.shortText,
    };
  }

  /// `section` is a titled break, not a question. Almost every count excludes
  /// it — port of `isAnswerable`.
  bool get answerable => this != FormQKindWire.section;

  /// The kinds that offer a fixed list of choices, and can drive a condition.
  bool get isChoice =>
      this == FormQKindWire.singleChoice ||
      this == FormQKindWire.multiChoice ||
      this == FormQKindWire.dropdown ||
      this == FormQKindWire.yesNo;
}

/// Yes/No stores the WORD, not a boolean, so the school's export reads as
/// English. `YES_NO_OPTIONS` on the web side.
const formYesNo = ['Yes', 'No'];

/// `parent_form_questions.settings` — the per-kind knobs, kept as one document
/// rather than eleven mostly-null columns.
class FormSettings {
  const FormSettings({this.min, this.max, this.scale, this.maxFiles, this.accept = const []});

  static const none = FormSettings();

  final num? min, max;
  final int? scale, maxFiles;
  final List<String> accept;

  /// The web's own defaults: a rating with no scale is out of five, and a file
  /// question with no `maxFiles` takes one.
  int get stars => (scale ?? 5).clamp(3, 10);
  int get fileLimit => (maxFiles ?? 1).clamp(1, 10);

  static FormSettings fromJson(Object? raw) {
    if (raw is! Map) return none;
    return FormSettings(
      min: _numOrNull(raw['min']),
      max: _numOrNull(raw['max']),
      scale: _intOrNull(raw['scale']),
      maxFiles: _intOrNull(raw['maxFiles']),
      accept: _strList(raw['accept']),
    );
  }

  /// The sentence under a number question, or null when the school set no
  /// range. Said rather than silently enforced, because a refusal with no
  /// stated limit reads as a broken field.
  String? get rangeLabel {
    if (min != null && max != null) return 'Between ${_numberText(min!)} and ${_numberText(max!)}';
    if (min != null) return '${_numberText(min!)} or more';
    if (max != null) return '${_numberText(max!)} or less';
    return null;
  }

  /// Why a number is refused, or null when it is fine.
  String? refuse(num value) {
    if (min != null && value < min!) return 'Enter ${_numberText(min!)} or more.';
    if (max != null && value > max!) return 'Enter ${_numberText(max!)} or less.';
    return null;
  }
}

/// What `Portal.forms` does not select: the knobs and the condition.
class FormQuestionExtra {
  const FormQuestionExtra({
    this.settings = FormSettings.none,
    this.showWhenQuestionId,
    this.showWhenValues = const [],
  });

  static const none = FormQuestionExtra();

  final FormSettings settings;
  final String? showWhenQuestionId;
  final List<String> showWhenValues;

  bool get conditional =>
      showWhenQuestionId != null && showWhenValues.isNotEmpty;
}

/* -------------------------------------------------------------------------- */
/* Which questions are on screen                                             */
/* -------------------------------------------------------------------------- */

/// One question, reduced to what visibility needs.
class FormCondition {
  const FormCondition({required this.id, this.controllerId, this.wanted = const []});
  final String id;
  final String? controllerId;
  final List<String> wanted;
}

/// The questions a parent can currently see, given what they have answered.
///
/// A straight port of `visibleQuestionIds`, including both of its awkward
/// rules, because the awkward rules are the ones that lose data:
///
///   * It CASCADES. "Travels by bus?" → "Which stop?" → "Who collects them?".
///     Answer No to the first and the second is hidden — and the third must be
///     too, even though its own condition ("stop is answered") says nothing
///     about the bus. Resolving each condition independently leaves a required
///     question visible under a parent that is not, which is the one direction
///     that matters. Hence position order and one forward pass.
///
///   * An unknown controller fails OPEN. A deleted or forward reference would
///     otherwise hide a question for ever; if that question is required, the
///     form can never be sent and the parent cannot see why. Showing a
///     question that should have been conditional is something a family can
///     ignore.
///
/// [ordered] must already be in `position` order, which is how the rows arrive.
Set<String> visibleFormQuestions(
  List<FormCondition> ordered,
  Map<String, FormAnswer> answers,
) {
  final known = {for (final q in ordered) q.id};
  final visible = <String>{};
  final settled = <String>{};

  for (final q in ordered) {
    settled.add(q.id);

    final controller = q.controllerId;
    if (controller == null || q.wanted.isEmpty) {
      visible.add(q.id);
      continue;
    }
    if (!settled.contains(controller) || !known.contains(controller)) {
      visible.add(q.id);
      continue;
    }
    if (!visible.contains(controller)) continue;

    final given = (answers[controller] ?? FormAnswer.empty).comparable;
    if (given.any(q.wanted.contains)) visible.add(q.id);
  }

  return visible;
}

/* -------------------------------------------------------------------------- */
/* Reading and writing                                                       */
/* -------------------------------------------------------------------------- */

/// The extras for a batch of forms, in one round trip each.
typedef FormExtras = ({
  /// question_id → its knobs and its condition.
  Map<String, FormQuestionExtra> questions,

  /// response_id → question_id → the answer already on file.
  Map<String, Map<String, FormAnswer>> answers,
});

const _emptyExtras = (
  questions: <String, FormQuestionExtra>{},
  answers: <String, Map<String, FormAnswer>>{},
);

class ParentForms {
  ParentForms._();

  static const _bucket = 'parent-form-uploads';
  static const _uuid = Uuid();

  static SupabaseClient? get _client => AppState.I.client;

  /// Why nothing may be written right now, or null when it may.
  ///
  /// The portal is fully READABLE in another academic year — that is what the
  /// year switcher is for — but nothing may be written into one. An answer
  /// filed under a session the child was promoted out of is a row against an
  /// enrolment no member of staff will ever look at, and the app reported it
  /// as sent. The web refuses the same act in `openForWriting`, with a
  /// sentence that names the year because "switch back" is only an instruction
  /// if the reader knows where they are.
  static String? readOnlyYearRefusal(String verb) {
    final year = AppState.I.activeYear;
    if (year == null || year.isCurrent) return null;
    return 'You are viewing ${year.label}. Switch back to the current year '
        'to $verb.';
  }

  /// `settings` and `show_when_*` per question, and the answers already on
  /// file, typed.
  ///
  /// Two reads rather than widening `Portal.forms`, which is a different
  /// file's business. Both are batched over every form the family holds, so
  /// opening the Forms screen costs two queries however many forms there are.
  static Future<FormExtras> extras({
    required List<String> formIds,
    required List<String> responseIds,
  }) async {
    final c = _client;
    if (c == null || formIds.isEmpty) return _emptyExtras;
    try {
      final questionRows = await c
          .from('parent_form_questions')
          .select('id, settings, show_when_question_id, show_when_values')
          .inFilter('form_id', formIds) as List<dynamic>;

      final answerRows = responseIds.isEmpty
          ? const <dynamic>[]
          : await c
              .from('parent_form_answers')
              .select('response_id, question_id, answer_text, answer_number, '
                  'answer_date, answer_options, files')
              .inFilter('response_id', responseIds) as List<dynamic>;

      final questions = <String, FormQuestionExtra>{};
      for (final r in questionRows) {
        final m = (r as Map).cast<String, dynamic>();
        questions[_str(m['id'])] = FormQuestionExtra(
          settings: FormSettings.fromJson(m['settings']),
          showWhenQuestionId: _strOrNull(m['show_when_question_id']),
          showWhenValues: _strList(m['show_when_values']),
        );
      }

      final answers = <String, Map<String, FormAnswer>>{};
      for (final r in answerRows) {
        final m = (r as Map).cast<String, dynamic>();
        (answers[_str(m['response_id'])] ??= {})[_str(m['question_id'])] =
            FormAnswer(
          text: _strOrNull(m['answer_text']),
          number: _numOrNull(m['answer_number']),
          date: _strOrNull(m['answer_date']),
          options: _strList(m['answer_options']),
          files: [
            for (final f in (m['files'] as List?) ?? const [])
              ?FormUpload.fromJson(f),
          ],
        );
      }

      return (questions: questions, answers: answers);
    } catch (e) {
      debugPrint('[forms] extras failed: $e');
      // A failed read must not be reported as "the school asked nothing
      // conditional and set no scale": the caller treats an empty map as
      // "unknown", every question stays visible, and the defaults apply.
      return _emptyExtras;
    }
  }

  /// Open — or create — this child's answer sheet, and hand back its id.
  ///
  /// Created lazily for the reason `openForWriting` gives: a parent's first
  /// act on a form with an upload question is very often to photograph the
  /// certificate, which needs a `response_id` to hang off, while creating the
  /// row when the form is merely OPENED would fill the school's "started, not
  /// sent" count with families who glanced at it and closed it.
  static Future<({String? id, String? error})> openResponse({
    required PortalForm form,
    required String studentId,
    String? responseId,
  }) async {
    final c = _client;
    final school = AppState.I.liveSchoolId;
    if (c == null) return (id: null, error: 'Not signed in.');
    if (school == null) return (id: null, error: 'The school is not known yet.');

    final shut = _closedRefusal(form);
    if (shut != null) return (id: null, error: shut);

    // The caller's id wins over the form's: a sheet created by the first
    // upload of this sitting is not on the `PortalForm` the screen is holding,
    // and re-upserting on (form, student) to rediscover it would be a round
    // trip for something the screen already knows.
    final known = responseId ?? form.responseId;
    if (known != null) return (id: known, error: null);

    try {
      final row = await c
          .from('parent_form_responses')
          .upsert({
            'school_id': school,
            'form_id': form.id,
            'student_id': studentId,
            'status': 'draft',
          }, onConflict: 'form_id,student_id')
          .select('id')
          .single();
      final id = _str(row['id']);
      return id.isEmpty
          ? (id: null, error: 'The answer sheet could not be opened.')
          : (id: id, error: null);
    } catch (e) {
      debugPrint('[forms] open response failed: $e');
      return (id: null, error: reasonOf(e));
    }
  }

  /// The school's own reason this form is not taking answers, in a sentence.
  ///
  /// Said here rather than left to the policy: `parent_form_responses_insert`
  /// re-checks `parent_form_is_open` and answers "new row violates row-level
  /// security policy", which tells a parent nothing about WHY.
  static String? _closedRefusal(PortalForm form) {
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
    return null;
  }

  /// Keep what has been typed so far, or send it.
  ///
  /// `submit: false` is the real "Save for later" — a `draft` response row and
  /// real answer rows, which the office's worklist shows as "Started, not
  /// sent". It used to be a Dart map on `AppState`, so twenty answers died
  /// with the process and the school never learnt anybody had begun.
  ///
  /// Returns null on success, or the sentence to show.
  static Future<({String? error, String? responseId})> save({
    required PortalForm form,
    required String studentId,
    required Map<String, FormAnswer> answers,
    required List<FormAskable> questions,
    required bool submit,
    String? responseId,
  }) async {
    final c = _client;
    final school = AppState.I.liveSchoolId;
    if (c == null) return (error: 'Not signed in.', responseId: responseId);
    if (school == null) {
      return (error: 'The school is not known yet.', responseId: responseId);
    }

    final year = readOnlyYearRefusal(submit ? 'answer this form' : 'save an answer');
    if (year != null) return (error: year, responseId: responseId);

    final shut = _closedRefusal(form);
    if (shut != null) return (error: shut, responseId: responseId);

    final opened = await openResponse(
        form: form, studentId: studentId, responseId: responseId);
    if (opened.error != null) {
      return (error: opened.error, responseId: responseId);
    }
    final sheet = opened.id!;

    final visible = visibleFormQuestions(
      [
        for (final q in questions)
          FormCondition(
            id: q.id,
            controllerId: q.extra.showWhenQuestionId,
            wanted: q.extra.showWhenValues,
          ),
      ],
      answers,
    );

    final rows = <Map<String, dynamic>>[];
    final clear = <String>[];
    final now = DateTime.now().toUtc().toIso8601String();

    for (final q in questions) {
      if (!q.kind.answerable) continue;
      // `files` is owned by [attach] / [detach], which have their own storage
      // side effect. Letting a save carry a file list would let a stale screen
      // resurrect an attachment the parent had just removed.
      if (q.kind == FormQKindWire.file) continue;

      /*
       * An answer to a question that is no longer on screen is DISCARDED.
       *
       * A parent ticks "travels by bus", names a stop, then changes their mind
       * and ticks "no". Keeping the stop would put an answer in the school's
       * export against a child who does not ride the bus, and somebody would
       * act on it. What the parent can see is what the parent has said — the
       * same `clear` list `persistAnswers` builds on the web.
       */
      if (!visible.contains(q.id)) {
        clear.add(q.id);
        continue;
      }

      final a = answers[q.id];
      if (a == null) {
        clear.add(q.id);
        continue;
      }

      final isMulti = q.kind == FormQKindWire.multiChoice;
      final isNumeric =
          q.kind == FormQKindWire.number || q.kind == FormQKindWire.rating;
      final isDate = q.kind == FormQKindWire.date;

      // Exactly the split `persistAnswers` makes: a tick list, a number, a
      // rating and a date all leave `answer_text` null, because the column the
      // school's spreadsheet reads for them is a different one.
      final row = <String, dynamic>{
        'school_id': school,
        'response_id': sheet,
        'question_id': q.id,
        'answer_text':
            isMulti || isNumeric || isDate ? null : _strOrNull(a.text),
        'answer_number': isNumeric ? a.number : null,
        'answer_date': isDate ? _strOrNull(a.date) : null,
        'answer_options': isMulti ? a.options : const <String>[],
        'updated_at': now,
      };

      final blank = row['answer_text'] == null &&
          row['answer_number'] == null &&
          row['answer_date'] == null &&
          (row['answer_options'] as List).isEmpty;

      if (blank) {
        clear.add(q.id);
      } else {
        rows.add(row);
      }
    }

    try {
      if (clear.isNotEmpty) {
        await c
            .from('parent_form_answers')
            .delete()
            .eq('response_id', sheet)
            .inFilter('question_id', clear);
      }
      if (rows.isNotEmpty) {
        await c
            .from('parent_form_answers')
            .upsert(rows, onConflict: 'response_id,question_id');
      }
    } catch (e) {
      debugPrint('[forms] answers write failed: $e');
      return (error: reasonOf(e), responseId: sheet);
    }

    if (!submit) return (error: null, responseId: sheet);

    /*
     * The required check runs HERE as well as on the button, and it reads the
     * FILE answers back out of the table rather than trusting the screen's
     * map: an upload is its own write, and a screen that lost its list would
     * otherwise refuse a form whose certificate is already in the bucket.
     */
    final withFiles = {...answers};
    try {
      final fileRows = await c
          .from('parent_form_answers')
          .select('question_id, files')
          .eq('response_id', sheet) as List<dynamic>;
      for (final r in fileRows) {
        final m = (r as Map).cast<String, dynamic>();
        final qid = _str(m['question_id']);
        withFiles[qid] = (withFiles[qid] ?? FormAnswer.empty).copyWith(files: [
          for (final f in (m['files'] as List?) ?? const [])
            ?FormUpload.fromJson(f),
        ]);
      }
    } catch (e) {
      debugPrint('[forms] file read-back failed: $e');
    }

    final missing = missingFormAnswers(questions, withFiles);
    if (missing.isNotEmpty) {
      final names = missing.take(3).map((q) => '“${q.label}”').join(', ');
      final more = missing.length > 3 ? ' and ${missing.length - 3} more' : '';
      return (
        error: 'Please answer $names$more before sending.',
        responseId: sheet,
      );
    }

    try {
      await c.from('parent_form_responses').update({
        'status': 'submitted',
        'submitted_by': AppState.I.session?.user.id,
        'submitted_at': now,
        'updated_at': now,
      }).eq('id', sheet);
      return (error: null, responseId: sheet);
    } catch (e) {
      debugPrint('[forms] submit failed: $e');
      return (error: reasonOf(e), responseId: sheet);
    }
  }

  /// Attach one file to one `file` question.
  ///
  /// The object is named with a uuid and the readable name is NOT baked into
  /// the path — `files.ts` on the web side sets out why at length: a name
  /// baked in at upload asserts a class the child may have left by the time
  /// anybody opens it. The path is `{school}/{form}/{student}/{uuid}{ext}`,
  /// which is also what lets 0308's storage policies check the tenant from
  /// segment 1 and the child from segment 3.
  ///
  /// The row is written AFTER the upload. The other order leaves a row
  /// pointing at bytes that never arrived, which the school's export then
  /// reports as a file the office cannot find.
  static Future<({List<FormUpload>? files, String? error, String? responseId})> attach({
    required PortalForm form,
    required String studentId,
    required FormAskable question,
    required String fileName,
    required Uint8List bytes,
    required List<FormUpload> existing,
    String? responseId,
  }) async {
    final c = _client;
    final school = AppState.I.liveSchoolId;
    if (c == null) {
      return (files: null, error: 'Not signed in.', responseId: responseId);
    }
    if (school == null) {
      return (
        files: null,
        error: 'The school is not known yet.',
        responseId: responseId
      );
    }

    final year = readOnlyYearRefusal('attach a file');
    if (year != null) return (files: null, error: year, responseId: responseId);

    final shut = _closedRefusal(form);
    if (shut != null) return (files: null, error: shut, responseId: responseId);

    if (bytes.length > studentDocsMaxBytes) {
      return (
        files: null,
        error: 'That file is ${(bytes.length / (1024 * 1024)).toStringAsFixed(1)} MB. '
            'The limit is 10 MB — try photographing one page at a time.',
        responseId: responseId,
      );
    }

    // Since 0659 the bucket takes any type; which types THIS question takes
    // is the school's choice, in `settings.accept`. Checked here too because
    // the picker's filter is only a suggestion on some Android file managers.
    final accept = question.extra.settings.accept;
    if (!formAcceptsFile(accept, fileName)) {
      return (
        files: null,
        error: 'This question takes ${describeFormAccept(accept)} files only.',
        responseId: responseId,
      );
    }
    final contentType = deskMimeOf(fileName);

    final limit = question.extra.settings.fileLimit;
    if (existing.length >= limit) {
      return (
        files: null,
        error: limit == 1
            ? 'Remove the file already attached before adding another.'
            : 'This question takes at most $limit files.',
        responseId: responseId,
      );
    }

    final opened = await openResponse(
        form: form, studentId: studentId, responseId: responseId);
    if (opened.error != null) {
      return (files: null, error: opened.error, responseId: responseId);
    }
    final sheet = opened.id!;

    final dot = fileName.lastIndexOf('.');
    final ext = dot < 0 ? '' : fileName.substring(dot).toLowerCase();
    final path = '$school/${form.id}/$studentId/${_uuid.v4()}$ext';

    try {
      await c.storage.from(_bucket).uploadBinary(
            path,
            bytes,
            fileOptions: FileOptions(contentType: contentType, upsert: false),
          );
    } catch (e) {
      debugPrint('[forms] upload failed: $e');
      return (files: null, error: reasonOf(e), responseId: sheet);
    }

    final files = [
      ...existing,
      FormUpload(
        path: path,
        name: fileName,
        size: bytes.length,
        type: contentType,
      ),
    ];

    try {
      await c.from('parent_form_answers').upsert({
        'school_id': school,
        'response_id': sheet,
        'question_id': question.id,
        'files': [for (final f in files) f.toJson()],
        'updated_at': DateTime.now().toUtc().toIso8601String(),
      }, onConflict: 'response_id,question_id');
      return (files: files, error: null, responseId: sheet);
    } catch (e) {
      debugPrint('[forms] attach row failed: $e');
      // Put the bucket back the way it was: bytes the parent believes are
      // attached, behind a row that does not exist, is the worse of the two.
      try {
        await c.storage.from(_bucket).remove([path]);
      } catch (_) {}
      return (files: null, error: reasonOf(e), responseId: sheet);
    }
  }

  /// Detach a file, and delete the bytes behind it.
  static Future<({List<FormUpload>? files, String? error})> detach({
    required String? responseId,
    required FormAskable question,
    required FormUpload file,
    required List<FormUpload> existing,
  }) async {
    final c = _client;
    if (c == null) return (files: null, error: 'Not signed in.');

    final year = readOnlyYearRefusal('remove a file');
    if (year != null) return (files: null, error: year);

    if (responseId == null) {
      return (files: null, error: 'That file is no longer attached.');
    }

    final files = [for (final f in existing) if (f.path != file.path) f];

    try {
      await c
          .from('parent_form_answers')
          .update({
            'files': [for (final f in files) f.toJson()],
            'updated_at': DateTime.now().toUtc().toIso8601String(),
          })
          .eq('response_id', responseId)
          .eq('question_id', question.id);
      await c.storage.from(_bucket).remove([file.path]);
      return (files: files, error: null);
    } catch (e) {
      debugPrint('[forms] detach failed: $e');
      return (files: null, error: reasonOf(e));
    }
  }

  /// A link the system viewer can open, so a family can check what they sent.
  static Future<String?> fileLink(String path) async {
    final c = _client;
    if (c == null || path.isEmpty) return null;
    try {
      return await c.storage.from(_bucket).createSignedUrl(path, 60 * 60);
    } catch (e) {
      debugPrint('[forms] signed url failed: $e');
      return null;
    }
  }
}

/* -------------------------------------------------------------------------- */
/* What both halves need to agree about one question                          */
/* -------------------------------------------------------------------------- */

/// The parts of a question that decide what may be asked and what may be
/// filed. Implemented by the screen's own question model so the data layer
/// does not have to know about widgets, and so one visibility rule serves the
/// button, the renderer and the write.
abstract interface class FormAskable {
  String get id;
  String get label;
  FormQKindWire get kind;
  bool get required_;
  FormQuestionExtra get extra;
}

/// The questions a parent must still answer before this form can be sent.
///
/// Hidden questions are never required — that is the whole point of the
/// column, and the half the app did not have: a required question behind an
/// unmet condition made the form unsendable from the phone, with a footnote
/// ("Every question marked 'needed' has to be answered") naming no way out.
/// Port of `missingRequired`.
List<FormAskable> missingFormAnswers(
  List<FormAskable> questions,
  Map<String, FormAnswer> answers,
) {
  final visible = visibleFormQuestions(
    [
      for (final q in questions)
        FormCondition(
          id: q.id,
          controllerId: q.extra.showWhenQuestionId,
          wanted: q.extra.showWhenValues,
        ),
    ],
    answers,
  );
  return [
    for (final q in questions)
      if (q.kind.answerable &&
          q.required_ &&
          visible.contains(q.id) &&
          !(answers[q.id] ?? FormAnswer.empty).answersQuestion(q.kind))
        q,
  ];
}

/* -------------------------------------------------------------------------- */
/* Which kinds of file a file question takes                                  */
/* -------------------------------------------------------------------------- */

/// The web's `FILE_TYPE_GROUPS` (`features/parent-forms/file-types.ts`).
/// Change one, change both. A question stores the EXTENSIONS, so an empty
/// list — every question written before the picker existed — takes any file.
const formFileTypeGroups = <({String key, String label, List<String> exts})>[
  (key: 'pdf', label: 'PDF', exts: ['.pdf']),
  (key: 'image', label: 'Photos', exts: ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.gif']),
  (key: 'word', label: 'Word', exts: ['.doc', '.docx', '.odt', '.rtf']),
  (key: 'excel', label: 'Excel', exts: ['.xls', '.xlsx', '.ods', '.csv']),
  (key: 'powerpoint', label: 'PowerPoint', exts: ['.ppt', '.pptx', '.odp']),
  (key: 'text', label: 'Text', exts: ['.txt']),
];

/// The group keys a stored `accept` list covers.
List<String> formGroupsForAccept(List<String> accept) {
  final held = {for (final e in accept) e.toLowerCase()};
  return [
    for (final g in formFileTypeGroups)
      if (g.exts.any(held.contains)) g.key,
  ];
}

/// The extensions for the chosen group keys.
List<String> formAcceptForGroups(List<String> keys) => [
      for (final g in formFileTypeGroups)
        if (keys.contains(g.key)) ...g.exts,
    ];

bool formAcceptsFile(List<String> accept, String fileName) {
  if (accept.isEmpty) return true;
  final dot = fileName.lastIndexOf('.');
  if (dot < 0) return false;
  final ext = fileName.substring(dot).toLowerCase();
  return accept.any((a) => a.toLowerCase() == ext);
}

/// "PDF, Word or Photos", or "Any file".
String describeFormAccept(List<String> accept) {
  final keys = formGroupsForAccept(accept);
  final labels = [
    for (final g in formFileTypeGroups)
      if (keys.contains(g.key)) g.label,
  ];
  if (labels.isEmpty) return 'Any file';
  if (labels.length == 1) return labels.first;
  return '${labels.sublist(0, labels.length - 1).join(', ')} or ${labels.last}';
}
