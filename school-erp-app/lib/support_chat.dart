import 'dart:async';
import 'dart:io' show Platform;

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'brand.dart';
import 'desk_data.dart' show deskMimeOf, deskSafeFileName;
import 'theme.dart';

/// 0708 — files on a support chat live in this private bucket; links are signed.
const _bucket = 'support-attachments';
const _maxFiles = 5;
const _maxBytes = 15 * 1024 * 1024;
final _caption = RegExp(r'^📎 (Attachment|\d+ attachments)$');

/* ==========================================================================
 * Chat with SchoolDemo support (0702).
 *
 * The same conversation the web's corner button opens: a ticket on VisionBitz's
 * support desk, worked from the CRM. Everything goes through the four
 * `support_chat_*` functions, which answer only for the signed-in person and
 * never return the team's internal notes — so a parent and a teacher use the
 * same screen and see only their own chat.
 *
 * Each message says where it came from — the app, its version, the phone —
 * so the team does not have to ask. Replies arrive by polling every few
 * seconds while the screen is open. When the chat is closed it asks, once,
 * for a rating and a sentence.
 *
 * Opened with an optional String argument naming the screen the person came
 * from, which is what the team sees as "Page".
 * ========================================================================== */

class SupportChatScreen extends StatefulWidget {
  const SupportChatScreen({super.key});

  @override
  State<SupportChatScreen> createState() => _SupportChatScreenState();
}

class _File {
  _File(this.path, this.name, this.type, this.size);
  final String path, name, type;
  final int size;
  Map<String, dynamic> toJson() => {'path': path, 'name': name, 'type': type, 'size': size};
  bool get isImage => type.startsWith('image/');
}

class _Msg {
  _Msg(this.id, this.body, this.mine, this.author, this.at, this.files);
  final String id, body;
  final bool mine;
  final String? author;
  final DateTime at;
  final List<_File> files;
}

/// A file picked in the composer: uploading, uploaded, or refused.
class _Pick {
  _Pick(this.key, this.name);
  final String key, name;
  _File? done;
  String? error;
  bool get busy => done == null && error == null;
}

class _SupportChatScreenState extends State<SupportChatScreen> {
  final _draft = TextEditingController();
  final _scroll = ScrollController();
  Timer? _timer;
  bool _loading = true, _busy = false, _fresh = false;
  String? _error;
  Map<String, dynamic>? _ticket;
  List<_Msg> _messages = [];
  String _appVersion = '';
  final List<_Pick> _picks = [];
  final Map<String, String> _links = {};
  final Set<String> _signing = {};

  @override
  void initState() {
    super.initState();
    PackageInfo.fromPlatform().then((info) {
      if (mounted) _appVersion = '${info.version}+${info.buildNumber}';
    }).catchError((_) {});
    _load();
    _timer = Timer.periodic(const Duration(seconds: 4), (_) => _load());
  }

  @override
  void dispose() {
    _timer?.cancel();
    _draft.dispose();
    _scroll.dispose();
    super.dispose();
  }

  String get _from {
    final args = ModalRoute.of(context)?.settings.arguments;
    return args is String && args.trim().isNotEmpty ? args : 'Support screen';
  }

  Map<String, dynamic> get _context => {
        'screen': 'App · $_from',
        'platform': Platform.isAndroid ? 'android' : (Platform.isIOS ? 'ios' : Platform.operatingSystem),
        'device': '${Platform.isAndroid ? 'Android' : Platform.isIOS ? 'iPhone / iPad' : Platform.operatingSystem} ${Platform.operatingSystemVersion}',
        if (_appVersion.isNotEmpty) 'appVersion': _appVersion,
        'language': Platform.localeName,
      };

  static String _clean(Object e) {
    final text = e is Exception ? e.toString() : '$e';
    final m = RegExp(r'EO_[A-Z_]+:\s*([^"]+)').firstMatch(text);
    return m?.group(1)?.trim() ?? 'Something went wrong. Please try again.';
  }

  Future<void> _load() async {
    final c = AppState.I.client;
    if (c == null) return;
    try {
      final data = await c.rpc('support_chat_mine');
      if (!mounted) return;
      final map = (data is Map) ? Map<String, dynamic>.from(data) : <String, dynamic>{};
      final list = (map['messages'] as List?) ?? const [];
      final before = _messages.length;
      setState(() {
        _loading = false;
        _ticket = map['ticket'] is Map ? Map<String, dynamic>.from(map['ticket'] as Map) : null;
        _messages = [
          for (final raw in list)
            if (raw is Map)
              _Msg(
                '${raw['id']}',
                '${raw['body'] ?? ''}',
                raw['mine'] == true,
                raw['author'] as String?,
                DateTime.tryParse('${raw['at']}')?.toLocal() ?? DateTime.now(),
                [
                  for (final a in (raw['attachments'] as List?) ?? const [])
                    if (a is Map && a['path'] is String)
                      _File('${a['path']}', '${a['name'] ?? 'Attachment'}', '${a['type'] ?? ''}',
                          (a['size'] as num?)?.toInt() ?? 0),
                ],
              ),
        ];
      });
      if (_messages.length != before) _toBottom();
      await _sign();
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// Signed links for files not yet seen, an hour at a time.
  Future<void> _sign() async {
    final c = AppState.I.client;
    if (c == null) return;
    final missing = [
      for (final m in _messages)
        for (final f in m.files)
          if (!_links.containsKey(f.path) && !_signing.contains(f.path)) f.path,
    ];
    if (missing.isEmpty) return;
    _signing.addAll(missing);
    try {
      final signed = await c.storage.from(_bucket).createSignedUrlsResult(missing, 3600);
      if (!mounted) return;
      setState(() {
        // A file that is gone comes back as a failure: no link, and it is not
        // asked for again on this screen.
        for (final s in signed.whereType<SignedUrlSuccess>()) {
          _links[s.path] = s.signedUrl;
        }
      });
    } catch (_) {
      _signing.removeAll(missing);
    }
  }

  Future<void> _pickFiles() async {
    final c = AppState.I.client;
    final uid = c?.auth.currentUser?.id;
    if (c == null || uid == null) return;
    List<PlatformFile> files;
    try {
      files = await FilePicker.pickFiles(type: FileType.any);
    } catch (e) {
      if (mounted) setState(() => _error = 'Could not open the file picker.');
      return;
    }
    for (final file in files.take(_maxFiles - _picks.length)) {
      if (!mounted) return;
      final pick = _Pick('${DateTime.now().microsecondsSinceEpoch}-${file.name}', file.name);
      setState(() => _picks.add(pick));
      final size = file.lengthSync() ?? await file.length() ?? 0;
      if (size > _maxBytes) {
        setState(() => pick.error = 'Over 15 MB');
        continue;
      }
      try {
        final bytes = await file.readAsBytes();
        final type = deskMimeOf(file.name);
        final token = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
        final path = '$uid/$token-${deskSafeFileName(file.name)}';
        await c.storage.from(_bucket).uploadBinary(path, bytes, fileOptions: FileOptions(contentType: type));
        if (mounted) setState(() => pick.done = _File(path, file.name, type, bytes.length));
      } on StorageException catch (e) {
        if (mounted) {
          setState(() => pick.error = e.message.toLowerCase().contains('mime') ? 'File type not allowed' : 'Upload failed');
        }
      } catch (_) {
        if (mounted) setState(() => pick.error = 'Upload failed');
      }
    }
  }

  Future<void> _open(_File f) async {
    final url = _links[f.path];
    if (url == null) return;
    await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  }

  void _toBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.animateTo(_scroll.position.maxScrollExtent,
            duration: const Duration(milliseconds: 200), curve: Curves.easeOut);
      }
    });
  }

  bool get _live => _ticket != null && (_ticket!['status'] == 'open' || _ticket!['status'] == 'pending');
  bool get _closed => _ticket != null && !_live && !_fresh;

  Future<void> _send() async {
    final body = _draft.text.trim();
    final c = AppState.I.client;
    final ready = [for (final p in _picks) if (p.done != null) p.done!];
    if ((body.isEmpty && ready.isEmpty) || _busy || c == null || _picks.any((p) => p.busy)) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await c.rpc('support_chat_send', params: {
        'p_body': body,
        'p_context': _context,
        'p_source': 'app',
        if (ready.isNotEmpty) 'p_attachments': [for (final f in ready) f.toJson()],
      });
      _draft.clear();
      _picks.clear();
      _fresh = false;
      await _load();
    } catch (e) {
      setState(() => _error = _clean(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _end() async {
    final c = AppState.I.client;
    final id = _ticket?['id'];
    if (c == null || id == null) return;
    setState(() => _busy = true);
    try {
      await c.rpc('support_chat_end', params: {'p_ticket': id});
      await _load();
    } catch (e) {
      setState(() => _error = _clean(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = (_live || _closed) ? _messages : <_Msg>[];
    return Scaffold(
      backgroundColor: c.canvas,
      resizeToAvoidBottomInset: true,
      appBar: AppBar(
        backgroundColor: c.brandSolid,
        foregroundColor: Colors.white,
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('School ERP support', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          Text(
            _live ? 'Chat ${_ticket?['reference'] ?? ''} · we usually reply within minutes' : kCompanyName,
            style: const TextStyle(fontSize: 12, color: Colors.white70),
          ),
        ]),
        actions: [
          if (_live)
            TextButton(
              onPressed: _busy ? null : _end,
              child: const Text('End chat', style: TextStyle(color: Colors.white)),
            ),
        ],
      ),
      body: SafeArea(
        child: Column(children: [
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : ListView(
                    controller: _scroll,
                    padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
                    children: [
                      if (shown.isEmpty)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 32, horizontal: 16),
                          child: Column(children: [
                            Icon(Icons.support_agent, size: 40, color: c.brandSolid),
                            const SizedBox(height: 10),
                            Text('How can we help?',
                                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: c.ink)),
                            const SizedBox(height: 6),
                            Text(
                              'Write to the School ERP team. We can see which school you are from, so you need not explain.',
                              textAlign: TextAlign.center,
                              style: TextStyle(color: c.muted),
                            ),
                          ]),
                        ),
                      for (final m in shown) _bubble(c, m),
                      if (_closed && _ticket != null)
                        _RateCard(
                          ticket: _ticket!,
                          onDone: _load,
                          onNew: () => setState(() => _fresh = true),
                        ),
                    ],
                  ),
          ),
          if (!_closed) _composer(c),
        ]),
      ),
    );
  }

  Widget _bubble(SRColors c, _Msg m) {
    final time = TimeOfDay.fromDateTime(m.at).format(context);
    return Align(
      alignment: m.mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 6),
        decoration: BoxDecoration(
          color: m.mine ? c.brandSolid : c.card,
          border: m.mine ? null : Border.all(color: c.hairline),
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(16),
            topRight: const Radius.circular(16),
            bottomLeft: Radius.circular(m.mine ? 16 : 4),
            bottomRight: Radius.circular(m.mine ? 4 : 16),
          ),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (!m.mine && m.author != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 2),
              child: Text(m.author!, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: c.muted)),
            ),
          for (final f in m.files) _attachment(c, m, f),
          if (!(m.files.isNotEmpty && _caption.hasMatch(m.body.trim())))
            Text(m.body, style: TextStyle(color: m.mine ? Colors.white : c.ink, height: 1.3)),
          const SizedBox(height: 2),
          Align(
            alignment: Alignment.bottomRight,
            child: Text(time, style: TextStyle(fontSize: 10, color: m.mine ? Colors.white70 : c.faint)),
          ),
        ]),
      ),
    );
  }

  Widget _attachment(SRColors c, _Msg m, _File f) {
    final url = _links[f.path];
    final fg = m.mine ? Colors.white : c.ink;
    if (f.isImage && url != null) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 4),
        child: GestureDetector(
          onTap: () => _open(f),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: Image.network(url, fit: BoxFit.cover, height: 180, width: double.infinity,
                errorBuilder: (_, _, _) => Text(f.name, style: TextStyle(color: fg))),
          ),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: InkWell(
        onTap: url == null ? null : () => _open(f),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            color: m.mine ? Colors.white24 : c.canvas,
            borderRadius: BorderRadius.circular(8),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.insert_drive_file_outlined, size: 18, color: fg),
            const SizedBox(width: 6),
            Flexible(child: Text(f.name, overflow: TextOverflow.ellipsis, style: TextStyle(color: fg, fontSize: 13))),
          ]),
        ),
      ),
    );
  }

  Widget _composer(SRColors c) {
    return Container(
      padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
      decoration: BoxDecoration(color: c.card, border: Border(top: BorderSide(color: c.hairline))),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        if (_error != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text(_error!, style: const TextStyle(color: Colors.redAccent, fontSize: 12)),
          ),
        if (_picks.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Wrap(spacing: 6, runSpacing: 6, children: [
              for (final p in _picks)
                InputChip(
                  avatar: p.busy
                      ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))
                      : Icon(p.error != null ? Icons.error_outline : Icons.attach_file, size: 16),
                  label: Text(p.error != null ? '${p.name}: ${p.error}' : p.name,
                      overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12)),
                  onDeleted: () => setState(() => _picks.remove(p)),
                ),
            ]),
          ),
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          IconButton(
            onPressed: _picks.length >= _maxFiles ? null : _pickFiles,
            icon: Icon(Icons.attach_file, color: c.muted),
            tooltip: 'Attach a file',
          ),
          Expanded(
            child: TextField(
              controller: _draft,
              minLines: 1,
              maxLines: 5,
              maxLength: 4000,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(
                hintText: 'Type your message…',
                counterText: '',
                filled: true,
                fillColor: c.canvas,
                contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(20), borderSide: BorderSide.none),
              ),
            ),
          ),
          const SizedBox(width: 8),
          IconButton.filled(
            onPressed: _busy ? null : _send,
            style: IconButton.styleFrom(backgroundColor: c.brandSolid),
            icon: _busy
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white))
                : const Icon(Icons.send_rounded, color: Colors.white),
          ),
        ]),
      ]),
    );
  }
}

/// Stars and a sentence once the chat is closed; then thanks, and a new chat.
class _RateCard extends StatefulWidget {
  const _RateCard({required this.ticket, required this.onDone, required this.onNew});
  final Map<String, dynamic> ticket;
  final Future<void> Function() onDone;
  final VoidCallback onNew;

  @override
  State<_RateCard> createState() => _RateCardState();
}

class _RateCardState extends State<_RateCard> {
  int _stars = 0;
  bool _busy = false;
  String? _error;
  final _feedback = TextEditingController();

  @override
  void dispose() {
    _feedback.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final c = AppState.I.client;
    if (c == null || _stars == 0) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await c.rpc('support_chat_rate', params: {
        'p_ticket': widget.ticket['id'],
        'p_rating': _stars,
        'p_feedback': _feedback.text.trim().isEmpty ? null : _feedback.text.trim(),
      });
      await widget.onDone();
    } catch (e) {
      setState(() => _error = _SupportChatScreenState._clean(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final rated = widget.ticket['ratedAt'] != null;
    final rating = (widget.ticket['rating'] as num?)?.toInt() ?? 0;
    return Container(
      margin: const EdgeInsets.only(top: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: c.hairline),
      ),
      child: Column(children: [
        Text('This chat is closed.', style: TextStyle(color: c.muted, fontSize: 12)),
        const SizedBox(height: 8),
        if (rated) ...[
          const Icon(Icons.check_circle, color: Colors.green, size: 28),
          const SizedBox(height: 4),
          Text('Thank you for your feedback!', style: TextStyle(fontWeight: FontWeight.w700, color: c.ink)),
          Text('★' * rating + '☆' * (5 - rating), style: const TextStyle(color: Colors.amber, fontSize: 18)),
        ] else ...[
          Text('How did we do?', style: TextStyle(fontWeight: FontWeight.w700, color: c.ink)),
          const SizedBox(height: 6),
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            for (var i = 1; i <= 5; i++)
              IconButton(
                onPressed: () => setState(() => _stars = i),
                icon: Icon(i <= _stars ? Icons.star_rounded : Icons.star_outline_rounded,
                    color: i <= _stars ? Colors.amber : c.faint, size: 32),
                tooltip: '$i star${i == 1 ? '' : 's'}',
              ),
          ]),
          if (_stars > 0) ...[
            TextField(
              controller: _feedback,
              minLines: 2,
              maxLines: 4,
              maxLength: 2000,
              decoration: InputDecoration(
                hintText: _stars >= 4 ? 'What went well? (optional)' : 'What could we do better? (optional)',
                counterText: '',
                border: const OutlineInputBorder(),
              ),
            ),
            if (_error != null) Text(_error!, style: const TextStyle(color: Colors.redAccent, fontSize: 12)),
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: _busy ? null : _submit,
                style: FilledButton.styleFrom(backgroundColor: c.brandSolid),
                child: Text(_busy ? 'Sending…' : 'Send feedback'),
              ),
            ),
          ],
        ],
        const SizedBox(height: 8),
        SizedBox(
          width: double.infinity,
          child: OutlinedButton(onPressed: widget.onNew, child: const Text('Start a new chat')),
        ),
      ]),
    );
  }
}
