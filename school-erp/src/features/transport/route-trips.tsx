'use client';

import {
  Bus,
  Clock,
  Loader2,
  MapPin,
  Save,
  Sunrise,
  Sunset,
  User,
  Users,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { notifyActionFailure } from '@/components/feedback/notice';
import { saveRouteTrip } from '@/features/transport/actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

export interface TripStopRow {
  stopId: string;
  name: string;
  sequenceNo: number;
  /** The time this trip reaches the stop, `HH:MM`, or '' if not set. */
  time: string;
}

export interface RouteTrip {
  serviceId: string | null;
  kind: 'pickup' | 'drop';
  name: string;
  applicableDays: string[];
  isActive: boolean;
  vehicleId: string | null;
  driverId: string | null;
  attendantId: string | null;
  /** When the standing crew took over — null when nobody is assigned yet. */
  crewSince: string | null;
  stops: TripStopRow[];
}

interface Option {
  label: string;
  value: string;
}

interface RouteTripsProps {
  routeId: string;
  routeName: string;
  trips: RouteTrip[];
  vehicles: Option[];
  drivers: Option[];
  attendants: Option[];
  canEdit: boolean;
}

const DAYS = [
  { value: 'monday', short: 'Mon' },
  { value: 'tuesday', short: 'Tue' },
  { value: 'wednesday', short: 'Wed' },
  { value: 'thursday', short: 'Thu' },
  { value: 'friday', short: 'Fri' },
  { value: 'saturday', short: 'Sat' },
  { value: 'sunday', short: 'Sun' },
];

const KIND = {
  pickup: {
    title: 'Pick-up trip',
    blurb: 'The morning run in. Times are when the bus reaches each stop.',
    icon: Sunrise,
    accent: 'from-emerald-600 to-teal-700',
  },
  drop: {
    title: 'Drop trip',
    blurb: 'The run home. The stops are made in the same order unless you say otherwise.',
    icon: Sunset,
    accent: 'from-amber-600 to-orange-700',
  },
} as const;

/**
 * The two runs a route makes, and who takes each one.
 *
 * ── Why this is not on the route ──────────────────────────────────────────
 * A route is a line on a map. A trip is a bus going down it at a time of day,
 * and the morning and the afternoon are routinely a different bus with a
 * different driver — the same vehicle does two schools' mornings. Keeping one
 * crew and one time on the route would make the second run unsayable, and a
 * timetable nobody can state accurately is one the office keeps on paper.
 */
export function RouteTrips({
  routeId,
  routeName,
  trips,
  vehicles,
  drivers,
  attendants,
  canEdit,
}: RouteTripsProps) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {trips.map((trip) => (
          <TripCard
            key={trip.kind}
            routeId={routeId}
            routeName={routeName}
            trip={trip}
            vehicles={vehicles}
            drivers={drivers}
            attendants={attendants}
            canEdit={canEdit}
          />
        ))}
      </div>
    </div>
  );
}

function TripCard({
  routeId,
  routeName,
  trip,
  vehicles,
  drivers,
  attendants,
  canEdit,
}: {
  routeId: string;
  routeName: string;
  trip: RouteTrip;
  vehicles: Option[];
  drivers: Option[];
  attendants: Option[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [name, setName] = useState(trip.name || `${routeName} — ${KIND[trip.kind].title}`);
  const [days, setDays] = useState<string[]>(
    trip.applicableDays.length > 0
      ? trip.applicableDays
      : DAYS.slice(0, 6).map((day) => day.value),
  );
  const [isActive, setIsActive] = useState(trip.isActive);
  const [vehicleId, setVehicleId] = useState(trip.vehicleId ?? '');
  const [driverId, setDriverId] = useState(trip.driverId ?? '');
  const [attendantId, setAttendantId] = useState(trip.attendantId ?? '');
  const [stops, setStops] = useState<TripStopRow[]>(trip.stops);

  const meta = KIND[trip.kind];
  const Icon = meta.icon;
  const timed = stops.filter((stop) => stop.time).length;

  const toggleDay = (value: string) => {
    setDays((prev) =>
      prev.includes(value) ? prev.filter((day) => day !== value) : [...prev, value],
    );
  };

  const setTime = (stopId: string, time: string) => {
    setStops((prev) => prev.map((stop) => (stop.stopId === stopId ? { ...stop, time } : stop)));
  };

  /**
   * Fill the rest of the column from the first time and a gap.
   *
   * Typing eleven times that are five minutes apart is the part of this screen
   * somebody would otherwise do in a spreadsheet and paste in wrong.
   */
  const spaceEvenly = (gapMinutes: number) => {
    const first = stops.find((stop) => stop.time)?.time;
    if (!first) {
      toast.error('Set the first stop’s time, then space the rest from it.');
      return;
    }
    const startIndex = stops.findIndex((stop) => stop.time);
    const base = Number(first.slice(0, 2)) * 60 + Number(first.slice(3, 5));

    setStops((prev) =>
      prev.map((stop, index) => {
        if (index < startIndex) return stop;
        const minutes = (base + (index - startIndex) * gapMinutes) % (24 * 60);
        const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
        const mm = String(minutes % 60).padStart(2, '0');
        return { ...stop, time: `${hh}:${mm}` };
      }),
    );
  };

  const save = () => {
    startTransition(async () => {
      const res = await saveRouteTrip(routeId, {
        serviceId: trip.serviceId,
        kind: trip.kind,
        name,
        applicableDays: days,
        isActive,
        vehicleId: vehicleId || null,
        driverId: driverId || null,
        attendantId: attendantId || null,
        stops: stops.map((stop) => ({ stopId: stop.stopId, time: stop.time || null })),
      });

      if (res.ok) {
        toast.success(`${meta.title} saved.`);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'Could not save the trip.' });
      }
    });
  };

  return (
    <div className="border border-border/80 bg-card rounded-none shadow-xs overflow-hidden flex flex-col">
      {/* Banner */}
      <div className={cn('px-5 py-4 bg-gradient-to-r text-white', meta.accent)}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-white/10 backdrop-blur-md border border-white/20">
              <Icon className="size-5 text-white" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">{meta.title}</h3>
              <p className="text-[11px] text-white/80 mt-0.5">{meta.blurb}</p>
            </div>
          </div>
          <Badge
            variant="outline"
            className="shrink-0 bg-white/15 text-white border-white/30 text-[11px] font-semibold"
          >
            {trip.serviceId ? 'Saved' : 'Not set up'}
          </Badge>
        </div>
      </div>

      <div className="p-5 space-y-5 flex-1">
        {/* Identity */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs font-semibold text-foreground">Trip name</Label>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={!canEdit}
              className="h-10 text-xs rounded-xl border-border/80"
              placeholder={`${routeName} — ${meta.title}`}
            />
          </div>

          <div className="flex items-center justify-between sm:col-span-2 border border-border/60 rounded-xl px-3.5 py-2 bg-muted/20">
            <span className="text-xs font-semibold text-foreground">Running</span>
            <Switch checked={isActive} onCheckedChange={setIsActive} disabled={!canEdit} />
          </div>
        </div>

        {/* Days */}
        <div className="space-y-2">
          <Label className="text-xs font-semibold text-foreground">Runs on</Label>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((day) => {
              const on = days.includes(day.value);
              return (
                <button
                  key={day.value}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleDay(day.value)}
                  aria-pressed={on}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors',
                    on
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-card text-muted-foreground border-border/80 hover:border-emerald-400',
                  )}
                >
                  {day.short}
                </button>
              );
            })}
          </div>
        </div>

        {/* Crew */}
        <div className="space-y-3 pt-4 border-t border-border/60">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Bus and crew for this trip
            </h4>
            {trip.crewSince && (
              <span className="text-[11px] text-muted-foreground">since {trip.crewSince}</span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 2xl:grid-fill-3 gap-3">
            <CrewSelect
              icon={Bus}
              label="Bus"
              value={vehicleId}
              onChange={setVehicleId}
              options={vehicles}
              emptyLabel="No bus yet"
              disabled={!canEdit}
            />
            <CrewSelect
              icon={User}
              label="Driver"
              value={driverId}
              onChange={setDriverId}
              options={drivers}
              emptyLabel="No driver yet"
              disabled={!canEdit}
            />
            <CrewSelect
              icon={Users}
              label="Attendant"
              value={attendantId}
              onChange={setAttendantId}
              options={attendants}
              emptyLabel="No attendant"
              disabled={!canEdit}
            />
          </div>

          <p className="text-[11px] text-muted-foreground">
            A change is dated rather than overwritten, so the crew that drove last week stays on the record.
          </p>
        </div>

        {/* Stop times */}
        <div className="space-y-3 pt-4 border-t border-border/60">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Time at each stop
              </h4>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {timed} of {stops.length} stops timed
              </p>
            </div>

            {canEdit && stops.length > 1 && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">Space by</span>
                {[3, 5, 10].map((gap) => (
                  <Button
                    key={gap}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => spaceEvenly(gap)}
                    className="h-7 px-2 text-[11px] font-semibold rounded-lg"
                  >
                    {gap}m
                  </Button>
                ))}
              </div>
            )}
          </div>

          {stops.length === 0 ? (
            <div className="py-8 text-center border border-dashed border-border rounded-xl">
              <MapPin className="size-8 text-muted-foreground/40 mx-auto mb-2" />
              <p className="text-xs font-semibold text-foreground">This route has no stops yet</p>
              <p className="text-[11px] text-muted-foreground mt-1">
                Add the stops on the route first, because a trip is timed against them.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {stops.map((stop, index) => (
                <div
                  key={stop.stopId}
                  className="flex items-center gap-3 p-2.5 rounded-none border border-border/80 bg-card shadow-2xs"
                >
                  <div className="flex items-center justify-center size-7 rounded-full bg-emerald-600 text-white font-bold text-xs shrink-0">
                    {index + 1}
                  </div>
                  <span className="flex-1 text-xs font-semibold text-foreground truncate">
                    {stop.name}
                  </span>
                  <div className="relative shrink-0">
                    <Clock className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                    <Input
                      type="time"
                      value={stop.time}
                      onChange={(event) => setTime(stop.stopId, event.target.value)}
                      disabled={!canEdit}
                      aria-label={`${stop.name} time`}
                      className="h-9 w-[8.5rem] pl-8 text-xs rounded-lg border-border/70"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {canEdit && (
        <div className="px-5 py-4 border-t border-border/60 bg-muted/20 flex items-center justify-end gap-3">
          <Button
            type="button"
            size="sm"
            onClick={save}
            disabled={isPending}
            className="h-9 text-xs font-semibold px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm gap-1.5"
          >
            {isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            Save {meta.title.toLowerCase()}
          </Button>
        </div>
      )}
    </div>
  );
}

/** One crew seat as a dropdown, with a "nobody" choice. Also the yard's assign dialog. */
export function CrewSelect({
  icon: Icon,
  label,
  value,
  onChange,
  options,
  emptyLabel,
  disabled,
}: {
  icon: typeof Bus;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  emptyLabel: string;
  disabled: boolean;
}) {
  const NONE = '__none__';
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
        <Icon className="size-3.5 text-muted-foreground" />
        {label}
      </Label>
      <Select
        value={value || NONE}
        onValueChange={(next) => onChange(next === NONE ? '' : next)}
        disabled={disabled}
      >
        <SelectTrigger className="h-10 text-xs rounded-xl border-border/80 w-full">
          {/* The label is passed explicitly: a Radix trigger renders empty until
              its menu has been opened once, and a column of blank dropdowns
              reads as a screen that failed to load. */}
          <SelectValue>
            {options.find((option) => option.value === value)?.label ?? emptyLabel}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE} className="text-xs">
            {emptyLabel}
          </SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} className="text-xs">
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
