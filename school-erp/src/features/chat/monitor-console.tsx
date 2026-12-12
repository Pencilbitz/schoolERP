'use client';

import {
  Building2,
  Eye,
  GraduationCap,
  Loader2,
  MessageSquare,
  Megaphone,
  PenLine,
  Search,
  Users,
} from '@/components/icon-set';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type {
  MonitoredConversationSummary,
  MonitoredConversationsPage,
  MonitorReach,
} from '@/features/chat/queries';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';

/** One tile per kind of conversation, matching the colours the chat list already uses. */
const KIND_TILE: Record<MonitoredConversationSummary['kind'], string> = {
  class: 'bg-blue-100 text-blue-600 dark:bg-blue-950/60',
  department: 'bg-purple-100 text-purple-600 dark:bg-purple-950/60',
  custom: 'bg-orange-100 text-orange-600 dark:bg-orange-950/60',
  broadcast: 'bg-teal-100 text-teal-600 dark:bg-teal-950/60',
  direct: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60',
};

const KIND_LABEL: Record<MonitoredConversationSummary['kind'], string> = {
  class: 'Class group',
  department: 'Department group',
  custom: 'Group',
  broadcast: 'Broadcast list',
  direct: 'One-to-one chat',
};

function KindIcon({ kind }: { kind: MonitoredConversationSummary['kind'] }) {
  if (kind === 'class') return <GraduationCap className="size-5" aria-hidden />;
  if (kind === 'department') return <Building2 className="size-5" aria-hidden />;
  if (kind === 'broadcast') return <Megaphone className="size-5" aria-hidden />;
  if (kind === 'direct') return <MessageSquare className="size-5" aria-hidden />;
  return <Users className="size-5" aria-hidden />;
}

/**
 * Why a row is on the list, said plainly.
 *
 * A monitor holding three assignments otherwise has no way to tell which of
 * them put two strangers' private chat in front of them — and "why am I being
 * shown this" is the first question any supervision screen has to answer about
 * itself.
 */
/** Said once above the list when every row shares it — the long form of the chip. */
const REACH_SENTENCE: Record<MonitorReach, string> = {
  administrator: 'You see every conversation in this school, because you are an administrator.',
  school: 'You have been assigned to watch every conversation in this school.',
  section: 'These come from the classes you have been assigned to watch.',
  department: 'These come from the departments you have been assigned to watch.',
};

const REACH_LABEL: Record<MonitorReach, string> = {
  administrator: 'As an administrator',
  school: 'School-wide',
  section: 'Class monitor',
  department: 'Department monitor',
};

type KindFilter = 'all' | 'direct' | 'class' | 'department' | 'other';

function matchesFilter(row: MonitoredConversationSummary, filter: KindFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'other') return row.kind === 'custom' || row.kind === 'broadcast';
  return row.kind === filter;
}

/**
 * Everything this member of staff may watch.
 *
 * Client-side rather than a server page, because the search is the point: an
 * administrator's list is every conversation in the school, and a list that
 * long is only usable if you can type a parent's name into it. The search goes
 * back to the database (it matches participant names, which are not on screen
 * for a group) and the kind filter is applied here, over what came back.
 */
export function MonitorConsole({
  initial,
  search: searchAction,
}: {
  initial: MonitoredConversationsPage;
  search: (options: { search?: string; limit?: number }) => Promise<ActionResult<MonitoredConversationsPage>>;
}) {
  const [page, setPage] = useState(initial);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<KindFilter>('all');
  const [searching, startSearch] = useTransition();

  // The server already rendered the unsearched list; re-asking for it the
  // moment the component mounts is a second identical query for the same rows.
  const hasSearched = useRef(false);

  // Debounced, and only once the term is worth a query: a single character
  // against every conversation in a school is a scan that returns everything.
  useEffect(() => {
    const term = query.trim();
    if (term.length > 0 && term.length < 2) return;
    if (term === '' && !hasSearched.current) return;
    hasSearched.current = true;
    const timer = window.setTimeout(() => {
      startSearch(async () => {
        const result = await searchAction({ search: term });
        if (result.ok) setPage(result.data);
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query, searchAction]);

  const rows = page.rows.filter((row) => matchesFilter(row, filter));
  const truncated = page.total > page.rows.length;

  /**
   * Whether every row on the list is here for the same reason, and carries the
   * same permission.
   *
   * It nearly always is — an administrator's list is 29 rows all saying "As an
   * administrator" and "Can step in". Printing an invariant once per row is not
   * information, it is 58 chips the eye has to read past to reach the names,
   * and it pushed the last-message line into second place on a screen whose job
   * is to show you what has been said. So a uniform answer is stated once,
   * above the list; the chips come back the moment a monitor holds two
   * different kinds of reach and the difference starts to matter.
   */
  const reaches = new Set(page.rows.map((row) => row.reach));
  const uniformReach = reaches.size === 1 ? [...reaches][0] : null;
  const intervenes = new Set(page.rows.map((row) => row.canIntervene));
  const uniformIntervene = intervenes.size === 1 ? [...intervenes][0] : null;

  const counts = {
    all: page.rows.length,
    direct: page.rows.filter((r) => r.kind === 'direct').length,
    class: page.rows.filter((r) => r.kind === 'class').length,
    department: page.rows.filter((r) => r.kind === 'department').length,
    other: page.rows.filter((r) => r.kind === 'custom' || r.kind === 'broadcast').length,
  };

  if (initial.rows.length === 0 && query.trim() === '') {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-none border border-dashed border-border bg-card px-6 py-14 text-center">
        <div className="flex size-16 items-center justify-center rounded-2xl bg-cyan-100 text-cyan-600 dark:bg-cyan-950/60">
          <Eye className="size-7" aria-hidden />
        </div>
        <p className="mt-1 text-sm font-extrabold">Nothing to monitor</p>
        <p className="max-w-80 text-[11px] text-muted-foreground">
          No class, department or school-wide watch has been assigned to you. An administrator sets this up under
          Settings → Chat monitors.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by group name, or by who is in the conversation…"
            className="pl-9"
          />
          {searching && (
            <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden />
          )}
        </div>
        {/* Four labelled tabs do not fit a phone; scrolling them beats truncating each one to "Depart…". */}
        <Tabs
          value={filter}
          onValueChange={(value) => setFilter(value as KindFilter)}
          className="-mx-1 max-w-full overflow-x-auto px-1 pb-0.5"
        >
          <TabsList className="w-max">
            <TabsTrigger value="all">All ({counts.all})</TabsTrigger>
            <TabsTrigger value="direct">One-to-one ({counts.direct})</TabsTrigger>
            <TabsTrigger value="class">Classes ({counts.class})</TabsTrigger>
            <TabsTrigger value="department">Departments ({counts.department})</TabsTrigger>
            {counts.other > 0 && <TabsTrigger value="other">Other ({counts.other})</TabsTrigger>}
          </TabsList>
        </Tabs>
      </div>

      {uniformReach && (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-1 text-[11px] text-muted-foreground">
          <span className="rounded-full border border-cyan-300 bg-cyan-50 px-1.5 py-px text-[9px] font-bold text-cyan-700 uppercase dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300">
            {REACH_LABEL[uniformReach]}
          </span>
          {REACH_SENTENCE[uniformReach]}
          {uniformIntervene === true && ' You can also step into any of them — what you write is marked as coming from a monitor.'}
          {uniformIntervene === false && ' Read-only: you can watch these, not write in them.'}
        </p>
      )}

      {rows.length === 0 ? (
        <div className="rounded-none border border-dashed border-border bg-card px-6 py-12 text-center">
          <p className="text-xs font-bold">Nothing matches</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            No conversation you can watch matches that.
          </p>
        </div>
      ) : (
        <ul className="grid gap-2.5 xl:grid-cols-2">
          {rows.map((row) => (
            <li key={row.conversationId}>
              <Link
                href={`/chat/monitor/${row.conversationId}`}
                className="group flex items-center gap-3 rounded-none border border-border/80 bg-card p-3.5 shadow-xs transition-all hover:border-emerald-500/40 hover:shadow-sm"
              >
                <div
                  className={cn(
                    'flex size-11 shrink-0 items-center justify-center rounded-xl',
                    KIND_TILE[row.kind],
                  )}
                >
                  <KindIcon kind={row.kind} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <p className="truncate text-xs font-extrabold">{row.name}</p>
                    {row.lastMessageAt && (
                      <span className="ml-auto shrink-0 text-[10px] text-muted-foreground tabular-nums">
                        {formatRelative(row.lastMessageAt)}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {row.lastMessagePreview || 'Nothing has been said yet'}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-border/70 px-1.5 py-px text-[9px] font-bold tracking-wide text-muted-foreground uppercase">
                      {KIND_LABEL[row.kind]}
                      {row.kind !== 'direct' && ` · ${row.memberCount}`}
                    </span>
                    {uniformReach === null && (
                      <span className="rounded-full border border-cyan-300 bg-cyan-50 px-1.5 py-px text-[9px] font-bold text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300">
                        {REACH_LABEL[row.reach]}
                      </span>
                    )}
                    {uniformIntervene === null && row.canIntervene && (
                      <span className="flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-px text-[9px] font-bold text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                        <PenLine className="size-2.5" aria-hidden />
                        Can step in
                      </span>
                    )}
                  </div>
                </div>
                <Eye
                  className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-emerald-600"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
        </ul>
      )}

      {/*
        Never silently. The listing is capped in the database, and a console
        showing the newest 200 of 4,000 with nothing said about it reads as
        "this is all of them" — which is exactly the wrong thing for a screen
        somebody is using to check whether anything is wrong.
      */}
      {truncated && (
        <p className="px-1 text-[11px] text-muted-foreground">
          Showing the {page.rows.length} most recent of {page.total} conversations you can watch. Search to reach the
          rest.
        </p>
      )}
    </div>
  );
}
