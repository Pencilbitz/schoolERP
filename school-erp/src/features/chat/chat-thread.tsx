'use client';

import {
  ArrowDown,
  ArrowLeft,
  Ban,
  Building2,
  Bus,
  CalendarClock,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Flag,
  Forward,
  GraduationCap,
  Info,
  Loader2,
  MoreVertical,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Reply,
  RotateCw,
  Send,
  ShieldAlert,
  Smile,
  SmilePlus,
  Star,
  Trash2,
  Shrink,
  Users,
  WifiOff,
  X,
  Zap,
} from '@/components/icon-set';
import { useTheme } from 'next-themes';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import dynamic from 'next/dynamic';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { formatDate, formatDateTime, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  COMPRESS_SUGGEST_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_LABEL,
} from '@/features/chat/schema';
import { compressImage, formatBytes, type CompressOptions } from '@/lib/images/compress';
import { ForwardDialog } from '@/features/chat/forward-dialog';
import { GroupInfoPanel, type GroupInfoActions } from '@/features/chat/group-info-panel';
import { ThreadInfoPanel } from '@/features/chat/thread-info-panel';
import { VoiceRecorderButton } from '@/features/chat/voice-recorder-button';
import { useMediaQuery } from '@/hooks/use-media-query';
import {
  extractMentionEntries,
  extractMentionIds,
  resolveMentionEntries,
  splitMentions,
  stripMentionTokens,
  type MentionEntry,
} from '@/features/chat/mentions';
import type {
  ChatAttachment,
  ChatMessage,
  ChatPerson,
  ConversationMessagesPage,
  ConversationSummary,
  GroupInfo,
  GroupMember,
  MessageReactionSummary,
  MessageReceipt,
  ReplyPreview,
  ScheduledMessage,
} from '@/features/chat/queries';
import {
  isLocalMessage,
  localIdFor,
  newestCommittedAt,
  upsertMessage,
  upsertMessages,
} from '@/features/chat/message-merge';
import { markReadWhenVisible, tabIsBeingRead } from '@/features/chat/read-receipts';
import { ReceiptsDialog } from '@/features/chat/receipts-dialog';
import { ScheduleDialog } from '@/features/chat/schedule-dialog';
import { TemplatePicker, type TemplateActions } from '@/features/chat/template-picker';
import * as outbox from '@/features/chat/outbox';
import { useCatchUp } from '@/features/chat/use-catch-up';
import { useMessagesChannel } from '@/features/chat/use-messages-channel';
import { useReactionsChannel } from '@/features/chat/use-reactions-channel';
import { useOnlineProfiles } from '@/features/chat/presence-provider';
import { useTypingChannel } from '@/features/chat/use-typing-channel';

/** `@[Name](id)` immediately before the caret, if the caret is inside one being typed — index of the '@', or null. */
function findMentionStart(text: string, caret: number): number | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at === -1) return null;
  if (at > 0 && !/\s/.test(before[at - 1])) return null;
  if (/\s/.test(before.slice(at + 1))) return null;
  return at;
}

/** How close to the top a scroll has to be before "load more" fires. */
const LOAD_MORE_THRESHOLD_PX = 80;

/**
 * How close to the bottom still counts as "following the conversation".
 * Above it, an arriving message must not yank the viewport away from the
 * history the reader is in the middle of — it raises the jump-to-latest pill
 * instead.
 */
const FOLLOW_THRESHOLD_PX = 120;

/**
 * What "compress" means for a picture in a message.
 *
 * Not the ID-card presets (`COMPRESSION_PRESETS`) — those cap at 900px and
 * 180KB because the result is printed at 25mm on a card. A photograph somebody
 * sends a parent is looked at, opened full-screen and sometimes zoomed, so the
 * long edge keeps enough detail for that and the ceiling is what a message is
 * worth downloading on a phone's data.
 */
const CHAT_IMAGE_COMPRESSION: CompressOptions = { maxEdge: 1800, maxBytes: 700 * 1024, quality: 0.86 };

/** Consecutive messages from one sender inside this gap render as one run. */
const GROUPING_WINDOW_MS = 5 * 60 * 1000;

/** Local-calendar-day identity — never `toISOString()`, which shifts the day either side of midnight in IST. */
function dayKeyOf(value: Date): string {
  return `${value.getFullYear()}-${value.getMonth()}-${value.getDate()}`;
}

/** "Today" / "Yesterday" / "12 Mar" — the divider that keeps a multi-day thread readable. */
function dayLabel(iso: string): string {
  const at = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (dayKeyOf(at) === dayKeyOf(today)) return 'Today';
  if (dayKeyOf(at) === dayKeyOf(yesterday)) return 'Yesterday';
  return at.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(at.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/**
 * Deterministic per-sender tint for a group thread's avatars and name labels.
 *
 * A group thread renders every incoming message the same emerald as the app's
 * accent, which makes a busy conversation read as one voice. Hashing the
 * sender id means the same colleague is the same colour in every thread and
 * across reloads — no state, no palette assignment to store.
 */
const SENDER_TINTS = [
  { tile: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300', name: 'text-emerald-700 dark:text-emerald-300' },
  { tile: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300', name: 'text-blue-700 dark:text-blue-300' },
  { tile: 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300', name: 'text-purple-700 dark:text-purple-300' },
  { tile: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300', name: 'text-amber-700 dark:text-amber-300' },
  { tile: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300', name: 'text-rose-700 dark:text-rose-300' },
  { tile: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300', name: 'text-cyan-700 dark:text-cyan-300' },
] as const;

function senderTint(profileId: string): (typeof SENDER_TINTS)[number] {
  let hash = 0;
  for (let index = 0; index < profileId.length; index += 1) {
    hash = (hash * 31 + profileId.charCodeAt(index)) >>> 0;
  }
  return SENDER_TINTS[hash % SENDER_TINTS.length];
}

/** A send that came back refused, kept so its bubble can offer to try again. */
interface FailedSend {
  body: string | undefined;
  /** The file, still in memory — a retry re-uploads rather than asking for it again. */
  file: File | null;
  replyToId: string | undefined;
  reason: string;
  /**
   * The network was down, rather than the server saying no.
   *
   * The difference decides whether this retries itself: an outage heals and
   * the message should go the moment it does; a refusal ("you can't post in
   * this group") will refuse again for ever, and retrying it is a loop.
   */
  offline: boolean;
}

export interface ChatThreadActions extends GroupInfoActions {
  sendMessage: (input: unknown) => Promise<ActionResult<ChatMessage>>;
  loadOlderMessages: (
    conversationId: string,
    before: string,
  ) => Promise<ActionResult<ConversationMessagesPage>>;
  /** Everything said since a moment this tab already has — the reconnect catch-up. */
  loadNewerMessages: (
    conversationId: string,
    since: string,
  ) => Promise<ActionResult<ConversationMessagesPage>>;
  markConversationRead: (conversationId: string) => Promise<ActionResult<null>>;
  markConversationDelivered: (conversationId: string) => Promise<ActionResult<null>>;
  getMessageAttachments: (messageId: string) => Promise<ActionResult<ChatAttachment[]>>;
  listConversationAttachments: (conversationId: string) => Promise<ActionResult<ChatAttachment[]>>;
  getMessageReplyPreview: (replyToId: string) => Promise<ActionResult<ReplyPreview | null>>;
  editMessage: (input: unknown) => Promise<ActionResult<null>>;
  deleteMessageForEveryone: (messageId: string) => Promise<ActionResult<null>>;
  starMessage: (messageId: string) => Promise<ActionResult<null>>;
  unstarMessage: (messageId: string) => Promise<ActionResult<null>>;
  pinMessage: (conversationId: string, messageId: string) => Promise<ActionResult<null>>;
  unpinMessage: (conversationId: string, messageId: string) => Promise<ActionResult<null>>;
  listPinnedMessages: (conversationId: string) => Promise<ActionResult<ChatMessage[]>>;
  forwardMessage: (input: unknown) => Promise<ActionResult<ChatMessage>>;
  reactToMessage: (input: unknown) => Promise<ActionResult<null>>;
  removeReaction: (messageId: string) => Promise<ActionResult<null>>;
  getMessageReactions: (messageId: string) => Promise<ActionResult<MessageReactionSummary[]>>;
  reportMessage: (input: unknown) => Promise<ActionResult<null>>;
  blockProfile: (input: unknown) => Promise<ActionResult<null>>;
  unblockProfile: (profileId: string) => Promise<ActionResult<null>>;

  /* 0385 — the composer's other three doors. */
  scheduleMessage: (input: unknown) => Promise<ActionResult<ScheduledMessage[]>>;
  getMessageReceipts: (messageId: string) => Promise<ActionResult<MessageReceipt[]>>;
  listChatTemplates: TemplateActions['listChatTemplates'];
  saveChatTemplate: TemplateActions['saveChatTemplate'];
  deleteChatTemplate: TemplateActions['deleteChatTemplate'];
  noteTemplateUsed: TemplateActions['noteTemplateUsed'];
}

export interface ThreadConversation {
  id: string;
  kind: 'dm' | 'group';
  other: ChatPerson | null;
  group: GroupInfo | null;
}


/**
 * The picker is loaded when it is opened, not when the thread is.
 *
 * `ssr: false` because there is nothing to server-render inside a closed
 * popover, and rendering it would put the catalogue back in the server bundle
 * too. See `emoji-picker-surface.tsx` for why the wrapper exists at all.
 */
const EmojiPickerSurface = dynamic(
  () => import('@/features/chat/emoji-picker-surface').then((m) => m.EmojiPickerSurface),
  {
    ssr: false,
    // The picker's own fixed geometry, so the popover does not resize under
    // the pointer when the chunk lands.
    loading: () => <div className="h-[360px] w-[300px]" aria-busy="true" />,
  },
);

export function ChatThread({
  conversation,
  schoolId,
  currentProfileId,
  initialMessages,
  initialHasMore,
  conversations,
  actions,
  isOtherBlocked,
  onBlockedChange,
  muted,
  onToggleMute,
  onBack,
  canSchedule = true,
  canRecordVoice = true,
  canUseSavedReplies = true,
  canBlock = true,
  contactLabel,
  onScheduledChange,
}: {
  conversation: ThreadConversation;
  schoolId: string;
  currentProfileId: string;
  initialMessages: ChatMessage[];
  initialHasMore: boolean;
  /** The caller's own conversation list — the forward dialog's target picker reuses it rather than refetching. */
  conversations: ConversationSummary[];
  actions: ChatThreadActions;
  /** Whether the caller has blocked `conversation.other` — meaningless for a group, always false there. */
  isOtherBlocked: boolean;
  onBlockedChange: (profileId: string, blocked: boolean) => void;
  /** This conversation's own mute state — owned by `ChatWorkspace`'s conversation list, not duplicated here. */
  muted: boolean;
  onToggleMute: () => void;
  /** Deselects the conversation — the only way back to the list below `md`, where the two panes take turns. */
  onBack: () => void;
  /** Send-later — the clock in the composer and the dialog behind it. Off in the parent portal; see `ChatWorkspace`. */
  canSchedule?: boolean;
  /** The composer's microphone. Off in the parent portal; see `ChatWorkspace`. */
  canRecordVoice?: boolean;
  /** The composer's saved replies. Off in the parent portal; see `ChatWorkspace`. */
  canUseSavedReplies?: boolean;
  /** Whether the caller may block the other side. Off in the parent portal; see `ChatWorkspace` for why. */
  canBlock?: boolean;
  /**
   * Who the other side IS to this reader — "Class teacher · LKG A".
   *
   * Supplied by the parent portal from 0404's directory and absent everywhere
   * else, so the staff desk and the student portal keep the header they have.
   * It replaces the role word in the subtitle because "Staff" is true of
   * everybody in the building and answers nothing: a family with three threads
   * could not tell which one was the class teacher.
   */
  contactLabel?: string;
  /** Something was queued for later — the list pane owns the badge that counts them. */
  onScheduledChange?: () => void;
}) {
  const conversationId = conversation.id;
  const isGroup = conversation.kind === 'group';
  // `lg` is the same breakpoint the info column uses — see where it renders.
  const isLargeScreen = useMediaQuery('(min-width: 1024px)');
  const isAdminsOnly = isGroup && conversation.group?.sendPolicy === 'admins_only';

  const [messages, setMessages] = useState(initialMessages);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [input, setInput] = useState('');
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  /**
   * The picture as it was picked, kept while a compressed copy is the one
   * attached — so "actually, send the original" is one click and not a second
   * trip to the file picker.
   */
  const [pendingOriginal, setPendingOriginal] = useState<File | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [infoOpen, setInfoOpen] = useState(false);
  const [groupSettingsOpen, setGroupSettingsOpen] = useState(false);
  const [memberNames, setMemberNames] = useState<Map<string, string>>(new Map());
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  const [isCurrentUserAdmin, setIsCurrentUserAdmin] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [pinnedMessages, setPinnedMessages] = useState<ChatMessage[]>([]);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [forwardTarget, setForwardTarget] = useState<ChatMessage | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null);
  const [reportTarget, setReportTarget] = useState<ChatMessage | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  /** `{ name, id }` for every person mentioned in the current draft — the textarea only ever shows plain `@Name`, so this is what lets send/edit reconstruct `@[Name](id)` tokens (see mentions.ts). */
  const [mentionEntries, setMentionEntries] = useState<MentionEntry[]>([]);
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [reactingTo, setReactingTo] = useState<string | null>(null);
  /**
   * Sends that did not land, by the client token their bubble carries.
   *
   * The bubble stays on screen and turns into a retry rather than the message
   * being thrown back into the composer. A failed send used to restore the
   * draft, which quietly destroyed whatever had been typed in the meantime —
   * and the composer is no longer blocked during a send, so there usually IS
   * something in the meantime now.
   */
  const [failedSends, setFailedSends] = useState<Map<string, FailedSend>>(new Map());
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [receiptsFor, setReceiptsFor] = useState<string | null>(null);
  /** The browser's own answer, mirrored into state so the composer can say so. */
  const [online, setOnline] = useState(true);
  /**
   * The saved replies, loaded only once somebody types a `/`.
   *
   * Not on mount: most messages are not a template, and fetching the whole
   * list for every thread opened would be a round trip nobody asked for.
   */
  const [shortcutTemplates, setShortcutTemplates] = useState<{ shortcut: string | null; body: string }[] | null>(null);

  /**
   * The current list, for callbacks that outlive the render they were made in
   * — the catch-up fires from a socket event and an event listener, and
   * closing over `messages` there would resume from wherever the thread was
   * when the channel was opened.
   */
  const messagesRef = useRef(initialMessages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const pendingScrollAdjust = useRef<number | null>(null);
  /** Whether the viewport is parked at the newest message — see FOLLOW_THRESHOLD_PX. */
  const atBottomRef = useRef(true);
  /** Newest message already on screen, so a prepend of older history is told apart from an append. */
  const lastMessageIdRef = useRef<string | null>(null);
  const [unseenCount, setUnseenCount] = useState(0);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  /**
   * Ids this tab appended itself from a confirmed send. The Realtime echo of
   * our own INSERT routinely beats the server action's return (the action
   * still has an awaited push-notification round trip to make after the row
   * commits), so "this message is mine" is NOT enough to conclude it is
   * already on screen complete — only "this tab put it there" is.
   */
  const locallySentIdsRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const onlineProfiles = useOnlineProfiles();
  const isOnline = conversation.other ? onlineProfiles.has(conversation.other.id) : false;
  const { otherTyping, notifyTyping } = useTypingChannel(conversationId, currentProfileId);
  const { resolvedTheme } = useTheme();

  const mentionCandidates = mention
    ? groupMembers
        .filter((m) => m.id !== currentProfileId && m.fullName.toLowerCase().includes(mention.query.toLowerCase()))
        .slice(0, 6)
    : [];

  // A fresh object URL per pending file, revoked on change/unmount — the
  // audio preview in the composer needs a stable src, and creating one
  // directly in JSX on every render would leak a URL per render.
  const [pendingFileUrl, setPendingFileUrl] = useState<string | null>(null);
  const [, startUrlTransition] = useTransition();
  useEffect(() => {
    // Nothing to revoke/create — rendering already guards on `pendingFile`
    // being truthy, so a stale (revoked) url left in state when it goes back
    // to null is never read. The update itself goes through its own
    // transition (a second, unused pending flag) rather than the composer's
    // `pending` — sharing that one would flash the Send button disabled every
    // time a file is attached.
    if (!pendingFile) return;
    const url = URL.createObjectURL(pendingFile);
    startUrlTransition(() => setPendingFileUrl(url));
    return () => URL.revokeObjectURL(url);
  }, [pendingFile]);

  function refreshPinned() {
    actions.listPinnedMessages(conversationId).then((result) => {
      if (result.ok) setPinnedMessages(result.data);
    });
  }

  // `memberNames` is only ever populated for a group thread (see the effect
  // below) — a dm has exactly one other person, already known from
  // `conversation.other`, so falling through to `memberNames.get(...) ??
  // 'Unknown'` for a dm's reply-preview/pin-list sender always missed and
  // showed "Unknown" instead of that person's actual name.
  function senderDisplayName(senderId: string): string {
    if (senderId === currentProfileId) return 'You';
    if (isGroup) return memberNames.get(senderId) ?? 'Unknown';
    return conversation.other?.fullName ?? 'Unknown';
  }

  useEffect(() => {
    refreshPinned();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // A message from the other side has arrived on screen — ack it.
  //
  // `markReadWhenVisible`, not a bare call: this used to stamp read the moment
  // the component mounted, and a chat tab restored into the BACKGROUND by a
  // browser relaunch mounts the first conversation without anybody seeing it.
  // The sender would be shown a read tick for a message nobody had looked at.
  // Skipping the ack outright is not an option here — nothing else would ever
  // stamp it and the badge would stick — so it waits for the tab instead. See
  // `read-receipts.ts` for what the two ticks are each allowed to claim.
  useEffect(() => {
    const stopWaiting = markReadWhenVisible(() => {
      actions.markConversationRead(conversationId);
    });
    return stopWaiting;
    // Only on mount / conversation switch: the parent remounts this component
    // with a fresh `key` per conversation, so this never needs to re-run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Group threads show a sender name above each bubble that isn't mine — a
  // dm never needs one, there's only ever one other person.
  useEffect(() => {
    if (!isGroup) return;
    actions.getGroupMembers(conversationId).then((result) => {
      if (!result.ok) return;
      setGroupMembers(result.data);
      setMemberNames(new Map(result.data.map((m) => [m.id, m.fullName])));
      setIsCurrentUserAdmin(result.data.some((m) => m.id === currentProfileId && m.memberRole === 'admin'));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGroup, conversationId]);

  function refreshMessageReactions(messageId: string) {
    actions.getMessageReactions(messageId).then((result) => {
      if (!result.ok) return;
      setMessages((previous) => previous.map((m) => (m.id === messageId ? { ...m, reactions: result.data } : m)));
    });
  }

  useReactionsChannel(conversationId, {
    onUpsert: (row) => refreshMessageReactions(row.message_id),
    onDelete: (row) => refreshMessageReactions(row.message_id),
  });

  // Instant feedback for the caller's own click — reconciled a moment later
  // by the reactions-channel round trip above, same "optimistic, then
  // server-confirmed" shape as `handleToggleStar`.
  function applyReactionLocally(messageId: string, emoji: string | null) {
    setMessages((previous) =>
      previous.map((m) => {
        if (m.id !== messageId) return m;
        const withoutMine = m.reactions
          .map((r) => (r.mine ? { ...r, count: r.count - 1, mine: false } : r))
          .filter((r) => r.count > 0);
        if (!emoji) return { ...m, reactions: withoutMine };
        const existing = withoutMine.find((r) => r.emoji === emoji);
        const reactions = existing
          ? withoutMine.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, mine: true } : r))
          : [...withoutMine, { emoji, count: 1, mine: true }];
        return { ...m, reactions };
      }),
    );
  }

  async function handleReact(message: ChatMessage, emoji: string) {
    const alreadyMine = message.reactions.find((r) => r.mine)?.emoji === emoji;
    applyReactionLocally(message.id, alreadyMine ? null : emoji);
    const result = alreadyMine
      ? await actions.removeReaction(message.id)
      : await actions.reactToMessage({ messageId: message.id, emoji });
    if (!result.ok) notifyActionFailure(result);
  }

  function pickMention(person: GroupMember) {
    if (!mention) return;
    const end = mention.start + 1 + mention.query.length;
    // A parent's family label (0656) is how the list names them; an @mention
    // is written with their own name.
    const name = person.ownName ?? person.fullName;
    const display = `@${name}`;
    const next = input.slice(0, mention.start) + display + ' ' + input.slice(end);
    setInput(next);
    setMentionEntries((previous) => [...previous, { name, id: person.id }]);
    setMention(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const pos = mention.start + display.length + 1;
      el.setSelectionRange(pos, pos);
    });
  }

  /** Inserts an emoji at the caret (replacing any current selection) rather than always appending, so picking one mid-edit lands where the user was typing. */
  function insertEmoji(emoji: string) {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? input.length;
    const end = el?.selectionEnd ?? input.length;
    const next = input.slice(0, start) + emoji + input.slice(end);
    setInput(next);
    setComposerEmojiOpen(false);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  }

  /**
   * Ask for whatever was said while this tab was not listening.
   *
   * Realtime never replays: a socket that drops reconnects at the present, so
   * a thread left open on a sleeping laptop silently stops updating and only
   * catches up on a reload. This runs on the channel's own re-join and when
   * the tab or the network comes back (`useCatchUp` throttles the three so a
   * phone unlocking on a train does not fire all of them).
   */
  const catchUp = useCatchUp(() => {
    const since = newestCommittedAt(messagesRef.current);
    if (!since) return;
    void actions.loadNewerMessages(conversationId, since).then((result) => {
      if (!result.ok || result.data.messages.length === 0) return;
      setMessages((previous) => upsertMessages(previous, result.data.messages));
      if (!atBottomRef.current) {
        setUnseenCount((count) => count + result.data.messages.length);
        setShowJumpToLatest(true);
      }
      // Read only while somebody is looking at the tab — `tabIsBeingRead` is
      // the rule, and `read-receipts.ts` says why it is not optional.
      if (tabIsBeingRead()) actions.markConversationRead(conversationId);
    });
  });

  useMessagesChannel(conversationId, {
    onInsert: (message) => {
      // Put it on screen NOW, from the payload alone. The row Realtime
      // delivers is the whole message; only its attachments and the resolved
      // reply preview are missing, and those hydrate a moment later.
      //
      // This used to append someone else's message only once BOTH of those
      // round trips had resolved — so a live message was late by two server
      // actions, and if either promise rejected (nothing caught it) the
      // message was dropped for good and only appeared on a refresh, which is
      // exactly the "it doesn't update until I reload" symptom.
      //
      // `upsertMessage` is what makes this safe to call unconditionally: if
      // the row is already here — drawn optimistically by this tab, or
      // returned by the send action — the echo merges into it instead of
      // arriving twice or overwriting the parts it does not carry.
      setMessages((previous) =>
        upsertMessage(previous, {
          ...message,
          attachments: [],
          replyPreview: null,
          isStarredByMe: false,
          reactions: [],
        }),
      );

      // Already appended complete by this tab's own `handleSend` — nothing
      // left to fetch, and no receipt to send ourselves.
      if (locallySentIdsRef.current.has(message.id)) return;

      const isMine = message.sender_id === currentProfileId;
      if (!isMine) {
        // Delivered is unconditional — it reached this device, which is all it
        // claims. Read is not: see `read-receipts.ts`.
        actions.markConversationDelivered(conversationId);
        if (tabIsBeingRead()) actions.markConversationRead(conversationId);
      }

      // Fill in what the payload could not carry, in place.
      void Promise.all([
        actions.getMessageAttachments(message.id),
        message.reply_to_id ? actions.getMessageReplyPreview(message.reply_to_id) : Promise.resolve(null),
      ])
        .then(([attachmentsResult, replyResult]) => {
          const attachments = attachmentsResult.ok ? attachmentsResult.data : [];
          const replyPreview = replyResult && replyResult.ok ? replyResult.data : null;
          if (attachments.length === 0 && replyPreview === null) return;
          setMessages((previous) =>
            previous.map((m) => (m.id === message.id ? { ...m, attachments, replyPreview } : m)),
          );
        })
        .catch((error) => {
          // The message itself is already on screen — this only costs it its
          // attachment chips and reply quote.
          console.warn('[chat] could not hydrate an incoming message', error);
        });
    },
    onUpdate: (message) => {
      setMessages((previous) =>
        previous.map((m) => (m.id === message.id ? { ...m, ...message } : m)),
      );
      // An edit, a read tick, a takedown — and the link preview, which the
      // send action now fills in AFTER it has returned, so this UPDATE is how
      // the sender's own tab receives it too.
      // Most updates (read/delivered ticks, edits) have nothing to do with
      // pinning — only refetch the pinned strip when this message's pin
      // state plausibly changed.
      setPinnedMessages((previous) => {
        const wasPinned = previous.some((m) => m.id === message.id);
        if (wasPinned || message.pinned_at !== null) refreshPinned();
        return previous;
      });
    },
    onReconnect: () => catchUp(),
  });

  function jumpToLatest() {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
    setUnseenCount(0);
    setShowJumpToLatest(false);
  }

  // Follow the newest message — but only when the reader is actually at the
  // bottom. Keyed on the newest message's IDENTITY rather than on
  // `messages.length`: prepending older history also grows the list, and the
  // `pendingScrollAdjust` guard cannot catch that case because the layout
  // effect below has already cleared the ref by the time a passive effect
  // runs (layout effects all fire first). Comparing ids instead makes a
  // prepend simply not an append, which is what the guard was reaching for.
  useEffect(() => {
    const el = viewportRef.current;
    const newest = messages.length > 0 ? messages[messages.length - 1] : null;
    const firstPaint = lastMessageIdRef.current === null;
    const appended = newest !== null && newest.id !== lastMessageIdRef.current;
    lastMessageIdRef.current = newest?.id ?? null;
    if (!el || !appended) return;

    // My own message always wins the viewport back — I just pressed Send.
    if (firstPaint || atBottomRef.current || newest.sender_id === currentProfileId) {
      el.scrollTop = el.scrollHeight;
      atBottomRef.current = true;
      setUnseenCount(0);
      setShowJumpToLatest(false);
      return;
    }
    setUnseenCount((previous) => previous + 1);
    setShowJumpToLatest(true);
  }, [messages, currentProfileId]);

  // Prepending older history must not move what is currently on screen —
  // restore the exact scroll offset once the new rows have laid out.
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el || pendingScrollAdjust.current === null) return;
    el.scrollTop = el.scrollHeight - pendingScrollAdjust.current;
    pendingScrollAdjust.current = null;
  }, [messages]);

  // The pinned strip mounts only once its own fetch resolves, and takes ~29px
  // off the viewport as it does — after the scroll above has already run, so
  // the newest message ends up clipped by exactly that much on every load of a
  // thread that has a pin. Re-assert the bottom once it lands.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !atBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [pinnedMessages.length]);

  // Anything that changes the viewport's height — the window resizing, the
  // info panel opening, the composer growing to a second line — moves the
  // bottom out from under a reader who was sitting on it, which both clips the
  // newest message and strands the jump-to-latest pill. Stay pinned.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!atBottomRef.current) return;
      el.scrollTop = el.scrollHeight;
      setShowJumpToLatest(false);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  async function loadOlder() {
    if (!hasMore || loadingOlder || messages.length === 0) return;
    const el = viewportRef.current;
    setLoadingOlder(true);
    const result = await actions.loadOlderMessages(conversationId, messages[0].created_at);
    if (result.ok) {
      if (el) pendingScrollAdjust.current = el.scrollHeight;
      setMessages((previous) => [...result.data.messages, ...previous]);
      setHasMore(result.data.hasMore);
    }
    setLoadingOlder(false);
  }

  function onScroll() {
    const el = viewportRef.current;
    if (!el) return;
    if (el.scrollTop < LOAD_MORE_THRESHOLD_PX) loadOlder();
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_THRESHOLD_PX;
    atBottomRef.current = atBottom;
    if (atBottom) {
      setUnseenCount(0);
      setShowJumpToLatest(false);
    } else {
      setShowJumpToLatest(true);
    }
  }

  function pickFile() {
    fileInputRef.current?.click();
  }

  function onFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > MAX_ATTACHMENT_BYTES) {
      // Named, with both numbers: "too large" leaves somebody guessing whether
      // trimming a page off the PDF would be enough.
      toast.error(
        `${file.name} is ${formatBytes(file.size)} — the limit is ${MAX_ATTACHMENT_LABEL}.`,
      );
      return;
    }
    if (!(ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.type)) {
      toast.error(`${file.name} isn't a supported file type.`);
      return;
    }
    setPendingOriginal(null);
    setPendingFile(file);
  }

  /** Whether the pending attachment is a picture big enough to be worth shrinking. */
  const canCompressPending =
    pendingFile !== null &&
    pendingOriginal === null &&
    pendingFile.type.startsWith('image/') &&
    pendingFile.size > COMPRESS_SUGGEST_BYTES;

  /**
   * Shrink the pending picture, in the browser, before it goes anywhere.
   *
   * Offered rather than done: a school sometimes means to send the full-size
   * original — a scan of a signed form, a photograph of an injury for a
   * medical record — and silently re-encoding that would be destroying
   * evidence to save a few seconds. So the button says what it will cost in
   * quality by showing what it saved in bytes, and the original stays one
   * click away until the message is sent.
   */
  async function compressPendingFile() {
    const file = pendingFile;
    if (!file || compressing) return;

    setCompressing(true);
    try {
      const result = await compressImage(file, CHAT_IMAGE_COMPRESSION);

      // Compression that gains nothing is worse than none: it costs the
      // original's quality for no saving. A picture already small, or already
      // efficiently encoded, is left exactly as it was.
      if (result.blob.size >= file.size) {
        toast.info(`${file.name} is already about as small as it gets.`);
        return;
      }

      const renamed = file.name.replace(/\.[^.]+$/, '') + '.jpg';
      setPendingOriginal(file);
      setPendingFile(new File([result.blob], renamed, { type: 'image/jpeg' }));
      toast.success(`Shrunk to ${formatBytes(result.blob.size)}, from ${formatBytes(file.size)}.`);
    } catch {
      // A HEIC off an iPhone outside Safari is the usual one: the browser
      // cannot decode it at all. The original is still attached and still
      // sendable, so this is a note, not a failure.
      toast.error('This browser could not read that image. It will be sent as it is.');
    } finally {
      setCompressing(false);
    }
  }

  /** Put the picked file back, exactly as it came off the camera. */
  function restoreOriginalFile() {
    if (!pendingOriginal) return;
    setPendingFile(pendingOriginal);
    setPendingOriginal(null);
  }

  async function handleEditSubmit() {
    const target = editingMessage;
    const display = input.trim();
    if (!target || !display || pending) return;
    const body = resolveMentionEntries(display, mentionEntries);

    setInput('');
    setMentionEntries([]);
    setEditingMessage(null);

    startTransition(async () => {
      const result = await actions.editMessage({ messageId: target.id, body });
      if (!result.ok) {
        notifyActionFailure(result);
        setInput(display);
        setMentionEntries(extractMentionEntries(body));
        setEditingMessage(target);
        return;
      }
      setMessages((previous) =>
        previous.map((m) => (m.id === target.id ? { ...m, body, edited_at: new Date().toISOString() } : m)),
      );
    });
  }

  /**
   * Send.
   *
   * ── Why the message is drawn before it exists ──────────────────────────────
   * The old shape was: disable the composer, await the action, append what it
   * returns. Against the live project that awaited call measured seconds, not
   * milliseconds — the row itself committed in ~500ms and then the action sat
   * waiting on push delivery — and for all of it the sender watched an empty
   * thread with a dead Send button. The server tail has been moved off the
   * critical path (see `insertMessage`), but the honest fix is not to wait at
   * all: the message appears the instant it is typed, carrying a token the
   * committed row will come back with, and the composer is free immediately.
   *
   * Nothing is trusted about that bubble. It shows a clock until the database
   * confirms it, and if the send is refused it stays put and offers to try
   * again rather than silently reappearing in a composer the sender has
   * already typed the next sentence into.
   */
  async function handleSend() {
    if (editingMessage) return handleEditSubmit();

    const typed = input.trim();
    // `/fees` becomes the fee reminder before anything else looks at it, so
    // mentions inside a template still resolve and the outbox queues the real
    // sentence rather than the shorthand.
    const display = expandShortcut(typed) ?? typed;
    if (!display && !pendingFile) return;
    const body = resolveMentionEntries(display, mentionEntries);

    const file = pendingFile;
    const replyToId = replyingTo?.id;

    setInput('');
    setMentionEntries([]);
    setPendingFile(null);
    setPendingOriginal(null);
    setReplyingTo(null);
    setMention(null);

    void deliver({ body: body || undefined, file, replyToId, clientToken: crypto.randomUUID() });
  }

  /**
   * One attempt at getting a message to the server, from the optimistic bubble
   * through the upload to the confirmed row.
   *
   * Separate from `handleSend` because a retry needs exactly this and none of
   * the composer handling — and because a retry must reuse the SAME
   * `clientToken`. That is what makes it safe: if the first attempt actually
   * landed and only the response was lost, the second is answered with the
   * message that already exists (0383's unique index) instead of posting the
   * sentence twice.
   */
  async function deliver({
    body,
    file,
    replyToId,
    clientToken,
  }: {
    body: string | undefined;
    file: File | null;
    replyToId: string | undefined;
    clientToken: string;
  }) {
    const localId = localIdFor(clientToken);

    setFailedSends((previous) => {
      if (!previous.has(clientToken)) return previous;
      const next = new Map(previous);
      next.delete(clientToken);
      return next;
    });

    // The bubble, now. A local object URL for an image or a voice note means
    // the preview is on screen before the upload has even started — the file
    // is already in this browser, and re-fetching it from storage to show
    // something the sender just picked is a round trip for nothing.
    setMessages((previous) =>
      upsertMessage(previous, {
        id: localId,
        school_id: schoolId,
        conversation_id: conversationId,
        sender_id: currentProfileId,
        body: body ?? null,
        created_at: new Date().toISOString(),
        delivered_at: null,
        read_at: null,
        reply_to_id: replyToId ?? null,
        is_forwarded: false,
        edited_at: null,
        deleted_at: null,
        pinned_at: null,
        pinned_by: null,
        link_preview: null,
        client_token: clientToken,
        is_monitor_note: false,
        attachments: file
          ? [
              {
                id: localId,
                fileName: file.name,
                mimeType: file.type,
                sizeBytes: file.size,
                url: URL.createObjectURL(file),
                downloadUrl: null,
              },
            ]
          : [],
        replyPreview: replyingTo && replyingTo.id === replyToId
          ? {
              id: replyingTo.id,
              senderId: replyingTo.sender_id,
              body: replyingTo.body,
              deletedAt: replyingTo.deleted_at,
            }
          : null,
        isStarredByMe: false,
        reactions: [],
      }),
    );

    // Queued on this device before it is attempted, so the sentence survives a
    // reload, a crash or a tab closed in frustration. Text only — a File
    // cannot be serialised, and silently dropping the attachment while keeping
    // the caption would be worse than not queueing at all.
    if (!file && body) {
      outbox.enqueue({ clientToken, conversationId, body, replyToId });
    }

    function markFailed(reason: string, offline = false) {
      setFailedSends((previous) => new Map(previous).set(clientToken, { body, file, replyToId, reason, offline }));
      // An outage is not news — the composer already says so, once, for all of
      // them. A refusal is, and the reason is the only place it is said.
      if (!offline) toast.error(reason);
    }

    let attachment: { storagePath: string; fileName: string; mimeType: string; sizeBytes: number } | undefined;

    if (file) {
      const supabase = createClient();
      const ext = file.name.includes('.') ? file.name.split('.').pop() : 'bin';
      const path = `${schoolId}/${conversationId}/${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from('chat-attachments')
        .upload(path, file, { contentType: file.type });

      if (uploadError) {
        markFailed(`Upload failed: ${uploadError.message}`, !outbox.isOnline());
        return;
      }
      attachment = { storagePath: path, fileName: file.name, mimeType: file.type, sizeBytes: file.size };
    }

    let result: ActionResult<ChatMessage>;
    try {
      result = await actions.sendMessage({
        conversationId,
        body,
        attachment,
        replyToId,
        clientToken,
      });
    } catch {
      // A server action that THREW rather than returning a refusal is a
      // transport failure — the request never got an answer. That is the
      // outage case, and it is the one worth retrying by itself.
      markFailed('Waiting for the network…', true);
      return;
    }

    if (!result.ok) {
      markFailed(result.error, !outbox.isOnline());
      return;
    }

    // MERGED over whatever is on screen, not appended: by now the row is very
    // often already here — this tab's own optimistic bubble, and usually the
    // Realtime echo on top of it, which carries the `messages` row alone. A
    // plain replace would strand the voice note or file; a plain "already
    // there" bail would too (see realtime-echo-beats-the-action).
    const sent = result.data;
    locallySentIdsRef.current.add(sent.id);
    outbox.dequeue(clientToken);
    setFailedSends((previous) => {
      if (!previous.has(clientToken)) return previous;
      const next = new Map(previous);
      next.delete(clientToken);
      return next;
    });
    setMessages((previous) => upsertMessage(previous, sent));
  }

  /** Try a refused send again, under its original token so a message that did land is not posted twice. */
  function retrySend(clientToken: string) {
    const failed = failedSends.get(clientToken);
    if (!failed) return;
    void deliver({ ...failed, clientToken });
  }

  /** Give up on a refused send and take its bubble off the thread. */
  function discardSend(clientToken: string) {
    outbox.dequeue(clientToken);
    setFailedSends((previous) => {
      const next = new Map(previous);
      next.delete(clientToken);
      return next;
    });
    setMessages((previous) => previous.filter((m) => m.id !== localIdFor(clientToken)));
  }

  /**
   * Replay everything this device is still holding for this conversation.
   *
   * Runs once when the thread opens (picking up whatever a previous session
   * left behind) and again whenever the network comes back. Every entry goes
   * under its ORIGINAL token, so a message that actually landed while the
   * response was being lost is answered with the row that already exists
   * rather than posted twice.
   */
  function flushOutbox() {
    for (const entry of outbox.pendingFor(conversationId)) {
      void deliver({
        body: entry.body,
        file: null,
        replyToId: entry.replyToId,
        clientToken: entry.clientToken,
      });
    }
  }

  // The composer's own network state, and the trigger for the flush. `online`
  // is only ever used to EXPLAIN a failure and to decide when to try again —
  // never as permission to send, because `navigator.onLine` reports true for a
  // wifi network with no route to anywhere.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- `navigator.onLine` cannot be read while rendering on the server, so the composer's "you are offline" strip has to be corrected once, after hydration, exactly like the phone's start-on-the-list default in ChatWorkspace.
    setOnline(outbox.isOnline());
    const goOnline = () => {
      setOnline(true);
      flushOutbox();
    };
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
    // Re-armed per conversation: the flush is scoped to the open thread.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // Whatever a previous session left unsent, on the way back in.
  useEffect(() => {
    if (outbox.pendingFor(conversationId).length > 0) flushOutbox();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  /**
   * A `/shortcut` typed on its own, swapped for the template it names.
   *
   * Only when it is the WHOLE message: "/fees" means the fee reminder, but
   * "check /fees for the amount" is a sentence about a URL and expanding it
   * there would rewrite what somebody wrote.
   */
  function expandShortcut(value: string): string | null {
    const match = value.trim().match(/^\/([a-zA-Z0-9_-]+)$/);
    if (!match || !shortcutTemplates) return null;
    const found = shortcutTemplates.find((t) => t.shortcut === match[1].toLowerCase());
    return found ? found.body : null;
  }

  /** Fetched the first time a `/` appears, so the expansion above has something to look in. */
  function ensureShortcutTemplates() {
    if (shortcutTemplates !== null) return;
    setShortcutTemplates([]);
    void actions.listChatTemplates().then((result) => {
      if (result.ok) setShortcutTemplates(result.data.map((t) => ({ shortcut: t.shortcut, body: t.body })));
    });
  }

  function insertTemplate(body: string) {
    setTemplatesOpen(false);
    setInput((previous) => (previous.trim() ? `${previous.trimEnd()} ${body}` : body));
    requestAnimationFrame(() => textareaRef.current?.focus());
  }

  const queuedCount = [...failedSends.values()].filter((entry) => entry.offline).length;

  function startEdit(message: ChatMessage) {
    setReplyingTo(null);
    setEditingMessage(message);
    setInput(stripMentionTokens(message.body));
    setMentionEntries(extractMentionEntries(message.body));
  }

  function cancelEdit() {
    setEditingMessage(null);
    setInput('');
    setMentionEntries([]);
  }

  function startReply(message: ChatMessage) {
    setEditingMessage(null);
    setReplyingTo(message);
  }

  async function handleToggleStar(message: ChatMessage) {
    const next = !message.isStarredByMe;
    setMessages((previous) => previous.map((m) => (m.id === message.id ? { ...m, isStarredByMe: next } : m)));
    const result = next ? await actions.starMessage(message.id) : await actions.unstarMessage(message.id);
    if (!result.ok) {
      notifyActionFailure(result);
      setMessages((previous) => previous.map((m) => (m.id === message.id ? { ...m, isStarredByMe: !next } : m)));
    }
  }

  async function handleTogglePin(message: ChatMessage) {
    const result = message.pinned_at
      ? await actions.unpinMessage(conversationId, message.id)
      : await actions.pinMessage(conversationId, message.id);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    refreshPinned();
  }

  async function handleDeleteConfirmed() {
    if (!deleteTarget) return;
    const result = await actions.deleteMessageForEveryone(deleteTarget.id);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    setMessages((previous) =>
      previous.map((m) =>
        m.id === deleteTarget.id
          ? { ...m, body: null, deleted_at: new Date().toISOString(), attachments: [], pinned_at: null, pinned_by: null }
          : m,
      ),
    );
    setDeleteTarget(null);
  }

  async function handleReportConfirmed() {
    if (!reportTarget) return;
    if (!reportReason.trim()) {
      toast.error('Give a reason');
      return;
    }
    const result = await actions.reportMessage({
      messageId: reportTarget.id,
      conversationId,
      reason: reportReason.trim(),
    });
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    toast.success('Reported for review.');
    setReportTarget(null);
    setReportReason('');
  }

  async function handleBlockConfirmed() {
    if (!conversation.other) return;
    const result = await actions.blockProfile({ profileId: conversation.other.id });
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    toast.success(`${conversation.other.fullName} can no longer message you, and you can't message them.`);
    setBlockConfirmOpen(false);
    onBlockedChange(conversation.other.id, true);
  }

  async function handleUnblock() {
    if (!conversation.other) return;
    const result = await actions.unblockProfile(conversation.other.id);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    toast.success(`${conversation.other.fullName} is unblocked.`);
    onBlockedChange(conversation.other.id, false);
  }

  // One panel, rendered in whichever container the width can hold — built once
  // here so the column and the sheet cannot drift apart.
  const infoPanel = (
    <ThreadInfoPanel
      kind={conversation.kind}
      other={conversation.other}
      group={conversation.group}
      isOnline={isOnline}
      muted={muted}
      onToggleMute={onToggleMute}
      isOtherBlocked={isOtherBlocked}
      canBlock={canBlock}
      onBlock={() => setBlockConfirmOpen(true)}
      onUnblock={handleUnblock}
      onManageGroup={() => setGroupSettingsOpen(true)}
      messages={messages}
      conversationId={conversationId}
      listConversationAttachments={actions.listConversationAttachments}
      onClose={() => setInfoOpen(false)}
    />
  );

  const headerTitle = isGroup ? (conversation.group?.name ?? 'Group') : (conversation.other?.fullName ?? 'Unknown');
  const canSend = !isGroup || conversation.group?.sendPolicy === 'everyone' || isCurrentUserAdmin; // admins_only still lets an admin post; RLS is the real gate either way

  return (
    <div className="flex h-full w-full min-w-0 gap-3">
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden rounded-none border border-border/80 bg-card shadow-xs">
      <div className="flex shrink-0 items-center gap-3 border-b border-border/80 px-5 py-3.5">
        <Button
          variant="ghost"
          size="icon"
          className="-ml-1 shrink-0 md:hidden"
          onClick={onBack}
          aria-label="Back to conversations"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </Button>
        <div className="relative shrink-0">
          <div
            className={cn(
              'flex size-11 items-center justify-center overflow-hidden rounded-xl text-sm font-extrabold',
              isGroup
                ? HEADER_TILE[conversation.group?.groupKind ?? 'custom']
                : 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60',
            )}
          >
            {isGroup ? (
              conversation.group?.iconUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={conversation.group.iconUrl} alt="" className="size-full object-cover" />
              ) : (
                <GroupAvatarIcon groupKind={conversation.group?.groupKind} />
              )
            ) : (
              headerTitle.slice(0, 1).toUpperCase()
            )}
          </div>
          {!isGroup && isOnline && (
            <span className="absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-card bg-emerald-500" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-extrabold">{headerTitle}</p>
          <p className="truncate text-[11px] font-semibold text-muted-foreground">
            {otherTyping ? (
              <span className="text-primary-strong">{isGroup ? 'Someone is typing…' : 'typing…'}</span>
            ) : isGroup ? (
              `${conversation.group?.memberCount ?? 0} members`
            ) : contactLabel ? (
              /* Identity beats presence for a family. The avatar already
                 carries a green dot when the other side is online, so the
                 line it was spending said "Last seen 7 weeks ago" on a thread
                 about a fee — true, and not what the reader needed.

                 NOT `capitalize`: CSS title-cases every word, which would
                 render the server's sentence as "Class Teacher · LKG A". The
                 contact picker learned the same thing — it is a sentence the
                 server wrote, not a role slug. */
              contactLabel
            ) : isOnline ? (
              'Online'
            ) : conversation.other?.lastSeenAt ? (
              `Last seen ${formatRelative(conversation.other.lastSeenAt)}`
            ) : (
              <span className="capitalize">{conversation.other?.role}</span>
            )}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setInfoOpen((open) => !open)}
          aria-label={isGroup ? 'Group info' : 'Contact info'}
        >
          <Info className="size-4" aria-hidden />
        </Button>
        {/* Block/unblock is this menu's only content, so `canBlock` hides the
            trigger too — a kebab that opens onto nothing is worse than no
            kebab. Anything added here later must move this guard inwards. */}
        {canBlock && !isGroup && conversation.other && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="More options">
                <MoreVertical className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {isOtherBlocked ? (
                <DropdownMenuItem onSelect={handleUnblock}>
                  <Ban className="size-4" aria-hidden />
                  Unblock {conversation.other.fullName}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem variant="destructive" onSelect={() => setBlockConfirmOpen(true)}>
                  <Ban className="size-4" aria-hidden />
                  Block {conversation.other.fullName}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {pinnedMessages.length > 0 && (
        <Popover open={pinnedOpen} onOpenChange={setPinnedOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex shrink-0 items-center gap-2 border-b border-emerald-200/70 bg-emerald-50/60 px-5 py-2 text-[11px] font-bold text-emerald-800 transition-colors hover:bg-emerald-100/70 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-950/50"
            >
              <Pin className="size-3.5" aria-hidden />
              {pinnedMessages.length} pinned message{pinnedMessages.length === 1 ? '' : 's'}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80">
            <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
              {pinnedMessages.map((pinned) => (
                <li key={pinned.id} className="flex items-start justify-between gap-2 border-b border-border pb-2 last:border-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-muted-foreground">
                      {senderDisplayName(pinned.sender_id)}
                    </p>
                    <p className="truncate">
                      {stripMentionTokens(pinned.body) || (pinned.attachments.length > 0 ? '📎 Attachment' : '')}
                    </p>
                  </div>
                  {(!isAdminsOnly || isCurrentUserAdmin) && (
                    <button
                      type="button"
                      onClick={() => handleTogglePin(pinned)}
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label="Unpin"
                    >
                      <PinOff className="size-3.5" aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={viewportRef} onScroll={onScroll} className="flex-1 overflow-x-hidden overflow-y-auto px-4 py-3">
        {/*
          `min-h-full justify-end` is what makes a short thread sit ON the
          composer instead of hanging from the top of a mostly-empty pane —
          the single most messenger-ish thing about the layout. Once the
          history is taller than the viewport the column simply grows past
          `min-h-full` and scrolls as before.
        */}
        <div className="flex min-h-full flex-col justify-end">
        {loadingOlder && (
          <div className="flex justify-center pb-2">
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
          </div>
        )}
        {!hasMore && messages.length > 0 && (
          <div className="flex justify-center pb-1">
            <span className="rounded-full bg-muted/70 px-3 py-1 text-[10px] font-bold tracking-wide text-muted-foreground uppercase">
              Start of conversation
            </span>
          </div>
        )}

        {messages.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 py-12 text-center">
            <div className="mb-1 flex size-14 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-100 text-emerald-600 dark:border-emerald-800 dark:bg-emerald-950/60">
              <Send className="size-6" aria-hidden />
            </div>
            <p className="text-sm font-extrabold">No messages yet</p>
            <p className="max-w-64 text-xs text-muted-foreground">
              {canSend
                ? `Say hello to ${headerTitle} — your message will appear here.`
                : 'Only admins can post in this group.'}
            </p>
          </div>
        )}

        <ul>
          {messages.map((message, index) => {
            const previousMessage = index > 0 ? messages[index - 1] : null;
            const startsNewDay =
              previousMessage === null ||
              dayKeyOf(new Date(previousMessage.created_at)) !== dayKeyOf(new Date(message.created_at));
            // A run is one sender talking without interruption inside the
            // grouping window — the repeated name above each bubble is what
            // makes a busy group thread hard to skim.
            const continuesRun =
              previousMessage !== null &&
              !startsNewDay &&
              previousMessage.sender_id === message.sender_id &&
              new Date(message.created_at).getTime() - new Date(previousMessage.created_at).getTime() <
                GROUPING_WINDOW_MS;
            const mine = message.sender_id === currentProfileId;
            const senderName = isGroup && !mine ? (memberNames.get(message.sender_id) ?? null) : null;
            const tint = senderTint(message.sender_id);
            const deleted = Boolean(message.deleted_at);
            // Still on its way, or refused — both are states only this tab
            // knows about, held against the token its bubble carries.
            const sending = isLocalMessage(message);
            const failedSend = message.client_token ? failedSends.get(message.client_token) : undefined;
            // Somebody watching this conversation who is not in it has spoken
            // (0383). Never rendered as an ordinary member's message: an
            // unexplained name in a private thread is worse than no oversight.
            const monitorNote = message.is_monitor_note;
            // The 15-minute edit window is enforced by `edit_message` (0122);
            // the menu item stays offered past it and the RPC's refusal
            // surfaces as a toast, same "server is the real gate" shape as
            // `canSend` below.
            const canEdit = mine && !deleted;
            const canPin = !isAdminsOnly || isCurrentUserAdmin;
            const mentionsMe = !mine && extractMentionIds(message.body).includes(currentProfileId);
            return (
              <Fragment key={message.id}>
                {startsNewDay && (
                  <li className="flex items-center gap-3 py-4" aria-hidden>
                    <span className="h-px flex-1 bg-border/70" />
                    <span className="rounded-full border border-border/80 bg-card px-3 py-1 text-[10px] font-bold tracking-wide text-muted-foreground uppercase shadow-xs">
                      {dayLabel(message.created_at)}
                    </span>
                    <span className="h-px flex-1 bg-border/70" />
                  </li>
                )}
              <li
                className={cn(
                  'group/message flex gap-2',
                  continuesRun ? 'mt-0.5' : 'mt-3 first:mt-0',
                  mine ? 'justify-end' : 'justify-start',
                )}
              >
                {isGroup && !mine && (
                  // A gutter, not just an avatar: the face goes on the first
                  // message of a run and an empty column of the same width
                  // under the rest, so every bubble in the run keeps one left
                  // edge instead of stepping in and out.
                  <div className="w-8 shrink-0">
                    {!continuesRun && (
                      <span
                        className={cn(
                          'flex size-8 items-center justify-center rounded-full text-[11px] font-extrabold',
                          tint.tile,
                        )}
                        aria-hidden
                      >
                        {(senderName ?? '?').slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                )}
                <div
                  className={cn(
                    // Capped in rem as well as in per cent: at 75% of a wide
                    // pane a bubble ran to ~110 characters, which reads as a
                    // document rather than as speech and flattened the
                    // left/right alignment that says who is talking.
                    'flex min-w-0 max-w-[min(92%,30rem)] items-end gap-1',
                    mine ? 'flex-row-reverse' : 'flex-row',
                  )}
                >
                  <div className="flex min-w-0 flex-col">
                  <div
                    className={cn(
                      'min-w-0 rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed shadow-xs transition-opacity',
                      monitorNote
                        ? 'rounded-bl-md border border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100'
                        : mine
                          ? 'rounded-br-md bg-gradient-to-br from-emerald-600 to-teal-700 text-primary-foreground'
                          : mentionsMe
                            ? 'rounded-bl-md border border-amber-300 bg-amber-50 text-foreground dark:border-amber-800 dark:bg-amber-950/40'
                            : 'rounded-bl-md border border-border/70 bg-muted text-foreground',
                      failedSend && 'bg-rose-600 bg-none',
                      sending && !failedSend && 'opacity-70',
                    )}
                  >
                    {monitorNote ? (
                      <p className="mb-1 flex items-center gap-1.5 text-[11px] font-extrabold tracking-wide uppercase">
                        <ShieldAlert className="size-3.5" aria-hidden />
                        {mine
                          ? 'You, as a monitor'
                          : `${memberNames.get(message.sender_id) ?? 'The school office'} · monitoring`}
                      </p>
                    ) : (
                      senderName &&
                      !continuesRun && <p className={cn('mb-1 text-xs font-extrabold', tint.name)}>{senderName}</p>
                    )}
                    {message.replyPreview && (
                      <div
                        className={cn(
                          'mb-1.5 overflow-hidden rounded-lg border-l-2 px-2 py-1 text-[11px] leading-snug',
                          mine
                            ? 'border-primary-foreground/50 bg-primary-foreground/12 text-primary-foreground/85'
                            : 'border-emerald-500/70 bg-emerald-500/8 text-muted-foreground',
                        )}
                      >
                        <p className="truncate font-bold">
                          {senderDisplayName(message.replyPreview.senderId)}
                        </p>
                        <p className="truncate">
                          {message.replyPreview.deletedAt
                            ? 'Original message deleted'
                            : stripMentionTokens(message.replyPreview.body) || '📎 Attachment'}
                        </p>
                      </div>
                    )}
                    {deleted ? (
                      <p
                        className={cn(
                          'flex items-center gap-1.5 text-[13px] italic',
                          mine ? 'text-primary-foreground/70' : 'text-muted-foreground',
                        )}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                        This message was deleted
                      </p>
                    ) : (
                      <>
                        {message.attachments.map((attachment) => (
                          <AttachmentBubble key={attachment.id} attachment={attachment} mine={mine} />
                        ))}
                        {message.is_forwarded && (
                          <p
                            className={cn(
                              'mb-0.5 flex items-center gap-1 text-xs italic',
                              mine ? 'text-primary-foreground/70' : 'text-muted-foreground',
                            )}
                          >
                            <Forward className="size-3" aria-hidden />
                            Forwarded
                          </p>
                        )}
                        {message.body && (
                          <p className="mt-1 whitespace-pre-wrap break-words first:mt-0">
                            <MentionText body={message.body} mine={mine} />
                          </p>
                        )}
                        {message.link_preview && <LinkPreviewCard preview={message.link_preview} mine={mine} />}
                      </>
                    )}
                    <div
                      className={cn(
                        'mt-1 flex items-center gap-1.5 text-[10px] tabular-nums',
                        mine ? 'justify-end text-primary-foreground/75' : 'text-muted-foreground',
                      )}
                    >
                      {message.pinned_at && <Pin className="size-3" aria-label="Pinned" />}
                      {message.isStarredByMe && <Star className="size-3 fill-current" aria-label="Starred" />}
                      {message.edited_at && !deleted && <span>(edited)</span>}
                      <span title={formatDateTime(message.created_at)}>
                        {formatDate(message.created_at, 'h:mm a')}
                      </span>
                      {mine &&
                        (failedSend ? (
                          <span className="flex items-center gap-1 font-bold text-rose-100">Not sent</span>
                        ) : sending ? (
                          <Clock className="size-3.5 opacity-70" aria-label="Sending" />
                        ) : message.read_at ? (
                          <CheckCheck className="size-3.5" aria-label="Read" />
                        ) : message.delivered_at ? (
                          <CheckCheck className="size-3.5 opacity-70" aria-label="Delivered" />
                        ) : (
                          <Check className="size-3.5 opacity-70" aria-label="Sent" />
                        ))}
                    </div>
                  </div>

                  {/*
                    Reactions belong under the bubble, not inside it: crammed
                    beside the timestamp they were unreadable at 11px on a
                    saturated green, and on `mine` they inherited the bubble's
                    own colour so a reaction looked like part of the message.
                  */}
                  {failedSend && (
                    <div className="mt-1 flex items-center justify-end gap-2 px-1 text-[11px]">
                      <span className="truncate text-rose-600 dark:text-rose-400">{failedSend.reason}</span>
                      <button
                        type="button"
                        onClick={() => message.client_token && retrySend(message.client_token)}
                        className="flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
                      >
                        <RotateCw className="size-3" aria-hidden />
                        Try again
                      </button>
                      <button
                        type="button"
                        onClick={() => message.client_token && discardSend(message.client_token)}
                        className="rounded-full px-2 py-0.5 font-bold text-muted-foreground hover:text-foreground"
                      >
                        Discard
                      </button>
                    </div>
                  )}

                  {message.reactions.length > 0 && (
                    <div className={cn('mt-1 flex flex-wrap gap-1 px-1', mine ? 'justify-end' : 'justify-start')}>
                      {message.reactions.map((reaction) => (
                        <button
                          key={reaction.emoji}
                          type="button"
                          onClick={() => reaction.mine && setReactingTo(message.id)}
                          disabled={!reaction.mine}
                          className={cn(
                            'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-none shadow-xs transition-colors',
                            reaction.mine
                              ? 'border-emerald-400 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'border-border/80 bg-card text-foreground',
                          )}
                        >
                          <span>{reaction.emoji}</span>
                          <span className="font-bold tabular-nums">{reaction.count}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  </div>

                  {/*
                    Nothing here addresses a message by id, and a bubble that is
                    still on its way does not have one yet — replying to, pinning
                    or reacting to it would all be sent about `local:…`.
                  */}
                  {!deleted && !sending && (
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/message:opacity-100">
                      <button
                        type="button"
                        onClick={() => startReply(message)}
                        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                        aria-label="Reply"
                      >
                        <Reply className="size-3.5" aria-hidden />
                      </button>
                      <Popover open={reactingTo === message.id} onOpenChange={(open) => setReactingTo(open ? message.id : null)}>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                            aria-label="React"
                          >
                            <SmilePlus className="size-3.5" aria-hidden />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align={mine ? 'end' : 'start'} className="w-auto border-0 p-0">
                          <EmojiPickerSurface
                            dark={resolvedTheme === 'dark'}
                            onPick={(emoji) => {
                              handleReact(message, emoji);
                              setReactingTo(null);
                            }}
                          />
                        </PopoverContent>
                      </Popover>
                      <button
                        type="button"
                        onClick={() => handleToggleStar(message)}
                        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                        aria-label={message.isStarredByMe ? 'Unstar' : 'Star'}
                      >
                        <Star className={cn('size-3.5', message.isStarredByMe && 'fill-current text-amber-500')} aria-hidden />
                      </button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                            aria-label="More actions"
                          >
                            <MoreVertical className="size-3.5" aria-hidden />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align={mine ? 'end' : 'start'}>
                          {/*
                            Offered on your OWN messages only, and only in a
                            group: in a DM the ticks already say it, and asking
                            who has read somebody else's message is not a
                            question the sender asked to have answered.
                          */}
                          {mine && isGroup && (
                            <DropdownMenuItem onSelect={() => setReceiptsFor(message.id)}>
                              <CheckCheck className="size-4" aria-hidden />
                              Who has read this
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem onSelect={() => setForwardTarget(message)}>
                            <Forward className="size-4" aria-hidden />
                            Forward
                          </DropdownMenuItem>
                          {canPin && (
                            <DropdownMenuItem onSelect={() => handleTogglePin(message)}>
                              {message.pinned_at ? (
                                <PinOff className="size-4" aria-hidden />
                              ) : (
                                <Pin className="size-4" aria-hidden />
                              )}
                              {message.pinned_at ? 'Unpin' : 'Pin'}
                            </DropdownMenuItem>
                          )}
                          {canEdit && (
                            <DropdownMenuItem onSelect={() => startEdit(message)}>
                              <Pencil className="size-4" aria-hidden />
                              Edit
                            </DropdownMenuItem>
                          )}
                          {mine && (
                            <DropdownMenuItem variant="destructive" onSelect={() => setDeleteTarget(message)}>
                              <Trash2 className="size-4" aria-hidden />
                              Delete for everyone
                            </DropdownMenuItem>
                          )}
                          {!mine && (
                            <DropdownMenuItem variant="destructive" onSelect={() => setReportTarget(message)}>
                              <Flag className="size-4" aria-hidden />
                              Report
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                </div>
              </li>
              </Fragment>
            );
          })}
        </ul>
        </div>
      </div>

      {showJumpToLatest && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-emerald-500/40 bg-card px-3.5 py-2 text-[11px] font-bold text-emerald-700 shadow-lg transition-colors hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
        >
          <ArrowDown className="size-3.5" aria-hidden />
          {unseenCount > 0
            ? `${unseenCount} new message${unseenCount === 1 ? '' : 's'}`
            : 'Jump to latest'}
        </button>
      )}
      </div>

      {!isGroup && isOtherBlocked ? (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-muted/40 p-3 text-sm">
          <span className="flex items-center gap-2 text-muted-foreground">
            <Ban className="size-4 shrink-0" aria-hidden />
            You&apos;ve blocked {conversation.other?.fullName ?? 'this person'}. Neither of you can send messages.
          </span>
          <Button type="button" size="sm" variant="outline" onClick={handleUnblock}>
            Unblock
          </Button>
        </div>
      ) : (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          handleSend();
        }}
        className="shrink-0 border-t border-border/80 p-3"
      >
        {editingMessage && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-border/80 bg-muted/50 px-3 py-2 text-[11px]">
            <Pencil className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate">Editing message</span>
            <button
              type="button"
              onClick={cancelEdit}
              className="shrink-0 text-muted-foreground hover:text-foreground"
              aria-label="Cancel edit"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )}
        {replyingTo && !editingMessage && (
          <div className="mb-2 flex items-start gap-2 rounded-xl border-l-2 border-emerald-500 border-y border-r border-y-border/80 border-r-border/80 bg-muted/50 px-3 py-2 text-[11px]">
            <Reply className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {senderDisplayName(replyingTo.sender_id)}
              </p>
              <p className="truncate text-muted-foreground">
                {stripMentionTokens(replyingTo.body) || (replyingTo.attachments.length > 0 ? '📎 Attachment' : '')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReplyingTo(null)}
              className="shrink-0 text-muted-foreground hover:text-foreground"
              aria-label="Cancel reply"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )}
        {(!online || queuedCount > 0) && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] dark:border-amber-800 dark:bg-amber-950/40">
            <WifiOff className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
            <span className="min-w-0 flex-1 text-amber-800 dark:text-amber-200">
              {queuedCount > 0
                ? `${queuedCount} ${queuedCount === 1 ? 'message is' : 'messages are'} waiting for the network. They send themselves the moment it is back — you can keep typing.`
                : 'You are offline. Anything you send is held on this device and goes when the connection returns.'}
            </span>
          </div>
        )}
        {pendingFile && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-border/80 bg-muted/50 px-3 py-2 text-[11px]">
            {pendingFile.type.startsWith('audio/') ? (
              <audio controls src={pendingFileUrl ?? undefined} className="h-8 min-w-0 flex-1" />
            ) : (
              <>
                <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  {pendingFile.name}
                  {/*
                    The weight, always. It is what decides whether the person
                    waits thirty seconds for the upload, whether the recipient
                    pays for it on mobile data, and whether the Shrink button
                    beside it is worth pressing — and it was never shown.
                  */}
                  <span className="ml-1.5 text-muted-foreground tabular-nums">
                    {formatBytes(pendingFile.size)}
                    {pendingOriginal && ` · was ${formatBytes(pendingOriginal.size)}`}
                  </span>
                </span>
              </>
            )}

            {canCompressPending && (
              <button
                type="button"
                onClick={compressPendingFile}
                disabled={compressing}
                className="flex shrink-0 items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-bold text-emerald-700 transition-colors hover:bg-emerald-100 disabled:opacity-60 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
              >
                {compressing ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                ) : (
                  <Shrink className="size-3" aria-hidden />
                )}
                {compressing ? 'Shrinking…' : 'Shrink'}
              </button>
            )}

            {pendingOriginal && (
              <button
                type="button"
                onClick={restoreOriginalFile}
                className="shrink-0 rounded-full border border-border/80 px-2 py-0.5 font-bold text-muted-foreground transition-colors hover:text-foreground"
              >
                Send the original
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setPendingFile(null);
                setPendingOriginal(null);
              }}
              className="shrink-0 text-muted-foreground hover:text-foreground"
              aria-label="Remove attachment"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        )}
        {/*
          Two rows, not one.
          ─────────────────────────────────────────────────────────────────────
          Everything used to sit on a single line — attach, mic, emoji, the
          textarea and Send — and each new control took its width out of the
          only element that needed it. On a 390px phone the box people actually
          type in had been squeezed to SEVENTY-EIGHT pixels: about nine
          characters, with the placeholder wrapping onto two lines inside it.
          The thread pane at `md` is no wider.

          Giving the textarea its own full-width row and putting the actions
          underneath it fixes that at every size at once, and stops the next
          control anyone adds from taking another bite out of it.
        */}
        <div className="rounded-2xl border border-border/80 bg-background p-1.5 shadow-xs transition-colors focus-within:border-emerald-500/70">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept={ALLOWED_ATTACHMENT_MIME_TYPES.join(',')}
            onChange={onFileSelected}
          />
          <Popover open={mention !== null && mentionCandidates.length > 0} onOpenChange={(open) => !open && setMention(null)}>
            <PopoverAnchor asChild>
              <Textarea
                ref={textareaRef}
                value={input}
                onChange={(event) => {
                  setInput(event.target.value);
                  notifyTyping();
                  /* `canUseSavedReplies` gates the SHORTCUT as well as the
                     button. The portal switches saved replies off, and until
                     this gate the `/` key fetched the school's shared
                     templates anyway — a feature the page had declined,
                     reachable by typing one character. */
                  if (canUseSavedReplies && event.target.value.startsWith('/')) {
                    ensureShortcutTemplates();
                  }
                  if (!isGroup) return;
                  const caret = event.target.selectionStart ?? event.target.value.length;
                  const start = findMentionStart(event.target.value, caret);
                  setMention(start === null ? null : { start, query: event.target.value.slice(start + 1, caret) });
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    if (mention && mentionCandidates.length > 0) {
                      pickMention(mentionCandidates[0]);
                      return;
                    }
                    handleSend();
                  }
                  if (event.key === 'Escape') {
                    if (mention) {
                      setMention(null);
                    } else if (editingMessage) {
                      cancelEdit();
                    }
                  }
                }}
                placeholder={editingMessage ? 'Edit your message…' : canSend ? 'Write a message…' : 'Only admins can post in this group'}
                rows={1}
                className="max-h-32 min-h-9 w-full resize-none border-0 bg-transparent px-2 py-2 text-[13px] shadow-none focus-visible:ring-0 dark:bg-transparent"
              />
            </PopoverAnchor>
            <PopoverContent
              align="start"
              className="w-64 p-1"
              onOpenAutoFocus={(event) => event.preventDefault()}
              onCloseAutoFocus={(event) => event.preventDefault()}
            >
              <ul className="max-h-48 overflow-y-auto">
                {mentionCandidates.map((person) => (
                  <li key={person.id}>
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => pickMention(person)}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent"
                    >
                      <Avatar size="sm">
                        <AvatarFallback>{person.fullName.slice(0, 1).toUpperCase()}</AvatarFallback>
                      </Avatar>
                      <span className="truncate">{person.fullName}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>

          <div className="flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={pickFile}
              aria-label={`Attach a file, up to ${MAX_ATTACHMENT_LABEL}`}
              title={`Attach a file — up to ${MAX_ATTACHMENT_LABEL}. Large pictures can be shrunk before sending.`}
            >
              <Paperclip className="size-4" aria-hidden />
            </Button>
            {canRecordVoice && (
              <VoiceRecorderButton
                onRecorded={(file) => {
                  setPendingOriginal(null);
                  setPendingFile(file);
                }}
              />
            )}
            <Popover open={composerEmojiOpen} onOpenChange={setComposerEmojiOpen}>
              <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="Add an emoji">
                  <Smile className="size-4" aria-hidden />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-auto border-0 p-0">
                <EmojiPickerSurface
                  dark={resolvedTheme === 'dark'}
                  onPick={(emoji) => insertEmoji(emoji)}
                />
              </PopoverContent>
            </Popover>
            {canUseSavedReplies && (
              <Popover open={templatesOpen} onOpenChange={setTemplatesOpen}>
                <PopoverTrigger asChild>
                  <Button type="button" variant="ghost" size="icon" aria-label="Saved replies">
                    <Zap className="size-4" aria-hidden />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-auto p-0">
                  <TemplatePicker
                    actions={{
                      listChatTemplates: actions.listChatTemplates,
                      saveChatTemplate: actions.saveChatTemplate,
                      deleteChatTemplate: actions.deleteChatTemplate,
                      noteTemplateUsed: actions.noteTemplateUsed,
                    }}
                    onInsert={insertTemplate}
                  />
                </PopoverContent>
              </Popover>
            )}
            {canSchedule && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setScheduleOpen(true)}
                aria-label="Send later"
              >
                <CalendarClock className="size-4" aria-hidden />
              </Button>
            )}

            <span className="flex-1" />
            {/*
              Only an EDIT blocks the button. A send does not: the message is
              already on screen by the time the request leaves, so disabling the
              composer until the server answers would be stopping the sender
              from writing their next sentence for no reason they can see.
            */}
            <Button
              type="submit"
              size="icon"
              className="shrink-0 rounded-xl"
              disabled={(pending && Boolean(editingMessage)) || (input.trim().length === 0 && !pendingFile)}
            >
              {pending && editingMessage ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Send className="size-4" aria-hidden />
              )}
            </Button>
          </div>
        </div>
      </form>
      )}
    </div>

    {/*
      Contact/group info: a third column where there is room for one, and a
      sheet where there is not.

      It used to be the column alone, `hidden … lg:block`. The button that
      opens it was never hidden with it — so below `lg` the ⓘ lit up and
      nothing appeared, which is most of what a parent sees, because the
      portal is used on a phone. Same panel, same state, two presentations:
      the sheet is the one that fits a 390px window, and slides from the right
      so it still reads as the column it is on a desktop.
    */}
    {infoOpen && (
      <div className="hidden w-72 shrink-0 overflow-hidden rounded-none border border-border/80 bg-card shadow-xs lg:block">
        {infoPanel}
      </div>
    )}

    <Sheet open={infoOpen && !isLargeScreen} onOpenChange={setInfoOpen}>
      <SheetContent side="right" showCloseButton={false} className="w-full gap-0 p-0 sm:max-w-sm">
        {/* Radix needs a title for the dialog's accessible name; the panel
            draws its own heading, so this one is for screen readers only. */}
        <SheetTitle className="sr-only">{isGroup ? 'Group info' : 'Contact info'}</SheetTitle>
        {infoPanel}
      </SheetContent>
    </Sheet>

    {isGroup && conversation.group && (
        <GroupInfoPanel
          open={groupSettingsOpen}
          onOpenChange={setGroupSettingsOpen}
          conversationId={conversationId}
          group={conversation.group}
          currentProfileId={currentProfileId}
          actions={actions}
        />
      )}

      <ReceiptsDialog
        messageId={receiptsFor}
        open={receiptsFor !== null}
        onOpenChange={(open) => !open && setReceiptsFor(null)}
        getMessageReceipts={actions.getMessageReceipts}
      />

      {canSchedule && (
      <ScheduleDialog
        open={scheduleOpen}
        onOpenChange={setScheduleOpen}
        conversationId={conversationId}
        initialBody={input}
        scheduleMessage={actions.scheduleMessage}
        onScheduled={() => {
          // The composer's draft became the scheduled message; leaving it
          // behind is how the same sentence gets sent twice.
          setInput('');
          setMentionEntries([]);
          onScheduledChange?.();
        }}
      />
      )}

      <ForwardDialog
        open={forwardTarget !== null}
        onOpenChange={(open) => !open && setForwardTarget(null)}
        message={forwardTarget}
        conversations={conversations}
        forwardMessage={actions.forwardMessage}
        onForwarded={() => toast.success('Message forwarded')}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete this message?"
        description="This removes it for everyone in the conversation. This can't be undone."
        confirmLabel="Delete for everyone"
        destructive
        onConfirm={handleDeleteConfirmed}
      />

      <Dialog
        open={reportTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setReportTarget(null);
            setReportReason('');
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Report this message</DialogTitle>
            <DialogDescription>A moderator will review it. This does not remove it from the conversation.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-2">
            <Label htmlFor="report-reason">Reason</Label>
            <Textarea
              id="report-reason"
              value={reportReason}
              onChange={(event) => setReportReason(event.target.value)}
              rows={3}
              maxLength={300}
              placeholder="What's wrong with this message?"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReportTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleReportConfirmed}>
              Report
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {canBlock && (
      <ConfirmDialog
        open={blockConfirmOpen}
        onOpenChange={setBlockConfirmOpen}
        title={`Block ${conversation.other?.fullName ?? 'this person'}?`}
        description="Neither of you will be able to send new messages to the other. Existing messages stay visible."
        confirmLabel="Block"
        destructive
        onConfirm={handleBlockConfirmed}
      />
      )}
    </div>
  );
}

/** Tinted header tiles, one colour per group kind — mirrors GROUP_TILE in the workspace. */
const HEADER_TILE: Record<string, string> = {
  class: 'bg-blue-100 text-blue-600 dark:bg-blue-950/60',
  department: 'bg-purple-100 text-purple-600 dark:bg-purple-950/60',
  transport: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60',
  custom: 'bg-orange-100 text-orange-600 dark:bg-orange-950/60',
};

function GroupAvatarIcon({ groupKind }: { groupKind: GroupInfo['groupKind'] | undefined }) {
  if (groupKind === 'class') return <GraduationCap className="size-4" aria-hidden />;
  if (groupKind === 'department') return <Building2 className="size-4" aria-hidden />;
  if (groupKind === 'transport') return <Bus className="size-4" aria-hidden />;
  return <Users className="size-4" aria-hidden />;
}

/** Renders a body with `@[Name](id)` tokens (see mentions.ts) as highlighted `@Name` spans instead of literal markup. */
function MentionText({ body, mine }: { body: string; mine: boolean }) {
  return (
    <>
      {splitMentions(body).map((part, index) =>
        typeof part === 'string' ? (
          <span key={index}>{part}</span>
        ) : (
          <span
            key={index}
            className={cn('rounded px-0.5 font-medium', mine ? 'bg-primary-foreground/20' : 'bg-primary/15 text-primary-strong')}
          >
            @{part.name}
          </span>
        ),
      )}
    </>
  );
}

function LinkPreviewCard({ preview, mine }: { preview: NonNullable<ChatMessage['link_preview']>; mine: boolean }) {
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noreferrer"
      className={cn(
        'mt-1.5 block overflow-hidden rounded-lg border text-xs first:mt-0',
        mine ? 'border-primary-foreground/25 bg-primary-foreground/10 hover:bg-primary-foreground/15' : 'border-border bg-background hover:bg-accent/40',
      )}
    >
      {preview.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview.imageUrl} alt="" className="max-h-40 w-full object-cover" />
      )}
      <div className="space-y-0.5 p-2">
        {preview.siteName && (
          <p className={cn('truncate text-[0.625rem] uppercase tracking-wide', mine ? 'text-primary-foreground/70' : 'text-muted-foreground')}>
            {preview.siteName}
          </p>
        )}
        {preview.title && <p className="line-clamp-2 font-medium">{preview.title}</p>}
        {preview.description && (
          <p className={cn('line-clamp-2', mine ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
            {preview.description}
          </p>
        )}
      </div>
    </a>
  );
}

function AttachmentBubble({ attachment, mine }: { attachment: ChatAttachment; mine: boolean }) {
  const isImage = attachment.mimeType.startsWith('image/');
  const isAudio = attachment.mimeType.startsWith('audio/');

  if (isAudio && attachment.url) {
    // No forced min-width: the native player must be free to shrink inside
    // the 75%-capped bubble, or it pushes the whole thread into horizontal
    // overflow on a narrow panel (a fixed min-width always wins over an
    // ancestor's `min-w-0`, so it has to not exist here at all).
    return <audio controls src={attachment.url} className="h-10 w-64 max-w-full" />;
  }

  // A plain `url` opens inline (view); `downloadUrl` carries a
  // Content-Disposition: attachment header with the original filename, so a
  // real "Save As" needs the second link rather than "right-click, Save
  // Image As" guessing at a UUID-named file.
  if (isImage && attachment.url) {
    return (
      <div className="group/attachment relative overflow-hidden rounded-lg">
        <a href={attachment.url} target="_blank" rel="noreferrer" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={attachment.url} alt={attachment.fileName} className="max-h-64 w-full object-cover" />
        </a>
        {attachment.downloadUrl && (
          <a
            href={attachment.downloadUrl}
            download={attachment.fileName}
            className="absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full bg-background/80 text-foreground opacity-0 backdrop-blur transition-opacity group-hover/attachment:opacity-100 hover:bg-background"
            aria-label={`Download ${attachment.fileName}`}
          >
            <Download className="size-3.5" aria-hidden />
          </a>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs',
        mine ? 'border-primary-foreground/25 bg-primary-foreground/10' : 'border-border bg-background',
      )}
    >
      <a
        href={attachment.url ?? undefined}
        target="_blank"
        rel="noreferrer"
        className="flex min-w-0 flex-1 items-center gap-2 hover:underline"
      >
        <FileText className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{attachment.fileName}</span>
      </a>
      {attachment.downloadUrl && (
        <a
          href={attachment.downloadUrl}
          download={attachment.fileName}
          className={cn('shrink-0', mine ? 'text-primary-foreground/80 hover:text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
          aria-label={`Download ${attachment.fileName}`}
        >
          <Download className="size-3.5" aria-hidden />
        </a>
      )}
    </div>
  );
}
