'use client';

import {
  AlertTriangle,
  ArrowLeftRight,
  Bus,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Loader2,
  Phone,
  Play,
  Save,
  User,
  UserCheck,
  UserX,
  Users,
  X,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { StatCard } from '@/components/shared/stat-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  clearRunSwap,
  markRun,
  setTripStatus,
} from '@/features/transport/run-register-actions';
import {
  RUN_KIND_LABEL,
  TRIP_STATUS_LABEL,
  byStop,
  isSwapped,
  swapLines,
  type RosterRow,
  type RunKind,
  type RunMark,
  type RunSummary,
  type SwapOptions,
} from '@/features/transport/run-register';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

import { SwapDialog } from './swap-dialog';

interface Props {
  date: string;
  today: string;
  kind: RunKind;
  runs: RunSummary[];
  selected: RunSummary | null;
  roster: RosterRow[];
  rosterError: string | null;
  editor: boolean;
  options: SwapOptions | null;
}

const clock = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
    : null;

const STATUS_TONE = {
  not_started: 'secondary',
  scheduled: 'secondary',
  started: 'info',
  completed: 'success',
  cancelled: 'destructive',
} as const;

const shiftDay = (day: string, by: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

export function RunRegister({ date, today, kind, runs, selected, roster, rosterError, editor, options }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [swapOpen, setSwapOpen] = useState(false);
  const [marks, setMarks] = useState<Record<string, RunMark | null>>(() =>
    Object.fromEntries(roster.map((row) => [row.studentId, row.status])),
  );

  const go = (next: { date?: string; kind?: RunKind; route?: string }) => {
    const params = new URLSearchParams({ tab: 'mark', date: next.date ?? date, kind: next.kind ?? kind });
    const route = next.route ?? (next.kind ? undefined : selected?.routeId);
    if (route) params.set('route', route);
    router.push(`/transport/attendance?${params.toString()}`);
  };

  const changed = useMemo(
    () => roster.filter((row) => (marks[row.studentId] ?? null) !== row.status),
    [marks, roster],
  );
  const present = roster.filter((row) => marks[row.studentId] === 'present').length;
  const absent = roster.filter((row) => marks[row.studentId] === 'absent').length;
  const canMark = Boolean(selected?.canMark);
  const isToday = date === today;

  const totals = runs.reduce(
    (sum, run) => ({
      riders: sum.riders + run.riders,
      present: sum.present + run.present,
      absent: sum.absent + run.absent,
      started: sum.started + (run.tripStatus === 'started' || run.tripStatus === 'completed' ? 1 : 0),
      swapped: sum.swapped + (isSwapped(run) ? 1 : 0),
    }),
    { riders: 0, present: 0, absent: 0, started: 0, swapped: 0 },
  );

  const setAll = (status: RunMark, onlyUnmarked: boolean) =>
    setMarks((prev) => {
      const next = { ...prev };
      for (const row of roster) {
        if (onlyUnmarked && next[row.studentId]) continue;
        next[row.studentId] = status;
      }
      return next;
    });

  const save = () => {
    if (!selected || changed.length === 0) return;
    startTransition(async () => {
      const result = await markRun({
        routeId: selected.routeId,
        kind,
        date,
        marks: changed.map((row) => ({ studentId: row.studentId, status: marks[row.studentId] ?? null })),
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(
        `${result.data.saved} mark${result.data.saved === 1 ? '' : 's'} saved` +
          (result.data.skipped ? ` · ${result.data.skipped} skipped` : ''),
      );
      router.refresh();
    });
  };

  const trip = (status: 'started' | 'completed') => {
    if (!selected) return;
    startTransition(async () => {
      const result = await setTripStatus({ routeId: selected.routeId, kind, status });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(status === 'started' ? 'Trip started.' : 'Trip completed.');
      router.refresh();
    });
  };

  const removeSwap = () => {
    if (!selected) return;
    startTransition(async () => {
      const result = await clearRunSwap({ routeId: selected.routeId, kind, from: date });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(
        result.data.count ? 'Swap removed — the usual crew is back for this run.' : 'This is a permanent change; edit it with Change bus / crew.',
      );
      router.refresh();
    });
  };

  return (
    <div className="space-y-5 pb-20">
      {/* ---- day and run ------------------------------------------------- */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-none border bg-card p-1">
          <Button size="icon" variant="ghost" className="size-8" onClick={() => go({ date: shiftDay(date, -1) })} aria-label="Previous day">
            <ChevronLeft className="size-4" />
          </Button>
          <div className="relative">
            <CalendarDays className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="date"
              value={date}
              max={today}
              onChange={(event) => event.target.value && go({ date: event.target.value })}
              className="h-8 w-40 border-0 pl-8 shadow-none"
              aria-label="Date"
            />
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            disabled={isToday}
            onClick={() => go({ date: shiftDay(date, 1) })}
            aria-label="Next day"
          >
            <ChevronRight className="size-4" />
          </Button>
          {!isToday && (
            <Button size="sm" variant="soft" className="h-8" onClick={() => go({ date: today })}>
              Today
            </Button>
          )}
        </div>

        <div className="flex rounded-none border bg-card p-1">
          {(['pickup', 'drop'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => go({ kind: value })}
              className={cn(
                'rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
                value === kind ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {RUN_KIND_LABEL[value]}
            </button>
          ))}
        </div>
      </div>

      {/* ---- the whole day at a glance ----------------------------------- */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Buses" value={runs.length} icon={Bus} hint={`${totals.started} started`} index={0} />
        <StatCard label="Riders" value={totals.riders} icon={Users} tone="info" index={1} />
        <StatCard label="Present" value={totals.present} icon={UserCheck} tone="success" index={2} />
        <StatCard label="Absent" value={totals.absent} icon={UserX} tone="destructive" index={3} />
        <StatCard
          label="Not marked"
          value={Math.max(totals.riders - totals.present - totals.absent, 0)}
          icon={Clock}
          tone="neutral"
          index={4}
        />
        <StatCard
          label="Swapped today"
          value={totals.swapped}
          icon={ArrowLeftRight}
          tone={totals.swapped ? 'warning' : 'neutral'}
          hint={totals.swapped ? 'Alternate bus or crew' : 'All on usual crew'}
          index={5}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
        {/* ---- every bus on this run ------------------------------------ */}
        <div className="space-y-2.5">
          {runs.length === 0 && (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              No route runs a {RUN_KIND_LABEL[kind].toLowerCase()} trip.
            </p>
          )}
          {runs.map((run) => {
            const unmarked = Math.max(run.riders - run.present - run.absent, 0);
            const swapped = isSwapped(run);
            return (
              <button
                key={run.routeId}
                type="button"
                onClick={() => go({ route: run.routeId })}
                className={cn(
                  'w-full rounded-none border bg-card p-3.5 text-left shadow-xs transition-all hover:border-primary/40 hover:shadow-sm',
                  run.routeId === selected?.routeId && 'border-primary ring-2 ring-primary/20',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{run.routeName}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Bus className="size-3.5 shrink-0" />
                      <span className="truncate">
                        {run.vehicleNo ?? 'No bus'} · {run.driverName ?? 'No driver'}
                      </span>
                    </div>
                  </div>
                  <Badge variant={STATUS_TONE[run.tripStatus]}>{TRIP_STATUS_LABEL[run.tripStatus]}</Badge>
                </div>

                {swapped && (
                  <div className="mt-2 flex items-start gap-1.5 rounded-md bg-warning-subtle px-2 py-1 text-[11px] font-medium text-warning-foreground">
                    <ArrowLeftRight className="mt-0.5 size-3 shrink-0" />
                    <span>{swapLines(run).join(' · ')}</span>
                  </div>
                )}

                <ProgressBar riders={run.riders} present={run.present} absent={run.absent} className="mt-3" />
                <div className="mt-1.5 flex gap-3 text-[11px]">
                  <span className="font-medium text-success-strong">{run.present} present</span>
                  <span className="font-medium text-destructive">{run.absent} absent</span>
                  <span className="text-muted-foreground">{unmarked} not marked</span>
                  <span className="ml-auto text-muted-foreground">{run.riders} riders</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* ---- the selected bus ----------------------------------------- */}
        {selected && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-none border bg-card shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b bg-muted/30 px-5 py-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-semibold">{selected.routeName}</h3>
                    <Badge variant="outline">{RUN_KIND_LABEL[kind]}</Badge>
                    <Badge variant={STATUS_TONE[selected.tripStatus]}>{TRIP_STATUS_LABEL[selected.tripStatus]}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {selected.startedAt ? `Started ${clock(selected.startedAt)}` : 'Not started yet'}
                    {selected.completedAt && ` · Completed ${clock(selected.completedAt)}`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {editor && options && (
                    <Button size="sm" variant="outline" onClick={() => setSwapOpen(true)}>
                      <ArrowLeftRight className="size-3.5" /> Change bus / crew
                    </Button>
                  )}
                  {canMark && isToday && selected.tripStatus !== 'started' && selected.tripStatus !== 'completed' && (
                    <Button size="sm" variant="soft" disabled={isPending} onClick={() => trip('started')}>
                      <Play className="size-3.5" /> Start trip
                    </Button>
                  )}
                  {canMark && isToday && selected.tripStatus !== 'completed' && (
                    <Button size="sm" variant="outline" disabled={isPending} onClick={() => trip('completed')}>
                      <Flag className="size-3.5" /> Complete trip
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid gap-3 p-4 sm:grid-cols-3">
                <CrewTile icon={Bus} label="Bus" name={selected.vehicleNo} changed={selected.vehicleChanged} usual={selected.usualVehicleNo} />
                <CrewTile icon={User} label="Driver" name={selected.driverName} phone={selected.driverPhone} changed={selected.driverChanged} usual={selected.usualDriverName} />
                <CrewTile icon={Users} label="Attendant" name={selected.attendantName} phone={selected.attendantPhone} changed={selected.attendantChanged} usual={selected.usualAttendantName} />
              </div>

              {isSwapped(selected) && (
                <div className="mx-4 mb-4 flex flex-wrap items-start gap-3 rounded-lg border border-warning/40 bg-warning-subtle px-3.5 py-2.5">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-semibold text-warning-foreground">Alternate {date === today ? 'today' : `on ${date}`}</p>
                    <ul className="mt-0.5 space-y-0.5 text-xs text-foreground">
                      {swapLines(selected).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                    {selected.overrideReason && (
                      <p className="mt-1 text-xs text-muted-foreground">Reason: {selected.overrideReason}</p>
                    )}
                  </div>
                  {editor && selected.overrideId && (
                    <Button size="sm" variant="ghost" disabled={isPending} onClick={removeSwap}>
                      <X className="size-3.5" /> Remove swap
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-none border bg-card shadow-xs">
              {rosterError ? (
                <p className="p-5 text-sm text-destructive">{rosterError}</p>
              ) : roster.length === 0 ? (
                <p className="p-8 text-center text-sm text-muted-foreground">No child rides this run on {date}.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 border-b px-5 py-3">
                    <div className="mr-auto space-y-1.5">
                      <p className="text-sm">
                        <b className="text-success-strong">{present}</b> present ·{' '}
                        <b className="text-destructive">{absent}</b> absent ·{' '}
                        <b>{roster.length - present - absent}</b> not marked
                        <span className="text-muted-foreground"> of {roster.length}</span>
                      </p>
                      <ProgressBar riders={roster.length} present={present} absent={absent} className="w-56" />
                    </div>
                    {canMark && (
                      <>
                        <Button size="sm" variant="soft" onClick={() => setAll('present', false)}>
                          <CheckCheck className="size-3.5" /> All present
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setAll('absent', true)}>
                          <UserX className="size-3.5" /> Rest absent
                        </Button>
                      </>
                    )}
                  </div>

                  {!canMark && (
                    <p className="border-b bg-muted/30 px-5 py-2 text-xs text-muted-foreground">
                      You can see this bus but not mark it.
                    </p>
                  )}

                  <ol className="px-5 py-4">
                    {byStop(roster).map((stop, index, all) => {
                      const stopPresent = stop.rows.filter((row) => marks[row.studentId] === 'present').length;
                      return (
                        <li key={stop.stopId} className="relative pb-5 pl-7 last:pb-0">
                          {index < all.length - 1 && (
                            <span className="absolute top-5 bottom-0 left-[7px] w-px bg-border" aria-hidden />
                          )}
                          <span className="absolute top-1.5 left-0 flex size-[15px] items-center justify-center rounded-full border-2 border-primary bg-card" aria-hidden>
                            <span className="size-1.5 rounded-full bg-primary" />
                          </span>
                          <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
                            <span className="font-semibold">{stop.stopName}</span>
                            {stop.stopTime && (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <Clock className="size-3" /> {stop.stopTime}
                              </span>
                            )}
                            <span className="text-xs text-muted-foreground">
                              {stopPresent}/{stop.rows.length} present
                            </span>
                          </div>
                          <div className="divide-y overflow-hidden rounded-lg border">
                            {stop.rows.map((row) => {
                              const mark = marks[row.studentId] ?? null;
                              const edited = mark !== row.status;
                              return (
                                <div
                                  key={row.studentId}
                                  className={cn('flex items-center gap-3 px-3 py-2', edited && 'bg-primary-subtle/40')}
                                >
                                  <span
                                    className={cn(
                                      'flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                                      mark === 'present'
                                        ? 'bg-success-subtle text-success-strong'
                                        : mark === 'absent'
                                          ? 'bg-destructive-subtle text-destructive'
                                          : 'bg-muted text-muted-foreground',
                                    )}
                                  >
                                    {initials(row.studentName)}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-sm font-medium">{row.studentName}</div>
                                    <div className="truncate text-xs text-muted-foreground">
                                      {[row.admissionNo, row.classLabel].filter(Boolean).join(' · ')}
                                      {row.markedAt && row.status && !edited && (
                                        <> · marked {clock(row.markedAt)}{row.markedMethod ? ` via ${row.markedMethod}` : ''}</>
                                      )}
                                    </div>
                                  </div>
                                  {row.guardianPhone && (
                                    <a
                                      href={`tel:${row.guardianPhone}`}
                                      className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                                      title={`Call parent ${row.guardianPhone}`}
                                    >
                                      <Phone className="size-4" />
                                    </a>
                                  )}
                                  <div className="flex gap-1">
                                    {(['present', 'absent'] as const).map((value) => (
                                      <button
                                        key={value}
                                        type="button"
                                        disabled={!canMark}
                                        onClick={() =>
                                          setMarks((prev) => ({
                                            ...prev,
                                            [row.studentId]: prev[row.studentId] === value ? null : value,
                                          }))
                                        }
                                        className={cn(
                                          'h-8 w-10 rounded-md border text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                                          mark === value
                                            ? value === 'present'
                                              ? 'border-success bg-success text-white'
                                              : 'border-destructive bg-destructive text-white'
                                            : 'text-muted-foreground hover:bg-accent',
                                        )}
                                        aria-pressed={mark === value}
                                      >
                                        {value === 'present' ? 'P' : 'A'}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ---- sticky save -------------------------------------------------- */}
      {canMark && changed.length > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
          <div className="flex items-center gap-3 rounded-full border bg-card px-4 py-2 shadow-lg">
            <span className="text-sm">
              <b>{changed.length}</b> unsaved change{changed.length === 1 ? '' : 's'}
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={isPending}
              onClick={() => setMarks(Object.fromEntries(roster.map((row) => [row.studentId, row.status])))}
            >
              Undo
            </Button>
            <Button size="sm" disabled={isPending} onClick={save} className="rounded-full">
              {isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
              Save
            </Button>
          </div>
        </div>
      )}

      {selected && options && (
        <SwapDialog
          key={`${selected.routeId}-${date}-${kind}`}
          open={swapOpen}
          onOpenChange={setSwapOpen}
          run={selected}
          date={date}
          today={today}
          options={options}
        />
      )}
    </div>
  );
}

function ProgressBar({
  riders,
  present,
  absent,
  className,
}: {
  riders: number;
  present: number;
  absent: number;
  className?: string;
}) {
  const pct = (value: number) => (riders ? `${Math.min((value / riders) * 100, 100)}%` : '0%');
  return (
    <div className={cn('flex h-1.5 overflow-hidden rounded-full bg-muted', className)}>
      <div className="bg-success transition-all" style={{ width: pct(present) }} />
      <div className="bg-destructive transition-all" style={{ width: pct(absent) }} />
    </div>
  );
}

function CrewTile({
  icon: Icon,
  label,
  name,
  phone,
  changed,
  usual,
}: {
  icon: typeof Bus;
  label: string;
  name: string | null;
  phone?: string | null;
  changed: boolean;
  usual: string | null;
}) {
  return (
    <div className={cn('rounded-lg border p-3', changed && 'border-warning/50 bg-warning-subtle/50')}>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Icon className="size-3.5" /> {label}
        </span>
        {changed && <Badge variant="warning">Alternate</Badge>}
      </div>
      <div className="mt-1 truncate font-medium">{name ?? '—'}</div>
      {changed && <div className="truncate text-xs text-muted-foreground line-through">{usual ?? 'none'}</div>}
      {phone && (
        <a href={`tel:${phone}`} className="mt-1 inline-flex items-center gap-1 text-xs text-primary-strong hover:underline">
          <Phone className="size-3" /> {phone}
        </a>
      )}
    </div>
  );
}
