'use client';

import { AlertTriangle, ArrowRight, Bus, Loader2, User, Users } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { assignRouteCrew } from '@/features/transport/actions';
import {
  TRIP_LABEL,
  crewToOffer,
  hasCrew,
  readCrew,
  sameCrew,
  type CrewSet,
  type RouteCrewState,
} from '@/features/transport/route-crew';
import { CrewSelect } from '@/features/transport/route-trips';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

interface Option {
  label: string;
  value: string;
}

export interface VehicleOption extends Option {
  capacity: number | null;
}

/** Short names for the crew already on a trip, retired buses and drivers included. */
export interface CrewNames {
  vehicles: Record<string, string>;
  people: Record<string, string>;
}

export interface CrewDialogRoute {
  id: string;
  name: string;
  riders: number;
}

/** "KA01 AB 1234 · Ravi Kumar", or what is missing. */
export function describeCrew(crew: CrewSet | null, names: CrewNames): string {
  if (!hasCrew(crew)) return 'Nobody assigned';
  const bus = crew.vehicleId ? (names.vehicles[crew.vehicleId] ?? 'Bus') : 'No bus';
  const driver = crew.driverId ? (names.people[crew.driverId] ?? 'Driver') : 'No driver';
  return `${bus} · ${driver}`;
}

/**
 * One bus, driver and attendant for every trip a route runs, from the yard.
 *
 * The trips screen sets each run on its own, which is right for the route
 * whose afternoon bus is a different one and needless for the common case of
 * one crew both ways. This is the common case in one step; the link at the
 * bottom is the way to the other.
 *
 * Mount it fresh for each opening (give it a new `key`) — it takes its
 * starting values from `state` once.
 */
export function RouteCrewDialog({
  open,
  onOpenChange,
  route,
  state,
  vehicles,
  drivers,
  attendants,
  names,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  route: CrewDialogRoute;
  state: RouteCrewState;
  vehicles: VehicleOption[];
  drivers: Option[];
  attendants: Option[];
  names: CrewNames;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const start = useMemo(() => crewToOffer(state), [state]);
  const [vehicleId, setVehicleId] = useState(start.vehicleId ?? '');
  const [driverId, setDriverId] = useState(start.driverId ?? '');
  const [attendantId, setAttendantId] = useState(start.attendantId ?? '');

  const reading = readCrew(state);
  const both = state.runs.length > 1;
  const chosen: CrewSet = {
    vehicleId: vehicleId || null,
    driverId: driverId || null,
    attendantId: attendantId || null,
  };

  // Already the crew on every trip it runs, and on the route row: nothing to save.
  const unchanged =
    state.runs.every((kind) => sameCrew(state.trips[kind], chosen)) &&
    sameCrew(state.route, chosen);

  const bus = vehicles.find((option) => option.value === vehicleId) ?? null;
  const overfull = bus?.capacity != null && route.riders > bus.capacity;

  const save = () => {
    startTransition(async () => {
      const res = await assignRouteCrew(route.id, chosen);
      if (res.ok) {
        toast.success(
          both
            ? `Bus and crew set for both trips on ${route.name}.`
            : `Bus and crew set for ${route.name}.`,
        );
        onOpenChange(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not assign the bus and crew.' });
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="text-xs sm:max-w-lg">
        <DialogHeader icon={Bus}>
          <DialogTitle>Bus &amp; crew — {route.name}</DialogTitle>
          <DialogDescription>
            {both
              ? 'One bus and driver for both the pick-up and the drop trip.'
              : `For the ${TRIP_LABEL[state.runs[0]].toLowerCase()} trip — the only one this route runs.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {reading.kind === 'split' && (
            <div
              role="note"
              className="rounded-xl border border-amber-300/70 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800/60 px-3.5 py-3 space-y-1.5"
            >
              <p className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                The trips have different crews today
              </p>
              <ul className="space-y-0.5 text-[11px] text-foreground">
                {reading.byTrip.map((trip) => (
                  <li key={trip.kind}>
                    <span className="font-semibold">{TRIP_LABEL[trip.kind]}:</span>{' '}
                    {describeCrew(trip.crew, names)}
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-muted-foreground">
                Saving puts the crew below on both.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3">
            <CrewSelect
              icon={Bus}
              label="Bus"
              value={vehicleId}
              onChange={setVehicleId}
              options={vehicles}
              emptyLabel="No bus yet"
              disabled={isPending}
            />
            <CrewSelect
              icon={User}
              label="Driver"
              value={driverId}
              onChange={setDriverId}
              options={drivers}
              emptyLabel="No driver yet"
              disabled={isPending}
            />
            <CrewSelect
              icon={Users}
              label="Attendant"
              value={attendantId}
              onChange={setAttendantId}
              options={attendants}
              emptyLabel="No attendant"
              disabled={isPending}
            />
          </div>

          {bus?.capacity != null && (
            <p
              className={cn(
                'text-[11px]',
                overfull ? 'text-destructive font-semibold' : 'text-muted-foreground',
              )}
            >
              {overfull
                ? `${route.riders} children ride this route and this bus seats ${bus.capacity}.`
                : `${route.riders} riding · ${bus.capacity} seats.`}
            </p>
          )}

          <p className="text-[11px] text-muted-foreground">
            A change is dated rather than overwritten, so the crew that drove last week stays on
            the record.{' '}
            {both && (
              <Link
                href={`/transport/routes/${route.id}/trips`}
                className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                Different bus for each trip? Set them one by one
                <ArrowRight className="size-3" aria-hidden />
              </Link>
            )}
          </p>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={isPending || unchanged}>
            {isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : both ? (
              'Assign to both trips'
            ) : (
              'Assign'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
