'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Armchair, ArrowRight, DoorOpen, Sunrise, Sunset, UserRound, Users } from '@/components/icon-set';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { SeatLoad } from '@/features/transport/vehicle-360-math';
import { DIRECTION_LABELS, Panel, clock, initialsOf } from './vehicle-360-shared';

/**
 * Who is in the bus, drawn as the bus.
 *
 * The school does not give children seat numbers, so the seats fill in the
 * order the bus collects them — first stop first. What the map is for is the
 * shape of the load: how full the bus is, how much room is left, and whether
 * anyone is standing.
 */
export function VehicleSeats({
  capacity,
  loads,
  canEdit,
}: {
  capacity: number | null;
  loads: SeatLoad[];
  canEdit: boolean;
}) {
  const [selectedKey, setSelectedKey] = useState(loads[0]?.key ?? null);
  const selected = loads.find((load) => load.key === selectedKey) ?? loads[0] ?? null;

  if (loads.length === 0) {
    return (
      <EmptyState
        icon={Armchair}
        title="This bus is not on any route this year"
        description="Set it as a route's vehicle, or put it on a trip from the route's Trips & timings page. Its riders and seats show here once it is."
        action={
          <Button asChild size="sm" variant="outline" className="h-8 text-xs">
            <Link href="/transport">Open routes</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* One chip per run, with its load, so the fullest run is visible at once */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a run">
        {loads.map((load) => {
          const count = load.riders.length;
          const over = capacity !== null && count > capacity;
          const active = load.key === selected?.key;
          return (
            <button
              key={load.key}
              type="button"
              aria-pressed={active}
              onClick={() => setSelectedKey(load.key)}
              className={cn(
                'flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                active
                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                  : 'border-border bg-card hover:bg-muted/40',
              )}
            >
              {load.kind === 'in' ? (
                <Sunrise className="size-4 text-emerald-600" />
              ) : (
                <Sunset className="size-4 text-amber-600" />
              )}
              <span className="min-w-0">
                <span className="block truncate font-semibold text-foreground">{load.routeName}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {load.label} ·{' '}
                  <span className={cn('font-mono font-semibold', over && 'text-destructive')}>
                    {count}
                    {capacity !== null ? ` / ${capacity}` : ''}
                  </span>{' '}
                  seats
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <SeatMap capacity={capacity} load={selected} canEdit={canEdit} />
          <RiderList load={selected} />
        </div>
      )}
    </div>
  );
}

function SeatMap({
  capacity,
  load,
  canEdit,
}: {
  capacity: number | null;
  load: SeatLoad;
  canEdit: boolean;
}) {
  const riders = load.riders;
  const taken = capacity === null ? riders.length : Math.min(riders.length, capacity);
  const standing = capacity === null ? [] : riders.slice(capacity);
  const free = capacity === null ? null : Math.max(capacity - riders.length, 0);
  const percent = capacity ? Math.min(Math.round((riders.length / capacity) * 100), 100) : null;

  /*
   * 2 + aisle + 2. The rows are drawn from the front, and a capacity that is
   * not a multiple of four leaves the remainder on the back row, which is where
   * a real bus puts its odd seats.
   */
  const rows = useMemo(() => {
    if (capacity === null || capacity <= 0) return [];
    const seats = Array.from({ length: capacity }, (_, index) => ({
      number: index + 1,
      rider: riders[index] ?? null,
    }));
    const out: Array<typeof seats> = [];
    for (let at = 0; at < seats.length; at += 4) out.push(seats.slice(at, at + 4));
    return out;
  }, [capacity, riders]);

  return (
    <Panel
      title="Seat map"
      description={`${load.routeName} · ${load.label}`}
      icon={Armchair}
      bodyClassName="space-y-4"
    >
      {/* The load as one bar and three numbers */}
      <div className="space-y-2">
        <div className="flex items-baseline justify-between text-xs">
          <span className="font-semibold text-foreground">
            <span className="font-mono text-base">{riders.length}</span>
            {capacity !== null && (
              <span className="text-muted-foreground"> of {capacity} seats taken</span>
            )}
            {capacity === null && <span className="text-muted-foreground"> riders</span>}
          </span>
          {percent !== null && (
            <span
              className={cn(
                'font-mono font-semibold',
                standing.length > 0 ? 'text-destructive' : percent >= 90 ? 'text-amber-600' : 'text-emerald-600',
              )}
            >
              {capacity ? Math.round((riders.length / capacity) * 100) : 0}%
            </span>
          )}
        </div>
        {percent !== null && (
          <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div
              className={cn(
                'h-full rounded-full',
                standing.length > 0 ? 'bg-destructive' : percent >= 90 ? 'bg-amber-500' : 'bg-emerald-500',
              )}
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-primary" /> Student
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-violet-500" /> Staff
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm border border-dashed border-border bg-muted/40" /> Free
          </span>
          {free !== null && <span className="ml-auto font-semibold text-foreground">{free} free</span>}
        </div>
      </div>

      {capacity === null ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/20 p-4 text-center text-[11px] text-muted-foreground">
          The seating capacity of this bus is not recorded, so the seats cannot be drawn.
          {canEdit ? ' Add it on the Details tab.' : ''}
        </div>
      ) : (
        <div className="mx-auto w-full max-w-[17rem] rounded-[1.75rem] border-2 border-border bg-muted/20 p-3">
          {/* The front: the driver's seat and the door */}
          <div className="mb-3 flex items-center justify-between border-b border-dashed border-border pb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <DoorOpen className="size-3.5" /> Door
            </span>
            <span>Front</span>
            <span className="inline-flex items-center gap-1">
              Driver <UserRound className="size-3.5" />
            </span>
          </div>

          <ol className="space-y-1.5" aria-label={`Seats, ${riders.length} of ${capacity} taken`}>
            {rows.map((row, rowIndex) => (
              <li key={rowIndex} className="grid grid-cols-[1fr_1fr_0.6fr_1fr_1fr] gap-1.5">
                {[0, 1, null, 2, 3].map((slot, i) => {
                  if (slot === null) return <span key={`aisle-${i}`} aria-hidden />;
                  const seat = row[slot];
                  if (!seat) return <span key={`empty-${i}`} aria-hidden />;
                  const rider = seat.rider;
                  const label = rider
                    ? `Seat ${seat.number}: ${rider.name}${rider.detail ? `, ${rider.detail}` : ''}, ${rider.stopName}`
                    : `Seat ${seat.number}: free`;
                  return (
                    <span
                      key={seat.number}
                      role="img"
                      aria-label={label}
                      title={label}
                      className={cn(
                        'flex aspect-square items-center justify-center rounded-md text-[10px] font-bold',
                        rider
                          ? rider.kind === 'staff'
                            ? 'bg-violet-500 text-white'
                            : 'bg-primary text-primary-foreground'
                          : 'border border-dashed border-border bg-card font-mono font-medium text-muted-foreground/70',
                      )}
                    >
                      {rider ? initialsOf(rider.name) : seat.number}
                    </span>
                  );
                })}
              </li>
            ))}
          </ol>
        </div>
      )}

      {standing.length > 0 && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-[11px]">
          <p className="font-semibold text-destructive">
            {standing.length} more rider{standing.length === 1 ? '' : 's'} than seats
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {standing.map((r) => r.name).join(', ')}
          </p>
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-muted-foreground">
        Seats are not numbered per child in the system, so they fill in boarding order — first stop
        first. Taken {taken}
        {capacity !== null ? ` of ${capacity}` : ''}.
      </p>
    </Panel>
  );
}

function RiderList({ load }: { load: SeatLoad }) {
  const students = load.riders.filter((r) => r.kind === 'student').length;
  const staff = load.riders.length - students;
  const stopCount = new Set(load.riders.map((r) => r.stopId)).size;

  return (
    <Panel
      title="Riders"
      description={`${students} student${students === 1 ? '' : 's'}${staff ? ` and ${staff} staff` : ''} across ${stopCount} stop${stopCount === 1 ? '' : 's'}`}
      icon={Users}
      bodyClassName="p-0"
      actions={
        <Button asChild size="sm" variant="outline" className="h-8 gap-1 text-xs">
          <Link href={`/transport/routes/${load.routeId}`}>
            Open route <ArrowRight className="size-3.5" />
          </Link>
        </Button>
      }
    >
      {load.riders.length === 0 ? (
        <p className="px-4 py-10 text-center text-[11px] text-muted-foreground">
          Nobody holds a pass for this run yet.
        </p>
      ) : (
        <div className="max-h-[36rem] overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
              <tr className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th scope="col" className="w-12 px-4 py-2.5 text-right">Seat</th>
                <th scope="col" className="px-4 py-2.5">Rider</th>
                <th scope="col" className="px-4 py-2.5">Stop</th>
                <th scope="col" className="px-4 py-2.5">{load.kind === 'in' ? 'Pick-up' : 'Drop'}</th>
                <th scope="col" className="px-4 py-2.5">Pass</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {load.riders.map((rider, index) => (
                <tr key={rider.id} className="hover:bg-muted/20">
                  <td className="px-4 py-2.5 text-right font-mono text-muted-foreground">{index + 1}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground">{rider.name}</span>
                      {rider.kind === 'staff' && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[9px] text-violet-600">
                          Staff
                        </Badge>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {[
                        rider.detail,
                        rider.admissionNo ? `Adm ${rider.admissionNo}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-mono text-[10px] text-muted-foreground">#{rider.stopSequence}</span>{' '}
                    <span className="text-foreground">{rider.stopName}</span>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-muted-foreground">
                    {clock(load.kind === 'in' ? rider.pickupTime : rider.dropTime)}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="text-foreground">{DIRECTION_LABELS[rider.direction]}</div>
                    <div className="text-[10px] text-muted-foreground">since {formatDate(rider.since)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
