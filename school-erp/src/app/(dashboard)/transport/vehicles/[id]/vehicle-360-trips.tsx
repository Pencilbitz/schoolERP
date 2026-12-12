'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  History,
  Moon,
  Route as RouteIcon,
  Sunrise,
  Sunset,
  UserRound,
} from '@/components/icon-set';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import type {
  BusRoute,
  BusRun,
  BusTrip,
  CrewMember,
  Shift,
  TripStatus,
} from '@/features/transport/vehicle-360';
import { TRIP_WINDOW_DAYS } from '@/features/transport/vehicle-360-constants';
import { runsToday, type RunState } from '@/features/transport/vehicle-360-math';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  Panel,
  SHIFT_LABELS,
  TRIP_STATUS_LABELS,
  TRIP_STATUS_VARIANT,
  clock,
  formatDuration,
  minutesBetween,
} from './vehicle-360-shared';

const SHIFT_ICON: Record<Shift, typeof Sunrise> = {
  morning: Sunrise,
  afternoon: Sunset,
  evening: Moon,
};

const STATE_BADGE: Record<RunState, { label: string; variant: 'info' | 'warning' | 'success' | 'destructive' | 'secondary' }> = {
  scheduled: { label: TRIP_STATUS_LABELS.scheduled, variant: TRIP_STATUS_VARIANT.scheduled },
  started: { label: TRIP_STATUS_LABELS.started, variant: TRIP_STATUS_VARIANT.started },
  completed: { label: TRIP_STATUS_LABELS.completed, variant: TRIP_STATUS_VARIANT.completed },
  cancelled: { label: TRIP_STATUS_LABELS.cancelled, variant: TRIP_STATUS_VARIANT.cancelled },
  not_started: { label: 'Not started', variant: 'secondary' },
  not_today: { label: 'Not running today', variant: 'secondary' },
  switched_off: { label: 'Run switched off', variant: 'secondary' },
};

export function RunStateBadge({ state }: { state: RunState }) {
  const { label, variant } = STATE_BADGE[state];
  return (
    <Badge variant={variant} className="whitespace-nowrap px-2 py-0.5 text-[10px] font-semibold">
      {label}
    </Badge>
  );
}

export function VehicleTrips({
  routes,
  runs,
  trips,
  crew,
  today,
  todayWeekday,
}: {
  routes: BusRoute[];
  runs: BusRun[];
  trips: BusTrip[];
  crew: CrewMember[];
  today: string;
  todayWeekday: string;
}) {
  const crewById = useMemo(() => new Map(crew.map((c) => [c.id, c])), [crew]);
  const routeById = useMemo(() => new Map(routes.map((r) => [r.id, r])), [routes]);
  const todayRuns = useMemo(
    () => runsToday(runs, trips, today, todayWeekday),
    [runs, trips, today, todayWeekday],
  );
  const runServiceIds = new Set(runs.map((r) => r.serviceId));
  const otherToday = trips.filter(
    (t) => t.tripDate === today && !(t.serviceId && runServiceIds.has(t.serviceId)),
  );

  const [statusFilter, setStatusFilter] = useState<TripStatus | 'all'>('all');
  const counts = useMemo(() => {
    const out: Record<TripStatus, number> = { scheduled: 0, started: 0, completed: 0, cancelled: 0 };
    for (const t of trips) out[t.status] += 1;
    return out;
  }, [trips]);
  const history = statusFilter === 'all' ? trips : trips.filter((t) => t.status === statusFilter);

  // A trip from an earlier day still marked on the road was never closed.
  const unclosed = trips.filter((t) => t.status === 'started' && t.tripDate < today);

  return (
    <div className="space-y-5">
      <Panel
        title="Today"
        description={`${formatDate(today, 'EEEE, dd MMM yyyy')} — each run this bus makes, and how it is going.`}
        icon={CalendarClock}
      >
        {todayRuns.length === 0 && otherToday.length === 0 ? (
          <EmptyState
            icon={RouteIcon}
            title="No runs set up for this bus"
            description="Give the bus a route, or put it on a route's morning or afternoon trip, and its runs appear here."
            className="py-8"
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {todayRuns.map(({ run, trips: runTrips, state }) => {
              const Icon = SHIFT_ICON[run.shift];
              const route = routeById.get(run.routeId);
              const driver = run.driverId ? crewById.get(run.driverId) : null;
              const attendant = run.attendantId ? crewById.get(run.attendantId) : null;
              const lead = runTrips[0];
              return (
                <div
                  key={run.serviceId}
                  className={cn(
                    'space-y-3 rounded-lg border p-3',
                    state === 'started'
                      ? 'border-amber-500/40 bg-amber-500/5'
                      : state === 'completed'
                        ? 'border-emerald-500/30 bg-emerald-500/5'
                        : state === 'cancelled'
                          ? 'border-destructive/30 bg-destructive/5'
                          : 'border-border bg-card',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon className="size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-foreground">{run.name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {SHIFT_LABELS[run.shift]}
                          {route ? ` · ${route.name}` : ''}
                        </p>
                      </div>
                    </div>
                    <RunStateBadge state={state} />
                  </div>

                  <dl className="grid grid-cols-3 gap-2 text-[11px]">
                    <div>
                      <dt className="text-[10px] uppercase text-muted-foreground">Started</dt>
                      <dd className="font-mono font-semibold text-foreground">{clock(lead?.startTime)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase text-muted-foreground">Ended</dt>
                      <dd className="font-mono font-semibold text-foreground">{clock(lead?.endTime)}</dd>
                    </div>
                    <div>
                      <dt className="text-[10px] uppercase text-muted-foreground">Boarded</dt>
                      <dd className="font-mono font-semibold text-foreground">{lead ? lead.boarded : '—'}</dd>
                    </div>
                  </dl>

                  <div className="space-y-1 border-t border-border/50 pt-2 text-[11px]">
                    <p className="flex items-center gap-1.5 text-muted-foreground">
                      <UserRound className="size-3" />
                      <span className="text-foreground">{driver?.name ?? 'No driver assigned'}</span>
                      {driver?.phone && <span className="font-mono">· {driver.phone}</span>}
                    </p>
                    {attendant && (
                      <p className="pl-[18px] text-muted-foreground">Attendant: {attendant.name}</p>
                    )}
                    {run.isSubstitution && (
                      <p className="text-amber-700 dark:text-amber-400">
                        Standing in{run.substitutionReason ? ` — ${run.substitutionReason}` : ''}
                      </p>
                    )}
                    <p className="text-muted-foreground">
                      {run.applicableDays.length
                        ? `Runs ${run.applicableDays.map((d) => d.slice(0, 3)).map((d) => d[0].toUpperCase() + d.slice(1)).join(', ')}`
                        : 'Runs every day'}
                    </p>
                  </div>

                  <Button asChild variant="ghost" size="sm" className="h-7 w-full gap-1 text-[11px]">
                    <Link href={`/transport/routes/${run.routeId}/trips`}>
                      Trips &amp; timings <ArrowRight className="size-3" />
                    </Link>
                  </Button>
                </div>
              );
            })}

            {otherToday.map((trip) => (
              <div key={trip.id} className="space-y-2 rounded-lg border border-dashed border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-foreground">
                      {trip.serviceName ?? 'Trip'}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      Not one of this bus&apos;s standing runs{trip.routeName ? ` · ${trip.routeName}` : ''}
                    </p>
                  </div>
                  <RunStateBadge state={trip.status} />
                </div>
                <p className="font-mono text-[11px] text-muted-foreground">
                  {clock(trip.startTime)} → {clock(trip.endTime)} · {trip.boarded} boarded
                </p>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {unclosed.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] text-amber-800 dark:text-amber-300">
          {unclosed.length === 1
            ? `The trip on ${formatDate(unclosed[0].tripDate)} is still marked as on the road — it was never completed.`
            : `${unclosed.length} trips from earlier days are still marked as on the road — they were never completed.`}
        </div>
      )}

      <Panel
        title={`Last ${TRIP_WINDOW_DAYS} days`}
        description="Every trip this bus was logged on, newest first."
        icon={History}
        bodyClassName="p-0"
        actions={
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter trips by status">
            {(['all', 'completed', 'started', 'scheduled', 'cancelled'] as const).map((key) => {
              const count = key === 'all' ? trips.length : counts[key];
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={statusFilter === key}
                  onClick={() => setStatusFilter(key)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                    statusFilter === key
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border text-muted-foreground hover:bg-muted/50',
                  )}
                >
                  {key === 'all' ? 'All' : TRIP_STATUS_LABELS[key]} {count}
                </button>
              );
            })}
          </div>
        }
      >
        {history.length === 0 ? (
          <p className="flex items-center justify-center gap-2 px-4 py-10 text-[11px] text-muted-foreground">
            <CheckCircle2 className="size-4" />
            {trips.length === 0
              ? `No trips logged for this bus in the last ${TRIP_WINDOW_DAYS} days. Trips are logged when the driver starts a run in the app.`
              : 'No trips with that status.'}
          </p>
        ) : (
          <div className="max-h-[32rem] overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
                <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5">Date</th>
                  <th scope="col" className="px-4 py-2.5">Run</th>
                  <th scope="col" className="px-4 py-2.5">Driver</th>
                  <th scope="col" className="px-4 py-2.5">Started</th>
                  <th scope="col" className="px-4 py-2.5">Ended</th>
                  <th scope="col" className="px-4 py-2.5">Took</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Boarded</th>
                  <th scope="col" className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {history.map((trip) => (
                  <tr key={trip.id} className={cn('hover:bg-muted/20', trip.tripDate === today && 'bg-primary/5')}>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-foreground">
                      {formatDate(trip.tripDate, 'dd MMM, EEE')}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-foreground">{trip.serviceName ?? '—'}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {[trip.shift ? SHIFT_LABELS[trip.shift] : null, trip.routeName].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-foreground">
                      {trip.driverId ? (crewById.get(trip.driverId)?.name ?? '—') : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">{clock(trip.startTime)}</td>
                    <td className="px-4 py-2.5 font-mono text-muted-foreground">{clock(trip.endTime)}</td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {formatDuration(minutesBetween(trip.startTime, trip.endTime))}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-foreground">{trip.boarded}</td>
                    <td className="px-4 py-2.5">
                      <RunStateBadge state={trip.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
