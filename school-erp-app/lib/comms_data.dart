/// The campaign composer, as the database actually holds it.
///
/// ── Why this file exists ──────────────────────────────────────────────────
/// `/staff/comms` listed three hard-coded campaigns ("Diwali break notice ·
/// Sent · 404 delivered") in every school in the estate, and its one button
/// said *Composer — not built yet*. So a head teacher standing in a corridor
/// who needed a notice out by lunchtime had to go and find a computer.
///
/// Everything below is the web composer's own answer to the same questions,
/// asked with the same hands. `/communication/compose` runs `createClient()`
/// as the signed-in user and is subject to RLS; this client carries the same
/// person's JWT, so the reads and the write are the same statements.
///
/// ── How a message actually goes out from a phone ──────────────────────────
/// The web presses Send and `sendCommunication()` resolves the audience and
/// queues every message inside the request. That is a *server action* — it
/// needs the Node process, and this app has no Node process: it speaks to
/// PostgREST and nothing else (there is no API base URL anywhere in the
/// Flutter source, deliberately).
///
/// It does not need one. `communications.scheduled_for` is swept **every
/// minute** by `sweep-campaigns` (0511 → `/api/communication/dispatch`), and
/// that sweep claims the row, resolves the segments with the same
/// `resolveSegments()` the web uses, and hands every message to the same
/// outbox. So "send now" here means *due now*: the row is written with
/// `scheduled_for = now()`, and the identical server code picks it up within
/// the minute. One delivery engine, not two.
///
/// Verified against the live project on 2026-11-20: a probe campaign written
/// straight into `communications` with `scheduled_for = now()` was claimed
/// 15 seconds later and resolved by the route, which stamped the correct
/// refusal on it. Nothing about that path is particular to the browser.
///
/// ── What that costs, and what is said about it ────────────────────────────
/// Up to sixty seconds between the tap and the first message. The screen says
/// "going out within the minute" rather than "Sent", because the one thing a
/// sender must never be told is that four hundred families have heard
/// something they have not. The campaign row then fills in its own counts as
/// the drain works, and the list reads them.
///
/// ── Why approval is applied HERE and not left to the sweep ────────────────
/// The sweep sends whatever is due; it does not ask whether the school reads
/// its messages first. `sendCommunication()` is where that question is asked
/// on the web, so this file asks it too, from the same
/// `communication_approval_settings` row and by the same rule
/// (`messageNeedsApproval`). A campaign that needs signing off is written
/// `pending`, KEEPING the minute its author chose — and `guard_communication_
/// send` refuses the send anyway if this file ever gets it wrong.
///
/// The date used to be dropped here, because `claim_due_campaigns` (0511) has
/// no approval predicate and a dated pending row would have gone out at its
/// minute with the approver still asleep. That hole is closed at the sweep
/// itself now: `/api/communication/dispatch` refuses a `pending` or `rejected`
/// row before any branch of it runs, writes the sentence explaining why onto
/// the row, and keeps its claim — and `approve` below releases both, which is
/// what puts the campaign back in front of the sweep. So the minute no longer
/// has to be the price of asking for a signature, and the web keeps it too
/// (`composeCommunication`). A school that composes on the phone and approves
/// in a browser now gets ONE answer about when its campaign goes out.
library;

import 'dart:typed_data' show Uint8List;

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:supabase_flutter/supabase_flutter.dart';

import 'app_state.dart';
import 'portal_data.dart' show isSchoolToday;

/* -------------------------------------------------------------------------- */
/* Small readers                                                              */
/* -------------------------------------------------------------------------- */

String _str(Object? v) => (v ?? '').toString();

String? _strOrNull(Object? v) {
  final s = (v ?? '').toString().trim();
  return s.isEmpty ? null : s;
}

int _intOr(Object? v, int fallback) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse(_str(v)) ?? fallback;
}

/// `in.(…)` has a URL to fit into, so every read that carries a list of ids
/// walks it in slices. Mirrors `exam_data.dart`'s helper of the same name.
Iterable<List<T>> _slices<T>(List<T> all, int size) sync* {
  for (var i = 0; i < all.length; i += size) {
    yield all.sublist(i, i + size > all.length ? all.length : i + size);
  }
}

/// A sentence out of whatever Supabase threw.
///
/// `PostgrestException.message` is the useful half — a `RAISE EXCEPTION` from
/// a trigger arrives there, and that is the one place this module's refusals
/// are written in words somebody can act on.
String _sentence(Object e) {
  if (e is PostgrestException) return e.message;
  if (e is StorageException) return e.message;
  return e.toString().replaceFirst('Exception: ', '');
}

/* -------------------------------------------------------------------------- */
/* The vocabulary — mirrors features/communication/schema.ts                  */
/* -------------------------------------------------------------------------- */

/// The five groups a campaign can be addressed to.
///
/// Same order and same words as `SEGMENT_KINDS`, because a campaign composed
/// here is read on the web's own mailbox and the two must not disagree about
/// what it says.
const segmentKinds = ['parents', 'staff', 'students', 'applicants', 'others'];

const segmentTitles = {
  'parents': 'Parents',
  'staff': 'Staff',
  'students': 'Students',
  'applicants': 'Applicants',
  'others': 'Others',
};

const segmentHints = {
  'parents': 'Fathers, mothers and guardians',
  'staff': 'Teaching and admin',
  'students': 'Everyone on the roll',
  'applicants': 'From admissions',
  'others': 'Vendors, alumni, board',
};

/// Which groups record a gender and can therefore be narrowed by one. Parents
/// are on the list even though `guardians` has no gender column: for that
/// group the facet means the CHILD's gender, which is what a school
/// addressing "the parents of the girls" is asking for.
const genderedKinds = ['students', 'staff', 'applicants', 'parents'];

/// The five carriers, in the web's own order.
const commsChannels = ['notice', 'push', 'sms', 'email', 'whatsapp'];

const channelLabels = {
  'notice': 'Notice board',
  'push': 'Notification',
  'sms': 'SMS',
  'email': 'Email',
  'whatsapp': 'WhatsApp',
};

/// What Smart Compose does, in order — cheapest first, and SMS last because
/// it is the only one that costs money per message. Fixed, not configurable:
/// the point of the mode is that a school does not have to think about it.
///
/// WhatsApp is deliberately absent. It costs money per conversation AND needs
/// a template approved by Meta for the specific thing being said, so slipping
/// it between two free channels would mean a school that ticked "Smart"
/// started spending without choosing to.
const smartCascade = ['push', 'email', 'sms'];

/// The tags a school reaches for. Free text is still accepted; an empty box
/// gets an empty column, and nobody invents a taxonomy at the moment they are
/// trying to send a holiday notice.
const tagPresets = [
  'Fee reminder',
  'Holiday',
  'PTM',
  'Exam',
  'Result',
  'Attendance',
  'Event',
  'Transport',
  'Admission',
  'Emergency',
  'Health',
  'General',
];

/// Which channels a campaign will really use. Smart mode ignores the ticks —
/// its cascade is fixed — so the two modes would otherwise disagree about
/// what "channels" means. One function, so they cannot.
List<String> effectiveChannels(String mode, List<String> channels) =>
    mode == 'smart' ? List.of(smartCascade) : List.of(channels);

/// The two channels whose wording must be registered before it can carry.
/// SMS goes through DLT, WhatsApp through a Meta template approval —
/// different portals, same consequence: unregistered text is accepted and
/// then dropped, so the sender sees success and the family sees nothing.
const smsLikeChannels = ['sms', 'whatsapp'];

/* -------------------------------------------------------------------------- */
/* Light formatting — mirrors features/communication/markup.ts               */
/* -------------------------------------------------------------------------- */

/// What the body toolbar offers, and what each one produces.
///
/// The grammar is this small on purpose: a campaign body is also an SMS, and
/// every marker has to read acceptably as PLAIN TEXT because that is exactly
/// what a parent on SMS receives. `**Sports Day**` is mildly noisy but
/// legible; a table or a colour is nonsense.
class Marker {
  const Marker(this.label, {this.open, this.close, this.prefix, required this.hint});
  final String label;
  final String? open, close, prefix;
  final String hint;
}

const bodyMarkers = <String, Marker>{
  'bold': Marker('Bold', open: '**', close: '**', hint: '**bold**'),
  'italic': Marker('Italic', open: '_', close: '_', hint: '_italic_'),
  'bullet': Marker('Bulleted list', prefix: '- ', hint: '- item'),
  'number': Marker('Numbered list', prefix: '1. ', hint: '1. item'),
  'heading': Marker('Heading', prefix: '## ', hint: '## Heading'),
  'link': Marker('Link', open: '[', close: '](https://)', hint: '[text](https://…)'),
};

/// What a phone receives: the markers stripped, links flattened to "label: url".
///
/// The SMS meter counts THIS and not what is typed, because the markers are
/// stripped before an SMS goes out — counting them would quote a school a
/// second message it is not going to be charged for.
String plainText(String body) => body
    .replaceAllMapped(RegExp(r'\[([^\]\n]+)\]\(([^)\s]+)\)'), (m) {
      final href = m.group(2)!;
      final safe = RegExp(r'^https?://[^\s"' "'" r'<>]+$').hasMatch(href.trim());
      return safe ? '${m.group(1)}: ${href.trim()}' : m.group(1)!;
    })
    .replaceAllMapped(RegExp(r'\*\*([^*\n]+)\*\*'), (m) => m.group(1)!)
    .replaceAllMapped(
        RegExp(r'(^|\s)_([^_\n]+)_(?=\s|$|[.,!?])'), (m) => '${m.group(1)}${m.group(2)}')
    .replaceAll(RegExp(r'^#{1,3}\s+', multiLine: true), '')
    .replaceAll(RegExp(r'^[-*]\s+', multiLine: true), '• ');

/// The placeholders `deliver.ts#personalise` knows how to substitute.
///
/// Grouped, because a flat row of seventeen `{{tokens}}` is a wall of braces
/// nobody reads. Every token here must exist in `personalise`'s table — one
/// that does not is left in the text verbatim and BILLED for, because braces
/// are characters an SMS is charged by.
const variableGroups = <(String, String, List<(String, String)>)>[
  (
    'Who it goes to',
    'The person holding the phone.',
    [
      ('{{name}}', "Recipient's full name"),
      ('{{first_name}}', 'First name only'),
      ('{{phone}}', 'Their number'),
      ('{{email}}', 'Their email'),
    ]
  ),
  (
    'Who it is about',
    'For a parent these are the child’s, not their own.',
    [
      ('{{student}}', 'Student name'),
      ('{{class}}', 'Class'),
      ('{{section}}', 'Section'),
      ('{{class_section}}', 'Class and section'),
      ('{{admission_no}}', 'Admission number'),
      ('{{roll_no}}', 'Roll number'),
    ]
  ),
  (
    'Fees',
    'Read from the fee card at the moment of sending.',
    [
      ('{{fee_due}}', 'Pending fee'),
      ('{{fee_overdue}}', 'Overdue amount'),
      ('{{fee_paid}}', 'Paid so far'),
      ('{{fee_total}}', 'Total payable'),
    ]
  ),
  (
    'School',
    'The same for everybody on the send.',
    [
      ('{{school}}', 'School name'),
      ('{{date}}', "Today's date"),
      ('{{year}}', 'Current year'),
    ]
  ),
];

/// GSM 03.38, as far as the meter needs it.
final _gsmAlphabet = Set<String>.from(
  '@£\$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?'
      '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§'
      '¿abcdefghijklmnopqrstuvwxyzäöñüà'
      // The extension table: each of these costs TWO characters on the wire,
      // which the count below does not model. Close enough to warn with.
      '\f^{}\\[~]|€'
      .split(''),
);

/// How many SMS one body costs.
///
/// GSM 03.38 fits 160 characters in one message and 153 in each part of a
/// concatenated one; anything outside that alphabet forces UCS-2, where the
/// numbers are 70 and 67. A single rupee sign or a curly quote pasted from
/// WhatsApp therefore DOUBLES the cost of a campaign, which is worth showing
/// before the send rather than explaining afterwards.
({int parts, int characters, bool unicode}) smsCost(String body) {
  final characters = body.length;
  final unicode = body.split('').any((ch) => !_gsmAlphabet.contains(ch));
  final single = unicode ? 70 : 160;
  final multi = unicode ? 67 : 153;

  if (characters == 0) return (parts: 0, characters: characters, unicode: unicode);
  if (characters <= single) return (parts: 1, characters: characters, unicode: unicode);
  return (parts: (characters / multi).ceil(), characters: characters, unicode: unicode);
}

/* -------------------------------------------------------------------------- */
/* What counts as an address — mirrors audience.ts                            */
/* -------------------------------------------------------------------------- */

/// Indian mobile numbers, the only kind the SMS adapters normalise.
///
/// Ten digits, or twelve beginning 91. A ten-digit number starting 0-5 is a
/// landline or a typo — Indian mobiles begin 6, 7, 8 or 9 — and rejecting it
/// here is what turns it into a visible "cannot be used" count instead of a
/// silent gateway refusal at send time.
bool isDialable(String? phone) {
  if (phone == null) return false;
  final digits = phone.replaceAll(RegExp(r'\D'), '');
  if (digits.length == 10) return RegExp(r'^[6-9]').hasMatch(digits);
  if (digits.length == 12) {
    return digits.startsWith('91') && RegExp(r'^[6-9]').hasMatch(digits.substring(2));
  }
  return false;
}

/// Deliberately loose. Bouncing is the mail server's job, not this one's.
bool isMailable(String? email) {
  if (email == null) return false;
  final trimmed = email.trim();
  return trimmed.length > 3 && RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(trimmed);
}

/// Every spelling of a gender this database actually holds.
///
/// `students.gender` is not tidy: most rows say `M`/`F` and some say
/// `Male`/`Female`, because the admission form and the bulk importer
/// disagreed for a while. Matching only the letters made "the girls" return
/// nobody in exactly the tenants that used the form — and "no recipients" is
/// not an error, so the filter looked like it worked. Staff are matched on
/// the letter alone, which is what `audience.ts` does and what that column
/// holds.
List<String> genderSpellings(List<String> genders) => [
      for (final g in genders)
        ...(g == 'M'
            ? ['M', 'm', 'Male', 'male', 'MALE']
            : ['F', 'f', 'Female', 'female', 'FEMALE']),
    ];

/* -------------------------------------------------------------------------- */
/* Shapes                                                                     */
/* -------------------------------------------------------------------------- */

/// One value a group can be narrowed by. `id` is what travels into the
/// campaign's `segments`; `label` is only ever displayed.
class CommsOption {
  const CommsOption(this.id, this.label, {this.children = const []});
  final String id, label;

  /// Sections nest under their class and are chosen the same way.
  final List<CommsOption> children;
}

/// What the recipient picker may narrow each group by, plus the saved notices.
class CommsCatalogue {
  const CommsCatalogue({
    this.parents = const [],
    this.staff = const [],
    this.students = const [],
    this.applicants = const [],
    this.roles = const [],
    this.houses = const [],
    this.routes = const [],
    this.templates = const [],
    this.loaded = false,
    this.error,
  });

  /// Relations — father, mother, guardian.
  final List<CommsOption> parents;

  /// Departments.
  final List<CommsOption> staff;

  /// Classes, with their sections underneath.
  final List<CommsOption> students;

  /// Admission stages that actually hold somebody.
  final List<CommsOption> applicants;
  final List<CommsOption> roles;
  final List<CommsOption> houses;
  final List<CommsOption> routes;
  final List<CommsTemplate> templates;

  /// False until the load has answered, so the screen can tell "nothing yet"
  /// from "nothing at all".
  final bool loaded;
  final String? error;

  static const empty = CommsCatalogue();

  /// Every class and section as one flat list, which is how the chips read a
  /// chosen id back to a label.
  List<CommsOption> get classesFlat => [
        for (final k in students) ...[k, ...k.children],
      ];

  String labelFor(List<CommsOption> options, String id) {
    for (final o in options) {
      if (o.id == id) return o.label;
      for (final child in o.children) {
        if (child.id == id) return child.label;
      }
    }
    // An id whose row has since been deleted. Shown as the id rather than
    // dropped: a chip that vanishes takes its narrowing with it silently.
    return id;
  }
}

/// A notice a school sends every year.
class CommsTemplate {
  const CommsTemplate({
    required this.id,
    required this.name,
    required this.title,
    required this.body,
    required this.channel,
    required this.dltTemplateId,
    this.common = false,
  });

  final String id, name, title, body, channel;

  /// The registration an Indian operator matches an SMS against, character
  /// for character. Null for a notice or an email, which need none.
  final String? dltTemplateId;

  /// The company's wording on its default SMS header (0638), not a row of
  /// this school's. A campaign started from one saves no `template_id`,
  /// because that column points at the school's own templates; the DLT id
  /// travels on its own.
  final bool common;
}

/// Somebody found by name, to be addressed individually.
class PersonHit {
  const PersonHit(this.id, this.name, this.detail);
  final String id, name;
  final String? detail;
}

/// One chosen group, and the ways it has been narrowed.
///
/// ── How the lists combine ────────────────────────────────────────────────
/// `ids` WINS. Naming people individually is the most specific thing a sender
/// can do, and silently intersecting that with a department filter would let
/// a school pick five names, see three, and have no way to tell why.
///
/// Otherwise the facets are ANDed and each empty list means "no constraint on
/// this question", so an untouched group is still the whole group.
class CommsSegment {
  const CommsSegment({
    required this.kind,
    this.filters = const [],
    this.roles = const [],
    this.genders = const [],
    this.ids = const [],
    this.classes = const [],
    this.houses = const [],
    this.routes = const [],
    this.children = const [],
  });

  /// The group's own primary list: relations for parents, departments for
  /// staff, class ids for students, stages for applicants.
  final String kind;
  final List<String> filters;
  final List<String> roles;
  final List<String> genders;
  final List<String> ids;

  /// Class or section ids. Read for `parents`; students keep theirs in
  /// `filters`, because stored campaigns say so.
  final List<String> classes;
  final List<String> houses;
  final List<String> routes;
  final List<String> children;

  /// Exactly the shape `segmentSchema` parses. Every key is written even when
  /// empty, so a campaign composed on a phone is indistinguishable from one
  /// composed at a desk.
  Map<String, dynamic> toJson() => {
        'kind': kind,
        'filters': filters,
        'roles': roles,
        'genders': genders,
        'ids': ids,
        'classes': classes,
        'houses': houses,
        'routes': routes,
        'children': children,
      };

  /// Whether anything at all has been narrowed. An unnarrowed group is the
  /// whole of it, which is worth saying out loud on the review page.
  bool get isWholeGroup =>
      filters.isEmpty &&
      roles.isEmpty &&
      genders.isEmpty &&
      ids.isEmpty &&
      classes.isEmpty &&
      houses.isEmpty &&
      routes.isEmpty &&
      children.isEmpty;
}

class ChannelReach {
  const ChannelReach({this.reachable = 0, this.missing = 0, this.invalid = 0});

  /// Has an address this system can use.
  final int reachable;

  /// Nothing on file. An office task.
  final int missing;

  /// Something on file that cannot be used. A data-entry error.
  final int invalid;
}

/// How many people the chosen groups come to, and who each channel reaches.
class AudienceReach {
  const AudienceReach({
    this.total = 0,
    this.push = const ChannelReach(),
    this.devices = 0,
    this.email = const ChannelReach(),
    this.sms = const ChannelReach(),
    this.unreachable = 0,
    this.smartSms = 0,
    this.combos = const {},
    this.linkWall = false,
  });

  final int total;

  /// `push.reachable` is who may be NOTIFIED — anybody holding a login,
  /// because the in-app copy is written for them whether or not they own a
  /// device. [devices] is how many of those a push will additionally wake
  /// while the app is closed.
  final ChannelReach push;
  final int devices;
  final ChannelReach email;
  final ChannelReach sms;

  /// Reachable on no channel at all — this campaign cannot touch them.
  final int unreachable;

  /// How many people SMART mode would actually put on SMS.
  ///
  /// ── Why this is not `sms.reachable` ──────────────────────────────────
  /// Smart sends each person ONE message by the first channel in the cascade
  /// that reaches them — push, then email, then SMS — so SMS carries only
  /// those with neither of the cheaper two. `sms.reachable` counts everybody
  /// with a dialable number, which in most schools is nearly everybody, and
  /// using it to decide "will this campaign buy any SMS" answers yes
  /// permanently.
  ///
  /// It is also NOT computed from [combos]. That map's `push` means "holds a
  /// login", because the in-app copy is written for anybody who can sign in.
  /// The cascade's push test is stricter — a registered DEVICE, since only a
  /// push to one actually arrives while the app is shut — so a person with a
  /// login and no device falls through to email or SMS, and a count built on
  /// the looser test would miss them. Mirrors `routeCascade` exactly.
  final int smartSms;

  /// How many people hold exactly each combination of channels, keyed on the
  /// sorted signature (`''`, `'email'`, `'email,sms'`). The per-channel
  /// figures cannot answer "how many does dropping SMS still reach" — adding
  /// them over-counts anyone holding both and taking the largest under-counts.
  final Map<String, int> combos;

  /// The one failure this count cannot survive quietly.
  ///
  /// `guardian_students` is readable only by a login holding the **accounts**
  /// grant, and that is the table every "parents of 8B" narrowing goes
  /// through. A teacher who holds `communication` but not `accounts` gets an
  /// empty link read back, which is indistinguishable from a school whose
  /// children have no guardians on file — a nought, with nothing to say why.
  /// So it is recorded, and the panel says so in words. (The web composer has
  /// the identical exposure and says nothing; this is the better behaviour,
  /// not a difference in the rules.)
  final bool linkWall;

  static const empty = AudienceReach();

  /// How many people the CHOSEN channels reach between them.
  ///
  /// Summed off [combos], so somebody holding two of them is counted once.
  /// [unreachable] answers a different question — reachable on nothing at all
  /// — and using it once SMS has been dropped from the route would report
  /// full coverage for a campaign that will miss everybody who only has a
  /// phone number.
  int reachableBy(List<String> channels) {
    if (total == 0) return 0;
    final wanted = channels.where((c) => c == 'push' || c == 'email' || c == 'sms').toSet();
    // A notice-only (or WhatsApp-only) campaign is not addressed through any
    // of the three the combos are built on, so there is nothing to sum.
    if (wanted.isEmpty) return 0;
    var reached = 0;
    combos.forEach((signature, count) {
      if (signature.isEmpty) return;
      if (signature.split(',').any(wanted.contains)) reached += count;
    });
    return reached;
  }
}

/// One school's decision about whether messages are read before they go.
class ApprovalPolicy {
  const ApprovalPolicy({
    this.isEnabled = false,
    this.channels = const ['sms', 'whatsapp'],
    this.exemptAdmins = true,
    this.allowSelfApproval = false,
    this.requireRejectRemark = true,
    this.loaded = false,
  });

  final bool isEnabled;
  final List<String> channels;
  final bool exemptAdmins;

  /// Whether the author may sign off their own message.
  ///
  /// Off by default, which is the point of an approval step. The DATABASE
  /// enforces it — `guard_communication_send` raises on a self-approval where
  /// the school forbids it — and this copy exists so the refusal arrives as a
  /// sentence in the sheet rather than a Postgres exception through a toast.
  final bool allowSelfApproval;

  /// Whether sending one back needs a reason. On by default: an author told
  /// only "rejected" has nothing to work from and will send the same thing
  /// again.
  final bool requireRejectRemark;

  final bool loaded;

  /// What a school that has never opened the screen is running. MUST match
  /// the column defaults in 0303, because this is what is assumed before a
  /// row exists and the row is what the guard reads.
  static const defaults = ApprovalPolicy();

  /// Does THIS campaign need signing off?
  ///
  /// Answered from the channels the campaign actually uses, never from the
  /// legacy single `channel` column — a segment campaign carries several and
  /// that column holds only the first, so reading it would let a
  /// three-channel message through on the strength of its cheapest one.
  bool needsApproval({required List<String> channels, required bool authorIsAdmin}) {
    if (!isEnabled) return false;
    if (exemptAdmins && authorIsAdmin) return false;
    return channels.any(this.channels.contains);
  }
}

/// A file travelling with the campaign. Uploaded before the campaign exists,
/// so what is held here is a storage path.
class CommsAttachment {
  const CommsAttachment(this.path, this.name, this.size, this.type);
  final String path, name, type;
  final int size;

  Map<String, dynamic> toJson() => {'path': path, 'name': name, 'size': size, 'type': type};

  static CommsAttachment? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final m = raw.cast<String, dynamic>();
    final path = _strOrNull(m['path']);
    if (path == null) return null;
    return CommsAttachment(
      path,
      _strOrNull(m['name']) ?? 'Attachment',
      _intOr(m['size'], 0),
      _str(m['type']),
    );
  }
}

/// A campaign as the list shows it.
class Campaign {
  const Campaign({
    required this.id,
    required this.title,
    required this.body,
    required this.status,
    required this.approvalStatus,
    required this.mode,
    required this.channels,
    required this.priority,
    this.tag,
    this.scheduledFor,
    this.sentAt,
    required this.createdAt,
    this.delivered = 0,
    this.failed = 0,
    this.unreachable = 0,
    this.error,
    this.files = const [],
    this.segments = const [],
    this.claimed = false,
    this.createdBy,
    this.author,
    this.approvalNote,
  });

  final String id, title, body, status, approvalStatus, mode, priority;
  final List<String> channels;
  final String? tag, error;
  final DateTime? scheduledFor, sentAt;
  final DateTime createdAt;
  final int delivered, failed, unreachable;

  /// What was attached, in full.
  ///
  /// The read has always SELECTed this column and then kept `.length` of it,
  /// which is the one thing nobody needs: a count tells a school a file went
  /// with the circular and gives them no way to see which. The list is the
  /// same shape the composer uploaded — see [Comms.attachmentUrl] for how one
  /// is opened.
  final List<CommsAttachment> files;

  /// How many files went with it. Kept as a count for the one-line row.
  int get attachments => files.length;

  /// The groups it was addressed to, for the one line the row shows.
  final List<String> segments;

  /// Who wrote it. Null for a message whose author has left — `created_by` is
  /// `on delete set null` — which is exactly why deleting one needs an
  /// administrator override as well as an author check.
  final String? createdBy;

  /// Their name, where it could be read. `profiles` is refused to a non-admin
  /// as a JOIN, so this is resolved in a second query and is null when that
  /// one came back empty.
  final String? author;

  /// What the approver said when they decided it. The sentence an author has
  /// to work from after a message is sent back, and the only thing on the row
  /// that explains why.
  final String? approvalNote;

  /// Taken by a sweep and in flight. Invisible to every status filter on
  /// purpose (0511) — it is not a fourth status — but it IS the difference
  /// between "due, nothing has happened" and "going out right now".
  final bool claimed;

  /// Where this campaign actually stands, in the sender's words.
  ///
  /// Four columns answer it between them and no single one is enough:
  /// `status` says draft for a campaign waiting on an approver, for one
  /// scheduled for next Monday, and for one being delivered this second.
  String get stateLabel {
    if (approvalStatus == 'pending') return 'Waiting approval';
    if (approvalStatus == 'rejected') return 'Sent back';
    if (status == 'sent') return 'Sent';
    if (status == 'failed') return 'Failed';
    if (claimed) return 'Going out';
    if (scheduledFor != null) {
      return scheduledFor!.isAfter(DateTime.now()) ? 'Scheduled' : 'Going out';
    }
    if (approvalStatus == 'approved') return 'Approved — not sent';
    return 'Draft';
  }

  /// Whether this is a NOTICE or a MESSAGE — the first question the composer
  /// now asks, and the one the folder strip filters by.
  ///
  /// A notice is a page the portal reads: it names no gateway, costs nothing
  /// and reaches nobody through one, so publishing it IS the send. A message
  /// leaves the building. They are different acts with different consequences,
  /// and a list that mixed them silently left a school unable to see which of
  /// the two it had just done.
  bool get isNotice =>
      channels.isNotEmpty && channels.every((ch) => ch == 'notice');

  /// Where this one sits in the mailbox. One function, so the folder strip's
  /// counts and the list below it cannot disagree — the specific way a
  /// two-place filter goes wrong is a tab that says 3 and shows 2.
  String get folder {
    if (status == 'sent') return 'sent';
    if (status == 'failed') return 'sent';
    if (approvalStatus == 'pending' || approvalStatus == 'rejected') {
      return 'drafts';
    }
    // A dated draft is SCHEDULED, which is the thing a school needs to notice
    // before the date passes. One already overdue is in the sweep's hands and
    // reads as going out, so it belongs with what has gone.
    if (scheduledFor != null) {
      return scheduledFor!.isAfter(DateTime.now()) ? 'scheduled' : 'sent';
    }
    if (claimed) return 'sent';
    return 'drafts';
  }

  /// Whether the author can still put this one on its way from here. An
  /// approved campaign does NOT send itself: approval is a decision, and the
  /// person who wrote it is the person who knows when it should land.
  bool get isReleasable =>
      status == 'draft' &&
      approvalStatus != 'pending' &&
      approvalStatus != 'rejected' &&
      !claimed &&
      (scheduledFor == null || scheduledFor!.isAfter(DateTime.now()));
}

/// One thing this system sent to the person reading the screen.
///
/// ── Why the gateway log and the bell are one class ────────────────────────
/// Because a person does not have two inboxes. `message_log` holds what left
/// the building — an SMS, an email, a WhatsApp — and `notifications` holds what
/// was put in front of them inside the app, and most of what a clerk is
/// actually told is the second kind: a fee bounce they were copied on, a leave
/// application naming them as approver. A screen with two piles would make
/// somebody check both to answer one question.
///
/// [source] survives the merge because the ACTIONS differ. A bell row is this
/// person's own and has a read receipt to write; a delivery is a historical
/// fact about a gateway, and nobody knows whether an SMS was read.
class InboxItem {
  const InboxItem({
    required this.id,
    required this.source,
    required this.channel,
    required this.status,
    required this.purpose,
    required this.createdAt,
    this.title,
    this.preview,
    this.body,
    this.tag,
    this.link,
    this.recipient,
    this.error,
    this.readAt,
    this.campaignId,
    this.sender,
  });

  final String id;

  /// 'log' — a gateway delivery. 'bell' — an in-app notification.
  final String source;

  final String channel, status, purpose;
  final DateTime createdAt;

  /// The campaign's own title, where this was one. Null for an automatic
  /// alert, which is named from its [purpose] instead — see [heading].
  final String? title;

  final String? preview, body, tag, link, recipient, error;
  final DateTime? readAt;
  final String? campaignId;

  /// The colleague who composed it. Null where nobody did — an automatic alert
  /// has no author — and [from] turns that into a sentence rather than a gap.
  final String? sender;

  /// Who this came from, in the four words a reader needs.
  ///
  /// A campaign carries the name of whoever wrote it; a fee reminder or an
  /// absence alert was raised by the system because something happened, and
  /// the honest answer there is the school itself. Not a blank: an inbox row
  /// with no sender reads as a message from nobody.
  String get from {
    final s = sender?.trim();
    return (s != null && s.isNotEmpty) ? s : 'The school';
  }

  /// Whether this is still waiting to be read.
  ///
  /// A bell row and a board notice both carry a receipt — one a column, one a
  /// row in `communication_reads` — so both can honestly be unread. A gateway
  /// delivery cannot: an SMS that was accepted may have been looked at or may
  /// not, and a screen saying "unread" because the row is old would be
  /// inventing a fact about somebody's phone.
  bool get unread => source != 'log' && readAt == null;

  /// Whether this was something the school COMPOSED, rather than something the
  /// system sent on its own.
  bool get isCampaign => campaignId != null;

  /// The channel, in the words the report asked for — "SMS, email,
  /// notification, notice, WhatsApp". A bell row is a notification; everything
  /// else is named by the gateway that carried it.
  String get channelLabel => switch (channel) {
        'sms' => 'SMS',
        'email' => 'Email',
        'whatsapp' => 'WhatsApp',
        'notice' => 'Notice',
        _ => 'Notification',
      };

  /// What the row is called. A campaign's own title where it has one, and
  /// otherwise the purpose key turned into a sentence — `alert.fee.due_reminder`
  /// is not something to put in front of anybody.
  String get heading {
    final t = title?.trim();
    if (t != null && t.isNotEmpty) return t;
    return describePurpose(purpose);
  }

  /// The line under the heading. The redacted first line the log kept, or the
  /// notification's own body.
  String get detail => (preview?.trim().isNotEmpty ?? false)
      ? preview!.trim()
      : (body?.trim() ?? '');

  /// Whether this one did not get there. The thing worth a lens of its own:
  /// a school learns its SMS gateway is refusing its text from here and
  /// nowhere else on a phone.
  bool get troubled =>
      status == 'failed' || status == 'bounced' || status == 'undelivered';

  /// What went wrong, sorted — or null when nothing did.
  ///
  /// Only a gateway row has a verdict: a bell's `status` is `read`/`unread`,
  /// which is a state on this side of the wire, and
  /// [classifyCommsFailure] refuses it for that reason.
  CommsFailure? get failure =>
      source == 'log' ? classifyCommsFailure(status, error) : null;
}

/// `alert.fee.due_reminder` → "Fee due reminder".
///
/// Mirrors `describePurpose` in `features/communication/purpose.ts`, including
/// its fall-through: an unknown key is TIDIED rather than replaced with
/// "Other", so a purpose added to the dispatcher later is legible before
/// anybody remembers to extend this list.
String describePurpose(String purpose) {
  const labels = {
    'admission.login': 'Admission portal credentials',
    'admission.credentials': 'Admission portal credentials',
    'fee.reminder': 'Fee due reminder',
    'fee.receipt': 'Fee receipt',
    'parent.login': 'Parent portal credentials',
    'student.login': 'Student portal credentials',
    'exam.result': 'Exam result published',
    'communication.send': 'Campaign',
    'notification': 'From the school',
    // 0592's board arm stamps this, and a notice always carries its own title
    // — this is only ever read if one somehow has none.
    'notice': 'On the notice board',
  };
  final known = labels[purpose];
  if (known != null) return known;
  if (purpose.trim().isEmpty) return 'From the school';

  // The `alert.` prefix is the dispatcher's own and says nothing a reader
  // needs.
  final key = purpose.startsWith('alert.') ? purpose.substring(6) : purpose;
  final words = key
      .split('.')
      .map((part) => part.replaceAll(RegExp(r'[_-]'), ' '))
      .join(' — ');
  return words.isEmpty ? purpose : words[0].toUpperCase() + words.substring(1);
}

/// Why a message did not arrive, sorted into the answers that matter.
///
/// `features/communication/failure.ts`, transcribed — and transcribed rather
/// than approximated, because the two surfaces must sort the same text into
/// the same answer or a clerk gets different advice depending on the screen
/// they are holding.
///
/// ── Why classify at all, when the provider's words are right there ────────
/// Because "550 5.1.1 recipient address rejected: user unknown" and "connect
/// ETIMEDOUT 13.234.5.6:587" are the same colour of red and demand opposite
/// responses: the first is a wrong address on a family's record and stays
/// broken until somebody fixes it, the second is a network that was down for
/// ninety seconds and has already fixed itself. The phone showed both as raw
/// text, so a clerk chasing twelve failures took the same (wrong) action on
/// all of them.
///
/// The provider's own sentence is NEVER thrown away — every caller still
/// prints it underneath. This is a guess made from substrings: right often
/// enough to be worth making, wrong often enough that hiding the evidence
/// behind it would be indefensible. An unrecognised refusal is [unknown],
/// which says exactly that instead of inventing a category.
enum FailureKind { bounced, network, rejected, missing, notConfigured, unknown }

/// What happened, what to do about it, and how loudly to say it.
///
/// `tone` is a word rather than a `Tone`, because this file is a data layer and
/// knows nothing about the palette; the screen maps it.
typedef CommsFailure = ({FailureKind kind, String label, String hint, String tone});

/// The statuses that describe what a GATEWAY did.
///
/// Everything else a status column can hold — `read`, `unread`, `draft`,
/// `queued`, `pending` — is a state of a message on this side of the wire and
/// has no verdict to classify. The web learnt that the hard way: a classifier
/// that treated an unrecognised word as trouble stamped "Not delivered" on a
/// notification the reader was looking at at that moment.
const _transportOutcomes = {'sent', 'failed', 'skipped', 'bounced', 'undelivered'};

/// Matched against the lowercased provider text, IN THIS ORDER — the order is
/// part of the rule, not an implementation detail: "no number" must be read as
/// nothing-to-send-to before "number" can be read as anything else.
const _failureSigns = <(FailureKind, List<String>)>[
  // Nothing to send to. Not a delivery failure at all — a record-keeping one.
  (FailureKind.missing, [
    'no mobile number', 'no phone', 'no number', 'no email',
    'no address on file', 'no device', 'not registered',
  ]),
  // The channel was never switched on. The commonest "failure" in a fresh
  // school, and the only one fixed entirely inside this application.
  (FailureKind.notConfigured, [
    'not switched on', 'not configured', 'no provider', 'disabled',
    'integration', 'missing credentials', 'no api key',
  ]),
  // The address was reached and refused it. `dnd` belongs here rather than in
  // a kind of its own: from the school's side it behaves identically.
  (FailureKind.bounced, [
    'bounce', 'user unknown', 'mailbox unavailable', 'mailbox not found',
    'does not exist', 'address rejected', 'recipient rejected', 'undeliverable',
    'invalid recipient', 'unknown recipient', 'no such user', '550', '551',
    '553', 'blocked', 'blacklist', 'unsubscribe', 'opted out', 'dnd',
    'do not disturb',
  ]),
  // The provider could not be reached at all. Nothing is wrong with the
  // address, so the same message will very likely work next time — telling a
  // school to "check the number" here sends them to fix what was never broken.
  (FailureKind.network, [
    'etimedout', 'econnreset', 'econnrefused', 'enotfound', 'eai_again',
    'ehostunreach', 'enetunreach', 'epipe', 'socket hang up', 'network',
    'timeout', 'timed out', 'gateway', 'unreachable', 'temporarily unavailable',
    'service unavailable', '502', '503', '504', 'fetch failed', 'aborted',
  ]),
  // The provider took the request and said no. A configuration or money
  // problem, never a transport one.
  (FailureKind.rejected, [
    'template', 'dlt', 'not approved', 'unauthor', 'forbidden', 'invalid api',
    'authentication', 'insufficient', 'balance', 'credit', 'quota',
    'limit exceeded', 'sender id', 'header', '401', '403', '429',
  ]),
];

CommsFailure _describeFailure(FailureKind kind) => switch (kind) {
      FailureKind.bounced => (
          kind: kind,
          label: 'Bounced — the address refused it',
          hint: 'The number or email exists on the record but will not accept '
              'messages. It has to be corrected on the person’s record, '
              'because retrying sends it to the same place.',
          tone: 'destructive',
        ),
      FailureKind.network => (
          kind: kind,
          label: 'Network error — the provider could not be reached',
          hint: 'Nothing is wrong with the address. This one failed in transit '
              'and the same message will very likely go through on the next '
              'attempt.',
          tone: 'warning',
        ),
      FailureKind.rejected => (
          kind: kind,
          label: 'Refused by the provider',
          hint: 'The gateway accepted the connection and declined the message. '
              'Usually an unregistered template, a sender header it does not '
              'hold, or an empty balance. Check the gateway for this school.',
          tone: 'destructive',
        ),
      FailureKind.missing => (
          kind: kind,
          label: 'Nothing to send to',
          hint: 'This person has no number or address on file for this channel, '
              'so nothing was attempted.',
          tone: 'muted',
        ),
      FailureKind.notConfigured => (
          kind: kind,
          label: 'This channel is not switched on',
          hint: 'No provider is set up for it, so every message on this channel '
              'is skipped. Your platform administrator sets it up.',
          tone: 'muted',
        ),
      FailureKind.unknown => (
          kind: kind,
          label: 'Not delivered',
          hint: '',
          tone: 'destructive',
        ),
    };

/// What went wrong, or null when nothing did.
///
/// `skipped` with no text is the ordinary "nobody to send to" case and is
/// classified as [FailureKind.missing] rather than left unexplained — a blank
/// line beside a red count is the thing nobody can act on.
CommsFailure? classifyCommsFailure(String status, String? error) {
  if (status == 'sent') return null;
  if (!_transportOutcomes.contains(status)) return null;

  final text = (error ?? '').toLowerCase().trim();
  if (text.isEmpty) {
    return _describeFailure(
        status == 'skipped' ? FailureKind.missing : FailureKind.unknown);
  }
  for (final (kind, patterns) in _failureSigns) {
    if (patterns.any(text.contains)) return _describeFailure(kind);
  }
  return _describeFailure(FailureKind.unknown);
}

/// One person a campaign reached, or failed to, or was read by.
///
/// ── Three questions, one list ────────────────────────────────────────────
/// "212 delivered" is a number. The office ringing round the twelve it did
/// NOT reach needs the twelve, and a head teacher asking whether the staff
/// have seen the circular needs the names who have. Those are three different
/// facts living in three different tables, and a row here is one of them:
///
///   * `log`    — a gateway attempt. [status] is what the provider did, and
///                [readAt] is always null: nobody knows whether an SMS was
///                looked at, and saying otherwise would invent a fact.
///   * `bell`   — the in-app copy. [readAt] says whether it has been opened.
///   * `notice` — somebody opened it on the board. A notice is sent to nobody,
///                so this is the only per-person fact one has.
class CampaignRecipient {
  const CampaignRecipient({
    required this.source,
    required this.name,
    required this.kind,
    required this.channel,
    required this.status,
    required this.at,
    this.error,
    this.readAt,
  });

  final String source, name, kind, channel, status;
  final DateTime? at, readAt;
  final String? error;

  /// Whether this one got there, as far as anything knows. `sent` from a
  /// gateway means ACCEPTED, not that a phone rang — which is why the screen
  /// says "Sent to" over this group and not "Received by".
  bool get reached =>
      source != 'log' || status == 'sent' || status == 'delivered';

  /// Whether it is known to have been read. Only two of the three can be.
  bool get wasRead => readAt != null;

  /// What went wrong, sorted — or null when nothing did. Only a gateway
  /// attempt has a verdict to sort; a bell or a board read has none, and
  /// [classifyCommsFailure] refuses anything that is not a transport outcome.
  CommsFailure? get failure =>
      source == 'log' ? classifyCommsFailure(status, error) : null;

  /// What it was sent down, in the words the rest of the app uses.
  String get channelLabel => switch (channel) {
        'sms' => 'SMS',
        'email' => 'Email',
        'whatsapp' => 'WhatsApp',
        'app' => 'In the app',
        'board' => 'Notice board',
        _ => 'Notification',
      };

  /// Which hat the sender addressed — a parent, a child, a colleague. A
  /// circular to staff listed as having gone to a child is the specific thing
  /// `recipient_kind` was added to stop (0517).
  String? get kindLabel => switch (kind) {
        'guardian' => 'Parent',
        'student' => 'Student',
        'staff' => 'Staff',
        'applicant' => 'Applicant',
        _ => null,
      };
}

/// Which of the five old audience words a set of segments actually means.
///
/// ── Why this is not just 'all' ────────────────────────────────────────────
/// `communications.audience` predates the segment model and both composers
/// used to write the literal 'all' into it, for the reason their headers give:
/// "8B parents and the transport staff" cannot be said in five words, and 'all'
/// is the honest answer where none of them fits.
///
/// It is NOT the honest answer when exactly one of them does fit, because the
/// notice board is read off that column. `notice_visible_to_me` answers
/// `when 'staff' then false` — the rule is right, and nothing could ever reach
/// it, because a staff-only notice arrived claiming to be for the whole school.
/// Every notice a school put up for its teachers was on every parent's board.
/// See 0589, which fixed the rows already up.
String audienceOf(List<CommsSegment> segments) {
  final kinds = {for (final s in segments) s.kind};
  if (kinds.length != 1) return 'all';
  return switch (kinds.first) {
    'staff' => 'staff',
    'parents' => 'parents',
    'students' => 'students',
    // `applicants` and `others` have no word of their own in the old
    // vocabulary. 'all' is wrong for them in the same way, but the board's
    // rule has no arm to put them on, and inventing one here would be a
    // schema change wearing a helper's clothes.
    _ => 'all',
  };
}

/// What a save turned into. Each one gets its own sentence — and none of them
/// is the word "sent" for something that has not been.
enum SaveOutcome {
  /// Written as a draft with no date. It is in Drafts and nothing will send it.
  draft,

  /// Queued for the school's approver. Nothing has been attempted.
  pendingApproval,

  /// Due at a moment in the future. The sweep will take it then.
  scheduled,

  /// Due now. The sweep takes it within the minute.
  sending,

  /// On the board already.
  ///
  /// A notice carries nobody: it is a page the portal reads, so publishing it
  /// IS the send and there is nothing for a gateway or a sweep to do. The
  /// web's own dispatcher says exactly this about a notice; a campaign that
  /// names no other channel is therefore finished the moment it is written,
  /// and telling somebody to wait a minute for it would be untrue.
  published,
}

/* -------------------------------------------------------------------------- */
/* The reads and the write                                                    */
/* -------------------------------------------------------------------------- */

class Comms {
  Comms._();

  static SupabaseClient? get _c => AppState.I.client;
  static String? get _uid => AppState.I.session?.user.id;
  static String? get _schoolId => AppState.I.liveSchoolId;

  /// PostgREST caps an unranged select at a thousand rows. Every read here
  /// pages, because this is the read that decides who a whole-school
  /// announcement reaches: at a thousand rows a school with five thousand
  /// children addressed a thousand of them and the composer reported success.
  static const _page = 1000;

  /// How many ids go into one `in.(…)`. The URL has a length limit and a
  /// whole-school parent campaign asks about thousands of children.
  static const _chunk = 120;

  /* ---- the catalogue ---------------------------------------------------- */

  /// What the recipient picker may narrow each group by.
  ///
  /// Every list is one the rest of the app already shows, read under this
  /// person's own session — a second source for "the departments" is a second
  /// thing to drift. Mirrors `catalogue.ts#loadAudienceCatalogue`.
  static Future<CommsCatalogue> loadCatalogue() async {
    final c = _c;
    if (c == null || AppState.I.session == null) return CommsCatalogue.empty;

    // The year the class list belongs to. A class-targeted message addresses
    // the classes of the year on screen; fixed to the active year, a school
    // looking at last year's records was offered a list that matched nothing
    // else in front of them.
    final yearId = AppState.I.activeYear?.id;

    try {
      final results = await Future.wait([
        c
            .from('communication_templates')
            .select('id, name, title, body, channel, dlt_template_id')
            .eq('is_active', true)
            .order('sort_order')
            .order('name'),
        c.from('departments').select('id, name').order('name'),
        c.from('roles').select('id, name').order('name'),
        // Which admission stages actually hold anybody. Offering all seven
        // when six are empty makes the picker look broken.
        c.from('admission_enquiries').select('status'),
        c.from('houses').select('id, name').order('sort_order').order('name'),
        /*
          This year's routes only — 0551, and the same rule `inTransportYear`
          applies on the web.

          The facet was read un-narrowed while the classes two lines below were
          narrowed by the very same `yearId`, so the picker listed every year's
          routes — several of which share a name with this year's. Choosing the
          wrong "Palladam" addresses the children who rode it LAST year, and
          nothing downstream says so: the resolver walks route → stops →
          assignments for riding-today rows, "no recipients" is not an error,
          and the reach card shows a plausible number either way.

          `is null` is the fallback rather than "do not narrow", which is the
          opposite of the rule for students and is deliberate on both surfaces:
          a route is setup, not a fact about a person, so a school with no
          academic session still runs buses and 0551 left those rows unfiled.
          Falling through un-narrowed is the bug the migration exists to end.
        */
        yearId != null
            ? c
                .from('transport_routes')
                .select('id, name, code')
                .eq('is_active', true)
                .eq('academic_session_id', yearId)
                .order('name')
            : c
                .from('transport_routes')
                .select('id, name, code')
                .eq('is_active', true)
                .isFilter('academic_session_id', null)
                .order('name'),
        if (yearId != null)
          c
              .from('classes')
              .select('id, name')
              .eq('academic_session_id', yearId)
              .order('sort_order'),
        if (yearId != null) c.from('sections').select('id, name, class_id').order('sort_order'),
      ]);

      List<Map<String, dynamic>> rows(int i) => i < results.length
          ? [for (final r in results[i] as List) (r as Map).cast<String, dynamic>()]
          : const [];

      final templates = rows(0);

      /*
        The company's common SMS wording (0638), only when it fits this
        school's sender: the function returns nothing for a school on its own
        header or its own gateway account, because the wording is approved on
        the company header and refused under any other.

        Its own call and its own catch: before 0638 is applied the function
        does not exist, and the composer must still load without it.
      */
      var common = const <Map<String, dynamic>>[];
      try {
        final res = await c.rpc('my_common_sms_templates') as List<dynamic>;
        common = [for (final r in res) (r as Map).cast<String, dynamic>()];
      } catch (e) {
        debugPrint('[comms] common templates unavailable: $e');
      }

      final departments = rows(1);
      final roles = rows(2);
      final stageRows = rows(3);
      final houses = rows(4);
      final routes = rows(5);
      final classRows = yearId == null ? const <Map<String, dynamic>>[] : rows(6);
      final sections = yearId == null ? const <Map<String, dynamic>>[] : rows(7);

      // Ids, not names (0115): a campaign is addressed by id, so renaming a
      // class cannot make it quietly address nobody.
      final classes = [
        for (final k in classRows)
          CommsOption(
            _str(k['id']),
            _str(k['name']),
            children: [
              for (final s in sections)
                if (_str(s['class_id']) == _str(k['id']))
                  CommsOption(_str(s['id']), '${_str(k['name'])} · ${_str(s['name'])}'),
            ],
          ),
      ];

      final stages = <String>{
        for (final s in stageRows)
          if (_strOrNull(s['status']) != null) _str(s['status']),
      };

      return CommsCatalogue(
        parents: const [
          CommsOption('father', 'Father'),
          CommsOption('mother', 'Mother'),
          CommsOption('guardian', 'Guardian'),
        ],
        staff: [for (final d in departments) CommsOption(_str(d['id']), _str(d['name']))],
        students: classes,
        applicants: [
          for (final s in stages.toList()..sort()) CommsOption(s, _titleCase(s)),
        ],
        roles: [for (final r in roles) CommsOption(_str(r['id']), _str(r['name']))],
        houses: [for (final h in houses) CommsOption(_str(h['id']), _str(h['name']))],
        routes: [
          for (final r in routes)
            CommsOption(
              _str(r['id']),
              _strOrNull(r['code']) == null
                  ? _str(r['name'])
                  : '${_str(r['name'])} (${_str(r['code'])})',
            ),
        ],
        templates: [
          for (final t in templates)
            CommsTemplate(
              id: _str(t['id']),
              name: _str(t['name']),
              title: _str(t['title']),
              body: _str(t['body']),
              channel: _str(t['channel']),
              dltTemplateId: _strOrNull(t['dlt_template_id']),
            ),
          for (final t in common)
            CommsTemplate(
              id: _str(t['id']),
              name: _str(t['name']),
              title: _str(t['title']),
              body: _str(t['body']),
              channel: 'sms',
              dltTemplateId: _strOrNull(t['dlt_template_id']),
              common: true,
            ),
        ],
        loaded: true,
      );
    } catch (e) {
      debugPrint('[comms] catalogue load failed: $e');
      return CommsCatalogue(loaded: true, error: _sentence(e));
    }
  }

  static String _titleCase(String value) => value
      .split(RegExp(r'[_\s-]+'))
      .where((w) => w.isNotEmpty)
      .map((w) => '${w[0].toUpperCase()}${w.substring(1).toLowerCase()}')
      .join(' ');

  /* ---- the school's approval policy ------------------------------------- */

  /// Whether this school reads its messages before they go out.
  ///
  /// Read rather than assumed: `communication_approval_settings` has no row
  /// until an administrator saves once, and the absence IS the default (off,
  /// pre-ticked at the two channels that cost money).
  static Future<ApprovalPolicy> approvalPolicy() async {
    final c = _c;
    if (c == null) return ApprovalPolicy.defaults;
    try {
      final row = await c
          .from('communication_approval_settings')
          .select('is_enabled, channels, exempt_admins, allow_self_approval, '
              'require_reject_remark')
          .maybeSingle();
      if (row == null) {
        return const ApprovalPolicy(loaded: true);
      }
      return ApprovalPolicy(
        isEnabled: row['is_enabled'] == true,
        channels: [for (final ch in (row['channels'] as List? ?? const [])) _str(ch)],
        exemptAdmins: row['exempt_admins'] == true,
        allowSelfApproval: row['allow_self_approval'] == true,
        // The column default is TRUE, so an absent value must read as true —
        // `== true` on a null would quietly turn the requirement off for any
        // school whose row predates the column.
        requireRejectRemark: row['require_reject_remark'] != false,
        loaded: true,
      );
    } catch (e) {
      debugPrint('[comms] approval settings read failed: $e');
      // Deliberately the DEFAULTS and not "approval off": a failed read must
      // not be the thing that lets an unapproved SMS out. `is_enabled` false
      // is the product default and the database guard still refuses a send
      // that this file gets wrong.
      return ApprovalPolicy.defaults;
    }
  }

  /* ---- finding people by name ------------------------------------------ */

  /// Find people to name individually.
  ///
  /// A search and not a list: a school has hundreds of children, and sending
  /// all of them to the phone so a dropdown can filter them is a payload
  /// nobody reads. Mirrors `actions.ts#searchPeople`, including its limit.
  static Future<List<PersonHit>> searchPeople(String kind, String query) async {
    final c = _c;
    if (c == null) return const [];
    const limit = 25;
    final needle = query.trim();
    // Blank is allowed: it is what the picker opens with, and showing the
    // first few names is friendlier than an empty box.
    final like = needle.isEmpty ? '%' : '%$needle%';

    try {
      switch (kind) {
        case 'parents':
          final rows = await c
              .from('guardians')
              .select('id, full_name, phone, relation')
              .eq('is_active', true)
              .ilike('full_name', like)
              .order('full_name')
              .limit(limit);
          return [
            for (final r in rows)
              PersonHit(
                _str(r['id']),
                _str(r['full_name']),
                _join([_titleCase(_str(r['relation'])), _str(r['phone'])]),
              ),
          ];
        case 'staff':
          final rows = await c
              .from('staff')
              .select('id, first_name, last_name, department, phone')
              .eq('status', 'active')
              .ilike('first_name', like)
              .order('first_name')
              .limit(limit);
          return [
            for (final r in rows)
              PersonHit(
                _str(r['id']),
                _join([_str(r['first_name']), _str(r['last_name'])], sep: ' ') ?? '',
                _join([_str(r['department']), _str(r['phone'])]),
              ),
          ];
        case 'students':
          final rows = await c
              .from('students')
              .select('id, first_name, last_name, class_name, admission_no')
              .eq('status', 'active')
              .ilike('first_name', like)
              .order('class_name')
              .order('first_name')
              .limit(limit);
          return [
            for (final r in rows)
              PersonHit(
                _str(r['id']),
                _join([_str(r['first_name']), _str(r['last_name'])], sep: ' ') ?? '',
                _join([_str(r['class_name']), _str(r['admission_no'])]),
              ),
          ];
        case 'applicants':
          final rows = await c
              .from('admission_enquiries')
              .select('id, student_name, parent_name, class_applied')
              .ilike('student_name', like)
              .order('student_name')
              .limit(limit);
          return [
            for (final r in rows)
              PersonHit(
                _str(r['id']),
                _str(r['student_name']),
                _join([_str(r['parent_name']), _str(r['class_applied'])]),
              ),
          ];
        case 'others':
          final rows = await c
              .from('inventory_suppliers')
              .select('id, company_name, display_name, contact_person')
              .eq('status', true)
              .ilike('company_name', like)
              .order('company_name')
              .limit(limit);
          return [
            for (final r in rows)
              PersonHit(
                _str(r['id']),
                _strOrNull(r['display_name']) ?? _str(r['company_name']),
                _strOrNull(r['contact_person']),
              ),
          ];
      }
    } catch (e) {
      debugPrint('[comms] people search ($kind) failed: $e');
    }
    return const [];
  }

  static String? _join(List<String?> parts, {String sep = ' · '}) {
    final kept = parts.where((p) => p != null && p.trim().isNotEmpty).map((p) => p!.trim());
    return kept.isEmpty ? null : kept.join(sep);
  }

  /* ---- who the chosen groups come to ----------------------------------- */

  /// One resolved person, as far as a COUNT needs them.
  ///
  /// The server's `Recipient` also carries `facts` — the child's class, the
  /// admission number — because `personalise` substitutes them per message.
  /// Nothing here sends, so nothing here needs them: this is the reach panel
  /// and the panel asks three questions only, which are an address each.
  static List<_Person> _dedupe(List<_Person> people) {
    final seen = <String>{};
    return [
      for (final p in people)
        if (seen.add('${p.kind}:${p.id}')) p,
    ];
  }

  /// Turn the chosen groups into the reach they come to.
  ///
  /// ── Why this is a second implementation and what keeps it honest ──────
  /// `audience.ts#resolveSegments` is the one that SENDS, and it is not
  /// reachable from here: it is `server-only` TypeScript in the Next.js
  /// process. So the queries below are its queries, in Dart, under the same
  /// RLS, for the sole purpose of quoting a number before the money is spent.
  ///
  /// The count is therefore ADVISORY, exactly as the web composer's is — both
  /// are a separate read from the send, and the send resolves the audience
  /// again at the moment it goes. What arrives is decided there, by that
  /// code, which is why a disagreement here can mislead a sender but cannot
  /// misdirect a message.
  ///
  /// Every read is paged and every id list chunked, for the reason spelled
  /// out on [_page].
  static Future<AudienceReach> reach(List<CommsSegment> segments) async {
    final c = _c;
    if (c == null || segments.isEmpty) return AudienceReach.empty;

    final people = <_Person>[];
    var linkWall = false;

    try {
      for (final segment in segments) {
        switch (segment.kind) {
          case 'parents':
            {
              List<String>? narrow;
              final relations = segment.ids.isEmpty ? segment.filters : const <String>[];

              if (segment.ids.isNotEmpty) {
                narrow = segment.ids;
              } else {
                /*
                  Everything else a school narrows parents by is a fact about
                  the CHILD — the class, the gender, the house, the bus — and
                  the guardian row carries none of them. So the children are
                  resolved first and the guardians are whoever
                  `guardian_students` links to them.
                */
                final studentIds = await _studentsMatching(
                  classes: segment.classes,
                  houses: segment.houses,
                  genders: segment.genders,
                  routes: segment.routes,
                  children: segment.children,
                );

                if (studentIds != null) {
                  // Facets were set and matched nobody. Falling through would
                  // address every guardian in the school.
                  if (studentIds.isEmpty) break;

                  final links = <String>{};
                  for (final slice in _slices(studentIds, _chunk)) {
                    final rows = await _pageAll(
                      (from, to) => c
                          .from('guardian_students')
                          .select('guardian_id')
                          .inFilter('student_id', slice)
                          .order('guardian_id')
                          .range(from, to),
                    );
                    for (final r in rows) {
                      links.add(_str(r['guardian_id']));
                    }
                  }
                  if (links.isEmpty) {
                    // Children matched, and not one of them has a guardian
                    // linked. On a real roll that does not happen — see
                    // [AudienceReach.linkWall].
                    linkWall = true;
                    break;
                  }
                  narrow = links.toList();
                }
              }

              final rows = <Map<String, dynamic>>[];
              if (narrow == null) {
                rows.addAll(await _pageAll((from, to) {
                  var q = c
                      .from('guardians')
                      .select('id, phone, email, profile_id, relation')
                      .eq('is_active', true);
                  if (relations.isNotEmpty) q = q.inFilter('relation', relations);
                  return q.order('id').range(from, to);
                }));
              } else {
                for (final slice in _slices(narrow, _chunk)) {
                  rows.addAll(await _pageAll((from, to) {
                    var q = c
                        .from('guardians')
                        .select('id, phone, email, profile_id, relation')
                        .eq('is_active', true)
                        .inFilter('id', slice);
                    if (relations.isNotEmpty) q = q.inFilter('relation', relations);
                    return q.order('id').range(from, to);
                  }));
                }
              }

              for (final r in rows) {
                people.add(_Person(
                  kind: 'parents',
                  id: _str(r['id']),
                  phone: _strOrNull(r['phone']),
                  email: _strOrNull(r['email']),
                  profileId: _strOrNull(r['profile_id']),
                ));
              }
              break;
            }

          case 'staff':
            {
              final byId = segment.ids.isNotEmpty;
              final rows = <Map<String, dynamic>>[];

              if (byId) {
                for (final slice in _slices(segment.ids, _chunk)) {
                  rows.addAll(await _pageAll((from, to) => c
                      .from('staff')
                      .select('id, phone, email, profile_id')
                      .eq('status', 'active')
                      .inFilter('id', slice)
                      .order('id')
                      .range(from, to)));
                }
              } else {
                rows.addAll(await _pageAll((from, to) {
                  var q = c
                      .from('staff')
                      .select('id, phone, email, profile_id')
                      .eq('status', 'active');
                  // ANDed: "Teaching" AND "Head of Department" AND female is
                  // three narrowings of one list, not three lists joined.
                  if (segment.filters.isNotEmpty) {
                    q = q.inFilter('department_id', segment.filters);
                  }
                  if (segment.roles.isNotEmpty) q = q.inFilter('role_id', segment.roles);
                  // The letter alone — `staff.gender` is tidy where
                  // `students.gender` is not. Same as `audience.ts`.
                  if (segment.genders.isNotEmpty) q = q.inFilter('gender', segment.genders);
                  return q.order('id').range(from, to);
                }));
              }

              // Staff ride on their own table (0294), never on
              // `transport_assignments` — that one is what the fee engine
              // reads, and staff ride free.
              final riders = !byId && segment.routes.isNotEmpty
                  ? await _ridersOn('transport_staff_assignments', 'staff_id', segment.routes)
                  : null;

              for (final r in rows) {
                final id = _str(r['id']);
                if (riders != null && !riders.contains(id)) continue;
                people.add(_Person(
                  kind: 'staff',
                  id: id,
                  phone: _strOrNull(r['phone']),
                  email: _strOrNull(r['email']),
                  profileId: _strOrNull(r['profile_id']),
                ));
              }
              break;
            }

          case 'students':
            {
              final byId = segment.ids.isNotEmpty;
              final rows = <Map<String, dynamic>>[];

              if (byId) {
                for (final slice in _slices(segment.ids, _chunk)) {
                  rows.addAll(await _pageAll((from, to) => c
                      .from('students')
                      .select('id, phone, guardian_phone, email')
                      .eq('status', 'active')
                      .inFilter('id', slice)
                      .order('id')
                      .range(from, to)));
                }
              } else {
                rows.addAll(await _pageAll((from, to) {
                  var q = c
                      .from('students')
                      .select('id, phone, guardian_phone, email')
                      .eq('status', 'active');
                  // A class id and a section id are both unambiguous on their
                  // own, so one list carries either: the picker sends a
                  // section id when a section was ticked and a class id when
                  // the whole class was.
                  if (segment.filters.isNotEmpty) {
                    final ids = segment.filters.join(',');
                    q = q.or('class_id.in.($ids),section_id.in.($ids)');
                  }
                  // `classes` is read too, so a campaign that also addresses
                  // parents does not quietly lose its class narrowing here.
                  if (segment.classes.isNotEmpty) {
                    final ids = segment.classes.join(',');
                    q = q.or('class_id.in.($ids),section_id.in.($ids)');
                  }
                  if (segment.houses.isNotEmpty) q = q.inFilter('house_id', segment.houses);
                  if (segment.genders.isNotEmpty) {
                    q = q.inFilter('gender', genderSpellings(segment.genders));
                  }
                  return q.order('id').range(from, to);
                }));
              }

              final riders = !byId && segment.routes.isNotEmpty
                  ? await _ridersOn('transport_assignments', 'student_id', segment.routes)
                  : null;

              for (final r in rows) {
                final id = _str(r['id']);
                if (riders != null && !riders.contains(id)) continue;
                people.add(_Person(
                  kind: 'students',
                  id: id,
                  // The guardian's number first: it is the one a school dials,
                  // and a child's own phone is often the child's.
                  phone: _strOrNull(r['guardian_phone']) ?? _strOrNull(r['phone']),
                  email: _strOrNull(r['email']),
                  // Students reach the portal through their own login, which
                  // this table does not carry. Null rather than guessed.
                  profileId: null,
                ));
              }
              break;
            }

          case 'applicants':
            {
              final byId = segment.ids.isNotEmpty;
              final rows = <Map<String, dynamic>>[];

              if (byId) {
                for (final slice in _slices(segment.ids, _chunk)) {
                  rows.addAll(await _pageAll((from, to) => c
                      .from('admission_enquiries')
                      .select('id, phone, email')
                      .inFilter('id', slice)
                      .order('id')
                      .range(from, to)));
                }
              } else {
                rows.addAll(await _pageAll((from, to) {
                  var q = c.from('admission_enquiries').select('id, phone, email');
                  if (segment.filters.isNotEmpty) q = q.inFilter('status', segment.filters);
                  if (segment.genders.isNotEmpty) {
                    q = q.inFilter('gender', genderSpellings(segment.genders));
                  }
                  return q.order('id').range(from, to);
                }));
              }

              for (final r in rows) {
                people.add(_Person(
                  kind: 'applicants',
                  id: _str(r['id']),
                  phone: _strOrNull(r['phone']),
                  email: _strOrNull(r['email']),
                  profileId: null,
                ));
              }
              break;
            }

          case 'others':
            {
              // Vendors carry neither a role nor a gender; only `ids` narrows
              // them, and it narrows the fetched rows rather than the query —
              // which is what `audience.ts` does.
              final rows = await _pageAll((from, to) => c
                  .from('inventory_suppliers')
                  .select('id, phone_no, email_id')
                  .eq('status', true)
                  .order('id')
                  .range(from, to));

              for (final r in rows) {
                final id = _str(r['id']);
                if (segment.ids.isNotEmpty && !segment.ids.contains(id)) continue;
                people.add(_Person(
                  kind: 'others',
                  id: id,
                  phone: _strOrNull(r['phone_no']),
                  email: _strOrNull(r['email_id']),
                  profileId: null,
                ));
              }
              break;
            }
        }
      }
    } catch (e) {
      debugPrint('[comms] audience resolution failed: $e');
      // Thrown back, so the panel says "the count could not be worked out"
      // rather than showing noughts. Leaving the zeroes on screen reads as
      // "this group is empty", which is the exact "no recipients is not an
      // error" trap this whole module is written to avoid.
      rethrow;
    }

    return _reachOf(_dedupe(people), await _pushableProfiles(), linkWall: linkWall);
  }

  /// Which of these people each channel can actually reach. Mirrors
  /// `audience.ts#reachOf`, figure for figure.
  static AudienceReach _reachOf(
    List<_Person> people,
    Set<String> pushable, {
    bool linkWall = false,
  }) {
    var pushOk = 0, pushMissing = 0, devices = 0;
    var mailOk = 0, mailMissing = 0, mailBad = 0;
    var smsOk = 0, smsMissing = 0, smsBad = 0;
    var unreachable = 0;
    var smartSms = 0;
    final combos = <String, int>{};

    for (final person in people) {
      // Eligible: they hold a login, so the bell reaches them.
      final hasPush = person.profileId != null;
      if (hasPush) {
        pushOk++;
        // And of those, the ones a push will actually wake while the app is shut.
        if (pushable.contains(person.profileId)) devices++;
      } else {
        pushMissing++;
      }

      final hasEmail = isMailable(person.email);
      if (hasEmail) {
        mailOk++;
      } else if ((person.email ?? '').trim().isNotEmpty) {
        mailBad++;
      } else {
        mailMissing++;
      }

      final hasSms = isDialable(person.phone);
      if (hasSms) {
        smsOk++;
      } else if ((person.phone ?? '').trim().isNotEmpty) {
        smsBad++;
      } else {
        smsMissing++;
      }

      if (!hasPush && !hasEmail && !hasSms) unreachable++;

      /*
        And whether the CASCADE would reach for SMS to carry this one.

        The push test here is the cascade's — a registered device — and not
        the looser "holds a login" above: a push only stops the cascade if it
        arrives while the app is shut. Kept in step with `routeCascade` in
        `deliver.ts`, which is the code that actually routes the send.
      */
      final deviceOk = person.profileId != null && pushable.contains(person.profileId);
      if (!deviceOk && !hasEmail && hasSms) smartSms++;

      // The order is fixed so the same person always lands on the same key.
      final signature = [
        if (hasPush) 'push',
        if (hasEmail) 'email',
        if (hasSms) 'sms',
      ].join(',');
      combos[signature] = (combos[signature] ?? 0) + 1;
    }

    return AudienceReach(
      total: people.length,
      push: ChannelReach(reachable: pushOk, missing: pushMissing),
      devices: devices,
      email: ChannelReach(reachable: mailOk, missing: mailMissing, invalid: mailBad),
      sms: ChannelReach(reachable: smsOk, missing: smsMissing, invalid: smsBad),
      unreachable: unreachable,
      smartSms: smartSms,
      combos: combos,
      linkWall: linkWall,
    );
  }

  /// The profile ids with at least one device registered.
  ///
  /// ── Why this can honestly come back empty ─────────────────────────────
  /// `device_tokens` is readable by its owner, or by a **school admin** —
  /// nobody else. So for an ordinary teacher this set is their own row and
  /// nothing more, and the "will wake a closed app" figure reads low. The web
  /// composer is subject to the identical policy; it is the policy that is
  /// narrow, not this read. It never affects what is SENT: the sweep resolves
  /// devices with the service role.
  static Future<Set<String>> _pushableProfiles() async {
    final c = _c;
    if (c == null) return const {};
    try {
      final rows = await _pageAll((from, to) =>
          c.from('device_tokens').select('profile_id').order('profile_id').range(from, to));
      return {for (final r in rows) _str(r['profile_id'])};
    } catch (e) {
      debugPrint('[comms] device token read failed: $e');
      return const {};
    }
  }

  /// The students a segment's student-shaped facets describe.
  ///
  /// Returns null when none of them is set, which means "no constraint" — the
  /// caller must not confuse that with the empty list, which means "these
  /// facets were set and nobody matched". Getting those two the same way
  /// round is how a campaign addressed to one empty house goes to the whole
  /// school.
  static Future<List<String>?> _studentsMatching({
    required List<String> classes,
    required List<String> houses,
    required List<String> genders,
    required List<String> routes,
    required List<String> children,
  }) async {
    final c = _c;
    if (c == null) return null;
    if (classes.isEmpty &&
        houses.isEmpty &&
        genders.isEmpty &&
        routes.isEmpty &&
        children.isEmpty) {
      return null;
    }

    final rows = <Map<String, dynamic>>[];
    if (children.isNotEmpty) {
      for (final slice in _slices(children, _chunk)) {
        rows.addAll(await _pageAll((from, to) {
          var q = c
              .from('students')
              .select('id')
              .eq('status', 'active')
              .inFilter('id', slice);
          q = _narrowStudents(q, classes: classes, houses: houses, genders: genders);
          return q.order('id').range(from, to);
        }));
      }
    } else {
      rows.addAll(await _pageAll((from, to) {
        var q = c.from('students').select('id').eq('status', 'active');
        q = _narrowStudents(q, classes: classes, houses: houses, genders: genders);
        return q.order('id').range(from, to);
      }));
    }

    var ids = [for (final r in rows) _str(r['id'])];

    if (routes.isNotEmpty) {
      final riders = await _ridersOn('transport_assignments', 'student_id', routes);
      ids = [
        for (final id in ids)
          if (riders.contains(id)) id,
      ];
    }
    return ids;
  }

  static PostgrestFilterBuilder<T> _narrowStudents<T>(
    PostgrestFilterBuilder<T> query, {
    required List<String> classes,
    required List<String> houses,
    required List<String> genders,
  }) {
    var q = query;
    if (classes.isNotEmpty) {
      final ids = classes.join(',');
      q = q.or('class_id.in.($ids),section_id.in.($ids)');
    }
    if (houses.isNotEmpty) q = q.inFilter('house_id', houses);
    if (genders.isNotEmpty) q = q.inFilter('gender', genderSpellings(genders));
    return q;
  }

  /// Whoever rides any of these routes, today.
  ///
  /// A route is not stored on the assignment — the assignment names a STOP
  /// and the stop names the route — so this is two hops rather than one
  /// column. Rides that have already ended are excluded: a family that moved
  /// off the bus in April is not "on route 3" in September, and treating them
  /// as such is how a timetable change reaches people it does not concern.
  static Future<Set<String>> _ridersOn(String table, String column, List<String> routes) async {
    final c = _c;
    if (c == null) return const {};

    final stops = <String>[];
    for (final slice in _slices(routes, _chunk)) {
      final rows = await _pageAll((from, to) => c
          .from('transport_stops')
          .select('id')
          .inFilter('route_id', slice)
          .order('id')
          .range(from, to));
      stops.addAll([for (final r in rows) _str(r['id'])]);
    }
    if (stops.isEmpty) return const {};

    // Today, as the assignment tables store it — a local date, never
    // `toIso8601String()`, which in IST turns local midnight into yesterday.
    final now = DateTime.now();
    final today = '${now.year.toString().padLeft(4, '0')}-'
        '${now.month.toString().padLeft(2, '0')}-'
        '${now.day.toString().padLeft(2, '0')}';

    final riders = <String>{};
    for (final slice in _slices(stops, _chunk)) {
      final rows = await _pageAll((from, to) => c
          .from(table)
          .select(column)
          .inFilter('stop_id', slice)
          .lte('starts_on', today)
          .or('ends_on.is.null,ends_on.gte.$today')
          .order(column)
          .range(from, to));
      riders.addAll([for (final r in rows) _str(r[column])]);
    }
    return riders;
  }

  /// Walk a select to its end, a page at a time.
  static Future<List<Map<String, dynamic>>> _pageAll(
    PostgrestTransformBuilder<List<Map<String, dynamic>>> Function(int from, int to) build,
  ) async {
    final all = <Map<String, dynamic>>[];
    var from = 0;
    while (true) {
      final rows = await build(from, from + _page - 1);
      all.addAll([for (final r in rows) (r as Map).cast<String, dynamic>()]);
      if (rows.length < _page) break;
      from += _page;
      // A sanity ceiling. Twenty pages is twenty thousand people, which is
      // larger than any roll this product serves; a loop that cannot end is
      // worse than a count that is short and says so.
      if (from >= _page * 20) {
        debugPrint('[comms] a read stopped at $from rows — the count may be short');
        break;
      }
    }
    return all;
  }

  /* ---- attachments ------------------------------------------------------ */

  /// Upload straight to storage, under this session's own school.
  ///
  /// The path's first folder IS the tenant check — the storage policy compares
  /// it to `current_school_id()` — so it has to be the school the DATABASE
  /// resolves. `AppState.liveSchoolId` is read from `my_page_session()`, which
  /// is the session's own answer; anything else (a saved account's copy, a
  /// profile column) can be stale or null and the upload is then refused for a
  /// file the sender was perfectly entitled to attach.
  static Future<({String? error, CommsAttachment? file})> uploadAttachment({
    required String name,
    required Uint8List bytes,
    required String contentType,
  }) async {
    final c = _c;
    final schoolId = _schoolId;
    if (c == null) return (error: 'There is no connection to the school.', file: null);
    if (schoolId == null) {
      return (
        error: 'This session is not standing in a school yet, so a file cannot be '
            'attached. Open the screen again in a moment.',
        file: null,
      );
    }
    if (bytes.length > 10 * 1024 * 1024) {
      return (error: '$name is over 10 MB.', file: null);
    }

    final dot = name.lastIndexOf('.');
    final extension = dot > 0 ? name.substring(dot) : '';
    final stamp = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
    final path = '$schoolId/$stamp-${name.hashCode.toRadixString(36)}$extension';

    try {
      await c.storage.from('communication-attachments').uploadBinary(
            path,
            bytes,
            fileOptions: FileOptions(contentType: contentType.isEmpty ? null : contentType),
          );
      return (
        error: null,
        file: CommsAttachment(path, name, bytes.length, contentType),
      );
    } catch (e) {
      return (error: '$name could not be uploaded — ${_sentence(e)}', file: null);
    }
  }

  /// Who one campaign went to, what became of each attempt, and who read it.
  ///
  /// `campaign_recipients` (0596) is a definer for one reason that cannot be
  /// worked around: `notifications` is `user_id = auth.uid()`, so "who has
  /// opened the in-app copy of this circular" is a question the table will
  /// never answer to anybody but the person themselves. Once a definer exists
  /// for that, the gateway attempts and the board reads belong in it too —
  /// one round trip from a phone rather than four.
  ///
  /// It is gated on the campaign being this school's AND the caller holding
  /// `communication`, so the id alone is not the permission.
  static Future<({String? error, List<CampaignRecipient> rows})> recipients(
    String campaignId,
  ) async {
    final c = _c;
    if (c == null) {
      return (
        error: 'There is no connection to the school.',
        rows: const <CampaignRecipient>[],
      );
    }
    try {
      final rows = await c.rpc('campaign_recipients',
          params: {'p_campaign': campaignId, 'p_limit': 500});
      return (
        error: null,
        rows: [
          for (final r in (rows as List? ?? const []))
            if (r is Map)
              CampaignRecipient(
                source: _str(r['source']),
                name: _str(r['name']),
                kind: _str(r['kind']),
                channel: _str(r['channel']),
                status: _str(r['status']),
                error: _strOrNull(r['error']),
                at: DateTime.tryParse(_str(r['at']))?.toLocal(),
                readAt: DateTime.tryParse(_str(r['read_at']))?.toLocal(),
              ),
        ],
      );
    } catch (e) {
      debugPrint('[comms] recipients failed: $e');
      return (error: _sentence(e), rows: const <CampaignRecipient>[]);
    }
  }

  /// A link to one attachment, signed on demand.
  ///
  /// ── Why signed, and why not for long ─────────────────────────────────
  /// `communication-attachments` is a private bucket: a plain public URL
  /// would make every circular's enclosures readable by anybody who ever saw
  /// one link, for ever, across every school on the estate. A signed URL is
  /// scoped to one object and expires.
  ///
  /// Five minutes, which is the same lease the leave desk's papers get. It is
  /// long enough to hand the file to the system viewer and short enough that
  /// a link pasted into a chat has gone stale before anybody opens it — and
  /// the screen can always sign another.
  static Future<String?> attachmentUrl(CommsAttachment file) async {
    final c = _c;
    if (c == null) return null;
    try {
      return await c.storage
          .from('communication-attachments')
          .createSignedUrl(file.path, 300);
    } catch (e) {
      debugPrint('[comms] signing ${file.name} failed: $e');
      return null;
    }
  }

  /// Drop a file that was attached and then thought better of.
  ///
  /// Removed from storage too: a file dropped from a draft that never sends
  /// would otherwise sit in the bucket for ever with nothing referencing it.
  static Future<void> removeAttachment(String path) async {
    try {
      await _c?.storage.from('communication-attachments').remove([path]);
    } catch (e) {
      debugPrint('[comms] dropping an attachment failed: $e');
    }
  }

  /* ---- the write -------------------------------------------------------- */

  /// Write the campaign.
  ///
  /// One insert, and the same insert `composeCommunication` makes — `channel`
  /// and `audience` are still written because they are NOT NULL and because
  /// every list, filter and report predating the segment model reads them.
  /// `channel` names the board where this campaign carries one and otherwise
  /// takes the first of the cascade — the board is read off that column and
  /// off nothing else, which is set out at the line that writes it. `audience`
  /// is [audienceOf] the segments, which is 'all' only where they genuinely
  /// span more than one of the old five words. It used to be the literal 'all'
  /// always, and that put every staff notice on every parent's board — see
  /// 0589.
  ///
  /// [sendAt] null with [sendNow] false is a draft; [sendNow] means due now,
  /// which is what puts it in front of the next minute's sweep.
  static Future<({String? error, String? id, SaveOutcome? outcome})> save({
    required String mode,
    required List<String> channels,
    required List<CommsSegment> segments,
    required String title,
    required String body,
    required String priority,
    String? tag,
    String? templateId,
    String? dltTemplateId,
    DateTime? sendAt,
    bool sendNow = false,
    List<CommsAttachment> attachments = const [],
  }) async {
    final c = _c;
    final schoolId = _schoolId;
    if (c == null || _uid == null) {
      return (error: 'There is no connection to the school.', id: null, outcome: null);
    }
    if (schoolId == null) {
      return (
        error: 'This session is not standing in a school yet. Open the screen again '
            'in a moment.',
        id: null,
        outcome: null,
      );
    }

    final carriers = effectiveChannels(mode, channels);
    if (segments.isEmpty) {
      return (error: 'Choose who this is going to.', id: null, outcome: null);
    }
    if (carriers.isEmpty) {
      return (error: 'Pick at least one way to send this.', id: null, outcome: null);
    }
    if (title.trim().length < 3) {
      return (error: 'Give the message a subject.', id: null, outcome: null);
    }
    if (body.trim().length < 3) {
      return (error: 'Write the message.', id: null, outcome: null);
    }
    // The same refusal `composeSchema` makes, in the same words and for the
    // same reason: an Indian operator accepts an unregistered transactional
    // SMS and drops it downstream, so the sender sees "sent" and the parent
    // sees nothing. Compose time is the only place that silence can be turned
    // into something somebody can act on.
    if (carriers.contains('sms') && (dltTemplateId == null || dltTemplateId.trim().isEmpty)) {
      return (
        error: 'SMS needs a DLT-approved template, or operators will drop it silently.',
        id: null,
        outcome: null,
      );
    }

    /*
      Does this school read its messages before they go?

      Asked of anything that will BE sent — now or at a named minute — and not
      of a plain draft, because nothing sends a draft. The condition is the
      line between "a decision has been made" and "this is still being
      written": a dated row is swept by machinery that asks only whether it is
      due, so a schedule has to clear the policy exactly as a send does.
      `release()` asks the same question for the same reason.
    */
    final policy = await approvalPolicy();
    final isAdmin = AppState.I.roleKey == 'admin' || AppState.I.roleKey == 'super_admin';
    final needsApproval = (sendNow || sendAt != null) &&
        policy.needsApproval(channels: carriers, authorIsAdmin: isAdmin);

    /*
      When it is due.

      A campaign waiting on an approver KEEPS the minute it was given. It used
      to be stripped of it — written `pending` with no date at all — because
      the sweep asks only whether a row is due and `claim_due_campaigns` (0511)
      says nothing about approval. The sweep asks now: the dispatch route
      refuses a `pending` or `rejected` row ahead of every delivery branch, so
      holding the date costs nothing and the school stops losing the one thing
      it actually chose. The web's composer made the same move, and the whole
      point is that the two surfaces answer "when does this go out" the same
      way for the same campaign.

      `sendNow` is the exception, and only because there is no minute to keep:
      an author pressing Send names no time, so an approved campaign is sent by
      the author pressing Send again — which is exactly what the browser does
      with a hand-pressed send it has to queue (`sendCommunication` leaves
      `scheduled_for` untouched there).
    */
    /*
      A notice board is published, not delivered.

      It names no gateway and reaches nobody through one — it is a page the
      portal reads — so a campaign carrying ONLY `notice` is finished the
      moment the row exists, and there is nothing for the sweep to do with it.
      That is the same conclusion the web's dispatcher reaches about a notice;
      sending it round the minute-by-minute sweep would add a minute's wait and
      a "Going out" label to something a family can already read.

      Only when it is going out NOW. A notice scheduled for Monday morning must
      still be a draft until Monday, which is the sweep's job, and one awaiting
      approval must not be on any board at all.
    */
    final noticeOnly = carriers.every((channel) => channel == 'notice');
    final publishNow = !needsApproval && sendNow && noticeOnly;

    final DateTime? due = publishNow
        ? null
        : needsApproval
            ? sendAt
            : sendNow
                ? DateTime.now()
                : sendAt;

    final outcome = needsApproval
        ? SaveOutcome.pendingApproval
        : publishNow
            ? SaveOutcome.published
            : due == null
                ? SaveOutcome.draft
                : sendNow
                    ? SaveOutcome.sending
                    : SaveOutcome.scheduled;

    try {
      final row = await c
          .from('communications')
          .insert({
            'school_id': schoolId,
            'title': title.trim(),
            'body': body.trim(),
            /*
              The board is read off THIS column, not off `channels`.

              This used to be `carriers.first`, and `_carriers` appends
              'notice' LAST — after the message's own carriers — so a campaign
              with "Put it on the notice board as well" ticked was stored with
              `channel` = 'push' (or 'email', or 'sms'). Every board reader
              keys on the singular column and nothing anywhere reads the
              `channels` array for board visibility: `portal_notice_board`
              (0450), `notice_visible_to_me` (0117/0319) and the board arm of
              `my_staff_inbox` (0592) all filter `c.channel = 'notice'`. So the
              tick was a no-op that reported success — the text went out and
              the promised copy "standing in Notices, to be read again after
              the text has been deleted from a phone" was never put up, with
              no screen on either surface saying so.

              Naming the board here costs the message leg nothing. A campaign
              composed on the phone always carries segments, and the segment
              branch of the dispatcher routes off `channels` alone — the
              singular column is only reported back in its result line (see
              the comment at dispatch/route.ts:184, which says in so many
              words that for a segment campaign this column "is only the first
              of several"). `deliverSegmented` then strips 'notice' out of its
              own carriers, so the board never takes a place in the cascade.

              The folders do not move either: both mailboxes decide "this is a
              notice" from `channels.every(== 'notice')` — [Campaign.isNotice]
              here, `isNoticeOnly` on the web — so a mixed campaign still
              files under Messages, which is what it is.
            */
            'channel': carriers.contains('notice') ? 'notice' : carriers.first,
            // Derived, not hard-coded: see [audienceOf]. A notice addressed to
            // staff alone must not say 'all', because the board's own rule is
            // read off this column and 'all' is the one word that defeats it.
            'audience': audienceOf(segments),
            'mode': mode,
            'channels': carriers,
            'segments': [for (final s in segments) s.toJson()],
            'priority': priority,
            'tag': _strOrNull(tag),
            'dlt_template_id': _strOrNull(dltTemplateId),
            'template_id': _strOrNull(templateId),
            'scheduled_for': due?.toUtc().toIso8601String(),
            'attachments': [for (final a in attachments) a.toJson()],
            'status': publishNow ? 'sent' : 'draft',
            if (publishNow) 'sent_at': DateTime.now().toUtc().toIso8601String(),
            'created_by': _uid,
            if (needsApproval) 'approval_status': 'pending',
            if (needsApproval) 'submitted_at': DateTime.now().toUtc().toIso8601String(),
            if (needsApproval) 'submitted_by': _uid,
          })
          .select('id')
          .single();

      final id = _str(row['id']);

      if (needsApproval) {
        /*
          The approval trail, written by the author as the web's own
          `sendCommunication` writes it. Not fatal if it is refused: the
          campaign IS pending either way, and losing the audit line is better
          than losing the campaign. The approvals screen reads the row, not
          this table, so nothing on it goes missing.
        */
        try {
          await c.from('communication_approval_events').insert({
            'school_id': schoolId,
            'communication_id': id,
            'action': 'submitted',
            'title': title.trim(),
            'body': body.trim(),
            'actor_id': _uid,
          });
        } catch (e) {
          debugPrint('[comms] the approval trail line was refused: $e');
        }
      }

      return (error: null, id: id, outcome: outcome);
    } catch (e) {
      debugPrint('[comms] campaign insert failed: $e');
      return (error: _sentence(e), id: null, outcome: null);
    }
  }

  /// Put a draft on its way — the one gesture that turns a kept campaign into
  /// a sent one.
  ///
  /// Dating the row is all it does. Everything that decides who hears it and
  /// how happens in the sweep, under the service role, with the same code the
  /// web uses — so a campaign released from a phone and one released at a desk
  /// are the same send.
  ///
  /// ── Why this asks about approval again ───────────────────────────────────
  /// Because the sweep does not. A campaign kept as a draft was never put to
  /// an approver — nothing was going to send it — and the moment it carries a
  /// date it WILL be sent, by machinery that only asks whether it is due. So
  /// the policy is applied at every door that dates a row, not only at the one
  /// in the composer. Without this, "keep as a draft, then Send it now" was a
  /// way round the school's own rule.
  ///
  /// A campaign an approver has already signed is released as asked: approval
  /// is a decision about the words, and it has been made.
  static Future<({String? error, SaveOutcome? outcome})> release(String id) async {
    final c = _c;
    if (c == null) return (error: 'There is no connection to the school.', outcome: null);

    try {
      final row = await c
          .from('communications')
          .select('id, status, approval_status, channels, channel, created_by, title, body, school_id')
          .eq('id', id)
          .maybeSingle();

      if (row == null) {
        return (error: 'That campaign no longer exists.', outcome: null);
      }
      if (_str(row['status']) != 'draft') {
        return (
          error: 'That campaign has already gone out — reload the list to see '
              'what happened to it.',
          outcome: null,
        );
      }
      if (_str(row['approval_status']) == 'pending') {
        return (
          error: 'That campaign is waiting for its approver and cannot be sent yet.',
          outcome: null,
        );
      }
      if (_str(row['approval_status']) == 'rejected') {
        return (
          error: 'That campaign was sent back by its approver. Edit it at the '
              'browser and submit it again.',
          outcome: null,
        );
      }

      // The channels it ACTUALLY carries. `channel` alone holds the first of a
      // segment campaign's cascade, so reading it would let a three-channel
      // message out on the strength of its cheapest one.
      final carriers = (row['channels'] as List? ?? const []).isEmpty
          ? [_str(row['channel'])]
          : [for (final ch in row['channels'] as List) _str(ch)];

      final alreadyApproved = _str(row['approval_status']) == 'approved';
      final policy = await approvalPolicy();
      final isAdmin = AppState.I.roleKey == 'admin' || AppState.I.roleKey == 'super_admin';
      final needsApproval = !alreadyApproved &&
          policy.needsApproval(channels: carriers, authorIsAdmin: isAdmin);

      if (needsApproval) {
        await c
            .from('communications')
            .update({
              'approval_status': 'pending',
              'submitted_at': DateTime.now().toUtc().toIso8601String(),
              'submitted_by': _uid,
              // Cleared with the submission: a note from a previous refusal
              // standing against a freshly submitted campaign reads as though
              // it had been refused again.
              'approval_note': null,
              'approval_by': null,
              'approval_at': null,
              // Deliberately NOT dated. See the header.
              'scheduled_for': null,
            })
            .eq('id', id)
            .eq('status', 'draft');

        try {
          await c.from('communication_approval_events').insert({
            'school_id': _str(row['school_id']),
            'communication_id': id,
            'action': 'submitted',
            'title': _str(row['title']),
            'body': _str(row['body']),
            'actor_id': _uid,
          });
        } catch (e) {
          debugPrint('[comms] the approval trail line was refused: $e');
        }

        return (error: null, outcome: SaveOutcome.pendingApproval);
      }

      // A notice board is published, not delivered — same reasoning as in
      // `save()`, and the same reason this does not hand it to the sweep.
      final noticeOnly = carriers.every((channel) => channel == 'notice');

      final rows = await c
          .from('communications')
          .update({
            if (noticeOnly) 'status': 'sent',
            if (noticeOnly) 'sent_at': DateTime.now().toUtc().toIso8601String(),
            if (!noticeOnly) 'scheduled_for': DateTime.now().toUtc().toIso8601String(),
            // Cleared, so a campaign that failed once can be sent again
            // without the old sentence standing against it — and because the
            // ten-minute claim lease in `claim_due_campaigns` deliberately
            // skips rows that carry an error.
            'error': null,
            'dispatch_claimed_at': null,
          })
          .eq('id', id)
          .eq('status', 'draft')
          .select('id');

      if (rows.isEmpty) {
        return (
          error: 'That campaign is no longer a draft — reload the list to see '
              'where it got to.',
          outcome: null,
        );
      }
      return (
        error: null,
        outcome: noticeOnly ? SaveOutcome.published : SaveOutcome.sending,
      );
    } catch (e) {
      return (error: _sentence(e), outcome: null);
    }
  }

  /// Hold a scheduled campaign back. Clearing the date is the whole act: the
  /// sweep asks for `scheduled_for <= now()` and a row without one is invisible
  /// to it.
  static Future<String?> unschedule(String id) async {
    final c = _c;
    if (c == null) return 'There is no connection to the school.';
    try {
      final rows = await c
          .from('communications')
          .update({'scheduled_for': null, 'dispatch_claimed_at': null})
          .eq('id', id)
          .eq('status', 'draft')
          .select('id');
      if (rows.isEmpty) {
        return 'That campaign has already gone out.';
      }
      return null;
    } catch (e) {
      return _sentence(e);
    }
  }

  /* ---- the decisions ---------------------------------------------------- */

  /// Sign a message off.
  ///
  /// ── Where the rules actually live ──────────────────────────────────────
  /// In the database. `guard_communication_send` refuses a decision from
  /// somebody outside the school's named approval route, and refuses a
  /// self-approval where the school forbids one. That is the guard, and it
  /// holds whatever any client believes.
  ///
  /// The checks below are not a second guard, they are TRANSLATION: a trigger
  /// raises a sentence and PostgREST wraps it, and without reading it back out
  /// an approver gets a toast about a constraint. `_sentence` unwraps it; these
  /// catch the two commonest refusals before the round trip so the sheet can
  /// say them immediately.
  ///
  /// `.eq('approval_status', 'pending')` on the update is the real race guard:
  /// two approvers on two phones both see the same queue, and the second one's
  /// write finds nothing and says so rather than overwriting the first
  /// decision.
  static Future<String?> approve(String id, {String? remark}) =>
      _decide(id, approved: true, remark: remark);

  /// Send it back, with the reason the author has to work from.
  static Future<String?> reject(String id, {String? remark}) =>
      _decide(id, approved: false, remark: remark);

  static Future<String?> _decide(
    String id, {
    required bool approved,
    String? remark,
  }) async {
    final c = _c;
    final me = _uid;
    final schoolId = _schoolId;
    if (c == null || me == null) return 'There is no connection to the school.';

    final note = (remark ?? '').trim();
    final policy = await approvalPolicy();

    if (!approved && policy.requireRejectRemark && note.isEmpty) {
      return 'Say why it is being sent back — the author has nothing else to '
          'go on.';
    }

    /*
      The message as it stands, read BEFORE the decision.

      Two things come off it. The author, for the self-approval refusal below
      — read rather than assumed, because a person holding `approve` is
      usually also writing messages. And the WORDS, for the trail line at the
      bottom: `communication_approval_events` carries `title` and `body`, and
      the web's `trail()` fills them on every one of its five actions. This
      side was inserting the action and the remark alone, so the queue's
      history could say a message had been sent back and not what it said when
      it was — which is the whole reason the columns exist, and the reason an
      approver on the phone cannot see what was changed after a rejection.

      Read unconditionally, where the author check used to be read only when
      self-approval was forbidden: the snapshot is wanted either way, and one
      round trip answers both questions.
    */
    try {
      final row = await c
          .from('communications')
          .select('created_by, title, body')
          .eq('id', id)
          .maybeSingle();
      if (!policy.allowSelfApproval &&
          approved &&
          row != null &&
          _strOrNull(row['created_by']) == me) {
        return 'You cannot approve a message you wrote yourself at this '
            'school.';
      }

      final rows = await c
          .from('communications')
          .update({
            'approval_status': approved ? 'approved' : 'rejected',
            'approval_by': me,
            'approval_at': DateTime.now().toUtc().toIso8601String(),
            'approval_note': note.isEmpty ? null : note,
            /*
              A signature RELEASES a dated campaign, and that takes two more
              columns than it looks like it should.

              A campaign held for approval keeps the minute its author chose
              (see `save`), and the dispatch sweep refuses a `pending` row by
              writing an `error` sentence onto it and KEEPING its claim —
              under 0511's lease a row carrying an error is out of the sweep
              for good. So an approval that cleared neither would have signed
              off a campaign that then never went out at all, with the row's
              own error line still reading "waiting for approval" after the
              approver had answered. That was already reachable before this:
              the browser's composer has been keeping the date on a pending
              row, and nothing stops the approver being on a phone.
              `approveMessage` clears exactly these two, for exactly this.

              Only on an approval, and unconditionally there: the one thing
              `error` can hold at this point is a refusal this decision has
              just overturned. A rejection leaves both standing, because the
              sweep's sentence about a campaign its approver sent back is true
              and the author is the person who needs to read it.

              This still does not SEND an undated campaign — the author
              presses Send, as the queue screen says. It releases one that
              already carries the minute it was given.
            */
            if (approved) 'error': null,
            if (approved) 'dispatch_claimed_at': null,
          })
          .eq('id', id)
          // Only a message still WAITING can be decided. Without this the
          // second of two approvers silently overwrites the first.
          .eq('approval_status', 'pending')
          .select('id');

      if (rows.isEmpty) {
        return 'That one is no longer waiting — somebody has already decided '
            'it. Reload the queue.';
      }

      /*
        The trail, written as the web's own `trail()` writes it.

        Not fatal if it is refused: the decision IS made either way, and losing
        the audit line is better than telling an approver their signature did
        not take when it did.
      */
      if (schoolId != null) {
        try {
          await c.from('communication_approval_events').insert({
            'school_id': schoolId,
            'communication_id': id,
            'action': approved ? 'approved' : 'rejected',
            'remark': note.isEmpty ? null : note,
            // What it said at the moment it was decided — see the read above.
            'title': _strOrNull(row?['title']),
            'body': _strOrNull(row?['body']),
            'actor_id': me,
          });
        } catch (e) {
          debugPrint('[comms] approval trail failed: $e');
        }
      }
      return null;
    } catch (e) {
      return _sentence(e);
    }
  }

  /// Pull your own message back out of the queue.
  ///
  /// The author's escape hatch: one submitted by mistake, or overtaken by
  /// events, should not sit in somebody else's list waiting to be read. It
  /// goes back to being a plain draft and the send will queue it again if the
  /// rules still say so.
  ///
  /// ── What this used to write, and why it could never work ──────────────
  /// `approval_status: 'none'`. There is no such state on a campaign:
  /// `communications_approval_status_check` (0303) permits exactly
  /// `not_required`, `pending`, `approved` and `rejected`, so every single
  /// withdrawal raised 23514 and the author got the Postgres constraint
  /// sentence through `_sentence`. The `'none'` vocabulary belongs to a
  /// different table — `communication_templates.approval_status` (0298) —
  /// which is almost certainly where it was copied from. The one escape
  /// hatch on that card was broken from the day it was drawn, and the only
  /// way back out of the queue was to find a browser.
  ///
  /// `not_required` is what the web's `withdrawFromApproval` writes, and it
  /// is the right word: it means both "this school does not ask" and "nobody
  /// has been asked", which is what a plain draft is again.
  static Future<String?> withdraw(String id) async {
    final c = _c;
    final me = _uid;
    final schoolId = _schoolId;
    if (c == null) return 'There is no connection to the school.';
    try {
      // The words, for the trail line at the bottom — `withdrawFromApproval`
      // snapshots them too, and a history that cannot say what was pulled back
      // is a history of actions with no subject. Best effort: a refused read
      // leaves the line without its snapshot rather than refusing the
      // withdrawal.
      Map<String, dynamic>? snapshot;
      try {
        final found =
            await c.from('communications').select('title, body').eq('id', id).maybeSingle();
        snapshot = found?.cast<String, dynamic>();
      } catch (e) {
        debugPrint('[comms] withdrawal snapshot read failed: $e');
      }

      final rows = await c
          .from('communications')
          .update({
            'approval_status': 'not_required',
            /*
              All of it goes, exactly as `withdrawFromApproval` clears it.

              The old update left `submitted_at`, `submitted_by`,
              `approval_by` and `approval_at` standing, so even with a legal
              status the row would have gone on reading as something that had
              been put to an approver — a submission date with no submission
              behind it, and an approvals screen and a trail that disagree.
              They are the remains of a request that no longer stands.
            */
            'approval_note': null,
            'submitted_at': null,
            'submitted_by': null,
            'approval_by': null,
            'approval_at': null,
            /*
              And the date, for the reason the web spells out: the row is
              `not_required` again and the sweep reads nothing but
              `status = 'draft'` and a date, so a dated row pulled back out of
              the queue would have gone out at its own minute with no
              signature on it. `Comms.save` never dates a pending row, but one
              submitted at a desk can carry a schedule, and this is the same
              door.

              The claim and the sweep's "waiting for approval" sentence go too
              (0511's lease): they are what stops the row being looked at
              again, and it is a live draft now.
            */
            'scheduled_for': null,
            'error': null,
            'dispatch_claimed_at': null,
          })
          .eq('id', id)
          // Only a message still WAITING can be pulled back — the same race
          // guard `_decide` uses, and the reason this reports rather than
          // overwrites when an approver got there first.
          .eq('approval_status', 'pending')
          .select('id');
      if (rows.isEmpty) {
        return 'That one is no longer waiting — somebody has already decided it.';
      }

      /*
        The trail line, as the web's own `trail()` writes it on a withdrawal.
        `withdrawn` is one of the five actions the events table's check
        permits (0303:187). Not fatal if it is refused: the message IS back in
        drafts either way, and losing the audit line is better than telling an
        author their withdrawal did not take when it did.
      */
      if (schoolId != null && me != null) {
        try {
          await c.from('communication_approval_events').insert({
            'school_id': schoolId,
            'communication_id': id,
            'action': 'withdrawn',
            'title': _strOrNull(snapshot?['title']),
            'body': _strOrNull(snapshot?['body']),
            'actor_id': me,
          });
        } catch (e) {
          debugPrint('[comms] the withdrawal trail line was refused: $e');
        }
      }
      return null;
    } catch (e) {
      return _sentence(e);
    }
  }

  /// Throw a message away.
  ///
  /// ── Who may ──────────────────────────────────────────────────────────
  /// The colleague who wrote it, or an administrator. The same rule
  /// `deleteCommunication` applies on the web, and for the same reason:
  /// `created_by` is `on delete set null`, so a message written by somebody
  /// who has left has no author to delete it, and without the administrator
  /// override those rows would be permanent.
  ///
  /// The check is made here so the refusal is a sentence. RLS decides the
  /// actual outcome, and a row this login may not touch comes back as nothing
  /// deleted rather than as a deletion.
  /// Change the words of a notice that is up — its author, the same day.
  /// `edit_my_notice` (0653) is the rule and words its own refusals. Null on
  /// success, otherwise the sentence to show.
  static Future<String?> editNotice(String id, String title, String body) async {
    final c = _c;
    if (c == null || _uid == null) return 'There is no connection to the school.';
    if (title.trim().isEmpty || body.trim().isEmpty) {
      return 'A notice needs a title and some text.';
    }
    try {
      await c.rpc('edit_my_notice',
          params: {'p_id': id, 'p_title': title.trim(), 'p_body': body.trim()});
      return null;
    } on PostgrestException catch (e) {
      return e.message;
    } catch (e) {
      return _sentence(e);
    }
  }

  static Future<String?> remove(String id, {required bool isAdmin}) async {
    final c = _c;
    final me = _uid;
    if (c == null || me == null) return 'There is no connection to the school.';
    try {
      final row = await c
          .from('communications')
          .select('created_by, channel, status, sent_at')
          .eq('id', id)
          .maybeSingle();
      if (row == null) return 'That message no longer exists.';
      if (!isAdmin && _strOrNull(row['created_by']) != me) {
        return 'Only the colleague who wrote this message can delete it.';
      }
      // A notice that is up comes down only on the day it went up (0653).
      final publishedNotice = _str(row['channel']) == 'notice' && _str(row['status']) == 'sent';
      if (publishedNotice &&
          !isAdmin &&
          !isSchoolToday(DateTime.tryParse(_str(row['sent_at'])))) {
        return 'A notice can only be deleted on the day it was put up.';
      }

      final rows =
          await c.from('communications').delete().eq('id', id).select('id');
      if (rows.isEmpty) {
        return 'That message could not be deleted under this login.';
      }
      return null;
    } catch (e) {
      return _sentence(e);
    }
  }

  /* ---- the list --------------------------------------------------------- */

  /// The school's recent campaigns, newest first.
  ///
  /// Read rather than invented: the screen this replaced listed the same three
  /// fixtures ("Sent · 404 delivered") in every tenant in the estate, which is
  /// a figure a head teacher could repeat to a parent.
  ///
  /// ── Whose campaigns, and from which year ─────────────────────────────────
  /// This used to ask for the school's last thirty rows and nothing else: every
  /// colleague's drafts, from every year the school has ever had. Both halves
  /// of that are narrowed on the web and were not here.
  ///
  /// `keepPendingAcrossYears` is for the approvals queue, which is the one
  /// screen the year must not hide anything from — see below.
  ///
  /// ── Why the default is 200 and not 30 ────────────────────────────────────
  /// The mailbox does not page, and it derives EVERY folder's count from this
  /// one slice (`comms_mailbox.dart#_folders`). So the bound was not a bound
  /// on a page, it was a bound on the arithmetic: a school past thirty
  /// campaigns could not reach the thirty-first at all, and its Sent, Drafts
  /// and Scheduled figures were each a count of whatever happened to be in the
  /// newest thirty. The web pages the same list with per-folder counts taken
  /// from the whole of it. 200 within one academic year is a term's post for a
  /// busy school, and the rows are narrow — no attachments bodies, no
  /// recipients. A real pager is the proper answer and is recorded as such;
  /// this is the part that can be true today.
  static Future<({String? error, List<Campaign> rows})> campaigns({
    int limit = 200,
    bool keepPendingAcrossYears = false,
  }) async {
    final c = _c;
    if (c == null) return (error: 'There is no connection to the school.', rows: const <Campaign>[]);
    try {
      var query = c
          .from('communications')
          .select('id, title, body, status, approval_status, approval_note, mode, '
              'channels, channel, priority, tag, scheduled_for, sent_at, '
              'created_at, created_by, delivered_count, failed_count, '
              'unreachable_count, error, attachments, segments, '
              'dispatch_claimed_at');

      /*
        Whose campaigns this person may read — the web's rule, verbatim.

        A message is something a colleague WROTE, and most are not the whole
        school's business: a class teacher's note to 8B is not the front desk's,
        and a list showing everybody's drafts is how one goes out under the
        wrong name. Admins see everything, as they do everywhere; so does
        anyone holding `approve` on communication, because that grant exists so
        a message can be signed off and nobody can approve what they cannot
        see. Everyone else sees their own.

        Narrowed in the QUERY and not in the widget, for the reason the web's
        own loader gives: a list filtered after the fact has already been sent
        to a phone belonging to somebody not entitled to it.

        RLS is not doing this job. `communications_select` admits the school,
        not the author, so without this the phone really was listing every
        colleague's unsent drafts — which is also why the author's name is
        resolved separately below.
      */
      final me = _uid;
      final seesEveryone = AppState.I.roleKey == 'admin' ||
          AppState.I.roleKey == 'super_admin' ||
          AppState.I.can('communication', 'approve');
      if (!seesEveryone && me != null) query = query.eq('created_by', me);

      /*
        And the year the rest of the app is on (0509).

        Every folder on the web's page is wrapped in its `filedUnder`, so a
        school looking at 2025-26 sees that year's post. The phone showed all
        of it at once, which is the same mailbox reporting different totals on
        the two surfaces. A row that predates 0509 was backfilled and a new one
        is filed by the trigger at 0509:101, so nothing is left unfiled.

        Applied ONLY when a year is known — the same guard the web states: a
        school that has declared no academic year has nothing selected in the
        header either, and narrowing on a year it does not have would empty
        every folder on the screen.

        The approvals queue asks for one exception, and the web grants the same
        one (approvals/page.tsx:58-60): anything still PENDING shows whatever
        year it was filed under. A message waiting on a signature is work to be
        done now, and hiding it because the header moved on is how it waits for
        ever.
      */
      final yearId = AppState.I.activeYear?.id;
      if (yearId != null) {
        query = keepPendingAcrossYears
            ? query.or('approval_status.eq.pending,academic_session_id.eq.$yearId')
            : query.eq('academic_session_id', yearId);
      }

      final rows = await query.order('created_at', ascending: false).limit(limit);

      /*
        Who wrote each one, resolved in a second query.

        NOT joined: `communications.created_by` points at `profiles`, and that
        join is refused by RLS for a non-admin — the list would silently lose
        its authors for exactly the people most likely to be reading it. The
        web's own page resolves it the same way and says so.

        Best effort: a list with no names on it is still the list.
      */
      final authorIds = {
        for (final r in rows)
          if (_strOrNull((r as Map)['created_by']) != null)
            _str(r['created_by']),
      };
      final names = <String, String>{};
      if (authorIds.isNotEmpty) {
        try {
          final people = await c
              .from('profiles')
              .select('id, full_name')
              .inFilter('id', authorIds.toList());
          for (final p in people) {
            final name = _str(p['full_name']).trim();
            if (name.isNotEmpty) names[_str(p['id'])] = name;
          }
        } catch (e) {
          debugPrint('[comms] campaign authors failed: $e');
        }
      }

      return (
        error: null,
        rows: [
          for (final r in rows)
            Campaign(
              id: _str(r['id']),
              title: _str(r['title']),
              body: _str(r['body']),
              status: _str(r['status']),
              approvalStatus: _str(r['approval_status']),
              mode: _str(r['mode']),
              // `channels` is the segment model's list; `channel` is the one
              // column every screen predating it reads. A row written before
              // 0143 has only the second.
              channels: (r['channels'] as List? ?? const []).isEmpty
                  ? [_str(r['channel'])]
                  : [for (final ch in r['channels'] as List) _str(ch)],
              priority: _str(r['priority']),
              tag: _strOrNull(r['tag']),
              scheduledFor: DateTime.tryParse(_str(r['scheduled_for']))?.toLocal(),
              sentAt: DateTime.tryParse(_str(r['sent_at']))?.toLocal(),
              createdAt:
                  DateTime.tryParse(_str(r['created_at']))?.toLocal() ?? DateTime.now(),
              delivered: _intOr(r['delivered_count'], 0),
              failed: _intOr(r['failed_count'], 0),
              unreachable: _intOr(r['unreachable_count'], 0),
              error: _strOrNull(r['error']),
              files: [
                for (final a in (r['attachments'] as List? ?? const []))
                  ?CommsAttachment.fromJson(a),
              ],
              segments: [
                for (final s in (r['segments'] as List? ?? const []))
                  if (s is Map) segmentTitles[_str(s['kind'])] ?? _str(s['kind']),
              ],
              claimed: _strOrNull(r['dispatch_claimed_at']) != null,
              createdBy: _strOrNull(r['created_by']),
              author: names[_str(r['created_by'])],
              approvalNote: _strOrNull(r['approval_note']),
            ),
        ],
      );
    } catch (e) {
      debugPrint('[comms] campaign list failed: $e');
      return (error: _sentence(e), rows: const <Campaign>[]);
    }
  }

  /* ---- the inbox -------------------------------------------------------- */

  /// What this system sent to the person holding the phone.
  ///
  /// ── Why this folder had to exist ──────────────────────────────────────
  /// Every other read in this file answers "what did we send out". None of
  /// them answered "what was I told", and the two are genuinely different
  /// questions: a clerk copied on every fee bounce, a head of department named
  /// on a leave application, a storekeeper warned about stock. The web's
  /// mailbox has opened on that folder since it was built — a mailbox that
  /// opens on the outbox is not a mailbox — and the phone opened on the
  /// outbox and had no other door.
  ///
  /// `my_staff_inbox` (0589) is a definer for the two reasons 0568 gives for
  /// the family's half: `message_log.recipient` holds what was DIALLED, so
  /// "is this mine" is a question about a set of address spellings, and the
  /// table is partitioned, where a policy change means replaying a policy set
  /// across every partition. It takes a limit and nothing else — the school is
  /// `current_school_id()` and the person is `auth.uid()` — so there is no
  /// argument this call could get wrong.
  static Future<({String? error, List<InboxItem> rows})> inbox({
    int limit = 150,
  }) async {
    final c = _c;
    if (c == null) {
      return (
        error: 'There is no connection to the school.',
        rows: const <InboxItem>[],
      );
    }
    try {
      final rows = await c.rpc('my_staff_inbox', params: {'p_limit': limit});
      final items = [
          for (final r in (rows as List? ?? const []))
            if (r is Map)
              InboxItem(
                id: _str(r['id']),
                source: _str(r['source']),
                channel: _str(r['channel']),
                status: _str(r['status']),
                purpose: _str(r['purpose']),
                createdAt: DateTime.tryParse(_str(r['created_at']))?.toLocal() ??
                    DateTime.now(),
                title: _strOrNull(r['title']),
                preview: _strOrNull(r['preview']),
                body: _strOrNull(r['body']),
                tag: _strOrNull(r['tag']),
                link: _strOrNull(r['link']),
                recipient: _strOrNull(r['recipient']),
                error: _strOrNull(r['error']),
                readAt: DateTime.tryParse(_str(r['read_at']))?.toLocal(),
                campaignId: _strOrNull(r['campaign_id']),
                sender: _strOrNull(r['sender']),
              ),
      ];
      // An inbox holds what ARRIVED. A delivery the gateway refused, or one
      // that was never attempted, did not reach this person, so it is not
      // theirs to see — the failure and its reason belong to the SENDER, who
      // sees them under Sent and on the recipient list.
      return (
        error: null,
        rows: [
          for (final i in items)
            if (!i.troubled && i.status != 'skipped') i,
        ],
      );
    } catch (e) {
      debugPrint('[comms] inbox failed: $e');
      return (error: _sentence(e), rows: const <InboxItem>[]);
    }
  }

  /// Record that this login has opened one.
  ///
  /// Two kinds carry a receipt and they live in different places. A bell row's
  /// is `notifications.read_at` — this person's own column, under a policy
  /// that is `user_id = auth.uid()`. A notice's is a ROW in
  /// `communication_reads` (0117), one per reader per notice, which is the
  /// same table the family portal's board has written since it had one: the
  /// question a school asks is *which* families have not seen the fee notice,
  /// and a counter answers nothing.
  ///
  /// A gateway delivery has neither, and never will — nobody knows whether an
  /// SMS was looked at.
  ///
  /// Best effort throughout: a failure is logged rather than shown, because an
  /// inbox that will not record the read is still an inbox worth reading.
  static Future<void> markRead(InboxItem item) async {
    final c = _c;
    if (c == null || item.readAt != null) return;
    final me = _uid;
    final school = _schoolId;
    try {
      if (item.source == 'bell') {
        await c
            .from('notifications')
            .update({'read_at': DateTime.now().toUtc().toIso8601String()})
            .eq('id', item.id);
      } else if (item.source == 'notice' && me != null && school != null) {
        await c.from('communication_reads').upsert({
          'communication_id': item.id,
          'profile_id': me,
          'school_id': school,
          'read_at': DateTime.now().toUtc().toIso8601String(),
        }, onConflict: 'communication_id,profile_id');
      }
    } catch (e) {
      debugPrint('[comms] mark read failed: $e');
    }
  }
}

/// One resolved person, as far as a count needs them.
class _Person {
  const _Person({
    required this.kind,
    required this.id,
    required this.phone,
    required this.email,
    required this.profileId,
  });
  final String kind, id;
  final String? phone, email, profileId;
}
