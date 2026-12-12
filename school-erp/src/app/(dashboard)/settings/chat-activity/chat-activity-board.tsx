'use client';

import type { ComponentType } from 'react';
import { useEffect, useMemo, useState } from 'react';

import {
  Ban,
  CircleCheck,
  CircleX,
  Copy,
  Check,
  Download,
  Eye,
  FileSearch,
  Filter,
  Flag,
  Forward,
  Loader2,
  Megaphone,
  MessageSquare,
  MessagesSquare,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  Search,
  Send,
  Settings,
  Settings2,
  ShieldOff,
  Smile,
  SmilePlus,
  Star,
  StarOff,
  Trash2,
  UserCog,
  UserMinus,
  UserPlus,
  Users,
  X,
} from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  CHAT_ACTIVITY_AREAS,
  CHAT_AREA_LABELS,
  chatActivityDetail,
  chatEventArea,
  chatEventLabel,
  chatEventTone,
  conversationKindLabel,
  conversationName,
  humaniseMetaKey,
  isSensitiveChatEvent,
  type ChatActivityArea,
  type ChatConversationLabel,
  type ChatEventTone,
} from '@/features/chat/activity-catalogue';
import type {
  ChatActivityActor,
  ChatActivityDigestRow,
  ChatActivityPage,
} from '@/features/chat/activity-log-queries';
import { downloadCsv, toCsv } from '@/lib/csv';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ChatActivityLogRow } from '@/types/database';
import { Fact, PersonCell, TablePager, WhenCell } from '../audit/shared';
import { ALL, PERIODS, type ChatActivityQuery } from './query';

/**
 * The chat trail — what happened, in which conversation, and who did it.
 *
 * ── What this replaced, and why five columns were not enough ──────────────
 * A four-column table over a filter card: a timestamp, `event_type` printed
 * raw in monospace, a "Record" column, an actor's name as plain text, and a
 * View button. Three of those five were broken in practice.
 *
 * `entity_label` is `''` — not null — on every `message.sent`,
 * `monitor.viewed_conversation` and settings change, so the Record column, the
 * widest one on the screen, printed NOTHING on most rows and a raw
 * conversation UUID underneath it. The event column printed the wire format.
 * And the filter bar's second control asked the reader to "Paste a conversation
 * ID", which is a thing nobody has ever had in their clipboard.
 *
 * So: the event is a tinted chip with a glyph, the conversation is its NAME,
 * the empty label falls back to a sentence built from `meta`, and the
 * conversation filter is set by clicking a row rather than by pasting a UUID.
 *
 * ── Why it borrows the audit screen's atoms ───────────────────────────────
 * This is the fourth trail in Settings and the three next door already agree
 * on how a row states when, who and from where. A fourth shape for the same
 * four facts is how a reader ends up learning which tab they are on before
 * they can read a column.
 */

const EVENT_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  'message.sent': Send,
  'message.edited': Pencil,
  'message.deleted': Trash2,
  'message.starred': Star,
  'message.unstarred': StarOff,
  'message.pinned': Pin,
  'message.unpinned': PinOff,
  'message.reacted': SmilePlus,
  'message.reaction_removed': Smile,
  'message.forwarded': Forward,
  'message.taken_down': ShieldOff,
  'group.created': Users,
  'group.member_added': UserPlus,
  'group.member_removed': UserMinus,
  'group.admin_changed': UserCog,
  'group.settings_changed': Settings2,
  'chat.settings_changed': Settings,
  'monitor.viewed_conversation': Eye,
  'block.created': Ban,
  'block.removed': CircleCheck,
  'report.created': Flag,
  'report.resolved': CircleCheck,
  'report.dismissed': CircleX,
  'keyword_filter.created': Filter,
  'keyword_filter.deleted': Filter,
  'broadcast.created': Megaphone,
  group_member_synced_in: RefreshCw,
  group_member_synced_out: RefreshCw,
};

const TONE_CHIP: Record<ChatEventTone, string> = {
  neutral: 'bg-muted text-muted-foreground ring-border',
  info: 'bg-info-subtle text-info-strong ring-info/25',
  success: 'bg-success-subtle text-success-strong ring-success/25',
  warning: 'bg-warning-subtle text-warning-foreground ring-warning/40',
  destructive: 'bg-destructive-subtle text-destructive ring-destructive/25',
};

/** The event, as a tinted pill. */
function EventChip({ eventType, className }: { eventType: string; className?: string }) {
  const Icon = EVENT_ICONS[eventType] ?? MessageSquare;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap',
        TONE_CHIP[chatEventTone(eventType)],
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {chatEventLabel(eventType)}
    </span>
  );
}

export function ChatActivityBoard({
  page,
  digest,
  digestCapped,
  eventTypes,
  actors,
  conversations,
  query,
  onQuery,
  busy,
}: {
  page: ChatActivityPage;
  /** The whole filtered match, slim — what the export writes out. */
  digest: ChatActivityDigestRow[];
  digestCapped: boolean;
  eventTypes: string[];
  actors: ChatActivityActor[];
  conversations: Record<string, ChatConversationLabel>;
  query: ChatActivityQuery;
  onQuery: (patch: Partial<ChatActivityQuery>) => void;
  busy: boolean;
}) {
  const [selected, setSelected] = useState<ChatActivityLogRow | null>(null);

  /* The search box types locally and lands in the URL a beat later. Pushing on
     every keystroke re-runs the server query per character — which is what the
     old "Paste a conversation ID" box did — and each answer that arrives out of
     order repaints the table under the cursor.

     It is also pulled back into line when the URL changes under it, during
     RENDER rather than in an effect: adjusting state from an effect paints the
     stale value for one frame first. */
  const [draft, setDraft] = useState(query.q);
  const [lastPushed, setLastPushed] = useState(query.q);
  if (lastPushed !== query.q) {
    setLastPushed(query.q);
    setDraft(query.q);
  }

  useEffect(() => {
    if (draft === query.q) return;
    const timer = setTimeout(() => onQuery({ q: draft, page: 1 }), 350);
    return () => clearTimeout(timer);
  }, [draft, query.q, onQuery]);

  /**
   * The events on offer, grouped by area — narrowed by BOTH the chosen area
   * and the switch. A picker that still offers `message.sent` while the trail
   * is filtered to the six sensitive events is not a narrowing; it is a list
   * of ways to empty the table.
   */
  const grouped = useMemo(() => {
    const byArea = new Map<ChatActivityArea, string[]>();
    for (const type of eventTypes) {
      const key = chatEventArea(type);
      if (query.area !== ALL && key !== query.area) continue;
      if (query.sensitive && !isSensitiveChatEvent(type)) continue;
      byArea.set(key, [...(byArea.get(key) ?? []), type]);
    }
    return CHAT_ACTIVITY_AREAS.filter((area) => byArea.has(area.key)).map((area) => ({
      ...area,
      types: byArea.get(area.key)!.sort((a, b) => chatEventLabel(a).localeCompare(chatEventLabel(b))),
    }));
  }, [eventTypes, query.area, query.sensitive]);

  /** Areas that actually occur in this school's trail. */
  const areasPresent = useMemo(() => {
    const present = new Set(eventTypes.map(chatEventArea));
    return CHAT_ACTIVITY_AREAS.filter((area) => present.has(area.key));
  }, [eventTypes]);

  const chips = activeChips(query, actors, conversations);

  /**
   * The export writes the whole filtered match, not the page on screen.
   *
   * It comes off the digest the figures were built from rather than asking the
   * server again, so the file, the tiles and the table can never disagree —
   * and the row count in the button is the number that will land in the file.
   */
  const exportCsv = () =>
    downloadCsv(
      `chat-activity-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(
        ['When', 'What happened', 'Conversation', 'Detail', 'Who', 'Conversation ID'],
        digest.map((row) => [
          formatDateTime(row.created_at),
          chatEventLabel(row.event_type),
          conversationName(
            row.conversation_id ? conversations[row.conversation_id] : undefined,
          ),
          // The digest carries no `meta`, so the CSV prints the label it does
          // have rather than a sentence it cannot build.
          row.entity_label?.trim() || '',
          row.actor_name ?? 'System',
          row.conversation_id ?? '',
        ]),
      ),
    );

  return (
    <section className="surface-card overflow-hidden">
      <div
        className="h-[3px] w-full bg-gradient-to-r from-info via-info/60 to-info/5"
        aria-hidden
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br from-info-subtle/50 to-transparent px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Everything chat recorded</p>
          <p className="text-xs text-muted-foreground">
            Append-only. Messages are counted here, never copied — nothing on this list holds what
            anybody actually said.
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          onClick={exportCsv}
          disabled={digest.length === 0}
        >
          <Download className="size-4" aria-hidden />
          {digest.length > 0
            ? `Export ${digest.length.toLocaleString('en-IN')}${digestCapped ? '+' : ''} rows`
            : 'Export'}
        </Button>
      </div>

      {/* ── The filter bar ─────────────────────────────────────────────── */}
      <div className="space-y-3 border-y border-border bg-surface/40 px-4 py-3.5 sm:px-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="chat-search" className="text-xs text-muted-foreground">
              Search
            </Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="chat-search"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="A group, a person, an event…"
                className="h-9 pl-9"
              />
              {busy && (
                <Loader2
                  className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
                  aria-hidden
                />
              )}
            </div>
          </div>

          <FilterSelect
            id="chat-period"
            label="Period"
            value={query.period}
            display={PERIODS.find((period) => period.key === query.period)?.label ?? 'Any time'}
            onChange={(value) => onQuery({ period: value as ChatActivityQuery['period'], page: 1 })}
          >
            {PERIODS.map((period) => (
              <SelectItem key={period.key} value={period.key}>
                {period.label}
              </SelectItem>
            ))}
          </FilterSelect>

          <FilterSelect
            id="chat-area"
            label="Area"
            value={query.area}
            display={query.area === ALL ? 'Everything' : CHAT_AREA_LABELS[query.area]}
            onChange={(value) =>
              // Changing the area invalidates the event under it — leaving
              // "Message sent" selected while switching to Oversight is how a
              // filter bar produces a permanently empty table.
              onQuery({ area: value as ChatActivityQuery['area'], event: ALL, page: 1 })
            }
          >
            <SelectItem value={ALL}>Everything</SelectItem>
            {areasPresent.map((area) => (
              <SelectItem key={area.key} value={area.key}>
                {area.label}
              </SelectItem>
            ))}
          </FilterSelect>

          <FilterSelect
            id="chat-event"
            label="What happened"
            value={query.event}
            display={query.event === ALL ? 'Anything' : chatEventLabel(query.event)}
            onChange={(value) => onQuery({ event: value, page: 1 })}
          >
            <SelectItem value={ALL}>Anything</SelectItem>
            {grouped.map((area, index) => (
              <SelectGroup key={area.key}>
                {index > 0 && <SelectSeparator />}
                <SelectLabel>{area.label}</SelectLabel>
                {area.types.map((type) => (
                  <SelectItem key={type} value={type}>
                    {chatEventLabel(type)}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </FilterSelect>

          <FilterSelect
            id="chat-actor"
            label="Who"
            value={query.actor}
            display={
              query.actor === ALL
                ? 'Anyone'
                : (actors.find((actor) => actor.id === query.actor)?.name ?? 'Anyone')
            }
            onChange={(value) => onQuery({ actor: value, page: 1 })}
          >
            <SelectItem value={ALL}>Anyone</SelectItem>
            {actors.map((actor) => (
              <SelectItem key={actor.id} value={actor.id}>
                {actor.name}
              </SelectItem>
            ))}
          </FilterSelect>
        </div>

        {/* The two date fields exist only when the period is a custom one — a
            preset that silently ignored a stale date in these boxes would be a
            filter bar that lies about what it is filtering. */}
        {query.period === 'custom' && (
          <div className="grid gap-3 sm:grid-cols-2 lg:max-w-md">
            <div className="space-y-1.5">
              <Label htmlFor="chat-from" className="text-xs text-muted-foreground">
                From
              </Label>
              <Input
                id="chat-from"
                type="date"
                className="h-9"
                value={query.from}
                onChange={(event) => onQuery({ from: event.target.value, page: 1 })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="chat-to" className="text-xs text-muted-foreground">
                To
              </Label>
              <Input
                id="chat-to"
                type="date"
                className="h-9"
                value={query.to}
                onChange={(event) => onQuery({ to: event.target.value, page: 1 })}
              />
            </div>
          </div>
        )}

        {/* ── The one switch worth its own control ──────────────────────
            The list is overwhelmingly `message.sent`, and the row anybody opens
            this screen for is a monitor view, a deletion or a forward. Tinting
            those amber and leaving them scattered through four hundred grey
            ones makes the reader do the filtering by eye. */}
        <div className="flex flex-wrap items-center gap-3">
          <div
            className="inline-flex h-9 items-center gap-1 rounded-md border border-border bg-surface p-1"
            role="tablist"
            aria-label="Which entries"
          >
            {(
              [
                [false, 'All entries'],
                [true, 'Worth a second look'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={String(value)}
                type="button"
                role="tab"
                aria-selected={query.sensitive === value}
                onClick={() =>
                  onQuery({
                    sensitive: value,
                    // Turning the switch on while "Message sent" is chosen
                    // would leave the two fighting; the narrower control that
                    // the reader did NOT just touch gives way.
                    event:
                      value && query.event !== ALL && !isSensitiveChatEvent(query.event)
                        ? ALL
                        : query.event,
                    page: 1,
                  })
                }
                className={cn(
                  'cursor-pointer rounded-[0.3rem] px-3 py-1 text-sm font-medium transition-colors',
                  query.sensitive === value
                    ? 'bg-card text-foreground shadow-[var(--elevation-1)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {query.sensitive && (
            <p className="text-xs text-muted-foreground">
              Monitor views, deletions, forwards, blocks, reports and people taken out of a group.
            </p>
          )}
        </div>

        {/* ── What is actually applied ──────────────────────────────────
            Six controls can hold a filter the reader has forgotten about, and
            "no results" then reads as "nothing happened" rather than "you are
            still looking at one person in one group in March". */}
        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Filter className="size-3.5" aria-hidden />
              Showing only
            </span>
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => onQuery({ ...chip.clear, page: 1 })}
                className="cursor-pointer"
                aria-label={`Remove the ${chip.label} filter`}
              >
                <Badge variant="secondary" className="gap-1 font-normal hover:bg-accent">
                  {chip.label}
                  <X className="size-3" aria-hidden />
                </Badge>
              </button>
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() =>
                onQuery({
                  q: '',
                  area: ALL,
                  event: ALL,
                  actor: ALL,
                  conversation: '',
                  sensitive: false,
                  period: 'all',
                  from: '',
                  to: '',
                  page: 1,
                })
              }
            >
              Clear all
            </Button>
          </div>
        )}
      </div>

      {page.rows.length === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState
            icon={chips.length > 0 ? FileSearch : MessagesSquare}
            title={chips.length > 0 ? 'Nothing matches these filters' : 'Nothing recorded yet'}
            description={
              chips.length > 0
                ? 'Widen the period, or clear a filter above. The trail itself is complete — this is only what got through the filters.'
                : 'Messages sent, edited and reacted to, group membership changes and Smart Group syncs are written here as they happen.'
            }
            className="border-0 bg-transparent"
          />
        </div>
      ) : (
        <>
          {/* ── Wide: a table ───────────────────────────────────────────── */}
          <div className={cn('hidden md:block', busy && 'opacity-60 transition-opacity')}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-44 px-4 sm:px-5">When</TableHead>
                  <TableHead className="w-56">What happened</TableHead>
                  <TableHead className="w-52">Conversation</TableHead>
                  <TableHead>Detail</TableHead>
                  <TableHead className="w-52">Who</TableHead>
                  <TableHead className="w-20 px-4 text-right sm:px-5">
                    <span className="sr-only">Detail</span>
                  </TableHead>
                </TableRow>
              </TableHeader>

              <TableBody>
                {page.rows.map((row) => {
                  const where = row.conversation_id
                    ? conversations[row.conversation_id]
                    : undefined;
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="px-4 py-2.5 align-top text-muted-foreground sm:px-5">
                        <WhenCell at={row.created_at} />
                      </TableCell>

                      <TableCell className="py-2.5 align-top">
                        <EventChip eventType={row.event_type} />
                      </TableCell>

                      <TableCell className="min-w-0 py-2.5 align-top">
                        {row.conversation_id ? (
                          /* Clicking the name filters the trail to that one
                             thread. It is the filter the old bar asked for by
                             UUID, reached the way somebody actually arrives at
                             it — from a row they are already looking at. */
                          <button
                            type="button"
                            onClick={() =>
                              onQuery({ conversation: row.conversation_id ?? '', page: 1 })
                            }
                            className="min-w-0 max-w-full cursor-pointer text-left hover:underline"
                            title="Show only this conversation"
                          >
                            <p className="truncate text-sm font-medium">
                              {conversationName(where)}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {conversationKindLabel(where)}
                            </p>
                          </button>
                        ) : (
                          <p className="text-sm text-muted-foreground">Whole school</p>
                        )}
                      </TableCell>

                      <TableCell className="min-w-0 py-2.5 align-top">
                        <p className="line-clamp-2 text-sm">{chatActivityDetail(row)}</p>
                      </TableCell>

                      <TableCell className="py-2.5 align-top">
                        {/* `actor_id` is what decides "automatic", not the
                            name: the sync trigger writes "System · Smart Group
                            Sync" into `actor_name`, which would otherwise be
                            drawn as a person with the initials "S·S". */}
                        <PersonCell
                          name={row.actor_id ? row.actor_name : null}
                          sub={row.actor_id ? undefined : 'Automatic'}
                        />
                      </TableCell>

                      <TableCell className="px-4 py-2.5 text-right align-top sm:px-5">
                        <Button variant="ghost" size="sm" onClick={() => setSelected(row)}>
                          View
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* ── Narrow: the same rows, stacked ──────────────────────────── */}
          <ul className={cn('divide-y divide-border md:hidden', busy && 'opacity-60')}>
            {page.rows.map((row) => {
              const where = row.conversation_id
                ? conversations[row.conversation_id]
                : undefined;
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(row)}
                    className="w-full cursor-pointer space-y-2 px-4 py-3 text-left hover:bg-accent/30"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <EventChip eventType={row.event_type} />
                      <span className="ml-auto text-xs text-muted-foreground">
                        {formatDateTime(row.created_at)}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {row.conversation_id ? conversationName(where) : 'Whole school'}
                      </p>
                      <p className="line-clamp-2 text-sm text-muted-foreground">
                        {chatActivityDetail(row)}
                      </p>
                    </div>

                    <PersonCell
                      name={row.actor_id ? row.actor_name : null}
                      sub={row.actor_id ? undefined : 'Automatic'}
                    />
                  </button>
                </li>
              );
            })}
          </ul>

          <TablePager
            page={page.page}
            pageCount={page.pageCount}
            perPage={page.perPage}
            from={(page.page - 1) * page.perPage + 1}
            to={Math.min(page.page * page.perPage, page.total)}
            total={page.total}
            onPage={(next) => onQuery({ page: next })}
            onPerPage={(next) => onQuery({ per: next, page: 1 })}
          />
        </>
      )}

      <ChatActivityDetailDialog
        row={selected}
        conversation={
          selected?.conversation_id ? conversations[selected.conversation_id] : undefined
        }
        onClose={() => setSelected(null)}
      />
    </section>
  );
}

/** A labelled select. Five of them in a row is five copies of the same eight lines. */
function FilterSelect({
  id,
  label,
  value,
  display,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  /** Rendered as `SelectValue`'s children — a trigger left to resolve its own
      label paints blank until the content mounts, app-wide. */
  display: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-9 w-full">
          <SelectValue>{display}</SelectValue>
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  );
}

function activeChips(
  query: ChatActivityQuery,
  actors: ChatActivityActor[],
  conversations: Record<string, ChatConversationLabel>,
): Array<{ key: string; label: string; clear: Partial<ChatActivityQuery> }> {
  const chips: Array<{ key: string; label: string; clear: Partial<ChatActivityQuery> }> = [];

  if (query.q.trim()) chips.push({ key: 'q', label: `“${query.q.trim()}”`, clear: { q: '' } });
  if (query.area !== ALL) {
    chips.push({
      key: 'area',
      label: CHAT_AREA_LABELS[query.area],
      clear: { area: ALL, event: ALL },
    });
  }
  if (query.event !== ALL) {
    chips.push({ key: 'event', label: chatEventLabel(query.event), clear: { event: ALL } });
  }
  if (query.actor !== ALL) {
    chips.push({
      key: 'actor',
      label: actors.find((actor) => actor.id === query.actor)?.name ?? 'One person',
      clear: { actor: ALL },
    });
  }
  if (query.conversation) {
    chips.push({
      key: 'conversation',
      label: conversationName(conversations[query.conversation]),
      clear: { conversation: '' },
    });
  }
  if (query.sensitive) {
    chips.push({ key: 'sensitive', label: 'Worth a second look', clear: { sensitive: false } });
  }
  if (query.period !== 'all') {
    const preset = PERIODS.find((period) => period.key === query.period);
    chips.push({
      key: 'period',
      label:
        query.period === 'custom'
          ? `${query.from || 'any'} → ${query.to || 'now'}`
          : (preset?.label ?? 'A period'),
      clear: { period: 'all', from: '', to: '' },
    });
  }

  return chips;
}

/**
 * One entry, whole.
 *
 * ── Why the raw payload is still here ─────────────────────────────────────
 * This screen's second job is QA verification — "did sending five messages
 * write five `message.sent` rows against the right ids". That needs the actual
 * payload, not a paraphrase of it. What changed is the order: the sentence and
 * the named facts come first, because the reader who is NOT verifying a build
 * was being handed `{"hasAttachment": false}` and left to interpret it.
 */
function ChatActivityDetailDialog({
  row,
  conversation,
  onClose,
}: {
  row: ChatActivityLogRow | null;
  conversation: ChatConversationLabel | undefined;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  const meta = (row?.meta ?? {}) as Record<string, unknown>;
  const entries = Object.entries(meta);

  return (
    <Dialog open={Boolean(row)} onOpenChange={(open) => !open && onClose()}>
      {/* `sm:max-w-2xl`, not `max-w-2xl`: the dialog's own base rule is
          `sm:max-w-lg`, and an unprefixed width loses to it at every width
          that matters. */}
      <DialogContent className="sm:max-w-2xl">
        {row && (
          <>
            <DialogHeader>
              <DialogTitle>
                {row.conversation_id ? conversationName(conversation) : 'Whole school'}
              </DialogTitle>
              <DialogDescription>
                {row.conversation_id
                  ? conversationKindLabel(conversation)
                  : 'Not tied to one conversation'}{' '}
                · recorded {formatDateTime(row.created_at)}
              </DialogDescription>
            </DialogHeader>

            <div className="max-h-[70vh] space-y-5 overflow-y-auto">
              {/* What kind of entry this is — on the white body, not the band,
                  where the outline badge would be dark ink on colour. */}
              <div className="flex flex-wrap items-center gap-2">
                <EventChip eventType={row.event_type} />
                {isSensitiveChatEvent(row.event_type) && (
                  <Badge variant="warning" className="font-normal">
                    Worth a second look
                  </Badge>
                )}
                <Badge variant="outline" className="font-normal">
                  {CHAT_AREA_LABELS[chatEventArea(row.event_type)]}
                </Badge>
              </div>
              <p className="rounded-md border border-border bg-surface/60 px-3 py-2.5 text-sm">
                {chatActivityDetail(row)}
              </p>

              {/* Three columns, not four: `event_type` used to sit here as a
                  fourth, and a 24-character unbroken token in a quarter-width
                  cell wrapped as "group.settings_chan / ged". It is a
                  machine-readable value, so it has moved down to the ones that
                  come with a copy button. */}
              <div className="grid gap-4 rounded-md border border-border px-3 py-3 sm:grid-cols-3">
                <Fact label="Who" value={row.actor_id ? (row.actor_name ?? 'Unnamed') : 'System'} />
                <Fact label="When" value={formatDateTime(row.created_at)} />
                <Fact label="Record label" value={row.entity_label?.trim() || 'Not recorded'} />
              </div>

              <div className="space-y-2">
                <p className="text-sm font-semibold">Identifiers</p>
                <div className="space-y-1.5">
                  <IdRow label="Event" value={row.event_type} copied={copied} onCopy={setCopied} />
                  <IdRow
                    label="Conversation"
                    value={row.conversation_id}
                    copied={copied}
                    onCopy={setCopied}
                  />
                  <IdRow
                    label="Record"
                    value={row.entity_id}
                    copied={copied}
                    onCopy={setCopied}
                  />
                  <IdRow label="Actor" value={row.actor_id} copied={copied} onCopy={setCopied} />
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-sm font-semibold">
                  {entries.length === 0
                    ? 'Payload'
                    : `Payload · ${entries.length} field${entries.length === 1 ? '' : 's'}`}
                </p>

                {entries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    This event carries no payload. Everything it recorded is above.
                  </p>
                ) : (
                  <>
                    <div className="overflow-hidden rounded-md border border-border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-64">Field</TableHead>
                            <TableHead>Value</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {entries.map(([key, value]) => (
                            <TableRow key={key}>
                              <TableCell className="align-top font-medium">
                                {humaniseMetaKey(key)}
                              </TableCell>
                              <TableCell className="align-top text-sm">
                                {renderValue(value)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>

                    {/* The raw blob, still, for the QA use this screen was
                        built for — but folded away, because it is the reason
                        the dialog used to open on a wall of JSON. */}
                    <details className="group">
                      <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                        Show it as it was stored
                      </summary>
                      <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs">
                        {JSON.stringify(row.meta, null, 2)}
                      </pre>
                    </details>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** An id, with the copy button somebody quoting it down a phone needs. */
function IdRow({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string;
  value: string | null;
  copied: string | null;
  onCopy: (key: string | null) => void;
}) {
  if (!value) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="w-24 shrink-0 font-medium tracking-wide uppercase">{label}</span>
        <span>Not recorded</span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span className="w-24 shrink-0 font-medium tracking-wide uppercase">{label}</span>
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono break-all">{value}</code>
      <Button
        variant="ghost"
        size="sm"
        className="h-6 gap-1 px-2"
        onClick={() => {
          void navigator.clipboard.writeText(value);
          onCopy(label);
        }}
      >
        {copied === label ? (
          <Check className="size-3.5 text-success-strong" aria-hidden />
        ) : (
          <Copy className="size-3.5" aria-hidden />
        )}
        {copied === label ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

function renderValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value, null, 1);
  return String(value);
}
