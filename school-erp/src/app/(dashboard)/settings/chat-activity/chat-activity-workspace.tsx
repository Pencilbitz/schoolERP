'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

import {
  ArrowLeft,
  Eye,
  Lock,
  MessagesSquare,
  Send,
  UsersRound,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  isSensitiveChatEvent,
  type ChatConversationLabel,
} from '@/features/chat/activity-catalogue';
import type {
  ChatActivityActor,
  ChatActivityDigestRow,
  ChatActivityPage,
} from '@/features/chat/activity-log-queries';
import { useTransition } from '@/hooks/use-transition';
import { formatRelative } from '@/lib/format';
import { Figure } from '@/components/shared/board-atoms';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { ChatActivityBoard } from './chat-activity-board';
import { chatActivityQueryToParams, type ChatActivityQuery } from './query';

/**
 * Chat activity — one trail, its figures, and the address bar.
 *
 * ── Why the figures move with the filter ──────────────────────────────────
 * They describe what is CURRENTLY in view, not the table's lifetime totals:
 * "412 entries, 9 of them worth a second look, by 6 people" is the sentence
 * that tells a reader whether the filter they just set found anything before
 * they start reading rows. A static "everything ever recorded" row would be
 * decoration, and worse, it would contradict the table under it.
 *
 * ── Why the filters live in the URL ───────────────────────────────────────
 * A finding on an oversight screen is a thing people send each other — "this
 * link, third row down". One writer for the address bar, here, so the export,
 * the tiles and the table cannot be built from three different readings of it.
 */
export function ChatActivityWorkspace({
  activity,
  digest,
  digestCapped,
  eventTypes,
  actors,
  conversations,
  query,
}: {
  activity: ChatActivityPage;
  digest: ChatActivityDigestRow[];
  /** True when the match was longer than the digest's cap, so the figures
      describe the most recent slice rather than all of it. */
  digestCapped: boolean;
  eventTypes: string[];
  actors: ChatActivityActor[];
  /** Every conversation in the school, by id — the trail stores only ids. */
  conversations: Record<string, ChatConversationLabel>;
  query: ChatActivityQuery;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [busy, startNavigation] = useTransition();

  /**
   * `scroll: false` because a filter change is not a navigation: scrolling the
   * reader back to the top after they narrowed the list forty rows down is the
   * single most annoying thing a filtered table can do.
   */
  const onQuery = useCallback(
    (patch: Partial<ChatActivityQuery>) => {
      const next = chatActivityQueryToParams({ ...query, ...patch });
      // Anything the screen does not own — `?back=` is an app-wide convention
      // — is carried through rather than dropped.
      for (const [key, value] of params.entries()) {
        if (!OWNED.has(key) && !next.has(key)) next.set(key, value);
      }
      startNavigation(() => router.push(`?${next.toString()}`, { scroll: false }));
    },
    [params, query, router],
  );

  const figures = useMemo(() => {
    let messages = 0;
    let sensitive = 0;
    let automatic = 0;
    const people = new Set<string>();
    const threads = new Set<string>();

    for (const row of digest) {
      if (row.event_type === 'message.sent') {
        messages += 1;
        if (row.conversation_id) threads.add(row.conversation_id);
      }
      if (isSensitiveChatEvent(row.event_type)) sensitive += 1;
      if (row.actor_id) people.add(row.actor_id);
      else automatic += 1;
    }

    return {
      messages,
      sensitive,
      automatic,
      people: people.size,
      threads: threads.size,
      latest: digest[0]?.created_at ?? null,
    };
  }, [digest]);

  /** "in the most recent 5,000" — said once, wherever a figure is a slice. */
  const cap = digestCapped ? ` (most recent ${digest.length.toLocaleString('en-IN')})` : '';

  return (
    <div className="space-y-5">
      {/* ── The title card ───────────────────────────────────────────────
          Its own card rather than the app's `PageHeader`, so this screen sits
          in the same frame as Audit & activity next door — the two are read
          one after the other, and a different chrome on each makes them look
          like different products. */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-info via-info/60 to-info/5"
          aria-hidden
        />

        <div className="flex flex-wrap items-start gap-4 bg-gradient-to-br from-info-subtle/50 to-transparent px-4 py-4 sm:px-5">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label="Back to the previous page"
          >
            <PreviousPageLink fallbackHref="/settings">
              <ArrowLeft className="size-5" aria-hidden />
            </PreviousPageLink>
          </Button>

          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-info-subtle text-info-strong"
            aria-hidden
          >
            <MessagesSquare className="size-5" />
          </span>

          <div className="min-w-52 flex-1 space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">Chat activity</h1>
            <p className="text-sm text-muted-foreground">
              Every message sent, edited, deleted, starred, pinned, reacted to or forwarded,
              plus group membership and Smart Group sync. All of it is
              recorded as it happens, whatever the filters below say.
            </p>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-surface/80 px-2.5 py-1 text-xs text-muted-foreground ring-1 ring-border ring-inset">
            <Lock className="size-3.5" aria-hidden />
            Append-only
          </span>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure
          icon={MessagesSquare}
          tone="info"
          value={activity.total.toLocaleString('en-IN')}
          label={activity.total === 1 ? 'entry in view' : 'entries in view'}
          hint={figures.latest ? `most recent ${formatRelative(figures.latest)}` : 'nothing yet'}
        />
        <Figure
          icon={Send}
          tone="primary"
          value={figures.messages.toLocaleString('en-IN')}
          label={figures.messages === 1 ? 'message sent' : 'messages sent'}
          hint={
            figures.messages === 0
              ? `no message traffic${cap}`
              : `across ${figures.threads} conversation${figures.threads === 1 ? '' : 's'}${cap}`
          }
        />
        <Figure
          icon={Eye}
          tone={figures.sensitive > 0 ? 'warning' : 'success'}
          value={figures.sensitive.toLocaleString('en-IN')}
          label="worth a second look"
          hint={
            figures.sensitive > 0
              ? `monitor views, deletions, forwards${cap}`
              : `nothing was read, removed or copied out${cap}`
          }
        />
        <Figure
          icon={UsersRound}
          tone="neutral"
          value={figures.people.toLocaleString('en-IN')}
          label={figures.people === 1 ? 'person acted' : 'people acted'}
          hint={
            figures.automatic > 0
              ? `${figures.automatic.toLocaleString('en-IN')} entries were automatic`
              : 'nothing here was automatic'
          }
        />
      </div>

      <ChatActivityBoard
        page={activity}
        digest={digest}
        digestCapped={digestCapped}
        eventTypes={eventTypes}
        actors={actors}
        conversations={conversations}
        query={query}
        onQuery={onQuery}
        busy={busy}
      />
    </div>
  );
}

/** The parameters this screen writes, so everything else survives a filter change. */
const OWNED = new Set([
  'q',
  'area',
  'event',
  'actor',
  'conversation',
  'sensitive',
  'period',
  'from',
  'to',
  'page',
  'per',
]);
