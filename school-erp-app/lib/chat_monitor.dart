import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'chat_data.dart';
import 'chat_screens.dart' show toast, fieldDeco, listStamp, dayLabel, clockOf;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

/* ==========================================================================
 * Monitored chats — the web's `/chat/monitor` and `/chat/monitor/[id]`.
 *
 * STAFF ONLY. The hub never offers this to a family (`chatTreatAsPortal`),
 * and every read underneath it short-circuits for one anyway.
 *
 * Deliberately NOT `LiveChatThread`: nobody's message is "mine" here, there
 * is nothing to react to, star or pin, and no read receipt to send — the
 * reader is not a participant. Every message is drawn the same way, which is
 * the visible difference between reading your own conversation and
 * supervising someone else's. It IS live, and catches up on reconnect,
 * because supervision that is minutes out of date is not supervision.
 * ========================================================================== */

const _kindLabel = {
  'class': 'Class group',
  'department': 'Department group',
  'custom': 'Group',
  'broadcast': 'Broadcast list',
  'direct': 'One-to-one chat',
};

const _reachLabel = {
  MonitorReach.administrator: 'As an administrator',
  MonitorReach.school: 'School-wide',
  MonitorReach.section: 'Class monitor',
  MonitorReach.department: 'Department monitor',
};

const _reachSentence = {
  MonitorReach.administrator:
      'You see every conversation in this school, because you are an administrator.',
  MonitorReach.school: 'You have been assigned to watch every conversation in this school.',
  MonitorReach.section: 'These come from the classes you have been assigned to watch.',
  MonitorReach.department: 'These come from the departments you have been assigned to watch.',
};

Tone _kindTone(String kind) => switch (kind) {
      'class' => Tone.info,
      'department' => Tone.brand,
      'broadcast' => Tone.warning,
      'direct' => Tone.success,
      _ => Tone.neutral,
    };

IconData _kindIcon(String kind) => switch (kind) {
      'class' => Icons.school_outlined,
      'department' => Icons.apartment_outlined,
      'broadcast' => Icons.campaign_outlined,
      'direct' => Icons.forum_outlined,
      _ => Icons.groups_outlined,
    };

class _KindTile extends StatelessWidget {
  const _KindTile(this.kind, {this.size = 44});
  final String kind;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final tone = _kindTone(kind);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: c.toneBg[tone],
        borderRadius: BorderRadius.circular(size * 0.3),
      ),
      child: Icon(_kindIcon(kind), size: size * 0.46, color: c.tone[tone]),
    );
  }
}

Widget _backButton(BuildContext context, SRColors c) => GestureDetector(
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
    );

Widget _tag(SRColors c, String label, {Tone tone = Tone.neutral, IconData? icon}) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
      decoration: BoxDecoration(
        color: tone == Tone.neutral ? c.canvas : c.toneBg[tone],
        borderRadius: BorderRadius.circular(99),
        border: Border.all(
            color: tone == Tone.neutral ? c.hairline : c.tone[tone]!.withValues(alpha: 0.25)),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (icon != null) ...[
          Icon(icon, size: 10, color: tone == Tone.neutral ? c.muted : c.tone[tone]),
          const SizedBox(width: 3),
        ],
        Text(label.toUpperCase(),
            style: TextStyle(
              fontSize: 9,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.4,
              color: tone == Tone.neutral ? c.muted : c.tone[tone],
            )),
      ]),
    );

/* ==========================================================================
 * The list
 * ========================================================================== */

class MonitoredChatsScreen extends StatefulWidget {
  const MonitoredChatsScreen({super.key});

  @override
  State<MonitoredChatsScreen> createState() => _MonitoredChatsScreenState();
}

class _MonitoredChatsScreenState extends State<MonitoredChatsScreen> {
  final _search = TextEditingController();
  Timer? _debounce;

  List<MonitoredConv> _rows = [];
  int _total = 0;
  bool _loading = true;
  bool _searching = false;
  bool _everHadRows = false;
  String? _error;

  /// 'all' · 'direct' · 'class' · 'department' · 'other' — the web's tabs.
  String _filter = 'all';
  String _q = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    if (!chatIsLive) {
      setState(() {
        _loading = false;
        _error = 'Still reconnecting — your monitored chats appear once the connection is back.';
      });
      return;
    }
    if (!quiet) setState(() => _loading = true);
    try {
      final (rows, total) = await monitoredConversations(search: _q);
      if (!mounted) return;
      setState(() {
        _rows = rows;
        _total = total;
        if (rows.isNotEmpty) _everHadRows = true;
        _loading = false;
        _searching = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _searching = false;
        _error = describeChatError(e);
      });
    }
  }

  void _onQuery(String v) {
    final term = v.trim();
    _debounce?.cancel();
    // A single character against every conversation in a school is a scan
    // that returns everything — wait for a term worth a query.
    if (term.isNotEmpty && term.length < 2) return;
    if (term == _q) return;
    setState(() {
      _q = term;
      _searching = true;
    });
    _debounce = Timer(const Duration(milliseconds: 300), () => _load(quiet: true));
  }

  bool _matches(MonitoredConv r) => switch (_filter) {
        'all' => true,
        'other' => r.kind == 'custom' || r.kind == 'broadcast',
        _ => r.kind == _filter,
      };

  Future<void> _open(MonitoredConv row) async {
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => MonitoredThreadScreen(conv: row),
    ));
    if (mounted) _load(quiet: true);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = _rows.where(_matches).toList();
    final counts = {
      'all': _rows.length,
      'direct': _rows.where((r) => r.kind == 'direct').length,
      'class': _rows.where((r) => r.kind == 'class').length,
      'department': _rows.where((r) => r.kind == 'department').length,
      'other': _rows.where((r) => r.kind == 'custom' || r.kind == 'broadcast').length,
    };

    // Said once above the list when every row shares it, rather than as the
    // same two chips on every row — see the web console's note on this.
    final reaches = {for (final r in _rows) r.reach};
    final uniformReach = reaches.length == 1 ? reaches.first : null;
    final intervenes = {for (final r in _rows) r.canIntervene};
    final uniformIntervene = intervenes.length == 1 ? intervenes.first : null;

    return SRScaffold(
      header: Padding(
        padding: const EdgeInsets.fromLTRB(20, 10, 20, 2),
        child: Row(children: [
          _backButton(context, c),
          const SizedBox(width: 12),
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: c.toneBg[Tone.info],
              borderRadius: BorderRadius.circular(13),
            ),
            child: Icon(Icons.visibility_outlined, size: 21, color: c.tone[Tone.info]),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('Monitored chats',
                  style: TextStyle(fontSize: 21, fontWeight: FontWeight.w700, letterSpacing: -0.4)),
              Text(
                _loading
                    ? 'Loading what you can watch…'
                    : _total == 0
                        ? 'Nothing assigned to you'
                        : '$_total conversation${_total == 1 ? '' : 's'} you can watch',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12.5, color: c.muted),
              ),
            ]),
          ),
          // The web's monitor list has no refresh control.
          if (appOnlyExtras)
          GestureDetector(
            onTap: () => _load(),
            child: Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: c.card,
                borderRadius: BorderRadius.circular(11),
                border: Border.all(color: c.hairline),
              ),
              child: Icon(Icons.refresh, size: 18, color: c.muted),
            ),
          ),
        ]),
      ),
      dock: staffDock,
      children: [
        if (_error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Row(children: [
              Icon(Icons.wifi_off, size: 18, color: c.tone[Tone.destructive]),
              const SizedBox(width: 11),
              Expanded(
                child: Text(_error!, style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              ),
              GestureDetector(
                onTap: _load,
                child: Text('Retry',
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: c.brandInk)),
              ),
            ]),
          )
        else if (_loading && !_everHadRows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 60),
            child: Center(
              child: SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(strokeWidth: 2.2, color: c.brandSolid),
              ),
            ),
          )
        else if (!_everHadRows && _q.isEmpty)
          _nothingAssigned(c)
        else ...[
          TextField(
            controller: _search,
            onChanged: _onQuery,
            style: const TextStyle(fontSize: 14),
            decoration: fieldDeco(
              c,
              'Search a group, or who is in the chat',
              prefix: Icon(Icons.search, size: 18, color: c.faint),
              suffix: _searching
                  ? Padding(
                      padding: const EdgeInsets.all(14),
                      child: SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                      ),
                    )
                  : _search.text.isEmpty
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
          const SizedBox(height: 11),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              for (final (value, label) in const [
                ('all', 'All'),
                ('direct', 'One-to-one'),
                ('class', 'Classes'),
                ('department', 'Departments'),
                ('other', 'Other'),
              ])
                if (value != 'other' || counts['other']! > 0)
                  Padding(
                    padding: const EdgeInsets.only(right: 7),
                    child: _chip(c, value, label, counts[value]!),
                  ),
            ]),
          ),
          const SizedBox(height: 12),
          if (uniformReach != null)
            Container(
              margin: const EdgeInsets.only(bottom: 12),
              padding: const EdgeInsets.fromLTRB(13, 11, 13, 11),
              decoration: BoxDecoration(
                color: c.toneBg[Tone.info]!.withValues(alpha: 0.6),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: c.tone[Tone.info]!.withValues(alpha: 0.2)),
              ),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.shield_outlined, size: 17, color: c.tone[Tone.info]),
                const SizedBox(width: 10),
                Expanded(
                  child: Text.rich(
                    TextSpan(children: [
                      TextSpan(
                          text: '${_reachLabel[uniformReach]}. ',
                          style: TextStyle(fontWeight: FontWeight.w700, color: c.tone[Tone.info])),
                      TextSpan(text: _reachSentence[uniformReach]),
                      if (uniformIntervene == true)
                        const TextSpan(
                            text: ' You can also step into any of them — what you write is '
                                'marked as coming from a monitor.'),
                      if (uniformIntervene == false)
                        const TextSpan(text: ' Read-only: you can watch these, not write in them.'),
                    ]),
                    style: TextStyle(fontSize: 11.5, height: 1.45, color: c.muted),
                  ),
                ),
              ]),
            ),
          if (shown.isEmpty)
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 28),
              child: Column(children: [
                Icon(Icons.search_off, size: 30, color: c.faint),
                const SizedBox(height: 10),
                const Text('Nothing matches',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                const SizedBox(height: 4),
                Text('No conversation you can watch matches that.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: c.muted)),
              ]),
            )
          else
            for (final row in shown)
              Padding(
                padding: const EdgeInsets.only(bottom: 9),
                child: _row(c, row, showReach: uniformReach == null, showIntervene: uniformIntervene == null),
              ),
          // Never silently: the listing is capped in the database.
          if (_total > _rows.length)
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 4, 4, 0),
              child: Text(
                'Showing the ${_rows.length} most recent of $_total conversations you can '
                'watch. Search to reach the rest.',
                style: TextStyle(fontSize: 11.5, height: 1.45, color: c.faint),
              ),
            ),
        ],
        const SizedBox(height: 10),
      ],
    );
  }

  Widget _chip(SRColors c, String value, String label, int count) {
    final active = _filter == value;
    return GestureDetector(
      onTap: () => setState(() => _filter = value),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 8),
        decoration: BoxDecoration(
          color: active ? c.brandSolid : c.card,
          borderRadius: BorderRadius.circular(99),
          border: Border.all(color: active ? c.brandSolid : c.hairline),
        ),
        child: Text('$label · $count',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: active ? Colors.white : c.muted,
            )),
      ),
    );
  }

  Widget _row(SRColors c, MonitoredConv row, {required bool showReach, required bool showIntervene}) =>
      SRCard(
        onTap: () => _open(row),
        padding: const EdgeInsets.fromLTRB(13, 12, 12, 12),
        child: Row(children: [
          _KindTile(row.kind),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                  child: Text(_titleOf(row),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                ),
                if (row.lastMessageAt != null) ...[
                  const SizedBox(width: 8),
                  Text(listStamp(row.lastMessageAt),
                      style: TextStyle(fontSize: 11, color: c.faint)),
                ],
              ]),
              if (_withOf(row) != null) _withLine(c, _withOf(row)!),
              const SizedBox(height: 2),
              Text(
                stripMentions(row.lastMessagePreview).isEmpty
                    ? 'Nothing has been said yet'
                    : stripMentions(row.lastMessagePreview),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12, color: c.muted),
              ),
              const SizedBox(height: 6),
              Wrap(spacing: 5, runSpacing: 4, children: [
                _tag(c, row.isDirect ? _kindLabel[row.kind]! : '${_kindLabel[row.kind]} · ${row.memberCount}'),
                if (showReach) _tag(c, _reachLabel[row.reach]!, tone: Tone.info),
                if (showIntervene && row.canIntervene)
                  _tag(c, 'Can step in', tone: Tone.warning, icon: Icons.edit_outlined),
              ]),
            ]),
          ),
          const SizedBox(width: 6),
          Icon(Icons.chevron_right, size: 20, color: c.faint),
        ]),
      );

  Widget _nothingAssigned(SRColors c) => SRCard(
        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 34),
        child: Column(children: [
          Container(
            width: 60,
            height: 60,
            decoration: BoxDecoration(
              color: c.toneBg[Tone.info],
              borderRadius: BorderRadius.circular(18),
            ),
            child: Icon(Icons.visibility_outlined, size: 28, color: c.tone[Tone.info]),
          ),
          const SizedBox(height: 14),
          const Text('Nothing to monitor', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          const SizedBox(height: 6),
          Text(
            'No class, department or school-wide watch has been assigned to you. An administrator '
            'sets this up on the web under Settings → Chat monitors.',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted),
          ),
        ]),
      );
}

/* ==========================================================================
 * One monitored conversation, live
 * ========================================================================== */

class MonitoredThreadScreen extends StatefulWidget {
  const MonitoredThreadScreen({super.key, required this.conv});
  final MonitoredConv conv;

  @override
  State<MonitoredThreadScreen> createState() => _MonitoredThreadScreenState();
}

class _MonitoredThreadScreenState extends State<MonitoredThreadScreen> {
  final _draft = TextEditingController();
  final _scroll = ScrollController();

  /// Oldest first.
  List<Msg> _msgs = [];
  Map<String, String> _names = {};
  bool _loading = true;
  bool _hasMore = false;
  bool _loadingOlder = false;
  bool _sending = false;
  String? _error;

  ChatThreadChannel? _live;

  MonitoredConv get _conv => widget.conv;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
    _load();
    unawaited(logMonitorView(_conv.id));
    _live = ChatThreadChannel(
      _conv.id,
      onInsert: _onInsert,
      onUpdate: _onUpdate,
      onReaction: (_) {},
      onTyping: () {},
      onRejoin: _catchUp,
    )..start();
  }

  @override
  void dispose() {
    _live?.stop();
    _scroll.dispose();
    _draft.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final page = await loadMessages(_conv.id);
      final names = await senderNames(_conv.id, page.messages.map((m) => m.senderId));
      if (!mounted) return;
      setState(() {
        _msgs = page.messages;
        _hasMore = page.hasMore;
        _names = names;
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = describeChatError(e);
      });
    }
  }

  /// The list is reversed, so "near the top" is near the END of the scroll.
  void _onScroll() {
    // The web shows a watched chat's latest page only. See `web_parity.dart`.
    if (!appOnlyExtras) return;
    if (!_hasMore || _loadingOlder || _msgs.isEmpty) return;
    if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 300) _loadOlder();
  }

  Future<void> _loadOlder() async {
    setState(() => _loadingOlder = true);
    try {
      final page = await loadMessages(_conv.id, before: _msgs.first.createdAt);
      await _ensureNames(page.messages.map((m) => m.senderId));
      if (!mounted) return;
      setState(() {
        final known = {for (final m in _msgs) m.id};
        _msgs = [...page.messages.where((m) => !known.contains(m.id)), ..._msgs];
        _hasMore = page.hasMore;
      });
    } catch (_) {
      // Scrolling up again retries.
    } finally {
      if (mounted) setState(() => _loadingOlder = false);
    }
  }

  Future<void> _ensureNames(Iterable<String> senderIds) async {
    if (senderIds.every(_names.containsKey)) return;
    final names = await senderNames(_conv.id, senderIds);
    if (mounted) setState(() => _names = {..._names, ...names});
  }

  void _upsert(Msg m) {
    final i = _msgs.indexWhere((x) => x.id == m.id);
    setState(() {
      if (i >= 0) {
        _msgs[i] = m;
      } else {
        _msgs = [..._msgs, m]..sort((a, b) => a.createdAt.compareTo(b.createdAt));
      }
    });
  }

  void _onInsert(Map<String, dynamic> row) {
    if (!mounted) return;
    final m = Msg.fromRow(row);
    _upsert(m);
    unawaited(_ensureNames([m.senderId]));
    // The attachment rows land just after the message row — fetch the
    // hydrated copy so a photo or a file is not drawn as an empty card.
    if ((m.body ?? '').trim().isEmpty) {
      Future.delayed(const Duration(milliseconds: 1500), () async {
        final full = await getMessage(m.id);
        if (full != null && mounted) _upsert(full);
      });
    }
  }

  void _onUpdate(Map<String, dynamic> row) {
    if (!mounted) return;
    final fresh = Msg.fromRow(row);
    final i = _msgs.indexWhere((x) => x.id == fresh.id);
    if (i < 0) return;
    setState(() {
      final old = _msgs[i];
      old.body = fresh.body;
      old.editedAt = fresh.editedAt;
      old.deletedAt = fresh.deletedAt;
      old.pinnedAt = fresh.pinnedAt;
    });
  }

  /// A socket that drops resumes at the present and never replays what it
  /// missed — ask for it.
  Future<void> _catchUp() async {
    if (_msgs.isEmpty) return _load();
    try {
      final page = await messagesSince(_conv.id, _msgs.last.createdAt);
      if (!mounted || page.messages.isEmpty) return;
      await _ensureNames(page.messages.map((m) => m.senderId));
      for (final m in page.messages) {
        _upsert(m);
      }
    } catch (_) {/* the next rejoin asks again */}
  }

  Future<void> _intervene() async {
    final body = _draft.text.trim();
    if (body.isEmpty || _sending) return;
    final sure = await _confirmIntervene();
    if (!sure || !mounted) return;
    setState(() => _sending = true);
    final (msg, error) = await monitorIntervene(_conv.id, body);
    if (!mounted) return;
    setState(() => _sending = false);
    if (error != null || msg == null) {
      toast(context, error ?? 'That message could not be sent.', bad: true);
      return;
    }
    _draft.clear();
    _upsert(msg);
    await _ensureNames([msg.senderId]);
    if (mounted) toast(context, 'Sent, marked as a monitor’s message.');
    if (_scroll.hasClients) {
      _scroll.animateTo(0, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
    }
  }

  Future<bool> _confirmIntervene() async {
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
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Icon(Icons.shield_outlined, size: 20, color: c.tone[Tone.warning]),
                const SizedBox(width: 8),
                const Text('Step into this chat?',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
              ]),
              const SizedBox(height: 8),
              Text(
                'Everyone in “${_conv.name}” will see your message, marked as coming from a monitor. '
                'It is also recorded in the chat activity log.',
                style: TextStyle(fontSize: 13, height: 1.5, color: c.muted),
              ),
              const SizedBox(height: 18),
              BrandButton('Send as monitor', onTap: () => Navigator.of(ctx).pop(true)),
              const SizedBox(height: 8),
              BrandButton('Not now', ghost: true, onTap: () => Navigator.of(ctx).pop(false)),
            ]),
          ),
        );
      },
    );
    return answer == true;
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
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
                _header(c),
                _notice(c),
                Expanded(child: _body(c)),
                if (_conv.canIntervene) _composer(c),
              ]),
            ),
          ),
        ),
      ]),
    );
  }

  Widget _header(SRColors c) {
    final count = _msgs.length;
    final sub = [
      _kindLabel[_conv.kind]!,
      if (!_conv.isDirect) '${_conv.memberCount} members',
      if (!_loading) '$count${_hasMore ? '+' : ''} message${count == 1 ? '' : 's'}',
    ].join(' · ');
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: c.hairline.withValues(alpha: 0.8))),
      ),
      child: Row(children: [
        _backButton(context, c),
        const SizedBox(width: 10),
        _KindTile(_conv.kind, size: 40),
        const SizedBox(width: 11),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(_titleOf(_conv),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            if (_withOf(_conv) != null) _withLine(c, _withOf(_conv)!),
            Text(sub,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, color: c.muted)),
          ]),
        ),
        const SizedBox(width: 8),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
          decoration: BoxDecoration(
            color: c.toneBg[Tone.success],
            borderRadius: BorderRadius.circular(99),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(color: c.tone[Tone.success], shape: BoxShape.circle),
            ),
            const SizedBox(width: 5),
            Text('LIVE',
                style: TextStyle(
                    fontSize: 10, fontWeight: FontWeight.w800, letterSpacing: 0.5, color: c.tone[Tone.success])),
          ]),
        ),
      ]),
    );
  }

  Widget _notice(SRColors c) => Container(
        width: double.infinity,
        padding: const EdgeInsets.fromLTRB(18, 9, 18, 9),
        color: c.toneBg[Tone.info]!.withValues(alpha: 0.55),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.visibility_outlined, size: 15, color: c.tone[Tone.info]),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              'You’re reading this as a monitor, not a member. Opening it is recorded in the '
              'chat activity log${_conv.canIntervene ? ', and anything you send is marked as coming from a monitor.' : ', and you can’t write in it.'}',
              style: TextStyle(fontSize: 11, height: 1.4, color: c.muted),
            ),
          ),
        ]),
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
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.wifi_off, size: 30, color: c.faint),
            const SizedBox(height: 10),
            Text(_error!, textAlign: TextAlign.center, style: TextStyle(fontSize: 13, color: c.muted)),
            const SizedBox(height: 14),
            BrandButton('Try again', onTap: () {
              setState(() => _loading = true);
              _load();
            }),
          ]),
        ),
      );
    }
    if (_msgs.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(30),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Container(
              width: 56,
              height: 56,
              decoration: BoxDecoration(
                color: c.toneBg[Tone.info],
                borderRadius: BorderRadius.circular(17),
              ),
              child: Icon(Icons.visibility_outlined, size: 26, color: c.tone[Tone.info]),
            ),
            const SizedBox(height: 12),
            const Text('Nothing has been said yet',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text('Anything posted here appears for you as it is sent.',
                textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5, color: c.muted)),
          ]),
        ),
      );
    }

    // Reversed: newest at the bottom, sitting on the composer, and older
    // history paged in by scrolling up.
    final items = _msgs.reversed.toList();
    return ListView.builder(
      controller: _scroll,
      reverse: true,
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
      itemCount: items.length + 1,
      itemBuilder: (context, i) {
        if (i == items.length) {
          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Center(
              child: _loadingOlder
                  ? SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2, color: c.brandSolid),
                    )
                  : Text(
                      _hasMore
                          ? (appOnlyExtras
                              ? 'Scroll up for older messages'
                              : 'Showing the latest messages')
                          : 'Start of the conversation',
                      style: TextStyle(fontSize: 11, color: c.faint)),
            ),
          );
        }
        final msg = items[i];
        final older = i + 1 < items.length ? items[i + 1] : null;
        final newDay = older == null ||
            DateUtils.dateOnly(older.createdAt.toLocal()) != DateUtils.dateOnly(msg.createdAt.toLocal());
        return Column(children: [
          if (newDay) _daySeparator(c, msg.createdAt.toLocal()),
          _message(c, msg),
        ]);
      },
    );
  }

  Widget _daySeparator(SRColors c, DateTime at) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Row(children: [
          Expanded(child: Container(height: 1, color: c.hairline.withValues(alpha: 0.7))),
          Container(
            margin: const EdgeInsets.symmetric(horizontal: 10),
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 4),
            decoration: BoxDecoration(
              color: c.card,
              borderRadius: BorderRadius.circular(99),
              border: Border.all(color: c.hairline),
            ),
            child: Text(dayLabel(at).toUpperCase(),
                style: TextStyle(
                    fontSize: 9.5, fontWeight: FontWeight.w700, letterSpacing: 0.5, color: c.muted)),
          ),
          Expanded(child: Container(height: 1, color: c.hairline.withValues(alpha: 0.7))),
        ]),
      );

  Widget _message(SRColors c, Msg msg) {
    final note = msg.isMonitorNote;
    final name = _names[msg.senderId] ?? (note ? 'A monitor' : 'Unknown');
    final deleted = msg.deleted || ((msg.body ?? '').trim().isEmpty && msg.attachments.isEmpty);
    final warn = c.tone[Tone.warning]!;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Container(
        padding: const EdgeInsets.fromLTRB(11, 10, 12, 10),
        decoration: BoxDecoration(
          color: note ? c.toneBg[Tone.warning] : c.card,
          borderRadius: BorderRadius.circular(15),
          border: Border.all(color: note ? warn.withValues(alpha: 0.35) : c.hairline.withValues(alpha: 0.8)),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (note)
            Container(
              width: 32,
              height: 32,
              decoration: BoxDecoration(
                color: warn.withValues(alpha: 0.18),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(Icons.shield_outlined, size: 17, color: warn),
            )
          else
            Avatar(_initials(name), size: 32, hueShift: name.hashCode.abs() % 3),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                  child: Text(note ? '$name · monitor' : name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 12.5, fontWeight: FontWeight.w700, color: note ? warn : c.ink)),
                ),
                if (msg.editedAt != null && !deleted)
                  Padding(
                    padding: const EdgeInsets.only(right: 5),
                    child: Text('edited', style: TextStyle(fontSize: 10, color: c.faint)),
                  ),
                Text(clockOf(msg.createdAt.toLocal()), style: TextStyle(fontSize: 10.5, color: c.faint)),
              ]),
              const SizedBox(height: 3),
              if (deleted)
                Text('This message was deleted',
                    style: TextStyle(fontSize: 12.5, fontStyle: FontStyle.italic, color: c.faint))
              else ...[
                if ((msg.body ?? '').trim().isNotEmpty)
                  Text.rich(
                    TextSpan(children: [
                      for (final part in splitMentions(msg.body!))
                        if (part is MentionRef)
                          TextSpan(
                            text: '@${part.name}',
                            style: TextStyle(fontWeight: FontWeight.w700, color: c.brandInk),
                          )
                        else
                          TextSpan(text: part as String),
                    ]),
                    style: TextStyle(fontSize: 13.5, height: 1.42, color: c.ink),
                  ),
                for (final a in msg.attachments) _attachment(c, a),
              ],
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _attachment(SRColors c, Att a) {
    final url = a.url;
    void open() {
      if (url == null) return;
      launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    }

    if (a.isImage && url != null) {
      return Padding(
        padding: const EdgeInsets.only(top: 7),
        child: GestureDetector(
          onTap: open,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(11),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 220),
              child: Image.network(url,
                  fit: BoxFit.cover,
                  errorBuilder: (_, _, _) => Text(a.fileName, style: TextStyle(fontSize: 12, color: c.muted))),
            ),
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(top: 7),
      child: GestureDetector(
        onTap: open,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: BoxDecoration(
            color: c.canvas,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: c.hairline),
          ),
          child: Row(children: [
            Icon(a.isAudio ? Icons.mic_none : a.isPdf ? Icons.picture_as_pdf_outlined : Icons.attach_file,
                size: 16, color: c.brandInk),
            const SizedBox(width: 8),
            Expanded(
              child: Text(a.isAudio ? 'Voice note' : a.fileName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.brandInk)),
            ),
            Text(a.sizeLabel, style: TextStyle(fontSize: 10.5, color: c.faint)),
          ]),
        ),
      ),
    );
  }

  Widget _composer(SRColors c) {
    final warn = c.tone[Tone.warning]!;
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 9, 14, 10),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.warning]!.withValues(alpha: 0.5),
        border: Border(top: BorderSide(color: warn.withValues(alpha: 0.25))),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.shield_outlined, size: 13, color: warn),
          const SizedBox(width: 5),
          Expanded(
            child: Text('STEP IN — EVERYONE HERE WILL SEE THIS CAME FROM A MONITOR',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, letterSpacing: 0.4, color: warn)),
          ),
        ]),
        const SizedBox(height: 7),
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Expanded(
            child: TextField(
              controller: _draft,
              minLines: 1,
              maxLines: 5,
              maxLength: maxMessageBodyChars,
              buildCounter: (_, {required currentLength, required isFocused, maxLength}) => null,
              textCapitalization: TextCapitalization.sentences,
              onChanged: (_) => setState(() {}),
              style: const TextStyle(fontSize: 14),
              decoration: fieldDeco(c, 'Write to everyone in this chat…').copyWith(fillColor: c.card),
            ),
          ),
          const SizedBox(width: 8),
          GestureDetector(
            onTap: _sending || _draft.text.trim().isEmpty ? null : _intervene,
            child: Opacity(
              opacity: _draft.text.trim().isEmpty ? 0.5 : 1,
              child: Container(
                width: 46,
                height: 46,
                decoration: BoxDecoration(
                  gradient: LinearGradient(colors: [c.brandSolid, c.brandSolid2]),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: _sending
                    ? const Padding(
                        padding: EdgeInsets.all(14),
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.send_rounded, size: 20, color: Colors.white),
              ),
            ),
          ),
        ]),
      ]),
    );
  }
}

String _initials(String name) {
  final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
  if (parts.isEmpty) return '?';
  if (parts.length == 1) return parts.first.substring(0, 1).toUpperCase();
  return (parts.first.substring(0, 1) + parts.last.substring(0, 1)).toUpperCase();
}

/// A one-to-one chat's two sides, joined into one line, are two family labels
/// long — "Nitya Agarwal · Father (Rajesh Agarwal) ↔ Meena Rao" — and the
/// ellipsis eats exactly the second person, which is the half that says what
/// the chat is. So a DM is drawn as its first person, with the second on a
/// line of their own underneath.
String _titleOf(MonitoredConv row) =>
    row.isDirect && row.people.length >= 2 ? row.people.first : row.name;

String? _withOf(MonitoredConv row) =>
    row.isDirect && row.people.length >= 2 ? row.people.skip(1).join(', ') : null;

Widget _withLine(SRColors c, String other) => Padding(
      padding: const EdgeInsets.only(top: 1),
      child: Row(children: [
        Icon(Icons.swap_horiz, size: 13, color: c.brandInk),
        const SizedBox(width: 4),
        Expanded(
          child: Text(other,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.brandInk)),
        ),
      ]),
    );
