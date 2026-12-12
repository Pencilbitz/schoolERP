import 'server-only';

import type { ActionResult } from '@/lib/actions/types';
import { familyLabelsFor, withFamilyLabel } from '@/features/chat/family-labels';
import { FAMILY_DIRECTORY_LIMIT } from '@/features/chat/schema';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import type {
  ChatScheduledMessageRow,
  ChatScheduledStatus,
  ChatTemplateRow,
  ConversationGroupKind,
  ConversationParticipantRole,
  ConversationParticipantRow,
  ConversationRow,
  ConversationSendPolicy,
  ConversationStateRow,
  MessageAttachmentRow,
  MessageMentionRow,
  MessageReactionRow,
  MessageRow,
  MessageStarRow,
} from '@/types/database';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

const PROFILE_COLUMNS = 'id, full_name, role, avatar_url, last_seen_at';

export interface ChatPerson {
  id: string;
  fullName: string;
  role: string;
  avatarUrl: string | null;
  lastSeenAt: string | null;
  /**
   * The person's own name, present only when `fullName` has been replaced by
   * their family label (0656: "Nitya Agarwal · Father (Rajesh Agarwal)").
   */
  ownName?: string;
}

function toChatPerson(
  id: string,
  row: { full_name: string | null; role: string; avatar_url: string | null; last_seen_at: string | null } | undefined,
): ChatPerson {
  return {
    id,
    fullName: row?.full_name ?? 'Unknown',
    role: row?.role ?? 'staff',
    avatarUrl: row?.avatar_url ?? null,
    lastSeenAt: row?.last_seen_at ?? null,
  };
}

export interface GroupInfo {
  name: string;
  description: string | null;
  iconUrl: string | null;
  groupKind: ConversationGroupKind;
  memberCount: number;
  sendPolicy: ConversationSendPolicy;
  /** 0295 — who may add members, and who may edit the group's name/description. */
  addPolicy: ConversationSendPolicy;
  editPolicy: ConversationSendPolicy;
  isBroadcast: boolean;
}

function toGroupInfo(row: ConversationRow, memberCount: number): GroupInfo {
  return {
    name: row.name ?? 'Group',
    description: row.description,
    iconUrl: row.icon_url,
    groupKind: row.group_kind ?? 'custom',
    memberCount,
    sendPolicy: row.send_policy,
    addPolicy: row.add_policy,
    editPolicy: row.edit_policy,
    isBroadcast: row.is_broadcast,
  };
}

export interface ConversationSummary {
  id: string;
  kind: 'dm' | 'group';
  /** Set for a dm, null for a group. */
  other: ChatPerson | null;
  /** Set for a group, null for a dm. */
  group: GroupInfo | null;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  unreadCount: number;
  muted: boolean;
  notificationPreference: 'all' | 'mentions' | 'muted';
  /**
   * Out of the "All" list — for either reason. True when THIS person archived
   * it (`conversation_state.archived`) or when the school did
   * (`conversations.archived_at`), because the sidebar's "Archived" filter
   * wants both and does not care which.
   */
  archived: boolean;
  /**
   * ...and this is which. Set when the conversation itself is archived rather
   * than this person's copy of it — today that means a class group whose
   * academic year is not the school's active one (0544).
   *
   * Kept apart from `archived` for one reason: the per-conversation menu offers
   * Archive/Unarchive, which writes `conversation_state` and could not move
   * this if it tried. Without the distinction the item reads "Unarchive",
   * writes a row, and the thread stays exactly where it was.
   */
  archivedBySchool: boolean;
}

/**
 * Every conversation this profile participates in, newest first, with a dm's
 * other side (or a group's name/icon/member count) resolved and this
 * profile's own mute/archive/unread state folded in.
 *
 * `conversation_state` rows are created lazily (see 0111's
 * `find_or_create_conversation`/`mark_conversation_read`), so a missing row
 * reads as the defaults — never muted, never archived, never hidden — rather
 * than being treated as an error.
 */
export async function listConversations(
  supabase: SupabaseClient,
  profileId: string,
): Promise<ConversationSummary[]> {
  /*
   * ── The whole sidebar, and why every read here is paged ──────────────────
   * Each of these is bounded by how much CHAT a person has, not by anything
   * the school configures, and PostgREST stops at 1,000 rows without saying
   * so. On a teacher who has a direct message from every family, that ceiling
   * does not make the list slow — it makes it WRONG, in four separate ways:
   *
   *   conversations   threads simply absent from the sidebar. Not collapsed,
   *                   not paginated: gone, with no way to reach them.
   *   memberCounts    a tally. A group's member count stops climbing at 1,000.
   *   unreadRows      a tally. The unread badge is a count of rows that
   *                   arrived, so somebody back from two weeks' leave sees a
   *                   number that is confidently too small.
   *   mentionRows     the worst of them: `message_mentions` for this profile
   *                   with no conversation filter and no time bound at all, so
   *                   it grows for as long as the account exists and is
   *                   guaranteed to cross the ceiling eventually. When it
   *                   does, the @-badge quietly stops counting new mentions.
   *
   * The `.in()` lists have the same problem from the other end — a thousand
   * UUIDs is a query string no proxy will carry — which is what `selectAllIn`
   * chunks. Both ends of the same read, fixed by the same call.
   */
  const myParticipation = await selectAll<{ conversation_id: string }>(
    () =>
      supabase.from('conversation_participants').select('conversation_id').eq('profile_id', profileId),
    { orderBy: 'conversation_id', label: 'chat.myParticipation' },
  );
  const ids = myParticipation.map((p) => p.conversation_id);
  if (ids.length === 0) return [];

  const conversations = await selectAllIn<ConversationRow>(
    ids,
    (chunk) =>
      supabase
        .from('conversations')
        .select('*')
        .in('id', chunk)
        .order('last_message_at', { ascending: false, nullsFirst: false }),
    { orderBy: '', label: 'chat.conversations' },
  );

  /*
   * Re-sorted here rather than trusted from the server.
   *
   * `selectAllIn` asks in chunks of 200, so each chunk comes back ordered by
   * `last_message_at` and the chunks are then concatenated — which is NOT the
   * same as the whole set being ordered. The sidebar's order is the one thing
   * a chat list cannot get wrong, so it is established once, here, over
   * everything that arrived.
   */
  const rows = conversations.sort((a, b) => {
    const at = a.last_message_at ?? '';
    const bt = b.last_message_at ?? '';
    if (at === bt) return 0;
    if (!at) return 1;
    if (!bt) return -1;
    return at < bt ? 1 : -1;
  });
  if (rows.length === 0) return [];

  const dmIds = rows.filter((c) => c.kind === 'dm').map((c) => c.id);
  const groupIds = rows.filter((c) => c.kind === 'group').map((c) => c.id);

  const [dmOthers, groupMembers, states, unreadRows, mentionRows] = await Promise.all([
    selectAllIn<{ conversation_id: string; profile_id: string }>(
      dmIds,
      (chunk) =>
        supabase
          .from('conversation_participants')
          .select('conversation_id, profile_id')
          .in('conversation_id', chunk)
          .neq('profile_id', profileId),
      { orderBy: 'conversation_id', label: 'chat.dmOthers' },
    ),
    selectAllIn<{ conversation_id: string }>(
      groupIds,
      (chunk) =>
        supabase.from('conversation_participants').select('conversation_id').in('conversation_id', chunk),
      { orderBy: 'conversation_id', label: 'chat.groupMembers' },
    ),
    selectAllIn<ConversationStateRow>(
      ids,
      (chunk) =>
        supabase.from('conversation_state').select('*').eq('profile_id', profileId).in('conversation_id', chunk),
      { orderBy: 'conversation_id', label: 'chat.states' },
    ),
    selectAllIn<{ id: string; conversation_id: string }>(
      ids,
      (chunk) =>
        supabase
          .from('messages')
          .select('id, conversation_id')
          .in('conversation_id', chunk)
          .neq('sender_id', profileId)
          .is('read_at', null),
      { orderBy: 'id', label: 'chat.unread' },
    ),
    selectAll<{ message_id: string }>(
      () => supabase.from('message_mentions').select('message_id').eq('profile_id', profileId),
      { orderBy: 'message_id', label: 'chat.mentions' },
    ),
  ]);

  const otherIdByConversation = new Map(
    (dmOthers ?? []).map((p) => [p.conversation_id, p.profile_id] as const),
  );
  const otherProfileIds = [...new Set(otherIdByConversation.values())];
  const [{ data: otherProfiles }, familyLabels] = await Promise.all([
    otherProfileIds.length > 0
      ? supabase.from('profiles').select(PROFILE_COLUMNS).in('id', otherProfileIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null; role: string; avatar_url: string | null; last_seen_at: string | null }[] }),
    familyLabelsFor(supabase, otherProfileIds),
  ]);
  const otherProfileMap = new Map((otherProfiles ?? []).map((p) => [p.id, p]));

  const memberCounts = new Map<string, number>();
  for (const row of (groupMembers ?? []) as { conversation_id: string }[]) {
    memberCounts.set(row.conversation_id, (memberCounts.get(row.conversation_id) ?? 0) + 1);
  }

  const stateMap = new Map(((states ?? []) as ConversationStateRow[]).map((s) => [s.conversation_id, s]));
  const mentionedMessageIds = new Set((mentionRows ?? []).map((row) => row.message_id as string));

  const unreadCounts = new Map<string, number>();
  for (const row of (unreadRows ?? []) as { id: string; conversation_id: string }[]) {
    const state = stateMap.get(row.conversation_id);
    const preference = state?.notification_preference ?? (state?.muted ? 'muted' : 'all');
    if (preference === 'muted') continue;
    if (preference === 'mentions' && !mentionedMessageIds.has(row.id)) continue;
    unreadCounts.set(row.conversation_id, (unreadCounts.get(row.conversation_id) ?? 0) + 1);
  }

  return rows
    .filter((c) => !stateMap.get(c.id)?.hidden_at)
    .map((c) => {
      const state = stateMap.get(c.id);
      const isDm = c.kind === 'dm';
      const otherId = isDm ? otherIdByConversation.get(c.id) : undefined;
      // 0544. A class group whose academic year has passed. The column has
      // existed since 0116 and was read by nothing until now.
      const archivedBySchool = c.archived_at !== null;

      return {
        id: c.id,
        kind: c.kind,
        other:
          isDm && otherId ? withFamilyLabel(toChatPerson(otherId, otherProfileMap.get(otherId)), familyLabels) : null,
        group: isDm ? null : toGroupInfo(c, memberCounts.get(c.id) ?? 0),
        lastMessageAt: c.last_message_at,
        lastMessagePreview: c.last_message_preview,
        unreadCount: unreadCounts.get(c.id) ?? 0,
        muted: state?.muted ?? false,
        notificationPreference: state?.notification_preference ?? (state?.muted ? 'muted' : 'all'),
        archived: (state?.archived ?? false) || archivedBySchool,
        archivedBySchool,
      };
    });
}

/** A conversation's identity (dm other-party or group info), for a thread header opened directly (e.g. a deep link). */
export async function getConversation(
  supabase: SupabaseClient,
  conversationId: string,
  profileId: string,
): Promise<{ id: string; kind: 'dm' | 'group'; other: ChatPerson | null; group: GroupInfo | null } | null> {
  const { data: conversation } = await supabase
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .maybeSingle();
  if (!conversation) return null;
  const row = conversation as ConversationRow;

  if (row.kind === 'group') {
    const { count } = await supabase
      .from('conversation_participants')
      .select('*', { count: 'exact', head: true })
      .eq('conversation_id', conversationId);
    return { id: row.id, kind: 'group', other: null, group: toGroupInfo(row, count ?? 0) };
  }

  const { data: otherParticipant } = await supabase
    .from('conversation_participants')
    .select('profile_id')
    .eq('conversation_id', conversationId)
    .neq('profile_id', profileId)
    .maybeSingle();
  if (!otherParticipant) return { id: row.id, kind: 'dm', other: null, group: null };

  const [{ data: other }, familyLabels] = await Promise.all([
    supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', otherParticipant.profile_id).maybeSingle(),
    familyLabelsFor(supabase, [otherParticipant.profile_id]),
  ]);

  return {
    id: row.id,
    kind: 'dm',
    other: withFamilyLabel(toChatPerson(otherParticipant.profile_id, other ?? undefined), familyLabels),
    group: null,
  };
}

export interface GroupMember extends ChatPerson {
  memberRole: ConversationParticipantRole;
  isSynced: boolean;
}

/** Full roster for the Group Info panel. */
export async function getGroupMembers(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<GroupMember[]> {
  const { data: rows } = await supabase
    .from('conversation_participants')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('joined_at', { ascending: true });
  const participants = (rows ?? []) as ConversationParticipantRow[];
  if (participants.length === 0) return [];

  const memberIds = participants.map((p) => p.profile_id);
  const [{ data: profiles }, familyLabels] = await Promise.all([
    supabase.from('profiles').select(PROFILE_COLUMNS).in('id', memberIds),
    familyLabelsFor(supabase, memberIds),
  ]);
  const profileMap = new Map((profiles ?? []).map((p) => [p.id, p]));

  return participants.map((p) => ({
    ...withFamilyLabel(toChatPerson(p.profile_id, profileMap.get(p.profile_id)), familyLabels),
    memberRole: p.role,
    isSynced: p.is_synced,
  }));
}

/** The private bucket attachments live in — never served via `getPublicUrl`. */
export const CHAT_ATTACHMENTS_BUCKET = 'chat-attachments';

/** How long a signed attachment URL stays valid. */
const SIGNED_URL_TTL_SECONDS = 900;

export interface ChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** A signed URL, generated fresh on every fetch — never the raw storage path. */
  url: string | null;
  /**
   * A second signed URL for the same object, with `Content-Disposition:
   * attachment; filename="<original name>"` — a plain `url` opens an image
   * or PDF inline in the browser, which is right for previewing but wrong
   * for "save this file as the name I gave it," since the object itself is
   * stored under a generated path, not the original filename.
   */
  downloadUrl: string | null;
}

/** One signed view URL and one forced-download signed URL for the same object. */
export async function signAttachmentUrls(
  supabase: SupabaseClient,
  storagePath: string,
  fileName: string,
): Promise<{ url: string | null; downloadUrl: string | null }> {
  const [view, download] = await Promise.all([
    supabase.storage.from(CHAT_ATTACHMENTS_BUCKET).createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS),
    supabase.storage
      .from(CHAT_ATTACHMENTS_BUCKET)
      .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS, { download: fileName }),
  ]);
  return { url: view.data?.signedUrl ?? null, downloadUrl: download.data?.signedUrl ?? null };
}

/** The quoted-message strip a reply renders above its own body (0122). */
export interface ReplyPreview {
  id: string;
  body: string | null;
  senderId: string;
  deletedAt: string | null;
}

export interface MessageReactionSummary {
  emoji: string;
  count: number;
  /** Whether the viewer is one of the people behind this emoji's count. */
  mine: boolean;
}

export type ChatMessage = MessageRow & {
  attachments: ChatAttachment[];
  replyPreview: ReplyPreview | null;
  isStarredByMe: boolean;
  reactions: MessageReactionSummary[];
};

export interface ConversationMessagesPage {
  messages: ChatMessage[];
  hasMore: boolean;
}

/** Newest-first from the database, returned oldest-first for the thread to render top-to-bottom. */
const PAGE_SIZE = 30;

async function attachAttachments(
  supabase: SupabaseClient,
  messages: MessageRow[],
): Promise<(MessageRow & { attachments: ChatAttachment[] })[]> {
  if (messages.length === 0) return [];

  const { data: rows } = await supabase
    .from('message_attachments')
    .select('*')
    .in(
      'message_id',
      messages.map((m) => m.id),
    );
  const attachmentRows = (rows ?? []) as MessageAttachmentRow[];
  if (attachmentRows.length === 0) return messages.map((m) => ({ ...m, attachments: [] }));

  const signedByRow = await Promise.all(
    attachmentRows.map((row) => signAttachmentUrls(supabase, row.storage_path, row.file_name)),
  );

  const byMessage = new Map<string, ChatAttachment[]>();
  attachmentRows.forEach((row, index) => {
    const attachment: ChatAttachment = {
      id: row.id,
      fileName: row.file_name,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      ...signedByRow[index],
    };
    const list = byMessage.get(row.message_id) ?? [];
    list.push(attachment);
    byMessage.set(row.message_id, list);
  });

  return messages.map((m) => ({ ...m, attachments: byMessage.get(m.id) ?? [] }));
}

/** Capped so an old, busy group can't hand back thousands of freshly-signed URLs in one call. */
const CONVERSATION_ATTACHMENTS_LIMIT = 200;
/** How far back to look for the message ids attachments hang off — see the note below. */
const RECENT_MESSAGES_LIMIT = 2000;

/**
 * Every file shared in a conversation, newest first — what the info panel's
 * "See all" opens into. `attachAttachments` above only ever resolves
 * attachments for messages already paged into the thread; this instead looks
 * across the whole conversation, so it doesn't matter whether the sending
 * message has been scrolled to yet.
 *
 * Two queries, not an embedded `select('*, messages(...)')` — every table in
 * the generated `Database` type declares `Relationships: []` (see
 * `features/health/queries.ts`'s header comment for why), so this fetches the
 * conversation's own recent message ids first and then the attachments hung
 * off them, the same shape `attachAttachments` already uses in reverse.
 */
export async function listConversationAttachments(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<ChatAttachment[]> {
  const { data: recentMessages } = await supabase
    .from('messages')
    .select('id')
    .eq('conversation_id', conversationId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(RECENT_MESSAGES_LIMIT);
  const messageIds = (recentMessages ?? []).map((row) => row.id);
  if (messageIds.length === 0) return [];

  const { data: rows } = await supabase
    .from('message_attachments')
    .select('*')
    .in('message_id', messageIds)
    .order('created_at', { ascending: false })
    .limit(CONVERSATION_ATTACHMENTS_LIMIT);
  const attachmentRows = (rows ?? []) as MessageAttachmentRow[];
  if (attachmentRows.length === 0) return [];

  const signedByRow = await Promise.all(
    attachmentRows.map((row) => signAttachmentUrls(supabase, row.storage_path, row.file_name)),
  );

  return attachmentRows.map((row, index) => ({
    id: row.id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    ...signedByRow[index],
  }));
}

/** One reply target, resolved for the "quoted message" strip. Single-row — used for a just-sent message. */
export async function getReplyPreview(
  supabase: SupabaseClient,
  replyToId: string,
): Promise<ReplyPreview | null> {
  const { data } = await supabase
    .from('messages')
    .select('id, body, sender_id, deleted_at')
    .eq('id', replyToId)
    .maybeSingle();
  if (!data) return null;
  return { id: data.id, body: data.body, senderId: data.sender_id, deletedAt: data.deleted_at };
}

/** Batched version of `getReplyPreview` for a page of messages. */
async function attachReplyPreviews(
  supabase: SupabaseClient,
  messages: MessageRow[],
): Promise<Map<string, ReplyPreview>> {
  const replyToIds = [...new Set(messages.map((m) => m.reply_to_id).filter((id): id is string => Boolean(id)))];
  if (replyToIds.length === 0) return new Map();

  const { data } = await supabase
    .from('messages')
    .select('id, body, sender_id, deleted_at')
    .in('id', replyToIds);

  return new Map(
    (data ?? []).map((row) => [
      row.id,
      { id: row.id, body: row.body, senderId: row.sender_id, deletedAt: row.deleted_at } as ReplyPreview,
    ]),
  );
}

/** Batched reaction summaries for a page of messages (0126). */
async function attachReactions(
  supabase: SupabaseClient,
  messages: MessageRow[],
  viewerProfileId: string,
): Promise<Map<string, MessageReactionSummary[]>> {
  if (messages.length === 0) return new Map();

  const { data } = await supabase
    .from('message_reactions')
    .select('message_id, profile_id, emoji')
    .in(
      'message_id',
      messages.map((m) => m.id),
    );
  const rows = (data ?? []) as Pick<MessageReactionRow, 'message_id' | 'profile_id' | 'emoji'>[];

  const byMessage = new Map<string, Map<string, MessageReactionSummary>>();
  for (const row of rows) {
    const byEmoji = byMessage.get(row.message_id) ?? new Map<string, MessageReactionSummary>();
    const existing = byEmoji.get(row.emoji) ?? { emoji: row.emoji, count: 0, mine: false };
    existing.count += 1;
    if (row.profile_id === viewerProfileId) existing.mine = true;
    byEmoji.set(row.emoji, existing);
    byMessage.set(row.message_id, byEmoji);
  }

  return new Map([...byMessage.entries()].map(([messageId, byEmoji]) => [messageId, [...byEmoji.values()]]));
}

/**
 * Reaction summary for a single message, re-fetched whenever the Realtime
 * reactions channel reports a change (0126) — the `postgres_changes` payload
 * for `message_reactions` only ever carries one row, never an aggregate, so
 * the thread hydrates the true count/mine state the same way it already
 * hydrates a just-arrived message's attachments/reply preview.
 */
export async function getMessageReactions(
  supabase: SupabaseClient,
  messageId: string,
  viewerProfileId: string,
): Promise<MessageReactionSummary[]> {
  const { data } = await supabase.from('message_reactions').select('profile_id, emoji').eq('message_id', messageId);
  const rows = (data ?? []) as Pick<MessageReactionRow, 'profile_id' | 'emoji'>[];

  const byEmoji = new Map<string, MessageReactionSummary>();
  for (const row of rows) {
    const existing = byEmoji.get(row.emoji) ?? { emoji: row.emoji, count: 0, mine: false };
    existing.count += 1;
    if (row.profile_id === viewerProfileId) existing.mine = true;
    byEmoji.set(row.emoji, existing);
  }
  return [...byEmoji.values()];
}

/** Which of this page's messages the caller has starred — private per-user state (0122). */
async function getStarredMessageIds(
  supabase: SupabaseClient,
  profileId: string,
  messageIds: string[],
): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set();
  const { data } = await supabase
    .from('message_stars')
    .select('message_id')
    .eq('profile_id', profileId)
    .in('message_id', messageIds);
  return new Set((data ?? []).map((row) => row.message_id as string));
}

export async function getConversationMessages(
  supabase: SupabaseClient,
  conversationId: string,
  viewerProfileId: string,
  before?: string | null,
): Promise<ConversationMessagesPage> {
  let query = supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(PAGE_SIZE + 1);

  if (before) query = query.lt('created_at', before);

  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as MessageRow[];
  const hasMore = rows.length > PAGE_SIZE;
  const page = (hasMore ? rows.slice(0, PAGE_SIZE) : rows).reverse();

  const [withAttachments, replyPreviews, starredIds, reactionsByMessage] = await Promise.all([
    attachAttachments(supabase, page),
    attachReplyPreviews(supabase, page),
    getStarredMessageIds(supabase, viewerProfileId, page.map((m) => m.id)),
    attachReactions(supabase, page, viewerProfileId),
  ]);

  const messages = withAttachments.map((m) => ({
    ...m,
    replyPreview: m.reply_to_id ? (replyPreviews.get(m.reply_to_id) ?? null) : null,
    isStarredByMe: starredIds.has(m.id),
    reactions: reactionsByMessage.get(m.id) ?? [],
  }));

  return { messages, hasMore };
}

/**
 * Everything said in a conversation SINCE a moment the reader already has.
 *
 * The catch-up half of live sync. A Realtime socket that drops — a laptop lid,
 * a tunnel, a phone backgrounded for an hour — reconnects silently and resumes
 * from the present, so the messages that landed while it was gone simply never
 * arrive and the thread looks quiet until someone reloads. Every reconnect and
 * every return to the tab asks this instead.
 *
 * Bounded like any other page: a tab left closed over a weekend asks for the
 * newest `PAGE_SIZE` and is told there is more, rather than pulling a term's
 * traffic into memory in one go.
 */
export async function getMessagesSince(
  supabase: SupabaseClient,
  conversationId: string,
  since: string,
  viewerProfileId: string,
): Promise<ConversationMessagesPage> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .gt('created_at', since)
    .order('created_at', { ascending: true })
    .limit(PAGE_SIZE + 1);
  if (error) throw error;

  const rows = (data ?? []) as MessageRow[];
  const hasMore = rows.length > PAGE_SIZE;
  const page = hasMore ? rows.slice(0, PAGE_SIZE) : rows;

  const [withAttachments, replyPreviews, starredIds, reactionsByMessage] = await Promise.all([
    attachAttachments(supabase, page),
    attachReplyPreviews(supabase, page),
    getStarredMessageIds(supabase, viewerProfileId, page.map((m) => m.id)),
    attachReactions(supabase, page, viewerProfileId),
  ]);

  return {
    messages: withAttachments.map((m) => ({
      ...m,
      replyPreview: m.reply_to_id ? (replyPreviews.get(m.reply_to_id) ?? null) : null,
      isStarredByMe: starredIds.has(m.id),
      reactions: reactionsByMessage.get(m.id) ?? [],
    })),
    hasMore,
  };
}

/** Pinned messages for one conversation, newest-pinned first — unpaginated (a thread has few). */
export async function getPinnedMessages(
  supabase: SupabaseClient,
  conversationId: string,
  viewerProfileId: string,
): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .not('pinned_at', 'is', null)
    .order('pinned_at', { ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as MessageRow[];
  const [withAttachments, reactionsByMessage] = await Promise.all([
    attachAttachments(supabase, rows),
    attachReactions(supabase, rows, viewerProfileId),
  ]);
  return withAttachments.map((m) => ({
    ...m,
    replyPreview: null,
    isStarredByMe: false,
    reactions: reactionsByMessage.get(m.id) ?? [],
  }));
}

export interface StarredMessage extends ChatMessage {
  conversationId: string;
  conversationName: string;
}

export interface MentionedMessage extends ChatMessage {
  conversationId: string;
  conversationName: string;
}

/**
 * Resolves a set of message ids (from `message_stars` or `message_mentions`)
 * into full `ChatMessage`s with their conversation identity attached — shared
 * by `getStarredMessages` and `getMentionedMessages` (0126), which differ only
 * in which table supplies the ids and their ordering.
 */
async function hydrateMessagesById(
  supabase: SupabaseClient,
  profileId: string,
  messageIds: string[],
): Promise<Map<string, StarredMessage>> {
  if (messageIds.length === 0) return new Map();

  const { data: messageRows } = await supabase.from('messages').select('*').in('id', messageIds);
  const messages = (messageRows ?? []) as MessageRow[];

  const conversationIds = [...new Set(messages.map((m) => m.conversation_id))];
  const { data: conversations } = await supabase
    .from('conversations')
    .select('id, kind, name')
    .in('id', conversationIds);
  const conversationRows = (conversations ?? []) as Pick<ConversationRow, 'id' | 'kind' | 'name'>[];
  const conversationMap = new Map(conversationRows.map((c) => [c.id, c]));

  const dmConversationIds = conversationRows.filter((c) => c.kind === 'dm').map((c) => c.id);
  const { data: dmOthers } =
    dmConversationIds.length > 0
      ? await supabase
          .from('conversation_participants')
          .select('conversation_id, profile_id')
          .in('conversation_id', dmConversationIds)
          .neq('profile_id', profileId)
      : { data: [] as { conversation_id: string; profile_id: string }[] };
  const otherIdByConversation = new Map((dmOthers ?? []).map((p) => [p.conversation_id, p.profile_id] as const));
  const otherProfileIds = [...new Set(otherIdByConversation.values())];
  const [{ data: otherProfiles }, familyLabels] = await Promise.all([
    otherProfileIds.length > 0
      ? supabase.from('profiles').select('id, full_name').in('id', otherProfileIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    familyLabelsFor(supabase, otherProfileIds),
  ]);
  const otherNameMap = new Map(
    (otherProfiles ?? []).map((p) => [p.id, familyLabels.get(p.id) ?? p.full_name ?? 'Unknown']),
  );

  const [withAttachments, reactionsByMessage, starredIds] = await Promise.all([
    attachAttachments(supabase, messages),
    attachReactions(supabase, messages, profileId),
    getStarredMessageIds(supabase, profileId, messages.map((m) => m.id)),
  ]);
  const attachmentsByMessage = new Map(withAttachments.map((m) => [m.id, m.attachments]));

  const result = new Map<string, StarredMessage>();
  for (const message of messages) {
    const conversation = conversationMap.get(message.conversation_id);
    if (!conversation) continue;

    const conversationName =
      conversation.kind === 'group'
        ? (conversation.name ?? 'Group')
        : (otherNameMap.get(otherIdByConversation.get(conversation.id) ?? '') ?? 'Unknown');

    result.set(message.id, {
      ...message,
      attachments: attachmentsByMessage.get(message.id) ?? [],
      replyPreview: null,
      isStarredByMe: starredIds.has(message.id),
      reactions: reactionsByMessage.get(message.id) ?? [],
      conversationId: conversation.id,
      conversationName,
    });
  }
  return result;
}

/** Every message the caller has starred, across all their conversations, newest-starred first. */
export async function getStarredMessages(
  supabase: SupabaseClient,
  profileId: string,
): Promise<StarredMessage[]> {
  const { data: stars } = await supabase
    .from('message_stars')
    .select('message_id, created_at')
    .eq('profile_id', profileId)
    .order('created_at', { ascending: false });
  const starRows = (stars ?? []) as Pick<MessageStarRow, 'message_id' | 'created_at'>[];
  if (starRows.length === 0) return [];

  const byId = await hydrateMessagesById(supabase, profileId, starRows.map((s) => s.message_id));
  return starRows.map((s) => byId.get(s.message_id)).filter((m): m is StarredMessage => m !== undefined);
}

/** Every message that mentions the caller, across all their conversations, newest-mentioned first. */
export async function getMentionedMessages(
  supabase: SupabaseClient,
  profileId: string,
): Promise<MentionedMessage[]> {
  const { data: mentions } = await supabase
    .from('message_mentions')
    .select('message_id, created_at')
    .eq('profile_id', profileId)
    .order('created_at', { ascending: false });
  const mentionRows = (mentions ?? []) as Pick<MessageMentionRow, 'message_id' | 'created_at'>[];
  if (mentionRows.length === 0) return [];

  const byId = await hydrateMessagesById(supabase, profileId, mentionRows.map((m) => m.message_id));
  return mentionRows.map((m) => byId.get(m.message_id)).filter((m): m is MentionedMessage => m !== undefined);
}

/**
 * People a caller may start a conversation with. Narrowing is entirely
 * server-side now — the `chat_search_contacts` RPC (0125) filters every
 * candidate through the school's chat permission matrix, so a caller never
 * sees a match that would be refused on send. Replaces the old hand-rolled
 * `onlyStaff` boolean, which only ever approximated the real rule.
 */
export async function searchChatContacts(
  supabase: SupabaseClient,
  query: string,
): Promise<ChatPerson[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const { data } = await supabase.rpc('chat_search_contacts', { p_query: trimmed });
  return (data ?? []).map((p) => toChatPerson(p.id, p));
}

/**
 * The buckets the staff recipient picker offers.
 *
 * `student` is still a key `chat_directory` (0300) can return, but the web
 * picker no longer asks for it: schools hand out parent logins, so a child is
 * reached through the parent rows of `chat_family_directory` (0631), which
 * carry the child's name, class and roll number.
 */
export type ChatContactGroup = 'staff' | 'student' | 'parent';

/** The parent portal's own buckets — `chat_parent_directory` (0404) derives these. */
export type ParentContactGroup = 'class_teacher' | 'subject_teacher' | 'principal' | 'office';

/** How a parent is related to the child on the row. */
export type FamilyRelation = 'father' | 'mother' | 'guardian';

/** The Parents filters of the staff picker. Absent means "any". */
export interface ChatContactFilters {
  classId?: string;
  sectionId?: string;
  relation?: FamilyRelation;
}

/** The child a parent row is about — 0631's `chat_family_directory`. */
export interface ChatContactFamily {
  relation: FamilyRelation;
  studentId: string;
  studentName: string;
  classLabel: string;
  rollNo: number | null;
  admissionNo: string | null;
}

/** The picker's search, as every surface that opens it passes it down. */
export type SearchContactsFn = (
  query: string,
  group?: ChatContactGroup | 'all',
  filters?: ChatContactFilters,
) => Promise<ActionResult<ChatContact[]>>;

export interface ChatContact extends ChatPerson {
  groupKey: ChatContactGroup | ParentContactGroup;
  /**
   * Unique per ROW, where `id` is unique per person. A father of two children
   * is one person and two rows — one per child — so the list needs a key that
   * is not the profile id. Absent for every row that is one per person.
   */
  rowKey?: string;
  /** Present on a staff picker's parent row: which child, which class, which parent. */
  family?: ChatContactFamily;
  /**
   * The heading this row belongs under, named by the server. The staff picker
   * has three fixed buckets and holds its own copy; the parent picker's four
   * come back with the rows, so the client never has to re-derive which label
   * a person earned.
   */
  groupLabel?: string | null;
  /**
   * What this person is TO THIS READER — "Class teacher · LKG A", "English,
   * Art & Craft · LKG A", "Receptionist". Shown in place of the bare role,
   * which for every teacher in the school is the same word.
   */
  detail?: string | null;
}

/**
 * The recipient picker's directory: everyone in the caller's school they are
 * allowed to message.
 *
 * Unlike `searchChatContacts` an empty `query` is legal and means "list them",
 * which is what lets the picker open on people rather than on an instruction to
 * start typing. `group` narrows server-side so the row cap is spent on the
 * bucket being browsed.
 */
export async function listChatContacts(
  supabase: SupabaseClient,
  query: string,
  group?: ChatContactGroup | 'all',
): Promise<ChatContact[]> {
  const { data } = await supabase.rpc('chat_directory', {
    p_query: query.trim(),
    p_group: group && group !== 'all' ? group : null,
  });
  return (data ?? []).map((p) => ({
    ...toChatPerson(p.id, p),
    groupKey: (p.group_key as ChatContactGroup | null) ?? 'staff',
  }));
}

/**
 * The staff picker's Parents bucket — one row per parent per child (0631).
 *
 * The parent is who the message goes to; the child is how the school knows
 * them. So each row carries the parent's name and father/mother alongside the
 * child's name, class and roll number, and a parent of two children is two
 * rows sharing one `id`.
 */
export async function listFamilyChatContacts(
  supabase: SupabaseClient,
  query: string,
  filters: ChatContactFilters = {},
): Promise<ChatContact[]> {
  const { data, error } = await supabase.rpc('chat_family_directory', {
    p_query: query.trim(),
    p_class_id: filters.classId ?? null,
    p_section_id: filters.sectionId ?? null,
    p_relation: filters.relation ?? null,
    p_limit: FAMILY_DIRECTORY_LIMIT,
  });
  if (error) throw error;
  return (data ?? []).map((row) => {
    const relation: FamilyRelation =
      row.relation === 'father' || row.relation === 'mother' ? row.relation : 'guardian';
    return {
      ...toChatPerson(row.id, row),
      groupKey: 'parent' as const,
      rowKey: `${row.id}:${row.student_id}`,
      family: {
        relation,
        studentId: row.student_id,
        studentName: row.student_name,
        classLabel: `${row.class_name} - ${row.section_name}`,
        rollNo: row.roll_no,
        admissionNo: row.admission_no,
      },
    };
  });
}

/** One class of the year, with its sections — the picker's Class / Section filters. */
export interface ChatClassFilterOption {
  id: string;
  name: string;
  sections: { id: string; name: string }[];
}

/**
 * The classes and sections of the year the school is standing in, for the
 * picker's filters. Read under the caller's own RLS: a teacher scoped to their
 * sections is offered their sections, which are the families they can reach.
 */
export async function listChatClassFilters(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<ChatClassFilterOption[]> {
  const { data: session } = await supabase
    .from('academic_sessions')
    .select('id')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .maybeSingle();

  let classQuery = supabase
    .from('classes')
    .select('id, name, sort_order')
    .eq('school_id', schoolId)
    .order('sort_order')
    .order('name');
  if (session) classQuery = classQuery.eq('academic_session_id', session.id);
  const { data: classes } = await classQuery;
  if (!classes || classes.length === 0) return [];

  const { data: sections } = await supabase
    .from('sections')
    .select('id, name, class_id, sort_order')
    .in('class_id', classes.map((c) => c.id))
    .order('sort_order')
    .order('name');

  return classes.map((c) => ({
    id: c.id,
    name: c.name,
    sections: (sections ?? []).filter((s) => s.class_id === c.id).map((s) => ({ id: s.id, name: s.name })),
  }));
}

/** A section in the Class groups dialog, and its group if it has one. */
export interface ClassGroupOverviewRow {
  sectionId: string;
  classId: string;
  className: string;
  sectionName: string;
  conversationId: string | null;
  memberCount: number;
  /** Parents of active students holding a login — who the group holds (or would). */
  parentCount: number;
  /** Class, assistant and subject teachers holding a login. */
  teacherCount: number;
  classTeacherName: string | null;
}

export async function listClassGroupOverview(supabase: SupabaseClient): Promise<ClassGroupOverviewRow[]> {
  const { data, error } = await supabase.rpc('chat_class_group_overview');
  if (error) throw error;
  return (data ?? []).map((row) => ({
    sectionId: row.section_id,
    classId: row.class_id,
    className: row.class_name,
    sectionName: row.section_name,
    conversationId: row.conversation_id,
    memberCount: row.member_count,
    parentCount: row.parent_count,
    teacherCount: row.teacher_count,
    classTeacherName: row.class_teacher_name,
  }));
}

/** A bus route in the Transport groups dialog (0632), and its group if it has one. */
export interface TransportGroupOverviewRow {
  routeId: string;
  routeName: string;
  routeCode: string | null;
  /** The route row's bus, by registration number. */
  vehicleLabel: string | null;
  driverName: string | null;
  conversationId: string | null;
  memberCount: number;
  /** Active students riding the route today or from a future date. */
  studentCount: number;
  /** Their parents holding a login — who the group holds (or would). */
  parentCount: number;
  /** Driver and attendant holding a login, on the route row and its trips. */
  crewCount: number;
  staffRiderCount: number;
}

export async function listTransportGroupOverview(supabase: SupabaseClient): Promise<TransportGroupOverviewRow[]> {
  const { data, error } = await supabase.rpc('chat_transport_group_overview');
  if (error) throw error;
  return (data ?? []).map((row) => ({
    routeId: row.route_id,
    routeName: row.route_name,
    routeCode: row.route_code,
    vehicleLabel: row.vehicle_label,
    driverName: row.driver_name,
    conversationId: row.conversation_id,
    memberCount: row.member_count,
    studentCount: row.student_count,
    parentCount: row.parent_count,
    crewCount: row.crew_count,
    staffRiderCount: row.staff_rider_count,
  }));
}

/**
 * The PARENT recipient directory — the four people a family escalates through,
 * each labelled with what they are to that family's own children.
 *
 * A separate function rather than a flag on `listChatContacts` because it is a
 * separate question: `chat_directory` answers "who in this school may I
 * message", which for a parent is a roll of strangers. `chat_parent_directory`
 * answers "who teaches my child, who runs the school, who picks up the phone".
 * See 0404 for why the buckets are those four and why one person appears once.
 */
export async function listParentChatContacts(
  supabase: SupabaseClient,
  query: string,
): Promise<ChatContact[]> {
  const { data } = await supabase.rpc('chat_parent_directory', { p_query: query.trim() });
  return (data ?? []).map((p) => ({
    ...toChatPerson(p.id, p),
    groupKey: (p.group_key as ParentContactGroup | null) ?? 'office',
    groupLabel: p.group_label ?? null,
    detail: p.detail ?? null,
  }));
}

/**
 * Who each of a family's contacts IS to them, keyed by profile id.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * 0404 computes the only honest answer to "who am I talking to" — "Class
 * teacher · LKG A", "English · LKG A", "Principal", "Receptionist" — and until
 * now the portal threw it away the moment the recipient picker closed. So a
 * parent's conversation list was three bare names, and the thread header said
 * the one word that is true of everybody in the building: "Staff". A family
 * with a question for the class teacher could not tell which of three threads
 * that was.
 *
 * ── Why this and not a join in `listConversations` ─────────────────────────
 * `listConversations` is called identically by the staff desk, the student
 * portal and this one, and it is the heaviest read on all three — plus it runs
 * again on every Realtime refetch. `chat_parent_directory` is scoped by
 * `my_children()`, so for a teacher or a student it returns nothing at all.
 * Folding it in would buy an extra RPC on three pages to receive an empty
 * answer on two of them.
 *
 * ── What it deliberately does not carry ────────────────────────────────────
 * Nothing derived from `profiles.role`. A librarian is not "School office" and
 * a mapping from the role column would invent exactly that. A contact the
 * directory does not return simply has no entry here, and the caller falls
 * back to a sentence that claims nothing.
 *
 * Read once per page load: a teacher reassigned while the tab is open keeps
 * the old label until the next navigation, which is the right trade for not
 * re-asking on every realtime event.
 */
export async function listParentContactLabels(
  supabase: SupabaseClient,
): Promise<Record<string, string>> {
  /* The empty query is the RPC's "list them all" — see `listParentChatContacts`.
     No id argument: it is `security definer` and reads `auth.uid()` and the
     caller's school itself. */
  const contacts = await listParentChatContacts(supabase, '');
  const labels: Record<string, string> = {};
  for (const contact of contacts) {
    /* A null `detail` says no more than the name already does, and an empty
       string would render as a blank line under it. */
    if (contact.detail) labels[contact.id] = contact.detail;
  }
  return labels;
}

/** Every profile the caller has blocked (0157) — `chat_blocks` RLS already scopes this to their own rows. */
export async function getBlockedProfileIds(supabase: SupabaseClient, profileId: string): Promise<string[]> {
  const { data } = await supabase.from('chat_blocks').select('blocked_profile_id').eq('profile_id', profileId);
  return (data ?? []).map((row) => row.blocked_profile_id);
}

/**
 * A conversation a monitor may read but is not a participant of — no
 * `conversation_state` row exists for them, so unread/muted/archived don't
 * apply and are deliberately absent here rather than faked as `false`
 * (see `ConversationSummary`, which is a participant's own list).
 */
/**
 * Fill in the names a participant roster does not cover.
 *
 * A monitor's message (0383) is written by somebody who is deliberately not a
 * member of the conversation, so a map built from `conversation_participants`
 * has no entry for them and the thread labels the intervention "Unknown" —
 * the one message on the page whose author matters most.
 */
export async function resolveSenderNames(
  supabase: SupabaseClient,
  senderIds: string[],
  known: Map<string, string>,
): Promise<Map<string, string>> {
  const missing = [...new Set(senderIds.filter((id) => !known.has(id)))];
  if (missing.length === 0) return known;

  const { data } = await supabase.from('profiles').select('id, full_name').in('id', missing);
  const resolved = new Map(known);
  for (const id of missing) {
    const row = (data ?? []).find((profile) => profile.id === id);
    // Still nothing? Then the account is outside this school's own profile
    // reads, and naming it is not this screen's job — say what they were
    // doing here instead.
    resolved.set(id, row?.full_name ?? 'A monitor');
  }
  return resolved;
}

// -----------------------------------------------------------------------------
// 0385 — search, receipts, templates, scheduled sends.
// -----------------------------------------------------------------------------

export interface MessageSearchHit {
  messageId: string;
  conversationId: string;
  /** The group's name, or the other side of a DM — a DM's row has no name of its own. */
  conversationName: string;
  kind: 'dm' | 'group';
  senderId: string;
  senderName: string;
  body: string;
  createdAt: string;
}

export interface MessageSearchPage {
  hits: MessageSearchHit[];
  /** Matches before the limit, so the box can say what it is not showing. */
  total: number;
}

/** How many hits the search box asks for. Deliberately small — it is a jump-to, not a report. */
export const MESSAGE_SEARCH_LIMIT = 40;

/**
 * Every message the caller can see containing this text (0385).
 *
 * Two characters minimum, enforced in the RPC as well as here: one character
 * against a school's whole history matches everything and answers nothing.
 */
export async function searchMessages(
  supabase: SupabaseClient,
  query: string,
  limit = MESSAGE_SEARCH_LIMIT,
): Promise<MessageSearchPage> {
  const term = query.trim();
  if (term.length < 2) return { hits: [], total: 0 };

  const { data, error } = await supabase.rpc('chat_search_messages', { p_query: term, p_limit: limit });
  if (error) throw error;

  const rows = data ?? [];
  return {
    total: rows[0]?.total_matches ?? rows.length,
    hits: rows.map((row) => ({
      messageId: row.message_id,
      conversationId: row.conversation_id,
      conversationName: row.conversation_name ?? (row.conversation_kind === 'dm' ? 'Direct chat' : 'Group'),
      kind: row.conversation_kind,
      senderId: row.sender_id,
      senderName: row.sender_name ?? 'Unknown',
      body: row.body ?? '',
      createdAt: row.created_at,
    })),
  };
}

/**
 * A window of the conversation with one message in the middle of it.
 *
 * What a search result needs to open into. Loading the newest page and hoping
 * the hit is on it works for this morning and fails for anything older, which
 * is exactly the case somebody searches for.
 */
export async function getMessagesAround(
  supabase: SupabaseClient,
  conversationId: string,
  messageId: string,
  viewerProfileId: string,
): Promise<ConversationMessagesPage & { anchorFound: boolean }> {
  const { data: anchor } = await supabase
    .from('messages')
    .select('created_at')
    .eq('id', messageId)
    .maybeSingle();

  if (!anchor) {
    const page = await getConversationMessages(supabase, conversationId, viewerProfileId);
    return { ...page, anchorFound: false };
  }

  const half = Math.floor(PAGE_SIZE / 2);
  const [{ data: before }, { data: after }] = await Promise.all([
    supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .lte('created_at', anchor.created_at)
      .order('created_at', { ascending: false })
      .limit(half + 1),
    supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .gt('created_at', anchor.created_at)
      .order('created_at', { ascending: true })
      .limit(half),
  ]);

  const olderRows = ((before ?? []) as MessageRow[]).reverse();
  const hasMore = olderRows.length > half;
  const page = [...(hasMore ? olderRows.slice(1) : olderRows), ...((after ?? []) as MessageRow[])];

  const [withAttachments, replyPreviews, starredIds, reactionsByMessage] = await Promise.all([
    attachAttachments(supabase, page),
    attachReplyPreviews(supabase, page),
    getStarredMessageIds(supabase, viewerProfileId, page.map((m) => m.id)),
    attachReactions(supabase, page, viewerProfileId),
  ]);

  return {
    messages: withAttachments.map((m) => ({
      ...m,
      replyPreview: m.reply_to_id ? (replyPreviews.get(m.reply_to_id) ?? null) : null,
      isStarredByMe: starredIds.has(m.id),
      reactions: reactionsByMessage.get(m.id) ?? [],
    })),
    hasMore,
    anchorFound: true,
  };
}

export interface MessageReceipt {
  profileId: string;
  fullName: string;
  role: string;
  isSender: boolean;
  /** Null means they have not opened the conversation since this was sent — all `conversation_state` can honestly say. */
  readAt: string | null;
}

/** Who, of the people in this conversation, has read one message (0385). */
export async function getMessageReceipts(
  supabase: SupabaseClient,
  messageId: string,
): Promise<MessageReceipt[]> {
  const { data, error } = await supabase.rpc('chat_message_receipts', { p_message_id: messageId });
  if (error) throw error;
  const familyLabels = await familyLabelsFor(supabase, (data ?? []).map((row) => row.profile_id));
  return (data ?? []).map((row) => ({
    profileId: row.profile_id,
    fullName: familyLabels.get(row.profile_id) ?? row.full_name,
    role: row.role,
    isSender: row.is_sender,
    readAt: row.read_at,
  }));
}

export interface ChatTemplate {
  id: string;
  title: string;
  body: string;
  shortcut: string | null;
  /** Shared with the school, rather than this person's own. */
  isShared: boolean;
  usageCount: number;
}

/** The caller's own saved replies plus the school's shared ones, most-used first. */
export async function listChatTemplates(supabase: SupabaseClient): Promise<ChatTemplate[]> {
  const { data } = await supabase
    .from('chat_templates')
    .select('*')
    .order('usage_count', { ascending: false })
    .order('title', { ascending: true });

  return ((data ?? []) as ChatTemplateRow[]).map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    shortcut: row.shortcut,
    isShared: row.owner_profile_id === null,
    usageCount: row.usage_count,
  }));
}

export interface ScheduledMessage {
  id: string;
  conversationId: string;
  conversationName: string;
  body: string;
  sendAt: string;
  status: ChatScheduledStatus;
  failureReason: string | null;
}

/**
 * The caller's own scheduled messages, soonest first.
 *
 * Sent ones are kept out: once a scheduled message has become a message, the
 * conversation is where it lives, and a list that mixes "will send at 8am" with
 * "sent last Tuesday" stops being a thing you can act on.
 */
export async function listScheduledMessages(
  supabase: SupabaseClient,
  profileId: string,
): Promise<ScheduledMessage[]> {
  const { data } = await supabase
    .from('chat_scheduled_messages')
    .select('*')
    .eq('sender_id', profileId)
    .in('status', ['pending', 'failed'])
    .order('send_at', { ascending: true });

  const rows = (data ?? []) as ChatScheduledMessageRow[];
  if (rows.length === 0) return [];

  const conversationIds = [...new Set(rows.map((r) => r.conversation_id))];
  const [{ data: conversations }, { data: participants }] = await Promise.all([
    supabase.from('conversations').select('id, name, kind').in('id', conversationIds),
    supabase
      .from('conversation_participants')
      .select('conversation_id, profile_id')
      .in('conversation_id', conversationIds)
      .neq('profile_id', profileId),
  ]);

  const otherIds = [...new Set((participants ?? []).map((p) => p.profile_id as string))];
  const [{ data: profiles }, familyLabels] = await Promise.all([
    otherIds.length > 0
      ? supabase.from('profiles').select('id, full_name').in('id', otherIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    familyLabelsFor(supabase, otherIds),
  ]);
  const nameByProfile = new Map((profiles ?? []).map((p) => [p.id, familyLabels.get(p.id) ?? p.full_name]));

  const otherNameByConversation = new Map<string, string>();
  for (const row of participants ?? []) {
    if (!otherNameByConversation.has(row.conversation_id)) {
      otherNameByConversation.set(row.conversation_id, nameByProfile.get(row.profile_id) ?? 'Unknown');
    }
  }
  const conversationById = new Map((conversations ?? []).map((c) => [c.id, c]));

  return rows.map((row) => {
    const conversation = conversationById.get(row.conversation_id);
    return {
      id: row.id,
      conversationId: row.conversation_id,
      conversationName:
        conversation?.kind === 'group'
          ? (conversation.name ?? 'Group')
          : (otherNameByConversation.get(row.conversation_id) ?? 'Direct chat'),
      body: row.body,
      sendAt: row.send_at,
      status: row.status,
      failureReason: row.failure_reason,
    };
  });
}

/** Why a conversation is on a monitor's list — which assignment reached it. */
export type MonitorReach = 'administrator' | 'school' | 'section' | 'department';

/**
 * One conversation a monitor may watch.
 *
 * Deliberately wider than 0156's version, which could only ever describe a
 * class or department Smart Group. Since 0383 the same list carries one-to-one
 * chats, hand-made groups and broadcast lists, so the shape has to be able to
 * say which it is and who is in it — `name` alone answers that for a group and
 * not at all for a DM, where the conversation row has no name.
 */
export interface MonitoredConversationSummary {
  conversationId: string;
  /** A group's name, or both sides of a direct chat joined — always something to show. */
  name: string;
  kind: 'direct' | 'class' | 'department' | 'custom' | 'broadcast';
  /** Both sides of a DM; a group's members are counted rather than listed. */
  people: ChatPerson[];
  memberCount: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  reach: MonitorReach;
  /** Whether this monitor may also write here — a separate grant from watching (0383). */
  canIntervene: boolean;
}

export interface MonitoredConversationsPage {
  rows: MonitoredConversationSummary[];
  /** Matches before the limit. Equal to `rows.length` unless the listing was truncated. */
  total: number;
}

/** How many conversations the console asks for at once. */
export const MONITOR_PAGE_SIZE = 200;

function monitoredKindOf(kind: string, groupKind: string | null): MonitoredConversationSummary['kind'] {
  if (kind === 'dm') return 'direct';
  if (groupKind === 'class' || groupKind === 'department') return groupKind;
  return groupKind === 'broadcast' ? 'broadcast' : 'custom';
}

/**
 * Everything the caller may watch, newest first (0384).
 *
 * The reach itself is resolved in one RPC rather than here: answering it from
 * TypeScript would mean asking "may I read this one" per conversation, which is
 * the round trip per row this exists to avoid. What is left for this layer is
 * the naming — a DM's row has no `name`, so both sides are looked up, and the
 * monitor's own RLS (0383) is what makes those participant rows readable.
 */
export async function listMonitoredConversationSummaries(
  supabase: SupabaseClient,
  options: { search?: string; limit?: number } = {},
): Promise<MonitoredConversationsPage> {
  const { data, error } = await supabase.rpc('chat_monitored_conversations', {
    p_search: options.search?.trim() || null,
    p_limit: options.limit ?? MONITOR_PAGE_SIZE,
  });
  if (error) throw error;

  const rows = data ?? [];
  if (rows.length === 0) return { rows: [], total: 0 };

  const directIds = rows.filter((row) => row.kind === 'dm').map((row) => row.conversation_id);

  const { data: directParticipants } =
    directIds.length > 0
      ? await supabase
          .from('conversation_participants')
          .select('conversation_id, profile_id')
          .in('conversation_id', directIds)
      : { data: [] as { conversation_id: string; profile_id: string }[] };

  const participantIds = [...new Set((directParticipants ?? []).map((p) => p.profile_id))];
  const [{ data: profiles }, familyLabels] = await Promise.all([
    participantIds.length > 0
      ? supabase.from('profiles').select(PROFILE_COLUMNS).in('id', participantIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null; role: string; avatar_url: string | null; last_seen_at: string | null }[] }),
    familyLabelsFor(supabase, participantIds),
  ]);
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));

  const peopleByConversation = new Map<string, ChatPerson[]>();
  for (const row of directParticipants ?? []) {
    const people = peopleByConversation.get(row.conversation_id) ?? [];
    people.push(withFamilyLabel(toChatPerson(row.profile_id, profileById.get(row.profile_id)), familyLabels));
    peopleByConversation.set(row.conversation_id, people);
  }

  return {
    total: rows[0]?.total_matches ?? rows.length,
    rows: rows.map((row) => {
      const people = peopleByConversation.get(row.conversation_id) ?? [];
      const kind = monitoredKindOf(row.kind, row.group_kind);
      return {
        conversationId: row.conversation_id,
        name:
          kind === 'direct'
            ? people.map((p) => p.fullName).join(' ↔ ') || 'Direct chat'
            : (row.name ?? 'Group'),
        kind,
        people,
        memberCount: row.member_count,
        lastMessageAt: row.last_message_at,
        lastMessagePreview: row.last_message_preview,
        reach: row.reach,
        canIntervene: row.can_intervene,
      };
    }),
  };
}

/**
 * One monitored conversation's identity, or null when the caller cannot reach
 * it. Used by the thread page to turn a pasted id into a 404 rather than a page
 * that renders empty and reads as broken.
 */
export async function getMonitoredConversation(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<MonitoredConversationSummary | null> {
  const { data: allowed, error } = await supabase.rpc('is_conversation_monitor', {
    p_conversation_id: conversationId,
  });
  if (error || !allowed) return null;

  const { data: conversation } = await supabase
    .from('conversations')
    .select('*')
    .eq('id', conversationId)
    .maybeSingle();
  if (!conversation) return null;
  const row = conversation as ConversationRow;

  const [{ data: participants }, { data: canIntervene }, { data: grants }] = await Promise.all([
    supabase.from('conversation_participants').select('profile_id').eq('conversation_id', conversationId),
    supabase.rpc('chat_monitor_can_intervene', { p_conversation_id: conversationId }),
    supabase.rpc('chat_monitor_grants', { p_conversation_id: conversationId }),
  ]);

  const profileIds = (participants ?? []).map((p) => p.profile_id as string);
  const [{ data: profiles }, familyLabels] = await Promise.all([
    profileIds.length > 0
      ? supabase.from('profiles').select(PROFILE_COLUMNS).in('id', profileIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null; role: string; avatar_url: string | null; last_seen_at: string | null }[] }),
    familyLabelsFor(supabase, profileIds),
  ]);
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));
  const people = profileIds.map((id) => withFamilyLabel(toChatPerson(id, profileById.get(id)), familyLabels));

  const kind = monitoredKindOf(row.kind, row.group_kind);

  // No assignment reached this conversation, yet `is_conversation_monitor`
  // said yes — that is the administrator's own branch (0383), which is not
  // stored as a row anywhere and so cannot be read back as one.
  const scopes = (grants ?? []).map((g) => g.scope_kind);
  const reach: MonitorReach = scopes.includes('school')
    ? 'school'
    : scopes.includes('section')
      ? 'section'
      : scopes.includes('department')
        ? 'department'
        : 'administrator';

  return {
    conversationId: row.id,
    name: kind === 'direct' ? people.map((p) => p.fullName).join(' ↔ ') || 'Direct chat' : (row.name ?? 'Group'),
    kind,
    // A group's roster is its own panel's job; carrying every member here would
    // make the thread page's payload grow with the class.
    people: kind === 'direct' ? people : [],
    memberCount: profileIds.length,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    reach,
    canIntervene: Boolean(canIntervene),
  };
}
