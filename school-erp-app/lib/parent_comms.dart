import 'dart:async';

import 'package:flutter/material.dart';

import 'app_state.dart';
import 'home_badges.dart';
import 'parent_screens.dart';
import 'parent_screens2.dart';
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

/// Which half of Communication a deep link names.
///
/// Kept after the split because `/notices` and `/messages` are two routes and
/// a notification tap names one of them. It no longer selects a tab inside one
/// screen — it selects which SCREEN.
enum CommsTab { notices, messages }

/// The notice board — what the school has PUT UP.
///
/// ── Why this is its own screen again ─────────────────────────────────────
/// It was two launcher tiles, then one screen with a switcher, and now two
/// screens. The switcher was built on a real observation — a parent should not
/// have to know which pile a fee reminder landed in — and solved it the wrong
/// way round. A switcher does not remove the question; it asks it on every
/// visit, in a strip two words wide, and leaves the answer as app state the
/// reader has to hold in their head.
///
/// The two piles are genuinely different things:
///
///   * A NOTICE is a page the school put up. It is addressed to a class or to
///     everybody, it costs nothing, nobody was individually told, and it stays
///     up to be re-read.
///   * A MESSAGE was aimed at this family down a wire. It may have failed,
///     and whether it arrived is the whole point of the screen.
///
/// Two names on two tiles says that. One screen with a toggle does not.
/// The staff shell carries the same split for the same reason — see
/// `comms_mailbox.dart`.
class ParentNoticesScreen extends StatelessWidget {
  const ParentNoticesScreen({super.key});

  @override
  Widget build(BuildContext context) =>
      const _PortalCommsFrame(tab: CommsTab.notices);
}

/// Messages — what the school SENT this family, and whether it arrived.
///
/// With no [box] it opens on the hub: one tile per folder (Inbox, From the
/// school, Alerts, Unread, Didn't arrive, and the board), each opening a page
/// of its own. A [box] opens that page directly.
class ParentMessagesScreen extends StatelessWidget {
  const ParentMessagesScreen({super.key, this.box});
  final MsgBox? box;

  // The web's Messages page is the list itself (`/parent/messages`): no hub
  // of folders in front of it. The hub is an app-only extra; see
  // `web_parity.dart`.
  @override
  Widget build(BuildContext context) => box == null && appOnlyExtras
      ? const _ParentMessagesHub()
      : _PortalCommsFrame(
          key: ValueKey(box ?? MsgBox.inbox),
          tab: CommsTab.messages,
          box: box ?? MsgBox.inbox,
        );
}

typedef _BoxMeta = ({String label, String hint, IconData icon, Tone tone});

_BoxMeta _boxMeta(MsgBox b) => switch (b) {
  MsgBox.inbox => (
    label: 'Inbox',
    hint: 'Everything, on every channel',
    icon: Icons.inbox_outlined,
    tone: Tone.info,
  ),
  MsgBox.school => (
    label: 'From the school',
    hint: 'Written to you by the school office and teachers',
    icon: Icons.school_outlined,
    tone: Tone.brand,
  ),
  MsgBox.alerts => (
    label: 'Alerts',
    hint: 'Sent automatically — fees, attendance, results',
    icon: Icons.notifications_active_outlined,
    tone: Tone.warning,
  ),
  MsgBox.unread => (
    label: 'Unread',
    hint: 'App notifications you have not opened yet',
    icon: Icons.mark_email_unread_outlined,
    tone: Tone.info,
  ),
};

/* -------------------------------------------------------------------------- */
/* The hub: every folder, as a list                                           */
/* -------------------------------------------------------------------------- */

class _ParentMessagesHub extends StatefulWidget {
  const _ParentMessagesHub();

  @override
  State<_ParentMessagesHub> createState() => _ParentMessagesHubState();
}

class _ParentMessagesHubState extends State<_ParentMessagesHub> {
  bool get _canNotices => AppState.I.can('parent_notices');
  bool get _canMessages => AppState.I.can('parent_messages');

  @override
  void initState() {
    super.initState();
    if (!AppState.I.isShowroom && !liveMessagesLoaded.value) {
      WidgetsBinding.instance.addPostFrameCallback((_) => loadMessageLog());
    }
    unawaited(HomeBadges.markMessagesSeen());
  }

  Future<void> _open(MsgBox b) async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        settings: const RouteSettings(name: '/messages'),
        builder: (_) => ParentMessagesScreen(box: b),
      ),
    );
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: Listenable.merge([
        AppState.I,
        liveMessages,
        liveMessagesLoaded,
        noticeUnread,
      ]),
      builder: (context, _) {
        // A login without the Messages grant has no hub to see; it gets the
        // board, the same way the frame redirects a deep link.
        if (!_canMessages) {
          return const _PortalCommsFrame(tab: CommsTab.notices);
        }
        final all = portalMessages;
        final loading = !AppState.I.isShowroom && !liveMessagesLoaded.value;
        int n(MsgBox b) => all.where((m) => msgInBox(m, b)).length;

        return SRScaffold(
          header: PageHead(
            title: 'Messages',
            sub: 'What the school sent you',
            glyph: 'messages',
          ),
          dock: parentDock,
          children: [
            // ── the three numbers a parent opens Messages to learn ──
            Container(
              padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 8),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(20),
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [c.toneBg[Tone.brand]!, c.toneBg[Tone.info]!],
                ),
                border: Border.all(color: c.hairline),
              ),
              child: Row(
                children: [
                  _heroFigure(
                    c,
                    'UNREAD',
                    loading ? null : n(MsgBox.unread),
                    Tone.info,
                    MsgBox.unread,
                  ),
                  Container(width: 1, height: 34, color: c.hairline),
                  _heroFigure(
                    c,
                    'ALERTS',
                    loading ? null : n(MsgBox.alerts),
                    Tone.warning,
                    MsgBox.alerts,
                  ),
                  Container(width: 1, height: 34, color: c.hairline),
                  _heroFigure(
                    c,
                    'FROM SCHOOL',
                    loading ? null : n(MsgBox.school),
                    Tone.success,
                    MsgBox.school,
                  ),
                ],
              ),
            ),
            const SizedBox(height: 18),

            _label(c, 'Received'),
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
              child: Column(
                children: [
                  for (final (i, b) in const [
                    MsgBox.inbox,
                    MsgBox.school,
                    MsgBox.alerts,
                    MsgBox.unread,
                  ].indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    _tile(c, b, all, loading),
                  ],
                ],
              ),
            ),

            if (_canNotices) ...[
              const SizedBox(height: 16),
              _label(c, 'Put up by the school'),
              SRCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 4,
                ),
                child: _boardTile(c),
              ),
            ],
          ],
        );
      },
    );
  }

  Widget _label(SRColors c, String text) => Padding(
    padding: const EdgeInsets.only(left: 4, bottom: 8),
    child: Text(
      text.toUpperCase(),
      style: TextStyle(
        fontSize: 10.5,
        fontWeight: FontWeight.w700,
        letterSpacing: 1,
        color: c.faint,
      ),
    ),
  );

  Widget _heroFigure(SRColors c, String label, int? n, Tone tone, MsgBox b) =>
      Expanded(
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => _open(b),
          child: Column(
            children: [
              Text(
                n == null ? '–' : '$n',
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w800,
                  color: (n ?? 0) == 0 ? c.faint : c.tone[tone],
                ),
              ),
              const SizedBox(height: 2),
              Text(
                label,
                style: TextStyle(
                  fontSize: 10,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.6,
                  color: c.muted,
                ),
              ),
            ],
          ),
        ),
      );

  Widget _tile(SRColors c, MsgBox b, List<PortalMessage> all, bool loading) {
    final m = _boxMeta(b);
    final rows = [
      for (final x in all)
        if (msgInBox(x, b)) x,
    ];
    final unread = rows.where((x) => x.unread).length;

    // Which channels this pile came by, biggest first. Only the two the
    // school still sends on: SMS and WhatsApp were withdrawn on 2026-12-18,
    // and post that came by either before then is still in the pile, under
    // "Everything", with its own icon on its row.
    final mix = <MsgChannel, int>{};
    for (final x in rows) {
      if (x.channel == MsgChannel.sms || x.channel == MsgChannel.whatsapp) continue;
      mix.update(x.channel, (v) => v + 1, ifAbsent: () => 1);
    }
    final top = mix.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));

    return _row(
      c,
      icon: m.icon,
      tone: m.tone,
      label: m.label,
      hint: m.hint,
      onTap: () => _open(b),
      badges: [for (final e in top.take(4)) _mini(c, e.key, e.value)],
      trailing: loading
          ? null
          : unread > 0 && b != MsgBox.unread
          ? Pill('$unread new', tone: Tone.info, dot: true)
          : rows.isNotEmpty
          ? Text(
              '${rows.length}',
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w700,
                color: c.muted,
              ),
            )
          : null,
    );
  }

  Widget _boardTile(SRColors c) {
    final unread = noticeUnread.value;
    final boardRead = AppState.I.isShowroom || liveNoticesLoaded.value;
    return _row(
      c,
      icon: Icons.campaign_outlined,
      tone: Tone.brand,
      label: 'Notice board',
      hint: '$noticeBoardCount on the board · circulars and announcements',
      onTap: () => Navigator.of(context).pushNamed('/notices'),
      badges: const [],
      trailing: unread.isNotEmpty && boardRead
          ? Pill('${unread.length} new', tone: Tone.brand)
          : null,
    );
  }

  Widget _row(
    SRColors c, {
    required IconData icon,
    required Tone tone,
    required String label,
    required String hint,
    required VoidCallback onTap,
    required List<Widget> badges,
    Widget? trailing,
  }) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    onTap: onTap,
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        children: [
          NavChip(icon: icon, tone: tone, size: 42, radius: 13),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  hint,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, color: c.muted),
                ),
                if (badges.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Wrap(spacing: 5, runSpacing: 5, children: badges),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          ?trailing,
          const SizedBox(width: 4),
          Icon(Icons.chevron_right, size: 20, color: c.faint),
        ],
      ),
    ),
  );

  Widget _mini(SRColors c, MsgChannel ch, int n) {
    final (icon, tone) = switch (ch) {
      MsgChannel.app => (Icons.notifications_none, Tone.info),
      MsgChannel.sms => (Icons.sms_outlined, Tone.warning),
      MsgChannel.email => (Icons.mail_outline, Tone.neutral),
      MsgChannel.whatsapp => (Icons.chat_outlined, Tone.success),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(99),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 11, color: c.tone[tone]),
          const SizedBox(width: 3),
          Text(
            '$n',
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
              color: c.tone[tone],
            ),
          ),
        ],
      ),
    );
  }
}

/// Kept for `/communication` and any deep link written before the split. The
/// board is what a parent means by "the school said", so that is where it
/// lands.
class ParentCommsScreen extends StatelessWidget {
  const ParentCommsScreen({super.key, this.tab = CommsTab.notices});
  final CommsTab tab;

  @override
  Widget build(BuildContext context) => _PortalCommsFrame(tab: tab);
}

/* -------------------------------------------------------------------------- */
/* The frame both screens share                                               */
/* -------------------------------------------------------------------------- */

class _PortalCommsFrame extends StatefulWidget {
  const _PortalCommsFrame({
    super.key,
    required this.tab,
    this.box = MsgBox.inbox,
  });
  final CommsTab tab;

  /// The Messages folder this is the page of. Ignored on the board.
  final MsgBox box;

  @override
  State<_PortalCommsFrame> createState() => _PortalCommsFrameState();
}

class _PortalCommsFrameState extends State<_PortalCommsFrame> {
  bool get _canNotices => AppState.I.can('parent_notices');
  bool get _canMessages => AppState.I.can('parent_messages');

  /// The half actually shown. A login granted only one of the two opens on
  /// that one however it arrived here — a deep link must not land a parent on
  /// an empty half, and the half they cannot open is not offered at all.
  CommsTab get _shown {
    if (widget.tab == CommsTab.notices && !_canNotices) {
      return CommsTab.messages;
    }
    if (widget.tab == CommsTab.messages && !_canMessages) {
      return CommsTab.notices;
    }
    return widget.tab;
  }

  @override
  void initState() {
    super.initState();
    /*
      The message log is fetched when the SCREEN opens, not when its pane does.

      The pane has always loaded its own list on mount, which is right for the
      list — but the OTHER screen's tile prints a count, and the half that was
      not open had never been read. So "0 sent to you" sat over a family's
      eighty messages until they tapped it, which is a figure, not a loading
      state, and a parent could reasonably conclude the school had sent them
      nothing.

      One read, on a screen somebody opened to read their post. The pane's own
      guard means it is not fetched twice.
    */
    if (!AppState.I.isShowroom && !liveMessagesLoaded.value) {
      WidgetsBinding.instance.addPostFrameCallback((_) => loadMessageLog());
    }
    // Opening Messages is the only "read" a text message can have: the home
    // tile's count is "new since you last looked here".
    if (_shown == CommsTab.messages) unawaited(HomeBadges.markMessagesSeen());
  }

  @override
  Widget build(BuildContext context) {
    // Listens to AppState because the grants arrive after the first frame:
    // without this the screen would be drawn from whatever was known at launch
    // and never corrected.
    return ListenableBuilder(
      listenable: AppState.I,
      builder: (context, _) {
        final both = _canNotices && _canMessages;
        final shown = _shown;
        final notices = shown == CommsTab.notices;
        final box = _boxMeta(widget.box);
        return SRScaffold(
          header: notices
              ? const PageHead(
                  // The screen's own name, not the module's. "Communication"
                  // over a notice board tells a parent nothing the board does
                  // not.
                  title: 'Notice board',
                  sub: 'What the school has put up',
                  glyph: 'communication',
                )
              // Without the hub the inbox IS Messages, named as the web
              // names it.
              : !appOnlyExtras && widget.box == MsgBox.inbox
              ? const PageHead(
                  title: 'Messages',
                  sub: 'Every email and app notification the school sent you',
                  glyph: 'messages',
                )
              : PageHead(
                  title: box.label,
                  sub: box.hint,
                  icon: box.icon,
                  tone: box.tone,
                ),
          dock: parentDock,
          children: [
            // ── the other door, named ──
            //
            // Only where this login holds both. One grant between them is not
            // a choice, and a link to a screen that would refuse them is worse
            // than no link.
            // A folder page is one step down from the hub, which already
            // names the board; only the board itself links back across.
            // App-only: the web's board has no card across to Messages.
            if (appOnlyExtras && both && notices) ...[
              _crossLink(context, toNotices: !notices),
              const SizedBox(height: 14),
            ],
            if (notices) const NoticesPane() else MessagesPane(box: widget.box),
          ],
        );
      },
    );
  }

  /// The way across. A card rather than a tab, because the two are separate
  /// places now and this is a door, not a toggle.
  Widget _crossLink(BuildContext context, {required bool toNotices}) {
    final c = context.sr;
    return ValueListenableBuilder<Set<int>>(
      valueListenable: noticeUnread,
      // `liveNoticesLoaded` is listened to as well as read, and it has to be:
      // `loadNoticeBoard` writes `noticeUnread` BEFORE it flips this flag, so
      // the unread rebuild arrives while the board is still "not read" and
      // nothing after it would redraw the badge into place.
      builder: (context, unread, _) => ValueListenableBuilder<bool>(
        valueListenable: liveNoticesLoaded,
        builder: (context, boardRead, _) => ValueListenableBuilder<List<PortalMessage>>(
          valueListenable: liveMessages,
          builder: (context, _, _) => SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
            // Replaces rather than stacks: these are two halves of one errand,
            // and a back stack that remembers every swap between them makes the
            // back button take four taps to leave.
            onTap: () => Navigator.of(
              context,
            ).pushReplacementNamed(toNotices ? '/notices' : '/messages'),
            child: Row(
              children: [
                NavChip(
                  icon: toNotices
                      ? Icons.campaign_outlined
                      : Icons.inbox_outlined,
                  tone: toNotices ? Tone.brand : Tone.info,
                  size: 34,
                  radius: 11,
                ),
                const SizedBox(width: 11),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        toNotices ? 'Notice board' : 'Messages',
                        style: const TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      Text(
                        toNotices
                            ? '$noticeBoardCount on the board'
                            : _sentLine(),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 11.5, color: c.muted),
                      ),
                    ],
                  ),
                ),
                // The badge belongs on the board: unread is a fact about notices,
                // and a gateway delivery has no read receipt anybody could write.
                //
                // ── And only once the board has actually answered ─────────────
                //
                // `noticeUnread` is a module-level
                // `ValueNotifier<Set<int>>({1, 2})` — two of the SHOWROOM's
                // notice indices, seeded so the tour has a badge to show. It is
                // corrected by `loadNoticeBoard`, which is a read; until that
                // read lands, every real family was told two notices were new
                // before the board had been looked at once. Two is not a count
                // of anything on a live account, and a badge is the one piece of
                // furniture on this card a reader acts on.
                //
                // Gated the same way the sentence beside it is — see
                // [_sentLine], which says what the half IS rather than asserting
                // a nought before its own read answers. The fixture default
                // itself lives in `parent_screens.dart`.
                if (toNotices &&
                    unread.isNotEmpty &&
                    (AppState.I.isShowroom || boardRead)) ...[
                  Pill('${unread.length} new', tone: Tone.brand),
                  const SizedBox(width: 6),
                ],
                Icon(Icons.chevron_right, size: 18, color: c.faint),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// A count only once there is one. Until the log lands this says what the
  /// half IS, rather than asserting a nought.
  static String _sentLine() => AppState.I.isShowroom || liveMessagesLoaded.value
      ? '$portalMessageCount sent to you'
      : 'Everything sent to you';
}
