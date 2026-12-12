import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:uuid/uuid.dart';

import 'app_state.dart';
import 'portal_data.dart' show portalBaseUrl;

/* ==========================================================================
 * Chat, read and written live — the web app's messenger, on a phone.
 *
 * A SEPARATE file from `app_state.dart` for the same reason `desk_data.dart`
 * and `exam_data.dart` are: this is a data layer, not state. The fixtures in
 * `AppState` (`threads`, `chatDirectory`) stay exactly where they are and are
 * still what the showroom draws, because a signed-out phone has no school to
 * read from. Everything here needs a session.
 *
 * ── Why this talks to tables and RPCs, not to the web's server actions ────
 * It cannot reach them. `src/features/chat/actions.ts` is `'use server'` —
 * HTTP endpoints authorised through a cookie session this app does not hold,
 * and a portal login cannot reach `/api` at all. So every call here is either
 * PostgREST against a table whose RLS already says yes, or a `security
 * definer` RPC that re-asks the same question. The rules are the database's,
 * which is the only place the web and this app agree.
 *
 * Each function below is the mobile twin of one in `queries.ts`/`actions.ts`,
 * and the comments point at the trap the web learned about rather than
 * re-explaining the happy path. The two that matter most:
 *
 *   1. An unread count is NOT "rows I have not read". It is filtered by this
 *      person's own notification preference, and a 'mentions' thread only
 *      counts messages that actually name them (see `listConversations`).
 *   2. Realtime must be joined AFTER auth or RLS drops every row — the thing
 *      `AppState.startRealtime` already carries a comment about.
 * ========================================================================== */

SupabaseClient? get _c => AppState.I.client;
String? get _uid => AppState.I.session?.user.id;
String? get _schoolId => AppState.I.liveSchoolId;

/// True when there is a session to read a real conversation list with. The
/// showroom has none, and every screen branches on this rather than guessing
/// from an empty list — "no threads" and "no school" are different sentences.
bool get chatIsLive => _c != null && AppState.I.session != null;

/// Whether anybody has actually ANSWERED what this login is.
///
/// `AppState.roleKey` is `''` until `loadPermissions()` lands, or until the
/// vault's remembered row for this account is applied — and a failed
/// `my_page_session()` leaves it `''` on purpose, because `can()` opens every
/// page while nothing is known so that a dead network cannot lock a teacher
/// out of her own register. An empty role is therefore "not answered yet",
/// never "not a parent".
bool get chatRoleKnown => AppState.I.roleKey.isNotEmpty;

/// Whether chat must treat this login as a FAMILY.
///
/// `isPortalRole` is `roleKey == 'parent' || roleKey == 'student'`, so it says
/// FALSE for an unknown role — and chat used to read it raw. On a first
/// sign-in whose permission RPC failed, that handed a parent the whole staff
/// messenger: send-later, voice notes, saved replies, block, "remove from my
/// list", broadcasts, and a recipient picker drawn from `chat_directory`
/// rather than the four or five people 0404 curates.
///
/// This note used to end "and the database does not refuse that conversation
/// either — `chat_settings_allow_conversation` answers a parent↔parent pair
/// with a bare `return true` (0297), so the DM is really created". That was
/// true when it was written and is not any more: 0610 closed exactly that
/// hole, so a conversation now needs somebody who works at the school on one
/// side of it, and `chat_directory` filters on the same function — so the
/// directory a family login can see has stopped containing other families.
/// The sentence is corrected rather than deleted because it was the argument
/// for this getter, and an argument that has been answered must say so.
///
/// Fails CLOSED all the same, for the part 0610 does not cover. A family
/// handed the staff picker still reads out every member of staff in the
/// school, where the curated directory names their own children's teachers,
/// the principal and the office — and is still offered send-later, voice
/// notes, saved replies, Block and "remove from my list", none of which the
/// portal has. So until the role is known this login is offered the narrowest
/// surface there is: the family one. A staff login that lands here momentarily
/// sees its own curated directory and then widens the instant permissions
/// arrive, which is the harmless half of the mistake.
bool get chatTreatAsPortal => !chatRoleKnown || AppState.I.isPortalRole;

const _uuid = Uuid();

/// The bucket chat attachments live in (0113), and how long a signed URL for
/// one stays good. Fifteen minutes is the web's number; a thread open longer
/// than that re-signs on its next page load.
const chatBucket = 'chat-attachments';
const _signedTtl = 900;

/// The biggest file chat will take (0386) — mirrors the bucket's own
/// `file_size_limit`. The upload goes straight from here to Storage, so the
/// bucket is the real gate; a number here that disagreed would produce the
/// worse failure, a file accepted, uploaded for thirty seconds and then
/// refused by a bare 413.
const maxAttachmentBytes = 50 * 1024 * 1024;
const maxAttachmentLabel = '50 MB';

/// The longest body the OTHER surface will accept — `sendMessageSchema`'s
/// `z.string().trim().max(4000)`.
///
/// `messages.body` is a bare `text` column (0111) with no length constraint,
/// so a 10,000-character message keyed on a phone commits happily and is then
/// UN-EDITABLE in the browser: the edit form validates the body it was handed
/// and refuses it, naming a limit the person never chose. The ceiling is the
/// web's because the row is read on both surfaces.
const maxMessageBodyChars = 4000;

/// How many messages a page of a thread holds. The web's `PAGE_SIZE`.
const _pageSize = 30;

String _s(dynamic v) => (v ?? '').toString();
String? _sn(dynamic v) {
  final s = (v ?? '').toString().trim();
  return s.isEmpty ? null : s;
}

DateTime? _dt(dynamic v) {
  final s = _sn(v);
  if (s == null) return null;
  return DateTime.tryParse(s)?.toLocal();
}

/* -------------------------------------------------------------------------- */
/* Reads that are bounded by how much CHAT a person has                       */
/* -------------------------------------------------------------------------- */

/// One page of an unranged select. PostgREST stops at a thousand rows and
/// says nothing about it.
const _rowPage = 1000;

/// How many ids go into one `in.(…)`. A thousand UUIDs is a query string no
/// proxy will carry, so the same read is asked in slices. Mirrors
/// `comms_data.dart`'s `_chunk` and the web's `selectAllIn`.
const _idChunk = 120;

/// `in.(…)` has a URL to fit into, so every read carrying a list of ids walks
/// it in slices. Mirrors `comms_data.dart`'s helper of the same name.
Iterable<List<T>> _slices<T>(List<T> all, int size) sync* {
  for (var i = 0; i < all.length; i += size) {
    yield all.sublist(i, i + size > all.length ? all.length : i + size);
  }
}

/// Walk a select to its end, a page at a time.
///
/// ── Why the conversation list cannot use a bare `.select()` ───────────────
/// Every read behind the hub is bounded by how much chat a PERSON has, not by
/// anything the school configures, and at the thousand-row ceiling the list
/// does not get slow — it gets WRONG, in the four ways the web's own header
/// enumerates (`src/features/chat/queries.ts#listConversations`):
///
///   conversations   threads simply absent from the list. Not collapsed, not
///                   paginated: gone, with no way to reach them.
///   memberCounts    a tally. A group's member count stops climbing.
///   unread          a tally. Somebody back from two weeks' leave sees a
///                   badge that is confidently too small.
///   mentions        the worst of them: `message_mentions` for this profile
///                   has no conversation filter and no time bound at all, so
///                   it grows for as long as the account exists and crosses
///                   the ceiling eventually. When it does, the @-badge
///                   quietly stops counting new mentions.
///
/// No family reaches a thousand of anything; a teacher with a direct message
/// per family does, which is who this is for.
Future<List<Map<String, dynamic>>> _pageAll(
  PostgrestTransformBuilder<List<Map<String, dynamic>>> Function(int from, int to) build,
) async {
  final all = <Map<String, dynamic>>[];
  var from = 0;
  while (true) {
    final rows = await build(from, from + _rowPage - 1);
    all.addAll([for (final r in rows) (r as Map).cast<String, dynamic>()]);
    if (rows.length < _rowPage) break;
    from += _rowPage;
    // A sanity ceiling, exactly as `comms_data.dart` keeps one: a loop that
    // cannot end is worse than a count that is short and says so.
    if (from >= _rowPage * 20) {
      debugPrint('[chat] a read stopped at $from rows — the count may be short');
      break;
    }
  }
  return all;
}

/// [_pageAll] over a list of ids: each slice of ids is paged to its own end,
/// and the slices are concatenated. The ORDER of the result is therefore not
/// the order the server sorted each slice in — a caller that needs an order
/// establishes it over everything that arrived (see [listConversations]).
Future<List<Map<String, dynamic>>> _pageAllIn(
  List<String> ids,
  PostgrestTransformBuilder<List<Map<String, dynamic>>> Function(List<String> slice, int from, int to)
      build,
) async {
  if (ids.isEmpty) return [];
  final all = <Map<String, dynamic>>[];
  for (final slice in _slices(ids, _idChunk)) {
    all.addAll(await _pageAll((from, to) => build(slice, from, to)));
  }
  return all;
}

/// What a human is told when a write is refused.
///
/// `PostgrestException.message` carries the sentence a `raise exception`
/// wrote — "Only a group admin can edit this group." — and throwing that away
/// leaves a toast nobody can act on (the `rpc-messages-are-swallowed` trap).
/// Only the bare permission code gets a sentence of our own, because `42501`
/// is not English.
String describeChatError(Object e) {
  if (e is PostgrestException) {
    if (e.code == '42501') return 'Your login is not allowed to do that here.';
    final m = e.message.trim();
    if (m.isNotEmpty) return m;
  }
  if (e is StorageException) {
    final m = e.message.trim();
    if (m.isNotEmpty) return m;
  }
  return 'Something went wrong. Please try again.';
}

/* ==========================================================================
 * 1. Mentions
 *
 * A mention is encoded inline in a message's `body` as `@[Full Name](uuid)`,
 * exactly as `src/features/chat/mentions.ts` writes it — the two sides read
 * each other's messages, so the token format is a contract, not a choice.
 * ========================================================================== */

final _mentionToken = RegExp(r'@\[([^\]]+)\]\(([0-9a-fA-F-]{36})\)');

String mentionToken(String name, String profileId) => '@[$name]($profileId)';

/// Plain-text rendering of a body — `@[Ravi Kulkarni](uuid)` → `@Ravi
/// Kulkarni` — for previews, notifications and anywhere a bubble is quoted.
String stripMentions(String? body) =>
    (body ?? '').replaceAllMapped(_mentionToken, (m) => '@${m.group(1)}');

/// Every profile id a body names, in first-appearance order.
List<String> mentionIdsIn(String? body) {
  if (body == null || body.isEmpty) return const [];
  final ids = <String>{};
  for (final m in _mentionToken.allMatches(body)) {
    ids.add(m.group(2)!);
  }
  return ids.toList();
}

/// `body` split into plain runs and `(name, id)` mention parts, for a bubble
/// that renders the names in the brand colour instead of printing the raw
/// token at a reader.
List<Object> splitMentions(String body) {
  final parts = <Object>[];
  var last = 0;
  for (final m in _mentionToken.allMatches(body)) {
    if (m.start > last) parts.add(body.substring(last, m.start));
    parts.add(MentionRef(m.group(1)!, m.group(2)!));
    last = m.end;
  }
  if (last < body.length) parts.add(body.substring(last));
  return parts;
}

class MentionRef {
  const MentionRef(this.name, this.id);
  final String name, id;
}

/* ==========================================================================
 * 2. Models
 * ========================================================================== */

class ChatPerson {
  const ChatPerson({
    required this.id,
    required this.fullName,
    required this.role,
    this.avatarUrl,
    this.lastSeenAt,
  });

  factory ChatPerson.fromRow(String id, Map<String, dynamic>? row) => ChatPerson(
        id: id,
        fullName: _sn(row?['full_name']) ?? 'Unknown',
        role: _sn(row?['role']) ?? 'staff',
        avatarUrl: _sn(row?['avatar_url']),
        lastSeenAt: _dt(row?['last_seen_at']),
      );

  final String id, fullName, role;
  final String? avatarUrl;
  final DateTime? lastSeenAt;

  String get initials => AppState.initialsOf(fullName);
}

class GroupMember extends ChatPerson {
  const GroupMember({
    required super.id,
    required super.fullName,
    required super.role,
    super.avatarUrl,
    super.lastSeenAt,
    required this.isAdmin,
    required this.isSynced,
  });

  /// Admin of the group, not of the school.
  final bool isAdmin;

  /// A row only the class/department sync trigger (0117+) may write — it
  /// cannot be removed by hand, which is why the roster hides the control
  /// rather than offering one that always refuses.
  final bool isSynced;
}

/// What a family's contact IS to them, or which bucket a staff picker row
/// belongs under — the server names both (0300 / 0404).
class ChatContact extends ChatPerson {
  const ChatContact({
    required super.id,
    required super.fullName,
    required super.role,
    super.avatarUrl,
    super.lastSeenAt,
    required this.groupKey,
    this.groupLabel,
    this.detail,
    this.family,
  });

  final String groupKey;
  final String? groupLabel, detail;

  /// On a staff picker's parent row (0631): which child, class and roll
  /// number this parent is reached through. A parent of two children is two
  /// rows with one `id`.
  final FamilyLink? family;

  /// Unique per ROW, where `id` is unique per person.
  String get rowKey => family == null ? id : '$id:${family!.studentId}';
}

/// The child a parent row is about — `chat_family_directory` (0631).
class FamilyLink {
  const FamilyLink({
    required this.relation,
    required this.studentId,
    required this.studentName,
    required this.classLabel,
    this.rollNo,
  });

  /// 'father', 'mother' or 'guardian'.
  final String relation;
  final String studentId, studentName, classLabel;
  final int? rollNo;

  String get relationLabel => switch (relation) {
        'father' => 'Father',
        'mother' => 'Mother',
        _ => 'Guardian',
      };

  /// "Aarav Kumar · Grade 1 - A · Roll 12".
  String get line => [
        studentName,
        classLabel,
        if (rollNo != null) 'Roll $rollNo',
      ].join(' · ');
}

class GroupInfo {
  const GroupInfo({
    required this.name,
    this.description,
    this.iconUrl,
    required this.groupKind,
    required this.memberCount,
    required this.sendPolicy,
    required this.addPolicy,
    required this.editPolicy,
    required this.isBroadcast,
  });

  final String name;
  final String? description, iconUrl;

  /// 'custom', 'class', 'department' or 'transport' (0632, a bus route's
  /// group). Only a custom group may be renamed or have members added by
  /// hand — the RPCs refuse the others outright,
  /// which is why the panel hides those controls on a synced group.
  final String groupKind;
  final int memberCount;
  final String sendPolicy, addPolicy, editPolicy;
  final bool isBroadcast;

  bool get isCustom => groupKind == 'custom';
  bool get adminsOnly => sendPolicy == 'admins_only';
}

class Conv {
  Conv({
    required this.id,
    required this.kind,
    this.other,
    this.group,
    this.lastMessageAt,
    this.lastMessagePreview,
    required this.unreadCount,
    required this.muted,
    required this.notificationPreference,
    required this.archived,
    required this.archivedBySchool,
    this.contactLabel,
  });

  final String id, kind;

  /// Set for a dm, null for a group — and the other way round for [group].
  final ChatPerson? other;
  final GroupInfo? group;
  final DateTime? lastMessageAt;
  final String? lastMessagePreview;
  int unreadCount;
  bool muted;
  String notificationPreference;
  bool archived;

  /// Archived by the SCHOOL rather than by this reader — a class group whose
  /// academic year has passed (0544). Kept apart from [archived] because the
  /// row menu's Archive/Unarchive writes `conversation_state`, which could
  /// not move this if it tried.
  final bool archivedBySchool;

  /// Who this person is TO THIS READER — "Class teacher · LKG A". Only a
  /// family has these (0404); for everyone else it is null and the header
  /// falls back to a sentence that claims nothing.
  String? contactLabel;

  bool get isGroup => kind == 'group';
  String get title => isGroup ? (group?.name ?? 'Group') : (other?.fullName ?? 'Unknown');
  String get initials => isGroup
      ? (group?.name ?? 'G').trim().split(RegExp(r'\s+')).take(2).map((w) => w.isEmpty ? '' : w[0].toUpperCase()).join()
      : AppState.initialsOf(title);

  /// Stable per-thread avatar tint, so a thread is the same colour every time
  /// it is opened rather than coloured by its position in the list.
  int get hueShift => title.hashCode.abs() % 3;

  /// The line under the name: a group's size, or what the other person is.
  String get subtitle {
    if (isGroup) {
      final n = group?.memberCount ?? 0;
      final kindWord = switch (group?.groupKind) {
        'class' => 'Class group',
        'department' => 'Department group',
        'transport' => 'Transport group',
        _ => group?.isBroadcast == true ? 'Broadcast' : 'Group',
      };
      return '$kindWord · $n member${n == 1 ? '' : 's'}';
    }
    if (contactLabel != null) return contactLabel!;
    final role = other?.role ?? '';
    return role.isEmpty ? '' : role[0].toUpperCase() + role.substring(1);
  }
}

class Att {
  const Att({
    required this.id,
    required this.fileName,
    required this.mimeType,
    required this.sizeBytes,
    this.url,
    this.downloadUrl,
  });

  final String id, fileName, mimeType;
  final int sizeBytes;

  /// Signed, generated fresh on every read — never the raw storage path.
  final String? url;

  /// The same object with `Content-Disposition: attachment`, so "save this"
  /// keeps the name the sender gave it instead of the generated path.
  final String? downloadUrl;

  bool get isImage => mimeType.startsWith('image/');
  bool get isAudio => mimeType.startsWith('audio/');
  bool get isPdf => mimeType == 'application/pdf';

  String get sizeLabel => formatBytes(sizeBytes);
}

String formatBytes(int bytes) {
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(0)} KB';
  return '${(bytes / 1024 / 1024).toStringAsFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB';
}

class ReplyPreview {
  const ReplyPreview({required this.id, this.body, required this.senderId, this.deletedAt});
  final String id;
  final String? body;
  final String senderId;
  final DateTime? deletedAt;
}

class Reaction {
  const Reaction(this.emoji, this.count, {required this.mine});
  final String emoji;
  final int count;

  /// Whether the reader is one of the people behind this emoji's count — a
  /// reaction of theirs is the only one they may change.
  final bool mine;
}

class LinkPreview {
  const LinkPreview({required this.url, this.title, this.description, this.imageUrl, this.siteName});
  factory LinkPreview.fromJson(Map<String, dynamic> j) => LinkPreview(
        url: _s(j['url']),
        title: _sn(j['title']),
        description: _sn(j['description']),
        imageUrl: _sn(j['imageUrl'] ?? j['image_url']),
        siteName: _sn(j['siteName'] ?? j['site_name']),
      );
  final String url;
  final String? title, description, imageUrl, siteName;
}

/// Where a bubble of this device's own is in its journey. A committed row is
/// [done] whatever its ticks say; the other two only ever apply to a message
/// this device is still trying to send.
enum Sending { pending, failed, done }

class Msg {
  Msg({
    required this.id,
    required this.conversationId,
    required this.senderId,
    this.body,
    required this.createdAt,
    this.deliveredAt,
    this.readAt,
    this.replyToId,
    this.isForwarded = false,
    this.editedAt,
    this.deletedAt,
    this.pinnedAt,
    this.linkPreview,
    this.clientToken,
    this.isMonitorNote = false,
    this.attachments = const [],
    this.replyPreview,
    this.starred = false,
    this.reactions = const [],
    this.sending = Sending.done,
    this.failure,
  });

  factory Msg.fromRow(Map<String, dynamic> r) => Msg(
        id: _s(r['id']),
        conversationId: _s(r['conversation_id']),
        senderId: _s(r['sender_id']),
        body: _sn(r['body']),
        createdAt: _dt(r['created_at']) ?? DateTime.now(),
        deliveredAt: _dt(r['delivered_at']),
        readAt: _dt(r['read_at']),
        replyToId: _sn(r['reply_to_id']),
        isForwarded: r['is_forwarded'] == true,
        editedAt: _dt(r['edited_at']),
        deletedAt: _dt(r['deleted_at']),
        pinnedAt: _dt(r['pinned_at']),
        linkPreview: r['link_preview'] is Map
            ? LinkPreview.fromJson((r['link_preview'] as Map).cast<String, dynamic>())
            : null,
        clientToken: _sn(r['client_token']),
        isMonitorNote: r['is_monitor_note'] == true,
      );

  /// `local:<clientToken>` while this device is still sending it — nothing
  /// addresses a message by id until the row exists, which is why replying
  /// to, pinning or reacting to a pending bubble is not offered.
  final String id;
  final String conversationId, senderId;
  String? body;
  final DateTime createdAt;
  DateTime? deliveredAt, readAt, editedAt, deletedAt, pinnedAt;
  final String? replyToId;
  final bool isForwarded, isMonitorNote;
  final String? clientToken;
  LinkPreview? linkPreview;
  List<Att> attachments;
  ReplyPreview? replyPreview;
  bool starred;
  List<Reaction> reactions;
  Sending sending;

  /// Why it did not go. Shown under the bubble with Try again / Discard.
  String? failure;

  bool get isLocal => id.startsWith('local:');
  bool get deleted => deletedAt != null;
  bool get mine => senderId == _uid;

  /// Text of the body with mention tokens collapsed — what a preview, a
  /// reply quote or the clipboard wants.
  String get plain => stripMentions(body);

  /// One line for a list: the text, or what the attachment is.
  String get preview {
    if (deleted) return 'This message was deleted';
    final t = plain.trim();
    if (t.isNotEmpty) return t;
    if (attachments.isEmpty) return '';
    final a = attachments.first;
    if (a.isAudio) return '🎤 Voice note';
    if (a.isImage) return '🖼 Photo';
    return '📎 ${a.fileName}';
  }
}

class MsgPage {
  const MsgPage(this.messages, {required this.hasMore, this.anchorFound = true});
  final List<Msg> messages;

  /// Whether there is older history above this page.
  final bool hasMore;

  /// False when a search hit's message could not be found and the newest page
  /// was returned instead.
  final bool anchorFound;
}

/// A starred or @-mentioned message, with the thread it came from named — the
/// two cross-conversation lists in the hub's kebab.
class FoundMsg {
  const FoundMsg(this.msg, this.conversationId, this.conversationName);
  final Msg msg;
  final String conversationId, conversationName;
}

class Receipt {
  const Receipt({
    required this.profileId,
    required this.fullName,
    required this.role,
    required this.isSender,
    this.readAt,
  });
  final String profileId, fullName, role;
  final bool isSender;

  /// Null means they have not opened the conversation since this was sent —
  /// all `conversation_state` can honestly say.
  final DateTime? readAt;
}

class SearchHit {
  const SearchHit({
    required this.messageId,
    required this.conversationId,
    required this.conversationName,
    required this.kind,
    required this.senderName,
    required this.body,
    required this.createdAt,
  });
  final String messageId, conversationId, conversationName, kind, senderName, body;
  final DateTime createdAt;
}

class SavedReply {
  const SavedReply({
    required this.id,
    required this.title,
    required this.body,
    this.shortcut,
    required this.isShared,
    required this.usageCount,
  });
  final String id, title, body;

  /// Typed as `/name` in the composer.
  final String? shortcut;

  /// Shared with the school rather than this person's own.
  final bool isShared;
  final int usageCount;
}

class Scheduled {
  const Scheduled({
    required this.id,
    required this.conversationId,
    required this.conversationName,
    required this.body,
    required this.sendAt,
    required this.status,
    this.failureReason,
  });
  final String id, conversationId, conversationName, body, status;
  final DateTime sendAt;
  final String? failureReason;
}

/// A section or a department, for the broadcast picker.
class ScopeOption {
  const ScopeOption(this.id, this.label);
  final String id, label;
}

/* ==========================================================================
 * 3. The conversation list
 * ========================================================================== */

/// Every conversation this login takes part in, newest first, with a dm's
/// other side (or a group's name and size) resolved and this person's own
/// mute / archive / unread state folded in.
///
/// `conversation_state` rows are created lazily (0111), so a missing row
/// reads as the defaults — never muted, never archived, never hidden — rather
/// than as an error.
Future<List<Conv>> listConversations() async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return [];

  final mine = await _pageAll((from, to) => c
      .from('conversation_participants')
      .select('conversation_id')
      .eq('profile_id', uid)
      .order('conversation_id')
      .range(from, to));
  final ids = [for (final r in mine) _s(r['conversation_id'])];
  if (ids.isEmpty) return [];

  final rows = await _pageAllIn(
      ids,
      (slice, from, to) => c
          .from('conversations')
          .select('*')
          .inFilter('id', slice)
          .order('last_message_at', ascending: false, nullsFirst: false)
          .range(from, to));
  if (rows.isEmpty) return [];

  // Re-sorted here rather than trusted from the server. The ids were asked
  // about in slices, so each slice came back ordered by `last_message_at` and
  // the slices were then concatenated — which is NOT the same as the whole
  // set being ordered. A chat list's order is the one thing it cannot get
  // wrong, so it is established once, here, over everything that arrived.
  rows.sort((a, b) {
    final at = _s(a['last_message_at']), bt = _s(b['last_message_at']);
    if (at == bt) return 0;
    if (at.isEmpty) return 1;
    if (bt.isEmpty) return -1;
    return bt.compareTo(at);
  });

  final dmIds = [for (final r in rows) if (_s(r['kind']) == 'dm') _s(r['id'])];
  final groupIds = [for (final r in rows) if (_s(r['kind']) == 'group') _s(r['id'])];

  // Five reads that do not depend on each other. One round trip's worth of
  // wall clock instead of five.
  final results = await Future.wait([
    _pageAllIn(
        dmIds,
        (slice, from, to) => c
            .from('conversation_participants')
            .select('conversation_id, profile_id')
            .inFilter('conversation_id', slice)
            .neq('profile_id', uid)
            .order('conversation_id')
            .range(from, to)),
    _pageAllIn(
        groupIds,
        (slice, from, to) => c
            .from('conversation_participants')
            .select('conversation_id')
            .inFilter('conversation_id', slice)
            .order('conversation_id')
            .range(from, to)),
    _pageAllIn(
        ids,
        (slice, from, to) => c
            .from('conversation_state')
            .select('*')
            .eq('profile_id', uid)
            .inFilter('conversation_id', slice)
            .order('conversation_id')
            .range(from, to)),
    // Unread is "from somebody else, never read" — the same shape the web
    // counts, then filtered by preference below.
    _pageAllIn(
        ids,
        (slice, from, to) => c
            .from('messages')
            .select('id, conversation_id')
            .inFilter('conversation_id', slice)
            .neq('sender_id', uid)
            .isFilter('read_at', null)
            .order('id')
            .range(from, to)),
    _pageAll((from, to) => c
        .from('message_mentions')
        .select('message_id')
        .eq('profile_id', uid)
        .order('message_id')
        .range(from, to)),
  ]);

  final dmOthers = results[0];
  final groupMembers = results[1];
  final states = results[2];
  final unreadRows = results[3];
  final mentionRows = results[4];

  final otherIdByConv = {
    for (final r in dmOthers) _s(r['conversation_id']): _s(r['profile_id']),
  };
  final otherIds = otherIdByConv.values.toSet().toList();
  final profiles = otherIds.isEmpty
      ? <Map<String, dynamic>>[]
      : await c
          .from('profiles')
          .select('id, full_name, role, avatar_url, last_seen_at')
          .inFilter('id', otherIds);
  // A staff reader sees a parent as "Child · Father (Name)".
  final profileById = {
    for (final p in await _labelProfiles(profiles)) _s(p['id']): p,
  };

  final memberCounts = <String, int>{};
  for (final r in groupMembers) {
    final k = _s(r['conversation_id']);
    memberCounts[k] = (memberCounts[k] ?? 0) + 1;
  }

  final stateByConv = {for (final s in states) _s(s['conversation_id']): s};
  final mentioned = {for (final m in mentionRows) _s(m['message_id'])};

  final unread = <String, int>{};
  for (final r in unreadRows) {
    final convId = _s(r['conversation_id']);
    final st = stateByConv[convId];
    final pref = _sn(st?['notification_preference']) ?? (st?['muted'] == true ? 'muted' : 'all');
    // A muted thread counts nothing, and a mentions-only thread counts only
    // the messages that actually name this reader. Counting every row would
    // put a badge on the list the person has deliberately quietened.
    if (pref == 'muted') continue;
    if (pref == 'mentions' && !mentioned.contains(_s(r['id']))) continue;
    unread[convId] = (unread[convId] ?? 0) + 1;
  }

  // Who each contact is to this family. Empty for a teacher or a student, so
  // it costs one short definer RPC and nothing else.
  final labels = await parentContactLabels();

  final out = <Conv>[];
  for (final r in rows) {
    final id = _s(r['id']);
    final st = stateByConv[id];
    if (_sn(st?['hidden_at']) != null) continue; // removed from this person's list
    final isDm = _s(r['kind']) == 'dm';
    final otherId = isDm ? otherIdByConv[id] : null;
    final archivedBySchool = _sn(r['archived_at']) != null;
    out.add(Conv(
      id: id,
      kind: _s(r['kind']),
      other: isDm && otherId != null ? ChatPerson.fromRow(otherId, profileById[otherId]) : null,
      group: isDm
          ? null
          : GroupInfo(
              name: _sn(r['name']) ?? 'Group',
              description: _sn(r['description']),
              iconUrl: _sn(r['icon_url']),
              groupKind: _sn(r['group_kind']) ?? 'custom',
              memberCount: memberCounts[id] ?? 0,
              sendPolicy: _sn(r['send_policy']) ?? 'everyone',
              addPolicy: _sn(r['add_policy']) ?? 'admins_only',
              editPolicy: _sn(r['edit_policy']) ?? 'admins_only',
              isBroadcast: r['is_broadcast'] == true,
            ),
      lastMessageAt: _dt(r['last_message_at']),
      lastMessagePreview: _sn(r['last_message_preview']),
      unreadCount: unread[id] ?? 0,
      muted: st?['muted'] == true,
      notificationPreference:
          _sn(st?['notification_preference']) ?? (st?['muted'] == true ? 'muted' : 'all'),
      archived: (st?['archived'] == true) || archivedBySchool,
      archivedBySchool: archivedBySchool,
      contactLabel: otherId == null ? null : labels[otherId],
    ));
  }
  return out;
}

/// One conversation's identity, for a thread opened from a search hit or a
/// notification rather than from the list.
Future<Conv?> getConversation(String conversationId) async {
  final all = await listConversations();
  for (final conv in all) {
    if (conv.id == conversationId) return conv;
  }
  return null;
}

/// What a STAFF reader should call each family login, keyed by profile id:
/// "Nitya Agarwal · Father (Rajesh Agarwal)" rather than "Rajesh Agarwal",
/// because a teacher knows the child and not the parent's name.
///
/// `family_labels(p_profiles uuid[])` returns `{profile_id, label}` for the
/// ids that ARE family logins; a staff id simply has no row and keeps its own
/// name. One batched call per list. Empty for a family reader (who is not
/// asked to tell parents apart by child — `parentContactLabels` is their
/// version), in the showroom, and on ANY failure, including the function not
/// existing yet on an older database: every caller falls back to
/// `profiles.full_name`.
Future<Map<String, String>> familyLabels(Iterable<String> profileIds) async {
  final c = _c;
  final app = AppState.I;
  if (c == null || app.isShowroom || app.isPortalRole) return {};
  final ids = {for (final id in profileIds) if (id.isNotEmpty) id}.toList();
  if (ids.isEmpty) return {};
  try {
    final rows =
        await c.rpc('family_labels', params: {'p_profiles': ids}) as List<dynamic>;
    return {
      for (final raw in rows)
        if (raw is Map && _sn(raw['label']) != null)
          _s(raw['profile_id']): _sn(raw['label'])!,
    };
  } catch (e) {
    debugPrint('[chat] family labels unavailable: $e');
    return {};
  }
}

/// [rows] (`profiles` rows) with `full_name` swapped for a [familyLabels]
/// label where there is one.
Future<List<Map<String, dynamic>>> _labelProfiles(
    List<Map<String, dynamic>> rows) async {
  final labels = await familyLabels([for (final p in rows) _s(p['id'])]);
  if (labels.isEmpty) return rows;
  return [
    for (final p in rows)
      if (labels[_s(p['id'])] case final label?)
        {...p, 'full_name': label}
      else
        p,
  ];
}

/// A name map with [familyLabels] laid over it.
Future<Map<String, String>> _labelNames(Map<String, String> names) async {
  final labels = await familyLabels(names.keys);
  return labels.isEmpty ? names : {...names, ...labels};
}

/// Who each of a family's contacts IS to them, keyed by profile id. Scoped by
/// `my_children()` inside the RPC, so for a teacher or a student it returns
/// nothing at all and this is one cheap empty answer.
Future<Map<String, String>> parentContactLabels() async {
  final c = _c;
  if (c == null) return {};
  if (!AppState.I.isPortalRole) return {};
  try {
    final rows = await c.rpc('chat_parent_directory', params: {'p_query': ''}) as List<dynamic>;
    final out = <String, String>{};
    for (final raw in rows) {
      final r = (raw as Map).cast<String, dynamic>();
      final detail = _sn(r['detail']);
      // A null detail says no more than the name already does, and an empty
      // string would render as a blank line under it.
      if (detail != null) out[_s(r['id'])] = detail;
    }
    return out;
  } catch (e) {
    debugPrint('chat: parent labels failed: $e');
    return {};
  }
}

/* ==========================================================================
 * 4. One conversation's messages
 * ========================================================================== */

Future<List<Att>> _signAll(List<Map<String, dynamic>> rows) async {
  final c = _c;
  if (c == null || rows.isEmpty) return [];
  final signed = await Future.wait([
    for (final r in rows) _sign(_s(r['storage_path']), _s(r['file_name'])),
  ]);
  return [
    for (final (i, r) in rows.indexed)
      Att(
        id: _s(r['id']),
        fileName: _s(r['file_name']),
        mimeType: _sn(r['mime_type']) ?? 'application/octet-stream',
        sizeBytes: (r['size_bytes'] as num?)?.toInt() ?? 0,
        url: signed[i].$1,
        downloadUrl: signed[i].$2,
      ),
  ];
}

/// One signed view URL and one forced-download signed URL for the same
/// object. A plain URL opens an image or a PDF in the viewer, which is right
/// for previewing and wrong for "save this under the name I gave it" — the
/// object itself is stored under a generated path.
Future<(String?, String?)> _sign(String path, String fileName) async {
  final c = _c;
  if (c == null) return (null, null);
  try {
    final results = await Future.wait([
      c.storage.from(chatBucket).createSignedUrl(path, _signedTtl),
      c.storage.from(chatBucket).createSignedUrl(path, _signedTtl,
          download: DownloadBehavior.named(fileName)),
    ]);
    return (results[0], results[1]);
  } catch (e) {
    debugPrint('chat: signing $path failed: $e');
    return (null, null);
  }
}

/// Fills in everything a page of rows does not carry: attachments, the quoted
/// message a reply points at, this reader's stars and the reaction tallies.
Future<List<Msg>> _hydrate(List<Map<String, dynamic>> rows) async {
  final c = _c, uid = _uid;
  if (c == null || uid == null || rows.isEmpty) return [];
  final msgs = [for (final r in rows) Msg.fromRow(r)];
  final ids = [for (final m in msgs) m.id];
  final replyIds = {for (final m in msgs) if (m.replyToId != null) m.replyToId!}.toList();

  final reads = await Future.wait([
    c.from('message_attachments').select('*').inFilter('message_id', ids),
    replyIds.isEmpty
        ? Future.value(<Map<String, dynamic>>[])
        : c.from('messages').select('id, body, sender_id, deleted_at').inFilter('id', replyIds),
    c.from('message_stars').select('message_id').eq('profile_id', uid).inFilter('message_id', ids),
    c.from('message_reactions').select('message_id, profile_id, emoji').inFilter('message_id', ids),
  ]);

  final attRows = reads[0];
  final byMessage = <String, List<Map<String, dynamic>>>{};
  for (final r in attRows) {
    byMessage.putIfAbsent(_s(r['message_id']), () => []).add(r);
  }
  final attachments = <String, List<Att>>{};
  for (final entry in byMessage.entries) {
    attachments[entry.key] = await _signAll(entry.value);
  }

  final replies = {
    for (final r in reads[1])
      _s(r['id']): ReplyPreview(
        id: _s(r['id']),
        body: _sn(r['body']),
        senderId: _s(r['sender_id']),
        deletedAt: _dt(r['deleted_at']),
      ),
  };
  final starred = {for (final r in reads[2]) _s(r['message_id'])};

  final tallies = <String, Map<String, (int, bool)>>{};
  for (final r in reads[3]) {
    final mid = _s(r['message_id']);
    final emoji = _s(r['emoji']);
    final byEmoji = tallies.putIfAbsent(mid, () => {});
    final prev = byEmoji[emoji] ?? (0, false);
    byEmoji[emoji] = (prev.$1 + 1, prev.$2 || _s(r['profile_id']) == uid);
  }

  for (final m in msgs) {
    m.attachments = attachments[m.id] ?? const [];
    m.replyPreview = m.replyToId == null ? null : replies[m.replyToId];
    m.starred = starred.contains(m.id);
    m.reactions = [
      for (final e in (tallies[m.id] ?? const {}).entries) Reaction(e.key, e.value.$1, mine: e.value.$2),
    ];
  }
  return msgs;
}

/// The newest page of a thread, oldest-first so it renders top to bottom.
/// Pass [before] (the oldest message's `createdAt`) to page back through the
/// history.
Future<MsgPage> loadMessages(String conversationId, {DateTime? before}) async {
  final c = _c;
  if (c == null) return const MsgPage([], hasMore: false);
  var q = c.from('messages').select('*').eq('conversation_id', conversationId);
  if (before != null) q = q.lt('created_at', before.toUtc().toIso8601String());
  final rows = await q.order('created_at', ascending: false).limit(_pageSize + 1);
  final hasMore = rows.length > _pageSize;
  final page = (hasMore ? rows.sublist(0, _pageSize) : rows).reversed.toList();
  return MsgPage(await _hydrate(page), hasMore: hasMore);
}

/// Everything said in a thread SINCE a moment this device already has.
///
/// The catch-up half of live sync: a Realtime socket that drops — a tunnel, a
/// screen off for an hour — reconnects silently and resumes from the present,
/// so whatever landed while it was gone never arrives and the thread reads
/// quiet rather than stale. Every reconnect asks this instead.
Future<MsgPage> messagesSince(String conversationId, DateTime since) async {
  final c = _c;
  if (c == null) return const MsgPage([], hasMore: false);
  final rows = await c
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .gt('created_at', since.toUtc().toIso8601String())
      .order('created_at', ascending: true)
      .limit(_pageSize + 1);
  final hasMore = rows.length > _pageSize;
  final page = hasMore ? rows.sublist(0, _pageSize) : rows;
  return MsgPage(await _hydrate(page), hasMore: hasMore);
}

/// A window of the thread with one message in the middle of it — what a
/// search result opens into. Loading the newest page and hoping the hit is on
/// it works for this morning and fails for anything older, which is exactly
/// what somebody searches for.
Future<MsgPage> messagesAround(String conversationId, String messageId) async {
  final c = _c;
  if (c == null) return const MsgPage([], hasMore: false);
  final anchor = await c.from('messages').select('created_at').eq('id', messageId).maybeSingle();
  if (anchor == null) {
    final page = await loadMessages(conversationId);
    return MsgPage(page.messages, hasMore: page.hasMore, anchorFound: false);
  }
  final at = _s(anchor['created_at']);
  const half = _pageSize ~/ 2;
  final both = await Future.wait([
    c
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .lte('created_at', at)
        .order('created_at', ascending: false)
        .limit(half + 1),
    c
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .gt('created_at', at)
        .order('created_at', ascending: true)
        .limit(half),
  ]);
  final older = both[0].reversed.toList();
  final hasMore = older.length > half;
  final page = [...(hasMore ? older.sublist(1) : older), ...both[1]];
  return MsgPage(await _hydrate(page), hasMore: hasMore);
}

/// Pinned messages for one thread, newest-pinned first. Unpaginated — a
/// thread has few, and the bar above the composer shows all of them.
Future<List<Msg>> pinnedMessages(String conversationId) async {
  final c = _c;
  if (c == null) return [];
  final rows = await c
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .not('pinned_at', 'is', null)
      .order('pinned_at', ascending: false);
  return _hydrate(rows);
}

/// One message, re-read after a Realtime echo that carries only the row —
/// the socket payload has no attachments, no reply preview and no reaction
/// tallies, and a bubble built from it alone loses the file.
Future<Msg?> getMessage(String messageId) async {
  final c = _c;
  if (c == null) return null;
  final row = await c.from('messages').select('*').eq('id', messageId).maybeSingle();
  if (row == null) return null;
  final hydrated = await _hydrate([row]);
  return hydrated.isEmpty ? null : hydrated.first;
}

/// Every file shared in a thread, newest first — the info panel's file list.
/// Looks across the whole conversation rather than only the pages already
/// scrolled into view.
Future<List<Att>> conversationAttachments(String conversationId) async {
  final c = _c;
  if (c == null) return [];
  final recent = await c
      .from('messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .isFilter('deleted_at', null)
      .order('created_at', ascending: false)
      .limit(2000);
  final ids = [for (final r in recent) _s(r['id'])];
  if (ids.isEmpty) return [];
  final rows = await c
      .from('message_attachments')
      .select('*')
      .inFilter('message_id', ids)
      .order('created_at', ascending: false)
      .limit(200);
  return _signAll(rows);
}

/// Reaction tallies for one message, re-read whenever the reactions channel
/// reports a change — a `postgres_changes` payload carries one row, never an
/// aggregate.
Future<List<Reaction>> messageReactions(String messageId) async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return [];
  final rows = await c.from('message_reactions').select('profile_id, emoji').eq('message_id', messageId);
  final byEmoji = <String, (int, bool)>{};
  for (final r in rows) {
    final emoji = _s(r['emoji']);
    final prev = byEmoji[emoji] ?? (0, false);
    byEmoji[emoji] = (prev.$1 + 1, prev.$2 || _s(r['profile_id']) == uid);
  }
  return [for (final e in byEmoji.entries) Reaction(e.key, e.value.$1, mine: e.value.$2)];
}

/// Who, of the people in this thread, has read one message (0385).
Future<List<Receipt>> messageReceipts(String messageId) async {
  final c = _c;
  if (c == null) return [];
  final rows = await c.rpc('chat_message_receipts', params: {'p_message_id': messageId}) as List<dynamic>;
  return [
    for (final raw in rows)
      if (raw is Map)
        Receipt(
          profileId: _s(raw['profile_id']),
          fullName: _sn(raw['full_name']) ?? 'Unknown',
          role: _s(raw['role']),
          isSender: raw['is_sender'] == true,
          readAt: _dt(raw['read_at']),
        ),
  ];
}

/// Everyone in a group, admins first. `role = 'admin'` is admin OF THE GROUP.
Future<List<GroupMember>> groupMembers(String conversationId) async {
  final c = _c;
  if (c == null) return [];
  final rows = await c
      .from('conversation_participants')
      .select('profile_id, role, is_synced')
      .eq('conversation_id', conversationId);
  final ids = [for (final r in rows) _s(r['profile_id'])];
  if (ids.isEmpty) return [];
  final profiles = await c
      .from('profiles')
      .select('id, full_name, role, avatar_url, last_seen_at')
      .inFilter('id', ids);
  final byId = {for (final p in await _labelProfiles(profiles)) _s(p['id']): p};
  final out = [
    for (final r in rows)
      GroupMember(
        id: _s(r['profile_id']),
        fullName: _sn(byId[_s(r['profile_id'])]?['full_name']) ?? 'Unknown',
        role: _sn(byId[_s(r['profile_id'])]?['role']) ?? 'staff',
        avatarUrl: _sn(byId[_s(r['profile_id'])]?['avatar_url']),
        lastSeenAt: _dt(byId[_s(r['profile_id'])]?['last_seen_at']),
        isAdmin: _s(r['role']) == 'admin',
        isSynced: r['is_synced'] == true,
      ),
  ];
  out.sort((a, b) {
    if (a.isAdmin != b.isAdmin) return a.isAdmin ? -1 : 1;
    return a.fullName.toLowerCase().compareTo(b.fullName.toLowerCase());
  });
  return out;
}

/// Sender names for a thread — the roster, plus anyone who wrote in it who is
/// not on the roster. A monitor's note (0383) is written by somebody
/// deliberately outside the conversation, and a map built from the
/// participant list labels it "Unknown" — the one message whose author
/// matters most.
Future<Map<String, String>> senderNames(String conversationId, Iterable<String> senderIds) async {
  final c = _c;
  if (c == null) return {};
  final roster = await c
      .from('conversation_participants')
      .select('profile_id')
      .eq('conversation_id', conversationId);
  final ids = {
    for (final r in roster) _s(r['profile_id']),
    ...senderIds.where((s) => s.isNotEmpty),
  }.toList();
  if (ids.isEmpty) return {};
  final profiles = await c.from('profiles').select('id, full_name').inFilter('id', ids);
  return _labelNames({
    for (final p in profiles) _s(p['id']): _sn(p['full_name']) ?? 'Unknown',
  });
}

/* ==========================================================================
 * 5. Sending
 * ========================================================================== */

/// One message this device has accepted and the server has not.
class OutboxEntry {
  const OutboxEntry({
    required this.clientToken,
    required this.conversationId,
    required this.body,
    required this.savedAt,
    this.replyToId,
  });

  final String clientToken, conversationId, body;
  final String? replyToId;
  final DateTime savedAt;

  Map<String, dynamic> toJson() => {
        'token': clientToken,
        'conv': conversationId,
        'body': body,
        'reply': replyToId,
        'saved': savedAt.toUtc().toIso8601String(),
      };

  /// Null for anything this build cannot read — a payload written by an older
  /// version, or a half-written file. A queue entry nobody can parse must be
  /// dropped, never thrown over: this is read on the way INTO a thread.
  static OutboxEntry? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final token = _sn(raw['token']), conv = _sn(raw['conv']), body = _sn(raw['body']);
    final saved = _dt(raw['saved']);
    if (token == null || conv == null || body == null || saved == null) return null;
    return OutboxEntry(
      clientToken: token,
      conversationId: conv,
      body: body,
      replyToId: _sn(raw['reply']),
      savedAt: saved,
    );
  }
}

/// Messages this phone has accepted but the server has not — the app's twin
/// of `src/features/chat/outbox.ts`.
///
/// ── Why this outlives the screen ──────────────────────────────────────────
/// `LiveChatThread` is a pushed route, so its State — and with it `_msgs`,
/// the typed text and the "Not sent — Try again / Discard" bubble — is
/// disposed the moment somebody taps back. A parent writing to a class
/// teacher on a bus, whose send fails, who then backs out to see whether
/// anything else came in, lost the sentence entirely: no record that it was
/// typed, no sign that it had not gone. The browser replays it instead.
///
/// So a failed send is written here first and replayed on the way back into
/// the thread. Every replay goes under its ORIGINAL `client_token`, which is
/// what makes replay safe rather than a double post: 0383's unique index
/// hands back the row that already exists if the send actually landed and
/// only the answer was lost (`sendMessage` already turns that 23505 into a
/// success).
///
/// ── What is deliberately NOT queued ───────────────────────────────────────
/// Attachments. The bytes would have to be copied somewhere this can point
/// at, and a queue that silently dropped the picture while keeping the
/// caption would be worse than refusing to queue at all — so a send carrying
/// a file fails the ordinary way, in front of the person, with the file still
/// in the composer and `_outgoingFiles` holding it for as long as the screen
/// lives. Same line the web draws, for the same reason.
class ChatOutbox {
  ChatOutbox._();
  static final ChatOutbox I = ChatOutbox._();

  /// Versioned: this shape is on real devices, so a later change has to be
  /// able to tell an old payload from a new one rather than crash reading it.
  static const _key = 'chat_outbox_v1';

  /// Anything older was queued in a session nobody remembers, and replaying
  /// it would be last week's message arriving today.
  static const _maxAge = Duration(hours: 24);

  /// A full queue drops its OLDEST entry, for the reason `ErrorReporter`
  /// keeps the same cap: an unbounded list on a phone that has been offline
  /// for a week is a slow corruption of the preferences file.
  static const _cap = 50;

  Future<List<OutboxEntry>> _readAll() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_key);
      if (raw == null || raw.isEmpty) return [];
      final parsed = jsonDecode(raw);
      if (parsed is! List) return [];
      final cutoff = DateTime.now().subtract(_maxAge);
      final out = <OutboxEntry>[];
      for (final item in parsed) {
        final entry = OutboxEntry.fromJson(item);
        if (entry != null && entry.savedAt.isAfter(cutoff)) out.add(entry);
      }
      return out;
    } catch (e) {
      // A corrupt payload is not worth taking the composer down for.
      debugPrint('[chat] the outbox could not be read: $e');
      return [];
    }
  }

  Future<void> _writeAll(List<OutboxEntry> entries) async {
    try {
      final kept = entries.length <= _cap ? entries : entries.sublist(entries.length - _cap);
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_key, jsonEncode([for (final e in kept) e.toJson()]));
    } catch (e) {
      debugPrint('[chat] the outbox could not be written: $e');
    }
  }

  /// Everything still waiting for one conversation, oldest first — the order
  /// it was typed in.
  Future<List<OutboxEntry>> pendingFor(String conversationId) async {
    final all = await _readAll();
    final mine = [for (final e in all) if (e.conversationId == conversationId) e];
    mine.sort((a, b) => a.savedAt.compareTo(b.savedAt));
    return mine;
  }

  /// Queued BEFORE the send is attempted, so an app killed mid-attempt still
  /// holds the sentence.
  Future<void> enqueue({
    required String clientToken,
    required String conversationId,
    required String body,
    String? replyToId,
  }) async {
    final all = await _readAll();
    all.removeWhere((e) => e.clientToken == clientToken);
    all.add(OutboxEntry(
      clientToken: clientToken,
      conversationId: conversationId,
      body: body,
      replyToId: replyToId,
      savedAt: DateTime.now(),
    ));
    await _writeAll(all);
  }

  /// Sent, or given up on. Both of those are "stop replaying it".
  Future<void> dequeue(String clientToken) async {
    final all = await _readAll();
    final before = all.length;
    all.removeWhere((e) => e.clientToken == clientToken);
    if (all.length != before) await _writeAll(all);
  }

  /// Everything for a conversation, dropped at once — what "Discard all"
  /// would mean, and what signing an account out ought to do.
  Future<void> clearConversation(String conversationId) async {
    final all = await _readAll();
    final before = all.length;
    all.removeWhere((e) => e.conversationId == conversationId);
    if (all.length != before) await _writeAll(all);
  }
}

/// A file picked, photographed or recorded, waiting in the composer.
class PendingFile {
  const PendingFile(this.name, this.bytes, this.mimeType);
  final String name;
  final Uint8List bytes;
  final String mimeType;

  int get size => bytes.length;
  bool get isAudio => mimeType.startsWith('audio/');
  bool get isImage => mimeType.startsWith('image/');
  bool get tooBig => size > maxAttachmentBytes;
}

/// What a send attempt came back with. The thread keeps the optimistic bubble
/// either way and uses [error] to turn it into "Not sent — Try again".
class SendResult {
  const SendResult({this.message, this.error});
  final Msg? message;
  final String? error;
  bool get ok => error == null;
}

/// Mints the id this device gives a message before the row exists (0383) —
/// what lets it match its own Realtime echo to its own optimistic bubble, and
/// what makes a retried send idempotent rather than a double post.
String newClientToken() => _uuid.v4();

/// Sends one message: the attachment first (straight to Storage), then the
/// row, then — after the row is committed and every other device's socket
/// already has it — the mention rows and the push fan-out.
///
/// The order matters. The web learned that awaiting the push fan-out before
/// returning cost the sender ~3.5 seconds of a disabled composer, so those
/// two run unawaited here: a message is sent when its row exists, not when
/// everybody's phone has buzzed.
Future<SendResult> sendMessage({
  required String conversationId,
  String? body,
  PendingFile? file,
  String? replyToId,
  String? clientToken,
  bool isForwarded = false,
  /// A forward of a message that was only ever a file — the body is empty
  /// and that is not a mistake.
  bool allowEmpty = false,
}) async {
  final c = _c, uid = _uid, school = _schoolId;
  if (c == null || uid == null) return const SendResult(error: 'You are not signed in.');
  if (school == null) return const SendResult(error: 'Still opening your school — try again in a moment.');
  final text = (body ?? '').trim();
  if (text.isEmpty && file == null && !allowEmpty) {
    return const SendResult(error: 'Write something first.');
  }
  if (file != null && file.tooBig) {
    return SendResult(error: 'That file is ${formatBytes(file.size)} — the limit is $maxAttachmentLabel.');
  }
  if (text.length > maxMessageBodyChars) {
    return SendResult(
        error: 'That message is ${text.length} characters — the limit is $maxMessageBodyChars, '
            'the same limit the browser keeps.');
  }

  try {
    // Asked before the insert so a blocked thread fails with a plain sentence
    // instead of the opaque RLS refusal — and this also covers the case where
    // the OTHER side has blocked this caller, which they cannot see or clear
    // (0160).
    final blocked = await c.rpc('chat_conversation_send_blocked', params: {
      'p_conversation_id': conversationId,
    });
    if (blocked == true) {
      return const SendResult(
          error: "This message couldn't be sent — messaging is blocked between you and this person.");
    }

    String? storagePath;
    if (file != null) {
      final dot = file.name.lastIndexOf('.');
      final ext = dot > 0 ? file.name.substring(dot + 1) : 'bin';
      storagePath = '$school/$conversationId/${_uuid.v4()}.$ext';
      await c.storage.from(chatBucket).uploadBinary(
            storagePath,
            file.bytes,
            fileOptions: FileOptions(contentType: file.mimeType),
          );
    }

    final token = clientToken ?? newClientToken();
    Map<String, dynamic> row;
    try {
      row = await c.from('messages').insert({
        'school_id': school,
        'conversation_id': conversationId,
        'sender_id': uid,
        'body': text.isEmpty ? null : text,
        'reply_to_id': replyToId,
        'is_forwarded': isForwarded,
        'client_token': token,
      }).select('*').single();
    } on PostgrestException catch (e) {
      // 23505 on this table can only be the client-token index (0383): this
      // exact message is already saved, and what reached the server twice was
      // the send, not the intent. A retry after a dropped connection — the
      // case the token exists for — must read as success.
      if (e.code == '23505') {
        final existing = await c
            .from('messages')
            .select('*')
            .eq('conversation_id', conversationId)
            .eq('client_token', token)
            .maybeSingle();
        if (existing != null) {
          final msgs = await _hydrate([existing]);
          return SendResult(message: msgs.isEmpty ? null : msgs.first);
        }
      }
      rethrow;
    }

    final messageId = _s(row['id']);

    if (storagePath != null && file != null) {
      // The message itself is already saved and visible, so a failed
      // attachment row renders as a text-only message rather than losing the
      // send. Reported, not rolled back.
      try {
        await c.from('message_attachments').insert({
          'message_id': messageId,
          'school_id': school,
          'storage_path': storagePath,
          'file_name': file.name,
          'mime_type': file.mimeType,
          'size_bytes': file.size,
        });
      } catch (e) {
        debugPrint('chat: attachment row failed: $e');
      }
    }

    // Everything below is true of a message that has ALREADY been sent.
    unawaited(_afterSend(conversationId, messageId, text, isForwarded));

    final msgs = await _hydrate([row]);
    return SendResult(message: msgs.isEmpty ? Msg.fromRow(row) : msgs.first);
  } on StorageException catch (e) {
    return SendResult(error: 'Upload failed: ${e.message}');
  } catch (e) {
    return SendResult(error: describeChatError(e));
  }
}

/// The mention rows, the audit line and the push fan-out — none of which the
/// sender waits for.
Future<void> _afterSend(
  String conversationId,
  String messageId,
  String body,
  bool isForwarded,
) async {
  final c = _c;
  if (c == null) return;
  final ids = mentionIdsIn(body);
  if (ids.isNotEmpty) {
    try {
      // Only people actually in this conversation — a mention token can be
      // typed for somebody who has since left.
      final valid = await c
          .from('conversation_participants')
          .select('profile_id')
          .eq('conversation_id', conversationId)
          .inFilter('profile_id', ids);
      if (valid.isNotEmpty) {
        await c.from('message_mentions').insert([
          for (final r in valid) {'message_id': messageId, 'profile_id': _s(r['profile_id'])},
        ]);
      }
    } catch (e) {
      // A missed row only means it will not show in the Mentions list; the
      // message itself is already sent.
      debugPrint('chat: mention rows failed: $e');
    }
  }

  try {
    await c.rpc('log_chat_activity', params: {
      'p_conversation_id': conversationId,
      'p_event_type': isForwarded ? 'message.forwarded' : 'message.sent',
      'p_entity_id': messageId,
    });
  } catch (_) {/* logging never fails a send */}

  await _ringOthers(messageId);
}

/// Ask the web server to push this message to the other participants.
///
/// This used to invoke the `send-chat-notification` edge function, which was
/// never deployed: every call answered 404, so a message sent from the phone
/// reached the other side's open thread and never their notification shade.
/// `src/app/api/mobile/chat/notify/route.ts` hands it to the same sender the
/// web's chat uses, which checks this login really sent the message and
/// decides who is told (mute and mentions-only included) server-side.
///
/// Fire and forget, like `AlertPing.fire`: the message is already sent, and a
/// push that could not go is a line in the device log, never a toast.
Future<void> _ringOthers(String messageId) async {
  if (portalBaseUrl.isEmpty) return;
  final token = AppState.I.session?.accessToken;
  if (token == null || token.isEmpty) return;

  final base = portalBaseUrl.endsWith('/')
      ? portalBaseUrl.substring(0, portalBaseUrl.length - 1)
      : portalBaseUrl;
  const timeout = Duration(seconds: 15);
  final http = HttpClient()..connectionTimeout = timeout;
  try {
    final req = await http
        .openUrl('POST', Uri.parse('$base/api/mobile/chat/notify'))
        .timeout(timeout);
    req.headers.set(HttpHeaders.acceptHeader, 'application/json');
    req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
    req.headers.contentType = ContentType.json;
    req.write(jsonEncode({'messageId': messageId}));
    final res = await req.close().timeout(timeout);
    final text = await res.transform(utf8.decoder).join().timeout(timeout);
    final decoded = jsonDecode(text);
    if (decoded is! Map || decoded['ok'] != true) {
      debugPrint('chat: push refused: ${decoded is Map ? decoded['message'] : res.statusCode}');
    }
  } catch (e) {
    debugPrint('chat: push fan-out failed: $e');
  } finally {
    http.close(force: true);
  }
}

/// Forwards a message into another thread: the file is COPIED to a new path
/// under the target conversation, because the bucket's policies are keyed on
/// the conversation folder — pointing a second message at the first's object
/// would be unreadable to everyone in the target thread.
Future<SendResult> forwardMessage(String messageId, String targetConversationId) async {
  final c = _c;
  if (c == null) return const SendResult(error: 'You are not signed in.');
  try {
    final source = await c.from('messages').select('*').eq('id', messageId).maybeSingle();
    if (source == null) return const SendResult(error: 'That message could not be found.');
    if (_sn(source['deleted_at']) != null) {
      return const SendResult(error: 'A deleted message cannot be forwarded.');
    }
    final atts = await c.from('message_attachments').select('*').eq('message_id', messageId).limit(1);

    if (atts.isNotEmpty) {
      final a = atts.first;
      final path = _s(a['storage_path']);
      final dot = path.lastIndexOf('.');
      final ext = dot > 0 ? path.substring(dot + 1) : 'bin';
      final copiedPath = '${_s(source['school_id'])}/$targetConversationId/${_uuid.v4()}.$ext';
      await c.storage.from(chatBucket).copy(path, copiedPath);
      // The row is written here rather than through `sendMessage`, which
      // would re-upload bytes this device does not hold.
      final sent = await sendMessage(
        conversationId: targetConversationId,
        body: _sn(source['body']),
        isForwarded: true,
        allowEmpty: true,
      );
      if (!sent.ok || sent.message == null) return sent;
      await c.from('message_attachments').insert({
        'message_id': sent.message!.id,
        'school_id': _s(source['school_id']),
        'storage_path': copiedPath,
        'file_name': _s(a['file_name']),
        'mime_type': _sn(a['mime_type']) ?? 'application/octet-stream',
        'size_bytes': (a['size_bytes'] as num?)?.toInt() ?? 0,
      });
      final again = await getMessage(sent.message!.id);
      return SendResult(message: again ?? sent.message);
    }

    return sendMessage(
      conversationId: targetConversationId,
      body: _sn(source['body']),
      isForwarded: true,
    );
  } catch (e) {
    return SendResult(error: describeChatError(e));
  }
}

/* ==========================================================================
 * 6. Per-message actions
 * ========================================================================== */

/// Marks everything in a thread read — the badge-clearing write. Called when
/// a thread is opened, which is also what the web does.
Future<void> markRead(String conversationId) async {
  final c = _c;
  if (c == null) return;
  try {
    await c.rpc('mark_conversation_read', params: {'p_conversation_id': conversationId});
  } catch (e) {
    debugPrint('chat: markRead failed: $e');
  }
}

/// Stamps `delivered_at` on everything waiting — the second tick. Separate
/// from read for the obvious reason: arriving and being looked at are
/// different events.
Future<void> markDelivered(String conversationId) async {
  final c = _c;
  if (c == null) return;
  try {
    await c.rpc('mark_conversation_delivered', params: {'p_conversation_id': conversationId});
  } catch (e) {
    debugPrint('chat: markDelivered failed: $e');
  }
}

/// Rewrites a message's body. `messages` has no UPDATE policy (0111), so this
/// goes through the definer RPC, which re-checks the caller is the sender and
/// refuses after the edit window.
Future<String?> editMessage(String messageId, String body) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  // The same ceiling the send keeps, for the same reason: `editMessageSchema`
  // on the web caps the body at 4000 and the row is read on both surfaces.
  if (body.trim().length > maxMessageBodyChars) {
    return 'That message is ${body.trim().length} characters — the limit is $maxMessageBodyChars.';
  }
  try {
    await c.rpc('edit_message', params: {'p_message_id': messageId, 'p_body': body});
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// Withdraws a message for everybody: the body is nulled and `deleted_at`
/// stamped, which is what every reader renders as "This message was deleted".
Future<String?> deleteForEveryone(String messageId) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.rpc('delete_message_for_everyone', params: {'p_message_id': messageId});
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// Private per-reader bookmark (0122) — plain RLS, no RPC.
Future<String?> setStarred(String messageId, bool starred) async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return 'You are not signed in.';
  try {
    if (starred) {
      await c.from('message_stars').upsert(
        {'message_id': messageId, 'profile_id': uid},
        onConflict: 'message_id,profile_id',
      );
    } else {
      await c.from('message_stars').delete().eq('message_id', messageId).eq('profile_id', uid);
    }
    unawaited(_log(eventType: starred ? 'message.starred' : 'message.unstarred', entityId: messageId));
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// Pins or unpins for everyone. Any participant may pin, except that an
/// admins-only group restricts it to an admin — `pin_message` re-checks.
Future<String?> setPinned(String conversationId, String messageId, bool pinned) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.rpc(pinned ? 'pin_message' : 'unpin_message', params: {
      'p_conversation_id': conversationId,
      'p_message_id': messageId,
    });
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// One reaction per person per message: reacting again REPLACES the emoji
/// rather than adding a second one, which is what the unique key says.
Future<String?> react(String messageId, String emoji) async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return 'You are not signed in.';
  try {
    await c.from('message_reactions').upsert(
      {'message_id': messageId, 'profile_id': uid, 'emoji': emoji},
      onConflict: 'message_id,profile_id',
    );
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

Future<String?> removeReaction(String messageId) async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return 'You are not signed in.';
  try {
    await c.from('message_reactions').delete().eq('message_id', messageId).eq('profile_id', uid);
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// Reports a message to the school's moderators (0157). Only the identity of
/// the thing being reported is written here — the preview, the thread's name
/// and who wrote it are filled by 0379's trigger, which is the single place
/// the queue's snapshot comes from.
Future<String?> reportMessage(String messageId, String conversationId, String reason) async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return 'You are not signed in.';
  try {
    final msg = await c.from('messages').select('school_id').eq('id', messageId).maybeSingle();
    if (msg == null) return 'That message could not be found.';
    await c.from('chat_reports').insert({
      'school_id': _s(msg['school_id']),
      'message_id': messageId,
      'conversation_id': conversationId,
      'reporter_id': uid,
      'reason': reason,
    });
    unawaited(_log(
      conversationId: conversationId,
      eventType: 'report.created',
      entityId: messageId,
    ));
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

Future<void> _log({
  String? conversationId,
  required String eventType,
  String? entityId,
  String? entityLabel,
}) async {
  final c = _c;
  if (c == null) return;
  try {
    await c.rpc('log_chat_activity', params: {
      'p_conversation_id': conversationId,
      'p_event_type': eventType,
      'p_entity_id': entityId,
      'p_entity_label': entityLabel,
    });
  } catch (_) {/* fire and forget */}
}

/* ==========================================================================
 * 7. This reader's own copy of a thread
 * ========================================================================== */

/// Mute, archive, notification preference, or taking the thread off this
/// person's own list. Nothing here is visible to the other side.
Future<String?> setConversationState(
  String conversationId, {
  bool? muted,
  bool? archived,
  bool? hidden,
  String? notificationPreference,
}) async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return 'You are not signed in.';
  try {
    await c.from('conversation_state').upsert(
      {
        'conversation_id': conversationId,
        'profile_id': uid,
        'muted': ?muted,
        if (notificationPreference != null) ...{
          'notification_preference': notificationPreference,
          'muted': notificationPreference == 'muted',
        },
        'archived': ?archived,
        if (hidden != null) 'hidden_at': hidden ? DateTime.now().toUtc().toIso8601String() : null,
      },
      onConflict: 'conversation_id,profile_id',
    );
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// Renews this login's presence stamp. Presence membership answers "online";
/// this column answers "how long ago" once they are gone.
Future<void> touchLastSeen() async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return;
  try {
    await c
        .from('profiles')
        .update({'last_seen_at': DateTime.now().toUtc().toIso8601String()})
        .eq('id', uid);
  } catch (_) {/* presence is not worth a toast */}
}

/* ==========================================================================
 * 8. Starting something, and groups
 * ========================================================================== */

/// Opens — or returns — the 1:1 thread with one person. One dm per pair is
/// enforced by the table itself (`dm_key`), and the safeguarding rule (at
/// least one staff-capable participant) lives inside the RPC.
Future<(String?, String?)> startConversation(String profileId) async {
  final c = _c;
  if (c == null) return (null, 'You are not signed in.');
  try {
    final id = await c.rpc('find_or_create_conversation', params: {'p_other_profile_id': profileId});
    return (_sn(id), null);
  } catch (e) {
    return (null, describeChatError(e));
  }
}

/// Stands up a group. Staff only, and the RPC says so again — a parent login
/// never sees the door.
Future<(String?, String?)> createGroup({
  required String name,
  String? description,
  required List<String> memberIds,
  bool isBroadcast = false,
}) async {
  final c = _c;
  if (c == null) return (null, 'You are not signed in.');
  try {
    final id = await c.rpc('create_group_conversation', params: {
      'p_name': name,
      'p_description': description,
      'p_member_ids': memberIds,
      'p_is_broadcast': isBroadcast,
    });
    unawaited(_log(
      conversationId: _sn(id),
      eventType: isBroadcast ? 'broadcast.created' : 'group.created',
      entityLabel: name,
    ));
    return (_sn(id), null);
  } catch (e) {
    return (null, describeChatError(e));
  }
}

Future<String?> addGroupMember(String conversationId, String profileId) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.rpc('add_group_member', params: {
      'p_conversation_id': conversationId,
      'p_profile_id': profileId,
    });
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

Future<String?> removeGroupMember(String conversationId, String profileId) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.rpc('remove_group_member', params: {
      'p_conversation_id': conversationId,
      'p_profile_id': profileId,
    });
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

Future<String?> setGroupAdmin(String conversationId, String profileId, bool isAdmin) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.rpc('set_group_admin', params: {
      'p_conversation_id': conversationId,
      'p_profile_id': profileId,
      'p_is_admin': isAdmin,
    });
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// The group's name, description and its three switches (0295).
///
/// Every argument is named, always. `update_group_conversation` exists in two
/// signatures — the 4-arg one from 0158 and the 6-arg one 0295 added — and a
/// call that leaves any of them out comes back `42725: function is not
/// unique` rather than doing anything.
Future<String?> updateGroup(
  String conversationId, {
  String? name,
  String? description,
  String? sendPolicy,
  String? addPolicy,
  String? editPolicy,
}) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.rpc('update_group_conversation', params: {
      'p_conversation_id': conversationId,
      'p_name': name,
      'p_description': description,
      'p_send_policy': sendPolicy,
      'p_add_policy': addPolicy,
      'p_edit_policy': editPolicy,
    });
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/* ==========================================================================
 * 9. The directory — who may be messaged
 * ========================================================================== */

/// The staff picker's directory: everyone in this school the caller is
/// allowed to message, narrowed server-side through the school's chat
/// permission matrix (0125/0300). An empty query is legal and means "list
/// them", which is what lets the picker open on people rather than on an
/// instruction to start typing.
Future<List<ChatContact>> staffContacts({String query = '', String? group}) async {
  final c = _c;
  if (c == null) return [];
  final rows = await c.rpc('chat_directory', params: {
    'p_query': query.trim(),
    'p_group': (group == null || group == 'all') ? null : group,
  }) as List<dynamic>;
  return [
    for (final raw in rows)
      if (raw is Map)
        ChatContact(
          id: _s(raw['id']),
          fullName: _sn(raw['full_name']) ?? 'Unknown',
          role: _sn(raw['role']) ?? 'staff',
          avatarUrl: _sn(raw['avatar_url']),
          lastSeenAt: _dt(raw['last_seen_at']),
          groupKey: _sn(raw['group_key']) ?? 'staff',
        ),
  ];
}

/// Rows the staff picker's Parents bucket asks for at once — the web's
/// `FAMILY_DIRECTORY_LIMIT`. One class always fits; the whole school may not.
const familyDirectoryLimit = 300;

/// The staff picker's PARENTS — one row per parent per active child of the
/// current year, carrying the child's name, class and roll number (0631).
/// There is no Students bucket any more: schools hand out parent logins.
Future<List<ChatContact>> familyContacts({
  String query = '',
  String? sectionId,
  String? relation,
}) async {
  final c = _c;
  if (c == null) return [];
  final rows = await c.rpc('chat_family_directory', params: {
    'p_query': query.trim(),
    'p_class_id': null,
    'p_section_id': sectionId,
    'p_relation': relation,
    'p_limit': familyDirectoryLimit,
  }) as List<dynamic>;
  return [
    for (final raw in rows)
      if (raw is Map)
        ChatContact(
          id: _s(raw['id']),
          fullName: _sn(raw['full_name']) ?? 'Unknown',
          role: _sn(raw['role']) ?? 'parent',
          avatarUrl: _sn(raw['avatar_url']),
          lastSeenAt: _dt(raw['last_seen_at']),
          groupKey: 'parent',
          family: FamilyLink(
            relation: _sn(raw['relation']) ?? 'guardian',
            studentId: _s(raw['student_id']),
            studentName: _sn(raw['student_name']) ?? 'Student',
            classLabel: '${_s(raw['class_name'])} - ${_s(raw['section_name'])}',
            rollNo: raw['roll_no'] is num ? (raw['roll_no'] as num).toInt() : null,
          ),
        ),
  ];
}

/// The staff picker's three buckets: 'all', 'staff', 'parent'. Colleagues
/// come from `chat_directory`, parents from `chat_family_directory`. On
/// 'all', a failed parent half leaves the colleagues on screen rather than
/// emptying the list.
Future<List<ChatContact>> pickerContacts({
  String query = '',
  String bucket = 'all',
  String? sectionId,
  String? relation,
}) async {
  if (bucket == 'parent') {
    return familyContacts(query: query, sectionId: sectionId, relation: relation);
  }
  if (bucket != 'all') return staffContacts(query: query, group: 'staff');
  final staff = staffContacts(query: query, group: 'staff');
  final parents = familyContacts(query: query).catchError((Object e) {
    debugPrint('[chat] chat_family_directory failed: $e');
    return <ChatContact>[];
  });
  return [...await staff, ...await parents];
}

/// The sections of the year the school is standing in, in class order —
/// the Parents filter. Read under this login's own RLS.
Future<List<ScopeOption>> familyFilterSections() async {
  final c = _c;
  if (c == null) return const [];
  final session = await c
      .from('academic_sessions')
      .select('id')
      .eq('is_active', true)
      .maybeSingle();
  var classQuery = c.from('classes').select('id, name, sort_order');
  if (session != null) {
    classQuery = classQuery.eq('academic_session_id', _s(session['id']));
  }
  final classes = await classQuery.order('sort_order').order('name');
  if (classes.isEmpty) return const [];
  final sections = await c
      .from('sections')
      .select('id, name, class_id, sort_order')
      .inFilter('class_id', [for (final k in classes) _s(k['id'])])
      .order('sort_order')
      .order('name');
  return [
    for (final k in classes)
      for (final s in sections)
        if (_s(s['class_id']) == _s(k['id']))
          ScopeOption(_s(s['id']), '${_s(k['name'])} - ${_s(s['name'])}'),
  ];
}

/// The PARENT directory — the four people a family escalates through, each
/// labelled with what they are to that family's own children (0404).
///
/// A separate question from the staff one, not a flag on it: `chat_directory`
/// answers "who in this school may I message", which for a family is a roll
/// of strangers.
Future<List<ChatContact>> parentContacts({String query = ''}) async {
  final c = _c;
  if (c == null) return [];
  final rows = await c.rpc('chat_parent_directory', params: {'p_query': query.trim()}) as List<dynamic>;
  return [
    for (final raw in rows)
      if (raw is Map)
        ChatContact(
          id: _s(raw['id']),
          fullName: _sn(raw['full_name']) ?? 'Unknown',
          role: _sn(raw['role']) ?? 'staff',
          avatarUrl: _sn(raw['avatar_url']),
          lastSeenAt: _dt(raw['last_seen_at']),
          groupKey: _sn(raw['group_key']) ?? 'office',
          groupLabel: _sn(raw['group_label']),
          detail: _sn(raw['detail']),
        ),
  ];
}

/// The right directory for whoever is signed in.
///
/// `chatTreatAsPortal`, not `isPortalRole`: an unknown role used to fall
/// through to the staff roll, which is the one answer a family must never be
/// given. See the getter for the whole of why.
Future<List<ChatContact>> contacts({String query = '', String? group}) => chatTreatAsPortal
    ? parentContacts(query: query)
    : pickerContacts(query: query, bucket: group ?? 'all');

/// Sections and departments, for the broadcast picker's two lists.
Future<(List<ScopeOption>, List<ScopeOption>)> broadcastScopes() async {
  final c = _c;
  if (c == null) return (const <ScopeOption>[], const <ScopeOption>[]);
  final reads = await Future.wait([
    c.from('sections').select('id, name, class_id').order('name'),
    c.from('departments').select('id, name').order('name'),
  ]);
  final sections = reads[0];
  final classIds = {for (final s in sections) _s(s['class_id'])}.where((s) => s.isNotEmpty).toList();
  final classes = classIds.isEmpty
      ? <Map<String, dynamic>>[]
      : await c.from('classes').select('id, name').inFilter('id', classIds);
  final className = {for (final k in classes) _s(k['id']): _s(k['name'])};
  return (
    [
      for (final s in sections)
        ScopeOption(_s(s['id']), '${className[_s(s['class_id'])] ?? 'Class'} - ${_s(s['name'])}'),
    ],
    [for (final d in reads[1]) ScopeOption(_s(d['id']), _s(d['name']))],
  );
}

/// Who a broadcast would actually reach, resolved from the sections and
/// departments ticked. Shown before the list is created, because "47
/// recipients" is the only way to tell whether the right boxes are ticked.
Future<List<ChatPerson>> broadcastCandidates(
  List<String> sectionIds,
  List<String> departmentIds,
) async {
  final c = _c;
  if (c == null) return [];
  final rows = await c.rpc('chat_broadcast_candidates', params: {
    'p_section_ids': sectionIds,
    'p_department_ids': departmentIds,
  }) as List<dynamic>;
  return [
    for (final raw in rows)
      if (raw is Map)
        ChatPerson(
          id: _s(raw['profile_id']),
          fullName: _sn(raw['full_name']) ?? 'Unknown',
          role: _s(raw['role']),
        ),
  ];
}

/// Whether this login may stand up a group at all — Settings → Chat settings
/// (0296). Read so the control is absent rather than present and refused.
Future<bool> canCreateGroups() async {
  final c = _c, school = _schoolId;
  final role = AppState.I.roleKey;
  // Nobody has said what this login is yet. Answering "yes" here on the
  // strength of an unconfigured `chat_settings` row (the `return true` below)
  // is how a family got a "New group" button; the hub re-asks this question
  // the moment permissions land, so a staff login loses nothing but a beat.
  if (!chatRoleKnown) return false;
  if (role == 'admin' || role == 'super_admin') return true;
  if (AppState.I.isPortalRole) return false;
  if (c == null || school == null) return false;
  try {
    final row = await c
        .from('chat_settings')
        .select('staff_group_creation, teacher_parent_group_creation')
        .eq('school_id', school)
        .maybeSingle();
    if (row == null) return true; // unconfigured: the matrix decides alone
    return row['staff_group_creation'] == true || row['teacher_parent_group_creation'] == true;
  } catch (e) {
    debugPrint('chat: group-creation flags failed: $e');
    return false;
  }
}

/* ==========================================================================
 * 10. Search, stars, mentions
 * ========================================================================== */

/// Every message this login can see containing this text (0385). Two
/// characters minimum, in the RPC as well as here: one character against a
/// school's whole history matches everything and answers nothing.
Future<(List<SearchHit>, int)> searchMessages(String query, {int limit = 40}) async {
  final c = _c;
  final term = query.trim();
  if (c == null || term.length < 2) return (const <SearchHit>[], 0);
  final rows = await c.rpc('chat_search_messages', params: {
    'p_query': term,
    'p_limit': limit,
  }) as List<dynamic>;
  final hits = [
    for (final raw in rows)
      if (raw is Map)
        SearchHit(
          messageId: _s(raw['message_id']),
          conversationId: _s(raw['conversation_id']),
          conversationName: _sn(raw['conversation_name']) ??
              (_s(raw['conversation_kind']) == 'dm' ? 'Direct chat' : 'Group'),
          kind: _s(raw['conversation_kind']),
          senderName: _sn(raw['sender_name']) ?? 'Unknown',
          body: _s(raw['body']),
          createdAt: _dt(raw['created_at']) ?? DateTime.now(),
        ),
  ];
  final total = rows.isEmpty
      ? 0
      : ((rows.first as Map)['total_matches'] as num?)?.toInt() ?? hits.length;
  return (hits, total);
}

Future<List<FoundMsg>> _foundFor(List<String> messageIds) async {
  final c = _c, uid = _uid;
  if (c == null || uid == null || messageIds.isEmpty) return [];
  final rows = await c.from('messages').select('*').inFilter('id', messageIds);
  final msgs = await _hydrate(rows);
  final byId = {for (final m in msgs) m.id: m};

  final convIds = {for (final m in msgs) m.conversationId}.toList();
  final convs = convIds.isEmpty
      ? <Map<String, dynamic>>[]
      : await c.from('conversations').select('id, kind, name').inFilter('id', convIds);
  final dmIds = [for (final k in convs) if (_s(k['kind']) == 'dm') _s(k['id'])];
  final others = dmIds.isEmpty
      ? <Map<String, dynamic>>[]
      : await c
          .from('conversation_participants')
          .select('conversation_id, profile_id')
          .inFilter('conversation_id', dmIds)
          .neq('profile_id', uid);
  final otherIds = {for (final o in others) _s(o['profile_id'])}.toList();
  final profiles = otherIds.isEmpty
      ? <Map<String, dynamic>>[]
      : await c.from('profiles').select('id, full_name').inFilter('id', otherIds);
  final nameById = await _labelNames(
      {for (final p in profiles) _s(p['id']): _sn(p['full_name']) ?? 'Unknown'});
  final otherByConv = {for (final o in others) _s(o['conversation_id']): _s(o['profile_id'])};
  final convById = {for (final k in convs) _s(k['id']): k};

  // Returned in the order the ids were asked for — newest-starred or
  // newest-mentioned first, which is the order of the list that called this.
  final out = <FoundMsg>[];
  for (final id in messageIds) {
    final m = byId[id];
    if (m == null) continue;
    final k = convById[m.conversationId];
    if (k == null) continue;
    final name = _s(k['kind']) == 'group'
        ? (_sn(k['name']) ?? 'Group')
        : (nameById[otherByConv[m.conversationId] ?? ''] ?? 'Unknown');
    out.add(FoundMsg(m, m.conversationId, name));
  }
  return out;
}

/// Everything this login has starred, across every thread, newest first.
Future<List<FoundMsg>> starredMessages() async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return [];
  final stars = await c
      .from('message_stars')
      .select('message_id, created_at')
      .eq('profile_id', uid)
      .order('created_at', ascending: false);
  return _foundFor([for (final s in stars) _s(s['message_id'])]);
}

/// Every message that names this login, across every thread, newest first.
Future<List<FoundMsg>> mentionedMessages() async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return [];
  final rows = await c
      .from('message_mentions')
      .select('message_id, created_at')
      .eq('profile_id', uid)
      .order('created_at', ascending: false);
  return _foundFor([for (final r in rows) _s(r['message_id'])]);
}

/* ==========================================================================
 * 11. Saved replies and send-later
 * ========================================================================== */

/// This person's own saved replies plus the school's shared ones, most-used
/// first — the order the picker opens in.
Future<List<SavedReply>> savedReplies() async {
  final c = _c;
  if (c == null) return [];
  final rows = await c
      .from('chat_templates')
      .select('*')
      .order('usage_count', ascending: false)
      .order('title', ascending: true);
  return [
    for (final r in rows)
      SavedReply(
        id: _s(r['id']),
        title: _s(r['title']),
        body: _s(r['body']),
        shortcut: _sn(r['shortcut']),
        isShared: _sn(r['owner_profile_id']) == null,
        usageCount: (r['usage_count'] as num?)?.toInt() ?? 0,
      ),
  ];
}

Future<String?> saveReply({
  String? id,
  required String title,
  required String body,
  String? shortcut,
  bool isShared = false,
}) async {
  final c = _c, uid = _uid, school = _schoolId;
  if (c == null || uid == null || school == null) return 'You are not signed in.';
  final row = {
    'school_id': school,
    'owner_profile_id': isShared ? null : uid,
    'title': title.trim(),
    'body': body.trim(),
    'shortcut': shortcut?.trim().isEmpty ?? true ? null : shortcut!.trim(),
    'updated_at': DateTime.now().toUtc().toIso8601String(),
  };
  try {
    if (id != null) {
      await c.from('chat_templates').update(row).eq('id', id);
    } else {
      await c.from('chat_templates').insert({...row, 'created_by': uid});
    }
    return null;
  } on PostgrestException catch (e) {
    // The only unique index on this table is the shortcut's, and "that
    // shortcut is taken" is a sentence somebody can act on where a 23505 is
    // not.
    if (e.code == '23505') {
      return 'The shortcut /${shortcut ?? ''} is already used by another saved reply.';
    }
    return describeChatError(e);
  } catch (e) {
    return describeChatError(e);
  }
}

Future<String?> deleteReply(String id) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.from('chat_templates').delete().eq('id', id);
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// Nudges a saved reply's counter so the picker orders itself by what the
/// school actually says. Never fails a send.
Future<void> noteReplyUsed(String id) async {
  final c = _c;
  if (c == null) return;
  try {
    await c.rpc('chat_template_used', params: {'p_template_id': id});
  } catch (_) {/* a counter is not worth a toast */}
}

/// This login's own queue, soonest first. Sent ones are kept out: once a
/// scheduled message has become a message, the thread is where it lives.
Future<List<Scheduled>> scheduledMessages() async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return [];
  final rows = await c
      .from('chat_scheduled_messages')
      .select('*')
      .eq('sender_id', uid)
      .inFilter('status', ['pending', 'failed'])
      .order('send_at', ascending: true);
  if (rows.isEmpty) return [];

  final convIds = {for (final r in rows) _s(r['conversation_id'])}.toList();
  final reads = await Future.wait([
    c.from('conversations').select('id, name, kind').inFilter('id', convIds),
    c
        .from('conversation_participants')
        .select('conversation_id, profile_id')
        .inFilter('conversation_id', convIds)
        .neq('profile_id', uid),
  ]);
  final otherIds = {for (final p in reads[1]) _s(p['profile_id'])}.toList();
  final profiles = otherIds.isEmpty
      ? <Map<String, dynamic>>[]
      : await c.from('profiles').select('id, full_name').inFilter('id', otherIds);
  final nameById = await _labelNames(
      {for (final p in profiles) _s(p['id']): _sn(p['full_name']) ?? 'Unknown'});
  final otherByConv = <String, String>{};
  for (final p in reads[1]) {
    otherByConv.putIfAbsent(_s(p['conversation_id']), () => _s(p['profile_id']));
  }
  final convById = {for (final k in reads[0]) _s(k['id']): k};

  return [
    for (final r in rows)
      Scheduled(
        id: _s(r['id']),
        conversationId: _s(r['conversation_id']),
        conversationName: _s(convById[_s(r['conversation_id'])]?['kind']) == 'group'
            ? (_sn(convById[_s(r['conversation_id'])]?['name']) ?? 'Group')
            : (nameById[otherByConv[_s(r['conversation_id'])] ?? ''] ?? 'Direct chat'),
        body: _s(r['body']),
        sendAt: _dt(r['send_at']) ?? DateTime.now(),
        status: _s(r['status']),
        failureReason: _sn(r['failure_reason']),
      ),
  ];
}

/// Queues a message for later. The sweep that actually posts it runs
/// server-side (`/api/chat/scheduled-dispatch`), so nothing here has to be
/// awake at the appointed minute.
Future<String?> scheduleMessage({
  required String conversationId,
  required String body,
  required DateTime sendAt,
}) async {
  final c = _c, uid = _uid, school = _schoolId;
  if (c == null || uid == null || school == null) return 'You are not signed in.';
  if (sendAt.isBefore(DateTime.now())) return 'Pick a time in the future.';
  // `scheduleMessageSchema` caps this body at 4000 too, and the sweep that
  // sends it is the web's — a longer one queued from a phone would be refused
  // by something nobody is watching.
  if (body.trim().length > maxMessageBodyChars) {
    return 'That message is ${body.trim().length} characters — the limit is $maxMessageBodyChars.';
  }
  try {
    await c.from('chat_scheduled_messages').insert({
      'school_id': school,
      'conversation_id': conversationId,
      'sender_id': uid,
      'body': body.trim(),
      'send_at': sendAt.toUtc().toIso8601String(),
    });
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// Takes a queued message out of the queue before it goes.
Future<String?> cancelScheduled(String id) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.from('chat_scheduled_messages').update({
      'status': 'cancelled',
      'cancelled_at': DateTime.now().toUtc().toIso8601String(),
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', id);
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/// Clears a failed one off the list — it is not going anywhere, and the
/// reason has been read.
Future<String?> dismissScheduled(String id) async {
  final c = _c;
  if (c == null) return 'You are not signed in.';
  try {
    await c.from('chat_scheduled_messages').update({
      'status': 'cancelled',
      'cancelled_at': DateTime.now().toUtc().toIso8601String(),
      'updated_at': DateTime.now().toUtc().toIso8601String(),
    }).eq('id', id);
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/* ==========================================================================
 * 12. Blocking
 * ========================================================================== */

/// Every profile this login has blocked (0157).
Future<Set<String>> blockedProfileIds() async {
  final c = _c, uid = _uid;
  if (c == null || uid == null) return {};
  try {
    final rows = await c.from('chat_blocks').select('blocked_profile_id').eq('profile_id', uid);
    return {for (final r in rows) _s(r['blocked_profile_id'])};
  } catch (e) {
    debugPrint('chat: blocks failed: $e');
    return {};
  }
}

Future<String?> setBlocked(String profileId, bool blocked) async {
  final c = _c, uid = _uid, school = _schoolId;
  if (c == null || uid == null) return 'You are not signed in.';
  try {
    if (blocked) {
      if (school == null) return 'Still opening your school — try again in a moment.';
      await c.from('chat_blocks').insert({
        'school_id': school,
        'profile_id': uid,
        'blocked_profile_id': profileId,
      });
    } else {
      await c
          .from('chat_blocks')
          .delete()
          .eq('profile_id', uid)
          .eq('blocked_profile_id', profileId);
    }
    unawaited(_log(
      eventType: blocked ? 'block.created' : 'block.removed',
      entityId: profileId,
    ));
    return null;
  } catch (e) {
    return describeChatError(e);
  }
}

/* ==========================================================================
 * 13. Live sync
 *
 * Every channel is joined with the same name the web app uses, so a phone and
 * a browser are on the same channel and a "typing…" raised in one is seen in
 * the other. Subscribing happens only when there is a session: join before
 * the JWT and RLS drops every row, which is a silent failure — SUBSCRIBED,
 * and nothing ever arrives.
 * ========================================================================== */

/// Live traffic for the conversation LIST — any message or new membership
/// that touches this login. No conversation filter: Realtime still only
/// delivers rows this caller's own RLS would return, so the subscription IS
/// "everything about me".
class ChatListChannel {
  ChatListChannel({required this.onMessage, required this.onConversation});

  final void Function(Map<String, dynamic> row) onMessage;
  final VoidCallback onConversation;
  RealtimeChannel? _ch;

  void start() {
    final c = _c, uid = _uid;
    if (c == null || uid == null || _ch != null) return;
    _ch = c
        .channel('chat-list:$uid')
        .onPostgresChanges(
          event: PostgresChangeEvent.insert,
          schema: 'public',
          table: 'messages',
          callback: (p) => onMessage(p.newRecord),
        )
        .onPostgresChanges(
          event: PostgresChangeEvent.insert,
          schema: 'public',
          table: 'conversations',
          callback: (_) => onConversation(),
        )
        // Being added to an EXISTING group never fires a `conversations`
        // insert — only this profile's own new membership row does.
        .onPostgresChanges(
          event: PostgresChangeEvent.insert,
          schema: 'public',
          table: 'conversation_participants',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'profile_id',
            value: uid,
          ),
          callback: (_) => onConversation(),
        )
        .subscribe();
  }

  void stop() {
    final ch = _ch;
    _ch = null;
    if (ch != null) _c?.removeChannel(ch);
  }
}

/// Everything live about ONE open thread: its messages, its reactions, the
/// other side's "typing…", and this device's own typing signal out.
class ChatThreadChannel {
  ChatThreadChannel(
    this.conversationId, {
    required this.onInsert,
    required this.onUpdate,
    required this.onReaction,
    required this.onTyping,
    required this.onRejoin,
  });

  final String conversationId;
  final void Function(Map<String, dynamic> row) onInsert, onUpdate;
  final void Function(String messageId) onReaction;
  final VoidCallback onTyping;

  /// The socket dropped and healed. Realtime resumes from the present, never
  /// from where it stopped, so this is the thread's cue to ask for whatever
  /// landed while it was gone.
  final VoidCallback onRejoin;

  RealtimeChannel? _msgs, _typing;
  bool _joinedOnce = false;
  DateTime _lastTypingSent = DateTime.fromMillisecondsSinceEpoch(0);

  void start() {
    final c = _c;
    if (c == null || _uid == null || _msgs != null) return;
    _msgs = c
        .channel('messages:$conversationId')
        .onPostgresChanges(
          event: PostgresChangeEvent.insert,
          schema: 'public',
          table: 'messages',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'conversation_id',
            value: conversationId,
          ),
          callback: (p) => onInsert(p.newRecord),
        )
        .onPostgresChanges(
          event: PostgresChangeEvent.update,
          schema: 'public',
          table: 'messages',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'conversation_id',
            value: conversationId,
          ),
          callback: (p) => onUpdate(p.newRecord),
        )
        // `message_reactions` carries `conversation_id` (0126) for exactly
        // this filter — it has no other column one open thread could be
        // narrowed by.
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'message_reactions',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'conversation_id',
            value: conversationId,
          ),
          callback: (p) {
            final id = _sn(p.newRecord['message_id']) ?? _sn(p.oldRecord['message_id']);
            if (id != null) onReaction(id);
          },
        )
        .subscribe((status, error) {
          if (status == RealtimeSubscribeStatus.channelError ||
              status == RealtimeSubscribeStatus.timedOut) {
            debugPrint('chat: live thread $conversationId: $status $error');
            _joinedOnce = true;
            return;
          }
          if (status != RealtimeSubscribeStatus.subscribed) return;
          if (_joinedOnce) onRejoin();
          _joinedOnce = true;
        });

    // Typing is Broadcast, not `postgres_changes` — nothing about "is
    // typing" belongs in a table.
    _typing = c.channel('typing:$conversationId').onBroadcast(
      event: 'typing',
      callback: (envelope) {
        // `onBroadcast` hands the callback the whole ENVELOPE — `{type,
        // event, payload}` — not the payload, which is why the web's hook
        // destructures `({ payload })` out of it. Read raw, `['profileId']`
        // was always null, the `who == null` bail fired every time, and
        // "typing…" never appeared on a phone in either direction.
        final body = (envelope['payload'] as Map?)?.cast<String, dynamic>() ?? envelope;
        final who = _sn(body['profileId']);
        if (who == null || who == _uid) return;
        onTyping();
      },
    ).subscribe();
  }

  /// Throttled: every keystroke would otherwise open a socket message.
  void notifyTyping() {
    final now = DateTime.now();
    if (now.difference(_lastTypingSent).inMilliseconds < 2000) return;
    _lastTypingSent = now;
    _typing?.sendBroadcastMessage(event: 'typing', payload: {'profileId': _uid});
  }

  void stop() {
    final msgs = _msgs, typing = _typing;
    _msgs = null;
    _typing = null;
    if (msgs != null) _c?.removeChannel(msgs);
    if (typing != null) _c?.removeChannel(typing);
  }
}

/// Who is online, school-wide — ONE channel for the whole app.
///
/// A singleton rather than a per-screen object, because a topic may only be
/// joined once per socket: the hub and the thread on top of it both want to
/// know who is online, and two `presence:<school>` channels from one client
/// is a second join of a topic the server has already seen. So screens
/// subscribe to this instead, and the channel is opened for the first of them
/// and closed after the last.
///
/// Membership answers "online now"; `profiles.last_seen_at`, touched on the
/// same heartbeat, answers "how long ago" once somebody has gone.
class ChatPresence {
  ChatPresence._();
  static final ChatPresence instance = ChatPresence._();

  final _listeners = <void Function(Set<String>)>[];
  Set<String> _online = {};
  RealtimeChannel? _ch;
  Timer? _beat;

  /// Who is online right now — answered immediately, from the last sync, so a
  /// screen opening does not have to wait for a round trip to draw its dots.
  Set<String> get online => _online;

  void addListener(void Function(Set<String>) listener) {
    _listeners.add(listener);
    if (_online.isNotEmpty) listener(_online);
    _start();
  }

  void removeListener(void Function(Set<String>) listener) {
    _listeners.remove(listener);
    if (_listeners.isEmpty) _stop();
  }

  void _start() {
    final c = _c, uid = _uid, school = _schoolId;
    if (c == null || uid == null || school == null || _ch != null) return;
    final ch = c.channel(
      'presence:$school',
      opts: RealtimeChannelConfig(key: uid),
    );
    _ch = ch;
    ch.onPresenceSync((_) {
      final ids = <String>{};
      for (final entry in ch.presenceState()) {
        for (final p in entry.presences) {
          ids.add(_sn(p.payload['profileId']) ?? entry.key);
        }
      }
      _online = ids;
      for (final listener in [..._listeners]) {
        listener(ids);
      }
    }).subscribe((status, _) async {
      if (status != RealtimeSubscribeStatus.subscribed) return;
      await ch.track({'profileId': uid});
      await touchLastSeen();
    });
    _beat = Timer.periodic(const Duration(seconds: 60), (_) async {
      await _ch?.track({'profileId': uid});
      await touchLastSeen();
    });
  }

  void _stop() {
    _beat?.cancel();
    _beat = null;
    final ch = _ch;
    _ch = null;
    _online = {};
    if (ch != null) _c?.removeChannel(ch);
  }
}

/* ==========================================================================
 * 10. Monitoring — the web's `/chat/monitor`, on a phone (0383/0384)
 *
 * A monitor is a member of STAFF put in a position to watch conversations
 * they are not in: a class, a department, the whole school — or, for an
 * administrator, every conversation in the tenant without an assignment.
 * Everything about who may see what is decided in the database:
 *
 *   • `chat_monitored_conversations` lists the reach in one call, already
 *     searched (by group name AND by who is in a DM) and capped;
 *   • 0383's widened read policy lets a monitor read `messages` and the
 *     participant rows of exactly those conversations;
 *   • `chat_monitor_intervene` is the ONLY way a monitor writes, and stamps
 *     what it writes as a monitor's note.
 *
 * Never offered to a family: `chatTreatAsPortal` short-circuits every read
 * here, so a parent login never even asks.
 * ========================================================================== */

/// Which assignment put a conversation on this monitor's list.
enum MonitorReach { administrator, school, section, department }

MonitorReach _reachOf(String? v) => switch (v) {
      'school' => MonitorReach.school,
      'section' => MonitorReach.section,
      'department' => MonitorReach.department,
      _ => MonitorReach.administrator,
    };

/// One conversation a monitor may watch. The web's `MonitoredConversationSummary`.
class MonitoredConv {
  MonitoredConv({
    required this.id,
    required this.name,
    required this.kind,
    required this.people,
    required this.memberCount,
    required this.lastMessageAt,
    required this.lastMessagePreview,
    required this.reach,
    required this.canIntervene,
  });

  final String id;

  /// A group's name, or both sides of a DM joined with ↔ — never blank.
  final String name;

  /// 'direct' · 'class' · 'department' · 'custom' · 'broadcast'
  final String kind;
  final List<String> people;
  final int memberCount;
  final DateTime? lastMessageAt;
  final String? lastMessagePreview;
  final MonitorReach reach;

  /// Watching and speaking are separate grants (0383).
  final bool canIntervene;

  bool get isDirect => kind == 'direct';
}

String _monitoredKind(String kind, String? groupKind) {
  if (kind == 'dm') return 'direct';
  if (groupKind == 'class' || groupKind == 'department') return groupKind!;
  return groupKind == 'broadcast' ? 'broadcast' : 'custom';
}

/// Everything this login may watch, newest first, with the total before the
/// cap — a list showing the newest 200 of 4,000 has to say so.
Future<(List<MonitoredConv>, int)> monitoredConversations({String search = '', int limit = 200}) async {
  final c = _c;
  if (c == null || chatTreatAsPortal) return (<MonitoredConv>[], 0);
  final term = search.trim();
  final raw = await c.rpc('chat_monitored_conversations', params: {
    'p_search': term.isEmpty ? null : term,
    'p_limit': limit,
  }) as List<dynamic>;
  final rows = [for (final r in raw) (r as Map).cast<String, dynamic>()];
  if (rows.isEmpty) return (<MonitoredConv>[], 0);

  // A DM's row has no name of its own: both sides are looked up, which the
  // monitor's own RLS (0383) is what makes readable.
  final directIds = [
    for (final r in rows)
      if (_s(r['kind']) == 'dm') _s(r['conversation_id']),
  ];
  final peopleByConv = <String, List<String>>{};
  if (directIds.isNotEmpty) {
    try {
      final parts = await _pageAllIn(
        directIds,
        (slice, from, to) => c
            .from('conversation_participants')
            .select('conversation_id, profile_id')
            .inFilter('conversation_id', slice)
            .range(from, to),
      );
      final profileIds = {for (final p in parts) _s(p['profile_id'])}.toList();
      final names = <String, String>{};
      for (final slice in _slices(profileIds, _idChunk)) {
        final profiles = await c.from('profiles').select('id, full_name').inFilter('id', slice);
        for (final p in profiles) {
          names[_s(p['id'])] = _sn(p['full_name']) ?? 'Unknown';
        }
      }
      final labelled = await _labelNames(names);
      for (final p in parts) {
        peopleByConv
            .putIfAbsent(_s(p['conversation_id']), () => [])
            .add(labelled[_s(p['profile_id'])] ?? 'Unknown');
      }
    } catch (e) {
      // The list is still worth showing with "Direct chat" for a name.
      debugPrint('chat: monitored DM names failed: $e');
    }
  }

  final total = (rows.first['total_matches'] as num?)?.toInt() ?? rows.length;
  return (
    [
      for (final r in rows)
        () {
          final id = _s(r['conversation_id']);
          final kind = _monitoredKind(_s(r['kind']), _sn(r['group_kind']));
          final people = peopleByConv[id] ?? const <String>[];
          return MonitoredConv(
            id: id,
            name: kind == 'direct'
                ? (people.isEmpty ? 'Direct chat' : people.join(' \u2194\uFE0E '))
                : (_sn(r['name']) ?? 'Group'),
            kind: kind,
            people: people,
            memberCount: (r['member_count'] as num?)?.toInt() ?? 0,
            lastMessageAt: _dt(r['last_message_at']),
            lastMessagePreview: _sn(r['last_message_preview']),
            reach: _reachOf(_sn(r['reach'])),
            canIntervene: r['can_intervene'] == true,
          );
        }(),
    ],
    total,
  );
}

/// Whether this login has anything to watch at all — what decides if the hub
/// offers the Monitoring entry. A family is never asked; a failure says no.
Future<int> monitoredCount() async {
  if (chatTreatAsPortal) return 0;
  try {
    final (rows, total) = await monitoredConversations(limit: 1);
    return rows.isEmpty ? 0 : total;
  } catch (_) {
    return 0;
  }
}

/// Opening somebody else's conversation is recorded — supervision is not a
/// private act. Same event the web files from its thread page.
Future<void> logMonitorView(String conversationId) =>
    _log(conversationId: conversationId, eventType: 'monitor.viewed_conversation');

/// A monitor stepping in. Everything that decides whether this is allowed
/// lives in `chat_monitor_intervene`; this carries its refusal's sentence back.
Future<(Msg?, String?)> monitorIntervene(String conversationId, String body) async {
  final c = _c;
  if (c == null) return (null, 'You are offline.');
  final text = body.trim();
  if (text.isEmpty) return (null, 'Write something first.');
  if (text.length > maxMessageBodyChars) {
    return (null, 'That is longer than $maxMessageBodyChars characters.');
  }
  try {
    final id = _s(await c.rpc('chat_monitor_intervene', params: {
      'p_conversation_id': conversationId,
      'p_body': text,
      'p_client_token': _uuid.v4(),
    }));
    final row = await c.from('messages').select('*').eq('id', id).single();
    // Same tail an ordinary send has: logged, and the people in the
    // conversation hear about it the way they hear about any message.
    unawaited(_log(conversationId: conversationId, eventType: 'monitor.intervened', entityId: id));
    unawaited(_ringOthers(id));
    return (Msg.fromRow(row), null);
  } catch (e) {
    return (null, describeChatError(e));
  }
}
