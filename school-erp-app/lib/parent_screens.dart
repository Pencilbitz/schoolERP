import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart' show SchedulerPhase;

import 'package:file_picker/file_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'portal_data.dart';
import 'receipt_pdf.dart';
import 'admission_print.dart' show openPdfPreview;
import 'record_data.dart' show RecordApi;
import 'home_badges.dart';
import 'parent_fees.dart';
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

final _app = AppState.I;

// ═════════════════════════ Home ═════════════════════════

/// unread?, tone, icon, when-chip, title, sub, route — one ribbon card's
/// makings. Named, because the strip is assembled in two places now: the
/// showroom's fixture and the live board underneath it.
typedef _RibbonCard = (bool, Tone, IconData, String, String, String, String);

/// The family's first screen after signing in.
///
/// ── Why this has state at all ───────────────────────────────────────────────
/// It was a `StatelessWidget` that asserted two facts about a child it had
/// never read, and drew a third from a fixture:
///
///   • the register tile said `'Present'` — a Dart string, in success green,
///     whatever the morning register held;
///   • the fee tile read `ChildData.feePaid`, which is `fees.every((f) =>
///     f.paid)` over a list that is `const []` under every real session and so
///     vacuously TRUE — every signed-in family was told, in green, "Fees due
///     ₹0 · settled" and the Fees launcher lost its badge;
///   • the ribbon drew five hand-written cards, including a Term 2 instalment
///     of ₹12,500 due 15 November that no school had issued, and a Diwali
///     break in the wrong year, each tappable through to a real page that
///     said something else.
///
/// So it reads now. The register comes from the child's record, the bills from
/// `Portal.fees`, and what is coming from the notice board and the school's own
/// calendar. Where a read has not landed the tile says so: a figure nobody has
/// read is not a zero, and green "settled" is the one wrong answer a family
/// acts on by doing nothing.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  /// The bills and receipts behind the fee tile.
  ///
  /// `_feesRead` is separate from a null board on purpose: "not read yet" and
  /// "this school has billed nothing" look identical in a single field, and
  /// collapsing them is how the tile came to print a confident ₹0.
  FeesBoard? _fees;
  bool _feesRead = false;
  String? _feesFor;

  /// The fee card the Fees screen shows (`/api/mobile/parent/fees`). The tile
  /// and badge read this first, so home and the Fees screen agree: a school
  /// that bills through the fee card without issuing challans showed its dues
  /// inside Fees while home said "₹0 · nothing billed" with no badge.
  ParentFeeCard? _card;

  /// The school's own calendar — what is coming, for the ribbon and the card
  /// under the launcher. Null until the read lands.
  List<CalendarEntry>? _cal;

  @override
  void initState() {
    super.initState();
    // The demo's unread dots, which used to be the notifier's own default and
    // so showed up under every live login as well. See [seedShowroomUnread].
    seedShowroomUnread();
    if (!_app.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _loadFees();
        _loadCalendar();
        // The notice board lives in one notifier shared with the board screen,
        // so whichever is opened first pays for the read and the other draws
        // it for free.
        if (!liveNoticesLoaded.value) {
          loadNoticeBoard().then((_) => mounted ? setState(() {}) : null);
        }
      });
    }
  }

  Future<void> _loadFees() async {
    final id = _app.child.id;
    if (id == null || id.isEmpty) return;
    final key = '$id|${_app.activeYear?.id}';
    _feesFor = key;
    final both = await Future.wait<Object?>([
      ParentFeesApi.load(id).then<Object?>((r) => r.card).catchError((_) => null),
      Portal.fees(id).then<Object?>((r) => r.value),
    ]);
    // The child can change under the screen from the app-bar chip; a read that
    // comes back for the sibling who is no longer on screen is dropped.
    if (!mounted || _feesFor != key) return;
    setState(() {
      _card = both[0] as ParentFeeCard?;
      _fees = both[1] as FeesBoard?;
      _feesRead = true;
    });
  }

  Future<void> _loadCalendar() async {
    final r = await Portal.calendar();
    if (!mounted) return;
    setState(() => _cal = r.value ?? const []);
  }

  /// Today's mark, in the register's own words — or a plain statement that
  /// nothing has been read, which is what the hard-coded 'Present' hid.
  (String, String, Color) _todayTile(SRColors c) {
    if (!_app.isShowroom) {
      // A read that FAILED must not sit on 'reading…' for ever; the banner
      // spliced into the page offers the retry.
      if (_app.childRecordError[_app.child.id ?? ''] != null) {
        return ('—', 'not read', c.muted);
      }
      if (!_app.childRecordLoaded) return ('—', 'reading…', c.muted);
    }
    // The showroom's fixture month is October and its today is the 23rd — the
    // same day the attendance screen opens on. A real session's record carries
    // this month, seeded by `loadChildRecord`.
    //
    // The school's day, not the handset's: a phone behind IST reads yesterday
    // out of the record and reports the wrong mark as today's. See
    // [schoolToday].
    final day = _app.isShowroom ? 23 : schoolToday().day;
    return switch (_app.d.cal[day]) {
      'P' => ('Present', _app.d.markedAt, c.tone[Tone.success]!),
      // In class, but after the register was called — the web badges this
      // "Late" and counts it as attended. It is not leave.
      'T' => ('Late', _app.d.markedAt, c.tone[Tone.warning]!),
      'F' => ('Half day', _app.d.markedAt, c.tone[Tone.warning]!),
      'A' => ('Absent', _app.d.markedAt, c.tone[Tone.destructive]!),
      'L' => ('On leave', _app.d.markedAt, c.tone[Tone.info]!),
      'H' => ('Holiday', 'School closed', c.tone[Tone.neutral]!),
      _ => ('Not marked', 'no entry yet', c.muted),
    };
  }

  /// What the school is still demanding on this child, in money.
  ///
  /// ── Why this prints rupees now, and what it printed before ────────────────
  /// The browser's "Total due" is the sum of the challans whose `status` is
  /// `issued`, and until this wave the phone could not reproduce it: the fee
  /// read did not ask for `status`, so the list it handed over held cancelled,
  /// paid and superseded slips beside the live one. Summing that would double a
  /// reissued term bill — the ordinary case when a concession or a bus stop
  /// changes — and quote a family money it does not owe, so this tile said how
  /// many bills were on the account instead. A count is a true sentence and it
  /// is not the sentence a parent opened the app for.
  ///
  /// `Portal.fees` reads the column now and `FeesBoard.billed` sums the OPEN
  /// challans with no date test, which is the web's rule exactly, so the figure
  /// is quotable. Lateness rides beside it in the sub-line rather than in the
  /// arithmetic: expiry changes the WORDS and never the money.
  ///
  /// Three different zeroes, kept apart, because they are three different
  /// answers: nothing read yet, nothing the school has billed at all, and
  /// nothing left to pay on bills it has raised. Collapsing them is how this
  /// tile once told every signed-in family in green that fees were settled.
  (String, String, Color) _feeTile(SRColors c) {
    if (_app.isShowroom) {
      final d = _app.d;
      return d.feePaid
          ? ('₹0', 'settled', c.tone[Tone.success]!)
          : (inr(d.dueNow), d.dueBy.isEmpty ? 'demo data' : 'by ${d.dueBy}',
              c.tone[Tone.warning]!);
    }
    if (!_feesRead) return ('—', 'reading…', c.muted);
    final card = _card;
    if (card != null) {
      if (card.due <= 0) {
        return ('₹0', card.payable > 0 ? 'all cleared' : 'nothing billed',
            c.tone[Tone.success]!);
      }
      final p = card.plan;
      final late = p.overdue > 0;
      return (
        rupees(card.due),
        late
            ? '${p.overdue} past the date'
            : (p.dueAmount > 0
                ? '${rupees(p.dueAmount)} due now'
                : (p.nextDueOn != null ? 'next ${dayMon(p.nextDueOn)}' : 'balance')),
        late ? c.tone[Tone.destructive]! : c.tone[Tone.warning]!,
      );
    }
    final b = _fees;
    if (b == null) return ('—', 'not read', c.muted);
    // Nothing on the register at all — the one case where ₹0 is simply a fact.
    if (b.challans.isEmpty) return ('₹0', 'nothing billed', c.tone[Tone.success]!);
    final open = b.openChallans.length;
    // Bills on file and none of them live: paid, cancelled or replaced. The
    // Fees screen names which, and this tile must not read as "no bills ever".
    if (open == 0) return ('₹0', 'nothing due', c.tone[Tone.success]!);
    return (
      rupees(b.billed),
      b.late
          ? 'past the last date'
          : '$open open bill${open == 1 ? '' : 's'}',
      b.late ? c.tone[Tone.destructive]! : c.tone[Tone.warning]!,
    );
  }

  /// The Fees launcher's badge: how many bills the family can still act on,
  /// and nothing at all while that is unknown.
  ///
  /// Two corrections. It used to be `feePaid ? null : '1'`, which under a real
  /// session was always null — `ChildData.fees` is `const []` for every signed
  /// in family, so `fees.every((f) => f.paid)` is vacuously true. Then it
  /// counted every challan on the row, which badged "3" at a family holding one
  /// live bill and two the school had already replaced. `issued` is the only
  /// status a family can do anything about, so it is the only one worth a dot.
  String? get _feeBadge {
    if (_app.isShowroom) return _app.d.feePaid ? null : '1';
    final card = _card;
    if (card != null) {
      // Instalments due now (or past the date) — what the family can act on.
      final dueNow = card.plan.lines.where((l) => l.isDue).length;
      if (dueNow > 0) return '$dueNow';
      return card.plan.dueAmount > 0 ? '1' : null;
    }
    final b = _fees;
    if (b == null) return null;
    final open = b.openChallans.length;
    return open == 0 ? null : '$open';
  }

  /// Everything on the school's calendar that has not finished yet, soonest
  /// first. An entry that started last week and runs through next is still
  /// ahead of a family living inside it, which is why the test is on the END
  /// date — the same rule the portal home uses.
  List<CalendarEntry> get _upcoming {
    // The school's day — a holiday that ended today is still today's news on a
    // phone whose zone has already rolled over. See [schoolToday].
    final today = schoolToday();
    return [
      for (final e in _cal ?? const <CalendarEntry>[])
        if (!DateTime(e.to.year, e.to.month, e.to.day).isBefore(today)) e,
    ]..sort((a, b) => a.from.compareTo(b.from));
  }

  /// The ribbon, from what this family actually has: the newest notices off
  /// the board, then what the calendar holds next.
  List<_RibbonCard> _liveRibbon() {
    final unread = noticeUnread.value;
    // Each half only where the school lets this family open the screen it
    // leads to, as the web's home asks `can('parent_notices')` and
    // `can('parent_calendar')` before drawing those panels.
    final out = <_RibbonCard>[
      if (_app.canRoute('/notices'))
      for (final n in liveNotices.value.take(3))
        (
          unread.contains(n.id),
          n.forClass ? Tone.info : Tone.brand,
          Icons.campaign_outlined,
          n.dateLabel.isEmpty ? 'NEW' : n.dateLabel.toUpperCase(),
          n.title,
          n.audience,
          '/notices',
        ),
    ];
    for (final e in _app.canRoute('/calendar') ? _upcoming.take(3) : const <Never>[]) {
      out.add((
        false,
        e.tone,
        e.closesSchool ? Icons.celebration_outlined : Icons.event_outlined,
        e.span.toUpperCase(),
        e.name,
        // The type is a label; only `closes_school` shuts the building. An
        // assembly Monday reported as a closure is the mistake the web's own
        // split exists to stop.
        e.closesSchool
            ? 'School closed · ${e.span}'
            : (e.description.isEmpty ? e.span : e.description),
        '/calendar',
      ));
    }
    return out;
  }

  /// The showroom's five cards. They are a sales fixture and they stay one:
  /// nothing here is drawn under a real session any more.
  static const List<_RibbonCard> _showroomRibbon = [
    (true, Tone.warning, Icons.fact_check_outlined, 'TODAY', 'Annual Day consent',
        'Reply needed · closes Friday', '/forms'),
    (true, Tone.success, Icons.notifications_active_outlined, '9:02 AM', 'Fee reminder',
        'Term 2 ₹12,500 · due 15 Nov', '/messages'),
    (true, Tone.info, Icons.campaign_outlined, 'NEW', 'Unit Test 2 timetable',
        'Classes I–VII · from 10 Nov', '/notices'),
    (false, Tone.info, Icons.event_outlined, 'SAT 25', 'Term 1 PTM',
        "Your slot 10:10 · Mrs. D'Souza", '/calendar'),
    (false, Tone.destructive, Icons.celebration_outlined, '29 OCT', 'Diwali break',
        'Closed till 2 Nov · reopens Tue', '/calendar'),
  ];

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        // The child can change from the app-bar circle or the strip while this screen is up.
        // Guarded on `_feesRead` as well as on the id: the first build happens
        // before `initState`'s own post-frame read has run, and without it
        // every screen in this file fires that read twice.
        final kid = _app.child.id;
        if (!_app.isShowroom &&
            kid != null &&
            _feesRead &&
            '$kid|${_app.activeYear?.id}' != _feesFor) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _loadFees());
        }
        final (todayValue, todaySub, todayColor) = _todayTile(c);
        final (feeValue, feeSub, feeColor) = _feeTile(c);
        final recordKnown = _app.isShowroom || _app.childRecordLoaded;
        // The figure is the DROP time, and a child on the morning pick-up only
        // has none: `TransportRide.drop` is `clockTime(drop_time)`, which is
        // null for a `direction = 'pickup'` assignment, and the record carries
        // it through as ''. So this tile drew an empty value under the caption
        // "Route 7 drop" — a label for a service the child is not on, over
        // nothing at all. '—' is what the transport screen and the browser
        // both print for a time the school has not recorded, and the caption
        // stops claiming a drop when there is no drop. It does not claim the
        // reason either: the record carries no `direction`, so a pick-up-only
        // rider and a stop nobody gave a drop time to look the same here.
        final busRoute = _app.d.route.split(' · ').first;
        final hasDrop = _app.d.drop.isNotEmpty;
        final busValue = !recordKnown
            ? '—'
            : (_app.d.hasBus ? (hasDrop ? _app.d.drop : '—') : 'Walker');
        final busSub = !recordKnown
            ? 'reading…'
            : (_app.d.hasBus
                ? (hasDrop ? '$busRoute drop' : '$busRoute · no drop time')
                : 'no bus opted');
        final next = _app.isShowroom || !_app.canRoute('/calendar')
            ? null
            : _upcoming.firstOrNull;
        return SRScaffold(
          dock: parentDock,
          dockIndex: 0,
          children: [
            WorkspaceGreeting(
              date: _app.todayLabel,
              name: _app.account.name,
              // No bell where there is no Alerts screen: a pupil's own login,
              // as on the web's student portal. See [AppState.canRoute].
              trailing: _app.canRoute('/alerts')
                  ? _Bell(
                      onTap: () => Navigator.of(context).pushNamed('/alerts'))
                  : null,
            ),
            // The children, right under the greeting — tap one to switch.
            const ChildStrip(),
            const SizedBox(height: 14),
            // The child's record is what two of the three tiles are read from,
            // so this screen owes the family the same banner every other
            // record-driven screen carries: a read in flight, and a read that
            // failed, used to be indistinguishable here from a school that
            // holds nothing.
            ...recordGate(context),
            // Each figure only where the school lets this family open the
            // screen behind it, as the web's home gates its panels. With fees
            // closed, row-level security hides the bills and the Fees figure
            // used to say "₹0 · nothing billed" in green.
            //
            // No Bus figure: the web's home has no transport panel. See
            // `web_parity.dart`.
            Builder(builder: (context) {
              final stats = <Widget>[
                // The web's home shows the month's attendance, not today's
                // mark. See `web_parity.dart`.
                if (appOnlyExtras && _app.canRoute('/attendance'))
                  _Stat('Today', todayValue, todaySub, todayColor,
                      onTap: () => Navigator.of(context).pushNamed('/attendance')),
                if (_app.canRoute('/fees'))
                  _Stat('Fees', feeValue, feeSub, feeColor,
                      onTap: () => Navigator.of(context).pushNamed('/fees')),
                // Read from the same record as the register tile, so it
                // waits for it in the same way: "Walker · no bus opted" before
                // the read lands is a confident answer about a child nobody
                // has asked about yet.
                if (appOnlyExtras && _app.canRoute('/transport'))
                  _Stat(
                      'Bus',
                      busValue,
                      busSub,
                      c.brandInk,
                      onTap: () => Navigator.of(context).pushNamed('/transport')),
              ];
              if (stats.isEmpty) return const SizedBox.shrink();
              return SRCard(
                padding: const EdgeInsets.symmetric(vertical: 13),
                child: Row(children: [
                  for (final (i, s) in stats.indexed) ...[
                    if (i > 0) _vr(c),
                    s,
                  ],
                ]),
              );
            }),
            const SizedBox(height: 12),
            // Today & upcoming rides in its own frosted-glass panel.
            //
            // On the unread set, because the ribbon's dots and its pill are
            // both facts about the board: opening a notice and coming back
            // used to leave the strip saying what it said before.
            ValueListenableBuilder<Set<int>>(
              valueListenable: noticeUnread,
              builder: (context, unread, _) => GlassPanel(
                child: _TodayRibbon(
                  inset: 14,
                  // Built inside this builder, not above it: the cards carry
                  // the unread dot, so a list assembled once outside would
                  // keep the dots it was born with.
                  items: _app.isShowroom ? _showroomRibbon : _liveRibbon(),
                  unreadLabel: _app.isShowroom
                      ? '3 unread'
                      : (unread.isEmpty ? null : '${unread.length} unread'),
                  empty: liveNoticesLoaded.value && _cal != null
                      ? 'Nothing on the board, and nothing coming up on the calendar.'
                      : 'Reading the board and the school calendar…',
                ),
              ),
            ),
            const SizedBox(height: 16),
            // Counts what is new and unread for the tiles below (chat).
            const HomeBadgeKick(),
            // Rebuilds on the notice board's unread set: the tile's badge used
            // to be the literal '2' and stayed at 2 after both were read. And
            // on the unread chat count, for the Chat tile.
            ListenableBuilder(
              listenable: Listenable.merge([
                noticeUnread,
                HomeBadges.chat,
                HomeBadges.familyMessages,
                HomeBadges.familyForms,
                HomeBadges.familyHelpdesk,
              ]),
              builder: (context, _) {
                final unread = noticeUnread.value;
                return _AppGrid(items: [
              // The web's family menu, in its order and under its names
              // (`school-erp/src/app/(parent)/parent-nav.ts`).
              _AppTile('Attendance', glyph: 'attendance', route: '/attendance'),
              _AppTile('Results', glyph: 'exams', route: '/results'),
              _AppTile('Exam timetable', glyph: 'calendar', route: '/exams'),
              // Badges as the web's menu has them: Notices and Chat only.
              _AppTile('Fees',
                  glyph: 'fees', route: '/fees', badge: appOnlyExtras ? _feeBadge : null),
              _AppTile('Library', glyph: 'library', route: '/library'),
              _AppTile('Leave', glyph: 'leave', route: '/leave'),
              // Two tiles, because they are two different things — a page the
              // school put up, and post it aimed at this family down a wire. One
              // tile reading "Notices & Messages" over a screen with a toggle
              // did not remove the question of which pile a fee reminder is in;
              // it asked it on every visit. The staff shell carries the same
              // split for the same reason.
              //
              // The badge sits on Notices: unread is a fact about the board, and
              // a text message has no read receipt anybody could write.
              _AppTile('Notices',
                  glyph: 'communication',
                  route: '/notices',
                  badge: unread.isEmpty ? null : '${unread.length}'),
              // Drawn only with the `parent_conduct` grant; students never see it
              // (it is not in `AppState.studentRoutes`, as on the web).
              _AppTile('Conduct', glyph: 'conduct', route: '/conduct'),
              // Messages: new since the family last opened the screen (a text
              // has no read receipt, so the device remembers the visit).
              // Forms: open forms nobody has answered yet.
              _AppTile('Messages',
                  glyph: 'messages',
                  route: '/messages',
                  badge: appOnlyExtras
                      ? HomeBadges.label(HomeBadges.familyMessages.value)
                      : null),
              _AppTile('Forms',
                  glyph: 'forms',
                  route: '/forms',
                  badge: appOnlyExtras
                      ? HomeBadges.label(HomeBadges.familyForms.value)
                      : null),
              _AppTile('Calendar', glyph: 'calendar', route: '/calendar'),
              _AppTile('Transport', glyph: 'transport', route: '/transport'),
              _AppTile('Documents', glyph: 'documents', route: '/documents'),
              _AppTile('Chat',
                  glyph: 'chat',
                  route: '/chat',
                  badge: HomeBadges.label(HomeBadges.chat.value)),
              // Tickets the school wrote on last, since this device opened them.
              _AppTile('Help Desk',
                  glyph: 'ticket',
                  route: '/helpdesk',
                  badge: appOnlyExtras
                      ? HomeBadges.label(HomeBadges.familyHelpdesk.value)
                      : null),
              _AppTile('Profile', glyph: 'students', route: '/profile'),
              ]);
              },
            ),
            // The card under the launcher used to read "Diwali break · 29 Oct –
            // 2 Nov / School reopens Tuesday 3 November" in every tenant, in
            // every year. It is the next thing on the school's own calendar
            // now, and nothing at all when the calendar holds nothing.
            if (_app.isShowroom) ...[
              const SizedBox(height: 16),
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
                onTap: () => Navigator.of(context).pushNamed('/notices'),
                child: Row(children: [
                  const NavChip(glyph: 'communication', size: 38, radius: 12),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      const Text('Diwali break · 29 Oct – 2 Nov',
                          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                      Text('School reopens Tuesday 3 November',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 11.5, color: c.muted)),
                    ]),
                  ),
                  Icon(Icons.chevron_right, size: 18, color: c.faint),
                ]),
              ),
            ] else if (next != null) ...[
              const SizedBox(height: 16),
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
                onTap: () => Navigator.of(context).pushNamed('/calendar'),
                child: Row(children: [
                  NavChip(
                      icon: next.closesSchool
                          ? Icons.celebration_outlined
                          : Icons.event_outlined,
                      tone: next.tone,
                      size: 38,
                      radius: 12),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${next.name} · ${next.span}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                      Text(
                          next.closesSchool
                              ? 'The school is closed on these days'
                              : (next.description.isEmpty
                                  ? 'On the school calendar'
                                  : next.description),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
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

  Widget _vr(SRColors c) => Container(width: 1, height: 44, color: c.hairline);
}

/// The day at a glance, right under the greeting: unread alerts first,
/// then what the calendar holds next — each card opens its page.
class _TodayRibbon extends StatelessWidget {
  const _TodayRibbon({
    required this.items,
    this.unreadLabel,
    this.empty,
    this.inset = 0,
  });

  /// What to draw. It used to be a `const items` list written into this
  /// method — five invented cards, including a ₹12,500 fee demand — which
  /// rendered under every real session. The caller decides now: the showroom
  /// passes its fixture, a signed-in family passes its own board and calendar.
  final List<_RibbonCard> items;

  /// The unread pill, or null for no pill. It was the literal '3 unread'.
  final String? unreadLabel;

  /// What to say instead of the strip when there is nothing to show — which
  /// is not the same sentence while the reads are still in flight.
  final String? empty;

  /// Horizontal padding, for riding inside a card whose own padding is 0.
  final double inset;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Padding(
        padding: EdgeInsets.symmetric(horizontal: inset),
        child: Row(children: [
          const KLabel('Today & upcoming'),
          const SizedBox(width: 8),
          if (unreadLabel != null)
            Pill(unreadLabel!, tone: Tone.destructive, dot: true),
          const Spacer(),
          GestureDetector(
            onTap: () => Navigator.of(context).pushNamed('/calendar'),
            child: Row(children: [
              Text('Calendar',
                  style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600, color: c.brandInk)),
              Icon(Icons.chevron_right, size: 14, color: c.brandInk),
            ]),
          ),
        ]),
      ),
      const SizedBox(height: 9),
      // A strip with no cards in it used to be impossible — the items were a
      // constant. An empty board says so in words, and says something else
      // again while the reads are still in flight.
      if (items.isEmpty)
        Padding(
          padding: EdgeInsets.fromLTRB(inset, 2, inset, 8),
          child: Text(empty ?? '',
              style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
        )
      else
        SizedBox(
        height: 92,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          padding: EdgeInsets.symmetric(horizontal: inset),
          itemCount: items.length,
          separatorBuilder: (context, i) => const SizedBox(width: 10),
          itemBuilder: (context, i) {
            final (unread, tone, icon, whenChip, title, sub, route) = items[i];
            return GestureDetector(
              onTap: () => Navigator.of(context).pushNamed(route),
              child: Container(
                width: 248,
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [c.toneBg[tone]!.withValues(alpha: 0.5), c.card],
                    stops: const [0, 0.65],
                  ),
                  borderRadius: BorderRadius.circular(19),
                  border: Border.all(color: c.tone[tone]!.withValues(alpha: unread ? 0.45 : 0.22)),
                  boxShadow: [
                    BoxShadow(
                        blurRadius: 20,
                        offset: const Offset(0, 9),
                        color: c.brandSolid2.withValues(alpha: 0.09)),
                  ],
                ),
                child: Stack(clipBehavior: Clip.none, children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 11),
                    child: Row(children: [
                      NavChip(icon: icon, tone: tone, size: 42, radius: 13),
                      const SizedBox(width: 11),
                      Expanded(
                        child: Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                      fontSize: 13, fontWeight: FontWeight.w700, letterSpacing: -0.1)),
                              const SizedBox(height: 1),
                              Text(sub,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(fontSize: 11, color: c.muted)),
                              const SizedBox(height: 5),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1.5),
                                decoration: BoxDecoration(
                                  color: c.toneBg[tone],
                                  borderRadius: BorderRadius.circular(6),
                                ),
                                child: Text(whenChip,
                                    style: TextStyle(
                                        fontSize: 9,
                                        fontWeight: FontWeight.w700,
                                        letterSpacing: 0.6,
                                        color: c.tone[tone])),
                              ),
                            ]),
                      ),
                    ]),
                  ),
                  if (unread)
                    Positioned(
                      top: 9,
                      right: 10,
                      child: Container(
                        width: 9,
                        height: 9,
                        decoration: BoxDecoration(
                          color: c.tone[Tone.destructive],
                          shape: BoxShape.circle,
                          border: Border.all(color: c.card, width: 1.5),
                        ),
                      ),
                    ),
                ]),
              ),
            );
          },
        ),
      ),
    ]);
  }
}

class _Bell extends StatelessWidget {
  const _Bell({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    // The count was the literal "3" and the bell opened the notices board.
    // It counts what is actually unread now, and opens the list that holds it.
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final n = _app.unreadAlerts;
        return GestureDetector(
          onTap: onTap,
          child: Stack(clipBehavior: Clip.none, children: [
            Container(
              width: 38,
              height: 38,
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: c.hairline),
              ),
              child: Icon(
                n == 0 ? Icons.notifications_none : Icons.notifications_active_outlined,
                size: 19,
                color: n == 0 ? c.muted : c.brandInk,
              ),
            ),
            if (n > 0)
              Positioned(
                top: -5,
                right: -5,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                  decoration: BoxDecoration(
                      color: const Color(0xFFD64545), borderRadius: BorderRadius.circular(99)),
                  child: Text('$n',
                      style: const TextStyle(
                          color: Colors.white,
                          fontSize: 10.5,
                          fontWeight: FontWeight.w700)),
                ),
              ),
          ]),
        );
      },
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value, this.sub, this.color, {this.onTap});
  final String label, value, sub;
  final Color color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Column(children: [
          KLabel(label),
          Text(value, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: color)),
          Text(sub, style: TextStyle(fontSize: 11, color: c.muted)),
        ]),
      ),
    );
  }
}

class _AppTile {
  const _AppTile(this.label, {required this.glyph, required this.route, this.badge});
  final String label, glyph, route;
  final String? badge;
}

class _AppGrid extends StatelessWidget {
  const _AppGrid({required this.items});
  final List<_AppTile> items;

  @override
  Widget build(BuildContext context) {
    // A tile the school has not granted is not drawn at all. The route guard
    // behind it still refuses, so this is tidying the launcher rather than
    // the security boundary.
    final visible = [
      for (final t in items)
        if (_app.canRoute(t.route)) t,
    ];
    return LauncherAccordions(
      tiles: [
        for (final tile in visible)
          ModuleTile(
            label: tile.label,
            glyph: tile.glyph,
            badge: tile.badge,
            onTap: () => Navigator.of(context).pushNamed(tile.route),
          ),
      ],
    );
  }
}

// ═════════════════════════ Fees ═════════════════════════

/// Fees — what the school has billed, what has been paid, and where every
/// online attempt got to.
///
/// ── What this screen used to do ───────────────────────────────────────────
/// It listed `AppState.d.fees`: eight fee lines written by hand in Dart, with
/// invented amounts, invented due dates, an invented late fine and an invented
/// sibling concession. It then totalled them and opened the school's CONFIGURED
/// gateway for that total — `my_payment_gateway()` hands back whatever mode the
/// school set, live keys included. `GatewayCheckout.launch` called `rzp.open`
/// with no `order_id`, so there was no server-side order for the webhook to
/// correlate, and `AppState.settle()` wrote the receipt into the fixture.
/// Money could leave a parent and the school's books would never hear about it.
///
/// ── Why this is not a fee card ────────────────────────────────────────────
/// See the note above `FeeChallan` in `portal_data.dart`. In short: the real
/// card is 3,485 lines of TypeScript run with an elevated client, because four
/// of the tables it needs come back EMPTY for a guardian. Porting that engine
/// into SQL to get a prettier screen risks quoting a family the wrong amount
/// owed, which is a worse bug than the one being fixed.
///
/// So this shows what the school has actually ISSUED — challans, receipts and
/// online payments, all of it readable by the family under their own RLS and
/// all of it authoritative — and paying hands over to the school's own web
/// checkout, which runs that elevated build and raises a REAL order.
///
/// ── Now two pages under the Fees menu ─────────────────────────────────────
/// The fee card itself is read from the web (`parent_fees.dart`, through
/// `/api/mobile/parent/fees`), and the Fees tab is a menu. This screen is two
/// of its entries: Transaction history (receipts and online payments) and Fee
/// challans (the bills the school issued). Paying lives on the Pay fees page.
enum FeeRecordsView { history, challans }

class FeeRecordsScreen extends StatefulWidget {
  const FeeRecordsScreen({super.key, required this.view, this.paidHeads = const {}});
  final FeeRecordsView view;

  /// Receipt id → the fee types it settled, from the fee card. Empty when the
  /// school's server could not be reached; the row then has no details link.
  final Map<String, List<PaidHead>> paidHeads;

  @override
  State<FeeRecordsScreen> createState() => _FeeRecordsScreenState();
}

class _FeeRecordsScreenState extends State<FeeRecordsScreen> {
  FeesBoard _board = FeesBoard.empty;
  bool _loading = true;
  String? _error;
  String? _loadedFor;

  /// Which challan is expanded. A bill with eight lines on it is a wall of
  /// numbers until you ask for one.
  String? _open;

  /// Whether this screen has sent the family out to the school's checkout.
  ///
  /// ── Why the screen has to know ──────────────────────────────────────────
  /// Paying is a hand-off: `_pay` launches the portal with
  /// `LaunchMode.externalApplication`, which backgrounds the app with THIS
  /// screen on top of the stack. `_load()` ran from `initState` and then only
  /// when the active child changed, and the one lifecycle hook in the app
  /// (`AppState.startLifecycleWatch`) re-checks the session and reads no
  /// screen data — so a parent who paid in the browser and switched back got
  /// the pre-payment board: the same bills, no new receipt, no new online
  /// payment, and no way to refresh it short of navigating away and back.
  /// "I paid and it is not showing" is the commonest support call a school
  /// takes about online fees, and the phone was agreeing with the parent.
  ///
  /// Gated on the hand-off rather than re-reading on every resume: this screen
  /// is behind the dock and a family switching apps all day should not pay for
  /// a fee read each time.
  bool _handedOff = false;
  AppLifecycleListener? _lifecycle;

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _load());
      _lifecycle = AppLifecycleListener(onResume: () {
        if (!_handedOff) return;
        _handedOff = false;
        // The gateway's webhook writes the receipt, and it can land a moment
        // after the browser says "paid". A read that comes back a second early
        // is still better than a board from before the payment, and the Try
        // again inside the error card is the second chance.
        _load();
      });
    } else {
      _loading = false;
    }
  }

  @override
  void dispose() {
    _lifecycle?.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final id = _app.child.id;
    if (id == null) {
      setState(() => _loading = false);
      return;
    }
    setState(() {
      _loading = true;
      _loadedFor = id;
    });
    final r = await Portal.fees(id);
    if (!mounted) return;
    setState(() {
      _board = r.value ?? FeesBoard.empty;
      _error = r.error;
      _loading = false;
    });
  }

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  /// The checkout page of ONE order that is still open, or null when no host
  /// is known.
  ///
  /// `/pay/<order>` rather than `portalPayUrl`'s "price the year again" page:
  /// the order already exists, with its own amount and its own lines, and
  /// raising a second one for money the family is in the middle of paying is
  /// how an account ends up with two orders and one payment.
  String? _resumeUrl(OnlinePayment o) {
    if (portalBaseUrl.isEmpty) return null;
    final base = portalBaseUrl.endsWith('/')
        ? portalBaseUrl.substring(0, portalBaseUrl.length - 1)
        : portalBaseUrl;
    return '$base/pay/${o.id}';
  }

  Future<void> _resume(OnlinePayment o) async {
    final url = _resumeUrl(o);
    if (url == null) {
      _toast('Your school has not published a web address for payments yet. '
          'Please pay at the office.');
      return;
    }
    _handedOff = true;
    final ok = await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    if (!ok && mounted) _toast('No browser on this phone could open the page.');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        // The child can change under the screen from the app-bar chip.
        final id = _app.child.id;
        if (!_app.isShowroom && id != null && id != _loadedFor) {
          WidgetsBinding.instance.addPostFrameCallback((_) => _load());
        }
        if (_app.isShowroom) return _showroom(context);

        final b = _board;
        final history = widget.view == FeeRecordsView.history;

        return SRScaffold(
          header: PageHead(
              title: history ? 'Transaction history' : 'Fee challans',
              sub: '${_app.child.name} · ${_app.child.klass}',
              glyph: 'fees'),
          children: [
            if (_loading)
              const Center(
                  child: Padding(
                      padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
            else if (_error != null)
              SRCard(
                accent: c.tone[Tone.destructive],
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Your fee record could not be read',
                      style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 6),
                  Text(_error!,
                      style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
                  const SizedBox(height: 12),
                  BrandButton('Try again',
                      ghost: true, icon: Icons.refresh, onTap: _load),
                ]),
              )
            else ...[
              // ── the bills still to pay ──
              //
              // Two panels, not one list.
              //
              // This was a single "Bills" card holding every slip the school
              // had ever raised on the child, with a paragraph underneath
              // asking the family to ring the office before paying an old one
              // — because `Portal.fees` did not read `status` and the screen
              // genuinely could not tell a cancelled slip from the live one.
              // That was the honest holding state and it put the work on the
              // parent. The column is read now, so the split the browser draws
              // is drawable here: `issued` is the only status a family can act
              // on, and everything else is finished and badged with what
              // happened to it. A reissue leaves one `superseded` row and one
              // `issued` row, and "Replaced by a new bill" on the first is the
              // sentence that stops somebody paying the challan still in the
              // drawer.
              if (!history && b.challans.isEmpty)
                SRCard(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Text('The school has not issued a challan for this child.',
                        style: TextStyle(fontSize: 12.5, color: c.muted)),
                  ),
                ),
              if (!history && b.openChallans.isNotEmpty) ...[
                SRCard(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(children: [
                          const Expanded(
                              child: Text('Bills to pay',
                                  style: TextStyle(
                                      fontSize: 14.5, fontWeight: FontWeight.w600))),
                          Pill('${b.openChallans.length}',
                              tone: b.late ? Tone.destructive : Tone.brand),
                        ]),
                        const SizedBox(height: 4),
                        for (final (i, ch) in b.openChallans.indexed) ...[
                          if (i > 0) Container(height: 1, color: c.hairline),
                          _challan(c, ch),
                        ],
                      ]),
                ),
                const SizedBox(height: 12),
              ],

              // ── and the ones that are finished ──
              //
              // Kept rather than hidden, and that is deliberate: the family
              // holding a retired challan needs to find out it was replaced,
              // which they cannot do from a list it has been dropped from.
              if (!history && b.closedChallans.isNotEmpty) ...[
                SRCard(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(children: [
                          const Expanded(
                              child: Text('Bills already settled or withdrawn',
                                  style: TextStyle(
                                      fontSize: 14.5, fontWeight: FontWeight.w600))),
                          Pill('${b.closedChallans.length}'),
                        ]),
                        const SizedBox(height: 4),
                        for (final (i, ch) in b.closedChallans.indexed) ...[
                          if (i > 0) Container(height: 1, color: c.hairline),
                          _challan(c, ch, closed: true),
                        ],
                      ]),
                ),
                const SizedBox(height: 12),
              ],

              // ── what has been receipted ──
              if (history)
              SRCard(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Text('Receipts',
                          style: TextStyle(
                              fontSize: 14.5, fontWeight: FontWeight.w600)),
                      const SizedBox(height: 4),
                      if (b.receipts.isEmpty)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          child: Text('Nothing has been receipted for this child yet.',
                              style: TextStyle(fontSize: 12.5, color: c.muted)),
                        )
                      else
                        for (final (i, r) in b.receipts.indexed) ...[
                          if (i > 0) Container(height: 1, color: c.hairline),
                          _receipt(c, r),
                        ],
                    ]),
              ),

              // ── online attempts, including the ones that did not land ──
              if (history && b.online.isNotEmpty) ...[
                const SizedBox(height: 12),
                SRCard(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const Text('Online payments',
                            style: TextStyle(
                                fontSize: 14.5, fontWeight: FontWeight.w600)),
                        const SizedBox(height: 4),
                        for (final (i, o) in b.online.indexed) ...[
                          if (i > 0) Container(height: 1, color: c.hairline),
                          _onlineRow(c, o),
                        ],
                      ]),
                ),
              ],
            ],
            const SizedBox(height: 10),
            Center(
              child: Text(
                'Figures come from the bills and receipts the school has '
                'issued. A bill is a demand the school raised; a receipt is '
                'money it has acknowledged. The exact amount still to pay is '
                'worked out at the school’s own checkout.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12, height: 1.4, color: c.faint),
              ),
            ),
          ],
        );
      },
    );
  }

  /// One bill. `closed` draws it as a record rather than as a demand: the
  /// school's own word for what happened to it (`FeeChallan.closedWords` —
  /// "Paid", "Cancelled by the school", "Replaced by a new bill"), and the
  /// figure struck through, the same way a cancelled receipt is drawn above.
  /// Without that the two panels would differ only by their heading, and a
  /// family scrolling past the heading would read a superseded slip as a bill.
  Widget _challan(SRColors c, FeeChallan ch, {bool closed = false}) {
    final open = _open == ch.id;
    final words = ch.closedWords;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => setState(() => _open = open ? null : ch.id),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            NavChip(
                glyph: closed ? null : 'fees',
                icon: closed ? Icons.receipt_long_outlined : null,
                tone: closed ? Tone.neutral : Tone.brand,
                size: 38,
                radius: 12),
            const SizedBox(width: 11),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(ch.number,
                    style: const TextStyle(
                        fontSize: 13.5, fontWeight: FontWeight.w600)),
                Text(
                    ch.validTill == null
                        ? '${ch.lines.length} line${ch.lines.length == 1 ? '' : 's'}'
                        : '${ch.lines.length} line${ch.lines.length == 1 ? '' : 's'} · '
                            '${ch.expired ? 'was payable by' : 'payable by'} ${dayMon(ch.validTill)}',
                    style: TextStyle(fontSize: 12, color: c.muted)),
                if (closed && words != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Pill(words,
                        tone: ch.status == 'paid' ? Tone.success : Tone.neutral),
                  ),
              ]),
            ),
            const SizedBox(width: 8),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text(rupees(ch.amount),
                  style: TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w700,
                      decoration: closed ? TextDecoration.lineThrough : null,
                      color: closed ? c.faint : null)),
              Icon(open ? Icons.expand_less : Icons.expand_more,
                  size: 17, color: c.faint),
            ]),
          ]),
          if (open && ch.lines.isNotEmpty) ...[
            const SizedBox(height: 10),
            for (final l in ch.lines)
              Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: Row(children: [
                  Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(l.head,
                              style: const TextStyle(
                                  fontSize: 12.5, fontWeight: FontWeight.w600)),
                          Text(
                              [
                                if (l.instalment.isNotEmpty) l.instalment,
                                if (l.dueOn != null)
                                  '${l.overdue ? 'was due' : 'due'} ${dayMon(l.dueOn)}',
                              ].join(' · '),
                              style: TextStyle(fontSize: 11.5, color: c.faint)),
                        ]),
                  ),
                  Text(rupees(l.amount),
                      style: const TextStyle(fontSize: 12.5)),
                ]),
              ),
          ],
        ]),
      ),
    );
  }

  Widget _receipt(SRColors c, FeeReceiptRow r) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(children: [
          NavChip(
              icon: r.cancelled ? Icons.close : Icons.check,
              tone: r.cancelled ? Tone.destructive : Tone.success,
              size: 38,
              radius: 12),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(r.number,
                  style: const TextStyle(
                      fontSize: 13.5, fontWeight: FontWeight.w600)),
              Text(
                  [
                    if (r.forWhat.isNotEmpty) r.forWhat,
                    r.modeLabel,
                    if (r.paidOn != null) dayMon(r.paidOn),
                  ].join(' · '),
                  maxLines: 2,
                  style: TextStyle(fontSize: 11.5, color: c.muted)),
              // ── the two adjustments inside the figure ──────────────────
              // `fine` and `concession` are columns on the receipt and were
              // read off the row and then used nowhere — not here and not on
              // the PDF. A ₹6,200 receipt carrying ₹200 of late fee and a
              // ₹1,000 concession therefore read as a flat ₹6,200 on the phone
              // while the office's own copy itemised all three, which is
              // exactly the disagreement a fee argument is made of. The
              // counter's document says it as a summary ("Priced at /
              // Concession allowed / Fee / Late fee"); one line is what fits
              // here, and the figure above is untouched — it is the money the
              // family handed over.
              if (r.fine > 0 || r.concession > 0)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text(
                      [
                        if (r.fine > 0) 'includes ${rupees(r.fine)} late fee',
                        if (r.concession > 0)
                          '${rupees(r.concession)} concession allowed',
                      ].join(' \u00b7 '),
                      style: TextStyle(fontSize: 11, height: 1.35, color: c.faint)),
                ),
              if (r.cancelled)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Pill('Cancelled', tone: Tone.destructive),
                ),
              // What the money went to, fee type by fee type — the
              // receipt's own allocations, read by the web for the family.
              if ((widget.paidHeads[r.id] ?? const []).isNotEmpty)
                GestureDetector(
                  onTap: () => showPaidHeads(context, r, widget.paidHeads[r.id]!),
                  child: Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text('View details',
                        style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: c.brandInk)),
                  ),
                ),
            ]),
          ),
          const SizedBox(width: 8),
          Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Text(rupees(r.amount),
                style: TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                    decoration: r.cancelled ? TextDecoration.lineThrough : null,
                    color: r.cancelled ? c.faint : null)),
            // A cancelled receipt is not a document to hand anybody. And the
            // copy is offered only where the school allows printing, which is
            // the web's rule for its receipt download (`parent_fees:print`).
            if (!r.cancelled && _app.can('parent_fees', 'print'))
              GestureDetector(
                onTap: () => _share(r),
                child: Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Icon(Icons.ios_share, size: 13, color: c.brandInk),
                    const SizedBox(width: 4),
                    Text('PDF',
                        style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                            color: c.brandInk)),
                  ]),
                ),
              ),
          ]),
        ]),
      );

  /// The receipt as an A5 PDF, into the system share sheet.
  ///
  /// Built from the receipt ROW rather than from its allocations: a family
  /// cannot read `fee_receipt_allocations`, so the single line printed here is
  /// what the receipt itself says it was for. The figures — total, fine and
  /// concession — are the receipt's own columns.
  Future<void> _share(FeeReceiptRow r) async {
    await shareReceiptPdf(
      receiptNo: r.number,
      schoolName: _app.schoolName,
      studentLine: '${_app.child.name} · ${_app.child.klass}',
      lines: [
        (r.forWhat.isEmpty ? 'School fees' : r.forWhat, r.amount.round()),
      ],
      paidVia: r.modeLabel,
      paidOn: r.paidOn == null ? '' : dayMon(r.paidOn),
    );
  }

  Widget _onlineRow(SRColors c, OnlinePayment o) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(children: [
          NavChip(
              icon: o.settled
                  ? Icons.check
                  : o.failed
                      ? Icons.error_outline
                      : Icons.hourglass_empty,
              tone: o.settled
                  ? Tone.success
                  : o.failed
                      ? Tone.destructive
                      : Tone.warning,
              size: 38,
              radius: 12),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(o.description.isEmpty ? 'Online payment' : o.description,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      fontSize: 13.5, fontWeight: FontWeight.w600)),
              Text(
                  [
                    o.statusLabel,
                    if (o.receiptNo != null) 'receipt ${o.receiptNo}',
                    if (o.createdAt != null) dayMon(o.createdAt),
                  ].join(' · '),
                  style: TextStyle(fontSize: 11.5, color: c.muted)),
              // The school's own words about why it did not land. A family
              // that sees only "Failed" rings the office; one that sees the
              // reason usually does not.
              if (o.failureReason != null)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text(o.failureReason!,
                      style: TextStyle(fontSize: 11, height: 1.35, color: c.faint)),
                ),
              // Why the figure on the right does not match the receipt.
              //
              // `fee_payment_orders.amount` is `surcharge.total` — the fee
              // PLUS the gateway's cut — and `convenience_fee` is the part of
              // it that is not fee. The receipt the school issues is for the
              // fee alone, so a family reconciling a bank statement against a
              // receipt finds two different numbers for one payment and no
              // explanation of the gap. The web prints the sentence; without
              // it the phone shows the larger figure and leaves them to guess
              // which one is wrong.
              if (o.convenienceNote != null)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text(o.convenienceNote!,
                      style: TextStyle(fontSize: 11, height: 1.35, color: c.faint)),
                ),
              // ── the link is still live; say so, and offer it ───────────────
              // A checkout that was interrupted — a bank's OTP page closed, the
              // phone rang — is `created`, and the row said only "Not
              // completed" with nothing to press. The order is one tap from
              // being paid: the web puts a "Continue this payment" button on
              // exactly this state, into `/pay/<id>`, which is the same page
              // the browser was on when it was interrupted ("force-dynamic",
              // so a paid order is never served from cache).
              //
              // Only `created`. An `expired` order is a link the school has
              // retired and a `failed` one needs a new order, and offering
              // either would send a family to a page that refuses them.
              if (o.status == 'created' && _resumeUrl(o) != null)
                Padding(
                  padding: const EdgeInsets.only(top: 7),
                  child: BrandButton('Continue this payment',
                      ghost: true,
                      icon: Icons.open_in_new,
                      onTap: () => _resume(o)),
                ),
            ]),
          ),
          const SizedBox(width: 8),
          Text(rupees(o.amount),
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
        ]),
      );

  /* ─────────────────────────── showroom ──────────────────────────────── */
  //
  // "Explore with demo data" has no school to read a bill from, so the
  // fixture stays — and says so. Nothing here opens a payment sheet either:
  // the demo used to be the one place the invented total looked real.

  Widget _showroom(BuildContext context) => const FeesShowroom();
}

/// The Fees pages in "Explore with demo data": no school, so no card.
class FeesShowroom extends StatelessWidget {
  const FeesShowroom({super.key});

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final d = _app.d;
    return SRScaffold(
      header: PageHead(
          title: 'Fees',
          sub: '${_app.child.name} · demo data',
          glyph: 'fees'),
      dock: parentDock,
      dockIndex: 1,
      children: [
        Hero1(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('DUE THIS TERM',
                style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.8,
                    color: Colors.white.withValues(alpha: 0.75))),
            Text(inr(d.dueNow),
                style: const TextStyle(
                    fontSize: 36, fontWeight: FontWeight.w700, color: Colors.white)),
            Text('Demo data — nothing here is billed or paid',
                style: TextStyle(
                    fontSize: 12.5, color: Colors.white.withValues(alpha: 0.85))),
          ]),
        ),
        const SizedBox(height: 12),
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Text('Fee lines',
                style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            const SizedBox(height: 4),
            for (final f in d.fees)
              _FeeLine(item: f, ticked: false, onTick: null),
          ]),
        ),
        const SizedBox(height: 10),
        Center(
          child: Text('Sign in to see your school’s own bills and receipts.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: c.faint)),
        ),
      ],
    );
  }
}

class _FeeLine extends StatelessWidget {
  const _FeeLine({required this.item, required this.ticked, required this.onTick});
  final FeeItem item;
  final bool ticked;
  final VoidCallback? onTick;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final f = item;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTick,
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 11),
        decoration: BoxDecoration(border: Border(top: BorderSide(color: c.hairline))),
        child: Opacity(
          opacity: f.paid ? 0.55 : 1,
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              width: 24, height: 24,
              margin: const EdgeInsets.only(top: 7),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(8),
                gradient: ticked && !f.paid
                    ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
                    : null,
                color: ticked && !f.paid ? null : c.card,
                border: ticked && !f.paid ? null : Border.all(color: c.hairline, width: 1.5),
              ),
              child: f.paid
                  ? Icon(Icons.check, size: 15, color: c.tone[Tone.success])
                  : (ticked ? const Icon(Icons.check, size: 15, color: Colors.white) : null),
            ),
            const SizedBox(width: 11),
            NavChip(
                glyph: f.glyph,
                icon: f.glyph == null ? Icons.science_outlined : null,
                tone: f.glyph == null ? Tone.destructive : Tone.brand,
                size: 38, radius: 12),
            const SizedBox(width: 11),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(f.title, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                Text(f.sub,
                    maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12, color: c.muted)),
                const SizedBox(height: 5),
                Wrap(spacing: 6, runSpacing: 4, children: [
                  if (f.paid)
                    const Pill('Paid', tone: Tone.success, dot: true)
                  else
                    Pill(f.overdue ? 'Was due ${f.dueDate}' : 'Due ${f.dueDate}',
                        tone: f.overdue ? Tone.destructive : Tone.warning, dot: true),
                  if (f.fine > 0 && !f.paid) Pill('+ ${inr(f.fine)} late fine', tone: Tone.destructive),
                  if (f.concession > 0)
                    Pill('− ${inr(f.concession)} ${f.concessionName}', tone: Tone.success),
                ]),
              ]),
            ),
            const SizedBox(width: 8),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text(inr(f.payable), style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
              if (f.fine > 0 || f.concession > 0)
                Text(inr(f.amount),
                    style: TextStyle(
                        fontSize: 11,
                        color: c.faint,
                        decoration: TextDecoration.lineThrough)),
            ]),
          ]),
        ),
      ),
    );
  }
}

class ResultsScreen extends StatefulWidget {
  const ResultsScreen({super.key, this.only});

  /// Which half to show on its own, as the web's two family pages do:
  /// 0 is `/parent/exams` (Exam timetable), 1 is `/parent/results`. Null
  /// keeps the Timetable | Results toggle.
  final int? only;

  @override
  State<ResultsScreen> createState() => _ResultsScreenState();
}

class _ResultsScreenState extends State<ResultsScreen> {
  late int view = widget.only ?? 0; // 0 timetable · 1 results

  /// Which released exam the panel is showing, newest first. Clamped where it
  /// is read, so switching to a sibling with fewer releases cannot leave it
  /// pointing past the end.
  int _examIndex = 0;

  /// How this exam's percentage moved on the release before it, or null when
  /// either figure is missing — the web prints the same change beside each
  /// row of its trail. `exams` is newest first, so the one before is the NEXT
  /// index along.
  double? _change(List<ExamResult> exams, int j) {
    if (j + 1 >= exams.length) return null;
    final now = exams[j].percent, was = exams[j + 1].percent;
    if (now == null || was == null) return null;
    return now - was;
  }

  /// Which exam's report card is being fetched, so its button shows a
  /// spinner and a second tap does not start a second render.
  String? _cardLoading;

  /// The report card, previewed INSIDE the app.
  ///
  /// It used to hand the family to the school's portal in the browser, which
  /// then asked them to sign in a second time. The server now returns the
  /// same HTML the web's "View" dialog shows (`/api/mobile/parent/report-card`
  /// → `myReportCard`, on the design stamped on the publication), and the
  /// phone lays it out as a PDF in the same preview the fee certificates use —
  /// with Share/Save there for a family that wants to keep it.
  Future<void> _openReportCard(ExamResult e) async {
    final id = _app.child.id;
    if (id == null || _cardLoading != null) return;
    setState(() => _cardLoading = e.examId);
    final r = await RecordApi.post('/api/mobile/parent/report-card',
        {'studentId': id, 'examId': e.examId});
    if (!mounted) return;
    setState(() => _cardLoading = null);
    final html = r['html'];
    if (r['ok'] != true || html is! String || html.isEmpty) {
      final msg = '${r['message'] ?? ''}'.trim();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(msg.isEmpty ? 'The report card could not be opened.' : msg)));
      return;
    }
    String safe(String s) => s.replaceAll(RegExp(r'[^A-Za-z0-9]+'), '-');
    await openPdfPreview(context,
        html: html,
        title: '${e.examName} — ${_app.child.name}',
        filename: '${safe(e.examName)}-${safe(_app.child.name)}.pdf',
        routeName: '/results');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final d = _app.d;
        return SRScaffold(
          header: PageHead(
              title: switch (widget.only) {
                0 => 'Exam timetable',
                1 => 'Results',
                _ => 'Exams',
              },
              sub: '${_app.child.name} \u00b7 ${_app.child.klass}',
              glyph: 'exams'),
          dock: parentDock,
          children: [
            ...recordGate(context),
            // Timetable | Results, only where one screen holds both.
            if (widget.only == null) ...[
            Container(
              height: 42,
              padding: const EdgeInsets.all(4),
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: c.hairline),
              ),
              child: Stack(children: [
                AnimatedAlign(
                  duration: const Duration(milliseconds: 220),
                  curve: Curves.easeOutCubic,
                  alignment: view == 0 ? Alignment.centerLeft : Alignment.centerRight,
                  child: FractionallySizedBox(
                    widthFactor: 0.5,
                    heightFactor: 1,
                    child: Container(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(10),
                        gradient: LinearGradient(colors: [c.brandSolid, c.brandSolid2]),
                      ),
                    ),
                  ),
                ),
                Row(children: [
                  for (final (i, label) in const [(0, 'Timetable'), (1, 'Results')])
                    Expanded(
                      child: GestureDetector(
                        behavior: HitTestBehavior.opaque,
                        onTap: () => setState(() => view = i),
                        child: Center(
                          child: Text(label,
                              style: TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w600,
                                  color: view == i ? Colors.white : c.muted)),
                        ),
                      ),
                    ),
                ]),
              ]),
            ),
            const SizedBox(height: 14),
            ],
            if (view == 0) ..._timetable(c, d) else ..._results(c, d),
          ],
        );
      },
    );
  }

  static const _mon = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  static const _dow2 = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  (String, String, String) _dateBits(String iso) {
    final parts = iso.split('-');
    if (parts.length != 3) return ('', iso, '');
    final dt = DateTime.tryParse('${iso}T00:00:00');
    return (
      dt == null ? '' : _dow2[dt.weekday - 1].toUpperCase(),
      parts[2],
      _mon[int.tryParse(parts[1]) ?? 0],
    );
  }

  /// The school's own date sheet (0580) — shown when a real session holds one.
  ///
  /// The selected child's papers, one card per assessment, as the web groups
  /// them. It walked every child on the login and put all of a child's papers
  /// under the first paper's exam name.
  List<Widget> _liveTimetable(SRColors c, List<LivePaper> mine) {
    final widgets = <Widget>[];
    final byExam = <String, List<LivePaper>>{};
    for (final p in mine) {
      (byExam[p.examName] ??= []).add(p);
    }
    final label = _app.liveChildLabel[_app.child.id ?? ''] ?? _app.child.name;
    for (final entry in byExam.entries) {
      final papers = entry.value;
      final examName = entry.key;
      widgets.addAll([
        SRCard(
          child: Row(children: [
            const NavChip(glyph: 'exams', size: 44, radius: 14),
            const SizedBox(width: 13),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(examName, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                Text(label, style: TextStyle(fontSize: 12.5, color: c.muted)),
              ]),
            ),
            const Pill('From the school', tone: Tone.success, dot: true),
          ]),
        ),
        const SizedBox(height: 12),
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 5),
          child: Column(children: [
            for (final (i, p) in papers.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              Builder(builder: (context) {
                final (dow, day, mon) = _dateBits(p.date);
                return Padding(
                  padding: const EdgeInsets.symmetric(vertical: 11),
                  child: Row(children: [
                    Container(
                      width: 52,
                      padding: const EdgeInsets.symmetric(vertical: 7),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(13),
                        gradient: LinearGradient(
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                            colors: [c.chipTop[Tone.brand]!, c.chipBot[Tone.brand]!]),
                      ),
                      child: Column(children: [
                        Text(dow,
                            style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w700, letterSpacing: 0.6, color: c.chipInk[Tone.brand])),
                        Text(day,
                            style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: c.chipInk[Tone.brand])),
                        Text(mon,
                            style: TextStyle(fontSize: 9, fontWeight: FontWeight.w600, color: c.chipInk[Tone.brand])),
                      ]),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(p.subject, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                        const SizedBox(height: 2),
                        Row(children: [
                          Icon(Icons.schedule, size: 12.5, color: c.brandInk),
                          const SizedBox(width: 4),
                          Text(
                              p.starts != null
                                  ? '${p.starts}${p.ends != null ? '–${p.ends}' : ''}'
                                  : 'timing to follow',
                              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
                        ]),
                      ]),
                    ),
                  ]),
                );
              }),
            ],
          ]),
        ),
        const SizedBox(height: 12),
      ]);
    }
    return widgets;
  }

  // ── the next exam, paper by paper ──
  List<Widget> _timetable(SRColors c, ChildData d) {
    // Under a real login: this child's papers only, or the web's own empty
    // state. It used to fall through to the showroom layout below when the
    // school had published nothing, which live data never fills — a card
    // with no title, a "No papers" pill and an empty note.
    if (!_app.isShowroom) {
      final mine = _app.liveSheets[_app.child.id ?? ''] ?? const <LivePaper>[];
      if (mine.isEmpty) {
        return [
          SRCard(
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const NavChip(glyph: 'exams', size: 42, radius: 13),
              const SizedBox(width: 13),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('No exam timetable yet',
                      style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 3),
                  Text('The dates appear here once the school publishes them.',
                      style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
                ]),
              ),
            ]),
          ),
        ];
      }
      return _liveTimetable(c, mine);
    }
    return [
      SRCard(
        child: Row(children: [
          const NavChip(glyph: 'exams', size: 44, radius: 14),
          const SizedBox(width: 13),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(d.examName.split(' \u00b7 ').first,
                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
              Text(d.examName.contains(' \u00b7 ') ? d.examName.split(' \u00b7 ').last : '',
                  style: TextStyle(fontSize: 12.5, color: c.muted)),
            ]),
          ),
          Pill(d.papers.isEmpty ? 'No papers' : '${d.papers.length} papers',
              tone: d.papers.isEmpty ? Tone.neutral : Tone.brand),
        ]),
      ),
      const SizedBox(height: 12),
      if (d.papers.isEmpty)
        SRCard(
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const NavChip(icon: Icons.emoji_nature_outlined, tone: Tone.info, size: 42, radius: 13),
            const SizedBox(width: 13),
            Expanded(
              child: Text(d.examNote,
                  style: TextStyle(fontSize: 13, height: 1.55, color: c.muted)),
            ),
          ]),
        )
      else ...[
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 5),
          child: Column(children: [
            for (final (i, p) in d.papers.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 11),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Container(
                    width: 52,
                    padding: const EdgeInsets.symmetric(vertical: 7),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(13),
                      gradient: LinearGradient(
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                          colors: [c.chipTop[Tone.brand]!, c.chipBot[Tone.brand]!]),
                    ),
                    child: Column(children: [
                      Text(p.$2,
                          style: TextStyle(
                              fontSize: 9.5,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 0.6,
                              color: c.chipInk[Tone.brand])),
                      Text(p.$1.split(' ').first,
                          style: TextStyle(
                              fontSize: 17, fontWeight: FontWeight.w700, color: c.chipInk[Tone.brand])),
                      Text(p.$1.split(' ').last,
                          style: TextStyle(fontSize: 9, fontWeight: FontWeight.w600, color: c.chipInk[Tone.brand])),
                    ]),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(p.$3, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                      const SizedBox(height: 2),
                      Row(children: [
                        Icon(Icons.schedule, size: 12.5, color: c.brandInk),
                        const SizedBox(width: 4),
                        Text(p.$4,
                            style: TextStyle(
                                fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
                      ]),
                      const SizedBox(height: 3),
                      Text(p.$5, style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
                    ]),
                  ),
                ]),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 12),
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
          child: Row(children: [
            const NavChip(icon: Icons.badge_outlined, tone: Tone.warning, size: 38, radius: 12),
            const SizedBox(width: 12),
            Expanded(
              child: Text(d.examNote, style: TextStyle(fontSize: 12, height: 1.5, color: c.muted)),
            ),
          ]),
        ),
      ],
    ];
  }

  // ── published results ──
  //
  // ── Why this reads the board and not only `ChildData` ─────────────────────
  // `ChildData` carries ONE exam, flattened: `loadChildRecord` kept
  // `board.exams.first` and projected it into scalar fields. Every earlier term
  // had already been fetched — one `my_child_result_summary` round trip each —
  // and was then thrown away, so the moment a school released a second exam the
  // first became unreachable from the phone. A family wanting last term's marks
  // (to compare, or because the newest release is a unit test and the term exam
  // is the one that matters) had to open a browser, where every exam gets its
  // own panel and a trail across them.
  //
  // The whole board is on the store now, so this screen picks: a chip per
  // release, the panel for the one chosen, and the trail underneath. The
  // showroom has no board and keeps driving off the fixture's flat fields.
  List<Widget> _results(SRColors c, ChildData d) {
    final board = _app.resultsBoard;
    final exams = board.exams;
    final i = exams.isEmpty ? -1 : _examIndex.clamp(0, exams.length - 1);
    final e = i < 0 ? null : exams[i];
    final remark = e == null ? '' : (board.remarks[e.examId] ?? '');

    // ── a family with nothing released ──────────────────────────────────────
    // The summary card below was drawn unconditionally, with
    // `const Pill('Released', tone: Tone.success, dot: true)` written into it
    // as a literal. Under a live session whose board is empty — a school that
    // has published nothing for this child — every field it reads is the empty
    // record's: no exam name, no date, `overall` 0, grade and rank '—'. So the
    // screen asserted, in the school's own voice and in success green,
    // "Released · 0.0% Overall" for a child whose exam has not been published
    // at all, with an empty Subjects card and a report-card control under it,
    // and pushed the one true sentence ("Nothing has been published yet.") to
    // a card at the very bottom.
    //
    // The publication GATE was never wrong — both surfaces read the same
    // definers — it was the empty state that lied. The browser has three
    // separate states for this and one of them is this: "No results yet — a
    // report card appears here once the school releases it. Marks that have
    // been entered but not released are not shown."
    //
    // A read that FAILED is not this state and must not be answered with it:
    // `recordGate`, spliced above by the screen, carries the "could not be
    // read" card and its Try again. This is the case where the read landed and
    // the school has released nothing.
    if (exams.isEmpty && !_app.isShowroom) {
      return [
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              NavChip(
                  icon: Icons.hourglass_empty, tone: Tone.neutral, size: 38, radius: 12),
              const SizedBox(width: 12),
              const Expanded(
                child: Text('No results yet',
                    style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              ),
            ]),
            const SizedBox(height: 10),
            Text(
                '${_app.child.first}’s report card appears here once the '
                'school releases it. Marks that have been entered but not '
                'released are not shown.',
                style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
            // What the record itself says about the next one, where it says
            // anything — the sentence the bottom card used to carry.
            if (d.awaited.isNotEmpty) ...[
              const SizedBox(height: 10),
              Text(d.awaited,
                  style: TextStyle(fontSize: 12, height: 1.45, color: c.faint)),
            ],
          ]),
        ),
      ];
    }

    return [
      if (exams.length > 1) ...[
        SizedBox(
          height: 32,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: exams.length,
            separatorBuilder: (context, j) => const SizedBox(width: 8),
            itemBuilder: (context, j) {
              final on = j == i;
              return GestureDetector(
                onTap: () => setState(() => _examIndex = j),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 13),
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: on ? c.toneBg[Tone.brand] : c.card,
                    borderRadius: BorderRadius.circular(11),
                    border: Border.all(color: on ? c.brandSolid : c.hairline),
                  ),
                  child: Text(exams[j].examName,
                      style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: on ? c.brandInk : c.muted)),
                ),
              );
            },
          ),
        ),
        const SizedBox(height: 12),
      ],
      SRCard(
        child: Column(children: [
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                KLabel(e?.examName ?? d.resultTitle),
                Text(e?.publishedLabel ?? d.resultPub,
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
              ]),
            ),
            // Sound where it is drawn, now that the empty board forks off
            // above: every row on the board came out of `my_child_results`,
            // which returns published exams only, so a panel that exists is a
            // release. It used to be drawn over the EMPTY record too, which is
            // what made it a claim rather than a label.
            const Pill('Released', tone: Tone.success, dot: true),
          ]),
          const SizedBox(height: 12),
          Container(height: 1, color: c.hairline),
          const SizedBox(height: 12),
          Row(children: [
            // The summary read can come back without a percentage — a released
            // exam with no marks keyed, or a failed summary call — and a dash
            // is what that is. It is not 0.0%.
            _Head(
                value: e == null
                    ? '${d.overall.toStringAsFixed(1)}%'
                    : (e.percent == null
                        ? '—'
                        : '${e.percent!.toStringAsFixed(1)}%'),
                label: 'Overall',
                color: c.brandInk),
            Container(width: 1, height: 40, color: c.hairline),
            _Head(value: e == null ? d.grade : (e.grade ?? '—'), label: 'Grade'),
            Container(width: 1, height: 40, color: c.hairline),
            _Head(value: e == null ? d.rank : (e.rankLabel ?? '—'), label: 'Rank'),
          ]),
          // ── the marks themselves ───────────────────────────────────────────
          // A percentage is a ratio, and three figures of a ratio are not the
          // marks: a family wants the total the school computed and what it was
          // out of. `my_child_result_summary` returns both, `ExamResult` has
          // carried `total` and `outOf` since the summary read filled them, and
          // no screen printed either — so the one number this screen exists for
          // was the only one on it.
          //
          // The browser's panel footer is one sentence in the order a parent
          // asks: what she got, then where that put her. Same two clauses here,
          // off the same columns. An exam with no total is a graded one (0352's
          // `max_marks` 0 subjects, no paper out of a number), and saying so is
          // the web's own fallback sentence rather than "0 of 0".
          if (e != null) ...[
            const SizedBox(height: 10),
            Container(height: 1, color: c.hairline),
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerLeft,
              child: Text(
                  [
                    if ((e.outOf ?? 0) > 0)
                      '${_app.child.first} scored '
                          '${marks0(e.total ?? 0)} of ${marks0(e.outOf!)}'
                          '${e.percent == null ? '' : ' — ${e.percent!.toStringAsFixed(1)}%'}.'
                    else
                      '${e.examName} was graded rather than marked out of a '
                          'total.',
                    if (e.rankLabel != null)
                      'That is rank ${e.rankLabel} in the class.',
                  ].join(' '),
                  style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
            ),
          ],
          // The class teacher's own words, which the board has carried since
          // the remarks read and no screen printed.
          if (remark.isNotEmpty) ...[
            const SizedBox(height: 12),
            Container(height: 1, color: c.hairline),
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerLeft,
              child: Text(remark,
                  style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
            ),
          ],
        ]),
      ),
      const SizedBox(height: 14),
      SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Subjects', style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
          if (e != null)
            // ── the three states a bar cannot express ───────────────────────
            // Art & Craft, Music and PE arrive out of `my_child_results` with
            // `max_marks` 0, no mark and a LETTER grade (0352's second leg).
            // Drawn through the old percentage arithmetic they came out as
            // "0/100" with a red "0/0" beside them and an empty destructive
            // bar — a red zero for the subject the browser reports as "A", for
            // the same child on the same afternoon. `SubjectMark.graded` is
            // 0352's own test (`max_marks <= 0`) and `figure` is the three
            // answers written once; a graded subject gets its letter and no
            // bar, because 0 / 0 for a subject that was never out of a number
            // is worse than no figure. An absence gets no bar either.
            for (final s in e.subjects) ...[
              const SizedBox(height: 9),
              Row(children: [
                Expanded(
                    child: Text(s.subject,
                        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600))),
                if (!s.graded && !s.absent)
                  Text('${s.percent.round()}%',
                      style: TextStyle(
                          fontSize: 12.5, fontWeight: FontWeight.w600, color: c.muted)),
                const SizedBox(width: 8),
                Text(s.figure,
                    style: TextStyle(
                        fontSize: 11, fontWeight: FontWeight.w700, color: c.tone[s.tone])),
              ]),
              if (s.graded)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text(
                      'Graded by the teacher, because this subject is not '
                      'marked out of a number',
                      style: TextStyle(fontSize: 11, height: 1.35, color: c.faint)),
                )
              else if (s.absent)
                Padding(
                  padding: const EdgeInsets.only(top: 3),
                  child: Text('Marked absent for this paper',
                      style: TextStyle(fontSize: 11, height: 1.35, color: c.faint)),
                )
              else ...[
                const SizedBox(height: 5),
                Meter(value: s.percent / 100, tone: s.tone),
              ],
            ]
          else
            // The showroom's fixture, which carries a percentage and a letter
            // and nothing that needs the three states above.
            for (final (name, marks, grade, tone) in d.subjects) ...[
              const SizedBox(height: 9),
              Row(children: [
                Expanded(child: Text(name, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600))),
                Text('$marks/100', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.muted)),
                const SizedBox(width: 8),
                Text(grade, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: c.tone[tone])),
              ]),
              const SizedBox(height: 5),
              Meter(value: marks / 100, tone: tone),
            ],
        ]),
      ),
      // ── every release, and how it moved ──────────────────────────────────
      // The browser's "Exam by exam" trail, in the shape a phone can hold:
      // newest first, each row the exam's percentage and the change on the
      // release before it, and tapping one opens its panel above.
      if (exams.length > 1) ...[
        const SizedBox(height: 14),
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Exam by exam',
                style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            for (final (j, x) in exams.take(8).indexed) ...[
              const SizedBox(height: 9),
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => setState(() => _examIndex = j),
                child: Row(children: [
                  Expanded(
                    child: Text(x.examName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: 13,
                            fontWeight: j == i ? FontWeight.w700 : FontWeight.w500,
                            color: j == i ? c.brandInk : c.ink)),
                  ),
                  if (_change(exams, j) case final ch when ch != null)
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: Text(
                          '${ch >= 0 ? '+' : '−'}${ch.abs().toStringAsFixed(1)}',
                          style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: c.tone[ch >= 0 ? Tone.success : Tone.destructive])),
                    ),
                  Text(
                      x.percent == null
                          ? '—'
                          : '${x.percent!.toStringAsFixed(1)}%',
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                ]),
              ),
            ],
          ]),
        ),
      ],
      const SizedBox(height: 14),
      // ── the report card ──────────────────────────────────────────────────
      // Previewed inside the app: the server returns the card's HTML on the
      // design the school stamped on the publication (the web's "View"
      // dialog), and the phone lays it out as a PDF with Share/Save. It used
      // to open the portal in the browser, which asked the family to sign in
      // again.
      if (e != null && !_app.isShowroom)
        BrandButton(
            _cardLoading == e.examId
                ? 'Preparing the report card…'
                : 'View ${e.examName} report card',
            ghost: true,
            icon: Icons.picture_as_pdf_outlined,
            onTap: () => _openReportCard(e)),
      // What is still to come, where the record says anything about it — and
      // NOTHING where it does not. `ChildData.awaited` is '' for a board whose
      // newest exam has marks on it, which is the ordinary case, so this card
      // drew an empty title over an empty sub-line with a grey "Awaited" pill
      // beside them: a tile that renders blank for a perfectly legitimate
      // state. (The other sentence it used to carry, "Nothing has been
      // published yet", belongs to the empty board and is said there now.)
      if (d.awaited.isNotEmpty) ...[
        const SizedBox(height: 14),
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
          child: Row(children: [
            const NavChip(glyph: 'exams', size: 38, radius: 12),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(d.awaited.split(' \u00b7 ').first,
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                Text(d.awaited.contains(' \u00b7 ') ? d.awaited.split(' \u00b7 ').sublist(1).join(' \u00b7 ') : '',
                    style: TextStyle(fontSize: 11.5, color: c.muted)),
              ]),
            ),
            const Pill('Awaited'),
          ]),
        ),
      ],
    ];
  }
}

class _Head extends StatelessWidget {
  const _Head({required this.value, required this.label, this.color});
  final String value, label;
  final Color? color;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(children: [
          Text(value, style: TextStyle(fontSize: 21, fontWeight: FontWeight.w700, color: color)),
          KLabel(label),
        ]),
      );
}

class Meter extends StatelessWidget {
  const Meter({super.key, required this.value, this.tone = Tone.brand});
  final double value;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ClipRRect(
      borderRadius: BorderRadius.circular(99),
      child: Container(
        height: 8,
        color: c.toneBg[Tone.neutral],
        child: FractionallySizedBox(
          alignment: Alignment.centerLeft,
          widthFactor: value.clamp(0, 1),
          child: Container(
            decoration: BoxDecoration(
              gradient: LinearGradient(colors: [c.brandSolid, c.tone[tone]!]),
              borderRadius: BorderRadius.circular(99),
            ),
          ),
        ),
      ),
    );
  }
}

// ═════════════════════════ Attendance ═════════════════════════

class AttendanceScreen extends StatefulWidget {
  const AttendanceScreen({super.key});
  @override
  State<AttendanceScreen> createState() => _AttendanceScreenState();
}

class _AttendanceScreenState extends State<AttendanceScreen> {
  /// The day whose detail card is open. Starts on today when today is in the
  /// month being looked at, and on the 1st otherwise — paging back to March
  /// and landing on "the 21st" would be arbitrary.
  int? _selected;

  /// The school's own calendar, read whole because `holidays` carries ranges.
  ///
  /// The register alone cannot tell a shut school from a forgotten register:
  /// a declared Diwali or exam week has no `attendance` rows at all, and this
  /// screen reported every one of those days as "Unmarked — No entry in the
  /// register", which reads as a teacher who forgot rather than a school that
  /// was closed. Null until the read lands; the showroom never reads it.
  List<CalendarEntry>? _cal;

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _app.loadAttendanceMonth();
        _loadCalendar();
      });
    }
  }

  Future<void> _loadCalendar() async {
    final r = await Portal.calendar();
    if (!mounted) return;
    setState(() => _cal = r.value ?? const []);
  }

  /// What the school's calendar says about one day of the month on screen.
  ///
  /// A closure wins over an event when both cover the day — the question the
  /// day detail is answering is whether the building was open.
  ///
  /// Every entry the read returned counts, school-wide or not. This used to
  /// skip anything that was not school-wide, and the reason it gave was true
  /// when it was written: `holidays` scopes entries to classes, the read did
  /// not fetch the class list, so the phone could not tell whether a scoped
  /// row was about THIS child, and claiming it was would have been an
  /// invention. `Portal.calendar()` now joins `holiday_classes(class_id)` and
  /// drops every scoped row that does not NAME this child's class before it
  /// returns — so what arrives here is already school-wide entries plus this
  /// child's own, and the skip had become the opposite error: a class-scoped
  /// CLOSURE that shut this child's school day was thrown away, and that day
  /// still read "Unmarked — No entry in the register". The web counts scoped
  /// closures for exactly this question: was MY child expected today.
  CalendarEntry? _entryOn(int day) {
    final cal = _cal;
    if (cal == null || cal.isEmpty) return null;
    final d = DateTime(_year, _month, day);
    CalendarEntry? event;
    for (final e in cal) {
      if (!e.covers(d)) continue;
      if (e.closesSchool) return e;
      event ??= e;
    }
    return event;
  }

  /// Which days of the month on screen the school declared itself shut, for
  /// the calendar grid's own painting.
  Set<int> get _closedDays {
    if (_cal == null) return const {};
    return {
      for (var day = 1; day <= _daysInMonth; day++)
        if (_entryOn(day)?.closesSchool == true) day,
    };
  }

  /// The attendance a school looks for, in percent.
  ///
  /// The web's `EXPECTED_PERCENT`, and the same figure for the same reason: it
  /// is the one every Indian school board quotes, and a percentage with no
  /// threshold beside it leaves a family to guess whether 71% is a problem.
  /// There is no per-school column for it on either surface, so it is a
  /// constant in both — and when one appears, both read it.
  static const _expectedPercent = 75;

  static const _wk = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  static const _monthNames = [
    '', 'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  /// The month on screen, and the real calendar facts about it — rather than
  /// "1 Oct 2026 is a Thursday" written into the arithmetic.
  int get _year => _app.isShowroom ? 2026 : _app.attendanceYear;
  int get _month => _app.isShowroom ? 10 : _app.attendanceMonth;
  int get _daysInMonth => DateTime(_year, _month + 1, 0).day;
  int get _firstWeekday => DateTime(_year, _month, 1).weekday;

  /// Day-of-month of today, or null when today is in another month.
  ///
  /// The SCHOOL's day. Both of these read `DateTime.now()`, the handset's
  /// local day, so a phone behind IST opened the register with no ring on
  /// today and described a day the teacher had already marked as "Upcoming —
  /// the register has not reached this day yet". The register itself is read
  /// correctly; it was only the client's idea of the date that was the user's.
  /// See [schoolToday].
  int? get _todayInMonth {
    final today = schoolToday();
    if (_app.isShowroom) return 23;
    return today.year == _year && today.month == _month ? today.day : null;
  }

  int get _shown => _selected ?? _todayInMonth ?? 1;

  bool _isFuture(int day) =>
      DateTime(_year, _month, day).isAfter(schoolToday());

  int _weekdayOf(int day) => DateTime(_year, _month, day).weekday - 1;

  (Tone, IconData, String, String) _dayInfo(ChildData d, int day) {
    final st = d.cal[day];
    final note = d.calNotes[day];
    switch (st) {
      case 'P':
        return (Tone.success, Icons.check_circle_outline, 'Present', note ?? 'Marked present in the morning register');
      case 'A':
        return (Tone.destructive, Icons.cancel_outlined, 'Absent', note ?? 'Absent — no leave on record');
      case 'F':
        return (Tone.warning, Icons.timelapse, 'Half day', note ?? 'Attended the morning session only');
      case 'L':
        return (Tone.info, Icons.event_available_outlined, 'On leave', note ?? 'Leave approved by the class teacher');
      // A late morning is not approved leave. The register's own word for it
      // is `late`, and the web badges it "Late" and counts it as attended;
      // this branch was unreachable because `Portal._letter` tested
      // `startsWith('l')` before `startsWith('t')` and answered 'L', so every
      // late day was reported to the family as leave the school had granted.
      case 'T':
        return (Tone.warning, Icons.watch_later_outlined, 'Late',
            note ?? 'In class, but arrived after the register was called');
      case 'H':
        return (Tone.neutral, Icons.celebration_outlined, 'Holiday', note ?? 'School closed');
      default:
        // Nothing in the register for this day, so the school's own calendar
        // is asked before the day is called unmarked.
        final e = _entryOn(day);
        if (e != null && e.closesSchool) {
          return (Tone.neutral, Icons.celebration_outlined, 'Holiday',
              '${e.name} — the school was closed');
        }
        // Sunday, and only Sunday, is the week off this screen may assume.
        // The test was `>= 5`, which hard-coded SATURDAY as a non-school day
        // too: the default the database's own `is_working_day()` falls back to
        // — and the Indian default the portal encodes — is Sunday off and
        // Saturday a school day, so in a six-day school every Saturday read
        // "Weekend · No school" on the phone and was a marked school day in
        // the browser. `working_days` is a staff table a family's own session
        // cannot read, so that fallback is all the phone has to go on.
        //
        // The showroom keeps the five-day week its fixture was written for —
        // its October marks no Saturdays at all.
        if (_weekdayOf(day) == 6 || (_app.isShowroom && _weekdayOf(day) == 5)) {
          return (Tone.neutral, Icons.weekend_outlined, 'Weekend', 'No school');
        }
        if (_isFuture(day)) {
          return (Tone.neutral, Icons.schedule, 'Upcoming',
              e == null
                  ? 'The register has not reached this day yet'
                  : '${e.name} · the register has not reached this day yet');
        }
        // A non-closing entry is named but does not grey the day: an assembly
        // or a PTM is a school day, and reporting one as a closure tells the
        // family the building was shut when it was not.
        return (Tone.neutral, Icons.remove_circle_outline, 'Unmarked',
            e == null
                ? 'No entry in the register'
                : '${e.name} · no entry in the register');
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        // The showroom still draws its fixture month; a real session draws the
        // month the family is paging through.
        final d = _app.isShowroom
            ? _app.d
            : _childDataForMonth(_app.attendanceBoardForChild);
        final counts = <String, int>{};
        for (final v in d.cal.values) {
          counts[v] = (counts[v] ?? 0) + 1;
        }
        // ── this month's own fraction ─────────────────────────────────────
        // The numerator is `present + late`, which is the web's rule written
        // down once in `attendance/status.ts`: "she was in the room; she
        // arrived after the register was called", and a child marked late on
        // ten of a hundred days is not a child who missed ten days. Leave
        // stays OUT of the numerator and IN the denominator — the school's own
        // arithmetic — and a holiday is in neither half, because a day with
        // nothing to attend would otherwise drag every school's percentage
        // down by its own calendar.
        //
        // `F` is the showroom fixture's half day and nothing else: the
        // register's CHECK constraint (0008) allows present/absent/late/leave/
        // holiday and there is no half-present row for a live school to send.
        // It counts as attended here, which is what the fixture's own note
        // ("left 12:30 after lunch") describes.
        final attended =
            (counts['P'] ?? 0) + (counts['T'] ?? 0) + (counts['F'] ?? 0);
        final working = attended + (counts['A'] ?? 0) + (counts['L'] ?? 0);
        // Kept as a plain int with the "is there anything at all" question
        // asked separately, rather than as a nullable the markup below would
        // have to `!` its way past: the two readers are a colour and a
        // sentence, and both of them only run when the month has marks.
        final monthPct = working == 0 ? 0 : (attended * 100 / working).round();
        final (tone, icon, label, note) = _dayInfo(d, _shown);
        // The days a family opened this screen for: anything that is not a
        // plain present, plus any day the teacher wrote against. The web's
        // "Days to look at" panel, which was added there because the old one
        // listed only the noted days and so a silent absence — the commonest
        // kind — appeared nowhere on the page except as a red square.
        //
        // A holiday is not a day to look at, so `H` is dropped — the web's own
        // filter keeps it (its list is every marked row that is not a plain
        // present) and a Diwali week there is five rows of nothing to do.
        final lookAt = [
          for (var day = 1; day <= _daysInMonth; day++)
            if (d.cal[day] != null &&
                d.cal[day] != 'H' &&
                (d.cal[day] != 'P' || (d.calNotes[day] ?? '').isNotEmpty))
              day,
        ];
        return SRScaffold(
          header: PageHead(
              title: 'Attendance',
              sub: '${_app.child.name} \u00b7 ${_app.child.klass} \u00b7 '
                  '${_monthNames[_month]} $_year',
              glyph: 'attendance'),
          dock: parentDock,
          children: [
            ...recordGate(context),
            // ── the month's figures, and the month's own percentage ─────────
            // The fourth tile was `d.termPct` under the label "Term", and it
            // is neither: `AttendanceBoard.termPct` is the whole student ROW's
            // fraction — a child is one `students` row per academic year, so
            // it is the YEAR's figure — while the browser headlines the month
            // on screen. The two surfaces quoted two different percentages for
            // the same child under a label that fitted neither, and the one a
            // parent paging through October wants is October's.
            //
            // So the tile is this month's, the year's figure is said in the
            // sentence underneath where there is room to call it the year, and
            // the threshold verdict comes with it. Nothing is tiled at all in
            // a month nobody has marked: "—", 0, 0, 0 is a row of noughts
            // dressed as a result, which is the web's own reason for hiding
            // the row rather than filling it.
            if (working == 0)
              SRCard(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('No marks in ${_monthNames[_month]} yet',
                          style: const TextStyle(
                              fontSize: 14.5, fontWeight: FontWeight.w600)),
                      const SizedBox(height: 6),
                      Text(
                          'The class teacher has not filled the register for '
                          'this month.'
                          // The year's figure is not on the web's page.
                          '${!appOnlyExtras || d.termPct == '—' ? '' : ' Across the year so far, ${_app.child.first} has attended ${d.termPct} of the school days marked.'}',
                          style: TextStyle(
                              fontSize: 12.5, height: 1.5, color: c.muted)),
                    ]),
              )
            else ...[
              // The web's four tiles (`parent/attendance/page.tsx`):
              // Attendance %, Present (on time), Absent and Late.
              if (!appOnlyExtras)
                SRCard(
                  padding: const EdgeInsets.symmetric(vertical: 13),
                  child: Row(children: [
                    _Head(
                        value: '$monthPct%',
                        label: 'Attendance',
                        color: monthPct < _expectedPercent
                            ? c.tone[Tone.destructive]
                            : c.tone[Tone.success]),
                    Container(width: 1, height: 40, color: c.hairline),
                    _Head(
                        value: '${counts['P'] ?? 0}',
                        label: 'Present',
                        color: c.tone[Tone.success]),
                    Container(width: 1, height: 40, color: c.hairline),
                    _Head(
                        value: '${counts['A'] ?? 0}',
                        label: 'Absent',
                        color: c.tone[Tone.destructive]),
                    Container(width: 1, height: 40, color: c.hairline),
                    _Head(
                        value: '${counts['T'] ?? 0}',
                        label: 'Late',
                        color: c.tone[Tone.warning]),
                  ]),
                )
              else
              SRCard(
                padding: const EdgeInsets.symmetric(vertical: 13),
                child: Row(children: [
                  // Present counts late mornings and half days with the full
                  // ones — `attended = present + late` is the web's rule, and
                  // a child in class after the bell was in class.
                  _Head(
                      value: '$attended',
                      label: 'Present',
                      color: c.tone[Tone.success]),
                  Container(width: 1, height: 40, color: c.hairline),
                  _Head(
                      value: '${counts['A'] ?? 0}',
                      label: 'Absent',
                      color: c.tone[Tone.destructive]),
                  Container(width: 1, height: 40, color: c.hairline),
                  // Approved leave only. A half day used to be added in here
                  // as well as into Present, so the fixture's one `F` was
                  // counted twice and the three tiles came to more than the
                  // days in the register.
                  _Head(
                      value: '${counts['L'] ?? 0}',
                      label: 'Excused',
                      color: c.tone[Tone.info]),
                  Container(width: 1, height: 40, color: c.hairline),
                  _Head(
                      value: '$monthPct%',
                      label: 'This month',
                      color: monthPct < _expectedPercent
                          ? c.tone[Tone.destructive]
                          : c.brandInk),
                ]),
              ),
              const SizedBox(height: 10),
              Text(
                  [
                    '${_app.child.first} was in class $attended of $working '
                        'school day${working == 1 ? '' : 's'} marked in '
                        '${_monthNames[_month]} — $monthPct%.',
                    if (monthPct < _expectedPercent)
                      'That is under the $_expectedPercent% the school looks '
                          'for — the class teacher can tell you more.',
                    if (appOnlyExtras && d.termPct != '—')
                      'Across the year so far, ${d.termPct}.',
                  ].join(' '),
                  style: TextStyle(fontSize: 12, height: 1.5, color: c.muted)),
            ],
            const SizedBox(height: 14),
            SRCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  // Paging the register, which is the whole point of holding
                  // the month in the store rather than in a constant.
                  GestureDetector(
                    onTap: _app.isShowroom
                        ? null
                        : () {
                            setState(() => _selected = null);
                            _app.setAttendanceMonth(_year, _month - 1);
                          },
                    child: Icon(Icons.chevron_left,
                        size: 20,
                        color: _app.isShowroom ? c.faint : c.brandInk),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text('${_monthNames[_month]} $_year',
                        style: const TextStyle(
                            fontSize: 14.5, fontWeight: FontWeight.w600)),
                  ),
                  if (_app.attendanceLoading)
                    SizedBox(
                      width: 13,
                      height: 13,
                      child: CircularProgressIndicator(
                          strokeWidth: 2, color: c.brandSolid),
                    )
                  else
                    Text('tap a day',
                        style: TextStyle(fontSize: 11, color: c.faint)),
                  const SizedBox(width: 6),
                  GestureDetector(
                    onTap: _app.isShowroom || _isNowMonth
                        ? null
                        : () {
                            setState(() => _selected = null);
                            _app.setAttendanceMonth(_year, _month + 1);
                          },
                    child: Icon(Icons.chevron_right,
                        size: 20,
                        color: _app.isShowroom || _isNowMonth
                            ? c.faint
                            : c.brandInk),
                  ),
                ]),
                const SizedBox(height: 10),
                _Calendar(
                  days: d.cal,
                  closures: _closedDays,
                  today: _todayInMonth ?? 0,
                  selected: _shown,
                  firstWeekday: _firstWeekday,
                  daysInMonth: _daysInMonth,
                  onTap: (day) => setState(() => _selected = day),
                ),
                const SizedBox(height: 12),
                Wrap(spacing: 12, runSpacing: 6, children: [
                  _legend(c, Tone.success, 'P Present'),
                  _legend(c, Tone.destructive, 'A Absent'),
                  // The half day is the FIXTURE's state and is advertised only
                  // where it can appear. `attendance.status` allows exactly
                  // present/absent/late/leave/holiday (0008's CHECK), and a
                  // half day is a property of the school's WEEK — a short
                  // Saturday on `working_days` — not of a child's mark, which
                  // is why the web's own closed union leaves it out and says
                  // so. A legend telling a live family to expect a square they
                  // can never be shown is a promise the register cannot keep.
                  if (_app.isShowroom)
                    _legend(c, Tone.warning, '\u00bd Half day'),
                  _legend(c, Tone.warning, 'T Late'),
                  _legend(c, Tone.info, 'L Leave'),
                  _legend(c, Tone.neutral, 'H Holiday'),
                ]),
              ]),
            ),
            const SizedBox(height: 12),
            // the tapped day, in full
            SRCard(
              accent: c.tone[tone],
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                NavChip(icon: icon, tone: tone, size: 44, radius: 14),
                const SizedBox(width: 13),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(
                        child: Text(
                            '${_wk[_weekdayOf(_shown)]} $_shown '
                            '${_monthNames[_month]}',
                            style: const TextStyle(
                                fontSize: 14.5, fontWeight: FontWeight.w600)),
                      ),
                      Pill(label, tone: tone, dot: true),
                    ]),
                    const SizedBox(height: 5),
                    Text(note, style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
                    // The web offers this only with the leave edit grant, in
                    // an open year (`attendance/page.tsx`).
                    if (d.cal[_shown] == 'A' &&
                        (_app.isShowroom ||
                            (_app.canEditChildLeave && _app.canRoute('/leave')))) ...[
                      const SizedBox(height: 10),
                      BrandButton('Apply leave for this day', ghost: true,
                          onTap: () => Navigator.of(context).pushNamed('/leave')),
                    ],
                  ]),
                ),
              ]),
            ),
            // ── the days to look at ────────────────────────────────────────
            // Everything in the month that is not a plain present, in words,
            // with whatever the teacher wrote against it. The grid says all of
            // this in colour, but only to somebody who counts squares: a
            // family that opens this screen because a message said their child
            // was absent wants the list, and tapping a row puts the day in the
            // card above. The browser has carried this panel ("Days to look
            // at") since it was built, and the phone had nothing like it.
            //
            // The closing line is the browser's own, and it is there because a
            // register is the school's record and a correction is a
            // conversation, not an edit on a phone.
            if (lookAt.isNotEmpty) ...[
              const SizedBox(height: 12),
              SRCard(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(children: [
                        const Expanded(
                          child: Text('Days to look at',
                              style: TextStyle(
                                  fontSize: 14.5, fontWeight: FontWeight.w600)),
                        ),
                        Pill('${lookAt.length}'),
                      ]),
                      for (final day in lookAt) ...[
                        const SizedBox(height: 9),
                        GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () => setState(() => _selected = day),
                          child: Builder(builder: (context) {
                            final (dTone, dIcon, dLabel, dNote) =
                                _dayInfo(d, day);
                            return Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Icon(dIcon, size: 16, color: c.tone[dTone]),
                                  const SizedBox(width: 9),
                                  Expanded(
                                    child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                              '${_wk[_weekdayOf(day)].substring(0, 3)} '
                                              '$day ${_monthNames[_month].substring(0, 3)} '
                                              '\u00b7 $dLabel',
                                              style: const TextStyle(
                                                  fontSize: 12.5,
                                                  fontWeight: FontWeight.w600)),
                                          Text(dNote,
                                              style: TextStyle(
                                                  fontSize: 11.5,
                                                  height: 1.4,
                                                  color: c.muted)),
                                        ]),
                                  ),
                                ]);
                          }),
                        ),
                      ],
                      const SizedBox(height: 11),
                      Text(
                          'Ring the office if any of these is not how you '
                          'remember the day.',
                          style: TextStyle(
                              fontSize: 11.5, height: 1.45, color: c.faint)),
                    ]),
              ),
            ],
          ],
        );
      },
    );
  }

  /// Whether the month on screen is the current one — the forward arrow stops
  /// here, because a register cannot have been taken for a day that has not
  /// happened.
  ///
  /// ── Why this consults BOTH clocks ───────────────────────────────────────
  /// The rest of this screen now asks the school what day it is ([schoolToday]
  /// and [_isFuture]), but the month the arrow would move to is accepted or
  /// refused by `AppState.setAttendanceMonth`, which still measures against
  /// the DEVICE's month. For the few hours a day the two disagree about which
  /// month it is — a phone behind IST on the 1st, or ahead of it on the last —
  /// trusting either one alone hands the family a chevron that looks live and
  /// does nothing at all, which is worse than a chevron that is plainly spent.
  /// So the stop is the EARLIER of the two month boundaries: never past what
  /// the store will accept, and never past the school's own month.
  ///
  /// The whole thing collapses to the old one-line test on every other day of
  /// the month. Moving the store's own default month and its guard onto the
  /// school's clock is the fix that retires this.
  bool get _isNowMonth {
    final school = schoolToday();
    final device = DateTime.now();
    final schoolMonth = DateTime(school.year, school.month);
    final deviceMonth = DateTime(device.year, device.month);
    final stop = schoolMonth.isBefore(deviceMonth) ? schoolMonth : deviceMonth;
    return !DateTime(_year, _month).isBefore(stop);
  }

  /// The live month, in the shape this screen's markup already reads.
  ///
  /// A small adapter rather than a rewrite of the calendar widget: `_Calendar`,
  /// `_dayInfo` and the legend all speak `ChildData.cal`, and they are the
  /// school's own design.
  ChildData _childDataForMonth(AttendanceBoard b) => ChildData(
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
        present: b.present,
        absent: b.absent,
        holidays: b.holidays,
        termPct: b.termPct,
        markedAt: b.markedLabel,
        cal: b.marks,
        calNotes: b.notes,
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

  Widget _legend(SRColors c, Tone t, String label) => Row(mainAxisSize: MainAxisSize.min, children: [
        Container(
          width: 10, height: 10,
          decoration: BoxDecoration(color: c.toneBg[t], borderRadius: BorderRadius.circular(4), border: Border.all(color: c.tone[t]!)),
        ),
        const SizedBox(width: 5),
        Text(label, style: TextStyle(fontSize: 11, color: c.muted)),
      ]);
}

class _Calendar extends StatelessWidget {
  const _Calendar({
    required this.days,
    required this.today,
    required this.selected,
    required this.firstWeekday,
    required this.daysInMonth,
    required this.onTap,
    this.closures = const {},
  });
  final Map<int, String> days;

  /// Days the school's own calendar declares shut. The register holds no row
  /// for those, so they used to paint as blank "no entry" squares.
  final Set<int> closures;
  final int today, selected, firstWeekday, daysInMonth;
  final void Function(int) onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final cells = <Widget>[];
    for (final h in ['M', 'T', 'W', 'T', 'F', 'S', 'S']) {
      cells.add(Center(child: Text(h, style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: c.faint))));
    }
    for (var i = 1; i < firstWeekday; i++) {
      cells.add(const SizedBox());
    }
    for (var d = 1; d <= daysInMonth; d++) {
      final st = days[d];
      final (bg, ink, mark) = switch (st) {
        'P' => (c.toneBg[Tone.success], c.tone[Tone.success], 'P'),
        'A' => (c.toneBg[Tone.destructive], c.tone[Tone.destructive], 'A'),
        'F' => (c.toneBg[Tone.warning], c.tone[Tone.warning], '\u00bd'),
        // Late had no cell of its own, because the letter could never arrive.
        'T' => (c.toneBg[Tone.warning], c.tone[Tone.warning], 'T'),
        'L' => (c.toneBg[Tone.info], c.tone[Tone.info], 'L'),
        'H' => (c.toneBg[Tone.neutral], c.tone[Tone.neutral], 'H'),
        _ => closures.contains(d)
            ? (c.toneBg[Tone.neutral], c.tone[Tone.neutral], 'H')
            : (null, c.faint, ''),
      };
      final isSel = d == selected;
      cells.add(GestureDetector(
        onTap: () => onTap(d),
        child: Container(
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(11),
            border: Border.all(
              color: isSel
                  ? c.brandSolid
                  : (d == today ? c.brandSolid.withValues(alpha: 0.45) : (bg == null ? c.hairline : Colors.transparent)),
              width: isSel ? 2 : 1,
            ),
            boxShadow: isSel
                ? [BoxShadow(color: c.brandSolid.withValues(alpha: 0.18), blurRadius: 0, spreadRadius: 3)]
                : null,
          ),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            Text('$d',
                style: TextStyle(
                    fontSize: 12,
                    fontWeight: st == 'A' || isSel ? FontWeight.w700 : FontWeight.w500,
                    height: 1.05,
                    color: ink)),
            if (mark.isNotEmpty)
              Text(mark,
                  style: TextStyle(fontSize: 8, fontWeight: FontWeight.w800, letterSpacing: 0.3, height: 1.1, color: ink)),
          ]),
        ),
      ));
    }
    return GridView.count(
      crossAxisCount: 7,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      mainAxisSpacing: 6,
      crossAxisSpacing: 6,
      children: cells,
    );
  }
}

// ═════════════════════════ Chat ═════════════════════════

/// The hub: every conversation this login can hold — teacher, office, bus
/// attender. Both shells open the same threads.
/// The fixture hub — "Explore with demo data" only.
///
/// A signed-out phone has no school to read a conversation list from, so the
/// showroom keeps the three hand-written threads it always had. Everything a
/// real session sees is in `chat_screens.dart`, reading the same tables the
/// browser reads; `ChatHubScreen` there is the route, and picks between the
/// two on the session.
class ShowroomChatHub extends StatefulWidget {
  const ShowroomChatHub({super.key});
  @override
  State<ShowroomChatHub> createState() => _ShowroomChatHubState();
}

class _ShowroomChatHubState extends State<ShowroomChatHub> {
  final _search = TextEditingController();
  final _groupName = TextEditingController();
  String _q = '';

  /// null · 'person' · 'group' — the composer the web opens from its own "+".
  String? _composing;
  final Set<String> _picked = {};
  bool _anyoneCanPost = true;
  bool _anyoneCanAdd = false;
  bool _historyForNew = true;

  @override
  void dispose() {
    _search.dispose();
    _groupName.dispose();
    super.dispose();
  }

  void _openThread(Thread t) {
    _app.markThreadRead(t);
    setState(() => _composing = null);
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => ShowroomChatThread(thread: t)));
  }

  bool _matches(Thread t) {
    if (_q.isEmpty) return true;
    final q = _q.toLowerCase();
    return t.name.toLowerCase().contains(q) ||
        t.sub.toLowerCase().contains(q) ||
        t.msgs.any((m) => m.text.toLowerCase().contains(q));
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final shown = _app.threads.where(_matches).toList();
        final unread = _app.threads.fold<int>(0, (n, t) => n + t.unread);

        return SRScaffold(
          header: PageHead(
            title: 'Chat',
            sub: unread == 0
                ? 'Message the teacher or the office'
                : '$unread unread message${unread == 1 ? '' : 's'}',
            glyph: 'chat',
            trailing: GestureDetector(
              onTap: () => setState(() {
                _composing = _composing == null ? 'person' : null;
                _picked.clear();
                _groupName.clear();
              }),
              child: Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  gradient: _composing != null
                      ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
                      : null,
                  color: _composing == null ? c.card : null,
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(
                      color: _composing == null ? c.hairline : Colors.transparent),
                ),
                child: Icon(_composing == null ? Icons.add : Icons.close,
                    size: 19, color: _composing == null ? c.brandInk : Colors.white),
              ),
            ),
          ),
          dock: parentDock,
          dockIndex: 2,
          children: [
            // ── starting something, which the hub had no way to do: the
            //    footer said a thread "opens from a student, a class or the
            //    office — not from a blank page", which left no page at all.
            if (_composing != null) ...[
              _composer(c),
              const SizedBox(height: 14),
            ],
            // ── search ──
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: c.hairline),
              ),
              child: Row(children: [
                Icon(Icons.search, size: 18, color: c.faint),
                const SizedBox(width: 9),
                Expanded(
                  child: TextField(
                    controller: _search,
                    onChanged: (v) => setState(() => _q = v.trim()),
                    style: const TextStyle(fontSize: 14),
                    decoration: InputDecoration(
                      isDense: true,
                      hintText: 'Search people and messages',
                      hintStyle: TextStyle(fontSize: 14, color: c.faint),
                      border: InputBorder.none,
                      contentPadding: const EdgeInsets.symmetric(vertical: 13),
                    ),
                  ),
                ),
                if (_q.isNotEmpty)
                  GestureDetector(
                    onTap: () => setState(() {
                      _search.clear();
                      _q = '';
                    }),
                    child: Icon(Icons.close, size: 17, color: c.faint),
                  ),
              ]),
            ),
            const SizedBox(height: 12),

            if (shown.isEmpty)
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
                child: Column(children: [
                  Icon(Icons.search_off, size: 30, color: c.faint),
                  const SizedBox(height: 10),
                  Text('Nothing says “$_q”',
                      style: const TextStyle(
                          fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Text('Searched every name and every message.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, color: c.muted)),
                ]),
              )
            else
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 5),
                child: Column(children: [
                  for (final (i, t) in shown.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    _threadRow(c, t),
                  ],
                ]),
              ),
            const SizedBox(height: 14),

            SRCard(
              padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.info_outline, size: 17, color: c.faint),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'A new thread opens from a student, a class or the office — '
                    'not from a blank page. The office answers within school hours.',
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

  Widget _composer(SRColors c) {
    final group = _composing == 'group';
    return SRCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: _mode(c, 'person', 'Message someone', Icons.person_add_alt)),
          const SizedBox(width: 9),
          Expanded(child: _mode(c, 'group', 'New group', Icons.groups_outlined)),
        ]),
        const SizedBox(height: 13),
        if (group) ...[
          TextField(
            controller: _groupName,
            style: const TextStyle(fontSize: 13.5),
            decoration: InputDecoration(
              hintText: 'Group name — e.g. Class V A parents',
              hintStyle: TextStyle(fontSize: 13, color: c.faint),
              filled: true,
              fillColor: c.canvas,
              isDense: true,
              contentPadding: const EdgeInsets.symmetric(horizontal: 13, vertical: 12),
              border: _ob(c, c.hairline),
              enabledBorder: _ob(c, c.hairline),
              focusedBorder: _ob(c, c.brandSolid, width: 1.5),
            ),
          ),
          const SizedBox(height: 12),
          KLabel('Who is in it'),
          const SizedBox(height: 8),
        ] else
          KLabel('Who you may message'),
        if (!group) const SizedBox(height: 8),
        Column(children: [
          for (final (ini, name, role) in AppState.chatDirectory)
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () {
                if (group) {
                  setState(() => _picked.contains(name)
                      ? _picked.remove(name)
                      : _picked.add(name));
                } else {
                  _openThread(_app.startThread(ini, name, role));
                }
              },
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(children: [
                  Avatar(ini, size: 34, hueShift: name.hashCode % 3),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(name,
                              style: const TextStyle(
                                  fontSize: 13, fontWeight: FontWeight.w600)),
                          Text(role,
                              style: TextStyle(fontSize: 11, color: c.faint)),
                        ]),
                  ),
                  if (group)
                    Icon(
                      _picked.contains(name)
                          ? Icons.check_circle
                          : Icons.circle_outlined,
                      size: 19,
                      color: _picked.contains(name) ? c.brandSolid : c.hairline,
                    )
                  else
                    Icon(Icons.chevron_right, size: 17, color: c.faint),
                ]),
              ),
            ),
        ]),
        if (group) ...[
          const SizedBox(height: 10),
          Container(height: 1, color: c.hairline),
          const SizedBox(height: 11),
          KLabel('How it works'),
          const SizedBox(height: 6),
          // The web's three group switches (0295), asked at creation rather
          // than buried in a settings page nobody opens.
          _sw(c, 'Anyone can post', _anyoneCanPost,
              (v) => setState(() => _anyoneCanPost = v)),
          _sw(c, 'Anyone can add members', _anyoneCanAdd,
              (v) => setState(() => _anyoneCanAdd = v)),
          _sw(c, 'New members can read older messages', _historyForNew,
              (v) => setState(() => _historyForNew = v)),
          const SizedBox(height: 12),
          BrandButton('Create the group', icon: Icons.group_add_outlined, onTap: () {
            if (_groupName.text.trim().isEmpty) {
              ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('The group needs a name')));
              return;
            }
            if (_picked.isEmpty) {
              ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Pick at least one member')));
              return;
            }
            _openThread(_app.createGroup(_groupName.text, _picked.toList(),
                anyoneCanPost: _anyoneCanPost,
                anyoneCanAdd: _anyoneCanAdd,
                historyForNew: _historyForNew));
          }),
        ],
      ]),
    );
  }

  Widget _mode(SRColors c, String key, String label, IconData icon) {
    final on = _composing == key;
    return GestureDetector(
      onTap: () => setState(() => _composing = key),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.symmetric(vertical: 10),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          gradient: on ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
          color: on ? null : c.canvas,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: on ? Colors.transparent : c.hairline),
        ),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(icon, size: 15, color: on ? Colors.white : c.muted),
          const SizedBox(width: 7),
          Flexible(
            child: Text(label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: on ? Colors.white : c.ink)),
          ),
        ]),
      ),
    );
  }

  Widget _sw(SRColors c, String label, bool on, ValueChanged<bool> set) =>
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => set(!on),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(children: [
            Expanded(
              child: Text(label, style: const TextStyle(fontSize: 12.5)),
            ),
            AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              width: 40,
              height: 23,
              padding: const EdgeInsets.all(3),
              alignment: on ? Alignment.centerRight : Alignment.centerLeft,
              decoration: BoxDecoration(
                gradient: on ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
                color: on ? null : c.hairline,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Container(
                width: 17,
                height: 17,
                decoration:
                    const BoxDecoration(color: Colors.white, shape: BoxShape.circle),
              ),
            ),
          ]),
        ),
      );

  OutlineInputBorder _ob(SRColors c, Color color, {double width = 1}) =>
      OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: color, width: width),
      );

  Widget _threadRow(SRColors c, Thread t) {
    final unread = t.unread > 0;
    final last = t.last;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => _openThread(t),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(children: [
          Stack(clipBehavior: Clip.none, children: [
            Avatar(t.initials, size: 42, hueShift: t.hueShift),
            if (t.online)
              Positioned(
                right: -1,
                bottom: -1,
                child: Container(
                  width: 11,
                  height: 11,
                  decoration: BoxDecoration(
                    color: c.tone[Tone.success],
                    shape: BoxShape.circle,
                    border: Border.all(color: c.card, width: 2),
                  ),
                ),
              ),
          ]),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                  child: Text(t.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: unread ? FontWeight.w700 : FontWeight.w600,
                      )),
                ),
                const SizedBox(width: 8),
                Text(t.lastAt,
                    style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: unread ? FontWeight.w600 : FontWeight.w400,
                      color: unread ? c.brandInk : c.faint,
                    )),
              ]),
              // Who they are, kept — the row used to replace the role with the
              // last line, so a stranger's name stood alone.
              Text(t.sub, style: TextStyle(fontSize: 10.5, color: c.faint)),
              const SizedBox(height: 2),
              Row(children: [
                if (last != null && last.mine) ...[
                  Icon(
                    last.state == ChatState.read ? Icons.done_all : Icons.done,
                    size: 13,
                    color: last.state == ChatState.read
                        ? c.tone[Tone.info]
                        : c.faint,
                  ),
                  const SizedBox(width: 4),
                ],
                if (last?.attachment != null) ...[
                  Icon(Icons.attach_file, size: 12, color: c.faint),
                  const SizedBox(width: 3),
                ],
                Expanded(
                  child: Text(
                    last?.text.isNotEmpty == true
                        ? last!.text
                        : (last?.attachment ?? t.sub),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: unread ? FontWeight.w600 : FontWeight.w400,
                      color: unread ? c.ink : c.muted,
                    ),
                  ),
                ),
                if (unread) ...[
                  const SizedBox(width: 8),
                  Container(
                    constraints: const BoxConstraints(minWidth: 19),
                    height: 19,
                    alignment: Alignment.center,
                    padding: const EdgeInsets.symmetric(horizontal: 6),
                    decoration: BoxDecoration(
                      gradient: LinearGradient(colors: [c.brandSolid, c.brandSolid2]),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text('${t.unread}',
                        style: const TextStyle(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w700,
                            color: Colors.white)),
                  ),
                ],
              ]),
            ]),
          ),
          const SizedBox(width: 6),
          Icon(Icons.chevron_right, size: 18, color: c.faint),
        ]),
      ),
    );
  }
}

/// The showroom's thread view. See `ShowroomChatHub`.
class ShowroomChatThread extends StatefulWidget {
  const ShowroomChatThread({super.key, required this.thread});
  final Thread thread;
  @override
  State<ShowroomChatThread> createState() => _ShowroomChatThreadState();
}

class _ShowroomChatThreadState extends State<ShowroomChatThread> {
  final input = TextEditingController();
  String? _pending;

  /// Lines a parent sends often enough to be worth one tap. Offered only
  /// when the ball is in their court.
  static const _quick = ['Thank you!', 'Noted, we will', 'Could you call me?'];

  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  /// "Today", "Yesterday", or how long ago — drawn once per run of messages
  /// from the same day instead of one "TODAY" over the whole thread.
  String _dayLabel(int daysAgo) => switch (daysAgo) {
        0 => 'Today',
        1 => 'Yesterday',
        < 7 => '$daysAgo days ago',
        _ => '${(daysAgo / 7).floor()} week${daysAgo < 14 ? '' : 's'} ago',
      };

  Future<void> _attach() async {
    try {
      final files = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png'],
      );
      if (files.isNotEmpty) setState(() => _pending = files.single.name);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Could not open the file picker.')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final t = widget.thread;
    final theirTurn = t.last != null && !t.last!.mine;

    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) => SRScaffold(
        header: Padding(
          padding: const EdgeInsets.fromLTRB(20, 10, 20, 10),
          child: Row(children: [
            GestureDetector(
              onTap: () => Navigator.of(context).maybePop(),
              child: Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                    color: c.card,
                    borderRadius: BorderRadius.circular(11),
                    border: Border.all(color: c.hairline)),
                child: Icon(Icons.chevron_left, size: 20, color: c.muted),
              ),
            ),
            const SizedBox(width: 12),
            Avatar(t.initials, size: 40, hueShift: t.hueShift),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(t.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
                Row(children: [
                  Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                          color: t.online ? c.tone[Tone.success] : c.faint,
                          shape: BoxShape.circle)),
                  const SizedBox(width: 5),
                  Flexible(
                    child: Text(t.online ? t.sub : '${t.sub} · offline',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12.5, color: c.muted)),
                  ),
                ]),
              ]),
            ),
            GestureDetector(
              onTap: () => ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(content: Text('Calling ${t.shortName}…'))),
              child: Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: c.card,
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(color: c.brandSolid),
                ),
                child: Icon(Icons.call_outlined, size: 16, color: c.brandInk),
              ),
            ),
          ]),
        ),
        bottom: Row(children: [
            GestureDetector(
              onTap: _attach,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                child: Icon(Icons.add_circle_outline, size: 22, color: c.muted),
              ),
            ),
            if (_pending != null) ...[
              Flexible(
                child: GestureDetector(
                  onTap: () => setState(() => _pending = null),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
                    decoration: BoxDecoration(
                      color: c.toneBg[Tone.brand],
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      Icon(Icons.attach_file, size: 13, color: c.tone[Tone.brand]),
                      const SizedBox(width: 4),
                      Flexible(
                        child: Text(_pending!,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                                color: c.tone[Tone.brand])),
                      ),
                      const SizedBox(width: 4),
                      Icon(Icons.close, size: 13, color: c.tone[Tone.brand]),
                    ]),
                  ),
                ),
              ),
              const SizedBox(width: 6),
            ],
            Expanded(
              child: TextField(
                controller: input,
                // `name.split(' ').first` greeted the class teacher as "Mrs."
                decoration: InputDecoration(
                  hintText: 'Message ${t.shortName}…',
                  hintStyle: TextStyle(fontSize: 14, color: c.faint),
                  border: InputBorder.none,
                ),
                onSubmitted: _send,
              ),
            ),
            GestureDetector(
              onTap: () => _send(input.text),
              child: Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(15),
                  gradient: LinearGradient(colors: [c.brandSolid, c.brandSolid2]),
                ),
                child: const Icon(Icons.send, size: 18, color: Colors.white),
              ),
            ),
            const SizedBox(width: 8),
        ]),
        children: [
          for (final (i, m) in t.msgs.indexed) ...[
            if (i == 0 || t.msgs[i - 1].daysAgo != m.daysAgo) ...[
              if (i > 0) const SizedBox(height: 6),
              Center(child: KLabel(_dayLabel(m.daysAgo))),
              const SizedBox(height: 8),
            ],
            _Bubble(m),
          ],
          // Lines worth one tap, offered only when the ball is in the
          // family's court. They live in the conversation, not in the
          // composer bar — that bar is a fixed 76px and a second row in it
          // overflows.
          if (theirTurn) ...[
            const SizedBox(height: 4),
            Align(
              alignment: Alignment.centerLeft,
              child: Wrap(spacing: 7, runSpacing: 7, children: [
                for (final q in _quick)
                  GestureDetector(
                    onTap: () => _send(q),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 8),
                      decoration: BoxDecoration(
                        color: c.card,
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: c.brandSolid.withValues(alpha: 0.45)),
                      ),
                      child: Text(q,
                          style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: c.brandInk)),
                    ),
                  ),
              ]),
            ),
          ],
        ],
      ),
    );
  }

  void _send(String text) {
    if (text.trim().isEmpty && _pending == null) return;
    _app.sendChat(widget.thread, text, attachment: _pending);
    input.clear();
    setState(() => _pending = null);
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble(this.m);
  final ChatMsg m;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final ink = m.mine ? Colors.white : c.ink;
    final faint = m.mine ? Colors.white.withValues(alpha: 0.7) : c.faint;

    return Align(
      alignment: m.mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.fromLTRB(14, 9, 14, 7),
        constraints: const BoxConstraints(maxWidth: 290),
        decoration: BoxDecoration(
          color: m.mine ? null : c.card,
          gradient: m.mine ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
          border: m.mine ? null : Border.all(color: c.hairline),
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(18),
            topRight: const Radius.circular(18),
            bottomLeft: Radius.circular(m.mine ? 18 : 6),
            bottomRight: Radius.circular(m.mine ? 6 : 18),
          ),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (m.attachment != null) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
              decoration: BoxDecoration(
                color: m.mine
                    ? Colors.white.withValues(alpha: 0.16)
                    : c.toneBg[Tone.neutral],
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(Icons.description_outlined, size: 17, color: ink),
                const SizedBox(width: 9),
                Flexible(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(m.attachment!,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: ink)),
                        if (m.attachmentNote.isNotEmpty)
                          Text(m.attachmentNote,
                              style: TextStyle(fontSize: 10.5, color: faint)),
                      ]),
                ),
              ]),
            ),
            if (m.text.isNotEmpty) const SizedBox(height: 8),
          ],
          if (m.text.isNotEmpty)
            Text(m.text, style: TextStyle(fontSize: 13.5, height: 1.4, color: ink)),
          const SizedBox(height: 3),
          Row(mainAxisSize: MainAxisSize.min, children: [
            Text(m.time, style: TextStyle(fontSize: 10, color: faint)),
            if (m.mine) ...[
              const SizedBox(width: 5),
              Icon(
                m.state == ChatState.sending
                    ? Icons.schedule
                    : m.state == ChatState.read
                        ? Icons.done_all
                        : Icons.done,
                size: 13,
                color: faint,
              ),
            ],
          ]),
        ]),
      ),
    );
  }
}

// ═════════════════════════ Transport ═════════════════════════

/// A bus runs twice a day and the two runs are different services — different
/// times, different crew, a different direction. The screen used to show only
/// the afternoon and call it "ON ROUTE" at nine in the morning, so a parent
/// checking before school was told the bus had left at 3:45 pm.
enum TripKind { morning, afternoon }

enum StopState { done, next, later }

class BusStop {
  const BusStop(this.name, this.time, this.minutes, {this.isSchool = false});
  final String name, time;

  /// Minutes past midnight, so a stop can be compared with the clock instead
  /// of carrying a hand-written "Departed" / "Done" label that is wrong for
  /// most of the day.
  final int minutes;
  final bool isSchool;
}

class BusTrip {
  const BusTrip({
    required this.kind,
    required this.stops,
    required this.driver,
    required this.driverInitials,
    required this.driverNote,
    required this.attender,
    required this.attenderNote,
  });

  final TripKind kind;
  final List<BusStop> stops;
  final String driver, driverInitials, driverNote, attender, attenderNote;

  String get label => kind == TripKind.morning ? 'Morning pick-up' : 'Afternoon drop';
}

/// The demo's clock: Friday 23 October, quarter past nine — after the morning
/// run, well before the afternoon one. Attendance was marked at 8:55 and the
/// day's messages landed at 9:02, so the whole app agrees on this hour.
const _demoNow = 9 * 60 + 15;

const _trips = <BusTrip>[
  BusTrip(
    kind: TripKind.morning,
    driver: 'K. Murugan',
    driverInitials: 'KM',
    driverNote: 'Driver · 11 years on Route 7',
    attender: 'S. Devi',
    attenderNote: 'Bus attender',
    stops: [
      BusStop('Palladam Bus Stand', '7:05', 7 * 60 + 5),
      BusStop('Anna Nagar Gate', '7:22', 7 * 60 + 22),
      BusStop('Kamaraj Road', '7:36', 7 * 60 + 36),
      BusStop('Greenwood High', '7:55', 7 * 60 + 55, isSchool: true),
    ],
  ),
  BusTrip(
    kind: TripKind.afternoon,
    driver: 'K. Murugan',
    driverInitials: 'KM',
    driverNote: 'Driver · 11 years on Route 7',
    attender: 'R. Lakshmi',
    attenderNote: 'Bus attender · afternoon run',
    stops: [
      BusStop('Greenwood High', '3:45', 15 * 60 + 45, isSchool: true),
      BusStop('Kamaraj Road', '3:58', 15 * 60 + 58),
      BusStop('Anna Nagar Gate', '4:10', 16 * 60 + 10),
      BusStop('Palladam Bus Stand', '4:22', 16 * 60 + 22),
    ],
  ),
];

/// What the seat costs, and the rule that governs changing it.
const _fareAmount = '₹2,400';
const _fareTerm = 'Term 2';
const _fareDue = 'due 15 November';

class TransportScreen extends StatefulWidget {
  const TransportScreen({super.key});
  @override
  State<TransportScreen> createState() => _TransportScreenState();
}

class _TransportScreenState extends State<TransportScreen> {
  /// Opens on the run that has not happened yet — the one a parent is
  /// checking for.
  TripKind _kind = _trips.first.stops.last.minutes > _demoNow
      ? TripKind.morning
      : TripKind.afternoon;

  /// Which inline action is expanded, if any.
  String? _open;

  /// Trips the family has told the school the child will miss.
  final Set<String> _skipped = {};

  BusTrip get _trip => _trips.firstWhere((t) => t.kind == _kind);

  StopState _stateOf(BusStop s) {
    if (s.minutes < _demoNow) return StopState.done;
    // "Next stop" only means something while the bus is moving. A run that
    // has not left yet has no next stop, it has a timetable.
    if (!_tripRunning) return StopState.later;
    final firstAhead = _trip.stops.firstWhere((x) => x.minutes >= _demoNow,
        orElse: () => _trip.stops.last);
    return s.name == firstAhead.name ? StopState.next : StopState.later;
  }

  bool get _tripDone => _trip.stops.last.minutes < _demoNow;
  bool get _tripRunning =>
      !_tripDone && _trip.stops.first.minutes <= _demoNow;

  void _toast(String s) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s)));

  /* ── the live ride ──────────────────────────────────────────────────── */
  //
  // The timetable below this is a fixture, and it has to stay one: a family
  // can read NOTHING about routes. `transport_routes`, `transport_stops`,
  // `transport_trips` and `transport_vehicles` all come back EMPTY under a
  // guardian's own RLS — verified against DEMO — so the stop-by-stop
  // timeline, the "next stop" arithmetic and the live running state cannot be
  // built for a real login without a definer that does not exist.
  //
  // `my_child_transport` answers the one thing the family is entitled to and
  // the one thing the WEB portal shows: their own ride. Route, vehicle, their
  // stop and its landmark, the two times, which services they are on, and
  // since when. That is drawn here, and the fixture timeline is kept for the
  // showroom rather than shown to a family as if it were their bus.

  Loaded<List<TransportRide>> _rides = const Loaded();
  bool _ridesLoading = true;
  String? _ridesFor;

  /// Today's runs with the crew's numbers and the bus register's mark
  /// (0663). Empty when the definer is missing or failed — the ride card
  /// below still stands on its own.
  List<TransportToday> _today = const [];

  @override
  void initState() {
    super.initState();
    if (!_app.isShowroom) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadRides());
    } else {
      _ridesLoading = false;
    }
  }

  Future<void> _loadRides() async {
    final id = _app.child.id;
    if (id == null) {
      setState(() => _ridesLoading = false);
      return;
    }
    setState(() {
      _ridesLoading = true;
      _ridesFor = id;
    });
    // Today's trip card (crew phone numbers, boarded or not) is not on the
    // web's transport page, so it is neither read nor drawn unless the
    // app-only extras are on. See `web_parity.dart`.
    final results = await Future.wait([
      Portal.transport(id),
      if (appOnlyExtras) Portal.transportToday(id),
    ]);
    if (!mounted) return;
    setState(() {
      _rides = results[0] as Loaded<List<TransportRide>>;
      _today = appOnlyExtras
          ? (results[1] as Loaded<List<TransportToday>>).value ??
              const <TransportToday>[]
          : const <TransportToday>[];
      _ridesLoading = false;
    });
  }

  static const _directionLabel = {
    'pickup': 'Morning pick-up only',
    'drop': 'Afternoon drop only',
    'both': 'Pick-up and drop',
  };

  Widget _liveBuild(BuildContext context) {
    final c = context.sr;
    final kid = _app.child;
    final id = kid.id;
    if (id != null && id != _ridesFor) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadRides());
    }
    final rides = _rides.value ?? const <TransportRide>[];

    return SRScaffold(
      header: PageHead(
        title: 'Transport',
        sub: rides.isEmpty ? kid.name : '${kid.name} · ${rides.first.route}',
        glyph: 'transport',
      ),
      dock: parentDock,
      children: [
        if (_ridesLoading)
          const Center(
              child: Padding(
                  padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (_rides.error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('The bus details could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(_rides.error!,
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              const SizedBox(height: 12),
              BrandButton('Try again',
                  ghost: true, icon: Icons.refresh, onTap: _loadRides),
            ]),
          )
        else if (rides.isEmpty)
          _walkerCard(c, kid)
        else ...[
          for (final t in _today) ...[
            _todayCard(c, kid, t),
            const SizedBox(height: 12),
          ],
          for (final r in rides) ...[
            _rideCard(c, r),
            const SizedBox(height: 12),
          ],
        ],
        if (!_ridesLoading && rides.isNotEmpty)
          Center(
            child: Text(
              'Times are the school’s own timetable for your stop.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: c.faint),
            ),
          ),
      ],
    );
  }

  Widget _rideCard(SRColors c, TransportRide r) => SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const NavChip(glyph: 'transport', size: 44, radius: 14),
            const SizedBox(width: 13),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(r.route,
                    style: const TextStyle(
                        fontSize: 15.5, fontWeight: FontWeight.w700)),
                Text(
                    r.vehicle.isEmpty
                        ? 'No vehicle recorded against this route'
                        : r.vehicle,
                    style: TextStyle(fontSize: 12.5, color: c.muted)),
              ]),
            ),
            Pill(_directionLabel[r.direction] ?? r.direction, tone: Tone.brand),
          ]),
          const SizedBox(height: 14),
          _fact(c, 'Stop', r.stop),
          if (r.landmark.isNotEmpty) _fact(c, 'Landmark', r.landmark),
          _fact(c, 'Pick-up', r.pickup ?? '—'),
          _fact(c, 'Drop', r.drop ?? '—'),
          _fact(
              c,
              'On this stop',
              r.endsOn == null
                  ? 'since ${dayMon(r.startsOn)}'
                  : '${dayMon(r.startsOn)} – ${dayMon(r.endsOn)}'),
          const SizedBox(height: 10),
          Container(height: 1, color: c.hairline),
          const SizedBox(height: 10),
          Row(children: [
            Icon(Icons.info_outline, size: 14, color: c.faint),
            const SizedBox(width: 7),
            Expanded(
              child: Text(
                  'To change a stop or tell the school your child will not '
                  'travel, call the transport desk.',
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            ),
          ]),
        ]),
      );

  static String _hm(DateTime? t) {
    if (t == null) return '';
    final h12 = t.hour % 12 == 0 ? 12 : t.hour % 12;
    return '$h12:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'am' : 'pm'}';
  }

  /// One of today's runs: is the bus moving, was the child marked, and who
  /// to ring about it.
  Widget _todayCard(SRColors c, Child kid, TransportToday t) {
    final (trip, tripTone, tripIcon) = switch (t.tripStatus) {
      'started' => ('On the way · ${_hm(t.startedAt)}', Tone.info, Icons.directions_bus),
      'completed' => ('Completed · ${_hm(t.completedAt)}', Tone.success, Icons.check_circle),
      _ => ('Bus not started', Tone.neutral, Icons.schedule),
    };
    final (mark, markTone, markIcon) = switch (t.mark) {
      'present' => (
          t.isPickup
              ? 'Boarded at ${_hm(t.markedAt)}'
              : 'On the bus home · ${_hm(t.markedAt)}',
          Tone.success,
          Icons.how_to_reg
        ),
      'absent' => ('Marked absent on the bus', Tone.destructive, Icons.person_off_outlined),
      _ => ('Not marked yet', Tone.neutral, Icons.hourglass_empty),
    };
    // 0664 — a different bus or crew today, said plainly before the numbers.
    final swapLines = [
      if (t.vehicleChanged)
        'Today’s bus is different: ${t.vehicle.isEmpty ? '—' : t.vehicle}'
            '${t.usualVehicle.isEmpty ? '' : ' (usual ${t.usualVehicle})'}',
      if (t.driverChanged)
        'Different driver today: ${t.driverName.isEmpty ? '—' : t.driverName}'
            '${t.usualDriverName.isEmpty ? '' : ' (usual ${t.usualDriverName})'}',
      if (t.attendantChanged)
        'Different attendant today: ${t.attendantName.isEmpty ? '—' : t.attendantName}',
    ];
    final accentTone = t.mark == 'absent'
        ? Tone.destructive
        : t.isSwapped
            ? Tone.warning
            : tripTone;
    Widget pill(String label, Tone tone, IconData icon) => Container(
          padding: const EdgeInsets.fromLTRB(8, 4, 10, 4),
          decoration: BoxDecoration(
              color: c.toneBg[tone], borderRadius: BorderRadius.circular(999)),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 13, color: c.tone[tone]),
            const SizedBox(width: 4),
            Text(label,
                style: TextStyle(
                    fontSize: 11.5, fontWeight: FontWeight.w700, color: c.tone[tone])),
          ]),
        );
    return SRCard(
      accent: c.tone[accentTone],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: c.toneBg[t.isPickup ? Tone.success : Tone.warning],
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(t.isPickup ? Icons.wb_sunny_outlined : Icons.nights_stay_outlined,
                size: 20, color: c.tone[t.isPickup ? Tone.success : Tone.warning]),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(t.isPickup ? 'Today’s pick-up' : 'Today’s drop',
                  style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800)),
              Text([t.route, if (t.vehicle.isNotEmpty) t.vehicle].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: c.muted)),
            ]),
          ),
        ]),
        const SizedBox(height: 10),
        Wrap(spacing: 6, runSpacing: 6, children: [
          pill(trip, tripTone, tripIcon),
          pill('${kid.first}: $mark', markTone, markIcon),
        ]),
        if (t.isSwapped) ...[
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: c.toneBg[Tone.warning],
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: c.tone[Tone.warning]!.withValues(alpha: 0.35)),
            ),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(Icons.swap_horiz, size: 20, color: c.tone[Tone.warning]),
              const SizedBox(width: 8),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  for (final l in swapLines)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 2),
                      child: Text(l,
                          style: TextStyle(
                              fontSize: 13, fontWeight: FontWeight.w700, color: c.ink)),
                    ),
                  if (t.changeReason.isNotEmpty)
                    Text('Reason: ${t.changeReason}',
                        style: TextStyle(
                            fontSize: 12, fontStyle: FontStyle.italic, color: c.muted)),
                ]),
              ),
            ]),
          ),
        ],
        const SizedBox(height: 12),
        _fact(c, 'Stop', t.landmark.isEmpty ? t.stop : '${t.stop} · ${t.landmark}'),
        _fact(c, t.isPickup ? 'Pick-up at' : 'Drop at', t.stopTime ?? '—'),
        Container(height: 1, color: c.hairline),
        const SizedBox(height: 6),
        _contact(c, t.driverChanged ? 'Driver (today)' : 'Driver', t.driverName, t.driverPhone),
        _contact(c, t.attendantChanged ? 'Attendant (today)' : 'Attendant', t.attendantName,
            t.attendantPhone),
        _contact(c, 'Transport manager', t.managerName, t.managerPhone),
      ]),
    );
  }

  Widget _contact(SRColors c, String role, String name, String phone) {
    if (name.isEmpty && phone.isEmpty) return const SizedBox.shrink();
    final digits = phone.replaceAll(RegExp(r'[^0-9+]'), '');
    return Row(children: [
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(role, style: TextStyle(fontSize: 11.5, color: c.faint)),
          Text(
              [if (name.isNotEmpty) name, if (phone.isNotEmpty) phone].join(' · '),
              style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
        ]),
      ),
      if (digits.isNotEmpty)
        IconButton(
          tooltip: 'Call $role',
          icon: Icon(Icons.call, color: c.tone[Tone.success]),
          onPressed: () async {
            final ok = await launchUrl(Uri(scheme: 'tel', path: digits));
            if (!ok) _toast('Could not dial $phone');
          },
        ),
    ]);
  }

  Widget _fact(SRColors c, String label, String value) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(
            width: 102,
            child: Text(label,
                style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.4,
                    color: c.faint)),
          ),
          Expanded(
            child: Text(value,
                style: const TextStyle(
                    fontSize: 13.5, fontWeight: FontWeight.w600)),
          ),
        ]),
      );

  Widget _walkerCard(SRColors c, Child kid) => SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const NavChip(
                icon: Icons.directions_walk, tone: Tone.neutral, size: 44, radius: 14),
            const SizedBox(width: 13),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('No school bus',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                Text('${kid.first} is not on a route this year',
                    style: TextStyle(fontSize: 12.5, color: c.muted)),
              ]),
            ),
          ]),
          const SizedBox(height: 12),
          Text(
              'If you would like a seat on a bus, the transport desk at the '
              'school can tell you which routes pass near you and what it costs.',
              style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    if (!_app.isShowroom) {
      return ListenableBuilder(
        listenable: _app,
        builder: (context, _) => _liveBuild(context),
      );
    }
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final d = _app.d;
        final kid = _app.child;
        if (!d.hasBus) return _walker(c, kid);

        final mine = _trip.stops.firstWhere((s) => s.name == d.stop,
            orElse: () => _trip.stops.first);
        final ahead = _trip.stops
            .where((s) => s.minutes >= _demoNow && s.minutes < mine.minutes)
            .length;
        final skipped = _skipped.contains(_trip.label);

        return SRScaffold(
          header: PageHead(
            title: 'Transport',
            sub: '${kid.name} · ${d.route}',
            glyph: 'transport',
          ),
          dock: parentDock,
          children: [
            // ── which run ──
            Row(children: [
              for (final t in _trips) ...[
                Expanded(child: _tripTab(c, t)),
                if (t.kind != _trips.last.kind) const SizedBox(width: 9),
              ],
            ]),
            const SizedBox(height: 12),

            _hero(c, kid.first, d, mine, ahead, skipped),
            const SizedBox(height: 14),

            // ── the three facts of the day ──
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
              child: Row(children: [
                _figure(c, 'BOARDS', _trips.first.stops
                    .firstWhere((s) => s.name == d.stop,
                        orElse: () => _trips.first.stops.first)
                    .time, Tone.brand),
                _vr(c),
                _figure(c, 'DROPS', _trips.last.stops
                    .firstWhere((s) => s.name == d.stop,
                        orElse: () => _trips.last.stops.last)
                    .time, Tone.info),
                _vr(c),
                _figure(c, 'RIDE', _rideLabel(d.stop), Tone.success),
              ]),
            ),
            const SizedBox(height: 14),

            // ── the run, stop by stop ──
            SRCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Text(_trip.label,
                      style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const Spacer(),
                  Text('Bus ${d.busNo}',
                      style: TextStyle(fontSize: 11.5, color: c.faint)),
                ]),
                const SizedBox(height: 10),
                for (final (i, s) in _trip.stops.indexed)
                  _StopRow(
                    stop: s,
                    state: _stateOf(s),
                    mine: s.name == d.stop,
                    kid: kid.first,
                    boarding: _kind == TripKind.morning,
                    last: i == _trip.stops.length - 1,
                  ),
              ]),
            ),
            const SizedBox(height: 14),

            // ── who is on the bus ──
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
              child: Column(children: [
                _crew(c, _trip.driverInitials, _trip.driver, _trip.driverNote, 2),
                Container(height: 1, color: c.hairline),
                _crew(c, _initials(_trip.attender), _trip.attender,
                    _trip.attenderNote, 0),
              ]),
            ),
            const SizedBox(height: 14),

            // ── what the seat costs ──
            SRCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  const NavChip(glyph: 'fees', size: 38, radius: 12),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('$_fareAmount · $_fareTerm',
                          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                      Text('Bus fare for ${d.stop}, $_fareDue',
                          style: TextStyle(fontSize: 11.5, color: c.muted)),
                    ]),
                  ),
                  GestureDetector(
                    onTap: () => Navigator.of(context).pushNamed('/fees'),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                      decoration: BoxDecoration(
                        color: c.toneBg[Tone.brand],
                        borderRadius: BorderRadius.circular(11),
                      ),
                      child: Text('Fees',
                          style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: c.tone[Tone.brand])),
                    ),
                  ),
                ]),
                const SizedBox(height: 11),
                Container(height: 1, color: c.hairline),
                const SizedBox(height: 11),
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Icon(Icons.lock_outline, size: 15, color: c.faint),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'A term you have already paid never re-prices. A stop '
                      'change takes effect from the next unpaid instalment.',
                      style: TextStyle(fontSize: 11.5, height: 1.5, color: c.muted),
                    ),
                  ),
                ]),
              ]),
            ),
            const SizedBox(height: 14),

            // ── what a parent can actually do from here ──
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              child: Column(children: [
                _action(
                  c,
                  'skip',
                  Icons.event_busy_outlined,
                  "${kid.first} won't ride",
                  'Tell the attender before the run',
                  Column(children: [
                    for (final t in _trips)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 7),
                        child: _choice(c, t.label, _skipped.contains(t.label), () {
                          setState(() {
                            if (!_skipped.add(t.label)) _skipped.remove(t.label);
                          });
                          _toast(_skipped.contains(t.label)
                              ? '${t.attender} has been told — ${t.label.toLowerCase()}'
                              : 'Back on the bus for the ${t.label.toLowerCase()}');
                        }),
                      ),
                  ]),
                ),
                Container(height: 1, color: c.hairline),
                _action(
                  c,
                  'stop',
                  Icons.edit_location_alt_outlined,
                  'Ask for a different stop',
                  'Currently ${d.stop}',
                  Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(
                      'The transport desk reprices from the next unpaid '
                      'instalment — $_fareTerm stays as it is if it is already paid.',
                      style: TextStyle(fontSize: 12, height: 1.5, color: c.muted),
                    ),
                    const SizedBox(height: 11),
                    BrandButton('Send the request',
                        ghost: true,
                        icon: Icons.send,
                        onTap: () {
                          setState(() => _open = null);
                          _toast('Sent to the transport desk');
                        }),
                  ]),
                ),
                Container(height: 1, color: c.hairline),
                _plainRow(c, Icons.chat_bubble_outline, 'Ask the bus attender',
                    () => Navigator.of(context).pushNamed('/chat')),
              ]),
            ),
          ],
        );
      },
    );
  }

  // ── pieces ──

  String _initials(String name) => name
      .split(RegExp(r'[\s.]+'))
      .where((p) => p.isNotEmpty)
      .take(2)
      .map((p) => p[0].toUpperCase())
      .join();

  Widget _vr(SRColors c) => Container(width: 1, height: 36, color: c.hairline);

  /// How long the child is actually on the bus for the selected run.
  String _rideLabel(String myStop) {
    final mine = _trip.stops
        .firstWhere((s) => s.name == myStop, orElse: () => _trip.stops.first);
    final school = _trip.stops.firstWhere((s) => s.isSchool,
        orElse: () => _trip.stops.last);
    final minutes = (school.minutes - mine.minutes).abs();
    return '$minutes min';
  }

  Widget _figure(SRColors c, String label, String value, Tone tone) => Expanded(
        child: Column(children: [
          Text(label,
              style: TextStyle(
                fontSize: 9.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.7,
                color: c.faint,
              )),
          const SizedBox(height: 3),
          Text(value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 19,
                fontWeight: FontWeight.w700,
                height: 1.15,
                color: c.tone[tone],
              )),
        ]),
      );

  Widget _tripTab(SRColors c, BusTrip t) {
    final on = _kind == t.kind;
    final done = t.stops.last.minutes < _demoNow;
    return GestureDetector(
      onTap: () => setState(() {
        _kind = t.kind;
        _open = null;
      }),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 10),
        decoration: BoxDecoration(
          gradient: on ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
          color: on ? null : c.card,
          borderRadius: BorderRadius.circular(15),
          border: Border.all(color: on ? Colors.transparent : c.hairline),
        ),
        child: Column(children: [
          Text(t.label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: on ? Colors.white : c.ink,
              )),
          const SizedBox(height: 1),
          Text(done ? 'Done' : 'Later today',
              style: TextStyle(
                fontSize: 10.5,
                color: on ? Colors.white.withValues(alpha: 0.8) : c.faint,
              )),
        ]),
      ),
    );
  }

  /// The headline, said truthfully for the run that is selected.
  Widget _hero(SRColors c, String first, ChildData d, BusStop mine, int ahead,
      bool skipped) {
    final (kicker, title, sub) = switch ((_tripDone, _tripRunning)) {
      (true, _) => (
          '${_trip.label.toUpperCase()} · COMPLETED',
          _kind == TripKind.morning
              ? 'Reached school ${_trip.stops.last.time} am'
              : 'Dropped ${mine.time} pm',
          _kind == TripKind.morning
              ? '$first boarded at ${mine.name}, ${mine.time} am'
              : '$first got off at ${mine.name}',
        ),
      (false, true) => (
          '${_trip.label.toUpperCase()} · ON ROUTE',
          _kind == TripKind.morning
              ? 'Pick-up ${mine.time} am'
              : 'Drop ${mine.time} pm',
          ahead == 0
              ? 'Bus ${d.busNo} · at the stop now'
              : 'Bus ${d.busNo} · $ahead stop${ahead == 1 ? '' : 's'} away',
        ),
      _ => (
          '${_trip.label.toUpperCase()} · LATER TODAY',
          _kind == TripKind.morning
              ? 'Pick-up ${mine.time} am'
              : 'Drop ${mine.time} pm',
          'Bus ${d.busNo} · leaves ${_trip.stops.first.name} '
              '${_trip.stops.first.time}',
        ),
    };

    return Hero1(
      padding: const EdgeInsets.all(16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(kicker,
                  style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      letterSpacing: 0.8,
                      color: Colors.white.withValues(alpha: 0.75))),
              const SizedBox(height: 2),
              Text(title,
                  style: const TextStyle(
                      fontSize: 23, fontWeight: FontWeight.w700, color: Colors.white)),
              const SizedBox(height: 3),
              Text(sub,
                  style: TextStyle(
                      fontSize: 12.5, color: Colors.white.withValues(alpha: 0.85))),
            ]),
          ),
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.16),
                borderRadius: BorderRadius.circular(17)),
            child: Icon(navGlyphIcon('transport'), size: 27, color: Colors.white),
          ),
        ]),
        if (skipped) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.18),
              borderRadius: BorderRadius.circular(999),
            ),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              const Icon(Icons.event_busy_outlined, size: 13, color: Colors.white),
              const SizedBox(width: 6),
              Text('Not riding this run — the attender has been told',
                  style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w600,
                      color: Colors.white.withValues(alpha: 0.95))),
            ]),
          ),
        ],
      ]),
    );
  }

  Widget _crew(SRColors c, String initials, String name, String note, int hue) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 9),
        child: Row(children: [
          Avatar(initials, size: 40, hueShift: hue),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
              Text(note, style: TextStyle(fontSize: 11.5, color: c.muted)),
            ]),
          ),
          GestureDetector(
            onTap: () => _toast('Calling $name…'),
            child: Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(11),
                border: Border.all(color: c.brandSolid),
              ),
              child: Icon(Icons.call_outlined, size: 16, color: c.brandInk),
            ),
          ),
        ]),
      );

  Widget _action(SRColors c, String key, IconData icon, String label,
      String sub, Widget body) {
    final open = _open == key;
    return Column(children: [
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => setState(() => _open = open ? null : key),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
          child: Row(children: [
            Icon(icon, size: 18, color: c.muted),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(label,
                    style: const TextStyle(
                        fontSize: 13.5, fontWeight: FontWeight.w500)),
                Text(sub, style: TextStyle(fontSize: 11, color: c.faint)),
              ]),
            ),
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
          child: body,
        ),
    ]);
  }

  Widget _choice(SRColors c, String label, bool on, VoidCallback onTap) =>
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: on ? c.toneBg[Tone.warning] : c.canvas,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: on ? Colors.transparent : c.hairline),
          ),
          child: Row(children: [
            Icon(on ? Icons.check_circle : Icons.circle_outlined,
                size: 16, color: on ? c.tone[Tone.warning] : c.faint),
            const SizedBox(width: 9),
            Expanded(
              child: Text(label,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: on ? FontWeight.w600 : FontWeight.w500,
                    color: on ? c.tone[Tone.warning] : c.ink,
                  )),
            ),
          ]),
        ),
      );

  Widget _plainRow(SRColors c, IconData icon, String label, VoidCallback onTap) =>
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 13),
          child: Row(children: [
            Icon(icon, size: 18, color: c.muted),
            const SizedBox(width: 12),
            Expanded(
              child: Text(label,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
            ),
            Icon(Icons.chevron_right, size: 17, color: c.faint),
          ]),
        ),
      );

  /// A child with no seat. The fare rule is the useful half of this screen
  /// for them, so it stays.
  Widget _walker(SRColors c, Child kid) => SRScaffold(
        header: PageHead(
          title: 'Transport',
          sub: '${kid.name} · ${kid.klass}',
          glyph: 'transport',
        ),
        dock: parentDock,
        children: [
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                const NavChip(glyph: 'transport', size: 44, radius: 14),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${kid.first} walks to school',
                        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                    Text('No bus seat opted this year',
                        style: TextStyle(fontSize: 12.5, color: c.muted)),
                  ]),
                ),
                const Pill('Walker', tone: Tone.neutral),
              ]),
              const SizedBox(height: 12),
              Text(
                'Opting in mid-year is allowed: the fare joins from the next '
                'unpaid instalment — a term already paid never re-prices.',
                style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted),
              ),
              const SizedBox(height: 12),
              BrandButton('Request a bus seat',
                  ghost: true,
                  onTap: () => _toast('Request sent to the transport desk')),
            ]),
          ),
        ],
      );
}

/// One stop on the run. Its state is read off the clock, not written down.
class _StopRow extends StatelessWidget {
  const _StopRow({
    required this.stop,
    required this.state,
    required this.mine,
    required this.kid,
    required this.boarding,
    required this.last,
  });

  final BusStop stop;
  final StopState state;
  final bool mine, boarding, last;
  final String kid;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final done = state == StopState.done;
    final next = state == StopState.next;
    final live = mine || next;
    final dot = mine ? c.brandSolid : (done ? c.tone[Tone.success]! : c.faint);

    final sub = switch ((mine, boarding, state)) {
      (true, true, StopState.done) => '$kid boarded here',
      (true, true, _) => '$kid gets on here',
      (true, false, StopState.done) => '$kid got off here',
      (true, false, _) => '$kid gets off here',
      (false, _, StopState.done) => stop.isSchool ? 'Departed' : 'Passed',
      (false, _, StopState.next) => 'Next stop',
      _ => stop.isSchool ? 'Starts here' : 'Scheduled',
    };

    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Column(children: [
          Container(
            width: 11,
            height: 11,
            margin: const EdgeInsets.only(top: 10),
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: mine || done ? dot : c.card,
              border: Border.all(color: dot, width: 2.5),
              boxShadow: live
                  ? [BoxShadow(color: dot.withValues(alpha: 0.2), spreadRadius: 4)]
                  : null,
            ),
          ),
          if (!last)
            Expanded(
              child: Container(
                  width: 2, color: done ? c.tone[Tone.success] : c.hairline),
            ),
        ]),
        const SizedBox(width: 12),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(
                  child: Text(stop.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: mine ? FontWeight.w700 : FontWeight.w600,
                        color: done && !mine ? c.muted : c.ink,
                      )),
                ),
                if (mine) ...[
                  const SizedBox(width: 7),
                  const Pill('Your stop', tone: Tone.brand),
                ],
              ]),
              Text(sub,
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: mine ? FontWeight.w600 : FontWeight.w400,
                    color: mine ? c.brandInk : c.muted,
                  )),
            ]),
          ),
        ),
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text(stop.time,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: done ? c.faint : c.brandInk,
              )),
        ),
      ]),
    );
  }
}

// ═════════════════════════ Notices ═════════════════════════

/// One board entry.
///
/// This was a seven-field tuple read as `n.$7`, which is why the screen could
/// not grow a read state, an attachment or a reply: every new option meant
/// another positional field nobody could name at the call site.
class Notice {
  const Notice({
    required this.id,
    required this.category,
    required this.tone,
    required this.title,
    required this.body,
    required this.day,
    required this.dateLabel,
    required this.audience,
    required this.from,
    this.pinned = false,
    this.forClass = false,
    this.replyBy,
    this.attachment,
    this.attachmentNote = '',
    this.attachments = const [],
  });

  final int id;

  /// Day of October. The demo's today is Friday the 23rd — the day the home
  /// screen greets on and the calendar opens to.
  final int day;
  final Tone tone;
  final String category, title, body, dateLabel, audience, from;
  final bool pinned, forClass;

  /// When the office needs an answer back; null when the notice only informs.
  final String? replyBy;

  /// The SHOWROOM's single attachment: a file name and a caption, and no
  /// object behind either. Kept because the fixture is a sales fixture; a live
  /// notice uses [attachments] instead, where every entry names a real object
  /// in the `communication-attachments` bucket.
  final String? attachment;
  final String attachmentNote;

  /// The files a live notice carries, with the bucket path each one lives at.
  ///
  /// Empty until this wave: `Portal.notices()` did not read
  /// `communications.attachments` and `loadNoticeBoard` built every live
  /// `Notice` without an attachment argument, so the only attachment card the
  /// app could ever draw was the fixture's — and its Open control's whole
  /// action was a toast. A school that posted the Annual Day circular as a PDF
  /// on a notice had published it to nobody.
  ///
  /// Paths, never URLs. The bucket is private and a stored signed URL is a
  /// link that rots (see `attachments.ts`), so the link is minted when the
  /// family asks to open the file — [Portal.noticeAttachmentLink].
  final List<NoticeAttachment> attachments;

  bool get needsReply => replyBy != null;
}

const _notices = <Notice>[
  Notice(
    id: 1,
    category: 'Event',
    tone: Tone.info,
    title: 'Annual Day auditions — Classes IV to VII',
    body: 'Auditions for the Annual Day stage run Monday to Wednesday next week '
        'during the games period. Consent slips go home today, and a signed slip '
        'has to be in before a child may audition.\n\n'
        'Children trying for dance should come in track clothes. Those reading '
        'for the play may bring a passage of their own choosing.',
    day: 23,
    dateLabel: 'Today · 8:40 am',
    audience: 'Classes IV–VII',
    from: 'Cultural Committee',
    pinned: true,
    forClass: true,
    replyBy: 'Friday 24 Oct',
    attachment: 'Annual-Day-consent.pdf',
    attachmentNote: 'PDF · 212 KB',
  ),
  Notice(
    id: 2,
    category: 'Exams',
    tone: Tone.success,
    title: 'Unit Test 2 timetable published',
    body: 'Unit Test 2 begins 10 November for Classes I–VII and runs to the 13th. '
        'Papers are from 9:30 to 11:00 each day.\n\n'
        'The full date sheet is on the Exams page. Admit slips print from '
        'Documents once the office releases them.',
    day: 23,
    dateLabel: 'Today · 9:02 am',
    audience: 'Classes I–VII',
    from: 'Examination Desk',
    attachment: 'Unit-Test-2-timetable.pdf',
    attachmentNote: 'PDF · 96 KB',
  ),
  Notice(
    id: 3,
    category: 'Holiday',
    tone: Tone.destructive,
    title: 'Diwali break — 29 Oct to 2 Nov',
    body: 'School is closed for Diwali from Wednesday 29 October to Sunday 2 '
        'November. It reopens Tuesday 3 November, and buses run the normal '
        'schedule from day one.\n\n'
        'The office stays open 10:00 to 1:00 on 30 October for fee payments.',
    day: 22,
    dateLabel: 'Yesterday · 4:15 pm',
    audience: 'Whole school',
    from: "Principal's Office",
    pinned: true,
  ),
  Notice(
    id: 4,
    category: 'General',
    tone: Tone.brand,
    title: 'Class V · A — social studies project due Monday',
    body: 'The map project on river systems is due Monday 27 October. Children '
        'may work in pairs; chart paper is provided in class.',
    day: 21,
    dateLabel: 'Wed 21 Oct',
    audience: 'Class V · A',
    from: "Mrs. Rachel D'Souza",
    forClass: true,
  ),
  Notice(
    id: 5,
    category: 'General',
    tone: Tone.warning,
    title: 'Term 2 fee window opens 1 November',
    body: 'Term 2 fees may be paid from 1 November and are due by 15 November. '
        'Online payment is open on the Fees page; the counter takes cash and '
        'cheque from 9:30 to 2:30.',
    day: 20,
    dateLabel: 'Mon 20 Oct',
    audience: 'Whole school',
    from: 'Accounts Office',
  ),
  Notice(
    id: 6,
    category: 'Event',
    tone: Tone.info,
    title: 'Term 1 parent–teacher meeting — Saturday 25 October',
    body: 'The Term 1 PTM is on Saturday 25 October, 9:00 to 12:30. Slots are '
        'ten minutes each and are booked from the Calendar.\n\n'
        'Please bring the report card copy sent home last week.',
    day: 17,
    dateLabel: 'Fri 17 Oct',
    audience: 'Classes I–VII',
    from: "Principal's Office",
    replyBy: 'Thu 23 Oct',
  ),
  Notice(
    id: 7,
    category: 'General',
    tone: Tone.neutral,
    title: 'Library week — reading challenge',
    body: 'Library week runs to the end of the month. A child who finishes three '
        'books and writes a line about each gets a certificate at assembly.',
    day: 14,
    dateLabel: 'Tue 14 Oct',
    audience: 'Whole school',
    from: 'Library',
  ),
  Notice(
    id: 8,
    category: 'Holiday',
    tone: Tone.destructive,
    title: 'Ayudha Puja holiday — 10 October',
    body: 'School is closed Friday 10 October for Ayudha Puja. Classes resume '
        'Monday 13 October.',
    day: 9,
    dateLabel: 'Thu 9 Oct',
    audience: 'Whole school',
    from: "Principal's Office",
  ),
];

/// The chips above the list. Each is a lens on the same set, not a separate
/// query — the count on the chip is what tapping it would leave you with.
/// The lenses that are always there, whatever is on the board. Each is a
/// question about the READER or about the notice's shape, not about its
/// subject — so each one is answerable on an empty board.
/// "Needs reply" is the exception and it is the FIXTURE's: a notice knows it
/// wants an answer from `Notice.replyBy`, and the live board has no such thing
/// to read — `portal_notice_board` returns no reply-by column, so
/// `loadNoticeBoard` cannot set it and `needsReply` is false on every live row
/// for ever. The chip and the figure beside it therefore read 0 under every
/// real login, which is a lens with nothing behind it of the kind the comment
/// below was written about. Both are shown in the showroom, where the fixture
/// does carry a consent slip, and nowhere else until a notice can actually ask
/// a family for an answer.
List<(String, String)> get _lenses => [
      const ('all', 'All'),
      const ('unread', 'Unread'),
      if (_app.isShowroom) const ('reply', 'Needs reply'),
      const ('class', 'My class'),
    ];

/// ...and the subject lenses, built from the tags actually on the board.
///
/// This used to be four more entries in the list above — Events, Exams,
/// Holidays, General — and under live data not one of them could ever match: a
/// notice's category was its AUDIENCE, so every chip but the first held nothing
/// and three of them were permanently empty. Built from the pile instead, the
/// strip is exactly as long as the school's own filing and every chip in it has
/// something behind it.
List<(String, String)> _tagLenses(List<Notice> board) {
  final seen = <String>{};
  for (final n in board) {
    final t = n.category.trim();
    // The audience fallback is not a subject. A chip reading "Whole school"
    // would hold almost the entire board, which is what "All" is for.
    if (t.isEmpty || _audienceWords.contains(t)) continue;
    seen.add(t);
  }
  final out = seen.toList()..sort();
  return [for (final t in out) (t.toLowerCase(), t)];
}

/// The words `PortalNotice.audienceLabel` can produce. Excluded from the tag
/// strip because they describe who a notice is aimed at, not what it is about.
const _audienceWords = {
  'Whole school',
  'Parents',
  'Students',
  'Your child’s class',
};

/// How many notices the board is carrying, for the Communication switcher.
int get noticeBoardCount =>
    // The LIVE board under a session, the fixture only in the showroom. It was
    // the fixture always, so the switcher told every real family "8 on the
    // board" over a board holding two — a count contradicting the list beneath
    // it, which is worse than no count.
    AppState.I.isShowroom ? _notices.length : liveNotices.value.length;

/// Which notices this parent has not opened yet.
///
/// Lifted out of the pane's own state because the Communication switcher and
/// the home launcher both print the figure: a count only the pane knew went
/// stale the moment a notice was opened, and the launcher's badge said "2"
/// for ever.
/// The notice board, live.
///
/// ── Why the board is read here and not through `portal_notice_board` ─────
/// The web reads that function, and the phone deliberately does not: it is
/// granted to `service_role` ALONE, on purpose. It takes a school and a class
/// and asks nothing whatever about the viewer — which is what makes it
/// cacheable for the web, and what would make it a leak in a client's hands,
/// because any authenticated user could pass any school id. So the phone reads
/// `communications` and lets `notice_visible_to_me` (0117) decide, which is the
/// same predicate that function re-implements.
///
/// The fixture `_notices` below stays for the showroom, and the pane draws
/// whichever list it is given — the markup did not have to change.
final liveNotices = ValueNotifier<List<Notice>>(const []);
final liveNoticesLoaded = ValueNotifier<bool>(false);
String? liveNoticesError;

/// The ids the LIVE board uses are the `communications` uuids, while the
/// fixture's are small ints — `noticeUnread` holds ints. Rather than widen
/// that everywhere, each live notice gets a stable index and this maps back.
final _liveNoticeIds = <int, String>{};

/// index → when the school actually sent it. `Notice` carries a day-of-month
/// and no year, because the fixture never needed one; the live board does.
final _liveSentAt = <int, DateTime>{};

Future<void> loadNoticeBoard() async {
  if (AppState.I.isShowroom) return;
  final r = await Portal.notices();
  liveNoticesError = r.error;
  final rows = r.value ?? const <PortalNotice>[];
  _liveNoticeIds.clear();
  _liveSentAt.clear();
  final out = <Notice>[];
  final unread = <int>{};
  for (final (i, n) in rows.indexed) {
    _liveNoticeIds[i] = n.id;
    if (n.sentAt != null) _liveSentAt[i] = n.sentAt!;
    if (!n.read) unread.add(i);
    out.add(Notice(
      id: i,
      // The tag the office filed it under, falling back to the audience where
      // nobody tagged it — see `PortalNotice.category`. It used to be the
      // audience always, which made every lens below "All" a dead chip.
      category: n.category,
      tone: n.audience == 'class' ? Tone.info : Tone.brand,
      title: n.title,
      body: n.body,
      day: n.sentAt?.day ?? 0,
      dateLabel: n.sentAt == null ? '' : dayMon(n.sentAt),
      audience: n.audienceLabel,
      from: 'The school',
      forClass: n.audience == 'class',
      // The files, at last. `PortalNotice.attachments` has carried them since
      // the select started asking for the column; this constructor dropped
      // them on the floor, which is why the detail screen's attachment card
      // was reachable only from the showroom.
      attachments: n.attachments,
    ));
  }
  liveNotices.value = out;
  noticeUnread.value = unread;
  liveNoticesLoaded.value = true;

  // The likes and views under each post. A second round trip, after the
  // board is already on screen, so a slow count never holds the board up.
  final byId = await Portal.noticeEngagement(_liveNoticeIds.values);
  noticeEngagement.value = {
    for (final e in _liveNoticeIds.entries)
      e.key: byId[e.value] ?? const NoticeEngagement(),
  };
}

/// Likes and views per live notice, by board INDEX (like [noticeUnread]).
/// Empty in the showroom, where there is nobody to like anything.
final noticeEngagement = ValueNotifier<Map<int, NoticeEngagement>>({});

/// Like or unlike a live notice. The heart turns at once and is then settled
/// to the server's count; a refusal puts it back and returns false.
Future<bool> toggleLiveNoticeLike(int index) async {
  final id = _liveNoticeIds[index];
  if (id == null) return false;
  final before = noticeEngagement.value[index] ?? const NoticeEngagement();
  final guess = before.copyWith(
    liked: !before.liked,
    likes: (before.likes + (before.liked ? -1 : 1)).clamp(0, 1 << 30),
  );
  noticeEngagement.value = {...noticeEngagement.value, index: guess};
  final settled = await Portal.toggleNoticeLike(id, before);
  noticeEngagement.value = {
    ...noticeEngagement.value,
    index: settled ?? before,
  };
  return settled != null;
}

/// Record that this login has opened one. Best effort — see [Portal.markNoticeRead].
void markLiveNoticeRead(int index) {
  final id = _liveNoticeIds[index];
  if (id != null) Portal.markNoticeRead(id);
}

/// This reader has just seen it for the first time, so the view count under
/// the post includes them now — without waiting for the board to reload.
void countLiveNoticeView(int index) {
  final e = noticeEngagement.value[index];
  if (e == null) return;
  noticeEngagement.value = {
    ...noticeEngagement.value,
    index: e.copyWith(views: e.views + 1),
  };
}

/// Put one back on the list — the receipt deleted, not just the badge moved.
///
/// Same index-to-id mapping as [markLiveNoticeRead], and best effort for the
/// same reason. See [Portal.markNoticeUnread].
void markLiveNoticeUnread(int index) {
  final id = _liveNoticeIds[index];
  if (id != null) Portal.markNoticeUnread(id);
}

/// Record a whole board as read in a single write.
///
/// The board's own indices in, the notices' ids out — the same mapping
/// [markLiveNoticeRead] does, done once for the set so "Mark all read" is one
/// upsert rather than one per row. Best effort, like the single-notice path:
/// see [Portal.markNoticesRead].
void markLiveNoticesRead(Iterable<int> indices) {
  final ids = [
    for (final i in indices)
      if (_liveNoticeIds[i] != null) _liveNoticeIds[i]!,
  ];
  if (ids.isNotEmpty) Portal.markNoticesRead(ids);
}

/// Which notices this reader has not opened — board INDICES, not ids.
///
/// ── Why this starts empty ─────────────────────────────────────────────────
/// It was `ValueNotifier<Set<int>>({1, 2})`: the showroom fixture's two unread
/// notices, written into a module-level default that every live surface reads.
/// `loadNoticeBoard()` is the only thing that corrects it and it is called
/// from the board's own `initState` and the home screen's, so a real parent
/// launching the app was told two notices were new before the board had been
/// read once — and if the read failed, for the whole session. The home
/// launcher's badge and the comms cross-link both draw from here, which is why
/// the leak showed up on two screens at once.
///
/// The fixture's set is seeded by [seedShowroomUnread] instead, which is the
/// pattern the rest of this file already uses: nothing demo-shaped reaches a
/// live session, and the showroom still opens with its two dots.
final noticeUnread = ValueNotifier<Set<int>>({});

bool _showroomUnreadSeeded = false;

/// Put the showroom's two unread notices back on [noticeUnread] — once.
///
/// Once, and not on every mount, because the demo's "Mark all read" clears the
/// set and navigating home and back would otherwise resurrect what the person
/// giving the demo has just read.
void seedShowroomUnread() {
  if (_showroomUnreadSeeded || !_app.isShowroom) return;
  _showroomUnreadSeeded = true;
  // ── Why this cannot write the notifier where it stands ──────────────────
  // Both callers are an `initState`, which runs inside the build phase, and
  // `noticeUnread` is shared: the home launcher's badge and the comms
  // cross-link are `ValueListenableBuilder`s that are already mounted when
  // the board's pane is first built. Writing the value there marks those
  // already-built listeners dirty mid-build, which Flutter asserts on —
  // "setState() or markNeedsBuild() called during build" — and the board
  // threw it for real, because `NoticesPane` is built lazily inside a sliver,
  // i.e. during layout, where a dirty sibling can no longer be visited.
  //
  // So the seed waits for the end of the frame whenever one is in flight.
  // The demo's two dots land one frame later than the markup around them,
  // which is below anything an eye or a settled test can see.
  if (WidgetsBinding.instance.schedulerPhase ==
      SchedulerPhase.persistentCallbacks) {
    WidgetsBinding.instance
        .addPostFrameCallback((_) => noticeUnread.value = {1, 2});
  } else {
    noticeUnread.value = {1, 2};
  }
}

/// The notice board — the left half of Communication.
///
/// A pane rather than a screen: `ParentCommsScreen` owns the frame, the dock
/// and the page header, and this carries only the board and the board's own
/// control. See [PaneHead] for why each half introduces itself.
class NoticesPane extends StatefulWidget {
  const NoticesPane({super.key});
  @override
  State<NoticesPane> createState() => _NoticesPaneState();
}

class _NoticesPaneState extends State<NoticesPane> {
  final _search = TextEditingController();

  @override
  void initState() {
    super.initState();
    // The board can be the first screen opened (the dock reaches it directly),
    // so the demo seeds its unread dots here too. See [seedShowroomUnread].
    seedShowroomUnread();
    if (!_app.isShowroom && !liveNoticesLoaded.value) {
      WidgetsBinding.instance.addPostFrameCallback(
          (_) => loadNoticeBoard().then((_) => mounted ? setState(() {}) : null));
    }
  }

  final Set<int> _saved = {};
  String _lens = 'all';
  String _q = '';

  /// What was new when the board was opened. The web marks the whole board
  /// read as it is viewed (`notice-list.tsx`) and has no "Mark all read"
  /// button, so this does the same: the reads are written and the badge
  /// clears, and the dots stay on what was new for the rest of this visit.
  Set<int> _seenNew = {};
  bool _markedOnView = false;

  void _markBoardReadOnView() {
    if (appOnlyExtras || _app.isShowroom || _markedOnView) return;
    if (!liveNoticesLoaded.value) return;
    _markedOnView = true;
    final unread = {..._unread};
    if (unread.isEmpty) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _seenNew = unread;
      markLiveNoticesRead(unread);
      _setUnread(<int>{});
    });
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  /// The board this pane is drawing.
  ///
  /// Live under a real session, the fixture in the showroom, and never the
  /// fixture under a real session. Everything below this line is the screen's
  /// own markup reading a list — it did not need to know which.
  List<Notice> get _board =>
      _app.isShowroom ? _notices : liveNotices.value;

  Set<int> get _unread => noticeUnread.value;

  /// Writes a NEW set rather than mutating the one in hand: a `ValueNotifier`
  /// compares by identity, so a set changed in place tells nobody — the
  /// switcher's badge and the launcher's would both sit still.
  void _setUnread(Set<int> next) {
    noticeUnread.value = next;
    setState(() {});
  }

  bool _inLens(Notice n, String lens) => switch (lens) {
        'all' => true,
        'unread' => _unread.contains(n.id),
        'reply' => n.needsReply,
        'class' => n.forClass,
        _ => n.category.toLowerCase() == lens,
      };

  bool _inSearch(Notice n) {
    if (_q.isEmpty) return true;
    final q = _q.toLowerCase();
    return n.title.toLowerCase().contains(q) ||
        n.body.toLowerCase().contains(q) ||
        n.category.toLowerCase().contains(q) ||
        n.from.toLowerCase().contains(q) ||
        n.audience.toLowerCase().contains(q);
  }

  /// Today, yesterday, the rest of the week, then everything older — the same
  /// buckets a parent would sort the pile into by hand.
  ///
  /// The showroom's fixture carries a day-of-October and no year, so it keeps
  /// the arithmetic it was written with. A live notice carries a real date and
  /// is bucketed against today, which is why the last bucket is "Earlier" and
  /// not "Earlier in October" — in November that read as a board with nothing
  /// recent on it.
  String _group(Notice n) {
    if (_app.isShowroom) {
      if (n.day >= 23) return 'Today';
      if (n.day == 22) return 'Yesterday';
      if (n.day >= 19) return 'Earlier this week';
      return 'Earlier';
    }
    final sent = _sentOn(n);
    if (sent == null) return 'Earlier';
    // The school's day, not the handset's — a notice sent this afternoon is
    // "Today" on the school's clock and could read as yesterday's on a phone
    // whose zone has already rolled over. See [schoolToday].
    final today = schoolToday();
    final days = today.difference(DateTime(sent.year, sent.month, sent.day)).inDays;
    if (days <= 0) return 'Today';
    if (days == 1) return 'Yesterday';
    if (days < 7) return 'Earlier this week';
    return 'Earlier';
  }

  /// The live board keeps the real date on the label; this reads it back.
  /// Cheap, and it avoids widening `Notice` — the fixture has no year to give.
  DateTime? _sentOn(Notice n) => _liveSentAt[n.id];

  void _open(Notice n) {
    final wasUnread = _unread.contains(n.id) || _seenNew.remove(n.id);
    _setUnread({..._unread}..remove(n.id));
    if (!_app.isShowroom) {
      markLiveNoticeRead(n.id);
      if (wasUnread) countLiveNoticeView(n.id);
    }
    Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => NoticeScreen(
        notice: n,
        saved: _saved.contains(n.id),
        onSave: () => setState(() =>
            _saved.contains(n.id) ? _saved.remove(n.id) : _saved.add(n.id)),
        onUnread: () {
          _setUnread({..._unread, n.id});
          // The receipt as well as the badge — `n.id` is the board's index,
          // which is what maps to the notice's real id. See
          // [markLiveNoticeUnread].
          if (!_app.isShowroom) markLiveNoticeUnread(n.id);
        },
      ),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    _markBoardReadOnView();
    final shown = [
      for (final n in _board)
        if (_inLens(n, _lens) && _inSearch(n)) n,
    ]..sort((a, b) {
        // Pinned notices float, but only on the unfiltered board — inside a
        // lens the dates should read straight down.
        if (_lens == 'all' && _q.isEmpty && a.pinned != b.pinned) {
          return a.pinned ? -1 : 1;
        }
        // ── newest first, by the DATE and not by the number of the day ─────
        // This was `b.day.compareTo(a.day)` for every board. `Notice.day` is a
        // day-of-MONTH (the fixture's "day of October"), so a notice sent on
        // 30 September sorted above one sent on 2 November, and a live notice
        // with no `sent_at` became day 0 and sank to the bottom — inside the
        // "Earlier" bucket, which holds everything over a week old and so most
        // of the board. The board's whole promise is newest first.
        //
        // `Portal.notices()` already returns `order by sent_at desc` and the
        // web's board does not re-sort the server's order at all — "a second
        // sort here would be a second opinion about an order the server
        // already settled" (`notice-list.tsx`). The phone cannot simply not
        // sort, because pinning and the lenses rebuild the list; so it sorts
        // on the real date `_liveSentAt` kept beside each row, nulls last,
        // which is `portal_notice_board`'s own `desc nulls last`. Ties and
        // dateless rows fall back to the index, which IS the server's order.
        if (!_app.isShowroom) {
          final x = _sentOn(a);
          final y = _sentOn(b);
          if (x != null && y != null && x != y) return y.compareTo(x);
          if (x == null && y != null) return 1;
          if (x != null && y == null) return -1;
          return a.id.compareTo(b.id);
        }
        // The fixture carries a day-of-October and nothing else, and every one
        // of its notices is in that one month.
        return b.day.compareTo(a.day);
      });

    final unreadCount = _unread.length;
    final replyCount = _board.where((n) => n.needsReply).length;

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        // ── which half this is, and what it holds ──
        // No `PaneHead` any more. The board is its own SCREEN since the split,
        // and the page header above already says "Notice board / What the
        // school has put up" — a pane introducing itself underneath that was
        // the same two sentences twice.
        //
        // Its one control survives, because the heading was never what it was
        // for.
        if (appOnlyExtras && unreadCount > 0)
          Align(
            alignment: Alignment.centerRight,
            child: BrandButton('Mark all read',
                ghost: true,
                icon: Icons.done_all,
                onTap: () {
                  // It used to empty the local set and say "All notices marked
                  // read", and write nothing at all: the only path that ever
                  // recorded a read was `_open`, one notice at a time. So the
                  // badge came back at full count on the next launch, and the
                  // school's own "who has read it" report — `read_at` on
                  // `campaign_recipients` (0596) — still showed nobody. The
                  // writes are best-effort by design; see
                  // `Portal.markNoticeRead`.
                  // One upsert for the whole board, not one per notice:
                  // `Portal.markNoticesRead` takes the set. Looping
                  // `markLiveNoticeRead` fired a separate round trip per
                  // unread row, so a family coming back to a term's backlog
                  // paid for thirty writes to clear a badge.
                  if (!_app.isShowroom) {
                    markLiveNoticesRead(_unread);
                  }
                  _setUnread(<int>{});
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('All notices marked read')),
                  );
                }),
          ),
        if (appOnlyExtras && unreadCount > 0) const SizedBox(height: 12),

        // ── the board at a glance; each figure is also a lens ──
        // The figure strip, the search box and the filter chips are not on the
        // web's board, which lists the notices as they are. See
        // `web_parity.dart`.
        if (appOnlyExtras) ...[
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
          child: Row(children: [
            _figure(c, 'UNREAD', '$unreadCount', Tone.destructive, 'unread'),
            _vr(c),
            // See [_lenses]: nothing on a live board can ever need a reply, so
            // this figure was a permanent nought taking a third of the strip.
            if (_app.isShowroom) ...[
              _figure(c, 'NEEDS REPLY', '$replyCount', Tone.warning, 'reply'),
              _vr(c),
            ],
            _figure(c, 'MY CLASS',
                '${_board.where((n) => n.forClass).length}', Tone.brand, 'class'),
          ]),
        ),
        const SizedBox(height: 12),

        // ── search ──
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 14),
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: c.hairline),
          ),
          child: Row(children: [
            Icon(Icons.search, size: 18, color: c.faint),
            const SizedBox(width: 9),
            Expanded(
              child: TextField(
                controller: _search,
                onChanged: (v) => setState(() => _q = v.trim()),
                style: const TextStyle(fontSize: 14),
                decoration: InputDecoration(
                  isDense: true,
                  hintText: 'Search notices',
                  hintStyle: TextStyle(fontSize: 14, color: c.faint),
                  border: InputBorder.none,
                  contentPadding: const EdgeInsets.symmetric(vertical: 13),
                ),
              ),
            ),
            if (_q.isNotEmpty)
              GestureDetector(
                onTap: () => setState(() {
                  _search.clear();
                  _q = '';
                }),
                child: Icon(Icons.close, size: 17, color: c.faint),
              ),
          ]),
        ),
        const SizedBox(height: 12),

        // ── lenses: the fixed four, then the school's own tags ──
        //
        // One strip and not two. A tag is another way of narrowing the same
        // pile, and a second row of chips would read as a different control.
        Builder(builder: (context) {
          final lenses = [..._lenses, ..._tagLenses(_board)];
          return SizedBox(
            height: 32,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: EdgeInsets.zero,
              itemCount: lenses.length,
              separatorBuilder: (_, _) => const SizedBox(width: 7),
              itemBuilder: (_, i) {
                final (key, label) = lenses[i];
                return _chip(c, key, label,
                    _board.where((n) => _inLens(n, key) && _inSearch(n)).length);
              },
            ),
          );
        }),
        const SizedBox(height: 14),
        ],

        if (shown.isEmpty)
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
            child: Column(children: [
              Icon(Icons.inbox_outlined, size: 30, color: c.faint),
              const SizedBox(height: 10),
              Text(
                _q.isEmpty
                    ? 'Nothing on this shelf'
                    : 'No notice says “$_q”',
                style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 4),
              Text(
                'Try another filter, or clear the search.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, color: c.muted),
              ),
              const SizedBox(height: 14),
              BrandButton('Show all notices', ghost: true, onTap: () {
                setState(() {
                  _lens = 'all';
                  _search.clear();
                  _q = '';
                });
              }),
            ]),
          )
        else
          for (final group in const ['Today', 'Yesterday', 'Earlier this week', 'Earlier'])
            if (shown.any((n) => _group(n) == group)) ...[
              Padding(
                padding: const EdgeInsets.only(left: 4, bottom: 8),
                child: Row(children: [
                  KLabel(group),
                  const SizedBox(width: 8),
                  Expanded(child: Container(height: 1, color: c.hairline)),
                ]),
              ),
              for (final n in shown.where((n) => _group(n) == group)) ...[
                _noticeCard(c, n),
                const SizedBox(height: 11),
              ],
              const SizedBox(height: 6),
            ],
    ]);
  }

  // ── pieces ──

  Widget _vr(SRColors c) => Container(width: 1, height: 38, color: c.hairline);

  Widget _figure(SRColors c, String label, String value, Tone tone, String lens) {
    final on = _lens == lens;
    return Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => setState(() => _lens = on ? 'all' : lens),
        child: Column(children: [
          Text(label,
              style: TextStyle(
                fontSize: 9.5,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.7,
                color: c.faint,
              )),
          const SizedBox(height: 3),
          Text(value,
              style: TextStyle(
                fontSize: 21,
                fontWeight: FontWeight.w700,
                height: 1.1,
                color: c.tone[tone],
              )),
          const SizedBox(height: 3),
          AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            height: 2.5,
            width: on ? 22 : 0,
            decoration: BoxDecoration(
              color: c.tone[tone],
              borderRadius: BorderRadius.circular(99),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _chip(SRColors c, String key, String label, int count) {
    final on = _lens == key;
    return GestureDetector(
      onTap: () => setState(() => _lens = key),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        curve: Curves.easeOut,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          gradient: on ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
          color: on ? null : c.card,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: on ? Colors.transparent : c.hairline),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Text(label,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: on ? Colors.white : c.muted,
              )),
          if (count > 0) ...[
            const SizedBox(width: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: on ? Colors.white.withValues(alpha: 0.22) : c.toneBg[Tone.neutral],
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text('$count',
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    color: on ? Colors.white : c.faint,
                  )),
            ),
          ],
        ]),
      ),
    );
  }

  Widget _noticeCard(SRColors c, Notice n) {
    final unread = _unread.contains(n.id) || _seenNew.contains(n.id);
    return SRCard(
      accent: unread ? c.tone[n.tone] : null,
      onTap: () => _open(n),
      padding: const EdgeInsets.fromLTRB(16, 14, 14, 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          if (unread) ...[
            Container(
              width: 7,
              height: 7,
              decoration: BoxDecoration(color: c.tone[n.tone], shape: BoxShape.circle),
            ),
            const SizedBox(width: 7),
          ],
          // The web's post opens "School notice" and carries no tag or pin
          // (`notice-post.tsx`). See `web_parity.dart`.
          if (appOnlyExtras)
            Pill(n.category, tone: n.tone)
          else
            Text('School notice',
                style: TextStyle(
                    fontSize: 12, fontWeight: FontWeight.w600, color: c.muted)),
          if (appOnlyExtras && n.pinned) ...[
            const SizedBox(width: 6),
            Icon(Icons.push_pin, size: 13, color: c.faint),
          ],
          const Spacer(),
          KLabel(n.dateLabel),
        ]),
        const SizedBox(height: 7),
        Text(
          n.title,
          style: TextStyle(
            fontSize: 14.5,
            height: 1.3,
            fontWeight: unread ? FontWeight.w700 : FontWeight.w600,
            color: unread ? c.ink : c.ink.withValues(alpha: 0.82),
          ),
        ),
        const SizedBox(height: 4),
        Text(
          n.body.replaceAll(RegExp(r'\s+'), ' '),
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
        ),
        const SizedBox(height: 10),
        Row(children: [
          Icon(Icons.groups_outlined, size: 14, color: c.faint),
          const SizedBox(width: 5),
          Flexible(
            child: Text(n.audience,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, color: c.faint)),
          ),
          if (n.attachment != null) ...[
            const SizedBox(width: 10),
            Icon(Icons.attach_file, size: 13, color: c.faint),
            const SizedBox(width: 3),
            Text('1', style: TextStyle(fontSize: 11.5, color: c.faint)),
          ],
          const Spacer(),
          ValueListenableBuilder<Map<int, NoticeEngagement>>(
            valueListenable: noticeEngagement,
            builder: (_, all, _) {
              final e = all[n.id];
              if (e == null) return const SizedBox.shrink();
              return Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(e.liked ? Icons.favorite : Icons.favorite_border,
                    size: 13,
                    color: e.liked ? c.tone[Tone.destructive] : c.faint),
                const SizedBox(width: 3),
                Text('${e.likes}', style: TextStyle(fontSize: 11.5, color: c.faint)),
                const SizedBox(width: 9),
                Icon(Icons.visibility_outlined, size: 13, color: c.faint),
                const SizedBox(width: 3),
                Text('${e.views}', style: TextStyle(fontSize: 11.5, color: c.faint)),
                const SizedBox(width: 4),
              ]);
            },
          ),
          Icon(Icons.chevron_right, size: 17, color: c.faint),
        ]),
        // The ask gets its own line — sharing the meta row squeezed the
        // audience down to "Classes IV\u2013\u2026" on the card that needs it most.
        if (n.needsReply) ...[
          const SizedBox(height: 9),
          Row(children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                color: c.toneBg[Tone.warning],
                borderRadius: BorderRadius.circular(999),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Container(
                  width: 5,
                  height: 5,
                  decoration: BoxDecoration(
                      color: c.tone[Tone.warning], shape: BoxShape.circle),
                ),
                const SizedBox(width: 5),
                Text('Reply by ${n.replyBy}',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: c.tone[Tone.warning],
                    )),
              ]),
            ),
          ]),
        ],
      ]),
    );
  }
}

/// A notice, opened. The list can only ever show two lines of it; this is
/// where the rest of the sentence, the attachment and the answer live.
class NoticeScreen extends StatefulWidget {
  const NoticeScreen({
    super.key,
    required this.notice,
    required this.saved,
    required this.onSave,
    required this.onUnread,
  });

  final Notice notice;
  final bool saved;
  final VoidCallback onSave, onUnread;

  @override
  State<NoticeScreen> createState() => _NoticeScreenState();
}

class _NoticeScreenState extends State<NoticeScreen> {
  late bool _saved = widget.saved;
  bool _replied = false;

  /// The name of the attachment whose link is being signed, so the card shows
  /// the wait instead of looking unpressed. Signing is a round trip to
  /// storage, and a notice can carry five files.
  String? _opening;

  void _toast(String m) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final n = widget.notice;

    return SRScaffold(
      // The web's notice page is the post alone: "School notice", when it
      // was sent and to whom, then the words (`notice-post.tsx`).
      header: PageHead(
        title: appOnlyExtras ? n.category : 'School notice',
        sub: appOnlyExtras
            ? '${n.from} · ${n.dateLabel}'
            : '${n.dateLabel} · ${n.audience}',
        glyph: 'communication',
        tone: n.tone,
        // The bookmark kept nothing past this screen, and the web has no
        // pinned-notices list for it to promise. See `web_parity.dart`.
        trailing: !appOnlyExtras ? null : GestureDetector(
          onTap: () {
            setState(() => _saved = !_saved);
            widget.onSave();
            _toast(_saved ? 'Saved to your pinned notices' : 'Removed from pinned');
          },
          child: Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: _saved ? c.toneBg[Tone.brand] : c.card,
              borderRadius: BorderRadius.circular(11),
              border: Border.all(color: _saved ? Colors.transparent : c.hairline),
            ),
            child: Icon(
              _saved ? Icons.bookmark : Icons.bookmark_border,
              size: 18,
              color: _saved ? c.tone[Tone.brand] : c.muted,
            ),
          ),
        ),
      ),
      dock: parentDock,
      children: [
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (appOnlyExtras) ...[
            Row(children: [
              Pill(n.category, tone: n.tone),
              if (n.pinned) ...[
                const SizedBox(width: 6),
                const Pill('Pinned', dot: true),
              ],
            ]),
            const SizedBox(height: 10),
            ],
            Text(n.title,
                style: const TextStyle(
                    fontSize: 19, height: 1.25, fontWeight: FontWeight.w700, letterSpacing: -0.3)),
            if (appOnlyExtras) ...[
            const SizedBox(height: 12),
            Container(height: 1, color: c.hairline),
            const SizedBox(height: 12),
            _meta(c, Icons.groups_outlined, 'For', n.audience),
            const SizedBox(height: 7),
            _meta(c, Icons.person_outline, 'From', n.from),
            const SizedBox(height: 7),
            _meta(c, Icons.schedule, 'Posted', n.dateLabel),
            ],
            const SizedBox(height: 14),
            Text(n.body, style: TextStyle(fontSize: 13.5, height: 1.65, color: c.ink)),
            // ── like and views, under the post as in a feed ──────────────
            // Live board only: the showroom has nobody to like anything.
            ValueListenableBuilder<Map<int, NoticeEngagement>>(
              valueListenable: noticeEngagement,
              builder: (_, all, _) {
                final e = all[n.id];
                if (e == null) return const SizedBox.shrink();
                return Padding(
                  padding: const EdgeInsets.only(top: 14),
                  child: Column(children: [
                    Container(height: 1, color: c.hairline),
                    const SizedBox(height: 6),
                    Row(children: [
                      InkWell(
                        borderRadius: BorderRadius.circular(10),
                        onTap: () async {
                          final ok = await toggleLiveNoticeLike(n.id);
                          if (!ok && mounted) _toast('Could not save your like. Try again.');
                        },
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
                          child: Row(mainAxisSize: MainAxisSize.min, children: [
                            Icon(e.liked ? Icons.favorite : Icons.favorite_border,
                                size: 20,
                                color: e.liked ? c.tone[Tone.destructive] : c.muted),
                            const SizedBox(width: 6),
                            Text(
                              e.likes == 0
                                  ? 'Like'
                                  : '${e.likes} ${e.likes == 1 ? 'like' : 'likes'}',
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: e.liked ? c.tone[Tone.destructive] : c.muted,
                              ),
                            ),
                          ]),
                        ),
                      ),
                      const Spacer(),
                      Icon(Icons.visibility_outlined, size: 18, color: c.faint),
                      const SizedBox(width: 5),
                      Text('${e.views} ${e.views == 1 ? 'view' : 'views'}',
                          style: TextStyle(fontSize: 12.5, color: c.faint)),
                      const SizedBox(width: 4),
                    ]),
                  ]),
                );
              },
            ),
          ]),
        ),
        const SizedBox(height: 12),

        // ── the files the notice carries ───────────────────────────────────
        // A live notice draws one card per attachment with an Open control
        // that works, and the showroom's fixture keeps its single card with
        // the caption that says where the file can actually be had.
        //
        // What this used to be, in both directions: first an Open button whose
        // whole action was `_toast('Opening <file>…')`, then — once that was
        // recognised as worse than nothing — the same card with the control
        // taken out and "Ask the office for this file" in its place. Both were
        // holding states for the same gap: the column was not read, so no live
        // notice could carry a file and the card existed only for the fixture.
        // The read landed (`Portal.notices()` selects `attachments`), 0608
        // widened the web's board function alongside it, and the bucket's own
        // select policy (0150) already admits a parent of the school — so the
        // phone can now sign a fresh link from the family's own session and
        // hand the file to the system viewer.
        for (final f in n.attachments) ...[
          _attachmentCard(
            c,
            name: f.name,
            note: f.note,
            onOpen: () => _openAttachment(f),
          ),
          const SizedBox(height: 12),
        ],
        if (n.attachments.isEmpty && n.attachment != null) ...[
          _attachmentCard(
            c,
            name: n.attachment!,
            note: n.attachmentNote,
            // The fixture's file name has no object behind it in any bucket, so
            // there is nothing to sign and nothing to open. Saying so is the
            // honest card for a demo.
            onOpen: null,
          ),
          const SizedBox(height: 12),
        ],

        if (n.needsReply)
          SRCard(
            accent: _replied ? c.tone[Tone.success] : c.tone[Tone.warning],
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Pill(_replied ? 'Replied' : 'Reply needed',
                    tone: _replied ? Tone.success : Tone.warning, dot: true),
                const SizedBox(width: 8),
                Text('by ${n.replyBy}',
                    style: TextStyle(fontSize: 12, color: c.muted)),
              ]),
              const SizedBox(height: 9),
              Text(
                _replied
                    ? 'Your answer is with the office. You can change it until the date above.'
                    : 'The office is waiting on an answer from you for this one.',
                style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted),
              ),
              const SizedBox(height: 12),
              Row(children: [
                Expanded(
                  child: BrandButton(
                    _replied ? 'Change the answer' : 'Open the form',
                    icon: Icons.fact_check_outlined,
                    onTap: () {
                      setState(() => _replied = true);
                      Navigator.of(context).pushNamed('/forms');
                    },
                  ),
                ),
              ]),
            ]),
          ),
        const SizedBox(height: 12),

        // ── what else can be done with it ──
        // Hidden with "Mark unread", its one live row: the web cannot take a
        // read back, and the delete was refused by row-level security anyway
        // (`communication_reads` has no delete policy). See `web_parity.dart`.
        if (appOnlyExtras)
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
          child: Column(children: [
            // "Mark unread" withdraws the receipt as well as moving the
            // badge, so it can be called what it is again.
            //
            // It used to do neither: it emptied a slot in a Dart set and left
            // the `communication_reads` row standing, so the school's own
            // report went on saying this family had read the circular. The
            // label had to be narrowed to "Mark unread on this phone" to stop
            // it being a lie. `Portal.markNoticeUnread` deletes this login's
            // own row, which is what somebody putting a notice back on their
            // list is asking for — they are saying they have NOT dealt with
            // it, and the office's list should agree.
            _row(c, Icons.mark_email_unread_outlined, 'Mark unread', () {
              widget.onUnread();
              Navigator.of(context).pop();
            }),
            // ── two controls that only ever ran in the showroom ───────────
            // "Add to my calendar" raised a toast and wrote nothing — no
            // device calendar event, no row anywhere — and "Share with the
            // other parent" answered `_toast('Shared with Rajesh Sharma')`:
            // the DEMO father's name, under a real school's notice, while
            // nothing was shared with anybody. A live family was told a thing
            // had been done for them, naming a stranger. (The Guardians card
            // on the profile screen drops the same fixture the moment the
            // child has an id; this pair never did.)
            //
            // They stay in the demo, where the family is Rajesh Sharma's and a
            // toast is what the whole screen is — and nowhere else, until
            // there is a share sheet and a calendar write behind them. The
            // cross-link's own leak of this set lives in `parent_comms.dart`
            // and the message screen's copy in `parent_screens2.dart`.
            if (_app.isShowroom) ...[
              Container(height: 1, color: c.hairline),
              _row(c, Icons.event_available_outlined, 'Add to my calendar',
                  () => _toast('Added to your calendar')),
            ],
          ]),
        ),
      ],
    );
  }

  /// One file on the notice, with an Open control only where there is a file
  /// to open. `onOpen` null is the showroom's card: the fixture names a PDF
  /// that exists nowhere, and a control that cannot deliver is the defect this
  /// card has already had twice.
  Widget _attachmentCard(
    SRColors c, {
    required String name,
    required String note,
    required VoidCallback? onOpen,
  }) =>
      SRCard(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        child: Row(children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: c.toneBg[Tone.destructive],
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(Icons.picture_as_pdf_outlined,
                size: 19, color: c.tone[Tone.destructive]),
          ),
          const SizedBox(width: 11),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              if (note.isNotEmpty)
                Text(note, style: TextStyle(fontSize: 11.5, color: c.faint)),
            ]),
          ),
          const SizedBox(width: 8),
          if (onOpen == null)
            Flexible(
              child: Text('Ask the office for this file',
                  textAlign: TextAlign.right,
                  style: TextStyle(fontSize: 11, height: 1.35, color: c.faint)),
            )
          else if (_opening == name)
            SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
            )
          else
            GestureDetector(
              onTap: onOpen,
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(Icons.open_in_new, size: 14, color: c.brandInk),
                const SizedBox(width: 5),
                Text('Open',
                    style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: c.brandInk)),
              ]),
            ),
        ]),
      );

  /// Sign a link for one of the notice's files and hand it to the viewer.
  ///
  /// Signed per tap, from this family's own session, and never stored: the
  /// bucket is private and a kept URL is a link that rots — the circular
  /// somebody digs up two terms later is exactly the one whose link has died.
  /// A path is not a file, so this is also where a file that has since been
  /// removed from the bucket is found out, and the family is told that rather
  /// than being left watching a spinner.
  Future<void> _openAttachment(NoticeAttachment f) async {
    setState(() => _opening = f.name);
    final url = await Portal.noticeAttachmentLink(f.path);
    if (!mounted) return;
    setState(() => _opening = null);
    if (url == null) {
      _toast('That file could not be opened. The office can send it to you.');
      return;
    }
    final ok =
        await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    if (!ok && mounted) {
      _toast('Nothing on this phone could open ${f.name}.');
    }
  }

  Widget _meta(SRColors c, IconData icon, String k, String v) => Row(children: [
        Icon(icon, size: 15, color: c.faint),
        const SizedBox(width: 7),
        SizedBox(
          width: 58,
          child: Text(k, style: TextStyle(fontSize: 12, color: c.faint)),
        ),
        Expanded(
          child: Text(v,
              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
        ),
      ]);

  Widget _row(SRColors c, IconData icon, String label, VoidCallback onTap) =>
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 13),
          child: Row(children: [
            Icon(icon, size: 18, color: c.muted),
            const SizedBox(width: 12),
            Expanded(
              child: Text(label,
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
            ),
            Icon(Icons.chevron_right, size: 17, color: c.faint),
          ]),
        ),
      );
}


// ═════════════════════════ Alerts (the bell) ═════════════════════════

/// Everything the app has told this family, in one place.
///
/// Banners vanish after a few seconds and the tray gets swiped away, so an
/// alert that mattered was gone the moment it arrived. This is where it keeps.
class AlertsScreen extends StatelessWidget {
  const AlertsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: _app,
      builder: (context, _) {
        final unread = _app.unreadAlerts;
        return SRScaffold(
          header: PageHead(
            title: 'Alerts',
            sub: unread == 0
                ? '${_app.alerts.length} from the school'
                : '$unread unread',
            icon: Icons.notifications_none,
            tone: Tone.warning,
            trailing: GestureDetector(
              onTap: unread == 0 ? null : _app.markAlertsRead,
              child: Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: c.card,
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(color: c.hairline),
                ),
                child: Icon(Icons.done_all,
                    size: 18,
                    color: unread == 0 ? c.faint.withValues(alpha: 0.5) : c.brandInk),
              ),
            ),
          ),
          // Staff land here too (a push whose link has no staff screen), and
          // the family dock sent them to the parent home.
          dock: _app.isPortalRole ? parentDock : staffDock,
          children: [
            if (_app.alerts.isEmpty)
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
                child: Column(children: [
                  Icon(Icons.notifications_off_outlined, size: 30, color: c.faint),
                  const SizedBox(height: 10),
                  const Text('Nothing yet',
                      style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 4),
                  Text('Fees, results, attendance and notices land here.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, color: c.muted)),
                ]),
              )
            else ...[
              SRCard(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                child: Column(children: [
                  for (final (i, a) in _app.alerts.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    // Tappable at last. Every alert carries where it goes —
                    // the school's own `link` when the push named one, its
                    // module otherwise — and these rows were inert, so an
                    // alert could be read and then not acted on.
                    GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () async {
                        final nav = Navigator.of(context);
                        final messenger = ScaffoldMessenger.of(context);
                        final r = await _app.openAlert(a);
                        if (r.error != null) {
                          messenger
                            ..hideCurrentSnackBar()
                            ..showSnackBar(SnackBar(content: Text(r.error!)));
                          return;
                        }
                        if (r.route != null) nav.pushNamed(r.route!);
                      },
                      child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        NavChip(glyph: a.glyph, size: 38, radius: 12),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(children: [
                                  Expanded(
                                    child: Text(a.title,
                                        style: TextStyle(
                                          fontSize: 13.5,
                                          fontWeight: a.read
                                              ? FontWeight.w600
                                              : FontWeight.w700,
                                        )),
                                  ),
                                  Text(a.at,
                                      style:
                                          TextStyle(fontSize: 10.5, color: c.faint)),
                                ]),
                                const SizedBox(height: 2),
                                Text(a.body,
                                    style: TextStyle(
                                        fontSize: 12.5,
                                        height: 1.4,
                                        color: a.read ? c.muted : c.ink)),
                              ]),
                        ),
                        if (!a.read) ...[
                          const SizedBox(width: 8),
                          Container(
                            width: 7,
                            height: 7,
                            margin: const EdgeInsets.only(top: 5),
                            decoration: BoxDecoration(
                                color: c.brandSolid, shape: BoxShape.circle),
                          ),
                        ],
                        const SizedBox(width: 6),
                        Icon(Icons.chevron_right, size: 16, color: c.faint),
                      ]),
                    ),
                    ),
                  ],
                ]),
              ),
              const SizedBox(height: 14),
              // The web's bell dismisses one alert at a time and has no "clear
              // everything". See `web_parity.dart`.
              if (appOnlyExtras)
                BrandButton('Clear the list',
                    ghost: true, icon: Icons.delete_outline, onTap: _app.clearAlerts),
            ],
            const SizedBox(height: 12),
            SRCard(
              padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.tune, size: 17, color: c.faint),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'Which of these the phone may interrupt you for is set in '
                    'Profile → Notifications.',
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
}
