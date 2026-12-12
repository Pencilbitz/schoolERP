/// The campaign composer, on a phone.
///
/// ── The screen this replaces ──────────────────────────────────────────────
/// One button that said *Composer — not built yet*, above three hard-coded
/// campaigns that read the same in every school in the estate.
///
/// ── The shape, and why it is two pages and not six ────────────────────────
/// The same two the web settled on. Page one is **who and how**: both of
/// those are settings, both are answered before a word is written, and
/// together they are the whole of "set it up". Page two is **the message and
/// the send**.
///
/// It is explicitly not a wizard-per-question. An earlier web build made the
/// audience four screens — mode cards, group cards, a filter grid — before a
/// single word could be typed, and it was removed for exactly that.
///
/// ── What is deliberately different from the browser ───────────────────────
/// Three things, and none of them is a missing option:
///
///  • **The reach rail is a card.** 390px has no room for a right-hand
///    column, so the figures sit under the recipient field where they are
///    still the thing you read before spending money on SMS.
///  • **No per-channel readiness warning.** The web asks
///    `channelReadiness()`, which reads `school_integrations` and
///    `platform_integrations` — both **super-admin only** under RLS. A phone
///    session cannot see them, so rather than invent a reassuring answer this
///    screen says nothing before the send and shows the campaign's own
///    `error` sentence afterwards, which is where the truth is written.
///  • **"Going out", never "Sent".** See the header of `comms_data.dart`: a
///    phone hands the campaign to the minute-by-minute sweep rather than
///    delivering it inside the request, so the words match what has actually
///    happened.
///
/// Everything else the web offers is here: smart or chosen channels, the five
/// groups, every facet (class, section, gender, house, bus, relation,
/// department, role, admission stage), named individuals, saved notices with
/// their DLT registration, the formatting markers, the variables, up to five
/// attachments, priority, a filing tag, a schedule, the preview, and the
/// blocker that names what is stopping the send and undoes it.
library;

import 'dart:typed_data' show Uint8List;

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import 'app_state.dart';
import 'comms_data.dart';
import 'parent_screens.dart' show Meter;
import 'theme.dart';
import 'widgets.dart';

/* -------------------------------------------------------------------------- */
/* Small shared pieces — the same two helpers desk_screens.dart uses          */
/* -------------------------------------------------------------------------- */

InputDecoration _field(SRColors c, String hint, {int? counter}) => InputDecoration(
      hintText: hint,
      hintStyle: TextStyle(fontSize: 13.5, color: c.faint),
      filled: true,
      fillColor: c.canvas,
      counterText: counter == null ? null : '',
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
      enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c.hairline)),
      focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: c.brandSolid, width: 1.5)),
    );

Widget _chip(SRColors c, String label, bool on, VoidCallback onTap, {IconData? icon}) =>
    GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(
          color: on ? c.toneBg[Tone.brand] : c.card,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: on ? c.brandSolid : c.hairline, width: 1.5),
        ),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          if (icon != null) ...[
            Icon(icon, size: 13, color: on ? c.brandInk : c.muted),
            const SizedBox(width: 5),
          ],
          Text(label,
              style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: on ? c.brandInk : c.muted)),
        ]),
      ),
    );

/// A removable recipient chip — the gesture an email client uses, so taking
/// one off undoes exactly that narrowing and nothing else.
Widget _pickedChip(SRColors c, String label, VoidCallback onRemove) => Container(
      padding: const EdgeInsets.only(left: 10, right: 4, top: 4, bottom: 4),
      decoration: BoxDecoration(
        color: c.toneBg[Tone.brand],
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: c.brandSolid.withValues(alpha: 0.35)),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 190),
          child: Text(label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                  fontSize: 12.5, fontWeight: FontWeight.w600, color: c.brandInk)),
        ),
        const SizedBox(width: 2),
        GestureDetector(
          onTap: onRemove,
          behavior: HitTestBehavior.opaque,
          child: Padding(
            padding: const EdgeInsets.all(3),
            child: Icon(Icons.close, size: 13, color: c.brandInk),
          ),
        ),
      ]),
    );

/// A label over a block of controls. Matches `KLabel`'s weight without its
/// all-caps letter-spacing where a sentence follows it.
Widget _sectionLabel(SRColors c, String label, {String? hint}) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        KLabel(label),
        if (hint != null) ...[
          const SizedBox(height: 3),
          Text(hint, style: TextStyle(fontSize: 11.5, height: 1.35, color: c.faint)),
        ],
      ],
    );

String _two(int n) => n.toString().padLeft(2, '0');

const _months = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

String _when(DateTime d) =>
    '${d.day} ${_months[d.month - 1]}, ${_two(d.hour)}:${_two(d.minute)}';

IconData _channelIcon(String channel) => switch (channel) {
      'notice' => Icons.campaign_outlined,
      'push' => Icons.notifications_active_outlined,
      'sms' => Icons.sms_outlined,
      'email' => Icons.mail_outline,
      'whatsapp' => Icons.chat_outlined,
      _ => Icons.send_outlined,
    };

/* ══════════════════════════ The composer ══════════════════════════════════ */

class StaffComposeScreen extends StatefulWidget {
  const StaffComposeScreen({super.key, this.kind});

  /// 'notice', 'message', or null to ask.
  ///
  /// Notices and Messages are two screens now, each with its own tile, so the
  /// door somebody came through has already answered the first question.
  /// Asking it again on the next screen would be the app forgetting which tile
  /// was tapped — and worse, offering a way to contradict it. Null is kept for
  /// any route that opens the composer without a door behind it.
  final String? kind;

  @override
  State<StaffComposeScreen> createState() => _StaffComposeScreenState();
}

class _StaffComposeScreenState extends State<StaffComposeScreen> {
  /* ---- what the picker may offer --------------------------------------- */

  CommsCatalogue _cat = CommsCatalogue.empty;
  ApprovalPolicy _policy = ApprovalPolicy.defaults;

  /* ---- which of the two acts this is ------------------------------------
   *
   * ── Why this is asked FIRST, and asked at all ─────────────────────────
   * It used to be a tick among five in a channel list — "Notice board" beside
   * SMS and Email — and that put a decision about WHAT somebody is doing
   * inside a question about HOW it travels. The two are not the same size.
   *
   * A notice is a page the portal reads. It reaches nobody through a gateway,
   * costs nothing, is published the moment it is written, and can be taken
   * down. A message leaves the building: it costs money per recipient on two
   * of its channels, it cannot be recalled, and on SMS it needs wording
   * somebody registered with an operator weeks ago. The parent portal has
   * shown them as two named halves since it was built — Notices are what the
   * school PUT UP, Messages are what it SENT — and the composer was the one
   * screen that would not say which of the two was about to happen.
   *
   * Null until answered on purpose. A default here is a default about spending
   * the school's money.
   */
  /// The answer given ON THIS SCREEN, where the screen asked. Null where the
  /// door already answered — read [_kind], never this.
  String? _chosenKind;

  /// Which of the two is being written.
  ///
  /// DERIVED, not copied into state at init. A `late` field seeded from
  /// `widget.kind` looks equivalent and is not: Flutter reuses a State object
  /// when the same widget type is rebuilt in the same slot, so a screen opened
  /// from the Notices door and then rebuilt from the Messages one would keep
  /// the first answer and quietly compose the wrong thing. The door's answer
  /// always wins; the picker only fills in when there is no door.
  String? get _kind => widget.kind ?? _chosenKind;

  /// Send this one without its SMS leg.
  ///
  /// Set from the blocker when a school has no registered wording: rather than
  /// refuse the campaign outright, the people SMS would have carried are
  /// named as a number and the rest are reached. Nothing is dropped silently —
  /// that is the whole difference between this and letting it through.
  bool _dropSms = false;

  /// A message that should ALSO stand on the board.
  ///
  /// Kept as a tick rather than folded back into the channel list, because the
  /// combination is real — a fee deadline is worth texting and worth leaving up
  /// — and because putting `notice` back among the carriers is what made the
  /// first question unanswerable in the first place.
  bool _alsoBoard = false;

  /* ---- how it goes ------------------------------------------------------ */

  String _mode = 'smart';
  final _channels = <String>[];

  /* ---- who it goes to ---------------------------------------------------
   *
   * ── Why one set of facets and not one per group ───────────────────────
   * Nobody wants "8B parents and 6A students" — they want "8B", and whoever
   * in it they picked. So the shared questions (class, gender, house, bus)
   * are asked ONCE and applied to every chosen group that can answer them;
   * only the questions belonging to one group alone (a guardian's relation,
   * a staff role, an admission stage) stay with it. `segments` is still
   * built in the stored shape below, so the server contract and every saved
   * campaign are untouched. This is the web's own arrangement.
   */
  final _groups = <String>[];
  final _classes = <String>[];
  final _genders = <String>[];
  final _houses = <String>[];
  final _routes = <String>[];
  final _relations = <String>[];
  final _departments = <String>[];
  final _staffRoles = <String>[];
  final _stages = <String>[];

  /// Named individuals per group — ids beside names, so a chip can say who.
  final _picked = <String, List<PersonHit>>{};

  /* ---- the count ------------------------------------------------------- */

  AudienceReach _reach = AudienceReach.empty;
  bool _counting = false;
  String? _countError;

  /// The figure the OPEN recipient sheet is showing.
  ///
  /// ── Why a notifier and not just `_reach` ──────────────────────────────
  /// `showModalBottomSheet` runs its builder ONCE, on a route of its own. The
  /// sheet was handed `total: _reach.total` at the moment it opened — nought,
  /// because nothing had been chosen yet — and every recount afterwards called
  /// `setState` on the COMPOSER, which does not rebuild a route sitting above
  /// it. So the picker said "Done — 0 people" however many groups were ticked,
  /// while the composer underneath had the right number all along.
  ///
  /// That is the worst possible lie for this particular screen: a sender
  /// reasonably concludes the campaign will reach nobody and gives up. The
  /// sheet listens to this instead, so the count it shows is the count.
  final _sheetReach = ValueNotifier<({int total, bool counting})>(
    (total: 0, counting: false),
  );

  /// Kept in step wherever the two it mirrors are written.
  void _publishReach() =>
      _sheetReach.value = (total: _reach.total, counting: _counting);

  /// Which audience the figures on screen belong to. A count that arrives
  /// after the filters moved on would be a number about a different campaign,
  /// and this is the number a school spends money against.
  int _countToken = 0;

  /* ---- when ------------------------------------------------------------- */

  DateTime? _sendAt;

  /* ---- the message ----------------------------------------------------- */

  final _title = TextEditingController();
  final _body = TextEditingController();
  final _tag = TextEditingController();
  final _bodyFocus = FocusNode();
  final _titleFocus = FocusNode();

  String? _templateId;
  String _priority = 'normal';
  final _files = <CommsAttachment>[];
  bool _uploading = false;
  String? _uploadError;
  bool _filingOpen = false;

  /* ---- state ----------------------------------------------------------- */

  int _page = 1;
  bool _booting = true;
  bool _saving = false;
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _boot();
  }

  @override
  void dispose() {
    _sheetReach.dispose();
    _title.dispose();
    _body.dispose();
    _tag.dispose();
    _bodyFocus.dispose();
    _titleFocus.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _boot() async {
    final cat = await Comms.loadCatalogue();
    final policy = await Comms.approvalPolicy();
    if (!mounted) return;
    setState(() {
      _cat = cat;
      _policy = policy;
      _booting = false;
    });
  }

  /* ---- derived --------------------------------------------------------- */

  /// What this campaign will really use.
  ///
  /// A notice is the board and nothing else — that is what choosing it means.
  /// A message is the chosen or cascaded carriers, with the board added only
  /// where somebody asked for it as well.
  List<String> get _carriers {
    if (_kind == 'notice') return const ['notice'];
    return [
      for (final ch in effectiveChannels(_mode, _channels))
        if (ch != 'notice' && !(ch == 'sms' && !_smsCarriesAnyone)) ch,
      if (_alsoBoard) 'notice',
    ];
  }

  /// Whether the SMS leg of this campaign would actually carry anybody.
  ///
  /// ── Why this decides the CARRIERS and not just the warning ───────────
  /// Because two separate places refuse a send over SMS registration — the
  /// button here, and `Comms.save`, which checks again before writing. Making
  /// only the button agree would leave somebody tapping an enabled Send and
  /// getting a refusal from the data layer, which is worse than the block it
  /// replaced.
  ///
  /// So a leg that carries nobody is simply not a carrier. The campaign then
  /// says "Notification → Email" everywhere — on the review line, in the
  /// stored `channels`, and to the dispatcher — which is the truth: the
  /// cascade would have routed nobody to SMS either.
  ///
  /// ── Failing safe ──────────────────────────────────────────────────────
  /// Answers YES while the count is in flight or absent. The DLT rule exists
  /// because an operator ACCEPTS unregistered text and then drops it, so the
  /// uncounted case must keep the leg — and the registration demand with it —
  /// rather than quietly decide no SMS is needed.
  bool get _smsCarriesAnyone {
    if (_dropSms) return false;
    if (_counting || _reach.total == 0) return true;
    return _mode == 'smart' ? _reach.smartSms > 0 : _reach.sms.reachable > 0;
  }

  /// The ways a MESSAGE can travel. `notice` is absent because it is the other
  /// answer to the first question, not a way of sending one.
  static const _messageChannels = ['push', 'sms', 'email', 'whatsapp'];

  CommsTemplate? get _template =>
      _cat.templates.where((t) => t.id == _templateId).firstOrNull;

  /// Whether this campaign needs DLT-registered wording before it may go.
  ///
  /// ── What this used to ask, and why it made the app unsendable ────────
  /// The same question — but of a carrier list that always contained SMS. In
  /// Smart mode the cascade is push → email → SMS, so every message written
  /// in the default mode demanded a registered notice, and a school with none
  /// (which is every school on this estate bar one trial template) could not
  /// send its own words to anybody, ever. The rule was right; the list it was
  /// asked of was wrong.
  ///
  /// `_smsCarriesAnyone` now keeps a leg that carries nobody out of the
  /// carriers, so this can go back to asking the plain question.
  bool get _needsDlt => _carriers.contains('sms');

  /// How many people would go unreached if SMS is dropped from this send.
  ///
  /// The number behind the offer below: a campaign blocked because ONE person
  /// has only a phone number is the wrong trade, and the sender should be told
  /// the size of what they are giving up rather than the whole thing refused.
  int get _smsOnly => _mode == 'smart' ? _reach.smartSms : _reach.sms.reachable;

  /// A board and nothing else, which is published rather than delivered — so
  /// it is instant, costs nothing, and has no delivery figure to quote. See
  /// `SaveOutcome.published`.
  bool get _noticeOnly =>
      _carriers.isNotEmpty && _carriers.every((channel) => channel == 'notice');

  /// Whether picking a saved notice is even a way out of the DLT wall.
  bool get _hasRegistered => _cat.templates.any((t) => t.dltTemplateId != null);

  /// The chosen groups in the shape the server has always taken.
  List<CommsSegment> get _segments => [
        for (final kind in _groups)
          CommsSegment(
            kind: kind,
            // Each group's own primary list. Students have always kept their
            // class ids here and stored campaigns say so, which is why the
            // shared class list lands in two different places.
            filters: switch (kind) {
              'parents' => _relations,
              'staff' => _departments,
              'students' => _classes,
              'applicants' => _stages,
              _ => const [],
            },
            roles: kind == 'staff' ? _staffRoles : const [],
            genders: kind == 'others' ? const [] : _genders,
            ids: [for (final p in _picked[kind] ?? const <PersonHit>[]) p.id],
            classes: kind == 'parents' ? _classes : const [],
            houses: kind == 'parents' || kind == 'students' ? _houses : const [],
            routes: kind == 'parents' || kind == 'students' || kind == 'staff'
                ? _routes
                : const [],
          ),
      ];

  bool get _authorIsAdmin =>
      AppState.I.roleKey == 'admin' || AppState.I.roleKey == 'super_admin';

  bool get _needsApproval =>
      _policy.needsApproval(channels: _carriers, authorIsAdmin: _authorIsAdmin);

  bool get _canAdvance =>
      _kind != null && _groups.isNotEmpty && _carriers.isNotEmpty;

  bool get _canSend =>
      _canAdvance &&
      _title.text.trim().length >= 3 &&
      _body.text.trim().length >= 3 &&
      (!_needsDlt || (_template?.dltTemplateId != null));

  /* ---- counting -------------------------------------------------------- */

  /// Recount whenever the audience changes.
  ///
  /// The figures drive a spending decision — how many SMS this campaign will
  /// burn — so they are read from the same rows the send will iterate rather
  /// than estimated here from a list this phone does not have.
  Future<void> _recount() async {
    final segments = _segments;
    final token = ++_countToken;

    if (segments.isEmpty) {
      setState(() {
        _reach = AudienceReach.empty;
        _countError = null;
        _counting = false;
      });
      _publishReach();
      return;
    }

    setState(() {
      _counting = true;
      _countError = null;
    });
    _publishReach();

    try {
      final reach = await Comms.reach(segments);
      if (!mounted || token != _countToken) return;
      setState(() {
        _reach = reach;
        _counting = false;
      });
    } catch (e) {
      if (!mounted || token != _countToken) return;
      setState(() {
        // NOT the zeroes. A failed count that leaves noughts on screen reads
        // as "this group is empty", which is the one lie this module is
        // written to avoid.
        _reach = AudienceReach.empty;
        _countError = 'The recipient count could not be worked out.';
        _counting = false;
      });
    }
    // After both arms, so the sheet is told whatever the answer turned out to
    // be — including the failure, which leaves it showing nought and counting
    // false rather than spinning for ever.
    _publishReach();
  }

  void _say(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message), duration: const Duration(seconds: 4)));
  }

  /* ---- editing the body ------------------------------------------------ */

  /// Wrap or prefix whatever is selected.
  ///
  /// The caret is restored afterwards, so a teacher can bold three words in a
  /// row without tapping back into the field between each.
  void _applyMarker(Marker marker) {
    final text = _body.text;
    final sel = _body.selection;
    final start = sel.start < 0 ? text.length : sel.start;
    final end = sel.end < 0 ? text.length : sel.end;

    if (marker.prefix != null) {
      // A prefix belongs at the start of the line, not at the caret.
      final lineStart = start == 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
      final next = text.substring(0, lineStart) + marker.prefix! + text.substring(lineStart);
      _body.value = TextEditingValue(
        text: next,
        selection: TextSelection.collapsed(offset: start + marker.prefix!.length),
      );
    } else {
      final selected = text.substring(start, end);
      final open = marker.open ?? '';
      final close = marker.close ?? '';
      final next = text.substring(0, start) + open + selected + close + text.substring(end);
      // With nothing selected the caret lands BETWEEN the markers, ready to
      // type; with a selection it lands after it.
      final caret = selected.isEmpty ? start + open.length : end + open.length + close.length;
      _body.value = TextEditingValue(
        text: next,
        selection: TextSelection.collapsed(offset: caret),
      );
    }
    setState(() {});
    _bodyFocus.requestFocus();
  }

  void _insertToken(String token) {
    final text = _body.text;
    final sel = _body.selection;
    final start = sel.start < 0 ? text.length : sel.start;
    final end = sel.end < 0 ? text.length : sel.end;
    _body.value = TextEditingValue(
      text: text.substring(0, start) + token + text.substring(end),
      selection: TextSelection.collapsed(offset: start + token.length),
    );
    setState(() {});
    _bodyFocus.requestFocus();
  }

  void _applyTemplate(String id) {
    final template = _cat.templates.where((t) => t.id == id).firstOrNull;
    setState(() => _templateId = id);
    if (template == null) return;
    // The registered body is the whole point of a DLT template: operators
    // match it character for character. Overwriting what was typed is the
    // correct and surprising behaviour, so the card below says so in words.
    _title.text = template.title;
    _body.text = template.body;
    setState(() {});
  }

  /* ---- attachments ----------------------------------------------------- */

  Future<void> _attach() async {
    if (_files.length >= 5) {
      _say('Five files is the limit — providers bounce larger mail outright.');
      return;
    }
    // Empty is a cancelled picker, not a failure — `pickFiles` has returned a
    // list rather than a nullable result since file_picker 13.
    final picked = await FilePicker.pickFiles();
    if (picked.isEmpty || !mounted) return;

    setState(() {
      _uploading = true;
      _uploadError = null;
    });

    for (final file in picked) {
      if (_files.length >= 5) {
        setState(() => _uploadError =
            'Five files is the limit — the rest were not attached.');
        break;
      }
      // Read here rather than asked for at pick time: a `withData` pick holds
      // every chosen file in memory at once, and five of them on a cheap
      // phone is how the picker comes back to a killed app.
      final Uint8List bytes;
      try {
        bytes = await file.readAsBytes();
      } catch (e) {
        if (!mounted) return;
        setState(() => _uploadError = '${file.name} could not be read off the device.');
        continue;
      }
      final result = await Comms.uploadAttachment(
        name: file.name,
        bytes: bytes,
        contentType: _mimeOf(file.extension),
      );
      if (!mounted) return;
      if (result.error != null) {
        setState(() => _uploadError = result.error);
        continue;
      }
      setState(() => _files.add(result.file!));
    }

    if (!mounted) return;
    setState(() => _uploading = false);
  }

  /// Enough of a content type to be useful. The bucket stores whatever it is
  /// told; a wrong guess means a mail client offers "download" instead of a
  /// preview, which is a nuisance and not a fault.
  static String _mimeOf(String? extension) => switch ((extension ?? '').toLowerCase()) {
        'pdf' => 'application/pdf',
        'png' => 'image/png',
        'jpg' || 'jpeg' => 'image/jpeg',
        'webp' => 'image/webp',
        'doc' => 'application/msword',
        'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xls' => 'application/vnd.ms-excel',
        'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'csv' => 'text/csv',
        'txt' => 'text/plain',
        _ => 'application/octet-stream',
      };

  /* ---- saving ---------------------------------------------------------- */

  Future<void> _commit({required bool sendNow, required bool draft}) async {
    if (_saving) return;
    setState(() => _saving = true);

    final result = await Comms.save(
      mode: _mode,
      channels: _channels,
      segments: _segments,
      title: _title.text,
      body: _body.text,
      priority: _priority,
      tag: _tag.text,
      // A common template (0638) is not a row of this school's templates
      // table, so only its DLT id is saved with the campaign.
      templateId: (_template?.common ?? false) ? null : _templateId,
      dltTemplateId: _template?.dltTemplateId,
      /*
        A draft carries no date, even when one has been picked.

        A dated row IS a scheduled campaign — the sweep takes it on the minute
        — so keeping the date would make "keep it as a draft" a way of
        scheduling a send without going through the school's approval policy,
        and would put something on its way under a button that promises the
        opposite. The time is still one tap away on the page before this; it
        belongs to Schedule, which is a send.
      */
      sendAt: draft ? null : (sendNow ? null : _sendAt),
      sendNow: sendNow,
      attachments: _files,
    );

    if (!mounted) return;
    setState(() => _saving = false);

    if (result.error != null) {
      _say(result.error!);
      return;
    }

    // Said in the words of what actually happened — never "Sent" for
    // something a sweep has not picked up yet. See `comms_data.dart`.
    final sentence = switch (result.outcome!) {
      SaveOutcome.draft => _sendAt == null
          ? 'Saved to drafts. Nothing has been sent.'
          : 'Saved to drafts, without the time — scheduling it is a send, and '
              'the Schedule button does that.',
      // `Comms.save` keeps the minute on a campaign held for approval now —
      // it used to write the row with no date at all — so this says what
      // becomes of that minute. Without it an author who scheduled Monday
      // 08:00 and was told only "it goes out once somebody signs it off" had
      // no way of knowing whether Monday 08:00 had survived the submission.
      SaveOutcome.pendingApproval => _sendAt == null
          ? 'Sent for approval. It goes out once somebody signs it off.'
          : 'Sent for approval, keeping ${_when(_sendAt!)}. It goes out then '
              'if it has been signed off by then, and as soon as it is signed '
              'off if not.',
      SaveOutcome.scheduled => 'Scheduled for ${_when(_sendAt!)}.',
      SaveOutcome.sending =>
        'On its way — it goes out within the minute to '
            '${_reach.reachableBy(_carriers)} of ${_reach.total}.',
      // No wait and no figure: a board is readable the moment it exists, and
      // quoting a delivery count for one would be inventing a number.
      SaveOutcome.published => 'On the notice board. Families can read it now.',
    };

    Navigator.of(context).pop(true);
    _say(sentence);
  }

  /* ---- what is stopping the send --------------------------------------- */

  /// The blocker, and the gesture that undoes it.
  ///
  /// A sentence alone is not enough: one of them used to say "open Delivery &
  /// schedule", which is an instruction to go and find a collapsed panel. A
  /// blocker that knows what is wrong knows where the fix is.
  /// What is stopping the send, the way out, and — where there are two ways
  /// out — the second one.
  ///
  /// [alt] exists for the DLT wall alone. A school that HAS registered
  /// wording was offered only "pick a registered notice", which is no help at
  /// all when the one thing it has registered is a delivery test: the sender
  /// is told to pick something that would replace their message with somebody
  /// else's words. Going without SMS has to be offered whether or not a
  /// registration exists; what changes is which of the two is the better
  /// first answer.
  ({
    String message,
    String cta,
    VoidCallback fix,
    String? alt,
    VoidCallback? onAlt,
  })? get _blocker {
    if (_canSend) return null;
    if (_groups.isEmpty) {
      return (
        message: 'Nobody is on the To line yet.',
        cta: 'Choose recipients',
        fix: () {
          setState(() => _page = 1);
          _openAudience();
        },
        alt: null,
        onAlt: null,
      );
    }
    if (_carriers.isEmpty) {
      return (
        message: 'No way of sending it has been ticked.',
        cta: 'Pick a channel',
        fix: () => setState(() {
          _mode = 'normal';
          _channels
            ..clear()
            ..addAll(['push', 'email']);
          _page = 1;
        }),
        alt: null,
        onAlt: null,
      );
    }
    if (_title.text.trim().length < 3) {
      return (
        message: 'The message has no subject.',
        cta: 'Write one',
        fix: () {
          setState(() => _page = 2);
          _titleFocus.requestFocus();
        },
        alt: null,
        onAlt: null,
      );
    }
    if (_body.text.trim().length < 3) {
      return (
        message: 'The message has no words in it.',
        cta: 'Write it',
        fix: () {
          setState(() => _page = 2);
          _bodyFocus.requestFocus();
        },
        alt: null,
        onAlt: null,
      );
    }
    /*
      The DLT wall, and the two different situations behind it.

      A school that HAS registered notices simply has not picked one. A school
      with none at all cannot be told to try harder, and refusing the whole
      campaign is the wrong trade: a circular to eighteen people should not be
      blocked because one of them has no email address. The honest way out is
      to stop routing this message through SMS — and to say how many that
      costs, because dropping a channel silently is the thing this rule exists
      to prevent.
    */
    final missed = _smsOnly;
    final who = missed == 1 ? '1 person' : '$missed people';
    // Keeps SMART mode and drops only the SMS leg. The escape this replaced
    // switched to "I choose" with push and email ticked, which is a DIFFERENT
    // campaign: everybody ticked gets one message per channel, so the school
    // would quietly have sent two to each person instead of one.
    void withoutSms() => setState(() => _dropSms = true);

    if (_hasRegistered) {
      return (
        message: 'Text messages carry only wording approved on the DLT portal, '
            'and $who here can be reached no other way.',
        cta: 'Pick a registered notice',
        fix: () => setState(() => _page = 2),
        // Offered even here. The registered wording a school happens to hold
        // may say something else entirely, and picking it would replace this
        // message with that one.
        alt: 'Send without SMS — $who will miss it',
        onAlt: withoutSms,
      );
    }
    return (
      message: 'Nothing here is registered on the DLT portal, so no text can '
          'legally go out. $who ${missed == 1 ? 'has' : 'have'} no other way of '
          'being reached.',
      cta: 'Send to everybody else',
      fix: withoutSms,
      alt: null,
      onAlt: null,
    );
  }

  /* ---- build ----------------------------------------------------------- */

  @override
  Widget build(BuildContext context) {
    final c = context.sr;

    /*
      Composing IS the write.

      The route guard answers `view` only, so this is the second half of the
      same check the web makes before `/communication/compose` renders at all.
      Refused here rather than at the save: a form filled in on a phone
      keyboard and then rejected costs somebody ten minutes of typing.
    */
    if (!AppState.I.can('communication', 'edit')) {
      return SRScaffold(
        header: const PageHead(
          title: 'New message',
          sub: 'This login may read campaigns, not write them',
          icon: Icons.lock_outline,
          tone: Tone.warning,
        ),
        children: [
          SRCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Text('You cannot send from this login',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Text(
                  'Reading the school’s campaigns and writing one are two different '
                  'grants. The office adds the second under Settings → Roles.',
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted)),
              const SizedBox(height: 14),
              BrandButton('Go back',
                  icon: Icons.arrow_back, onTap: () => Navigator.of(context).maybePop()),
            ]),
          ),
        ],
      );
    }

    return SRScaffold(
      header: PageHead(
        // The header says which of the two acts is in progress once that has
        // been answered, because by step two the cards that asked are off
        // screen and "New message" over a notice is the screen contradicting
        // itself.
        title: _page == 2
            ? (_kind == 'notice' ? 'Write the notice' : 'Write the message')
            : _kind == 'notice'
                ? 'New notice'
                : _kind == 'message'
                    ? 'New message'
                    : 'Write something',
        sub: _page == 2
            ? 'The words, and the send'
            : _kind == 'notice'
                ? 'Who it is for, and when it goes up'
                : _kind == 'message'
                    ? 'Who gets it, and how it travels'
                    // Before the first question is answered there is no
                    // "how it travels" on screen to promise.
                    : 'A notice, or a message',
        glyph: 'communication',
        trailing: Pill('Step $_page of 2', tone: Tone.info),
      ),
      children: [
        if (_booting)
          const Center(
            child: Padding(padding: EdgeInsets.all(34), child: CircularProgressIndicator()),
          )
        else ...[
          if (_cat.error != null) ...[
            _warning(c, Icons.error_outline, 'The recipient lists could not be read',
                '${_cat.error!} The groups below may be short — reopen the screen '
                    'before sending anything wide.'),
            const SizedBox(height: 12),
          ],
          if (_page == 1) ..._setup(c) else ..._write(c),
        ],
        const SizedBox(height: 10),
      ],
    );
  }

  /* ══════════════════ Page one — who, and how ═══════════════════════════ */

  List<Widget> _setup(SRColors c) => [
        /* ---- which of the two ------------------------------------------
         *
         * The first question on the screen, because it is the biggest one —
         * and asked ONLY where the door did not already answer it. See
         * `StaffComposeScreen.kind`.
         */
        if (widget.kind == null)
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const NavChip(
                  icon: Icons.mark_as_unread_outlined,
                  tone: Tone.brand,
                  size: 34,
                  radius: 11),
              const SizedBox(width: 10),
              const Expanded(
                child: Text('What are you writing?',
                    style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              ),
            ]),
            const SizedBox(height: 11),
            Row(children: [
              Expanded(
                child: _kindCard(c, 'notice', 'Notice', Icons.campaign_outlined,
                    'Goes on the board for people to read. Costs nothing, is up '
                        'the moment you send it, and can be read again later.'),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: _kindCard(c, 'message', 'Message', Icons.send_outlined,
                    'Goes out to each person — app, email, SMS or WhatsApp. SMS '
                        'and WhatsApp cost money and cannot be recalled.'),
              ),
            ]),
            if (_kind == null) ...[
              const SizedBox(height: 10),
              Text(
                  'Both are kept in Communication, and the mailbox can show '
                  'either on its own.',
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            ],
          ]),
        ),
        if (widget.kind == null && _kind != null) const SizedBox(height: 12),

        /* ---- how it travels ---------------------------------------------
         *
         * Open, and only for a message. This is the one setting staff went
         * looking for on the web and could not find — it lived inside a
         * collapsed panel under a heading about scheduling — and it is the
         * decision that spends the school's money.
         *
         * A notice has no answer to give here: the board is the board. The
         * card is not drawn at all rather than drawn with one option, because
         * a control with nothing to choose reads as a broken one.
         */
        if (_kind == 'message')
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const NavChip(icon: Icons.alt_route, tone: Tone.info, size: 34, radius: 11),
              const SizedBox(width: 10),
              const Expanded(
                child: Text('How it travels',
                    style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              ),
            ]),
            const SizedBox(height: 11),
            Row(children: [
              Expanded(
                child: _modeCard(c, 'smart', 'Smart', Icons.auto_awesome,
                    'App first, then email, then SMS — each person gets one, by the '
                        'cheapest way that reaches them.'),
              ),
              const SizedBox(width: 9),
              Expanded(
                child: _modeCard(c, 'normal', 'I choose', Icons.tune,
                    'Everything ticked goes out to everybody it can reach. Two ticks '
                        'means two messages per person.'),
              ),
            ]),
            if (_mode == 'normal') ...[
              const SizedBox(height: 14),
              _sectionLabel(c, 'Ways to send it'),
              const SizedBox(height: 9),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final channel in _messageChannels)
                  _chip(c, channelLabels[channel]!, _channels.contains(channel), () {
                    setState(() {
                      _channels.contains(channel)
                          ? _channels.remove(channel)
                          : _channels.add(channel);
                    });
                  }, icon: _channelIcon(channel)),
              ]),
              if (_channels.isNotEmpty && !_channels.contains('push')) ...[
                const SizedBox(height: 9),
                GestureDetector(
                  onTap: () => setState(() => _channels.add('push')),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                    decoration: BoxDecoration(
                      color: c.toneBg[Tone.info],
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(children: [
                      Icon(Icons.notifications_active_outlined,
                          size: 16, color: c.tone[Tone.info]),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                            'Add Notification too, so it also lands in their app — '
                            'free, and there even if the text does not get through.',
                            style: TextStyle(
                                fontSize: 11.5, height: 1.4, color: c.tone[Tone.info])),
                      ),
                      const SizedBox(width: 6),
                      Text('Add',
                          style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: c.tone[Tone.info])),
                    ]),
                  ),
                ),
              ],
              const SizedBox(height: 9),
              Text(
                  'SMS and WhatsApp cost money per message and carry only wording '
                  'that has been registered. The app and email are free.',
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            ],
            // The one case where the two acts are genuinely one: a fee deadline
            // worth texting is also worth leaving up where it can be re-read.
            const SizedBox(height: 13),
            _tick(
              c,
              on: _alsoBoard,
              label: 'Put it on the notice board as well',
              hint: 'A copy stands in Notices, where it can be read again after '
                  'the text has been deleted from a phone.',
              onTap: () => setState(() => _alsoBoard = !_alsoBoard),
            ),
            if (_needsApproval) ...[
              const SizedBox(height: 13),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: c.toneBg[Tone.warning],
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Row(children: [
                  Icon(Icons.verified_user_outlined, size: 17, color: c.tone[Tone.warning]),
                  const SizedBox(width: 9),
                  Expanded(
                    child: Text(
                        'This school reads ${_policy.channels.map((ch) => channelLabels[ch] ?? ch).join(' and ')} '
                        'before it goes. Sending puts this in the approvals queue '
                        'rather than on its way.',
                        style: TextStyle(
                            fontSize: 11.5, height: 1.4, color: c.tone[Tone.warning])),
                  ),
                ]),
              ),
            ],
          ]),
        ),
        if (_kind == 'message') const SizedBox(height: 12),

        /* ---- who ---------------------------------------------------------
         *
         * A recipient field, because that is what it is, and because
         * everybody already knows how one behaves.
         */
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const NavChip(icon: Icons.group_outlined, size: 34, radius: 11),
              const SizedBox(width: 10),
              const Expanded(
                child: Text('Who gets this?',
                    style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              ),
              if (_groups.isNotEmpty)
                Pill(_counting ? 'counting…' : '${_reach.total}',
                    tone: _reach.total == 0 && !_counting ? Tone.warning : Tone.brand),
            ]),
            const SizedBox(height: 11),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: c.canvas,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: c.hairline),
              ),
              child: Wrap(spacing: 7, runSpacing: 7, crossAxisAlignment: WrapCrossAlignment.center, children: [
                for (final chip in _chips) _pickedChip(c, chip.label, chip.remove),
                GestureDetector(
                  onTap: _openAudience,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
                    decoration: BoxDecoration(
                      color: _chips.isEmpty ? c.brandSolid : c.card,
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: _chips.isEmpty ? c.brandSolid : c.hairline),
                    ),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      Icon(Icons.add,
                          size: 14, color: _chips.isEmpty ? Colors.white : c.muted),
                      const SizedBox(width: 4),
                      Text(_chips.isEmpty ? 'Choose recipients' : 'Add',
                          style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: _chips.isEmpty ? Colors.white : c.muted)),
                    ]),
                  ),
                ),
              ]),
            ),
            if (_groups.isNotEmpty) ...[
              const SizedBox(height: 13),
              _reachPanel(c),
            ],
          ]),
        ),
        const SizedBox(height: 12),

        /* ---- when -------------------------------------------------------- */
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const NavChip(
                  icon: Icons.schedule_outlined, tone: Tone.neutral, size: 34, radius: 11),
              const SizedBox(width: 10),
              const Expanded(
                child: Text('When does it go out?',
                    style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              ),
            ]),
            const SizedBox(height: 11),
            Wrap(spacing: 8, runSpacing: 8, children: [
              _chip(c, 'As soon as I send it', _sendAt == null,
                  () => setState(() => _sendAt = null)),
              _chip(c, _sendAt == null ? 'Pick a time' : _when(_sendAt!), _sendAt != null,
                  _pickSendAt, icon: Icons.event_outlined),
            ]),
            const SizedBox(height: 9),
            Text(
                _sendAt != null
                    ? 'It waits as a scheduled campaign until then, and nothing is '
                        'sent before.'
                    : _noticeOnly
                        // Nothing is queued for a board: it is a page, and it
                        // exists as soon as it is written.
                        ? 'A notice goes on the board the moment you send it.'
                        : 'A campaign is handed to the school’s sender and goes out '
                            'within the minute.',
                style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
          ]),
        ),
        const SizedBox(height: 14),

        BrandButton(
          _canAdvance
              ? (_kind == 'notice' ? 'Write the notice' : 'Write the message')
              : _kind == null
                  // Named, rather than "finish the form": the one unanswered
                  // question is the one worth pointing at.
                  ? 'Notice or message?'
                  : _groups.isEmpty
                      ? 'Choose who gets it'
                      : 'Pick a way to send it',
          icon: Icons.arrow_forward,
          onTap: _canAdvance
              ? () {
                  setState(() => _page = 2);
                  _scroll.hasClients ? _scroll.jumpTo(0) : null;
                }
              : null,
        ),
      ];

  /// Notice or message — the first question, as two cards.
  ///
  /// Switching answer clears the carriers rather than carrying them across. A
  /// person who ticked SMS, changed their mind to Notice and changed it back
  /// would otherwise find SMS still armed from a decision they had already
  /// abandoned, which is the sort of memory that spends money.
  Widget _kindCard(SRColors c, String value, String label, IconData icon, String hint) {
    final on = _kind == value;
    return GestureDetector(
      onTap: () => setState(() {
        if (_kind == value) return;
        _chosenKind = value;
        _channels.clear();
        _alsoBoard = false;
        _mode = 'smart';
      }),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: on ? c.toneBg[Tone.brand] : c.canvas,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: on ? c.brandSolid : c.hairline, width: 1.5),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(icon, size: 17, color: on ? c.brandInk : c.muted),
            const SizedBox(width: 7),
            Text(label,
                style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: on ? c.brandInk : c.ink)),
          ]),
          const SizedBox(height: 6),
          Text(hint,
              style: TextStyle(
                  fontSize: 11, height: 1.4, color: on ? c.brandInk : c.faint)),
        ]),
      ),
    );
  }

  /// A single yes/no, as a row.
  ///
  /// Not a `Checkbox` inside a `Label` and not a `Switch`: both of those freeze
  /// this app's pages when the label is the hit target, and the whole row being
  /// tappable is what a thumb expects anyway.
  Widget _tick(
    SRColors c, {
    required bool on,
    required String label,
    required String hint,
    required VoidCallback onTap,
  }) =>
      GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Container(
          padding: const EdgeInsets.all(11),
          decoration: BoxDecoration(
            color: on ? c.toneBg[Tone.brand] : c.canvas,
            borderRadius: BorderRadius.circular(13),
            border: Border.all(color: on ? c.brandSolid : c.hairline),
          ),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(on ? Icons.check_box : Icons.check_box_outline_blank,
                size: 18, color: on ? c.brandSolid : c.faint),
            const SizedBox(width: 9),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(label,
                    style: TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: on ? c.brandInk : c.ink)),
                const SizedBox(height: 2),
                Text(hint,
                    style: TextStyle(
                        fontSize: 11, height: 1.35, color: on ? c.brandInk : c.faint)),
              ]),
            ),
          ]),
        ),
      );

  Widget _modeCard(SRColors c, String value, String label, IconData icon, String hint) {
    final on = _mode == value;
    return GestureDetector(
      onTap: () => setState(() {
        // The app notification is ticked for them on the way into choosing
        // channels by hand. It is free, and it is the copy that stays in the
        // person's app whatever happens to the text — an SMS on its own that
        // the gateway refuses leaves them with nothing at all.
        if (value == 'normal' && _mode != 'normal' && _channels.isEmpty) {
          _channels.add('push');
        }
        _mode = value;
      }),
      child: Container(
        padding: const EdgeInsets.all(11),
        decoration: BoxDecoration(
          color: on ? c.toneBg[Tone.brand] : c.canvas,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: on ? c.brandSolid : c.hairline, width: 1.5),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(icon, size: 15, color: on ? c.brandInk : c.muted),
            const SizedBox(width: 6),
            Text(label,
                style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: on ? c.brandInk : c.ink)),
          ]),
          const SizedBox(height: 5),
          Text(hint,
              style: TextStyle(
                  fontSize: 11, height: 1.35, color: on ? c.brandInk : c.faint)),
        ]),
      ),
    );
  }

  /// The audience, as removable chips.
  ///
  /// Every group and every filter value gets one, and taking a chip off undoes
  /// exactly that narrowing. The chips show only what was actually chosen, so
  /// an untouched composer is one line rather than a form.
  List<({String label, VoidCallback remove})> get _chips => [
        for (final kind in _groups)
          (
            label: segmentTitles[kind] ?? kind,
            remove: () {
              setState(() {
                _groups.remove(kind);
                _picked.remove(kind);
              });
              _recount();
            }
          ),
        for (final id in _classes)
          (
            label: _cat.labelFor(_cat.students, id),
            remove: () => _toggle(_classes, id)
          ),
        for (final g in _genders)
          (label: g == 'M' ? 'Male' : 'Female', remove: () => _toggle(_genders, g)),
        for (final id in _houses)
          (label: _cat.labelFor(_cat.houses, id), remove: () => _toggle(_houses, id)),
        for (final id in _routes)
          (label: _cat.labelFor(_cat.routes, id), remove: () => _toggle(_routes, id)),
        for (final id in _relations)
          (label: _cat.labelFor(_cat.parents, id), remove: () => _toggle(_relations, id)),
        for (final id in _departments)
          (label: _cat.labelFor(_cat.staff, id), remove: () => _toggle(_departments, id)),
        for (final id in _staffRoles)
          (label: _cat.labelFor(_cat.roles, id), remove: () => _toggle(_staffRoles, id)),
        for (final id in _stages)
          (label: _cat.labelFor(_cat.applicants, id), remove: () => _toggle(_stages, id)),
        for (final entry in _picked.entries)
          for (final person in entry.value)
            (
              label: person.name,
              remove: () {
                setState(() {
                  _picked[entry.key] =
                      [for (final p in entry.value) if (p.id != person.id) p];
                  if (_picked[entry.key]!.isEmpty) _picked.remove(entry.key);
                });
                _recount();
              }
            ),
      ];

  void _toggle(List<String> list, String value) {
    setState(() => list.contains(value) ? list.remove(value) : list.add(value));
    _recount();
  }

  /// The reach figures. One card, not a rail: 390px has no second column.
  Widget _reachPanel(SRColors c) {
    final carriers = _carriers;
    final covered = _reach.reachableBy(carriers);
    final total = _reach.total;

    if (_countError != null) {
      return _warning(c, Icons.error_outline, 'The count could not be worked out',
          '$_countError The campaign can still be written, and the send resolves '
              'the audience again for itself.');
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (total == 0 && !_counting)
        _warning(c, Icons.person_off_outlined, 'Nobody matches these groups',
            _reach.linkWall
                // The one failure a nought cannot be left to explain. See
                // AudienceReach.linkWall.
                ? 'Children matched, but this login cannot read which families '
                    'they belong to — that needs the Accounts grant. Ask the '
                    'office, or address the children instead of the parents.'
                : 'Check that the filters still name something. A class that has '
                    'been renamed or emptied matches nobody, and that is not an '
                    'error anybody is told about.')
      else ...[
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              KLabel(carriers.isEmpty ? 'People' : 'Reached by what is ticked'),
              const SizedBox(height: 2),
              Text(
                  carriers.isEmpty
                      ? '$total ${total == 1 ? 'person' : 'people'}'
                      : '$covered of $total',
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            ]),
          ),
          if (_counting)
            const SizedBox(
                width: 15, height: 15, child: CircularProgressIndicator(strokeWidth: 2)),
        ]),
        const SizedBox(height: 8),
        Meter(
            value: total == 0 ? 0 : covered / total,
            tone: covered == total ? Tone.success : Tone.warning),
        const SizedBox(height: 12),
        // Only the three the combos are built on. A notice is a board
        // everybody with a login can read and WhatsApp is counted as a phone
        // number, so neither has a figure of its own — saying otherwise would
        // be inventing one.
        _reachRow(c, 'Notification', _reach.push, Icons.notifications_active_outlined,
            extra: _reach.push.reachable == 0
                ? null
                : '${_reach.devices} will wake a closed app'),
        _reachRow(c, 'Email', _reach.email, Icons.mail_outline),
        _reachRow(c, 'SMS', _reach.sms, Icons.sms_outlined),
        if (_reach.unreachable > 0) ...[
          const SizedBox(height: 7),
          Text(
              '${_reach.unreachable} ${_reach.unreachable == 1 ? 'person has' : 'people have'} '
              'no usable address at all — no login, no number, no email. Nothing '
              'this campaign does will reach them.',
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.tone[Tone.warning])),
        ],
      ],
    ]);
  }

  Widget _reachRow(SRColors c, String label, ChannelReach reach, IconData icon,
      {String? extra}) {
    final parts = [
      if (reach.missing > 0) '${reach.missing} without',
      if (reach.invalid > 0) '${reach.invalid} unusable',
      ?extra,
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 7),
      child: Row(children: [
        Icon(icon, size: 15, color: c.muted),
        const SizedBox(width: 9),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
            if (parts.isNotEmpty)
              Text(parts.join(' · '), style: TextStyle(fontSize: 11, color: c.faint)),
          ]),
        ),
        Text('${reach.reachable}',
            style: TextStyle(
                fontSize: 13.5, fontWeight: FontWeight.w700, color: c.brandInk)),
      ]),
    );
  }

  Widget _warning(SRColors c, IconData icon, String title, String body) => Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
        decoration: BoxDecoration(
          color: c.toneBg[Tone.warning],
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(icon, size: 17, color: c.tone[Tone.warning]),
          const SizedBox(width: 9),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title,
                  style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w700,
                      color: c.tone[Tone.warning])),
              const SizedBox(height: 3),
              Text(body,
                  style: TextStyle(
                      fontSize: 11.5, height: 1.4, color: c.tone[Tone.warning])),
            ]),
          ),
        ]),
      );

  Future<void> _pickSendAt() async {
    final now = DateTime.now();
    final day = await showDatePicker(
      context: context,
      initialDate: _sendAt ?? now.add(const Duration(hours: 1)),
      firstDate: now,
      lastDate: now.add(const Duration(days: 365)),
    );
    if (day == null || !mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_sendAt ?? now.add(const Duration(hours: 1))),
    );
    if (time == null || !mounted) return;

    final chosen = DateTime(day.year, day.month, day.day, time.hour, time.minute);
    if (!chosen.isAfter(now)) {
      _say('That moment has passed — pick one in the future, or send it now.');
      return;
    }
    setState(() => _sendAt = chosen);
  }

  /* ══════════════════ The audience sheet ════════════════════════════════ */

  Future<void> _openAudience() async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      // Wrapped, so the figure the sheet prints follows the recount. The
      // builder runs once; without this the count is frozen at whatever it was
      // when the sheet opened — see `_sheetReach`.
      builder: (_) => ValueListenableBuilder<({int total, bool counting})>(
        valueListenable: _sheetReach,
        builder: (_, reach, _) => _AudienceSheet(
        catalogue: _cat,
        groups: _groups,
        classes: _classes,
        genders: _genders,
        houses: _houses,
        routes: _routes,
        relations: _relations,
        departments: _departments,
        staffRoles: _staffRoles,
        stages: _stages,
        picked: _picked,
        total: reach.total,
        counting: reach.counting,
        onChanged: () {
          setState(() {});
          _recount();
        },
        ),
      ),
    );
    if (!mounted) return;
    setState(() {});
  }

  /* ══════════════════ Page two — the message ════════════════════════════ */

  List<Widget> _write(SRColors c) {
    final cost = smsCost(plainText(_body.text));
    final blocker = _blocker;

    return [
      /* ---- start from a saved notice -------------------------------------
       *
       * Above the subject, because picking one OVERWRITES both fields — a
       * school that typed first and chose second would lose the typing.
       */
      if (_cat.templates.isNotEmpty) ...[
        SRCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const NavChip(
                  icon: Icons.bookmark_border, tone: Tone.neutral, size: 34, radius: 11),
              const SizedBox(width: 10),
              const Expanded(
                child: Text('Start from a saved notice',
                    style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
              ),
            ]),
            const SizedBox(height: 4),
            Text(
                _needsDlt
                    ? 'SMS carries only wording registered on the DLT portal, word '
                        'for word. Picking one replaces the subject and the body.'
                    : 'Picking one replaces the subject and the body.',
                style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
            const SizedBox(height: 10),
            Wrap(spacing: 8, runSpacing: 8, children: [
              _chip(c, 'Write my own', _templateId == null, () {
                setState(() => _templateId = null);
              }),
              for (final template in _cat.templates)
                _chip(
                  c,
                  template.dltTemplateId == null
                      ? template.name
                      : template.common
                          ? '${template.name} · common'
                          : '${template.name} · registered',
                  _templateId == template.id,
                  () => _applyTemplate(template.id),
                  icon: template.dltTemplateId == null ? null : Icons.verified_outlined,
                ),
            ]),
            if (_needsDlt && _template?.dltTemplateId == null) ...[
              const SizedBox(height: 11),
              _warning(
                  c,
                  Icons.gpp_maybe_outlined,
                  'SMS needs a registered notice',
                  _hasRegistered
                      ? 'Pick one of the notices marked “registered” or “common”. An operator '
                          'accepts unregistered text and then drops it, so the send '
                          'would look like it worked.'
                      : 'This school has registered nothing on the DLT portal yet, so '
                          'no text message can legally go out. Everybody reachable in '
                          'the app or by email can still be sent this — the Send panel '
                          'below offers it, and says how many would miss out.'),
            ]
            // Said where the decision was made, so nobody wonders later why no
            // text went out. A dropped channel the sender cannot see is the
            // same silent loss the DLT rule exists to prevent.
            else if (_dropSms) ...[
              const SizedBox(height: 11),
              _warning(
                  c,
                  Icons.sms_failed_outlined,
                  'This one goes without SMS',
                  'Nothing here is registered on the DLT portal. It reaches '
                      'everybody in the app or by email; anybody with only a phone '
                      'number will not get it.'),
            ],
          ]),
        ),
        const SizedBox(height: 12),
      ],

      /* ---- the words --------------------------------------------------- */
      SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _sectionLabel(c, 'Subject',
              hint: 'What a parent sees first, on every channel.'),
          const SizedBox(height: 9),
          TextField(
            controller: _title,
            focusNode: _titleFocus,
            maxLength: 200,
            onChanged: (_) => setState(() {}),
            decoration: _field(c, 'Diwali break — 20 to 24 October', counter: 200),
          ),
          const SizedBox(height: 16),
          _sectionLabel(c, 'The message'),
          const SizedBox(height: 9),
          // The toolbar. It operates on the text field rather than a rich
          // editor, which is why the body is never HTML — the markers below
          // are rendered to HTML for email and STRIPPED for SMS, so nothing a
          // teacher can type becomes markup in a parent's browser.
          Wrap(spacing: 7, runSpacing: 7, children: [
            for (final entry in bodyMarkers.entries)
              _chip(c, entry.value.hint, false, () => _applyMarker(entry.value)),
            _chip(c, 'Insert a name…', false, _openVariables, icon: Icons.data_object),
          ]),
          const SizedBox(height: 10),
          TextField(
            controller: _body,
            focusNode: _bodyFocus,
            minLines: 6,
            maxLines: 16,
            maxLength: 2000,
            onChanged: (_) => setState(() {}),
            decoration: _field(
                c,
                'School is closed from Monday 20 October and reopens on Saturday '
                '25 October…',
                counter: 2000),
          ),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
              child: Text('${_body.text.length} of 2000',
                  style: TextStyle(fontSize: 11, color: c.faint)),
            ),
            if (_needsDlt && cost.parts > 0)
              Pill(
                  '${cost.parts} SMS · ${cost.characters} characters'
                  '${cost.unicode ? ' · unicode' : ''}',
                  tone: cost.parts > 1 ? Tone.warning : Tone.neutral),
          ]),
          if (_needsDlt && cost.unicode) ...[
            const SizedBox(height: 9),
            Text(
                'A character outside the plain GSM set — a ₹ sign or a curly quote '
                'pasted in — cuts an SMS from 160 characters to 70, so the school '
                'pays for more messages.',
                style: TextStyle(fontSize: 11.5, height: 1.4, color: c.tone[Tone.warning])),
          ],
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              child: BrandButton('Preview', ghost: true, icon: Icons.visibility_outlined,
                  onTap: () {
                if (_body.text.trim().isEmpty) {
                  _say('Write something to preview first');
                  return;
                }
                _openPreview();
              }),
            ),
          ]),
        ]),
      ),
      const SizedBox(height: 12),

      /* ---- attachments -------------------------------------------------- */
      SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const NavChip(
                icon: Icons.attach_file, tone: Tone.neutral, size: 34, radius: 11),
            const SizedBox(width: 10),
            const Expanded(
              child: Text('Files',
                  style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
            ),
            Text('${_files.length} of 5', style: TextStyle(fontSize: 11.5, color: c.faint)),
          ]),
          const SizedBox(height: 4),
          Text(
              'They travel with the email and sit on the notice for a family to '
              'open. An SMS carries none — it is 160 characters of text and '
              'nothing else.',
              style: TextStyle(fontSize: 11.5, height: 1.4, color: c.faint)),
          if (_files.isNotEmpty) ...[
            const SizedBox(height: 11),
            for (final file in _files)
              Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: Row(children: [
                  Icon(Icons.insert_drive_file_outlined, size: 16, color: c.muted),
                  const SizedBox(width: 9),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(file.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                              fontSize: 12.5, fontWeight: FontWeight.w600)),
                      Text(_size(file.size),
                          style: TextStyle(fontSize: 11, color: c.faint)),
                    ]),
                  ),
                  GestureDetector(
                    onTap: () async {
                      setState(() => _files.remove(file));
                      await Comms.removeAttachment(file.path);
                    },
                    behavior: HitTestBehavior.opaque,
                    child: Padding(
                      padding: const EdgeInsets.all(4),
                      child: Icon(Icons.close, size: 15, color: c.muted),
                    ),
                  ),
                ]),
              ),
          ],
          if (_uploadError != null) ...[
            const SizedBox(height: 9),
            Text(_uploadError!,
                style: TextStyle(
                    fontSize: 11.5, height: 1.4, color: c.tone[Tone.destructive])),
          ],
          const SizedBox(height: 11),
          BrandButton(_uploading ? 'Uploading…' : 'Attach a file',
              ghost: true, icon: Icons.upload_file, onTap: _uploading ? null : _attach),
        ]),
      ),
      const SizedBox(height: 12),

      /* ---- the tag ------------------------------------------------------
       *
       * ── Why this is open and urgency is not ─────────────────────────────
       * They used to share a collapsed panel headed "Urgency and filing", on
       * the reasoning that both are rare and a form asking eight questions to
       * send a holiday notice is one nobody finishes. Half of that was right.
       *
       * Urgency really is rare, and it decides where a message sits in a queue
       * the school has already filled — nothing a sender usually needs to
       * think about. The tag is not rare at all: it is the one thing that
       * makes a mailbox searchable six months later, both filters in the app
       * read it, and it was invisible behind a chevron nobody tapped. So
       * nothing in any tenant was ever tagged, and the filter that exists to
       * read it had nothing to read.
       *
       * A row of chips costs one tap to ignore.
       */
      SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const NavChip(
                icon: Icons.sell_outlined, tone: Tone.brand, size: 34, radius: 11),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Tag it',
                    style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                Text(
                    _tag.text.trim().isEmpty
                        ? 'So it can be found again. Optional.'
                        : 'Filed under ${_tag.text.trim()}',
                    style: TextStyle(fontSize: 11.5, color: c.muted)),
              ]),
            ),
          ]),
          const SizedBox(height: 12),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final tag in tagPresets)
              _chip(c, tag, _tag.text.trim() == tag,
                  () => setState(() => _tag.text = _tag.text.trim() == tag ? '' : tag)),
          ]),
          const SizedBox(height: 10),
          TextField(
            controller: _tag,
            maxLength: 60,
            onChanged: (_) => setState(() {}),
            decoration: _field(c, 'Or a word of your own', counter: 60),
          ),
        ]),
      ),
      const SizedBox(height: 12),

      /* ---- urgency ------------------------------------------------------
       *
       * Shut until somebody wants it. It changes a queue position and nothing
       * else — not whether a message is sent, not who gets it.
       */
      SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          GestureDetector(
            onTap: () => setState(() => _filingOpen = !_filingOpen),
            behavior: HitTestBehavior.opaque,
            child: Row(children: [
              const NavChip(
                  icon: Icons.bolt_outlined, tone: Tone.neutral, size: 34, radius: 11),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('How urgent',
                      style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                  Text(
                      _priority == 'normal'
                          ? 'Normal'
                          : _priority == 'low'
                              ? 'Low'
                              : 'High',
                      style: TextStyle(fontSize: 11.5, color: c.muted)),
                ]),
              ),
              Icon(_filingOpen ? Icons.expand_less : Icons.expand_more,
                  size: 20, color: c.muted),
            ]),
          ),
          if (_filingOpen) ...[
            const SizedBox(height: 12),
            Text(
                'Decides where it sits in a queue the school has already filled '
                '— not whether it is sent.',
                style: TextStyle(fontSize: 11.5, height: 1.35, color: c.faint)),
            const SizedBox(height: 10),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final p in ['low', 'normal', 'high'])
                _chip(c, p == 'normal' ? 'Normal' : (p == 'low' ? 'Low' : 'High'),
                    _priority == p, () => setState(() => _priority = p)),
            ]),
          ],
        ]),
      ),
      const SizedBox(height: 14),

      /* ---- the send ----------------------------------------------------- */
      SRCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _reviewRow(c, 'To',
              _groups.isEmpty
                  ? 'Nobody yet'
                  : '${_reach.total} ${_reach.total == 1 ? 'person' : 'people'} · '
                      '${_groups.map((k) => segmentTitles[k] ?? k).join(', ')}'),
          _reviewRow(c, 'By',
              _carriers.isEmpty
                  ? 'Nothing ticked'
                  : _carriers.map((ch) => channelLabels[ch] ?? ch).join(' → ')),
          _reviewRow(
              c,
              'When',
              _sendAt != null
                  ? _when(_sendAt!)
                  : _noticeOnly
                      ? 'Straight away'
                      : 'Within the minute'),
          if (_needsDlt)
            _reviewRow(c, 'SMS', '${cost.parts} per person · ${cost.characters} characters'),
          if (_files.isNotEmpty)
            _reviewRow(c, 'Files', '${_files.length} attached'),
          if (_needsApproval)
            _reviewRow(c, 'Approval', 'Goes to the school’s approver first'),
          const SizedBox(height: 12),
          if (blocker != null) ...[
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
              decoration: BoxDecoration(
                color: c.toneBg[Tone.warning],
                borderRadius: BorderRadius.circular(12),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Icon(Icons.info_outline, size: 17, color: c.tone[Tone.warning]),
                  const SizedBox(width: 9),
                  Expanded(
                    child: Text(blocker.message,
                        style: TextStyle(
                            fontSize: 12.5, height: 1.4, color: c.tone[Tone.warning])),
                  ),
                ]),
                const SizedBox(height: 9),
                GestureDetector(
                  onTap: blocker.fix,
                  behavior: HitTestBehavior.opaque,
                  child: Row(children: [
                    Text(blocker.cta,
                        style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: c.tone[Tone.warning],
                            decoration: TextDecoration.underline,
                            decorationColor: c.tone[Tone.warning])),
                    const SizedBox(width: 4),
                    Icon(Icons.arrow_forward, size: 13, color: c.tone[Tone.warning]),
                  ]),
                ),
                // The second way out, where there is one. Quieter than the
                // first because it costs somebody the message — but present,
                // because a sender with no usable registration is otherwise
                // stuck on a screen that only tells them to try harder.
                if (blocker.alt != null) ...[
                  const SizedBox(height: 7),
                  GestureDetector(
                    onTap: blocker.onAlt,
                    behavior: HitTestBehavior.opaque,
                    child: Row(children: [
                      Expanded(
                        child: Text(blocker.alt!,
                            style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: c.tone[Tone.warning],
                                decoration: TextDecoration.underline,
                                decorationColor:
                                    c.tone[Tone.warning]!.withValues(alpha: 0.5))),
                      ),
                      const SizedBox(width: 4),
                      Icon(Icons.arrow_forward,
                          size: 12, color: c.tone[Tone.warning]),
                    ]),
                  ),
                ],
              ]),
            ),
            const SizedBox(height: 12),
          ],
          BrandButton(
            _saving
                ? 'Working…'
                : _needsApproval
                    ? 'Send for approval'
                    : _sendAt != null
                        ? 'Schedule it'
                        : 'Send it',
            icon: _needsApproval ? Icons.how_to_reg_outlined : Icons.send,
            onTap: _canSend && !_saving ? _confirmSend : null,
          ),
          const SizedBox(height: 8),
          BrandButton('Keep it as a draft',
              ghost: true,
              icon: Icons.save_outlined,
              onTap: _saving ? null : () => _commit(sendNow: false, draft: true)),
          const SizedBox(height: 8),
          BrandButton('Back to who and how',
              ghost: true,
              icon: Icons.arrow_back,
              onTap: () => setState(() => _page = 1)),
        ]),
      ),
    ];
  }

  Widget _reviewRow(SRColors c, String label, String value) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(
            width: 62,
            child: Text(label, style: TextStyle(fontSize: 11.5, color: c.faint)),
          ),
          Expanded(
            child: Text(value,
                style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
          ),
        ]),
      );

  static String _size(int bytes) {
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).round()} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  /// One last look before the money is spent.
  ///
  /// A campaign is irreversible in the way a saved record is not: a thousand
  /// families have read it. So the figure and the channels are said back in a
  /// sentence somebody has to agree to.
  Future<void> _confirmSend() async {
    final carriers = _carriers;
    final covered = _reach.reachableBy(carriers);
    final cost = smsCost(plainText(_body.text));

    /*
      How many numbers are actually TEXTED — not how many are dialable.

      This sheet is the last screen before the money is spent and it quoted
      `_reach.sms.reachable`, the raw count of everybody with a mobile number.
      In smart mode that is the wrong figure by an order of magnitude: the
      cascade is push → email → SMS, so the text goes only to the people with
      neither a device nor an address. The sheet said "to 212 numbers" for a
      send that would text fourteen families, and a head teacher reading that
      declines a send that costs almost nothing.

      `_smsOnly` is the figure the file already computes for the blocker's
      "$who will miss it" sentence — `smartSms` in smart mode, the plain
      reachable count when SMS was ticked by hand. One getter, so the warning
      and the bill cannot disagree.
    */
    final texted = _smsOnly;

    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        final c = ctx.sr;
        return AlertDialog(
          backgroundColor: c.card,
          title: Text(
              _needsApproval
                  ? 'Send it for approval?'
                  : _sendAt != null
                      ? 'Schedule it?'
                      : 'Send it now?',
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(
                _needsApproval
                    ? 'It waits in the approvals queue. Nothing is sent until '
                        'somebody signs it off, and then it is yours to send.'
                    : _sendAt != null
                        ? 'It goes out at ${_when(_sendAt!)} to $covered of '
                            '${_reach.total}, by '
                            '${carriers.map((ch) => channelLabels[ch] ?? ch).join(' → ')}.'
                        : _noticeOnly
                            // No figure. A board is not handed to anybody, so
                            // "reaches 19 of 23" would be a claim about
                            // readership that nothing here can make.
                            ? 'It goes on the notice board for '
                                '${_reach.total} ${_reach.total == 1 ? 'person' : 'people'} '
                                'to read. Nothing is texted or emailed.'
                            : 'It reaches $covered of ${_reach.total}, by '
                                '${carriers.map((ch) => channelLabels[ch] ?? ch).join(' → ')}, '
                                'and starts going out within the minute.',
                style: TextStyle(fontSize: 13, height: 1.45, color: c.muted)),
            if (!_needsApproval &&
                carriers.contains('sms') &&
                cost.parts > 0 &&
                texted > 0) ...[
              const SizedBox(height: 11),
              Text(
                  'SMS is charged per message: ${cost.parts} '
                  '${cost.parts == 1 ? 'message' : 'messages'} each, to '
                  '$texted ${texted == 1 ? 'number' : 'numbers'}'
                  '${_mode == 'smart' ? ' — the people a push or an e-mail '
                      'cannot reach' : ''}.',
                  style: TextStyle(
                      fontSize: 12.5, height: 1.4, color: c.tone[Tone.warning])),
            ],
          ]),
          actions: [
            TextButton(
                onPressed: () => Navigator.of(ctx).pop(false),
                child: const Text('Not yet')),
            TextButton(
                onPressed: () => Navigator.of(ctx).pop(true),
                child: Text(_needsApproval ? 'Send for approval' : 'Yes, send it')),
          ],
        );
      },
    );

    if (go != true || !mounted) return;
    await _commit(sendNow: _sendAt == null, draft: false);
  }

  /* ---- the sheets ------------------------------------------------------ */

  Future<void> _openVariables() async {
    final token = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => const _VariableSheet(),
    );
    if (token != null) _insertToken(token);
  }

  Future<void> _openPreview() async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _PreviewSheet(
        title: _title.text,
        body: _body.text,
        channels: _carriers,
        school: AppState.I.liveSchoolName ?? AppState.I.schoolName,
        files: _files,
      ),
    );
  }
}

/* ══════════════════════════ The audience sheet ════════════════════════════ */

/// Who it goes to, asked once.
///
/// A sheet rather than the web's popover, and a tall one: the five groups and
/// eight facet rows are taller than any phone, so it scrolls inside itself
/// with the count and Done pinned where a thumb can reach them. A panel that
/// overflows puts the way out somewhere nobody can get to.
class _AudienceSheet extends StatefulWidget {
  const _AudienceSheet({
    required this.catalogue,
    required this.groups,
    required this.classes,
    required this.genders,
    required this.houses,
    required this.routes,
    required this.relations,
    required this.departments,
    required this.staffRoles,
    required this.stages,
    required this.picked,
    required this.total,
    required this.counting,
    required this.onChanged,
  });

  final CommsCatalogue catalogue;
  // Mutated in place and reported with `onChanged`, so the composer stays the
  // single owner of the audience: a sheet that returned a new object would
  // leave the two free to disagree about what is chosen while it is open.
  final List<String> groups, classes, genders, houses, routes;
  final List<String> relations, departments, staffRoles, stages;
  final Map<String, List<PersonHit>> picked;
  final int total;
  final bool counting;
  final VoidCallback onChanged;

  @override
  State<_AudienceSheet> createState() => _AudienceSheetState();
}

class _AudienceSheetState extends State<_AudienceSheet> {
  /// Which class's sections are open. A school with forty sections cannot
  /// have them all on screen, and a section is only ever chosen after its
  /// class has been found.
  final _expanded = <String>{};

  void _toggle(List<String> list, String value) {
    setState(() => list.contains(value) ? list.remove(value) : list.add(value));
    widget.onChanged();
  }

  bool get _hasParents => widget.groups.contains('parents');
  bool get _hasStaff => widget.groups.contains('staff');
  bool get _hasStudents => widget.groups.contains('students');
  bool get _hasApplicants => widget.groups.contains('applicants');

  /// Whether any chosen group can be narrowed by a child's world.
  bool get _studentShaped => _hasParents || _hasStudents;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final cat = widget.catalogue;

    return Container(
      height: MediaQuery.of(context).size.height * 0.9,
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(children: [
        const SizedBox(height: 10),
        Container(
          width: 38,
          height: 4,
          decoration:
              BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
        ),
        const SizedBox(height: 14),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Who gets this?',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                Text('A group, narrowed if you need to.',
                    style: TextStyle(fontSize: 12, color: c.muted)),
              ]),
            ),
            if (widget.counting)
              const SizedBox(
                  width: 15, height: 15, child: CircularProgressIndicator(strokeWidth: 2))
            else if (widget.groups.isNotEmpty)
              Pill('${widget.total}', tone: Tone.brand),
          ]),
        ),
        const SizedBox(height: 14),
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
            children: [
              /* ---- the groups ------------------------------------------- */
              _sectionLabel(c, 'The group'),
              const SizedBox(height: 9),
              for (final kind in segmentKinds)
                _groupRow(c, kind),

              if (widget.groups.isEmpty) ...[
                const SizedBox(height: 14),
                Text(
                    'Pick a group and the ways to narrow it appear here — the class, '
                    'the bus, the department, or people by name.',
                    style: TextStyle(fontSize: 12, height: 1.45, color: c.faint)),
              ],

              /* ---- the shared facets ------------------------------------ */
              if (_studentShaped && cat.students.isNotEmpty) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'Class',
                    hint: _hasParents && !_hasStudents
                        ? 'The parents of the children in it.'
                        : 'Tap a class to pick its sections instead.'),
                const SizedBox(height: 9),
                for (final klass in cat.students) _classRow(c, klass),
              ],

              if (widget.groups.any(genderedKinds.contains)) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'Boys or girls',
                    hint: _hasParents
                        ? 'For parents this means the child’s, not their own.'
                        : null),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  _chip(c, 'Male', widget.genders.contains('M'),
                      () => _toggle(widget.genders, 'M')),
                  _chip(c, 'Female', widget.genders.contains('F'),
                      () => _toggle(widget.genders, 'F')),
                ]),
              ],

              if (_studentShaped && cat.houses.isNotEmpty) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'House'),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final house in cat.houses)
                    _chip(c, house.label, widget.houses.contains(house.id),
                        () => _toggle(widget.houses, house.id)),
                ]),
              ],

              if ((_studentShaped || _hasStaff) && cat.routes.isNotEmpty) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'Bus route',
                    hint: 'Whoever rides it today — a ride that ended in April is '
                        'not counted.'),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final route in cat.routes)
                    _chip(c, route.label, widget.routes.contains(route.id),
                        () => _toggle(widget.routes, route.id)),
                ]),
              ],

              /* ---- the facets that belong to one group ------------------ */
              if (_hasParents) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'Which parent',
                    hint: 'Left alone, every guardian on the child’s record hears it.'),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final relation in cat.parents)
                    _chip(c, relation.label, widget.relations.contains(relation.id),
                        () => _toggle(widget.relations, relation.id)),
                ]),
              ],

              if (_hasStaff && cat.staff.isNotEmpty) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'Department'),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final department in cat.staff)
                    _chip(c, department.label, widget.departments.contains(department.id),
                        () => _toggle(widget.departments, department.id)),
                ]),
              ],

              if (_hasStaff && cat.roles.isNotEmpty) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'Role',
                    hint: 'So "every class teacher" can be addressed without knowing '
                        'which departments they sit in.'),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final role in cat.roles)
                    _chip(c, role.label, widget.staffRoles.contains(role.id),
                        () => _toggle(widget.staffRoles, role.id)),
                ]),
              ],

              if (_hasApplicants && cat.applicants.isNotEmpty) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'Admission stage'),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final stage in cat.applicants)
                    _chip(c, stage.label, widget.stages.contains(stage.id),
                        () => _toggle(widget.stages, stage.id)),
                ]),
              ],

              /* ---- people by name --------------------------------------- */
              if (widget.groups.isNotEmpty) ...[
                const SizedBox(height: 20),
                _sectionLabel(c, 'Or name them',
                    hint: 'Naming people wins: a group with names on it addresses '
                        'exactly those, and the filters above stop applying to it.'),
                const SizedBox(height: 9),
                for (final kind in widget.groups)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(children: [
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(segmentTitles[kind] ?? kind,
                              style: const TextStyle(
                                  fontSize: 12.5, fontWeight: FontWeight.w600)),
                          Text(
                              (widget.picked[kind] ?? const []).isEmpty
                                  ? 'Nobody named — the whole group, narrowed above'
                                  : '${widget.picked[kind]!.length} named',
                              style: TextStyle(fontSize: 11, color: c.faint)),
                        ]),
                      ),
                      _chip(c, 'Search', false, () => _openPeople(kind),
                          icon: Icons.person_search_outlined),
                    ]),
                  ),
              ],
              const SizedBox(height: 10),
            ],
          ),
        ),
        Padding(
          padding: EdgeInsets.fromLTRB(
              20, 8, 20, 14 + MediaQuery.of(context).viewInsets.bottom),
          child: BrandButton(
              widget.groups.isEmpty
                  ? 'Pick a group first'
                  : 'Done — ${widget.total} ${widget.total == 1 ? 'person' : 'people'}',
              icon: Icons.check,
              onTap: widget.groups.isEmpty ? null : () => Navigator.of(context).pop()),
        ),
      ]),
    );
  }

  Widget _groupRow(SRColors c, String kind) {
    final on = widget.groups.contains(kind);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: GestureDetector(
        onTap: () {
          setState(() {
            if (on) {
              widget.groups.remove(kind);
              widget.picked.remove(kind);
            } else {
              widget.groups.add(kind);
            }
          });
          widget.onChanged();
        },
        behavior: HitTestBehavior.opaque,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
          decoration: BoxDecoration(
            color: on ? c.toneBg[Tone.brand] : c.canvas,
            borderRadius: BorderRadius.circular(13),
            border: Border.all(color: on ? c.brandSolid : c.hairline, width: 1.5),
          ),
          child: Row(children: [
            Icon(on ? Icons.check_circle : Icons.circle_outlined,
                size: 18, color: on ? c.brandInk : c.faint),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(segmentTitles[kind] ?? kind,
                    style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w600,
                        color: on ? c.brandInk : c.ink)),
                Text(segmentHints[kind] ?? '',
                    style: TextStyle(fontSize: 11.5, color: on ? c.brandInk : c.faint)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }

  Widget _classRow(SRColors c, CommsOption klass) {
    final chosen = widget.classes.contains(klass.id);
    final open = _expanded.contains(klass.id);
    final chosenSections =
        klass.children.where((s) => widget.classes.contains(s.id)).length;

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Padding(
        padding: const EdgeInsets.only(bottom: 7),
        child: Row(children: [
          Expanded(
            child: GestureDetector(
              onTap: () => _toggle(widget.classes, klass.id),
              behavior: HitTestBehavior.opaque,
              child: Row(children: [
                Icon(chosen ? Icons.check_box : Icons.check_box_outline_blank,
                    size: 18, color: chosen ? c.brandInk : c.faint),
                const SizedBox(width: 9),
                Expanded(
                  child: Text(klass.label,
                      style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: chosen ? c.brandInk : c.ink)),
                ),
                if (chosenSections > 0 && !chosen)
                  Text('$chosenSections of ${klass.children.length}',
                      style: TextStyle(fontSize: 11, color: c.faint)),
              ]),
            ),
          ),
          if (klass.children.isNotEmpty)
            GestureDetector(
              onTap: () => setState(
                  () => open ? _expanded.remove(klass.id) : _expanded.add(klass.id)),
              behavior: HitTestBehavior.opaque,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                child: Icon(open ? Icons.expand_less : Icons.expand_more,
                    size: 19, color: c.muted),
              ),
            ),
        ]),
      ),
      if (open && klass.children.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(left: 27, bottom: 9),
          child: Wrap(spacing: 8, runSpacing: 8, children: [
            for (final section in klass.children)
              _chip(
                  c,
                  // The class name is already above it; the section's own
                  // letter is the only new information on a 390px row.
                  section.label.split(' · ').last,
                  widget.classes.contains(section.id),
                  () => _toggle(widget.classes, section.id)),
          ]),
        ),
    ]);
  }

  Future<void> _openPeople(String kind) async {
    final result = await showModalBottomSheet<List<PersonHit>>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => _PeopleSheet(
        kind: kind,
        already: widget.picked[kind] ?? const [],
      ),
    );
    if (result == null || !mounted) return;
    setState(() {
      if (result.isEmpty) {
        widget.picked.remove(kind);
      } else {
        widget.picked[kind] = result;
      }
    });
    widget.onChanged();
  }
}

/* ══════════════════════════ Naming people ═════════════════════════════════ */

/// Find people to address individually.
///
/// A search and not a list: sending the whole roll to the phone so a dropdown
/// can filter it is a payload nobody reads and a leak of every child's name
/// into a screen that needed five.
class _PeopleSheet extends StatefulWidget {
  const _PeopleSheet({required this.kind, required this.already});
  final String kind;
  final List<PersonHit> already;

  @override
  State<_PeopleSheet> createState() => _PeopleSheetState();
}

class _PeopleSheetState extends State<_PeopleSheet> {
  final _query = TextEditingController();
  late List<PersonHit> _chosen;
  List<PersonHit> _hits = const [];
  bool _searching = true;

  /// Which search the results on screen belong to. Keystrokes outrun a
  /// network, and a late answer to "Aa" landing under "Aarav" is a list that
  /// does not match the box it is under.
  int _token = 0;

  @override
  void initState() {
    super.initState();
    _chosen = [...widget.already];
    _search('');
  }

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _search(String query) async {
    final token = ++_token;
    setState(() => _searching = true);
    final hits = await Comms.searchPeople(widget.kind, query);
    if (!mounted || token != _token) return;
    setState(() {
      _hits = hits;
      _searching = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final chosenIds = {for (final p in _chosen) p.id};

    return Container(
      height: MediaQuery.of(context).size.height * 0.85,
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(children: [
        const SizedBox(height: 10),
        Container(
          width: 38,
          height: 4,
          decoration:
              BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
        ),
        const SizedBox(height: 14),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Name ${(segmentTitles[widget.kind] ?? widget.kind).toLowerCase()}',
                style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(
                'Anybody named here is addressed exactly — the class and gender '
                'filters stop applying to this group.',
                style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
            const SizedBox(height: 12),
            TextField(
              controller: _query,
              autofocus: false,
              onChanged: _search,
              decoration: _field(c, 'Type a name'),
            ),
          ]),
        ),
        const SizedBox(height: 12),
        if (_chosen.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
            child: Wrap(spacing: 7, runSpacing: 7, children: [
              for (final person in _chosen)
                _pickedChip(c, person.name,
                    () => setState(() => _chosen.removeWhere((p) => p.id == person.id))),
            ]),
          ),
        Expanded(
          child: _searching && _hits.isEmpty
              ? const Center(child: CircularProgressIndicator())
              : _hits.isEmpty
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(28),
                        child: Text(
                            _query.text.trim().isEmpty
                                ? 'Nobody is on this list yet.'
                                : 'No ${(segmentTitles[widget.kind] ?? '').toLowerCase()} '
                                    'matched “${_query.text.trim()}”.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 12.5, color: c.muted)),
                      ),
                    )
                  : ListView.builder(
                      padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
                      itemCount: _hits.length,
                      itemBuilder: (_, i) {
                        final person = _hits[i];
                        final on = chosenIds.contains(person.id);
                        return GestureDetector(
                          onTap: () => setState(() {
                            on
                                ? _chosen.removeWhere((p) => p.id == person.id)
                                : _chosen.add(person);
                          }),
                          behavior: HitTestBehavior.opaque,
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 9),
                            child: Row(children: [
                              Icon(on ? Icons.check_circle : Icons.circle_outlined,
                                  size: 18, color: on ? c.brandInk : c.faint),
                              const SizedBox(width: 11),
                              Expanded(
                                child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(person.name,
                                          style: const TextStyle(
                                              fontSize: 13,
                                              fontWeight: FontWeight.w600)),
                                      if (person.detail != null)
                                        Text(person.detail!,
                                            style: TextStyle(
                                                fontSize: 11.5, color: c.muted)),
                                    ]),
                              ),
                            ]),
                          ),
                        );
                      },
                    ),
        ),
        Padding(
          padding: EdgeInsets.fromLTRB(
              20, 8, 20, 14 + MediaQuery.of(context).viewInsets.bottom),
          child: Row(children: [
            Expanded(
              child: BrandButton('Done', icon: Icons.check,
                  onTap: () => Navigator.of(context).pop(_chosen)),
            ),
          ]),
        ),
      ]),
    );
  }
}

/* ══════════════════════════ The variables sheet ═══════════════════════════ */

class _VariableSheet extends StatelessWidget {
  const _VariableSheet();

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Container(
      constraints:
          BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.8),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        const SizedBox(height: 10),
        Container(
          width: 38,
          height: 4,
          decoration:
              BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
        ),
        const SizedBox(height: 14),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Fill in a name',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(
                'Each of these is replaced per person as the message goes out, so '
                'one notice reads as four hundred.',
                style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
          ]),
        ),
        const SizedBox(height: 14),
        Flexible(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
            children: [
              for (final group in variableGroups) ...[
                _sectionLabel(c, group.$1, hint: group.$2),
                const SizedBox(height: 9),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final item in group.$3)
                    _chip(c, item.$2, false, () => Navigator.of(context).pop(item.$1)),
                ]),
                const SizedBox(height: 18),
              ],
            ],
          ),
        ),
      ]),
    );
  }
}

/* ══════════════════════════ The preview sheet ═════════════════════════════ */

/// What each channel actually puts in front of somebody.
///
/// The markers read one way in an email and another on a phone, and the thing
/// that catches a mistake is seeing the SMS: it is the plain text, stripped,
/// and it is what the school is charged for.
class _PreviewSheet extends StatelessWidget {
  const _PreviewSheet({
    required this.title,
    required this.body,
    required this.channels,
    required this.school,
    required this.files,
  });

  final String title, body, school;
  final List<String> channels;
  final List<CommsAttachment> files;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    final plain = plainText(body);
    // Nothing ticked yet is still worth previewing: the notice board is what
    // every campaign looks like before a carrier is chosen.
    final shown = channels.isEmpty ? ['notice'] : channels;

    return Container(
      constraints:
          BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
      decoration: BoxDecoration(
        color: c.card,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
      ),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        const SizedBox(height: 10),
        Container(
          width: 38,
          height: 4,
          decoration:
              BoxDecoration(color: c.hairline, borderRadius: BorderRadius.circular(99)),
        ),
        const SizedBox(height: 14),
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 20),
          child: Align(
            alignment: Alignment.centerLeft,
            child: Text('How it arrives',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          ),
        ),
        const SizedBox(height: 14),
        Flexible(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
            children: [
              for (final channel in shown) ...[
                Row(children: [
                  Icon(_channelIcon(channel), size: 15, color: c.muted),
                  const SizedBox(width: 7),
                  Text(channelLabels[channel] ?? channel,
                      style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 0.3,
                          color: c.muted)),
                ]),
                const SizedBox(height: 8),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(13),
                  decoration: BoxDecoration(
                    color: c.canvas,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: c.hairline),
                  ),
                  child: switch (channel) {
                    // A text message is the plain text and nothing else: no
                    // subject line, no files, and the school's name prefixed
                    // the way the gateway sends it.
                    'sms' || 'whatsapp' => Text(
                        '$plain\n\n— $school',
                        style: const TextStyle(
                            fontSize: 12.5, height: 1.5, fontFamily: 'monospace'),
                      ),
                    // A notification has room for a line and a half.
                    'push' => Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(title.trim().isEmpty ? 'No subject yet' : title,
                              style: const TextStyle(
                                  fontSize: 13, fontWeight: FontWeight.w700)),
                          const SizedBox(height: 3),
                          Text(plain,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                  fontSize: 12.5, height: 1.4, color: c.muted)),
                        ],
                      ),
                    _ => Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(title.trim().isEmpty ? 'No subject yet' : title,
                              style: const TextStyle(
                                  fontSize: 14.5, fontWeight: FontWeight.w700)),
                          const SizedBox(height: 7),
                          // The markers rendered as a reader sees them. Not
                          // HTML — a phone preview of an email body is the
                          // same words with the same emphasis, and building a
                          // second renderer here is a second thing to drift.
                          _Formatted(body: body),
                          if (files.isNotEmpty && channel == 'email') ...[
                            const SizedBox(height: 10),
                            for (final file in files)
                              Row(children: [
                                Icon(Icons.attach_file, size: 13, color: c.muted),
                                const SizedBox(width: 5),
                                Expanded(
                                  child: Text(file.name,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style:
                                          TextStyle(fontSize: 11.5, color: c.muted)),
                                ),
                              ]),
                          ],
                          const SizedBox(height: 9),
                          Text('— $school',
                              style: TextStyle(fontSize: 11.5, color: c.faint)),
                        ],
                      ),
                  },
                ),
                const SizedBox(height: 18),
              ],
            ],
          ),
        ),
      ]),
    );
  }
}

/// The markers, as emphasis rather than as braces.
///
/// Deliberately small: bold, italic, a heading, and bullets. The grammar
/// stops where legibility as plain text stops, because the body is also an
/// SMS — so there is never anything here that cannot be shown as a `TextSpan`.
class _Formatted extends StatelessWidget {
  const _Formatted({required this.body});
  final String body;

  @override
  Widget build(BuildContext context) {
    final c = context.sr;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final line in body.split('\n'))
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: _line(c, line),
          ),
      ],
    );
  }

  Widget _line(SRColors c, String raw) {
    if (raw.trim().isEmpty) return const SizedBox(height: 4);

    var line = raw;
    var size = 12.5;
    var weight = FontWeight.w400;
    var indent = 0.0;

    final heading = RegExp(r'^#{1,3}\s+(.*)$').firstMatch(line);
    if (heading != null) {
      line = heading.group(1)!;
      size = 13.5;
      weight = FontWeight.w700;
    }

    final bullet = RegExp(r'^[-*]\s+(.*)$').firstMatch(line);
    if (bullet != null) {
      line = '•  ${bullet.group(1)!}';
      indent = 6;
    }

    return Padding(
      padding: EdgeInsets.only(left: indent),
      child: Text.rich(
        TextSpan(children: _spans(c, line)),
        style: TextStyle(fontSize: size, height: 1.45, fontWeight: weight, color: c.ink),
      ),
    );
  }

  /// Bold, italic and links, in one pass over the line.
  List<TextSpan> _spans(SRColors c, String line) {
    final pattern = RegExp(r'\*\*([^*\n]+)\*\*|_([^_\n]+)_|\[([^\]\n]+)\]\(([^)\s]+)\)');
    final spans = <TextSpan>[];
    var at = 0;

    for (final match in pattern.allMatches(line)) {
      if (match.start > at) spans.add(TextSpan(text: line.substring(at, match.start)));
      if (match.group(1) != null) {
        spans.add(TextSpan(
            text: match.group(1),
            style: const TextStyle(fontWeight: FontWeight.w700)));
      } else if (match.group(2) != null) {
        spans.add(TextSpan(
            text: match.group(2), style: const TextStyle(fontStyle: FontStyle.italic)));
      } else {
        spans.add(TextSpan(
            text: match.group(3),
            style: TextStyle(
                color: c.brandInk,
                decoration: TextDecoration.underline,
                decorationColor: c.brandInk)));
      }
      at = match.end;
    }
    if (at < line.length) spans.add(TextSpan(text: line.substring(at)));
    return spans;
  }
}
