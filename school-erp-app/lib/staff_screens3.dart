import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import 'app_state.dart';
import 'staff_modules.dart';
import 'desk_data.dart';
import 'desk_screens.dart';
import 'face/face_attendance.dart' show FaceAttendance;
import 'face/face_attendance_screen.dart' show faceAttendanceDoorVisible, faceAttendanceRoute;
import 'leave_data.dart';
import 'leave_doc_viewer.dart';
import 'leave_form_widgets.dart';
import 'leave_history.dart';
import 'parent_screens.dart' show Meter;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

final _app = AppState.I;

// ═════════════════════════ Ticket management ═════════════════════════

/// The staff side of the parent Help Desk — the leave shape: a parent raises
/// a ticket, it waits here, the reply lands back on their screen.
class StaffTicketsScreen extends StatefulWidget {
  const StaffTicketsScreen({super.key});

  @override
  State<StaffTicketsScreen> createState() => _StaffTicketsScreenState();
}

class _StaffTicketsScreenState extends State<StaffTicketsScreen> {
  List<DeskTicket> _tickets = const [];
  List<DeskStatus> _statuses = const [];
  bool _loading = true;
  String _lens = 'open';

  // ── the narrowing, on top of the lens ──
  final _search = TextEditingController();
  String _queue = 'all';
  String _priority = 'all';
  String _sort = 'updated';

  @override
  void initState() {
    super.initState();
    _search.addListener(() => setState(() {}));
    if (!_app.isShowroom) _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final tickets = await Desk.tickets();
    final statuses = await Desk.statuses();
    if (!mounted) return;
    setState(() {
      _tickets = tickets;
      _statuses = statuses;
      _loading = false;
    });
  }

  /// Open means "not in a status the school marked terminal" — never a
  /// comparison against the word "Closed", which a school may rename to
  /// "Settled" this afternoon.
  bool _settled(DeskTicket t) =>
      _statuses.where((s) => s.slug == t.status).firstOrNull?.isTerminal ?? false;

  bool _inLensKey(DeskTicket t, String key) => switch (key) {
        'open' => !_settled(t),
        'done' => _settled(t),
        'mine' => t.mine,
        _ => true,
      };

  /// Everything but the lens: the tab counts are counted over this, so the
  /// number on a tab is what tapping it shows.
  bool _passesFilters(DeskTicket t) =>
      (_queue == 'all' || t.queueId == _queue) &&
      (_priority == 'all' || t.priority == _priority) &&
      ticketMatches(t, _search.text);

  bool get _filtered => _queue != 'all' || _priority != 'all';

  /// The desks seen on the tickets themselves — the queues this login can
  /// actually see a ticket in, not every queue the school has.
  List<({String key, String label})> get _queueOptions {
    final seen = <String, String>{};
    for (final t in _tickets) {
      if (t.queueId != null) seen[t.queueId!] = t.queueName ?? 'Unnamed desk';
    }
    final list = seen.entries.toList()..sort((a, b) => a.value.compareTo(b.value));
    return [
      (key: 'all', label: 'Every desk'),
      for (final e in list) (key: e.key, label: e.value),
    ];
  }

  static const _priorities = [
    (key: 'all', label: 'Any priority'),
    (key: 'urgent', label: 'Urgent'),
    (key: 'high', label: 'High'),
    (key: 'medium', label: 'Medium'),
    (key: 'low', label: 'Low'),
  ];

  static const _sorts = [
    (key: 'updated', label: 'Recently active'),
    (key: 'newest', label: 'Newest first'),
    (key: 'oldest', label: 'Oldest first'),
    (key: 'priority', label: 'Most urgent first'),
  ];

  static int _rank(String p) => switch (p) {
        'urgent' => 0,
        'high' => 1,
        'low' => 3,
        _ => 2,
      };

  String _labelOf(List<({String key, String label})> opts, String key) =>
      opts.where((o) => o.key == key).firstOrNull?.label ?? key;

  Future<void> _pick(String title, List<({String key, String label})> opts, String current,
      void Function(String) set) async {
    final got = await pickTicketFilter(context, title: title, options: opts, current: current);
    if (got != null && mounted) setState(() => set(got));
  }

  Future<void> _openThread(DeskTicket t) async {
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => TicketThreadScreen(ticketId: t.id, staffView: true),
    ));
    // The thread may have answered it, moved it, or had it reopened by a
    // reply while it was open. Re-read rather than trusting the list.
    if (mounted) await _load();
  }

  Future<void> _raise() async {
    final made = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => const StaffRaiseTicketScreen()),
    );
    if (made == true && mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    if (_app.isShowroom) return _showroom(context);

    final c = context.sr;
    final narrowed = _tickets.where(_passesFilters).toList();
    final shown = narrowed.where((t) => _inLensKey(t, _lens)).toList()
      ..sort((a, b) => switch (_sort) {
            'newest' => b.createdAt.compareTo(a.createdAt),
            'oldest' => a.createdAt.compareTo(b.createdAt),
            'priority' => _rank(a.priority) != _rank(b.priority)
                ? _rank(a.priority).compareTo(_rank(b.priority))
                : b.updatedAt.compareTo(a.updatedAt),
            _ => b.updatedAt.compareTo(a.updatedAt),
          });
    final open = _tickets.where((t) => !_settled(t)).length;
    final queues = _queueOptions;

    return SRScaffold(
      header: PageHead(
        title: 'Tickets',
        sub: _loading ? 'Loading…' : '$open open · whoever answers first picks it up',
        glyph: 'ticket',
        // Raising a ticket needs `helpdesk:edit`, as on the web ("Raise a
        // ticket" is drawn only when `canEdit(session, 'helpdesk')`). A
        // view-only login used to fill the form in and be refused.
        trailing: !_app.can('helpdesk', 'edit') ? null : GestureDetector(
          onTap: _raise,
          child: Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              gradient: LinearGradient(colors: [c.brandSolid, c.brandSolid2]),
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Icon(Icons.add, size: 21, color: Colors.white),
          ),
        ),
      ),
      dock: staffDock,
      children: [
        TicketSearchField(controller: _search, hint: 'Search number, subject or family'),
        const SizedBox(height: 10),
        TicketTabs(
          value: _lens,
          onPick: (k) => setState(() => _lens = k),
          // The web's tabs (`helpdesk/tabs.ts`) have no Finished tab and
          // no sort. See `web_parity.dart`.
          tabs: [
            for (final (key, label) in [
              ('open', 'Open'),
              if (appOnlyExtras) ('done', 'Finished'),
              ('mine', 'Mine'),
              ('all', 'All'),
            ])
              (key: key, label: label, count: narrowed.where((t) => _inLensKey(t, key)).length),
          ],
        ),
        const SizedBox(height: 10),
        SizedBox(
          height: 34,
          child: ListView(scrollDirection: Axis.horizontal, children: [
            TicketFilterChip(
              icon: Icons.inbox_outlined,
              label: _labelOf(queues, _queue),
              active: _queue != 'all',
              onTap: () => _pick('Desk', queues, _queue, (v) => _queue = v),
            ),
            const SizedBox(width: 7),
            TicketFilterChip(
              icon: Icons.flag_outlined,
              label: _labelOf(_priorities, _priority),
              active: _priority != 'all',
              onTap: () => _pick('Priority', _priorities, _priority, (v) => _priority = v),
            ),
            if (appOnlyExtras) ...[
            const SizedBox(width: 7),
            TicketFilterChip(
              icon: Icons.sort,
              label: _labelOf(_sorts, _sort),
              active: false,
              onTap: () => _pick('Sort by', _sorts, _sort, (v) => _sort = v),
            ),
            ],
            if (_filtered) ...[
              const SizedBox(width: 7),
              Center(
                child: GestureDetector(
                  onTap: () => setState(() {
                    _queue = 'all';
                    _priority = 'all';
                  }),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    child: Text('Clear',
                        style: TextStyle(
                            fontSize: 12, fontWeight: FontWeight.w700, color: c.brandInk)),
                  ),
                ),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 12),
        if (_loading)
          const Center(
              child: Padding(padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (shown.isEmpty)
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
            child: Column(children: [
              Icon(Icons.inbox_outlined, size: 30, color: c.faint),
              const SizedBox(height: 10),
              Text(
                  _search.text.trim().isNotEmpty || _filtered
                      ? 'Nothing matches'
                      : switch (_lens) {
                          'open' => 'Nothing is waiting',
                          'done' => 'Nothing finished yet',
                          'mine' => 'You have not raised one',
                          _ => 'No tickets on your desks',
                        },
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(
                  _search.text.trim().isNotEmpty || _filtered
                      ? 'Try another word, or clear the filters.'
                      : 'A ticket reaches you through a queue you hold a seat on, or by '
                          'being assigned to you. The office sets the rosters up under '
                          'Settings → Help desk.',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              if (_search.text.trim().isNotEmpty || _filtered) ...[
                const SizedBox(height: 14),
                BrandButton('Clear search and filters', ghost: true, onTap: () {
                  _search.clear();
                  setState(() {
                    _queue = 'all';
                    _priority = 'all';
                  });
                }),
              ],
            ]),
          )
        else
          TicketRowList(children: [
            for (final t in shown)
              TicketRow(
                ticket: t,
                statuses: _statuses,
                staffView: true,
                onTap: () => _openThread(t),
              ),
          ]),
        // The read is bounded at the web's own ceiling (`Desk.tickets()`), and
        // the counts above are computed over that slice. Said rather than left
        // to be trusted.
        if (_tickets.length >= 500) ...[
          const SizedBox(height: 10),
          Text(
              'The newest 500 tickets are shown, and the figures above count '
              'those. Older ones are on the web.',
              style: TextStyle(fontSize: 11.5, color: c.faint)),
        ],
      ],
    );
  }

  /// The showroom. No session, so no school to read a ticket from — this
  /// draws the fixtures in `AppState`, and `_ReplyBox` writes back to them.
  Widget _showroom(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final open = _app.tickets.where((t) => t.status == 'Open').length;
        return SRScaffold(
          header: PageHead(
              title: 'Tickets', sub: '$open open · front desk answers first',
              glyph: 'ticket'),
          dock: staffDock,
          children: [
            for (final t in _app.tickets) ...[
              SRCard(
                accent: t.status == 'Open' ? c.tone[Tone.warning] : null,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(
                        child: Text(t.subject,
                            style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600))),
                    Pill(t.status,
                        dot: true,
                        tone: switch (t.status) {
                          'Answered' => Tone.success,
                          'Closed' => Tone.neutral,
                          _ => Tone.warning,
                        }),
                  ]),
                  Text('Priya Sharma · parent of Aarav, V A · opened ${t.opened}',
                      style: TextStyle(fontSize: 11.5, color: c.faint)),
                  if (t.answer.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(color: c.canvas, borderRadius: BorderRadius.circular(13)),
                      child: Text(t.answer, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
                    ),
                  ],
                  if (t.status == 'Open') ...[
                    const SizedBox(height: 10),
                    _ReplyBox(ticket: t),
                  ] else if (t.status == 'Answered') ...[
                    const SizedBox(height: 10),
                    BrandButton('Close ticket', ghost: true, onTap: () => _app.closeTicket(t)),
                  ],
                ]),
              ),
              const SizedBox(height: 12),
            ],
            Center(
              child: Text('An answer notifies the parent in their Help Desk, like a leave decision.',
                  style: TextStyle(fontSize: 12, color: c.faint), textAlign: TextAlign.center),
            ),
          ],
        );
      },
    );
  }
}

class _ReplyBox extends StatefulWidget {
  const _ReplyBox({required this.ticket});
  final Ticket ticket;
  @override
  State<_ReplyBox> createState() => _ReplyBoxState();
}

class _ReplyBoxState extends State<_ReplyBox> {
  final reply = TextEditingController();

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Column(children: [
      TextField(
        controller: reply,
        minLines: 2,
        maxLines: 4,
        decoration: InputDecoration(
          hintText: 'Write the answer the parent will see…',
          hintStyle: TextStyle(fontSize: 13, color: c.faint),
          filled: true,
          fillColor: c.canvas,
          border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13), borderSide: BorderSide(color: c.hairline)),
          enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13), borderSide: BorderSide(color: c.hairline)),
          focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(13),
              borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
        ),
      ),
      const SizedBox(height: 9),
      BrandButton('Send answer', onTap: () {
        if (reply.text.trim().isEmpty) {
          ScaffoldMessenger.of(context)
              .showSnackBar(const SnackBar(content: Text('Write the answer first')));
          return;
        }
        _app.answerTicket(widget.ticket, reply.text);
        reply.clear();
      }),
    ]);
  }
}

// ═════════════════════════ Front desk ═════════════════════════

class FrontDeskScreen extends StatefulWidget {
  const FrontDeskScreen({super.key});
  @override
  State<FrontDeskScreen> createState() => _FrontDeskScreenState();
}

class _FrontDeskScreenState extends State<FrontDeskScreen> {
  final name = TextEditingController();

  /// The number the school can call back on.
  ///
  /// `front_office_visitors.contact` is `text not null`
  /// (supabase/migrations/0154_front_office.sql:75) and this sheet had no
  /// field for it, so the insert behind "Issue gate pass" sent name alone and
  /// Postgres refused every FIRST-TIME visitor with a raw not-null-violation
  /// sentence in a snackbar. Only somebody already on the master roll got
  /// through. It is also the key the master row is MATCHED on, here and on the
  /// web (`src/features/front-office/actions.ts`), so a visitor logged without
  /// one could never be found again and would be duplicated on their next
  /// visit.
  final contact = TextEditingController();
  int purpose = 0;
  static const purposes = ['Admission enquiry', 'Fee counter', 'Meet a teacher', 'Delivery'];

  /// The web's form takes the purpose as free text ("Purpose of Visit",
  /// `register-visitor-form.tsx`), at least two characters. The fixed chips
  /// above are app-only (`web_parity.dart`); this field stands in for them.
  final purposeText = TextEditingController();

  String get _purpose =>
      appOnlyExtras ? purposes[purpose] : purposeText.text.trim();

  @override
  void dispose() {
    name.dispose();
    contact.dispose();
    purposeText.dispose();
    super.dispose();
  }

  /* ── the live gate log ───────────────────────────────────────────────── */
  //
  // Three `const` visitors used to live in `AppState`, and the strip above
  // them read "3 Enquiries · 2 Post in" — both of those literals. Checking
  // somebody in inserted into the Dart list, so the gate log on the phone and
  // the one at the desk were different logs.
  ModuleBoard<VisitorRow> _board = const ModuleBoard();
  bool _loading = true, _busy = false;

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
    final b = await StaffModules.visitors();
    if (!mounted) return;
    setState(() {
      _board = b;
      _loading = false;
    });
  }

  Future<void> _checkIn() async {
    if (_busy) return;
    if (name.text.trim().isEmpty) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('A name is required')));
      return;
    }
    // Seven, the same floor the web's form applies
    // (`src/features/front-office/schema.ts`). Said here as well as in
    // `StaffModules.checkIn` so a clerk at the gate is told before the round
    // trip, not after it.
    if (!_app.isShowroom && contact.text.trim().length < 7) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('A contact number is required — the gate log is '
              'keyed on it')));
      return;
    }
    if (_purpose.length < 2) {
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Give the purpose of visit')));
      return;
    }
    if (_app.isShowroom) {
      _app.checkInVisitor(name.text, _purpose);
      name.clear();
      purposeText.clear();
      return;
    }
    setState(() => _busy = true);
    final message = await StaffModules.checkIn(
        name: name.text,
        purpose: _purpose,
        contact: contact.text);
    if (!mounted) return;
    setState(() => _busy = false);
    if (message != null) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
      return;
    }
    final purposeSent = _purpose;
    name.clear();
    contact.clear();
    purposeText.clear();
    // A phone-only alert to the clerk who just did it; the web raises none.
    // See `web_parity.dart`.
    if (appOnlyExtras) {
      _app.notify('Front desk',
          'Visitor in — $purposeSent', 'front-office');
    }
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final demo = _app.isShowroom;
        final live = _board.rows;
        final inside = demo
            ? _app.visitors.where((v) => v.outAt == null).length
            : live.where((v) => v.inside).length;
        final today = demo ? _app.visitors.length : live.length;
        return SRScaffold(
          header: PageHead(
              title: 'Front desk',
              sub: demo
                  ? 'Demo data · $inside inside now'
                  : _loading
                      ? 'Reading the gate log…'
                      : '$inside inside now · $today today',
              glyph: 'front-office'),
          dock: staffDock,
          children: [
            SRCard(
              padding: const EdgeInsets.symmetric(vertical: 13),
              child: Row(children: [
                _mini(c, '$inside', 'Inside', c.brandInk),
                Container(width: 1, height: 40, color: c.hairline),
                _mini(c, '$today', 'Today', c.tone[Tone.info]!),
                // Counted off the log's own purposes. These two used to be
                // the literals `3` and `2`. Not on the web's front office,
                // which counts no purposes. See `web_parity.dart`.
                if (appOnlyExtras) ...[
                Container(width: 1, height: 40, color: c.hairline),
                _mini(
                    c,
                    demo
                        ? '3'
                        : '${live.where((v) => v.purpose.toLowerCase().contains('enquiry')).length}',
                    'Enquiries',
                    c.tone[Tone.warning]!),
                Container(width: 1, height: 40, color: c.hairline),
                _mini(
                    c,
                    demo
                        ? '2'
                        : '${live.where((v) => v.purpose.toLowerCase().contains('deliver') || v.purpose.toLowerCase().contains('post')).length}',
                    'Deliveries',
                    c.tone[Tone.success]!),
                ],
              ]),
            ),
            const SizedBox(height: 14),
            // Only for a login that may add to the gate log, as the web's
            // `/front-office/visitors/new` asks `front_office:edit`. A
            // view-only login used to fill the whole form in and be refused
            // on the button.
            if (demo || _app.can('front_office', 'edit')) ...[
            SRCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Check a visitor in', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                const SizedBox(height: 10),
                TextField(
                  controller: name,
                  decoration: InputDecoration(
                    hintText: 'Visitor name',
                    hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
                    filled: true,
                    fillColor: c.canvas,
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
                    enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
                    focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
                  ),
                ),
                const SizedBox(height: 10),
                // Required by the table and by the desk: the web's own form
                // asks for at least seven characters and refuses without it.
                TextField(
                  controller: contact,
                  keyboardType: TextInputType.phone,
                  decoration: InputDecoration(
                    hintText: 'Contact number',
                    hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
                    filled: true,
                    fillColor: c.canvas,
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
                    enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
                    focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
                  ),
                ),
                const SizedBox(height: 10),
                if (!appOnlyExtras)
                TextField(
                  controller: purposeText,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    hintText: 'Purpose of visit',
                    hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
                    filled: true,
                    fillColor: c.canvas,
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
                    enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
                    focusedBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(14),
                        borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
                  ),
                ),
                if (appOnlyExtras)
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final (i, p) in purposes.indexed)
                    GestureDetector(
                      onTap: () => setState(() => purpose = i),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                        decoration: BoxDecoration(
                          color: c.card,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: purpose == i ? c.brandSolid : c.hairline, width: 1.5),
                        ),
                        child: Text(p,
                            style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: purpose == i ? c.brandInk : c.muted)),
                      ),
                    ),
                ]),
                const SizedBox(height: 12),
                // What the button does, which is log a visit.
                //
                // It read "Issue gate pass" and issued no gate pass: a pass
                // is a separate object on the web — `front_office_gate_passes`
                // with its own `pass_no`, a validity window, a QR token, an
                // approval chain and exit verification (0154:141-168) — and
                // no table in that family is touched anywhere in `mobile/`.
                // The phone writes one `front_office_visitor_logs` row, with
                // a badge number minted the way the web mints it. That is a
                // check-in, and the card above this button already calls it
                // one. Promising a pass left a clerk believing something
                // printable and verifiable existed.
                BrandButton(_busy ? 'Checking in…' : 'Check the visitor in',
                    icon: Icons.how_to_reg_outlined,
                    onTap: _busy ? null : _checkIn),
              ]),
            ),
            const SizedBox(height: 14),
            ],
            SRCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Visitor log', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                const SizedBox(height: 4),
                if (demo)
                  for (final (i, v) in _app.visitors.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 11),
                      child: Row(children: [
                        Avatar(v.initials, size: 36, hueShift: i % 3),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(v.name, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                            Text('${v.purpose} · ${v.pass} · in ${v.inAt}${v.outAt != null ? ' · out ${v.outAt}' : ''}',
                                style: TextStyle(fontSize: 12, color: c.muted)),
                          ]),
                        ),
                        if (v.outAt == null)
                          GestureDetector(
                            onTap: () => _app.checkOutVisitor(v),
                            child: const Pill('Check out', tone: Tone.warning, dot: true),
                          )
                        else
                          const Pill('Out', tone: Tone.neutral),
                      ]),
                    ),
                  ]
                else if (_loading)
                  const Padding(
                      padding: EdgeInsets.symmetric(vertical: 22),
                      child: Center(child: CircularProgressIndicator()))
                else if (_board.error != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    child: Text(_board.error!,
                        style: TextStyle(
                            fontSize: 12.5, height: 1.45, color: c.muted)),
                  )
                else if (live.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    child: Text('Nobody has been checked in today.',
                        style: TextStyle(fontSize: 12.5, color: c.muted)),
                  )
                else
                  for (final (i, v) in live.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 11),
                      child: Row(children: [
                        Avatar(AppState.initialsOf(v.name), size: 36, hueShift: i % 3),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(v.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w600)),
                                Text(
                                    [
                                      if (v.purpose.isNotEmpty) v.purpose,
                                      if (v.badge.isNotEmpty) v.badge,
                                      if (v.inAt != null) 'in ${_clockOf(v.inAt!)}',
                                      if (v.outAt != null) 'out ${_clockOf(v.outAt!)}',
                                    ].join(' · '),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style:
                                        TextStyle(fontSize: 12, color: c.muted)),
                              ]),
                        ),
                        if (v.inside)
                          GestureDetector(
                            onTap: () => _checkOut(v),
                            child: const Pill('Check out',
                                tone: Tone.warning, dot: true),
                          )
                        else
                          const Pill('Out', tone: Tone.neutral),
                      ]),
                    ),
                  ],
              ]),
            ),
            // Only for a login that may open Admission; a front-office-only
            // login used to tap through to "Not your screen".
            //
            // Not on the web's front office page. See `web_parity.dart`.
            if (appOnlyExtras && _app.canRoute('/staff/admission')) ...[
            const SizedBox(height: 14),
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
              onTap: () => Navigator.of(context).pushNamed('/staff/admission'),
              child: Row(children: [
                const NavChip(glyph: 'admission', size: 38, radius: 12),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    // The row promised a flow that does not exist. "An
                    // enquiry logged here appears in Admission as a
                    // candidate" reads as "log the walk-in on this screen" —
                    // and there is no enquiry-creation path anywhere in
                    // `mobile/`: `createEnquiry` is a web action, and the
                    // board this card opens says of itself that "records are
                    // taken and decided on the web". So the card offers what
                    // it actually is, a way to the pipeline.
                    const Text('Admission pipeline',
                        style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                    Text('Read the enquiries. A walk-in is taken on the web.',
                        style: TextStyle(fontSize: 11.5, color: c.muted)),
                  ]),
                ),
                Icon(Icons.chevron_right, size: 18, color: c.faint),
              ]),
            ),
            ],
          ],
        );
      },
    );
  }

  static String _clockOf(DateTime d) =>
      '${d.hour % 12 == 0 ? 12 : d.hour % 12}:'
      '${d.minute.toString().padLeft(2, '0')} '
      '${d.hour < 12 ? 'am' : 'pm'}';

  Future<void> _checkOut(VisitorRow v) async {
    final message = await StaffModules.checkOut(v);
    if (!mounted) return;
    if (message != null) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
      return;
    }
    await _load();
  }

  Widget _mini(SRColors c, String v, String l, Color color) => Expanded(
        child: Column(children: [
          Text(v, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700, color: color)),
          KLabel(l),
        ]),
      );
}

// ═════════════ A staff member's own attendance and leave ═════════════

/// What the school holds ABOUT the teacher, as against the register, which is
/// what she does TO a class. The staff shell had the second and not the first.
class StaffMyAttendanceScreen extends StatefulWidget {
  const StaffMyAttendanceScreen({super.key});
  @override
  State<StaffMyAttendanceScreen> createState() => _StaffMyAttendanceScreenState();
}

class _StaffMyAttendanceScreenState extends State<StaffMyAttendanceScreen> with YearAware<StaffMyAttendanceScreen> {
  /// A register belongs to a session. `initState` has already run, so this
  /// is what re-reads when the year chip moves.
  @override
  void onYearChanged() => _app.loadMyAttendance(force: true);

  /// The day whose card is open. Null until one is tapped, which means today
  /// when today is in the month on screen.
  int? _tapped;

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _app.loadMyAttendance());
    }
  }

  static const _monthNames = [
    '', 'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  bool get _demo => _app.isShowroom;
  int get _year => _demo ? 2026 : _app.myAttYear;
  int get _month => _demo ? 10 : _app.myAttMonth;
  int get _daysInMonth => DateTime(_year, _month + 1, 0).day;

  Map<int, String> get _cal => _demo ? _app.staffCal : _app.myAttendance;
  Map<int, (String, String)> get _punchMap =>
      _demo ? _app.staffPunches : _app.myPunches;

  bool get _isNowMonth {
    final now = DateTime.now();
    return _year == now.year && _month == now.month;
  }

  int? get _todayInMonth {
    if (_demo) return 23;
    final now = DateTime.now();
    return now.year == _year && now.month == _month ? now.day : null;
  }

  int get _sel => _tapped ?? _todayInMonth ?? 1;

  bool _isFuture(int day) {
    if (_demo) return day > 23;
    final now = DateTime.now();
    return DateTime(_year, _month, day)
        .isAfter(DateTime(now.year, now.month, now.day));
  }

  (Tone, IconData, String, String) _info(int day) {
    final st = _cal[day];
    final punch = _punchMap[day];
    final seen = punch == null
        ? ''
        : punch.$2 == '—'
            ? ' · in ${punch.$1}, still on campus'
            : ' · ${punch.$1} to ${punch.$2}';
    return switch (st) {
      'P' => (Tone.success, Icons.check_circle_outline, 'Present', 'Signed in at the reader$seen'),
      'T' => (Tone.warning, Icons.timelapse, 'Late', 'Signed in after the 8:30 cut-off$seen'),
      // 'SL-0042' used to be printed here as the reference of the leave this
      // day was granted against. Nothing on this screen reads a leave
      // record, so it named an application that does not exist.
      'L' => (Tone.info, Icons.event_available_outlined, 'On leave', 'Approved leave'),
      'F' => (Tone.warning, Icons.schedule, 'Half day', 'Morning session only'),
      // Absent had no arm at all, so the office's own `absent` mark read
      // "No record · Nothing at the reader" — which says the reader saw
      // nothing, not that the school marked her away.
      'A' => (Tone.destructive, Icons.cancel_outlined, 'Absent',
          'The school marked you absent$seen'),
      'H' => (Tone.neutral, Icons.celebration_outlined, 'Holiday', 'School closed'),
      _ => (Tone.neutral, Icons.remove_circle_outline, 'No record',
          _isFuture(day)
              ? 'The month has not reached this day'
              : 'Nothing at the reader'),
    };
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final v = _cal.values;
        final present = v.where((x) => x == 'P' || x == 'T').length;
        final late = v.where((x) => x == 'T').length;
        final leave = v.where((x) => x == 'L').length;
        // The office's own `absent` mark, which had no figure at all: it was
        // in the `working` denominator and nowhere else, so the one state a
        // person most needs to see about herself — the school has marked her
        // away, and payroll counts a whole day lost on exactly that mark
        // (0382:44-46) — could only be found by tapping the right cell. The
        // web's month grid gives every person an explicit Absent column.
        // Shown only when the month holds one, the way the register's own
        // tally strip hides a zero: a fifth figure reading 0 on an ordinary
        // month is noise, and it is the month with absences on it that must
        // not look like a month without.
        final absent = v.where((x) => x == 'A').length;
        final working = v.where((x) => x != 'H').length;
        final pct = working == 0 ? 0 : (present * 100 / working).round();
        final (tone, icon, label, note) = _info(_sel);

        return SRScaffold(
          header: PageHead(
            title: 'My attendance',
            sub: '${_app.isShowroom ? 'Demo data' : _app.myName} · '
                '${_monthNames[_month]} $_year',
            glyph: 'attendance',
          ),
          dock: staffDock,
          children: [
            SRCard(
              padding: const EdgeInsets.symmetric(vertical: 13),
              child: Row(children: [
                _f(c, 'PRESENT', '$present', c.tone[Tone.success]!),
                Container(width: 1, height: 38, color: c.hairline),
                if (absent > 0) ...[
                  _f(c, 'ABSENT', '$absent', c.tone[Tone.destructive]!),
                  Container(width: 1, height: 38, color: c.hairline),
                ],
                // The web's month (`my-month.tsx`) counts no late days and no
                // percentage. See `web_parity.dart`.
                if (appOnlyExtras) ...[
                  _f(c, 'LATE', '$late', c.tone[Tone.warning]!),
                  Container(width: 1, height: 38, color: c.hairline),
                ],
                _f(c, 'ON LEAVE', '$leave', c.tone[Tone.info]!),
                if (appOnlyExtras) ...[
                  Container(width: 1, height: 38, color: c.hairline),
                  _f(c, 'MONTH', '$pct%', c.brandInk),
                ],
              ]),
            ),
            const SizedBox(height: 14),
            SRCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                // The web shows this month only, with no way to page or to
                // open a day. See `web_parity.dart`.
                Row(children: [
                  if (appOnlyExtras) ...[
                  GestureDetector(
                    onTap: _demo
                        ? null
                        : () {
                            setState(() => _tapped = null);
                            _app.setMyAttendanceMonth(_year, _month - 1);
                          },
                    child: Icon(Icons.chevron_left,
                        size: 20, color: _demo ? c.faint : c.brandInk),
                  ),
                  const SizedBox(width: 6),
                  ],
                  Expanded(
                      child: Text('${_monthNames[_month]} $_year',
                          style: const TextStyle(
                              fontSize: 14.5, fontWeight: FontWeight.w600))),
                  if (_app.myAttendanceLoading)
                    SizedBox(
                      width: 13,
                      height: 13,
                      child: CircularProgressIndicator(
                          strokeWidth: 2, color: c.brandSolid),
                    )
                  else if (appOnlyExtras)
                    Text('tap a day',
                        style: TextStyle(fontSize: 11, color: c.faint)),
                  if (appOnlyExtras) ...[
                  const SizedBox(width: 6),
                  GestureDetector(
                    onTap: _demo || _isNowMonth
                        ? null
                        : () {
                            setState(() => _tapped = null);
                            _app.setMyAttendanceMonth(_year, _month + 1);
                          },
                    child: Icon(Icons.chevron_right,
                        size: 20,
                        color: _demo || _isNowMonth ? c.faint : c.brandInk),
                  ),
                  ],
                ]),
                const SizedBox(height: 10),
                // Nothing at all for the month is a real answer — a school
                // that does not keep a staff register, or a month before this
                // person joined — and it is said rather than drawn as 31 empty
                // boxes that read as a broken screen.
                if (!_demo && _app.myAttendanceLoaded && _cal.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    child: Text(
                        _app.myAttendanceError ??
                            'The school has no attendance recorded for you in '
                                '${_monthNames[_month]}.',
                        style: TextStyle(
                            fontSize: 12.5, height: 1.45, color: c.muted)),
                  )
                else
                Wrap(spacing: 7, runSpacing: 7, children: [
                  for (var d = 1; d <= _daysInMonth; d++) _day(c, d),
                ]),
              ]),
            ),
            if (appOnlyExtras) ...[
            const SizedBox(height: 12),
            SRCard(
              accent: c.tone[tone],
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                NavChip(icon: icon, tone: tone, size: 42, radius: 13),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(
                        // The month on screen, not the word "October": the
                        // grid pages through the year, so November's 21st was
                        // captioned "21 October".
                        child: Text('$_sel ${_monthNames[_month]}',
                            style: const TextStyle(
                                fontSize: 14.5, fontWeight: FontWeight.w600)),
                      ),
                      Pill(label, tone: tone, dot: true),
                    ]),
                    const SizedBox(height: 5),
                    Text(note,
                        style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
                  ]),
                ),
              ]),
            ),
            ],
            const SizedBox(height: 14),
            SizedBox(
              width: double.infinity,
              child: BrandButton('Apply for leave',
                  icon: Icons.event_busy_outlined,
                  // Opens the form, not just the screen: a button that says
                  // "Apply for leave" landing on a closed form is one more tap
                  // to find the thing it promised.
                  onTap: () => Navigator.of(context)
                      .pushNamed('/staff/my-leave', arguments: const {'apply': true})),
            ),
            const SizedBox(height: 10),
            Center(
              child: Text(
                'Times come from the biometric reader. A correction is a request '
                'to the office, not an edit here.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 11.5, color: c.faint),
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _f(SRColors c, String l, String v, Color col) => Expanded(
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
                  fontSize: 19, fontWeight: FontWeight.w700, height: 1.1, color: col)),
        ]),
      );

  Widget _day(SRColors c, int d) {
    // `_cal`, not `_app.staffCal`.
    //
    // This one line read the SHOWROOM fixture under every login while the
    // tiles above it and the card below it both read `_cal` — so a real
    // teacher's month was somebody else's October: green on the 1st, "on
    // leave" on the 15th and 16th, whatever month she was paging through.
    // 0587 wired the tiles to `my_attendance_days()` and left the grid, and
    // showing a REAL person somebody ELSE's record is the exact fault that
    // migration was written to remove. The halves also contradicted each
    // other visibly: tapping a coloured cell whose live record is empty
    // printed "No record · Nothing at the reader" under it.
    final st = _cal[d];
    final tone = switch (st) {
      'P' => Tone.success,
      'T' => Tone.warning,
      'L' => Tone.info,
      'F' => Tone.warning,
      // `absent` comes back as 'A' from `_attLetter`, and the switch had no
      // arm for it — so a day the office marked absent fell through to
      // neutral and was coloured exactly like a holiday.
      'A' => Tone.destructive,
      'H' => Tone.neutral,
      _ => Tone.neutral,
    };
    final on = _sel == d;
    final blank = st == null;
    return GestureDetector(
      onTap: appOnlyExtras ? () => setState(() => _tapped = d) : null,
      child: Container(
        width: 40,
        height: 40,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: blank ? c.canvas : c.toneBg[tone],
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: on ? c.brandSolid : Colors.transparent, width: 2),
        ),
        child: Text('$d',
            style: TextStyle(
              fontSize: 12.5,
              fontWeight: on ? FontWeight.w700 : FontWeight.w600,
              color: blank ? c.faint : c.tone[tone],
            )),
      ),
    );
  }
}

/// A teacher applying for her own leave, against her own balance, to the
/// person who actually decides it.
///
/// ── What changed, and why it had to ───────────────────────────────────────
/// This screen used to be three invented balances — Casual 4/12, Sick 2/8,
/// Earned 0/15 — offered to every teacher in every school, spent against a
/// hard-coded `'27 Oct'` by pressing 1, 2 or 3, and "sent" by appending to a
/// list in memory. A leave screen exists for exactly one number, the days you
/// have left, and that number was a constant in Dart.
///
/// Everything here now comes off the grant. `my_leave_types()` answers which
/// kinds this person has been ASSIGNED — walking staff, then department, then
/// school, so two teachers in the same room can be offered different numbers —
/// the ledger says what is left of each, `count_leave_days` prices the range
/// she picks, and `submit_leave_request` is what accepts or refuses it. The
/// refusal is shown in the server's own words, because those words are the
/// useful part: "Casual Leave needs 7 day(s) notice" is actionable and
/// "Something went wrong" is not.
///
/// The fixture is kept for the showroom — "Explore with demo data" has no
/// session, so there is nothing to ask and nothing to ask it with.
class StaffMyLeaveScreen extends StatefulWidget {
  const StaffMyLeaveScreen({super.key});
  @override
  State<StaffMyLeaveScreen> createState() => _StaffMyLeaveScreenState();
}

class _StaffMyLeaveScreenState extends State<StaffMyLeaveScreen> with YearAware<StaffMyLeaveScreen> {
  /// A leave ledger belongs to a leave year: the balances, the entitlement
  /// and every application against them. `initState` has already run, so
  /// this is what re-reads when the year chip moves.
  @override
  void onYearChanged() {
    _app.loadStaffLeave(force: true);
    if (mounted) setState(() => _kindId = null);
  }

  final _reason = TextEditingController();

  /// The chosen type, as an id. Null until the board answers — a type cannot
  /// be preselected before we know which ones she holds.
  String? _kindId;

  /// 'full' · 'first' · 'second' — the register's own three states.
  String _span = 'full';

  DateTime? _from, _to;

  /// What `count_leave_days` says the range costs. Null means "not asked yet"
  /// or "could not ask", and the chip then shows a dash rather than a guess.
  double? _cost;
  bool _costing = false;

  /// Monotonic, so a slow answer for an abandoned range cannot overwrite a
  /// fast one for the range now on screen.
  int _costSeq = 0;

  bool _asking = false;
  bool _sending = false;

  /// The server's last refusal, kept on screen. A toast carrying "Not enough
  /// Casual Leave balance: 2 available, 4 requested" is gone before anybody
  /// has finished reading it.
  String? _refusal;

  /// Documents chosen but not sent. There is no request id to put them under
  /// until `submit_leave_request` has minted the row, so they are held as bytes
  /// and uploaded on the far side of a successful submit — which is also what
  /// stops a refused application from stranding objects in the bucket.
  final List<PendingDoc> _staged = [];

  /// What is already attached, per request id.
  Map<String, List<LeaveDoc>> _attached = const {};
  bool _busyDoc = false;

  @override
  void initState() {
    super.initState();
    // After the frame, never during it.
    //
    // `loadStaffLeave` is async but its first guard is `session == null`, so
    // with a real session it runs SYNCHRONOUSLY as far as its first `await` —
    // and `notifyListeners()` sits above that line. Called straight from
    // `initState` it therefore fires while the tree is still building, and
    // every mounted `ListenableBuilder` on `AppState` (the dock, the shell,
    // the launcher underneath) is marked dirty mid-build. That is
    // "setState() or markNeedsBuild() called during build" — the red screen.
    //
    // It only ever bit a signed-in reader: with no session the loader returns
    // on that first line, so the showroom and every widget test stayed clean
    // and the crash looked like bad data rather than bad timing.
    //
    // Every other screen in the app already does this — 29 of them, including
    // `StaffMyAttendanceScreen` two screens up, which is the same shape.
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      await _app.loadStaffLeave();
      await _syncDocs();
    });

    // And again whenever the board changes under us.
    //
    // `await loadStaffLeave()` is NOT enough on its own: the board lives on
    // `AppState` and is shared with the staff home's tile, so the loader
    // returns immediately when another caller already has a read in flight
    // (`if (staffLeaveLoading) return;`) or when it is cached
    // (`if (staffLeave.loaded && !force) return;`). In the first case the await
    // completes before any application exists, `_syncDocs` sees an empty list,
    // and nothing ever asks again — every paper-clip silently missing. The
    // listener closes that: it fires when the read lands and reconciles then.
    _app.addListener(_syncDocs);
  }

  /// Fetch the documents when, and only when, the set of applications changes.
  ///
  /// Guarded on the id set rather than on a flag, because `AppState` notifies
  /// for everything — a fee dashboard, a chat message — and re-querying on each
  /// would be a read per notification.
  String _docsFor = '';
  bool _docsLoading = false;

  Future<void> _syncDocs() async {
    final ids = _app.staffLeave.applications.map((a) => a.id).toList();
    final key = ids.join(',');
    if (key == _docsFor || _docsLoading) return;
    _docsLoading = true;
    try {
      _docsFor = key;
      if (ids.isEmpty) {
        if (mounted) setState(() => _attached = const {});
        return;
      }
      final map = await LeaveDocs.forRequests(ids, LeaveSide.staff);
      if (mounted) setState(() => _attached = map);
    } finally {
      _docsLoading = false;
    }
  }

  /// Re-read after a write of our own, where the id set may be unchanged but
  /// the documents on it are not.
  Future<void> _loadDocs() async {
    _docsFor = '';
    await _syncDocs();
  }

  /// Arrived from an "Apply for leave" button: open the form straight away.
  /// Read once — after that the header row is the reader's to toggle.
  bool _readArgs = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_readArgs) return;
    _readArgs = true;
    final args = ModalRoute.of(context)?.settings.arguments;
    if (args is Map && args['apply'] == true) _asking = true;
  }

  @override
  void dispose() {
    _app.removeListener(_syncDocs);
    _reason.dispose();
    super.dispose();
  }

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  bool get _isHalf => _span != 'full';

  /// Half a day is one date, so the second box has nothing to ask.
  DateTime? get _end => _isHalf ? _from : _to;

  Future<void> _pick(bool isFrom, StaffLeaveBoard board) async {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);

    // The school's notice period is the earliest a start date may be. A type
    // may demand more than the school's floor and `submit_leave_request` says
    // so in words — but offering a date the FLOOR already refuses is a
    // rejection the form could have avoided asking for.
    //
    // With NO notice period the floor is not today, and this used to make it
    // today regardless: `today.add(Duration(days: minNoticeDays))` is today
    // when the school asks for 0 days' notice, so the picker refused every
    // past date and the commonest application a teacher makes — regularising
    // yesterday's absence, a fever already on the register — could not be
    // made on the phone at all. She had to go to a computer.
    //
    // Nothing else refuses it. `submit_leave_request` rejects a past start
    // only `if v_notice > 0 and p_start_date < current_date + v_notice`
    // (0584), the browser's two date fields carry no `min`
    // (`leave-apply-panel.tsx`), and `applyLeaveSchema` refines only
    // `end >= start`. A year back, for the reason the parent leave screen
    // already opens a year back: explaining an absence the register has
    // already recorded is the common case.
    final earliest = board.minNoticeDays > 0
        ? today.add(Duration(days: board.minNoticeDays))
        : today.subtract(const Duration(days: 365));
    final first = isFrom ? earliest : (_from ?? earliest);

    final want = isFrom ? (_from ?? earliest) : (_to ?? _from ?? earliest);
    final picked = await showDatePicker(
      context: context,
      initialDate: want.isBefore(first) ? first : want,
      firstDate: first,
      lastDate: today.add(const Duration(days: 365)),
      helpText: isFrom
          ? (_isHalf ? 'Which day' : 'First day of leave')
          : 'Last day of leave',
    );
    if (picked == null) return;

    setState(() {
      if (isFrom) {
        _from = picked;
        if (_to == null || _to!.isBefore(picked)) _to = picked;
      } else {
        _to = picked.isBefore(_from ?? picked) ? _from : picked;
      }
    });
    _price();
  }

  /// Ask the server what the range costs.
  ///
  /// Priced on the server rather than counted here: the Sunday rule, the
  /// holiday list and the sandwich setting all live in `count_leave_days`, and
  /// a second implementation in Dart would be a second answer that drifts.
  Future<void> _price() async {
    final from = _from;
    final to = _end;
    if (from == null || to == null) {
      setState(() {
        _cost = null;
        _costing = false;
      });
      return;
    }
    final seq = ++_costSeq;
    setState(() => _costing = true);
    final days = await LeaveData.countDays(from, to, halfDay: _isHalf);
    if (!mounted || seq != _costSeq) return;
    setState(() {
      _cost = days;
      _costing = false;
    });
  }

  void _setSpan(String key) {
    setState(() {
      _span = key;
      if (key != 'full') _to = _from;
    });
    _price();
  }

  /* ── documents ──────────────────────────────────────────────────────── */

  /// Choose files. Appended rather than replaced, because a picker reports only
  /// the last pick and choosing twice would silently drop the first batch.
  Future<void> _pickDocs() async {
    List<PlatformFile> picked;
    try {
      picked = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: leaveDocExtensions,
      );
    } catch (e) {
      if (mounted) _toast('Could not open the file picker — $e');
      return;
    }
    if (picked.isEmpty) return;

    final room = leaveMaxDocs - _staged.length;
    if (room <= 0) {
      _toast('An application can carry $leaveMaxDocs documents.');
      return;
    }

    final added = <PendingDoc>[];
    for (final file in picked.take(room)) {
      final mime = LeaveDocs.mimeFor(file.name);
      if (mime == null) {
        _toast('${file.name} is not a kind of file this accepts.');
        continue;
      }
      final doc = PendingDoc(file.name, await file.readAsBytes(), mime);
      // Judged one at a time: four certificates and one 30 MB video should
      // yield the four, plus a sentence about the video.
      if (doc.tooBig) {
        _toast('${doc.name} is ${leaveBytesLabel(doc.size)} — the limit is 10 MB.');
        continue;
      }
      added.add(doc);
    }
    if (picked.length > room) {
      _toast('${picked.length - room} document(s) were not added — the limit is $leaveMaxDocs.');
    }
    if (added.isNotEmpty && mounted) setState(() => _staged.addAll(added));
  }

  /// Look at one inside the app — a photo or a PDF — or hand anything else to
  /// another app.
  Future<void> _openDoc(LeaveDoc doc) => LeaveDocViewer.open(context, doc);

  Future<void> _removeDoc(LeaveDoc doc) async {
    setState(() => _busyDoc = true);
    final message = await LeaveDocs.remove(doc);
    if (!mounted) return;
    setState(() => _busyDoc = false);
    if (message != null) {
      _toast(message);
      return;
    }
    _toast('${doc.label} removed');
    await _loadDocs();
  }

  Future<void> _send(StaffLeaveBoard board) async {
    final kind = board.kindById(_kindId);
    if (kind == null) {
      _toast('Pick the kind of leave');
      return;
    }
    if (_from == null) {
      _toast(_isHalf ? 'Pick the day' : 'Pick the first day of leave');
      return;
    }
    if (!_isHalf && _to == null) {
      _toast('Pick the last day of leave');
      return;
    }
    if (_isHalf && _span == 'full') return; // unreachable; keeps the switch total

    setState(() {
      _sending = true;
      _refusal = null;
    });

    final sent = await LeaveData.apply(
      leaveTypeId: kind.id,
      from: _from!,
      to: _end!,
      isHalfDay: _isHalf,
      halfSession: _span == 'first' ? 'first_half' : 'second_half',
      reason_: _reason.text,
    );

    if (!mounted) return;

    if (sent.error != null) {
      setState(() {
        _sending = false;
        _refusal = sent.error;
      });
      return;
    }

    /*
     * The application is in. Documents follow, and one that fails is reported
     * WITHOUT unwinding the application: the request is already on the
     * approver's screen, and the applicant is told which paper to add again
     * rather than losing the request and re-keying the dates.
     */
    final failures = <String>[];
    final requestId = sent.id;
    if (requestId != null) {
      for (final doc in _staged) {
        final problem = await LeaveDocs.attach(
          side: LeaveSide.staff,
          requestId: requestId,
          doc: doc,
        );
        if (problem != null) failures.add(problem);
      }
    } else if (_staged.isNotEmpty) {
      // Sent, but the row's id did not come back, so there is nothing to
      // attach to. Said plainly rather than silently dropping the papers.
      failures.add('The application was sent, but the documents could not be '
          'attached. Open it below and add them again.');
    }

    if (!mounted) return;

    _reason.clear();
    setState(() {
      _sending = false;
      _asking = false;
      _from = null;
      _to = null;
      _span = 'full';
      _cost = null;
      _staged.clear();
    });

    _toast(failures.isEmpty ? _sentLine(board) : failures.first);
    await _app.loadStaffLeave(force: true);
    await _loadDocs();
  }

  /// What to say about where the application has gone — from the chain, not
  /// from a guess.
  ///
  /// This was the literal 'Sent — it is with your reporting head now', fired
  /// whatever the resolved chain said, and `_chainCard` sits on the same
  /// screen a few lines above: at a school whose chain is HR-only the toast
  /// named the wrong person to chase, and where the chain is EMPTY it told
  /// somebody to wait for an approval that had already happened — while the
  /// card above it said "it is granted the moment you send it". That is the
  /// hardcoded-route bug 0594 was written to remove from the card, left
  /// standing in the toast.
  ///
  /// The browser's own success message is route-neutral ("Leave request
  /// submitted.") and names the reporting head only in the branch where the
  /// resolved chain is empty AND a head exists. Here: name the first level
  /// when it has a name, say it is granted when nothing has to be signed, and
  /// claim nothing about the route when the lookup failed — the three states
  /// `_chainCard` already tells apart.
  String _sentLine(StaffLeaveBoard board) {
    final chain = board.chain;
    if (chain == null) {
      return 'Sent — open it below to see where it has got to';
    }
    if (chain.isEmpty) {
      return 'Sent — nobody has to approve it, so the days are yours';
    }
    final first = chain.reduce((a, b) => b.level < a.level ? b : a);
    final named = first.name?.trim() ?? '';
    if (named.isNotEmpty) return 'Sent — it is with $named now';
    if (first.strategy == 'hr') return 'Sent — it is with HR now';
    return 'Sent — it is waiting at the first level of your approval chain';
  }

  /// The application whose withdraw or cancel is in flight, so that one card's
  /// button goes quiet rather than taking a second tap.
  String? _acting;

  /// Asked first, as the web and the family's screen both ask: the button is
  /// small now, and one stray tap should not take back an application.
  Future<void> _withdraw(LeaveApplication a) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Withdraw this application?'),
        content: Text('${a.kindName}, ${a.dates}. Whoever it is waiting on will no '
            'longer see it.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep it')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Withdraw')),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    setState(() => _acting = a.id);
    final message = await LeaveData.cancel(a.id);
    if (!mounted) return;
    setState(() => _acting = null);
    if (message != null) {
      _toast(message);
      return;
    }
    _toast('Withdrawn — the days are back');
    await _app.loadStaffLeave(force: true);
  }

  /// Cancel an APPROVED leave that has not started yet (0645). Asked first:
  /// unlike a withdraw, the approver has already planned around it.
  Future<void> _cancelApproved(LeaveApplication a) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancel this approved leave?'),
        content: Text('${daysLabel(a.totalDays)} of ${a.kindName} go back to your balance, and you '
            'are expected at work on ${a.dates}.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep it')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Cancel leave')),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    setState(() => _acting = a.id);
    final message = await LeaveData.cancel(a.id, note: 'Cancelled from the app');
    if (!mounted) return;
    setState(() => _acting = null);
    if (message != null) {
      _toast(message);
      return;
    }
    _toast('Leave cancelled — the days are back in your balance');
    await _app.loadStaffLeave(force: true);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        // The showroom has no session, so there is nothing to ask. The fixture
        // is what it was, and it says so.
        if (_app.isShowroom) return _showroom(c);

        final board = _app.staffLeave;
        final me = _app.liveAccount?.name ?? 'My leave';

        return SRScaffold(
          header: PageHead(
            title: 'My leave',
            sub: _subtitle(board, me),
            glyph: 'leave',
          ),
          dock: staffDock,
          children: [
            if (!board.loaded && _app.staffLeaveLoading)
              _note(c, Icons.hourglass_empty, 'Reading your entitlement…', null)
            else if (board.error != null)
              _note(c, Icons.cloud_off_outlined, board.error!, 'Try again')
            else if (!board.configured)
              _note(
                  c,
                  Icons.settings_outlined,
                  'This school has not opened the leave module yet — there is no '
                      'leave year, and no kinds to apply for. The office sets that up '
                      'under Settings → Leave.',
                  null)
            else if (board.kinds.isEmpty)
              _note(
                  c,
                  Icons.person_off_outlined,
                  'No leave has been assigned to you for ${board.leaveYear ?? 'this year'}. '
                      'Ask HR to grant it — until they do there is nothing you can apply '
                      'against.',
                  null)
            else ...[
              _balances(c, board),
              const SizedBox(height: 14),
              _applyCard(c, board),
              const SizedBox(height: 14),
            ],
            // A heading over the list, so the applications read as their own
            // section rather than as more cards of the form above them.
            if (board.applications.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 6, 4, 10),
                child: Row(children: [
                  const Expanded(
                    child: Text('My applications',
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                  ),
                  if (board.waiting > 0)
                    Pill('${board.waiting} waiting', tone: Tone.warning, dot: true),
                ]),
              ),
            for (final a in board.applications) ...[
              _leaveCard(c, a),
              const SizedBox(height: 12),
            ],
            if (board.loaded && board.applications.isEmpty && board.kinds.isNotEmpty)
              Center(
                child: Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text('You have not applied for anything yet.',
                      style: TextStyle(fontSize: 12.5, color: c.faint)),
                ),
              ),
          ],
        );
      },
    );
  }

  String _subtitle(StaffLeaveBoard board, String me) {
    if (!board.loaded) return me;
    if (board.waiting == 0) return '$me · nothing pending';
    return '$me · ${board.waiting} waiting on a decision';
  }

  /// One line that is not a form — a wait, a failure, or an honest nothing.
  Widget _note(SRColors c, IconData icon, String text, String? action) => SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(icon, size: 17, color: c.faint),
            const SizedBox(width: 9),
            Expanded(
              child: Text(text, style: TextStyle(fontSize: 13, height: 1.45, color: c.muted)),
            ),
          ]),
          if (action != null) ...[
            const SizedBox(height: 11),
            BrandButton(action, ghost: true, onTap: () => _app.loadStaffLeave(force: true)),
          ],
        ]),
      );

  /// What is left, per kind that has actually been granted.
  ///
  /// A balance is the whole point of a leave screen. These are the real
  /// numbers now, resolved for THIS person — a department or staff override
  /// means the teacher beside her may see a different total for the same kind.
  Widget _balances(SRColors c, StaffLeaveBoard board) => SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const Expanded(
              child: Text('What is left',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            ),
            if (board.leaveYear != null)
              Text('${board.leaveYear}–${(board.leaveYear! + 1) % 100}',
                  style: TextStyle(
                      fontSize: 11, fontWeight: FontWeight.w700, color: c.faint)),
          ]),
          const SizedBox(height: 12),
          // Two tiles a row. The names used to sit in a fixed 78-point column
          // beside a bar, which cut "Earned Leave" to "Earned Lea…" and left
          // every bar a different length.
          // Each pair shares one height, whatever the text size, so the two
          // tiles of a row always line up.
          for (var i = 0; i < board.kinds.length; i += 2) ...[
            if (i > 0) const SizedBox(height: 10),
            IntrinsicHeight(
              child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Expanded(child: _balanceTile(c, board.kinds[i])),
                const SizedBox(width: 10),
                Expanded(
                  child: i + 1 < board.kinds.length
                      ? _balanceTile(c, board.kinds[i + 1])
                      : const SizedBox.shrink(),
                ),
              ]),
            ),
          ],
        ]),
      );

  Widget _balanceTile(SRColors c, LeaveKind k) => Container(
        padding: const EdgeInsets.fromLTRB(12, 11, 12, 12),
        decoration: BoxDecoration(
          color: c.canvas,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: c.hairline),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(k.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.muted)),
          const SizedBox(height: 5),
          // One line that shrinks rather than overflows: the number, then
          // "of 12 left" in small type after it.
          if (k.countsTowardBalance)
            Text.rich(
              TextSpan(children: [
                TextSpan(
                    text: days1(k.available),
                    style: TextStyle(
                        fontSize: 21, fontWeight: FontWeight.w700, color: c.ink, height: 1.1)),
                TextSpan(
                    text: '  of ${days1(k.entitled)} left',
                    style: TextStyle(fontSize: 11.5, color: c.faint)),
              ]),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            )
          else
            Text('No limit',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: 15, fontWeight: FontWeight.w700, color: c.ink, height: 1.55)),
          const SizedBox(height: 8),
          const Spacer(),
          // Nothing to draw for an unpaid kind: it has no quota to use up, and
          // a bar at zero would read as "none taken".
          SizedBox(
            width: double.infinity,
            child: k.countsTowardBalance ? Meter(value: k.spentFraction) : const SizedBox(height: 8),
          ),
        ]),
      );

  /// The document picker, and whatever has been chosen so far.
  Widget _stagedDocs(SRColors c) =>
      Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        KLabel('Documents'),
        const SizedBox(height: 8),
        LeaveAttachTile(
          count: _staged.length,
          hint: _staged.isEmpty
              ? 'Optional · a medical certificate or a letter · up to 10 MB'
              : '${_staged.length} of $leaveMaxDocs chosen · sent with the application',
          onTap: _sending || _staged.length >= leaveMaxDocs ? null : _pickDocs,
        ),
        for (final doc in _staged) ...[
          const SizedBox(height: 7),
          LeaveStagedFile(
            name: doc.name,
            size: leaveBytesLabel(doc.size),
            onRemove: _sending ? null : () => setState(() => _staged.remove(doc)),
          ),
        ],
      ]);

  /// The documents already on one application.
  ///
  /// Removable only while it is still waiting — a decided application keeps the
  /// evidence it was decided on, which is 0593's delete policy rather than a
  /// convention this screen could relax. Tapping one opens it in the system
  /// viewer through a link signed on demand.
  Widget _attachedDocs(SRColors c, LeaveApplication a) {
    final docs = _attached[a.id] ?? const <LeaveDoc>[];
    if (docs.isEmpty) return const SizedBox.shrink();

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const SizedBox(height: 10),
      for (final doc in docs) ...[
        Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Row(children: [
            Icon(Icons.attach_file, size: 14, color: c.faint),
            const SizedBox(width: 7),
            Expanded(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: _busyDoc ? null : () => _openDoc(doc),
                child: Text(doc.label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 12.5,
                      color: c.brandInk,
                      decoration: TextDecoration.underline,
                      decorationColor: c.hairline,
                    )),
              ),
            ),
            const SizedBox(width: 6),
            Text(leaveBytesLabel(doc.sizeBytes),
                style: TextStyle(fontSize: 11, color: c.faint)),
            if (a.isWaiting)
              IconButton(
                icon: const Icon(Icons.delete_outline, size: 16),
                color: c.tone[Tone.destructive],
                visualDensity: VisualDensity.compact,
                constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
                padding: EdgeInsets.zero,
                tooltip: 'Remove ${doc.label}',
                onPressed: _busyDoc ? null : () => _removeDoc(doc),
              ),
          ]),
        ),
      ],
    ]);
  }

  /// The route this application will take, named and in order.
  ///
  /// Three states, told apart on purpose. A list is the route. An EMPTY list
  /// means the school configures no approver and the request is granted the
  /// moment it is sent — worth saying, because somebody who expects a wait
  /// would otherwise not know they are already on leave. NULL means the
  /// question could not be answered, which must never be printed as either of
  /// the other two: the web's version of this bug told a teacher her leave was
  /// "granted immediately" while two people were in fact waiting to sign it.
  Widget _chainCard(SRColors c, StaffLeaveBoard board) {
    final chain = board.chain;

    if (chain == null) {
      return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(Icons.help_outline, size: 15, color: c.faint),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            'Who signs this off could not be looked up just now. Send it anyway — '
            'the request itself will show you where it has got to.',
            style: TextStyle(fontSize: 11.5, height: 1.45, color: c.muted),
          ),
        ),
      ]);
    }

    if (chain.isEmpty) {
      return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(Icons.bolt_outlined, size: 15, color: c.tone[Tone.success]),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            'Nobody has to approve this — it is granted the moment you send it.',
            style: TextStyle(fontSize: 11.5, height: 1.45, color: c.muted),
          ),
        ),
      ]);
    }

    // Grouped by level: a role or HR level is several people who must all
    // agree, which is ONE step, not several.
    final levels = <int, List<LeaveChainStep>>{};
    for (final step in chain) {
      levels.putIfAbsent(step.level, () => []).add(step);
    }
    final ordered = levels.keys.toList()..sort();

    return Container(
      padding: const EdgeInsets.fromLTRB(12, 11, 12, 12),
      decoration: BoxDecoration(
        color: c.canvas,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.hairline),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        KLabel('Goes to, in order'),
        const SizedBox(height: 9),
        for (final (i, level) in ordered.indexed) ...[
          if (i > 0) const SizedBox(height: 8),
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              width: 19,
              height: 19,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: c.toneBg[Tone.brand],
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text('${i + 1}',
                  style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700,
                      color: c.chipInk[Tone.brand])),
            ),
            const SizedBox(width: 9),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(
                  levels[level]!.map((s) => s.label).join(', '),
                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                ),
                // The qualifier under the name — "Anybody who may approve
                // leave", "3 person(s) holding that role". Not printed when it
                // IS the name, which is what it falls back to.
                if (levels[level]!.first.detail != null &&
                    levels[level]!.first.label != levels[level]!.first.detail)
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Text(levels[level]!.first.detail!,
                        style: TextStyle(fontSize: 11, height: 1.35, color: c.faint)),
                  ),
              ]),
            ),
          ]),
        ],
      ]),
    );
  }

  Widget _applyCard(SRColors c, StaffLeaveBoard board) {
    final kind = board.kindById(_kindId);

    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Semantics(
          button: true,
          expanded: _asking,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => setState(() => _asking = !_asking),
            child: Row(children: [
              const NavChip(icon: Icons.add, tone: Tone.brand, size: 40, radius: 12),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Apply for leave',
                      style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  Text(_asking ? 'Pick the kind and the dates, then send' : 'Tap to start a new application',
                      style: TextStyle(fontSize: 12, color: c.faint)),
                ]),
              ),
              AnimatedRotation(
                turns: _asking ? 0.5 : 0,
                duration: const Duration(milliseconds: 150),
                child: Icon(Icons.expand_more, size: 22, color: c.faint),
              ),
            ]),
          ),
        ),
        if (_asking) ...[
          const SizedBox(height: 14),
          Container(height: 1, color: c.hairline),
          const SizedBox(height: 14),

          // ── The kind, with what is left of it on the chip ────────────────
          //
          // The number belongs HERE, beside the choice, not only in the card
          // above: a person picking a kind is deciding whether this absence
          // fits, and that is one question, not two.
          KLabel('Kind of leave'),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final k in board.kinds)
              LeaveKindChip(
                label: k.name,
                trailing: k.leftLabel,
                selected: _kindId == k.id,
                onTap: () => setState(() {
                  _kindId = k.id;
                  _refusal = null;
                }),
              ),
          ]),

          // ── Full day, or one of the halves ──────────────────────────────
          //
          // Drawn only where the school allows them (0514 made it a school-wide
          // rule). Offering the choice where `allow_half_day` is false would be
          // a chip whose only outcome is a refusal.
          if (board.allowHalfDay) ...[
            const SizedBox(height: 16),
            KLabel('How much of the day'),
            const SizedBox(height: 8),
            LeaveSpanPicker(value: _span, onChanged: _setSpan),
          ],

          // ── From and to, and what that costs ────────────────────────────
          const SizedBox(height: 16),
          KLabel(_isHalf ? 'Which day' : 'Dates'),
          const SizedBox(height: 8),
          LeaveDateRow(
            single: _isHalf,
            from: _from == null ? null : dateRange(_from, _from),
            to: _to == null ? null : dateRange(_to, _to),
            onFrom: () => _pick(true, board),
            onTo: () => _pick(false, board),
          ),
          const SizedBox(height: 10),
          _costStrip(kind),

          const SizedBox(height: 16),
          KLabel('Reason'),
          const SizedBox(height: 8),
          TextField(
            controller: _reason,
            minLines: 2,
            maxLines: 4,
            textCapitalization: TextCapitalization.sentences,
            style: const TextStyle(fontSize: 13.5),
            decoration: InputDecoration(
              hintText: 'Optional — the person deciding reads this',
              hintStyle: TextStyle(fontSize: 13, color: c.faint),
              filled: true,
              fillColor: c.canvas,
              isDense: true,
              contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
              border: _ob(c, c.hairline),
              enabledBorder: _ob(c, c.hairline),
              focusedBorder: _ob(c, c.brandSolid, width: 1.5),
            ),
          ),

          // ── Documents, chosen now and sent the moment the row exists ────
          const SizedBox(height: 16),
          _stagedDocs(c),

          // ── Who signs it, from the server ───────────────────────────────
          //
          // This line used to read "Goes to your reporting head, then HR" as a
          // hardcoded string. That is a guess about how a school configures its
          // chain, and it was wrong for any school that configures it another
          // way — and for a school with no chain at all it promised an approval
          // step that never happens. 0594's `my_leave_chain()` answers the real
          // route, caller-scoped, with each approver named.
          const SizedBox(height: 16),
          _chainCard(c, board),

          // ── The server's own answer, where it can be read ───────────────
          if (_refusal != null) ...[
            const SizedBox(height: 12),
            LeaveNotice(text: _refusal!, tone: Tone.destructive, icon: Icons.error_outline),
          ],

          const SizedBox(height: 16),
          BrandButton(_sending ? 'Sending…' : 'Send the application',
              icon: Icons.send, onTap: _sending ? null : () => _send(board)),
        ],
      ]),
    );
  }

  /// What the dates cost, priced by the server — with what that leaves.
  ///
  /// One strip under the dates. It used to be a "— days" box squeezed beside
  /// them at a different height, plus a faint summary line above the button
  /// saying the same thing again.
  Widget _costStrip(LeaveKind? kind) {
    if (_from == null) {
      return const LeaveCostStrip(
        text: 'Pick the dates to see the day count',
        tone: Tone.neutral,
      );
    }
    if (_costing) {
      return const LeaveCostStrip(
          text: 'Counting the days…', tone: Tone.neutral, icon: Icons.hourglass_empty);
    }
    final cost = _cost;
    final when = dateRange(_from, _end);
    if (cost == null) {
      // The count could not be asked. Said as unknown, never as a guess.
      return LeaveCostStrip(text: when, detail: 'The day count could not be fetched just now.', tone: Tone.neutral);
    }
    // A range can cost nothing — a Sunday, or a day the school is shut.
    // Saying so is what stops somebody re-picking the same two dates.
    if (cost == 0) {
      return LeaveCostStrip(
        text: 'Those dates cost no leave',
        detail: 'The school is closed across them · $when',
        tone: Tone.warning,
        icon: Icons.event_busy_outlined,
      );
    }
    final what = kind == null ? daysLabel(cost) : '${daysLabel(cost)} of ${kind.name}';
    if (kind != null && kind.countsTowardBalance && cost > kind.available) {
      return LeaveCostStrip(
        text: what,
        detail: 'More than the ${days1(kind.available)} you have left · $when',
        tone: Tone.destructive,
        icon: Icons.error_outline,
      );
    }
    return LeaveCostStrip(
      text: what,
      detail: kind == null
          ? '$when · pick the kind of leave'
          : kind.countsTowardBalance
              ? '$when · ${days1(kind.available - cost)} left after this'
              : when,
    );
  }

  /// The showroom's three balances and two applications, unchanged.
  ///
  /// Kept deliberately: "Explore with demo data" has no session, so there is
  /// nothing to ask — and a tour that opens on an empty screen shows the module
  /// as broken rather than as unconfigured.
  Widget _showroom(SRColors c) {
    final bal = _app.staffLeaveBalance;
    return SRScaffold(
      header: const PageHead(
        title: 'My leave',
        sub: 'Demo data · nothing here is sent',
        icon: Icons.event_busy_outlined,
        tone: Tone.destructive,
      ),
      dock: staffDock,
      children: [
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('What is left',
                style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            const SizedBox(height: 11),
            for (final e in bal.entries) ...[
              Row(children: [
                SizedBox(
                    width: 64,
                    child: Text(e.key,
                        style: const TextStyle(
                            fontSize: 12.5, fontWeight: FontWeight.w600))),
                Expanded(child: Meter(value: e.value.$1 / e.value.$2)),
                const SizedBox(width: 10),
                Text('${e.value.$2 - e.value.$1} of ${e.value.$2}',
                    style: TextStyle(
                        fontSize: 12, fontWeight: FontWeight.w600, color: c.muted)),
              ]),
              const SizedBox(height: 10),
            ],
          ]),
        ),
        const SizedBox(height: 14),
        SRCard(
          child: Row(children: [
            Icon(Icons.info_outline, size: 17, color: c.faint),
            const SizedBox(width: 9),
            Expanded(
              child: Text(
                  'Sign in to apply. The demo tour has no school behind it, so there '
                  'is no entitlement to spend and nobody to decide.',
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
            ),
          ]),
        ),
        const SizedBox(height: 14),
        for (final l in _app.staffLeaves) ...[
          _fixtureCard(c, l),
          const SizedBox(height: 12),
        ],
      ],
    );
  }

  /// One real application, with the decision that came back.
  Widget _leaveCard(SRColors c, LeaveApplication a) {
    final tone = switch (a.status) {
      'approved' => Tone.success,
      'rejected' => Tone.destructive,
      'cancelled' => Tone.neutral,
      _ => Tone.warning,
    };
    final busy = _acting == a.id;
    return SRCard(
      accent: a.isWaiting ? c.tone[Tone.warning] : null,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        // The kind is the card's title, and the status sits beside it. The
        // kind used to be a grey pill stretched across the whole row, which
        // read as an empty bar rather than as a name.
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Text(a.kindName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
          ),
          const SizedBox(width: 10),
          Pill(a.statusLabel, tone: tone, dot: a.isWaiting),
        ]),
        const SizedBox(height: 4),
        Row(children: [
          Icon(Icons.calendar_today_outlined, size: 13, color: c.faint),
          const SizedBox(width: 6),
          Expanded(
            child: Text('${a.dates} · ${a.spanLabel}',
                style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500, color: c.muted)),
          ),
          // Who it went to and who answered, level by level — an approved
          // application used to have nothing to open.
          LeaveHistoryButton(
            onTap: () => LeaveHistorySheet.open(
              context,
              id: a.id,
              kind: 'staff',
              who: 'You',
              title: 'Your ${a.kindName}',
              own: true,
            ),
          ),
        ]),
        if (a.reason.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(a.reason, style: TextStyle(fontSize: 13, height: 1.45, color: c.ink)),
        ],
        if (a.decisionNote.isNotEmpty) ...[
          const SizedBox(height: 10),
          LeaveDecisionNote(title: a.statusLabel, note: a.decisionNote, tone: tone),
        ],
        _attachedDocs(c, a),
        if (a.isWaiting)
          LeaveCardAction(
            note: 'Plans changed? Withdraw it before it is decided.',
            label: busy ? 'Withdrawing…' : 'Withdraw',
            icon: Icons.undo,
            onTap: busy ? null : () => _withdraw(a),
          ),
        if (a.canCancelApproved)
          LeaveCardAction(
            note: 'Approved leave can be cancelled up to its first day.',
            label: busy ? 'Cancelling…' : 'Cancel leave',
            icon: Icons.event_busy_outlined,
            onTap: busy ? null : () => _cancelApproved(a),
          ),
      ]),
    );
  }

  /// The showroom's card, over the fixture's own shape.
  Widget _fixtureCard(SRColors c, StaffLeave l) {
    final tone = switch (l.status) {
      'Approved' => Tone.success,
      'Rejected' => Tone.destructive,
      _ => Tone.warning,
    };
    return SRCard(
      accent: l.status == 'Waiting' ? c.tone[Tone.warning] : null,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Text(l.ref,
              style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.4,
                  color: c.faint)),
          const SizedBox(width: 7),
          Pill(l.kind),
          const Spacer(),
          Pill(l.status, tone: tone, dot: l.status == 'Waiting'),
        ]),
        const SizedBox(height: 7),
        Text('${l.dates} · ${l.days} day${l.days == 1 ? '' : 's'}',
            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
        const SizedBox(height: 4),
        Text(l.reason, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
        if (l.note.isNotEmpty) ...[
          const SizedBox(height: 10),
          Container(
            padding: const EdgeInsets.all(11),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(12),
              border: Border(left: BorderSide(color: c.tone[tone]!, width: 3)),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(l.decidedBy,
                  style: TextStyle(
                      fontSize: 11, fontWeight: FontWeight.w700, color: c.tone[tone])),
              const SizedBox(height: 5),
              Text('“${l.note}”',
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.ink)),
            ]),
          ),
        ],
      ]),
    );
  }

  OutlineInputBorder _ob(SRColors c, Color color, {double width = 1}) =>
      OutlineInputBorder(
        borderRadius: BorderRadius.circular(13),
        borderSide: BorderSide(color: color, width: width),
      );
}

// ═════════════ Module hubs: what sits inside a staff tile ═════════════

/// One way into a module.
///
/// A tile used to go straight to a single screen — Attendance meant the class
/// register and nothing else, so a teacher's own record and the school-wide
/// one had no door at all. A module holds several things and now says so.
class StaffSection {
  const StaffSection(this.label, this.sub, this.icon, this.route,
      {this.tone = Tone.brand, this.adminOnly = false, this.showIf});
  final String label, sub;
  final IconData icon;
  final String route;
  final Tone tone;

  /// Open to the office, not to a class teacher. Draws the Office pill; the
  /// row itself appears only for a login that may open it (`_StaffHub`).
  final bool adminOnly;

  /// For a row that only exists at some schools — face attendance, which a
  /// school switches on. Not a grant: a locked row is still a door worth
  /// knowing about (above), but a row for something the school does not use
  /// is not. Null means always.
  final bool Function()? showIf;
}

/*
 * A row says what the screen behind it IS.
 *
 * Two rows here named `/staff/staff` — the staff DIRECTORY, a name, phone and
 * designation roster — while promising things that are not on it: "Staff
 * attendance · Every teacher's register, school-wide" and "Staff leave · Every
 * teacher's application and balance". Neither exists on the phone: the
 * school-wide staff register is `/attendance/staff` on the web and the leave
 * overview and balance ledger are tabs of `/staff/leave` there. So two of the
 * three rows in each of the two biggest hubs landed on a screen that answers a
 * different question.
 *
 * The Attendance hub's row now opens what it always promised: the staffroom's
 * register for a day (`/staff/staff-attendance`, the web's Staff attendance),
 * with the reader's times when the school takes attendance off a biometric
 * reader and the school's own statuses by name. The directory keeps its own
 * door, the Staff tile on the home screen. The Leave hub's row is gone rather
 * than relabelled:
 * a staff roster is not an answer to anything on a leave hub, and `_row` locks
 * on `canRoute`, so that row unlocked on `staff:view` and showed the roster to
 * somebody holding no leave grant at all — under an "Office" pill whose
 * explanation says it needs "that module's own grant".
 */
const _attendanceSections = [
  StaffSection('My attendance', 'Your own days, off the biometric reader',
      Icons.badge_outlined, '/staff/my-attendance'),
  // Only at a school with face attendance switched on (0646) — the same test
  // as the face card on the staff home.
  StaffSection('Face attendance', 'Punch in and out with your face',
      Icons.face_outlined, faceAttendanceRoute,
      tone: Tone.info, showIf: faceAttendanceDoorVisible),
  StaffSection('Student attendance', 'Mark the register for your class',
      Icons.how_to_reg_outlined, '/staff/register', tone: Tone.success),
  StaffSection('Staff attendance', 'Who is in today · the staffroom’s register',
      Icons.groups_outlined, '/staff/staff-attendance',
      tone: Tone.info, adminOnly: true),
];

const _leaveSections = [
  StaffSection('My leave', 'Apply, and see what the Principal said',
      Icons.event_busy_outlined, '/staff/my-leave'),
  // Both halves of the queue, because that is what the screen holds: a child's
  // application comes to the named class teacher and a colleague's to the
  // chain, and `/staff/approvals` lists whichever of the two this login may
  // decide. The row used to say "Student leave", which sent an approver
  // looking for her colleagues' applications on the row that was removed.
  StaffSection('Approvals', 'Students’ and colleagues’ applications waiting on you',
      Icons.fact_check_outlined, '/staff/approvals', tone: Tone.warning),
];

const _examSections = [
  StaffSection('Mark entry', 'Key the scripts in front of you',
      Icons.pin_outlined, '/staff/marks'),
  StaffSection('Remark entry', 'Write what goes on the card',
      Icons.rate_review_outlined, '/staff/remarks', tone: Tone.info),
];

/// The web's Communication module, whose mailbox, notice board and forms are
/// three tiles' worth of screens here. All three sit behind `communication`,
/// as `/communication`, its notice channel and `/communication/forms` do
/// there.
const _communicationSections = [
  StaffSection('Messages', 'Compose, send and read the school’s messages',
      Icons.mail_outline_rounded, '/staff/comms'),
  StaffSection('Notice board', 'What the school has posted',
      Icons.campaign_outlined, '/staff/notices', tone: Tone.info),
  StaffSection('Forms', 'Forms the school sends, and the answers',
      Icons.assignment_outlined, '/staff/forms', tone: Tone.success),
];

class StaffCommunicationHubScreen extends StatelessWidget {
  const StaffCommunicationHubScreen({super.key});
  @override
  Widget build(BuildContext context) => _StaffHub(
        title: 'Communication',
        sub: 'Messages, the notice board and forms',
        glyph: 'communication',
        sections: _communicationSections,
      );
}

/// The Exams tile used to open mark entry itself.
///
/// Two things were wrong with that. A teacher looking for remarks had no way
/// of knowing they were in there — they are a toggle halfway down a screen
/// called "Mark entry", below five questions. And the module read as one page
/// while Attendance and Leave, which are no bigger, each open a list first.
///
/// Both rows land on the same screen (`StaffMarksScreen`, on its two halves),
/// because the five answers — class, section, term, assessment, subjects —
/// are the same answers for both and must not be asked twice.
class StaffExamsHubScreen extends StatelessWidget {
  const StaffExamsHubScreen({super.key});
  @override
  Widget build(BuildContext context) => _StaffHub(
        title: 'Exams & Results',
        sub: 'Marks and remarks, for the classes you teach',
        glyph: 'exams',
        sections: _examSections,
      );
}

class StaffAttendanceHubScreen extends StatelessWidget {
  const StaffAttendanceHubScreen({super.key});
  @override
  Widget build(BuildContext context) => _StaffHub(
        title: 'Attendance',
        sub: 'Yours, your class’s, and the school’s',
        glyph: 'attendance',
        sections: _attendanceSections,
      );
}

class StaffLeaveHubScreen extends StatelessWidget {
  const StaffLeaveHubScreen({super.key});
  @override
  Widget build(BuildContext context) => _StaffHub(
        title: 'Leave',
        sub: 'Yours, your students’, and the school’s',
        glyph: 'leave',
        sections: _leaveSections,
      );
}

/// What a hub redraws on: the login, and face attendance's status for the
/// row that depends on it. One object, not a fresh merge every build.
final Listenable _hubListenable = Listenable.merge([_app, FaceAttendance.I]);

class _StaffHub extends StatelessWidget {
  const _StaffHub({
    required this.title,
    required this.sub,
    required this.sections,
    this.glyph,
  });

  final String title, sub;
  final List<StaffSection> sections;
  final String? glyph;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      // FaceAttendance too: the face row appears when its status lands.
      listenable: _hubListenable,
      builder: (context, _) {
        // A row this login cannot open is not drawn, as the web's sidebar
        // drops a link its `canView` refuses. It used to be drawn locked.
        final shown = [
          for (final s in sections)
            if ((s.showIf?.call() ?? true) && _app.canRoute(s.route)) s
        ];
        return SRScaffold(
          header: PageHead(title: title, sub: sub, glyph: glyph),
          dock: staffDock,
          children: [
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Column(children: [
                for (final (i, s) in shown.indexed) ...[
                  if (i > 0) Container(height: 1, color: c.hairline),
                  _row(context, c, s),
                ],
              ]),
            ),
            const SizedBox(height: 14),
            // The Office sentence explains a pill. A hub with no Office row
            // has no pill to explain, and printing it anyway sends somebody
            // hunting up the page for a mark that is not there — so say only
            // the half that is true, which is who they are signed in as.
            SRCard(
              padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.info_outline, size: 17, color: c.faint),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    '${shown.any((s) => s.adminOnly) ? 'Rows marked Office need that module’s own grant. ' : ''}'
                    'This login signs in as '
                    '${_app.account.sub.isEmpty ? _app.roleKey : _app.account.sub}.',
                    style: TextStyle(fontSize: 11.5, height: 1.5, color: c.muted),
                  ),
                ),
              ]),
            ),
          ],
        );
      },
    );
  }

  /// A row is locked when the grant its OWN destination requires is one this
  /// login does not hold — `canRoute` is the same question `_guard` will ask
  /// when the screen opens, so a row that unlocks always opens and a row that
  /// locks would always have been refused.
  ///
  /// It used to compare `account.role` against `'Admin'`, a string nothing
  /// ever sets: a real login is stamped `'Staff'` or `'Parent'` for the
  /// switcher's styling, and the two showroom accounts are the same two words.
  /// So every `adminOnly` row was locked against everybody, the school's own
  /// admin included — "Staff leave" could not be opened by anyone at all.
  /// `adminOnly` now only draws the Office pill; the grant decides the lock.
  Widget _row(BuildContext context, SRColors c, StaffSection s) {
    final locked = !_app.canRoute(s.route);
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: locked
          ? () => ScaffoldMessenger.of(context).showSnackBar(SnackBar(
              content: Text('${s.label} has not been given to this login')))
          : () => Navigator.of(context).pushNamed(s.route),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 13),
        child: Row(children: [
          NavChip(
              icon: s.icon,
              tone: locked ? Tone.neutral : s.tone,
              size: 42,
              radius: 13),
          const SizedBox(width: 13),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(
                  child: Text(s.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                        color: locked ? c.muted : c.ink,
                      )),
                ),
                if (s.adminOnly) ...[
                  const SizedBox(width: 7),
                  const Pill('Office', tone: Tone.neutral),
                ],
              ]),
              const SizedBox(height: 2),
              Text(s.sub,
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            ]),
          ),
          const SizedBox(width: 8),
          Icon(locked ? Icons.lock_outline : Icons.chevron_right,
              size: locked ? 16 : 18, color: c.faint),
        ]),
      ),
    );
  }
}
