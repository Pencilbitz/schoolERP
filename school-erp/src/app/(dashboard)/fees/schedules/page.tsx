import { CalendarClock, Plus, TriangleAlert } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/states';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatDate, formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { FeeScheduleInstallmentRow, FeeScheduleRow } from '@/types/database';
import { LedgerMeta, LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Fee schedules' };

/**
 * The instalment plans a school bills on.
 *
 * ── What this grid used to leave out ───────────────────────────────────────
 * A tile per plan carrying two counts and two dates, one of which was labelled
 * "Overdue by" and held the last overdue date — a duration's label over a
 * date's value. Everything else a bursar arrives asking was absent:
 *
 *   Is this plan still in use?   `is_active` was neither read nor shown, so a
 *                                plan deliberately retired sat in the grid
 *                                looking exactly like the one being billed on.
 *   Does it price anything?      A schedule with no instalments is inert — a
 *                                structure pointed at it has nothing to price
 *                                against — and it looked the same as a full one
 *                                until you opened it.
 *   Is any class left out?       A class no plan covers cannot be scheduled at
 *                                all, which is the schedules screen's version
 *                                of the unallocated students the categories
 *                                screen already warns about.
 *
 * All three are on the page now: the header carries the figures, a banner
 * names the plans and classes that need attention, and retired plans are listed
 * apart rather than mixed in — "what do we bill on" and "what did we used to
 * bill on" are different questions and one grid cannot answer both.
 */
export default async function FeeSchedulesPage() {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const query = supabase.from('fee_schedules').select('*').order('name');
  const { data } = sessionId ? await query.eq('academic_session_id', sessionId) : await query;

  const schedules = (data ?? []) as FeeScheduleRow[];
  const ids = schedules.map((schedule) => schedule.id);

  // Three queries for the whole page rather than three per card. The counts and
  // the date range are derived here rather than stored on the schedule: a start
  // date kept in two places is a start date that will eventually disagree with
  // the instalment it came from.
  const [{ data: installmentRows }, { data: classRows }, { data: sessionClasses }] =
    await Promise.all([
      ids.length > 0
        ? supabase
            .from('fee_schedule_installments')
            .select('schedule_id, seq, name, due_start_date, due_end_date')
            .in('schedule_id', ids)
            .order('seq')
        : Promise.resolve({ data: null }),
      ids.length > 0
        ? supabase.from('fee_schedule_classes').select('schedule_id, class_id').in('schedule_id', ids)
        : Promise.resolve({ data: null }),
      sessionId
        ? supabase.from('classes').select('id, name').eq('academic_session_id', sessionId)
        : Promise.resolve({ data: null }),
    ]);

  interface Stats {
    count: number;
    first: string | null;
    last: string | null;
    names: string[];
  }

  const byId = new Map<string, Stats>();
  for (const row of (installmentRows ?? []) as Pick<
    FeeScheduleInstallmentRow,
    'schedule_id' | 'name' | 'due_start_date' | 'due_end_date'
  >[]) {
    const current = byId.get(row.schedule_id) ?? { count: 0, first: null, last: null, names: [] };
    current.count += 1;
    current.names.push(row.name);
    if (!current.first || row.due_start_date < current.first) current.first = row.due_start_date;
    if (!current.last || row.due_end_date > current.last) current.last = row.due_end_date;
    byId.set(row.schedule_id, current);
  }

  const classCount = new Map<string, number>();
  const coveredClasses = new Set<string>();
  for (const row of (classRows ?? []) as { schedule_id: string; class_id: string }[]) {
    classCount.set(row.schedule_id, (classCount.get(row.schedule_id) ?? 0) + 1);
    coveredClasses.add(row.class_id);
  }

  const classes = (sessionClasses ?? []) as { id: string; name: string }[];

  const live = schedules.filter((schedule) => schedule.is_active && !schedule.archived_at);
  const retired = schedules.filter((schedule) => !schedule.is_active || schedule.archived_at);

  // A live plan with no instalments prices nothing, however carefully a
  // structure points at it. Counted off the live list only: a retired plan is
  // meant to be inert.
  const empty = live.filter((schedule) => !byId.get(schedule.id)?.count);

  /**
   * Classes no live plan reaches.
   *
   * Computed against the mapped rows rather than inferred from a total, because
   * a class can be mapped to a plan that has since been retired — subtracting
   * would report it as covered. Only live plans put a class in `covered`.
   */
  const liveIds = new Set(live.map((schedule) => schedule.id));
  const liveCovered = new Set(
    ((classRows ?? []) as { schedule_id: string; class_id: string }[])
      .filter((row) => liveIds.has(row.schedule_id))
      .map((row) => row.class_id),
  );
  const uncovered = classes.filter((klass) => !liveCovered.has(klass.id));

  const totalInstallments = live.reduce(
    (total, schedule) => total + (byId.get(schedule.id)?.count ?? 0),
    0,
  );

  const canEdit = await canEditNow(session, 'fees');

  const newButton = canEdit && (
    <Button asChild size="sm">
      <Link href="/fees/schedules/new">
        <Plus className="size-4" aria-hidden />
        New schedule
      </Link>
    </Button>
  );

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Fee schedules"
      description="Instalment plans. A structure prices a head against the instalments of one of these."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Fee schedules' }]}
      meta={
        schedules.length > 0 && (
          <LedgerMeta
            items={[
              { label: 'In use', value: formatNumber(live.length) },
              { label: 'Instalments', value: formatNumber(totalInstallments) },
              ...(classes.length > 0
                ? [
                    {
                      label: 'Classes covered',
                      value: `${formatNumber(classes.length - uncovered.length)} / ${formatNumber(classes.length)}`,
                      tone: (uncovered.length > 0 ? 'warning' : 'default') as 'warning' | 'default',
                    },
                  ]
                : []),
            ]}
          />
        )
      }
      actions={newButton}
      banner={
        empty.length > 0 || (live.length > 0 && uncovered.length > 0) ? (
          <div className="mb-4 space-y-2">
            {empty.length > 0 && (
              <Banner>
                <strong className="font-semibold">
                  {empty.length === 1
                    ? 'One plan has no instalments'
                    : `${formatNumber(empty.length)} plans have no instalments`}
                </strong>{' '}
                — a plan with no lines prices nothing, so a structure pointed at{' '}
                {empty.length === 1 ? 'it' : 'them'} has nothing to charge against.{' '}
                {empty.map((schedule, index) => (
                  <span key={schedule.id}>
                    {index > 0 && ', '}
                    <Link href={`/fees/schedules/${schedule.id}`} className="underline">
                      {schedule.name}
                    </Link>
                  </span>
                ))}
              </Banner>
            )}

            {live.length > 0 && uncovered.length > 0 && (
              <Banner>
                <strong className="font-semibold tabular-nums">
                  {formatNumber(uncovered.length)}
                </strong>{' '}
                {uncovered.length === 1 ? 'class is' : 'classes are'} on no live plan, so nothing can
                be scheduled for {uncovered.length === 1 ? 'it' : 'them'}:{' '}
                {uncovered
                  .slice(0, 8)
                  .map((klass) => klass.name)
                  .join(', ')}
                {uncovered.length > 8 && ` and ${formatNumber(uncovered.length - 8)} more`}.
              </Banner>
            )}
          </div>
        ) : null
      }
    >
      {live.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={schedules.length === 0 ? 'No fee schedules yet' : 'Every plan is retired'}
          description={
            schedules.length === 0
              ? 'Create a plan for payments each month, each quarter or all at once. Then set the price of each fee for each instalment.'
              : 'Nothing here is in use. Open one from the retired list below and switch it back on, or create a plan to bill against.'
          }
          action={newButton}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {live.map((schedule) => (
            <ScheduleCard
              key={schedule.id}
              schedule={schedule}
              stats={byId.get(schedule.id)}
              mapped={classCount.get(schedule.id) ?? 0}
              classCount={classes.length}
            />
          ))}
        </div>
      )}

      {retired.length > 0 && (
        <section className="space-y-3 pt-2">
          <h2 className="text-sm font-semibold text-muted-foreground">
            Retired ({formatNumber(retired.length)})
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3 xl:grid-cols-4">
            {retired.map((schedule) => (
              <ScheduleCard
                key={schedule.id}
                schedule={schedule}
                stats={byId.get(schedule.id)}
                mapped={classCount.get(schedule.id) ?? 0}
                classCount={classes.length}
              />
            ))}
          </div>
        </section>
      )}
    </LedgerScreen>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-lg border border-warning/50 bg-warning-subtle px-4 py-3 text-sm text-warning-strong">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">{children}</p>
    </div>
  );
}

/**
 * One plan.
 *
 * Built on the ERP's `Card` with the same grammar as the fee head and category
 * tiles beside it — rail, hover lift, and the title's link stretched over the
 * whole card by an `::after` overlay so the target is the block rather than a
 * 14px word.
 *
 * What it carries that the old tile did not: the instalment names, in order, on
 * one line. "Q1 · Q2 · Q3 · Q4" against "April · May · June · …" is the
 * difference between two plans that are otherwise four counts and two dates,
 * and it is the thing somebody pricing a structure is actually choosing
 * between.
 */
function ScheduleCard({
  schedule,
  stats,
  mapped,
  classCount,
}: {
  schedule: FeeScheduleRow;
  stats: { count: number; first: string | null; last: string | null; names: string[] } | undefined;
  mapped: number;
  classCount: number;
}) {
  const dimmed = !schedule.is_active || Boolean(schedule.archived_at);
  const count = stats?.count ?? 0;

  const reach =
    classCount === 0
      ? null
      : mapped === 0
        ? 'No classes mapped'
        : mapped >= classCount
          ? `All ${formatNumber(classCount)} classes`
          : `${formatNumber(mapped)} of ${formatNumber(classCount)} classes`;

  const notes = [
    ...(schedule.archived_at ? ['Retired'] : schedule.is_active ? [] : ['Switched off']),
    ...(count === 0 ? ['No instalments'] : []),
    ...(reach ? [reach] : []),
  ];

  return (
    <Card
      className={cn(
        'group relative h-full gap-3 overflow-hidden pl-6 transition-all',
        'hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md',
        'focus-within:border-primary/45 focus-within:shadow-md',
        dimmed && 'opacity-60',
      )}
    >
      <span
        className={cn('absolute inset-y-0 left-0 w-1', dimmed ? 'bg-border' : 'bg-primary/70')}
        aria-hidden
      />

      <CardHeader className="gap-1.5">
        <CardTitle className="truncate">
          <Link
            href={`/fees/schedules/${schedule.id}`}
            className={cn(
              'after:absolute after:inset-0 after:z-0 after:content-[""]',
              'rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            )}
          >
            {schedule.name}
          </Link>
        </CardTitle>
        <p className="text-sm text-muted-foreground tabular-nums">
          {count === 0
            ? 'No instalments'
            : `${formatNumber(count)} instalment${count === 1 ? '' : 's'}`}
        </p>
        {stats && stats.names.length > 0 && (
          <p className="truncate text-xs text-muted-foreground/85" title={stats.names.join(' · ')}>
            {stats.names.join(' · ')}
          </p>
        )}
      </CardHeader>

      <CardContent className="space-y-2.5">
        {/* The span, as the two dates it actually is. The right-hand figure was
            labelled "Overdue by" and held the last overdue date — a duration's
            words over a date's value, which reads as a number of days late. */}
        <dl className="grid grid-cols-2 gap-3 rounded-md border border-border bg-surface/60 px-3 py-2">
          <div className="min-w-0">
            <dt className="eyebrow">First due</dt>
            <dd className="truncate text-sm font-medium tabular-nums">
              {stats?.first ? formatDate(stats.first) : '—'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="eyebrow">Last overdue</dt>
            <dd className="truncate text-sm font-medium tabular-nums">
              {stats?.last ? formatDate(stats.last) : '—'}
            </dd>
          </div>
        </dl>

        {notes.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {notes.map((note) => (
              <span
                key={note}
                className="rounded-full border border-border px-2 py-0.5 text-[11px] leading-tight text-muted-foreground"
              >
                {note}
              </span>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
