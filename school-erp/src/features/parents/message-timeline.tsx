'use client';

import {
  Bell,
  CheckCheck,
  ChevronRight,
  CircleCheck,
  CircleSlash,
  Inbox,
  Mail,
  MessageCircle,
  MessageSquare,
  TriangleAlert,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { PanelEmpty, PortalPanel, type PanelTone } from '@/features/parents/portal-panel';
import { markRead } from '@/features/notifications/actions';
import { Button } from '@/components/ui/button';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { onSchoolClock } from '@/lib/school-time';
import { cn } from '@/lib/utils';
import type {
  PortalMessage,
  PortalMessageChannel,
  PortalMessageState,
} from '@/features/parents/message-history';

/**
 * The family's own post, with a tab per channel.
 *
 * ── Why the tabs are a strip of buttons and not `<Tabs>` ───────────────────
 * The segmented control in `components/ui/tabs.tsx` gives every trigger
 * `flex-1` inside a `w-fit` track, which is the right object for three short
 * words and the wrong one for five labels each carrying a glyph and a count: at
 * 390px the five of them squeeze to 70px and clip to "What…". So this is the
 * same scrolling strip the staff mailbox uses for its folders — icon chip,
 * label, count pill, swipeable, scrollbar hidden — which keeps the two screens
 * one product and lets the row be as wide as its labels need.
 *
 * ── Why the filtering is client-side ──────────────────────────────────────
 * The whole window is already in the page: a family's history is a few hundred
 * rows, not a register. Tabs that each cost a server round trip would make
 * switching between "did the app tell me" and "did the email go" — which is ONE
 * question a parent asks twice in four seconds — feel like navigation. Nothing
 * here is in the URL either, so a tap is never undone by an RSC transition
 * landing behind it.
 */

/*
 * Every channel a message to this family may have come by, so a row keeps its
 * badge. SMS and WhatsApp stay for messages sent before they were withdrawn
 * (2026-12-18); they are not offered as tabs — see `TABS`.
 */
const CHANNELS: {
  value: PortalMessageChannel | 'all';
  label: string;
  icon: AppIcon;
  chip: string;
  tone: PanelTone;
  /** What the panel says it is, once this tab is the open one. */
  hint: string;
  /** The line when this tab has nothing in it. */
  empty: string;
}[] = [
  {
    value: 'all',
    label: 'Everything',
    icon: Inbox,
    chip: 'nav-chip [--nav-h:163]',
    tone: 'emerald',
    hint: 'Every message the school has sent you, newest first.',
    empty: 'The school has not sent you anything yet.',
  },
  {
    value: 'app',
    label: 'App',
    icon: Bell,
    chip: 'nav-chip [--nav-h:292]',
    tone: 'violet',
    hint: 'Notifications waiting for you inside the portal.',
    empty: 'No notifications in the app yet.',
  },
  {
    value: 'sms',
    label: 'SMS',
    icon: MessageSquare,
    chip: 'nav-chip [--nav-h:38]',
    tone: 'amber',
    hint: 'Text messages sent to the number the school has on file.',
    empty: 'No text messages have been sent to your number.',
  },
  {
    value: 'email',
    label: 'Email',
    icon: Mail,
    chip: 'nav-chip [--nav-h:228]',
    tone: 'sky',
    hint: 'Emails sent to the address the school has on file.',
    empty: 'No emails have been sent to your address.',
  },
  {
    value: 'whatsapp',
    label: 'WhatsApp',
    icon: MessageCircle,
    chip: 'nav-chip [--nav-h:152]',
    tone: 'emerald',
    hint: 'WhatsApp messages sent to the number the school has on file.',
    empty: 'No WhatsApp messages have been sent to you.',
  },
];

/** The tabs: the channels still offered, and everything. */
const TABS = CHANNELS.filter((entry) => entry.value !== 'sms' && entry.value !== 'whatsapp');

/**
 * What became of a message, said to the person it was for.
 *
 * The log's own words are `sent`, `failed` and `skipped`, and none of the three
 * is a sentence a family should be handed. "Sent" in particular is the one that
 * must not be printed as-is: it means a gateway ACCEPTED the message, which is
 * not the same as a phone ringing — so the panel's footer says so in words
 * rather than letting a green tick imply a delivery nobody can prove.
 */
const STATES: Record<
  PortalMessageState,
  { label: string; chip: string; icon: AppIcon; note: string | null }
> = {
  received: {
    label: 'In your app',
    chip: 'bg-info-subtle text-info-strong',
    icon: Bell,
    note: null,
  },
  accepted: {
    label: 'Sent',
    chip: 'bg-success-subtle text-success-strong',
    icon: CircleCheck,
    note: null,
  },
  failed: {
    label: 'Did not reach you',
    chip: 'bg-destructive-subtle text-destructive',
    icon: TriangleAlert,
    note: 'The school was told this one failed.',
  },
  not_sent: {
    label: 'Not sent',
    chip: 'bg-warning-subtle text-warning-strong',
    icon: CircleSlash,
    note: 'Nothing was attempted on this channel.',
  },
};

/**
 * "Today", "Yesterday", or the date — the heading a run of rows sits under.
 *
 * ── Both dates on the SCHOOL's clock, not the browser's ────────────────────
 * This read `then.getFullYear()/getMonth()/getDate()` against the same of
 * `new Date()`, i.e. the viewer's own calendar. For a parent in IST that is the
 * right answer by coincidence; for a parent working abroad it is not, and the
 * disagreement lands in the worst possible place — the LIST heads a run of
 * rows "Today" on the browser's reckoning while the detail page behind them
 * states the school's clock, which is the school's record and the fact the
 * screen exists to settle. The list is also the surface that sets the
 * expectation before the row is opened.
 *
 * `onSchoolClock` is a pure function (`lib/school-time.ts`) and safe in a
 * client component: it re-points an instant so that reading its LOCAL fields
 * gives IST on any host. Both sides of the subtraction go through it, so the
 * comparison is one calendar's.
 */
function dayLabel(iso: string): string {
  const then = onSchoolClock(new Date(iso));
  const today = onSchoolClock(new Date());
  const days = Math.round(
    (new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() -
      new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()) /
      86_400_000,
  );
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  // `formatDate` is already on the school's clock — see `lib/format.ts`.
  return formatDate(iso);
}

function timeLabel(iso: string): string {
  return formatDate(iso, 'h:mm a');
}

/**
 * One line of the message, for the list.
 *
 * The row says WHICH message this is, not what it says — that is what opening
 * it is for. A body printed in full turned the register into a column of
 * paragraphs where every row was a different height and nothing lined up, and
 * the four-line fee reminder buried the three rows under it.
 */
function summarise(body: string | null): string | null {
  if (!body) return null;
  /*
   * Flattened, not first-line. A message composed with paragraphs opens on its
   * salutation, so taking the first line gave half the list a summary reading
   * "Dear Parent," — which says nothing and says it in every row. Collapsing
   * the breaks runs the opening into the sentence that follows it, which is
   * what the reader is actually scanning for.
   */
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > 0 ? flat : null;
}

/**
 * A row in the register.
 *
 * ── Why it is a link and not an expander ──────────────────────────────────
 * Same answer the staff reader reached: a message is a thing a family comes
 * back to — read out to the office on the phone, opened again when a due date
 * is disputed — and an expander has no address to come back to. So the row
 * navigates to `/parent/messages/<source>/<id>`.
 *
 * ── The alignment, and what it gives up at 390px ─────────────────────────
 * The chip, the text and the chevron are a flex row, and inside the text the
 * title and the status sit on one line with the status pushed to its own right
 * edge at a fixed width — so every badge and every clock lands on the same two
 * columns down the list however long the titles are. That is the whole
 * difference between a register and a pile.
 *
 * Below `sm` the status WRAPS to its own line rather than squeezing the title,
 * which is the rule `PanelRow` already follows here. Held on one line it cost
 * the title 170px of a 294px column and the register read "Academics — holi…",
 * "Unit Test I result pu…" — the half of the row that says which message this
 * is, clipped, on every row. A row one line taller is the cheaper loss.
 */
function MessageRow({
  message,
  channelChip,
}: {
  message: PortalMessage;
  channelChip: { icon: AppIcon; chip: string; label: string };
}) {
  const state = STATES[message.state];
  const Glyph = channelChip.icon;
  const StateGlyph = state.icon;
  const summary = summarise(message.body);

  return (
    <li>
      <Link
        href={`/parent/messages/${message.source}/${message.id}`}
        className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
      >
        <span
          className={cn(
            'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl',
            channelChip.chip,
          )}
        >
          <Glyph className="size-4" aria-hidden />
          <span className="sr-only">{channelChip.label}</span>
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="flex min-w-0 flex-1 basis-48 items-center gap-2">
              {/* One line, clipped. A wrapping title is what made the rows
                  different heights, and the whole subject is one tap away. */}
              <span className="truncate text-sm font-semibold">{message.title}</span>
              {message.unread && (
                <span
                  className="size-2 shrink-0 rounded-full bg-info"
                  title="Unread"
                  aria-label="Unread"
                />
              )}
            </span>

            <span className="ml-auto flex shrink-0 items-center justify-end gap-2 sm:w-[11.5rem]">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold whitespace-nowrap',
                  state.chip,
                )}
              >
                <StateGlyph className="size-3" aria-hidden />
                {state.label}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {timeLabel(message.at)}
              </span>
            </span>
          </span>

          {summary && (
            <span className="mt-0.5 block truncate text-sm text-muted-foreground">
              {summary}
            </span>
          )}

          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {message.about && (
              <span className="rounded-md bg-muted px-1.5 py-0.5 font-medium text-foreground">
                {message.about}
              </span>
            )}
            {message.to && <span className="truncate">{message.to}</span>}
            {message.attempts > 1 && (
              <span className="tabular-nums">{message.attempts} attempts</span>
            )}
          </span>
        </span>

        <ChevronRight
          className="mt-2.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </Link>
    </li>
  );
}

export function MessageTimeline({
  items,
  truncated,
}: {
  items: PortalMessage[];
  /** True when the log came back at its cap, so this is a recent window. */
  truncated: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<PortalMessageChannel | 'all'>('all');
  const [cleared, setCleared] = useState(false);
  const [pending, startTransition] = useTransition();

  const counts = useMemo(() => {
    const out: Record<string, number> = { all: items.length };
    for (const item of items) out[item.channel] = (out[item.channel] ?? 0) + 1;
    return out;
  }, [items]);

  const unread = useMemo(
    () => (cleared ? 0 : items.filter((item) => item.unread).length),
    [items, cleared],
  );

  /**
   * The filing tags actually present, newest first, and the one chosen.
   *
   * ── Why a second strip ───────────────────────────────────────────────────
   * 0589 put a tag on a campaign so a family could tell "Fee instalment due
   * 10 September" from "PTM on Saturday", and the portal read the column
   * nowhere: a parent hunting the fee message had three hundred rows and a
   * channel filter that cannot help, because every one of them came by the
   * same channel. The phone has narrowed by tag since the column existed
   * (`MessagesPane`'s `_tags`), so this is the strip that was missing here.
   *
   * Built from the window rather than from `COMPOSE_TAGS`: a school that has
   * never tagged anything gets no strip at all, and one that uses three sees
   * three — a row of twelve chips eleven of which match nothing is worse than
   * no row.
   */
  const tags = useMemo(() => {
    const seen: string[] = [];
    for (const item of items) {
      if (item.tag && !seen.includes(item.tag)) seen.push(item.tag);
    }
    return seen;
  }, [items]);
  const [tagFilter, setTagFilter] = useState<string | null>(null);

  /* A tag chosen and then no longer present — the window moved on, or the
     channel tab narrowed it away — must not leave an empty list behind a
     chip that is no longer drawn. Derived rather than stored, so it cannot go
     stale. */
  const tag = tagFilter && tags.includes(tagFilter) ? tagFilter : null;

  const shown = useMemo(
    () =>
      items.filter(
        (item) =>
          (tab === 'all' || item.channel === tab) && (tag === null || item.tag === tag),
      ),
    [items, tab, tag],
  );

  /** Rows under their day, in the order they already arrived in. */
  const days = useMemo(() => {
    const groups: { day: string; rows: PortalMessage[] }[] = [];
    for (const row of shown) {
      const day = dayLabel(row.at);
      const last = groups.at(-1);
      if (last?.day === day) last.rows.push(row);
      else groups.push({ day, rows: [row] });
    }
    return groups;
  }, [shown]);

  const active = TABS.find((entry) => entry.value === tab) ?? TABS[0];

  function clearUnread() {
    startTransition(async () => {
      await markRead();
      // Locally first, so the dot clears on the tap rather than ten seconds
      // later when the refresh lands — and `cleared` survives that refresh,
      // which is what stops the list snapping back to unread in between.
      setCleared(true);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <nav
        aria-label="Channel"
        className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto rounded-xl border border-card-border bg-card p-1.5 shadow-[var(--card-shadow)]"
      >
        {TABS.map((entry) => {
          const selected = tab === entry.value;
          const count = counts[entry.value] ?? 0;

          return (
            <button
              key={entry.value}
              type="button"
              aria-current={selected ? 'page' : undefined}
              onClick={() => setTab(entry.value)}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors',
                selected
                  ? 'bg-surface font-semibold text-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground',
              )}
            >
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-md',
                  selected ? entry.chip : 'bg-muted text-muted-foreground',
                )}
              >
                <entry.icon className="size-3.5" aria-hidden />
              </span>
              <span className="whitespace-nowrap">{entry.label}</span>
              <span
                className={cn(
                  'rounded-full px-1.5 text-[0.6875rem] font-semibold tabular-nums',
                  selected ? 'bg-primary/15 text-primary-strong' : 'bg-muted text-muted-foreground',
                )}
              >
                {count}
              </span>
            </button>
          );
        })}
      </nav>

      {/* The tag strip, drawn only where the school has filed anything under
          one. Composes with the channel strip above rather than replacing it:
          "the fee messages that came by email" is a real question, and two
          independent filters answer it without a third control. */}
      {tags.length > 0 && (
        <nav
          aria-label="Subject"
          className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1"
        >
          <button
            type="button"
            aria-current={tag === null ? 'page' : undefined}
            onClick={() => setTagFilter(null)}
            className={cn(
              'shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              tag === null
                ? 'border-primary bg-primary/10 text-primary-strong'
                : 'border-card-border bg-card text-muted-foreground hover:text-foreground',
            )}
          >
            Everything
          </button>
          {tags.map((entry) => (
            <button
              key={entry}
              type="button"
              aria-current={tag === entry ? 'page' : undefined}
              onClick={() => setTagFilter(tag === entry ? null : entry)}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                tag === entry
                  ? 'border-primary bg-primary/10 text-primary-strong'
                  : 'border-card-border bg-card text-muted-foreground hover:text-foreground',
              )}
            >
              {entry}
            </button>
          ))}
        </nav>
      )}

      <PortalPanel
        tone={active.tone}
        icon={active.icon}
        title={active.value === 'all' ? 'Your messages' : `${active.label} messages`}
        hint={active.hint}
        actions={
          /* Only where unread MEANS something. "Mark 3 read" over a list of
             text messages is a control for rows that are not on the screen —
             unread is a property of the bell, and the bell is the App tab. */
          unread > 0 && (tab === 'all' || tab === 'app') ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={clearUnread}
            >
              <CheckCheck className="size-3.5" aria-hidden />
              Mark {unread} read
            </Button>
          ) : undefined
        }
        footer={
          <>
            {/* The honest sentence, and only where it applies. `sent` is a
                gateway's acknowledgement and nothing more, and a page of green
                ticks that quietly meant "delivered" would be the one claim this
                screen must not make — but there is no gateway behind an app
                notification, so saying it on that tab would be explaining a
                word the tab does not use. */}
            {tab === 'app'
              ? 'These are the notifications the portal has kept for you. The bell at the top shows the newest.'
              : '“Sent” means your network accepted the message — not that it was opened. Repeated attempts on one day are grouped.'}
            {truncated && ' Older messages than these are not kept on this page.'}
          </>
        }
        /* The panel holds the whole list, so it gets no inner padding of its
           own: the rows carry theirs and the day headings run edge to edge. */
        bodyClassName="p-0"
      >
        {shown.length === 0 ? (
          /* A tag can empty a tab that is not empty — "the fee messages, by
             email" where every fee message came by app — and the channel's own
             sentence ("no emails yet") would then be false. Say which filter
             is doing it instead. */
          <PanelEmpty>
            {tag !== null
              ? `Nothing filed under ${tag}${active.value === 'all' ? '' : ` in ${active.label}`}.`
              : active.empty}
          </PanelEmpty>
        ) : (
          <div className="divide-y divide-border">
            {days.map((group) => (
              <section key={group.day}>
                {/* Not sticky. Two bars above this page are already sticky —
                    the header at `top-0` and the app strip at `top-14` — and a
                    third one pinned to the viewport slides UNDER both of them
                    at the first scroll, which reads as a rendering fault. A
                    date is a divider here, not a thing to keep on screen. */}
                <h3 className="bg-surface/70 px-4 py-1.5 text-xs font-semibold text-muted-foreground">
                  {group.day}
                </h3>
                <ul className="divide-y divide-border">
                  {group.rows.map((row) => {
                    const meta = CHANNELS.find((entry) => entry.value === row.channel) ?? active;
                    return (
                      <MessageRow
                        key={`${row.source}:${row.id}`}
                        message={row}
                        channelChip={{ icon: meta.icon, chip: meta.chip, label: meta.label }}
                      />
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
      </PortalPanel>
    </div>
  );
}
