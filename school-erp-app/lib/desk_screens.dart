import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'chat_data.dart' show formatBytes;
import 'chat_screens.dart' show contentSheet, dayLabel, listStamp, clockOf, menuSheet, MenuRow;
import 'desk_data.dart';
import 'home_badges.dart';
import 'parent_forms_data.dart' show formFileTypeGroups, formGroupsForAccept, formAcceptForGroups;
import 'theme.dart';
import 'widgets.dart';

final _app = AppState.I;

/* ==========================================================================
 * The help desk thread, and the two doors that write to it.
 *
 * ONE thread screen, not two. A ticket is the same record seen from a
 * different chair — 0547's whole design — and a family and an agent reading
 * two different screens is how the two drift until a parent is shown a line
 * the desk cannot see. `staffView` turns on the controls an agent has and a
 * family does not; everything else is identical, down to the bubbles.
 * ========================================================================== */

/// The shared text-field dressing. Eleven lines per field, repeated nine
/// times, is how a screen ends up with three different input shapes on it.
InputDecoration _field(SRColors c, String hint) => InputDecoration(
      hintText: hint,
      hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
      filled: true,
      fillColor: c.canvas,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
      enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
      focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
    );

/// A tappable chip, the shape the front desk's purpose picker already uses.
Widget _chip(SRColors c, String label, bool on, VoidCallback onTap) => GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: on ? c.brandSolid : c.hairline, width: 1.5),
        ),
        child: Text(label,
            style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: on ? c.brandInk : c.muted)),
      ),
    );

/// A status's tone. Asked of the configured row, never of the word: a school
/// may rename "Closed" to "Settled", and `is_terminal` is the only fact the
/// colour should depend on.
Tone _statusTone(String slug, List<DeskStatus> all) {
  final row = all.where((s) => s.slug == slug).firstOrNull;
  if (row == null) return Tone.warning;
  if (row.isTerminal) return Tone.neutral;
  if (row.isDefault) return Tone.warning;
  return Tone.info;
}

/// The school's name for a status, or a tidied-up slug for one it has since
/// deleted — a ticket's history outlives the status list it was filed under.
String _statusLabel(String slug, List<DeskStatus> all) {
  final row = all.where((s) => s.slug == slug).firstOrNull;
  if (row != null) return row.name;
  if (slug.isEmpty) return 'Open';
  return slug
      .split(RegExp(r'[_\s]+'))
      .map((w) => w.isEmpty ? w : '${w[0].toUpperCase()}${w.substring(1)}')
      .join(' ');
}

String _when(DateTime d) {
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  final now = DateTime.now();
  final sameDay = d.year == now.year && d.month == now.month && d.day == now.day;
  final hh = d.hour % 12 == 0 ? 12 : d.hour % 12;
  final mm = d.minute.toString().padLeft(2, '0');
  final ampm = d.hour < 12 ? 'am' : 'pm';
  if (sameDay) return '$hh:$mm $ampm';
  return '${d.day} ${months[d.month - 1]} · $hh:$mm $ampm';
}

String _priorityLabel(String p) => switch (p) {
      'urgent' => 'Urgent',
      'high' => 'High',
      'low' => 'Low',
      _ => 'Medium',
    };

Tone _priorityTone(String p) => switch (p) {
      'urgent' => Tone.destructive,
      'high' => Tone.warning,
      'low' => Tone.neutral,
      _ => Tone.info,
    };

/* ─────────────────────────── Picking a file ─────────────────────────── */

/// A file picked on this phone and not yet uploaded.
typedef DeskPick = ({String name, Uint8List bytes, String mime});

final _deskPicker = ImagePicker();

void _deskSay(BuildContext context, String m) {
  if (context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
  }
}

/// The attach sheet — photo library, camera, or any file — shared by the
/// thread's composer and both raise forms, so the three cannot drift into
/// accepting different things. A file that passes the size check is handed
/// to [onPicked].
void chooseDeskFile(BuildContext context, ValueChanged<DeskPick> onPicked) {
  menuSheet(context,
      title: 'Attach a file',
      sub: 'Any kind of file, up to $deskMaxFileLabel',
      rows: [
        MenuRow('Photo library',
            icon: Icons.photo_outlined,
            onTap: () => _pickDeskImage(context, ImageSource.gallery, onPicked)),
        MenuRow('Take a photograph',
            icon: Icons.photo_camera_outlined,
            onTap: () => _pickDeskImage(context, ImageSource.camera, onPicked)),
        MenuRow('File',
            icon: Icons.attach_file,
            note: 'PDF, documents, audio, video, anything',
            onTap: () => _pickDeskFiles(context, onPicked)),
      ]);
}

Future<void> _pickDeskImage(
    BuildContext context, ImageSource source, ValueChanged<DeskPick> onPicked) async {
  XFile? picked;
  try {
    // Shrunk before the bytes are read: a phone camera makes 3-12 MB of a
    // thing the desk reads at screen size.
    picked = await _deskPicker.pickImage(
        source: source, maxWidth: 2000, maxHeight: 2000, imageQuality: 85);
  } catch (e) {
    if (context.mounted) _deskSay(context, 'That picture could not be opened — $e');
    return;
  }
  if (picked == null) return;
  final bytes = await picked.readAsBytes();
  if (!context.mounted) return;
  final name = picked.name.isEmpty ? 'photo.jpg' : picked.name;
  _stageDeskFile(context, name, bytes, onPicked);
}

Future<void> _pickDeskFiles(BuildContext context, ValueChanged<DeskPick> onPicked) async {
  List<PlatformFile> files;
  try {
    files = await FilePicker.pickFiles(type: FileType.any);
  } catch (e) {
    if (context.mounted) _deskSay(context, 'Could not open the file picker — $e');
    return;
  }
  for (final file in files) {
    if (!context.mounted) return;
    // Refused before the bytes are read: a 300 MB video materialised in RAM
    // on a phone is how the OS kills the app.
    final size = file.lengthSync() ?? await file.length();
    if (!context.mounted) return;
    if (size != null && size > deskMaxFileBytes) {
      _deskSay(context,
          '${file.name} is ${formatBytes(size)} — the limit is $deskMaxFileLabel.');
      continue;
    }
    final bytes = await file.readAsBytes();
    if (!context.mounted) return;
    _stageDeskFile(context, file.name, bytes, onPicked);
  }
}

void _stageDeskFile(
    BuildContext context, String name, Uint8List bytes, ValueChanged<DeskPick> onPicked) {
  if (bytes.isEmpty) {
    _deskSay(context, '$name is empty.');
    return;
  }
  if (bytes.length > deskMaxFileBytes) {
    _deskSay(context, '$name is ${formatBytes(bytes.length)} — the limit is $deskMaxFileLabel.');
    return;
  }
  onPicked((name: name, bytes: bytes, mime: deskMimeOf(name)));
}

/// Puts each picked file on a ticket that now exists. Returns one sentence
/// per file that did not make it, so the caller can say which.
Future<List<String>> uploadDeskFiles(String ticketId, List<DeskPick> files) async {
  final problems = <String>[];
  for (final f in files) {
    final err = await Desk.attach(ticketId, f.name, f.bytes, mimeType: f.mime);
    if (err != null) problems.add(err);
  }
  return problems;
}

IconData deskFileIcon(String? mime, String name) {
  final m = mime ?? deskMimeOf(name);
  if (m.startsWith('image/')) return Icons.image_outlined;
  if (m.startsWith('video/')) return Icons.movie_outlined;
  if (m.startsWith('audio/')) return Icons.audiotrack_outlined;
  if (m == 'application/pdf') return Icons.picture_as_pdf_outlined;
  if (m.contains('sheet') || m.contains('excel') || m == 'text/csv') return Icons.table_chart_outlined;
  if (m.contains('zip')) return Icons.folder_zip_outlined;
  return Icons.description_outlined;
}

/// The files section of a raise form: what is picked so far, each with a ✕,
/// and the button that adds another.
class DeskAttachmentPicker extends StatelessWidget {
  const DeskAttachmentPicker({
    super.key,
    required this.files,
    required this.onAdd,
    required this.onRemove,
    this.enabled = true,
  });
  final List<DeskPick> files;
  final ValueChanged<DeskPick> onAdd;
  final ValueChanged<int> onRemove;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      for (final (i, f) in files.indexed)
        Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.all(8),
          decoration: BoxDecoration(
            color: c.canvas,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: c.hairline),
          ),
          child: Row(children: [
            if (f.mime.startsWith('image/'))
              ClipRRect(
                borderRadius: BorderRadius.circular(9),
                child: Image.memory(f.bytes,
                    width: 40,
                    height: 40,
                    fit: BoxFit.cover,
                    errorBuilder: (_, _, _) =>
                        Icon(Icons.image_outlined, size: 22, color: c.muted)),
              )
            else
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: c.toneBg[Tone.brand],
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Icon(deskFileIcon(f.mime, f.name), size: 20, color: c.brandInk),
              ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(f.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                Text(formatBytes(f.bytes.length),
                    style: TextStyle(fontSize: 11, color: c.faint)),
              ]),
            ),
            GestureDetector(
              onTap: enabled ? () => onRemove(i) : null,
              child: Padding(
                padding: const EdgeInsets.all(4),
                child: Icon(Icons.close, size: 18, color: c.faint),
              ),
            ),
          ]),
        ),
      GestureDetector(
        onTap: enabled ? () => chooseDeskFile(context, onAdd) : null,
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: c.brandSolid.withValues(alpha: 0.45)),
          ),
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            Icon(Icons.attach_file, size: 18, color: c.brandInk),
            const SizedBox(width: 6),
            Text(files.isEmpty ? 'Attach a photo or file' : 'Attach another',
                style: TextStyle(
                    fontSize: 13, fontWeight: FontWeight.w700, color: c.brandInk)),
          ]),
        ),
      ),
      const SizedBox(height: 6),
      Text('Optional · any kind of file, up to $deskMaxFileLabel each',
          style: TextStyle(fontSize: 11, color: c.faint)),
    ]);
  }
}

/* ────────────────────────────── The thread ────────────────────────────── */

/// A ticket's conversation, drawn the way the chat thread is drawn.
///
/// NOT `SRScaffold`: that lays children out top-down in a `ListView` with the
/// dock under it, and a conversation has to hang from the BOTTOM, sitting on
/// a composer that rides up with the keyboard. So the wash and the 600dp
/// column are repeated here around a reversed list, as `LiveChatThread` does.
class TicketThreadScreen extends StatefulWidget {
  const TicketThreadScreen({
    super.key,
    required this.ticketId,
    this.staffView = false,
  });

  final String ticketId;

  /// Draws the agent's controls — move the status, see the priority. A family
  /// is refused all of them by RLS as well, so this is the courtesy and not
  /// the boundary.
  final bool staffView;

  @override
  State<TicketThreadScreen> createState() => _TicketThreadScreenState();
}

class _TicketThreadScreenState extends State<TicketThreadScreen> {
  final _reply = TextEditingController();
  final _scroll = ScrollController();
  DeskThread? _thread;
  List<DeskStatus> _statuses = const [];
  bool _loading = true, _sending = false;

  /// What is on its way, drawn as a faded bubble until the re-read lands.
  String? _outgoing;

  /// The file picked and waiting for Send, and the one being uploaded.
  DeskPick? _file, _outgoingFile;

  /// Signed links, asked for once per file rather than on every rebuild —
  /// the quiet poll would otherwise mint a fresh one every 25 seconds.
  final _urls = <String, Future<String?>>{};
  Future<String?> _urlOf(DeskFile f) => _urls.putIfAbsent(f.path, () => Desk.fileUrl(f.path));

  /// Quietly re-reads the thread while it is open, so a reply from the other
  /// side turns up without the person having to leave and come back.
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _reply.addListener(() => setState(() {}));
    _load();
    _poll = Timer.periodic(const Duration(seconds: 25), (_) {
      if (!_sending && mounted) _load(quiet: true);
    });
  }

  @override
  void dispose() {
    _poll?.cancel();
    _reply.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool quiet = false}) async {
    final thread = await Desk.thread(widget.ticketId);
    // A family reading the thread has seen the school's reply on it: the home
    // Help Desk tile stops counting this ticket.
    if (!widget.staffView && thread != null) {
      unawaited(HomeBadges.markTicketSeen(widget.ticketId));
    }
    // A family needs these too: the pill on their own request is the school's
    // own word for the status, not a guess made from the slug.
    final statuses = await Desk.statuses();
    if (!mounted) return;
    // A quiet poll that failed keeps what is on screen rather than blanking it.
    if (quiet && thread == null) return;
    setState(() {
      _thread = thread;
      _statuses = statuses;
      _loading = false;
    });
  }

  Future<void> _send() async {
    final text = _reply.text.trim();
    final file = _file;
    if ((text.isEmpty && file == null) || _sending) return;
    setState(() {
      _sending = true;
      _outgoing = text.isEmpty ? null : text;
      _outgoingFile = file;
      _file = null;
    });
    _reply.clear();

    // The file first: if it is refused, the words are not sent on their own
    // as though the photograph they describe had gone with them.
    if (file != null) {
      final err = await Desk.attach(widget.ticketId, file.name, file.bytes, mimeType: file.mime);
      if (!mounted) return;
      if (err != null) {
        setState(() {
          _sending = false;
          _outgoing = null;
          _outgoingFile = null;
          _file = file;
          if (_reply.text.isEmpty) _reply.text = text;
        });
        _say(err);
        return;
      }
    }

    if (text.isNotEmpty) {
      final err = await Desk.reply(widget.ticketId, text);
      if (!mounted) return;
      if (err != null) {
        // Put the words back: a refused reply should not cost the typing.
        setState(() {
          _sending = false;
          _outgoing = null;
          _outgoingFile = null;
          if (_reply.text.isEmpty) _reply.text = text;
        });
        _say(err);
        await _load(quiet: true);
        return;
      }
    }

    // Re-read rather than appending locally: the insert may have REOPENED the
    // ticket inside a trigger, and a thread that shows the new reply over a
    // stale "Closed" pill is the one thing both sides would disbelieve.
    await _load();
    if (!mounted) return;
    setState(() {
      _sending = false;
      _outgoing = null;
      _outgoingFile = null;
    });
    if (_scroll.hasClients) {
      unawaited(_scroll.animateTo(0,
          duration: const Duration(milliseconds: 220), curve: Curves.easeOut));
    }
  }

  /* ── picking a file ──────────────────────────────────────────────────── */

  void _attachMenu() =>
      chooseDeskFile(context, (p) => setState(() => _file = p));

  Future<void> _open(DeskFile f) async {
    final url = await _urlOf(f);
    if (!mounted) return;
    if (url == null) {
      _urls.remove(f.path);
      _say('That file could not be opened. Please try again.');
      return;
    }
    final ok = await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    if (!ok && mounted) _say('No app on this phone can open ${f.label}.');
  }

  Future<void> _move(DeskStatus to) async {
    final err = await Desk.setStatus(widget.ticketId, to);
    if (!mounted) return;
    if (err != null) {
      _say(err);
      return;
    }
    await _load();
    if (mounted) _say('Moved to ${to.name}');
  }

  void _say(String m) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  bool _settled(DeskTicket t) =>
      _statuses.where((s) => s.slug == t.status).firstOrNull?.isTerminal ?? false;

  /* ── the moves an agent may make ─────────────────────────────────────── */

  /// Offer only the moves that will be allowed.
  ///
  /// `Desk.setStatus` is the gate and refuses both of these with the web's
  /// own sentences — it re-reads the ticket and `ticket_statuses` server-side,
  /// so it cannot be talked out of either. This is the screen half: a choice
  /// that is certain to come back refused should not be drawn. RLS does not
  /// close this for us — `ticket_queue_access(…, 'respond')` is satisfied by a
  /// seat on the roster alone, so a rostered agent holding nothing but
  /// `helpdesk:view` could otherwise close, resolve and reopen from the phone.
  ///
  /// The school's own statuses, read from the table — never a hard-coded
  /// Open/Answered/Closed.
  List<DeskStatus> _moves(DeskTicket t) {
    if (!widget.staffView || _statuses.isEmpty) return const [];
    final app = AppState.I;
    if (!app.can('helpdesk', 'edit')) return const [];

    // Where it STANDS decides whether a destination is a reopen. A ticket
    // parked in a status the school has since switched off reads null here —
    // every choice is offered and `Desk.setStatus` refuses a reopen on its own
    // read. One choice too many is the safe direction; none would strand it.
    DeskStatus? from;
    for (final s in _statuses) {
      if (s.slug == t.status) from = s;
    }
    final leavingTerminal = from?.isTerminal == true;
    final mayReopen = app.can('helpdesk', 'approve');
    return [
      for (final s in _statuses)
        if (s.slug != t.status)
          if (!(leavingTerminal && !s.isTerminal && !mayReopen)) s,
    ];
  }

  void _openMoves(DeskTicket t) {
    final moves = _moves(t);
    if (moves.isEmpty) return;
    final c = context.sr;
    contentSheet<void>(
      context,
      title: 'Move this ticket',
      /*
       * Exactly what the move DOES tell the family. `Desk.setStatus` fires
       * `helpdesk.ticket_resolved` only on a FINISHED status, because that is
       * the only status event `/api/mobile/alerts` resolves — so an
       * intermediate move is quiet from a phone. Saying so is better than
       * promising a message nobody sends.
       */
      sub: 'Resolving or closing it rings the family. Other moves are quiet.',
      builder: (ctx, _) => Column(children: [
        for (final s in moves)
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: () {
              Navigator.of(ctx).pop();
              _move(s);
            },
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Row(children: [
                Container(
                  width: 10,
                  height: 10,
                  decoration: BoxDecoration(
                    color: c.tone[_statusTone(s.slug, _statuses)],
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(s.name,
                      style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                ),
                if (s.isTerminal)
                  Text('finishes it', style: TextStyle(fontSize: 11, color: c.faint)),
                const SizedBox(width: 6),
                Icon(Icons.chevron_right, size: 18, color: c.faint),
              ]),
            ),
          ),
      ]),
    );
  }

  /* ── the details, one tap away rather than on top of the conversation ── */

  void _openInfo(DeskTicket t) {
    final c = context.sr;
    Widget line(IconData icon, String label, String value) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(icon, size: 17, color: c.faint),
            const SizedBox(width: 11),
            SizedBox(
              width: 84,
              child: Text(label, style: TextStyle(fontSize: 12.5, color: c.muted)),
            ),
            Expanded(
              child: Text(value,
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
            ),
          ]),
        );
    contentSheet<void>(
      context,
      title: t.ticketNo.isNotEmpty ? t.ticketNo : 'Request',
      sub: t.subject,
      builder: (ctx, _) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        line(Icons.flag_outlined, 'Status', _statusLabel(t.status, _statuses)),
        if (t.queueName != null) line(Icons.inbox_outlined, 'Desk', t.queueName!),
        if (t.categoryName != null) line(Icons.sell_outlined, 'About', t.categoryName!),
        // A family is not shown a priority. They did not set it, they cannot
        // change it, and "Low" on your own complaint reads as the school
        // saying it does not matter.
        if (widget.staffView)
          line(Icons.priority_high, 'Priority', _priorityLabel(t.priority)),
        if (widget.staffView) line(Icons.person_outline, 'From', t.fromLine),
        line(Icons.event_outlined, 'Raised', _when(t.createdAt)),
        line(Icons.update, 'Last change', _when(t.updatedAt)),
        line(Icons.forum_outlined, 'Replies', '${_thread?.posts.length ?? t.replyCount}'),
        if (_moves(t).isNotEmpty) ...[
          const SizedBox(height: 12),
          BrandButton('Change status', icon: Icons.swap_horiz, onTap: () {
            Navigator.of(ctx).pop();
            _openMoves(t);
          }),
        ],
      ]),
    );
  }

  /* ── the screen ──────────────────────────────────────────────────────── */

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final t = _thread?.ticket;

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
                _header(c, t),
                if (t != null) _strip(c, t),
                Expanded(child: _body(c, t)),
                if (t != null) _composer(c, t),
              ]),
            ),
          ),
        ),
      ]),
    );
  }

  Widget _iconButton(SRColors c, IconData icon, VoidCallback onTap) => GestureDetector(
        onTap: onTap,
        child: Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            color: c.card,
            borderRadius: BorderRadius.circular(11),
            border: Border.all(color: c.hairline),
          ),
          child: Icon(icon, size: 19, color: c.muted),
        ),
      );

  Widget _header(SRColors c, DeskTicket? t) {
    final tone = t == null ? Tone.warning : _statusTone(t.status, _statuses);
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: c.hairline.withValues(alpha: 0.8))),
      ),
      child: Row(children: [
        _iconButton(c, Icons.chevron_left, () => Navigator.of(context).maybePop()),
        const SizedBox(width: 10),
        Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(
            color: c.toneBg[tone],
            borderRadius: BorderRadius.circular(13),
          ),
          child: Icon(Icons.confirmation_number_outlined, size: 20, color: c.tone[tone]),
        ),
        const SizedBox(width: 11),
        Expanded(
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: t == null ? null : () => _openInfo(t),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                  t == null
                      ? (_loading ? 'Opening…' : 'Request')
                      : t.subject,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700)),
              Text(
                  t == null
                      ? (_loading ? 'Loading the conversation' : 'Not on file')
                      : [
                          if (t.ticketNo.isNotEmpty) t.ticketNo,
                          if (widget.staffView) t.fromLine else 'Raised ${_when(t.createdAt)}',
                        ].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: c.muted)),
            ]),
          ),
        ),
        if (t != null) ...[
          const SizedBox(width: 8),
          _iconButton(c, Icons.info_outline, () => _openInfo(t)),
        ],
      ]),
    );
  }

  /// The facts worth seeing at a glance, on one line under the header. The
  /// status chip is the control an agent moves it with.
  Widget _strip(SRColors c, DeskTicket t) {
    final tone = _statusTone(t.status, _statuses);
    final canMove = _moves(t).isNotEmpty;
    return SizedBox(
      height: 44,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        children: [
          GestureDetector(
            onTap: canMove ? () => _openMoves(t) : null,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 11),
              decoration: BoxDecoration(
                color: c.toneBg[tone],
                borderRadius: BorderRadius.circular(999),
                border: canMove ? Border.all(color: c.tone[tone]!.withValues(alpha: 0.35)) : null,
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Container(
                  width: 7,
                  height: 7,
                  decoration: BoxDecoration(color: c.tone[tone], shape: BoxShape.circle),
                ),
                const SizedBox(width: 6),
                Text(_statusLabel(t.status, _statuses),
                    style: TextStyle(
                        fontSize: 12, fontWeight: FontWeight.w700, color: c.tone[tone])),
                if (canMove) ...[
                  const SizedBox(width: 3),
                  Icon(Icons.expand_more, size: 16, color: c.tone[tone]),
                ],
              ]),
            ),
          ),
          if (widget.staffView) ...[
            const SizedBox(width: 7),
            Center(child: Pill(_priorityLabel(t.priority), tone: _priorityTone(t.priority))),
          ],
          if (t.queueName != null) ...[
            const SizedBox(width: 7),
            Center(child: Pill(t.queueName!, tone: Tone.info)),
          ],
          if (t.categoryName != null) ...[
            const SizedBox(width: 7),
            Center(child: Pill(t.categoryName!)),
          ],
        ],
      ),
    );
  }

  Widget _body(SRColors c, DeskTicket? t) {
    if (_loading) {
      return Center(
        child: SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(strokeWidth: 2.2, color: c.brandSolid),
        ),
      );
    }
    if (t == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.search_off, size: 30, color: c.faint),
            const SizedBox(height: 10),
            const Text('This request is not on file',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
            const SizedBox(height: 5),
            Text('It may have been removed, or it belongs to a login other than this one.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, height: 1.5, color: c.muted)),
            const SizedBox(height: 16),
            BrandButton('Try again', ghost: true, onTap: () {
              setState(() => _loading = true);
              _load();
            }),
          ]),
        ),
      );
    }

    /*
     * Oldest first, then flipped for a REVERSED list — index 0 is the newest,
     * at the bottom. The ticket's own description is the opening message:
     * that is what it is, the first thing one side said to the other.
     */
    final entries = <({String body, DateTime at, bool mine, String? who, bool opening, DeskFile? file})>[
      (
        body: [
          t.subject.trim(),
          if (t.description != null && t.description!.trim().isNotEmpty) t.description!.trim(),
        ].join('\n\n'),
        at: t.createdAt,
        mine: t.mine,
        who: t.mine ? null : (widget.staffView ? t.fromLine : null),
        opening: true,
        file: null,
      ),
      for (final p in _thread!.posts)
        (body: p.body, at: p.createdAt, mine: p.fromMe, who: p.authorName, opening: false, file: null),
      for (final f in _thread!.files)
        (body: '', at: f.createdAt, mine: f.fromMe, who: f.authorName, opening: false, file: f),
    ]..sort((a, b) => a.opening ? -1 : b.opening ? 1 : a.at.compareTo(b.at));

    final items = <Widget>[];
    if (_outgoing != null) items.add(_bubble(c, _outgoing!, DateTime.now(), true, null, pending: true));
    if (_outgoingFile != null) {
      items.add(_bubble(c, '', DateTime.now(), true, null,
          pending: true, pendingFile: _outgoingFile));
    }
    if (_thread!.posts.isEmpty && _thread!.files.isEmpty && _outgoing == null && _outgoingFile == null) {
      items.add(_note(
          c,
          Icons.schedule,
          widget.staffView
              ? 'Nobody has answered this yet'
              : 'The school has not replied yet. You will be told when it does.'));
    }
    for (var i = entries.length - 1; i >= 0; i--) {
      final e = entries[i];
      final older = i == 0 ? null : entries[i - 1];
      // A run is the same side saying several things in a row within a few
      // minutes — only the first wears the name.
      final continuesRun = older != null &&
          older.mine == e.mine &&
          older.who == e.who &&
          e.at.difference(older.at).inMinutes < 5;
      items.add(_bubble(c, e.body, e.at, e.mine, continuesRun ? null : e.who,
          opening: e.opening, file: e.file));
      if (older == null || !_sameDay(older.at, e.at)) {
        items.add(Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Center(child: KLabel(dayLabel(e.at))),
        ));
      }
    }
    items.add(_note(
        c,
        Icons.confirmation_number_outlined,
        '${t.ticketNo.isNotEmpty ? t.ticketNo : 'Request'} opened ${_when(t.createdAt)}'));

    return ListView.builder(
      controller: _scroll,
      reverse: true,
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
      itemCount: items.length,
      itemBuilder: (_, i) => items[i],
    );
  }

  bool _sameDay(DateTime a, DateTime b) =>
      a.year == b.year && a.month == b.month && a.day == b.day;

  /// A centred line from the system rather than from either side.
  Widget _note(SRColors c, IconData icon, String text) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Center(
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            decoration: BoxDecoration(
              color: c.card.withValues(alpha: 0.85),
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: c.hairline),
            ),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(icon, size: 13, color: c.faint),
              const SizedBox(width: 6),
              Flexible(
                child: Text(text,
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 11.5, color: c.muted)),
              ),
            ]),
          ),
        ),
      );

  /// One message, sided. `mine` is the author id against this login's own —
  /// not "is a parent", because an agent reading their own reply should see
  /// it on their side too.
  Widget _bubble(SRColors c, String body, DateTime at, bool mine, String? who,
      {bool pending = false,
      bool opening = false,
      DeskFile? file,
      DeskPick? pendingFile}) {
    final ink = mine ? Colors.white : c.ink;
    final faint = mine ? Colors.white.withValues(alpha: 0.78) : c.faint;
    return Padding(
      padding: EdgeInsets.only(top: who != null ? 8 : 3, bottom: 3),
      child: Row(
        mainAxisAlignment: mine ? MainAxisAlignment.end : MainAxisAlignment.start,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          if (!mine) ...[
            Avatar(_initials(who), size: 28, hueShift: (who ?? '').hashCode.abs() % 3),
            const SizedBox(width: 7),
          ],
          Flexible(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Opacity(
                opacity: pending ? 0.6 : 1,
                child: Container(
                  padding: const EdgeInsets.fromLTRB(13, 9, 13, 7),
                  decoration: BoxDecoration(
                    color: mine ? null : c.card,
                    gradient: mine
                        ? LinearGradient(colors: [c.brandSolid, c.brandSolid2])
                        : null,
                    borderRadius: BorderRadius.only(
                      topLeft: const Radius.circular(18),
                      topRight: const Radius.circular(18),
                      bottomLeft: Radius.circular(mine ? 18 : 5),
                      bottomRight: Radius.circular(mine ? 5 : 18),
                    ),
                    border: mine ? null : Border.all(color: c.hairline.withValues(alpha: 0.8)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (who != null && !mine)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 3),
                          child: Text(who,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                  color: c.brandInk)),
                        ),
                      if (opening)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 4),
                          child: Row(mainAxisSize: MainAxisSize.min, children: [
                            Icon(Icons.confirmation_number_outlined, size: 12, color: faint),
                            const SizedBox(width: 4),
                            Text('Opened the ticket',
                                style: TextStyle(
                                    fontSize: 10.5, fontWeight: FontWeight.w700, color: faint)),
                          ]),
                        ),
                      if (file != null)
                        _fileBody(c, file, mine)
                      else if (pendingFile != null)
                        _pendingFileBody(c, pendingFile, mine)
                      else
                        SelectableText(body,
                            style: TextStyle(fontSize: 14, height: 1.42, color: ink)),
                      const SizedBox(height: 3),
                      Align(
                        alignment: Alignment.bottomRight,
                        child: Row(mainAxisSize: MainAxisSize.min, children: [
                          Text(clockOf(at), style: TextStyle(fontSize: 10.5, color: faint)),
                          if (mine) ...[
                            const SizedBox(width: 4),
                            Icon(pending ? Icons.schedule : Icons.done,
                                size: 13, color: faint),
                          ],
                        ]),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// A file that is not a picture: its kind, its name, its weight.
  Widget _fileCard(SRColors c, String name, String? mime, int? size, bool mine,
      {Widget? trailing}) {
    final ink = mine ? Colors.white : c.ink;
    final faint = mine ? Colors.white.withValues(alpha: 0.78) : c.faint;
    return Container(
      constraints: const BoxConstraints(minWidth: 200),
      padding: const EdgeInsets.fromLTRB(9, 9, 11, 9),
      decoration: BoxDecoration(
        color: mine ? Colors.white.withValues(alpha: 0.16) : c.canvas,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Container(
          width: 36,
          height: 36,
          decoration: BoxDecoration(
            color: mine ? Colors.white.withValues(alpha: 0.2) : c.toneBg[Tone.brand],
            borderRadius: BorderRadius.circular(10),
          ),
          child: Icon(deskFileIcon(mime, name), size: 19, color: mine ? Colors.white : c.brandInk),
        ),
        const SizedBox(width: 10),
        Flexible(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(name,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: ink)),
            if (size != null)
              Text(formatBytes(size), style: TextStyle(fontSize: 11, color: faint)),
          ]),
        ),
        if (trailing != null) ...[const SizedBox(width: 8), trailing],
      ]),
    );
  }

  Widget _fileBody(SRColors c, DeskFile f, bool mine) {
    final faint = mine ? Colors.white.withValues(alpha: 0.85) : c.muted;
    if (f.isImage) {
      return GestureDetector(
        onTap: () => _open(f),
        child: FutureBuilder<String?>(
          future: _urlOf(f),
          builder: (context, snap) {
            final url = snap.data;
            final box = Container(
              width: 220,
              height: 160,
              color: mine ? Colors.white.withValues(alpha: 0.16) : c.canvas,
              alignment: Alignment.center,
              child: snap.connectionState != ConnectionState.done
                  ? SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2, color: faint))
                  : Icon(Icons.broken_image_outlined, color: faint),
            );
            return ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: url == null
                  ? box
                  : Image.network(url,
                      width: 220,
                      height: 160,
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => box,
                      loadingBuilder: (_, child, p) => p == null ? child : box),
            );
          },
        ),
      );
    }
    return GestureDetector(
      onTap: () => _open(f),
      child: _fileCard(c, f.label, f.mimeType, f.sizeBytes, mine,
          trailing: Icon(Icons.open_in_new, size: 16, color: faint)),
    );
  }

  Widget _pendingFileBody(
      SRColors c, DeskPick f, bool mine) {
    if (f.mime.startsWith('image/')) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: Image.memory(f.bytes, width: 220, height: 160, fit: BoxFit.cover,
            errorBuilder: (_, _, _) =>
                _fileCard(c, f.name, f.mime, f.bytes.length, mine)),
      );
    }
    return _fileCard(c, f.name, f.mime, f.bytes.length, mine);
  }

  String _initials(String? name) {
    final parts = (name ?? '').trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return widget.staffView ? '?' : 'S';
    if (parts.length == 1) return parts.first[0].toUpperCase();
    return '${parts.first[0]}${parts.last[0]}'.toUpperCase();
  }

  Widget _composer(SRColors c, DeskTicket t) {
    final settled = _settled(t);
    final canSend = (_reply.text.trim().isNotEmpty || _file != null) && !_sending;
    return Container(
      padding: EdgeInsets.fromLTRB(12, 8, 12, 10 + MediaQuery.of(context).viewPadding.bottom * 0.2),
      decoration: BoxDecoration(
        color: c.card,
        border: Border(top: BorderSide(color: c.hairline.withValues(alpha: 0.8))),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        if (settled)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
            decoration: BoxDecoration(
              color: c.toneBg[Tone.neutral],
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(children: [
              Icon(Icons.check_circle_outline, size: 15, color: c.muted),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                    widget.staffView
                        ? 'This one is finished. A reply reopens it.'
                        : 'The school marked this finished. Replying opens it again.',
                    style: TextStyle(fontSize: 11.5, height: 1.35, color: c.muted)),
              ),
            ]),
          ),
        if (_file != null)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.fromLTRB(8, 8, 8, 8),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: c.hairline),
            ),
            child: Row(children: [
              if (_file!.mime.startsWith('image/'))
                ClipRRect(
                  borderRadius: BorderRadius.circular(9),
                  child: Image.memory(_file!.bytes,
                      width: 40,
                      height: 40,
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) =>
                          Icon(Icons.image_outlined, size: 22, color: c.muted)),
                )
              else
                Container(
                  width: 40,
                  height: 40,
                  decoration: BoxDecoration(
                    color: c.toneBg[Tone.brand],
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(deskFileIcon(_file!.mime, _file!.name), size: 20, color: c.brandInk),
                ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(_file!.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                  Text(formatBytes(_file!.bytes.length),
                      style: TextStyle(fontSize: 11, color: c.faint)),
                ]),
              ),
              GestureDetector(
                onTap: _sending ? null : () => setState(() => _file = null),
                child: Padding(
                  padding: const EdgeInsets.all(4),
                  child: Icon(Icons.close, size: 18, color: c.faint),
                ),
              ),
            ]),
          ),
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          GestureDetector(
            onTap: _sending ? null : _attachMenu,
            child: Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: c.canvas,
                shape: BoxShape.circle,
                border: Border.all(color: c.hairline),
              ),
              child: Icon(Icons.attach_file, size: 20, color: c.muted),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Container(
              decoration: BoxDecoration(
                color: c.canvas,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: c.hairline),
              ),
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: TextField(
                controller: _reply,
                minLines: 1,
                maxLines: 5,
                maxLength: 10000,
                textCapitalization: TextCapitalization.sentences,
                keyboardType: TextInputType.multiline,
                style: const TextStyle(fontSize: 14),
                decoration: InputDecoration(
                  isDense: true,
                  counterText: '',
                  border: InputBorder.none,
                  contentPadding: const EdgeInsets.symmetric(vertical: 12),
                  hintText: widget.staffView ? 'Reply to the family…' : 'Write a message…',
                  hintStyle: TextStyle(fontSize: 14, color: c.faint),
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          GestureDetector(
            onTap: canSend ? _send : null,
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 150),
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                gradient: LinearGradient(colors: [
                  c.brandSolid.withValues(alpha: canSend ? 1 : 0.4),
                  c.brandSolid2.withValues(alpha: canSend ? 1 : 0.4),
                ]),
              ),
              child: _sending
                  ? const Padding(
                      padding: EdgeInsets.all(13),
                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                    )
                  : const Icon(Icons.send, size: 18, color: Colors.white),
            ),
          ),
        ]),
      ]),
    );
  }
}

/* ─────────────────────── The list, in the chat list's clothes ─────────────────────── */

/// Does a ticket answer a search? Over everything a person would type to
/// find one: the number they were read out, the subject, who sent it, and
/// what they said.
bool ticketMatches(DeskTicket t, String query) {
  final q = query.trim().toLowerCase();
  if (q.isEmpty) return true;
  return [
    t.ticketNo,
    t.subject,
    t.fromLine,
    t.description ?? '',
    t.queueName ?? '',
    t.categoryName ?? '',
  ].any((s) => s.toLowerCase().contains(q));
}

/// The search box above a ticket list, the chat list's shape.
class TicketSearchField extends StatelessWidget {
  const TicketSearchField({super.key, required this.controller, this.hint = 'Search tickets'});
  final TextEditingController controller;
  final String hint;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) => Container(
        height: 44,
        decoration: BoxDecoration(
          color: c.card,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: c.hairline),
        ),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(children: [
          Icon(Icons.search, size: 19, color: c.faint),
          const SizedBox(width: 8),
          Expanded(
            child: TextField(
              controller: controller,
              textInputAction: TextInputAction.search,
              style: const TextStyle(fontSize: 14),
              decoration: InputDecoration(
                isDense: true,
                border: InputBorder.none,
                hintText: hint,
                hintStyle: TextStyle(fontSize: 14, color: c.faint),
              ),
            ),
          ),
          if (controller.text.isNotEmpty)
            GestureDetector(
              onTap: controller.clear,
              child: Icon(Icons.close, size: 17, color: c.faint),
            ),
        ]),
      ),
    );
  }
}

/// The segmented tabs under the search box — Open / Finished / … — each with
/// its count, the chat list's All / Unread row.
class TicketTabs extends StatelessWidget {
  const TicketTabs({super.key, required this.tabs, required this.value, required this.onPick});
  final List<({String key, String label, int count})> tabs;
  final String value;
  final ValueChanged<String> onPick;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.neutral]?.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(children: [
        for (final tab in tabs)
          Expanded(
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => onPick(tab.key),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 150),
                padding: const EdgeInsets.symmetric(vertical: 8),
                decoration: BoxDecoration(
                  color: tab.key == value ? c.card : Colors.transparent,
                  borderRadius: BorderRadius.circular(11),
                  border: Border.all(
                      color: tab.key == value ? c.hairline : Colors.transparent),
                ),
                child: Column(children: [
                  Text(tab.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: tab.key == value ? c.brandInk : c.muted)),
                  Text('${tab.count}',
                      style: TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w600,
                          color: tab.key == value ? c.brandInk : c.faint)),
                ]),
              ),
            ),
          ),
      ]),
    );
  }
}

/// One filter in the row under the tabs: its current value, a caret, and a
/// sheet of choices behind it. Lit when it narrows the list.
class TicketFilterChip extends StatelessWidget {
  const TicketFilterChip({
    super.key,
    required this.label,
    required this.active,
    required this.onTap,
    this.icon,
  });
  final String label;
  final bool active;
  final VoidCallback onTap;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.fromLTRB(11, 7, 8, 7),
        decoration: BoxDecoration(
          color: active ? c.toneBg[Tone.brand] : c.card,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(color: active ? c.brandSolid : c.hairline, width: active ? 1.4 : 1),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          if (icon != null) ...[
            Icon(icon, size: 14, color: active ? c.brandInk : c.muted),
            const SizedBox(width: 5),
          ],
          Text(label,
              style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: active ? c.brandInk : c.muted)),
          const SizedBox(width: 2),
          Icon(Icons.expand_more, size: 16, color: active ? c.brandInk : c.faint),
        ]),
      ),
    );
  }
}

/// A sheet of single choices for a [TicketFilterChip]. Null when dismissed.
Future<String?> pickTicketFilter(
  BuildContext context, {
  required String title,
  required List<({String key, String label})> options,
  required String current,
}) {
  final c = context.sr;
  return contentSheet<String>(
    context,
    title: title,
    builder: (ctx, _) => Column(children: [
      for (final o in options)
        GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => Navigator.of(ctx).pop(o.key),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Row(children: [
              Expanded(
                child: Text(o.label,
                    style: TextStyle(
                        fontSize: 14,
                        fontWeight: o.key == current ? FontWeight.w700 : FontWeight.w500,
                        color: o.key == current ? c.brandInk : c.ink)),
              ),
              if (o.key == current) Icon(Icons.check, size: 18, color: c.brandInk),
            ]),
          ),
        ),
    ]),
  );
}

/// One ticket in a list, drawn like a conversation row: who it is from, what
/// it is about, when it last moved, and where it stands.
class TicketRow extends StatelessWidget {
  const TicketRow({
    super.key,
    required this.ticket,
    required this.statuses,
    required this.onTap,
    this.staffView = false,
  });
  final DeskTicket ticket;
  final List<DeskStatus> statuses;
  final VoidCallback onTap;
  final bool staffView;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final t = ticket;
    final settled = statuses.where((s) => s.slug == t.status).firstOrNull?.isTerminal ?? false;
    final tone = _statusTone(t.status, statuses);
    final waiting = !settled && t.replyCount == 0;
    final preview = (t.description ?? '').trim().replaceAll(RegExp(r'\s+'), ' ');

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Stack(clipBehavior: Clip.none, children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: c.toneBg[tone],
                borderRadius: BorderRadius.circular(14),
              ),
              child: Icon(
                  settled
                      ? Icons.check_circle_outline
                      : t.replyCount > 0
                          ? Icons.forum_outlined
                          : Icons.confirmation_number_outlined,
                  size: 21,
                  color: c.tone[tone]),
            ),
            if (staffView && (t.priority == 'urgent' || t.priority == 'high'))
              Positioned(
                right: -2,
                top: -2,
                child: Container(
                  width: 12,
                  height: 12,
                  decoration: BoxDecoration(
                    color: c.tone[_priorityTone(t.priority)],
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
                  child: Text(t.subject,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 14.5,
                          fontWeight: settled ? FontWeight.w600 : FontWeight.w700,
                          color: settled ? c.muted : c.ink)),
                ),
                const SizedBox(width: 8),
                Text(listStamp(t.updatedAt),
                    style: TextStyle(fontSize: 11, color: waiting ? c.brandInk : c.faint)),
              ]),
              const SizedBox(height: 1),
              Text(
                  [
                    if (t.ticketNo.isNotEmpty) t.ticketNo,
                    if (staffView) t.fromLine else if (t.queueName != null) t.queueName!,
                  ].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                      fontSize: 11.5, fontWeight: FontWeight.w600, color: c.brandInk)),
              if (preview.isNotEmpty) ...[
                const SizedBox(height: 2),
                Text(preview,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12.5, color: c.muted)),
              ],
              const SizedBox(height: 7),
              Row(children: [
                Pill(_statusLabel(t.status, statuses), dot: true, tone: tone),
                if (staffView) ...[
                  const SizedBox(width: 6),
                  Pill(_priorityLabel(t.priority), tone: _priorityTone(t.priority)),
                ],
                const Spacer(),
                if (t.replyCount > 0)
                  Container(
                    constraints: const BoxConstraints(minWidth: 22),
                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                    decoration: BoxDecoration(
                      color: c.toneBg[Tone.brand],
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      Icon(Icons.chat_bubble_outline, size: 11, color: c.brandInk),
                      const SizedBox(width: 4),
                      Text('${t.replyCount}',
                          style: TextStyle(
                              fontSize: 11, fontWeight: FontWeight.w700, color: c.brandInk)),
                    ]),
                  )
                else
                  Text(staffView ? 'No reply yet' : 'Waiting',
                      style: TextStyle(fontSize: 11, color: c.faint)),
              ]),
            ]),
          ),
        ]),
      ),
    );
  }
}

/// A run of [TicketRow]s on one card, ruled between, as the chat list is.
class TicketRowList extends StatelessWidget {
  const TicketRowList({super.key, required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 2),
      child: Column(children: [
        for (final (i, w) in children.indexed) ...[
          if (i > 0) Container(height: 1, margin: const EdgeInsets.only(left: 56), color: c.hairline),
          w,
        ],
      ]),
    );
  }
}

/* ──────────────────────── Raising one, from either door ──────────────────── */

/// A member of staff raises a ticket.
///
/// ONE box, not a subject above a detail. The subject is derived from what
/// they type by the same rule the browser uses — a subject box above a
/// details box collects the same sentence twice, or the word "issue".
class StaffRaiseTicketScreen extends StatefulWidget {
  const StaffRaiseTicketScreen({super.key});

  @override
  State<StaffRaiseTicketScreen> createState() => _StaffRaiseTicketScreenState();
}

class _StaffRaiseTicketScreenState extends State<StaffRaiseTicketScreen> {
  final _detail = TextEditingController();
  List<DeskQueue> _queues = const [];
  DeskQueue? _queue;
  String? _categoryId;
  String _priority = 'medium';
  bool _loading = true, _saving = false;
  final _files = <DeskPick>[];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _detail.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final queues = await Desk.queues(forParents: false);
    if (!mounted) return;
    setState(() {
      _queues = queues;
      _queue = queues.isEmpty ? null : queues.first;
      _priority = _queue?.defaultPriority ?? 'medium';
      _loading = false;
    });
  }

  Future<void> _save() async {
    final q = _queue;
    if (q == null) {
      _say('Choose a desk first');
      return;
    }
    if (_detail.text.trim().length < 10) {
      _say('Say a little more about it — at least a sentence');
      return;
    }
    setState(() => _saving = true);
    final res = await Desk.raiseAsStaff(
      queue: q,
      description: _detail.text,
      categoryId: _categoryId,
      priority: _priority,
    );
    if (!mounted) return;
    if (res.error != null) {
      setState(() => _saving = false);
      _say(res.error!);
      return;
    }
    // The ticket exists now, so its files have somewhere to go. A file that
    // fails does not un-raise the ticket — it is said, and can be added from
    // the thread.
    final problems = res.ticketId == null || _files.isEmpty
        ? const <String>[]
        : await uploadDeskFiles(res.ticketId!, _files);
    if (!mounted) return;
    setState(() => _saving = false);
    final messenger = ScaffoldMessenger.of(context);
    Navigator.of(context).pop(true);
    messenger.showSnackBar(SnackBar(
        content: Text(problems.isEmpty
            ? 'Raised ${res.ticketNo ?? ''}'.trim()
            : 'Raised ${res.ticketNo ?? ''} — ${problems.length == 1 ? problems.first : '${problems.length} files could not be attached; add them from the ticket.'}')));
  }

  void _say(String m) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRScaffold(
      header: const PageHead(
        title: 'Raise a ticket',
        sub: 'Something that needs doing',
        icon: Icons.add_circle_outline,
        tone: Tone.warning,
      ),
      dock: staffDock,
      children: [
        if (_loading)
          const Center(child: Padding(padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (_queues.isEmpty)
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('No desk is open to you',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(
                  'A ticket waits in a queue, and this login is not on the roster '
                  'of any. The office sets them up under Settings → Help desk.',
                  style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted)),
            ]),
          )
        else ...[
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const KLabel('Which desk'),
              const SizedBox(height: 9),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final q in _queues)
                  _chip(c, q.name, q.id == _queue?.id, () {
                    setState(() {
                      _queue = q;
                      _categoryId = null;
                      _priority = q.defaultPriority;
                    });
                  }),
              ]),
              if (_queue?.description != null) ...[
                const SizedBox(height: 9),
                Text(_queue!.description!,
                    style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
              ],
              if ((_queue?.categories ?? const []).isNotEmpty) ...[
                const SizedBox(height: 16),
                const KLabel('What it is about'),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final cat in _queue!.categories)
                    _chip(c, cat.name, cat.id == _categoryId,
                        () => setState(() => _categoryId = cat.id == _categoryId ? null : cat.id)),
                ]),
              ],
              const SizedBox(height: 16),
              const KLabel('How urgent'),
              const SizedBox(height: 9),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final p in ['low', 'medium', 'high', 'urgent'])
                  _chip(c, _priorityLabel(p), p == _priority,
                      () => setState(() => _priority = p)),
              ]),
            ]),
          ),
          const SizedBox(height: 12),
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('What is the matter?',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 4),
              Text('Open with the point — the first line becomes the heading on '
                  'the desk’s list.',
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
              const SizedBox(height: 10),
              TextField(
                controller: _detail,
                minLines: 4,
                maxLines: 10,
                onChanged: (_) => setState(() {}),
                decoration: _field(c,
                    'The projector in Lab 2 is dead. It was fine on Monday…'),
              ),
              if (_detail.text.trim().length >= 5) ...[
                const SizedBox(height: 10),
                Text('Heading: ${deriveSubject(_detail.text)}',
                    style: TextStyle(
                        fontSize: 11.5, fontStyle: FontStyle.italic, color: c.muted)),
              ],
              const SizedBox(height: 14),
              DeskAttachmentPicker(
                files: _files,
                enabled: !_saving,
                onAdd: (f) => setState(() => _files.add(f)),
                onRemove: (i) => setState(() => _files.removeAt(i)),
              ),
              const SizedBox(height: 14),
              BrandButton(
                  _saving
                      ? (_files.isEmpty ? 'Raising…' : 'Raising and uploading…')
                      : 'Raise it',
                  icon: Icons.check, onTap: () {
                if (!_saving) _save();
              }),
            ]),
          ),
        ],
      ],
    );
  }
}

/* ==========================================================================
 * The form desk — the office's side of /forms
 *
 * The parent half of this module has been in the app since the portal
 * screens landed: a family opens `/forms`, answers, and sends. This is the
 * other half, and until now it was a browser-only act — which meant a
 * teacher standing in a corridor who needed a consent out by lunchtime had
 * to go and find a computer.
 *
 * ── What this screen deliberately does NOT try to be ──────────────────────
 * The browser's builder offers eleven question kinds, conditional display
 * ("show this only when that was answered Yes"), and file uploads. Eight
 * kinds are here and the other three are not, because a conditional-display
 * editor on a 390px screen is a worse tool than no tool — somebody would
 * wire a condition they cannot see and publish a form with a permanently
 * hidden required question, which cannot be submitted at all. A form needing
 * those is still built at the browser, and this screen lists, publishes,
 * closes and counts it perfectly well.
 * ========================================================================== */

class StaffFormsScreen extends StatefulWidget {
  const StaffFormsScreen({super.key});

  @override
  State<StaffFormsScreen> createState() => _StaffFormsScreenState();
}

class _StaffFormsScreenState extends State<StaffFormsScreen> {
  List<SchoolForm> _forms = const [];
  bool _loading = true;
  String _lens = 'live';

  /// Title search over the forms already read.
  final _search = TextEditingController();

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  bool _matches(SchoolForm f) {
    final needle = _search.text.trim().toLowerCase();
    return needle.isEmpty || f.title.toLowerCase().contains(needle);
  }

  /// Can this login write, or only read?
  ///
  /// The tile that opened this screen already asked for `communication`
  /// `view`; sending a form out is an `edit` act, and a read-only holder gets
  /// the list without the buttons rather than buttons that fail.
  bool get _mayWrite => _app.can('communication', 'edit');

  @override
  void initState() {
    super.initState();
    _search.addListener(() => setState(() {}));
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final forms = await FormsDesk.list();
    if (!mounted) return;
    setState(() {
      _forms = forms;
      _loading = false;
    });
  }

  bool _inLens(SchoolForm f) => switch (_lens) {
        'draft' => f.isDraft,
        'live' => f.isPublished,
        'closed' => f.isClosed,
        _ => true,
      };

  void _say(String m) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  Future<void> _publish(SchoolForm f) async {
    final audience = await pickAudience(context, title: f.isDraft ? 'Send it to' : 'Re-issue to');
    if (audience == null || !mounted) return;
    final res = await FormsDesk.publish(f.id, audience);
    if (!mounted) return;
    if (res.error != null) {
      _say(res.error!);
      return;
    }
    await _load();
    if (!mounted) return;
    // "0 added" on a re-issue is the honest and useful answer: everybody who
    // qualifies already has it. Silence there reads as the button not working.
    _say(res.added == 0
        ? 'No new families to add — everybody who qualifies already has it'
        : 'Sent to ${res.added} ${res.added == 1 ? 'family' : 'families'}');
  }

  Future<void> _close(SchoolForm f) async {
    final err = await FormsDesk.close(f.id);
    if (!mounted) return;
    if (err != null) {
      _say(err);
      return;
    }
    await _load();
    if (mounted) _say('Closed — answers already given are kept');
  }

  Future<void> _delete(SchoolForm f) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete this draft?'),
        content: Text('“${f.title}” has not been issued to anybody, so nothing '
            'is lost. This cannot be undone.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Keep it')),
          TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Delete')),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    final err = await FormsDesk.deleteDraft(f.id);
    if (!mounted) return;
    if (err != null) {
      _say(err);
      return;
    }
    await _load();
    if (mounted) _say('Draft deleted');
  }

  Future<void> _newForm() async {
    final made = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => const StaffFormBuilderScreen()),
    );
    if (made == true) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final searched = _forms.where(_matches).toList();
    final shown = searched.where(_inLens).toList();
    final live = _forms.where((f) => f.isPublished).length;
    int count(String key) => searched.where((f) => switch (key) {
          'draft' => f.isDraft,
          'live' => f.isPublished,
          'closed' => f.isClosed,
          _ => true,
        }).length;

    return SRScaffold(
      header: PageHead(
        title: 'Forms',
        sub: _loading ? 'Loading…' : '$live out with families',
        glyph: 'forms',
      ),
      dock: staffDock,
      children: [
        if (_mayWrite) ...[
          BrandButton('New form', icon: Icons.add, onTap: _newForm),
          const SizedBox(height: 14),
        ],
        TicketSearchField(controller: _search, hint: 'Search forms'),
        const SizedBox(height: 10),
        TicketTabs(
          tabs: [
            for (final (key, label) in const [
              ('live', 'Out now'),
              ('draft', 'Drafts'),
              ('closed', 'Closed'),
              ('all', 'All'),
            ])
              (key: key, label: label, count: count(key)),
          ],
          value: _lens,
          onPick: (key) => setState(() => _lens = key),
        ),
        const SizedBox(height: 14),
        if (_loading)
          const Center(child: Padding(padding: EdgeInsets.all(28), child: CircularProgressIndicator()))
        else if (shown.isEmpty)
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                  _search.text.trim().isNotEmpty
                      ? 'Nothing matches “${_search.text.trim()}”'
                      : switch (_lens) {
                    'draft' => 'No drafts',
                    'live' => 'Nothing is out with families',
                    'closed' => 'Nothing closed yet',
                    _ => 'No forms yet',
                  },
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(
                  _mayWrite
                      ? 'A form is a question sheet the school sends home — a '
                          'consent, a trip permission, a yearly health update. '
                          'Start one above.'
                      : 'Your login can read the school’s forms but not write '
                          'them.',
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
            ]),
          )
        else
          for (final f in shown) ...[
            _formCard(c, f),
            const SizedBox(height: 12),
          ],
      ],
    );
  }

  Widget _formCard(SRColors c, SchoolForm f) {
    final tone = f.isPublished ? Tone.success : (f.isDraft ? Tone.warning : Tone.neutral);
    return SRCard(
      accent: c.tone[tone],
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Text(f.title,
                style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, height: 1.3)),
          ),
          const SizedBox(width: 8),
          Pill(f.isDraft ? 'Draft' : (f.isPublished ? 'Out now' : 'Closed'),
              dot: true, tone: tone),
        ]),
        const SizedBox(height: 7),
        Text(
            [
              '${f.questionCount} ${f.questionCount == 1 ? 'block' : 'blocks'}',
              f.replyLine,
              if (f.closesOn != null) 'closes ${_day(f.closesOn!)}',
            ].join(' · '),
            style: TextStyle(fontSize: 11.5, color: c.faint)),
        if (f.draftLine != null) ...[
          const SizedBox(height: 4),
          Text(f.draftLine!, style: TextStyle(fontSize: 11.5, color: c.tone[Tone.warning])),
        ],
        if (f.issued > 0) ...[
          const SizedBox(height: 11),
          _meter(c, f),
        ],
        if (_mayWrite) ...[
          const SizedBox(height: 13),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (f.isDraft) ...[
              _chip(c, 'Send it out', false, () => _publish(f)),
              _chip(c, 'Delete', false, () => _delete(f)),
            ],
            if (f.isPublished) ...[
              // The same call as publishing. `parent_form_publish` is
              // additive, so this adds the children admitted since and never
              // removes a family that has already answered.
              _chip(c, 'Re-issue', false, () => _publish(f)),
              _chip(c, 'Close it', false, () => _close(f)),
            ],
            if (f.isClosed) _chip(c, 'Open again', false, () => _publish(f)),
          ]),
        ],
      ]),
    );
  }

  /// How far through the audience the replies are. The denominator is the
  /// FROZEN recipient list, which is why it does not move when a child is
  /// admitted in November.
  Widget _meter(SRColors c, SchoolForm f) {
    final frac = f.issued == 0 ? 0.0 : (f.submitted / f.issued).clamp(0.0, 1.0);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      ClipRRect(
        borderRadius: BorderRadius.circular(999),
        child: LinearProgressIndicator(
          value: frac,
          minHeight: 7,
          backgroundColor: c.canvas,
          valueColor: AlwaysStoppedAnimation(c.tone[Tone.success]!),
        ),
      ),
      const SizedBox(height: 5),
      Text('${(frac * 100).round()}% replied',
          style: TextStyle(fontSize: 11, color: c.faint)),
    ]);
  }
}

String _day(DateTime d) {
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return '${d.day} ${months[d.month - 1]}';
}

/* ───────────────────────────── Who it goes to ───────────────────────────── */

/// The audience, asked for at the moment of sending rather than stored on the
/// draft.
///
/// Returns the shape `parent_form_publish` reads, or null if the sheet was
/// dismissed. Classes come from `students.class_name` — the column the RPC
/// actually matches on — so a class offered here can never resolve to nobody.
Future<Map<String, dynamic>?> pickAudience(
  BuildContext context, {
  String title = 'Send it to',
}) async {
  final names = await FormsDesk.classNames();
  if (!context.mounted) return null;

  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _AudienceSheet(title: title, classes: names),
  );
}

class _AudienceSheet extends StatefulWidget {
  const _AudienceSheet({required this.title, required this.classes});
  final String title;
  final List<String> classes;

  @override
  State<_AudienceSheet> createState() => _AudienceSheetState();
}

class _AudienceSheetState extends State<_AudienceSheet> {
  bool _everyone = true;
  final _picked = <String>{};

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: EdgeInsets.fromLTRB(
          20, 18, 20, 18 + MediaQuery.of(context).viewInsets.bottom),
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
          const SizedBox(height: 16),
          Text(widget.title,
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text('Only families of children on the current roll are issued — a '
              'child who has left, or last year’s promoted copy, is never '
              'counted.',
              style: TextStyle(fontSize: 12, height: 1.45, color: c.muted)),
          const SizedBox(height: 16),
          Wrap(spacing: 8, runSpacing: 8, children: [
            _chip(c, 'Everyone', _everyone, () => setState(() => _everyone = true)),
            _chip(c, 'Pick classes', !_everyone, () => setState(() => _everyone = false)),
          ]),
          if (!_everyone) ...[
            const SizedBox(height: 16),
            if (widget.classes.isEmpty)
              Text('No class on the roll has a child in it yet.',
                  style: TextStyle(fontSize: 12.5, color: c.muted))
            else
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final n in widget.classes)
                  _chip(c, n, _picked.contains(n), () {
                    setState(() =>
                        _picked.contains(n) ? _picked.remove(n) : _picked.add(n));
                  }),
              ]),
          ],
          const SizedBox(height: 18),
          BrandButton('Send it', icon: Icons.send, onTap: () {
            if (!_everyone && _picked.isEmpty) {
              ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Pick at least one class')));
              return;
            }
            Navigator.of(context).pop(_everyone
                ? <String, dynamic>{'kind': 'all'}
                : <String, dynamic>{'kind': 'classes', 'classes': _picked.toList()});
          }),
          const SizedBox(height: 8),
          BrandButton('Not now', ghost: true, onTap: () => Navigator.of(context).pop()),
        ]),
      ),
    );
  }
}

/* ───────────────────────────── Building one ───────────────────────────── */

/// Write a form and send it out.
///
/// ── Why this saves a DRAFT first, always ──────────────────────────────────
/// Publishing is two acts in the database — write the questions, then freeze
/// the audience — and `parent_form_publish` refuses a form with no question
/// in it, in a sentence. Saving first means a refusal costs the office the
/// sheet they just typed on a phone keyboard, which is the one outcome worth
/// engineering around. So "Save & send" is "save, then send", and a failed
/// send leaves a draft on the list rather than nothing at all.
class StaffFormBuilderScreen extends StatefulWidget {
  const StaffFormBuilderScreen({super.key});

  @override
  State<StaffFormBuilderScreen> createState() => _StaffFormBuilderScreenState();
}

class _StaffFormBuilderScreenState extends State<StaffFormBuilderScreen> {
  final _title = TextEditingController();
  final _blurb = TextEditingController();
  DateTime? _closesOn;
  bool _allowEdit = true;
  bool _saving = false;

  final _blocks = <FormBlock>[
    FormBlock(kind: FormKind.yesNo, label: ''),
  ];

  @override
  void dispose() {
    _title.dispose();
    _blurb.dispose();
    super.dispose();
  }

  void _say(String m) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  /// What is wrong with the sheet as it stands, or null.
  ///
  /// Checked here as well as in the database because a 23514 on a CHECK
  /// constraint reads as the app being broken, and the office cannot act on
  /// it. The database still refuses the same things.
  String? _problem() {
    if (_title.text.trim().length < 3) return 'Give the form a title';
    final answerable = _blocks.where((b) => b.kind.answerable).toList();
    if (answerable.isEmpty) {
      return 'A form needs at least one question — a heading on its own asks nothing';
    }
    for (final (i, b) in _blocks.indexed) {
      if (b.label.trim().isEmpty) {
        return '${b.kind.answerable ? 'Question' : 'Heading'} ${i + 1} has no text';
      }
      if (b.kind.hasOptions &&
          b.options.where((o) => o.trim().isNotEmpty).length < 2) {
        return '“${b.label.trim()}” needs at least two choices';
      }
    }
    return null;
  }

  Future<void> _save({required bool thenSend}) async {
    final problem = _problem();
    if (problem != null) {
      _say(problem);
      return;
    }
    setState(() => _saving = true);
    final res = await FormsDesk.createDraft(
      title: _title.text,
      description: _blurb.text,
      closesOn: _closesOn,
      allowEdit: _allowEdit,
      blocks: _blocks,
    );
    if (!mounted) return;

    if (res.error != null) {
      setState(() => _saving = false);
      _say(res.error!);
      return;
    }

    if (!thenSend) {
      setState(() => _saving = false);
      Navigator.of(context).pop(true);
      _say('Saved as a draft');
      return;
    }

    final audience = await pickAudience(context);
    if (!mounted) return;
    if (audience == null) {
      // The draft is already on file. Backing out of the audience sheet is
      // not a reason to lose it.
      setState(() => _saving = false);
      Navigator.of(context).pop(true);
      _say('Saved as a draft — send it when you are ready');
      return;
    }

    final sent = await FormsDesk.publish(res.id!, audience);
    if (!mounted) return;
    setState(() => _saving = false);
    Navigator.of(context).pop(true);
    _say(sent.error != null
        ? sent.error!
        : 'Sent to ${sent.added} ${sent.added == 1 ? 'family' : 'families'}');
  }

  Future<void> _pickClosing() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: _closesOn ?? now.add(const Duration(days: 7)),
      firstDate: now,
      lastDate: DateTime(now.year + 2, now.month, now.day),
      helpText: 'Answers accepted until',
    );
    if (picked != null) setState(() => _closesOn = picked);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return SRScaffold(
      header: const PageHead(
        title: 'New form',
        sub: 'A question sheet for families',
        glyph: 'admission',
        tone: Tone.warning,
      ),
      dock: staffDock,
      children: [
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const KLabel('The sheet'),
            const SizedBox(height: 10),
            TextField(
              controller: _title,
              textCapitalization: TextCapitalization.sentences,
              decoration: _field(c, 'Annual Day audition — consent'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _blurb,
              minLines: 2,
              maxLines: 5,
              textCapitalization: TextCapitalization.sentences,
              decoration: _field(c, 'What families should read before the first question…'),
            ),
            const SizedBox(height: 14),
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: _pickClosing,
              child: Row(children: [
                Icon(Icons.event_outlined, size: 18, color: c.muted),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                      _closesOn == null
                          ? 'Closes — open until you close it'
                          : 'Closes ${_day(_closesOn!)} ${_closesOn!.year}',
                      style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
                ),
                if (_closesOn != null)
                  GestureDetector(
                    onTap: () => setState(() => _closesOn = null),
                    child: Icon(Icons.close, size: 17, color: c.faint),
                  )
                else
                  Icon(Icons.chevron_right, size: 17, color: c.faint),
              ]),
            ),
            const SizedBox(height: 6),
            Divider(color: c.hairline, height: 18),
            Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('Let families correct an answer',
                      style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
                  Text('A parent who mis-typed a blood group rings the office '
                      'otherwise.',
                      style: TextStyle(fontSize: 11.5, height: 1.35, color: c.faint)),
                ]),
              ),
              Switch(
                value: _allowEdit,
                onChanged: (v) => setState(() => _allowEdit = v),
              ),
            ]),
          ]),
        ),
        const SizedBox(height: 14),
        for (final (i, b) in _blocks.indexed) ...[
          _BlockCard(
            // Keyed on the BLOCK, not on its index. The controllers live
            // inside the card, and an index key would hand question 3's
            // controller to question 2 the moment somebody reorders them —
            // the text would swap under the user's hands.
            key: ObjectKey(b),
            block: b,
            questionNumber: _questionNumber(i),
            canMoveUp: i > 0,
            canMoveDown: i < _blocks.length - 1,
            onChanged: () => setState(() {}),
            onMoveUp: () => setState(() => _blocks.insert(i - 1, _blocks.removeAt(i))),
            onMoveDown: () => setState(() => _blocks.insert(i + 1, _blocks.removeAt(i))),
            onDelete: () => setState(() => _blocks.removeAt(i)),
          ),
          const SizedBox(height: 12),
        ],
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          child: Wrap(spacing: 8, runSpacing: 8, children: [
            _chip(c, '+ Question', false,
                () => setState(() => _blocks.add(FormBlock(kind: FormKind.yesNo)))),
            _chip(c, '+ Heading', false,
                () => setState(() => _blocks.add(FormBlock(kind: FormKind.section, required: false)))),
          ]),
        ),
        const SizedBox(height: 16),
        BrandButton(_saving ? 'Working…' : 'Save & send', icon: Icons.send, onTap: () {
          if (!_saving) _save(thenSend: true);
        }),
        const SizedBox(height: 9),
        BrandButton('Save as a draft', ghost: true, icon: Icons.save_outlined, onTap: () {
          if (!_saving) _save(thenSend: false);
        }),
        const SizedBox(height: 10),
        Center(
          child: Text(
              'A draft is invisible to families. Sending it freezes who it went '
              'to, so the “replied” count has an honest denominator.',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
        ),
      ],
    );
  }

  /// Headings do not take a number — "Question 3" counting a titled break is
  /// how a form ends up saying it has nine questions when it asks seven.
  int _questionNumber(int index) {
    var n = 0;
    for (var i = 0; i <= index; i++) {
      if (_blocks[i].kind.answerable) n++;
    }
    return n;
  }
}

/// One block of the sheet being written.
///
/// A widget of its own because it OWNS its three text controllers. Built
/// inline in the parent's `build`, a `TextEditingController(text: …)` is
/// rebuilt on every `setState` — so toggling "required" on question five
/// re-seats the cursor at the end of every other field on the screen, and a
/// long label typed slowly loses its place. The controllers have to outlive
/// the rebuild, which means they have to live in a State.
class _BlockCard extends StatefulWidget {
  const _BlockCard({
    super.key,
    required this.block,
    required this.questionNumber,
    required this.canMoveUp,
    required this.canMoveDown,
    required this.onChanged,
    required this.onMoveUp,
    required this.onMoveDown,
    required this.onDelete,
  });

  final FormBlock block;
  final int questionNumber;
  final bool canMoveUp, canMoveDown;

  /// Tell the parent something structural changed — a kind, a switch, the
  /// number of choices — so its validation and numbering keep up. Plain text
  /// edits do NOT call it: the model is already written, and rebuilding the
  /// whole list on every keystroke is what makes a form feel slow.
  final VoidCallback onChanged;
  final VoidCallback onMoveUp, onMoveDown, onDelete;

  @override
  State<_BlockCard> createState() => _BlockCardState();
}

class _BlockCardState extends State<_BlockCard> {
  late final TextEditingController _label;
  late final TextEditingController _help;
  final _options = <TextEditingController>[];

  FormBlock get b => widget.block;

  @override
  void initState() {
    super.initState();
    _label = TextEditingController(text: b.label);
    _help = TextEditingController(text: b.helpText);
    _syncOptions();
  }

  /// Keep one controller per choice. The model is the list of strings; these
  /// are its editors, and they are added and dropped alongside it.
  void _syncOptions() {
    while (_options.length < b.options.length) {
      final i = _options.length;
      _options.add(TextEditingController(text: b.options[i]));
    }
    while (_options.length > b.options.length) {
      _options.removeLast().dispose();
    }
  }

  @override
  void dispose() {
    _label.dispose();
    _help.dispose();
    for (final o in _options) {
      o.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final heading = !b.kind.answerable;
    _syncOptions();

    return SRCard(
      accent: heading ? c.tone[Tone.neutral] : null,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          KLabel(heading ? 'Heading' : 'Question ${widget.questionNumber}'),
          const Spacer(),
          if (widget.canMoveUp)
            _iconBtn(Icons.arrow_upward, c.muted, widget.onMoveUp),
          if (widget.canMoveDown)
            _iconBtn(Icons.arrow_downward, c.muted, widget.onMoveDown),
          _iconBtn(Icons.delete_outline, c.tone[Tone.destructive]!, widget.onDelete),
        ]),
        const SizedBox(height: 9),
        TextField(
          controller: _label,
          textCapitalization: TextCapitalization.sentences,
          onChanged: (v) => b.label = v,
          decoration: _field(
              c, heading ? 'Part 2 — travel' : 'May Aarav take part in the auditions?'),
        ),
        const SizedBox(height: 9),
        TextField(
          controller: _help,
          onChanged: (v) => b.helpText = v,
          decoration: _field(c, 'The grey line underneath — optional'),
        ),
        const SizedBox(height: 12),
        // A heading may only be a heading, and a question may be any kind
        // but. Switching between the two is deleting one and adding the
        // other, which is what the two buttons at the bottom of the page are.
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final k in FormKind.values)
            if ((k == FormKind.section) == heading)
              _chip(c, k.label, k == b.kind, () {
                setState(() {
                  b.kind = k;
                  if (!k.answerable) b.required = false;
                  if (k.hasOptions && b.options.length < 2) {
                    while (b.options.length < 2) {
                      b.options.add('');
                    }
                  }
                  _syncOptions();
                });
                widget.onChanged();
              }),
        ]),
        if (b.kind.hasOptions) ...[
          const SizedBox(height: 13),
          const KLabel('The choices'),
          const SizedBox(height: 8),
          for (var j = 0; j < b.options.length; j++) ...[
            Row(children: [
              Expanded(
                child: TextField(
                  controller: _options[j],
                  textCapitalization: TextCapitalization.sentences,
                  onChanged: (v) => b.options[j] = v,
                  decoration: _field(c, 'Choice ${j + 1}'),
                ),
              ),
              if (b.options.length > 2)
                GestureDetector(
                  onTap: () {
                    setState(() {
                      b.options.removeAt(j);
                      _options.removeAt(j).dispose();
                    });
                    widget.onChanged();
                  },
                  child: Padding(
                    padding: const EdgeInsets.only(left: 8),
                    child: Icon(Icons.close, size: 17, color: c.faint),
                  ),
                ),
            ]),
            const SizedBox(height: 8),
          ],
          _chip(c, '+ Add a choice', false, () {
            setState(() {
              b.options.add('');
              _syncOptions();
            });
            widget.onChanged();
          }),
        ],
        if (b.kind == FormKind.file) ..._fileSettings(c, b),
        if (b.kind.answerable) ...[
          const SizedBox(height: 6),
          Divider(color: c.hairline, height: 18),
          Row(children: [
            const Expanded(
              child: Text('An answer is required',
                  style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
            ),
            Switch(
              value: b.required,
              onChanged: (v) {
                setState(() => b.required = v);
                widget.onChanged();
              },
            ),
          ]),
        ],
      ]),
    );
  }

  /// A file question's two choices: how many files, and which kinds. No kind
  /// ticked is "Any file" — the default, the same as the web builder.
  List<Widget> _fileSettings(SRColors c, FormBlock b) {
    final chosen = formGroupsForAccept(b.accept);
    void pick(List<String> keys) {
      setState(() => b.accept = formAcceptForGroups(keys));
      widget.onChanged();
    }

    return [
      const SizedBox(height: 13),
      const KLabel('How many files'),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        for (final n in const [1, 2, 3, 5, 10])
          _chip(c, '$n', b.maxFiles == n, () {
            setState(() => b.maxFiles = n);
            widget.onChanged();
          }),
      ]),
      const SizedBox(height: 13),
      const KLabel('Allowed file types'),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        _chip(c, 'Any file', chosen.isEmpty, () => pick(const [])),
        for (final g in formFileTypeGroups)
          _chip(c, g.label, chosen.contains(g.key), () {
            pick(chosen.contains(g.key)
                ? [for (final k in chosen) if (k != g.key) k]
                : [...chosen, g.key]);
          }),
      ]),
      const SizedBox(height: 6),
      Text(
        chosen.isEmpty
            ? 'Parents can send any document, photo or file, up to 10 MB each.'
            : 'Parents can only choose ${formAcceptForGroups(chosen).join(' ')} files.',
        style: TextStyle(fontSize: 11.5, color: c.faint),
      ),
    ];
  }

  Widget _iconBtn(IconData icon, Color color, VoidCallback onTap) => GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
          child: Icon(icon, size: 17.5, color: color),
        ),
      );
}
