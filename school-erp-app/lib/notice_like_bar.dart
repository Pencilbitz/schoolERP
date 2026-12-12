import 'package:flutter/material.dart';

import 'portal_data.dart';
import 'theme.dart';

/// The like / views bar under a published notice, for screens that hold a
/// notice by its `communications` id rather than by a board index — the staff
/// notice board, the staff inbox. The family board keeps its own shared
/// notifier (`noticeEngagement` in parent_screens.dart).
///
/// Loads its own counts (`notice_engagement`, 0651) and likes through
/// `toggle_notice_like`, which refuses a notice this login may not read. Draws
/// nothing until the counts arrive, and nothing at all if they never do: the
/// counts decorate the notice, they are not the notice.
class NoticeLikeBar extends StatefulWidget {
  const NoticeLikeBar({
    super.key,
    required this.communicationId,
    this.initial,
    this.onChanged,
  });

  final String communicationId;

  /// Counts already in hand (a list that loaded them for every row), so the
  /// bar does not ask again. Null → it loads its own.
  final NoticeEngagement? initial;

  /// Told the settled counts after a like, so a list behind a sheet can update.
  final ValueChanged<NoticeEngagement>? onChanged;

  @override
  State<NoticeLikeBar> createState() => _NoticeLikeBarState();
}

class _NoticeLikeBarState extends State<NoticeLikeBar> {
  late NoticeEngagement? _e = widget.initial;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    if (_e != null) return;
    Portal.noticeEngagement([widget.communicationId]).then((m) {
      if (mounted) setState(() => _e = m[widget.communicationId]);
    });
  }

  Future<void> _toggle() async {
    final before = _e;
    if (before == null || _busy) return;
    setState(() {
      _busy = true;
      _e = before.copyWith(
        liked: !before.liked,
        likes: (before.likes + (before.liked ? -1 : 1)).clamp(0, 1 << 30),
      );
    });
    final settled = await Portal.toggleNoticeLike(widget.communicationId, before);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _e = settled ?? before;
    });
    if (settled == null) {
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not save your like. Try again.')));
    } else {
      widget.onChanged?.call(settled);
    }
  }

  @override
  Widget build(BuildContext context) {
    final e = _e;
    if (e == null) return const SizedBox.shrink();
    final c = context.sr;
    final heart = e.liked ? c.tone[Tone.destructive] : c.muted;

    return Row(children: [
      InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: _toggle,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(e.liked ? Icons.favorite : Icons.favorite_border, size: 20, color: heart),
            const SizedBox(width: 6),
            Text(
              e.likes == 0 ? 'Like' : '${e.likes} ${e.likes == 1 ? 'like' : 'likes'}',
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: heart),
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
    ]);
  }
}
