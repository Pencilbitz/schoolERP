import Link from 'next/link';

import {
  AlarmClock,
  CircleCheck,
  Headset,
  Inbox,
  TriangleAlert,
  UserRound,
} from '@/components/icons';
import { Figure, Meter } from '@/components/shared/board-atoms';
import { TicketStatusChip } from '@/features/helpdesk/components/ticket-chips';
import type { DeskSummary, NamedCount } from '@/features/helpdesk/analytics';
import { humanDuration, priorityLabel, raisedAsLabel } from '@/features/helpdesk/vocabulary';
import { cn } from '@/lib/utils';

/**
 * How the desk is doing — the management half of the module.
 *
 * ── The figures are chosen to be actionable, not impressive ────────────────
 * "Total tickets" is on the row because somebody always asks, but it is the least
 * useful number here and it is not first. The three that matter are UNASSIGNED
 * (nobody has picked it up), OVERDUE (a promise already broken) and AWAITING A
 * FIRST REPLY (the requester has heard nothing at all) — because each of them
 * names a queue somebody can go and empty this afternoon.
 *
 * ── Every row is a link into the filtered list ─────────────────────────────
 * A dashboard that only counts makes the reader retype what it just told them.
 * Each queue, department and agent row opens `/helpdesk` already filtered, so
 * "Transport has nine open, two of them late" is one click from the nine.
 */
export function DeskDashboard({ summary }: { summary: DeskSummary }) {
  const {
    total,
    open,
    unassigned,
    overdue,
    awaitingFirstReply,
    responseTargetMissed,
    settledThisMonth,
    reopened,
    statuses,
    byStatus,
    byPriority,
    byRaisedAs,
    medianFirstReplyHours,
    medianResolutionHours,
  } = summary;

  return (
    <div className="space-y-4">
      {summary.truncated && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          This school has more tickets than one page can count. Every figure below is
          over the most recent 5,000 — said out loud rather than left to look like
          the whole history, because a silently capped board reads as a smaller
          school.
        </p>
      )}

      {/*
        Three across on a laptop, six only from `2xl`.
        `Figure` truncates its label and its hint, and six of them across a
        1440px screen leaves ~150px of text per tile — which rendered as "Nobody
        has pick…", "Past the promise…" and "Reopened at lea…". A caption the
        reader cannot finish is worse than a second row of tiles.
      */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <Figure
          icon={Inbox}
          tone={unassigned > 0 ? 'warning' : 'neutral'}
          value={unassigned}
          label="Unassigned"
          hint={unassigned === 0 ? 'Everything open has an owner' : 'Assign these first'}
        />
        <Figure
          icon={TriangleAlert}
          tone={overdue > 0 ? 'destructive' : 'success'}
          value={overdue}
          label="Overdue"
          hint={overdue === 0 ? 'Nothing is late' : 'Still open and already late'}
        />
        <Figure
          icon={AlarmClock}
          tone={responseTargetMissed > 0 ? 'destructive' : awaitingFirstReply > 0 ? 'warning' : 'success'}
          value={awaitingFirstReply}
          label="Awaiting a first reply"
          hint={
            responseTargetMissed > 0
              ? `${responseTargetMissed} past the response target`
              : 'The requester has heard nothing'
          }
        />
        <Figure
          icon={Headset}
          tone="primary"
          value={open}
          label="Open now"
          hint={`${total} raised in all`}
        />
        <Figure
          icon={CircleCheck}
          tone="success"
          value={settledThisMonth}
          label="Done this month"
          hint={
            medianResolutionHours === null
              ? 'Nothing resolved yet'
              : `Typically ${humanDuration(medianResolutionHours * 3600000)}`
          }
        />
        <Figure
          icon={UserRound}
          tone={reopened > 0 ? 'warning' : 'neutral'}
          value={reopened}
          label="Reopened"
          hint={
            medianFirstReplyHours === null
              ? 'No first replies yet'
              : `First reply typically ${humanDuration(medianFirstReplyHours * 3600000)}`
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <CountPanel
          title="Open by queue"
          hint="Busiest first. The red figure is how many of them are already late."
          rows={summary.byQueue}
          href={(row) => `/helpdesk?tab=open&queue=${row.id}`}
          empty="Nothing open in any queue."
        />

        <CountPanel
          title="Open by department"
          hint="The department of whoever owns it, or the queue's own department while no one owns it."
          rows={summary.byDepartment}
          href={(row) => (row.id === 'none' ? null : `/helpdesk?tab=open&department=${row.id}`)}
          empty="Nothing open."
        />

        <CountPanel
          title="Open by person"
          hint="Who is carrying what. Unassigned tickets are not counted here."
          rows={summary.byAgent}
          href={(row) => `/helpdesk?tab=open&agent=${row.id}`}
          empty="Nothing is assigned to anybody."
        />

        <section className="surface-card overflow-hidden">
          <header className="border-b border-border bg-gradient-to-br from-violet-50/90 to-transparent px-4 py-3 dark:from-violet-500/10">
            <h2 className="text-sm font-semibold tracking-tight">The shape of the board</h2>
            <p className="text-xs text-muted-foreground">
              Every ticket, by status, by urgency and by who raised it.
            </p>
          </header>

          <div className="space-y-4 p-4">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Status</p>
              <ul className="flex flex-wrap gap-1.5">
                {statuses.map((status) => (
                  <li key={status.slug}>
                    <Link
                      href={`/helpdesk?status=${status.slug}`}
                      className="inline-flex items-center gap-1.5 transition-opacity hover:opacity-80"
                    >
                      <TicketStatusChip status={status.slug} statuses={statuses} />
                      <span className="text-xs font-semibold tabular-nums">
                        {byStatus[status.slug] ?? 0}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Priority</p>
              <ul className="space-y-1">
                {(['urgent', 'high', 'medium', 'low'] as const).map((priority) => (
                  <li key={priority} className="flex items-center gap-2.5">
                    <Link
                      href={`/helpdesk?priority=${priority}`}
                      className="w-16 shrink-0 text-xs hover:text-primary"
                    >
                      {priorityLabel(priority)}
                    </Link>
                    {/* `tone="primary"` on purpose: this bar is a COMPARISON of one
                        priority against the largest, and nothing about a row being
                        long is good or bad. `auto` would paint the commonest
                        priority green and the other three amber, which reads as a
                        judgement the data does not support. */}
                    <Meter done={byPriority[priority]} total={Math.max(total, 1)} tone="primary" />
                    <span className="w-8 shrink-0 text-right text-xs font-medium tabular-nums">
                      {byPriority[priority]}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Raised by</p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {(['parent', 'staff', 'office', 'student'] as const)
                  .filter((door) => byRaisedAs[door] > 0)
                  .map((door) => (
                    <li key={door} className="text-xs">
                      <Link href={`/helpdesk?door=${door}`} className="hover:text-primary">
                        {raisedAsLabel(door)}
                      </Link>
                      <span className="ml-1.5 font-semibold tabular-nums">{byRaisedAs[door]}</span>
                    </li>
                  ))}
                {(['parent', 'staff', 'office', 'student'] as const).every(
                  (door) => byRaisedAs[door] === 0,
                ) && <li className="text-xs text-muted-foreground">No tickets yet.</li>}
              </ul>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function CountPanel({
  title,
  hint,
  rows,
  href,
  empty,
}: {
  title: string;
  hint: string;
  rows: NamedCount[];
  /** Null for a row that is not a filterable value — "No department yet". */
  href: (row: NamedCount) => string | null;
  empty: string;
}) {
  const largest = Math.max(1, ...rows.map((row) => row.count));

  return (
    <section className="surface-card overflow-hidden">
      <header className="border-b border-border bg-gradient-to-br from-slate-50/90 to-transparent px-4 py-3 dark:from-slate-500/10">
        <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </header>

      <div className="p-4">
        {rows.length === 0 ? (
          <p className="py-2 text-center text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => {
              const target = href(row);
              return (
                <li key={row.id} className="flex items-center gap-2.5">
                  <span className="min-w-0 flex-1 basis-32 truncate text-sm">
                    {target ? (
                      <Link href={target} className="hover:text-primary">
                        {row.name}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">{row.name}</span>
                    )}
                  </span>
                  <Meter done={row.count} total={largest} tone="primary" className="max-w-32" />
                  <span className="w-8 shrink-0 text-right text-sm font-semibold tabular-nums">
                    {row.count}
                  </span>
                  <span
                    className={cn(
                      'w-8 shrink-0 text-right text-xs font-medium tabular-nums',
                      row.overdue > 0 ? 'text-destructive' : 'text-transparent',
                    )}
                    title={row.overdue > 0 ? `${row.overdue} past the promised date` : undefined}
                  >
                    {row.overdue > 0 ? row.overdue : '0'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
