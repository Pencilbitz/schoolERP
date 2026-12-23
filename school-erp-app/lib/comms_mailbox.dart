/// Communication on a phone, as two doors rather than one.
///
/// ── What this replaces, and why twice ────────────────────────────────────
/// First it replaced `StaffCommsScreen` in `staff_screens2.dart`: one flat
/// list headed "Recent campaigns", newest first, which answered *what did we
/// send out* and nothing else. The question a person opening a mailbox is
/// actually asking — *what was I told* — had no answer anywhere in the app.
///
/// That became one screen with four folders and a notices-or-messages lens.
/// The lens was the wrong instrument. A notice and a message are not two
/// filters over one pile; they are two different acts with different
/// consequences, and a school that has to remember which chip is on to know
/// what it is looking at is being asked to hold the app's state in its head.
///
/// So they are two screens, each with its own tile on the launcher, matching
/// the family portal:
///
///   * **[StaffNoticesScreen]** — the board. What the school PUT UP. It costs
///     nothing, it is published rather than delivered, and it can be re-read.
///     Folders: On the board · Scheduled · Drafts.
///   * **[StaffMessagesScreen]** — the post. What the school SENT, and what
///     was sent to the person holding the phone. Folders: Inbox · Sent ·
///     Scheduled · Drafts.
///
/// The Inbox lives under Messages because that is what it is: post that
/// arrived. It is FIRST there, and it is where that screen opens — a mailbox
/// that opens on the outbox is not a mailbox.
///
/// ── What an inbox row says, and what it deliberately does not ────────────
/// Four facts: what it said, who sent it, when, and down which channel. No
/// address, no provider, no gateway reference, no dotted purpose key. Those
/// are the sender's audit trail, not the reader's mail, and an address on
/// screen is somebody's contact details.
library;

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_state.dart';
import 'comms_data.dart';
import 'notice_like_bar.dart';
import 'portal_data.dart' show NoticeEngagement, Portal, isSchoolToday;
import 'theme.dart';
import 'web_parity.dart';
import 'widgets.dart';

final _app = AppState.I;

/* -------------------------------------------------------------------------- */
/* The folders                                                                */
/* -------------------------------------------------------------------------- */

/// Which pile is open.
///
/// One enum for both screens, because `Campaign.folder` is one function and
/// the two screens must not disagree about what "scheduled" means. Which of
/// them each screen OFFERS differs: a notice has no inbox of its own, and the
/// board's "sent" is called what it is.
enum MailFolder { inbox, sent, alerts, scheduled, drafts, approvals }

/// The channel tabs on Inbox, Sent and Alerts, in the order a school reaches
/// for them. Null is "All".
///
/// SMS and WhatsApp have no tab since both were withdrawn on 2026-12-18.
/// What was sent by either before then is still listed, under "All".
const _channelTabs = <(String?, String, IconData, Tone)>[
  (null, 'All', Icons.all_inbox_outlined, Tone.brand),
  ('push', 'Notification', Icons.notifications_none, Tone.info),
  ('email', 'Email', Icons.mail_outline, Tone.neutral),
  ('notice', 'Notice', Icons.campaign_outlined, Tone.brand),
];

/// The two withdrawn channels. Kept only to name and draw history.
const _retiredChannels = {'sms', 'whatsapp'};

/// Whether a campaign has a recipient list worth opening: anything that has
/// gone out, gone wrong, or is going out now. A draft has nobody yet.
bool _hasRecipients(Campaign r) =>
    r.status == 'sent' ||
    r.status == 'failed' ||
    r.claimed ||
    r.delivered > 0 ||
    r.failed > 0 ||
    r.unreachable > 0;

/// An inbox row's channel, folded onto the tab keys: everything that is not
/// a named gateway or the board is an in-app notification.
///
/// An old SMS or WhatsApp row keeps its own key rather than folding into
/// 'push' — it was not a notification — so it matches no tab and is listed
/// only under "All".
String _chanKey(String channel) => switch (channel) {
  'sms' || 'email' || 'whatsapp' || 'notice' => channel,
  _ => 'push',
};

(IconData, Tone) _chanLook(String key) {
  for (final t in _channelTabs) {
    if (t.$1 == key) return (t.$3, t.$4);
  }
  // History: a campaign or a delivery from before the withdrawal still wears
  // the icon of what carried it.
  return switch (key) {
    'sms' => (Icons.sms_outlined, Tone.warning),
    'whatsapp' => (Icons.chat_outlined, Tone.success),
    _ => (Icons.notifications_none, Tone.info),
  };
}

typedef _FolderMeta = ({String label, IconData icon, Tone tone, String hint});

/// The folder strip, worded for the screen it is on. A notice is published,
/// not delivered, and a strip that said "Sent" over a notice board would be
/// describing the wrong act.
_FolderMeta _meta(MailFolder f, {required bool notices}) => switch (f) {
  MailFolder.inbox => (
    label: 'Inbox',
    icon: Icons.inbox_outlined,
    tone: Tone.info,
    // Short: this doubles as the page subtitle, and `PageHead` gives it
    // one line and ellipsises it.
    hint: 'What the school sent you',
  ),
  MailFolder.sent =>
    notices
        ? (
            label: 'On the board',
            icon: Icons.campaign_outlined,
            tone: Tone.success,
            hint: 'Up, and anybody it is for can read it',
          )
        : (
            label: 'Sent',
            icon: Icons.send_outlined,
            tone: Tone.success,
            hint: 'Gone out to the people it was for',
          ),
  MailFolder.scheduled => (
    label: 'Scheduled',
    icon: Icons.schedule_outlined,
    tone: Tone.brand,
    hint: 'Waiting on a date. Nothing has gone yet',
  ),
  MailFolder.drafts => (
    label: 'Drafts',
    icon: Icons.edit_note_outlined,
    tone: Tone.neutral,
    hint: 'Written, and nothing will send them',
  ),
  MailFolder.alerts => (
    label: 'Alerts',
    icon: Icons.notifications_active_outlined,
    tone: Tone.destructive,
    hint: 'Sent automatically — fees, attendance, results',
  ),
  MailFolder.approvals => (
    label: 'Waiting approval',
    icon: Icons.verified_user_outlined,
    tone: Tone.warning,
    hint: 'Held until an approver signs them off',
  ),
};

/* ══════════════════════ The two screens ══════════════════════════════════ */

/// The notice board the school keeps — what it has PUT UP.
class StaffNoticesScreen extends StatelessWidget {
  const StaffNoticesScreen({super.key, this.folder = MailFolder.sent});
  final MailFolder folder;

  @override
  Widget build(BuildContext context) => _Mailbox(notices: true, folder: folder);
}

/// The post — what the school SENT, and what was sent to this login.
///
/// With no [folder] it opens on the hub: one tile per folder, each with its
/// count, and each opening a page of its own. A [folder] opens that page
/// directly (a deep link, or a tile tapped on the hub).
class StaffMessagesScreen extends StatelessWidget {
  const StaffMessagesScreen({super.key, this.folder});
  final MailFolder? folder;

  @override
  Widget build(BuildContext context) =>
      _Mailbox(key: ValueKey(folder), notices: false, folder: folder);
}

/// Kept for the route table and any deep link that still names it. Messages is
/// the half that holds the Inbox, which is what "Communication" meant to
/// somebody who opened it to read something.
class StaffCommsScreen extends StatelessWidget {
  const StaffCommsScreen({super.key});
  @override
  Widget build(BuildContext context) => const StaffMessagesScreen();
}

/* ══════════════════════ The machinery both share ═════════════════════════ */

class _Mailbox extends StatefulWidget {
  const _Mailbox({super.key, required this.notices, required this.folder});

  /// Which door this is. It decides the folders offered, the rows shown, the
  /// wording throughout, and which kind the composer opens on.
  final bool notices;

  /// Null on the Messages door is the hub.
  final MailFolder? folder;

  @override
  State<_Mailbox> createState() => _MailboxState();
}

class _MailboxState extends State<_Mailbox> {
  /* ---- what is in hand -------------------------------------------------- */

  List<Campaign> _rows = const [];
  List<InboxItem> _post = const [];

  /// Likes and views on the board's published notices (0651), by notice id.
  /// Notice board only; empty on the Messages door.
  Map<String, NoticeEngagement> _engagement = const {};

  /// The notice feed's lens: this person's own posts (their send history), or
  /// the whole board.
  bool _mineOnly = true;
  ApprovalPolicy _policy = ApprovalPolicy.defaults;

  bool _loading = true;
  String? _error;

  /// The inbox read fails separately from the campaign read and must say so
  /// separately: one of them being refused is not a reason to blank the other.
  String? _postError;

  /* ---- what is open ----------------------------------------------------- */

  late MailFolder _folder =
      widget.folder ?? (widget.notices ? MailFolder.sent : MailFolder.inbox);

  /// The Messages door with no folder named: the list of folders, not a pile.
  bool get _hub => !widget.notices && widget.folder == null;

  /// A folder page of the Messages door: one pile, with its own options and
  /// no folder strip — the hub is one step back.
  bool get _page => !widget.notices && widget.folder != null;

  /// The channel tab, or null for All. Inbox, Sent and Alerts only.
  String? _channel;

  /// The page's own second filter: 'unread' (Inbox), 'ok' / 'trouble' (Sent),
  /// 'trouble' (Alerts), 'back' (Drafts). Null is everything.
  String? _lens;

  bool get _hasChannelTabs =>
      _page &&
      (_folder == MailFolder.inbox ||
          _folder == MailFolder.sent ||
          _folder == MailFolder.alerts);

  /// The chosen tag, or null for "every tag". Deliberately not the string
  /// 'all': a school is free to name a tag "All", and a sentinel living in the
  /// same namespace as the data is how that becomes a bug nobody can
  /// reproduce.
  String? _tag;

  /// Which campaign is being released, so one row spins rather than the page.
  String? _releasing;

  /// A notice board has no inbox of its own — post arrives as post, and it is
  /// read under Messages. Three folders here, four there.
  List<MailFolder> get _folders => widget.notices
      ? const [MailFolder.sent, MailFolder.scheduled, MailFolder.drafts]
      : const [
          MailFolder.inbox,
          MailFolder.alerts,
          MailFolder.sent,
          MailFolder.scheduled,
          MailFolder.drafts,
          MailFolder.approvals,
        ];

  @override
  void initState() {
    super.initState();
    // Nothing to read in the showroom, and nothing invented for it either.
    //
    // A mailbox is the one screen whose fixture would be a lie somebody could
    // act on — "the gateway refused your fee reminder" against a message
    // nobody sent — so the demo tour gets the real frame with empty folders
    // and a sentence saying why. See `no_fixture_leak_test.dart`.
    if (_app.isShowroom) {
      _loading = false;
    } else {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    // Together: the reads are independent, and a phone on a school's wifi
    // should not wait out one round trip before starting the next. The inbox
    // is asked for only where there is a folder to show it in.
    final (campaigns, post, policy) = await (
      Comms.campaigns(),
      widget.notices
          ? Future.value((error: null, rows: const <InboxItem>[]))
          : Comms.inbox(),
      Comms.approvalPolicy(),
    ).wait;
    if (!mounted) return;
    setState(() {
      _rows = campaigns.rows;
      _error = campaigns.error;
      _post = post.rows;
      _postError = post.error;
      _policy = policy;
      _loading = false;
    });
    if (widget.notices) {
      final ids = [
        for (final r in _rows)
          if (r.isNotice && r.status == 'sent') r.id,
      ];
      final e = await Portal.noticeEngagement(ids);
      if (mounted) setState(() => _engagement = e);
    }
  }

  void _say(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _compose() async {
    // The door decides what is being written. Somebody who tapped Notices is
    // writing a notice, and asking them again on the next screen would be the
    // app forgetting which tile they came through.
    final sent = await Navigator.of(
      context,
    ).pushNamed(widget.notices ? '/staff/notices/new' : '/staff/comms/new');
    if (!mounted) return;
    if (sent == true) {
      // The folder follows the act: somebody who has just written something is
      // looking for where it went, and leaving them on the Inbox makes a
      // successful save read as a failed one.
      if (_hub) {
        await _load();
        if (mounted) await _openFolder(MailFolder.sent);
        return;
      }
      if (!_page) setState(() => _folder = MailFolder.sent);
      await _load();
    }
  }

  /// A hub tile tapped: the folder opens as a page of its own, and the counts
  /// on the hub are read again when it closes — something may have been sent,
  /// read or deleted in there.
  Future<void> _openFolder(MailFolder f) async {
    await Navigator.of(context).push(
      MaterialPageRoute(
        settings: const RouteSettings(name: '/staff/comms'),
        builder: (_) => StaffMessagesScreen(folder: f),
      ),
    );
    if (mounted) await _load();
  }

  /// Every unread thing in the Inbox, marked read in one go.
  Future<void> _markAllRead() async {
    final unread = [
      for (final p in _post)
        if (p.unread) p,
    ];
    if (unread.isEmpty) return;
    setState(() => _post = [for (final p in _post) p.unread ? _asRead(p) : p]);
    await Future.wait([for (final p in unread) Comms.markRead(p)]);
    _say('${unread.length} marked as read.');
  }

  Future<void> _release(Campaign campaign) async {
    setState(() => _releasing = campaign.id);
    final result = await Comms.release(campaign.id);
    if (!mounted) return;
    setState(() => _releasing = null);
    if (result.error != null) {
      _say(result.error!);
      return;
    }
    // Three outcomes, because this school may read a message before it goes, and
    // because a notice is published rather than delivered — a board is a page,
    // and telling somebody to wait a minute for it would be untrue.
    _say(switch (result.outcome) {
      SaveOutcome.pendingApproval =>
        'Sent for approval. It goes out once somebody signs it off.',
      SaveOutcome.published =>
        'On the board. Anybody it is for can read it now.',
      _ => 'On its way — it goes out within the minute.',
    });
    await _load();
  }

  /// Throw one away.
  ///
  /// Confirmed first, and named in the confirmation: this is the one action on
  /// the screen that cannot be undone, and "Delete?" over a list of eleven
  /// similar titles is not enough to decide on.
  Future<void> _remove(Campaign campaign) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Delete this?'),
        content: Text(
          '“${campaign.title}” goes for good, with its delivery record. '
          '${campaign.status == 'sent' ? 'Anything already sent is not recalled — it has arrived.' : 'Nothing has been sent, so nothing is recalled.'}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Keep it'),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (sure != true || !mounted) return;

    final error = await Comms.remove(campaign.id, isAdmin: _isAdmin);
    if (!mounted) return;
    if (error != null) {
      _say(error);
      return;
    }
    _say('Deleted.');
    await _load();
  }

  /// Whether this login may delete a colleague's message as well as its own.
  ///
  /// Administrators only, the same rule the web applies — `created_by` is
  /// `on delete set null`, so a message written by somebody who has left has
  /// no author to delete it and without the override those rows are permanent.
  bool get _isAdmin => _app.roleKey == 'admin' || _app.roleKey == 'super_admin';

  /// May this reader see everyone's notices on the board? The web's rule
  /// (`communication/page.tsx`): an administrator, or the communication
  /// approve grant.
  bool get _seesEveryone => _isAdmin || _app.can('communication', 'approve');

  /// Whether this particular one may be deleted from here.
  bool _mayDelete(Campaign campaign) =>
      _app.can('communication', 'edit') &&
      (_isAdmin ||
          (campaign.createdBy == _app.session?.user.id &&
              // A notice that is up comes down on its own day only (0653).
              (!(campaign.isNotice && campaign.status == 'sent') ||
                  isSchoolToday(campaign.sentAt))));

  /// Whether this login may change the words of a notice that is up: its
  /// author, on the day it went up (0653's `edit_my_notice`).
  bool _mayEditPost(Campaign campaign) =>
      _app.can('communication', 'edit') &&
      campaign.isNotice &&
      campaign.status == 'sent' &&
      campaign.createdBy == _app.session?.user.id &&
      isSchoolToday(campaign.sentAt);

  Future<void> _editPost(Campaign campaign) async {
    final title = TextEditingController(text: campaign.title);
    final body = TextEditingController(text: campaign.body);
    final save = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Edit notice'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: title,
                maxLength: 200,
                decoration: const InputDecoration(labelText: 'Title'),
              ),
              TextField(
                controller: body,
                minLines: 4,
                maxLines: 10,
                decoration: const InputDecoration(labelText: 'Notice'),
              ),
              const SizedBox(height: 8),
              const Text(
                'Families see the change the next time they open it. No new '
                'notification is sent.',
                style: TextStyle(fontSize: 12),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    final newTitle = title.text, newBody = body.text;
    title.dispose();
    body.dispose();
    if (save != true || !mounted) return;
    final error = await Comms.editNotice(campaign.id, newTitle, newBody);
    if (!mounted) return;
    if (error != null) {
      _say(error);
      return;
    }
    _say('Notice updated.');
    await _load();
  }

  Future<void> _hold(Campaign campaign) async {
    final error = await Comms.unschedule(campaign.id);
    if (!mounted) return;
    if (error != null) {
      _say(error);
      return;
    }
    _say('Held back. It is a draft again and nothing will send it.');
    await _load();
  }

  Future<void> _open(InboxItem item) async {
    // Marked before the sheet, not after it closes: a reader who swipes the
    // sheet away has still read it, and a receipt that depended on how they
    // dismissed it would under-report every time.
    if (item.unread) {
      await Comms.markRead(item);
      if (!mounted) return;
      setState(
        () => _post = [
          for (final p in _post)
            if (p.id == item.id) _asRead(p) else p,
        ],
      );
    }
    if (!mounted) return;
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _PostSheet(item: item, files: _filesOn(item)),
    );
  }

  /// What came with a piece of post, where it came from a campaign.
  ///
  /// Looked up in the campaigns already in hand rather than fetched or
  /// returned by `my_staff_inbox`: this screen has loaded the school's
  /// campaigns for the folders beside the Inbox, the id is on the row, and a
  /// column on the definer would be a third migration for a fact already on
  /// the phone.
  ///
  /// Empty when it was an automatic alert (nobody attached anything) or when
  /// the campaign is older than the hundred the list reads — in which case the
  /// sheet simply shows no files, which is what a reader would conclude from
  /// a row that offered none anyway.
  List<CommsAttachment> _filesOn(InboxItem item) {
    final id = item.campaignId;
    if (id == null) return const [];
    for (final r in _rows) {
      if (r.id == id) return r.files;
    }
    return const [];
  }

  static InboxItem _asRead(InboxItem p) => InboxItem(
    id: p.id,
    source: p.source,
    channel: p.channel,
    status: 'read',
    purpose: p.purpose,
    createdAt: p.createdAt,
    title: p.title,
    preview: p.preview,
    body: p.body,
    tag: p.tag,
    link: p.link,
    recipient: p.recipient,
    error: p.error,
    readAt: DateTime.now(),
    campaignId: p.campaignId,
    sender: p.sender,
  );

  /* ---- what each folder holds ------------------------------------------ */

  /// The campaigns this DOOR owns, before any folder or tag narrowing. The
  /// split is the screen now, so it is applied once, here.
  ///
  /// The Messages door holds everything the school wrote, notices included,
  /// so its Notice tab has something to show; the board keeps its own.
  List<Campaign> get _mine => [
    for (final r in _rows)
      if (widget.notices ? r.isNotice : true) r,
  ];

  /// One folder's campaigns. Reads `Campaign.folder` so the counts on the tabs
  /// and the rows underneath them cannot disagree — the specific way a
  /// two-place filter goes wrong is a tab that says 3 and shows 2.
  ///
  /// On the Messages door "waiting approval" is a folder of its own, so it is
  /// taken out of Drafts rather than shown in both.
  List<Campaign> _inFolder(MailFolder f) {
    final rows = [
      for (final r in _mine)
        if (f == MailFolder.approvals
            ? r.approvalStatus == 'pending'
            : r.folder == f.name &&
                  !(f == MailFolder.drafts &&
                      !widget.notices &&
                      r.approvalStatus == 'pending'))
          r,
    ];
    // Soonest first: the one about to go is the one to check. (Only here —
    // Dart's sort is not stable, and every other pile keeps the read's order.)
    if (f == MailFolder.scheduled) {
      rows.sort(
        (a, b) => (a.scheduledFor ?? a.createdAt).compareTo(
          b.scheduledFor ?? b.createdAt,
        ),
      );
    }
    return rows;
  }

  /// What arrived for this login that the system raised on its own — a fee
  /// reminder, an absence alert — rather than something a colleague wrote.
  List<InboxItem> get _alerts => [
    for (final p in _post)
      if (!p.isCampaign && p.source != 'notice') p,
  ];

  /// The post in the open folder, before any tab or lens.
  List<InboxItem> get _postHere =>
      _folder == MailFolder.alerts ? _alerts : _post;

  bool get _isPostFolder =>
      _folder == MailFolder.inbox || _folder == MailFolder.alerts;

  bool _tagOk(String? tag) => _tag == null || tag?.trim() == _tag;

  bool _chanOkPost(InboxItem p) =>
      _channel == null || _chanKey(p.channel) == _channel;

  bool _chanOkCampaign(Campaign r) =>
      _channel == null || r.channels.contains(_channel);

  /// A sent campaign that did not fully land.
  static bool _hadTrouble(Campaign r) =>
      r.status == 'failed' ||
      r.failed > 0 ||
      r.unreachable > 0 ||
      r.error != null;

  bool _lensOkCampaign(Campaign r) => switch (_lens) {
    'ok' => !_hadTrouble(r),
    'trouble' => _hadTrouble(r),
    'back' => r.approvalStatus == 'rejected',
    _ => true,
  };

  bool _lensOkPost(InboxItem p) => switch (_lens) {
    'unread' => p.unread,
    'trouble' => p.troubled,
    _ => true,
  };

  List<Campaign> get _shownCampaigns => [
    for (final r in _inFolder(_folder))
      if (_tagOk(r.tag) && _chanOkCampaign(r) && _lensOkCampaign(r)) r,
  ];

  List<InboxItem> get _shownPost => [
    for (final p in _postHere)
      if (_tagOk(p.tag) && _chanOkPost(p) && _lensOkPost(p)) p,
  ];

  /// How many in the open folder go by one channel tab, before the lens.
  int _channelCount(String? ch) => _isPostFolder
      ? _postHere.where((p) => ch == null || _chanKey(p.channel) == ch).length
      : _inFolder(
          _folder,
        ).where((r) => ch == null || r.channels.contains(ch)).length;

  /// Every tag actually in use in the open folder, so the strip is never
  /// longer than the pile it narrows. A tag the school stopped using last term
  /// is not a filter anybody wants to scroll past.
  List<String> get _tags {
    final seen = <String>{};
    final source = _isPostFolder
        ? [for (final p in _postHere) p.tag]
        : [for (final r in _inFolder(_folder)) r.tag];
    for (final t in source) {
      final v = t?.trim();
      if (v != null && v.isNotEmpty) seen.add(v);
    }
    return seen.toList()..sort();
  }

  int _count(MailFolder f) => switch (f) {
    MailFolder.inbox => _post.length,
    MailFolder.alerts => _alerts.length,
    _ => _inFolder(f).length,
  };

  int get _unread => _post.where((p) => p.unread).length;

  /* ---- build ------------------------------------------------------------ */

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final canWrite = _app.can('communication', 'edit');
    final meta = _meta(_folder, notices: widget.notices);
    final tags = _tags;

    if (_hub) return _buildHub(c, canWrite);
    if (_page) return _buildPage(c, canWrite, meta, tags);

    return SRScaffold(
      header: PageHead(
        title: widget.notices ? 'Notice board' : 'Messages',
        sub: _loading
            ? 'Opening…'
            : (!widget.notices && _unread > 0)
            ? '$_unread unread in your inbox'
            : meta.hint,
        glyph: widget.notices ? 'communication' : 'messages',
      ),
      dock: staffDock,
      children: [
        if (canWrite) ...[
          BrandButton(
            widget.notices ? 'Put up a notice' : 'Write a message',
            icon: widget.notices
                ? Icons.campaign_outlined
                : Icons.edit_outlined,
            onTap: _compose,
          ),
          const SizedBox(height: 14),
        ],

        // ── the other door, named ──
        //
        // One line, because the two halves are separate screens now and
        // nothing else on this one would tell somebody the other exists.
        // The web has no such link; the Communication hub names both. See
        // `web_parity.dart`.
        if (appOnlyExtras) ...[_crossLink(c), const SizedBox(height: 12)],

        _folderStrip(c),

        if (tags.isNotEmpty) ...[
          const SizedBox(height: 11),
          _tagStrip(c, tags),
        ],
        const SizedBox(height: 14),

        if (_loading)
          const Center(
            child: Padding(
              padding: EdgeInsets.all(30),
              child: CircularProgressIndicator(),
            ),
          )
        else if (_folder == MailFolder.inbox)
          ..._inboxPane(c)
        else
          ..._outboxPane(c, canWrite),

        const SizedBox(height: 14),
        // The real policy, read from `communication_approval_settings`, and
        // the door to the queue.
        //
        // Shown on every folder of Messages, including the Inbox — it used to
        // be hidden there on the reasoning that a person reading their own
        // post is not sending anything. True, and it hid the count from
        // exactly the person who needs it: an approver opening the app goes to
        // their Inbox, and "3 waiting to be signed off" is the thing they came
        // for. A notice names no gateway and never needs approval, so that
        // half keeps nothing.
        if (appOnlyExtras && _policy.isEnabled && !widget.notices)
          _approvalCard(c),
      ],
    );
  }

  /* ---- the hub: every folder, as a list ------------------------------- */

  Widget _buildHub(SRColors c, bool canWrite) {
    final waiting = _count(MailFolder.approvals);
    return SRScaffold(
      header: PageHead(
        title: 'Messages',
        sub: _loading
            ? 'Opening…'
            : _unread > 0
            ? '$_unread unread in your inbox'
            : 'Everything sent to you, and by the school',
        glyph: 'messages',
      ),
      dock: staffDock,
      children: [
        if (canWrite) ...[
          BrandButton(
            'Write a message',
            icon: Icons.edit_outlined,
            onTap: _compose,
          ),
          const SizedBox(height: 14),
        ],

        // ── the three numbers somebody opens Messages to learn ──
        // Not on the web, whose mailbox has no such figures. See
        // `web_parity.dart`.
        if (appOnlyExtras) ...[
          _hubHero(c, waiting),
          const SizedBox(height: 18),
        ],

        _sectionLabel(c, 'Received'),
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: Column(
            children: [
              _hubTile(c, MailFolder.inbox),
              Container(height: 1, color: c.hairline),
              _hubTile(c, MailFolder.alerts),
            ],
          ),
        ),
        const SizedBox(height: 16),

        _sectionLabel(c, 'Sent by the school'),
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
          child: Column(
            children: [
              for (final (i, f) in const [
                MailFolder.sent,
                MailFolder.scheduled,
                MailFolder.drafts,
                MailFolder.approvals,
              ].indexed) ...[
                if (i > 0) Container(height: 1, color: c.hairline),
                _hubTile(c, f),
              ],
            ],
          ),
        ),
        if (appOnlyExtras) ...[
          const SizedBox(height: 16),
          _crossLink(c),
        ],
        if (_error != null && !_app.isShowroom) ...[
          const SizedBox(height: 12),
          Text(
            'Some folders could not be read: $_error',
            style: TextStyle(fontSize: 11.5, color: c.tone[Tone.destructive]),
          ),
        ],
      ],
    );
  }

  Widget _sectionLabel(SRColors c, String text) => Padding(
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

  Widget _hubHero(SRColors c, int waiting) {
    Widget figure(String label, int n, Tone tone, MailFolder f) => Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => _openFolder(f),
        child: Column(
          children: [
            Text(
              _loading ? '–' : '$n',
              style: TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.w800,
                color: n == 0 ? c.faint : c.tone[tone],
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
    Widget rule() => Container(width: 1, height: 34, color: c.hairline);

    return Container(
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
          figure('UNREAD', _unread, Tone.info, MailFolder.inbox),
          rule(),
          figure(
            'SCHEDULED',
            _count(MailFolder.scheduled),
            Tone.brand,
            MailFolder.scheduled,
          ),
          rule(),
          figure('TO APPROVE', waiting, Tone.warning, MailFolder.approvals),
        ],
      ),
    );
  }

  /// One folder on the hub: what it is, how much is in it, and — for the two
  /// big piles — which channels it came by.
  Widget _hubTile(SRColors c, MailFolder f) {
    final m = _meta(f, notices: false);
    final n = _count(f);
    final unread = f == MailFolder.inbox
        ? _unread
        : f == MailFolder.alerts
        ? _alerts.where((p) => p.unread).length
        : 0;

    // Channel mix, biggest first, for Inbox and Sent — the channels that have
    // a tab, so a badge never names one the folder cannot be narrowed to.
    final mix = <String, int>{};
    if (f == MailFolder.inbox) {
      for (final p in _post) {
        final key = _chanKey(p.channel);
        if (_retiredChannels.contains(key)) continue;
        mix.update(key, (v) => v + 1, ifAbsent: () => 1);
      }
    } else if (f == MailFolder.sent) {
      for (final r in _inFolder(f)) {
        for (final ch in r.channels.toSet()) {
          if (_retiredChannels.contains(ch)) continue;
          mix.update(ch, (v) => v + 1, ifAbsent: () => 1);
        }
      }
    }
    final top = mix.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => _openFolder(f),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Row(
          children: [
            NavChip(icon: m.icon, tone: m.tone, size: 42, radius: 13),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    m.label,
                    style: const TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    m.hint,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11.5, color: c.muted),
                  ),
                  // App-only: the web's folders carry no channel mix.
                  if (appOnlyExtras && top.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 5,
                      runSpacing: 5,
                      children: [
                        for (final e in top.take(4))
                          _miniChannel(c, e.key, e.value),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(width: 8),
            if (_loading)
              const SizedBox.shrink()
            else if (unread > 0)
              Pill('$unread new', tone: Tone.info, dot: true)
            else if (n > 0)
              Text(
                '$n',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: c.muted,
                ),
              ),
            const SizedBox(width: 4),
            Icon(Icons.chevron_right, size: 20, color: c.faint),
          ],
        ),
      ),
    );
  }

  Widget _miniChannel(SRColors c, String key, int n) {
    final (icon, tone) = _chanLook(key);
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

  /* ---- one folder, as a page of its own ------------------------------- */

  Widget _buildPage(
    SRColors c,
    bool canWrite,
    _FolderMeta meta,
    List<String> tags,
  ) {
    final inboxUnread = _folder == MailFolder.inbox ? _unread : 0;
    return SRScaffold(
      header: PageHead(
        title: meta.label,
        sub: _loading
            ? 'Opening…'
            : inboxUnread > 0
            ? '$inboxUnread unread'
            : meta.hint,
        icon: meta.icon,
        tone: meta.tone,
        trailing:
            canWrite &&
                (_folder == MailFolder.sent ||
                    _folder == MailFolder.scheduled ||
                    _folder == MailFolder.drafts)
            ? IconButton.filledTonal(
                tooltip: 'Write a message',
                icon: const Icon(Icons.edit_outlined, size: 19),
                onPressed: _compose,
              )
            : null,
      ),
      dock: staffDock,
      children: [
        // App-only: the web's folders have no figure row.
        if (appOnlyExtras && !_loading) ...[
          _pageFigures(c),
          const SizedBox(height: 14),
        ],
        if (_hasChannelTabs) ...[_channelStrip(c), const SizedBox(height: 10)],
        ..._pageOptions(c),
        if (tags.isNotEmpty) ...[
          const SizedBox(height: 10),
          _tagStrip(c, tags),
        ],
        const SizedBox(height: 14),
        if (_loading)
          const Center(
            child: Padding(
              padding: EdgeInsets.all(30),
              child: CircularProgressIndicator(),
            ),
          )
        else if (_isPostFolder)
          ..._inboxPane(c)
        else
          ..._outboxPane(c, canWrite),
        if (_folder == MailFolder.approvals) ...[
          const SizedBox(height: 14),
          _approvalCard(c),
        ],
      ],
    );
  }

  /// Three figures at the head of a folder page, chosen for that folder.
  Widget _pageFigures(SRColors c) {
    final List<(String, int, Tone)> figs;
    switch (_folder) {
      case MailFolder.inbox:
      case MailFolder.alerts:
        final p = _postHere;
        figs = [
          ('TOTAL', p.length, Tone.brand),
          ('UNREAD', p.where((x) => x.unread).length, Tone.info),
          ('FROM STAFF', p.where((x) => x.isCampaign).length, Tone.success),
        ];
      case MailFolder.sent:
        final r = _inFolder(_folder);
        figs = [
          ('MESSAGES', r.length, Tone.brand),
          ('DELIVERED', r.fold(0, (s, x) => s + x.delivered), Tone.success),
          (
            'FAILED',
            r.fold(0, (s, x) => s + x.failed + x.unreachable),
            Tone.destructive,
          ),
        ];
      case MailFolder.scheduled:
        final r = _inFolder(_folder);
        final now = DateTime.now();
        figs = [
          ('WAITING', r.length, Tone.brand),
          (
            'TODAY',
            r.where((x) {
              final d = x.scheduledFor;
              return d != null &&
                  d.year == now.year &&
                  d.month == now.month &&
                  d.day == now.day;
            }).length,
            Tone.info,
          ),
          (
            'WITH FILES',
            r.where((x) => x.attachments > 0).length,
            Tone.neutral,
          ),
        ];
      case MailFolder.drafts:
        final r = _inFolder(_folder);
        figs = [
          ('DRAFTS', r.length, Tone.neutral),
          (
            'SENT BACK',
            r.where((x) => x.approvalStatus == 'rejected').length,
            Tone.destructive,
          ),
          ('DATED', r.where((x) => x.scheduledFor != null).length, Tone.info),
        ];
      case MailFolder.approvals:
        final r = _inFolder(_folder);
        final me = _app.session?.user.id;
        figs = [
          ('WAITING', r.length, Tone.warning),
          ('MINE', r.where((x) => x.createdBy == me).length, Tone.brand),
          // How many keep a send time for when they are signed off — the
          // composer holds the minute on a campaign waiting for approval.
          ('DATED', r.where((x) => x.scheduledFor != null).length, Tone.info),
        ];
    }
    return SRCard(
      padding: const EdgeInsets.symmetric(vertical: 13, horizontal: 6),
      child: Row(
        children: [
          for (final (i, f) in figs.indexed) ...[
            if (i > 0) Container(width: 1, height: 30, color: c.hairline),
            Expanded(
              child: Column(
                children: [
                  Text(
                    '${f.$2}',
                    style: TextStyle(
                      fontSize: 19,
                      fontWeight: FontWeight.w800,
                      color: f.$2 == 0 ? c.faint : c.tone[f.$3],
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    f.$1,
                    style: TextStyle(
                      fontSize: 9.5,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 0.6,
                      color: c.faint,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  /// All · Notification · Email · Notice, each with its count.
  Widget _channelStrip(SRColors c) => SizedBox(
    height: 38,
    child: ListView.separated(
      scrollDirection: Axis.horizontal,
      itemCount: _channelTabs.length,
      separatorBuilder: (_, _) => const SizedBox(width: 7),
      itemBuilder: (_, i) {
        final (key, label, icon, tone) = _channelTabs[i];
        final on = _channel == key;
        final n = _channelCount(key);
        return GestureDetector(
          onTap: () => setState(() {
            _channel = key;
            _tag = null;
          }),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            decoration: BoxDecoration(
              color: on ? c.tone[tone] : c.card,
              borderRadius: BorderRadius.circular(99),
              border: Border.all(color: on ? Colors.transparent : c.hairline),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(icon, size: 15, color: on ? Colors.white : c.tone[tone]),
                const SizedBox(width: 6),
                Text(
                  label,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: on ? Colors.white : c.ink,
                  ),
                ),
                // App-only: the web's channel select shows no counts.
                if (appOnlyExtras) ...[
                const SizedBox(width: 6),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 1,
                  ),
                  decoration: BoxDecoration(
                    color: on
                        ? Colors.white.withValues(alpha: 0.25)
                        : c.toneBg[tone],
                    borderRadius: BorderRadius.circular(99),
                  ),
                  child: Text(
                    '$n',
                    style: TextStyle(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700,
                      color: on ? Colors.white : c.tone[tone],
                    ),
                  ),
                ),
                ],
              ],
            ),
          ),
        );
      },
    ),
  );

  /// The options that belong to this folder and no other.
  List<Widget> _pageOptions(SRColors c) {
    Widget lens(String label, String? value, {IconData? icon}) => _chip(
      c,
      label,
      _lens == value,
      () => setState(() => _lens = value),
      icon: icon,
    );

    final row = switch (_folder) {
      MailFolder.inbox => [
        lens('Everything', null),
        lens('Unread only', 'unread', icon: Icons.mark_email_unread_outlined),
      ],
      MailFolder.alerts => [
        lens('All alerts', null),
        lens('Unread', 'unread', icon: Icons.mark_email_unread_outlined),
      ],
      MailFolder.sent => [
        lens('All', null),
        lens('Delivered', 'ok', icon: Icons.done_all),
        lens('Had problems', 'trouble', icon: Icons.error_outline),
      ],
      MailFolder.drafts => [
        lens('All drafts', null),
        lens('Sent back', 'back', icon: Icons.undo),
      ],
      _ => const <Widget>[],
    };
    // The lens chips are app-only: the web's mailbox filters by search,
    // channel, author, module, tag and date (`mailbox.tsx`). Its "Mark all
    // read" is kept. `_lens` is only ever set by these chips, so it stays
    // null with them hidden. See `web_parity.dart`.
    if (!appOnlyExtras) {
      if (_folder != MailFolder.inbox || _unread == 0) return const [];
      return [
        Align(
          alignment: Alignment.centerRight,
          child: TextButton.icon(
            onPressed: _markAllRead,
            icon: const Icon(Icons.done_all, size: 16),
            label: const Text('Mark all read'),
          ),
        ),
      ];
    }
    if (row.isEmpty) return const [];

    return [
      Row(
        children: [
          Expanded(child: Wrap(spacing: 7, runSpacing: 7, children: row)),
          if (_folder == MailFolder.inbox && _unread > 0)
            TextButton.icon(
              onPressed: _markAllRead,
              icon: const Icon(Icons.done_all, size: 16),
              label: const Text('Mark all read'),
            ),
        ],
      ),
    ];
  }

  // ── the other half ──

  Widget _crossLink(SRColors c) => SRCard(
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
    onTap: () => Navigator.of(
      context,
    ).pushReplacementNamed(widget.notices ? '/staff/comms' : '/staff/notices'),
    child: Row(
      children: [
        NavChip(
          icon: widget.notices ? Icons.send_outlined : Icons.campaign_outlined,
          tone: widget.notices ? Tone.info : Tone.brand,
          size: 34,
          radius: 11,
        ),
        const SizedBox(width: 11),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                widget.notices ? 'Messages' : 'Notice board',
                style: const TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
              Text(
                widget.notices
                    ? 'What the school sent out, and what was sent to you'
                    : 'What the school has put up for people to read',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, color: c.muted),
              ),
            ],
          ),
        ),
        Icon(Icons.chevron_right, size: 18, color: c.faint),
      ],
    ),
  );

  // ── the folder strip ──

  Widget _folderStrip(SRColors c) => SizedBox(
    height: 70,
    child: ListView.separated(
      scrollDirection: Axis.horizontal,
      padding: EdgeInsets.zero,
      itemCount: _folders.length,
      separatorBuilder: (_, _) => const SizedBox(width: 8),
      itemBuilder: (_, i) {
        final f = _folders[i];
        final m = _meta(f, notices: widget.notices);
        final on = _folder == f;
        // The badge is the unread count in the Inbox and the pile's size
        // everywhere else, because those are the two different things a
        // person wants to know: how much is waiting for them, and how much
        // is in each of their own piles.
        final badge = f == MailFolder.inbox ? _unread : _count(f);
        return GestureDetector(
          onTap: () => setState(() {
            _folder = f;
            // The tag strip is rebuilt from the new folder, so a tag that
            // does not occur in it would silently hide every row. Cleared
            // with the folder rather than left to look like an empty pile.
            _tag = null;
          }),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
            decoration: BoxDecoration(
              color: on ? c.toneBg[m.tone] : c.card,
              borderRadius: BorderRadius.circular(15),
              border: Border.all(
                color: on ? c.tone[m.tone]! : c.hairline,
                width: on ? 1.5 : 1,
              ),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(
                      m.icon,
                      size: 15,
                      color: on ? c.tone[m.tone] : c.muted,
                    ),
                    const SizedBox(width: 6),
                    Text(
                      m.label,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: on ? c.tone[m.tone] : c.ink,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  badge == 0
                      ? (f == MailFolder.inbox ? 'All read' : 'Empty')
                      : f == MailFolder.inbox
                      ? '$badge unread'
                      : '$badge ${badge == 1 ? 'item' : 'items'}',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: on ? c.tone[m.tone] : c.faint,
                  ),
                ),
              ],
            ),
          ),
        );
      },
    ),
  );

  // ── the tags ──

  Widget _tagStrip(SRColors c, List<String> tags) => Wrap(
    spacing: 7,
    runSpacing: 7,
    children: [
      _chip(
        c,
        'All tags',
        _tag == null,
        () => setState(() => _tag = null),
        icon: Icons.sell_outlined,
      ),
      for (final t in tags)
        _chip(
          c,
          t,
          _tag == t,
          () => setState(() => _tag = _tag == t ? null : t),
        ),
    ],
  );

  Widget _chip(
    SRColors c,
    String label,
    bool on,
    VoidCallback onTap, {
    IconData? icon,
  }) => GestureDetector(
    onTap: onTap,
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: on ? c.toneBg[Tone.brand] : c.card,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(
          color: on ? c.brandSolid : c.hairline,
          width: on ? 1.5 : 1,
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 13, color: on ? c.brandInk : c.muted),
            const SizedBox(width: 5),
          ],
          Text(
            label,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: on ? c.brandInk : c.muted,
            ),
          ),
        ],
      ),
    ),
  );

  /* ---- the Inbox ------------------------------------------------------- */

  List<Widget> _inboxPane(SRColors c) {
    final shown = _shownPost;

    // A read that was refused is an error worth a card. No session at all is
    // not: it is the showroom, where there is no school to ask.
    if (_postError != null && !_app.isShowroom) {
      return [
        SRCard(
          accent: c.tone[Tone.destructive],
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Your post could not be read',
                style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 6),
              Text(
                _postError!,
                style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
              ),
              const SizedBox(height: 12),
              BrandButton(
                'Try again',
                ghost: true,
                icon: Icons.refresh,
                onTap: _load,
              ),
            ],
          ),
        ),
      ];
    }

    if (shown.isEmpty) {
      return [
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
          child: Column(
            children: [
              Icon(Icons.mark_email_read_outlined, size: 30, color: c.faint),
              const SizedBox(height: 10),
              Text(
                _postHere.isEmpty
                    ? (_folder == MailFolder.alerts
                          ? 'No automatic alerts yet'
                          : 'Nothing has been sent to you yet')
                    : 'Nothing here matches those filters',
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 5),
              Text(
                _postHere.isNotEmpty
                    ? 'Pick “All” on the channel tabs, or clear the filter above.'
                    : _app.isShowroom
                    ? 'Every text, email and in-app alert the school sends '
                          'YOU lands here. Sign in to a real school to read '
                          'yours — the demo tour has no post to show.'
                    : 'Every text, email and in-app alert the school sends '
                          'YOU lands here once it reaches you — including '
                          'the ones it sends automatically.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
              ),
            ],
          ),
        ),
      ];
    }

    // Grouped by day, the way a pile of post is actually sorted by hand.
    final groups = <String>[];
    for (final p in shown) {
      final g = _dayGroup(p.createdAt);
      if (!groups.contains(g)) groups.add(g);
    }

    return [
      for (final g in groups) ...[
        Padding(
          padding: const EdgeInsets.only(left: 4, bottom: 7),
          child: Text(
            g.toUpperCase(),
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.9,
              color: c.faint,
            ),
          ),
        ),
        SRCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final (i, p) in [
                for (final p in shown)
                  if (_dayGroup(p.createdAt) == g) p,
              ].indexed) ...[
                if (i > 0) Container(height: 1, color: c.hairline),
                _postRow(c, p),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
      ],
    ];
  }

  /// One piece of post, as four facts.
  ///
  /// What it said, who sent it, when, and down which channel. Nothing else —
  /// no address, no provider, no gateway reference. Those belong to the person
  /// who SENT it, and this screen belongs to the person who received it.
  Widget _postRow(SRColors c, InboxItem p) {
    final (icon, tone) = switch (p.channel) {
      'sms' => (Icons.sms_outlined, Tone.warning),
      'email' => (Icons.mail_outline, Tone.neutral),
      'whatsapp' => (Icons.chat_outlined, Tone.success),
      'notice' => (Icons.campaign_outlined, Tone.brand),
      _ => (Icons.notifications_active_outlined, Tone.info),
    };

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () => _open(p),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            NavChip(icon: icon, tone: tone, size: 36, radius: 12),
            const SizedBox(width: 11),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      // The unread dot, and not a pill. An unread row is the
                      // commonest state in a working inbox, and a pill on most of
                      // them is texture rather than news.
                      if (p.unread) ...[
                        Container(
                          width: 7,
                          height: 7,
                          decoration: BoxDecoration(
                            color: c.tone[Tone.info],
                            shape: BoxShape.circle,
                          ),
                        ),
                        const SizedBox(width: 6),
                      ],
                      Expanded(
                        child: Text(
                          p.heading,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: p.unread
                                ? FontWeight.w700
                                : FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (p.detail.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      p.detail,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        height: 1.35,
                        color: c.muted,
                      ),
                    ),
                  ],
                  const SizedBox(height: 5),
                  // Who · when · how. One line, in that order, because that is the
                  // order somebody reads a message header in.
                  Wrap(
                    spacing: 6,
                    runSpacing: 5,
                    children: [
                      Text(
                        p.from,
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          color: c.muted,
                        ),
                      ),
                      Text('·', style: TextStyle(fontSize: 11, color: c.faint)),
                      Text(
                        _timeLabel(p.createdAt),
                        style: TextStyle(fontSize: 11, color: c.faint),
                      ),
                      Text('·', style: TextStyle(fontSize: 11, color: c.faint)),
                      Text(
                        p.channelLabel,
                        style: TextStyle(fontSize: 11, color: c.faint),
                      ),
                      if (p.tag != null && p.tag!.trim().isNotEmpty)
                        Pill(p.tag!.trim(), tone: Tone.brand),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            Icon(Icons.chevron_right, size: 18, color: c.faint),
          ],
        ),
      ),
    );
  }

  /* ---- what the school has sent or put up ------------------------------ */

  List<Widget> _outboxPane(SRColors c, bool canWrite) {
    if (_error != null && !_app.isShowroom) {
      return [
        SRCard(
          accent: c.tone[Tone.destructive],
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                widget.notices
                    ? 'The notice board could not be read'
                    : 'The messages could not be read',
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                _error!,
                style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted),
              ),
              const SizedBox(height: 12),
              BrandButton(
                'Try again',
                ghost: true,
                icon: Icons.refresh,
                onTap: _load,
              ),
            ],
          ),
        ),
      ];
    }

    final shown = _shownCampaigns;
    if (shown.isEmpty) {
      return [
        SRCard(
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
          child: Column(
            children: [
              Icon(
                _meta(_folder, notices: widget.notices).icon,
                size: 30,
                color: c.faint,
              ),
              const SizedBox(height: 10),
              Text(
                _emptyTitle(),
                style: const TextStyle(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 5),
              Text(
                _emptyBody(canWrite),
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
              ),
            ],
          ),
        ),
      ];
    }

    // The board's main folder reads as a feed — one card per post, newest
    // first — rather than rows in a box. Drafts and scheduled stay as rows.
    if (widget.notices && _folder == MailFolder.sent) {
      final me = _app.session?.user.id;
      final posts = [
        for (final p in shown)
          if (!_mineOnly || p.createdBy == me) p,
      ];
      final mine = shown.where((p) => p.createdBy == me).length;
      return [
        Row(
          children: [
            _scopeChip(
              c,
              'My posts',
              mine,
              _mineOnly,
              () => setState(() => _mineOnly = true),
            ),
            // The web offers "Everyone" only to a reader who sees everyone
            // (`notice-feed.tsx`).
            if (appOnlyExtras || _seesEveryone) ...[
              const SizedBox(width: 8),
              _scopeChip(
                c,
                'Everyone',
                shown.length,
                !_mineOnly,
                () => setState(() => _mineOnly = false),
              ),
            ],
          ],
        ),
        const SizedBox(height: 6),
        Text(
          'You can edit or delete your own notice on the day you put it up.',
          style: TextStyle(fontSize: 11.5, color: c.faint),
        ),
        const SizedBox(height: 10),
        if (posts.isEmpty)
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
            child: Center(
              child: Text(
                'You have not put up a notice yet.',
                style: TextStyle(fontSize: 13, color: c.muted),
              ),
            ),
          ),
        for (final p in posts) ...[
          _noticePost(c, p),
          const SizedBox(height: 12),
        ],
      ];
    }

    return [
      SRCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final (i, campaign) in shown.indexed) ...[
              if (i > 0) Container(height: 1, color: c.hairline),
              _campaignRow(c, campaign, canWrite),
            ],
          ],
        ),
      ),
    ];
  }

  Widget _scopeChip(
    SRColors c,
    String label,
    int n,
    bool on,
    VoidCallback onTap,
  ) => GestureDetector(
    onTap: onTap,
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 7),
      decoration: BoxDecoration(
        color: on ? c.brandSolid : c.card,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: on ? Colors.transparent : c.hairline),
      ),
      child: Text(
        '$label  $n',
        style: TextStyle(
          fontSize: 12.5,
          fontWeight: FontWeight.w600,
          color: on ? Colors.white : c.muted,
        ),
      ),
    ),
  );

  /// "PN" for Priya Nair.
  static String _initials(String name) {
    final parts = name
        .trim()
        .split(RegExp(r'\s+'))
        .where((p) => p.isNotEmpty)
        .toList();
    if (parts.isEmpty) return '?';
    return (parts.first[0] + (parts.length > 1 ? parts.last[0] : ''))
        .toUpperCase();
  }

  /// "now", "5m", "3h", "2d", then the date — a feed's clock.
  static String _ago(DateTime? at) {
    if (at == null) return '';
    final d = DateTime.now().difference(at);
    if (d.inMinutes < 1) return 'now';
    if (d.inHours < 1) return '${d.inMinutes}m';
    if (d.inDays < 1) return '${d.inHours}h';
    if (d.inDays < 7) return '${d.inDays}d';
    return _shortWhen(at);
  }

  /// One notice as a post: who and when, the words, the files, like / views,
  /// and — for the author, on the day — edit and delete.
  Widget _noticePost(SRColors c, Campaign p) {
    final me = _app.session?.user.id;
    final author =
        p.author ?? (p.createdBy == null ? 'The school' : 'A colleague');
    final mayEdit = _mayEditPost(p);
    final mayDelete = _mayDelete(p);

    return SRCard(
      onTap: () => _openCampaign(p, _app.can('communication', 'edit')),
      padding: const EdgeInsets.fromLTRB(14, 12, 6, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              CircleAvatar(
                radius: 19,
                backgroundColor: c.toneBg[Tone.brand],
                child: Text(
                  _initials(author),
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: c.tone[Tone.brand],
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(
                            text: author,
                            style: const TextStyle(
                              fontSize: 13.5,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          if (p.createdBy == me)
                            TextSpan(
                              text: ' (you)',
                              style: TextStyle(fontSize: 12.5, color: c.muted),
                            ),
                          TextSpan(
                            text: '  ·  ${_ago(p.sentAt)}',
                            style: TextStyle(fontSize: 12.5, color: c.muted),
                          ),
                        ],
                      ),
                    ),
                    if (p.segments.isNotEmpty)
                      Text(
                        p.segments.toSet().join(', '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 11.5, color: c.faint),
                      ),
                  ],
                ),
              ),
              if (mayEdit || mayDelete)
                PopupMenuButton<String>(
                  icon: Icon(Icons.more_horiz, color: c.muted),
                  onSelected: (v) {
                    if (v == 'edit') _editPost(p);
                    if (v == 'delete') _remove(p);
                  },
                  itemBuilder: (_) => [
                    if (mayEdit)
                      const PopupMenuItem(value: 'edit', child: Text('Edit')),
                    if (mayDelete)
                      const PopupMenuItem(
                        value: 'delete',
                        child: Text('Delete'),
                      ),
                  ],
                ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(2, 10, 8, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  p.title,
                  style: const TextStyle(
                    fontSize: 15,
                    height: 1.3,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 5),
                Text(
                  p.body.trim(),
                  maxLines: 6,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 13.5, height: 1.5, color: c.ink),
                ),
                if (p.files.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Icon(Icons.attach_file, size: 14, color: c.faint),
                      const SizedBox(width: 4),
                      Text(
                        '${p.files.length} file${p.files.length == 1 ? '' : 's'}',
                        style: TextStyle(fontSize: 12, color: c.faint),
                      ),
                    ],
                  ),
                ],
                if (mayEdit) ...[
                  const SizedBox(height: 6),
                  Text(
                    'You can edit or delete this until midnight today.',
                    style: TextStyle(fontSize: 11, color: c.faint),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 6),
          Container(height: 1, color: c.hairline),
          if (_engagement[p.id] != null)
            NoticeLikeBar(
              key: ValueKey('like-${p.id}'),
              communicationId: p.id,
              initial: _engagement[p.id],
              onChanged: (e) => _engagement = {..._engagement, p.id: e},
            ),
        ],
      ),
    );
  }

  String _emptyTitle() {
    if (_tag != null || _channel != null || _lens != null) {
      return 'Nothing here matches those filters';
    }
    return switch (_folder) {
      MailFolder.sent =>
        widget.notices ? 'Nothing is on the board' : 'Nothing has gone out yet',
      MailFolder.scheduled => 'Nothing is waiting on a date',
      MailFolder.drafts => 'No drafts',
      MailFolder.inbox => 'Nothing has been sent to you yet',
      MailFolder.alerts => 'No automatic alerts yet',
      MailFolder.approvals => 'Nothing is waiting to be signed off',
    };
  }

  String _emptyBody(bool canWrite) {
    if (_tag != null || _channel != null || _lens != null) {
      return 'Pick “All” on the channel tabs, or clear the filter above.';
    }
    if (_folder == MailFolder.approvals) {
      return _policy.isEnabled
          ? 'Messages that need an approver wait here until they are signed off.'
          : 'Approval is switched off for this school, so nothing waits here.';
    }
    if (_app.isShowroom) {
      return 'This is the demo tour, which has no school behind it. Sign in and '
          'everything this school has written appears here.';
    }
    if (!canWrite) {
      return 'This login may read the school’s communication but not write any. '
          'The office grants that under Settings → Roles.';
    }
    return switch (_folder) {
      MailFolder.sent =>
        widget.notices
            ? 'A notice goes up the moment you send it, costs nothing, and stays '
                  'there to be read again.'
            : 'A message is handed to the school’s sender and goes out within the '
                  'minute. It is kept here with what happened to it.',
      MailFolder.scheduled =>
        'Pick a time instead of “as soon as I send it” and '
            'it waits here until then. Nothing goes out before.',
      MailFolder.drafts =>
        'Anything you write and keep without a date sits here. '
            'Nothing will send it on its own.',
      MailFolder.inbox || MailFolder.alerts || MailFolder.approvals => '',
    };
  }

  Widget _campaignRow(SRColors c, Campaign campaign, bool canWrite) {
    final tone = switch (campaign.stateLabel) {
      'Sent' => Tone.success,
      'Failed' => Tone.destructive,
      'Sent back' => Tone.destructive,
      'Waiting approval' => Tone.warning,
      'Going out' => Tone.info,
      'Scheduled' => Tone.info,
      _ => Tone.neutral,
    };

    // What happened, in the figures the row actually holds. `delivered_count`
    // fills in as the drain works, so a campaign read a second after it was
    // handed over honestly shows nought accepted — which is why the queue state
    // above it is the headline and this is the detail. A notice delivers to
    // nobody by design, so it is not asked for a figure.
    final detail = [
      if (campaign.segments.isNotEmpty) campaign.segments.toSet().join(', '),
      if (!campaign.isNotice)
        campaign.channels.map((ch) => channelLabels[ch] ?? ch).join(' + '),
      if (!campaign.isNotice &&
          (campaign.status == 'sent' || campaign.delivered > 0))
        '${campaign.delivered} delivered',
      if (!campaign.isNotice && campaign.failed > 0)
        '${campaign.failed} failed',
      if (!campaign.isNotice && campaign.unreachable > 0)
        '${campaign.unreachable} unreachable',
      if (campaign.scheduledFor != null && campaign.status == 'draft')
        'for ${_shortWhen(campaign.scheduledFor!)}',
      if (campaign.attachments > 0)
        '${campaign.attachments} file${campaign.attachments == 1 ? '' : 's'}',
      if (widget.notices && _engagement[campaign.id] != null)
        '♥ ${_engagement[campaign.id]!.likes} · 👁 ${_engagement[campaign.id]!.views}',
    ].where((s) => s.isNotEmpty).join(' · ');

    return GestureDetector(
      // The row is a door now. It used to be a summary with two buttons on it
      // and no way to read the thing itself: a school could see that a
      // circular had gone to 212 parents and not what it said, nor open the
      // timetable PDF that went with it.
      behavior: HitTestBehavior.opaque,
      onTap: () => _openCampaign(campaign, canWrite),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                NavChip(
                  icon: campaign.isNotice
                      ? Icons.campaign_outlined
                      : _chanLook(
                          campaign.channels.firstWhere(
                            (ch) => ch != 'notice',
                            orElse: () => 'push',
                          ),
                        ).$1,
                  tone: campaign.isNotice
                      ? Tone.brand
                      : _chanLook(
                          campaign.channels.firstWhere(
                            (ch) => ch != 'notice',
                            orElse: () => 'push',
                          ),
                        ).$2,
                  size: 38,
                  radius: 12,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        campaign.title,
                        maxLines: 2,
                        style: const TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (detail.isNotEmpty)
                        Text(
                          detail,
                          maxLines: 2,
                          style: TextStyle(
                            fontSize: 12,
                            height: 1.35,
                            color: c.muted,
                          ),
                        ),
                      if (campaign.tag != null &&
                          campaign.tag!.trim().isNotEmpty) ...[
                        const SizedBox(height: 5),
                        Pill(campaign.tag!.trim(), tone: Tone.brand),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Pill(campaign.stateLabel, tone: tone),
                    const SizedBox(height: 6),
                    Icon(Icons.chevron_right, size: 18, color: c.faint),
                  ],
                ),
              ],
            ),
            // The sentence the sweep wrote on it. This is the only place a school
            // learns that its mail provider is not configured, because a phone
            // session cannot read the integration tables to warn beforehand.
            if (campaign.error != null) ...[
              const SizedBox(height: 7),
              Text(
                campaign.error!,
                style: TextStyle(
                  fontSize: 11.5,
                  height: 1.4,
                  color: c.tone[Tone.destructive],
                ),
              ),
            ],
            // ── who it went to, one tap from the row ──
            //
            // The sender's view of delivery: every person, and for each one
            // whether it reached them — and why not where it did not. This is
            // the ONLY place a failure is shown; the recipient never sees one.
            if (_hasRecipients(campaign)) ...[
              const SizedBox(height: 8),
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute(
                    builder: (_) => CampaignRecipientsScreen(
                      campaign: campaign,
                      notices: campaign.isNotice,
                    ),
                  ),
                ),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 11,
                    vertical: 7,
                  ),
                  decoration: BoxDecoration(
                    color: c.toneBg[Tone.brand],
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.group_outlined, size: 15, color: c.brandInk),
                      const SizedBox(width: 6),
                      Text(
                        campaign.isNotice ? 'Who has read it' : 'Recipients',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: c.brandInk,
                        ),
                      ),
                      if (!campaign.isNotice &&
                          campaign.failed + campaign.unreachable > 0) ...[
                        const SizedBox(width: 6),
                        Pill(
                          '${campaign.failed + campaign.unreachable} not reached',
                          tone: Tone.destructive,
                        ),
                      ],
                      const SizedBox(width: 2),
                      Icon(Icons.chevron_right, size: 16, color: c.brandInk),
                    ],
                  ),
                ),
              ),
            ],
            if (canWrite && campaign.isReleasable) ...[
              const SizedBox(height: 9),
              Row(
                children: [
                  Expanded(
                    child: BrandButton(
                      // Two words each, because this button is half the card's
                      // width whenever a schedule puts "Hold it back" beside it.
                      _releasing == campaign.id
                          ? 'Sending…'
                          : campaign.isNotice
                          ? 'Put it up'
                          : 'Send now',
                      ghost: true,
                      icon: Icons.send,
                      onTap: _releasing == null
                          ? () => _release(campaign)
                          : null,
                    ),
                  ),
                  // Un-scheduling back to a draft is not on the web, which
                  // offers only Send, Edit and Delete. See `web_parity.dart`.
                  if (appOnlyExtras && campaign.scheduledFor != null) ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: BrandButton(
                        'Hold it back',
                        ghost: true,
                        icon: Icons.pause_circle_outline,
                        onTap: () => _hold(campaign),
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }

  void _openCampaign(Campaign campaign, bool canWrite) {
    // Reading a notice that is up is a view, from staff as from a family —
    // the first stamp wins, so opening it again changes nothing.
    if (campaign.isNotice && campaign.status == 'sent') {
      Portal.markNoticeRead(campaign.id);
    }
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _CampaignSheet(
        campaign: campaign,
        notices: widget.notices || campaign.isNotice,
        onDelete: _mayDelete(campaign)
            ? () {
                Navigator.of(context).pop();
                _remove(campaign);
              }
            : null,
        // The two actions the row offers, offered again where somebody has
        // just finished reading the thing they are deciding about. The sheet
        // closes first: the list behind it reloads, and a sheet left open over
        // a row that no longer says the same thing is the screen arguing with
        // itself.
        onRelease: canWrite && campaign.isReleasable
            ? () {
                Navigator.of(context).pop();
                _release(campaign);
              }
            : null,
        onHold:
            canWrite && campaign.isReleasable && campaign.scheduledFor != null
            ? () {
                Navigator.of(context).pop();
                _hold(campaign);
              }
            : null,
      ),
    );
  }

  /// The policy, and the way into the queue it creates.
  ///
  /// It used to state the rule and stop there, which left the one screen a
  /// school needs when approval is on — where IS the thing waiting to be
  /// signed off — reachable from nowhere on the phone.
  Widget _approvalCard(SRColors c) {
    final waiting = [
      for (final r in _rows)
        if (r.approvalStatus == 'pending') r,
    ].length;

    return SRCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
      onTap: () => Navigator.of(context)
          .pushNamed('/staff/comms/approvals')
          .then((_) => mounted ? _load() : null),
      child: Row(
        children: [
          const NavChip(
            icon: Icons.verified_user_outlined,
            tone: Tone.warning,
            size: 38,
            radius: 12,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  // `channels` holds only channels still offered — see
                  // `Comms.approvalPolicy`. A policy saved for SMS and
                  // WhatsApp alone therefore names nothing, and says so
                  // rather than printing "Approval is on for".
                  // The policy line is app-only; the web's queue page does
                  // not restate it (`web_parity.dart`).
                  !appOnlyExtras || !_policy.isEnabled
                      ? 'Open the approval queue'
                      : _policy.channels.isEmpty
                      ? 'Approval is on'
                      : 'Approval is on for '
                            '${_policy.channels.map((ch) => channelLabels[ch] ?? ch).join(' and ')}',
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                Text(
                  waiting > 0
                      // The figure first where there is one: a school with three
                      // messages stuck in a queue needs to know that before it
                      // needs the rule restated.
                      ? '$waiting waiting to be signed off'
                      : !appOnlyExtras || !_policy.isEnabled
                      ? 'Approved, sent back and waiting — the full history'
                      : _policy.channels.isEmpty
                      ? 'It names no channel the school still sends on, so '
                            'nothing new waits here'
                      : _policy.exemptAdmins
                      ? 'A message waits for its approver, unless an '
                            'administrator wrote it'
                      : 'Every message on those channels waits for its approver',
                  style: TextStyle(
                    fontSize: 11.5,
                    height: 1.35,
                    color: c.muted,
                  ),
                ),
              ],
            ),
          ),
          if (waiting > 0) ...[
            Pill('$waiting', tone: Tone.warning),
            const SizedBox(width: 6),
          ],
          Icon(Icons.chevron_right, size: 18, color: c.faint),
        ],
      ),
    );
  }

  /* ---- dates ----------------------------------------------------------- */

  static const _months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];

  /// Today, yesterday, this week, then everything older — the buckets somebody
  /// would sort a pile of post into by hand.
  static String _dayGroup(DateTime at) {
    final now = DateTime.now();
    final days = DateTime(
      now.year,
      now.month,
      now.day,
    ).difference(DateTime(at.year, at.month, at.day)).inDays;
    if (days <= 0) return 'Today';
    if (days == 1) return 'Yesterday';
    if (days < 7) return 'Earlier this week';
    return '${at.day} ${_months[at.month - 1]} ${at.year}';
  }

  static String _timeLabel(DateTime at) {
    final h = at.hour % 12 == 0 ? 12 : at.hour % 12;
    return '$h:${at.minute.toString().padLeft(2, '0')} '
        '${at.hour < 12 ? 'am' : 'pm'}';
  }

  static String _shortWhen(DateTime d) {
    final hh = d.hour.toString().padLeft(2, '0');
    final mm = d.minute.toString().padLeft(2, '0');
    return '${d.day} ${_months[d.month - 1]}, $hh:$mm';
  }
}

/* -------------------------------------------------------------------------- */
/* The approvals queue                                                        */
/* -------------------------------------------------------------------------- */

/// Which pile of decisions is on screen.
enum _Queue { waiting, approved, rejected }

/// Messages waiting to be signed off, and what was decided about the rest.
///
/// ── Why decided messages stay on the screen ──────────────────────────────
/// A queue that empties as it is worked leaves the approver unable to answer
/// the only question they get asked afterwards — "what did you do with the fee
/// reminder?" — and unable to notice that something approved on Monday has
/// still not gone out. Both live in the tabs beside Waiting. The web's own
/// queue is built on that reasoning and this is the same screen.
///
/// ── Why everybody can open it ────────────────────────────────────────────
/// An author needs to see where their own message got to, and being told "you
/// do not have permission to know" about their own words is the fastest way to
/// make a school switch approval off. The decision BUTTONS are what the
/// `approve` grant guards, and `Comms.approve` checks it again — as does the
/// database, which is the only guard that actually holds.
class CommsApprovalsScreen extends StatefulWidget {
  const CommsApprovalsScreen({super.key});

  @override
  State<CommsApprovalsScreen> createState() => _CommsApprovalsScreenState();
}

class _CommsApprovalsScreenState extends State<CommsApprovalsScreen> {
  List<Campaign> _rows = const [];
  ApprovalPolicy _policy = ApprovalPolicy.defaults;
  bool _loading = true;
  String? _error;

  /// Which one is being decided, so one card spins rather than the page.
  String? _busy;

  _Queue _queue = _Queue.waiting;

  bool get _mayDecide => _app.can('communication', 'approve');

  @override
  void initState() {
    super.initState();
    if (_app.isShowroom) {
      _loading = false;
    } else {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    // `keepPendingAcrossYears`: the list is filed under the year on the header
    // like every other folder, but a message still WAITING on a signature is
    // work to be done now and must not be hidden because the year moved on.
    // The web's approvals page makes the same exception, in the same words.
    final (campaigns, policy) = await (
      Comms.campaigns(limit: 100, keepPendingAcrossYears: true),
      Comms.approvalPolicy(),
    ).wait;
    if (!mounted) return;
    setState(() {
      _rows = campaigns.rows;
      _error = campaigns.error;
      _policy = policy;
      _loading = false;
    });
  }

  void _say(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  List<Campaign> _in(_Queue q) => [
    for (final r in _rows)
      if (r.approvalStatus ==
          switch (q) {
            _Queue.waiting => 'pending',
            _Queue.approved => 'approved',
            _Queue.rejected => 'rejected',
          })
        r,
  ];

  Future<void> _decide(Campaign campaign, {required bool approved}) async {
    // A reason is asked for before anything is written where the school
    // requires one — being refused AFTER typing a decision is how somebody
    // learns to distrust a screen.
    String? remark;
    if (!approved || _policy.requireRejectRemark) {
      remark = await _askRemark(approved: approved);
      if (remark == null) return; // dismissed
    }

    setState(() => _busy = campaign.id);
    final error = approved
        ? await Comms.approve(campaign.id, remark: remark)
        : await Comms.reject(campaign.id, remark: remark);
    if (!mounted) return;
    setState(() => _busy = null);

    if (error != null) {
      _say(error);
      return;
    }
    _say(
      approved
          // Approval is a decision, not a send: the author chooses when it
          // lands, which is why the mailbox still shows "Approved — not sent".
          ? 'Signed off. The author can send it now.'
          : 'Sent back to the author with your reason.',
    );
    await _load();
  }

  Future<void> _withdraw(Campaign campaign) async {
    setState(() => _busy = campaign.id);
    final error = await Comms.withdraw(campaign.id);
    if (!mounted) return;
    setState(() => _busy = null);
    if (error != null) {
      _say(error);
      return;
    }
    _say('Pulled back. It is a plain draft again.');
    await _load();
  }

  /// The reason box. Required for a rejection where the school says so, and
  /// offered on an approval because an approver often has a condition to
  /// record ("fine, but not before Friday").
  Future<String?> _askRemark({required bool approved}) async {
    final controller = TextEditingController();
    final required = !approved && _policy.requireRejectRemark;
    final c = context.sr;

    return showDialog<String>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setLocal) => AlertDialog(
          title: Text(approved ? 'Sign this off' : 'Send it back'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                approved
                    ? 'Add a note if there is a condition on it. Optional.'
                    : 'Say why. The author has nothing else to go on.',
                style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: controller,
                maxLines: 3,
                maxLength: 300,
                onChanged: (_) => setLocal(() {}),
                decoration: InputDecoration(
                  hintText: approved ? 'A note, if any' : 'The reason',
                  counterText: '',
                  border: const OutlineInputBorder(),
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: const Text('Cancel'),
            ),
            TextButton(
              // Disabled rather than refused: a required reason that is only
              // enforced after the tap teaches somebody the button is broken.
              onPressed: required && controller.text.trim().isEmpty
                  ? null
                  : () =>
                        Navigator.of(dialogContext).pop(controller.text.trim()),
              child: Text(approved ? 'Approve' : 'Send back'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = _in(_queue);
    final waiting = _in(_Queue.waiting).length;

    return SRScaffold(
      header: PageHead(
        title: 'Approvals',
        sub: _loading
            ? 'Reading the queue…'
            : waiting == 0
            ? 'Nothing is waiting on you'
            : '$waiting waiting to be signed off',
        icon: Icons.verified_user_outlined,
        tone: Tone.warning,
      ),
      dock: staffDock,
      children: [
        // Said once, at the top: without it an approver cannot tell an empty
        // queue from a school that never switched approval on.
        if (!_loading && !_policy.isEnabled)
          SRCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Approval is switched off',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 6),
                Text(
                  'Messages go out as soon as somebody sends them. The office '
                  'turns this on under Settings → Message approval, and anything '
                  'already decided stays on this screen.',
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.45,
                    color: c.muted,
                  ),
                ),
              ],
            ),
          ),
        if (!_loading && !_policy.isEnabled) const SizedBox(height: 12),

        _tabs(c),
        const SizedBox(height: 14),

        if (_loading)
          const Center(
            child: Padding(
              padding: EdgeInsets.all(30),
              child: CircularProgressIndicator(),
            ),
          )
        else if (_error != null && !_app.isShowroom)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'The queue could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 6),
                Text(
                  _error!,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.45,
                    color: c.muted,
                  ),
                ),
                const SizedBox(height: 12),
                BrandButton(
                  'Try again',
                  ghost: true,
                  icon: Icons.refresh,
                  onTap: _load,
                ),
              ],
            ),
          )
        else if (shown.isEmpty)
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
            child: Column(
              children: [
                Icon(
                  switch (_queue) {
                    _Queue.waiting => Icons.inbox_outlined,
                    _Queue.approved => Icons.verified_outlined,
                    _Queue.rejected => Icons.undo_outlined,
                  },
                  size: 30,
                  color: c.faint,
                ),
                const SizedBox(height: 10),
                Text(
                  switch (_queue) {
                    _Queue.waiting => 'Nothing is waiting',
                    _Queue.approved => 'Nothing has been signed off',
                    _Queue.rejected => 'Nothing has been sent back',
                  },
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 5),
                Text(
                  switch (_queue) {
                    _Queue.waiting =>
                      'A message on a channel this school reads before it goes '
                          'lands here when somebody sends it.',
                    _Queue.approved =>
                      'Approving does not send: the author chooses when it goes, '
                          'so anything signed off shows here until they do.',
                    _Queue.rejected =>
                      'A message sent back shows here with the reason, so the '
                          'author can see what to change.',
                  },
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.45,
                    color: c.muted,
                  ),
                ),
              ],
            ),
          )
        else
          for (final campaign in shown) ...[
            _card(c, campaign),
            const SizedBox(height: 10),
          ],
      ],
    );
  }

  Widget _tabs(SRColors c) => Row(
    children: [
      for (final q in _Queue.values) ...[
        Expanded(
          child: GestureDetector(
            onTap: () => setState(() => _queue = q),
            behavior: HitTestBehavior.opaque,
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 10),
              decoration: BoxDecoration(
                color: _queue == q ? c.toneBg[_tone(q)] : c.card,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: _queue == q ? c.tone[_tone(q)]! : c.hairline,
                  width: _queue == q ? 1.5 : 1,
                ),
              ),
              child: Column(
                children: [
                  Text(
                    '${_in(q).length}',
                    style: TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      color: _queue == q ? c.tone[_tone(q)] : c.ink,
                    ),
                  ),
                  Text(
                    switch (q) {
                      _Queue.waiting => 'Waiting',
                      _Queue.approved => 'Signed off',
                      _Queue.rejected => 'Sent back',
                    },
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: _queue == q ? c.tone[_tone(q)] : c.muted,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        if (q != _Queue.values.last) const SizedBox(width: 8),
      ],
    ],
  );

  static Tone _tone(_Queue q) => switch (q) {
    _Queue.waiting => Tone.warning,
    _Queue.approved => Tone.success,
    _Queue.rejected => Tone.destructive,
  };

  Widget _card(SRColors c, Campaign campaign) {
    final mine =
        campaign.createdBy != null &&
        campaign.createdBy == _app.session?.user.id;
    final spinning = _busy == campaign.id;

    return SRCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              NavChip(
                icon: campaign.isNotice
                    ? Icons.campaign_outlined
                    : Icons.send_outlined,
                tone: campaign.isNotice ? Tone.brand : Tone.info,
                size: 38,
                radius: 12,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      campaign.title,
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      [
                        // Who is asking. An approver signing a message off is
                        // signing somebody's name as well as some words.
                        campaign.author ?? 'A colleague',
                        if (campaign.segments.isNotEmpty)
                          campaign.segments.toSet().join(', '),
                        campaign.channels
                            .map((ch) => channelLabels[ch] ?? ch)
                            .join(' + '),
                      ].join(' · '),
                      style: TextStyle(
                        fontSize: 11.5,
                        height: 1.35,
                        color: c.muted,
                      ),
                    ),
                  ],
                ),
              ),
              if (mine) const Pill('Yours', tone: Tone.neutral),
            ],
          ),
          const SizedBox(height: 11),
          // The words being signed for. In full, not truncated: an approver
          // deciding from a preview is not approving anything.
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: c.canvas,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: c.hairline),
            ),
            child: Text(
              campaign.body.trim(),
              style: const TextStyle(fontSize: 13, height: 1.5),
            ),
          ),
          if (campaign.approvalNote != null &&
              campaign.approvalNote!.trim().isNotEmpty) ...[
            const SizedBox(height: 10),
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.format_quote, size: 15, color: c.faint),
                const SizedBox(width: 7),
                Expanded(
                  child: Text(
                    campaign.approvalNote!.trim(),
                    style: TextStyle(
                      fontSize: 12,
                      height: 1.4,
                      fontStyle: FontStyle.italic,
                      color: c.muted,
                    ),
                  ),
                ),
              ],
            ),
          ],
          if (_queue == _Queue.waiting) ...[
            const SizedBox(height: 12),
            if (spinning)
              const Center(
                child: Padding(
                  padding: EdgeInsets.all(8),
                  child: SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  ),
                ),
              )
            else if (_mayDecide)
              Row(
                children: [
                  Expanded(
                    child: BrandButton(
                      'Approve',
                      icon: Icons.check,
                      onTap: () => _decide(campaign, approved: true),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: BrandButton(
                      'Send back',
                      ghost: true,
                      icon: Icons.undo,
                      onTap: () => _decide(campaign, approved: false),
                    ),
                  ),
                ],
              )
            // No decision grant: the author still gets their own escape hatch,
            // and everybody else is told why there are no buttons rather than
            // being shown two that refuse.
            else if (mine)
              BrandButton(
                'Pull it back',
                ghost: true,
                icon: Icons.undo,
                onTap: () => _withdraw(campaign),
              )
            else
              Text(
                'Somebody with the approval grant signs this off. The office '
                'gives it under Settings → Roles.',
                style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
              ),
            // The author can always withdraw, even where they may also decide:
            // a message submitted by mistake should not need an approver's time.
            if (_mayDecide && mine && !spinning) ...[
              const SizedBox(height: 8),
              BrandButton(
                'Pull it back',
                ghost: true,
                icon: Icons.undo,
                onTap: () => _withdraw(campaign),
              ),
            ],
          ],
        ],
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Who it went to                                                             */
/* -------------------------------------------------------------------------- */

/// Which of the three questions is on screen.
///
/// They are genuinely three and not one list with a filter: a school asking
/// "who did we miss" wants names to ring, and a head teacher asking "have the
/// staff seen it" wants names who have opened it. Putting both in one scroll
/// means neither is answered without reading every row.
enum _Who { sent, failed, read }

/// The names behind the figures.
///
/// ── Why this is a screen and not another sheet ───────────────────────────
/// It is opened FROM a sheet, and a sheet on a sheet is a stack a thumb
/// cannot get out of. It is also the one part of a campaign that can be
/// hundreds of rows long, which wants a page and a scroll of its own.
class CampaignRecipientsScreen extends StatefulWidget {
  const CampaignRecipientsScreen({
    super.key,
    required this.campaign,
    required this.notices,
  });

  final Campaign campaign;

  /// A notice is sent to nobody — it is a page — so its only per-person fact
  /// is who has opened it. The screen opens on Read for one, and on Sent for
  /// a message.
  final bool notices;

  @override
  State<CampaignRecipientsScreen> createState() =>
      _CampaignRecipientsScreenState();
}

class _CampaignRecipientsScreenState extends State<CampaignRecipientsScreen> {
  List<CampaignRecipient> _rows = const [];
  bool _loading = true;
  String? _error;

  late _Who _who = widget.notices ? _Who.read : _Who.sent;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final result = await Comms.recipients(widget.campaign.id);
    if (!mounted) return;
    setState(() {
      _rows = result.rows;
      _error = result.error;
      _loading = false;
    });
  }

  /// Every attempt that got there, one row per person per channel. A person
  /// reached twice — texted and emailed — is honestly two rows, because two
  /// messages were paid for and two can fail independently.
  List<CampaignRecipient> get _sent => [
    for (final r in _rows)
      if (r.source == 'log' && r.reached) r,
  ];

  List<CampaignRecipient> get _failed => [
    for (final r in _rows)
      if (r.source == 'log' && !r.reached) r,
  ];

  /// Everybody known to have opened it — the board readers and the people who
  /// have opened the in-app copy. The one group that is about attention
  /// rather than dispatch.
  List<CampaignRecipient> get _read => [
    for (final r in _rows)
      if (r.wasRead) r,
  ];

  List<CampaignRecipient> get _shown => switch (_who) {
    _Who.sent => _sent,
    _Who.failed => _failed,
    _Who.read => _read,
  };

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final shown = _shown;

    return SRScaffold(
      header: PageHead(
        title: 'Who got it',
        // The campaign's own title, so somebody who has drilled two levels
        // down still knows which one they are looking at.
        sub: widget.campaign.title,
        icon: Icons.group_outlined,
        tone: Tone.info,
      ),
      children: [
        if (_loading)
          const Center(
            child: Padding(
              padding: EdgeInsets.all(34),
              child: CircularProgressIndicator(),
            ),
          )
        else if (_error != null)
          SRCard(
            accent: c.tone[Tone.destructive],
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'The recipients could not be read',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 6),
                Text(
                  _error!,
                  style: TextStyle(
                    fontSize: 12.5,
                    height: 1.45,
                    color: c.muted,
                  ),
                ),
                const SizedBox(height: 12),
                BrandButton(
                  'Try again',
                  ghost: true,
                  icon: Icons.refresh,
                  onTap: _load,
                ),
              ],
            ),
          )
        else ...[
          // ── the three figures, each one also the way in ──
          SRCard(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 13),
            child: Row(
              children: [
                _figure(c, 'SENT TO', _sent.length, Tone.success, _Who.sent),
                _rule(c),
                _figure(
                  c,
                  "DIDN'T ARRIVE",
                  _failed.length,
                  Tone.destructive,
                  _Who.failed,
                ),
                _rule(c),
                _figure(c, 'READ IT', _read.length, Tone.info, _Who.read),
              ],
            ),
          ),
          const SizedBox(height: 10),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Text(
              _hint(),
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint),
            ),
          ),
          const SizedBox(height: 14),

          if (shown.isEmpty)
            SRCard(
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 26),
              child: Column(
                children: [
                  Icon(
                    switch (_who) {
                      _Who.sent => Icons.send_outlined,
                      _Who.failed => Icons.check_circle_outline,
                      _Who.read => Icons.drafts_outlined,
                    },
                    size: 30,
                    color: c.faint,
                  ),
                  const SizedBox(height: 10),
                  Text(
                    _emptyTitle(),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 14.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    _emptyBody(),
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 12.5,
                      height: 1.45,
                      color: c.muted,
                    ),
                  ),
                ],
              ),
            )
          else
            SRCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final (i, r) in shown.indexed) ...[
                    if (i > 0) Container(height: 1, color: c.hairline),
                    _row(c, r),
                  ],
                ],
              ),
            ),
        ],
      ],
    );
  }

  String _hint() => switch (_who) {
    // Said out loud, because the word "sent" promises more than the data
    // can keep: a gateway ACCEPTING a text is not a phone receiving one.
    _Who.sent =>
      'The school’s sender handed these over and they were '
          'accepted. That is not the same as somebody reading them.',
    _Who.failed => 'These are the ones to ring. Each says what went wrong.',
    _Who.read =>
      'Opened in the app or on the notice board. A text or an '
          'email has no read receipt, so none can appear here.',
  };

  String _emptyTitle() => switch (_who) {
    _Who.sent => 'Nothing has gone out',
    _Who.failed => 'Everything got through',
    _Who.read => 'Nobody has opened it yet',
  };

  String _emptyBody() => switch (_who) {
    _Who.sent =>
      widget.notices
          ? 'A notice is put on the board rather than sent to anybody, so '
                'there is nothing to deliver.'
          : 'Either it has not been sent yet, or the sender has not got to '
                'it — a campaign handed over a moment ago shows nought until '
                'the queue drains.',
    _Who.failed => 'Every attempt the sender made was accepted.',
    _Who.read =>
      'Reads are recorded for the app and the notice board. '
          'If this went out only by email there is nothing to count.',
  };

  Widget _row(SRColors c, CampaignRecipient r) {
    final (icon, tone) = switch (r.channel) {
      'sms' => (Icons.sms_outlined, Tone.warning),
      'email' => (Icons.mail_outline, Tone.neutral),
      'whatsapp' => (Icons.chat_outlined, Tone.success),
      'board' => (Icons.campaign_outlined, Tone.brand),
      _ => (Icons.notifications_active_outlined, Tone.info),
    };

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          NavChip(icon: icon, tone: tone, size: 34, radius: 11),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  r.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 2),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    if (r.kindLabel != null)
                      Text(
                        r.kindLabel!,
                        style: TextStyle(fontSize: 11, color: c.muted),
                      ),
                    if (r.kindLabel != null)
                      Text('·', style: TextStyle(fontSize: 11, color: c.faint)),
                    Text(
                      r.channelLabel,
                      style: TextStyle(fontSize: 11, color: c.faint),
                    ),
                    if (r.at != null) ...[
                      Text('·', style: TextStyle(fontSize: 11, color: c.faint)),
                      Text(
                        _when(r.at!),
                        style: TextStyle(fontSize: 11, color: c.faint),
                      ),
                    ],
                  ],
                ),
                /*
              What went wrong, sorted — then the provider's own words.

              The verbatim line was all there was, and a clerk working through
              twelve failures read "550 … user unknown" and "connect ETIMEDOUT"
              as the same red and did the same (wrong) thing about both. One is
              a wrong address that stays broken until somebody edits a record;
              the other is a gateway that was down for a minute and has already
              fixed itself. `classifyCommsFailure` is `failure.ts` transcribed,
              so the two surfaces give the same advice.

              The raw sentence is still printed under it, never instead of it:
              the classification is a guess from substrings, and an
              unrecognised refusal is the one most worth reading as written —
              it is how a school learns its gateway is dropping a template it
              thought was registered.
            */
                if (r.failure != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    r.failure!.label,
                    style: TextStyle(
                      fontSize: 11.5,
                      height: 1.35,
                      fontWeight: FontWeight.w600,
                      color: c.tone[_failureTone(r.failure!.tone)],
                    ),
                  ),
                  if (r.failure!.hint.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      r.failure!.hint,
                      style: TextStyle(
                        fontSize: 11,
                        height: 1.35,
                        color: c.muted,
                      ),
                    ),
                  ],
                ],
                if (r.error != null && r.error!.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    r.error!,
                    style: TextStyle(
                      fontSize: 11.5,
                      height: 1.35,
                      color: c.tone[Tone.destructive],
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          if (_who == _Who.read && r.readAt != null)
            Pill(_when(r.readAt!), tone: Tone.info)
          else if (_who == _Who.failed)
            const Pill('Failed', tone: Tone.destructive),
        ],
      ),
    );
  }

  Widget _figure(SRColors c, String label, int value, Tone tone, _Who who) {
    final on = _who == who;
    return Expanded(
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => setState(() => _who = who),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 6),
          decoration: BoxDecoration(
            color: on ? c.toneBg[tone] : null,
            borderRadius: BorderRadius.circular(13),
          ),
          child: Column(
            children: [
              Text(
                '$value',
                style: TextStyle(
                  fontSize: 21,
                  fontWeight: FontWeight.w700,
                  color: value == 0 && !on ? c.faint : c.tone[tone],
                ),
              ),
              const SizedBox(height: 2),
              Text(
                label,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 9,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.6,
                  color: on ? c.tone[tone] : c.faint,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _rule(SRColors c) =>
      Container(width: 1, height: 34, color: c.hairline);

  static String _when(DateTime d) {
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    final now = DateTime.now();
    final h = d.hour % 12 == 0 ? 12 : d.hour % 12;
    final time =
        '$h:${d.minute.toString().padLeft(2, '0')} '
        '${d.hour < 12 ? 'am' : 'pm'}';
    if (d.year == now.year && d.month == now.month && d.day == now.day) {
      return time;
    }
    return '${d.day} ${months[d.month - 1]}, $time';
  }
}

/* -------------------------------------------------------------------------- */
/* What was attached                                                          */
/* -------------------------------------------------------------------------- */

/// The files that went with a campaign, each one openable.
///
/// ── Why a signed link and the system viewer ──────────────────────────────
/// `communication-attachments` is a private bucket, so there is no URL to put
/// in an `Image` or a web view: one is signed on demand and lives five
/// minutes ([Comms.attachmentUrl]). And the files a school attaches are
/// whatever a school attaches — a timetable PDF, a consent form, a photograph
/// of a notice board — so the phone hands them to whatever already opens that
/// kind of thing rather than pretending to render them. The same thing the
/// leave desk does with the papers on an application.
class _Attachments extends StatefulWidget {
  const _Attachments({required this.files});
  final List<CommsAttachment> files;

  @override
  State<_Attachments> createState() => _AttachmentsState();
}

class _AttachmentsState extends State<_Attachments> {
  /// Which file is being signed, so one row spins rather than the sheet. The
  /// round trip is short but it is a round trip, and a tap with no feedback
  /// gets tapped again.
  String? _opening;

  Future<void> _open(CommsAttachment file) async {
    setState(() => _opening = file.path);
    final url = await Comms.attachmentUrl(file);
    if (!mounted) return;
    setState(() => _opening = null);

    if (url == null) {
      _say('Could not open ${file.name} just now.');
      return;
    }
    if (!await launchUrl(
      Uri.parse(url),
      mode: LaunchMode.externalApplication,
    )) {
      // Not a failure of the link — it is a phone with nothing installed that
      // reads this kind of file, which is a different problem and a different
      // sentence.
      if (mounted) _say('Nothing on this phone could open ${file.name}.');
    }
  }

  void _say(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  /// The glyph a person expects for the kind of thing it is. Read from the
  /// recorded MIME type, falling back to the extension — a file picked on a
  /// desktop browser sometimes arrives with no type at all.
  static IconData _glyph(CommsAttachment file) {
    final type = file.type.toLowerCase();
    final name = file.name.toLowerCase();
    bool ends(List<String> exts) => exts.any(name.endsWith);

    if (type.startsWith('image/') ||
        ends(['.png', '.jpg', '.jpeg', '.webp', '.gif'])) {
      return Icons.image_outlined;
    }
    if (type == 'application/pdf' || ends(['.pdf'])) {
      return Icons.picture_as_pdf_outlined;
    }
    if (type.startsWith('audio/') || ends(['.mp3', '.m4a', '.aac'])) {
      return Icons.audiotrack_outlined;
    }
    if (type.startsWith('video/') || ends(['.mp4', '.mov'])) {
      return Icons.movie_outlined;
    }
    if (ends(['.xls', '.xlsx', '.csv'])) return Icons.table_chart_outlined;
    if (ends(['.doc', '.docx'])) return Icons.description_outlined;
    if (ends(['.zip', '.rar'])) return Icons.folder_zip_outlined;
    return Icons.insert_drive_file_outlined;
  }

  /// "412 KB". Sized in the units somebody reads, and never "0 B" — a file
  /// stored before the composer recorded sizes has none, and a nought there
  /// reads as an empty file rather than an unrecorded one.
  static String? _size(int bytes) {
    if (bytes <= 0) return null;
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).round()} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final n = widget.files.length;

    return SRCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.attach_file, size: 15, color: c.muted),
              const SizedBox(width: 7),
              Text(
                n == 1 ? '1 file' : '$n files',
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          for (final (i, file) in widget.files.indexed) ...[
            if (i > 0) Container(height: 1, color: c.hairline),
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: _opening == null ? () => _open(file) : null,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Row(
                  children: [
                    Icon(_glyph(file), size: 19, color: c.brandSolid),
                    const SizedBox(width: 11),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            file.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          if (_size(file.size) != null)
                            Text(
                              _size(file.size)!,
                              style: TextStyle(fontSize: 11, color: c.faint),
                            ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    if (_opening == file.path)
                      const SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    else
                      Icon(Icons.open_in_new, size: 16, color: c.muted),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/* One campaign, opened                                                       */
/* -------------------------------------------------------------------------- */

/// What the school wrote, in full, with what went with it.
///
/// ── What the row could not say ───────────────────────────────────────────
/// The list gives a campaign one line of figures — who it went to, by which
/// channels, how many were delivered. That is the right summary and it is not
/// the message. A school looking at "Half day on Friday · Parents · Email · 212
/// delivered" still cannot see what the text actually SAID, which is the thing
/// they are being rung up about, and could not open the timetable that went
/// with it at all.
class _CampaignSheet extends StatelessWidget {
  const _CampaignSheet({
    required this.campaign,
    required this.notices,
    this.onRelease,
    this.onHold,
    this.onDelete,
  });

  final Campaign campaign;

  /// Which door this was opened from. A notice is published rather than
  /// delivered, so it is not asked for a delivery figure and its button says
  /// what putting it up is called.
  final bool notices;

  final VoidCallback? onRelease, onHold;

  /// Null where this login may not delete this one — the author's own, or an
  /// administrator's. A disabled delete button is an invitation to go and ask
  /// why; an absent one says nothing and is correct.
  final VoidCallback? onDelete;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final tone = switch (campaign.stateLabel) {
      'Sent' => Tone.success,
      'Failed' => Tone.destructive,
      'Sent back' => Tone.destructive,
      'Waiting approval' => Tone.warning,
      'Going out' => Tone.info,
      'Scheduled' => Tone.info,
      _ => Tone.neutral,
    };

    final when = campaign.sentAt ?? campaign.scheduledFor ?? campaign.createdAt;
    final whenLabel = campaign.sentAt != null
        ? (notices ? 'Put up' : 'Sent')
        : campaign.scheduledFor != null
        ? 'Due'
        : 'Written';

    return Container(
      decoration: BoxDecoration(
        color: c.page,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: const EdgeInsets.fromLTRB(18, 10, 18, 26),
      // Capped, because a circular can be long and a sheet that grows past the
      // top of the screen loses its handle and its Close with it.
      constraints: BoxConstraints(
        maxHeight: MediaQuery.of(context).size.height * 0.88,
      ),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 38,
                  height: 4,
                  margin: const EdgeInsets.only(bottom: 16),
                  decoration: BoxDecoration(
                    color: c.hairline,
                    borderRadius: BorderRadius.circular(99),
                  ),
                ),
              ),
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Text(
                      campaign.title,
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Pill(campaign.stateLabel, tone: tone),
                ],
              ),
              const SizedBox(height: 7),
              Text(
                [
                  '$whenLabel ${_full(when)}',
                  if (campaign.segments.isNotEmpty)
                    campaign.segments.toSet().join(', '),
                  if (!notices)
                    campaign.channels
                        .map((ch) => channelLabels[ch] ?? ch)
                        .join(' + '),
                ].join(' · '),
                style: TextStyle(fontSize: 12, height: 1.4, color: c.muted),
              ),
              if (campaign.tag != null && campaign.tag!.trim().isNotEmpty) ...[
                const SizedBox(height: 9),
                Pill(campaign.tag!.trim(), tone: Tone.brand),
              ],
              const SizedBox(height: 14),

              // ── what it said ──
              SRCard(
                child: Text(
                  campaign.body.trim().isEmpty
                      ? 'This one was saved without any text.'
                      : campaign.body.trim(),
                  style: TextStyle(
                    fontSize: 13.5,
                    height: 1.55,
                    color: campaign.body.trim().isEmpty ? c.muted : c.ink,
                  ),
                ),
              ),

              // ── likes and views, as under a family's post ──
              if (notices &&
                  campaign.isNotice &&
                  campaign.status == 'sent') ...[
                const SizedBox(height: 8),
                NoticeLikeBar(communicationId: campaign.id),
              ],

              // ── and what went with it ──
              if (campaign.files.isNotEmpty) ...[
                const SizedBox(height: 12),
                _Attachments(files: campaign.files),
              ],

              // ── what became of it, and the way to the names ──
              //
              // The figures were the end of the road: a school could see that
              // twelve had failed and had no way to learn WHICH twelve, which
              // is the only form in which that number is usable — somebody has
              // to ring them.
              //
              // A notice carries no delivery figures by design (it reaches
              // nobody through a gateway) and still has readers, so it gets the
              // door without the numbers.
              if (_hasRecipients(campaign)) ...[
                const SizedBox(height: 12),
                SRCard(
                  onTap: () {
                    Navigator.of(context).pop();
                    Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => CampaignRecipientsScreen(
                          campaign: campaign,
                          notices: notices,
                        ),
                      ),
                    );
                  },
                  child: Column(
                    children: [
                      if (!notices)
                        Row(
                          children: [
                            _figure(
                              c,
                              'DELIVERED',
                              campaign.delivered,
                              Tone.success,
                            ),
                            _rule(c),
                            _figure(
                              c,
                              'FAILED',
                              campaign.failed,
                              Tone.destructive,
                            ),
                            _rule(c),
                            _figure(
                              c,
                              'UNREACHABLE',
                              campaign.unreachable,
                              Tone.warning,
                            ),
                          ],
                        ),
                      if (!notices) const SizedBox(height: 11),
                      Row(
                        children: [
                          Icon(
                            Icons.group_outlined,
                            size: 16,
                            color: c.brandSolid,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              notices
                                  ? 'See who has read it'
                                  : 'See who got it, and who did not',
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: c.brandInk,
                              ),
                            ),
                          ),
                          Icon(Icons.chevron_right, size: 18, color: c.faint),
                        ],
                      ),
                    ],
                  ),
                ),
              ],

              // The sentence the sweep wrote on it. The only place a school
              // learns its mail provider is not configured — a phone session
              // cannot read the integration tables to warn beforehand.
              if (campaign.error != null) ...[
                const SizedBox(height: 12),
                SRCard(
                  accent: c.tone[Tone.destructive],
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'This one did not go',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: c.tone[Tone.destructive],
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        campaign.error!,
                        style: TextStyle(
                          fontSize: 12,
                          height: 1.4,
                          color: c.muted,
                        ),
                      ),
                    ],
                  ),
                ),
              ],

              const SizedBox(height: 16),
              if (onRelease != null) ...[
                Row(
                  children: [
                    Expanded(
                      child: BrandButton(
                        notices ? 'Put it up' : 'Send now',
                        icon: Icons.send,
                        onTap: onRelease,
                      ),
                    ),
                    if (appOnlyExtras && onHold != null) ...[
                      const SizedBox(width: 8),
                      Expanded(
                        child: BrandButton(
                          'Hold it back',
                          ghost: true,
                          icon: Icons.pause_circle_outline,
                          onTap: onHold,
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 9),
              ],
              Row(
                children: [
                  Expanded(
                    child: BrandButton(
                      'Close',
                      ghost: true,
                      icon: Icons.close,
                      onTap: () => Navigator.of(context).maybePop(),
                    ),
                  ),
                  if (onDelete != null) ...[
                    const SizedBox(width: 8),
                    Expanded(
                      child: BrandButton(
                        'Delete',
                        ghost: true,
                        icon: Icons.delete_outline,
                        onTap: onDelete,
                      ),
                    ),
                  ],
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _figure(SRColors c, String label, int value, Tone tone) => Expanded(
    child: Column(
      children: [
        Text(
          '$value',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w700,
            color: value == 0 ? c.faint : c.tone[tone],
          ),
        ),
        const SizedBox(height: 2),
        Text(
          label,
          style: TextStyle(
            fontSize: 9,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.7,
            color: c.faint,
          ),
        ),
      ],
    ),
  );

  Widget _rule(SRColors c) =>
      Container(width: 1, height: 28, color: c.hairline);

  static String _full(DateTime d) {
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    final h = d.hour % 12 == 0 ? 12 : d.hour % 12;
    return '${d.day} ${months[d.month - 1]}, '
        '$h:${d.minute.toString().padLeft(2, '0')} '
        '${d.hour < 12 ? 'am' : 'pm'}';
  }
}

/* -------------------------------------------------------------------------- */
/* One piece of post, opened                                                  */
/* -------------------------------------------------------------------------- */

/// The message in full, and the three facts around it.
///
/// ── What this deliberately does NOT show ─────────────────────────────────
/// It used to carry the address the gateway was handed, the provider, the
/// provider's own reference and the dotted purpose key. Every one of those is
/// the SENDER's audit trail: it answers "did we dispatch this correctly",
/// which is a question the office asks and the recipient does not. An address
/// on the screen is somebody's contact details, and on a family's phone that
/// is a disclosure waiting for a screenshot.
///
/// What is left is what a reader actually wants: the message, who sent it,
/// when, how — and, where it went wrong, the one sentence saying so.
///
/// A sheet rather than a route: every fact on it came back with the row, so a
/// second round trip would buy nothing but a spinner, and a mailbox is read by
/// dipping into one item and coming straight back out.
class _PostSheet extends StatelessWidget {
  const _PostSheet({required this.item, this.files = const []});
  final InboxItem item;

  /// What came with it, where it came from a campaign. See
  /// `_MailboxState._filesOn`.
  final List<CommsAttachment> files;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final body = (item.body?.trim().isNotEmpty ?? false)
        ? item.body!.trim()
        : item.detail;

    return Container(
      decoration: BoxDecoration(
        color: c.page,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: const EdgeInsets.fromLTRB(18, 10, 18, 26),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 38,
                  height: 4,
                  margin: const EdgeInsets.only(bottom: 16),
                  decoration: BoxDecoration(
                    color: c.hairline,
                    borderRadius: BorderRadius.circular(99),
                  ),
                ),
              ),
              Text(
                item.heading,
                style: const TextStyle(
                  fontSize: 17,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 6),
              // Who · when · how, in one line, the way a message header reads.
              Text(
                '${item.from} · ${_full(item.createdAt)} · ${item.channelLabel}',
                style: TextStyle(fontSize: 12, height: 1.4, color: c.muted),
              ),
              if (item.tag != null && item.tag!.trim().isNotEmpty) ...[
                const SizedBox(height: 9),
                Pill(item.tag!.trim(), tone: Tone.brand),
              ],
              const SizedBox(height: 14),
              if (body.isNotEmpty)
                SRCard(
                  child: Text(
                    body,
                    style: const TextStyle(fontSize: 13.5, height: 1.5),
                  ),
                )
              else
                SRCard(
                  child: Text(
                    'This one was recorded without its text. The log keeps a '
                    'redacted first line, and for some channels there is not '
                    'one to keep.',
                    style: TextStyle(
                      fontSize: 12.5,
                      height: 1.45,
                      color: c.muted,
                    ),
                  ),
                ),
              // A notice from the board: like it, and see how many have read it.
              // `my_staff_inbox` (0592) hands a notice over under its own id.
              if (item.source == 'notice') ...[
                const SizedBox(height: 8),
                NoticeLikeBar(communicationId: item.id),
              ],
              // And whatever was attached to it. A circular with a timetable on
              // it is not read without the timetable.
              if (files.isNotEmpty) ...[
                const SizedBox(height: 12),
                _Attachments(files: files),
              ],
              const SizedBox(height: 16),
              BrandButton(
                'Close',
                ghost: true,
                icon: Icons.close,
                onTap: () => Navigator.of(context).maybePop(),
              ),
            ],
          ),
        ),
      ),
    );
  }

  static String _full(DateTime d) {
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    final h = d.hour % 12 == 0 ? 12 : d.hour % 12;
    return '${d.day} ${months[d.month - 1]}, '
        '$h:${d.minute.toString().padLeft(2, '0')} '
        '${d.hour < 12 ? 'am' : 'pm'}';
  }
}

/// A classifier's tone word, in the palette's vocabulary.
///
/// `CommsFailure.tone` is a string because `comms_data.dart` is a data layer
/// and knows nothing about the palette — the mapping belongs here, once, so
/// the two screens that print a failure cannot colour it differently.
Tone _failureTone(String tone) => switch (tone) {
  'warning' => Tone.warning,
  'muted' => Tone.neutral,
  _ => Tone.destructive,
};
