import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:just_audio/just_audio.dart';
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'chat_data.dart';
import 'chat_monitor.dart';
import 'parent_screens.dart' show ShowroomChatHub;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

/* ==========================================================================
 * Chat — the web messenger's screens, on a phone.
 *
 * `/chat` is one route for both shells and for the showroom, so this file
 * starts with the one decision that matters:
 *
 *   • a session  → the live workspace below, reading the same tables the
 *                  browser reads, with the same controls on it;
 *   • no session → `ShowroomChatHub`, the fixture hub in `parent_screens.dart`,
 *                  because "Explore with demo data" has no school to read.
 *
 * ── What "the same controls" means ────────────────────────────────────────
 * `ChatWorkspace`/`ChatThread` on the web carry, between them: the four list
 * filters, global message search, mentions, starred, archived and scheduled
 * lists, per-thread notification preference, archive, block and hide; and in
 * a thread — reply, react, star, pin, forward, edit, delete-for-everyone,
 * report, read receipts, group info with its roster and three permission
 * switches, attachments, voice notes, saved replies, send-later, @mentions,
 * typing, presence and read ticks. Every one of them is here.
 *
 * The monitoring console (`/chat/monitor`) is here too, as its own screens
 * in `chat_monitor.dart`, reached from the hub's shortcut strip — STAFF only,
 * and only once `chat_monitored_conversations` says there is something to
 * watch. The chat settings screens (`/settings/chat-*`) are still web-only:
 * they are an administrator's desk, and this app has no settings shell.
 *
 * ── Where the menus went ─────────────────────────────────────────────────
 * A dropdown is a pointer idiom. Every kebab on the web becomes a bottom
 * sheet of labelled rows here (`_menu`), and every per-message hover strip
 * becomes a long-press on the bubble — which is also what every other
 * messenger on this phone does.
 * ========================================================================== */

final _app = AppState.I;

/// A name put inside a regular expression has to be read as letters, not as
/// syntax: "Ravi (office)" would otherwise open a group. Mirrors
/// `escapeRegExp` in `src/features/chat/mentions.ts`.
final _regExpSpecials = RegExp(r'[.*+?^${}()|[\]\\]');
String _escapeForRegExp(String value) =>
    value.replaceAllMapped(_regExpSpecials, (m) => '\\${m.group(0)}');

/// What a family is offered, versus what a desk is.
///
/// Mirrors the flags the web's two chat pages pass: a parent gets no
/// send-later queue, no voice note, no saved replies, no block, no group
/// creation and cannot take a thread off their own list — see
/// `AppState.isPortalRole` for why each.
///
/// ── Why this is NOT read off `isPortalRole` ──────────────────────────────
/// The web's parent build cannot drift: `/parent/chat` writes every
/// withholding flag as a literal in the page body. This one is derived, and a
/// derived answer has a third state the web does not — "nobody has said yet".
/// `isPortalRole` is false for an unknown role, so until the permission RPC
/// landed these caps came out as the STAFF set, and a parent whose first
/// sign-in met a dead network was handed the staff messenger including the
/// whole-school recipient picker. So it fails closed through
/// `chatTreatAsPortal` (see `chat_data.dart`), and every screen holding a set
/// re-derives it when permissions arrive.
class ChatCaps {
  const ChatCaps({
    required this.schedule,
    required this.voice,
    required this.savedReplies,
    required this.block,
    required this.hide,
    required this.curatedContacts,
    required this.broadcasts,
  });

  factory ChatCaps.forSession() {
    final portal = chatTreatAsPortal;
    return ChatCaps(
      schedule: !portal,
      voice: !portal,
      savedReplies: !portal,
      block: !portal,
      hide: !portal,
      curatedContacts: portal,
      broadcasts: !portal,
    );
  }

  final bool schedule, voice, savedReplies, block, hide, curatedContacts, broadcasts;

  /// Value equality, so a screen re-deriving its caps on every `AppState`
  /// notification can tell "the role finally landed" from the dozens of
  /// notifications that change nothing here, and only rebuild for the former.
  @override
  bool operator ==(Object other) =>
      other is ChatCaps &&
      other.schedule == schedule &&
      other.voice == voice &&
      other.savedReplies == savedReplies &&
      other.block == block &&
      other.hide == hide &&
      other.curatedContacts == curatedContacts &&
      other.broadcasts == broadcasts;

  @override
  int get hashCode =>
      Object.hash(schedule, voice, savedReplies, block, hide, curatedContacts, broadcasts);
}

/* ==========================================================================
 * Shared furniture
 * ========================================================================== */

void toast(BuildContext context, String text, {bool bad = false}) {
  if (!context.mounted) return;
  final c = context.sr;
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(
    content: Text(text),
    backgroundColor: bad ? c.tone[Tone.destructive] : null,
    duration: Duration(seconds: bad ? 6 : 3),
  ));
}

OutlineInputBorder _ob(SRColors c, Color color, {double width = 1}) => OutlineInputBorder(
      borderRadius: BorderRadius.circular(14),
      borderSide: BorderSide(color: color, width: width),
    );

InputDecoration fieldDeco(SRColors c, String hint, {Widget? prefix, Widget? suffix}) =>
    InputDecoration(
      hintText: hint,
      hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
      filled: true,
      fillColor: c.canvas,
      isDense: true,
      prefixIcon: prefix,
      suffixIcon: suffix,
      contentPadding: const EdgeInsets.symmetric(horizontal: 13, vertical: 13),
      border: _ob(c, c.hairline),
      enabledBorder: _ob(c, c.hairline),
      focusedBorder: _ob(c, c.brandSolid, width: 1.5),
    );

/// One row in a `_menu` sheet — the bottom-sheet twin of a `DropdownMenuItem`.
class MenuRow {
  const MenuRow(
    this.label, {
    required this.icon,
    this.onTap,
    this.danger = false,
    this.ticked = false,
    this.trailing,
    this.note,
  });

  final String label;
  final IconData icon;
  final VoidCallback? onTap;

  /// Destructive, and coloured as such — block, delete, remove.
  final bool danger;

  /// A chosen option in a group of them (the notification preference).
  final bool ticked;
  final String? trailing, note;
}

/// A sheet of labelled actions. Every web kebab arrives here.
Future<void> menuSheet(
  BuildContext context, {
  required String title,
  String? sub,
  required List<MenuRow> rows,
}) =>
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) {
        final c = ctx.sr;
        return SafeArea(
          top: false,
          child: Container(
            decoration: BoxDecoration(
              color: c.card,
              borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
            ),
            padding: const EdgeInsets.fromLTRB(12, 14, 12, 10),
            child: SingleChildScrollView(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Center(
                  child: Container(
                    width: 38,
                    height: 4,
                    decoration:
                        BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
                  ),
                ),
                const SizedBox(height: 14),
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 0, 8, 10),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w700)),
                    if (sub != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 2),
                        child: Text(sub,
                            style: TextStyle(fontSize: 12, color: c.muted)),
                      ),
                  ]),
                ),
                for (final r in rows)
                  Opacity(
                    opacity: r.onTap == null ? 0.45 : 1,
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: r.onTap == null
                          ? null
                          : () {
                              Navigator.of(ctx).pop();
                              r.onTap!();
                            },
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                        child: Row(children: [
                          Icon(r.icon,
                              size: 19,
                              color: r.danger ? c.tone[Tone.destructive] : c.muted),
                          const SizedBox(width: 13),
                          Expanded(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(r.label,
                                      style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w600,
                                        color: r.danger ? c.tone[Tone.destructive] : c.ink,
                                      )),
                                  if (r.note != null)
                                    Text(r.note!,
                                        style: TextStyle(fontSize: 11.5, color: c.faint)),
                                ]),
                          ),
                          if (r.trailing != null)
                            Text(r.trailing!,
                                style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700,
                                    color: c.brandInk)),
                          if (r.ticked) ...[
                            const SizedBox(width: 8),
                            Icon(Icons.check, size: 18, color: c.brandSolid),
                          ],
                        ]),
                      ),
                    ),
                  ),
                const SizedBox(height: 6),
              ]),
            ),
          ),
        );
      },
    );

/// The shell a sheet with its own content (a roster, a picker, a form) sits
/// in: the handle, a title, and a height that gets out of the keyboard's way.
Future<T?> contentSheet<T>(
  BuildContext context, {
  required String title,
  String? sub,
  required Widget Function(BuildContext, void Function(void Function())) builder,
  List<Widget> Function(BuildContext)? actions,
}) =>
    showModalBottomSheet<T>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) => _ContentSheet<T>(title: title, sub: sub, builder: builder, actions: actions),
    );

class _ContentSheet<T> extends StatefulWidget {
  const _ContentSheet({required this.title, this.sub, required this.builder, this.actions});
  final String title;
  final String? sub;
  final Widget Function(BuildContext, void Function(void Function())) builder;
  final List<Widget> Function(BuildContext)? actions;

  @override
  State<_ContentSheet<T>> createState() => _ContentSheetState<T>();
}

class _ContentSheetState<T> extends State<_ContentSheet<T>> {
  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final insets = MediaQuery.of(context).viewInsets.bottom;
    return Padding(
      padding: EdgeInsets.only(bottom: insets),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(widget.title,
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                if (widget.sub != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 3),
                    child: Text(widget.sub!,
                        style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
                  ),
              ]),
            ),
            GestureDetector(
              onTap: () => Navigator.of(context).pop(),
              child: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
          const SizedBox(height: 14),
          Flexible(child: SingleChildScrollView(child: widget.builder(context, setState))),
          if (widget.actions != null) ...[
            const SizedBox(height: 14),
            ...widget.actions!(context),
          ],
        ]),
      ),
    );
  }
}

/// Yes/no, for the two writes that cannot be taken back from this screen —
/// deleting a message for everyone, and blocking somebody.
Future<bool> confirmSheet(
  BuildContext context, {
  required String title,
  required String body,
  required String confirmLabel,
}) async {
  final answer = await showModalBottomSheet<bool>(
    context: context,
    backgroundColor: Colors.transparent,
    builder: (ctx) {
      final c = ctx.sr;
      return SafeArea(
        top: false,
        child: Container(
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
          ),
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 18),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Center(
              child: Container(
                width: 38,
                height: 4,
                decoration:
                    BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
              ),
            ),
            const SizedBox(height: 16),
            Align(
              alignment: Alignment.centerLeft,
              child: Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ),
            const SizedBox(height: 6),
            Align(
              alignment: Alignment.centerLeft,
              child: Text(body, style: TextStyle(fontSize: 13, height: 1.5, color: c.muted)),
            ),
            const SizedBox(height: 18),
            BrandButton(confirmLabel, onTap: () => Navigator.of(ctx).pop(true)),
            const SizedBox(height: 8),
            BrandButton('Not now', ghost: true, onTap: () => Navigator.of(ctx).pop(false)),
          ]),
        ),
      );
    },
  );
  return answer == true;
}

/// "Today", "Yesterday", or the date — one per run of messages from the same
/// day, from the LOCAL clock. Never from a UTC day boundary: in IST that
/// moves everything sent before 5:30am onto the day before.
String dayLabel(DateTime at) {
  final now = DateTime.now();
  final today = DateTime(now.year, now.month, now.day);
  final day = DateTime(at.year, at.month, at.day);
  final diff = today.difference(day).inDays;
  if (diff == 0) return 'Today';
  if (diff == 1) return 'Yesterday';
  if (diff < 7) return _weekday(day.weekday);
  return '${day.day} ${_month(day.month)}${day.year == today.year ? '' : ' ${day.year}'}';
}

String _weekday(int w) =>
    const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(w - 1).clamp(0, 6)];
String _month(int m) =>
    const ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
        [(m - 1).clamp(0, 11)];

/// 9:05 am — the clock on a bubble.
String clockOf(DateTime at) {
  final h24 = at.hour;
  final h = h24 % 12 == 0 ? 12 : h24 % 12;
  return '$h:${at.minute.toString().padLeft(2, '0')} ${h24 < 12 ? 'am' : 'pm'}';
}

/// What the list prints beside a thread: the clock today, the weekday this
/// week, the date before that.
String listStamp(DateTime? at) {
  if (at == null) return '';
  final now = DateTime.now();
  final day = DateTime(at.year, at.month, at.day);
  final today = DateTime(now.year, now.month, now.day);
  final diff = today.difference(day).inDays;
  if (diff == 0) return clockOf(at);
  if (diff == 1) return 'Yesterday';
  if (diff < 7) return _weekday(day.weekday);
  return '${day.day} ${_month(day.month)}';
}

/// "7 weeks ago" — for a last-seen line.
String relative(DateTime at) {
  final d = DateTime.now().difference(at);
  if (d.inMinutes < 1) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes} minute${d.inMinutes == 1 ? '' : 's'} ago';
  if (d.inHours < 24) return '${d.inHours} hour${d.inHours == 1 ? '' : 's'} ago';
  if (d.inDays < 7) return '${d.inDays} day${d.inDays == 1 ? '' : 's'} ago';
  final w = d.inDays ~/ 7;
  if (w < 9) return '$w week${w == 1 ? '' : 's'} ago';
  final mo = d.inDays ~/ 30;
  return '$mo month${mo == 1 ? '' : 's'} ago';
}

/// The glyph a group wears: a class, a department, a bus route, a broadcast
/// or a group somebody made by hand.
IconData groupGlyph(String? kind, {bool broadcast = false}) {
  if (broadcast) return Icons.campaign_outlined;
  return switch (kind) {
    'class' => Icons.school_outlined,
    'department' => Icons.apartment_outlined,
    'transport' => Icons.directions_bus_outlined,
    _ => Icons.groups_outlined,
  };
}

/// The avatar a row or a header shows — a person's initials, or a group's
/// glyph on the tinted tile the web gives it.
class ChatFace extends StatelessWidget {
  const ChatFace({
    super.key,
    required this.conv,
    this.size = 44,
    this.online = false,
  });

  final Conv conv;
  final double size;
  final bool online;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final face = conv.isGroup
        ? Container(
            width: size,
            height: size,
            decoration: BoxDecoration(
              color: c.toneBg[conv.group?.isBroadcast == true ? Tone.warning : Tone.brand],
              borderRadius: BorderRadius.circular(size * 0.3),
            ),
            child: Icon(
              groupGlyph(conv.group?.groupKind, broadcast: conv.group?.isBroadcast == true),
              size: size * 0.46,
              color: c.tone[conv.group?.isBroadcast == true ? Tone.warning : Tone.brand],
            ),
          )
        : Avatar(conv.initials, size: size, hueShift: conv.hueShift);
    if (!online) return face;
    return Stack(clipBehavior: Clip.none, children: [
      face,
      Positioned(
        right: -1,
        bottom: -1,
        child: Container(
          width: size * 0.28,
          height: size * 0.28,
          decoration: BoxDecoration(
            color: c.tone[Tone.success],
            shape: BoxShape.circle,
            border: Border.all(color: c.card, width: 2),
          ),
        ),
      ),
    ]);
  }
}

/* ==========================================================================
 * The route: live workspace, or the showroom's fixtures
 * ========================================================================== */

class ChatHubScreen extends StatelessWidget {
  const ChatHubScreen({super.key});

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: _app,
        // Decided on whether anybody is signed in on this phone, NOT on
        // whether a token is in hand this instant. A cold start restores its
        // session a beat after this route is first built, and offline it may
        // not restore at all — in both of those the person is signed in, and
        // handing them three hand-written fixture threads would be a lie
        // about their own school. The live hub says it is reconnecting
        // instead, and loads itself when the session lands.
        builder: (context, _) => _app.isShowroom ? const ShowroomChatHub() : const LiveChatHub(),
      );
}

/* ==========================================================================
 * The conversation list
 * ========================================================================== */

class LiveChatHub extends StatefulWidget {
  const LiveChatHub({super.key});

  @override
  State<LiveChatHub> createState() => _LiveChatHubState();
}

class _LiveChatHubState extends State<LiveChatHub> {
  final _search = TextEditingController();

  /// NOT `final`. This used to be computed once at construction, so a set
  /// derived before the role was known lived for the whole life of the
  /// screen — permissions arriving changed nothing, and leaving and
  /// re-entering chat was the only cure. `_onSession` re-derives it.
  ChatCaps _caps = ChatCaps.forSession();

  List<Conv> _convs = [];
  bool _loading = true;
  String? _error;

  /// 'all' · 'unread' · 'groups' · 'archived' — the web's four tabs.
  String _filter = 'all';
  String _q = '';

  List<SearchHit> _hits = [];
  int _hitTotal = 0;
  bool _searchingHits = false;
  Timer? _searchDebounce;

  Set<String> _online = {};
  Set<String> _blocked = {};
  bool _canGroups = false;
  int _queued = 0;

  /// How many conversations this login may watch as a monitor (0383/0384).
  /// Zero hides the Monitor shortcut; always zero for a family.
  int _monitorCount = 0;

  ChatListChannel? _live;

  /// A refresh already in flight. The list channel fires once per message in
  /// a busy group, and reloading the whole sidebar per row would be four
  /// round trips a second.
  bool _refreshing = false;
  Timer? _refreshDebounce;

  @override
  void initState() {
    super.initState();
    _load();
    _app.addListener(_onSession);
    _live = ChatListChannel(
      onMessage: (_) => _queueRefresh(),
      onConversation: _queueRefresh,
    )..start();
    _online = ChatPresence.instance.online;
    ChatPresence.instance.addListener(_onPresence);
  }

  void _onPresence(Set<String> ids) {
    if (!mounted) return;
    setState(() => _online = ids);
  }

  /// The token arrived — a cold start that restored, or a network that came
  /// back. Whatever this screen is showing is from before that.
  void _onSession() {
    if (!mounted) return;
    // Before anything else, and whether or not there is a session yet: this
    // is also the notification that says `loadPermissions()` answered, and
    // what this login may be offered is derived from that answer. Held fail
    // closed until it lands.
    final caps = ChatCaps.forSession();
    if (caps != _caps) {
      setState(() => _caps = caps);
      // The first pass ran as a family: no send-later queue was counted and
      // group creation was refused without asking. Re-read both.
      if (chatIsLive) _load(quiet: true);
    }
    if (!chatIsLive) return;
    if (_error != null || _convs.isEmpty) {
      _live?.start();
      _load(quiet: _convs.isNotEmpty);
    }
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _refreshDebounce?.cancel();
    _live?.stop();
    _app.removeListener(_onSession);
    ChatPresence.instance.removeListener(_onPresence);
    _search.dispose();
    super.dispose();
  }

  void _queueRefresh() {
    _refreshDebounce?.cancel();
    _refreshDebounce = Timer(const Duration(milliseconds: 600), () {
      if (mounted) _load(quiet: true);
    });
  }

  Future<void> _load({bool quiet = false}) async {
    // Signed in, but the token is not in hand: restoring at a cold start, or
    // waiting on a network. Saying so beats an empty list, which reads as a
    // school with no conversations in it.
    if (!chatIsLive) {
      setState(() {
        _loading = false;
        _error = _app.sessionOffline
            ? 'Still reconnecting — nobody has been signed out. Your conversations '
                'appear the moment the connection is back.'
            : 'Opening your session…';
      });
      return;
    }
    if (_refreshing) return;
    _refreshing = true;
    if (!quiet) setState(() => _loading = true);
    try {
      final convs = await listConversations();
      final blocked = await blockedProfileIds();
      final canGroups = await canCreateGroups();
      final queue = _caps.schedule ? await scheduledMessages() : const <Scheduled>[];
      if (!mounted) return;
      setState(() {
        _convs = convs;
        _blocked = blocked;
        _canGroups = canGroups;
        _queued = queue.length;
        _loading = false;
        _error = null;
      });
      // Off the list's own critical path: the shortcut appears when it lands.
      if (!_caps.curatedContacts) unawaited(_loadMonitorCount());
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = describeChatError(e);
      });
    } finally {
      _refreshing = false;
    }
  }

  Future<void> _loadMonitorCount() async {
    final n = await monitoredCount();
    if (mounted && n != _monitorCount) setState(() => _monitorCount = n);
  }

  Future<void> _openMonitor() async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MonitoredChatsScreen()));
    if (mounted) _load(quiet: true);
  }

  void _onQuery(String v) {
    setState(() => _q = v.trim());
    _searchDebounce?.cancel();
    final term = v.trim();
    if (term.length < 2) {
      setState(() {
        _hits = [];
        _hitTotal = 0;
        _searchingHits = false;
      });
      return;
    }
    // Names filter as you type, because that list is already here. What was
    // SAID is a server read, so it waits for the typing to stop.
    setState(() => _searchingHits = true);
    _searchDebounce = Timer(const Duration(milliseconds: 350), () async {
      final (hits, total) = await searchMessages(term);
      if (!mounted) return;
      setState(() {
        _hits = hits;
        _hitTotal = total;
        _searchingHits = false;
      });
    });
  }

  List<Conv> get _visible {
    final q = _q.toLowerCase();
    return [
      for (final conv in _convs)
        if (switch (_filter) {
          'unread' => conv.unreadCount > 0 && !conv.archived,
          'groups' => conv.isGroup && !conv.archived,
          'direct' => !conv.isGroup && !conv.archived,
          'archived' => conv.archived,
          _ => !conv.archived,
        })
          if (q.isEmpty ||
              conv.title.toLowerCase().contains(q) ||
              conv.subtitle.toLowerCase().contains(q) ||
              (conv.lastMessagePreview ?? '').toLowerCase().contains(q))
            conv,
    ];
  }

  int get _totalUnread => _convs.fold(0, (n, c) => n + (c.archived ? 0 : c.unreadCount));

  Future<void> _open(Conv conv, {String? atMessageId}) async {
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => LiveChatThread(conv: conv, anchorMessageId: atMessageId),
    ));
    if (mounted) _load(quiet: true);
  }

  Future<void> _openById(String conversationId, {String? atMessageId}) async {
    final conv = _convs.where((c) => c.id == conversationId).firstOrNull ??
        await getConversation(conversationId);
    if (!mounted || conv == null) return;
    await _open(conv, atMessageId: atMessageId);
  }

  /* ── starting something ─────────────────────────────────────────────── */

  Future<void> _newConversation() async {
    final person = await pickContact(context, curated: _caps.curatedContacts);
    if (person == null || !mounted) return;
    final (id, error) = await startConversation(person.id);
    if (!mounted) return;
    if (error != null || id == null) {
      toast(context, error ?? 'That conversation could not be opened.', bad: true);
      return;
    }
    await _load(quiet: true);
    if (!mounted) return;
    await _openById(id);
  }

  Future<void> _newGroup() async {
    final id = await newGroupSheet(context, broadcast: false);
    if (id == null || !mounted) return;
    await _load(quiet: true);
    if (!mounted) return;
    await _openById(id);
  }

  Future<void> _newBroadcast() async {
    final id = await newGroupSheet(context, broadcast: true);
    if (id == null || !mounted) return;
    await _load(quiet: true);
    if (!mounted) return;
    await _openById(id);
  }

  void _newMenu() {
    if (!_canGroups) {
      _newConversation();
      return;
    }
    menuSheet(context, title: 'Start something', rows: [
      MenuRow('New conversation', icon: Icons.person_add_alt, onTap: _newConversation),
      MenuRow('New group', icon: Icons.groups_outlined, onTap: _newGroup),
      if (_caps.broadcasts)
        MenuRow('New broadcast',
            icon: Icons.campaign_outlined,
            note: 'One-way — only you may post',
            onTap: _newBroadcast),
    ]);
  }

  void _optionsMenu() {
    menuSheet(context, title: 'Chat', rows: [
      MenuRow('Mentions', icon: Icons.alternate_email, onTap: () => _openFound(mentions: true)),
      MenuRow('Starred messages', icon: Icons.star_outline, onTap: () => _openFound(mentions: false)),
      MenuRow('Archived', icon: Icons.archive_outlined, onTap: () => setState(() => _filter = 'archived')),
      if (_caps.schedule)
        MenuRow('Scheduled messages',
            icon: Icons.schedule_send_outlined,
            trailing: _queued == 0 ? null : '$_queued',
            onTap: _openScheduled),
      if (_caps.savedReplies)
        MenuRow('Saved replies', icon: Icons.bolt_outlined, onTap: () async {
          await savedRepliesSheet(context, pick: false);
        }),
      if (!_caps.curatedContacts && _monitorCount > 0)
        MenuRow('Monitored chats',
            icon: Icons.visibility_outlined,
            note: 'Chats you supervise but are not in',
            trailing: '$_monitorCount',
            onTap: _openMonitor),
    ]);
  }

  Future<void> _openFound({required bool mentions}) async {
    final target = await foundMessagesSheet(context, mentions: mentions);
    if (target == null || !mounted) return;
    await _openById(target.$1, atMessageId: target.$2);
  }

  Future<void> _openScheduled() async {
    final target = await scheduledSheet(context);
    if (!mounted) return;
    await _load(quiet: true);
    if (target != null && mounted) await _openById(target);
  }

  /* ── one row's own menu ─────────────────────────────────────────────── */

  void _rowMenu(Conv conv) {
    final other = conv.other;
    final isBlocked = other != null && _blocked.contains(other.id);
    menuSheet(
      context,
      title: conv.title,
      sub: conv.subtitle,
      rows: [
        MenuRow('All notifications',
            icon: Icons.notifications_active_outlined,
            ticked: conv.notificationPreference == 'all',
            onTap: () => _setPreference(conv, 'all')),
        MenuRow('Mentions only',
            icon: Icons.alternate_email,
            ticked: conv.notificationPreference == 'mentions',
            onTap: () => _setPreference(conv, 'mentions')),
        MenuRow('Muted',
            icon: Icons.notifications_off_outlined,
            ticked: conv.notificationPreference == 'muted',
            onTap: () => _setPreference(conv, 'muted')),
        // Disabled when the SCHOOL archived it — a class group whose year has
        // passed. Archive writes `conversation_state`, which cannot move
        // `conversations.archived_at`, so an enabled item here would write a
        // row and leave the thread exactly where it was.
        MenuRow(
          conv.archivedBySchool
              ? 'Archived — past academic year'
              : conv.archived
                  ? 'Unarchive'
                  : 'Archive',
          icon: conv.archived ? Icons.unarchive_outlined : Icons.archive_outlined,
          onTap: conv.archivedBySchool
              ? null
              : () async {
                  final error = await setConversationState(conv.id, archived: !conv.archived);
                  if (!mounted) return;
                  if (error != null) toast(context, error, bad: true);
                  _load(quiet: true);
                },
        ),
        if (_caps.block && other != null)
          MenuRow(isBlocked ? 'Unblock ${other.fullName}' : 'Block ${other.fullName}',
              icon: Icons.block, danger: !isBlocked, onTap: () => _toggleBlock(other, isBlocked)),
        if (_caps.hide)
          MenuRow('Remove from my list',
              icon: Icons.delete_outline,
              danger: true,
              // Not "Delete". Nothing is deleted: the thread stays, the other
              // side keeps every message, and only this reader's own list
              // stops showing it — for good.
              note: 'The thread stays for everyone else, and does not come back',
              onTap: () async {
                final sure = await confirmSheet(
                  context,
                  title: 'Remove this thread from your list?',
                  body: 'Nothing is deleted — ${conv.title} keeps every message, and the school '
                      'can still write to you here. It simply stops appearing on your own list, '
                      'and there is no way to put it back.',
                  confirmLabel: 'Remove it',
                );
                if (!sure || !mounted) return;
                final error = await setConversationState(conv.id, hidden: true);
                if (!mounted) return;
                if (error != null) toast(context, error, bad: true);
                _load(quiet: true);
              }),
      ],
    );
  }

  Future<void> _setPreference(Conv conv, String pref) async {
    final error = await setConversationState(conv.id, notificationPreference: pref);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    setState(() {
      conv.notificationPreference = pref;
      conv.muted = pref == 'muted';
    });
    _load(quiet: true);
  }

  Future<void> _toggleBlock(ChatPerson other, bool isBlocked) async {
    final ok = isBlocked ||
        await confirmSheet(
          context,
          title: 'Block ${other.fullName}?',
          body: 'Neither of you will be able to send the other a message. Nothing already '
              'sent is removed, and you can undo this from the same menu.',
          confirmLabel: 'Block',
        );
    if (!ok || !mounted) return;
    final error = await setBlocked(other.id, !isBlocked);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    toast(context, isBlocked ? 'Unblocked ${other.fullName}' : 'Blocked ${other.fullName}');
    _load(quiet: true);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = _visible;
    final portal = _app.isPortalRole;

    return SRScaffold(
      header: Padding(
        padding: const EdgeInsets.fromLTRB(20, 10, 20, 2),
        child: Row(children: [
          GestureDetector(
            onTap: () => Navigator.of(context).maybePop(),
            child: Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(11),
                border: Border.all(color: c.hairline),
              ),
              child: Icon(Icons.chevron_left, size: 20, color: c.muted),
            ),
          ),
          const SizedBox(width: 12),
          const NavChip(glyph: 'chat', size: 40, radius: 13),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('Chat',
                  style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700, letterSpacing: -0.4)),
              Text(
                _loading
                    ? 'Opening your conversations…'
                    : _totalUnread > 0
                        ? '$_totalUnread unread'
                        : 'All caught up',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12.5, color: c.muted),
              ),
            ]),
          ),
          _headerButton(c, Icons.more_vert, _optionsMenu),
          const SizedBox(width: 7),
          _headerButton(c, Icons.add, _newMenu, filled: true),
        ]),
      ),
      dock: portal ? parentDock : staffDock,
      dockIndex: portal ? 2 : -1,
      children: [
        // ── search: names here, what was said from the server ──
        TextField(
          controller: _search,
          onChanged: _onQuery,
          style: const TextStyle(fontSize: 14),
          decoration: fieldDeco(
            c,
            'Search conversations and messages',
            prefix: Icon(Icons.search, size: 18, color: c.faint),
            suffix: _q.isEmpty
                ? null
                : GestureDetector(
                    onTap: () {
                      _search.clear();
                      _onQuery('');
                    },
                    child: Icon(Icons.close, size: 18, color: c.faint),
                  ),
          ),
        ),
        const SizedBox(height: 12),

        // ── shortcuts: what used to hide behind the kebab ──
        // The web keeps Mentions, Starred, Scheduled and Monitored chats in
        // the chat menu (⋮), and so does this screen; the tile row is extra.
        if (appOnlyExtras && _q.isEmpty) ...[
          _shortcuts(c),
          const SizedBox(height: 12),
        ],

        // ── the filters ──
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(children: [
            // The web's tabs: All, Unread, Archived. Direct and Groups are extra.
            for (final f in [
              'all',
              'unread',
              if (appOnlyExtras) ...['direct', 'groups'],
              'archived',
            ])
              Padding(padding: const EdgeInsets.only(right: 7), child: _tab(c, f)),
          ]),
        ),
        const SizedBox(height: 12),

        if (_error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Row(children: [
              Icon(Icons.wifi_off, size: 18, color: c.tone[Tone.destructive]),
              const SizedBox(width: 11),
              Expanded(
                child: Text(_error!,
                    style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              ),
              GestureDetector(
                onTap: _load,
                child: Text('Retry',
                    style: TextStyle(
                        fontSize: 12.5, fontWeight: FontWeight.w700, color: c.brandInk)),
              ),
            ]),
          )
        else if (_loading)
          const _ListSkeleton()
        else if (shown.isEmpty)
          _emptyState(c)
        else ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
            child: Row(children: [
              Expanded(
                child: KLabel(switch (_filter) {
                  'unread' => 'Unread',
                  'direct' => 'Direct chats',
                  'groups' => 'Groups',
                  'archived' => 'Archived',
                  _ => _q.isEmpty ? 'Recent conversations' : 'Matching conversations',
                }),
              ),
              Text('${shown.length}', style: TextStyle(fontSize: 11, color: c.faint)),
            ]),
          ),
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
            child: Column(children: [
              for (final (i, conv) in shown.indexed) ...[
                if (i > 0) Container(height: 1, color: c.hairline.withValues(alpha: 0.7)),
                _row(c, conv),
              ],
            ]),
          ),
          Padding(
            padding: const EdgeInsets.only(top: 9),
            child: Center(
              child: Text('Long-press a conversation for its options',
                  style: TextStyle(fontSize: 11, color: c.faint)),
            ),
          ),
        ],

        // ── what was SAID, under the names: the common question first ──
        if (_q.length >= 2) ...[
          const SizedBox(height: 14),
          _hitList(c),
        ],
        const SizedBox(height: 10),
      ],
    );
  }

  Widget _headerButton(SRColors c, IconData icon, VoidCallback onTap, {bool filled = false}) =>
      GestureDetector(
        onTap: onTap,
        child: Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            color: filled ? null : c.card,
            gradient: filled ? LinearGradient(colors: [c.brandSolid, c.brandSolid2]) : null,
            borderRadius: BorderRadius.circular(11),
            border: Border.all(color: filled ? Colors.transparent : c.hairline),
          ),
          child: Icon(icon, size: 19, color: filled ? Colors.white : c.muted),
        ),
      );

  Widget _tab(SRColors c, String value) {
    final active = _filter == value;
    final badge = value == 'unread' && _totalUnread > 0 ? _totalUnread : 0;
    final (label, icon) = switch (value) {
      'unread' => ('Unread', Icons.mark_chat_unread_outlined),
      'direct' => ('Direct', Icons.person_outline),
      'groups' => ('Groups', Icons.groups_outlined),
      'archived' => ('Archived', Icons.archive_outlined),
      _ => ('All', Icons.forum_outlined),
    };
    return GestureDetector(
      onTap: () => setState(() => _filter = value),
      behavior: HitTestBehavior.opaque,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: active ? c.brandSolid : c.card,
          borderRadius: BorderRadius.circular(99),
          border: Border.all(color: active ? c.brandSolid : c.hairline),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 14, color: active ? Colors.white : c.muted),
          const SizedBox(width: 5),
          Text(
            label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: active ? Colors.white : c.muted,
            ),
          ),
          if (badge > 0) ...[
            const SizedBox(width: 5),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                  color: active ? Colors.white : c.brandSolid,
                  borderRadius: BorderRadius.circular(99)),
              child: Text(badge > 99 ? '99+' : '$badge',
                  style: TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w700,
                      color: active ? c.brandSolid : Colors.white)),
            ),
          ],
        ]),
      ),
    );
  }

  /// One tap to the lists that used to sit behind the kebab. A family gets
  /// Mentions and Starred; staff add Scheduled, and Monitor once there is
  /// something to watch.
  Widget _shortcuts(SRColors c) {
    final tiles = <Widget>[
      _shortcut(c, Icons.alternate_email, 'Mentions', Tone.brand,
          onTap: () => _openFound(mentions: true)),
      _shortcut(c, Icons.star_outline_rounded, 'Starred', Tone.warning,
          onTap: () => _openFound(mentions: false)),
      if (_caps.schedule)
        _shortcut(c, Icons.schedule_send_outlined, 'Scheduled', Tone.info,
            count: _queued, onTap: _openScheduled),
      if (!_caps.curatedContacts && _monitorCount > 0)
        _shortcut(c, Icons.visibility_outlined, 'Monitor', Tone.success,
            count: _monitorCount, onTap: _openMonitor),
    ];
    return Row(children: [
      for (final (i, t) in tiles.indexed) ...[
        if (i > 0) const SizedBox(width: 8),
        Expanded(child: t),
      ],
    ]);
  }

  Widget _shortcut(SRColors c, IconData icon, String label, Tone tone,
          {int count = 0, required VoidCallback onTap}) =>
      GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 10),
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: c.cardLine),
          ),
          child: Column(children: [
            Stack(clipBehavior: Clip.none, children: [
              Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: c.toneBg[tone],
                  borderRadius: BorderRadius.circular(11),
                ),
                child: Icon(icon, size: 18, color: c.tone[tone]),
              ),
              if (count > 0)
                Positioned(
                  right: -8,
                  top: -6,
                  child: Container(
                    constraints: const BoxConstraints(minWidth: 18),
                    padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                    decoration: BoxDecoration(
                      color: c.tone[tone],
                      borderRadius: BorderRadius.circular(99),
                      border: Border.all(color: c.card, width: 1.5),
                    ),
                    child: Text(count > 99 ? '99+' : '$count',
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                            fontSize: 9, fontWeight: FontWeight.w800, color: Colors.white)),
                  ),
                ),
            ]),
            const SizedBox(height: 6),
            Text(label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: c.ink)),
          ]),
        ),
      );

  Widget _row(SRColors c, Conv conv) {
    final unread = conv.unreadCount;
    final online = conv.other != null && _online.contains(conv.other!.id);
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => _open(conv),
      onLongPress: () => _rowMenu(conv),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(children: [
          ChatFace(conv: conv, online: online),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                  child: Text(conv.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: unread > 0 ? FontWeight.w700 : FontWeight.w600,
                      )),
                ),
                const SizedBox(width: 8),
                Text(listStamp(conv.lastMessageAt),
                    style: TextStyle(fontSize: 11, color: unread > 0 ? c.brandInk : c.faint)),
              ]),
              if (conv.subtitle.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 1),
                  child: Text(conv.subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 11.5, fontWeight: FontWeight.w600, color: c.brandInk)),
                ),
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Row(children: [
                  if (conv.muted) ...[
                    Icon(Icons.notifications_off_outlined, size: 12, color: c.faint),
                    const SizedBox(width: 4),
                  ] else if (conv.notificationPreference == 'mentions') ...[
                    Icon(Icons.alternate_email, size: 12, color: c.faint),
                    const SizedBox(width: 4),
                  ],
                  Expanded(
                    child: Text(
                      stripMentions(conv.lastMessagePreview) == ''
                          ? 'No messages yet'
                          : stripMentions(conv.lastMessagePreview),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: unread > 0 ? FontWeight.w600 : FontWeight.w400,
                        color: unread > 0 ? c.ink : c.muted,
                      ),
                    ),
                  ),
                  if (unread > 0) ...[
                    const SizedBox(width: 8),
                    Container(
                      constraints: const BoxConstraints(minWidth: 19),
                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(
                          color: c.brandSolid, borderRadius: BorderRadius.circular(99)),
                      child: Text(unread > 99 ? '99+' : '$unread',
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                              fontSize: 10, fontWeight: FontWeight.w700, color: Colors.white)),
                    ),
                  ],
                ]),
              ),
            ]),
          ),
          GestureDetector(
            onTap: () => _rowMenu(conv),
            child: Padding(
              padding: const EdgeInsets.only(left: 6),
              child: Icon(Icons.more_vert, size: 18, color: c.faint),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _hitList(SRColors c) {
    if (_searchingHits) {
      return SRCard(
        child: Row(children: [
          SizedBox(
            width: 15,
            height: 15,
            child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
          ),
          const SizedBox(width: 12),
          Text('Searching every message you can see…',
              style: TextStyle(fontSize: 12.5, color: c.muted)),
        ]),
      );
    }
    if (_hits.isEmpty) {
      return SRCard(
        child: Row(children: [
          Icon(Icons.search_off, size: 18, color: c.faint),
          const SizedBox(width: 11),
          Expanded(
            child: Text('No message says “$_q”.',
                style: TextStyle(fontSize: 12.5, color: c.muted)),
          ),
        ]),
      );
    }
    return SRCard(
      padding: const EdgeInsets.fromLTRB(16, 13, 16, 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: KLabel('In messages')),
          Text(
            _hitTotal > _hits.length
                ? '${_hits.length} of $_hitTotal'
                : '${_hits.length} found',
            style: TextStyle(fontSize: 11, color: c.faint),
          ),
        ]),
        const SizedBox(height: 6),
        for (final hit in _hits)
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () => _openById(hit.conversationId, atMessageId: hit.messageId),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 9),
              child: Row(children: [
                Icon(hit.kind == 'group' ? Icons.groups_outlined : Icons.person_outline,
                    size: 16, color: c.faint),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(
                        child: Text('${hit.conversationName} · ${hit.senderName}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      ),
                      Text(listStamp(hit.createdAt),
                          style: TextStyle(fontSize: 10.5, color: c.faint)),
                    ]),
                    Text(stripMentions(hit.body),
                        maxLines: 2,
                        style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
                  ]),
                ),
              ]),
            ),
          ),
      ]),
    );
  }

  Widget _emptyState(SRColors c) {
    final (icon, title, body) = switch (_filter) {
      'unread' => (Icons.mark_email_read_outlined, 'Nothing unread', 'Every message has been read.'),
      'groups' => (
          Icons.groups_outlined,
          'No groups yet',
          _canGroups
              ? 'A group is made from the + above — a name, and who is in it.'
              : 'Your school has not put you in one.'
        ),
      'archived' => (Icons.archive_outlined, 'Nothing archived', 'Archived threads collect here.'),
      'direct' => (
          Icons.person_outline,
          'No direct chats yet',
          _caps.curatedContacts
              ? 'Start one from + above with a teacher, the principal or the office.'
              : 'Start one from + above.'
        ),
      _ => _q.isNotEmpty
          ? (Icons.search_off, 'No conversation says “$_q”', 'Searched every name on your list.')
          : (
              Icons.chat_bubble_outline,
              'No conversations yet',
              // The sentence has to describe the picker that will actually
              // open, which is `curatedContacts` and not the raw role — they
              // disagree while the role is unknown.
              _caps.curatedContacts
                  ? 'Start one from + above — your child’s teachers, the principal and the office are on the list.'
                  : 'Start one from + above.'
            ),
    };
    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 28),
      child: Column(children: [
        Icon(icon, size: 32, color: c.faint),
        const SizedBox(height: 11),
        Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
        const SizedBox(height: 5),
        Text(body,
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
      ]),
    );
  }
}

class _ListSkeleton extends StatelessWidget {
  const _ListSkeleton();

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Column(children: [
        for (var i = 0; i < 4; i++)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 11),
            child: Row(children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(color: c.canvas, shape: BoxShape.circle),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Container(
                    height: 11,
                    width: 140,
                    decoration: BoxDecoration(
                        color: c.canvas, borderRadius: BorderRadius.circular(99)),
                  ),
                  const SizedBox(height: 7),
                  Container(
                    height: 9,
                    decoration: BoxDecoration(
                        color: c.canvas, borderRadius: BorderRadius.circular(99)),
                  ),
                ]),
              ),
            ]),
          ),
      ]),
    );
  }
}

/* ==========================================================================
 * One conversation
 * ========================================================================== */

/// The six a tap should cover. Anything else comes from the full grid.
const quickEmoji = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/// A hand-rolled grid rather than a picker package: a school messenger needs
/// a reaction, not every glyph in Unicode, and the web's picker surface is
/// one `frimousse` component that has no Flutter twin.
const emojiGrid = [
  '👍', '👎', '❤️', '🎉', '😂', '😅', '😊', '😍',
  '🤩', '😇', '🙏', '👏', '💪', '🔥', '⭐', '✅',
  '❗', '❓', '😮', '😢', '😡', '😴', '🤔', '🤝',
  '📚', '✏️', '🎒', '🏫', '🏆', '🎨', '⚽', '🎵',
  '🕐', '📅', '📎', '💰', '🚌', '🍎', '💊', '☀️',
];

class LiveChatThread extends StatefulWidget {
  const LiveChatThread({super.key, required this.conv, this.anchorMessageId});

  final Conv conv;

  /// A message to open ON — a search hit, a starred line, an @mention.
  final String? anchorMessageId;

  @override
  State<LiveChatThread> createState() => _LiveChatThreadState();
}

class _LiveChatThreadState extends State<LiveChatThread> {
  final _input = TextEditingController();
  final _scroll = ScrollController();

  /// NOT `final` — see `_LiveChatHubState._caps`. A thread opened before the
  /// role was known kept the fail-closed set for ever otherwise, so the voice
  /// note and send-later tools never came back for a teacher.
  ChatCaps _caps = ChatCaps.forSession();
  final _picker = ImagePicker();
  final _player = AudioPlayer();
  AudioRecorder? _recorder;

  late Conv _conv;

  List<Msg> _msgs = [];
  List<Msg> _pinned = [];
  Map<String, String> _names = {};
  List<GroupMember> _members = [];

  bool _loading = true;
  bool _loadingOlder = false;
  bool _hasMore = false;
  String? _error;

  Msg? _replyTo;
  Msg? _editing;
  PendingFile? _pending;
  final List<MentionRef> _mentionEntries = [];

  /// The `@…` being typed: where it starts in the field, and what has been
  /// typed since. Groups only — a dm has nobody to disambiguate.
  int? _mentionStart;
  String _mentionQuery = '';

  Set<String> _online = {};
  Set<String> _blocked = {};
  bool _otherTyping = false;
  Timer? _typingClear;

  bool _sending = false;
  bool _recording = false;
  Duration _recorded = Duration.zero;
  Timer? _recordTick;

  String? _playing;
  bool _showJump = false;

  /// How many messages have landed since the reader scrolled away from the
  /// bottom. Mirrors the web's `unseenCount`: a bare down-arrow does not tell
  /// somebody halfway up a long thread whether anything is waiting.
  int _unseen = 0;

  /// Messages this device is still holding for this thread — see
  /// [ChatOutbox]. Drives the composer's amber strip.
  int _queued = 0;

  /// The message a search hit opened on, flashed once so the eye finds it.
  String? _highlight;
  final _anchorKeys = <String, GlobalKey>{};

  ChatThreadChannel? _live;

  /// Watches for the app coming back to the foreground. A thread stays
  /// mounted and its `messages:<id>` channel stays subscribed in a pocket, so
  /// this is the only thing that knows the difference between a message
  /// arriving and somebody seeing it.
  AppLifecycleListener? _lifecycle;

  bool get _isGroup => _conv.isGroup;
  bool get _iAmAdmin =>
      _members.any((m) => m.id == _app.session?.user.id && m.isAdmin);

  /// Whether the composer may post at all. An admins-only group still lets an
  /// admin write; RLS is the real gate either way.
  bool get _canSend =>
      !_isGroup || _conv.group?.sendPolicy == 'everyone' || _iAmAdmin;

  @override
  void initState() {
    super.initState();
    _conv = widget.conv;
    _scroll.addListener(_onScroll);
    _load();
    _live = ChatThreadChannel(
      _conv.id,
      onInsert: _onLiveInsert,
      onUpdate: _onLiveUpdate,
      onReaction: _onLiveReaction,
      onTyping: _onLiveTyping,
      onRejoin: _catchUp,
    )..start();
    _online = ChatPresence.instance.online;
    ChatPresence.instance.addListener(_onPresence);
    _app.addListener(_onAppState);
    // Being picked up again is what turns a message that merely ARRIVED into
    // one that was read — see `_markReadIfLookedAt`.
    _lifecycle = AppLifecycleListener(onResume: _onResume);
    // While this thread is on screen, an arriving message is drawn here
    // rather than announced over the top of itself.
    _app.openChatConversationId = _conv.id;
  }

  /// Permissions landed (or the account changed): re-derive what this login
  /// is offered, because the set this screen was built with was the
  /// fail-closed one if the role was not known yet.
  void _onAppState() {
    if (!mounted) return;
    final caps = ChatCaps.forSession();
    if (caps != _caps) setState(() => _caps = caps);
  }

  void _onPresence(Set<String> ids) {
    if (!mounted) return;
    setState(() => _online = ids);
  }

  @override
  void dispose() {
    if (_app.openChatConversationId == _conv.id) _app.openChatConversationId = null;
    _typingClear?.cancel();
    _recordTick?.cancel();
    _live?.stop();
    _lifecycle?.dispose();
    _app.removeListener(_onAppState);
    ChatPresence.instance.removeListener(_onPresence);
    _recorder?.dispose();
    _player.dispose();
    _scroll.dispose();
    _input.dispose();
    super.dispose();
  }

  /* ── reads ───────────────────────────────────────────────────────────── */

  Future<void> _load() async {
    try {
      final page = widget.anchorMessageId == null
          ? await loadMessages(_conv.id)
          : await messagesAround(_conv.id, widget.anchorMessageId!);
      final pinned = await pinnedMessages(_conv.id);
      final names = await senderNames(_conv.id, page.messages.map((m) => m.senderId));
      final members = _isGroup ? await groupMembers(_conv.id) : <GroupMember>[];
      final blocked = await blockedProfileIds();
      if (!mounted) return;
      setState(() {
        _msgs = page.messages;
        _hasMore = page.hasMore;
        _pinned = pinned;
        _names = names;
        _members = members;
        _blocked = blocked;
        _loading = false;
        _error = null;
        _highlight = page.anchorFound ? widget.anchorMessageId : null;
      });
      // Opening a thread is what clears its badge, and what tells the other
      // side their message arrived. Two separate writes because arriving and
      // being read are different events.
      await markDelivered(_conv.id);
      await _markReadIfLookedAt();
      if (_highlight != null) _scrollToHighlight();
      // Whatever a previous visit — or a previous RUN of the app — could not
      // send. Last, so a replay cannot delay the history being drawn.
      await _flushOutbox();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = describeChatError(e);
      });
    }
  }

  Future<void> _loadOlder() async {
    if (_loadingOlder || !_hasMore || _msgs.isEmpty) return;
    setState(() => _loadingOlder = true);
    try {
      final page = await loadMessages(_conv.id, before: _msgs.first.createdAt);
      if (!mounted) return;
      final names = await senderNames(_conv.id, page.messages.map((m) => m.senderId));
      if (!mounted) return;
      setState(() {
        _msgs = [...page.messages, ..._msgs];
        _hasMore = page.hasMore;
        _names = {..._names, ...names};
        _loadingOlder = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _loadingOlder = false);
      toast(context, describeChatError(e), bad: true);
    }
  }

  /// Stamp `read_at` — but only if there is somebody in front of the screen.
  ///
  /// The web gates both of its receipt paths on `document.visibilityState ===
  /// 'visible'`, and stamps DELIVERED unconditionally; this is the phone's
  /// twin of that line. Without it a thread left open in a pocket stamped
  /// every message that arrived all morning as read — the live channel stays
  /// subscribed while the app is paused — and `mark_conversation_read` writes
  /// the very column the sender's blue double tick renders from. A teacher on
  /// the web, where read means read, would reasonably stop chasing "your
  /// child has a temperature, please collect".
  ///
  /// `resumed` is the bar, matching the rest of the app
  /// (`AppState._raise`'s tray-or-banner decision). A null state means the
  /// engine has not reported one yet, which only happens while the app is
  /// starting up — in front, by definition.
  Future<void> _markReadIfLookedAt() async {
    final state = WidgetsBinding.instance.lifecycleState;
    if (state != null && state != AppLifecycleState.resumed) return;
    await markRead(_conv.id);
  }

  /// Picked up again, with this thread still on screen.
  ///
  /// Two things are owed. Realtime never replays, so whatever landed while
  /// the socket was asleep has to be asked for — the web runs its catch-up on
  /// the tab becoming visible for the same reason. And anything that arrived
  /// while the app was in a pocket was drawn but deliberately NOT stamped
  /// read; now it has been seen, so it is stamped. Without the second half a
  /// backgrounded arrival would have stayed unread for ever, which is the
  /// opposite lie.
  void _onResume() {
    if (!mounted) return;
    unawaited(_catchUp());
    if (_msgs.any((m) => !m.mine && m.readAt == null)) {
      unawaited(markRead(_conv.id));
    }
  }

  /// Everything said while the socket was away.
  Future<void> _catchUp() async {
    final newest = _msgs.where((m) => !m.isLocal).toList();
    if (newest.isEmpty) {
      _load();
      return;
    }
    final page = await messagesSince(_conv.id, newest.last.createdAt);
    if (!mounted || page.messages.isEmpty) return;
    setState(() {
      for (final m in page.messages) {
        _merge(m);
      }
    });
    await _markReadIfLookedAt();
  }

  /* ── live ────────────────────────────────────────────────────────────── */

  /// Merges one message over whatever is on screen.
  ///
  /// NOT an append, and not a bail-if-present either. By the time a send
  /// returns, this device very often already holds the row — its own
  /// optimistic bubble, and usually the Realtime echo on top of it, which
  /// carries the `messages` row ALONE. A plain replace would strand the
  /// attachment; a plain "already there" would too.
  void _merge(Msg incoming) {
    final byToken = incoming.clientToken == null
        ? -1
        : _msgs.indexWhere((m) => m.clientToken != null && m.clientToken == incoming.clientToken);
    final byId = _msgs.indexWhere((m) => m.id == incoming.id);
    final at = byId >= 0 ? byId : byToken;
    if (at < 0) {
      _msgs = [..._msgs, incoming];
      _msgs.sort((a, b) => a.createdAt.compareTo(b.createdAt));
      return;
    }
    final existing = _msgs[at];
    existing.body = incoming.body ?? existing.body;
    existing.deliveredAt = incoming.deliveredAt ?? existing.deliveredAt;
    existing.readAt = incoming.readAt ?? existing.readAt;
    existing.editedAt = incoming.editedAt ?? existing.editedAt;
    existing.deletedAt = incoming.deletedAt ?? existing.deletedAt;
    existing.pinnedAt = incoming.pinnedAt;
    existing.linkPreview = incoming.linkPreview ?? existing.linkPreview;
    if (incoming.attachments.isNotEmpty) existing.attachments = incoming.attachments;
    if (incoming.replyPreview != null) existing.replyPreview = incoming.replyPreview;
    if (incoming.reactions.isNotEmpty) existing.reactions = incoming.reactions;
    if (existing.isLocal && !incoming.isLocal) {
      // The committed row replaces the local stand-in, keeping everything
      // hydrated above.
      _msgs[at] = Msg(
        id: incoming.id,
        conversationId: incoming.conversationId,
        senderId: incoming.senderId,
        body: existing.body,
        createdAt: incoming.createdAt,
        deliveredAt: existing.deliveredAt,
        readAt: existing.readAt,
        replyToId: incoming.replyToId,
        isForwarded: incoming.isForwarded,
        editedAt: existing.editedAt,
        deletedAt: existing.deletedAt,
        pinnedAt: existing.pinnedAt,
        linkPreview: existing.linkPreview,
        clientToken: incoming.clientToken,
        isMonitorNote: incoming.isMonitorNote,
        attachments: existing.attachments,
        replyPreview: existing.replyPreview,
        starred: existing.starred,
        reactions: existing.reactions,
      );
    } else {
      existing.sending = Sending.done;
      existing.failure = null;
    }
  }

  Future<void> _onLiveInsert(Map<String, dynamic> row) async {
    final incoming = Msg.fromRow(row);

    /*
     * Painted from the PAYLOAD first, hydrated second.
     *
     * This used to await `getMessage(...)` — a full re-read with its
     * attachments, reply quote and reaction tallies — before any `setState`,
     * so on a slow connection the phone's thread visibly lagged the browser's
     * by that whole round trip. That is the "it doesn't update until I
     * reload" complaint, and the web fixed it in exactly this order (see
     * `onInsert` in `chat-thread.tsx`). `_merge` is written to take the thin
     * row and then the fat one: the socket row has no attachments, and a
     * second merge fills them in place rather than replacing the bubble.
     */
    setState(() {
      _merge(incoming);
      // Arrived under somebody who is reading further up. The web answers
      // this with "N new messages" on the jump button rather than a bare
      // arrow, so the reader knows whether to bother.
      if (!incoming.mine && _showJump) _unseen += 1;
    });

    final hydrated = await getMessage(incoming.id) ?? incoming;
    if (!mounted) return;
    setState(() => _merge(hydrated));
    if (!hydrated.mine) {
      // Delivered is unconditional, read is not — the web draws the same
      // line, and a phone in a pocket is the web's hidden tab.
      await markDelivered(_conv.id);
      await _markReadIfLookedAt();
      if (!_names.containsKey(hydrated.senderId)) {
        final names = await senderNames(_conv.id, [hydrated.senderId]);
        if (mounted) setState(() => _names = {..._names, ...names});
      }
    }
    if (hydrated.pinnedAt != null) _refreshPinned();
  }

  Future<void> _onLiveUpdate(Map<String, dynamic> row) async {
    final incoming = Msg.fromRow(row);
    final had = _msgs.any((m) => m.id == incoming.id && m.pinnedAt != null);
    final hydrated = await getMessage(incoming.id) ?? incoming;
    if (!mounted) return;
    setState(() => _merge(hydrated));
    if (had || hydrated.pinnedAt != null) _refreshPinned();
  }

  Future<void> _onLiveReaction(String messageId) async {
    final reactions = await messageReactions(messageId);
    if (!mounted) return;
    setState(() {
      for (final m in _msgs) {
        if (m.id == messageId) m.reactions = reactions;
      }
    });
  }

  void _onLiveTyping() {
    if (!mounted) return;
    setState(() => _otherTyping = true);
    _typingClear?.cancel();
    _typingClear = Timer(const Duration(seconds: 3), () {
      if (mounted) setState(() => _otherTyping = false);
    });
  }

  Future<void> _refreshPinned() async {
    final pinned = await pinnedMessages(_conv.id);
    if (mounted) setState(() => _pinned = pinned);
  }

  /* ── scrolling ───────────────────────────────────────────────────────── */

  void _onScroll() {
    if (!_scroll.hasClients) return;
    final p = _scroll.position;
    // Reversed list: the TOP of the history is the far end of the extent.
    if (p.pixels > p.maxScrollExtent - 240) _loadOlder();
    final show = p.pixels > 420;
    if (show != _showJump) {
      setState(() {
        _showJump = show;
        // Back at the bottom: everything that arrived has now been scrolled
        // past, so the tally starts again rather than carrying a number the
        // reader has already seen.
        if (!show) _unseen = 0;
      });
    }
  }

  void _toLatest() {
    if (!_scroll.hasClients) return;
    if (_unseen != 0) setState(() => _unseen = 0);
    _scroll.animateTo(0, duration: const Duration(milliseconds: 280), curve: Curves.easeOut);
  }

  void _scrollToHighlight() {
    final id = _highlight;
    if (id == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final key = _anchorKeys[id];
      final ctx = key?.currentContext;
      if (ctx != null) {
        Scrollable.ensureVisible(ctx, alignment: 0.4, duration: const Duration(milliseconds: 300));
      }
      // The flash is a pointer, not a state — it clears itself.
      Timer(const Duration(seconds: 3), () {
        if (mounted) setState(() => _highlight = null);
      });
    });
  }

  /* ── composing ───────────────────────────────────────────────────────── */

  void _onInputChanged(String value) {
    _live?.notifyTyping();
    if (_caps.savedReplies && value == '/') {
      // The web's `/` shortcut opens the school's saved replies. One
      // character, the same meaning.
      _openSavedReplies();
    }
    if (!_isGroup) return;
    final caret = _input.selection.baseOffset;
    final at = caret < 0 ? value.length : caret;
    final start = _findMentionStart(value, at);
    setState(() {
      _mentionStart = start;
      _mentionQuery = start == null ? '' : value.substring(start + 1, at);
    });
  }

  /// Where the `@` the caret is inside begins, or null if it is not inside
  /// one. A space ends a mention; so does the start of the line.
  int? _findMentionStart(String value, int caret) {
    for (var i = caret - 1; i >= 0; i--) {
      final ch = value[i];
      if (ch == '@') {
        if (i == 0 || value[i - 1].trim().isEmpty) return i;
        return null;
      }
      if (ch.trim().isEmpty) return null;
    }
    return null;
  }

  List<GroupMember> get _mentionCandidates {
    if (_mentionStart == null) return const [];
    final q = _mentionQuery.toLowerCase();
    final uid = _app.session?.user.id;
    return [
      for (final m in _members)
        if (m.id != uid && (q.isEmpty || m.fullName.toLowerCase().contains(q))) m,
    ].take(6).toList();
  }

  void _pickMention(GroupMember person) {
    final start = _mentionStart;
    if (start == null) return;
    final value = _input.text;
    final caret = _input.selection.baseOffset < 0 ? value.length : _input.selection.baseOffset;
    // The field only ever holds plain `@Name`; the token is rebuilt from the
    // entry list at send time. Typing the raw `@[Name](uuid)` at somebody is
    // not a composer.
    final next = '${value.substring(0, start)}@${person.fullName} ${value.substring(caret)}';
    final at = start + person.fullName.length + 2;
    _input.value = TextEditingValue(
      text: next,
      selection: TextSelection.collapsed(offset: at),
    );
    setState(() {
      _mentionStart = null;
      _mentionQuery = '';
      if (!_mentionEntries.any((e) => e.id == person.id)) {
        _mentionEntries.add(MentionRef(person.fullName, person.id));
      }
    });
  }

  /// Rebuilds `@[Name](uuid)` tokens from the plain text, longest name first
  /// so "Ravi Kulkarni" wins over a "Ravi" also mentioned in the same line.
  ///
  /// ── Why one regex with a word boundary, and not a replaceAll per name ───
  /// This used to walk the names doing `out.replaceAll('@$name', …)`, which
  /// has no notion of where a name ENDS. With "Ravi" picked from the
  /// autocomplete and the word `@Ravindra` also typed as plain text, the
  /// stored body became `@[Ravi](uuid)ndra`: a `message_mentions` row for the
  /// wrong person — so the wrong person's Mentions list and the wrong
  /// person's mention-only notification — and a mangled sentence on both
  /// surfaces. `resolveMentionEntries` on the web has carried the trailing
  /// `(?![\w])` for exactly this; this is that boundary.
  String _withMentionTokens(String text) {
    if (_mentionEntries.isEmpty) return text;
    final byName = <String, String>{for (final e in _mentionEntries) e.name: e.id};
    final names = byName.keys.toList()..sort((a, b) => b.length.compareTo(a.length));
    final pattern = RegExp('@(${names.map(_escapeForRegExp).join('|')})(?![\\w])');
    return text.replaceAllMapped(pattern, (m) {
      final name = m.group(1)!;
      return mentionToken(name, byName[name]!);
    });
  }

  Future<void> _send() async {
    final editing = _editing;
    if (editing != null) {
      await _commitEdit(editing);
      return;
    }
    final raw = _input.text.trim();
    final file = _pending;
    if (raw.isEmpty && file == null) return;
    if (_sending) return;

    final body = _withMentionTokens(raw);
    final token = newClientToken();
    final replyTo = _replyTo;

    // The bubble goes up before the network is touched. A composer that
    // clears only once the server answers reads as a dropped message on a
    // slow connection.
    final local = Msg(
      id: 'local:$token',
      conversationId: _conv.id,
      senderId: _app.session?.user.id ?? '',
      body: body.isEmpty ? null : body,
      createdAt: DateTime.now(),
      replyToId: replyTo?.id,
      clientToken: token,
      sending: Sending.pending,
      replyPreview: replyTo == null
          ? null
          : ReplyPreview(id: replyTo.id, body: replyTo.body, senderId: replyTo.senderId),
      attachments: const [],
    );

    setState(() {
      _msgs = [..._msgs, local];
      _input.clear();
      _pending = null;
      _replyTo = null;
      _mentionEntries.clear();
      _mentionStart = null;
      _sending = true;
      if (file != null) _outgoingFiles[token] = file;
    });
    _toLatest();

    // Written down BEFORE the network is touched, so the sentence survives
    // the screen being popped, the app being killed and the phone running out
    // of battery — see `ChatOutbox`. Text only: a file cannot be queued, so a
    // send carrying one stays a this-screen-only affair.
    if (file == null) {
      await ChatOutbox.I.enqueue(
        clientToken: token,
        conversationId: _conv.id,
        body: body,
        replyToId: replyTo?.id,
      );
      if (mounted) setState(() => _queued += 1);
    }

    final result = await sendMessage(
      conversationId: _conv.id,
      body: body,
      file: file,
      replyToId: replyTo?.id,
      clientToken: token,
    );
    if (result.ok) await ChatOutbox.I.dequeue(token);
    if (!mounted) return;
    setState(() {
      _sending = false;
      if (result.ok && result.message != null) {
        _merge(result.message!);
        _outgoingFiles.remove(token);
        if (file == null && _queued > 0) _queued -= 1;
      } else {
        final at = _msgs.indexWhere((m) => m.clientToken == token);
        if (at >= 0) {
          _msgs[at].sending = Sending.failed;
          _msgs[at].failure = result.error;
        }
      }
    });
  }

  /// Replay everything this device is still holding for THIS conversation.
  ///
  /// Runs when the thread opens, which is both of the moments the web replays
  /// on: a mount, and the network coming back (a phone that has been offline
  /// comes back to the thread rather than being told by an `online` event —
  /// there is no listener for one here, and a replay nobody asked for while
  /// the screen is closed would post messages behind their back).
  ///
  /// Every entry goes under its ORIGINAL token, so a message that actually
  /// landed while its answer was being lost is met by 0383's unique index and
  /// read back as the success it was, not posted twice.
  Future<void> _flushOutbox() async {
    final waiting = await ChatOutbox.I.pendingFor(_conv.id);
    if (!mounted) return;
    setState(() => _queued = waiting.length);
    for (final entry in waiting) {
      // Already on screen — its own failed bubble, with Try again under it.
      final known = _msgs.any((m) => m.clientToken == entry.clientToken);
      if (!known) {
        setState(() {
          _msgs = [
            ..._msgs,
            Msg(
              id: 'local:${entry.clientToken}',
              conversationId: _conv.id,
              senderId: _app.session?.user.id ?? '',
              body: entry.body,
              createdAt: entry.savedAt,
              replyToId: entry.replyToId,
              clientToken: entry.clientToken,
              sending: Sending.pending,
              attachments: const [],
            ),
          ];
          _msgs.sort((a, b) => a.createdAt.compareTo(b.createdAt));
        });
      }
      final result = await sendMessage(
        conversationId: _conv.id,
        body: entry.body,
        replyToId: entry.replyToId,
        clientToken: entry.clientToken,
      );
      if (result.ok) await ChatOutbox.I.dequeue(entry.clientToken);
      if (!mounted) return;
      setState(() {
        if (result.ok) {
          if (result.message != null) _merge(result.message!);
          if (_queued > 0) _queued -= 1;
        } else {
          final at = _msgs.indexWhere((m) => m.clientToken == entry.clientToken);
          if (at >= 0) {
            _msgs[at].sending = Sending.failed;
            _msgs[at].failure = result.error;
          }
        }
      });
    }
  }

  /// Files this device is still carrying — the one being uploaded, and the
  /// one whose send failed so Try again can re-upload it rather than asking
  /// for the picture again.
  final _outgoingFiles = <String, PendingFile>{};

  Future<void> _retry(Msg msg) async {
    final token = msg.clientToken;
    if (token == null) return;
    setState(() {
      msg.sending = Sending.pending;
      msg.failure = null;
    });
    final result = await sendMessage(
      conversationId: _conv.id,
      body: msg.body,
      file: _outgoingFiles[token],
      replyToId: msg.replyToId,
      clientToken: token,
    );
    if (result.ok) await ChatOutbox.I.dequeue(token);
    if (!mounted) return;
    setState(() {
      if (result.ok && result.message != null) {
        _merge(result.message!);
        _outgoingFiles.remove(token);
        if (_queued > 0) _queued -= 1;
      } else {
        msg.sending = Sending.failed;
        msg.failure = result.error;
      }
    });
  }

  Future<void> _discard(Msg msg) async {
    final token = msg.clientToken;
    // Giving up is a decision, and it has to outlive the screen too —
    // otherwise the next visit replays the message the person just discarded.
    if (token != null) await ChatOutbox.I.dequeue(token);
    if (!mounted) return;
    setState(() {
      _msgs.removeWhere((m) => m.id == msg.id);
      if (token != null) {
        _outgoingFiles.remove(token);
        if (_queued > 0) _queued -= 1;
      }
    });
  }

  Future<void> _commitEdit(Msg msg) async {
    final text = _withMentionTokens(_input.text.trim());
    if (text.isEmpty) {
      toast(context, 'An edited message still needs words.', bad: true);
      return;
    }
    setState(() => _sending = true);
    final error = await editMessage(msg.id, text);
    if (!mounted) return;
    setState(() {
      _sending = false;
      if (error == null) {
        msg.body = text;
        msg.editedAt = DateTime.now();
        _editing = null;
        _input.clear();
        _mentionEntries.clear();
      }
    });
    if (error != null) toast(context, error, bad: true);
  }

  void _startEdit(Msg msg) {
    setState(() {
      _editing = msg;
      _replyTo = null;
      _mentionEntries
        ..clear()
        ..addAll([
          for (final m in _mentionToRefs(msg.body)) m,
        ]);
      _input.text = stripMentions(msg.body);
      _input.selection = TextSelection.collapsed(offset: _input.text.length);
    });
  }

  /// The `(name, id)` pairs already in a body — so an edited message's
  /// mentions still resolve to tokens on re-submit, even though the field
  /// only shows `@Name`.
  List<MentionRef> _mentionToRefs(String? body) => [
        for (final part in splitMentions(body ?? ''))
          if (part is MentionRef) part,
      ];

  void _cancelCompose() {
    setState(() {
      _editing = null;
      _replyTo = null;
      _input.clear();
      _mentionEntries.clear();
    });
  }

  /* ── attachments ─────────────────────────────────────────────────────── */

  /// Extension → the MIME type the bucket allows. Needed because a file
  /// picked on a phone arrives with a name and no type, and the bucket
  /// refuses anything not on its own allow-list — with an error that blames
  /// row-level security rather than the file.
  static const _mimeByExt = {
    'png': 'image/png',
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'webp': 'image/webp',
    'gif': 'image/gif',
    'pdf': 'application/pdf',
    'doc': 'application/msword',
    'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'xls': 'application/vnd.ms-excel',
    'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'txt': 'text/plain',
    'm4a': 'audio/mp4',
    'mp4': 'audio/mp4',
    'mp3': 'audio/mpeg',
    'ogg': 'audio/ogg',
    'webm': 'audio/webm',
  };

  void _attachMenu() {
    menuSheet(context, title: 'Send a file', sub: 'Up to $maxAttachmentLabel', rows: [
      MenuRow('Photo library', icon: Icons.photo_outlined, onTap: () => _pickImage(ImageSource.gallery)),
      if (appOnlyExtras)
        MenuRow('Take a photograph', icon: Icons.photo_camera_outlined, onTap: () => _pickImage(ImageSource.camera)),
      MenuRow('Document', icon: Icons.description_outlined, note: 'PDF, Word, Excel or plain text', onTap: _pickFile),
    ]);
  }

  Future<void> _pickImage(ImageSource source) async {
    XFile? picked;
    try {
      picked = await _picker.pickImage(
        source: source,
        // Chat's own "Shrink" step, done before the bytes are ever read: a
        // phone camera produces 3-12 MB of a thing that renders at 400px in
        // a bubble, and the recipient pays for every byte on mobile data.
        maxWidth: 1600,
        maxHeight: 1600,
        imageQuality: 85,
      );
    } catch (e) {
      // A refused camera or photo-library permission arrives here, and the
      // platform's own message names which one.
      if (mounted) toast(context, 'That picture could not be opened — $e', bad: true);
      return;
    }
    if (picked == null) return; // cancelled: not a failure
    final bytes = await picked.readAsBytes();
    final name = picked.name.isEmpty ? 'photo.jpg' : picked.name;
    final ext = name.contains('.') ? name.split('.').last.toLowerCase() : 'jpg';
    if (!mounted) return;
    final pending = PendingFile(name, bytes, _mimeByExt[ext] ?? 'image/jpeg');
    // The re-encode above makes this all but unreachable, but the refusal
    // belongs at the picker either way: the alternative is a composer that
    // accepts the picture and a red "Not sent" bubble a minute later.
    if (pending.tooBig) {
      toast(context,
          'That picture is ${formatBytes(pending.size)} — the limit is $maxAttachmentLabel.',
          bad: true);
      return;
    }
    setState(() => _pending = pending);
  }

  Future<void> _pickFile() async {
    List<PlatformFile> files;
    try {
      files = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: const ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'png', 'jpg', 'jpeg', 'webp', 'gif'],
      );
    } catch (e) {
      if (mounted) toast(context, 'Could not open the file picker — $e', bad: true);
      return;
    }
    if (files.isEmpty) return;
    final file = files.single;
    final ext = (file.extension ?? '').toLowerCase();
    if (!mounted) return;

    /*
     * Both refusals BEFORE the bytes are read.
     *
     * This used to call `readAsBytes()` first and test the size afterwards,
     * which means a 300 MB scanned PDF was fully materialised in RAM — on a
     * phone, where the OS answers that by killing the app — before anybody
     * was told it was too big. `lengthSync()` is whatever the native picker
     * already reported and `length()` is a stat; neither reads the file. That
     * is the order the web has always used: `onFileSelected` tests
     * `file.size` and then the mime type while the browser still holds the
     * bytes itself.
     */
    if (_mimeByExt[ext] == null) {
      toast(context, 'Chat does not take a .$ext file.', bad: true);
      return;
    }
    final size = file.lengthSync() ?? await file.length();
    if (!mounted) return;
    if (size != null && size > maxAttachmentBytes) {
      toast(context,
          'That file is ${formatBytes(size)} — the limit is $maxAttachmentLabel.',
          bad: true);
      return;
    }

    final bytes = await file.readAsBytes();
    if (!mounted) return;
    final pending = PendingFile(file.name, bytes, _mimeByExt[ext]!);
    // A picker that could not say how long the file was leaves the last word
    // to the bytes — refused HERE, at the picker, rather than later as a red
    // "Not sent" bubble.
    if (pending.tooBig) {
      toast(context,
          'That file is ${formatBytes(pending.size)} — the limit is $maxAttachmentLabel.',
          bad: true);
      return;
    }
    setState(() => _pending = pending);
  }

  /* ── voice notes ─────────────────────────────────────────────────────── */

  Future<void> _startRecording() async {
    final rec = _recorder ??= AudioRecorder();
    try {
      if (!await rec.hasPermission()) {
        if (mounted) toast(context, 'The microphone has not been allowed for this app.', bad: true);
        return;
      }
      final dir = await getTemporaryDirectory();
      final path = '${dir.path}/voice-${DateTime.now().millisecondsSinceEpoch}.m4a';
      // AAC in an MP4 container, which is `audio/mp4` — one of the four
      // audio types the chat bucket allows (0123).
      await rec.start(const RecordConfig(encoder: AudioEncoder.aacLc, bitRate: 64000), path: path);
      if (!mounted) return;
      setState(() {
        _recording = true;
        _recorded = Duration.zero;
      });
      _recordTick = Timer.periodic(const Duration(seconds: 1), (_) {
        if (mounted) setState(() => _recorded += const Duration(seconds: 1));
      });
    } catch (e) {
      if (mounted) toast(context, 'That recording could not start — $e', bad: true);
    }
  }

  Future<void> _stopRecording({bool keep = true}) async {
    final rec = _recorder;
    _recordTick?.cancel();
    if (rec == null) return;
    try {
      if (!keep) {
        await rec.cancel();
        if (mounted) setState(() => _recording = false);
        return;
      }
      final path = await rec.stop();
      final file = path == null ? null : XFile(path);
      final bytes = await file?.readAsBytes();
      if (!mounted) return;
      setState(() {
        _recording = false;
        if (bytes != null && bytes.isNotEmpty) {
          _pending = PendingFile(
            'Voice note ${clockOf(DateTime.now())}.m4a',
            bytes,
            'audio/mp4',
          );
        }
      });
    } catch (e) {
      if (mounted) {
        setState(() => _recording = false);
        toast(context, 'That recording could not be saved — $e', bad: true);
      }
    }
  }

  Future<void> _playAudio(Att att) async {
    final url = att.url;
    if (url == null) return;
    try {
      if (_playing == att.id) {
        await _player.pause();
        setState(() => _playing = null);
        return;
      }
      await _player.setUrl(url);
      setState(() => _playing = att.id);
      await _player.play();
      if (mounted && _playing == att.id) setState(() => _playing = null);
    } catch (e) {
      if (mounted) {
        setState(() => _playing = null);
        toast(context, 'That voice note could not be played — $e', bad: true);
      }
    }
  }

  Future<void> _openAttachment(Att att) async {
    final url = att.downloadUrl ?? att.url;
    if (url == null) {
      toast(context, 'That file could not be opened.', bad: true);
      return;
    }
    final launched = await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    if (!launched && mounted) toast(context, 'No app on this phone opens that file.', bad: true);
  }

  /* ── per-message actions ─────────────────────────────────────────────── */

  void _messageMenu(Msg msg) {
    if (msg.isLocal || msg.sending != Sending.done) return; // nothing addresses it by id yet
    final mine = msg.mine;
    final canPin = !(_conv.group?.adminsOnly ?? false) || _iAmAdmin;
    final canEdit = mine && !msg.deleted && (msg.body ?? '').isNotEmpty;

    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (ctx) {
        final c = ctx.sr;
        return SafeArea(
          top: false,
          child: Container(
            decoration: BoxDecoration(
              color: c.card,
              borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
            ),
            padding: const EdgeInsets.fromLTRB(12, 14, 12, 10),
            child: SingleChildScrollView(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Center(
                  child: Container(
                    width: 38,
                    height: 4,
                    decoration:
                        BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
                  ),
                ),
                const SizedBox(height: 14),
                // The six quick reactions, on the row the web gives its
                // emoji button.
                if (!msg.deleted)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
                    child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                      for (final e in quickEmoji)
                        GestureDetector(
                          onTap: () {
                            Navigator.of(ctx).pop();
                            _react(msg, e);
                          },
                          child: Container(
                            width: 42,
                            height: 42,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: c.canvas,
                              borderRadius: BorderRadius.circular(14),
                            ),
                            child: Text(e, style: const TextStyle(fontSize: 21)),
                          ),
                        ),
                      GestureDetector(
                        onTap: () {
                          Navigator.of(ctx).pop();
                          _emojiSheet(msg);
                        },
                        child: Container(
                          width: 42,
                          height: 42,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: c.canvas,
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Icon(Icons.add, size: 19, color: c.muted),
                        ),
                      ),
                    ]),
                  ),
                for (final r in [
                  if (!msg.deleted && _canSend)
                    MenuRow('Reply', icon: Icons.reply, onTap: () => setState(() {
                          _replyTo = msg;
                          _editing = null;
                        })),
                  if (!msg.deleted)
                    MenuRow(msg.starred ? 'Unstar' : 'Star',
                        icon: msg.starred ? Icons.star : Icons.star_outline,
                        onTap: () => _toggleStar(msg)),
                  if (appOnlyExtras && !msg.deleted && (msg.body ?? '').isNotEmpty)
                    MenuRow('Copy text', icon: Icons.copy_outlined, onTap: () async {
                      await Clipboard.setData(ClipboardData(text: msg.plain));
                      if (mounted) toast(context, 'Copied');
                    }),
                  if (mine && _isGroup && !msg.deleted)
                    MenuRow('Who has read this',
                        icon: Icons.done_all, onTap: () => receiptsSheet(context, msg.id)),
                  if (!msg.deleted)
                    MenuRow('Forward', icon: Icons.forward, onTap: () => _forward(msg)),
                  if (canPin && !msg.deleted)
                    MenuRow(msg.pinnedAt != null ? 'Unpin' : 'Pin',
                        icon: msg.pinnedAt != null ? Icons.push_pin : Icons.push_pin_outlined,
                        onTap: () => _togglePin(msg)),
                  if (canEdit)
                    MenuRow('Edit', icon: Icons.edit_outlined, onTap: () => _startEdit(msg)),
                  if (mine && !msg.deleted)
                    MenuRow('Delete for everyone',
                        icon: Icons.delete_outline, danger: true, onTap: () => _delete(msg)),
                  if (!mine && !msg.deleted)
                    MenuRow('Report', icon: Icons.flag_outlined, danger: true, onTap: () => _report(msg)),
                ])
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () {
                      Navigator.of(ctx).pop();
                      r.onTap?.call();
                    },
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                      child: Row(children: [
                        Icon(r.icon,
                            size: 19, color: r.danger ? c.tone[Tone.destructive] : c.muted),
                        const SizedBox(width: 13),
                        Text(r.label,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              color: r.danger ? c.tone[Tone.destructive] : c.ink,
                            )),
                      ]),
                    ),
                  ),
                const SizedBox(height: 6),
              ]),
            ),
          ),
        );
      },
    );
  }

  Future<void> _emojiSheet(Msg msg) async {
    await contentSheet<void>(
      context,
      title: 'React',
      builder: (ctx, _) {
        final c = ctx.sr;
        return Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final e in emojiGrid)
              GestureDetector(
                onTap: () {
                  Navigator.of(ctx).pop();
                  _react(msg, e);
                },
                child: Container(
                  width: 46,
                  height: 46,
                  alignment: Alignment.center,
                  decoration:
                      BoxDecoration(color: c.canvas, borderRadius: BorderRadius.circular(14)),
                  child: Text(e, style: const TextStyle(fontSize: 22)),
                ),
              ),
          ],
        );
      },
    );
  }

  Future<void> _react(Msg msg, String emoji) async {
    // One reaction per person: reacting with the emoji already given takes it
    // back, which is what tapping your own chip does on the web.
    final already = msg.reactions.any((r) => r.mine && r.emoji == emoji);
    final error = already ? await removeReaction(msg.id) : await react(msg.id, emoji);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    final reactions = await messageReactions(msg.id);
    if (mounted) setState(() => msg.reactions = reactions);
  }

  Future<void> _toggleStar(Msg msg) async {
    final error = await setStarred(msg.id, !msg.starred);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    setState(() => msg.starred = !msg.starred);
  }

  Future<void> _togglePin(Msg msg) async {
    final pin = msg.pinnedAt == null;
    final error = await setPinned(_conv.id, msg.id, pin);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    setState(() => msg.pinnedAt = pin ? DateTime.now() : null);
    _refreshPinned();
  }

  Future<void> _delete(Msg msg) async {
    final sure = await confirmSheet(
      context,
      title: 'Delete this message?',
      body: 'It disappears for everyone in this conversation. They will see that a message '
          'was deleted; they will not see what it said.',
      confirmLabel: 'Delete for everyone',
    );
    if (!sure || !mounted) return;
    final error = await deleteForEveryone(msg.id);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    setState(() {
      msg.deletedAt = DateTime.now();
      msg.body = null;
      msg.attachments = const [];
    });
  }

  Future<void> _report(Msg msg) async {
    final reason = await reportSheet(context);
    if (reason == null || !mounted) return;
    final error = await reportMessage(msg.id, _conv.id, reason);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    toast(context, 'Reported to the school. Thank you.');
  }

  Future<void> _forward(Msg msg) async {
    final target = await forwardSheet(context, exclude: _conv.id);
    if (target == null || !mounted) return;
    final result = await forwardMessage(msg.id, target.id);
    if (!mounted) return;
    if (!result.ok) {
      toast(context, result.error ?? 'That message could not be forwarded.', bad: true);
      return;
    }
    toast(context, 'Forwarded to ${target.title}');
    if (target.id == _conv.id && result.message != null) {
      setState(() => _merge(result.message!));
    }
  }

  /* ── header actions ──────────────────────────────────────────────────── */

  void _threadMenu() {
    final other = _conv.other;
    final isBlocked = other != null && _blocked.contains(other.id);
    menuSheet(
      context,
      title: _conv.title,
      sub: _conv.subtitle,
      rows: [
        MenuRow(_isGroup ? 'Group info' : 'Contact info',
            icon: Icons.info_outline, onTap: _openInfo),
        // Inside a chat the web has one Mute switch (its info panel); the
        // three-way choice and Archive live on the list row, here as there.
        if (!appOnlyExtras)
          MenuRow(_conv.notificationPreference == 'muted' ? 'Unmute' : 'Mute',
              icon: _conv.notificationPreference == 'muted'
                  ? Icons.notifications_active_outlined
                  : Icons.notifications_off_outlined,
              onTap: () => _setThreadPreference(
                  _conv.notificationPreference == 'muted' ? 'all' : 'muted')),
        if (appOnlyExtras) ...[
        MenuRow('All notifications',
            icon: Icons.notifications_active_outlined,
            ticked: _conv.notificationPreference == 'all',
            onTap: () => _setThreadPreference('all')),
        MenuRow('Mentions only',
            icon: Icons.alternate_email,
            ticked: _conv.notificationPreference == 'mentions',
            onTap: () => _setThreadPreference('mentions')),
        MenuRow('Muted',
            icon: Icons.notifications_off_outlined,
            ticked: _conv.notificationPreference == 'muted',
            onTap: () => _setThreadPreference('muted')),
        MenuRow(
            _conv.archivedBySchool
                ? 'Archived — past academic year'
                : _conv.archived
                    ? 'Unarchive'
                    : 'Archive',
            icon: _conv.archived ? Icons.unarchive_outlined : Icons.archive_outlined,
            onTap: _conv.archivedBySchool
                ? null
                : () async {
                    final error =
                        await setConversationState(_conv.id, archived: !_conv.archived);
                    if (!mounted) return;
                    if (error != null) {
                      toast(context, error, bad: true);
                      return;
                    }
                    setState(() => _conv.archived = !_conv.archived);
                  }),
        ],
        if (_caps.block && other != null)
          MenuRow(isBlocked ? 'Unblock ${other.fullName}' : 'Block ${other.fullName}',
              icon: Icons.block,
              danger: !isBlocked,
              onTap: () async {
                final ok = isBlocked ||
                    await confirmSheet(
                      context,
                      title: 'Block ${other.fullName}?',
                      body: 'Neither of you will be able to send the other a message. '
                          'Nothing already sent is removed.',
                      confirmLabel: 'Block',
                    );
                if (!ok || !mounted) return;
                await _setBlocked(other, !isBlocked);
              }),
      ],
    );
  }

  Future<void> _setThreadPreference(String pref) async {
    final error = await setConversationState(_conv.id, notificationPreference: pref);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    setState(() {
      _conv.notificationPreference = pref;
      _conv.muted = pref == 'muted';
    });
  }

  Future<void> _openInfo() async {
    if (_isGroup) {
      await groupInfoSheet(context, conv: _conv, members: _members, iAmAdmin: _iAmAdmin);
      final members = await groupMembers(_conv.id);
      final fresh = await getConversation(_conv.id);
      if (!mounted) return;
      setState(() {
        _members = members;
        if (fresh != null) _conv = fresh;
      });
    } else {
      await threadInfoSheet(context, conv: _conv, online: _online.contains(_conv.other?.id ?? ''));
    }
  }

  Future<void> _openSavedReplies() async {
    final picked = await savedRepliesSheet(context, pick: true);
    if (picked == null || !mounted) return;
    setState(() {
      // Replaces a lone "/" and appends to anything else — somebody who has
      // typed half a sentence does not want it eaten.
      final current = _input.text == '/' ? '' : _input.text;
      _input.text = current.isEmpty ? picked.body : '$current${picked.body}';
      _input.selection = TextSelection.collapsed(offset: _input.text.length);
    });
    await noteReplyUsed(picked.id);
  }

  Future<void> _sendLater() async {
    final text = _withMentionTokens(_input.text.trim());
    if (text.isEmpty) {
      toast(context, 'Write the message first, then choose when it goes.', bad: true);
      return;
    }
    if (_pending != null) {
      // The queue carries a body and nothing else (0385) — a file would have
      // to be held somewhere until the sweep ran, and nothing holds it.
      toast(context, 'A file cannot be scheduled — send it now, or remove it.', bad: true);
      return;
    }
    final when = await scheduleWhenSheet(context);
    if (when == null || !mounted) return;
    final error = await scheduleMessage(conversationId: _conv.id, body: text, sendAt: when);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    setState(() {
      _input.clear();
      _mentionEntries.clear();
    });
    toast(context, 'It goes at ${clockOf(when)} on ${dayLabel(when)}');
  }

  /* ── the screen ──────────────────────────────────────────────────────── */

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final online = _conv.other != null && _online.contains(_conv.other!.id);

    /*
     * NOT `SRScaffold`: that lays its children out in a top-down `ListView`,
     * and a thread has to hang from the BOTTOM — a short conversation sits on
     * the composer instead of dangling from the top of an empty page, and
     * older history is paged in by scrolling up. So the wash and the 600px
     * content column are repeated here around a reversed list. Everything
     * else on the screen is the shared furniture.
     */
    return Scaffold(
      backgroundColor: c.canvas,
      resizeToAvoidBottomInset: true,
      body: Stack(children: [
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: RadialGradient(
                center: const Alignment(0.9, -1),
                radius: 1.1,
                colors: [c.washA, c.canvas],
                stops: const [0, 0.7],
              ),
            ),
          ),
        ),
        SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 600),
              child: Column(children: [
                _header(c, online),
                if (_pinned.isNotEmpty) _pinnedBar(c),
                Expanded(
                  child: Stack(children: [
                    _body(c),
                    if (_showJump)
                      Positioned(
                        right: 16,
                        bottom: 12,
                        child: GestureDetector(
                          onTap: _toLatest,
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                            decoration: BoxDecoration(
                              color: c.card,
                              borderRadius: BorderRadius.circular(999),
                              border: Border.all(color: c.hairline),
                              boxShadow: [
                                BoxShadow(
                                  blurRadius: 14,
                                  offset: const Offset(0, 6),
                                  color: c.brandSolid2.withValues(alpha: 0.14),
                                ),
                              ],
                            ),
                            child: Row(children: [
                              Icon(Icons.arrow_downward, size: 15, color: c.brandInk),
                              const SizedBox(width: 6),
                              Text(
                                  _unseen == 0
                                      ? 'Latest'
                                      : _unseen == 1
                                          ? '1 new message'
                                          : '$_unseen new messages',
                                  style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                      color: c.brandInk)),
                            ]),
                          ),
                        ),
                      ),
                  ]),
                ),
                _composer(c),
              ]),
            ),
          ),
        ),
      ]),
    );
  }

  Widget _header(SRColors c, bool online) {
    final typingLine = _otherTyping
        ? (_isGroup ? 'Someone is typing…' : 'typing…')
        : null;
    final status = typingLine ??
        (_isGroup
            ? _conv.subtitle
            : _conv.contactLabel ??
                (online
                    ? 'Online'
                    : _conv.other?.lastSeenAt != null
                        ? 'Last seen ${relative(_conv.other!.lastSeenAt!)}'
                        : _conv.subtitle));

    return Container(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: c.hairline.withValues(alpha: 0.8))),
      ),
      child: Row(children: [
        GestureDetector(
          onTap: () => Navigator.of(context).maybePop(),
          child: Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: c.card,
              borderRadius: BorderRadius.circular(11),
              border: Border.all(color: c.hairline),
            ),
            child: Icon(Icons.chevron_left, size: 20, color: c.muted),
          ),
        ),
        const SizedBox(width: 10),
        GestureDetector(
          onTap: _openInfo,
          behavior: HitTestBehavior.opaque,
          child: Row(children: [
            ChatFace(conv: _conv, size: 40, online: online),
            const SizedBox(width: 11),
          ]),
        ),
        Expanded(
          child: GestureDetector(
            onTap: _openInfo,
            behavior: HitTestBehavior.opaque,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(_conv.title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 16.5, fontWeight: FontWeight.w700)),
              Text(status,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: typingLine != null ? FontWeight.w600 : FontWeight.w400,
                    color: typingLine != null ? c.brandInk : c.muted,
                  )),
            ]),
          ),
        ),
        GestureDetector(
          onTap: _openInfo,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6),
            child: Icon(Icons.info_outline, size: 20, color: c.muted),
          ),
        ),
        GestureDetector(
          onTap: _threadMenu,
          child: Padding(
            padding: const EdgeInsets.only(left: 2),
            child: Icon(Icons.more_vert, size: 20, color: c.muted),
          ),
        ),
      ]),
    );
  }

  Widget _pinnedBar(SRColors c) => GestureDetector(
        onTap: () => contentSheet<void>(
          context,
          title: '${_pinned.length} pinned message${_pinned.length == 1 ? '' : 's'}',
          builder: (ctx, _) => Column(children: [
            for (final p in _pinned)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(_names[p.senderId] ?? 'Unknown',
                          style: TextStyle(
                              fontSize: 11.5, fontWeight: FontWeight.w700, color: c.brandInk)),
                      Text(p.preview,
                          maxLines: 3,
                          style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
                    ]),
                  ),
                  if (!(_conv.group?.adminsOnly ?? false) || _iAmAdmin)
                    GestureDetector(
                      onTap: () {
                        Navigator.of(ctx).pop();
                        _togglePin(p);
                      },
                      child: Icon(Icons.push_pin, size: 17, color: c.faint),
                    ),
                ]),
              ),
          ]),
        ),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
          color: c.toneBg[Tone.brand]?.withValues(alpha: 0.55),
          child: Row(children: [
            Icon(Icons.push_pin_outlined, size: 14, color: c.tone[Tone.brand]),
            const SizedBox(width: 7),
            Expanded(
              child: Text(
                '${_pinned.length} pinned message${_pinned.length == 1 ? '' : 's'} · ${_pinned.first.preview}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: 11.5, fontWeight: FontWeight.w600, color: c.tone[Tone.brand]),
              ),
            ),
          ]),
        ),
      );

  Widget _body(SRColors c) {
    if (_loading) {
      return Center(
        child: SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(strokeWidth: 2.2, color: c.brandSolid),
        ),
      );
    }
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            Icon(Icons.wifi_off, size: 30, color: c.faint),
            const SizedBox(height: 10),
            Text('This conversation could not be opened',
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
            const SizedBox(height: 5),
            Text(_error!,
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
            const SizedBox(height: 16),
            BrandButton('Try again', onTap: () {
              setState(() {
                _loading = true;
                _error = null;
              });
              _load();
            }),
          ]),
        ),
      );
    }
    if (_msgs.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            Icon(Icons.chat_bubble_outline, size: 30, color: c.faint),
            const SizedBox(height: 10),
            const Text('No messages yet',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
            const SizedBox(height: 5),
            Text(
              _canSend
                  ? 'Say the first thing — it arrives on ${_conv.isGroup ? 'everyone’s' : 'their'} phone straight away.'
                  : 'Only admins may post in this group.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted),
            ),
          ]),
        ),
      );
    }

    /*
     * The list is REVERSED — index 0 is the newest message, at the bottom.
     * Which means a day divider has to be emitted AFTER the oldest message
     * of its day, not before the newest: higher index renders further up.
     */
    final items = <Widget>[];
    for (var i = _msgs.length - 1; i >= 0; i--) {
      final msg = _msgs[i];
      final older = i == 0 ? null : _msgs[i - 1];
      final newer = i == _msgs.length - 1 ? null : _msgs[i + 1];
      // A run is the same sender saying several things in a row within a few
      // minutes — only the first of them wears the name.
      final continuesRun = older != null &&
          older.senderId == msg.senderId &&
          msg.createdAt.difference(older.createdAt).inMinutes < 5 &&
          !msg.isMonitorNote &&
          !older.isMonitorNote;
      items.add(_bubble(c, msg, continuesRun: continuesRun, nextIsSame: newer?.senderId == msg.senderId));
      if (older == null || !_sameDay(older.createdAt, msg.createdAt)) {
        items.add(Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Center(child: KLabel(dayLabel(msg.createdAt))),
        ));
      }
    }
    if (_hasMore || _loadingOlder) {
      items.add(Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: Center(
          child: _loadingOlder
              ? SizedBox(
                  width: 17,
                  height: 17,
                  child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                )
              : GestureDetector(
                  onTap: _loadOlder,
                  child: Text('Load earlier messages',
                      style: TextStyle(
                          fontSize: 12, fontWeight: FontWeight.w700, color: c.brandInk)),
                ),
        ),
      ));
    }

    return ListView.builder(
      controller: _scroll,
      reverse: true,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
      itemCount: items.length,
      itemBuilder: (_, i) => items[i],
    );
  }

  bool _sameDay(DateTime a, DateTime b) =>
      a.year == b.year && a.month == b.month && a.day == b.day;

  Widget _bubble(SRColors c, Msg msg, {required bool continuesRun, required bool nextIsSame}) {
    final mine = msg.mine;
    final failed = msg.sending == Sending.failed;
    final pending = msg.sending == Sending.pending;
    final highlighted = _highlight == msg.id;
    final mentionsMe = mentionIdsIn(msg.body).contains(_app.session?.user.id);
    final key = _anchorKeys.putIfAbsent(msg.id, () => GlobalKey());
    final ink = mine && !msg.isMonitorNote ? Colors.white : c.ink;
    final faint = mine && !msg.isMonitorNote ? Colors.white.withValues(alpha: 0.75) : c.faint;
    final senderName = _isGroup && !mine ? (_names[msg.senderId] ?? 'Unknown') : null;

    return Align(
      key: key,
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: GestureDetector(
        onLongPress: () => _messageMenu(msg),
        child: Column(
          crossAxisAlignment: mine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
          children: [
            Container(
              margin: EdgeInsets.only(bottom: nextIsSame ? 3 : 8),
              padding: const EdgeInsets.fromLTRB(13, 9, 13, 7),
              constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
              decoration: BoxDecoration(
                color: msg.isMonitorNote
                    ? c.toneBg[Tone.warning]
                    : failed
                        ? c.toneBg[Tone.destructive]
                        : mine
                            ? null
                            : mentionsMe
                                ? c.toneBg[Tone.warning]?.withValues(alpha: 0.6)
                                : c.card,
                gradient: mine && !failed && !msg.isMonitorNote
                    ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
                    : null,
                border: Border.all(
                  color: highlighted
                      ? c.brandSolid
                      : msg.isMonitorNote
                          ? c.tone[Tone.warning]!
                          : mine
                              ? Colors.transparent
                              : c.hairline,
                  width: highlighted ? 1.6 : 1,
                ),
                borderRadius: BorderRadius.only(
                  topLeft: const Radius.circular(17),
                  topRight: const Radius.circular(17),
                  bottomLeft: Radius.circular(mine ? 17 : 6),
                  bottomRight: Radius.circular(mine ? 6 : 17),
                ),
              ),
              child: Opacity(
                opacity: pending ? 0.75 : 1,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (msg.isMonitorNote)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 5),
                      child: Row(children: [
                        Icon(Icons.shield_outlined, size: 13, color: c.tone[Tone.warning]),
                        const SizedBox(width: 5),
                        Text(
                          mine
                              ? 'YOU, AS A MONITOR'
                              : '${_names[msg.senderId] ?? 'The school office'} · MONITORING'
                                  .toUpperCase(),
                          style: TextStyle(
                            fontSize: 9.5,
                            fontWeight: FontWeight.w800,
                            letterSpacing: 0.6,
                            color: c.tone[Tone.warning],
                          ),
                        ),
                      ]),
                    )
                  else if (senderName != null && !continuesRun)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Text(senderName,
                          style: TextStyle(
                              fontSize: 11.5, fontWeight: FontWeight.w800, color: c.brandInk)),
                    ),
                  if (msg.replyPreview != null) _replyStrip(c, msg, mine),
                  if (msg.deleted)
                    Row(children: [
                      Icon(Icons.delete_outline, size: 14, color: faint),
                      const SizedBox(width: 6),
                      Text('This message was deleted',
                          style: TextStyle(
                              fontSize: 13, fontStyle: FontStyle.italic, color: faint)),
                    ])
                  else ...[
                    // Still on its way: the bytes are in this device's hand,
                    // so the picture is shown from memory rather than leaving
                    // an empty bubble until the upload finishes.
                    if (msg.isLocal && _outgoingFiles[msg.clientToken] != null)
                      _localAttachment(c, _outgoingFiles[msg.clientToken]!, mine),
                    for (final att in msg.attachments) _attachment(c, att, mine),
                    if (msg.isForwarded)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 3),
                        child: Row(children: [
                          Icon(Icons.forward, size: 12, color: faint),
                          const SizedBox(width: 4),
                          Text('Forwarded',
                              style: TextStyle(
                                  fontSize: 11, fontStyle: FontStyle.italic, color: faint)),
                        ]),
                      ),
                    if ((msg.body ?? '').isNotEmpty) _bodyText(c, msg, ink),
                    if (msg.linkPreview != null) _linkCard(c, msg.linkPreview!, mine),
                  ],
                  const SizedBox(height: 3),
                  Row(mainAxisSize: MainAxisSize.min, children: [
                    if (msg.pinnedAt != null) ...[
                      Icon(Icons.push_pin, size: 11, color: faint),
                      const SizedBox(width: 4),
                    ],
                    if (msg.starred) ...[
                      Icon(Icons.star, size: 11, color: faint),
                      const SizedBox(width: 4),
                    ],
                    if (msg.editedAt != null && !msg.deleted) ...[
                      Text('(edited)', style: TextStyle(fontSize: 9.5, color: faint)),
                      const SizedBox(width: 5),
                    ],
                    Text(clockOf(msg.createdAt), style: TextStyle(fontSize: 9.5, color: faint)),
                    if (mine) ...[
                      const SizedBox(width: 5),
                      if (failed)
                        Text('Not sent',
                            style: TextStyle(
                                fontSize: 9.5, fontWeight: FontWeight.w800, color: faint))
                      else
                        Icon(
                          pending
                              ? Icons.schedule
                              : msg.readAt != null
                                  ? Icons.done_all
                                  : msg.deliveredAt != null
                                      ? Icons.done_all
                                      : Icons.done,
                          size: 12.5,
                          // Read is the only tick drawn at full strength —
                          // delivered and sent are the same glyph pair at
                          // three-quarters, which is how a reader tells them
                          // apart without a legend.
                          color: msg.readAt != null ? Colors.white : faint,
                        ),
                    ],
                  ]),
                ]),
              ),
            ),
            if (failed)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  if (msg.failure != null)
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 190),
                      child: Text(msg.failure!,
                          maxLines: 2,
                          style: TextStyle(fontSize: 10.5, color: c.tone[Tone.destructive])),
                    ),
                  const SizedBox(width: 8),
                  GestureDetector(
                    onTap: () => _retry(msg),
                    child: Row(children: [
                      Icon(Icons.refresh, size: 13, color: c.tone[Tone.destructive]),
                      const SizedBox(width: 3),
                      Text('Try again',
                          style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w800,
                              color: c.tone[Tone.destructive])),
                    ]),
                  ),
                  const SizedBox(width: 10),
                  GestureDetector(
                    onTap: () => _discard(msg),
                    child: Text('Discard',
                        style: TextStyle(
                            fontSize: 10.5, fontWeight: FontWeight.w800, color: c.faint)),
                  ),
                ]),
              ),
            if (msg.reactions.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Wrap(
                  spacing: 5,
                  children: [
                    for (final r in msg.reactions)
                      GestureDetector(
                        onTap: r.mine ? () => _react(msg, r.emoji) : () => _emojiSheet(msg),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                          decoration: BoxDecoration(
                            color: r.mine ? c.toneBg[Tone.brand] : c.card,
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: r.mine ? c.brandSolid : c.hairline),
                          ),
                          child: Row(mainAxisSize: MainAxisSize.min, children: [
                            Text(r.emoji, style: const TextStyle(fontSize: 11.5)),
                            const SizedBox(width: 3),
                            Text('${r.count}',
                                style: TextStyle(
                                    fontSize: 10.5,
                                    fontWeight: FontWeight.w700,
                                    color: r.mine ? c.brandInk : c.muted)),
                          ]),
                        ),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  /// The body, with any `@Name` drawn as a name rather than as a raw token.
  Widget _bodyText(SRColors c, Msg msg, Color ink) {
    final parts = splitMentions(msg.body ?? '');
    return Padding(
      padding: const EdgeInsets.only(top: 1),
      child: Text.rich(
        TextSpan(children: [
          for (final part in parts)
            if (part is MentionRef)
              TextSpan(
                text: '@${part.name}',
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  color: msg.mine ? Colors.white : c.brandInk,
                ),
              )
            else
              TextSpan(text: part as String),
        ]),
        style: TextStyle(fontSize: 13.5, height: 1.42, color: ink),
      ),
    );
  }

  Widget _replyStrip(SRColors c, Msg msg, bool mine) {
    final r = msg.replyPreview!;
    return Container(
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsets.fromLTRB(8, 5, 8, 5),
      decoration: BoxDecoration(
        color: mine ? Colors.white.withValues(alpha: 0.14) : c.canvas,
        borderRadius: BorderRadius.circular(9),
        border: Border(
          left: BorderSide(
            color: mine ? Colors.white.withValues(alpha: 0.6) : c.brandSolid,
            width: 2.5,
          ),
        ),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(_names[r.senderId] ?? 'Unknown',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w800,
              color: mine ? Colors.white : c.brandInk,
            )),
        Text(
          r.deletedAt != null
              ? 'Original message deleted'
              : (stripMentions(r.body).isEmpty ? '📎 Attachment' : stripMentions(r.body)),
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 11.5,
            height: 1.35,
            color: mine ? Colors.white.withValues(alpha: 0.85) : c.muted,
          ),
        ),
      ]),
    );
  }

  Widget _attachment(SRColors c, Att att, bool mine) {
    if (att.isImage && att.url != null) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: GestureDetector(
          onTap: () => Navigator.of(context).push(MaterialPageRoute(
            builder: (_) => _ImageViewer(att: att, onSave: () => _openAttachment(att)),
          )),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 260),
              child: Image.network(
                att.url!,
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => Container(
                  padding: const EdgeInsets.all(14),
                  color: c.canvas,
                  child: Text('That picture could not be loaded',
                      style: TextStyle(fontSize: 11.5, color: c.muted)),
                ),
                loadingBuilder: (_, child, progress) => progress == null
                    ? child
                    : Container(
                        height: 150,
                        alignment: Alignment.center,
                        color: c.canvas,
                        child: SizedBox(
                          width: 18,
                          height: 18,
                          child:
                              CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                        ),
                      ),
              ),
            ),
          ),
        ),
      );
    }

    final tint = mine ? Colors.white.withValues(alpha: 0.18) : c.toneBg[Tone.neutral];
    final ink = mine ? Colors.white : c.ink;
    final sub = mine ? Colors.white.withValues(alpha: 0.75) : c.faint;

    if (att.isAudio) {
      final playing = _playing == att.id;
      return Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: GestureDetector(
          onTap: () => _playAudio(att),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            decoration: BoxDecoration(color: tint, borderRadius: BorderRadius.circular(12)),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(playing ? Icons.pause_circle_filled : Icons.play_circle_fill,
                  size: 26, color: ink),
              const SizedBox(width: 9),
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Voice note',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: ink)),
                Text(att.sizeLabel, style: TextStyle(fontSize: 10.5, color: sub)),
              ]),
            ]),
          ),
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: GestureDetector(
        onTap: () => _openAttachment(att),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
          decoration: BoxDecoration(color: tint, borderRadius: BorderRadius.circular(12)),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(att.isPdf ? Icons.picture_as_pdf_outlined : Icons.description_outlined,
                size: 18, color: ink),
            const SizedBox(width: 9),
            Flexible(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(att.fileName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style:
                            TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: ink)),
                    Text('${att.sizeLabel} · tap to open',
                        style: TextStyle(fontSize: 10.5, color: sub)),
                  ]),
            ),
          ]),
        ),
      ),
    );
  }

  /// An attachment that has no row yet — rendered from the bytes in memory.
  Widget _localAttachment(SRColors c, PendingFile file, bool mine) {
    if (file.isImage) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 260),
            child: Image.memory(file.bytes, fit: BoxFit.cover),
          ),
        ),
      );
    }
    final tint = mine ? Colors.white.withValues(alpha: 0.18) : c.toneBg[Tone.neutral];
    final ink = mine ? Colors.white : c.ink;
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
        decoration: BoxDecoration(color: tint, borderRadius: BorderRadius.circular(12)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(file.isAudio ? Icons.mic_none : Icons.description_outlined, size: 18, color: ink),
          const SizedBox(width: 9),
          Flexible(
            child: Text(file.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: ink)),
          ),
        ]),
      ),
    );
  }

  Widget _linkCard(SRColors c, LinkPreview p, bool mine) => Padding(
        padding: const EdgeInsets.only(top: 6),
        child: GestureDetector(
          onTap: () => launchUrl(Uri.parse(p.url), mode: LaunchMode.externalApplication),
          child: Container(
            padding: const EdgeInsets.all(9),
            decoration: BoxDecoration(
              color: mine ? Colors.white.withValues(alpha: 0.14) : c.canvas,
              borderRadius: BorderRadius.circular(11),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (p.siteName != null)
                Text(p.siteName!.toUpperCase(),
                    style: TextStyle(
                      fontSize: 9,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 0.5,
                      color: mine ? Colors.white.withValues(alpha: 0.8) : c.faint,
                    )),
              Text(p.title ?? p.url,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: mine ? Colors.white : c.ink,
                  )),
              if (p.description != null)
                Text(p.description!,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 11,
                      height: 1.35,
                      color: mine ? Colors.white.withValues(alpha: 0.8) : c.muted,
                    )),
            ]),
          ),
        ),
      );

  /* ── the composer ────────────────────────────────────────────────────── */

  /// What stands where the composer would be while a dm is blocked: the
  /// sentence the web prints, and the one control that undoes it.
  Widget _blockedBar(SRColors c, ChatPerson other) => Container(
        padding: EdgeInsets.fromLTRB(
            14, 12, 14, 14 + MediaQuery.of(context).viewPadding.bottom * 0.2),
        decoration: BoxDecoration(
          color: c.card,
          border: Border(top: BorderSide(color: c.hairline.withValues(alpha: 0.8))),
        ),
        child: Row(children: [
          Icon(Icons.block, size: 17, color: c.tone[Tone.destructive]),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              "You've blocked ${other.fullName}. Neither of you can send messages.",
              style: TextStyle(fontSize: 12, height: 1.35, color: c.muted),
            ),
          ),
          const SizedBox(width: 10),
          BrandButton('Unblock', ghost: true, onTap: () => _setBlocked(other, false)),
        ]),
      );

  /// Block or unblock the other side of a dm, and re-read the answer rather
  /// than assuming it. Shared by the kebab row and the blocked banner, which
  /// are reachable by different logins.
  Future<void> _setBlocked(ChatPerson other, bool blocked) async {
    final error = await setBlocked(other.id, blocked);
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    final fresh = await blockedProfileIds();
    if (mounted) setState(() => _blocked = fresh);
  }

  /// The composer, or — when this person has blocked the other side of a dm —
  /// the reason there is no composer, and the way out of it.
  ///
  /// ── Why the banner is not behind `_caps.block` ─────────────────────────
  /// `_blocked` used to be read into this screen and consulted in exactly one
  /// place, the kebab's Block/Unblock row, which is itself behind
  /// `_caps.block` — a capability a FAMILY does not have. So a parent
  /// carrying a `chat_blocks` row typed the whole message, sent it, and only
  /// then got a red bubble reading "messaging is blocked between you and this
  /// person", with nothing anywhere to clear it. The browser has always shown
  /// them the named banner and an Unblock button instead, and that banner is
  /// deliberately NOT gated on `canBlock` (chat-thread.tsx:1831) — the gate
  /// hides the kebab's trigger, not the one escape hatch out of a state the
  /// person is already in. This mirrors that decision.
  Widget _composer(SRColors c) {
    final other = _conv.other;
    if (other != null && _blocked.contains(other.id)) return _blockedBar(c, other);
    final candidates = _mentionCandidates;
    return Container(
      padding: EdgeInsets.fromLTRB(
          12, 8, 12, 10 + MediaQuery.of(context).viewPadding.bottom * 0.2),
      decoration: BoxDecoration(
        color: c.card,
        border: Border(top: BorderSide(color: c.hairline.withValues(alpha: 0.8))),
      ),
      child: Column(children: [
        // ── what this device is still holding ──
        //
        // The web's standing amber strip, driven by the same count. Without
        // it a queued message looks exactly like a sent one until the person
        // scrolls back up to its bubble.
        if (_queued > 0)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
            decoration: BoxDecoration(
              color: c.toneBg[Tone.warning],
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(children: [
              Icon(Icons.schedule_send_outlined, size: 15, color: c.tone[Tone.warning]),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  // Deliberately NOT the web's "they send themselves the
                  // moment it is back": there is no connectivity listener
                  // here, so the replay happens when this thread is next
                  // opened. Promising more than that is how a person comes
                  // back to find the message still sitting there.
                  _queued == 1
                      ? 'One message is still on this phone. It is sent again next time you open this thread — or tap Try again.'
                      : '$_queued messages are still on this phone. They are sent again next time you open this thread — or tap Try again.',
                  style: TextStyle(fontSize: 11.5, height: 1.35, color: c.tone[Tone.warning]),
                ),
              ),
            ]),
          ),
        // ── who you are about to name, in a group ──
        if (candidates.isNotEmpty)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            constraints: const BoxConstraints(maxHeight: 180),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: c.hairline),
            ),
            child: ListView(
              shrinkWrap: true,
              padding: const EdgeInsets.symmetric(vertical: 4),
              children: [
                for (final person in candidates)
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => _pickMention(person),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                      child: Row(children: [
                        Avatar(person.initials, size: 26, hueShift: person.id.hashCode.abs() % 3),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(person.fullName,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  fontSize: 13, fontWeight: FontWeight.w600)),
                        ),
                        if (person.isAdmin)
                          Text('admin', style: TextStyle(fontSize: 10.5, color: c.faint)),
                      ]),
                    ),
                  ),
              ],
            ),
          ),

        // ── replying to / editing ──
        if (_replyTo != null || _editing != null)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.fromLTRB(10, 7, 8, 7),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(12),
              border: Border(left: BorderSide(color: c.brandSolid, width: 2.5)),
            ),
            child: Row(children: [
              Icon(_editing != null ? Icons.edit_outlined : Icons.reply, size: 15, color: c.muted),
              const SizedBox(width: 9),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(
                    _editing != null
                        ? 'Editing your message'
                        : 'Replying to ${_names[_replyTo!.senderId] ?? 'Unknown'}',
                    style: TextStyle(
                        fontSize: 11, fontWeight: FontWeight.w700, color: c.brandInk),
                  ),
                  Text((_editing ?? _replyTo)!.preview,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 11.5, color: c.muted)),
                ]),
              ),
              GestureDetector(
                onTap: _cancelCompose,
                child: Icon(Icons.close, size: 17, color: c.faint),
              ),
            ]),
          ),

        // ── the file waiting to go ──
        if (_pending != null)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.fromLTRB(10, 8, 8, 8),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: c.hairline),
            ),
            child: Row(children: [
              Icon(
                _pending!.isAudio
                    ? Icons.mic_none
                    : _pending!.isImage
                        ? Icons.image_outlined
                        : Icons.description_outlined,
                size: 16,
                color: c.muted,
              ),
              const SizedBox(width: 9),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(_pending!.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                  // The weight, always: it is what decides whether the person
                  // waits for the upload and whether the recipient pays for
                  // it on mobile data.
                  Text(formatBytes(_pending!.size),
                      style: TextStyle(fontSize: 10.5, color: c.faint)),
                ]),
              ),
              GestureDetector(
                onTap: () => setState(() => _pending = null),
                child: Icon(Icons.close, size: 17, color: c.faint),
              ),
            ]),
          ),

        // ── recording ──
        if (_recording)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.fromLTRB(12, 9, 10, 9),
            decoration: BoxDecoration(
              color: c.toneBg[Tone.destructive],
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(children: [
              Icon(Icons.fiber_manual_record, size: 13, color: c.tone[Tone.destructive]),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Recording — ${_recorded.inMinutes}:${(_recorded.inSeconds % 60).toString().padLeft(2, '0')}',
                  style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: c.tone[Tone.destructive]),
                ),
              ),
              GestureDetector(
                onTap: () => _stopRecording(keep: false),
                child: Text('Cancel',
                    style: TextStyle(
                        fontSize: 12, fontWeight: FontWeight.w700, color: c.tone[Tone.destructive])),
              ),
              const SizedBox(width: 14),
              GestureDetector(
                onTap: () => _stopRecording(),
                child: Icon(Icons.stop_circle, size: 24, color: c.tone[Tone.destructive]),
              ),
            ]),
          ),

        // ── the field gets its own row, and the actions sit under it ──
        //    One line for all of them squeezed the box people type in to
        //    about nine characters on a 390px phone, which is the same thing
        //    the web composer learned.
        Container(
          decoration: BoxDecoration(
            color: c.canvas,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: c.hairline),
          ),
          padding: const EdgeInsets.fromLTRB(12, 2, 6, 4),
          child: Column(children: [
            TextField(
              controller: _input,
              enabled: _canSend || _editing != null,
              onChanged: _onInputChanged,
              minLines: 1,
              maxLines: 5,
              textCapitalization: TextCapitalization.sentences,
              keyboardType: TextInputType.multiline,
              style: const TextStyle(fontSize: 14),
              decoration: InputDecoration(
                isDense: true,
                border: InputBorder.none,
                contentPadding: const EdgeInsets.symmetric(vertical: 11),
                hintText: _editing != null
                    ? 'Edit your message…'
                    : _canSend
                        ? 'Write a message…'
                        : 'Only admins can post in this group',
                hintStyle: TextStyle(fontSize: 14, color: c.faint),
              ),
            ),
            Row(children: [
              if (_canSend) ...[
                _tool(c, Icons.add_circle_outline, 'Attach', _attachMenu),
                if (_caps.voice)
                  _tool(c, Icons.mic_none, 'Voice note',
                      _recording ? () => _stopRecording() : _startRecording),
                _tool(c, Icons.emoji_emotions_outlined, 'Emoji', _insertEmoji),
                if (_caps.savedReplies)
                  _tool(c, Icons.bolt_outlined, 'Saved replies', _openSavedReplies),
                if (_caps.schedule) _tool(c, Icons.schedule_send_outlined, 'Send later', _sendLater),
              ],
              const Spacer(),
              GestureDetector(
                onTap: _canSend || _editing != null ? _send : null,
                child: Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(14),
                    gradient: LinearGradient(colors: [
                      c.brandSolid.withValues(alpha: _canSend || _editing != null ? 1 : 0.4),
                      c.brandSolid2.withValues(alpha: _canSend || _editing != null ? 1 : 0.4),
                    ]),
                  ),
                  child: Icon(_editing != null ? Icons.check : Icons.send,
                      size: 17, color: Colors.white),
                ),
              ),
            ]),
          ]),
        ),
      ]),
    );
  }

  Widget _tool(SRColors c, IconData icon, String label, VoidCallback onTap) => GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Tooltip(
          message: label,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 8),
            child: Icon(icon, size: 21, color: c.muted),
          ),
        ),
      );

  Future<void> _insertEmoji() async {
    await contentSheet<void>(
      context,
      title: 'Emoji',
      builder: (ctx, _) {
        final c = ctx.sr;
        return Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final e in emojiGrid)
              GestureDetector(
                onTap: () {
                  Navigator.of(ctx).pop();
                  final at = _input.selection.baseOffset < 0
                      ? _input.text.length
                      : _input.selection.baseOffset;
                  final next = _input.text.substring(0, at) + e + _input.text.substring(at);
                  _input.value = TextEditingValue(
                    text: next,
                    selection: TextSelection.collapsed(offset: at + e.length),
                  );
                },
                child: Container(
                  width: 46,
                  height: 46,
                  alignment: Alignment.center,
                  decoration:
                      BoxDecoration(color: c.canvas, borderRadius: BorderRadius.circular(14)),
                  child: Text(e, style: const TextStyle(fontSize: 22)),
                ),
              ),
          ],
        );
      },
    );
  }
}

/// A picture, full screen, with the one control the bubble cannot carry.
class _ImageViewer extends StatelessWidget {
  const _ImageViewer({required this.att, required this.onSave});
  final Att att;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: Colors.white,
          title: Text(att.fileName,
              maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15)),
          actions: [
            IconButton(
              onPressed: onSave,
              icon: const Icon(Icons.open_in_new),
              tooltip: 'Open or save',
            ),
          ],
        ),
        body: Center(
          child: InteractiveViewer(
            maxScale: 5,
            child: att.url == null
                ? const Text('That picture could not be loaded',
                    style: TextStyle(color: Colors.white70))
                : Image.network(att.url!),
          ),
        ),
      );
}

/* ==========================================================================
 * Pickers and panels
 *
 * Everything the web opens as a dialog. A bottom sheet rather than a centred
 * modal: the content is a list to scroll and a keyboard to type into, and a
 * dialog on a phone puts both behind the keyboard.
 * ========================================================================== */

/// The heading a picker row sits under: the server's own label for a family's
/// directory, "Parents · Grade 1 - A" for a staff picker's parent row, and
/// the bucket name otherwise.
String contactHeading(ChatContact row) =>
    row.groupLabel ??
    (row.family != null
        ? 'Parents · ${row.family!.classLabel}'
        : _ContactPickerState._bucketLabel(row.groupKey));

/// Whether the Parents half came back at its cap — the server stopped, the
/// school did not.
bool familyRowsCapped(List<ChatContact> rows) =>
    rows.where((r) => r.family != null).length >= familyDirectoryLimit;

/// The two lines of a picker row. A parent row says which child it is about —
/// name, class, roll number — with Father / Mother beside the parent's name.
/// A staff row says what the person is to this reader, or their role.
class ContactRowText extends StatelessWidget {
  const ContactRowText(this.person, {super.key});
  final ChatContact person;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final family = person.family;
    final tone = switch (family?.relation) {
      'father' => Tone.info,
      'mother' => Tone.warning,
      _ => Tone.neutral,
    };
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Flexible(
          child: Text(person.fullName,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
        ),
        if (family != null) ...[
          const SizedBox(width: 6),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
            decoration: BoxDecoration(
              color: c.toneBg[tone],
              borderRadius: BorderRadius.circular(5),
            ),
            child: Text(family.relationLabel.toUpperCase(),
                style: TextStyle(
                    fontSize: 9.5,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.3,
                    color: c.tone[tone])),
          ),
        ],
      ]),
      Text(
        // The server's own sentence, never title-cased: it wrote
        // "Class teacher · LKG A", not a role slug.
        family?.line ?? person.detail ?? _ContactPickerState._roleWord(person.role),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(fontSize: 11.5, color: c.faint),
      ),
    ]);
  }
}

/// The Parents filters: one section of this year, and father / mother.
class FamilyFilterRow extends StatelessWidget {
  const FamilyFilterRow({
    super.key,
    required this.sections,
    required this.sectionId,
    required this.relation,
    required this.onChanged,
  });

  final List<ScopeOption> sections;
  final String? sectionId, relation;
  final void Function(String? sectionId, String? relation) onChanged;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    Widget box(Widget child) => Container(
          height: 34,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            color: c.canvas,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: c.hairline),
          ),
          child: DropdownButtonHideUnderline(child: child),
        );
    const itemStyle = TextStyle(fontSize: 12, fontWeight: FontWeight.w600);
    return Padding(
      padding: const EdgeInsets.only(top: 9),
      child: Row(children: [
        if (sections.isNotEmpty) ...[
          Expanded(
            flex: 3,
            child: box(DropdownButton<String?>(
              isExpanded: true,
              value: sectionId,
              style: itemStyle.copyWith(color: Theme.of(context).colorScheme.onSurface),
              items: [
                const DropdownMenuItem<String?>(value: null, child: Text('All classes')),
                for (final s in sections)
                  DropdownMenuItem<String?>(
                    value: s.id,
                    child: Text(s.label, overflow: TextOverflow.ellipsis),
                  ),
              ],
              onChanged: (value) => onChanged(value, relation),
            )),
          ),
          const SizedBox(width: 8),
        ],
        Expanded(
          flex: 2,
          child: box(DropdownButton<String?>(
            isExpanded: true,
            value: relation,
            style: itemStyle.copyWith(color: Theme.of(context).colorScheme.onSurface),
            items: const [
              DropdownMenuItem<String?>(value: null, child: Text('Father & mother')),
              DropdownMenuItem<String?>(value: 'father', child: Text('Fathers')),
              DropdownMenuItem<String?>(value: 'mother', child: Text('Mothers')),
              DropdownMenuItem<String?>(value: 'guardian', child: Text('Guardians')),
            ],
            onChanged: (value) => onChanged(sectionId, value),
          )),
        ),
      ]),
    );
  }
}

/// One person to write to. `curated` draws the parent directory — the four
/// people a family escalates through, each under the heading the server named
/// — and the staff roll otherwise, with its three buckets.
Future<ChatContact?> pickContact(BuildContext context, {required bool curated}) =>
    showModalBottomSheet<ChatContact>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _ContactPicker(curated: curated),
    );

class _ContactPicker extends StatefulWidget {
  const _ContactPicker({required this.curated});
  final bool curated;

  @override
  State<_ContactPicker> createState() => _ContactPickerState();
}

class _ContactPickerState extends State<_ContactPicker> {
  final _search = TextEditingController();
  List<ChatContact> _rows = [];
  bool _loading = true;
  String _bucket = 'all';
  Timer? _debounce;
  List<ScopeOption> _sections = const [];
  String? _sectionId;
  String? _relation;

  @override
  void initState() {
    super.initState();
    _load();
    if (!widget.curated) {
      familyFilterSections().then((sections) {
        if (mounted) setState(() => _sections = sections);
      }).catchError((Object _) {});
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final rows = widget.curated
          ? await parentContacts(query: _search.text)
          : await pickerContacts(
              query: _search.text,
              bucket: _bucket,
              sectionId: _bucket == 'parent' ? _sectionId : null,
              relation: _bucket == 'parent' ? _relation : null,
            );
      if (!mounted) return;
      setState(() {
        _rows = rows;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _loading = false);
      toast(context, describeChatError(e), bad: true);
    }
  }

  void _onQuery(String _) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 280), _load);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    // The parent directory names its own headings; the staff roll has three
    // fixed buckets, so its chips do the narrowing server-side instead.
    final grouped = <String, List<ChatContact>>{};
    for (final row in _rows) {
      grouped.putIfAbsent(contactHeading(row), () => []).add(row);
    }

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.9),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: const Text('Message someone',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ),
            GestureDetector(
              onTap: () => Navigator.of(context).pop(),
              child: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
          const SizedBox(height: 4),
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              widget.curated
                  ? 'Your child’s teachers, the principal and the school office. '
                      'Who each one is to your child is written under their name.'
                  : 'Everyone your school allows you to message.',
              style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _search,
            onChanged: _onQuery,
            style: const TextStyle(fontSize: 13.5),
            decoration: fieldDeco(
                c, widget.curated ? 'Search by name' : 'Search parent, child, admission or roll no',
                prefix: Icon(Icons.search, size: 18, color: c.faint)),
          ),
          if (!widget.curated) ...[
            const SizedBox(height: 10),
            Row(children: [
              // No Students: schools hand out parent logins, and every parent
              // row names the child, the class and the roll number (0631).
              for (final b in const ['all', 'staff', 'parent'])
                Padding(
                  padding: const EdgeInsets.only(right: 7),
                  child: GestureDetector(
                    onTap: () {
                      setState(() => _bucket = b);
                      _load();
                    },
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                      decoration: BoxDecoration(
                        color: _bucket == b ? c.toneBg[Tone.brand] : c.canvas,
                        borderRadius: BorderRadius.circular(999),
                        border:
                            Border.all(color: _bucket == b ? c.brandSolid : c.hairline),
                      ),
                      child: Text(_bucketLabel(b),
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w700,
                            color: _bucket == b ? c.brandInk : c.muted,
                          )),
                    ),
                  ),
                ),
            ]),
            if (_bucket == 'parent')
              FamilyFilterRow(
                sections: _sections,
                sectionId: _sectionId,
                relation: _relation,
                onChanged: (sectionId, relation) {
                  setState(() {
                    _sectionId = sectionId;
                    _relation = relation;
                  });
                  _load();
                },
              ),
          ],
          if (!_loading && familyRowsCapped(_rows))
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text('Showing the first $familyDirectoryLimit parents. Pick a section to see the rest.',
                  style: TextStyle(fontSize: 11, color: c.tone[Tone.warning])),
            ),
          const SizedBox(height: 12),
          Flexible(
            child: _loading
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 28),
                    child: Center(
                      child: SizedBox(
                        width: 20,
                        height: 20,
                        child:
                            CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                      ),
                    ),
                  )
                : _rows.isEmpty
                    ? Padding(
                        padding: const EdgeInsets.symmetric(vertical: 24),
                        child: Column(children: [
                          Icon(Icons.person_off_outlined, size: 28, color: c.faint),
                          const SizedBox(height: 9),
                          Text('Nobody to show',
                              style: const TextStyle(
                                  fontSize: 14, fontWeight: FontWeight.w700)),
                          const SizedBox(height: 4),
                          Text(
                            _search.text.trim().isNotEmpty
                                ? 'No name matches “${_search.text.trim()}”.'
                                : _bucket == 'parent'
                                    ? 'No parent with a login here. A parent appears once their '
                                        'login is made and their child is active this year.'
                                    : 'Your school has not opened anybody to you here yet.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
                          ),
                        ]),
                      )
                    : SingleChildScrollView(
                        child: Column(children: [
                          for (final entry in grouped.entries) ...[
                            Padding(
                              padding: const EdgeInsets.fromLTRB(0, 8, 0, 6),
                              child: Align(
                                  alignment: Alignment.centerLeft,
                                  child: KLabel(entry.key)),
                            ),
                            for (final person in entry.value)
                              GestureDetector(
                                key: ValueKey(person.rowKey),
                                behavior: HitTestBehavior.opaque,
                                onTap: () => Navigator.of(context).pop(person),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(vertical: 8),
                                  child: Row(children: [
                                    Avatar(person.initials,
                                        size: 36, hueShift: person.id.hashCode.abs() % 3),
                                    const SizedBox(width: 11),
                                    Expanded(child: ContactRowText(person)),
                                    Icon(Icons.chevron_right, size: 18, color: c.faint),
                                  ]),
                                ),
                              ),
                          ],
                        ]),
                      ),
          ),
        ]),
      ),
    );
  }

  static String _bucketLabel(String key) => switch (key) {
        'all' => 'Everyone',
        'staff' => 'Staff',
        'student' => 'Students',
        'parent' => 'Parents',
        'class_teacher' => 'Class teacher',
        'subject_teacher' => 'Subject teachers',
        'principal' => 'Principal',
        'office' => 'School office',
        _ => 'Contacts',
      };

  static String _roleWord(String role) =>
      role.isEmpty ? '' : role[0].toUpperCase() + role.substring(1);
}

/// Several people — a group's roster, or a broadcast's extra members.
Future<List<ChatContact>?> pickPeople(
  BuildContext context, {
  required bool curated,
  String title = 'Who is in it',
}) =>
    showModalBottomSheet<List<ChatContact>>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _PeoplePicker(curated: curated, title: title),
    );

class _PeoplePicker extends StatefulWidget {
  const _PeoplePicker({required this.curated, required this.title});
  final bool curated;
  final String title;

  @override
  State<_PeoplePicker> createState() => _PeoplePickerState();
}

class _PeoplePickerState extends State<_PeoplePicker> {
  final _search = TextEditingController();
  final _picked = <ChatContact>[];
  List<ChatContact> _rows = [];
  bool _loading = true;
  String _bucket = 'all';
  Timer? _debounce;
  List<ScopeOption> _sections = const [];
  String? _sectionId;
  String? _relation;

  @override
  void initState() {
    super.initState();
    _load();
    if (!widget.curated) {
      familyFilterSections().then((sections) {
        if (mounted) setState(() => _sections = sections);
      }).catchError((Object _) {});
    }
  }

  /// Everyone on screen not yet picked, one per person — a parent of two
  /// children is two rows and one recipient.
  List<ChatContact> get _unpicked {
    final seen = <String>{for (final p in _picked) p.id};
    return [
      for (final row in _rows)
        if (seen.add(row.id)) row,
    ];
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final rows = widget.curated
        ? await parentContacts(query: _search.text)
        : await pickerContacts(
            query: _search.text,
            bucket: _bucket,
            sectionId: _bucket == 'parent' ? _sectionId : null,
            relation: _bucket == 'parent' ? _relation : null,
          );
    if (!mounted) return;
    setState(() {
      _rows = rows;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.9),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: Text(widget.title,
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ),
            GestureDetector(
              onTap: () => Navigator.of(context).pop(),
              child: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
          const SizedBox(height: 12),
          TextField(
            controller: _search,
            onChanged: (_) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 280), _load);
            },
            style: const TextStyle(fontSize: 13.5),
            decoration: fieldDeco(
                c, widget.curated ? 'Search by name' : 'Search parent, child, admission or roll no',
                prefix: Icon(Icons.search, size: 18, color: c.faint)),
          ),
          if (!widget.curated) ...[
            const SizedBox(height: 10),
            Row(children: [
              for (final b in const ['all', 'staff', 'parent'])
                Padding(
                  padding: const EdgeInsets.only(right: 7),
                  child: GestureDetector(
                    onTap: () {
                      setState(() => _bucket = b);
                      _load();
                    },
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                      decoration: BoxDecoration(
                        color: _bucket == b ? c.toneBg[Tone.brand] : c.canvas,
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: _bucket == b ? c.brandSolid : c.hairline),
                      ),
                      child: Text(_ContactPickerState._bucketLabel(b),
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w700,
                            color: _bucket == b ? c.brandInk : c.muted,
                          )),
                    ),
                  ),
                ),
            ]),
            if (_bucket == 'parent')
              FamilyFilterRow(
                sections: _sections,
                sectionId: _sectionId,
                relation: _relation,
                onChanged: (sectionId, relation) {
                  setState(() {
                    _sectionId = sectionId;
                    _relation = relation;
                  });
                  _load();
                },
              ),
          ],
          if (!_loading && familyRowsCapped(_rows))
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text('Showing the first $familyDirectoryLimit parents. Pick a section to see the rest.',
                  style: TextStyle(fontSize: 11, color: c.tone[Tone.warning])),
            ),
          // Filter to a section, then take the lot: a group of 1 - A's
          // parents is one tap, not forty.
          if (!_loading && _unpicked.length > 1)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () => setState(() => _picked.addAll(_unpicked)),
                child: Text('Select all ${_unpicked.length}',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: c.brandInk)),
              ),
            ),
          const SizedBox(height: 12),
          Flexible(
            child: _loading
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 28),
                      child: SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                      ),
                    ),
                  )
                : SingleChildScrollView(
                    child: Column(children: [
                      for (final person in _rows)
                        GestureDetector(
                          key: ValueKey(person.rowKey),
                          behavior: HitTestBehavior.opaque,
                          onTap: () => setState(() {
                            final at = _picked.indexWhere((p) => p.id == person.id);
                            if (at >= 0) {
                              _picked.removeAt(at);
                            } else {
                              _picked.add(person);
                            }
                          }),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 8),
                            child: Row(children: [
                              Avatar(person.initials,
                                  size: 36, hueShift: person.id.hashCode.abs() % 3),
                              const SizedBox(width: 11),
                              Expanded(child: ContactRowText(person)),
                              Icon(
                                _picked.any((p) => p.id == person.id)
                                    ? Icons.check_circle
                                    : Icons.circle_outlined,
                                size: 20,
                                color: _picked.any((p) => p.id == person.id)
                                    ? c.brandSolid
                                    : c.hairline,
                              ),
                            ]),
                          ),
                        ),
                    ]),
                  ),
          ),
          const SizedBox(height: 12),
          BrandButton(
            _picked.isEmpty ? 'Pick at least one' : 'Add ${_picked.length}',
            onTap: _picked.isEmpty ? null : () => Navigator.of(context).pop(_picked),
          ),
        ]),
      ),
    );
  }
}

/// A new group, or a new broadcast list. Returns the conversation id.
Future<String?> newGroupSheet(BuildContext context, {required bool broadcast}) =>
    showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _NewGroupSheet(broadcast: broadcast),
    );

class _NewGroupSheet extends StatefulWidget {
  const _NewGroupSheet({required this.broadcast});
  final bool broadcast;

  @override
  State<_NewGroupSheet> createState() => _NewGroupSheetState();
}

class _NewGroupSheetState extends State<_NewGroupSheet> {
  final _name = TextEditingController();
  final _desc = TextEditingController();
  final _members = <ChatContact>[];

  List<ScopeOption> _sections = const [];
  List<ScopeOption> _departments = const [];
  final _pickedSections = <String>{};
  final _pickedDepartments = <String>{};
  List<ChatPerson> _resolved = const [];
  bool _resolving = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    if (widget.broadcast) _loadScopes();
  }

  @override
  void dispose() {
    _name.dispose();
    _desc.dispose();
    super.dispose();
  }

  Future<void> _loadScopes() async {
    final (sections, departments) = await broadcastScopes();
    if (!mounted) return;
    setState(() {
      _sections = sections;
      _departments = departments;
    });
  }

  Future<void> _resolve() async {
    if (_pickedSections.isEmpty && _pickedDepartments.isEmpty) {
      setState(() => _resolved = const []);
      return;
    }
    setState(() => _resolving = true);
    final people =
        await broadcastCandidates(_pickedSections.toList(), _pickedDepartments.toList());
    if (!mounted) return;
    setState(() {
      _resolved = people;
      _resolving = false;
    });
  }

  Future<void> _create() async {
    final name = _name.text.trim();
    if (name.isEmpty) {
      toast(context, 'Give it a name.', bad: true);
      return;
    }
    final memberIds = widget.broadcast
        ? {..._resolved.map((p) => p.id), ..._members.map((m) => m.id)}.toList()
        : _members.map((m) => m.id).toList();
    if (memberIds.isEmpty) {
      toast(context, 'Add at least one other person.', bad: true);
      return;
    }
    setState(() => _saving = true);
    final (id, error) = await createGroup(
      name: name,
      description: _desc.text.trim().isEmpty ? null : _desc.text.trim(),
      memberIds: memberIds,
      isBroadcast: widget.broadcast,
    );
    if (!mounted) return;
    setState(() => _saving = false);
    if (error != null || id == null) {
      toast(context, error ?? 'That could not be created.', bad: true);
      return;
    }
    Navigator.of(context).pop(id);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.92),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: Text(widget.broadcast ? 'New broadcast' : 'New group',
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ),
            GestureDetector(
              onTap: () => Navigator.of(context).pop(),
              child: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
          const SizedBox(height: 4),
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              widget.broadcast
                  ? 'One-way: only you may post, and recipients cannot see each other. '
                      'Pick the classes and departments it goes to.'
                  : 'Everyone added can read everything said from the moment the group '
                      'is made. Who may post and who may add people are switches on the '
                      'group itself, afterwards.',
              style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
            ),
          ),
          const SizedBox(height: 14),
          Flexible(
            child: SingleChildScrollView(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                TextField(
                  controller: _name,
                  style: const TextStyle(fontSize: 13.5),
                  decoration: fieldDeco(
                      c,
                      widget.broadcast
                          ? 'Name — e.g. Fee reminders, Term 2'
                          : 'Name — e.g. Class V A parents'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _desc,
                  minLines: 2,
                  maxLines: 3,
                  style: const TextStyle(fontSize: 13.5),
                  decoration: fieldDeco(c, 'What it is for (optional)'),
                ),
                const SizedBox(height: 16),
                if (widget.broadcast) ...[
                  KLabel('Classes'),
                  const SizedBox(height: 8),
                  if (_sections.isEmpty)
                    Text('No class has a section on the roll yet.',
                        style: TextStyle(fontSize: 12, color: c.muted))
                  else
                    Wrap(spacing: 7, runSpacing: 7, children: [
                      for (final s in _sections)
                        _tick(c, s.label, _pickedSections.contains(s.id), () {
                          setState(() => _pickedSections.contains(s.id)
                              ? _pickedSections.remove(s.id)
                              : _pickedSections.add(s.id));
                          _resolve();
                        }),
                    ]),
                  const SizedBox(height: 16),
                  KLabel('Departments'),
                  const SizedBox(height: 8),
                  if (_departments.isEmpty)
                    Text('This school has no departments on file.',
                        style: TextStyle(fontSize: 12, color: c.muted))
                  else
                    Wrap(spacing: 7, runSpacing: 7, children: [
                      for (final d in _departments)
                        _tick(c, d.label, _pickedDepartments.contains(d.id), () {
                          setState(() => _pickedDepartments.contains(d.id)
                              ? _pickedDepartments.remove(d.id)
                              : _pickedDepartments.add(d.id));
                          _resolve();
                        }),
                    ]),
                  const SizedBox(height: 14),
                  // Who it would actually reach, before it exists: "47
                  // recipients" is the only way to tell whether the right
                  // boxes are ticked.
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: c.canvas,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: c.hairline),
                    ),
                    child: Row(children: [
                      Icon(Icons.group_outlined, size: 17, color: c.muted),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          _resolving
                              ? 'Working out who that reaches…'
                              : _resolved.isEmpty
                                  ? 'Nobody yet — tick a class or a department.'
                                  : '${_resolved.length} recipient${_resolved.length == 1 ? '' : 's'}',
                          style: TextStyle(
                              fontSize: 12.5, fontWeight: FontWeight.w600, color: c.muted),
                        ),
                      ),
                    ]),
                  ),
                  const SizedBox(height: 14),
                ],
                KLabel(widget.broadcast ? 'And these people' : 'Who is in it'),
                const SizedBox(height: 8),
                if (_members.isNotEmpty)
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    for (final m in _members)
                      GestureDetector(
                        onTap: () => setState(() => _members.remove(m)),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
                          decoration: BoxDecoration(
                            color: c.toneBg[Tone.brand],
                            borderRadius: BorderRadius.circular(999),
                          ),
                          child: Row(mainAxisSize: MainAxisSize.min, children: [
                            Text(m.fullName,
                                style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w700,
                                    color: c.brandInk)),
                            const SizedBox(width: 5),
                            Icon(Icons.close, size: 13, color: c.brandInk),
                          ]),
                        ),
                      ),
                  ]),
                const SizedBox(height: 10),
                BrandButton('Add people', ghost: true, icon: Icons.person_add_alt, onTap: () async {
                  // `chatTreatAsPortal`, not `isPortalRole`: an unknown role
                  // must not open the whole-school roll. See `ChatCaps`.
                  final picked = await pickPeople(context, curated: chatTreatAsPortal);
                  if (picked == null || !mounted) return;
                  setState(() {
                    for (final p in picked) {
                      if (!_members.any((m) => m.id == p.id)) _members.add(p);
                    }
                  });
                }),
              ]),
            ),
          ),
          const SizedBox(height: 14),
          BrandButton(
            _saving ? 'Creating…' : (widget.broadcast ? 'Create the list' : 'Create the group'),
            icon: Icons.check,
            onTap: _saving ? null : _create,
          ),
        ]),
      ),
    );
  }

  Widget _tick(SRColors c, String label, bool on, VoidCallback onTap) => GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
          decoration: BoxDecoration(
            color: on ? c.toneBg[Tone.brand] : c.canvas,
            borderRadius: BorderRadius.circular(999),
            border: Border.all(color: on ? c.brandSolid : c.hairline),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            if (on) ...[
              Icon(Icons.check, size: 13, color: c.brandInk),
              const SizedBox(width: 4),
            ],
            Text(label,
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                  color: on ? c.brandInk : c.muted,
                )),
          ]),
        ),
      );
}

/// Which thread to forward into.
Future<Conv?> forwardSheet(BuildContext context, {required String exclude}) =>
    showModalBottomSheet<Conv>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _ForwardSheet(exclude: exclude),
    );

class _ForwardSheet extends StatefulWidget {
  const _ForwardSheet({required this.exclude});
  final String exclude;

  @override
  State<_ForwardSheet> createState() => _ForwardSheetState();
}

class _ForwardSheetState extends State<_ForwardSheet> {
  List<Conv> _convs = [];
  bool _loading = true;
  String _q = '';

  @override
  void initState() {
    super.initState();
    listConversations().then((rows) {
      if (!mounted) return;
      setState(() {
        _convs = rows;
        _loading = false;
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = [
      for (final conv in _convs)
        if (conv.id != widget.exclude &&
            (_q.isEmpty || conv.title.toLowerCase().contains(_q.toLowerCase())))
          conv,
    ];
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.85),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            const Expanded(
              child: Text('Forward to',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ),
            GestureDetector(
              onTap: () => Navigator.of(context).pop(),
              child: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
          const SizedBox(height: 12),
          TextField(
            onChanged: (v) => setState(() => _q = v.trim()),
            style: const TextStyle(fontSize: 13.5),
            decoration: fieldDeco(c, 'Search your conversations',
                prefix: Icon(Icons.search, size: 18, color: c.faint)),
          ),
          const SizedBox(height: 12),
          Flexible(
            child: _loading
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 26),
                      child: SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                      ),
                    ),
                  )
                : SingleChildScrollView(
                    child: Column(children: [
                      for (final conv in shown)
                        GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () => Navigator.of(context).pop(conv),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 9),
                            child: Row(children: [
                              ChatFace(conv: conv, size: 36),
                              const SizedBox(width: 11),
                              Expanded(
                                child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(conv.title,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                              fontSize: 13.5, fontWeight: FontWeight.w600)),
                                      Text(conv.subtitle,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(fontSize: 11.5, color: c.faint)),
                                    ]),
                              ),
                              Icon(Icons.forward, size: 17, color: c.faint),
                            ]),
                          ),
                        ),
                    ]),
                  ),
          ),
        ]),
      ),
    );
  }
}

/// Who, of the people in this group, has read one message.
Future<void> receiptsSheet(BuildContext context, String messageId) => contentSheet<void>(
      context,
      title: 'Who has read this',
      sub: 'A blank time means they have not opened the conversation since it was sent — '
          'which is all the record can honestly say.',
      builder: (ctx, _) => FutureBuilder<List<Receipt>>(
        future: messageReceipts(messageId),
        builder: (context, snap) {
          final c = context.sr;
          if (!snap.hasData) {
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Center(
                child: SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                ),
              ),
            );
          }
          final rows = [for (final r in snap.data!) if (!r.isSender) r];
          if (rows.isEmpty) {
            return Text('Nobody else is in this conversation.',
                style: TextStyle(fontSize: 12.5, color: c.muted));
          }
          return Column(children: [
            for (final r in rows)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8),
                child: Row(children: [
                  Avatar(AppState.initialsOf(r.fullName),
                      size: 32, hueShift: r.profileId.hashCode.abs() % 3),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Text(r.fullName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                  ),
                  if (r.readAt != null)
                    Row(children: [
                      Icon(Icons.done_all, size: 14, color: c.tone[Tone.success]),
                      const SizedBox(width: 5),
                      Text('${dayLabel(r.readAt!)} · ${clockOf(r.readAt!)}',
                          style: TextStyle(fontSize: 11, color: c.muted)),
                    ])
                  else
                    Text('Not yet', style: TextStyle(fontSize: 11, color: c.faint)),
                ]),
              ),
          ]);
        },
      ),
    );

/// Why a message is being reported. The queue's snapshot of what was said is
/// written by the database, not by this sheet.
Future<String?> reportSheet(BuildContext context) => showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => const ReportSheet(),
    );

/// The sheet `reportSheet` opens. A widget of its own so the text field's
/// controller lives exactly as long as the sheet does: the sheet is still
/// sliding away, rebuilding its field as the keyboard drops, after
/// `showModalBottomSheet` has handed back the reason. A controller the caller
/// disposed then is "used after being disposed", Flutter's red error panel.
class ReportSheet extends StatefulWidget {
  const ReportSheet({super.key});

  @override
  State<ReportSheet> createState() => _ReportSheetState();
}

class _ReportSheetState extends State<ReportSheet> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          const Align(
            alignment: Alignment.centerLeft,
            child: Text('Report this message',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          ),
          const SizedBox(height: 5),
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              'It goes to whoever moderates chat at your school, with the message '
              'and the thread attached. The sender is not told.',
              style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
            ),
          ),
          const SizedBox(height: 14),
          TextField(
            controller: _controller,
            minLines: 3,
            maxLines: 5,
            autofocus: true,
            style: const TextStyle(fontSize: 13.5),
            decoration: fieldDeco(c, 'What is wrong with it?'),
          ),
          const SizedBox(height: 14),
          BrandButton('Send the report', icon: Icons.flag_outlined, onTap: () {
            final text = _controller.text.trim();
            if (text.isEmpty) {
              toast(context, 'Say what is wrong with it.', bad: true);
              return;
            }
            Navigator.of(context).pop(text);
          }),
        ]),
      ),
    );
  }
}

/// When a queued message should go. Three answers people actually want, and
/// the picker for everything else.
Future<DateTime?> scheduleWhenSheet(BuildContext context) async {
  final now = DateTime.now();
  final options = <(String, String, DateTime)>[
    if (appOnlyExtras)
      ('In an hour', clockOf(now.add(const Duration(hours: 1))),
          now.add(const Duration(hours: 1))),
    ('This evening', '6:00 pm',
        DateTime(now.year, now.month, now.day, 18).isAfter(now)
            ? DateTime(now.year, now.month, now.day, 18)
            : DateTime(now.year, now.month, now.day + 1, 18)),
    ('Tomorrow morning', '8:00 am', DateTime(now.year, now.month, now.day + 1, 8)),
  ];

  DateTime? chosen;
  await showModalBottomSheet<void>(
    context: context,
    backgroundColor: Colors.transparent,
    builder: (ctx) {
      final c = ctx.sr;
      return SafeArea(
        top: false,
        child: Container(
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
          ),
          padding: const EdgeInsets.fromLTRB(12, 14, 12, 10),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Center(
              child: Container(
                width: 38,
                height: 4,
                decoration:
                    BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
              ),
            ),
            const SizedBox(height: 14),
            const Padding(
              padding: EdgeInsets.fromLTRB(8, 0, 8, 10),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text('Send it later',
                    style: TextStyle(fontSize: 16.5, fontWeight: FontWeight.w700)),
              ),
            ),
            for (final (label, stamp, at) in options)
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () {
                  chosen = at;
                  Navigator.of(ctx).pop();
                },
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                  child: Row(children: [
                    Icon(Icons.schedule, size: 19, color: c.muted),
                    const SizedBox(width: 13),
                    Expanded(
                      child: Text(label,
                          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                    ),
                    Text(stamp, style: TextStyle(fontSize: 12, color: c.faint)),
                  ]),
                ),
              ),
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () async {
                final date = await showDatePicker(
                  context: ctx,
                  initialDate: now,
                  firstDate: now,
                  lastDate: now.add(const Duration(days: 365)),
                );
                if (date == null || !ctx.mounted) return;
                final time = await showTimePicker(
                  context: ctx,
                  initialTime: TimeOfDay.fromDateTime(now.add(const Duration(hours: 1))),
                );
                if (time == null || !ctx.mounted) return;
                chosen = DateTime(date.year, date.month, date.day, time.hour, time.minute);
                Navigator.of(ctx).pop();
              },
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                child: Row(children: [
                  Icon(Icons.event, size: 19, color: c.muted),
                  const SizedBox(width: 13),
                  const Text('Pick a day and time',
                      style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                ]),
              ),
            ),
            const SizedBox(height: 6),
          ]),
        ),
      );
    },
  );
  return chosen;
}

/// The queue: what is waiting to go, and what failed. Returns a conversation
/// id if the reader asked to open one.
Future<String?> scheduledSheet(BuildContext context) => showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => const _ScheduledSheet(),
    );

class _ScheduledSheet extends StatefulWidget {
  const _ScheduledSheet();

  @override
  State<_ScheduledSheet> createState() => _ScheduledSheetState();
}

class _ScheduledSheetState extends State<_ScheduledSheet> {
  List<Scheduled> _rows = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final rows = await scheduledMessages();
    if (!mounted) return;
    setState(() {
      _rows = rows;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.85),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Center(
          child: Container(
            width: 38,
            height: 4,
            decoration:
                BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
          ),
        ),
        const SizedBox(height: 14),
        Row(children: [
          const Expanded(
            child: Text('Scheduled messages',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          ),
          GestureDetector(
            onTap: () => Navigator.of(context).pop(),
            child: Icon(Icons.close, size: 20, color: c.faint),
          ),
        ]),
        const SizedBox(height: 4),
        Align(
          alignment: Alignment.centerLeft,
          child: Text(
            'Sent by the school’s own sweep, whether this phone is awake or not. '
            'A sent one leaves this list and lives in its conversation.',
            style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
          ),
        ),
        const SizedBox(height: 14),
        Flexible(
          child: _loading
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 26),
                    child: SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                    ),
                  ),
                )
              : _rows.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.symmetric(vertical: 22),
                      child: Column(children: [
                        Icon(Icons.schedule_send_outlined, size: 28, color: c.faint),
                        const SizedBox(height: 9),
                        const Text('Nothing queued',
                            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 4),
                        Text('Write a message, then tap the clock in the composer.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12, height: 1.45, color: c.muted)),
                      ]),
                    )
                  : SingleChildScrollView(
                      child: Column(children: [
                        for (final row in _rows)
                          Container(
                            margin: const EdgeInsets.only(bottom: 10),
                            padding: const EdgeInsets.all(13),
                            decoration: BoxDecoration(
                              color: c.canvas,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(
                                  color: row.status == 'failed'
                                      ? c.tone[Tone.destructive]!
                                      : c.hairline),
                            ),
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(children: [
                                    Expanded(
                                      child: Text(row.conversationName,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                              fontSize: 13, fontWeight: FontWeight.w700)),
                                    ),
                                    Pill(
                                      row.status == 'failed'
                                          ? 'Did not go'
                                          : '${dayLabel(row.sendAt)} · ${clockOf(row.sendAt)}',
                                      tone: row.status == 'failed'
                                          ? Tone.destructive
                                          : Tone.brand,
                                    ),
                                  ]),
                                  const SizedBox(height: 7),
                                  Text(stripMentions(row.body),
                                      maxLines: 3,
                                      style: TextStyle(
                                          fontSize: 12.5, height: 1.45, color: c.muted)),
                                  if (row.failureReason != null) ...[
                                    const SizedBox(height: 6),
                                    Text(row.failureReason!,
                                        style: TextStyle(
                                            fontSize: 11.5,
                                            color: c.tone[Tone.destructive])),
                                  ],
                                  const SizedBox(height: 10),
                                  Row(children: [
                                    if (appOnlyExtras)
                                    GestureDetector(
                                      onTap: () =>
                                          Navigator.of(context).pop(row.conversationId),
                                      child: Text('Open the conversation',
                                          style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.w700,
                                              color: c.brandInk)),
                                    ),
                                    const Spacer(),
                                    GestureDetector(
                                      onTap: () async {
                                        final error = row.status == 'failed'
                                            ? await dismissScheduled(row.id)
                                            : await cancelScheduled(row.id);
                                        if (!context.mounted) return;
                                        if (error != null) {
                                          toast(context, error, bad: true);
                                          return;
                                        }
                                        _load();
                                      },
                                      child: Text(
                                          row.status == 'failed' ? 'Dismiss' : 'Cancel it',
                                          style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.w700,
                                              color: c.tone[Tone.destructive])),
                                    ),
                                  ]),
                                ]),
                          ),
                      ]),
                    ),
        ),
      ]),
    );
  }
}

/// Starred, or @mentioned — the same list with a different source. Returns
/// `(conversationId, messageId)` to open on.
Future<(String, String)?> foundMessagesSheet(BuildContext context, {required bool mentions}) =>
    showModalBottomSheet<(String, String)>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _FoundSheet(mentions: mentions),
    );

class _FoundSheet extends StatefulWidget {
  const _FoundSheet({required this.mentions});
  final bool mentions;

  @override
  State<_FoundSheet> createState() => _FoundSheetState();
}

class _FoundSheetState extends State<_FoundSheet> {
  List<FoundMsg> _rows = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    (widget.mentions ? mentionedMessages() : starredMessages()).then((rows) {
      if (!mounted) return;
      setState(() {
        _rows = rows;
        _loading = false;
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.85),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Center(
          child: Container(
            width: 38,
            height: 4,
            decoration:
                BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
          ),
        ),
        const SizedBox(height: 14),
        Row(children: [
          Expanded(
            child: Text(widget.mentions ? 'Mentions' : 'Starred messages',
                style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          ),
          GestureDetector(
            onTap: () => Navigator.of(context).pop(),
            child: Icon(Icons.close, size: 20, color: c.faint),
          ),
        ]),
        const SizedBox(height: 14),
        Flexible(
          child: _loading
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 26),
                    child: SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                    ),
                  ),
                )
              : _rows.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.symmetric(vertical: 22),
                      child: Column(children: [
                        Icon(widget.mentions ? Icons.alternate_email : Icons.star_outline,
                            size: 28, color: c.faint),
                        const SizedBox(height: 9),
                        Text(widget.mentions ? 'Nobody has named you' : 'Nothing starred',
                            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 4),
                        Text(
                          widget.mentions
                              ? 'A message that writes @your name in a group collects here.'
                              : 'Hold a message and star it to find it again here.',
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
                        ),
                      ]),
                    )
                  : SingleChildScrollView(
                      child: Column(children: [
                        for (final row in _rows)
                          GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: () => Navigator.of(context)
                                .pop((row.conversationId, row.msg.id)),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 10),
                              child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(children: [
                                      Expanded(
                                        child: Text(row.conversationName,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(
                                                fontSize: 12,
                                                fontWeight: FontWeight.w700,
                                                color: c.brandInk)),
                                      ),
                                      Text(listStamp(row.msg.createdAt),
                                          style: TextStyle(fontSize: 10.5, color: c.faint)),
                                    ]),
                                    const SizedBox(height: 3),
                                    Text(row.msg.preview,
                                        maxLines: 3,
                                        style: TextStyle(
                                            fontSize: 12.5, height: 1.45, color: c.muted)),
                                  ]),
                            ),
                          ),
                      ]),
                    ),
        ),
      ]),
    );
  }
}

/// The school's saved replies, and this person's own. `pick` returns one to
/// drop into the composer; otherwise it is a manager.
Future<SavedReply?> savedRepliesSheet(BuildContext context, {required bool pick}) =>
    showModalBottomSheet<SavedReply>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _SavedRepliesSheet(pick: pick),
    );

class _SavedRepliesSheet extends StatefulWidget {
  const _SavedRepliesSheet({required this.pick});
  final bool pick;

  @override
  State<_SavedRepliesSheet> createState() => _SavedRepliesSheetState();
}

class _SavedRepliesSheetState extends State<_SavedRepliesSheet> {
  final _title = TextEditingController();
  final _body = TextEditingController();
  final _shortcut = TextEditingController();
  List<SavedReply> _rows = [];
  bool _loading = true;
  bool _adding = false;
  bool _shared = false;
  String? _editingId;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    _shortcut.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final rows = await savedReplies();
    if (!mounted) return;
    setState(() {
      _rows = rows;
      _loading = false;
    });
  }

  Future<void> _save() async {
    final error = await saveReply(
      id: _editingId,
      title: _title.text,
      body: _body.text,
      shortcut: _shortcut.text,
      isShared: _shared,
    );
    if (!mounted) return;
    if (error != null) {
      toast(context, error, bad: true);
      return;
    }
    setState(() {
      _adding = false;
      _editingId = null;
      _title.clear();
      _body.clear();
      _shortcut.clear();
      _shared = false;
    });
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.9),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            const Expanded(
              child: Text('Saved replies',
                  style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ),
            GestureDetector(
              onTap: () => Navigator.of(context).pop(),
              child: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
          const SizedBox(height: 4),
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              'A sentence the school says every week. Yours are private; a shared one '
              'is the office’s and anybody may use it.',
              style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
            ),
          ),
          const SizedBox(height: 14),
          Flexible(
            child: SingleChildScrollView(
              child: Column(children: [
                if (_loading)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 24),
                    child: SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                    ),
                  )
                else if (_rows.isEmpty && !_adding)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 18),
                    child: Column(children: [
                      Icon(Icons.bolt_outlined, size: 28, color: c.faint),
                      const SizedBox(height: 9),
                      const Text('Nothing saved yet',
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                      const SizedBox(height: 4),
                      Text('Save the answer you type forty times a term.',
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 12, height: 1.45, color: c.muted)),
                    ]),
                  )
                else
                  for (final row in _rows)
                    Container(
                      margin: const EdgeInsets.only(bottom: 9),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: c.canvas,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: c.hairline),
                      ),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(children: [
                          Expanded(
                            child: Text(row.title,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                    fontSize: 13, fontWeight: FontWeight.w700)),
                          ),
                          if (row.shortcut != null) ...[
                            Pill('/${row.shortcut}', tone: Tone.neutral),
                            const SizedBox(width: 6),
                          ],
                          if (row.isShared) Pill('Shared', tone: Tone.info),
                        ]),
                        const SizedBox(height: 6),
                        Text(row.body,
                            maxLines: 4,
                            style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
                        const SizedBox(height: 10),
                        Row(children: [
                          if (widget.pick)
                            GestureDetector(
                              onTap: () => Navigator.of(context).pop(row),
                              child: Text('Use it',
                                  style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                      color: c.brandInk)),
                            ),
                          const Spacer(),
                          GestureDetector(
                            onTap: () => setState(() {
                              _adding = true;
                              _editingId = row.id;
                              _title.text = row.title;
                              _body.text = row.body;
                              _shortcut.text = row.shortcut ?? '';
                              _shared = row.isShared;
                            }),
                            child: Text('Edit',
                                style: TextStyle(
                                    fontSize: 12, fontWeight: FontWeight.w700, color: c.muted)),
                          ),
                          const SizedBox(width: 14),
                          GestureDetector(
                            onTap: () async {
                              final error = await deleteReply(row.id);
                              if (!context.mounted) return;
                              if (error != null) {
                                toast(context, error, bad: true);
                                return;
                              }
                              _load();
                            },
                            child: Text('Delete',
                                style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w700,
                                    color: c.tone[Tone.destructive])),
                          ),
                        ]),
                      ]),
                    ),
                if (_adding) ...[
                  const SizedBox(height: 6),
                  TextField(
                    controller: _title,
                    style: const TextStyle(fontSize: 13.5),
                    decoration: fieldDeco(c, 'What it is called'),
                  ),
                  const SizedBox(height: 9),
                  TextField(
                    controller: _body,
                    minLines: 3,
                    maxLines: 6,
                    style: const TextStyle(fontSize: 13.5),
                    decoration: fieldDeco(c, 'What it says'),
                  ),
                  const SizedBox(height: 9),
                  TextField(
                    controller: _shortcut,
                    style: const TextStyle(fontSize: 13.5),
                    decoration: fieldDeco(c, 'Shortcut (optional) — typed as /name'),
                  ),
                  const SizedBox(height: 11),
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => setState(() => _shared = !_shared),
                    child: Row(children: [
                      Icon(_shared ? Icons.check_box : Icons.check_box_outline_blank,
                          size: 20, color: _shared ? c.brandSolid : c.faint),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text('Share it with the whole school',
                            style: TextStyle(fontSize: 12.5, color: c.muted)),
                      ),
                    ]),
                  ),
                  const SizedBox(height: 12),
                  BrandButton('Save it', icon: Icons.check, onTap: _save),
                  const SizedBox(height: 8),
                  BrandButton('Cancel',
                      ghost: true,
                      onTap: () => setState(() {
                            _adding = false;
                            _editingId = null;
                          })),
                ],
              ]),
            ),
          ),
          if (!_adding) ...[
            const SizedBox(height: 12),
            BrandButton('New saved reply',
                ghost: true, icon: Icons.add, onTap: () => setState(() => _adding = true)),
          ],
        ]),
      ),
    );
  }
}

/// A group: its name, its three permission switches, its roster and its
/// files. The web's `GroupInfoPanel`, as a sheet.
Future<void> groupInfoSheet(
  BuildContext context, {
  required Conv conv,
  required List<GroupMember> members,
  required bool iAmAdmin,
}) =>
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _GroupInfoSheet(conv: conv, members: members, iAmAdmin: iAmAdmin),
    );

class _GroupInfoSheet extends StatefulWidget {
  const _GroupInfoSheet({required this.conv, required this.members, required this.iAmAdmin});
  final Conv conv;
  final List<GroupMember> members;
  final bool iAmAdmin;

  @override
  State<_GroupInfoSheet> createState() => _GroupInfoSheetState();
}

class _GroupInfoSheetState extends State<_GroupInfoSheet> {
  late final _name = TextEditingController(text: widget.conv.group?.name ?? '');
  late final _desc = TextEditingController(text: widget.conv.group?.description ?? '');

  late List<GroupMember> _members = widget.members;
  late String _sendPolicy = widget.conv.group?.sendPolicy ?? 'everyone';
  late String _addPolicy = widget.conv.group?.addPolicy ?? 'admins_only';
  late String _editPolicy = widget.conv.group?.editPolicy ?? 'admins_only';

  List<Att> _files = const [];
  bool _editingDetails = false;
  bool _saving = false;

  /// A class or department group is managed by the school's own sync — the
  /// RPCs refuse to rename it or add to it, so the controls are absent rather
  /// than present and refused.
  bool get _custom => widget.conv.group?.isCustom ?? false;
  bool get _canEditDetails => _custom && (widget.iAmAdmin || _editPolicy == 'everyone');
  bool get _canAdd => _custom && (widget.iAmAdmin || _addPolicy == 'everyone');

  @override
  void initState() {
    super.initState();
    conversationAttachments(widget.conv.id).then((files) {
      if (mounted) setState(() => _files = files);
    });
  }

  @override
  void dispose() {
    _name.dispose();
    _desc.dispose();
    super.dispose();
  }

  Future<void> _refreshMembers() async {
    final rows = await groupMembers(widget.conv.id);
    if (mounted) setState(() => _members = rows);
  }

  Future<void> _saveDetails() async {
    setState(() => _saving = true);
    // Every argument named, always — `update_group_conversation` has two
    // signatures and an unnamed call is ambiguous (see `updateGroup`).
    final error = await updateGroup(
      widget.conv.id,
      name: _name.text.trim().isEmpty ? null : _name.text.trim(),
      description: _desc.text.trim(),
    );
    if (!mounted) return;
    setState(() {
      _saving = false;
      if (error == null) _editingDetails = false;
    });
    if (error != null) toast(context, error, bad: true);
  }

  /// One handler for all three switches. Each reads "only admins can …", so
  /// ON means `admins_only`. A refusal puts the switch back.
  Future<void> _setPolicy(String which, bool adminsOnly) async {
    final value = adminsOnly ? 'admins_only' : 'everyone';
    final before = switch (which) {
      'send' => _sendPolicy,
      'add' => _addPolicy,
      _ => _editPolicy,
    };
    setState(() {
      if (which == 'send') _sendPolicy = value;
      if (which == 'add') _addPolicy = value;
      if (which == 'edit') _editPolicy = value;
    });
    final error = await updateGroup(
      widget.conv.id,
      sendPolicy: which == 'send' ? value : null,
      addPolicy: which == 'add' ? value : null,
      editPolicy: which == 'edit' ? value : null,
    );
    if (!mounted) return;
    if (error != null) {
      setState(() {
        if (which == 'send') _sendPolicy = before;
        if (which == 'add') _addPolicy = before;
        if (which == 'edit') _editPolicy = before;
      });
      toast(context, error, bad: true);
    }
  }

  void _memberMenu(GroupMember member) {
    if (!widget.iAmAdmin || !_custom) return;
    if (member.isSynced) {
      toast(context, 'This person is on the group because the school record puts them there.');
      return;
    }
    menuSheet(context, title: member.fullName, rows: [
      MenuRow(member.isAdmin ? 'Dismiss as admin' : 'Make group admin',
          icon: member.isAdmin ? Icons.remove_moderator_outlined : Icons.add_moderator_outlined,
          onTap: () async {
            final error = await setGroupAdmin(widget.conv.id, member.id, !member.isAdmin);
            if (!mounted) return;
            if (error != null) {
              toast(context, error, bad: true);
              return;
            }
            _refreshMembers();
          }),
      MenuRow('Remove from group', icon: Icons.person_remove_outlined, danger: true, onTap: () async {
        final error = await removeGroupMember(widget.conv.id, member.id);
        if (!mounted) return;
        if (error != null) {
          toast(context, error, bad: true);
          return;
        }
        _refreshMembers();
      }),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final group = widget.conv.group;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.92),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        ),
        padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Center(
            child: Container(
              width: 38,
              height: 4,
              decoration:
                  BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            ChatFace(conv: widget.conv, size: 46),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(group?.name ?? 'Group',
                    maxLines: 2,
                    style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                Text(widget.conv.subtitle, style: TextStyle(fontSize: 12, color: c.muted)),
              ]),
            ),
            GestureDetector(
              onTap: () => Navigator.of(context).pop(),
              child: Icon(Icons.close, size: 20, color: c.faint),
            ),
          ]),
          const SizedBox(height: 14),
          Flexible(
            child: SingleChildScrollView(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (group?.isBroadcast == true)
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: c.toneBg[Tone.warning],
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Row(children: [
                      Icon(Icons.campaign_outlined, size: 17, color: c.tone[Tone.warning]),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Broadcast list — a one-way announcement channel. Only admins post, '
                          'add recipients or rename it.',
                          style: TextStyle(
                              fontSize: 12, height: 1.45, color: c.tone[Tone.warning]),
                        ),
                      ),
                    ]),
                  )
                else if (!_custom)
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: c.canvas,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: c.hairline),
                    ),
                    child: Row(children: [
                      Icon(Icons.sync, size: 17, color: c.muted),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Membership follows the school record automatically — a child moving '
                          'class moves with it. Its name and roster cannot be edited here.',
                          style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
                        ),
                      ),
                    ]),
                  ),

                if (group?.description != null && !_editingDetails) ...[
                  const SizedBox(height: 14),
                  KLabel('What it is for'),
                  const SizedBox(height: 6),
                  Text(group!.description!,
                      style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
                ],

                if (_canEditDetails) ...[
                  const SizedBox(height: 14),
                  if (!_editingDetails)
                    BrandButton('Edit name and description',
                        ghost: true,
                        icon: Icons.edit_outlined,
                        onTap: () => setState(() => _editingDetails = true))
                  else ...[
                    KLabel('Name'),
                    const SizedBox(height: 7),
                    TextField(
                      controller: _name,
                      style: const TextStyle(fontSize: 13.5),
                      decoration: fieldDeco(c, 'What the group is called'),
                    ),
                    const SizedBox(height: 10),
                    KLabel('Description'),
                    const SizedBox(height: 7),
                    TextField(
                      controller: _desc,
                      minLines: 2,
                      maxLines: 4,
                      style: const TextStyle(fontSize: 13.5),
                      decoration: fieldDeco(c, 'What it is for'),
                    ),
                    const SizedBox(height: 11),
                    BrandButton(_saving ? 'Saving…' : 'Save',
                        icon: Icons.check, onTap: _saving ? null : _saveDetails),
                    const SizedBox(height: 7),
                    BrandButton('Cancel',
                        ghost: true, onTap: () => setState(() => _editingDetails = false)),
                  ],
                ],

                // ── the three switches (0295) ──
                //    Changing a PERMISSION stays admin-only whatever the edit
                //    policy says: a group opened for editing could otherwise
                //    be taken over by a member flipping them back.
                if (_custom && widget.iAmAdmin) ...[
                  const SizedBox(height: 18),
                  KLabel('Group permissions'),
                  const SizedBox(height: 4),
                  _switch(c, 'Only admins can send messages', _sendPolicy == 'admins_only',
                      (v) => _setPolicy('send', v)),
                  _switch(c, 'Only admins can add members', _addPolicy == 'admins_only',
                      (v) => _setPolicy('add', v)),
                  _switch(c, 'Only admins can edit group info', _editPolicy == 'admins_only',
                      (v) => _setPolicy('edit', v)),
                ],

                const SizedBox(height: 18),
                Row(children: [
                  Expanded(child: KLabel('${_members.length} members')),
                  if (_canAdd)
                    GestureDetector(
                      onTap: () async {
                        // Fail closed while the role is unknown — see `ChatCaps`.
                        final picked = await pickPeople(context,
                            curated: chatTreatAsPortal, title: 'Add to the group');
                        if (picked == null || !context.mounted) return;
                        for (final person in picked) {
                          final error = await addGroupMember(widget.conv.id, person.id);
                          if (error != null && context.mounted) {
                            toast(context, error, bad: true);
                            break;
                          }
                        }
                        _refreshMembers();
                      },
                      child: Row(children: [
                        Icon(Icons.person_add_alt, size: 15, color: c.brandInk),
                        const SizedBox(width: 5),
                        Text('Add member',
                            style: TextStyle(
                                fontSize: 12, fontWeight: FontWeight.w700, color: c.brandInk)),
                      ]),
                    ),
                ]),
                const SizedBox(height: 8),
                for (final member in _members)
                  GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => _memberMenu(member),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Row(children: [
                        Avatar(member.initials,
                            size: 34, hueShift: member.id.hashCode.abs() % 3),
                        const SizedBox(width: 11),
                        Expanded(
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(member.fullName,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        fontSize: 13, fontWeight: FontWeight.w600)),
                                Text(
                                    member.id == _app.session?.user.id
                                        ? 'You'
                                        : _ContactPickerState._roleWord(member.role),
                                    style: TextStyle(fontSize: 11, color: c.faint)),
                              ]),
                        ),
                        if (member.isAdmin) Pill('Admin', tone: Tone.brand),
                        if (widget.iAmAdmin && _custom && !member.isSynced) ...[
                          const SizedBox(width: 6),
                          Icon(Icons.more_vert, size: 17, color: c.faint),
                        ],
                      ]),
                    ),
                  ),

                const SizedBox(height: 18),
                KLabel('Files shared here'),
                const SizedBox(height: 8),
                _fileList(c, _files),
                const SizedBox(height: 8),
              ]),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _switch(SRColors c, String label, bool on, ValueChanged<bool> onChanged) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(children: [
          Expanded(
            child: Text(label, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
          ),
          // The whole row is NOT a tap target: a switch inside a label is the
          // bug that freezes a page in the web app, and the same confusion of
          // two hit areas is worth avoiding here.
          Switch(
            value: on,
            onChanged: onChanged,
            activeTrackColor: c.brandSolid,
          ),
        ]),
      );
}

/// A direct thread: who this is, and every file the two of you have sent.
Future<void> threadInfoSheet(
  BuildContext context, {
  required Conv conv,
  required bool online,
}) =>
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => _ThreadInfoSheet(conv: conv, online: online),
    );

class _ThreadInfoSheet extends StatefulWidget {
  const _ThreadInfoSheet({required this.conv, required this.online});
  final Conv conv;
  final bool online;

  @override
  State<_ThreadInfoSheet> createState() => _ThreadInfoSheetState();
}

class _ThreadInfoSheetState extends State<_ThreadInfoSheet> {
  List<Att> _files = const [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    conversationAttachments(widget.conv.id).then((files) {
      if (!mounted) return;
      setState(() {
        _files = files;
        _loading = false;
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final other = widget.conv.other;
    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Center(
          child: Container(
            width: 38,
            height: 4,
            decoration:
                BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
          ),
        ),
        const SizedBox(height: 16),
        ChatFace(conv: widget.conv, size: 64, online: widget.online),
        const SizedBox(height: 10),
        Text(widget.conv.title,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        const SizedBox(height: 3),
        Text(
          widget.conv.contactLabel ??
              (widget.online
                  ? 'Online'
                  : other?.lastSeenAt != null
                      ? 'Last seen ${relative(other!.lastSeenAt!)}'
                      : widget.conv.subtitle),
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 12.5, color: c.muted),
        ),
        const SizedBox(height: 18),
        Align(alignment: Alignment.centerLeft, child: KLabel('Files shared here')),
        const SizedBox(height: 8),
        Flexible(
          child: SingleChildScrollView(
            child: _loading
                ? Padding(
                    padding: const EdgeInsets.symmetric(vertical: 22),
                    child: Center(
                      child: SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                      ),
                    ),
                  )
                : _fileList(c, _files),
          ),
        ),
      ]),
    );
  }
}

/// The file strip both info sheets end with.
Widget _fileList(SRColors c, List<Att> files) {
  if (files.isEmpty) {
    return Align(
      alignment: Alignment.centerLeft,
      child: Text('Nothing has been shared here yet.',
          style: TextStyle(fontSize: 12.5, color: c.muted)),
    );
  }
  return Column(children: [
    for (final att in files)
      GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () {
          final url = att.downloadUrl ?? att.url;
          if (url != null) launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
        },
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(children: [
            Container(
              width: 36,
              height: 36,
              alignment: Alignment.center,
              decoration:
                  BoxDecoration(color: c.canvas, borderRadius: BorderRadius.circular(11)),
              child: Icon(
                att.isImage
                    ? Icons.image_outlined
                    : att.isAudio
                        ? Icons.mic_none
                        : att.isPdf
                            ? Icons.picture_as_pdf_outlined
                            : Icons.description_outlined,
                size: 18,
                color: c.muted,
              ),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(att.fileName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                Text(att.sizeLabel, style: TextStyle(fontSize: 10.5, color: c.faint)),
              ]),
            ),
            Icon(Icons.open_in_new, size: 16, color: c.faint),
          ]),
        ),
      ),
  ]);
}
