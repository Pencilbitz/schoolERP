import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import 'app_state.dart';
import 'exam_data.dart';
import 'parent_screens.dart' show Meter;
import 'theme.dart';
import 'widgets.dart';

final _app = AppState.I;

/// Mark entry and remarks, on a phone — shaped the way the web shapes them.
///
/// ── The screen this replaces ──────────────────────────────────────────────
/// Eight hard-coded pupils, `out of 50`, and a header reading
/// "Unit Test 2 · Maths · V A" in every school in the estate. Everything on it
/// worked; nothing on it was saved. A teacher could key the lot, press Submit
/// and be told "Sent for review" by an app that had written nothing anywhere.
///
/// ── The shape, and why it is the web's ────────────────────────────────────
/// A class teacher moves between the two screens all afternoon. The section
/// living somewhere different on each is a small tax paid every single time —
/// which is the reason `grading-ui.tsx` has ONE filter field shared by mark
/// entry and remarks on the web, and the reason this file copies its three
/// habits rather than inventing a third dialect:
///
///   1. the questions are NUMBERED, in the order the person knows the answers
///      — class, section, term, assessment, subjects;
///   2. a question that cannot be answered yet says WHY, on a line of fixed
///      height so answering one does not shunt the others down the page;
///   3. the subjects chosen become TABS, each holding its own draft and its
///      own Save, because a teacher keys 6B's English, taps Maths, keys half
///      of it, then goes back to correct an English mark — and if a tab were a
///      navigation the first two would be gone before they noticed.
///
/// Every list is narrowed to what this person may key — `exam_my_scope()`,
/// through `ExamScope` — so a subject teacher of two classes is not asked to
/// find them inside a list of forty, and no tab opens on another teacher's
/// children. See `exam_data.dart` for why that is a courtesy and not the
/// boundary.
class StaffMarksScreen extends StatefulWidget {
  const StaffMarksScreen({super.key, this.half = ExamHalf.marks});

  /// Which half this screen OPENS on.
  ///
  /// One screen, two addresses — the same shape `ParentCommsScreen` uses for
  /// `/communication` and `/notices`. The Exams hub lists "Mark entry" and
  /// "Remark entry" as two rows because that is how a teacher thinks of them,
  /// and both land here: the five answers above the fold (class, section,
  /// term, assessment, subjects) are the SAME answers for both, and a teacher
  /// who keys a mark and then writes the remark for the same child must not
  /// have to give them twice.
  ///
  /// The toggle inside stays, for the same reason it was built: a class
  /// teacher moves between the two all afternoon, and going back out to a
  /// list every time would be a tax paid on every crossing.
  final ExamHalf half;

  @override
  State<StaffMarksScreen> createState() => _StaffMarksScreenState();
}

/// The questions a half asks, in the order it asks them.
///
/// Top-level and pure on purpose. The numbering is the thing most likely to
/// drift — "Written by" carried a hard-coded `6` for as long as it lived in a
/// panel of its own — and the filter bar only paints once a scope has loaded,
/// so a widget test cannot reach it without a database. This can be asserted
/// directly.
///
/// `voice` is the remarks half's alone: mark entry has no such question, and
/// printing it there would ask a teacher which remark field their marks are
/// going into.
List<String> examFilterOrder(ExamHalf half) => half == ExamHalf.marks
    ? const ['class', 'section', 'term', 'exam', 'subjects']
    : const ['class', 'section', 'term', 'exam', 'subjects', 'voice'];

/// The two halves of one sitting, as a type rather than a bare string.
///
/// It was `String _half = 'marks'` and nothing but this file could name the
/// other value. A route has to be able to ask for one now.
enum ExamHalf {
  marks('Mark entry', 'marks'),
  remarks('Remark entry', 'remarks');

  const ExamHalf(this.title, this.key);

  /// What the page is called where a person can see it — the hub row, the
  /// header, and the back trail all read the same words.
  final String title;
  final String key;
}

class _StaffMarksScreenState extends State<StaffMarksScreen> {
  /* ---- what this person may key ----------------------------------------- */

  ExamScope _scope = ExamScope.empty;
  bool _booting = true;
  String? _bootError;

  /// The year the pickers below were built for. The header's year chip can
  /// change underneath this screen, and a 2026-27 class list over a 2025-26
  /// assessment is a board that saves nothing.
  String? _loadedYear;

  /* ---- the five questions ------------------------------------------------ */

  List<ExamOpt> _classes = const [];
  List<ExamOpt> _terms = const [];
  List<AssessmentOpt> _exams = const [];
  Map<String, int> _mappedCounts = const {};
  List<SectionOpt> _sections = const [];

  /// Every subject of this assessment that is this person's to key.
  List<SubjectOpt> _offered = const [];
  bool _subjectsLoading = false;

  String? _classId;
  String? _sectionId;
  String? _termId;
  String? _examId;

  /* ---- the tabs ---------------------------------------------------------- */

  /// How many subjects may be open at once — `BOARD_SUBJECT_LIMIT` on the web.
  /// The cost is one roll and one context per tab, so the picker stops here
  /// rather than letting somebody choose twenty and wait for all of them.
  static const _tabLimit = 8;

  /// How many open themselves when an assessment is picked.
  ///
  /// The web opens the WHOLE pile, on the reasoning that a class teacher with
  /// 6B's scripts in front of them has all of it. That reasoning holds; nine
  /// simultaneous board loads on a school's mobile connection does not, and
  /// the first paint is what a teacher judges the screen by. So the first few
  /// open and the rest are one tap away — the Subjects row says how many.
  static const _autoOpen = 3;

  /// The subjects on screen, in the order they were chosen.
  List<String> _chosen = [];

  /// value → everything loaded for that subject.
  final _boards = <String, SubjectBoard>{};

  /// value → studentId → columnId → the cell as it now stands. Only what has
  /// been TOUCHED, so a mark nobody went near is never rewritten and never
  /// gets this phone's name against it.
  final _drafts = <String, Map<String, Map<String, MarkCell>>>{};

  /// value → which of that subject's columns is on screen.
  final _columns = <String, String>{};

  final _loadingBoards = <String>{};
  final _boardErrors = <String, String>{};

  /// Which tab the person last tapped. The one actually SHOWN is derived from
  /// it — see `_active`.
  String? _wanted;

  /// `'$value|$studentId|$columnId'` → the box.
  final _ctl = <String, TextEditingController>{};
  final _nodes = <String, FocusNode>{};

  final _saving = <String>{};

  /// Which half this screen is. Fixed for the life of the screen: the route
  /// decides it, and there is no longer a control on the page that changes
  /// it — crossing between the two is going back to the Exams list.
  late final ExamHalf _half = widget.half;

  /* ---- remarks ----------------------------------------------------------- */

  List<RemarkVoice> _voices = const [];
  String? _voiceKey;
  List<RemarkEntryRow> _remarks = const [];
  final _remarkCtl = <String, TextEditingController>{};

  /// What was READ, so Save can tell an edited sentence from one that was
  /// merely looked at. Every save is a new version (0108), and re-saving forty
  /// unchanged remarks would be forty versions of nothing.
  final _remarkBase = <String, String>{};
  List<String> _phrases = const [];
  bool _remarksLoading = false;
  String? _remarksError;
  String? _bankFor;
  bool _savingRemarks = false;

  /// Which child's picture is in flight. One at a time on purpose: a teacher
  /// photographing a pile of drawings does them one by one, and two uploads
  /// racing on a school's connection is how one of them silently loses.
  String? _uploading;

  /// Children whose picture landed during THIS sitting. `version` comes off
  /// the read and a fresh upload does not know its own new number without
  /// asking again — a round trip per child over a roll of forty. So the row
  /// says "filed just now" instead of a stale "v1".
  final _justFiled = <String>{};

  final _picker = ImagePicker();

  @override
  void initState() {
    super.initState();
    _app.addListener(_onApp);
    _boot();
  }

  @override
  void dispose() {
    _app.removeListener(_onApp);
    for (final c in _ctl.values) {
      c.dispose();
    }
    for (final n in _nodes.values) {
      n.dispose();
    }
    for (final c in _remarkCtl.values) {
      c.dispose();
    }
    super.dispose();
  }

  /// The year chip lives in this screen's own header, so a change of year has
  /// to reach the pickers — otherwise the class list stays on the year it was
  /// built for and every save lands in the wrong session.
  void _onApp() {
    if (!mounted) return;
    if (_app.activeYearId != _loadedYear) _boot();
  }

  /* ======================================================================== */
  /* Loading                                                                  */
  /* ======================================================================== */

  Future<void> _boot() async {
    setState(() {
      _booting = true;
      _bootError = null;
    });

    // The grants decide what `wholeSchool` means, so the scope cannot be
    // resolved before they have answered. Normally the splash has already done
    // this; a deep link from a notification has not.
    if (_app.session != null && !_app.permsLoaded) {
      await _app.loadPermissions();
    }

    final year = _app.activeYear?.id ?? '';
    try {
      final scope = await ExamEntry.loadScope();
      final pickers = await ExamEntry.loadPickers(year, scope);
      if (!mounted) return;

      setState(() {
        _scope = scope;
        _loadedYear = _app.activeYearId;
        _classes = pickers.classes;
        _terms = pickers.terms;
        _exams = pickers.exams;
        _mappedCounts = const {};
        _sections = const [];
        _offered = const [];
        _classId = null;
        _sectionId = null;
        _termId = null;
        _examId = null;
        _booting = false;
        _clearTabs();
        _clearRemarks();
      });

      // The class, taken rather than demanded when there is only one it could
      // be. A subject teacher scoped to a single class was still being asked
      // which class — from a list with one entry on it.
      if (_classes.length == 1) await _pickClass(_classes.first.id);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _booting = false;
        _bootError = '$e';
      });
    }
  }

  Future<void> _pickClass(String id) async {
    setState(() {
      _classId = id;
      _sectionId = null;
      _sections = const [];
      _offered = const [];
      _clearTabs();
      // The class changed, not the assessment — so the voice the teacher
      // answered stands, and only the roll underneath it is thrown away.
      _clearRemarks(keepVoice: true);
    });

    final sections = await ExamEntry.sectionsOf(id);
    final counts = await ExamEntry.mappedCounts(id, [for (final e in _exams) e.id]);
    if (!mounted) return;
    setState(() {
      _sections = sections;
      _mappedCounts = counts;
      /*
        The section is deliberately NOT auto-picked, even when the class has
        exactly one.

        The class above is, because `keyableClassIds` already knows the answer.
        A section is different: picking one narrows the roll by `section_id`,
        and a class whose children carry a null `section_id` — which is every
        class that was set up before sections were — would come back with an
        EMPTY roll under a filter nobody chose. The whole class is the superset
        and is always right; narrowing is one tap away.
      */
    });
    if (_examId != null) await _loadSubjects();
    /*
      And the remarks roll, because the class is WHOSE remarks these are.

      This step was missing. `_ensureRemarks` was wired to the assessment
      picker alone, so picking a class after an assessment left `_voices`
      empty from the clear above and the half rendered "This assessment
      collects no remarks" — a client-side state bug worded as the school's
      configuration. It runs after the subjects on purpose: a subject
      teacher's voice is filed against the open TAB, which does not exist
      until `_loadSubjects` has opened one.
    */
    await _ensureRemarks();
  }

  Future<void> _loadSubjects() async {
    final classId = _classId;
    final examId = _examId;
    final year = _app.activeYear?.id ?? '';
    if (classId == null || examId == null || year.isEmpty) return;

    setState(() {
      _subjectsLoading = true;
      _offered = const [];
      _clearTabs();
    });

    try {
      final all = await ExamEntry.loadSubjects(
        examId: examId,
        classId: classId,
        sessionId: year,
        scope: _scope,
      );
      if (!mounted) return;

      /*
        Only the subjects this person actually holds, and only those whose own
        section agrees with the filter above.

        Hiding rather than locking is the school's own answer: a mark a teacher
        may not change is usually one they have no business reading either. The
        web board made the same change for the same reason — a subject teacher
        of Mathematics was meeting nine tabs, eight of them locked, with other
        people's children's marks legible inside them.
      */
      final offered = [
        for (final o in all)
          if (o.keyable &&
              (o.fixedSectionId == null ||
                  _sectionId == null ||
                  o.fixedSectionId == _sectionId))
            o,
      ];

      setState(() {
        _offered = offered;
        _subjectsLoading = false;
      });

      for (final o in offered.take(_autoOpen)) {
        await _openSubject(o.value);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _subjectsLoading = false;
        _boardErrors['*'] = '$e';
      });
    }
  }

  /// Open one subject as a tab, and load its board.
  Future<void> _openSubject(String value) async {
    final classId = _classId;
    final examId = _examId;
    final option = _offered.where((s) => s.value == value).firstOrNull;
    if (classId == null || examId == null || option == null) return;
    if (_chosen.contains(value)) return;
    if (_chosen.length >= _tabLimit) {
      _toast('$_tabLimit subjects are already open — close one first.');
      return;
    }

    setState(() {
      _chosen = [..._chosen, value];
      _wanted ??= value;
      _loadingBoards.add(value);
      _boardErrors.remove(value);
    });

    try {
      final board = await ExamEntry.loadBoard(
        examId: examId,
        classId: classId,
        option: option,
        sectionId: _sectionId,
      );
      if (!mounted) return;
      setState(() {
        _boards[value] = board;
        _loadingBoards.remove(value);
        if (board.columns.isNotEmpty) _columns[value] = board.columns.first.id;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingBoards.remove(value);
        _boardErrors[value] = '$e';
      });
    }
  }

  /// Close a tab, taking its draft with it — after asking, if it holds work.
  Future<void> _closeSubject(String value) async {
    final unsaved = _unsavedIn(value);
    if (unsaved > 0) {
      final go = await _confirmDiscard(unsaved);
      if (!go) return;
    }
    setState(() {
      _chosen = [..._chosen]..remove(value);
      _boards.remove(value);
      _drafts.remove(value);
      _columns.remove(value);
      _boardErrors.remove(value);
      _disposeBoxesOf(value);
      if (_wanted == value) _wanted = _chosen.firstOrNull;
    });
  }

  /// Re-read one subject after a write.
  ///
  /// Read back rather than patching what is on screen: the save may have
  /// REMOVED rows as well as written them, and a count taken off the payload
  /// says "47 saved" whether forty-seven rows moved or none did.
  Future<void> _reloadBoard(String value) async {
    final classId = _classId;
    final examId = _examId;
    final option = _offered.where((s) => s.value == value).firstOrNull;
    if (classId == null || examId == null || option == null) return;

    setState(() {
      _loadingBoards.add(value);
      _drafts.remove(value);
      _disposeBoxesOf(value);
    });

    try {
      final board = await ExamEntry.loadBoard(
        examId: examId,
        classId: classId,
        option: option,
        sectionId: _sectionId,
      );
      if (!mounted) return;
      setState(() {
        _boards[value] = board;
        _loadingBoards.remove(value);
        if (board.columns.isNotEmpty &&
            !board.columns.any((col) => col.id == _columns[value])) {
          _columns[value] = board.columns.first.id;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingBoards.remove(value);
        _boardErrors[value] = '$e';
      });
    }
  }

  void _clearTabs() {
    _chosen = [];
    _boards.clear();
    _drafts.clear();
    _columns.clear();
    _boardErrors.clear();
    _wanted = null;
    for (final c in _ctl.values) {
      c.dispose();
    }
    for (final n in _nodes.values) {
      n.dispose();
    }
    _ctl.clear();
    _nodes.clear();
  }

  void _disposeBoxesOf(String value) {
    final prefix = '$value|';
    for (final key in _ctl.keys.where((k) => k.startsWith(prefix)).toList()) {
      _ctl.remove(key)?.dispose();
    }
    for (final key in _nodes.keys.where((k) => k.startsWith(prefix)).toList()) {
      _nodes.remove(key)?.dispose();
    }
  }

  /// Throw away the remarks half's state.
  ///
  /// `keepVoice` holds on to the voice LIST and the chosen one, for the two
  /// filters that change WHOSE remarks are on screen without changing which
  /// field they go into: class and section. The voices an assessment collects
  /// are the assessment's, so narrowing to a section must not un-answer
  /// question six — it did, and left the half showing "This assessment
  /// collects no remarks" about an assessment collecting three. A change of
  /// assessment clears them, because a different one may collect none of them.
  void _clearRemarks({bool keepVoice = false}) {
    if (!keepVoice) {
      _voices = const [];
      _voiceKey = null;
    }
    _remarks = const [];
    _phrases = const [];
    _bankFor = null;
    _justFiled.clear();
    for (final c in _remarkCtl.values) {
      c.dispose();
    }
    _remarkCtl.clear();
    _remarkBase.clear();
  }

  /* ---- remarks ----------------------------------------------------------- */

  /// Fetch the remarks roll if this half is the one on screen and the five
  /// answers are far enough along to have a roll at all.
  ///
  /// The lazy fetch used to live only in the Marks/Remarks toggle's `onTap`,
  /// which was sound while the toggle was the ONLY way into this half. It is
  /// not any more: `/staff/remarks` opens here directly, and a teacher who
  /// came through the Exams list rather than through the toggle would pick a
  /// class and an assessment and be shown an empty roll for ever.
  Future<void> _ensureRemarks() async {
    if (_half != ExamHalf.remarks) return;
    if (_classId == null || _exam == null) return;
    if (_remarksLoading || _remarks.isNotEmpty) return;
    await _loadRemarks();
  }

  Future<void> _loadRemarks() async {
    final classId = _classId;
    final exam = _exam;
    if (classId == null || exam == null) {
      setState(() => _remarks = const []);
      return;
    }

    setState(() {
      _remarksLoading = true;
      _remarksError = null;
    });

    try {
      if (_voices.isEmpty) {
        final voices = await ExamEntry.loadVoices(exam.remarkTypes);
        if (!mounted) return;
        setState(() {
          _voices = voices;
          /*
            The voice, defaulted to one that can be written without a sixth
            answer. NOT simply the first: `remark_types` defaults to all three
            in order, so the first is always `subject_teacher` — the one voice
            that needs a subject, and the one an assessment with no subject map
            for this class cannot collect at all.
          */
          _voiceKey ??= voices
                  .where((v) => !v.isImage && v.key != 'subject_teacher')
                  .firstOrNull
                  ?.key ??
              voices.where((v) => !v.isImage).firstOrNull?.key ??
              // A school that collects nothing but pictures still has to land
              // somewhere; defaulting to none left the half on an empty state.
              voices.firstOrNull?.key;
        });
      }

      final voice = _voice;
      if (voice == null) {
        if (!mounted) return;
        setState(() {
          _remarks = const [];
          _remarksLoading = false;
        });
        return;
      }

      final rows = await ExamEntry.loadRemarks(
        examId: exam.id,
        classId: classId,
        voiceKey: voice.key,
        sectionId: _sectionId,
        subjectMapId: voice.needsSubject ? _activeMapId : null,
        isImage: voice.isImage,
      );
      // A picture field has no phrase bank to offer — there are no sentences
      // to pick from, and the read would cost a round trip to learn that.
      final phrases = voice.isImage
          ? const <String>[]
          : await ExamEntry.loadPhrases(classId: classId, remarkType: voice.key);
      if (!mounted) return;

      for (final c in _remarkCtl.values) {
        c.dispose();
      }
      _remarkCtl.clear();
      _remarkBase.clear();
      // Skipped for a picture field: `text` is a storage path there, and a
      // TextEditingController holding an object address is a box nobody draws
      // and an "unsaved" count nobody can act on.
      if (!voice.isImage) {
        for (final row in rows) {
          _remarkCtl[row.studentId] = TextEditingController(text: row.text);
          _remarkBase[row.studentId] = row.text;
        }
      }
      _justFiled.clear();

      setState(() {
        _remarks = rows;
        _phrases = phrases;
        _remarksLoading = false;
        _bankFor = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _remarksLoading = false;
        _remarksError = '$e';
      });
    }
  }

  /* ======================================================================== */
  /* Reading the state                                                        */
  /* ======================================================================== */

  AssessmentOpt? get _exam => _exams.where((e) => e.id == _examId).firstOrNull;

  /// "Grade 6 B", for a bell that has to say what is waiting on somebody.
  ///
  /// The web builds the same string from the batch's own class and section
  /// (`describeBatch`); here the filter bar already holds both names, so it is
  /// read off the screen rather than fetched again.
  String get _rollLabel {
    final parts = [
      _classes.where((k) => k.id == _classId).firstOrNull?.name ?? '',
      _sections.where((s) => s.id == _sectionId).firstOrNull?.name ?? '',
    ].where((p) => p.isNotEmpty);
    return parts.isEmpty ? 'this class' : parts.join(' ');
  }
  RemarkVoice? get _voice => _voices.where((v) => v.key == _voiceKey).firstOrNull;

  /// The tab actually SHOWN.
  ///
  /// Derived, not stored. Closing a tab leaves `_wanted` naming something that
  /// is no longer on screen, and correcting that in a callback means a frame
  /// showing nothing — so it falls back during build instead, and there is
  /// never a paint where the selection is wrong.
  String? get _active => _chosen.contains(_wanted) ? _wanted : _chosen.firstOrNull;

  SubjectOpt? _optionOf(String? value) =>
      value == null ? null : _offered.where((s) => s.value == value).firstOrNull;

  /// The chosen subject's MAPPING, which is what a subject-teacher remark is
  /// filed against. A whole-paper subject has none, so the voice cannot be
  /// written for it — see the note the remarks half shows.
  String? get _activeMapId {
    final option = _optionOf(_active);
    return option != null && option.mapped ? option.id : null;
  }

  /// The assessments offered, narrowed by the term filter and ranked the way a
  /// teacher wants them: open first, then not-yet-open, then closed.
  List<AssessmentOpt> get _examChoices {
    final list = [
      for (final e in _exams)
        if (_termId == null || e.termId == _termId) e,
    ];
    int rank(AssessmentOpt e) => e.open ? 0 : (e.status == 'draft' ? 1 : 2);
    return [...list]..sort((a, b) => rank(a).compareTo(rank(b)));
  }

  MarkColumn? _columnOf(String value) {
    final board = _boards[value];
    if (board == null) return null;
    return board.columns.where((col) => col.id == _columns[value]).firstOrNull ??
        board.columns.firstOrNull;
  }

  /// A column's cell as it stands — the draft if it has been touched, what was
  /// read otherwise.
  MarkCell _cell(String value, String studentId, String columnId) {
    final drafted = _drafts[value]?[studentId]?[columnId];
    if (drafted != null) return drafted;
    return _boards[value]?.cell(studentId, columnId) ?? MarkCell();
  }

  MarkCell _editable(String value, String studentId, String columnId) {
    final existing = _drafts[value]?[studentId]?[columnId];
    if (existing != null) return existing;
    final copy = (_boards[value]?.cell(studentId, columnId) ?? MarkCell()).copy();
    ((_drafts[value] ??= {})[studentId] ??= {})[columnId] = copy;
    return copy;
  }

  /// Whether this subject may be changed, and why not when it may not.
  ///
  /// Several different reasons, each with its own sentence. "Read only" with no
  /// explanation is how a teacher concludes the app is broken and keys the
  /// sheet into the web instead.
  ///
  /// ── Why `remarks` is a parameter and not a second method ─────────────────
  /// The two halves share most of this list — the closed year, the `exams`
  /// grant, a locked assessment, a published one, a subject that is not yours
  /// — and sharing it is how the sentences stay identical. They differ on
  /// exactly two clauses, and this screen used to apply the MARKS answer to
  /// both:
  ///
  ///   • `draft`. A remark does not need the assessment opened for marks.
  ///     `guard_exam_remarks_locked` (0570) refuses `locked` and `published`
  ///     and nothing else, and the web passes
  ///     `canEdit={… status !== 'locked' && status !== 'published'}` — so
  ///     writing remarks ahead of the office opening the assessment, which is
  ///     a normal order of work for a reporting round, was possible at a
  ///     browser and refused on the phone. Worse, the sentence told the
  ///     teacher to get the assessment opened for an act that does not need
  ///     it.
  ///   • the mark BATCH. `exam_mark_batches.status` is the marks workflow and
  ///     has nothing to do with a card's prose: the web gates remarks on the
  ///     year, the grant and `exams.status` only, and `exam_may_remark` knows
  ///     nothing about batches. Applying it here stopped a subject teacher's
  ///     remark the moment that subject's marks were approved — i.e. at
  ///     exactly the point in the cycle when remarks are being written.
  String? _readOnlyWhy(String? value, {bool remarks = false}) {
    final exam = _exam;
    /*
      Deliberately NOT `board == null -> null`.

      The first four reasons are the ASSESSMENT's, and the remarks half reaches
      this with no board at all: a class teacher's voice needs no subject, so
      nothing has been loaded. Requiring a board here left a published
      assessment's remarks looking editable, with the refusal arriving from the
      database one save later.
    */
    if (exam == null) return null;

    /*
      The YEAR, before anything else — and in that order because the web asks
      in that order: `requirePage('exams', 'edit')` tests the lock before it
      tests the grant (`src/lib/auth/session.ts`), so a teacher who has
      switched the chip to a closed year reads the same sentence here as there.

      This had no year clause at all. The header's own year switcher offers
      past years and labels them "Closed — a record only", switching to one
      re-boots these pickers for that year, and everything below tests the
      grant, `exams.status`, `board.keyable` and the batch — so the boxes were
      live, Save worked, and the write landed in a year the school had closed.
      The database is no backstop either: its guards read `exams.status`, so a
      past-year assessment still marked open accepts the row. A report card
      already sent home could be re-keyed from a phone.
    */
    final closedYear = _app.yearReadOnlyWhy('exams');
    if (closedYear != null) return closedYear;

    if (!_app.can('exams', 'edit')) {
      return 'Your login may open Examinations but not change it, so this is a '
          'read-only view. The office grants editing under Settings → Roles.';
    }
    // Marks only. See the note above: a remark may be written on a draft, and
    // both the web and 0570's guard allow it.
    if (exam.status == 'draft' && !remarks) {
      return '${exam.name} has not been opened for marks yet, so nothing can be '
          'keyed against it. The office opens an assessment from the web.';
    }
    if (exam.status == 'locked') {
      return 'Entry for ${exam.name} is locked — marks can be read here, not '
          'changed. Re-open it from the web first.';
    }
    if (exam.status == 'published') {
      return '${exam.name} has been published, so its marks are final. A '
          'published exam refuses marks: re-open, write, re-publish.';
    }

    // Everything below is about the SUBJECT on screen, so it needs one.
    final board = value == null ? null : _boards[value];
    if (board == null) return null;
    if (!board.keyable) {
      return 'This subject is not yours to key. You are offered the subjects the '
          'timetable gives you, and the whole sheet for a class you are class '
          'teacher of.';
    }
    // The mark batch belongs to the marks half alone — see the note above.
    if (!remarks) {
      if (board.batchStatus == 'approved') {
        return 'These marks have been approved and can no longer be changed. An '
            'approver unlocks the batch from Mark approvals.';
      }
      if (board.batchStatus == 'locked') {
        return 'This batch is locked. An approver unlocks it from Mark approvals.';
      }
    }
    return null;
  }

  bool _lockedFor(String? value) => _readOnlyWhy(value) != null;

  /// How many cells in this subject differ from what was read.
  int _unsavedIn(String value) {
    final board = _boards[value];
    final draft = _drafts[value];
    if (board == null || draft == null) return 0;
    var count = 0;
    for (final student in draft.entries) {
      for (final cell in student.value.entries) {
        if (!board.cell(student.key, cell.key).same(cell.value)) count++;
      }
    }
    return count;
  }

  int get _totalUnsaved => _chosen.fold(0, (sum, value) => sum + _unsavedIn(value));

  List<String> get _dirtyTabs =>
      [for (final value in _chosen) if (_unsavedIn(value) > 0) value];

  /// How many children have something against every column of this subject —
  /// the draft-aware [SubjectBoard.keyedRows], so it follows the keystrokes.
  ///
  /// Only Submit reads this. What the chips and the header sentence show is
  /// [_startedRows], because that is what the web means by "keyed".
  int _completeRows(String value) {
    final board = _boards[value];
    if (board == null) return 0;
    return board.roll
        .where((r) => board.columns.every((col) => _cell(value, r.studentId, col.id).keyed))
        .length;
  }

  /// How many children have something against at least one column — the
  /// draft-aware [SubjectBoard.startedRows].
  ///
  /// This is the figure under the word "keyed", because it is the web's own
  /// definition (`marks-entry.ts`: a roll counts as keyed when ANY activity
  /// has something). The chips used to show the every-column count, so a
  /// teacher half way through a three-column subject read "0 of 40 keyed" on
  /// the phone and "40 of 40 keyed" in the browser for the same marks.
  int _startedRows(String value) {
    final board = _boards[value];
    if (board == null) return 0;
    return board.roll
        .where((r) => board.columns.any((col) => _cell(value, r.studentId, col.id).keyed))
        .length;
  }

  /// How many have something against the column on screen.
  int _keyedInColumn(String value) {
    final board = _boards[value];
    final column = _columnOf(value);
    if (board == null || column == null) return 0;
    return board.roll.where((r) => _cell(value, r.studentId, column.id).keyed).length;
  }

  /// How many children have something against the chosen voice.
  ///
  /// A picture field is counted off the ROW — its `text` is the stored path and
  /// there is no editor in front of it. A prose one is counted off the
  /// controller, so a sentence typed and not yet saved still counts as written.
  int get _writtenRemarks => _voice?.isImage == true
      ? _remarks.where((r) => r.text.trim().isNotEmpty).length
      : _remarks
          .where((r) => (_remarkCtl[r.studentId]?.text ?? '').trim().isNotEmpty)
          .length;

  /// Nothing is ever unsaved on a picture field — every upload files itself.
  int get _unsavedRemarks => _voice?.isImage == true
      ? 0
      : _remarks
          .where((r) =>
              (_remarkCtl[r.studentId]?.text ?? '').trim() !=
              (_remarkBase[r.studentId] ?? '').trim())
          .length;

  /// The subject total so far, said the way the engine would say it.
  ///
  /// The arithmetic is `SubjectBoard.totalFor` — the engine's own rule, which
  /// this used to spell out here as `sum(marks) / sum(max)` over the columns.
  /// That ignored `converts_to`, `calc_included` and `calc_method`, so a
  /// school that scales a component, excludes one, or keeps the best two of
  /// three read one figure on the phone and another on the report card. What
  /// is left here is the SENTENCE, not the sum.
  String? _markLabel(String value, String studentId) {
    final board = _boards[value];
    if (board == null) return null;

    final numeric = [for (final col in board.columns) if (col.numeric) col];
    if (numeric.isEmpty) {
      final grades = [
        for (final col in board.columns)
          if ((_cell(value, studentId, col.id).grade ?? '').isNotEmpty)
            _cell(value, studentId, col.id).grade!,
      ];
      return grades.isEmpty ? null : grades.join(' · ');
    }

    // Read through the draft, so the figure follows the keystrokes rather than
    // what is on file — which is the whole reason it is worked out here.
    final total = board.totalFor((columnId) => _cell(value, studentId, columnId));
    if (total == null) return null;
    return '${ExamEntry.tidy(total.obtained)}/${ExamEntry.tidy(total.outOf)}';
  }

  /* ======================================================================== */
  /* Saving                                                                   */
  /* ======================================================================== */

  void _toast(String text, {bool bad = false}) {
    if (!mounted) return;
    final c = context.sr;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(text),
      backgroundColor: bad ? c.tone[Tone.destructive] : null,
      duration: Duration(seconds: bad ? 6 : 3),
    ));
  }

  /// Nothing on this screen throws away an unsaved draft without asking — the
  /// web arms `beforeunload` for the same reason, and a filter change there is
  /// a client navigation that `beforeunload` does not cover.
  Future<bool> _confirmDiscard(int unsaved) async {
    final c = context.sr;
    final go = await showDialog<bool>(
      context: context,
      builder: (sheet) => AlertDialog(
        backgroundColor: c.card,
        title: const Text('Throw away unsaved marks?',
            style: TextStyle(fontSize: 16.5, fontWeight: FontWeight.w700)),
        content: Text(
          '$unsaved mark${unsaved == 1 ? '' : 's'} '
          '${unsaved == 1 ? 'has' : 'have'} been keyed and not saved. Changing '
          'this loses ${unsaved == 1 ? 'it' : 'them'}.',
          style: TextStyle(fontSize: 13, height: 1.45, color: c.muted),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(sheet).pop(false),
            child: Text('Keep keying', style: TextStyle(color: c.muted)),
          ),
          TextButton(
            onPressed: () => Navigator.of(sheet).pop(true),
            child: Text('Throw away',
                style: TextStyle(
                    color: c.tone[Tone.destructive], fontWeight: FontWeight.w600)),
          ),
        ],
      ),
    );
    return go ?? false;
  }

  /// A filter change clears every tab, so it asks once for the lot.
  Future<bool> _confirmFilterChange() async {
    final unsaved = _totalUnsaved;
    if (unsaved == 0) return true;
    return _confirmDiscard(unsaved);
  }

  Future<void> _save(String value) async {
    final board = _boards[value];
    if (board == null || _saving.contains(value)) return;
    final changed = _unsavedIn(value);
    if (changed == 0) {
      _toast('Nothing has changed in ${board.option.subjectName} since the last save.');
      return;
    }

    setState(() => _saving.add(value));
    final result = await ExamEntry.saveMarks(
      board: board,
      draft: _drafts[value] ?? const {},
    );
    if (!mounted) return;
    setState(() => _saving.remove(value));

    if (result.error != null) {
      _toast(result.error!, bad: true);
      return;
    }
    await _reloadBoard(value);

    /*
      The figure is what LANDED, not what was sent.

      This read `'$changed mark(s) saved'`, where `changed` is the number of
      cells the teacher had touched — so a clear the policy silently refused
      (a delete matching no visible row is a success with an empty body) was
      reported as a mark saved. `saveMarks` now counts the rows the database
      handed back, which is what `writeActivityMarks` does on the web and for
      the same reason.

      Both halves are named when they differ, because "4 saved, 2 cleared"
      and "6 saved" are different events to a teacher reading back a sheet.
      `changed` is still the honest word when the two agree.
    */
    final saved = result.saved;
    final cleared = result.cleared;
    final subject = board.option.subjectName;
    if (saved + cleared == 0) {
      /*
        The write went through and changed nothing on file.

        Two ways to get here, and both are worth the same sentence: the cells
        that were sent are already what is stored (a clear of a mark somebody
        else had already removed), or the policy filtered the write out —
        which, being a write that matched no visible row, is reported by
        PostgREST as a success. The board has just been re-read, so the screen
        beside this toast is the truth either way.
      */
      _toast('Nothing changed on file in $subject. The marks here are already '
          'what is stored — or this sheet is not yours to key.');
      return;
    }
    final tally = [
      if (saved > 0) '$saved mark${saved == 1 ? '' : 's'} saved',
      if (cleared > 0) '$cleared cleared',
    ].join(', ');
    _toast('$tally in $subject');
  }

  Future<void> _submit(String value) async {
    final board = _boards[value];
    if (board == null || _saving.contains(value)) return;

    final unsaved = _unsavedIn(value);
    if (unsaved > 0) {
      _toast('Save the $unsaved unsaved mark${unsaved == 1 ? '' : 's'} first.');
      return;
    }

    /*
      Every column filled, before a batch goes for review.

      Deliberately stricter than the web, which gates Submit on there being no
      UNSAVED cells and nothing else (`marks-workflow-bar.tsx`) — so a sheet
      with blanks can be sent for approval there and not here. Kept, because
      the blanks are the expensive kind of mistake: a batch approved with a
      column missing is a card printed with a component scored nought, and the
      approver has no way to see which blanks were meant. The sentence names
      the remedy the module already has — the six presences, one of which is
      Absent — rather than merely refusing.

      Counted off [_completeRows], not the chips' [_startedRows]: the chips
      answer "has this sheet been started", this answers "is it finished".
    */
    final total = board.roll.length;
    final done = _completeRows(value);
    if (done < total) {
      final left = total - done;
      _toast('$left child${left == 1 ? '' : 'ren'} still ${left == 1 ? 'has' : 'have'} '
          'a blank column — mark anyone who missed the paper absent first.');
      return;
    }

    setState(() => _saving.add(value));
    // The scope carries the school's approval policy, which decides who the
    // batch is now waiting on; the labels are the words the bell says, and
    // only this screen knows which class and section it is filtered to.
    final error = await ExamEntry.submitBatch(
      board,
      scope: _scope,
      classLabel: _rollLabel,
      examName: _exam?.name ?? 'this assessment',
    );
    if (!mounted) return;
    setState(() => _saving.remove(value));

    if (error != null) {
      _toast(error, bad: true);
      return;
    }
    await _reloadBoard(value);
    _toast('${board.option.subjectName} sent for review');
  }

  Future<void> _saveRemarks() async {
    final exam = _exam;
    final voice = _voice;
    if (exam == null || voice == null || _savingRemarks) return;

    final changed = [
      for (final r in _remarks)
        if ((_remarkCtl[r.studentId]?.text ?? '').trim() !=
            (_remarkBase[r.studentId] ?? '').trim())
          r,
    ];
    if (changed.isEmpty) {
      _toast('Nothing has changed since the last save.');
      return;
    }

    setState(() => _savingRemarks = true);

    var saved = 0;
    var failed = 0;
    var emptied = 0;
    String? firstError;
    for (final row in changed) {
      final text = (_remarkCtl[row.studentId]?.text ?? '').trim();
      // A sentence rubbed out is not a sentence withdrawn: every save is a new
      // version and the table is the record of what was written, so there is
      // nothing to send for a box that has merely been emptied. Counted rather
      // than passed over in silence — see the toast below.
      if (text.isEmpty) {
        emptied++;
        continue;
      }
      final error = await ExamEntry.saveRemark(
        examId: exam.id,
        studentId: row.studentId,
        remarkType: voice.key,
        text: text,
        subjectMapId: voice.needsSubject ? _activeMapId : null,
      );
      if (error != null) {
        /*
          One refusal does not abandon the rest.

          This used to `break`, so a single row the server would not take — a
          child who is not this teacher's, an assessment published between
          loading the roll and pressing Save — threw away the other
          thirty-nine sentences a teacher had just typed, and they were gone
          from the boxes too once `_loadRemarks()` ran below. The web's
          `saveAll` writes every changed row and then names both halves of a
          partial failure, which is the behaviour worth having: what landed is
          kept, and what did not is reported with the server's own reason.
        */
        failed++;
        firstError ??= error;
        continue;
      }
      saved++;
    }

    if (!mounted) return;
    setState(() => _savingRemarks = false);

    if (failed > 0) {
      _toast(
        saved == 0
            ? firstError!
            : '$saved of ${saved + failed} saved. $failed could not be: '
                '$firstError',
        bad: true,
      );
    } else if (saved == 0 && emptied > 0) {
      /*
        The rule, said out loud.

        Emptying a box and pressing Save used to toast "0 remarks saved" and
        then silently put the old sentence back, which reads as a bug rather
        than as a rule. It IS a rule — `exam_save_remark` refuses a blank and
        the table is the record of what was written — so the only honest thing
        is to say what the box will do instead of leaving the teacher to guess
        from a zero.
      */
      _toast(
        emptied == 1
            ? 'A remark cannot be rubbed out — write the new sentence over it. '
                'The one on file is unchanged.'
            : 'A remark cannot be rubbed out — write the new sentence over it. '
                'The $emptied already on file are unchanged.',
        bad: true,
      );
    } else {
      _toast('$saved remark${saved == 1 ? '' : 's'} saved'
          '${emptied == 0 ? '' : ' — $emptied emptied box'
              '${emptied == 1 ? '' : 'es'} left as '
              '${emptied == 1 ? 'it was' : 'they were'}'}');
    }
    await _loadRemarks();
  }

  /* ======================================================================== */
  /* The screen                                                               */
  /* ======================================================================== */

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) => SRScaffold(
        header: PageHead(title: _half.title, sub: _headerSub, glyph: 'exams'),
        dock: staffDock,
        children: _body(c),
      ),
    );
  }

  String get _headerSub {
    if (_booting) return 'Loading what you teach…';
    final parts = <String>[
      if (_classId != null)
        _classes.where((k) => k.id == _classId).firstOrNull?.name ?? 'Class',
      if (_sectionId != null)
        _sections.where((s) => s.id == _sectionId).firstOrNull?.name ?? '',
      if (_exam != null) _exam!.name,
    ].where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) {
      return _scope.wholeSchool
          ? 'Every class in the school'
          : '${_scope.mappedClassCount} class'
              '${_scope.mappedClassCount == 1 ? '' : 'es'} are yours';
    }
    if (_chosen.isNotEmpty) {
      parts.add('${_chosen.length} subject${_chosen.length == 1 ? '' : 's'} open');
    }
    return parts.join(' · ');
  }

  List<Widget> _body(SRColors c) {
    if (_booting) return [const _Skeleton()];

    if (_bootError != null) {
      return [
        _Note(
          tone: Tone.destructive,
          icon: Icons.error_outline,
          title: 'That did not load',
          body: _bootError!,
          action: ('Try again', _boot),
        ),
      ];
    }

    // Two different reasons the class picker can be empty, and telling them
    // apart is the whole value of saying anything. `exam_my_scope()` answers
    // for any signed-in teacher; the class LIST is an ordinary read of
    // `classes`, which answers to a different page key.
    if (_classes.isEmpty) {
      return [
        if (_scope.mappedClassCount > 0)
          const _Note(
            tone: Tone.warning,
            icon: Icons.lock_outline,
            title: 'Your account cannot read the class list',
            body: 'You are mapped to classes, but this login holds no view grant on '
                'Academics, Students or Subjects — so the pickers and the roll come '
                'back empty. Ask the office to add those alongside Examinations.',
          )
        else if (_scope.wholeSchool)
          const _Note(
            tone: Tone.info,
            icon: Icons.school_outlined,
            title: 'This year has no classes yet',
            body: 'Marks are keyed class by class. Create the classes first, then a '
                'term and an assessment — the board fills itself in from there.',
          )
        else
          const _Note(
            tone: Tone.info,
            icon: Icons.assignment_ind_outlined,
            title: 'No class is assigned to you',
            body: 'Marks are keyed by the subject teacher a class is mapped to, or by '
                'that section’s class teacher. Ask the office to map you on '
                'Subject Teacher Mapping, or to set you as a class teacher.',
          ),
      ];
    }

    return [
      _filterBar(c),
      const SizedBox(height: 12),
      // The Marks/Remarks toggle stood here. It was the only way into the
      // remarks half while this screen was the whole module — a toggle
      // halfway down a page called "Mark entry", which is how remarks came
      // to be a feature people had to be told about.
      //
      // The Exams list is the way across now, so the toggle would be a
      // second one: the same two destinations, named differently, one of them
      // always the page you are already on. Each page carries its own
      // questions and its own body and nothing belonging to the other.
      const SizedBox(height: 12),
      ...(_half == ExamHalf.marks ? _marksHalf(c) : _remarksHalf(c)),
    ];
  }

  /* ---- the filter bar, the web's shape ---------------------------------- */

  Widget _filterBar(SRColors c) {
    final className = _classes.where((k) => k.id == _classId).firstOrNull?.name;
    final sectionName = _sections.where((s) => s.id == _sectionId).firstOrNull?.name;
    final termName = _terms.where((t) => t.id == _termId).firstOrNull?.name;
    final exam = _exam;

    /*
      The numbers on the badges, derived rather than counted.

      A running counter incremented as each row renders would make the order
      depend on the order the widgets happen to build in. The sequence of
      questions is a fact about the screen, so it is written down as one —
      the same reasoning `remarks-filters.tsx` gives for its own `order`.
    */
    //
    // And the sequence is the HALF's, not the screen's. "Written by" used to
    // hang off the bottom as a second panel carrying a hard-coded `step: 6`,
    // which only read right if you had counted the five above it. It is the
    // sixth question of ONE list now, and mark entry — which has no such
    // question — never renders it.
    final order = examFilterOrder(_half);
    int step(String key) => order.indexOf(key) + 1;

    return ClipRRect(
      borderRadius: BorderRadius.circular(22),
      child: SRCard(
        padding: EdgeInsets.zero,
        child: Column(children: [
          // The page wears the colour its row in the Exams list wore — green
          // for marks, blue for remarks — so the two pages are told apart at
          // a glance rather than by reading the header.
          _Crown(tone: _panelTone),
          _PanelHead(
            tone: _panelTone,
            icon: Icons.fact_check_outlined,
            // The five answers are shared, but the question is not: a teacher
            // who came in through "Remark entry" being asked whose MARKS they
            // are keying reads as having opened the wrong page.
            title: _half == ExamHalf.marks
                ? 'Whose marks are you keying?'
                : 'Whose remarks are you writing?',
            // The voice card below asks a different question — WHICH remark
            // field, not which children — so it is worded apart from this one.
            hint: _filterSummary,
          ),
          _FilterField(
            step: step('class'),
            label: 'Class',
            value: className,
            answered: _classId != null,
            hint: _classId != null
                ? null
                : (_scope.wholeSchool ? 'Start here' : 'The classes you teach'),
            placeholder: 'Pick a class…',
            onTap: _chooseClass,
          ),
          _FilterField(
            step: step('section'),
            label: 'Section',
            value: sectionName,
            answered: _sectionId != null,
            // `_sections` is empty before a class is chosen as well as when a
            // class really has none, and only the second is worth saying.
            hint: _classId == null
                ? 'Pick a class first'
                : _sections.isEmpty
                    ? 'This class has no sections'
                    : _sectionId != null
                        ? null
                        : 'Every section together',
            placeholder: 'Every section together',
            enabled: _classId != null && _sections.isNotEmpty,
            onTap: _chooseSection,
          ),
          _FilterField(
            step: step('term'),
            label: 'Term',
            value: termName,
            answered: _termId != null,
            hint: _terms.isEmpty
                ? 'This year has no terms'
                : _termId != null
                    ? 'Narrows the assessments below'
                    : 'Every assessment of the year',
            placeholder: 'All terms',
            enabled: _terms.isNotEmpty,
            onTap: _chooseTerm,
          ),
          _FilterField(
            step: step('exam'),
            label: 'Assessment',
            value: exam?.name,
            answered: _examId != null,
            hint: exam == null
                ? (_examChoices.isEmpty
                    ? 'No assessment in this term'
                    : 'Pick the assessment being reported')
                : _classId == null
                    ? exam.stageHint
                    : '${_mappedCounts[exam.id] ?? 0} subject'
                        '${(_mappedCounts[exam.id] ?? 0) == 1 ? '' : 's'} · ${exam.stageWord}',
            hintTone: exam == null
                ? Tone.neutral
                : exam.open
                    ? Tone.success
                    : exam.closed
                        ? Tone.warning
                        : Tone.neutral,
            placeholder: 'Pick an assessment…',
            enabled: _examChoices.isNotEmpty,
            onTap: _chooseExam,
          ),
          _FilterField(
            step: step('subjects'),
            label: 'Subjects',
            value: _chosen.isEmpty
                ? null
                : [
                    for (final value in _chosen)
                      _optionOf(value)?.subjectName ?? 'Subject',
                  ].join(', '),
            answered: _chosen.isNotEmpty,
            hint: _examId == null
                ? 'Pick an assessment first'
                : _subjectsLoading
                    ? 'Looking up your subjects…'
                    : _offered.isEmpty
                        ? 'None of this class’s subjects are yours'
                        : '${_chosen.length} of ${_offered.length} open · '
                            'up to $_tabLimit at once',
            placeholder: 'Whose scripts are in front of you?',
            enabled: _examId != null && _offered.isNotEmpty,
            onTap: _chooseSubjects,
            last: _half == ExamHalf.marks,
          ),
          if (_half == ExamHalf.remarks) _voiceField(step('voice')),
        ]),
      ),
    );
  }

  Tone get _panelTone =>
      _half == ExamHalf.marks ? Tone.brand : Tone.info;

  /// Question six, and only on the remarks half.
  ///
  /// It asks something the five above do not: not WHICH CHILDREN, but which
  /// of the assessment's remark fields these words are going into. Mark entry
  /// has no such question, which is why it is built here rather than in the
  /// shared list.
  Widget _voiceField(int step) {
    final voice = _voice;
    return _FilterField(
      step: step,
      label: 'Written by',
      value: voice?.label,
      answered: voice != null,
      hint: _voices.isEmpty
          ? 'This assessment collects no written remarks'
          : voice == null
              ? 'What the card prints this under'
              : voice.isImage
                  ? 'a picture · one child at a time'
                  : voice.needsSubject
                      ? 'about one subject'
                      : (voice.builtIn
                          ? 'about the child'
                          : 'this school’s own field'),
      placeholder: 'Whose words go on the card?',
      enabled: _voices.isNotEmpty,
      onTap: _chooseVoice,
      last: true,
    );
  }

  String get _filterSummary {
    if (_classId == null) {
      return 'The class and section, then the assessment, then the subjects on '
          'the pile.';
    }
    if (_examId == null) return 'Now the assessment this pile belongs to.';
    if (_chosen.isEmpty) {
      return 'Pick the subjects whose scripts are in front of you — each opens '
          'its own tab.';
    }
    final keyed = _chosen.fold(0, (sum, value) => sum + _startedRows(value));
    final outOf =
        _chosen.fold(0, (sum, value) => sum + (_boards[value]?.roll.length ?? 0));
    return '$keyed of $outOf rolls keyed across '
        '${_chosen.length} subject${_chosen.length == 1 ? '' : 's'}';
  }

  Future<void> _chooseClass() async {
    final picked = await _sheet(
      title: 'Class',
      subtitle: _scope.wholeSchool
          ? 'Every class in the school is yours to key.'
          : 'The classes the timetable gives you, and the ones you are class '
              'teacher of.',
      choices: [
        for (final k in _classes) (id: k.id, label: k.name, hint: null, disabled: false),
      ],
      currentId: _classId,
    );
    if (picked?.id == null || picked!.id == _classId) return;
    if (!await _confirmFilterChange()) return;
    await _pickClass(picked.id!);
  }

  Future<void> _chooseSection() async {
    final picked = await _sheet(
      title: 'Section',
      subtitle: 'The whole class, or one section of it.',
      choices: [
        (id: null, label: 'The whole class', hint: 'every section', disabled: false),
        for (final s in _sections) (id: s.id, label: s.name, hint: null, disabled: false),
      ],
      currentId: _sectionId,
    );
    if (picked == null || picked.id == _sectionId) return;
    if (!await _confirmFilterChange()) return;
    setState(() {
      _sectionId = picked.id;
      _clearTabs();
      // The section narrows the roll; it does not change which field the
      // words go into, so question six keeps its answer.
      _clearRemarks(keepVoice: true);
    });
    if (_examId != null) await _loadSubjects();
    // Narrowing to a section is a different ROLL, and the same navigation on
    // the web re-runs `loadRemarksEntry` over it. Without this the half went
    // blank and blamed the assessment.
    await _ensureRemarks();
  }

  Future<void> _chooseTerm() async {
    final picked = await _sheet(
      title: 'Term',
      subtitle: 'Narrows the assessments below to one term of the year.',
      choices: [
        (id: null, label: 'All terms', hint: 'every assessment', disabled: false),
        for (final t in _terms) (id: t.id, label: t.name, hint: null, disabled: false),
      ],
      currentId: _termId,
    );
    if (picked == null || picked.id == _termId) return;

    // An assessment that is no longer in the list cannot stay chosen — the
    // header would go on naming it over tabs that had been cleared.
    final drops = _exam != null && picked.id != null && _exam!.termId != picked.id;
    if (drops && !await _confirmFilterChange()) return;

    setState(() {
      _termId = picked.id;
      if (drops) {
        _examId = null;
        _offered = const [];
        _clearTabs();
        _clearRemarks();
      }
    });
  }

  Future<void> _chooseExam() async {
    final counts = _mappedCounts;
    final picked = await _sheet(
      title: 'Assessment',
      subtitle: _classId == null
          ? 'Marks belong to an assessment.'
          : 'Open ones first. The count is how many subjects this assessment '
              'has set up for the class you picked.',
      choices: [
        for (final e in _examChoices)
          (
            id: e.id,
            label: e.name,
            hint: _classId == null
                ? e.stageHint
                : (counts[e.id] ?? 0) == 0
                    ? 'no subjects mapped to this class yet · ${e.stageWord}'
                    : '${counts[e.id]} subject'
                        '${counts[e.id] == 1 ? '' : 's'} · ${e.stageWord}',
            disabled: false,
          ),
      ],
      currentId: _examId,
    );
    if (picked?.id == null || picked!.id == _examId) return;
    if (!await _confirmFilterChange()) return;
    setState(() {
      _examId = picked.id;
      _clearRemarks();
    });
    await _loadSubjects();
    await _ensureRemarks();
  }

  /// The subjects, as many as the pile holds.
  ///
  /// A multi-select rather than one answer, because the pile in front of a
  /// class teacher is not one subject — it used to be one navigation per
  /// subject: key English, wait, key Maths, wait.
  Future<void> _chooseSubjects() async {
    final picked = await _multiSheet(
      title: 'Subjects',
      subtitle: 'Each one opens its own tab, with its own draft and its own '
          'Save. Up to $_tabLimit at once.',
      choices: [
        for (final s in _offered)
          (
            id: s.value,
            label: s.subjectName,
            hint: s.mapped
                ? (s.columns == 0
                    ? 'no columns set up yet'
                    : '${s.columns} column${s.columns == 1 ? '' : 's'}')
                : 'one whole paper · out of ${ExamEntry.tidy(s.maxMarks)}',
            disabled: false,
          ),
      ],
      chosen: _chosen,
      limit: _tabLimit,
    );
    if (picked == null) return;

    // Closed first, so a swap does not trip the limit on the way through.
    for (final value in [..._chosen]) {
      if (!picked.contains(value)) await _closeSubject(value);
    }
    for (final value in picked) {
      if (!_chosen.contains(value)) await _openSubject(value);
    }
    if (_half == ExamHalf.remarks && _voice?.needsSubject == true) {
      await _loadRemarks();
    }
  }

  /* ---- the two halves of one sitting ------------------------------------- */

  /* ---- the subject tabs -------------------------------------------------- */

  /// Tapping a subject tab.
  ///
  /// On the marks half this is only a change of which tab is DRAWN: every tab
  /// holds its own board and its own draft, loaded when it was opened, so
  /// there is nothing to read again.
  ///
  /// On the remarks half the open tab is also the answer to "about which
  /// subject?" — `_activeMapId` is what a subject-teacher remark is filed
  /// against, and both the read and the save use it. The tap used to set
  /// `_wanted` and nothing else, so the panel heading immediately re-read as
  /// the NEW subject over the OLD subject's sentences, `_remarkBase` still
  /// held the old text, and editing a row filed Maths's words as the English
  /// remark — a new version (0108) the report card then printed, with nothing
  /// on screen saying the rows were stale. The web cannot drift that way: the
  /// subject is `?subject=` there, changing it is a navigation, and
  /// `loadRemarksEntry` drops every remark whose `subject_map_id` is not the
  /// one asked for. So the roll is re-read here.
  Future<void> _tapTab(String value) async {
    final retargets = _half == ExamHalf.remarks && _voice?.needsSubject == true;
    // `_active`, not `_wanted`: before the first tap `_wanted` is null while
    // the first tab is the one on screen, and tapping it is not a change.
    if (!retargets || value == _active) {
      setState(() => _wanted = value);
      return;
    }
    // The sentences about to be dropped belong to the subject being left, so
    // the same question the voice switcher asks is asked here.
    if (_unsavedRemarks > 0 && !await _confirmDiscard(_unsavedRemarks)) return;
    setState(() => _wanted = value);
    await _loadRemarks();
  }

  /// The chosen subjects, as a strip.
  ///
  /// Each carries what the web's tab carries: the name, the state of the roll
  /// as it stands on the server, a lock when the subject cannot be keyed, and
  /// an unsaved count — which is the only warning anybody gets that a tab they
  /// are not looking at holds work.
  Widget _subjectTabs(SRColors c) {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      SizedBox(
        height: 62,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          itemCount: _chosen.length,
          separatorBuilder: (_, _) => const SizedBox(width: 8),
          itemBuilder: (context, i) {
            final value = _chosen[i];
            final board = _boards[value];
            final option = _optionOf(value);
            final loading = _loadingBoards.contains(value);
            return _TabChip(
              on: value == _active,
              label: option?.subjectName ?? 'Subject',
              hint: loading
                  ? 'loading…'
                  : board == null
                      ? 'did not load'
                      : board.roll.isEmpty
                          ? 'nobody on this roll'
                          : '${_startedRows(value)} of ${board.roll.length} keyed',
              locked: _lockedFor(value),
              unsaved: _unsavedIn(value),
              onTap: () => _tapTab(value),
              onClose: () => _closeSubject(value),
            );
          },
        ),
      ),
      if (_totalUnsaved > 0) ...[
        const SizedBox(height: 7),
        Text(
          '$_totalUnsaved unsaved across ${_dirtyTabs.length} '
          'subject${_dirtyTabs.length == 1 ? '' : 's'}',
          style: TextStyle(
            fontSize: 11.5,
            fontWeight: FontWeight.w600,
            color: c.tone[Tone.warning],
          ),
        ),
      ],
    ]);
  }

  /* ======================================================================== */
  /* Marks                                                                    */
  /* ======================================================================== */

  List<Widget> _marksHalf(SRColors c) {
    if (_classId == null) {
      return [
        const _Note(
          tone: Tone.info,
          icon: Icons.meeting_room_outlined,
          title: 'Which class?',
          body: 'Marks are keyed one class at a time, from the sheet in front of you.',
        ),
      ];
    }
    if (_examId == null) {
      return [
        const _Note(
          tone: Tone.info,
          icon: Icons.fact_check_outlined,
          title: 'Which assessment?',
          body: 'An assessment with no subjects mapped for this class has nothing to '
              'key — pick one that does.',
        ),
      ];
    }
    if (_subjectsLoading) return [const _Skeleton()];

    if (_boardErrors['*'] != null) {
      return [
        _Note(
          tone: Tone.destructive,
          icon: Icons.error_outline,
          title: 'The subjects did not load',
          body: _boardErrors['*']!,
          action: ('Try again', _loadSubjects),
        ),
      ];
    }

    if (_offered.isEmpty) {
      return [
        const _Note(
          tone: Tone.info,
          icon: Icons.menu_book_outlined,
          title: 'None of these subjects are yours',
          body: 'You are shown the subjects the timetable gives you, and the whole '
              'sheet for a class you are class teacher of. If one of these should '
              'be yours, the office sets that on Subject Teacher Mapping.',
        ),
      ];
    }

    if (_chosen.isEmpty) {
      return [
        _Note(
          tone: Tone.info,
          icon: Icons.tab_outlined,
          title: 'Pick the subjects on the pile',
          body: '${_offered.length} subject${_offered.length == 1 ? ' is' : 's are'} '
              'keyable for this roll. Open as many as $_tabLimit at once — each '
              'becomes a tab with its own draft and its own Save.',
          action: ('Pick subjects', _chooseSubjects),
        ),
      ];
    }

    return [
      _subjectTabs(c),
      const SizedBox(height: 12),
      ..._boardFor(c, _active!),
    ];
  }

  List<Widget> _boardFor(SRColors c, String value) {
    if (_loadingBoards.contains(value)) return [const _Skeleton()];

    if (_boardErrors[value] != null) {
      return [
        _Note(
          tone: Tone.destructive,
          icon: Icons.error_outline,
          title: 'That subject did not load',
          body: _boardErrors[value]!,
          action: ('Try again', () => _reloadBoard(value)),
        ),
      ];
    }

    final board = _boards[value];
    if (board == null) return [const _Skeleton()];

    if (board.columns.isEmpty) {
      return [
        _Note(
          tone: Tone.warning,
          icon: Icons.view_column_outlined,
          title: '${board.option.subjectName} has no columns yet',
          body: 'Add the components it is marked out of — Written, Oral, Project — '
              'and the roll gets a box for each. That is set up on the web.',
        ),
      ];
    }

    if (board.roll.isEmpty) {
      return [
        const _Note(
          tone: Tone.info,
          icon: Icons.person_off_outlined,
          title: 'Nobody is on this roll',
          body: 'No active student in this class takes this subject. An optional '
              'subject only lists the children enrolled on it.',
        ),
      ];
    }

    final column = _columnOf(value)!;
    final why = _readOnlyWhy(value);
    final locked = why != null;

    return [
      _progress(c, value, board, column),
      const SizedBox(height: 12),
      /*
        A formula subject, and why the running total is blank.

        0194 totals these in the database — `exam_eval_formula` binds each
        component's converted score and hands the school's own expression to
        Postgres. The phone has no evaluator for it, so the line under each
        child shows nothing rather than a sum the card would contradict, and
        this says so instead of leaving a teacher to wonder.
      */
      if (board.calcMethod == 'custom') ...[
        _Note(
          tone: Tone.info,
          icon: Icons.functions,
          title: '${board.option.subjectName} is totalled by a formula',
          body: 'The school totals this subject with a formula of its own'
              '${(board.customFormula ?? '').isEmpty ? '' : ' — ${board.customFormula}'}'
              ', which is worked out when the marks are saved. No running total '
              'is shown beside a child here, because this screen would have to '
              'guess at it. Everything you key is saved exactly as keyed.',
        ),
        const SizedBox(height: 12),
      ],
      if (board.columns.length > 1) ...[
        _columnStrip(c, value, board),
        const SizedBox(height: 12),
      ],
      if (board.reviewNote != null && board.reviewNote!.isNotEmpty) ...[
        _Note(
          tone: Tone.warning,
          icon: Icons.undo,
          title: 'Sent back',
          body: board.reviewNote!,
        ),
        const SizedBox(height: 12),
      ],
      if (why != null) ...[
        _Note(
          tone: Tone.warning,
          icon: Icons.lock_outline,
          title: 'Read only',
          body: why,
        ),
        const SizedBox(height: 12),
      ],
      SRCard(
        child: Column(children: [
          for (final (i, row) in board.roll.indexed) ...[
            if (i > 0) _hr(c),
            _markRow(c, value, i, row, column, locked),
          ],
        ]),
      ),
      const SizedBox(height: 14),
      _markButtons(c, value, board, locked),
      const SizedBox(height: 10),
      Center(
        child: Text(
          !column.numeric
              ? 'This component is graded, not marked. Tap the box for the scale.'
              // A whole paper has one boolean to hold, so there is nothing to
              // hold the box down for — see `_choosePresence`.
              : column.isPaper
                  ? 'AB marks a child who missed the paper — it is not a zero. A '
                      'whole paper records present or absent and nothing else; '
                      'exempt, medical and malpractice are kept on a subject set '
                      'up with its own components.'
                  : 'AB marks a child who missed the paper — it is not a zero. Hold it '
                      'for exempt, medical and the rest.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
        ),
      ),
    ];
  }

  Widget _progress(SRColors c, String value, SubjectBoard board, MarkColumn column) {
    final total = board.roll.length;
    final done = _keyedInColumn(value);
    final unsaved = _unsavedIn(value);

    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              KLabel(board.columns.length > 1
                  ? '${board.option.subjectName} · ${column.path}'
                  : board.option.subjectName),
              Text(
                '$done / $total entered',
                style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
              ),
            ]),
          ),
          if (unsaved > 0) ...[
            Pill('$unsaved unsaved', tone: Tone.warning, dot: true),
            const SizedBox(width: 7),
          ],
          Pill(
            _batchWord(board.batchStatus),
            tone: switch (board.batchStatus) {
              'approved' || 'locked' => Tone.success,
              'submitted' => Tone.info,
              'sent_back' => Tone.destructive,
              _ => Tone.neutral,
            },
            dot: true,
          ),
        ]),
        const SizedBox(height: 9),
        Meter(value: total == 0 ? 0 : done / total),
        if (column.numeric) ...[
          const SizedBox(height: 7),
          Text(
            'Out of ${ExamEntry.tidy(column.maxMarks)}',
            style: TextStyle(fontSize: 11.5, color: c.faint),
          ),
        ],
      ]),
    );
  }

  String _batchWord(String status) => switch (status) {
        'submitted' => 'Sent for review',
        'sent_back' => 'Sent back',
        'approved' => 'Approved',
        'locked' => 'Locked',
        _ => 'Draft',
      };

  /// The components, as a strip. The web draws a grid; a phone keys one column
  /// at a time, and the strip is what says which one and how far it has got.
  Widget _columnStrip(SRColors c, String value, SubjectBoard board) {
    return SizedBox(
      height: 60,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: board.columns.length,
        separatorBuilder: (_, _) => const SizedBox(width: 8),
        itemBuilder: (context, i) {
          final col = board.columns[i];
          final on = col.id == _columnOf(value)?.id;
          final done =
              board.roll.where((r) => _cell(value, r.studentId, col.id).keyed).length;
          return GestureDetector(
            onTap: () => setState(() => _columns[value] = col.id),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 140),
              padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
              decoration: BoxDecoration(
                gradient: on ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
                color: on ? null : c.card,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: on ? Colors.transparent : c.hairline),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    col.name,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: on ? Colors.white : c.ink,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    col.numeric
                        ? '$done/${board.roll.length} · of ${ExamEntry.tidy(col.maxMarks)}'
                        : '$done/${board.roll.length} · graded',
                    style: TextStyle(
                      fontSize: 10.5,
                      color: on ? Colors.white.withValues(alpha: 0.85) : c.faint,
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _markRow(
    SRColors c,
    String value,
    int i,
    RollRow row,
    MarkColumn column,
    bool locked,
  ) {
    final key = '$value|${row.studentId}|${column.id}';
    final cell = _cell(value, row.studentId, column.id);
    final absent = cell.presence != 'present';
    final code = examPresenceCodes[cell.presence] ?? '';

    final text = _ctl.putIfAbsent(
      key,
      () => TextEditingController(
        text: cell.marks == null ? '' : ExamEntry.tidy(cell.marks!),
      ),
    );
    final node = _nodes.putIfAbsent(key, () => FocusNode());

    final typed = text.text.trim();
    final parsed = double.tryParse(typed);
    final bad =
        typed.isNotEmpty && (parsed == null || parsed < 0 || parsed > column.maxMarks);

    final total = _markLabel(value, row.studentId);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(children: [
        Avatar(row.initials, size: 34, hueShift: i % 3),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
              row.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 13.5,
                fontWeight: FontWeight.w600,
                color: cell.keyed ? c.ink : c.muted,
              ),
            ),
            Text(
              [
                row.rollNo == null ? 'No roll no.' : 'Roll ${row.rollNo}',
                ?total,
              ].join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 11.5, color: c.faint),
            ),
          ]),
        ),
        const SizedBox(width: 8),
        // The state that is not a number, without typing it. Held down, it
        // offers the other four 0201 statuses — exempt, medical, malpractice,
        // not applicable — which a phone has no room to show six of.
        GestureDetector(
          onTap: locked
              ? null
              : () {
                  final draft = _editable(value, row.studentId, column.id);
                  setState(() {
                    if (draft.presence == 'present') {
                      draft.presence = 'absent';
                      draft.marks = null;
                      draft.grade = null;
                      text.text = '';
                    } else {
                      draft.presence = 'present';
                    }
                  });
                },
          onLongPress: locked ? null : () => _choosePresence(value, row, column),
          child: Container(
            width: 36,
            height: 32,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: absent ? c.toneBg[Tone.warning] : c.canvas,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: absent ? Colors.transparent : c.hairline),
            ),
            child: Text(
              code.isEmpty ? 'AB' : code,
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w700,
                color: absent ? c.tone[Tone.warning] : c.faint,
              ),
            ),
          ),
        ),
        const SizedBox(width: 7),
        if (column.numeric)
          SizedBox(
            width: 64,
            child: TextField(
              controller: text,
              focusNode: node,
              enabled: !locked && !absent,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              textInputAction: TextInputAction.next,
              textAlign: TextAlign.center,
              onChanged: (v) {
                final draft = _editable(value, row.studentId, column.id);
                setState(() => draft.marks = double.tryParse(v.trim()));
              },
              onSubmitted: (_) => _next(value, i, column),
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: bad ? c.tone[Tone.destructive] : c.ink,
              ),
              decoration: InputDecoration(
                isDense: true,
                hintText: absent ? code : '–',
                hintStyle: TextStyle(fontSize: 14, color: c.faint),
                filled: true,
                fillColor: bad ? c.toneBg[Tone.destructive] : c.card,
                contentPadding: const EdgeInsets.symmetric(vertical: 9),
                border: _border(c, bad ? c.tone[Tone.destructive]! : c.hairline),
                enabledBorder: _border(c, bad ? c.tone[Tone.destructive]! : c.hairline),
                disabledBorder: _border(c, c.hairline),
                focusedBorder: _border(c, c.brandSolid, width: 1.5),
              ),
            ),
          )
        else
          GestureDetector(
            onTap: locked || absent ? null : () => _chooseGrade(value, row, column),
            child: Container(
              width: 64,
              height: 36,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(11),
                border: Border.all(
                  color: (cell.grade ?? '').isEmpty ? c.hairline : c.brandSolid,
                  width: (cell.grade ?? '').isEmpty ? 1 : 1.5,
                ),
              ),
              child: Text(
                absent ? code : ((cell.grade ?? '').isEmpty ? '–' : cell.grade!),
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: (cell.grade ?? '').isEmpty ? c.faint : c.brandInk,
                ),
              ),
            ),
          ),
      ]),
    );
  }

  /// Enter moves to the next child in the same column, which is how a sheet of
  /// thirty-two gets keyed. Anyone already flagged is stepped over — their box
  /// is disabled and focus would land nowhere.
  void _next(String value, int i, MarkColumn column) {
    final board = _boards[value];
    if (board == null) return;
    for (var j = i + 1; j < board.roll.length; j++) {
      final row = board.roll[j];
      if (_cell(value, row.studentId, column.id).presence != 'present') continue;
      _nodes['$value|${row.studentId}|${column.id}']?.requestFocus();
      return;
    }
    FocusScope.of(context).unfocus();
  }

  Future<void> _choosePresence(String value, RollRow row, MarkColumn column) async {
    final cell = _cell(value, row.studentId, column.id);

    /*
      Only what the row this cell saves into can actually HOLD.

      0201's six statuses live on `exam_activity_marks`, which is what a mapped
      subject's columns write. A whole-paper subject writes `exam_marks`, whose
      only presence column is the boolean `is_absent` — so the synthetic
      `paper` column is offered two.

      This offered all six for every column, and `_saveLegacy` then collapsed
      them: a child keyed EX was saved as AB. That is not a near miss. Absent
      and malpractice score nothing and stay in the denominator; exempt,
      medical and not-applicable come out of it altogether — so an excused
      child was filed as having sat the paper and scored nought, and the
      percentage, the pass/fail and the rank all followed that nought. The
      sheet said EX, the toast said saved, and the reload said AB. The web's
      own whole-paper grid offers a TICK for exactly this reason and spells it
      out: if a surface cannot store the distinction, it must not offer it.
    */
    final offered = column.isPaper ? const ['present', 'absent'] : examPresences;

    final picked = await _sheet(
      title: row.name,
      subtitle: column.isPaper
          ? 'How this child sat ${column.name}. A whole paper is stored as present '
              'or absent — absent scores nothing and stays in the total. Exempt, '
              'medical and malpractice need a subject with its own components.'
          : 'How this child sat ${column.name}. Absent and malpractice score '
              'nothing and stay in the total; the rest come out of it altogether.',
      choices: [
        for (final p in offered)
          (
            id: p,
            label: examPresenceLabels[p] ?? p,
            hint: (examPresenceCodes[p] ?? '').isEmpty
                ? 'the ordinary case'
                : 'prints as ${examPresenceCodes[p]}',
            disabled: false,
          ),
      ],
      currentId: cell.presence,
    );
    if (picked?.id == null) return;
    final draft = _editable(value, row.studentId, column.id);
    setState(() {
      draft.presence = picked!.id!;
      if (draft.presence != 'present') {
        draft.marks = null;
        draft.grade = null;
        _ctl['$value|${row.studentId}|${column.id}']?.text = '';
      }
    });
  }

  Future<void> _chooseGrade(String value, RollRow row, MarkColumn column) async {
    if (column.grades.isEmpty) {
      _toast('${column.name} is graded, but its scale has no grades yet. The '
          'office adds them under Examination settings.');
      return;
    }
    final cell = _cell(value, row.studentId, column.id);
    final picked = await _sheet(
      title: row.name,
      subtitle: '${column.path} · the scale this component resolves to.',
      choices: [
        (id: '', label: 'Not keyed yet', hint: 'clears the grade', disabled: false),
        for (final g in column.grades) (id: g, label: g, hint: null, disabled: false),
      ],
      currentId: cell.grade ?? '',
    );
    if (picked == null) return;
    final draft = _editable(value, row.studentId, column.id);
    setState(() => draft.grade = (picked.id ?? '').isEmpty ? null : picked.id);
  }

  Widget _markButtons(SRColors c, String value, SubjectBoard board, bool locked) {
    final busy = _saving.contains(value);
    // Submit is the KEYER's act, not the approver's — but it only exists where
    // the school has switched approval on. Under `none` the marks a teacher
    // saves are already final, and a button that answers "this school does not
    // use mark approval" is a button that should not be there.
    final canSubmit = _scope.approvalOn &&
        board.option.mapped &&
        !locked &&
        board.batchStatus != 'submitted';

    return Row(children: [
      Expanded(
        flex: canSubmit ? 1 : 2,
        child: BrandButton(
          busy ? 'Saving…' : 'Save ${board.option.subjectName}',
          ghost: canSubmit,
          onTap: locked || busy ? null : () => _save(value),
        ),
      ),
      if (canSubmit) ...[
        const SizedBox(width: 9),
        Expanded(
          flex: 2,
          // The web's words (`marks-workflow-bar.tsx`). "Send back" is the
          // approver's refusal there, so a teacher resubmitting after one
          // was handed the approver's verb.
          child: BrandButton(
            'Submit for approval',
            onTap: busy ? null : () => _submit(value),
          ),
        ),
      ],
    ]);
  }

  /* ======================================================================== */
  /* Remarks                                                                  */
  /* ======================================================================== */

  List<Widget> _remarksHalf(SRColors c) {
    if (_classId == null || _examId == null) {
      return [
        const _Note(
          tone: Tone.info,
          icon: Icons.rate_review_outlined,
          title: 'A remark belongs to an assessment',
          body: 'Pick the class and the assessment above, and the roll opens here '
              'with whatever has already been written on it.',
        ),
      ];
    }

    if (_remarksLoading) return [const _Skeleton()];

    if (_remarksError != null) {
      return [
        _Note(
          tone: Tone.destructive,
          icon: Icons.error_outline,
          title: 'The remarks did not load',
          body: _remarksError!,
          action: ('Try again', _loadRemarks),
        ),
      ];
    }

    final voice = _voice;
    // The voice question used to be the first thing in this body, as a panel
    // of its own. It is question six of the filter list above now, so the
    // body starts at what the answer produced.
    final widgets = <Widget>[];

    if (voice == null) {
      widgets
        ..add(const SizedBox(height: 12))
        ..add(const _Note(
          tone: Tone.warning,
          icon: Icons.rate_review_outlined,
          title: 'This assessment collects no remarks',
          body: 'An assessment names the voices its card prints. The office chooses '
              'them when the assessment is set up.',
        ));
      return widgets;
    }

    /*
      A subject teacher's remark is about ONE subject, so it is filed against
      the subject TAB that is open — the same answer the marks half is using,
      given once. The web asks it again in its own filter; here the tabs
      already hold it, and two controls naming the subject would be two places
      free to disagree.
    */
    if (voice.needsSubject) {
      if (_chosen.isEmpty) {
        widgets
          ..add(const SizedBox(height: 12))
          ..add(_Note(
            tone: Tone.warning,
            icon: Icons.menu_book_outlined,
            title: 'A subject teacher’s remark needs a subject',
            body: 'This voice is about one subject, so the remark is filed against '
                'it. Open the subject above and it becomes the one being written '
                'about.',
            action: ('Pick subjects', _chooseSubjects),
          ));
        return widgets;
      }
      if (_activeMapId == null) {
        widgets
          ..add(const SizedBox(height: 12))
          ..add(_subjectTabs(c))
          ..add(const SizedBox(height: 12))
          ..add(_Note(
            tone: Tone.warning,
            icon: Icons.menu_book_outlined,
            title:
                '${_optionOf(_active)?.subjectName ?? 'That subject'} is a whole paper',
            body: 'It is keyed as one paper against the timetable, which this '
                'assessment never mapped — so a subject remark has nothing to be '
                'filed against. Switch to a mapped subject, or write the class '
                'teacher’s voice instead.',
          ));
        return widgets;
      }
    }

    if (_remarks.isEmpty) {
      widgets
        ..add(const SizedBox(height: 12))
        ..add(const _Note(
          tone: Tone.info,
          icon: Icons.person_off_outlined,
          title: 'Nobody is on this roll',
          body: 'No active student is in this class and section.',
        ));
      return widgets;
    }

    final why = _readOnlyWhy(voice.needsSubject ? _active : null, remarks: true);
    final locked = why != null;
    final total = _remarks.length;

    widgets.addAll([
      // The tabs, so the subject a remark is filed against is visible and
      // switchable without leaving the half.
      if (voice.needsSubject) ...[
        const SizedBox(height: 12),
        _subjectTabs(c),
      ],
      const SizedBox(height: 12),
      SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                KLabel(voice.needsSubject
                    ? '${voice.label} · ${_optionOf(_active)?.subjectName ?? ''}'
                    : voice.label),
                Text(
                  voice.isImage
                      ? '$_writtenRemarks / $total filed'
                      : '$_writtenRemarks / $total written',
                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
                ),
              ]),
            ),
            if (_unsavedRemarks > 0)
              Pill('$_unsavedRemarks unsaved', tone: Tone.warning, dot: true),
          ]),
          const SizedBox(height: 9),
          Meter(value: total == 0 ? 0 : _writtenRemarks / total),
        ]),
      ),
      if (why != null) ...[
        const SizedBox(height: 12),
        _Note(
          tone: Tone.warning,
          icon: Icons.lock_outline,
          title: 'Read only',
          body: why,
        ),
      ],
      const SizedBox(height: 12),
      SRCard(
        child: Column(children: [
          for (final (i, row) in _remarks.indexed) ...[
            if (i > 0) _hr(c),
            if (voice.isImage)
              _imageRow(c, i, row, locked)
            else
              _remarkRow(c, i, row, locked),
          ],
        ]),
      ),
      const SizedBox(height: 14),
      /*
        A picture has no Save button, and that is not an omission.

        Each one files itself the moment it is taken — see `_pickAndUpload`. A
        single Save over forty uploads would mean holding forty photographs in
        memory on a phone and losing the lot to one failure halfway through,
        and the teacher taking them has no way to tell which half landed.
      */
      if (!voice.isImage) ...[
        BrandButton(
          _savingRemarks ? 'Saving…' : 'Save remarks',
          onTap: locked || _savingRemarks ? null : _saveRemarks,
        ),
        const SizedBox(height: 10),
      ],
      Center(
        child: Text(
          voice.isImage
              ? 'Each picture is filed the moment you take it — there is nothing '
                  'to save. A new one replaces the old on the card and keeps it in '
                  'the record.'
              : 'A remark prints on the report card beside the mark. Every save is '
                  'a new version, so an edited sentence replaces the old one on the '
                  'card and keeps it in the record.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
        ),
      ),
    ]);

    return widgets;
  }

  Future<void> _chooseVoice() async {
    final picked = await _sheet(
      title: 'Written by',
      subtitle: 'Only the voices this assessment collects, plus the fields your '
          'school has added of its own.',
      choices: [
        for (final v in _voices)
          (
            id: v.key,
            label: v.label,
            hint: v.isImage
                ? 'a picture · one child at a time'
                : v.needsSubject
                    ? 'about one subject'
                    : (v.builtIn ? 'about the child' : 'your school’s own field'),
            disabled: false,
          ),
      ],
      currentId: _voiceKey,
    );
    if (picked?.id == null || picked!.id == _voiceKey) return;
    if (_unsavedRemarks > 0) {
      final go = await _confirmDiscard(_unsavedRemarks);
      if (!go) return;
    }
    setState(() => _voiceKey = picked.id);
    await _loadRemarks();
  }

  Widget _remarkRow(SRColors c, int i, RemarkEntryRow row, bool locked) {
    final ctl = _remarkCtl.putIfAbsent(
      row.studentId,
      () => TextEditingController(text: row.text),
    );
    final written = ctl.text.trim().isNotEmpty;
    final open = _bankFor == row.studentId;
    // The mark the sentence sits beside on the card — from the subject tab
    // this remark is being filed against, so the figure and the words are
    // about the same paper.
    final active = _active;
    final mark = active == null ? null : _markLabel(active, row.studentId);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 9),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Avatar(row.initials, size: 34, hueShift: i % 3),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                row.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
              ),
              Text(
                [
                  row.rollNo == null ? 'No roll no.' : 'Roll ${row.rollNo}',
                  if (mark != null)
                    '${_optionOf(active)?.subjectName ?? ''} $mark'.trim()
                  else if (active != null)
                    'no mark yet',
                  if (row.version != null) 'v${row.version}',
                ].join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, color: c.faint),
              ),
            ]),
          ),
          if (written) Icon(Icons.check_circle, size: 17, color: c.tone[Tone.success]),
        ]),
        const SizedBox(height: 8),
        TextField(
          controller: ctl,
          enabled: !locked,
          maxLines: 3,
          minLines: 2,
          maxLength: 600,
          style: const TextStyle(fontSize: 12.5),
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            hintText: 'A line for the report card…',
            hintStyle: TextStyle(fontSize: 12.5, color: c.faint),
            counterText: '',
            filled: true,
            fillColor: c.canvas,
            isDense: true,
            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            border: _border(c, c.hairline),
            enabledBorder: _border(c, c.hairline),
            disabledBorder: _border(c, c.hairline),
            focusedBorder: _border(c, c.brandSolid, width: 1.5),
          ),
        ),
        // The school's own bank — 0569. Thirty-two remarks typed from nothing
        // is how the column ends up empty; a bank that only appears while the
        // box is blank is how it ends up unchangeable.
        if (_phrases.isNotEmpty && !locked) ...[
          const SizedBox(height: 7),
          GestureDetector(
            onTap: () => setState(() => _bankFor = open ? null : row.studentId),
            child: Row(children: [
              Icon(open ? Icons.expand_less : Icons.auto_awesome,
                  size: 14, color: c.brandInk),
              const SizedBox(width: 5),
              Text(
                open ? 'Close the phrase bank' : 'Pick from the phrase bank',
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                  color: c.brandInk,
                ),
              ),
            ]),
          ),
          if (open) ...[
            const SizedBox(height: 8),
            Wrap(spacing: 7, runSpacing: 7, children: [
              for (final phrase in _phrases)
                GestureDetector(
                  onTap: () {
                    // Appended, not replaced: a teacher who has written half a
                    // sentence is reaching for the bank to finish it.
                    final existing = ctl.text.trim();
                    ctl.text = existing.isEmpty ? phrase : '$existing $phrase';
                    setState(() => _bankFor = null);
                  },
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8),
                    decoration: BoxDecoration(
                      color: c.card,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: c.hairline),
                    ),
                    child: Text(phrase, style: TextStyle(fontSize: 11.5, color: c.ink)),
                  ),
                ),
            ]),
          ],
        ],
      ]),
    );
  }

  /* ---- a remark that is a picture — 0367's `image` fields ---------------- */

  /// One child's picture: what is filed, and the two ways to replace it.
  ///
  /// ── Why this is a row and not a grid of frames ────────────────────────────
  /// The web draws a grid, because a teacher filling forty of these is
  /// checking that the right drawing is against the right child and that check
  /// is made by LOOKING. A phone cannot show enough frames at once for that to
  /// be a sweep of the eye — two columns of thumbnails is scrolling either way
  /// — so the roll keeps the same shape as the prose list, with the thumbnail
  /// big enough to recognise the drawing and tappable for the rest.
  Widget _imageRow(SRColors c, int i, RemarkEntryRow row, bool locked) {
    final filed = row.text.trim().isNotEmpty;
    final busy = _uploading == row.studentId;
    // Another child's upload is in flight, so this row's buttons are stood
    // down rather than queueing a second write behind it.
    final waiting = _uploading != null && !busy;
    final fresh = _justFiled.contains(row.studentId);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Avatar(row.initials, size: 34, hueShift: i % 3),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                row.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
              ),
              Text(
                [
                  row.rollNo == null ? 'No roll no.' : 'Roll ${row.rollNo}',
                  if (busy)
                    'sending…'
                  else if (fresh)
                    'filed just now'
                  else if (!filed)
                    'nothing filed yet'
                  else if (row.url == null)
                    'filed, but the file is missing'
                  else
                    'filed${row.version == null ? '' : ' · v${row.version}'}',
                ].join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 11.5,
                  color: filed && row.url == null ? c.tone[Tone.destructive] : c.faint,
                ),
              ),
            ]),
          ),
          const SizedBox(width: 10),
          _thumb(c, row, busy),
        ]),
        if (!locked) ...[
          const SizedBox(height: 9),
          Row(children: [
            Expanded(
              child: _MiniBtn(
                label: filed ? 'Retake' : 'Camera',
                icon: Icons.photo_camera_outlined,
                enabled: !busy && !waiting,
                onTap: () => _pickAndUpload(row, ImageSource.camera),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _MiniBtn(
                label: filed ? 'Replace' : 'Gallery',
                icon: Icons.photo_library_outlined,
                enabled: !busy && !waiting,
                onTap: () => _pickAndUpload(row, ImageSource.gallery),
              ),
            ),
          ]),
        ],
      ]),
    );
  }

  Widget _thumb(SRColors c, RemarkEntryRow row, bool busy) {
    const side = 54.0;
    Widget frame(Widget child) => Container(
          width: side,
          height: side,
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            color: c.canvas,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: c.hairline),
          ),
          child: child,
        );

    if (busy) {
      return frame(Center(
        child: SizedBox(
          width: 18,
          height: 18,
          child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
        ),
      ));
    }

    final url = row.url;
    if (url == null) {
      // Two different nothings: never filed, and filed against an object that
      // is no longer in the bucket. The second is worth a different glyph —
      // it is the one that needs doing again.
      final broken = row.text.trim().isNotEmpty;
      return frame(Center(
        child: Icon(
          broken ? Icons.broken_image_outlined : Icons.add_photo_alternate_outlined,
          size: 20,
          color: broken ? c.tone[Tone.destructive] : c.faint,
        ),
      ));
    }

    return GestureDetector(
      onTap: () => _viewPicture(row),
      child: frame(Image.network(
        url,
        fit: BoxFit.cover,
        // A signed link can expire mid-sitting (an hour), and a thumbnail that
        // simply vanishes reads as a lost picture. Reloading the half mints
        // new links, which is what the viewer says.
        errorBuilder: (_, _, _) => Center(
          child: Icon(Icons.image_not_supported_outlined, size: 18, color: c.faint),
        ),
        loadingBuilder: (context, child, progress) => progress == null
            ? child
            : Center(
                child: SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2, color: c.hairline),
                ),
              ),
      )),
    );
  }

  /// The drawing, as big as the phone will show it — which is the only way to
  /// check it is the right child's.
  Future<void> _viewPicture(RemarkEntryRow row) async {
    final url = row.url;
    if (url == null) return;
    final c = context.sr;
    await showDialog<void>(
      context: context,
      barrierColor: Colors.black.withValues(alpha: 0.82),
      builder: (sheet) => Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.all(14),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(18),
            child: InteractiveViewer(
              maxScale: 4,
              child: Image.network(
                url,
                fit: BoxFit.contain,
                errorBuilder: (_, _, _) => Container(
                  padding: const EdgeInsets.all(28),
                  color: c.card,
                  child: Text(
                    'That link has expired — reopen the Remarks half to refresh it.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: c.muted),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Text(
            row.name,
            style: const TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: Colors.white,
            ),
          ),
          const SizedBox(height: 10),
          BrandButton('Close', ghost: true, onTap: () => Navigator.of(sheet).pop()),
        ]),
      ),
    );
  }

  /// Take or choose one child's picture, and file it.
  ///
  /// The compression the web does in the browser is done by the picker here:
  /// 1400px on the long edge at 86% quality is `REMARK_IMAGE_COMPRESSION`,
  /// which matters more on a phone than anywhere — the camera's own file is
  /// 4 MB and a report card renders it at 45 mm.
  Future<void> _pickAndUpload(RemarkEntryRow row, ImageSource source) async {
    final exam = _exam;
    final voice = _voice;
    if (exam == null || voice == null) return;
    // `remarks: true`: a picture is a remark, so a draft assessment does not
    // refuse one — the same rule the card above the roll is drawn from.
    if (_readOnlyWhy(null, remarks: true) != null) return;
    // One at a time. The buttons are already stood down, so reaching here
    // means two taps raced.
    if (_uploading != null) return;

    XFile? picked;
    try {
      picked = await _picker.pickImage(
        source: source,
        maxWidth: 1400,
        maxHeight: 1400,
        imageQuality: 86,
      );
    } catch (e) {
      // A refused camera or photo-library permission arrives here, and the
      // platform's own message names which one.
      _toast('That picture could not be opened — $e', bad: true);
      return;
    }
    // Cancelled. Not a failure, and not worth a toast.
    if (picked == null) return;

    setState(() => _uploading = row.studentId);

    try {
      final bytes = await picked.readAsBytes();
      final result = await ExamEntry.uploadRemarkImage(
        examId: exam.id,
        studentId: row.studentId,
        voice: voice,
        bytes: bytes,
      );
      if (!mounted) return;

      if (result.error != null) {
        setState(() => _uploading = null);
        _toast(result.error!, bad: true);
        return;
      }

      setState(() {
        _uploading = null;
        row.text = result.path ?? '';
        row.url = result.url;
        _justFiled.add(row.studentId);
      });
      _toast('${row.name.split(' ').first}’s picture filed');
    } catch (e) {
      if (!mounted) return;
      setState(() => _uploading = null);
      _toast('That picture could not be read — $e', bad: true);
    }
  }

  /* ======================================================================== */
  /* Shared bits                                                              */
  /* ======================================================================== */

  Widget _hr(SRColors c) => Container(height: 1, color: c.hairline);

  OutlineInputBorder _border(SRColors c, Color color, {double width = 1}) =>
      OutlineInputBorder(
        borderRadius: BorderRadius.circular(11),
        borderSide: BorderSide(color: color, width: width),
      );

  /// One picker, for every single-answer question this screen asks.
  ///
  /// A sheet rather than a dropdown because the options carry a second line —
  /// "4 subjects · open for marks" — and a native select on a phone truncates
  /// from the right, which is where the stage word is. That is the same reason
  /// the web groups its assessment list under real `<optgroup>` headings.
  Future<_Choice?> _sheet({
    required String title,
    String? subtitle,
    required List<_Choice> choices,
    String? currentId,
  }) async {
    final c = context.sr;
    return showModalBottomSheet<_Choice>(
      context: context,
      backgroundColor: c.canvas,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
      ),
      builder: (sheet) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(sheet).size.height * 0.75),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            _SheetHead(title: title, subtitle: subtitle),
            Flexible(
              child: ListView.separated(
                shrinkWrap: true,
                padding: const EdgeInsets.fromLTRB(18, 4, 18, 18),
                itemCount: choices.length,
                separatorBuilder: (_, _) => const SizedBox(height: 9),
                itemBuilder: (context, i) => _ChoiceTile(
                  choice: choices[i],
                  selected: choices[i].id == currentId,
                  onTap: () => Navigator.of(sheet).pop(choices[i]),
                ),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  /// The subjects picker: several answers, a running count, and a Done.
  ///
  /// Returns null when dismissed, and the chosen list otherwise — including an
  /// empty one, which is a deliberate "close them all" and must not be read as
  /// "never asked".
  Future<List<String>?> _multiSheet({
    required String title,
    String? subtitle,
    required List<_Choice> choices,
    required List<String> chosen,
    required int limit,
  }) async {
    final c = context.sr;
    final picked = [...chosen];
    return showModalBottomSheet<List<String>>(
      context: context,
      backgroundColor: c.canvas,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
      ),
      builder: (sheet) => StatefulBuilder(
        builder: (sheet2, setSheet) => SafeArea(
          child: ConstrainedBox(
            constraints:
                BoxConstraints(maxHeight: MediaQuery.of(sheet).size.height * 0.8),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              _SheetHead(
                title: title,
                subtitle: subtitle,
                trailing: '${picked.length}/$limit',
              ),
              Flexible(
                child: ListView.separated(
                  shrinkWrap: true,
                  padding: const EdgeInsets.fromLTRB(18, 4, 18, 10),
                  itemCount: choices.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 9),
                  itemBuilder: (context, i) {
                    final choice = choices[i];
                    final on = picked.contains(choice.id);
                    // The limit disables what is NOT already ticked, so the
                    // way out of a full list is always to untick something.
                    final full = !on && picked.length >= limit;
                    return _ChoiceTile(
                      choice: (
                        id: choice.id,
                        label: choice.label,
                        hint: full ? '$limit are already open' : choice.hint,
                        disabled: full,
                      ),
                      selected: on,
                      tick: true,
                      onTap: () => setSheet(() {
                        if (on) {
                          picked.remove(choice.id);
                        } else if (picked.length < limit) {
                          picked.add(choice.id!);
                        }
                      }),
                    );
                  },
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(18, 4, 18, 16),
                child: BrandButton(
                  picked.isEmpty
                      ? 'Close every subject'
                      : 'Open ${picked.length} subject${picked.length == 1 ? '' : 's'}',
                  onTap: () => Navigator.of(sheet).pop(picked),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// One option in a sheet. `id` is null for the option that clears a filter —
/// "All terms", "The whole class" — which is why it is nullable and why the
/// sheet returns the choice rather than the id.
typedef _Choice = ({String? id, String label, String? hint, bool disabled});

/* -------------------------------------------------------------------------- */
/* The filter bar's parts — the web's `grading-ui.tsx`, in Flutter            */
/* -------------------------------------------------------------------------- */

/// The 3px gradient band across the top of a work panel.
///
/// Not decoration: it is how every work screen in this product says "this is a
/// panel with a job", and the examination module's own panels have worn it
/// since the grading UI landed. Glass is for dashboards; work screens get a
/// crown, a tinted chip and a wash.
class _Crown extends StatelessWidget {
  const _Crown({this.tone = Tone.brand});
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      height: 3,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [c.tone[tone]!, c.tone[tone]!.withValues(alpha: 0.15)],
        ),
      ),
    );
  }
}

/// A panel's head band: tinted chip, title, and a line saying what it is for.
class _PanelHead extends StatelessWidget {
  const _PanelHead({
    required this.icon,
    required this.title,
    this.hint,
    this.tone = Tone.brand,
  });

  final IconData icon;
  final String title;
  final String? hint;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [c.toneBg[tone]!.withValues(alpha: 0.75), c.card],
        ),
        border: Border(bottom: BorderSide(color: c.hairline)),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: 32,
          height: 32,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: c.chipTop[tone],
            borderRadius: BorderRadius.circular(10),
          ),
          child: Icon(icon, size: 16, color: c.chipInk[tone]),
        ),
        const SizedBox(width: 11),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
              title,
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
            ),
            if (hint != null) ...[
              const SizedBox(height: 2),
              Text(
                hint!,
                style: TextStyle(fontSize: 11.5, height: 1.35, color: c.muted),
              ),
            ],
          ]),
        ),
      ]),
    );
  }
}

/// One question in the filter bar: a numbered badge, a label, the answer, and
/// a line saying why it cannot be answered yet or what the answer means.
///
/// ── Why the hint line is always there ─────────────────────────────────────
/// Fixed height whether or not there is anything to print, so answering one
/// question does not shunt the others down the page while somebody is reading
/// them. That is `FilterField`'s own rule on the web and it matters more on a
/// phone, where the whole bar is one column and a 15px jump moves the thing
/// under your thumb.
class _FilterField extends StatelessWidget {
  const _FilterField({
    required this.step,
    required this.label,
    required this.value,
    required this.answered,
    required this.hint,
    required this.placeholder,
    required this.onTap,
    this.hintTone = Tone.neutral,
    this.enabled = true,
    this.last = false,
  });

  final int step;
  final String label;
  final String? value;
  final bool answered;
  final String? hint;
  final Tone hintTone;
  final String placeholder;
  final bool enabled;
  final bool last;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = value != null && value!.isNotEmpty;
    return GestureDetector(
      onTap: enabled ? onTap : null,
      behavior: HitTestBehavior.opaque,
      child: Container(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 9),
        decoration: BoxDecoration(
          border: last ? null : Border(bottom: BorderSide(color: c.hairline)),
        ),
        child: Row(children: [
          Container(
            width: 20,
            height: 20,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: answered ? c.brandSolid : c.toneBg[Tone.brand],
              shape: BoxShape.circle,
            ),
            child: Text(
              '$step',
              style: TextStyle(
                fontSize: 11,
                fontWeight: FontWeight.w700,
                color: answered ? Colors.white : c.brandInk,
              ),
            ),
          ),
          const SizedBox(width: 10),
          SizedBox(
            width: 74,
            child: Text(
              label,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w500,
                color: c.muted,
              ),
            ),
          ),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                shown ? value! : placeholder,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13.5,
                  fontWeight: shown ? FontWeight.w600 : FontWeight.w400,
                  color: shown ? c.ink : c.faint,
                ),
              ),
              // Always drawn, even empty — see the note on this class.
              SizedBox(
                height: 15,
                child: Text(
                  hint ?? '',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 11,
                    color: hintTone == Tone.neutral ? c.faint : c.tone[hintTone],
                  ),
                ),
              ),
            ]),
          ),
          if (enabled) Icon(Icons.expand_more, size: 18, color: c.faint),
        ]),
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Tabs and the rest                                                          */
/* -------------------------------------------------------------------------- */

/// One subject tab, carrying what the web's tab carries: the name, the state
/// of the roll, a lock when it cannot be keyed, and the unsaved count — which
/// is the only warning anybody gets that a tab they are not looking at holds
/// a morning's keying.
class _TabChip extends StatelessWidget {
  const _TabChip({
    required this.on,
    required this.label,
    required this.hint,
    required this.locked,
    required this.unsaved,
    required this.onTap,
    required this.onClose,
  });

  final bool on;
  final String label;
  final String hint;
  final bool locked;
  final int unsaved;
  final VoidCallback onTap;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.fromLTRB(13, 8, 8, 8),
        decoration: BoxDecoration(
          gradient: on ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
          color: on ? null : c.card,
          borderRadius: BorderRadius.circular(15),
          border: Border.all(color: on ? Colors.transparent : c.hairline),
        ),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(children: [
                Text(
                  label,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: on ? Colors.white : c.ink,
                  ),
                ),
                if (locked) ...[
                  const SizedBox(width: 5),
                  Icon(
                    Icons.lock_outline,
                    size: 12,
                    color: on ? Colors.white.withValues(alpha: 0.8) : c.faint,
                  ),
                ],
              ]),
              const SizedBox(height: 2),
              Text(
                hint,
                style: TextStyle(
                  fontSize: 10.5,
                  color: on ? Colors.white.withValues(alpha: 0.85) : c.faint,
                ),
              ),
            ],
          ),
          const SizedBox(width: 9),
          if (unsaved > 0)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              decoration: BoxDecoration(
                color: on ? Colors.white : c.tone[Tone.warning],
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                '$unsaved',
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  color: on ? c.brandInk : Colors.white,
                ),
              ),
            )
          else
            Icon(
              Icons.done_all,
              size: 14,
              color: on ? Colors.white.withValues(alpha: 0.6) : c.hairline,
            ),
          // Closing is on the tab, because the alternative is reopening the
          // subjects sheet to untick one.
          GestureDetector(
            onTap: onClose,
            behavior: HitTestBehavior.opaque,
            child: Padding(
              padding: const EdgeInsets.only(left: 4),
              child: Icon(
                Icons.close,
                size: 14,
                color: on ? Colors.white.withValues(alpha: 0.75) : c.faint,
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

/// Marks or Remarks — the two halves of one sitting.
class _MiniBtn extends StatelessWidget {
  const _MiniBtn({
    required this.label,
    required this.icon,
    required this.onTap,
    this.enabled = true,
  });

  final String label;
  final IconData icon;
  final bool enabled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: enabled ? onTap : null,
      behavior: HitTestBehavior.opaque,
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 9),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: enabled ? c.card : c.canvas,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: c.hairline),
        ),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(icon, size: 15, color: enabled ? c.brandInk : c.faint),
          const SizedBox(width: 6),
          Text(
            label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: enabled ? c.ink : c.faint,
            ),
          ),
        ]),
      ),
    );
  }
}

/// The grab handle, title and subtitle every sheet on this screen wears.
class _SheetHead extends StatelessWidget {
  const _SheetHead({required this.title, this.subtitle, this.trailing});
  final String title;
  final String? subtitle;
  final String? trailing;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 10),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration: BoxDecoration(
                color: c.hairline,
                borderRadius: BorderRadius.circular(99),
              ),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: Text(
                title,
                style: const TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.2,
                ),
              ),
            ),
            if (trailing != null) Pill(trailing!, tone: Tone.brand),
          ]),
          if (subtitle != null) ...[
            const SizedBox(height: 3),
            Text(
              subtitle!,
              style: TextStyle(fontSize: 12.5, height: 1.35, color: c.muted),
            ),
          ],
        ],
      ),
    );
  }
}

/// One row in a sheet. A tick when it is a multi-select, a check when it is
/// the single answer currently held.
class _ChoiceTile extends StatelessWidget {
  const _ChoiceTile({
    required this.choice,
    required this.selected,
    required this.onTap,
    this.tick = false,
  });

  final _Choice choice;
  final bool selected;
  final bool tick;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: choice.disabled ? null : onTap,
      behavior: HitTestBehavior.opaque,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(
            color: selected ? c.brandSolid : c.hairline,
            width: selected ? 1.6 : 1,
          ),
        ),
        child: Row(children: [
          if (tick) ...[
            Container(
              width: 20,
              height: 20,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: selected ? c.brandSolid : Colors.transparent,
                borderRadius: BorderRadius.circular(6),
                border: Border.all(
                  color: selected ? c.brandSolid : c.hairline,
                  width: 1.5,
                ),
              ),
              child:
                  selected ? const Icon(Icons.check, size: 14, color: Colors.white) : null,
            ),
            const SizedBox(width: 11),
          ],
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                choice.label,
                style: TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                  color: choice.disabled ? c.faint : c.ink,
                ),
              ),
              if (choice.hint != null)
                Text(choice.hint!, style: TextStyle(fontSize: 11.5, color: c.muted)),
            ]),
          ),
          if (selected && !tick) ...[
            const SizedBox(width: 8),
            Icon(Icons.check_circle, size: 19, color: c.brandSolid),
          ],
        ]),
      ),
    );
  }
}

/// A sentence that explains itself — never a blank area, which reads as the
/// app being broken rather than as a state with a reason.
class _Note extends StatelessWidget {
  const _Note({
    required this.tone,
    required this.icon,
    required this.title,
    required this.body,
    this.action,
  });

  final Tone tone;
  final IconData icon;
  final String title;
  final String body;
  final (String, VoidCallback)? action;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      accent: c.tone[tone],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(icon, size: 18, color: c.tone[tone]),
          const SizedBox(width: 9),
          Expanded(
            child: Text(
              title,
              style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
            ),
          ),
        ]),
        const SizedBox(height: 8),
        Text(body, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
        if (action != null) ...[
          const SizedBox(height: 12),
          BrandButton(action!.$1, ghost: true, onTap: action!.$2),
        ],
      ]),
    );
  }
}

class _Skeleton extends StatelessWidget {
  const _Skeleton();

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    Widget bar(double w, double h) => Container(
          width: w,
          height: h,
          decoration: BoxDecoration(
            color: c.hairline.withValues(alpha: 0.6),
            borderRadius: BorderRadius.circular(7),
          ),
        );
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        bar(140, 13),
        const SizedBox(height: 10),
        bar(220, 11),
        const SizedBox(height: 18),
        for (var i = 0; i < 4; i++) ...[
          Row(children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: c.hairline.withValues(alpha: 0.6),
                borderRadius: BorderRadius.circular(11),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(child: bar(double.infinity, 12)),
            const SizedBox(width: 12),
            bar(52, 28),
          ]),
          const SizedBox(height: 14),
        ],
      ]),
    );
  }
}
