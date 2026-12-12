'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { after } from 'next/server';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getSession, requirePage, requireTenant } from '@/lib/auth/session';
import { getParentPortalSession, requireFamilyPortal } from '@/lib/auth/parent-session';
import { getStudentPortalSession } from '@/lib/auth/student-session';
import { createClient } from '@/lib/supabase/server';
import { logChatActivity } from '@/features/chat/activity-log';
import { familyLabelsFor, withFamilyLabel } from '@/features/chat/family-labels';
import { getReportContext, type ModerationContextLine } from '@/features/chat/moderation-queries';
import { getChatSettings } from '@/features/chat/settings';
import {
  blockProfileSchema,
  chatSettingsSchema,
  contactFiltersSchema,
  createBroadcastSchema,
  createClassGroupsSchema,
  createGroupSchema,
  createTransportGroupsSchema,
  editMessageSchema,
  forwardMessageSchema,
  keywordFilterSchema,
  reactionSchema,
  reportMessageSchema,
  resolveReportSchema,
  monitorInterveneSchema,
  saveMonitorSchema,
  saveTemplateSchema,
  scheduleMessageSchema,
  sendMessageSchema,
  startConversationSchema,
  takeDownMessageSchema,
  updateGroupSchema,
  updateKeywordFilterSchema,
  updateMonitorSchema,
} from '@/features/chat/schema';
import {
  CHAT_ATTACHMENTS_BUCKET,
  getConversationMessages,
  getGroupMembers as getGroupMembersQuery,
  getMentionedMessages as getMentionedMessagesQuery,
  getMessageReactions as getMessageReactionsQuery,
  getPinnedMessages as getPinnedMessagesQuery,
  getReplyPreview,
  getMessageReceipts as getMessageReceiptsQuery,
  getMessagesAround,
  getMessagesSince,
  getMonitoredConversation,
  listChatTemplates as listChatTemplatesQuery,
  listScheduledMessages as listScheduledMessagesQuery,
  searchMessages,
  getStarredMessages as getStarredMessagesQuery,
  listConversationAttachments as listConversationAttachmentsQuery,
  listConversations,
  listMonitoredConversationSummaries,
  listChatContacts,
  listClassGroupOverview,
  listFamilyChatContacts,
  listTransportGroupOverview,
  listParentChatContacts,
  signAttachmentUrls,
  type ChatAttachment,
  type ChatContact,
  type ChatContactFilters,
  type ChatContactGroup,
  type ClassGroupOverviewRow,
  type TransportGroupOverviewRow,
  type ChatMessage,
  type ChatPerson,
  type ConversationMessagesPage,
  type ConversationSummary,
  type GroupMember,
  type MentionedMessage,
  type MessageReactionSummary,
  type ChatTemplate,
  type MessageReceipt,
  type MessageSearchPage,
  type MonitoredConversationSummary,
  type MonitoredConversationsPage,
  type ScheduledMessage,
  type ReplyPreview,
  type StarredMessage,
} from '@/features/chat/queries';
import { extractMentionIds } from '@/features/chat/mentions';
import { fetchLinkPreview } from '@/features/chat/link-preview';
import { pushChatMessage } from '@/features/chat/push';
import type { LinkPreviewRow, MessageAttachmentRow, MessageRow } from '@/types/database';

const STAFF_PATH = '/chat';
const PORTAL_PATH = '/my/chat';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;
type LinkPreview = ChatMessage['link_preview'];

const URL_PATTERN = /https?:\/\/[^\s<]+/;
const LINK_PREVIEW_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Identity for the actions shared across the staff dashboard, the parent
 * portal and the student portal chat pages (star/react/pin/load-messages/
 * etc. — see the three `actions={{...}}` wirings in `chat/page.tsx`,
 * `parent/chat/page.tsx`, `my/chat/page.tsx`).
 *
 * `requireTenant()` is staff-only — it redirects to `/setup` when it can't
 * resolve a dashboard session, and middleware then bounces that on to
 * `/parent` or `/my` for a family login, landing a parent or student back on
 * their portal Overview with no explanation the moment any of these shared
 * actions ran. This tries all three non-throwing resolvers in turn instead,
 * so a genuine staff, parent, or student caller all succeed, and only an
 * actually-unauthenticated caller reaches the final redirect.
 */
async function requireChatCaller(): Promise<{ userId: string; schoolId: string }> {
  const session = await getSession();
  if (session?.school) return { userId: session.userId, schoolId: session.schoolId };

  const parent = await getParentPortalSession();
  if (parent) return { userId: parent.userId, schoolId: parent.schoolId };

  const student = await getStudentPortalSession();
  if (student) return { userId: student.userId, schoolId: student.schoolId };

  redirect('/login');
}

/**
 * Extracts `@[Name](id)` tokens from a just-sent message's body and records
 * one `message_mentions` row per id that is actually a participant of this
 * conversation — a stale or hand-crafted token naming someone outside the
 * room is silently dropped rather than trusted. Best-effort, same "never
 * fails the send" treatment as the push-notification call below.
 */
async function recordMentions(
  supabase: SupabaseClient,
  messageId: string,
  conversationId: string,
  body: string | undefined,
): Promise<void> {
  const mentionedIds = extractMentionIds(body);
  if (mentionedIds.length === 0) return;

  try {
    const { data: participants } = await supabase
      .from('conversation_participants')
      .select('profile_id')
      .eq('conversation_id', conversationId)
      .in('profile_id', mentionedIds);
    const validIds = (participants ?? []).map((p) => p.profile_id as string);
    if (validIds.length === 0) return;

    await supabase
      .from('message_mentions')
      .insert(validIds.map((profileId) => ({ message_id: messageId, profile_id: profileId })));
  } catch {
    /* a missed mention row only means it won't show up in the Mentions list — the message itself is already sent */
  }
}

/**
 * Best-effort `og:` preview for the first URL in a just-sent message's body,
 * cached by URL in `link_previews` so the same link isn't re-fetched on every
 * message that shares it (or re-attempted on every message that shares a
 * link which failed to resolve). Never fails the send — see `link-preview.ts`.
 */
async function attachLinkPreview(
  supabase: SupabaseClient,
  messageId: string,
  body: string | undefined,
): Promise<LinkPreview> {
  const url = body?.match(URL_PATTERN)?.[0];
  if (!url) return null;

  try {
    const { data: cached } = await supabase.from('link_previews').select('*').eq('url', url).maybeSingle();
    const cachedRow = cached as LinkPreviewRow | null;
    const isFresh = Boolean(
      cachedRow && Date.now() - new Date(cachedRow.fetched_at).getTime() < LINK_PREVIEW_CACHE_TTL_MS,
    );

    let data: { title: string | null; description: string | null; imageUrl: string | null; siteName: string | null } | null;

    if (isFresh && cachedRow) {
      data = cachedRow.fetch_failed
        ? null
        : { title: cachedRow.title, description: cachedRow.description, imageUrl: cachedRow.image_url, siteName: cachedRow.site_name };
    } else {
      data = await fetchLinkPreview(url);
      await supabase.from('link_previews').upsert(
        {
          url,
          title: data?.title ?? null,
          description: data?.description ?? null,
          image_url: data?.imageUrl ?? null,
          site_name: data?.siteName ?? null,
          fetched_at: new Date().toISOString(),
          fetch_failed: data === null,
        },
        { onConflict: 'url' },
      );
    }

    if (!data) return null;

    const linkPreview = { url, ...data };
    // `messages` has no UPDATE policy (see 0111) — attaching the preview goes
    // through `set_message_link_preview` (0126), the same "security-definer
    // RPC re-checks the caller is the sender" shape as `edit_message`.
    await supabase.rpc('set_message_link_preview', { p_message_id: messageId, p_link_preview: linkPreview });
    return linkPreview;
  } catch {
    return null;
  }
}

/**
 * Inserts a message (and its attachment row, if any) and returns the full
 * hydrated row. The sender's own client appends this directly instead of
 * waiting on the Realtime echo of its own INSERT — relying solely on that
 * echo means a slow or misconfigured Realtime connection leaves the sender
 * staring at their own message missing from the thread even though it is
 * safely in the database.
 *
 * ── What this no longer waits for ──────────────────────────────────────────
 * It used to finish four more things before returning: the og: fetch for any
 * link in the body, the mention rows, the activity-log entry, and an awaited
 * `send-chat-notification` invoke that measured ~3.5 SECONDS against the live
 * project. None of them is part of the message being sent — the row is
 * committed and every other participant's socket already has it — but the
 * sender's composer stayed disabled for the whole of it, which is the entire
 * "chat feels slow" complaint.
 *
 * They now run in `after()`, which is the thing an unawaited promise was
 * always reaching for and never got: work the runtime keeps alive past the
 * response instead of tearing down the moment the action returns. The link
 * preview reaches the thread a beat later through the `messages` UPDATE echo
 * that `set_message_link_preview` produces, which is how every other tab was
 * receiving it anyway.
 */
async function insertMessage(
  supabase: SupabaseClient,
  schoolId: string,
  senderId: string,
  conversationId: string,
  body: string | undefined,
  attachment: { storagePath: string; fileName: string; mimeType: string; sizeBytes: number } | undefined,
  replyToId: string | undefined,
  isForwarded = false,
  clientToken?: string,
): Promise<ActionResult<ChatMessage>> {
  // Checked ahead of the insert so a blocked DM fails with a plain sentence
  // instead of the opaque RLS "You do not have permission..." — this also
  // covers the case where the *other* participant has this caller blocked,
  // which `unblockProfile` (only ever touching the caller's own block row)
  // cannot detect or clear. See 0160.
  const { data: sendBlocked } = await supabase.rpc('chat_conversation_send_blocked', {
    p_conversation_id: conversationId,
  });
  if (sendBlocked) {
    return fail("This message couldn't be sent — messaging is blocked between you and this person.");
  }

  const { data, error } = await supabase
    .from('messages')
    .insert({
      school_id: schoolId,
      conversation_id: conversationId,
      sender_id: senderId,
      body: body ?? null,
      reply_to_id: replyToId ?? null,
      is_forwarded: isForwarded,
      client_token: clientToken ?? null,
    })
    .select('*')
    .single();

  if (error) {
    // 23505 on this table can only be `idx_messages_client_token` (0383):
    // this exact message is already saved, and what reached us twice was the
    // send, not the intent. A retry after a dropped connection — which is the
    // case the token exists for — must read as success, not as a duplicate
    // the sender has to puzzle over.
    if ((error as { code?: string }).code === '23505' && clientToken) {
      const { data: existing } = await supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .eq('client_token', clientToken)
        .maybeSingle();
      if (existing) {
        return ok({
          ...(existing as MessageRow),
          attachments: [],
          replyPreview: null,
          isStarredByMe: false,
          reactions: [],
        } as ChatMessage);
      }
    }
    return failed(error, { action: 'insertMessage' });
  }

  const replyPreview: ReplyPreview | null = replyToId ? await getReplyPreview(supabase, replyToId) : null;

  let chatAttachment: ChatAttachment | null = null;
  if (attachment) {
    const { data: attachmentRow, error: attachmentError } = await supabase
      .from('message_attachments')
      .insert({
        message_id: data.id,
        school_id: schoolId,
        storage_path: attachment.storagePath,
        file_name: attachment.fileName,
        mime_type: attachment.mimeType,
        size_bytes: attachment.sizeBytes,
      })
      .select('*')
      .single();

    // The message itself is already saved and visible; a failed attachment
    // row just means it renders as a text-only message rather than being
    // lost, so this is reported but not rolled back.
    if (attachmentError) return failed(attachmentError, { action: 'insertMessage' });

    const signed = await signAttachmentUrls(supabase, attachmentRow.storage_path, attachmentRow.file_name);

    chatAttachment = {
      id: attachmentRow.id,
      fileName: attachmentRow.file_name,
      mimeType: attachmentRow.mime_type,
      sizeBytes: attachmentRow.size_bytes,
      ...signed,
    };
  }

  const chatMessage = {
    ...data,
    // Filled in after the response, and delivered to every open tab —
    // this one included — by the UPDATE echo of the row it writes.
    link_preview: null,
    attachments: chatAttachment ? [chatAttachment] : [],
    replyPreview,
    isStarredByMe: false,
    reactions: [],
  } as ChatMessage;

  // Everything below is true of a message that has ALREADY been sent. It runs
  // after the response so the composer is free again; `after()` is what keeps
  // the runtime alive to actually finish it, which a bare `void promise` in a
  // serverless action does not (that is the difference between "best effort"
  // and "usually skipped"). Push delivery, in particular, reads the
  // recipient's own device tokens, so it can only run once the row exists.
  after(async () => {
    await Promise.allSettled([
      attachLinkPreview(supabase, data.id, body),
      recordMentions(supabase, data.id, conversationId, body),
      logChatActivity({
        conversationId,
        eventType: isForwarded ? 'message.forwarded' : 'message.sent',
        entityId: data.id,
        meta: { hasAttachment: !!attachment },
      }),
      // In-process now: the `send-chat-notification` edge function this used to
      // invoke was never deployed (404). See `features/chat/push.ts`.
      pushChatMessage(data.id),
    ]);
  });

  return ok(chatMessage);
}

/**
 * Opens (or returns the existing) 1:1 conversation, called from the staff
 * dashboard. Gated on `communication_chat` view — a school can turn chat off
 * for a role the same way as every other module — with the safeguarding rule
 * itself (at least one staff-capable participant) enforced inside
 * `find_or_create_conversation` (0111), not here.
 */
export async function startConversation(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = startConversationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication_chat', 'view');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('find_or_create_conversation', {
      p_other_profile_id: parsed.data.profileId,
    });
    if (error) return failed(error, { action: 'startConversation' });

    revalidatePath(STAFF_PATH);
    return ok({ id: data as string });
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'startConversation' });
  }
}

/**
 * Same as `startConversation`, for a signed-in parent or student.
 *
 * No dashboard page grant to check — a family login holds the portal's own page
 * keys, not `communication_chat` — so `find_or_create_conversation`'s audience
 * check is the gate that matters. What this must get right is only WHICH family
 * door the caller came through; see `requireFamilyPortal`.
 */
export async function startConversationFromPortal(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = startConversationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    // Either family door. This was `requireStudentPortal()`, which resolves a
    // `students` row — so it refused every PARENT and redirected them to
    // /parent, and no parent could open a conversation at all.
    await requireFamilyPortal();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('find_or_create_conversation', {
      p_other_profile_id: parsed.data.profileId,
    });
    if (error) return failed(error, { action: 'startConversationFromPortal' });

    revalidatePath(PORTAL_PATH);
    return ok({ id: data as string });
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'startConversationFromPortal' });
  }
}

export async function sendMessage(input: unknown): Promise<ActionResult<ChatMessage>> {
  const parsed = sendMessageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication_chat', 'view');
    const supabase = await createClient();
    const result = await insertMessage(
      supabase,
      session.schoolId,
      session.userId,
      parsed.data.conversationId,
      parsed.data.body,
      parsed.data.attachment,
      parsed.data.replyToId,
      false,
      parsed.data.clientToken,
    );
    if (result.ok) revalidatePath(STAFF_PATH);
    return result;
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'sendMessage' });
  }
}

export async function sendMessageFromPortal(input: unknown): Promise<ActionResult<ChatMessage>> {
  const parsed = sendMessageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    // Either family door — see `startConversationFromPortal` above. A parent
    // never reached this action, because they could not get a thread open.
    const session = await requireFamilyPortal();
    const supabase = await createClient();
    const result = await insertMessage(
      supabase,
      session.schoolId,
      session.userId,
      parsed.data.conversationId,
      parsed.data.body,
      parsed.data.attachment,
      parsed.data.replyToId,
      false,
      parsed.data.clientToken,
    );
    if (result.ok) revalidatePath(PORTAL_PATH);
    return result;
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'sendMessageFromPortal' });
  }
}

/**
 * Read/delivered acks, fired from an open thread on either side. Shared by
 * both surfaces through `requireChatCaller()` alone — the least restrictive
 * signed-in gate, with no page-permission question to ask — because the real
 * authorisation is the RPC's own participant check (0111).
 */
export async function markConversationRead(conversationId: string): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('mark_conversation_read', {
      p_conversation_id: conversationId,
    });
    if (error) return failed(error, { action: 'markConversationRead' });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'markConversationRead' });
  }
}

export async function markConversationDelivered(conversationId: string): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('mark_conversation_delivered', {
      p_conversation_id: conversationId,
    });
    if (error) return failed(error, { action: 'markConversationDelivered' });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'markConversationDelivered' });
  }
}

/** The most recent page of a conversation's history — the workspace's initial load for whichever thread is selected. */
export async function loadConversationMessages(
  conversationId: string,
): Promise<ActionResult<ConversationMessagesPage>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const page = await getConversationMessages(supabase, conversationId, session.userId, null);
    return ok(page);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadConversationMessages' });
  }
}

/** A page of older history for "load more" — cursor is the oldest loaded message's `created_at`. */
export async function loadOlderMessages(
  conversationId: string,
  before: string,
): Promise<ActionResult<ConversationMessagesPage>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const page = await getConversationMessages(supabase, conversationId, session.userId, before);
    return ok(page);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadOlderMessages' });
  }
}

/**
 * Everything said since a moment the open thread already has — the other half
 * of live, and the one a socket cannot provide.
 *
 * A Realtime connection that drops does not tell anybody: it reconnects and
 * resumes from the present, so whatever landed while the laptop was shut is
 * simply absent and the thread reads as quiet. Every reconnect, every return
 * to the tab and every time the browser says the network is back asks this.
 */
export async function loadNewerMessages(
  conversationId: string,
  since: string,
): Promise<ActionResult<ConversationMessagesPage>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    return ok(await getMessagesSince(supabase, conversationId, since, session.userId));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadNewerMessages' });
  }
}

/** The message a reply quotes, resolved for the "quoted message" strip on a just-arrived Realtime insert. */
export async function getMessageReplyPreview(replyToId: string): Promise<ActionResult<ReplyPreview | null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    return ok(await getReplyPreview(supabase, replyToId));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'getMessageReplyPreview' });
  }
}

/**
 * Attachments for one message the Realtime channel just delivered. The
 * `postgres_changes` payload only ever carries the `messages` row itself, so
 * a message that turns out to carry a file needs this one extra round trip
 * to hydrate — cheap, and only paid for messages arriving from someone else.
 */
export async function getMessageAttachments(messageId: string): Promise<ActionResult<ChatAttachment[]>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();

    const { data: rows } = await supabase
      .from('message_attachments')
      .select('*')
      .eq('message_id', messageId);
    const attachmentRows = (rows ?? []) as MessageAttachmentRow[];
    if (attachmentRows.length === 0) return ok([]);

    const signedByRow = await Promise.all(
      attachmentRows.map((row) => signAttachmentUrls(supabase, row.storage_path, row.file_name)),
    );

    return ok(
      attachmentRows.map((row, index) => ({
        id: row.id,
        fileName: row.file_name,
        mimeType: row.mime_type,
        sizeBytes: row.size_bytes,
        ...signedByRow[index],
      })),
    );
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'attachmentRows' });
  }
}

/** Every file shared in a conversation, newest first — the info panel's "See all". RLS on `message_attachments`/`messages` scopes this to a caller who actually participates. */
export async function listConversationAttachments(
  conversationId: string,
): Promise<ActionResult<ChatAttachment[]>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    return ok(await listConversationAttachmentsQuery(supabase, conversationId));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listConversationAttachments' });
  }
}

/**
 * The staff recipient picker: colleagues, and parents.
 *
 * Two sources, because they are two questions. Staff come from
 * `chat_directory` (0300) — one row per person. Parents come from
 * `chat_family_directory` (0631) — one row per parent per child, carrying the
 * child's name, class and roll number, because a school knows a family by the
 * child. There is no Students bucket: schools hand out parent logins, and a
 * child is reached through their parents.
 *
 * Reachability (chat settings, 0296/0297) is enforced inside both RPCs, so a
 * row here is somebody the create path will accept.
 */
export async function searchContacts(
  query: string,
  group?: ChatContactGroup | 'all',
  filters?: ChatContactFilters,
): Promise<ActionResult<ChatContact[]>> {
  const parsedFilters = contactFiltersSchema.safeParse(filters);
  if (!parsedFilters.success) return invalid(parsedFilters.error);

  try {
    await requireChatCaller();
    const supabase = await createClient();
    const bucket = group ?? 'all';

    if (bucket === 'parent') {
      return ok(await listFamilyChatContacts(supabase, query, parsedFilters.data ?? {}));
    }
    if (bucket === 'staff' || bucket === 'student') {
      // `student` is not offered any more; an old client asking for it gets
      // colleagues rather than an error.
      return ok(await listChatContacts(supabase, query, 'staff'));
    }

    // Colleagues must not disappear because the parent half failed — e.g. code
    // deployed before 0631 was applied. The Parents tab still reports it.
    const [staff, parents] = await Promise.all([
      listChatContacts(supabase, query, 'staff'),
      listFamilyChatContacts(supabase, query, parsedFilters.data ?? {}).catch((error: unknown) => {
        console.error('[chat] chat_family_directory failed:', error);
        return [] as ChatContact[];
      }),
    ]);
    return ok([...staff, ...parents]);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'searchContacts' });
  }
}

/**
 * The parent portal's recipient directory — the same signature the picker
 * already calls, so `/parent/chat` swaps this in for `searchContacts` and
 * nothing else changes.
 *
 * The second argument is accepted and ignored: `ContactPicker` passes a group
 * filter, and the parent picker has no filter chips because its four buckets
 * ARE the answer. Taking the argument keeps the two actions interchangeable
 * rather than forcing a second prop shape through `ChatWorkspace`.
 */
export async function searchParentContacts(query: string): Promise<ActionResult<ChatContact[]>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    return ok(await listParentChatContacts(supabase, query));
  } catch (error) {
    // A redirect from requireTenant/requirePage must bubble, not be swallowed
    // into a "NEXT_REDIRECT" toast — see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'searchParentContacts' });
  }
}

/** Full refetch of the caller's conversation list — used when a Realtime event names a conversation not yet held locally. */
export async function listMyConversations(): Promise<ActionResult<ConversationSummary[]>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const conversations = await listConversations(supabase, session.userId);
    return ok(conversations);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listMyConversations' });
  }
}

/** Mute, archive, or hide ("delete") a conversation — per-caller state only, see `conversation_state`. */
export async function setConversationState(
  conversationId: string,
  patch: { muted?: boolean; archived?: boolean; hidden?: boolean; notificationPreference?: 'all' | 'mentions' | 'muted' },
): Promise<ActionResult<null>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();

    const { error } = await supabase.from('conversation_state').upsert(
      {
        conversation_id: conversationId,
        profile_id: session.userId,
        ...(patch.muted !== undefined && { muted: patch.muted }),
        ...(patch.notificationPreference !== undefined && {
          notification_preference: patch.notificationPreference,
          muted: patch.notificationPreference === 'muted',
        }),
        ...(patch.archived !== undefined && { archived: patch.archived }),
        ...(patch.hidden !== undefined && { hidden_at: patch.hidden ? new Date().toISOString() : null }),
      },
      { onConflict: 'conversation_id,profile_id' },
    );
    if (error) return failed(error, { action: 'setConversationState' });

    revalidatePath(STAFF_PATH);
    revalidatePath(PORTAL_PATH);
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setConversationState' });
  }
}

// The presence heartbeat (`profiles.last_seen_at`) is a route handler now —
// `app/api/chat/seen/route.ts`, which says why it cannot be a server action.

/**
 * Creates a custom group. Staff-only, same as `startConversation` — the
 * `create_group_conversation` RPC (0116) re-checks this itself, since a
 * hand-crafted RPC call bypasses whatever the app layer decided.
 *
 * ── Why the two group switches are enforced HERE ──────────────────────────
 * 0296 gave a school `staff_group_creation` and
 * `teacher_parent_group_creation`, and nothing ever read them. The RPC asks a
 * different question — whether every PAIR of members may talk — which two
 * teachers always pass, so a school that switched group creation off still had
 * teachers creating groups. Two switches on a settings screen that changed
 * nothing at all.
 *
 * The pair check is not a substitute: a school may be happy for a teacher to
 * message a parent one to one and not want that teacher standing up a group
 * where forty families read each other's replies. That is the distinction
 * these two flags exist to draw.
 *
 * Belt and braces is the RPC's own refusal, which still applies underneath;
 * this is the layer that can say WHICH setting refused, and the sentence is
 * what tells an administrator where to go and change it.
 */
export async function createGroupConversation(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createGroupSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication_chat', 'edit');
    const supabase = await createClient();

    // Administrators are outside these rules everywhere else in chat — the
    // guard function bypasses for them too — so they are outside them here.
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      const { flags } = await getChatSettings(supabase, session.schoolId);

      if (!flags.staff_group_creation && !flags.teacher_parent_group_creation) {
        return fail(
          'Your school’s chat settings do not allow staff to create group conversations.',
        );
      }

      if (!flags.teacher_parent_group_creation) {
        /**
         * Any non-staff member makes this a group "with parents in it".
         *
         * Students are counted with parents deliberately: they are the other
         * portal side, and `chat_settings_allow_conversation` already treats
         * every non-staff role as that side. Splitting them here would mean a
         * school that closed teacher–parent groups still had teacher–student
         * ones, which is not a distinction it asked for.
         */
        const { data: members } = await supabase
          .from('profiles')
          .select('role')
          .in('id', parsed.data.memberIds);

        const outsiders = (members ?? []).filter(
          (member) => member.role !== 'staff' && member.role !== 'teacher' && member.role !== 'admin',
        );
        if (outsiders.length > 0) {
          return fail(
            'Your school’s chat settings do not allow groups with parents or students in them.',
          );
        }
      } else if (!flags.staff_group_creation) {
        // Staff-only groups are off, parent groups are on: a group with no
        // outsider in it is a staff group, whatever it is called.
        const { data: members } = await supabase
          .from('profiles')
          .select('role')
          .in('id', parsed.data.memberIds);

        const allStaff = (members ?? []).every(
          (member) => member.role === 'staff' || member.role === 'teacher' || member.role === 'admin',
        );
        if (allStaff) {
          return fail('Your school’s chat settings do not allow staff-only group conversations.');
        }
      }
    }

    const { data, error } = await supabase.rpc('create_group_conversation', {
      p_name: parsed.data.name,
      p_description: parsed.data.description ?? null,
      p_member_ids: parsed.data.memberIds,
    });
    if (error) return failed(error, { action: 'allStaff' });
    void logChatActivity({
      conversationId: data as string,
      eventType: 'group.created',
      entityLabel: parsed.data.name,
    });

    revalidatePath(STAFF_PATH);
    return ok({ id: data as string });
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'allStaff' });
  }
}

/** The full roster for the Group Info panel. */
export async function getGroupMembers(conversationId: string): Promise<ActionResult<GroupMember[]>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const members = await getGroupMembersQuery(supabase, conversationId);
    return ok(members);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'getGroupMembers' });
  }
}

export async function addGroupMember(conversationId: string, profileId: string): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('add_group_member', {
      p_conversation_id: conversationId,
      p_profile_id: profileId,
    });
    if (error) return failed(error, { action: 'addGroupMember' });
    void logChatActivity({ conversationId, eventType: 'group.member_added', entityId: profileId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'addGroupMember' });
  }
}

export async function removeGroupMember(conversationId: string, profileId: string): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('remove_group_member', {
      p_conversation_id: conversationId,
      p_profile_id: profileId,
    });
    if (error) return failed(error, { action: 'removeGroupMember' });
    void logChatActivity({ conversationId, eventType: 'group.member_removed', entityId: profileId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeGroupMember' });
  }
}

export async function setGroupAdmin(
  conversationId: string,
  profileId: string,
  isAdmin: boolean,
): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('set_group_admin', {
      p_conversation_id: conversationId,
      p_profile_id: profileId,
      p_is_admin: isAdmin,
    });
    if (error) return failed(error, { action: 'setGroupAdmin' });
    void logChatActivity({ conversationId, eventType: 'group.admin_changed', entityId: profileId, meta: { isAdmin } });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setGroupAdmin' });
  }
}

export async function updateGroupConversation(
  conversationId: string,
  patch: {
    name?: string;
    description?: string;
    sendPolicy?: 'everyone' | 'admins_only';
    addPolicy?: 'everyone' | 'admins_only';
    editPolicy?: 'everyone' | 'admins_only';
  },
): Promise<ActionResult<null>> {
  const parsed = updateGroupSchema.safeParse({ conversationId, ...patch });
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('update_group_conversation', {
      p_conversation_id: parsed.data.conversationId,
      p_name: parsed.data.name ?? null,
      p_description: parsed.data.description ?? null,
      p_send_policy: parsed.data.sendPolicy ?? null,
      p_add_policy: parsed.data.addPolicy ?? null,
      p_edit_policy: parsed.data.editPolicy ?? null,
    });
    if (error) return failed(error, { action: 'updateGroupConversation' });
    if (parsed.data.sendPolicy || parsed.data.addPolicy || parsed.data.editPolicy) {
      void logChatActivity({
        conversationId: parsed.data.conversationId,
        eventType: 'group.settings_changed',
        meta: {
          ...(parsed.data.sendPolicy ? { sendPolicy: parsed.data.sendPolicy } : {}),
          ...(parsed.data.addPolicy ? { addPolicy: parsed.data.addPolicy } : {}),
          ...(parsed.data.editPolicy ? { editPolicy: parsed.data.editPolicy } : {}),
        },
      });
    }

    revalidatePath(STAFF_PATH);
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateGroupConversation' });
  }
}

/** Sender-only, within 15 minutes of sending — `edit_message` (0122) re-checks both. */
export async function editMessage(input: unknown): Promise<ActionResult<null>> {
  const parsed = editMessageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('edit_message', {
      p_message_id: parsed.data.messageId,
      p_body: parsed.data.body,
    });
    if (error) return failed(error, { action: 'editMessage' });
    void logChatActivity({ eventType: 'message.edited', entityId: parsed.data.messageId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'editMessage' });
  }
}

/**
 * Sender-only. `delete_message_for_everyone` (0122) clears the body and drops
 * the `message_attachments` rows itself; the storage object(s) are removed
 * here as a best-effort follow-up — same "sent regardless" spirit as
 * `insertMessage`'s push call, since the message is already fully deleted
 * from the database once the RPC returns.
 */
export async function deleteMessageForEveryone(messageId: string): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();

    const { data: attachments } = await supabase
      .from('message_attachments')
      .select('storage_path')
      .eq('message_id', messageId);
    const paths = (attachments ?? []).map((row) => row.storage_path as string);

    const { error } = await supabase.rpc('delete_message_for_everyone', { p_message_id: messageId });
    if (error) return failed(error, { action: 'paths' });
    void logChatActivity({ eventType: 'message.deleted', entityId: messageId });

    if (paths.length > 0) {
      try {
        await supabase.storage.from(CHAT_ATTACHMENTS_BUCKET).remove(paths);
      } catch {
        /* the message is already deleted either way; an orphaned object is a cleanup detail, not a failure */
      }
    }

    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'paths' });
  }
}

export async function starMessage(messageId: string): Promise<ActionResult<null>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase
      .from('message_stars')
      .upsert({ message_id: messageId, profile_id: session.userId }, { onConflict: 'message_id,profile_id' });
    if (error) return failed(error, { action: 'starMessage' });
    void logChatActivity({ eventType: 'message.starred', entityId: messageId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'starMessage' });
  }
}

export async function unstarMessage(messageId: string): Promise<ActionResult<null>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase
      .from('message_stars')
      .delete()
      .eq('message_id', messageId)
      .eq('profile_id', session.userId);
    if (error) return failed(error, { action: 'unstarMessage' });
    void logChatActivity({ eventType: 'message.unstarred', entityId: messageId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'unstarMessage' });
  }
}

/** Any participant may pin, except an admins_only group restricts this to an admin — `pin_message` (0122) re-checks. */
export async function pinMessage(conversationId: string, messageId: string): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('pin_message', {
      p_conversation_id: conversationId,
      p_message_id: messageId,
    });
    if (error) return failed(error, { action: 'pinMessage' });
    void logChatActivity({ conversationId, eventType: 'message.pinned', entityId: messageId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'pinMessage' });
  }
}

export async function unpinMessage(conversationId: string, messageId: string): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.rpc('unpin_message', {
      p_conversation_id: conversationId,
      p_message_id: messageId,
    });
    if (error) return failed(error, { action: 'unpinMessage' });
    void logChatActivity({ conversationId, eventType: 'message.unpinned', entityId: messageId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'unpinMessage' });
  }
}

export async function listPinnedMessages(conversationId: string): Promise<ActionResult<ChatMessage[]>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    return ok(await getPinnedMessagesQuery(supabase, conversationId, session.userId));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listPinnedMessages' });
  }
}

export async function listStarredMessages(): Promise<ActionResult<StarredMessage[]>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    return ok(await getStarredMessagesQuery(supabase, session.userId));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listStarredMessages' });
  }
}

export async function listMentionedMessages(): Promise<ActionResult<MentionedMessage[]>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    return ok(await getMentionedMessagesQuery(supabase, session.userId));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listMentionedMessages' });
  }
}

/** One reaction per (message, profile) — picking a different emoji replaces the caller's previous one. */
export async function reactToMessage(input: unknown): Promise<ActionResult<null>> {
  const parsed = reactionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.from('message_reactions').upsert(
      { message_id: parsed.data.messageId, profile_id: session.userId, emoji: parsed.data.emoji },
      { onConflict: 'message_id,profile_id' },
    );
    if (error) return failed(error, { action: 'reactToMessage' });
    void logChatActivity({ eventType: 'message.reacted', entityId: parsed.data.messageId, meta: { emoji: parsed.data.emoji } });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reactToMessage' });
  }
}

export async function removeReaction(messageId: string): Promise<ActionResult<null>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase
      .from('message_reactions')
      .delete()
      .eq('message_id', messageId)
      .eq('profile_id', session.userId);
    if (error) return failed(error, { action: 'removeReaction' });
    void logChatActivity({ eventType: 'message.reaction_removed', entityId: messageId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeReaction' });
  }
}

/** True per-message reaction state, re-fetched on a Realtime `message_reactions` change — see `getMessageReactions` in queries.ts. */
export async function getMessageReactions(messageId: string): Promise<ActionResult<MessageReactionSummary[]>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    return ok(await getMessageReactionsQuery(supabase, messageId, session.userId));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'getMessageReactions' });
  }
}

/**
 * Copies a message into another conversation the caller also belongs to. Any
 * attachment is copied to a new object under the target conversation's own
 * storage folder — not merely referenced — because `chat_attachments_select`
 * (0113/0117) keys access on the folder's conversation id: a member of the
 * target conversation who never belonged to the source one could otherwise
 * never resolve a signed URL for a path still living under the source
 * conversation's folder.
 */
export async function forwardMessage(input: unknown): Promise<ActionResult<ChatMessage>> {
  const parsed = forwardMessageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireChatCaller();
    const supabase = await createClient();

    const { data: source, error: sourceError } = await supabase
      .from('messages')
      .select('*')
      .eq('id', parsed.data.messageId)
      .single();
    if (sourceError || !source) return fail('That message could not be found');
    if (source.deleted_at) return fail('A deleted message cannot be forwarded');

    const { data: sourceAttachments } = await supabase
      .from('message_attachments')
      .select('*')
      .eq('message_id', source.id);
    const attachmentRow = ((sourceAttachments ?? []) as MessageAttachmentRow[])[0];

    let attachment:
      | { storagePath: string; fileName: string; mimeType: string; sizeBytes: number }
      | undefined;

    if (attachmentRow) {
      const ext = attachmentRow.storage_path.includes('.') ? attachmentRow.storage_path.split('.').pop() : 'bin';
      const newPath = `${source.school_id}/${parsed.data.targetConversationId}/${crypto.randomUUID()}.${ext}`;
      const { error: copyError } = await supabase.storage
        .from(CHAT_ATTACHMENTS_BUCKET)
        .copy(attachmentRow.storage_path, newPath);
      if (copyError) return failed(copyError, { action: 'attachmentRow' });

      attachment = {
        storagePath: newPath,
        fileName: attachmentRow.file_name,
        mimeType: attachmentRow.mime_type,
        sizeBytes: attachmentRow.size_bytes,
      };
    }

    const result = await insertMessage(
      supabase,
      source.school_id,
      session.userId,
      parsed.data.targetConversationId,
      source.body ?? undefined,
      attachment,
      undefined,
      true,
    );
    if (result.ok) {
      revalidatePath(STAFF_PATH);
      revalidatePath(PORTAL_PATH);
    }
    return result;
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'attachmentRow' });
  }
}

// -----------------------------------------------------------------------------
// Moderation — block, report, keyword filters (0157).
// -----------------------------------------------------------------------------

export async function blockProfile(input: unknown): Promise<ActionResult<null>> {
  const parsed = blockProfileSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase
      .from('chat_blocks')
      .insert({ school_id: session.schoolId, profile_id: session.userId, blocked_profile_id: parsed.data.profileId });
    if (error) return failed(error, { action: 'blockProfile' });
    void logChatActivity({ eventType: 'block.created', entityId: parsed.data.profileId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'blockProfile' });
  }
}

export async function unblockProfile(profileId: string): Promise<ActionResult<null>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase
      .from('chat_blocks')
      .delete()
      .eq('profile_id', session.userId)
      .eq('blocked_profile_id', profileId);
    if (error) return failed(error, { action: 'unblockProfile' });
    void logChatActivity({ eventType: 'block.removed', entityId: profileId });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'unblockProfile' });
  }
}

export async function reportMessage(input: unknown): Promise<ActionResult<null>> {
  const parsed = reportMessageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireChatCaller();
    const supabase = await createClient();

    // Only the identity of the thing being reported is written here. The
    // preview, the conversation's name and WHO WROTE IT are filled by 0379's
    // BEFORE trigger, which is the single place both this path and the
    // keyword path get their snapshot from — this action used to write the
    // preview and silently forget the conversation name, so every human
    // report in the queue showed "—" where the thread should have been.
    const { data: message } = await supabase
      .from('messages')
      .select('school_id')
      .eq('id', parsed.data.messageId)
      .single();
    if (!message) return fail('That message could not be found');

    const { error } = await supabase.from('chat_reports').insert({
      school_id: message.school_id,
      message_id: parsed.data.messageId,
      conversation_id: parsed.data.conversationId,
      reporter_id: session.userId,
      reason: parsed.data.reason,
    });
    if (error) return failed(error, { action: 'reportMessage' });
    void logChatActivity({
      conversationId: parsed.data.conversationId,
      eventType: 'report.created',
      entityId: parsed.data.messageId,
    });
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reportMessage' });
  }
}

/**
 * Marks one or many reports resolved or dismissed.
 *
 * Takes a list because the queue has two ways of producing several at once:
 * the moderator ticks a run of rows, and — more often — one message reported
 * by several people is several rows saying the same thing. Deciding a message
 * decides all of them, so the caller passes every id it means and gets one
 * write and one activity line per report rather than a loop of round trips.
 */
export async function resolveReport(input: unknown): Promise<ActionResult<number>> {
  const parsed = resolveReportSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('chat_reports')
      .update({
        status: parsed.data.status,
        resolved_by: session.userId,
        resolved_at: new Date().toISOString(),
        resolution_note: parsed.data.note ?? null,
      })
      .in('id', parsed.data.reportIds)
      .select('id');
    if (error) return failed(error, { action: 'resolveReport' });

    const decided = data ?? [];
    for (const row of decided) {
      void logChatActivity({
        eventType: parsed.data.status === 'resolved' ? 'report.resolved' : 'report.dismissed',
        entityId: row.id,
      });
    }
    revalidatePath('/settings/chat-reports');
    return ok(decided.length);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'resolveReport' });
  }
}

export async function addKeywordFilter(input: unknown): Promise<ActionResult<null>> {
  const parsed = keywordFilterSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { error } = await supabase.from('chat_keyword_filters').insert({
      school_id: session.schoolId,
      keyword: parsed.data.keyword,
      action: parsed.data.action,
      whole_word: parsed.data.wholeWord,
    });
    if (error) return failed(error, { action: 'addKeywordFilter' });
    void logChatActivity({
      eventType: 'keyword_filter.created',
      entityLabel: parsed.data.keyword,
      meta: { action: parsed.data.action, wholeWord: parsed.data.wholeWord },
    });
    revalidatePath('/settings/chat-reports');
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'addKeywordFilter' });
  }
}

/**
 * The few messages either side of a flagged one, for the report panel.
 *
 * A server action rather than page data because it is only wanted for the one
 * report a moderator has opened — loading the surroundings of all twenty-five
 * rows on the page to show one of them is twenty-four conversations read for
 * nothing, and every one of those reads is somebody else's private thread.
 */
export async function loadReportContext(messageId: string): Promise<ActionResult<ModerationContextLine[]>> {
  try {
    // `edit`, not view: reading the exchange around a report means reading a
    // conversation the caller is not in, which is a moderator's act. The view
    // grant is what /chat itself needs, so it cannot be the gate here. The RPC
    // re-checks the same thing — this is the early, cheap half of it.
    await requirePage('communication_chat', 'edit');
    return ok(await getReportContext(messageId));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadReportContext' });
  }
}

/**
 * Changes what a word already on the list DOES — flag against block, and
 * whether it has to stand as a word of its own.
 *
 * Without this the only way to turn a flag into a block was to delete the
 * entry and type it again, which loses nothing but reads as a destructive act
 * for what is a one-field edit, and silently drops the word for as long as it
 * takes to retype it. The keyword itself stays fixed: it is the unique key
 * (`idx_chat_keyword_filters_unique`), and editing it in place is the shape
 * that ends in a 23505 the reader cannot make sense of.
 */
export async function updateKeywordFilter(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateKeywordFilterSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { error } = await supabase
      .from('chat_keyword_filters')
      .update({ action: parsed.data.action, whole_word: parsed.data.wholeWord })
      .eq('id', parsed.data.id);
    if (error) return failed(error, { action: 'updateKeywordFilter' });
    void logChatActivity({
      eventType: 'keyword_filter.updated',
      entityId: parsed.data.id,
      meta: { action: parsed.data.action, wholeWord: parsed.data.wholeWord },
    });
    revalidatePath('/settings/chat-reports');
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateKeywordFilter' });
  }
}

/**
 * Clears a flagged message out of the thread it was sent to, and resolves
 * every open report on it.
 *
 * This is the step chat moderation did not have. `deleteMessageForEveryone` is
 * sender-only (0122), so until 0379 a moderator could agree a message was
 * abuse and the only thing they could change was a status column — the message
 * itself stayed in front of the class group indefinitely.
 *
 * The RPC hands back the attachment paths because the moderator is not a
 * participant and so cannot read `message_attachments` for themselves; sweeping
 * the objects is best-effort in the same spirit as the sender's own delete,
 * since the message is already gone from the database either way.
 */
export async function takeDownMessage(input: unknown): Promise<ActionResult<null>> {
  const parsed = takeDownMessageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication_chat', 'edit');
    const supabase = await createClient();

    const { data: paths, error } = await supabase.rpc('moderate_take_down_message', {
      p_message_id: parsed.data.messageId,
      p_note: parsed.data.note ?? null,
    });
    if (error) return failed(error, { action: 'takeDownMessage' });

    void logChatActivity({ eventType: 'message.taken_down', entityId: parsed.data.messageId });

    if (paths && paths.length > 0) {
      try {
        await supabase.storage.from(CHAT_ATTACHMENTS_BUCKET).remove(paths);
      } catch {
        /* the message is already cleared either way; an orphaned object is a cleanup detail, not a failure */
      }
    }

    revalidatePath('/settings/chat-reports');
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'takeDownMessage' });
  }
}

export async function deleteKeywordFilter(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { error } = await supabase.from('chat_keyword_filters').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteKeywordFilter' });
    void logChatActivity({ eventType: 'keyword_filter.deleted', entityId: id });
    revalidatePath('/settings/chat-reports');
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteKeywordFilter' });
  }
}

// -----------------------------------------------------------------------------
// Monitoring (0156).
// -----------------------------------------------------------------------------

export async function saveMonitor(input: unknown): Promise<ActionResult<null>> {
  const parsed = saveMonitorSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('audit_logs', 'edit');
    const supabase = await createClient();
    const { error } = await supabase.from('chat_monitors').insert({
      school_id: session.schoolId,
      monitor_profile_id: parsed.data.monitorProfileId,
      scope_kind: parsed.data.scopeKind,
      section_id: parsed.data.scopeKind === 'section' ? parsed.data.sectionId : null,
      department_id: parsed.data.scopeKind === 'department' ? parsed.data.departmentId : null,
      include_direct: parsed.data.includeDirect,
      can_intervene: parsed.data.canIntervene,
      created_by: session.userId,
    });
    if (error) return failed(error, { action: 'saveMonitor' });
    revalidatePath('/settings/chat-monitors');
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveMonitor' });
  }
}

export async function removeMonitor(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('audit_logs', 'edit');
    const supabase = await createClient();
    const { error } = await supabase.from('chat_monitors').delete().eq('id', id);
    if (error) return failed(error, { action: 'removeMonitor' });
    revalidatePath('/settings/chat-monitors');
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeMonitor' });
  }
}

export async function toggleMonitorActive(id: string, isActive: boolean): Promise<ActionResult<null>> {
  return updateMonitor({ id, isActive });
}

/**
 * The switches on one assignment — active, whether it reaches direct chats,
 * and whether this monitor may write into what they watch.
 *
 * One action rather than three: they sit on the same row, they are changed
 * from the same three controls in a table cell, and a separate action per
 * boolean is three round trips and three chances for the screen to end up
 * showing a row that is half-saved.
 */
export async function updateMonitor(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateMonitorSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('audit_logs', 'edit');
    const supabase = await createClient();

    const patch: { is_active?: boolean; include_direct?: boolean; can_intervene?: boolean } = {};
    if (parsed.data.isActive !== undefined) patch.is_active = parsed.data.isActive;
    if (parsed.data.includeDirect !== undefined) patch.include_direct = parsed.data.includeDirect;
    if (parsed.data.canIntervene !== undefined) patch.can_intervene = parsed.data.canIntervene;
    if (Object.keys(patch).length === 0) return ok(null);

    const { error } = await supabase.from('chat_monitors').update(patch).eq('id', parsed.data.id);
    if (error) return failed(error, { action: 'updateMonitor' });
    revalidatePath('/settings/chat-monitors');
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateMonitor' });
  }
}

/**
 * Everything the caller may watch (0383/0384) — their assignments' groups,
 * the direct chats inside those scopes, and, for an administrator, the whole
 * tenant.
 *
 * Staff-only, deliberately not `requireChatCaller()`: a monitor is always a
 * staff assignment (see `listStaffCandidates`), and no portal surface wires
 * this in. The reach itself is decided in the database, not here.
 */
export async function listMonitoredConversations(
  options: { search?: string; limit?: number } = {},
): Promise<ActionResult<MonitoredConversationsPage>> {
  try {
    await requireTenant();
    const supabase = await createClient();
    return ok(await listMonitoredConversationSummaries(supabase, options));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listMonitoredConversations' });
  }
}

/** A monitor's view of one conversation they may watch. The read itself is filed to the chat activity log — supervision is not a private act. */
export async function loadMonitoredConversationMessages(conversationId: string): Promise<ActionResult<ConversationMessagesPage>> {
  try {
    // Staff-only — see listMonitoredConversations above.
    const session = await requireTenant();
    const supabase = await createClient();
    const page = await getConversationMessages(supabase, conversationId, session.userId);
    after(() => logChatActivity({ conversationId, eventType: 'monitor.viewed_conversation' }));
    return ok(page);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadMonitoredConversationMessages' });
  }
}

/** Catch-up for an open monitored thread — the same reconnect story as `loadNewerMessages`, without re-filing a view each time. */
export async function loadNewerMonitoredMessages(
  conversationId: string,
  since: string,
): Promise<ActionResult<ConversationMessagesPage>> {
  try {
    const session = await requireTenant();
    const supabase = await createClient();
    return ok(await getMessagesSince(supabase, conversationId, since, session.userId));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadNewerMonitoredMessages' });
  }
}

/**
 * A monitor stepping into a conversation they watch but are not a member of.
 *
 * Everything that decides whether this is allowed lives in
 * `chat_monitor_intervene` (0383), not here: it is a security-definer
 * function precisely because the caller has no INSERT right on `messages` for
 * this conversation and must not be given one. This action's own job is to
 * carry the refusal's sentence back — a `raise exception` reaches PostgREST as
 * `error.message` and is dropped entirely unless it is read out, which is how
 * a refusal becomes a silent no-op in this codebase.
 */
export async function monitorIntervene(input: unknown): Promise<ActionResult<ChatMessage>> {
  const parsed = monitorInterveneSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    // Staff-only. Everything narrower than that — whether this caller may write
    // into THIS conversation — is the RPC's own question, asked below.
    await requireTenant();
    const supabase = await createClient();

    const { data: messageId, error } = await supabase.rpc('chat_monitor_intervene', {
      p_conversation_id: parsed.data.conversationId,
      p_body: parsed.data.body,
      p_client_token: parsed.data.clientToken ?? null,
    });
    if (error) return fail(error.message || 'That message could not be sent.');

    const { data: row } = await supabase.from('messages').select('*').eq('id', messageId).single();

    // Same tail an ordinary send has, for the same reason: the people in this
    // conversation should hear about a message from the school office the way
    // they hear about any other. Filed after the response — an intervention
    // that is written is sent, whatever push does.
    after(async () => {
      await Promise.allSettled([
        logChatActivity({
          conversationId: parsed.data.conversationId,
          eventType: 'monitor.intervened',
          entityId: messageId,
        }),
        pushChatMessage(messageId),
      ]);
    });

    return ok({
      ...(row as MessageRow),
      attachments: [],
      replyPreview: null,
      isStarredByMe: false,
      reactions: [],
    } as ChatMessage);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'monitorIntervene' });
  }
}

/** One monitored conversation's identity, or null when the caller cannot reach it — the thread page's 404. */
export async function getMonitoredConversationSummary(
  conversationId: string,
): Promise<ActionResult<MonitoredConversationSummary | null>> {
  try {
    await requireTenant();
    const supabase = await createClient();
    return ok(await getMonitoredConversation(supabase, conversationId));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'getMonitoredConversationSummary' });
  }
}

// -----------------------------------------------------------------------------
// Search, scheduling, templates and receipts (0385).
// -----------------------------------------------------------------------------

/**
 * Find a message. Scoped by the RPC to conversations the caller is actually in
 * — a monitor's reach deliberately does not widen their own search box, because
 * that would put somebody else's private chat on screen with no record that it
 * was read. Oversight has its own console and its own audit trail.
 */
export async function searchChatMessages(query: string): Promise<ActionResult<MessageSearchPage>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    return ok(await searchMessages(supabase, query));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'searchChatMessages' });
  }
}

/** The window of a conversation with one message in the middle — what a search result opens into. */
export async function loadMessagesAround(
  conversationId: string,
  messageId: string,
): Promise<ActionResult<ConversationMessagesPage>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    const page = await getMessagesAround(supabase, conversationId, messageId, session.userId);
    return ok({ messages: page.messages, hasMore: page.hasMore });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadMessagesAround' });
  }
}

/** Who in this conversation has read one message. The per-member answer `messages.read_at` never could give. */
export async function getMessageReceipts(messageId: string): Promise<ActionResult<MessageReceipt[]>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    return ok(await getMessageReceiptsQuery(supabase, messageId));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'getMessageReceipts' });
  }
}

/** Write it now, send it later. The row is the sender's own until the sweeper turns it into a message. */
export async function scheduleMessage(input: unknown): Promise<ActionResult<ScheduledMessage[]>> {
  const parsed = scheduleMessageSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireChatCaller();
    const supabase = await createClient();

    const { error } = await supabase.from('chat_scheduled_messages').insert({
      school_id: session.schoolId,
      conversation_id: parsed.data.conversationId,
      sender_id: session.userId,
      body: parsed.data.body,
      send_at: parsed.data.sendAt,
    });
    if (error) return failed(error, { action: 'scheduleMessage' });

    // The whole list back, not just the new row: the dialog that called this
    // IS the list, and a caller that has to refetch to see its own write is a
    // second round trip for a fact we already have.
    return ok(await listScheduledMessagesQuery(supabase, session.userId));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'scheduleMessage' });
  }
}

/** Everything the caller has queued, soonest first. */
export async function listMyScheduledMessages(): Promise<ActionResult<ScheduledMessage[]>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();
    return ok(await listScheduledMessagesQuery(supabase, session.userId));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listMyScheduledMessages' });
  }
}

/**
 * Call it off.
 *
 * A DELETE rather than a status change: a cancelled message that nobody ever
 * saw is not a record of anything, and keeping it only gives the list a
 * permanent row of something that did not happen.
 */
export async function cancelScheduledMessage(id: string): Promise<ActionResult<ScheduledMessage[]>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();

    const { error } = await supabase
      .from('chat_scheduled_messages')
      .delete()
      .eq('id', id)
      .eq('status', 'pending');
    if (error) return failed(error, { action: 'cancelScheduledMessage' });

    return ok(await listScheduledMessagesQuery(supabase, session.userId));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'cancelScheduledMessage' });
  }
}

/** A failed one, cleared off the list once its reason has been read. */
export async function dismissScheduledMessage(id: string): Promise<ActionResult<ScheduledMessage[]>> {
  try {
    const session = await requireChatCaller();
    const supabase = await createClient();

    const { error } = await supabase
      .from('chat_scheduled_messages')
      .delete()
      .eq('id', id)
      .eq('status', 'failed');
    if (error) return failed(error, { action: 'dismissScheduledMessage' });

    return ok(await listScheduledMessagesQuery(supabase, session.userId));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'dismissScheduledMessage' });
  }
}

/** The caller's own saved replies plus the school's shared ones. */
export async function listChatTemplates(): Promise<ActionResult<ChatTemplate[]>> {
  try {
    /*
     * STAFF only, and the check is here rather than left to RLS.
     *
     * `chat_templates_select` (0385) admits any row where
     * `school_id = current_school_id() and (owner_profile_id is null or
     * owner_profile_id = auth.uid())` — and `owner_profile_id is null` is a
     * SHARED template, the school speaking to its own desk. A guardian is
     * `authenticated` and has a `current_school_id()`, so the policy hands a
     * family every canned reply the office wrote for itself.
     *
     * The portal already declines the feature: `/parent/chat` passes
     * `canUseSavedReplies={false}`, and the reasoning it gives is sound — a
     * family writes to the school a handful of times a year and a template
     * library would never have anything in it. But that flag only took the
     * BUTTON away. The composer's `/` shortcut called this directly, so
     * typing a slash pulled the staff room's text into a parent's browser and
     * `/<shortcut>` would have sent it over their name.
     *
     * `requireChatCaller` resolves staff, then parent, then student; asking
     * `getSession()` for a school session is how the other half of that
     * function already spells "is this somebody at a desk".
     */
    const session = await getSession();
    if (!session?.school) {
      await requireChatCaller();
      return fail('Saved replies are for school staff.');
    }
    const supabase = await createClient();
    return ok(await listChatTemplatesQuery(supabase));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listChatTemplates' });
  }
}

/**
 * Create or rewrite one saved reply.
 *
 * Whether a SHARED template may be written is RLS's question, not this
 * action's — `chat_templates_insert` requires the `communication_chat` edit
 * grant for an ownerless row. Checking it here as well would mean two
 * statements of the same rule, and the one that drifts is always the copy.
 */
export async function saveChatTemplate(input: unknown): Promise<ActionResult<ChatTemplate[]>> {
  const parsed = saveTemplateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireChatCaller();
    const supabase = await createClient();

    const row = {
      school_id: session.schoolId,
      owner_profile_id: parsed.data.isShared ? null : session.userId,
      title: parsed.data.title,
      body: parsed.data.body,
      shortcut: parsed.data.shortcut ?? null,
      updated_at: new Date().toISOString(),
    };

    const { error } = parsed.data.id
      ? await supabase.from('chat_templates').update(row).eq('id', parsed.data.id)
      : await supabase.from('chat_templates').insert({ ...row, created_by: session.userId });

    if (error) {
      // The only unique index on this table is the shortcut's, and "that
      // shortcut is taken" is a sentence somebody can act on where a 23505 is
      // not.
      if ((error as { code?: string }).code === '23505') {
        return fail(`The shortcut /${parsed.data.shortcut} is already used by another template.`);
      }
      return failed(error, { action: 'saveChatTemplate' });
    }

    revalidatePath('/settings/chat-settings');
    return ok(await listChatTemplatesQuery(supabase));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveChatTemplate' });
  }
}

export async function deleteChatTemplate(id: string): Promise<ActionResult<ChatTemplate[]>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    const { error } = await supabase.from('chat_templates').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteChatTemplate' });
    revalidatePath('/settings/chat-settings');
    return ok(await listChatTemplatesQuery(supabase));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteChatTemplate' });
  }
}

/** Nudge a template's counter so the picker orders itself by what the school actually says. Never fails a send. */
export async function noteTemplateUsed(id: string): Promise<ActionResult<null>> {
  try {
    await requireChatCaller();
    const supabase = await createClient();
    await supabase.rpc('chat_template_used', { p_template_id: id });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'noteTemplateUsed' });
  }
}

// -----------------------------------------------------------------------------
// Broadcast lists (0158).
// -----------------------------------------------------------------------------

export async function resolveBroadcastRecipients(
  sectionIds: string[],
  departmentIds: string[],
): Promise<ActionResult<ChatPerson[]>> {
  try {
    await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('chat_broadcast_candidates', {
      p_section_ids: sectionIds,
      p_department_ids: departmentIds,
    });
    if (error) return failed(error, { action: 'resolveBroadcastRecipients' });
    const candidates = data ?? [];
    const familyLabels = await familyLabelsFor(supabase, candidates.map((p) => p.profile_id));
    return ok(candidates.map((p) => withFamilyLabel(toChatPersonFromCandidate(p), familyLabels)));
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'resolveBroadcastRecipients' });
  }
}

function toChatPersonFromCandidate(row: { profile_id: string; full_name: string | null; role: string }): ChatPerson {
  return { id: row.profile_id, fullName: row.full_name ?? 'Unknown', role: row.role, avatarUrl: null, lastSeenAt: null };
}

export async function createBroadcast(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createBroadcastSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('create_group_conversation', {
      p_name: parsed.data.name,
      p_description: parsed.data.description ?? null,
      p_member_ids: parsed.data.memberIds,
      p_is_broadcast: true,
    });
    if (error) return failed(error, { action: 'createBroadcast' });
    void logChatActivity({ conversationId: data as string, eventType: 'broadcast.created', entityLabel: parsed.data.name });
    revalidatePath(STAFF_PATH);
    return ok({ id: data as string });
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createBroadcast' });
  }
}

// -----------------------------------------------------------------------------
// Class groups (0631) — one per section, parents + teachers, kept in step with
// the roll, and made only when somebody picks the classes and presses Create.
// -----------------------------------------------------------------------------

/**
 * The Class groups dialog's list. The RPC decides which sections the caller
 * may see: every section of the year for an administrator, the sections they
 * teach for staff when Chat settings allows it, and a refusal otherwise.
 */
export async function listClassGroups(): Promise<ActionResult<ClassGroupOverviewRow[]>> {
  try {
    await requirePage('communication_chat');
    const supabase = await createClient();
    return ok(await listClassGroupOverview(supabase));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listClassGroups' });
  }
}

export async function createClassChatGroups(
  input: unknown,
): Promise<ActionResult<{ created: number; existing: number }>> {
  const parsed = createClassGroupsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('create_class_chat_groups', {
      p_section_ids: parsed.data.sectionIds,
    });
    if (error) return failed(error, { action: 'createClassChatGroups' });

    const rows = data ?? [];
    for (const row of rows) {
      if (!row.created) continue;
      void logChatActivity({
        conversationId: row.conversation_id,
        eventType: 'group.created',
        meta: { group_kind: 'class', section_id: row.section_id },
      });
    }

    revalidatePath(STAFF_PATH);
    return ok({
      created: rows.filter((row) => row.created).length,
      existing: rows.filter((row) => !row.created).length,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createClassChatGroups' });
  }
}

// -----------------------------------------------------------------------------
// Transport groups (0632) — one per bus route: the parents of its riders, the
// staff who ride it, and its crew, kept in step with the bus roll and made only
// when somebody picks the routes and presses Create.
// -----------------------------------------------------------------------------

/**
 * The Transport groups dialog's list. The RPC decides who may see it: an
 * administrator always; staff with edit access to Transport when Chat
 * settings allows it; a refusal, in a sentence, otherwise.
 */
export async function listTransportGroups(): Promise<ActionResult<TransportGroupOverviewRow[]>> {
  try {
    await requirePage('communication_chat');
    const supabase = await createClient();
    return ok(await listTransportGroupOverview(supabase));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'listTransportGroups' });
  }
}

export async function createTransportChatGroups(
  input: unknown,
): Promise<ActionResult<{ created: number; existing: number }>> {
  const parsed = createTransportGroupsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('create_transport_chat_groups', {
      p_route_ids: parsed.data.routeIds,
    });
    if (error) return failed(error, { action: 'createTransportChatGroups' });

    const rows = data ?? [];
    for (const row of rows) {
      if (!row.created) continue;
      void logChatActivity({
        conversationId: row.conversation_id,
        eventType: 'group.created',
        meta: { group_kind: 'transport', route_id: row.route_id },
      });
    }

    revalidatePath(STAFF_PATH);
    return ok({
      created: rows.filter((row) => row.created).length,
      existing: rows.filter((row) => !row.created).length,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createTransportChatGroups' });
  }
}

/**
 * Save the school's chat settings (0296).
 *
 * Admin-only, and the RPC checks that again — `save_chat_settings` refuses a
 * non-admin caller regardless of what this action allows, because the table
 * has no write policy and the RPC is the only door.
 */
export async function saveChatSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = chatSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication_chat', 'edit');
    const supabase = await createClient();
    const { error } = await supabase.rpc('save_chat_settings', { p_settings: parsed.data });
    if (error) return failed(error, { action: 'saveChatSettings' });
    void logChatActivity({ eventType: 'chat.settings_changed', meta: parsed.data });
    revalidatePath('/settings/chat-settings');
    revalidatePath(STAFF_PATH);
    return ok(null);
  } catch (error) {
    // A redirect from requireTenant/requirePage (session refresh, a denied
    // permission) must bubble, not be swallowed into a "NEXT_REDIRECT" toast
    // — same guard guardedAction already applies, see lib/actions/result.ts.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveChatSettings' });
  }
}
