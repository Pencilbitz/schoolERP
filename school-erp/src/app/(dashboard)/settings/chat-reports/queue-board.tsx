'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  Check,
  Clock,
  Eye,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from '@/components/icons';
import { Figure, Tickable, TablePager } from '@/components/shared/board-atoms';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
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
import { notifyActionFailure } from '@/components/feedback/notice';
import { resolveReport, takeDownMessage } from '@/features/chat/actions';
import type {
  FlaggedReportsPage,
  ModerationReport,
  ReportSource,
} from '@/features/chat/moderation-queries';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { ink, wash } from '@/lib/hue';
import { cn } from '@/lib/utils';
import type { ChatReportStatus } from '@/types/database';
import { ReportPanel, type Decision } from './report-panel';

const STATUS_TABS: { key: ChatReportStatus; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'dismissed', label: 'Dismissed' },
];

const SOURCE_LABEL: Record<ReportSource, string> = {
  all: 'Everything',
  human: 'Reported by a person',
  system: 'Flagged by the word list',
};

const HUE = 25;

/**
 * The review queue.
 *
 * ── What changed, and why ─────────────────────────────────────────────────
 * This screen used to be a five-column table with two buttons on the end. It
 * could not answer who wrote the flagged message (the column did not exist and
 * neither did the data behind it), could not reach page two (the reader
 * computed `pageCount` and the table never drew a pager, so report 51 onwards
 * was unreachable), showed nothing at all on the Resolved tab beyond the same
 * five columns — not who decided, not when, not why — and offered no way to
 * act on the message itself.
 *
 * ── Why the filters live in the URL ────────────────────────────────────────
 * Paging and the status cut are decided on the server, so they have to survive
 * a refresh and a Back. It also makes a state of this queue an address: "the
 * eleven automatic flags still open" is a link somebody can send, rather than
 * a set of clicks they have to describe.
 */
export function QueueBoard({
  reports,
  status,
  source,
  search,
  canEdit,
}: {
  reports: FlaggedReportsPage;
  status: ChatReportStatus;
  source: ReportSource;
  search: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();

  const [term, setTerm] = useState(search);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [opened, setOpened] = useState<ModerationReport | null>(null);
  const [pending, startTransition] = useTransition();

  /** Every navigation on this board goes through here, so `page` is reset
      wherever a filter moves — landing on page 4 of a 1-page result is the
      classic way a filtered list reads as empty. */
  function go(changes: Record<string, string | null>, keepPage = false) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    if (!keepPage) next.delete('page');
    setPicked(new Set());
    router.push(`?${next.toString()}`, { scroll: false });
  }

  const allOnPage = useMemo(() => reports.rows.map((row) => row.id), [reports.rows]);
  const allPicked = allOnPage.length > 0 && allOnPage.every((id) => picked.has(id));

  function toggle(id: string) {
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /**
   * Decides a report, and every other report sitting on the same message.
   *
   * `siblingIds` is what makes that possible without a second round trip: a
   * message four people reported is four rows saying one thing, and a queue
   * that made you dismiss the same complaint four times is a queue that looks
   * unworked long after it was worked.
   */
  function decide(rows: ModerationReport[], decision: Decision, note: string) {
    const ids = [...new Set(rows.flatMap((row) => row.siblingIds))];

    return (async () => {
      if (decision === 'takedown') {
        const target = rows[0];
        const result = await takeDownMessage({ messageId: target.message_id, note: note || undefined });
        if (!result.ok) {
          notifyActionFailure(result);
          return;
        }
        toast.success('Message taken down, and its reports resolved.');
      } else {
        const result = await resolveReport({ reportIds: ids, status: decision, note: note || undefined });
        if (!result.ok) {
          notifyActionFailure(result);
          return;
        }
        const count = result.data;
        toast.success(
          decision === 'resolved'
            ? `${count} report${count === 1 ? '' : 's'} resolved.`
            : `${count} report${count === 1 ? '' : 's'} dismissed.`,
        );
      }
      setOpened(null);
      setPicked(new Set());
      router.refresh();
    })();
  }

  function decideNow(rows: ModerationReport[], decision: Decision) {
    startTransition(async () => {
      await decide(rows, decision, '');
    });
  }

  const pickedRows = reports.rows.filter((row) => picked.has(row.id));
  const from = reports.total === 0 ? 0 : (reports.page - 1) * reports.perPage + 1;
  const to = Math.min(reports.page * reports.perPage, reports.total);
  const filtered = Boolean(search) || source !== 'all';

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <Figure
          icon={ShieldAlert}
          tone={reports.tallies.open > 0 ? 'warning' : 'success'}
          value={reports.tallies.open}
          label="Waiting to be read"
          hint={reports.tallies.open > 0 ? 'Nobody has decided these yet' : 'The queue is clear'}
        />
        <Figure
          icon={Clock}
          tone={reports.openStale > 0 ? 'destructive' : 'neutral'}
          value={reports.openStale}
          label="Open over a week"
          hint={reports.openStale > 0 ? 'Old enough that the reporter has given up' : 'Nothing has been left sitting'}
        />
        <Figure
          icon={ShieldCheck}
          tone="info"
          value={reports.openAutomatic}
          label="Flagged by the word list"
          hint="Open, and raised by a word rather than a person"
        />
        <Figure
          icon={Users}
          tone="neutral"
          value={reports.tallies.resolved + reports.tallies.dismissed}
          label="Already decided"
          hint={`${reports.tallies.resolved} resolved · ${reports.tallies.dismissed} dismissed`}
        />
      </div>

      <section className="surface-card overflow-hidden">
        <nav
          className="flex items-center gap-5 overflow-x-auto border-b border-border px-4 sm:gap-6 sm:px-5"
          aria-label="Which reports to list"
        >
          {STATUS_TABS.map((tab) => {
            const on = tab.key === status;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => go({ status: tab.key })}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  '-mb-px flex shrink-0 items-center gap-2 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                  on ? 'text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
                style={on ? { borderBottomColor: ink(HUE) } : undefined}
              >
                {tab.label}
                <span className="text-xs text-muted-foreground tabular-nums">
                  {reports.tallies[tab.key]}
                </span>
              </button>
            );
          })}
        </nav>

        <div
          className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 sm:px-5"
          style={wash(HUE)}
        >
          <form
            className="relative w-full sm:w-72"
            onSubmit={(event) => {
              event.preventDefault();
              go({ q: term.trim() || null });
            }}
          >
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder="Search the message, who sent it, or the thread"
              aria-label="Search reports"
              className="pl-8"
            />
          </form>

          <Select value={source} onValueChange={(value) => go({ source: value === 'all' ? null : value })}>
            <SelectTrigger className="w-full sm:w-56" aria-label="Where the report came from">
              {/* The label is passed as children rather than left to `SelectValue`
                  to resolve: the app-wide Radix quirk is a trigger that paints
                  blank when it renders before its content has mounted. */}
              <SelectValue>{SOURCE_LABEL[source]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SOURCE_LABEL) as ReportSource[]).map((key) => (
                <SelectItem key={key} value={key}>
                  {SOURCE_LABEL[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {filtered && (
            <Button variant="ghost" onClick={() => { setTerm(''); go({ q: null, source: null }); }}>
              <X className="size-4" aria-hidden />
              Clear
            </Button>
          )}

          <span className="flex-1" />

          {canEdit && status === 'open' && pickedRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground tabular-nums">
                {pickedRows.length} selected
              </span>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => decideNow(pickedRows, 'dismissed')}>
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <X className="size-4" aria-hidden />}
                Dismiss
              </Button>
              <Button size="sm" disabled={pending} onClick={() => decideNow(pickedRows, 'resolved')}>
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
                Resolve
              </Button>
            </div>
          )}
        </div>

        {reports.rows.length === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState
              icon={ShieldAlert}
              title={filtered ? 'Nothing matches that' : status === 'open' ? 'Nothing is waiting' : `No ${status} reports`}
              description={
                filtered
                  ? 'Try a shorter search, or widen where the report came from.'
                  : status === 'open'
                    ? 'Reported messages and word-list flags land here. An empty queue is the queue working.'
                    : 'Reports you decide on move here, with who decided and why.'
              }
              action={
                filtered ? (
                  <Button variant="outline" onClick={() => { setTerm(''); go({ q: null, source: null }); }}>
                    Clear filters
                  </Button>
                ) : undefined
              }
              className="border-0 bg-transparent"
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    {canEdit && status === 'open' && (
                      <TableHead className="w-10">
                        <Tickable
                          on={allPicked}
                          onToggle={() =>
                            setPicked(allPicked ? new Set() : new Set(allOnPage))
                          }
                          title={allPicked ? 'Clear the selection' : 'Select every report on this page'}
                          className="w-auto px-0 py-0 hover:bg-transparent"
                        >
                          <span className="sr-only">Select every report on this page</span>
                        </Tickable>
                      </TableHead>
                    )}
                    <TableHead className="w-40">When</TableHead>
                    <TableHead className="w-44">Who sent it</TableHead>
                    <TableHead>What was said</TableHead>
                    <TableHead className="w-48">Where</TableHead>
                    <TableHead className="w-44">Flagged by</TableHead>
                    <TableHead className="w-44">
                      {status === 'open' ? 'Decide' : 'Decision'}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reports.rows.map((row) => {
                    const automatic = row.reporter_id === null;
                    return (
                      <TableRow key={row.id} className={cn(picked.has(row.id) && 'bg-primary-subtle/25')}>
                        {canEdit && status === 'open' && (
                          <TableCell>
                            <Tickable
                              on={picked.has(row.id)}
                              onToggle={() => toggle(row.id)}
                              title="Select this report"
                              className="w-auto px-0 py-0 hover:bg-transparent"
                            >
                              <span className="sr-only">Select this report</span>
                            </Tickable>
                          </TableCell>
                        )}

                        <TableCell className="align-top text-sm whitespace-nowrap text-muted-foreground">
                          {formatDateTime(row.created_at)}
                        </TableCell>

                        <TableCell className="align-top">
                          <button
                            type="button"
                            onClick={() => setOpened(row)}
                            className="text-left text-sm font-medium hover:underline"
                          >
                            {row.sender_name ?? 'Unknown'}
                          </button>
                          {row.taken_down_at && (
                            <Badge variant="destructive" className="mt-1 block w-fit">
                              Taken down
                            </Badge>
                          )}
                        </TableCell>

                        <TableCell className="max-w-sm align-top whitespace-normal">
                          <button
                            type="button"
                            onClick={() => setOpened(row)}
                            className="line-clamp-2 text-left text-sm hover:underline"
                            title={row.message_preview ?? undefined}
                          >
                            {row.message_preview ?? '— no text —'}
                          </button>
                          <span className="mt-0.5 line-clamp-1 block text-xs text-muted-foreground">
                            {row.reason}
                          </span>
                        </TableCell>

                        {/* `whitespace-normal` explicitly: `TableCell` defaults
                            to `whitespace-nowrap`, and a clamp cannot wrap text
                            that is not allowed to break — so a DM's snapshot
                            ("Anita Rao ↔ Sunil Menon") ran one line straight out
                            of the column and was cut, with no ellipsis to say so. */}
                        <TableCell className="max-w-48 align-top text-sm whitespace-normal">
                          <span className="line-clamp-2 break-words">{row.conversation_name ?? '—'}</span>
                        </TableCell>

                        <TableCell className="align-top text-sm whitespace-normal">
                          {automatic ? (
                            <Badge variant="info">Word list</Badge>
                          ) : (
                            <span className="line-clamp-2">{row.reporterName ?? 'A participant'}</span>
                          )}
                          {row.duplicateCount > 1 && (
                            <Badge variant="warning" className="mt-1 block w-fit">
                              {row.duplicateCount} reports
                            </Badge>
                          )}
                        </TableCell>

                        <TableCell className="align-top whitespace-normal">
                          {status === 'open' ? (
                            <div className="flex items-center gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 px-2"
                                onClick={() => setOpened(row)}
                              >
                                <Eye className="size-4" aria-hidden />
                                Read
                              </Button>
                              {canEdit && (
                                <>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="size-8 text-muted-foreground hover:text-foreground"
                                    disabled={pending}
                                    title="Dismiss — nothing wrong here"
                                    aria-label="Dismiss this report"
                                    onClick={() => decideNow([row], 'dismissed')}
                                  >
                                    <X className="size-4" aria-hidden />
                                  </Button>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="size-8 text-muted-foreground hover:text-foreground"
                                    disabled={pending}
                                    title="Resolve — dealt with"
                                    aria-label="Resolve this report"
                                    onClick={() => decideNow([row], 'resolved')}
                                  >
                                    <Check className="size-4" aria-hidden />
                                  </Button>
                                </>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-0.5 text-sm">
                              <p className="truncate text-muted-foreground">
                                {row.resolvedByName ?? 'A moderator'}
                              </p>
                              {row.resolution_note && (
                                <p className="line-clamp-2 text-xs text-muted-foreground/80">
                                  {row.resolution_note}
                                </p>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="-ml-2 h-7 px-2 text-xs"
                                onClick={() => setOpened(row)}
                              >
                                <Eye className="size-3.5" aria-hidden />
                                Read
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            <TablePager
              page={reports.page}
              pageCount={reports.pageCount}
              perPage={reports.perPage}
              from={from}
              to={to}
              total={reports.total}
              onPage={(next) => go({ page: String(next) }, true)}
              onPerPage={(next) => go({ per: String(next) })}
            />
          </>
        )}
      </section>

      <ReportPanel
        report={opened}
        canEdit={canEdit}
        onClose={() => setOpened(null)}
        onDecide={(report, decision, note) => decide([report], decision, note)}
      />
    </div>
  );
}
