import Link from 'next/link';

import {
  CalendarDays,
  CheckCheck,
  ClipboardList,
  PlaneTakeoff,
  ShieldCheck,
  UserRoundX,
  Users,
} from '@/components/icons';
import { PersonAvatar } from '@/features/leave/person-avatar';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { LeaveDocument } from '@/features/leave/attachments';
import { dayCount, leaveDateRange, LeaveStatusChip } from '@/features/leave/leave-display';
import { LeaveRequestRowButton } from '@/features/leave/leave-request-dialog';
import type { LeaveOverview } from '@/features/leave/queries';
import { formatRelative } from '@/lib/format';

/**
 * The management view: four numbers, who is out right now, and the last ten
 * applications.
 *
 * The "out today" column is the reason this is not just a tally board. Every
 * other figure here counts paperwork; that one answers the question the office
 * actually walks over to ask, and it is the only thing on the page that changes
 * meaning between nine o'clock and four.
 */
export function LeaveOverviewPanel({
  overview,
  canDecide,
  documents = {},
}: {
  overview: LeaveOverview;
  /** Whether this reader may act on the queue, which decides if the nudge is shown. */
  canDecide: boolean;
  /** The papers on each listed request, keyed by id, for its details dialog. */
  documents?: Record<string, LeaveDocument[]>;
}) {
  return (
    <div className="space-y-4">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          index={0}
          label="Waiting for a decision"
          value={overview.pending}
          hint={overview.pending === 0 ? 'The queue is clear' : 'Somewhere along an approval chain'}
          icon={ClipboardList}
          tone="warning"
        />
        <StatCard
          index={1}
          label="Out today"
          value={overview.outToday.length}
          hint={overview.outToday.length === 0 ? 'Everybody is in' : 'On approved leave right now'}
          icon={PlaneTakeoff}
          tone="info"
        />
        <StatCard
          index={2}
          label="Approved this month"
          value={overview.approvedThisMonth}
          hint={`${overview.rejectedThisMonth} refused`}
          icon={CheckCheck}
          tone="success"
        />
        {/*
          Which number goes in the last slot depends on whether the module is
          usable yet. "Active staff" is a fact nobody acts on; "no leave policy"
          is the reason the Apply form refuses those people, and it is one click
          to fix — so it takes the slot while it is non-zero.
        */}
        {overview.unassigned > 0 ? (
          <StatCard
            index={3}
            label="No leave policy"
            value={overview.unassigned}
            icon={UserRoundX}
            tone="destructive"
            hint="Assign one under Settings → Leave"
          />
        ) : (
          <StatCard
            index={3}
            label="Active staff"
            value={overview.staffCount}
            hint="Everyone is on a policy and may apply"
            icon={Users}
            tone="primary"
          />
        )}
      </section>

      {/* One line, not a card: a nudge that occupies a whole panel reads as a
          section of the page and stops being a nudge. */}
      {canDecide && overview.pending > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-subtle px-4 py-3">
          <p className="flex items-center gap-2 text-sm text-warning-foreground">
            <ShieldCheck className="size-4 shrink-0" aria-hidden />
            <span>
              <strong className="font-semibold tabular-nums">{overview.pending}</strong>{' '}
              {overview.pending === 1 ? 'request is' : 'requests are'} waiting on a decision.
            </span>
          </p>
          <Button asChild size="sm" variant="outline">
            <Link href="/staff/leave/approvals">Open the approval queue</Link>
          </Button>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
              Latest applications
            </CardTitle>
            <CardDescription>
              The ten most recent applications across the school, whatever their status. Open one to
              see who approved it, and when.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {overview.recent.length === 0 ? (
              <EmptyState
                title="No leave applications yet"
                description="Applications show up here once staff start applying under Apply for Leave."
                className="py-8"
              />
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                {overview.recent.map((request) => (
                  <li key={request.id}>
                    <LeaveRequestRowButton
                      request={request}
                      documents={documents[request.id]}
                      className="px-3 py-3 sm:px-4"
                    >
                      <PersonAvatar name={request.staff_name} />

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="truncate font-medium">{request.staff_name}</p>
                        <p className="text-sm text-muted-foreground">
                          {request.leave_type} ·{' '}
                          {leaveDateRange(request.start_date, request.end_date)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {dayCount(request.total_days ?? request.days)}
                          {request.is_half_day && ' · half day'} ·{' '}
                          {formatRelative(request.created_at)}
                          {/*
                          Who it is sitting with, not who raised it — a pending
                          row whose approver is not named is the row nobody
                          chases, because nobody knows it is theirs.
                        */}
                          {request.status === 'pending' &&
                            request.awaitingName &&
                            ` · with ${request.awaitingName}`}
                          {/* Who said yes or no, on the row itself — the dialog
                            has the whole trail. */}
                          {(request.status === 'approved' || request.status === 'rejected') &&
                            request.final_decider_name &&
                            ` · by ${request.final_decider_name}`}
                        </p>
                      </div>

                      <LeaveStatusChip status={request.status} />
                    </LeaveRequestRowButton>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <PlaneTakeoff className="size-4 text-muted-foreground" aria-hidden />
              Out today
            </CardTitle>
            <CardDescription>
              Approved leave covering today, including anyone part-way through a longer period.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {overview.outToday.length === 0 ? (
              <EmptyState
                title="Everybody is in"
                description="No approved leave covers today."
                className="py-8"
              />
            ) : (
              <ul className="space-y-2">
                {overview.outToday.map((request) => (
                  <li key={request.id}>
                    <LeaveRequestRowButton
                      request={request}
                      documents={documents[request.id]}
                      className="rounded-lg border border-border bg-surface/60 px-3 py-2.5"
                    >
                      <PersonAvatar name={request.staff_name} tone="info" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{request.staff_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {request.leave_type}
                          {request.is_half_day
                            ? ` · ${request.half_day_session === 'second_half' ? 'second' : 'first'} half`
                            : ''}
                        </p>
                        {/* Back-on matters more than started-on: the reader is
                          planning cover, not auditing the past. */}
                        <p className="text-xs text-muted-foreground">
                          Until {leaveDateRange(request.end_date, request.end_date)}
                          {request.final_decider_name &&
                            ` · approved by ${request.final_decider_name}`}
                        </p>
                      </div>
                    </LeaveRequestRowButton>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
