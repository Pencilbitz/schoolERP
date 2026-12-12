'use client';

import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  AtSign,
  Ban,
  BellOff,
  Bus,
  CalendarClock,
  Check,
  ChevronRight,
  Building2,
  Eye,
  Settings,
  GraduationCap,
  Megaphone,
  MessageCircle,
  MoreVertical,
  Plus,
  Search,
  MessageSquareText,
  Star,
  Trash2,
  UserPlus,
  Users,
  UsersRound,
} from '@/components/icon-set';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';


import { useFillViewport } from '@/components/layout/use-fill-viewport';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/shared/states';
import { notifyActionFailure } from '@/components/feedback/notice';
import { ChatThread, type ChatThreadActions } from '@/features/chat/chat-thread';
import { markReadWhenVisible } from '@/features/chat/read-receipts';
import { ContactPicker } from '@/features/chat/contact-picker';
import { MentionedMessagesDialog } from '@/features/chat/mentioned-messages-dialog';
import { stripMentionTokens } from '@/features/chat/mentions';
import { NewGroupDialog } from '@/features/chat/new-group-dialog';
import { NewBroadcastDialog } from '@/features/chat/new-broadcast-dialog';
import type { ScopeOption } from '@/features/chat/moderation-queries';
import { ScheduledMessagesDialog } from '@/features/chat/scheduled-messages-dialog';
import { StarredMessagesDialog } from '@/features/chat/starred-messages-dialog';
import { ClassGroupsDialog } from '@/features/chat/class-groups-dialog';
import { TransportGroupsDialog } from '@/features/chat/transport-groups-dialog';
import type {
  ChatClassFilterOption,
  ChatMessage,
  ChatPerson,
  ConversationMessagesPage,
  ConversationSummary,
  GroupInfo,
  MentionedMessage,
  MessageSearchHit,
  MonitoredConversationSummary,
  ScheduledMessage,
  SearchContactsFn,
  StarredMessage,
  ClassGroupOverviewRow,
  TransportGroupOverviewRow,
} from '@/features/chat/queries';
import { useCatchUp } from '@/features/chat/use-catch-up';
import { useConversationsChannel } from '@/features/chat/use-conversations-channel';
import { useOnlineProfiles } from '@/features/chat/presence-provider';
import { useTransition } from '@/hooks/use-transition';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ActionResult } from '@/lib/actions/types';

export interface ChatWorkspaceActions extends ChatThreadActions {
  startConversation: (input: unknown) => Promise<ActionResult<{ id: string }>>;
  createGroupConversation: (input: unknown) => Promise<ActionResult<{ id: string }>>;
  loadConversationMessages: (conversationId: string) => Promise<ActionResult<ConversationMessagesPage>>;
  searchContacts: SearchContactsFn;
  listMyConversations: () => Promise<ActionResult<ConversationSummary[]>>;
  listStarredMessages: () => Promise<ActionResult<StarredMessage[]>>;
  listMentionedMessages: () => Promise<ActionResult<MentionedMessage[]>>;
  setConversationState: (
    conversationId: string,
    patch: { muted?: boolean; archived?: boolean; hidden?: boolean; notificationPreference?: 'all' | 'mentions' | 'muted' },
  ) => Promise<ActionResult<null>>;
  createBroadcast: (input: unknown) => Promise<ActionResult<{ id: string }>>;
  resolveBroadcastRecipients: (sectionIds: string[], departmentIds: string[]) => Promise<ActionResult<ChatPerson[]>>;

  /* 0631 — class groups. Staff desk only; the portals pass neither. */
  listClassGroups?: () => Promise<ActionResult<ClassGroupOverviewRow[]>>;
  createClassChatGroups?: (input: unknown) => Promise<ActionResult<{ created: number; existing: number }>>;

  /* 0632 — transport groups, one per bus route. Staff desk only. */
  listTransportGroups?: () => Promise<ActionResult<TransportGroupOverviewRow[]>>;
  createTransportChatGroups?: (input: unknown) => Promise<ActionResult<{ created: number; existing: number }>>;

  /* 0385 */
  searchChatMessages: (query: string) => Promise<ActionResult<{ hits: MessageSearchHit[]; total: number }>>;
  loadMessagesAround: (
    conversationId: string,
    messageId: string,
  ) => Promise<ActionResult<ConversationMessagesPage>>;
  listMyScheduledMessages: () => Promise<ActionResult<ScheduledMessage[]>>;
  cancelScheduledMessage: (id: string) => Promise<ActionResult<ScheduledMessage[]>>;
  dismissScheduledMessage: (id: string) => Promise<ActionResult<ScheduledMessage[]>>;
}

/**
 * What the other side of a DM IS to this reader — "Class teacher · LKG A".
 *
 * Empty for the staff desk and the student portal, which pass no
 * `contactLabels`, so those two render exactly as they always have. A GROUP
 * returns nothing by construction: a group has no single other party, and a
 * label keyed by profile id could only ever name one of its members.
 */
function contactLabelFor(
  conversation: Pick<ConversationSummary, 'other'>,
  labels: Record<string, string>,
): string | undefined {
  if (!conversation.other) return undefined;
  return labels[conversation.other.id];
}

function displayName(conversation: Pick<ConversationSummary, 'kind' | 'other' | 'group'>): string {
  return conversation.kind === 'dm' ? (conversation.other?.fullName ?? 'Unknown') : (conversation.group?.name ?? 'Group');
}

/** What a monitored row is, in the sidebar's one line of room. The console's own labels are longer. */
const MONITORED_KIND_LABEL: Record<MonitoredConversationSummary['kind'], string> = {
  class: 'Class group',
  department: 'Department group',
  custom: 'Group',
  broadcast: 'Broadcast list',
  direct: 'One-to-one chat',
};

/** Tinted icon tiles, one colour per group kind — the transport screens' palette. */
const GROUP_TILE: Record<string, string> = {
  class: 'bg-blue-100 text-blue-600 dark:bg-blue-950/60',
  department: 'bg-purple-100 text-purple-600 dark:bg-purple-950/60',
  transport: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60',
  custom: 'bg-orange-100 text-orange-600 dark:bg-orange-950/60',
};

/**
 * The conversation list's tabs. "monitoring" is not a filter over the caller's
 * own conversations at all — it swaps the list for the groups they supervise
 * but are not in — which is why it is a tab rather than another predicate on
 * `visible`.
 */
type ListFilter = 'all' | 'unread' | 'archived' | 'monitoring';

/** How long the list waits before answering a burst of arrivals with one refetch. */
const LIST_REFRESH_DEBOUNCE_MS = 2500;

function ConversationAvatarIcon({ groupKind }: { groupKind: GroupInfo['groupKind'] | undefined }) {
  if (groupKind === 'class') return <GraduationCap className="size-4" aria-hidden />;
  if (groupKind === 'department') return <Building2 className="size-4" aria-hidden />;
  if (groupKind === 'transport') return <Bus className="size-4" aria-hidden />;
  return <Users className="size-4" aria-hidden />;
}

/**
 * The Monitoring tab's body: the class and department groups this member of
 * staff supervises but is not in.
 *
 * Every row is a `<Link>` to that group's own page rather than a thread opened
 * in place — a monitored group is someone else's conversation, read-only and
 * audit-logged, and showing it in the same pane as the reader's own threads
 * was exactly the confusion the separate pages removed.
 */
function MonitoringTabPanel({
  groups,
  total,
}: {
  groups: MonitoredConversationSummary[];
  /** Before the search box filtered them — "no matches" and "none assigned" are different empties. */
  total: number;
}) {
  if (total === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-12 text-center">
        <div className="mb-1 flex size-11 items-center justify-center rounded-xl bg-cyan-100 text-cyan-600 dark:bg-cyan-950/60">
          <Eye className="size-5" aria-hidden />
        </div>
        <p className="text-xs font-bold">Nothing to monitor</p>
        <p className="max-w-56 text-[11px] text-muted-foreground">
          No class, department or school-wide watch has been assigned to you.
        </p>
      </div>
    );
  }

  if (groups.length === 0) {
    return <p className="px-3 py-10 text-center text-[11px] text-muted-foreground">No monitored conversation matches that search.</p>;
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-1.5">
        <p className="text-[10px] font-bold tracking-wide text-muted-foreground uppercase">
          {total} {total === 1 ? 'conversation' : 'conversations'}
        </p>
        <Link
          href="/chat/monitor"
          className="text-[10px] font-bold text-emerald-700 hover:underline dark:text-emerald-400"
        >
          Open full page
        </Link>
      </div>
      <ul className="space-y-1">
        {groups.map((group) => (
          <li key={group.conversationId}>
            <Link
              href={`/chat/monitor/${group.conversationId}`}
              className="flex w-full items-center gap-3 rounded-xl border border-transparent px-3 py-2.5 text-left transition-all hover:border-border/80 hover:bg-accent/40"
            >
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-cyan-100 text-cyan-600 dark:bg-cyan-950/60">
                <Eye className="size-5" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold">{group.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {MONITORED_KIND_LABEL[group.kind]}
                  {group.canIntervene ? ' · you can step in' : ' · read-only'}
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * What was actually SAID, under the conversations that are merely named that.
 *
 * Every row opens its conversation at that message rather than at the newest
 * one — the whole point of finding something from March is to be taken to
 * March.
 */
function MessageHitList({
  hits,
  total,
  searching,
  onOpen,
}: {
  hits: MessageSearchHit[];
  total: number;
  searching: boolean;
  onOpen: (hit: MessageSearchHit) => void;
}) {
  return (
    <div className="mt-3 border-t border-border/80 pt-2">
      <p className="flex items-center gap-1.5 px-2 pb-1.5 text-[10px] font-bold tracking-wide text-muted-foreground uppercase">
        <MessageSquareText className="size-3" aria-hidden />
        In messages · {total}
        {searching && <span className="font-normal normal-case">searching…</span>}
      </p>
      <ul className="space-y-0.5">
        {hits.map((hit) => (
          <li key={hit.messageId}>
            <button
              type="button"
              onClick={() => onOpen(hit)}
              className="w-full rounded-xl px-3 py-2 text-left transition-colors hover:bg-accent/40"
            >
              <span className="flex items-baseline gap-2">
                <span className="truncate text-[11px] font-bold">{hit.conversationName}</span>
                <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground">
                  {formatRelative(hit.createdAt)}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                <span className="font-semibold">{hit.senderName}:</span> {stripMentionTokens(hit.body)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {total > hits.length && (
        <p className="px-3 pt-1.5 text-[10px] text-muted-foreground">
          Showing the {hits.length} most recent of {total}. Add a word to narrow it.
        </p>
      )}
    </div>
  );
}

/**
 * The thread's own chrome, drawn from what the conversation LIST already
 * knows, while `loadConversationMessages` is in flight. Switching threads used
 * to blank the entire pane to a centred spinner, which reads as the screen
 * breaking rather than as one panel catching up — and the pane is the larger
 * half of the screen.
 */
function ThreadSkeleton({
  conversation,
  onBack,
}: {
  conversation: ConversationSummary;
  /** Below `md` the skeleton IS the whole screen, so without this the reader is stuck until the fetch lands. */
  onBack: () => void;
}) {
  const isGroup = conversation.kind === 'group';
  const name = displayName(conversation);
  return (
    <div className="flex h-full w-full min-w-0 flex-col overflow-hidden rounded-none border border-border/80 bg-card shadow-xs">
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
        <div
          className={cn(
            'flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl text-sm font-extrabold',
            isGroup
              ? GROUP_TILE[conversation.group?.groupKind ?? 'custom']
              : 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60',
          )}
        >
          {isGroup ? (
            <ConversationAvatarIcon groupKind={conversation.group?.groupKind} />
          ) : (
            name.slice(0, 1).toUpperCase()
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-extrabold">{name}</p>
          <p className="truncate text-[11px] font-semibold text-muted-foreground">Loading messages…</p>
        </div>
      </div>
      <div className="flex flex-1 flex-col justify-end gap-3 p-4" aria-hidden>
        {[62, 45, 70, 38].map((width, index) => (
          <div key={width} className={cn('flex', index % 2 === 1 ? 'justify-end' : 'justify-start')}>
            <div className="h-10 animate-pulse rounded-2xl bg-muted/70" style={{ width: `${width}%` }} />
          </div>
        ))}
      </div>
      <div className="shrink-0 border-t border-border/80 p-3">
        <div className="h-11 animate-pulse rounded-2xl bg-muted/70" />
      </div>
    </div>
  );
}

export function ChatWorkspace({
  currentProfileId,
  schoolId,
  initialConversations,
  initialBlockedProfileIds,
  canCreateGroups,
  canCreateClassGroups = false,
  canCreateTransportGroups = false,
  classFilters,
  broadcastSections,
  broadcastDepartments,
  monitoredConversations = [],
  canMonitor = false,
  canSchedule = true,
  canRecordVoice = true,
  canUseSavedReplies = true,
  canBlock = true,
  canHideConversations = true,
  contactLabels = {},
  curatedContacts = false,
  actions,
}: {
  currentProfileId: string;
  schoolId: string;
  initialConversations: ConversationSummary[];
  /** Profiles the caller has blocked (0157) — drives the "Blocked" badge/menu item here and the banner in ChatThread. */
  initialBlockedProfileIds: string[];
  /** Only staff may create a group — `create_group_conversation` (0116) enforces this again server-side. */
  canCreateGroups: boolean;
  /**
   * May open the Class groups dialog (0631): an administrator, or staff when
   * Chat settings allows it. The RPC decides again, and decides which sections.
   */
  canCreateClassGroups?: boolean;
  /**
   * May open the Transport groups dialog (0632): an administrator, or staff
   * with edit access to Transport when Chat settings allows it. The RPC
   * decides again.
   */
  canCreateTransportGroups?: boolean;
  /** The year's classes and sections, for the recipient picker's Parents filters. Staff desk only. */
  classFilters?: ChatClassFilterOption[];
  /** Fetched server-side, for the New Broadcast dialog's scope pickers — empty for a portal caller. */
  broadcastSections: ScopeOption[];
  broadcastDepartments: ScopeOption[];
  /** Class/department groups the caller is an assigned monitor of, not a member of (0156) — absent for a portal caller. */
  monitoredConversations?: MonitoredConversationSummary[];
  /** Whether this caller can monitor at all — governs the Monitoring section. A portal caller passes neither this nor `monitoredConversations`. */
  canMonitor?: boolean;
  /**
   * Send-later, and the outbox behind it. Staff schedule; a family writing one
   * message to one teacher does not, and the parent portal turns it off — the
   * composer's clock button and the "Scheduled messages" item both come from
   * this one flag, so the two cannot be switched off independently and leave a
   * queue no screen can reach.
   */
  canSchedule?: boolean;
  /** The composer's microphone. Off in the parent portal — see `canSchedule`. */
  canRecordVoice?: boolean;
  /** The composer's saved replies. Off in the parent portal — see `canSchedule`. */
  canUseSavedReplies?: boolean;
  /**
   * Whether the caller may block the other side of a dm (0157).
   *
   * Off in the parent portal. Blocking is a peer-to-peer tool: it makes sense
   * between colleagues who can simply stop talking to each other. Between a
   * family and the school it is neither — a parent who blocks the class
   * teacher has not made a boundary, they have silenced the one channel the
   * school uses to reach them about their own child, and nobody on either side
   * would find out until something was missed. Muting, which stays, is the
   * affordance that actually fits: quiet, reversible, and it does not stop the
   * message arriving.
   *
   * Existing blocks are still honoured server-side — this only removes the
   * portal's buttons.
   */
  canBlock?: boolean;
  /**
   * May a reader take a conversation off their own list.
   *
   * It is called "Delete" and it deletes nothing: it stamps
   * `conversation_state.hidden_at`, which `listConversations` then filters out
   * for that caller for ever (queries.ts:252). Nothing in the product clears
   * it — the action can (`actions.ts:754` writes null for `hidden: false`) but
   * no screen ever passes `false`, so there is no way back from the UI.
   *
   * That is a tidy-up tool for somebody with a hundred threads. For a family
   * it is a trapdoor: one tap on an unconfirmed destructive item and the class
   * teacher's thread is gone, along with every message the school sends down
   * it afterwards — silently, with the school still believing it has a line to
   * that parent. The portal already refuses exactly this harm one row above,
   * where `canBlock={false}` is set because "a parent who blocks the class
   * teacher has not drawn a boundary, they have cut the one line the school
   * uses to reach them"; the item below it did the same thing with less
   * warning.
   */
  canHideConversations?: boolean;
  /**
   * What each contact IS to this reader, keyed by profile id — "Class teacher
   * · LKG A", "Principal". Supplied by the parent portal from 0404's directory
   * (see `listParentContactLabels`); empty everywhere else, which is why the
   * staff desk and the student portal render exactly as before.
   */
  contactLabels?: Record<string, string>;
  /**
   * The recipient picker renders the server's own buckets rather than the
   * staff/student/parent chips — see `ContactPicker`'s `curated`. Paired with
   * a `searchContacts` that returns them, which for `/parent/chat` is
   * `searchParentContacts` (0404).
   */
  curatedContacts?: boolean;
  actions: ChatWorkspaceActions;
}) {
  const [conversations, setConversations] = useState(() =>
    initialConversations.map((conversation, index) =>
      index === 0 ? { ...conversation, unreadCount: 0 } : conversation,
    ),
  );
  const [blockedProfileIds, setBlockedProfileIds] = useState(() => new Set(initialBlockedProfileIds));

  function setBlocked(profileId: string, blocked: boolean) {
    setBlockedProfileIds((previous) => {
      const next = new Set(previous);
      if (blocked) next.add(profileId);
      else next.delete(profileId);
      return next;
    });
  }
  const [selectedId, setSelectedId] = useState<string | null>(initialConversations[0]?.id ?? null);
  const [thread, setThread] = useState<{ messages: ChatMessage[]; hasMore: boolean } | null>(null);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [loadingThread, startLoadThread] = useTransition();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newBroadcastOpen, setNewBroadcastOpen] = useState(false);
  const [classGroupsOpen, setClassGroupsOpen] = useState(false);
  const [transportGroupsOpen, setTransportGroupsOpen] = useState(false);
  // The smart-group menu items need both the standing and the actions: a
  // portal passes neither.
  const showClassGroups = Boolean(canCreateClassGroups && actions.listClassGroups && actions.createClassChatGroups);
  const showTransportGroups = Boolean(
    canCreateTransportGroups && actions.listTransportGroups && actions.createTransportChatGroups,
  );
  const [starredOpen, setStarredOpen] = useState(false);
  const [mentionedOpen, setMentionedOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  /**
   * Message hits, and the term they answer.
   *
   * The term is kept with them so "these are stale" is derived rather than
   * cleared: a result for "trip" must not sit under a box that now reads
   * "tripod", and clearing it from an effect would be a render triggering a
   * render.
   */
  const [messageSearch, setMessageSearch] = useState<{ term: string; hits: MessageSearchHit[]; total: number } | null>(
    null,
  );
  const [searchingTerm, setSearchingTerm] = useState<string | null>(null);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [scheduled, setScheduled] = useState<ScheduledMessage[]>([]);
  /**
   * The message a search result asked to open at.
   *
   * Held separately from `selectedId` because it is consumed once: the thread
   * loads a window around it, highlights it, and the next ordinary click on
   * that same conversation must not jump back.
   */
  const [anchorMessageId, setAnchorMessageId] = useState<string | null>(null);

  // What is actually shown under the conversations: the hits, only while they
  // still answer what is in the box.
  const searchTerm = query.trim();
  const hitsShown =
    listFilter !== 'monitoring' && searchTerm.length >= 2 && messageSearch?.term === searchTerm
      ? messageSearch
      : null;
  const messageHits = hitsShown?.hits ?? [];
  const messageHitTotal = hitsShown?.total ?? 0;
  const searchingMessages = searchingTerm !== null && searchingTerm === searchTerm;

  const onlineProfiles = useOnlineProfiles();
  const selected = conversations.find((c) => c.id === selectedId) ?? null;
  const totalUnread = conversations.reduce((sum, c) => sum + (c.archived ? 0 : c.unreadCount), 0);
  // The fourth tab only exists for a caller who can monitor at all — a portal
  // caller passes neither `canMonitor` nor `monitoredConversations`. It shows
  // the eye alone at `md`, where four labelled tabs do not fit a 288px
  // sidebar, and picks up its word again at `lg`.
  const tabs: ListFilter[] = canMonitor
    ? ['all', 'unread', 'archived', 'monitoring']
    : ['all', 'unread', 'archived'];

  async function refreshConversations() {
    const result = await actions.listMyConversations();
    if (result.ok) setConversations(result.data);
  }

  /**
   * Search the MESSAGES as well as the conversation names.
   *
   * The box has always filtered the list by name, which answers "where is the
   * Grade 4 group" and nothing at all about "what did we agree about the
   * trip". Both questions are asked of the same box, so both are answered
   * under it — names first, because that is the common one, and message hits
   * below.
   *
   * Debounced, and never for one character: a single letter against a school's
   * whole history matches everything.
   */
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2 || listFilter === 'monitoring') return;
    const timer = window.setTimeout(() => {
      setSearchingTerm(term);
      void actions.searchChatMessages(term).then((result) => {
        setSearchingTerm(null);
        if (!result.ok) return;
        setMessageSearch({ term, hits: result.data.hits, total: result.data.total });
      });
    }, 280);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, listFilter]);

  /**
   * Open a conversation AT one particular message.
   *
   * The anchor is what makes the thread load a window around that message
   * instead of the newest page (see the loader effect below). Three lists hand
   * a reader a specific message and all three have to come through here:
   * search hits, starred messages and mentions.
   *
   * Starred and mentions used to call `selectConversation` with the
   * conversation id alone, so tapping "the fee is due on the 16th" — the
   * reason a parent starred anything — opened the class teacher's thread at
   * this morning's messages, with the starred one somewhere above, unloaded.
   * Bookmarking something you then cannot be taken back to is not a bookmark;
   * the longer ago it was said, the more certainly it failed.
   */
  function openConversationAtMessage(conversationId: string, messageId: string) {
    setAnchorMessageId(messageId);
    selectConversation(conversationId, true);
  }

  /** What a search hit does — the same jump, from a hit row. */
  function openAtMessage(hit: MessageSearchHit) {
    openConversationAtMessage(hit.conversationId, hit.messageId);
  }

  /**
   * A refetch of the whole list, at most once every few seconds.
   *
   * The list channel deliberately subscribes to `messages` with no
   * conversation filter — RLS decides what reaches this socket — and since
   * 0383 an ADMINISTRATOR may read every message in the school. So an admin's
   * tab now hears the whole tenant's traffic, and the "I don't know this
   * conversation, refetch" branch below would fire once per message: dozens of
   * identical queries a minute, none of which can add anything, because
   * `listMyConversations` only ever returns conversations this person is
   * actually in.
   *
   * Collapsing them costs one trailing wait and fixes it for everyone — a
   * quiet school never notices, and a busy one asks once.
   */
  const refreshTimer = useRef<number | null>(null);
  function scheduleRefreshConversations() {
    if (refreshTimer.current !== null) return;
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = null;
      void refreshConversations();
    }, LIST_REFRESH_DEBOUNCE_MS);
  }
  useEffect(
    () => () => {
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  /**
   * The list can fall behind the same way a thread can — a dropped socket
   * resumes at the present, so an unread badge simply stops moving. Every
   * return to the tab and every reconnect asks for the list again.
   */
  useCatchUp(() => {
    void refreshConversations();
  });

  useConversationsChannel(currentProfileId, {
    onMessageInsert: (message) => {
      setConversations((previous) => {
        const index = previous.findIndex((c) => c.id === message.conversation_id);
        if (index === -1) {
          // A conversation this profile can now see but hasn't loaded yet —
          // simplest correct thing is a full refetch rather than guessing at
          // the other participant's identity from a bare message row.
          scheduleRefreshConversations();
          return previous;
        }

        const conversation = previous[index];
        const isMine = message.sender_id === currentProfileId;
        const isOpen = message.conversation_id === selectedId;
        const updated: ConversationSummary = {
          ...conversation,
          lastMessageAt: message.created_at,
          lastMessagePreview: stripMentionTokens(message.body) || '📎 Attachment',
          unreadCount: isMine || isOpen ? conversation.unreadCount : conversation.unreadCount + 1,
        };
        const rest = previous.filter((c) => c.id !== message.conversation_id);
        return [updated, ...rest];
      });
    },
    onConversationInsert: () => {
      scheduleRefreshConversations();
    },
  });

  // `selected` (derived above) governs what renders when nothing is picked —
  // stale `thread` data left over from a previous selection is simply never
  // read in that case, so this effect only has work to do when there is a
  // selection, and never needs to clear state back out for the "none" case.
  // The pending flag comes from `useTransition` rather than a manual boolean
  // so the fetch itself can stay a plain `setState` inside it — see
  // NotificationBell's `load()` for the same shape.
  useEffect(() => {
    if (!selectedId) return;
    // Read, but only once somebody is actually looking at the tab. This was an
    // unconditional stamp, and the one case where that is wrong is real: a
    // chat tab restored into the background on a browser relaunch selects the
    // first conversation here, so the newest messages in it were marked read —
    // and the colleague or teacher who sent them was shown a read tick —
    // before the reader had seen anything. Nothing else would stamp it later,
    // which is why this waits for the tab rather than skipping. See
    // `read-receipts.ts`.
    const stopWaitingToAck = markReadWhenVisible(() => {
      void actions.markConversationRead(selectedId);
    });
    let cancelled = false;
    startLoadThread(async () => {
      // A search result opens onto a window AROUND its message. Loading the
      // newest page instead works for this morning and fails for anything
      // older — which is the case somebody searched for.
      const result = anchorMessageId
        ? await actions.loadMessagesAround(selectedId, anchorMessageId)
        : await actions.loadConversationMessages(selectedId);
      if (cancelled) return;
      if (result.ok) {
        setThread({ messages: result.data.messages, hasMore: result.data.hasMore });
        setThreadError(null);
      } else {
        setThread(null);
        setThreadError(result.error);
        console.error('[chat] loadConversationMessages failed:', result.error);
      }
    });
    return () => {
      cancelled = true;
      stopWaitingToAck();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, anchorMessageId]);

  // Below `md` the list and the thread take turns, so opening on the first
  // conversation drops a phone straight into someone else's thread with the
  // list nowhere in sight. Viewport width is not knowable while rendering on
  // the server, so this is a correction after hydration rather than a
  // different initial state — on a desktop it never runs.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(min-width: 768px)').matches) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- viewport width cannot be known while rendering on the server, so the phone's "start on the list" default has to be applied once, after hydration.
    setSelectedId(null);
    // Mount only: a later resize must not throw away a thread the reader has
    // deliberately opened.
  }, []);

  function selectConversation(id: string, keepAnchor = false) {
    // An ordinary click clears the anchor: it is consumed by the jump it
    // caused, and leaving it set would send the reader back to a message from
    // last term every time they reopened the thread.
    if (!keepAnchor) setAnchorMessageId(null);
    setSelectedId(id);
    setConversations((previous) => previous.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c)));
  }

  async function handlePick(contact: ChatPerson) {
    setPickerOpen(false);
    const result = await actions.startConversation({ profileId: contact.id });
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    const id = result.data.id;
    setConversations((previous) => {
      if (previous.some((c) => c.id === id)) return previous;
      return [
        {
          id,
          kind: 'dm',
          other: contact,
          group: null,
          lastMessageAt: null,
          lastMessagePreview: null,
          unreadCount: 0,
          muted: false,
          notificationPreference: 'all',
          archived: false,
          archivedBySchool: false,
        },
        ...previous,
      ];
    });
    setSelectedId(id);
  }

  function handleGroupCreated(id: string, group: GroupInfo) {
    setConversations((previous) => {
      if (previous.some((c) => c.id === id)) return previous;
      return [
        {
          id,
          kind: 'group',
          other: null,
          group,
          lastMessageAt: null,
          lastMessagePreview: null,
          unreadCount: 0,
          muted: false,
          notificationPreference: 'all',
          archived: false,
          archivedBySchool: false,
        },
        ...previous,
      ];
    });
    setSelectedId(id);
  }

  async function updateState(
    id: string,
    patch: { muted?: boolean; archived?: boolean; hidden?: boolean; notificationPreference?: 'all' | 'mentions' | 'muted' },
  ) {
    const result = await actions.setConversationState(id, patch);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    if (patch.hidden) {
      setConversations((previous) => previous.filter((c) => c.id !== id));
      if (selectedId === id) setSelectedId(null);
      return;
    }
    setConversations((previous) =>
      previous.map((c) =>
        c.id === id
          ? {
              ...c,
              muted: patch.notificationPreference ? patch.notificationPreference === 'muted' : patch.muted ?? c.muted,
              notificationPreference: patch.notificationPreference ?? c.notificationPreference,
              archived: patch.archived ?? c.archived,
            }
          : c,
      ),
    );
  }

  function selectNotificationPreference(id: string, preference: 'all' | 'mentions' | 'muted') {
    void updateState(id, { notificationPreference: preference });
  }

  async function handleToggleBlock(profileId: string) {
    const alreadyBlocked = blockedProfileIds.has(profileId);
    const result = alreadyBlocked
      ? await actions.unblockProfile(profileId)
      : await actions.blockProfile({ profileId });
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    setBlocked(profileId, !alreadyBlocked);
  }

  const { ref: workspaceRef, height: workspaceHeight } = useFillViewport();

  const visible = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return conversations
      .filter(() => listFilter !== 'monitoring')
      .filter((c) => (listFilter === 'archived' ? c.archived : !c.archived))
      .filter((c) => listFilter !== 'unread' || c.unreadCount > 0)
      .filter((c) => !trimmed || displayName(c).toLowerCase().includes(trimmed));
  }, [conversations, query, listFilter]);

  // Monitored groups have no unread/archived state (see MonitoredConversationSummary),
  // so they belong under their own tab rather than mixed into a filter of the
  // caller's own conversations.
  const visibleMonitored = useMemo(() => {
    if (listFilter !== 'monitoring') return [];
    const trimmed = query.trim().toLowerCase();
    return monitoredConversations.filter((c) => !trimmed || c.name.toLowerCase().includes(trimmed));
  }, [monitoredConversations, query, listFilter]);

  /*
   * The messenger ends exactly where the window does — measured, not named.
   *
   * This used to be `h-[calc(100dvh-8.75rem)]`, and 8.75rem was the staff
   * desk's chrome. The same component renders in the parent portal, whose
   * shell adds a sticky app strip under the header, so the panel was 82px
   * taller than its space at every width and the composer sat below the fold.
   * `useFillViewport` reads the real offset instead — see the note there.
   * The CSS class stays as the pre-measurement fallback for the first paint.
   */
  return (
    <div
      ref={workspaceRef}
      style={workspaceHeight === null ? undefined : { height: workspaceHeight }}
      className="flex h-[calc(100dvh-8.75rem)] min-h-[28rem] gap-3"
    >
      <div
        className={cn(
          'w-full shrink-0 flex-col overflow-hidden rounded-none border border-border/80 bg-card shadow-xs md:max-w-xs lg:max-w-sm',
          // Below md the list and the thread take turns: showing both puts a
          // 320px sidebar next to a ~40px thread.
          selectedId ? 'hidden md:flex' : 'flex',
        )}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60">
              <MessageCircle className="size-5" aria-hidden />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold">Conversations</p>
              <p className="truncate text-[11px] font-semibold text-muted-foreground">
                {totalUnread > 0 ? `${totalUnread} unread` : 'All caught up'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
          {/*
            One labelled menu rather than a row of bare icon buttons: at the
            `md` width this header is 288px wide, and "@" and a star next to a
            kebab and a New button read as four unexplained glyphs. Everything
            that is not "start something" lives behind the kebab, with words.
          */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="rounded-lg" aria-label="Chat options">
                <MoreVertical className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onSelect={() => setMentionedOpen(true)}>
                <AtSign className="size-4" aria-hidden />
                Mentions
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setStarredOpen(true)}>
                <Star className="size-4" aria-hidden />
                Starred messages
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setListFilter('archived')}>
                <Archive className="size-4" aria-hidden />
                Archived
              </DropdownMenuItem>
              {canSchedule && (
                <DropdownMenuItem onSelect={() => setScheduledOpen(true)}>
                  <CalendarClock className="size-4" aria-hidden />
                  Scheduled messages
                  {scheduled.length > 0 && (
                    <span className="ml-auto rounded-full bg-emerald-600 px-1.5 text-[9px] font-bold text-white tabular-nums">
                      {scheduled.length}
                    </span>
                  )}
                </DropdownMenuItem>
              )}
              {canMonitor && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href="/chat/monitor">
                      <Eye className="size-4" aria-hidden />
                      Monitored chats
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/settings/chat-monitors">
                      <UsersRound className="size-4" aria-hidden />
                      Manage monitors
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/settings/chat-settings">
                      <Settings className="size-4" aria-hidden />
                      Chat settings
                    </Link>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {canCreateGroups || showClassGroups || showTransportGroups ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm">
                  <Plus className="size-4" aria-hidden />
                  New
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setPickerOpen(true)}>
                  <UserPlus className="size-4" aria-hidden />
                  New conversation
                </DropdownMenuItem>
                {canCreateGroups && (
                  <>
                    <DropdownMenuItem onSelect={() => setNewGroupOpen(true)}>
                      <UsersRound className="size-4" aria-hidden />
                      New group
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setNewBroadcastOpen(true)}>
                      <Megaphone className="size-4" aria-hidden />
                      New broadcast
                    </DropdownMenuItem>
                  </>
                )}
                {(showClassGroups || showTransportGroups) && <DropdownMenuSeparator />}
                {showClassGroups && (
                  <DropdownMenuItem onSelect={() => setClassGroupsOpen(true)}>
                    <GraduationCap className="size-4" aria-hidden />
                    Class groups
                  </DropdownMenuItem>
                )}
                {showTransportGroups && (
                  <DropdownMenuItem onSelect={() => setTransportGroupsOpen(true)}>
                    <Bus className="size-4" aria-hidden />
                    Transport groups
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button size="sm" onClick={() => setPickerOpen(true)}>
              <Plus className="size-4" aria-hidden />
              New
            </Button>
          )}
          </div>
        </div>

        <div className="shrink-0 space-y-2.5 border-b border-border/80 px-4 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={listFilter === 'monitoring' ? 'Search monitored chats…' : 'Search conversations and messages…'}
              className="h-10 rounded-xl border-border/80 pl-9 text-xs focus-visible:border-emerald-500 focus-visible:ring-1"
            />
          </div>
          <Tabs value={listFilter} onValueChange={(value) => setListFilter(value as typeof listFilter)}>
            <TabsList className="w-full rounded-xl bg-muted/60 p-1">
              {tabs.map((value) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  className={cn(
                    'min-w-0 rounded-lg px-1.5 text-[11px] font-bold capitalize data-[state=active]:bg-card data-[state=active]:text-emerald-700 dark:data-[state=active]:text-emerald-400',
                    // The eye tab sizes to its own content instead of taking an
                    // equal quarter — an even split left the three word tabs
                    // narrow enough to render "Unr…".
                    value === 'monitoring' && 'grow-0 basis-auto gap-1',
                  )}
                >
                  {value === 'monitoring' ? (
                    <>
                      <Eye className="size-3 shrink-0" aria-hidden />
                      <span className="hidden lg:inline">Watch</span>
                      <span className="sr-only lg:hidden">Monitoring</span>
                    </>
                  ) : (
                    value
                  )}
                  {value === 'unread' && totalUnread > 0 && (
                    <span className="ml-1 rounded-full bg-emerald-600 px-1.5 text-[9px] font-bold text-white tabular-nums">
                      {totalUnread}
                    </span>
                  )}
                  {value === 'monitoring' && monitoredConversations.length > 0 && (
                    <span className="ml-1 rounded-full bg-cyan-600 px-1.5 text-[9px] font-bold text-white tabular-nums">
                      {monitoredConversations.length}
                    </span>
                  )}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {listFilter === 'monitoring' ? (
            <MonitoringTabPanel groups={visibleMonitored} total={monitoredConversations.length} />
          ) : visible.length === 0 && messageHits.length > 0 ? (
            // Nothing is CALLED that, but things were said. Suppress the
            // "no conversations" empty state rather than putting an empty
            // result above a list of real answers.
            <MessageHitList
              hits={messageHits}
              total={messageHitTotal}
              searching={searchingMessages}
              onOpen={openAtMessage}
            />
          ) : visible.length === 0 ? (
            <EmptyState
              icon={MessageCircle}
              title={
                listFilter === 'archived'
                  ? 'No archived conversations'
                  : listFilter === 'unread'
                    ? 'Nothing unread'
                    : 'No conversations yet'
              }
              description={
                listFilter !== 'all'
                  ? undefined
                  : /*
                     * One workspace, two audiences. A family has no colleagues
                     * and no students, and was being told to message them —
                     * this is the staff app's own copy, which the portal
                     * rendered unchanged. `canCreateGroups` is the flag that
                     * already separates the two callers (a portal caller is
                     * never given it).
                     */
                    canCreateGroups
                    ? 'Start a chat with a colleague, a guardian or a student.'
                    : 'Start a chat with a teacher or the school office.'
              }
              className="border-0 bg-transparent"
              action={
                listFilter === 'all' && (
                  <Button size="sm" onClick={() => setPickerOpen(true)}>
                    <Plus className="size-4" aria-hidden />
                    New conversation
                  </Button>
                )
              }
            />
          ) : (
            <ul className="space-y-1">
              {visible.map((conversation) => {
                const isGroup = conversation.kind === 'group';
                const name = displayName(conversation);
                const otherLabel = contactLabelFor(conversation, contactLabels);
                const isSelected = selectedId === conversation.id;
                const isOnline = Boolean(conversation.other && onlineProfiles.has(conversation.other.id));
                return (
                  <li key={conversation.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => selectConversation(conversation.id)}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-all',
                        isSelected
                          ? 'border-emerald-500/40 bg-emerald-50/70 shadow-xs dark:bg-emerald-950/30'
                          : 'border-transparent hover:border-border/80 hover:bg-accent/40',
                      )}
                    >
                      <div className="relative shrink-0">
                        <div
                          className={cn(
                            'flex size-11 items-center justify-center overflow-hidden rounded-xl text-sm font-extrabold',
                            isGroup
                              ? GROUP_TILE[conversation.group?.groupKind ?? 'custom']
                              : 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60',
                          )}
                        >
                          {isGroup ? (
                            conversation.group?.iconUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={conversation.group.iconUrl} alt="" className="size-full object-cover" />
                            ) : (
                              <ConversationAvatarIcon groupKind={conversation.group?.groupKind} />
                            )
                          ) : (
                            name.slice(0, 1).toUpperCase()
                          )}
                        </div>
                        {isOnline && (
                          <span className="absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-card bg-emerald-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 pr-6">
                          <p
                            className={cn(
                              'flex min-w-0 items-center gap-1.5 truncate text-[13px]',
                              conversation.unreadCount > 0 ? 'font-extrabold' : 'font-bold',
                            )}
                          >
                            <span className="truncate">{name}</span>
                            {conversation.other && blockedProfileIds.has(conversation.other.id) && (
                              <Badge variant="outline" className="shrink-0 gap-1 rounded-full text-[0.625rem]">
                                <Ban className="size-2.5" aria-hidden />
                                Blocked
                              </Badge>
                            )}
                          </p>
                          {conversation.lastMessageAt && (
                            <span
                              className={cn(
                                'shrink-0 text-[10px] font-semibold',
                                conversation.unreadCount > 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-muted-foreground',
                              )}
                            >
                              {formatRelative(conversation.lastMessageAt)}
                            </span>
                          )}
                        </div>
                        {/* Who this person is to this family. Above the
                            message preview, because "which of these three is
                            the class teacher" is the question a parent opens
                            the list with — and in the emerald pair rather than
                            muted grey, since the preview directly below is
                            already muted and two grey lines of one size read
                            as a single paragraph. `pr-9` keeps it clear of the
                            row's kebab button. */}
                        {otherLabel && (
                          <p className="mt-0.5 truncate pr-9 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            {otherLabel}
                          </p>
                        )}
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p
                            className={cn(
                              'flex min-w-0 items-center gap-1 truncate text-[11px]',
                              conversation.unreadCount > 0 ? 'font-semibold text-foreground' : 'text-muted-foreground',
                            )}
                          >
                            {conversation.muted && <BellOff className="size-3 shrink-0" aria-hidden />}
                            <span className="truncate">{conversation.lastMessagePreview ?? 'No messages yet'}</span>
                          </p>
                          {conversation.unreadCount > 0 && (
                            <span className="flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-[10px] font-bold text-white tabular-nums">
                              {conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="absolute top-2.5 right-1.5 size-6 rounded-lg opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          aria-label={`More options for ${name}`}
                        >
                          <MoreVertical className="size-3.5" aria-hidden />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => selectNotificationPreference(conversation.id, 'all')}>
                          <BellOff className="size-4" aria-hidden />
                          <span className="flex-1">All notifications</span>
                          {conversation.notificationPreference === 'all' && <Check className="size-4" aria-hidden />}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => selectNotificationPreference(conversation.id, 'mentions')}>
                          <AtSign className="size-4" aria-hidden />
                          <span className="flex-1">Mentions only</span>
                          {conversation.notificationPreference === 'mentions' && <Check className="size-4" aria-hidden />}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => selectNotificationPreference(conversation.id, 'muted')}>
                          <BellOff className="size-4" aria-hidden />
                          <span className="flex-1">Muted</span>
                          {conversation.notificationPreference === 'muted' && <Check className="size-4" aria-hidden />}
                        </DropdownMenuItem>
                        {/*
                          Disabled when the SCHOOL archived it, not this person
                          — a class group whose academic year has passed (0544).
                          Archive/Unarchive writes `conversation_state`, which
                          cannot move `conversations.archived_at`, so an enabled
                          item here would write a row and leave the thread
                          exactly where it was.
                        */}
                        <DropdownMenuItem
                          disabled={conversation.archivedBySchool}
                          onSelect={() => updateState(conversation.id, { archived: !conversation.archived })}
                        >
                          {conversation.archived ? (
                            <ArchiveRestore className="size-4" aria-hidden />
                          ) : (
                            <Archive className="size-4" aria-hidden />
                          )}
                          {conversation.archivedBySchool
                            ? 'Archived — past academic year'
                            : conversation.archived
                              ? 'Unarchive'
                              : 'Archive'}
                        </DropdownMenuItem>
                        {canBlock && conversation.other && (
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => handleToggleBlock(conversation.other!.id)}
                          >
                            <Ban className="size-4" aria-hidden />
                            {blockedProfileIds.has(conversation.other.id) ? 'Unblock' : 'Block'}
                          </DropdownMenuItem>
                        )}
                        {canHideConversations && (
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => updateState(conversation.id, { hidden: true })}
                          >
                            <Trash2 className="size-4" aria-hidden />
                            {/* Not "Delete". Nothing is deleted: the thread
                                stays, the other side keeps every message, and
                                only this reader's own list stops showing it.
                                The old word promised a destruction the feature
                                does not perform and hid the one consequence it
                                does — that the thread does not come back. */}
                            Remove from my list
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Names first, because that is the common question; what was SAID underneath it. */}
          {listFilter !== 'monitoring' && visible.length > 0 && messageHits.length > 0 && (
            <MessageHitList
              hits={messageHits}
              total={messageHitTotal}
              searching={searchingMessages}
              onOpen={openAtMessage}
            />
          )}
        </div>
      </div>

      <div className={cn('min-w-0 flex-1', selectedId ? 'flex' : 'hidden md:flex')}>
        {!selected ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-none border border-border/80 bg-card p-6 text-center shadow-xs">
            <div className="flex size-16 items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-100 text-emerald-600 dark:border-emerald-800 dark:bg-emerald-950/60">
              <MessageCircle className="size-7" aria-hidden />
            </div>
            <p className="mt-1 text-sm font-extrabold">Select a conversation</p>
            <p className="max-w-64 text-[11px] text-muted-foreground">
              Pick someone from the list, or start a new one.
            </p>
            <Button size="sm" className="mt-2 rounded-xl" onClick={() => setPickerOpen(true)}>
              <Plus className="size-4" aria-hidden />
              New conversation
            </Button>
          </div>
        ) : threadError ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-none border border-border/80 bg-card p-6 text-center shadow-xs">
            <div className="flex size-16 items-center justify-center rounded-2xl border border-rose-200 bg-rose-100 text-rose-600 dark:border-rose-800 dark:bg-rose-950/60">
              <MessageCircle className="size-7" aria-hidden />
            </div>
            <p className="mt-1 text-sm font-extrabold">Couldn&apos;t load this conversation</p>
            <p className="max-w-72 text-[11px] text-muted-foreground">{threadError}</p>
          </div>
        ) : loadingThread || !thread ? (
          <ThreadSkeleton conversation={selected} onBack={() => setSelectedId(null)} />
        ) : (
          <ChatThread
            key={selected.id}
            conversation={selected}
            schoolId={schoolId}
            currentProfileId={currentProfileId}
            initialMessages={thread.messages}
            initialHasMore={thread.hasMore}
            conversations={conversations}
            actions={actions}
            isOtherBlocked={Boolean(selected.other && blockedProfileIds.has(selected.other.id))}
            onBlockedChange={(profileId, blocked) => setBlocked(profileId, blocked)}
            muted={selected.muted}
            onToggleMute={() => updateState(selected.id, { muted: !selected.muted })}
            onBack={() => setSelectedId(null)}
            canSchedule={canSchedule}
            canRecordVoice={canRecordVoice}
            canUseSavedReplies={canUseSavedReplies}
            canBlock={canBlock}
            contactLabel={contactLabelFor(selected, contactLabels)}
            onScheduledChange={() => {
              void actions.listMyScheduledMessages().then((result) => {
                if (result.ok) setScheduled(result.data);
              });
            }}
          />
        )}
      </div>

      <ContactPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        searchContacts={actions.searchContacts}
        onPick={handlePick}
        curated={curatedContacts}
        classFilters={classFilters}
        description={
          curatedContacts
            ? 'Your child’s teachers, the principal and the school office.'
            : undefined
        }
      />

      {canCreateGroups && (
        <>
          <NewGroupDialog
            open={newGroupOpen}
            onOpenChange={setNewGroupOpen}
            actions={actions}
            onCreated={handleGroupCreated}
            classFilters={classFilters}
          />
          <NewBroadcastDialog
            open={newBroadcastOpen}
            onOpenChange={setNewBroadcastOpen}
            sections={broadcastSections}
            departments={broadcastDepartments}
            actions={actions}
            onCreated={handleGroupCreated}
          />
        </>
      )}

      {showClassGroups && actions.listClassGroups && actions.createClassChatGroups && (
        <ClassGroupsDialog
          open={classGroupsOpen}
          onOpenChange={setClassGroupsOpen}
          actions={{
            listClassGroups: actions.listClassGroups,
            createClassChatGroups: actions.createClassChatGroups,
          }}
          onCreated={() => void refreshConversations()}
        />
      )}

      {showTransportGroups && actions.listTransportGroups && actions.createTransportChatGroups && (
        <TransportGroupsDialog
          open={transportGroupsOpen}
          onOpenChange={setTransportGroupsOpen}
          actions={{
            listTransportGroups: actions.listTransportGroups,
            createTransportChatGroups: actions.createTransportChatGroups,
          }}
          onCreated={() => void refreshConversations()}
        />
      )}

      {canSchedule && (
      <ScheduledMessagesDialog
        open={scheduledOpen}
        onOpenChange={setScheduledOpen}
        initial={scheduled}
        listMyScheduledMessages={actions.listMyScheduledMessages}
        cancelScheduledMessage={actions.cancelScheduledMessage}
        dismissScheduledMessage={actions.dismissScheduledMessage}
        onChange={setScheduled}
      />
      )}

      <StarredMessagesDialog
        open={starredOpen}
        onOpenChange={setStarredOpen}
        listStarredMessages={actions.listStarredMessages}
        unstarMessage={actions.unstarMessage}
        onOpenMessage={openConversationAtMessage}
      />

      <MentionedMessagesDialog
        open={mentionedOpen}
        onOpenChange={setMentionedOpen}
        listMentionedMessages={actions.listMentionedMessages}
        onOpenMessage={openConversationAtMessage}
      />

    </div>
  );
}
