import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'admission_data.dart';
import 'admission_screens.dart';
import 'app_state.dart';
import 'directory_filters.dart';
import 'staff_modules.dart';
import 'record_360.dart';
import 'record_data.dart' show RecordKind;
import 'record_form.dart';
import 'parent_screens.dart' show Meter;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

final _app = AppState.I;

// ═════════════════════════ Students directory ═════════════════════════

/// One student's record, opened from the directory.
///
/// Not a route in `main.dart`: it is pushed with the id it is about, and it
/// is only reachable from a directory that the `students` grant already
/// guards. RLS refuses the row to anybody the grant should not have let in,
/// so the screen cannot become a side door.
class StaffStudentScreen extends StatelessWidget {
  const StaffStudentScreen({super.key, required this.id, required this.name});
  final String id, name;

  // The web's student page, on the phone: dashboard, record and the file's
  // tabs. It falls back to the plain [StudentRecord] by itself when the
  // school's server is older than this app. See record_360.dart.
  @override
  Widget build(BuildContext context) => Student360Screen(id: id, name: name);
}

/// Opens the school's own student form to add a child, then their 360.
/// Offered only to a login whose role may edit students — the web's grant;
/// the server checks it again on save.
Future<void> addStudentFromPhone(BuildContext context) async {
  final id = await Navigator.of(context).push<String>(MaterialPageRoute(
    builder: (_) => const RecordFormScreen(kind: RecordKind.student),
  ));
  if (id == null || !context.mounted) return;
  unawaited(_app.loadStudentDirectory());
  await Navigator.of(context).push(MaterialPageRoute(
    builder: (_) => Student360Screen(id: id, name: ''),
  ));
}

/// The staff twin of [addStudentFromPhone].
Future<void> addStaffFromPhone(BuildContext context) async {
  final id = await Navigator.of(context).push<String>(MaterialPageRoute(
    builder: (_) => const RecordFormScreen(kind: RecordKind.staff),
  ));
  if (id == null || !context.mounted) return;
  unawaited(_app.loadStaffDirectory());
  await Navigator.of(context).push(MaterialPageRoute(
    builder: (_) => Staff360Screen(id: id, name: ''),
  ));
}

class _AddButton extends StatelessWidget {
  const _AddButton({required this.label, required this.onTap});
  final String label;
  final VoidCallback onTap;

  // Filled, as the web's "Add student" / "Add staff" header button is: the
  // one action on the page, not a link beside its title.
  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return FilledButton.icon(
      onPressed: onTap,
      style: FilledButton.styleFrom(
        backgroundColor: c.brandSolid,
        foregroundColor: Colors.white,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        minimumSize: const Size(0, 38),
        visualDensity: VisualDensity.compact,
        textStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
      ),
      icon: const Icon(Icons.add, size: 18),
      label: Text(label),
    );
  }
}

class StaffStudentsScreen extends StatefulWidget {
  const StaffStudentsScreen({super.key});
  @override
  State<StaffStudentsScreen> createState() => _StaffStudentsScreenState();
}

class _StaffStudentsScreenState extends State<StaffStudentsScreen> {
  String q = '';
  Timer? _debounce;
  List<ClassChoice> _classes = const [];

  @override
  void initState() {
    super.initState();
    // A fresh visit starts from the whole roll, as a fresh visit to the web's
    // /students does; the filter lives in AppState only so that reloads made
    // elsewhere (a year switch, a student just added) keep it while here.
    _app.studentFilter = StudentFilter.none;
    WidgetsBinding.instance.addPostFrameCallback(
        (_) => _app.loadStudentDirectory(query: ''));
    _loadClasses();
  }

  Future<void> _loadClasses() async {
    final list = await _app.studentClassChoices();
    if (mounted) setState(() => _classes = list);
  }

  void _apply(StudentFilter f) {
    _app.studentFilter = f;
    _app.loadStudentDirectory(query: q);
  }

  Widget _filters(BuildContext context) {
    final f = _app.studentFilter;
    final sections = sectionsOf(_classes, f.classes);
    const statusLabels = {'active': 'Active', 'inactive': 'Inactive', 'all': 'All statuses'};
    return FilterStrip(
      slots: [
        FilterSlot(
          label: 'Class',
          value: f.classes.isEmpty
              ? null
              : f.classes.length == 1
                  ? f.classes.first
                  : '${f.classes.length} classes',
          enabled: _classes.isNotEmpty,
          onTap: () async {
            final picked = await pickMany(
              context,
              title: 'Class',
              sub: 'Pick one or several.',
              options: [for (final k in _classes) k.name],
              current: f.classes,
            );
            if (picked != null) _apply(f.withClasses(picked));
          },
        ),
        FilterSlot(
          label: 'Section',
          value: f.section,
          enabled: sections.isNotEmpty,
          onTap: () async {
            final picked = await pickOne<String>(
              context,
              title: 'Section',
              anyLabel: 'All sections',
              options: [for (final s in sections) (s, s)],
              current: f.section,
            );
            if (picked != null) _apply(f.withSection(picked.value));
          },
        ),
        FilterSlot(
          label: 'Gender',
          value: f.gender,
          onTap: () async {
            final picked = await pickOne<String>(
              context,
              title: 'Gender',
              anyLabel: 'All genders',
              options: [for (final g in kGenders) (g, g)],
              current: f.gender,
            );
            if (picked != null) _apply(f.withGender(picked.value));
          },
        ),
        FilterSlot(
          label: 'Status',
          value: f.status == 'active' ? null : statusLabels[f.status],
          onTap: () async {
            final picked = await pickOne<String>(
              context,
              title: 'Student status',
              anyLabel: '',
              allowAny: false,
              options: [for (final e in statusLabels.entries) (e.key, e.value)],
              current: f.status,
            );
            if (picked?.value != null) _apply(f.withStatus(picked!.value!));
          },
        ),
        FilterSlot(
          label: 'Admission type',
          value: f.needs == '1'
              ? 'Special needs'
              : f.needs == '0'
                  ? 'Regular'
                  : null,
          onTap: () async {
            final picked = await pickOne<String>(
              context,
              title: 'Admission type',
              anyLabel: 'All admission types',
              options: const [('0', 'Regular admissions'), ('1', 'With special needs')],
              current: f.needs,
            );
            if (picked != null) _apply(f.withNeeds(picked.value));
          },
        ),
      ],
      onClear: f.isDefault ? null : () => _apply(StudentFilter.none),
    );
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  /// A read per keystroke would be a read per keystroke. Wait for the hand
  /// to stop first.
  void _search(String v) {
    setState(() => q = v);
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350),
        () => _app.loadStudentDirectory(query: v));
  }

  static const all = [
    ('AS', 'Aarav Sharma', 'V A · Roll 1 · ADM-2021-0114'),
    ('DK', 'Diya Krishnan', 'V A · Roll 2 · ADM-2021-0118'),
    ('FH', 'Farhan Hussain', 'V A · Roll 3 · ADM-2020-0097'),
    ('IV', 'Ishaan Verma', 'V A · Roll 4 · ADM-2021-0121'),
    ('KN', 'Kavya Nair', 'V A · Roll 5 · ADM-2021-0125'),
    ('MS', 'Myra Sharma', 'LKG A · Roll 12 · ADM-2025-0031'),
    ('RP', 'Rohan Pillai', 'V A · Roll 7 · ADM-2021-0130'),
    ('ZA', 'Zara Ahmed', 'V A · Roll 8 · ADM-2021-0133'),
  ];

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        // The list arrives after the first frame, so without this the screen
        // painted its empty state once and stayed there — a directory that
        // had loaded sixty students and showed none.
        listenable: _app,
        builder: (context, _) => _build(context),
      );

  Widget _build(BuildContext context) {
    final c = context.sr;
    final live = _app.studentDirectory;
    final isLive = !_app.isShowroom;
    final shown = isLive
        ? [
            for (final r in live)
              (
                AppState.initialsOf(
                    '${r['first_name'] ?? ''} ${r['last_name'] ?? ''}'.trim()),
                '${r['first_name'] ?? ''} ${r['last_name'] ?? ''}'.trim(),
                [
                  [r['class_name'], r['section']]
                      .where((e) => (e ?? '').toString().isNotEmpty)
                      .join(' '),
                  if (r['roll_no'] != null) 'Roll ${r['roll_no']}',
                  if ((r['admission_no'] ?? '').toString().isNotEmpty)
                    r['admission_no'].toString(),
                  // `status` was selected and never printed, so a child who
                  // has left was indistinguishable from an enrolled one —
                  // with live-looking contact details and a tappable record
                  // behind the row. The loader filters to `active` now, which
                  // is the real fix; this is said anyway because the web flags
                  // every inactive row it shows (`students/page.tsx`), and a
                  // list that silently stops distinguishing them is the shape
                  // the defect came back in.
                  if ((r['status'] ?? 'active').toString() != 'active')
                    'Left the school',
                ].where((e) => e.isNotEmpty).join(' · '),
                (r['id'] ?? '').toString(),
              )
          ]
        : [
            for (final s in all
                .where((s) => s.$2.toLowerCase().contains(q.toLowerCase())))
              (s.$1, s.$2, s.$3, '')
          ];
    return SRScaffold(
      header: PageHead(
          title: 'Students',
          // "12 of 480" once the count lands, "12 shown" until it does.
          //
          // `shown.length` alone could only ever quote the 60-row cap back at
          // the reader, so a school of 480 and a school of 60 printed the same
          // header. `studentsOnRolls` is counted over the SAME predicates the
          // list uses — active, this academic year, and the search — so the
          // two halves of "12 of 480" are answers to one question. It is zero
          // until the count answers, and zero would read as a school with no
          // children, so the shorter sentence stands in meanwhile.
          sub: isLive
              ? (_app.directoryLoading
                  ? 'Reading the school\'s list…'
                  : _app.studentsOnRolls > shown.length
                      ? '${shown.length} of ${_app.studentsOnRolls}'
                          '${q.isEmpty ? '' : ' for "$q"'}'
                      : '${shown.length} shown${q.isEmpty ? '' : ' for "$q"'}')
              : '8 of 412 shown · your classes first',
          glyph: 'students',
          trailing: isLive && _app.can('students', 'edit')
              ? _AddButton(label: 'Add student', onTap: () => addStudentFromPhone(context))
              : null),
      dock: staffDock,
      children: [
        TextField(
          onChanged: _search,
          decoration: InputDecoration(
            // What the search actually covers. It said "Name, roll or
            // admission number" while the query matched `first_name`,
            // `last_name` and `admission_no` only — `roll_no` is selected and
            // never searched — so a teacher with a register in front of her
            // typed "17" and got nothing. The columns are chosen in
            // `app_state.dart`; until roll number and the parent names join
            // them (the web searches five columns), the box promises what it
            // does.
            hintText: 'Name or admission number',
            hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
            prefixIcon: Icon(Icons.search, size: 18, color: c.faint),
            filled: true,
            fillColor: c.card,
            border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
            enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
            focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
          ),
        ),
        if (isLive) ...[
          const SizedBox(height: 10),
          _filters(context),
        ],
        const SizedBox(height: 14),
        SRCard(
          child: Column(children: [
            for (final (i, s) in shown.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: s.$4.isEmpty
                    ? () => ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(content: Text('${s.$2} — no record behind this one')))
                    : () => Navigator.of(context).push(MaterialPageRoute(
                        builder: (_) =>
                            StaffStudentScreen(id: s.$4, name: s.$2))),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 10),
                  child: Row(children: [
                    Avatar(s.$1, size: 36, hueShift: i % 3),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(s.$2, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                        Text(s.$3, style: TextStyle(fontSize: 12, color: c.muted)),
                      ]),
                    ),
                    Icon(Icons.chevron_right, size: 18, color: c.faint),
                  ]),
                ),
              ),
            ],
            if (shown.isEmpty)
              Padding(
                padding: const EdgeInsets.all(14),
                // "No student matches" was the ONLY thing this state could
                // say, and `directoryError` was set and never read — so a
                // failed read reported an absence, which is worse: a search
                // containing a comma or a bracket came back 400 PGRST100 from
                // PostgREST and the teacher was told the school has no such
                // child. The staff directory beside this one has always
                // rendered its error; only this list had the hole.
                child: Text(
                    !isLive
                        ? 'No student matches "$q".'
                        : _app.directoryError ??
                            (_app.directoryLoading
                                ? 'Reading the school\'s list…'
                                : q.isNotEmpty
                                    ? 'No student matches "$q"'
                                        '${_app.studentFilter.isDefault ? '' : ' with these filters'}.'
                                    : !_app.studentFilter.isDefault
                                        ? 'No student matches these filters. '
                                            'Choose more classes, or Clear.'
                                        : 'The school has no students on this '
                                            'year\'s roll yet.'),
                    style: TextStyle(fontSize: 13, color: c.muted)),
              ),
          ]),
        ),
        // The select is capped at 60. Said out loud rather than left to look
        // like the whole school: the list is ordered by class name then first
        // name, so the sixty are whichever classes sort first and a teacher of
        // a later class finds none of her own children until she searches.
        // The staff directory has carried the same caveat all along.
        if (isLive && shown.length >= 60) ...[
          const SizedBox(height: 10),
          Text('The first 60 are shown. Search for anybody further down.',
              style: TextStyle(fontSize: 11.5, color: c.faint)),
        ],
      ],
    );
  }
}

// ═════════════════════════ Staff directory ═════════════════════════

/// One colleague's record, opened from the directory.
///
/// Not a route in `main.dart`: it is pushed with the id it is about, and it is
/// only reachable from a directory the `staff` grant already guards. RLS
/// refuses the row to anybody that grant should not have let in, so the screen
/// cannot become a side door — the same reasoning as [StaffStudentScreen].
class StaffMemberScreen extends StatelessWidget {
  const StaffMemberScreen({super.key, required this.id, required this.name});
  final String id, name;

  // The colleague's 360 — falls back to [StaffRecord] by itself when the
  // school's server is older than this app. See record_360.dart.
  @override
  Widget build(BuildContext context) => Staff360Screen(id: id, name: name);
}

class StaffDirectoryScreen extends StatefulWidget {
  const StaffDirectoryScreen({super.key});
  @override
  State<StaffDirectoryScreen> createState() => _StaffDirectoryScreenState();
}

class _StaffDirectoryScreenState extends State<StaffDirectoryScreen> {
  String q = '';
  Timer? _debounce;
  List<(String, String)> _departments = const [];

  @override
  void initState() {
    super.initState();
    // A fresh visit starts from the whole staff room — see the students list.
    _app.staffFilter = StaffFilter.none;
    WidgetsBinding.instance
        .addPostFrameCallback((_) => _app.loadStaffDirectory(query: ''));
    _loadDepartments();
  }

  Future<void> _loadDepartments() async {
    final list = await _app.staffDepartmentChoices();
    if (mounted) setState(() => _departments = list);
  }

  void _apply(StaffFilter f) {
    _app.staffFilter = f;
    _app.loadStaffDirectory(query: q);
  }

  Widget _filters(BuildContext context) {
    final f = _app.staffFilter;
    final deptName = f.department == StaffFilter.noDepartment
        ? 'None'
        : [for (final d in _departments) if (d.$1 == f.department) d.$2].firstOrNull;
    return FilterStrip(
      slots: [
        // Only for a login that may read the departments; one that may not
        // would be offered a list it cannot have.
        if (_departments.isNotEmpty)
          FilterSlot(
            label: 'Department',
            value: f.department == null ? null : (deptName ?? 'Chosen'),
            onTap: () async {
              final picked = await pickOne<String>(
                context,
                title: 'Department',
                anyLabel: 'All departments',
                options: [..._departments, (StaffFilter.noDepartment, 'No department')],
                current: f.department,
              );
              if (picked != null) _apply(f.withDepartment(picked.value));
            },
          ),
        // The web's staff list filters by department and status only
        // (`staff-table.tsx`). See `web_parity.dart`.
        if (appOnlyExtras)
        FilterSlot(
          label: 'Gender',
          value: f.gender,
          onTap: () async {
            final picked = await pickOne<String>(
              context,
              title: 'Gender',
              anyLabel: 'All genders',
              options: [for (final g in kGenders) (g, g)],
              current: f.gender,
            );
            if (picked != null) _apply(f.withGender(picked.value));
          },
        ),
        FilterSlot(
          label: 'Status',
          value: switch (f.status) { 'active' => 'Active', 'inactive' => 'Inactive', _ => null },
          onTap: () async {
            final picked = await pickOne<String>(
              context,
              title: 'Status',
              anyLabel: 'All statuses',
              options: const [('active', 'Active'), ('inactive', 'Inactive')],
              current: f.status == 'all' ? null : f.status,
            );
            if (picked != null) _apply(f.withStatus(picked.value ?? 'all'));
          },
        ),
      ],
      onClear: f.isDefault ? null : () => _apply(StaffFilter.none),
    );
  }

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  /// A read per keystroke would be a read per keystroke. Wait for the hand to
  /// stop first — the students directory does the same.
  void _search(String v) {
    setState(() => q = v);
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350),
        () => _app.loadStaffDirectory(query: v));
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        // The list arrives after the first frame; without this the screen
        // paints its empty state once and stays there.
        listenable: _app,
        builder: (context, _) => _build(context),
      );

  Widget _build(BuildContext context) {
    final c = context.sr;
    final rows = _app.staffDirectory;
    final onRolls = _app.staffOnRolls;
    final withLogin = _app.staffWithLogin;

    return SRScaffold(
      header: PageHead(
          title: 'Staff',
          // There is no fixture behind this screen any more. The showroom —
          // "Explore with demo data" — has no school and therefore no staff
          // room, and six invented colleagues with invented presence beside
          // them read as a real roster to anybody who did not write them.
          sub: _app.isShowroom
              ? 'Sign in to see your school\'s staff'
              : _app.staffDirectoryLoading && rows.isEmpty
                  ? 'Reading the school\'s list…'
                  : q.isNotEmpty || !_app.staffFilter.isDefault
                      ? '${rows.length} shown${q.isEmpty ? '' : ' for "$q"'}'
                      : onRolls == 0
                          ? '${rows.length} shown'
                          : '$onRolls on rolls · $withLogin can sign in',
          glyph: 'staff',
          trailing: !_app.isShowroom && _app.can('staff', 'edit')
              ? _AddButton(label: 'Add staff', onTap: () => addStaffFromPhone(context))
              : null),
      dock: staffDock,
      children: [
        TextField(
          onChanged: _search,
          decoration: InputDecoration(
            hintText: 'Name, employee number or phone',
            hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
            prefixIcon: Icon(Icons.search, size: 18, color: c.faint),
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
        if (!_app.isShowroom) ...[
          const SizedBox(height: 10),
          _filters(context),
        ],
        const SizedBox(height: 14),
        SRCard(
          child: Column(children: [
            for (final (i, s) in rows.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              _row(context, s, i),
            ],
            if (rows.isEmpty)
              Padding(
                padding: const EdgeInsets.all(14),
                child: Text(
                    _app.isShowroom
                        ? 'The demo shell has no school behind it, so there is '
                            'no staff room to read. Sign in to see yours.'
                        : _app.staffDirectoryError ??
                            (_app.staffDirectoryLoading
                                ? 'Reading the staff list…'
                                : q.isNotEmpty
                                    ? 'Nobody matches "$q"'
                                        '${_app.staffFilter.isDefault ? '' : ' with these filters'}.'
                                    : !_app.staffFilter.isDefault
                                        ? 'Nobody matches these filters.'
                                        : 'The school has no staff records yet.'),
                    style: TextStyle(fontSize: 13, color: c.muted)),
              ),
          ]),
        ),
        if (rows.length >= 80) ...[
          const SizedBox(height: 10),
          // Said out loud rather than left to look like the whole staff room:
          // the select is capped, and a roster that silently stops at eighty
          // is a roster somebody will trust.
          Text('The first 80 are shown. Search for anybody further down.',
              style: TextStyle(fontSize: 11.5, color: c.faint)),
        ],
      ],
    );
  }

  Widget _row(BuildContext context, Map<String, dynamic> s, int i) {
    final c = context.sr;
    final name =
        '${s['first_name'] ?? ''} ${s['last_name'] ?? ''}'.trim();
    final id = (s['id'] ?? '').toString();
    final sub = [
      s['designation'],
      s['department'],
      s['employee_no'],
    ].where((e) => (e ?? '').toString().trim().isNotEmpty).join(' · ');
    final relieved = s['status'] == 'inactive';

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: id.isEmpty
          ? null
          : () => Navigator.of(context).push(MaterialPageRoute(
              builder: (_) => StaffMemberScreen(id: id, name: name))),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(children: [
          Avatar(AppState.initialsOf(name.isEmpty ? '?' : name),
              size: 36, hueShift: i % 3),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name.isEmpty ? 'Unnamed record' : name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
              Text(sub.isEmpty ? 'No department on file' : sub,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: c.muted)),
            ]),
          ),
          // Only the exception carries a pill. A row that says "Active" next
          // to every name says nothing; a row that says "Relieved" is the one
          // thing somebody scanning the list needs to see.
          if (relieved) ...[
            const Pill('Relieved', tone: Tone.neutral),
            const SizedBox(width: 6),
          ],
          Icon(Icons.chevron_right, size: 18, color: c.faint),
        ]),
      ),
    );
  }
}


// ═════════════════════════ Communication ═════════════════════════

// The staff mailbox moved to `comms_mailbox.dart`.
//
// It used to be one flat list here headed "Recent campaigns" — an OUTBOX
// wearing the word Communication. It now has the folders the browser's own
// mailbox has had since it was built (Inbox · Sent · Scheduled · Drafts), a
// notices-or-messages lens and a tag filter, and the Inbox is a read of its
// own: `my_staff_inbox` (0589), which answers the question none of the reads
// in this file ever could — what was I told.
//
// Lifted out rather than grown in place: this file is the staff DIRECTORY and
// its neighbours, and a mailbox with four folders is a screen, not a section.

// ═════════════════════════ Library (staff) ═════════════════════════

/// Library — the shelf and what is overdue, read from the module.
///
/// The three overdue rows used to be a `const` list in this build method,
/// against real-looking children's names. Issue and Return are not offered:
/// a barcode scanner is not built, and they are done on the web.
class StaffLibraryScreen extends StatefulWidget {
  const StaffLibraryScreen({super.key});
  @override
  State<StaffLibraryScreen> createState() => _StaffLibraryScreenState();
}

class _StaffLibraryScreenState extends State<StaffLibraryScreen> {
  StaffLibraryBoard _board = StaffLibraryBoard.empty;
  bool _loading = true;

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
    final b = await StaffModules.library();
    if (!mounted) return;
    setState(() {
      _board = b;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final demo = _app.isShowroom;
    const demoOverdue = [
      ("Charlotte's Web", 'Member LIB0004', '5 days'),
      ('Matilda', 'Member LIB0011', '2 days'),
      ('The Jungle Book', 'Member LIB0007', '1 day'),
    ];
    final overdue = _board.overdue;

    return SRScaffold(
      header: PageHead(
          title: 'Library',
          sub: demo
              ? 'Demo data'
              : _loading
                  ? 'Reading the shelf…'
                  : '${_board.titles} titles · ${_board.onLoan} on loan',
          glyph: 'library'),
      dock: staffDock,
      children: [
        // Issue and Return were two buttons that only toasted "Scanner —
        // wired when camera lands", under every real login. The work is done
        // on the web's Issue & Return Desk, so this says where rather than
        // offering a button that does nothing.
        Text('Books are issued and returned on the web, at Library → Issue & Return Desk.',
            style: TextStyle(fontSize: 12, height: 1.45, color: c.muted)),
        const SizedBox(height: 14),
        if (!demo && _loading)
          const Center(
              child: Padding(
                  padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (!demo && _board.error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('The library could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(_board.error!,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              const SizedBox(height: 12),
              BrandButton('Try again', ghost: true, icon: Icons.refresh, onTap: _load),
            ]),
          )
        else
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const Expanded(
                    child: Text('Overdue',
                        style: TextStyle(
                            fontSize: 14.5, fontWeight: FontWeight.w600))),
                // The school's count, not the list's length. The pill used to
                // report however many overdue loans fell inside the 200-row
                // slice the list is drawn from, which on a busy shelf is a
                // smaller number than the library's own.
                Pill('${demo ? demoOverdue.length : _board.overdueCount}',
                    tone: (demo ? demoOverdue.length : _board.overdueCount) == 0
                        ? Tone.success
                        : Tone.destructive),
              ]),
              const SizedBox(height: 4),
              if (demo)
                for (final (i, b) in demoOverdue.indexed) ...[
                  if (i > 0) Container(height: 1, color: c.hairline),
                  _row(c, b.$1, b.$2, b.$3),
                ]
              else if (overdue.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  child: Text(
                      _board.onLoan == 0
                          ? 'Nothing is on loan at the moment.'
                          : 'Nothing is overdue — every loan is inside its date.',
                      style: TextStyle(fontSize: 12.5, color: c.muted)),
                )
              else ...[
                for (final (i, l) in overdue.indexed) ...[
                  if (i > 0) Container(height: 1, color: c.hairline),
                  _row(c, l.title, l.member,
                      '${l.overdueDays} day${l.overdueDays == 1 ? '' : 's'}'),
                ],
                // Said out loud, the way the staff directory says it about its
                // own cap: the read is bounded at 200 loans, and a list that
                // silently stops is a list somebody will trust.
                if (_board.overdueTruncated) ...[
                  const SizedBox(height: 10),
                  Text(
                      'The ${overdue.length} longest overdue are shown, of '
                      '${_board.overdueCount}. The rest are on the web.',
                      style: TextStyle(fontSize: 11.5, color: c.faint)),
                ],
              ],
            ]),
          ),
        if (demo) ...[
          const SizedBox(height: 10),
          Center(
            child: Text('Demo data — sign in to read your school’s shelf.',
                style: TextStyle(fontSize: 12, color: c.faint)),
          ),
        ],
      ],
    );
  }

  Widget _row(SRColors c, String title, String who, String late) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(children: [
          const NavChip(glyph: 'library', size: 38, radius: 12),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      fontSize: 13.5, fontWeight: FontWeight.w600)),
              Text(who,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: c.muted)),
            ]),
          ),
          Pill(late, tone: Tone.destructive),
        ]),
      );
}

// Transport moved to transport_screens.dart (runs, the bus register, the fleet).

/// Payroll — this person's own payslips.
///
/// ── What it used to show ─────────────────────────────────────────────────
/// Three `const` rows headed "Sunita Nair · your payslips", over a hero card
/// reading "NET PAY · SEPTEMBER ₹48,250 · Basic ₹32,000 · HRA ₹9,600". To
/// whoever signed in. Another person's name and another person's salary,
/// presented as your own — which is a worse fault than an empty screen by
/// some distance.
///
/// It reads `my_payslips()` (0587) now: the caller's own items, from cycles
/// the school has LOCKED. An open cycle is a draft whose figures still move,
/// and a draft net pay shown as a payslip is a wrong number told confidently.
class StaffPayrollScreen extends StatefulWidget {
  const StaffPayrollScreen({super.key});
  @override
  State<StaffPayrollScreen> createState() => _StaffPayrollScreenState();
}

class _StaffPayrollScreenState extends State<StaffPayrollScreen> with YearAware<StaffPayrollScreen> {
  /// Payroll has no academic year, and this comment used to say it had.
  ///
  /// `payroll_cycles` carries no `academic_session_id` — it is keyed
  /// `unique (school_id, month)` on a normalised first-of-month date
  /// (0172:54-81) — and `my_payslips()` takes no session argument, returning
  /// the caller's last 36 locked cycles ordered by period (0587:97, :138-142).
  /// So a year switch cannot change this list, and the sentence that used to
  /// stand here ("Payslips are stamped with the session they were run for")
  /// described a scoping that does not exist.
  ///
  /// The re-read is kept anyway, and only because the SCHOOL can change under
  /// this screen: switching door re-runs the same path, and `loadMyStaff`
  /// does answer per school. One wasted round trip on a year switch is the
  /// price of not having a second, nearly-identical refresh path. What must
  /// not happen is the heading claiming a year the list does not honour —
  /// which is why nothing on this screen is captioned with the year chip.
  @override
  void onYearChanged() {
    _app.loadMyPayslips(force: true);
    _app.loadMyStaff(force: true);
  }

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _app.loadMyPayslips();
        _app.loadMyStaff();
      });
    }
  }

  static const _monthNames = [
    '', 'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  /// `payroll_cycles.month` is stored as a date or a `YYYY-MM`; both are
  /// turned into the words a payslip is filed under.
  String _monthLabel(Map<String, dynamic> p) {
    final raw = (p['month'] ?? '').toString();
    final d = DateTime.tryParse(raw.length == 7 ? '$raw-01' : raw);
    if (d != null) return '${_monthNames[d.month]} ${d.year}';
    final start = DateTime.tryParse((p['period_start'] ?? '').toString());
    if (start != null) return '${_monthNames[start.month]} ${start.year}';
    return raw.isEmpty ? 'A pay cycle' : raw;
  }

  double _n(Object? v) =>
      v is num ? v.toDouble() : double.tryParse((v ?? '').toString()) ?? 0;

  /// A payroll figure with its paise, when it has any.
  ///
  /// Every money figure on this screen went through `inr(… .round())`, so a
  /// net pay of ₹48,250.50 read "₹48,251" on the phone and "₹48,250.50" in
  /// the browser — a DIFFERENT number for the same row, on the one screen a
  /// person checks their own salary against, with no caption anywhere saying
  /// the phone had rounded it. `payroll_items.net`, `gross` and `deductions`
  /// are `numeric(14,2)` (0172:128-132) and proration and half-day loss of
  /// pay (0172:420) make a fractional net the ordinary case, not a contrived
  /// one. The web's own formatter states the rule this broke: "a rounded
  /// ₹1,234.50 would be a different number" (src/lib/format.ts:54-56).
  ///
  /// The rupees still go through `inr` — Indian grouping is written once, in
  /// `widgets.dart`, and a second implementation here would be a second
  /// answer that drifts. Trailing `.00` is left off: ₹48,250 and ₹48,250.00
  /// are the same number, and the screen is 390px wide.
  String _money(Object? v) {
    final value = _n(v);
    final hundredths = (value.abs() * 100).round();
    final whole = hundredths ~/ 100;
    final paise = hundredths % 100;
    if (paise == 0) return inr(value < 0 ? -whole : whole);
    final fraction = paise.toString().padLeft(2, '0');
    // `inr(-0)` is `₹0`, so a figure between -1 and 0 would lose its sign.
    return value < 0 && whole == 0
        ? '-${inr(0)}.$fraction'
        : '${inr(value < 0 ? -whole : whole)}.$fraction';
  }

  /// A day figure as the cycle recorded it: "21.5", not "22".
  ///
  /// `payable_days`, `working_days` and `lop_days` are `numeric(6,2)` and the
  /// run really does half days (`case when r.is_half_day then 0.5 else 1 end`,
  /// 0172:420). `toStringAsFixed(0)` claimed a teacher had been paid for 22
  /// days when the cycle credited 21.5, turned 0.5 days without pay into a
  /// whole one, and printed "0 without pay" for 0.4 — the exact figure the
  /// screen is opened to check. The web prints them raw.
  String _days(Object? v) {
    final d = _n(v);
    final whole = d == d.roundToDouble();
    return whole ? d.toStringAsFixed(0) : d.toStringAsFixed(2).replaceAll(RegExp(r'0+$'), '');
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final c = context.sr;
        if (_app.isShowroom) return _showroom(context);

        final slips = _app.myPayslips;
        final latest = slips.isEmpty ? null : slips.first;

        return SRScaffold(
          header: PageHead(
              title: 'Payroll',
              sub: '${_app.myName} · your payslips',
              glyph: 'payroll'),
          dock: staffDock,
          children: [
            if (latest != null)
              Hero1(
                padding: const EdgeInsets.all(16),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('NET PAY · ${_monthLabel(latest).toUpperCase()}',
                          style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              letterSpacing: 0.8,
                              color: Colors.white.withValues(alpha: 0.75))),
                      Text(_money(latest['net']),
                          style: const TextStyle(
                              fontSize: 32,
                              fontWeight: FontWeight.w700,
                              color: Colors.white)),
                      Text(
                          'Gross ${_money(latest['gross'])} · '
                          'deductions ${_money(latest['deductions'])}',
                          style: TextStyle(
                              fontSize: 12.5,
                              color: Colors.white.withValues(alpha: 0.85))),
                    ]),
              ),
            if (latest != null) const SizedBox(height: 14),

            if (_app.myPayslipsLoading && !_app.myPayslipsLoaded)
              const Center(
                  child: Padding(
                      padding: EdgeInsets.all(28),
                      child: CircularProgressIndicator()))
            else if (_app.myPayslipsError != null)
              SRCard(
                accent: c.tone[Tone.destructive],
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Your payslips could not be read',
                          style: TextStyle(
                              fontSize: 14.5, fontWeight: FontWeight.w600)),
                      const SizedBox(height: 6),
                      Text(_app.myPayslipsError!,
                          style: TextStyle(
                              fontSize: 12.5, height: 1.45, color: c.muted)),
                      const SizedBox(height: 12),
                      BrandButton('Try again',
                          ghost: true,
                          icon: Icons.refresh,
                          onTap: () => _app.loadMyPayslips(force: true)),
                    ]),
              )
            else if (slips.isEmpty)
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
                child: Column(children: [
                  Icon(Icons.receipt_long_outlined, size: 30, color: c.faint),
                  const SizedBox(height: 10),
                  const Text('No payslips yet',
                      style: TextStyle(
                          fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Text(
                      'A payslip appears here once the school finishes a pay '
                      'cycle. A cycle still being worked on is a draft, and '
                      'drafts are not shown.',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                          fontSize: 12.5, height: 1.45, color: c.muted)),
                ]),
              )
            else
              SRCard(
                child: Column(children: [
                  for (final (i, p) in slips.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 11),
                      child: Row(children: [
                        const NavChip(glyph: 'payroll', size: 38, radius: 12),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(_monthLabel(p),
                                    style: const TextStyle(
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w600)),
                                Text(
                                    [
                                      // With the denominator, which the phone
                                      // dropped: "21.5 of 26 days paid" is
                                      // checkable and "22 days paid" is not.
                                      if (_n(p['payable_days']) > 0)
                                        _n(p['working_days']) > 0
                                            ? '${_days(p['payable_days'])} of '
                                                '${_days(p['working_days'])} days paid'
                                            : '${_days(p['payable_days'])} days paid',
                                      if (_n(p['lop_days']) > 0)
                                        '${_days(p['lop_days'])} without pay',
                                      if (p['paid_at'] != null) 'paid',
                                    ].join(' · '),
                                    style: TextStyle(
                                        fontSize: 12, color: c.muted)),
                              ]),
                        ),
                        const SizedBox(width: 8),
                        Text(_money(p['net']),
                            style: const TextStyle(
                                fontSize: 14.5, fontWeight: FontWeight.w700)),
                      ]),
                    ),
                  ],
                ]),
              ),
            const SizedBox(height: 10),
            Center(
              child: Text(
                'Figures are the school’s own, from a finished pay cycle.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12, color: c.faint),
              ),
            ),
          ],
        );
      },
    );
  }

  /// "Explore with demo data" signs nobody in, so there is nobody to have been
  /// paid. The fixture stays and says so — it no longer carries a real-looking
  /// person's name.
  Widget _showroom(BuildContext context) {
    final c = context.sr;
    const slips = [
      ('September 2026', 'Paid 30 Sep · NEFT', 48250, Tone.success),
      ('August 2026', 'Paid 31 Aug · NEFT', 48250, Tone.success),
    ];
    return SRScaffold(
      header: const PageHead(
          title: 'Payroll', sub: 'Demo data · example payslips', glyph: 'payroll'),
      dock: staffDock,
      children: [
        Hero1(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('NET PAY · SEPTEMBER',
                style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.8,
                    color: Colors.white.withValues(alpha: 0.75))),
            Text(inr(48250),
                style: const TextStyle(
                    fontSize: 32, fontWeight: FontWeight.w700, color: Colors.white)),
            Text('Demo data — not anybody’s pay',
                style: TextStyle(
                    fontSize: 12.5, color: Colors.white.withValues(alpha: 0.85))),
          ]),
        ),
        const SizedBox(height: 14),
        SRCard(
          child: Column(children: [
            for (final (i, s) in slips.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 11),
                child: Row(children: [
                  const NavChip(glyph: 'payroll', size: 38, radius: 12),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(s.$1,
                              style: const TextStyle(
                                  fontSize: 13.5, fontWeight: FontWeight.w600)),
                          Text(s.$2,
                              style: TextStyle(fontSize: 12, color: c.muted)),
                        ]),
                  ),
                  Text(inr(s.$3),
                      style: const TextStyle(
                          fontSize: 14.5, fontWeight: FontWeight.w700)),
                ]),
              ),
            ],
          ]),
        ),
      ],
    );
  }
}

/// The admission season, as the web's `/admission/dashboard` reports it.
///
/// This screen used to be a mock-up: three pipeline counts (64/20/12) and
/// three candidates with names and dates typed into the Dart file. It said
/// the same thing to every school, in every year, for ever — and a registrar
/// reading "20 verified" on their phone had no way to know the number was
/// nobody's.
///
/// Everything here now comes from `admission_dashboard()`, the same function
/// the web dashboard reads, plus one list read of the season's newest records.
/// The phone shows a shorter board than the web's twenty-odd panels, but each
/// panel it does show is the same figure the web would print — the point of
/// one RPC serving both.
///
/// Records are now taken, moved, decided and confirmed here too
/// (`admission_screens.dart`), and the web's derived analytics are drawn
/// under the board with the pipeline's filters.
class StaffAdmissionScreen extends StatefulWidget {
  const StaffAdmissionScreen({super.key});
  @override
  State<StaffAdmissionScreen> createState() => _StaffAdmissionScreenState();
}

/// Stage key, how a person says it, what the count is counting, and its tone.
///
/// Neutral → info → warning → success, which is the run the web uses in
/// `stage-visuals.ts`. The colour is the second encoding of an ORDER, not
/// decoration: enquiry is the least committed state and confirmation is the
/// one a school is pleased about.
const _admStages = <(String, String, String, Tone)>[
  ('enquiry', 'Enquiry', 'first contact', Tone.neutral),
  ('application', 'Application', 'form handed in', Tone.info),
  ('evaluation', 'Evaluation', 'entrance papers', Tone.warning),
  ('confirmation', 'Confirmation', 'decision taken', Tone.success),
];

const _admOutcomes = <(String, String, Tone)>[
  ('shortlist', 'Shortlisted', Tone.info),
  ('waitlist', 'Waitlisted', Tone.warning),
  ('confirmed', 'Confirmed', Tone.success),
  ('rejected', 'Rejected', Tone.destructive),
];

String _admStageLabel(String key) {
  for (final st in _admStages) {
    if (st.$1 == key) return st.$2;
  }
  return key.isEmpty ? '—' : key[0].toUpperCase() + key.substring(1);
}

Tone _admStageTone(String key) {
  for (final st in _admStages) {
    if (st.$1 == key) return st.$4;
  }
  return Tone.neutral;
}

/// "30 Aug" — the day a record was taken, in a list where the year is the
/// header's job. Parsed to local time first: a row written at 16:52 UTC was
/// filed on the 30th in Chennai, and printing the UTC day would move it.
String _admDay(Object? v) {
  final t = DateTime.tryParse('${v ?? ''}');
  if (t == null) return '';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  final d = t.toLocal();
  return '${d.day} ${months[d.month - 1]}';
}

class _StaffAdmissionScreenState extends State<StaffAdmissionScreen>
    with YearAware<StaffAdmissionScreen> {
  /// A season belongs to a year, so the board re-reads when the chip moves.
  ///
  /// It used to rely entirely on `_reloadForYear`, whose admission arm asked
  /// `can('admission')` — a key that is not in the product's vocabulary at all
  /// (it is `admissions`, with the S, as this app's own route table spells it).
  /// So for everybody but an admin nothing re-read: `_forgetYearScopedData`
  /// had already cleared the board, the screen's loading flag was false, and a
  /// clerk standing here when she switched the year was told the season had no
  /// enquiries. The key is fixed in `app_state.dart` now; this makes the screen
  /// answer for itself, the way the register and the my-attendance screens do,
  /// so no grant spelling can silently empty it again.
  @override
  void onYearChanged() => _app.loadAdmissionDashboard();

  @override
  void initState() {
    super.initState();
    // Nothing to read in the showroom — it has no session, and the fixtures
    // below are what it is for.
    if (!_app.isShowroom) {
      WidgetsBinding.instance
          .addPostFrameCallback((_) => _app.loadAdmissionDashboard());
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: _app,
        builder: (context, _) =>
            _app.isShowroom ? _showroom(context) : _live(context),
      );

  // ─────────────────────────── The real board ───────────────────────────

  Widget _live(BuildContext context) {
    final c = context.sr;
    final board = _app.admissionBoard;
    // A board that has never answered shows bars, not a confident zero:
    // "no enquiries this season" and "not loaded yet" are different claims.
    final loading = _app.admissionBoardLoading && board == null;

    final total = _app.admissionNum('total');
    final converted = _app.admissionNum('converted');
    final online = _app.admissionNum('online');
    final due = _app.admissionNum('followups_due');
    final overdue = _app.admissionNum('followups_overdue');
    final season = _app.admissionSeason;

    final capacity = _app.admissionSeat('capacity');
    final enrolled = _app.admissionSeat('enrolled');
    final available = _app.admissionSeat('available');
    final inPipeline = _app.admissionSeat('in_pipeline');

    final decided = _admOutcomes.fold<int>(
        0, (a, o) => a + _app.admissionCount('by_outcome', o.$1));
    // Clamped: `by_outcome` and `total` are two counts over the same rows, so
    // they cannot disagree — but a board half-refreshed between them could,
    // and "-1 undecided" is not a thing to print.
    final undecided = (total - decided).clamp(0, total);

    return SRScaffold(
      header: PageHead(
        title: 'Admission',
        sub: season == null ? 'The season so far' : '$season intake',
        glyph: 'admission',
      ),
      dock: staffDock,
      children: [
        Hero1(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('ENQUIRIES THIS SEASON',
                style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.8,
                    color: Colors.white.withValues(alpha: 0.75))),
            if (loading)
              const _Skeleton(width: 110, height: 34)
            else
              Text('$total',
                  style: const TextStyle(
                      fontSize: 32, fontWeight: FontWeight.w700, color: Colors.white)),
            Text(
                loading
                    ? 'Reading the school\'s admission records…'
                    : total == 0
                        ? 'No enquiries taken for this year yet.'
                        : '$converted admitted'
                            ' · ${(converted * 100 / total).round()}% converted'
                            '${online == 0 ? '' : ' · $online through the portal'}',
                style: TextStyle(fontSize: 12.5, color: Colors.white.withValues(alpha: 0.85))),
          ]),
        ),
        const SizedBox(height: 12),
        // The desk's two doors: take a new record, or work the list. Both
        // do on the phone what the web's pipeline does.
        Row(children: [
          if (AdmissionDesk.I.canEdit) ...[
            Expanded(
              child: BrandButton('New admission', icon: Icons.person_add_alt_1_outlined, onTap: () async {
                final id = await openAdmissionForm(context);
                if (id != null && context.mounted) {
                  unawaited(_app.loadAdmissionDashboard());
                  await openAdmissionRecord(context, id);
                }
              }),
            ),
            const SizedBox(width: 10),
          ],
          Expanded(
            child: BrandButton('Applications', icon: Icons.list_alt_outlined, ghost: true,
                onTap: () async {
                  await openAdmissionList(context);
                  if (context.mounted) unawaited(_app.loadAdmissionDashboard());
                }),
          ),
        ]),
        if (AdmissionDesk.I.canEdit) ...[
          const SizedBox(height: 10),
          BrandButton('Quick add', icon: Icons.bolt, ghost: true, onTap: () async {
            final id = await openAdmissionForm(context, quick: true);
            if (id != null && context.mounted) {
              unawaited(_app.loadAdmissionDashboard());
              await openAdmissionRecord(context, id);
            }
          }),
        ],
        if (_app.admissionBoardError != null) ...[
          const SizedBox(height: 14),
          SRCard(
            child: Row(children: [
              Icon(Icons.cloud_off_outlined, size: 17, color: c.tone[Tone.warning]),
              const SizedBox(width: 10),
              Expanded(
                  child: Text(_app.admissionBoardError!,
                      style: TextStyle(fontSize: 12.5, color: c.muted))),
              GestureDetector(
                onTap: _app.loadAdmissionDashboard,
                child: Text('Retry',
                    style: TextStyle(
                        fontSize: 12.5, fontWeight: FontWeight.w600, color: c.brandInk)),
              ),
            ]),
          ),
        ],
        const SizedBox(height: 14),
        // The funnel, drawn down the page rather than across it. Four stages
        // will not fit side by side on a phone without abbreviating
        // "Confirmation" into something nobody says.
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('The pipeline',
                style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            const SizedBox(height: 2),
            Text('Where the season\'s records are standing right now.',
                style: TextStyle(fontSize: 11.5, color: c.muted)),
            for (final (key, label, what, tone) in _admStages) ...[
              const SizedBox(height: 11),
              Row(children: [
                SizedBox(
                  width: 92,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                    Text(what,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 10.5, color: c.faint)),
                  ]),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: loading
                      ? const _Skeleton(height: 8)
                      // Against the season's own total, which is what makes
                      // the four bars readable as one funnel.
                      : Meter(
                          value: total == 0
                              ? 0
                              : _app.admissionCount('by_stage', key) / total,
                          tone: tone),
                ),
                const SizedBox(width: 10),
                SizedBox(
                  width: 34,
                  child: loading
                      ? const _Skeleton(height: 13)
                      : Text('${_app.admissionCount('by_stage', key)}',
                          textAlign: TextAlign.right,
                          style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w700,
                              color: c.tone[tone])),
                ),
              ]),
            ],
          ]),
        ),
        const SizedBox(height: 14),
        // Two numbers, deliberately split: one is today's call list, the
        // other is an apology.
        SRCard(
          padding: const EdgeInsets.symmetric(vertical: 13),
          child: Row(children: [
            _AdmStat(
              label: 'Follow-ups due',
              value: loading ? null : '$due',
              sub: 'today',
              tone: due > 0 ? Tone.info : Tone.neutral,
            ),
            Container(width: 1, height: 44, color: c.hairline),
            _AdmStat(
              label: 'Overdue',
              value: loading ? null : '$overdue',
              sub: overdue == 0 ? 'nothing slipped' : 'a call was promised',
              tone: overdue > 0 ? Tone.destructive : Tone.success,
            ),
          ]),
        ),
        const SizedBox(height: 14),
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Expanded(
                  child: Text('Latest enquiries',
                      style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600))),
              if (!loading && _app.admissionRecent.isNotEmpty)
                Text('newest first', style: TextStyle(fontSize: 11.5, color: c.faint)),
            ]),
            if (loading)
              for (var i = 0; i < 3; i++) ...[
                const SizedBox(height: 14),
                const _Skeleton(height: 16),
              ]
            else if (_app.admissionRecent.isEmpty) ...[
              const SizedBox(height: 10),
              Text(
                  total == 0
                      ? 'Nobody has enquired for this year yet.'
                      : 'The season\'s records are not open to this login.',
                  style: TextStyle(fontSize: 12.5, color: c.muted)),
            ] else
              for (final (i, r) in _app.admissionRecent.indexed) ...[
                if (i > 0) Container(height: 1, color: c.hairline),
                InkWell(
                  onTap: '${r['id'] ?? ''}'.isEmpty
                      ? null
                      : () => openAdmissionRecord(context, '${r['id']}'),
                  child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 11),
                  child: Row(children: [
                    Avatar(
                        AppState.initialsOf((r['student_name'] ?? '').toString()),
                        size: 36,
                        hueShift: i % 3),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(
                            (r['student_name'] ?? 'Unnamed').toString(),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontSize: 13.5, fontWeight: FontWeight.w600)),
                        Text(
                            [
                              (r['class_applied'] ?? '').toString(),
                              _admStageLabel((r['status'] ?? '').toString()),
                              _admDay(r['created_at']),
                              if (r['submitted_online'] == true) 'portal',
                            ].where((e) => e.isNotEmpty).join(' · '),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 12, color: c.muted)),
                      ]),
                    ),
                    const SizedBox(width: 8),
                    // The decision when there is one, the stage otherwise —
                    // the same rule the web list follows, so a candidate reads
                    // the same way on both screens.
                    Builder(builder: (context) {
                      final outcome = (r['outcome'] ?? '').toString();
                      for (final o in _admOutcomes) {
                        if (o.$1 == outcome) return Pill(o.$2, tone: o.$3);
                      }
                      final stage = (r['status'] ?? '').toString();
                      return Pill(_admStageLabel(stage), tone: _admStageTone(stage));
                    }),
                  ]),
                ),
                ),
              ],
          ]),
        ),
        const SizedBox(height: 14),
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Decisions taken',
                style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            const SizedBox(height: 2),
            Text('A confirmed admission is final — the record cannot move again.',
                style: TextStyle(fontSize: 11.5, color: c.muted)),
            const SizedBox(height: 6),
            for (final (key, label, tone) in _admOutcomes)
              _AdmRow(
                label: label,
                value: _app.admissionCount('by_outcome', key),
                tone: tone,
                loading: loading,
              ),
            _AdmRow(
              label: 'No decision yet',
              value: undecided,
              tone: Tone.neutral,
              loading: loading,
              last: true,
            ),
          ]),
        ),
        const SizedBox(height: 14),
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Seats',
                style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            const SizedBox(height: 2),
            Text(
                capacity == 0
                    ? 'This school has not published a capacity, so there is no '
                        'figure to fill.'
                    : 'Published capacity across every class and section.',
                style: TextStyle(fontSize: 11.5, color: c.muted)),
            if (capacity > 0) ...[
              const SizedBox(height: 10),
              Row(children: [
                Expanded(
                  child: Text('Capacity filled',
                      style: TextStyle(fontSize: 12.5, color: c.muted)),
                ),
                Text('$enrolled of $capacity',
                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
              ]),
              const SizedBox(height: 7),
              loading
                  ? const _Skeleton(height: 8)
                  : Meter(value: enrolled / capacity, tone: Tone.success),
              const SizedBox(height: 4),
              _AdmRow(
                label: 'Places left',
                value: available,
                tone: available == 0 ? Tone.destructive : Tone.success,
                loading: loading,
              ),
              _AdmRow(
                label: 'Still competing for them',
                value: inPipeline,
                tone: Tone.info,
                loading: loading,
                last: true,
              ),
            ],
          ]),
        ),
        const SizedBox(height: 14),
        _AdmList(
          title: 'Demand by class',
          rows: _app.admissionBreakdown('by_class'),
          loading: loading,
          empty: 'No record names a class yet.',
        ),
        const SizedBox(height: 14),
        _AdmList(
          title: 'Where they came from',
          rows: _app.admissionBreakdown('by_source'),
          loading: loading,
          empty: 'No source has been recorded against a record yet.',
        ),
        const SizedBox(height: 14),
        _AdmMonths(rows: _app.admissionBreakdown('by_month'), loading: loading),
        const SizedBox(height: 22),
        // The web dashboard's derived panels, with the pipeline's filters.
        const AdmissionAnalyticsSection(),
      ],
    );
  }

  // ───────────────────────────── The showroom ─────────────────────────────

  /// Explore-with-demo-data, which has no session to read and is the only
  /// place these figures were ever true of anything.
  Widget _showroom(BuildContext context) {
    final c = context.sr;
    const pipeline = [
      ('Enquiries', 64, Tone.info),
      ('Verified', 20, Tone.warning),
      ('Admitted', 12, Tone.success),
    ];
    const recent = [
      ('NK', 'Nila Karthik', 'LKG · verified 21 Oct', 'Verify docs', Tone.warning),
      ('VS', 'Vivaan Subramani', 'Class I · admitted 20 Oct', 'Admitted', Tone.success),
      ('AR', 'Anaya Reddy', 'UKG · enquiry 19 Oct', 'Call back', Tone.info),
    ];
    return SRScaffold(
      header: const PageHead(title: 'Admission', sub: '2026–27 intake', glyph: 'admission'),
      dock: staffDock,
      children: [
        SRCard(
          padding: const EdgeInsets.symmetric(vertical: 13),
          child: Row(children: [
            for (final (i, p) in pipeline.indexed) ...[
              if (i > 0) Container(width: 1, height: 40, color: c.hairline),
              Expanded(
                child: Column(children: [
                  Text('${p.$2}',
                      style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: c.tone[p.$3])),
                  KLabel(p.$1),
                ]),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 14),
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Recent candidates', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            const SizedBox(height: 4),
            for (final (i, r) in recent.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 11),
                child: Row(children: [
                  Avatar(r.$1, size: 36, hueShift: i % 3),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(r.$2, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                      Text(r.$3, style: TextStyle(fontSize: 12, color: c.muted)),
                    ]),
                  ),
                  Pill(r.$4, tone: r.$5),
                ]),
              ),
            ],
          ]),
        ),
      ],
    );
  }
}

/// One of the two figures in the follow-up strip. `null` value draws a bar,
/// which is what the screen shows before the board has answered.
class _AdmStat extends StatelessWidget {
  const _AdmStat({
    required this.label,
    required this.value,
    required this.sub,
    required this.tone,
  });
  final String label, sub;
  final String? value;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Expanded(
      child: Column(children: [
        if (value == null)
          const _Skeleton(width: 40, height: 20)
        else
          Text(value!,
              style: TextStyle(
                  fontSize: 20, fontWeight: FontWeight.w700, color: c.tone[tone])),
        KLabel(label),
        const SizedBox(height: 1),
        Text(sub, style: TextStyle(fontSize: 10.5, color: c.faint)),
      ]),
    );
  }
}

/// A hairline-separated "label … count" row, the shape the Fees screen's
/// owed-money card uses for amounts.
class _AdmRow extends StatelessWidget {
  const _AdmRow({
    required this.label,
    required this.value,
    required this.tone,
    required this.loading,
    this.last = false,
  });
  final String label;
  final int value;
  final Tone tone;
  final bool loading;
  final bool last;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Column(children: [
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(children: [
          Expanded(child: Text(label, style: const TextStyle(fontSize: 13))),
          if (loading)
            const _Skeleton(width: 40, height: 13)
          else
            Text('$value',
                style: TextStyle(
                    fontSize: 13.5, fontWeight: FontWeight.w700, color: c.tone[tone])),
        ]),
      ),
      if (!last) Container(height: 1, color: c.hairline),
    ]);
  }
}

/// A titled list of (name, count) with a bar showing each row's share of the
/// largest row — not of a target. There is no per-class intake target in the
/// RPC to divide by, and a bar drawn against an invented one is the mock-up
/// this screen just stopped being.
class _AdmList extends StatelessWidget {
  const _AdmList({
    required this.title,
    required this.rows,
    required this.loading,
    required this.empty,
  });
  final String title;
  final List<(String, int)> rows;
  final bool loading;
  final String empty;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final top = rows.fold<int>(0, (a, r) => r.$2 > a ? r.$2 : a);
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
        if (loading) ...[
          for (var i = 0; i < 3; i++) ...[
            const SizedBox(height: 12),
            const _Skeleton(height: 14),
          ],
        ] else if (rows.isEmpty) ...[
          const SizedBox(height: 10),
          Text(empty, style: TextStyle(fontSize: 12.5, color: c.muted)),
        ] else
          for (final (name, value) in rows) ...[
            const SizedBox(height: 10),
            Row(children: [
              SizedBox(
                width: 86,
                child: Text(name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
              ),
              Expanded(child: Meter(value: top == 0 ? 0 : value / top)),
              const SizedBox(width: 10),
              SizedBox(
                width: 30,
                child: Text('$value',
                    textAlign: TextAlign.right,
                    maxLines: 1,
                    style: TextStyle(
                        fontSize: 12.5, fontWeight: FontWeight.w600, color: c.muted)),
              ),
            ]),
          ],
      ]),
    );
  }
}

/// When the season actually happened — the months the RPC returns, which are
/// the session's OWN year capped at this month, not the last twelve calendar
/// months (0502). Drawn as columns rather than a line: eight bars read at a
/// glance on a phone, and a sparkline of mostly-zero months does not.
class _AdmMonths extends StatelessWidget {
  const _AdmMonths({required this.rows, required this.loading});
  final List<(String, int)> rows;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final top = rows.fold<int>(0, (a, r) => r.$2 > a ? r.$2 : a);
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Through the season',
            style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
        const SizedBox(height: 2),
        Text('Enquiries taken each month of this academic year.',
            style: TextStyle(fontSize: 11.5, color: c.muted)),
        const SizedBox(height: 12),
        if (loading)
          const _Skeleton(height: 72)
        else if (rows.isEmpty)
          Text('No months to draw for this year.',
              style: TextStyle(fontSize: 12.5, color: c.muted))
        else
          SizedBox(
            height: 86,
            child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              for (final (label, value) in rows)
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 2.5),
                    child: Column(children: [
                          Text(value == 0 ? '' : '$value',
                              style: TextStyle(
                                  fontSize: 10.5,
                                  fontWeight: FontWeight.w700,
                                  color: c.brandInk)),
                          const SizedBox(height: 3),
                          // A share of whatever is left after the two labels,
                          // rather than a height in pixels: the tallest bar
                          // then cannot push the month out of the box on a
                          // phone whose font metrics are a shade taller than
                          // the ones this was measured against.
                          //
                          // A month with nothing in it still gets a sliver, so
                          // the row reads as a calendar rather than as a gap.
                          Expanded(
                            child: Align(
                              alignment: Alignment.bottomCenter,
                              child: FractionallySizedBox(
                                heightFactor: top == 0
                                    ? 0.06
                                    : 0.06 + 0.94 * value / top,
                                child: Container(
                                  decoration: BoxDecoration(
                                    borderRadius: BorderRadius.circular(5),
                                    gradient: value == 0
                                        ? null
                                        : LinearGradient(
                                            begin: Alignment.bottomCenter,
                                            end: Alignment.topCenter,
                                            colors: [c.brandSolid, c.brandSolid2]),
                                    color: value == 0 ? c.hairline : null,
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(height: 5),
                          Text(label.split(' ').first,
                              maxLines: 1,
                              overflow: TextOverflow.clip,
                              style: TextStyle(fontSize: 9.5, color: c.faint)),
                        ]),
                  ),
                ),
            ]),
          ),
      ]),
    );
  }
}

/// A grey bar standing in for a figure that has not arrived. The screen shows
/// these rather than a zero, because a confident 0 and "not loaded yet" are
/// different claims about the school's season.
class _Skeleton extends StatelessWidget {
  const _Skeleton({this.width, this.height = 12});
  final double? width;
  final double height;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      width: width,
      height: height,
      margin: const EdgeInsets.symmetric(vertical: 4),
      decoration: BoxDecoration(
        color: c.hairline.withValues(alpha: 0.7),
        borderRadius: BorderRadius.circular(6),
      ),
    );
  }
}

// ═════════════════════════ Settings (staff) ═════════════════════════

class StaffSettingsScreen extends StatefulWidget {
  const StaffSettingsScreen({super.key});
  @override
  State<StaffSettingsScreen> createState() => _StaffSettingsScreenState();
}

class _StaffSettingsScreenState extends State<StaffSettingsScreen> {
  String? _open;

  /// The real build number. The row said '1.0.0 · Android' as a literal while
  /// the app shipped 1.0.1+2, so a support call could not establish which
  /// build somebody was holding. `package_info_plus` is already a dependency
  /// of this app (the error reporter stamps every report with it).
  String _version = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      // Who is signed in, and the staff row the details card reads.
      _app.loadMyStaff();
      // The "waiting on me" figure.
      _app.loadStaffBoard();
      // Days present this month — the same `my_attendance_days()` read the
      // My attendance screen prints from (0587).
      _app.loadMyAttendance();
      _readVersion();
    });
  }

  Future<void> _readVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (!mounted) return;
      setState(() => _version = info.version);
    } catch (e) {
      debugPrint('[settings] could not read the package version: $e');
    }
  }

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        // Live: what the Approvals screen would actually list for her. The
        // showroom keeps its fixtures. This tile used to count the fixtures
        // under a real login too, so a teacher with an empty queue read
        // "3 waiting on me" and opened nothing.
        final waiting = _app.isShowroom
            ? _app.approvals.where((a) => a.decision == null).length
            : _app.pendingApprovals;
        final silenced = _app.staffAlertPrefs.entries
            .where((e) => AppState.showsAlertSwitch(e.key))
            .where((e) => !e.value)
            .map((e) => e.key)
            .toList();

        return SRScaffold(
          header: PageHead(
            title: 'My profile',
            sub: '${_app.schoolName}'
                '${_app.activeYear == null ? '' : ' · ${_app.activeYear!.label}'}',
            glyph: 'settings',
          ),
          dock: staffDock,
          dockIndex: 4,
          children: [
            // ── who this is, at a glance ──
            SRCard(
              padding: EdgeInsets.zero,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(SRGap.card),
                child: DecoratedBox(
                  // A wash of the brand blue behind the person, fading into
                  // the card: the header is where the page says who this is.
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topLeft,
                      end: Alignment.bottomRight,
                      colors: [
                        c.toneBg[Tone.brand]!.withValues(alpha: 0.85),
                        c.card,
                      ],
                      stops: const [0, 0.75],
                    ),
                  ),
                  child: Padding(
              padding: const EdgeInsets.fromLTRB(18, 20, 18, 16),
              child: Column(children: [
                Row(children: [
                  Container(
                    padding: const EdgeInsets.all(3),
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(
                          color: c.brandSolid.withValues(alpha: 0.55), width: 1.6),
                    ),
                    child: Avatar(AppState.initialsOf(_app.myName),
                        size: 64, hueShift: 1),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(_app.myName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w700,
                                  letterSpacing: -0.2)),
                          const SizedBox(height: 2),
                          Text(_app.myRoleLine,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontSize: 12.5, color: c.muted)),
                          const SizedBox(height: 8),
                          Wrap(spacing: 6, runSpacing: 6, children: [
                            const Pill('Staff', tone: Tone.brand),
                            if (_staffCode != '—')
                              Pill(_staffCode, tone: Tone.neutral),
                          ]),
                        ]),
                  ),
                ]),
                // The web's profile has no figures (`settings/profile/page.tsx`).
                // See `web_parity.dart`.
                if (appOnlyExtras) ...[
                const SizedBox(height: 16),
                Container(height: 1, color: c.hairline),
                const SizedBox(height: 12),
                // Read, or an em dash. Never a literal: these figures once
                // printed a stranger's code and a timetable load nothing reads.
                Row(children: [
                  _fig(c, 'DAYS PRESENT', _presentThisMonth, Tone.brand),
                  _vr(c),
                  _fig(c, 'WAITING ON ME', '$waiting',
                      waiting == 0 ? Tone.success : Tone.destructive),
                  _vr(c),
                  _fig(c, 'YEAR', _app.activeYear?.label ?? '—', Tone.neutral),
                ]),
                ],
              ]),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 22),

            // ── account: first, because it is what this screen is for ──
            //
            // "My work" used to sit here and repeated the staff home's tiles
            // row for row (attendance, leave, register, approvals, marks,
            // payslips, tickets). Every one is still a tile on Home.
            _label(c, 'Account'),
            // Which login this is, and the way to the others on the phone —
            // the same popup the app bar's avatar opens.
            SRCard(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 4),
              child: AccountRow(onTap: () => showAccountSheet(context)),
            ),
            const SizedBox(height: 10),

            // What the office holds on file, read-only. Every value comes off
            // this login's own `staff` row or the signed-in account.
            SRCard(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text('Your details',
                        style: const TextStyle(
                            fontSize: 14, fontWeight: FontWeight.w700)),
                  ),
                  const Pill('Kept by the office', tone: Tone.neutral),
                ]),
                const SizedBox(height: 14),
                // The web's profile shows the sign-in email and phone; the
                // staff code, designation, department and joining date are on
                // the office's staff form only. See `web_parity.dart`.
                _detailGrid(c, [
                  if (appOnlyExtras) ...[
                    ('Staff code', _staffCode, Icons.badge_outlined),
                    ('Designation', _field('designation'), Icons.work_outline),
                    ('Department', _field('department'), Icons.apartment_outlined),
                    ('Joined', _joined, Icons.event_outlined),
                  ],
                  ('Email', _email, Icons.alternate_email),
                  ('Phone', _field('phone'), Icons.phone_outlined),
                ]),
                const SizedBox(height: 12),
                Row(children: [
                  Icon(Icons.lock_outline, size: 13, color: c.faint),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                        'Something wrong? Ask the school office to correct it.',
                        style: TextStyle(fontSize: 11.5, color: c.faint)),
                  ),
                ]),
              ]),
            ),
            const SizedBox(height: 10),

            // The things a person may change about their own login.
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              child: Column(children: [
                // Opens the change screen — the web profile's `PasswordCard`,
                // the same `updateUser` call.
                _row(c, Icons.key_outlined, 'Change password',
                    'Choose a new one — no code needed while signed in',
                    () => _app.isShowroom
                        ? _toast('Sign in to change a password')
                        : Navigator.of(context).pushNamed('/change-password'),
                    tone: Tone.brand),
                if (_app.canSwitchDoor) ...[
                  _divider(c),
                  _row(
                      c,
                      Icons.swap_horiz,
                      'Switch school or role',
                      '${_app.schoolName} · ${_app.doors.length} open to you',
                      () => showAccountSheet(context),
                      tone: Tone.info),
                ],
                if (_app.canSwitchYear) ...[
                  _divider(c),
                  _row(c, Icons.calendar_month_outlined, 'Academic year',
                      _app.activeYear?.label ?? '—', () => showYearPicker(context),
                      tone: Tone.success),
                ],
                // Drawn as a door and only ever answered with a toast. See
                // `web_parity.dart`.
                if (appOnlyExtras) ...[
                  _divider(c),
                  _row(c, Icons.brightness_6_outlined, 'Appearance',
                      'Follows your phone\'s light or dark setting',
                      () => _toast('Set in your phone settings'),
                      tone: Tone.neutral),
                ],
              ]),
            ),
            const SizedBox(height: 18),

            // ── what the phone may interrupt a teacher for ──
            _label(c, 'Notifications'),
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Column(children: [
                for (final (i, k) in _app.staffAlertPrefs.keys.where(AppState.showsAlertSwitch).indexed) ...[
                  if (i > 0) Container(height: 1, color: c.hairline),
                  _toggle(c, k),
                ],
              ]),
            ),
            const SizedBox(height: 8),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 4),
              // Buckets that name a module reach the school; the rest only
              // quiet this phone. The sentence keeps the two apart.
              child: Text(
                silenced.isEmpty
                    ? 'Everything reaches this phone.'
                    : 'Silenced: ${silenced.join(', ')}. '
                        '${silenced.any(_app.alertPrefReachesSchool) ? 'Where a module is named the school stops sending as well; otherwise ' : 'The school still sends them — '}'
                        'the queues still hold them and only the interruption '
                        'stops.',
                style: TextStyle(fontSize: 11.5, height: 1.5, color: c.faint),
              ),
            ),
            const SizedBox(height: 18),

            // ── school settings a teacher can read but not change ──
            //
            // Only the year is shown: it is the one fact here that is actually
            // read from the school. Claims about configuration nothing reads
            // are worse than a missing row.
            //
            // Not on the web's profile. See `web_parity.dart`.
            if (appOnlyExtras && _app.activeYear != null) ...[
              _label(c, 'How the school is set up'),
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                child: Column(children: [
                  _fact(
                      c,
                      'school-year',
                      Icons.calendar_today_outlined,
                      'Academic year',
                      '${_app.activeYear!.label} · '
                          '${_app.activeYear!.isCurrent ? 'active' : 'a record only'}',
                      'A year is closed by the office. Marks, fees and registers '
                          'all hang off it, so it cannot be switched from a phone.'),
                ]),
              ),
              const SizedBox(height: 18),
            ],

            _label(c, 'About'),
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              child: _row(
                  c,
                  Icons.info_outline,
                  'App version',
                  _version.isEmpty
                      ? 'Reading…'
                      : '$_version · ${Platform.isIOS ? 'iOS' : 'Android'}',
                  null,
                  tone: Tone.neutral),
            ),
            const SizedBox(height: 18),

            // Signs THIS account out and no other. Another login on the
            // phone stays signed in and the app lands in it.
            const AccordionBreak(),
            BrandButton('Sign out', ghost: true, icon: Icons.logout, onTap: () async {
              final name = _app.account.name;
              final next = await _app.signOutAccount();
              if (!context.mounted) return;
              Navigator.of(context).pushNamedAndRemoveUntil(next, (_) => false);
              if (next != '/login') {
                ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                    content: Text('$name signed out · now in '
                        '${_app.account.name}')));
              }
            }),
            const SizedBox(height: 8),
          ],
        );
      },
    );
  }

  // ── pieces ──

  /// The employee number off this login's own `staff` row, or an em dash.
  String get _staffCode {
    if (_app.isShowroom) return 'GH-114';
    final code = (_app.myStaff?['employee_no'] ?? '').toString().trim();
    return code.isEmpty ? '—' : code;
  }

  /// Days at the reader this month: present and late, the way the
  /// my-attendance screen counts them.
  String get _presentThisMonth {
    if (_app.isShowroom) {
      return '${_app.staffCal.values.where((x) => x == 'P' || x == 'T').length}';
    }
    if (!_app.myAttendanceLoaded) return '—';
    return '${_app.myAttendance.values.where((x) => x == 'P' || x == 'T').length}';
  }

  Widget _vr(SRColors c) => Container(width: 1, height: 34, color: c.hairline);

  Widget _fig(SRColors c, String label, String value, Tone tone) => Expanded(
        child: Column(children: [
          Text(label,
              style: TextStyle(
                  fontSize: 9,
                  fontWeight: FontWeight.w600,
                  letterSpacing: 0.6,
                  color: c.faint)),
          const SizedBox(height: 3),
          Text(value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w700,
                  height: 1.1,
                  color: c.tone[tone])),
        ]),
      );

  Widget _label(SRColors c, String text) => SectionLabel(text);

  Widget _divider(SRColors c) => Padding(
        padding: const EdgeInsets.only(left: 58),
        child: Container(height: 1, color: c.hairline),
      );

  /// A text column off this login's own `staff` row, or an em dash.
  String _field(String key) {
    if (_app.isShowroom) {
      return switch (key) {
        'designation' => 'Senior Teacher',
        'department' => 'Mathematics',
        'phone' => '+91 98450 12345',
        _ => '—',
      };
    }
    final v = (_app.myStaff?[key] ?? '').toString().trim();
    return v.isEmpty ? '—' : v;
  }

  /// The address this phone is signed in as, falling back to the staff row.
  String get _email {
    if (_app.isShowroom) return 'sunita.nair@greenwood.edu';
    final signed = _app.activeSaved?.email ?? '';
    if (signed.isNotEmpty) return signed;
    return _field('email');
  }

  /// `date_of_joining`, written as "12 Jun 2021" whatever the phone's locale.
  String get _joined {
    if (_app.isShowroom) return '04 Jun 2019';
    final raw = (_app.myStaff?['date_of_joining'] ?? '').toString();
    final d = DateTime.tryParse(raw);
    if (d == null) return '—';
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    return '${d.day.toString().padLeft(2, '0')} ${months[d.month - 1]} ${d.year}';
  }

  /// Two columns of label-over-value, each with a small leading icon.
  Widget _detailGrid(SRColors c, List<(String, String, IconData)> items) {
    Widget cell((String, String, IconData) item) => Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: Icon(item.$3, size: 15, color: c.faint),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(item.$1,
                    style: TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w600,
                        letterSpacing: 0.2,
                        color: c.faint)),
                const SizedBox(height: 2),
                Text(item.$2,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                        fontSize: 13, fontWeight: FontWeight.w600, height: 1.3)),
              ]),
            ),
          ],
        );

    final rows = <Widget>[];
    for (var i = 0; i < items.length; i += 2) {
      if (i > 0) rows.add(const SizedBox(height: 14));
      rows.add(Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(child: cell(items[i])),
        const SizedBox(width: 12),
        Expanded(
            child: i + 1 < items.length
                ? cell(items[i + 1])
                : const SizedBox.shrink()),
      ]));
    }
    return Column(children: rows);
  }

  /// A setting this login can read but not change. It used to be a row that
  /// toasted "not built yet"; saying who owns it is more use than a stub.
  Widget _fact(SRColors c, String key, IconData icon, String title, String value,
      String why) {
    final open = _open == key;
    return Column(children: [
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => setState(() => _open = open ? null : key),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 11),
          child: Row(children: [
            Icon(icon, size: 18, color: c.muted),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title,
                    style: const TextStyle(
                        fontSize: 13.5, fontWeight: FontWeight.w500)),
                Text(value, style: TextStyle(fontSize: 11.5, color: c.muted)),
              ]),
            ),
            const Pill('Office', tone: Tone.neutral),
            const SizedBox(width: 7),
            AnimatedRotation(
              turns: open ? 0.25 : 0,
              duration: const Duration(milliseconds: 150),
              child: Icon(Icons.chevron_right, size: 17, color: c.faint),
            ),
          ]),
        ),
      ),
      if (open)
        Padding(
          padding: const EdgeInsets.fromLTRB(40, 0, 12, 12),
          child: Text(why,
              style: TextStyle(fontSize: 12, height: 1.5, color: c.muted)),
        ),
    ]);
  }

  Widget _toggle(SRColors c, String key) {
    final on = _app.staffAlertPrefs[key] ?? true;
    final sub = switch (key) {
      'Approvals' => 'Leave and banded money waiting on me',
      'Attendance' => 'An unmarked register at the cut-off',
      'Fees' => 'Counter collections and reversals',
      'Messages' => 'Replies from a parent',
      'Help desk' => 'Tickets on a queue I hold a seat on',
      _ => 'New enquiries at the front desk',
    };
    // `setAlertPref`, not the map.
    //
    // This was `setState(() => _app.staffAlertPrefs[key] = !on)` — a write to
    // an in-memory Dart map and nothing else. A teacher who silenced "Fees"
    // was still texted, still e-mailed, and found the switch back on at the
    // next app launch; the one real preference surface the product has,
    // `notification_preferences` (0525), was unreachable from the phone. The
    // setter in `app_state.dart` persists the switch to the device AND, where
    // the bucket names a module the alert catalogue knows, upserts the
    // declinable channels (push and email) on the signed-in person's own rows
    // — which the sender honours.
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => _app.setAlertPref(key, !on, staff: true),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(
                  child: Text(key,
                      style: const TextStyle(
                          fontSize: 13.5, fontWeight: FontWeight.w600)),
                ),
                // Which switches stop the email and which only quiet the phone.
                // 'Messages' has no module in the catalogue, so its row would
                // otherwise imply a reach it does not have.
                if (appOnlyExtras && !_app.alertPrefReachesSchool(key)) ...[
                  const SizedBox(width: 7),
                  const Pill('This phone only', tone: Tone.neutral),
                ],
              ]),
              Text(sub, style: TextStyle(fontSize: 11.5, color: c.faint)),
            ]),
          ),
          const SizedBox(width: 10),
          AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            curve: Curves.easeOut,
            width: 44,
            height: 26,
            padding: const EdgeInsets.all(3),
            alignment: on ? Alignment.centerRight : Alignment.centerLeft,
            decoration: BoxDecoration(
              gradient: on ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
              color: on ? null : c.hairline,
              borderRadius: BorderRadius.circular(999),
            ),
            child: Container(
              width: 20,
              height: 20,
              decoration:
                  const BoxDecoration(color: Colors.white, shape: BoxShape.circle),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _row(SRColors c, IconData icon, String label, String sub,
          VoidCallback? onTap, {Tone tone = Tone.neutral}) =>
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 11),
          child: Row(children: [
            NavChip(icon: icon, tone: tone, size: 36, radius: 11),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(label,
                    style: const TextStyle(
                        fontSize: 13.5, fontWeight: FontWeight.w600)),
                const SizedBox(height: 1),
                Text(sub,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11.5, color: c.muted)),
              ]),
            ),
            if (onTap != null) Icon(Icons.chevron_right, size: 18, color: c.faint),
          ]),
        ),
      );
}
