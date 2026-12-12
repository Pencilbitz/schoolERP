'use client';

import {
  addDays,
  eachDayOfInterval,
  endOfMonth,
  format,
  isSameMonth,
  parseISO,
  startOfMonth,
} from 'date-fns';
import { useMemo, useState } from 'react';

import {
  CalendarDays,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Palmtree,
  PlaneTakeoff,
  Users,
} from '@/components/icons';
import { StatCard } from '@/components/shared/stat-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { CalendarAbsence, LeaveCalendar } from '@/features/leave/config/queries';
import { leaveTypeColor } from '@/features/leave/leave-display';
import { PersonAvatar } from '@/features/leave/person-avatar';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const ALL = 'all';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What a day costs somebody who books it. */
type DayClass = 'working' | 'half_day' | 'weekly_off' | 'closed';

interface DayCell {
  iso: string;
  date: Date;
  dayClass: DayClass;
  closure: string | null;
  absences: CalendarAbsence[];
}

/**
 * The leave year as a calendar.
 *
 * ── Why this belongs inside leave, and only inside leave ────────────────────
 * The school already has a calendar under Settings → Periods & calendar, and it
 * is the right place to EDIT a closure: attendance and the timetable read the
 * same rows. But it answers a different question. What the person configuring
 * leave needs to know is which days a request will actually be charged for —
 * `count_leave_days` skips weekly offs and holidays, so a five-day booking over
 * Diwali may cost two — and who is already out when they approve the next one.
 * Neither is visible on a calendar that draws only the closures.
 *
 * So this grid is read-only about closures (with a link to where they are set)
 * and authoritative about the two things leave adds: the day's class, and the
 * people it has already been granted to. The chargeable/free split is the whole
 * reason it is here rather than a second copy of the school calendar.
 */
export function LeaveCalendarPanel({ calendar }: { calendar: LeaveCalendar }) {
  const start = parseISO(calendar.startsOn);
  const end = parseISO(calendar.endsOn);

  const months = useMemo(() => {
    const list: Date[] = [];
    for (let cursor = startOfMonth(start); cursor <= end; cursor = startOfMonth(addDays(endOfMonth(cursor), 1))) {
      list.push(cursor);
    }
    return list;
  }, [calendar.startsOn, calendar.endsOn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opens on the month containing today when the leave year is the current one,
  // and on the first month of the year otherwise — a grid that opens in April
  // when it is November is a grid the reader has to navigate before they read.
  const initialIndex = useMemo(() => {
    const today = new Date();
    const found = months.findIndex((month) => isSameMonth(month, today));
    return found === -1 ? 0 : found;
  }, [months]);

  const [index, setIndex] = useState(initialIndex);
  const [department, setDepartment] = useState(ALL);
  const [typeId, setTypeId] = useState(ALL);
  const [openDay, setOpenDay] = useState<DayCell | null>(null);

  const month = months[Math.min(index, months.length - 1)] ?? start;

  const absences = useMemo(
    () =>
      calendar.absences.filter((row) => {
        if (department !== ALL && row.department !== department) return false;
        if (typeId !== ALL && row.typeId !== typeId) return false;
        return true;
      }),
    [calendar.absences, department, typeId],
  );

  /** Every absence exploded onto the days it covers, so a cell is one lookup. */
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarAbsence[]>();
    for (const absence of absences) {
      const from = parseISO(absence.startDate);
      const to = parseISO(absence.endDate);
      if (to < from) continue;
      for (const day of eachDayOfInterval({ start: from, end: to })) {
        const iso = format(day, 'yyyy-MM-dd');
        map.set(iso, [...(map.get(iso) ?? []), absence]);
      }
    }
    return map;
  }, [absences]);

  /**
   * Closures by day, and whether each one actually stops the clock.
   *
   * An `optional` holiday does NOT: `leave_day_class` deliberately calls it a
   * working day, because the school is open and taking it off is a leave
   * request like any other. Painting it as a closure would tell somebody a
   * booking over it is free when the counter is about to charge them for it —
   * so it keeps its name on the tile and loses the shading.
   */
  const closureOn = useMemo(() => {
    const map = new Map<string, { name: string; blocking: boolean }>();
    for (const closure of calendar.closures) {
      const from = parseISO(closure.startDate);
      const to = parseISO(closure.endDate);
      if (to < from) continue;
      const entry = { name: closure.name, blocking: closure.type !== 'optional' };
      for (const day of eachDayOfInterval({ start: from, end: to })) {
        const iso = format(day, 'yyyy-MM-dd');
        // A real closure overriding an optional one on the same day is the
        // answer that matters; the reverse is not.
        const existing = map.get(iso);
        if (!existing || (entry.blocking && !existing.blocking)) map.set(iso, entry);
      }
    }
    return map;
  }, [calendar.closures]);

  const days = useMemo<DayCell[]>(() => {
    return eachDayOfInterval({ start: startOfMonth(month), end: endOfMonth(month) }).map((date) => {
      const iso = format(date, 'yyyy-MM-dd');
      const weekday = date.getDay();
      const closure = closureOn.get(iso) ?? null;

      // Order matters and mirrors `leave_day_class`: a holiday that lands on a
      // Sunday is still not chargeable, and calling it a weekly off or a
      // holiday makes no difference to the count — but a closure ON a working
      // day is the one a person needs to see named.
      const dayClass: DayClass = closure?.blocking
        ? 'closed'
        : !calendar.workingWeekdays[weekday]
          ? 'weekly_off'
          : calendar.halfDayWeekdays[weekday]
            ? 'half_day'
            : 'working';

      return { iso, date, dayClass, closure: closure?.name ?? null, absences: byDay.get(iso) ?? [] };
    });
  }, [month, byDay, closureOn, calendar.workingWeekdays, calendar.halfDayWeekdays]);

  const summary = useMemo(() => {
    const chargeable = days.filter((day) => day.dayClass === 'working' || day.dayClass === 'half_day');
    return {
      chargeable: chargeable.length,
      closed: days.filter((day) => day.dayClass === 'closed').length,
      weeklyOff: days.filter((day) => day.dayClass === 'weekly_off').length,
      staffDays: days.reduce((sum, day) => sum + day.absences.length, 0),
    };
  }, [days]);

  const leading = startOfMonth(month).getDay();

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          index={0}
          label="Chargeable days"
          value={summary.chargeable}
          hint={`In ${format(month, 'MMMM yyyy')}`}
          icon={CalendarDays}
          tone="primary"
        />
        <StatCard
          index={1}
          label="Closures"
          value={summary.closed}
          hint="Never charged against a quota"
          icon={Palmtree}
          tone="info"
        />
        <StatCard
          index={2}
          label="Weekly offs"
          value={summary.weeklyOff}
          hint="From the school's working-day pattern"
          icon={CalendarOff}
          tone="neutral"
        />
        <StatCard
          index={3}
          label="Staff-days out"
          value={summary.staffDays}
          hint="Approved leave falling in this month"
          icon={PlaneTakeoff}
          tone={summary.staffDays > 0 ? 'warning' : 'success'}
        />
      </div>

      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>{format(month, 'MMMM yyyy')}</CardTitle>
              <CardDescription>
                Leave year {formatDate(calendar.startsOn)} – {formatDate(calendar.endsOn)}. Shaded
                days are never charged; a request spanning them costs less than its span.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger className="h-9 w-full sm:w-44">
                  <SelectValue placeholder="Department" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Every department</SelectItem>
                  {calendar.departments.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={typeId} onValueChange={setTypeId}>
                <SelectTrigger className="h-9 w-full sm:w-44">
                  <SelectValue placeholder="Leave type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Every type</SelectItem>
                  {calendar.types.map((type) => (
                    <SelectItem key={type.id} value={type.id}>
                      {type.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="flex items-center gap-1">
                <Button
                  size="icon"
                  variant="outline"
                  className="size-9"
                  aria-label="Previous month"
                  disabled={index === 0}
                  onClick={() => setIndex((value) => Math.max(0, value - 1))}
                >
                  <ChevronLeft className="size-4" aria-hidden />
                </Button>
                <Select value={String(index)} onValueChange={(value) => setIndex(Number(value))}>
                  <SelectTrigger className="h-9 w-36">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {months.map((entry, position) => (
                      <SelectItem key={entry.toISOString()} value={String(position)}>
                        {format(entry, 'MMMM yyyy')}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="icon"
                  variant="outline"
                  className="size-9"
                  aria-label="Next month"
                  disabled={index >= months.length - 1}
                  onClick={() => setIndex((value) => Math.min(months.length - 1, value + 1))}
                >
                  <ChevronRight className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          <div className="overflow-x-auto">
            <div className="min-w-[42rem]">
              <div className="grid grid-cols-7 gap-1 pb-1">
                {WEEKDAYS.map((name, weekday) => (
                  <div
                    key={name}
                    className={cn(
                      'px-1 text-center text-xs font-medium',
                      calendar.workingWeekdays[weekday]
                        ? 'text-muted-foreground'
                        : 'text-muted-foreground/60',
                    )}
                  >
                    {name}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: leading }, (_, position) => (
                  <div key={`pad-${position}`} className="min-h-24 rounded-md" />
                ))}

                {days.map((day) => (
                  <DayTile key={day.iso} day={day} onOpen={() => setOpenDay(day)} />
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t pt-3 text-xs text-muted-foreground">
            <LegendSwatch className="bg-card border" label="Chargeable" />
            <LegendSwatch className="bg-muted" label="Weekly off" />
            <LegendSwatch className="bg-info-subtle" label="School closed" />
            <LegendSwatch className="bg-warning-subtle" label="Half day" />
            <span className="ml-auto">
              Closures are set under Settings, Periods &amp; calendar, and are read here.
            </span>
          </div>
        </CardContent>
      </Card>

      {/* One day, in full                                                  */}
      <Dialog open={openDay !== null} onOpenChange={(next) => !next && setOpenDay(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{openDay ? formatDate(openDay.iso, 'EEEE, dd MMMM yyyy') : ''}</DialogTitle>
            <DialogDescription>
              {openDay?.dayClass === 'closed'
                ? `${openDay.closure} — closed, so no request is charged for it.`
                : openDay?.dayClass === 'weekly_off'
                  ? 'A weekly off. Never charged against a quota.'
                  : openDay?.dayClass === 'half_day'
                    ? 'A half working day.'
                    : 'A working day — charged in full against a quota.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-1">
            {openDay?.absences.length === 0 && (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                <Users className="mx-auto mb-2 size-5" aria-hidden />
                Everybody is in.
              </p>
            )}

            {openDay?.absences.map((absence) => (
              <div
                key={`${absence.id}-${openDay.iso}`}
                className="flex items-center gap-2.5 rounded-lg border px-3 py-2"
              >
                <PersonAvatar name={absence.name} className="size-8" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{absence.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {absence.department ?? 'No department'}
                    {absence.isHalfDay &&
                      ` · ${absence.halfDaySession === 'first_half' ? 'first half' : 'second half'}`}
                  </p>
                </div>
                <Badge variant="outline" className="gap-1.5 font-normal">
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: leaveTypeColor(absence.color) }}
                    aria-hidden
                  />
                  {absence.typeName}
                </Badge>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const TILE_TONES: Record<DayClass, string> = {
  working: 'bg-card border-border',
  half_day: 'bg-warning-subtle/50 border-warning/30',
  weekly_off: 'bg-muted border-transparent',
  closed: 'bg-info-subtle/60 border-info/30',
};

/** How many names a cell shows before the rest fold into a "+n". */
const NAMES_PER_TILE = 2;

function DayTile({ day, onOpen }: { day: DayCell; onOpen: () => void }) {
  const today = format(new Date(), 'yyyy-MM-dd') === day.iso;
  const overflow = day.absences.length - NAMES_PER_TILE;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'flex min-h-24 flex-col gap-1 rounded-md border p-1.5 text-left transition-colors hover:border-primary/50 hover:bg-accent/40',
        TILE_TONES[day.dayClass],
      )}
    >
      <span className="flex items-center justify-between gap-1">
        <span
          className={cn(
            'flex size-5 items-center justify-center rounded-full text-xs font-medium tabular-nums',
            today ? 'bg-primary text-primary-foreground' : 'text-foreground',
          )}
        >
          {format(day.date, 'd')}
        </span>
        {day.absences.length > 0 && (
          <span className="rounded-full bg-muted px-1.5 text-[0.625rem] leading-4 font-semibold tabular-nums text-muted-foreground">
            {day.absences.length}
          </span>
        )}
      </span>

      {day.closure && (
        <span className="line-clamp-2 text-[0.6875rem] leading-tight font-medium text-info-strong">
          {day.closure}
        </span>
      )}

      <span className="flex flex-col gap-0.5">
        {day.absences.slice(0, NAMES_PER_TILE).map((absence) => (
          <span
            key={`${day.iso}-${absence.id}`}
            className="flex items-center gap-1 truncate text-[0.6875rem] leading-tight"
          >
            <span
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: leaveTypeColor(absence.color) }}
              aria-hidden
            />
            <span className="truncate">{absence.name}</span>
          </span>
        ))}
        {overflow > 0 && (
          <span className="text-[0.6875rem] leading-tight text-muted-foreground">
            +{overflow} more
          </span>
        )}
      </span>
    </button>
  );
}

function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('size-3 rounded-sm', className)} aria-hidden />
      {label}
    </span>
  );
}
