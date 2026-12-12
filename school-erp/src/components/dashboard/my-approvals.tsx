import Link from 'next/link';

import { ActionList, type ActionRow } from '@/components/dashboard/action-list';
import { GlassPanel } from '@/components/dashboard/glass';
import {
  ChevronRight,
  CircleCheckBig,
  CircleX,
  Hourglass,
  Inbox,
  Send,
} from '@/components/icons';
import type { ApprovalTally, MyApprovals } from '@/features/dashboard/approvals';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Both sides of one person's approvals: what waits on them, and what they wait on.
 *
 * ── Why a fixed band at the top, and not a board widget ────────────────────
 * It was a board widget first, and a new starter lands at the BOTTOM of every
 * board somebody has already arranged — which is everybody's. A queue of
 * decisions other people are blocked on is the one thing on this page that
 * should not depend on the reader having dragged it up. So it is drawn above
 * the board, like the personal rail, and folds rather than being removed.
 *
 * ── Why two panes and not one list ─────────────────────────────────────────
 * The left pane is work — every row is a doorway to a queue the reader can
 * clear, so it reuses the worklist's `ActionList` and its verb. The right pane
 * is a status report the reader can do nothing about except chase, so it is
 * three figures and a breakdown, and no row in it says "Review".
 *
 * ── Pending, approved, rejected each carry a word and a glyph ──────────────
 * Same rule as `StatusSplit`: amber and red are not a distinction everybody can
 * see, so the colour makes a state findable and the word makes it legible.
 *
 * A server component: it formats numbers.
 */

const VERDICTS = [
  {
    key: 'pending',
    label: 'Pending',
    icon: Hourglass,
    ink: 'text-warning-strong',
    tone: 'var(--warning)',
  },
  {
    key: 'approved',
    label: 'Approved',
    icon: CircleCheckBig,
    ink: 'text-success-strong',
    tone: 'var(--success)',
  },
  {
    key: 'rejected',
    label: 'Rejected',
    icon: CircleX,
    ink: 'text-destructive',
    tone: 'var(--destructive)',
  },
] as const satisfies readonly {
  key: keyof ApprovalTally;
  label: string;
  icon: unknown;
  ink: string;
  tone: string;
}[];

export function MyApprovalsPanels({ approvals }: { approvals: MyApprovals }) {
  const waiting = approvals.waitingTotal;

  const rows: ActionRow[] = approvals.waiting
    .filter((queue) => queue.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((queue) => ({
      label: queue.label,
      hint: queue.hint,
      value: queue.count,
      href: queue.href,
      // Nothing here is late by definition; the order is by size alone.
      late: false,
      action: 'Review',
    }));

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {/* ── Waiting on you ─────────────────────────────────────────────── */}
      <GlassPanel
        className="h-full"
        icon={Inbox}
        tone={waiting > 0 ? 'warning' : undefined}
        title="Waiting on you"
        description={
          waiting > 0
            ? `${formatNumber(waiting)} ${waiting === 1 ? 'request needs' : 'requests need'} your decision.`
            : 'Requests that need your decision.'
        }
      >
        {rows.length > 0 ? (
          <ActionList rows={rows} />
        ) : (
          <p className="rounded-lg border border-dashed border-border/70 px-3 py-3 text-sm text-muted-foreground">
            {approvals.waiting.length > 0
              ? 'Nothing is waiting on your decision. Every queue you approve in is clear.'
              : 'Nothing is routed to you for approval.'}
          </p>
        )}
      </GlassPanel>

      {/* ── Your requests ──────────────────────────────────────────────── */}
      <GlassPanel
        className="h-full"
        icon={Send}
        title="Your requests"
        description={
          approvals.yearName
            ? `Pending from any year; approved and rejected in ${approvals.yearName}.`
            : 'Where the requests you raised stand.'
        }
      >
        <div className="space-y-3">
          <dl className="grid grid-cols-3 gap-2">
            {VERDICTS.map((verdict) => {
              const Icon = verdict.icon;
              return (
                <div
                  key={verdict.key}
                  style={{ '--tile-tone': verdict.tone } as React.CSSProperties}
                  className="glass-tile min-w-0 rounded-none border border-border/60 px-2.5 py-2"
                >
                  <dt className={cn('flex items-center gap-1.5 text-xs font-medium', verdict.ink)}>
                    <Icon className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{verdict.label}</span>
                  </dt>
                  <dd className="mt-1 text-xl leading-none font-semibold tabular-nums">
                    {formatNumber(approvals.totals[verdict.key])}
                  </dd>
                </div>
              );
            })}
          </dl>

          {approvals.requests.length > 0 ? (
            <ul className="space-y-0.5">
              {approvals.requests.map((kind) => (
                <li key={kind.key}>
                  <Link
                    href={kind.href}
                    prefetch={false}
                    className="group -mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm">{kind.label}</span>
                    <span className="flex shrink-0 flex-wrap justify-end gap-x-2.5 text-xs text-muted-foreground tabular-nums">
                      {VERDICTS.map((verdict) => (
                        <span key={verdict.key}>
                          <span
                            className={cn(
                              'font-semibold',
                              kind.tally[verdict.key] > 0 ? verdict.ink : 'text-muted-foreground',
                            )}
                          >
                            {formatNumber(kind.tally[verdict.key])}
                          </span>{' '}
                          {verdict.label.toLowerCase()}
                        </span>
                      ))}
                    </span>
                    <ChevronRight
                      className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              {approvals.hasStaffRecord
                ? 'You have not raised anything that needs approval.'
                : 'This login is not attached to a staff record, so it has no leave of its own to request.'}
            </p>
          )}
        </div>
      </GlassPanel>
    </div>
  );
}
