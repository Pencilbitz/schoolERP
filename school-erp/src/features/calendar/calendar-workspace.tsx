'use client';

import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  isToday,
  parseISO,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  CalendarDays,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Filter,
  Info,
  Palmtree,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  Upload,
  Users,
} from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { deleteCalendarEvent } from '@/features/calendar/actions';
import { EVENT_TYPES, eventTypeLabel, recurrenceLabel } from '@/features/calendar/constants';
import { CalendarEventDialog } from '@/features/calendar/event-dialog';
import { CalendarImportDialog } from '@/features/calendar/import-dialog';
import {
  describeWho,
  isWholeSchool,
  leaveDayMap,
  nameBookOf,
  spansByDay,
  spansOf,
} from '@/features/calendar/leave-days';
import type { CalendarEvent, CalendarLookups, CalendarSeries } from '@/features/calendar/queries';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import { useRouter } from 'next/navigation';

const ALL = 'all';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * The school calendar.
 *
 * ── Why a grid AND a list ───────────────────────────────────────────────────
 * They answer different questions and neither answers both. "What is happening
 * in November" is a shape — you read it by looking, and a table of forty rows
 * sorted by date does not have that shape. "Which events did we set up, and
 * which of them repeat" is a list, and a grid cannot show it: a weekly assembly
 * is twenty-four cells and one decision, and the grid necessarily draws the
 * cells.
 *
 * So the grid paints OCCURRENCES and the list shows SERIES. The same filters
 * drive both, and the same dialogs edit from either.
 */
export function CalendarWorkspace({
  series,
  lookups,
  canEdit,
}: {
  series: CalendarSeries[];
  lookups: CalendarLookups;
  canEdit: boolean;
}) {
  const router = useRouter();

  const [cursor, setCursor] = useState(() => startOfMonth(new Date()));
  const [type, setType] = useState(ALL);
  const [classId, setClassId] = useState(ALL);
  const [departmentId, setDepartmentId] = useState(ALL);

  const [editing, setEditing] = useState<CalendarSeries | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogRange, setDialogRange] = useState<{ start: string; end: string } | undefined>();
  const [dialogKind, setDialogKind] = useState<'leave' | undefined>();
  const [importOpen, setImportOpen] = useState(false);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; label: string; body: string } | null>(null);

  /**
   * Every date, from EVERY series — not the filtered ones.
   *
   * The rule that leave and events cannot share a day for the same classes
   * does not stop applying because the screen is filtered to Sports, and a
   * grid that hid Diwali's shading under that filter would invite exactly the
   * booking the rule refuses.
   */
  const calendar = useMemo(() => spansOf(series), [series]);
  const leaveByDay = useMemo(() => leaveDayMap(calendar), [calendar]);
  /** Leave for some classes only, by day. The school is open for the rest. */
  const partLeaveByDay = useMemo(
    () => spansByDay(calendar.filter((span) => span.leave && !isWholeSchool(span))),
    [calendar],
  );
  const names = useMemo(() => nameBookOf(lookups), [lookups]);

  /**
   * Dragging across days with the mouse picks a date range, the way any
   * calendar does. Mouse only: on a touchscreen the same gesture is the page
   * scrolling, and the dialog's own range picker is one tap away.
   *
   * The range lives in a ref as well as in state because the pointer-up that
   * ends it is read outside any one render.
   */
  const [drag, setDrag] = useState<{ from: string; to: string } | null>(null);
  const dragRef = useRef<{ from: string; to: string } | null>(null);

  function setDragRange(next: { from: string; to: string } | null) {
    dragRef.current = next;
    setDrag(next);
  }

  function finishDrag() {
    const current = dragRef.current;
    if (!current) return;
    setDragRange(null);
    // A press and release on one day is a click, and the cell's own click
    // handler already answers it.
    if (current.from === current.to) return;
    const [start, end] =
      current.from < current.to ? [current.from, current.to] : [current.to, current.from];
    openNew({ start, end });
  }

  // Released outside the grid: drop the range rather than leave it following
  // the pointer around.
  useEffect(() => {
    const cancel = () => {
      if (dragRef.current) setDragRange(null);
    };
    window.addEventListener('pointerup', cancel);
    return () => window.removeEventListener('pointerup', cancel);
  }, []);

  const visible = useMemo(
    () =>
      series.filter((row) => {
        if (type !== ALL && row.holidayType !== type) return false;
        // A school-wide event concerns every class, so it stays visible under a
        // class filter. Filtering it out would make "Grade 5" mean "events
        // Grade 5 does not share with anybody", which is not what is being asked.
        if (classId !== ALL && !row.isSchoolWide && !row.classIds.includes(classId)) return false;
        if (departmentId !== ALL && !row.isSchoolWide && !row.departmentIds.includes(departmentId)) {
          return false;
        }
        return true;
      }),
    [series, type, classId, departmentId],
  );

  /** Every visible occurrence, exploded onto the days it covers. */
  const byDay = useMemo(() => {
    const map = new Map<string, { event: CalendarEvent; series: CalendarSeries }[]>();

    for (const row of visible) {
      for (const occurrence of row.occurrences) {
        const days = eachDayOfInterval({
          start: parseISO(occurrence.start_date),
          end: parseISO(occurrence.end_date),
        });
        for (const day of days) {
          const key = format(day, 'yyyy-MM-dd');
          const bucket = map.get(key);
          if (bucket) bucket.push({ event: occurrence, series: row });
          else map.set(key, [{ event: occurrence, series: row }]);
        }
      }
    }

    return map;
  }, [visible]);

  const grid = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(startOfMonth(cursor)),
        end: endOfWeek(endOfMonth(cursor)),
      }),
    [cursor],
  );

  const monthStats = useMemo(() => {
    const inMonth = grid.filter((day) => isSameMonth(day, cursor)).map((day) => format(day, 'yyyy-MM-dd'));
    return {
      leaveDays: inMonth.filter((iso) => leaveByDay.has(iso)).length,
      partLeaveDays: inMonth.filter((iso) => !leaveByDay.has(iso) && partLeaveByDay.has(iso)).length,
      busyDays: inMonth.filter((iso) => byDay.has(iso) && !leaveByDay.has(iso)).length,
    };
  }, [grid, cursor, byDay, leaveByDay, partLeaveByDay]);

  /** Only the types actually on screen — a legend of eleven is not a legend. */
  const legend = useMemo(() => {
    const seen = new Map<string, { label: string; color: string }>();
    for (const row of visible) {
      if (!seen.has(row.holidayType)) {
        seen.set(row.holidayType, { label: eventTypeLabel(row.holidayType), color: row.color });
      }
    }
    return [...seen.entries()].map(([value, meta]) => ({ value, ...meta }));
  }, [visible]);

  function openNew(range?: { start: string; end: string }, kind?: 'leave') {
    setEditing(null);
    setDialogRange(range);
    setDialogKind(kind);
    setDialogOpen(true);
  }

  function openEdit(row: CalendarSeries) {
    setEditing(row);
    setDialogRange(undefined);
    setDialogKind(undefined);
    setDialogOpen(true);
    setOpenDay(null);
  }

  async function confirmDelete() {
    if (!deleting) return;
    if (toastResult(await deleteCalendarEvent(deleting.id), `${deleting.label} removed.`)) {
      setDeleting(null);
      setOpenDay(null);
      router.refresh();
    }
  }

  const dayEvents = openDay ? byDay.get(openDay) ?? [] : [];
  const openDayLeave = openDay ? leaveByDay.get(openDay) : undefined;
  const openDayPartLeave = openDay && !openDayLeave ? partLeaveByDay.get(openDay) ?? [] : [];
  const dragLow = drag ? (drag.from < drag.to ? drag.from : drag.to) : null;
  const dragHigh = drag ? (drag.from < drag.to ? drag.to : drag.from) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect
            label="Type"
            value={type}
            onChange={setType}
            allLabel="All types"
            options={EVENT_TYPES.map((meta) => ({ value: meta.value, label: meta.label }))}
          />
          <FilterSelect
            label="Class"
            value={classId}
            onChange={setClassId}
            allLabel="All classes"
            options={lookups.classes.map((row) => ({ value: row.id, label: row.name }))}
          />
          <FilterSelect
            label="Department"
            value={departmentId}
            onChange={setDepartmentId}
            allLabel="All departments"
            options={lookups.departments.map((row) => ({ value: row.id, label: row.name }))}
          />
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="size-4" aria-hidden />
              Import
            </Button>
            <Button
              type="button"
              variant="outline"
              className="border-destructive/40 text-destructive hover:bg-destructive-subtle hover:text-destructive"
              onClick={() => openNew(undefined, 'leave')}
            >
              <Palmtree className="size-4" aria-hidden />
              Add leave
            </Button>
            <Button type="button" onClick={() => openNew()}>
              <Plus className="size-4" aria-hidden />
              Add event
            </Button>
          </div>
        )}
      </div>

      <Tabs defaultValue="month" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="month">Month</TabsTrigger>
            <TabsTrigger value="list">All events ({series.length})</TabsTrigger>
          </TabsList>

          {(legend.length > 0 || leaveByDay.size > 0 || partLeaveByDay.size > 0) && (
            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {leaveByDay.size > 0 && (
                <li className="flex items-center gap-1.5 font-medium text-destructive">
                  <span
                    className="size-2.5 rounded-sm border border-destructive/40 bg-destructive-subtle"
                    aria-hidden
                  />
                  Leave day
                </li>
              )}
              {partLeaveByDay.size > 0 && (
                <li className="flex items-center gap-1.5 font-medium text-warning-strong">
                  <span
                    className="size-2.5 rounded-sm border border-warning/50 bg-warning-subtle"
                    aria-hidden
                  />
                  Some classes on leave
                </li>
              )}
              {legend.map((entry) => (
                <li key={entry.value} className="flex items-center gap-1.5">
                  <span
                    className="size-2.5 rounded-full"
                    style={{ backgroundColor: entry.color }}
                    aria-hidden
                  />
                  {entry.label}
                </li>
              ))}
            </ul>
          )}
        </div>

        <TabsContent value="month" className="space-y-3">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/30 px-3 py-2.5 sm:px-4">
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-8"
                  aria-label="Previous month"
                  onClick={() => setCursor((current) => addMonths(current, -1))}
                >
                  <ChevronLeft className="size-4" aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-8"
                  aria-label="Next month"
                  onClick={() => setCursor((current) => addMonths(current, 1))}
                >
                  <ChevronRight className="size-4" aria-hidden />
                </Button>
                <p className="ml-2 text-lg font-semibold tracking-tight">
                  {format(cursor, 'MMMM yyyy')}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-1"
                  onClick={() => setCursor(startOfMonth(new Date()))}
                >
                  Today
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive-subtle px-2.5 py-1 font-medium text-destructive">
                  <Palmtree className="size-3.5" aria-hidden />
                  {monthStats.leaveDays} leave {monthStats.leaveDays === 1 ? 'day' : 'days'}
                </span>
                {monthStats.partLeaveDays > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-warning-subtle px-2.5 py-1 font-medium text-warning-strong">
                    <Users className="size-3.5" aria-hidden />
                    {monthStats.partLeaveDays} {monthStats.partLeaveDays === 1 ? 'day' : 'days'} with
                    some classes on leave
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-subtle px-2.5 py-1 font-medium text-primary-subtle-foreground">
                  <CalendarDays className="size-3.5" aria-hidden />
                  {monthStats.busyDays} {monthStats.busyDays === 1 ? 'day' : 'days'} with events
                </span>
              </div>
            </div>

            <CardContent className="p-2 sm:p-3">
              <div
                className="grid select-none grid-cols-7 gap-1"
                onPointerUp={finishDrag}
              >
                {WEEKDAYS.map((day) => (
                  <div
                    key={day}
                    className="px-1 pb-1 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    {day}
                  </div>
                ))}

                {grid.map((day) => {
                  const iso = format(day, 'yyyy-MM-dd');
                  const entries = byDay.get(iso) ?? [];
                  const outside = !isSameMonth(day, cursor);
                  const leaveName = leaveByDay.get(iso);
                  const partLeave = leaveName ? undefined : partLeaveByDay.get(iso);
                  const inDrag = dragLow !== null && dragHigh !== null && iso >= dragLow && iso <= dragHigh;

                  return (
                    <button
                      key={iso}
                      type="button"
                      onPointerDown={(event) => {
                        if (!canEdit || event.pointerType !== 'mouse' || event.button !== 0) return;
                        setDragRange({ from: iso, to: iso });
                      }}
                      onPointerEnter={() => {
                        if (dragRef.current) setDragRange({ ...dragRef.current, to: iso });
                      }}
                      onClick={() =>
                        entries.length > 0 || leaveName || partLeave
                          ? setOpenDay(iso)
                          : canEdit && openNew({ start: iso, end: iso })
                      }
                      className={cn(
                        'group relative flex min-h-24 flex-col gap-1 rounded-lg border p-1.5 text-left transition',
                        'hover:border-primary/40 hover:shadow-sm',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        leaveName
                          ? 'border-destructive/25 bg-destructive-subtle/50 hover:border-destructive/50'
                          : partLeave
                            ? 'border-warning/40 bg-warning-subtle/40 hover:border-warning/70'
                            : 'bg-card',
                        outside && 'opacity-40',
                        inDrag && 'border-primary bg-primary-subtle ring-1 ring-primary/40',
                      )}
                      aria-label={`${formatDate(iso)}${leaveName ? ` — leave (${leaveName})` : partLeave ? ' — some classes on leave' : ''} — ${entries.length} ${entries.length === 1 ? 'event' : 'events'}`}
                    >
                      <span className="flex items-center justify-between gap-1">
                        <span
                          className={cn(
                            'flex size-6 shrink-0 items-center justify-center rounded-full text-xs tabular-nums',
                            isToday(day) && 'bg-primary font-semibold text-primary-foreground',
                            !isToday(day) && leaveName && 'font-semibold text-destructive',
                          )}
                        >
                          {format(day, 'd')}
                        </span>
                        {leaveName ? (
                          <span className="rounded-full bg-destructive px-1.5 py-px text-[0.625rem] font-semibold uppercase tracking-wide text-destructive-foreground">
                            Leave
                          </span>
                        ) : partLeave ? (
                          <span
                            title={`Leave for some classes: ${partLeave.map((span) => span.name).join(', ')}`}
                            className="rounded-full border border-warning/60 bg-warning-subtle px-1.5 py-px text-[0.625rem] font-semibold uppercase tracking-wide text-warning-strong"
                          >
                            Part leave
                          </span>
                        ) : (
                          canEdit &&
                          !outside &&
                          entries.length === 0 && (
                            <Plus
                              className="size-3.5 text-muted-foreground opacity-0 transition group-hover:opacity-100"
                              aria-hidden
                            />
                          )
                        )}
                      </span>

                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        {entries.slice(0, 3).map((entry) => (
                          <span
                            key={`${entry.event.id}-${iso}`}
                            className={cn(
                              'flex min-w-0 items-center gap-1 rounded px-1 py-0.5 text-[11px] leading-tight',
                              entry.event.closes_school && 'font-medium',
                            )}
                            style={{ backgroundColor: `${entry.series.color}24` }}
                          >
                            <span
                              className="size-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: entry.series.color }}
                              aria-hidden
                            />
                            {/* min-w-0 on the flex parent above; a grid item defaults
                                to min-width:auto and this would overflow the cell. */}
                            <span className="min-w-0 truncate">{entry.series.name}</span>
                          </span>
                        ))}
                        {entries.length > 3 && (
                          <span className="px-1 text-[11px] text-muted-foreground">
                            +{entries.length - 3} more
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {canEdit && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Info className="size-3.5 shrink-0" aria-hidden />
              Click a day to add to it, or drag across days to add leave or an event for a date
              range. Leave and events cannot share a day for the same classes: a class on leave is
              not offered for an event that day.
            </p>
          )}
        </TabsContent>

        <TabsContent value="list">
          <EventList
            series={visible}
            lookups={lookups}
            canEdit={canEdit}
            onEdit={openEdit}
            onDelete={(row) =>
              setDeleting({
                id: row.id,
                label: row.name,
                body:
                  row.occurrences.length > 1
                    ? `"${row.name}" repeats ${recurrenceLabel(row.recurrence).toLowerCase()} and has ${row.occurrences.length} dates on the calendar. All of them will be removed.`
                    : `"${row.name}" on ${formatDate(row.startsOn)} will be removed from the calendar.`,
              })
            }
          />
        </TabsContent>
      </Tabs>

      <Dialog open={openDay !== null} onOpenChange={(next) => !next && setOpenDay(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader icon={openDayLeave ? Palmtree : CalendarDays}>
            <DialogTitle>{openDay ? formatDate(openDay, 'EEEE, dd MMMM yyyy') : ''}</DialogTitle>
            <DialogDescription>
              {openDayLeave
                ? `Leave — ${openDayLeave}. The school is closed on this day.`
                : `Working day · ${dayEvents.length} ${dayEvents.length === 1 ? 'event' : 'events'}.`}
            </DialogDescription>
          </DialogHeader>

          {openDayLeave && (
            <div className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive-subtle/50 p-3 text-sm">
              <Palmtree className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <p className="min-w-0">
                This is a leave day. Only more leave can be added on it — a working-day event
                such as an exam, sports day or meeting is not allowed.
              </p>
            </div>
          )}

          {openDayPartLeave.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-subtle/60 p-3 text-sm">
              <Users className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
              <div className="min-w-0 space-y-1">
                {openDayPartLeave.map((span) => (
                  <p key={`${span.seriesId}-${span.start_date}`}>
                    <span className="font-semibold">{describeWho(span, names).text}</span>{' '}
                    {span.classIds.length + span.departmentIds.length === 1 ? 'is' : 'are'} on leave
                    ({span.name}).
                  </p>
                ))}
                <p className="text-muted-foreground">
                  The school is open for everyone else. An event added on this day cannot include
                  the classes on leave.
                </p>
              </div>
            </div>
          )}

          <ul className="space-y-2">
            {dayEvents.map((entry) => (
              <li key={entry.event.id} className="rounded-lg border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="flex items-center gap-2 font-medium">
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: entry.series.color }}
                        aria-hidden
                      />
                      <span className="min-w-0 truncate">{entry.series.name}</span>
                    </p>
                    <EventMeta series={entry.series} occurrence={entry.event} lookups={lookups} />
                  </div>

                  {canEdit && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${entry.series.name}`}
                        onClick={() => openEdit(entry.series)}
                      >
                        <Pencil className="size-4" aria-hidden />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${entry.series.name}`}
                        onClick={() =>
                          setDeleting(
                            entry.event.recurrence_parent_id
                              ? {
                                  id: entry.event.id,
                                  label: `${entry.series.name} on ${formatDate(entry.event.start_date)}`,
                                  body: `Only this date is removed. "${entry.series.name}" keeps its other ${entry.series.occurrences.length - 1} dates.`,
                                }
                              : {
                                  id: entry.series.id,
                                  label: entry.series.name,
                                  body:
                                    entry.series.occurrences.length > 1
                                      ? `This is the first date of a repeating event. All ${entry.series.occurrences.length} dates will be removed.`
                                      : `"${entry.series.name}" will be removed from the calendar.`,
                                },
                          )
                        }
                      >
                        <Trash2 className="size-4 text-destructive" aria-hidden />
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {canEdit && openDay && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpenDay(null);
                openNew({ start: openDay, end: openDay });
              }}
            >
              {openDayLeave ? (
                <Palmtree className="size-4" aria-hidden />
              ) : (
                <Plus className="size-4" aria-hidden />
              )}
              {openDayLeave ? 'Add leave on this day' : 'Add another on this day'}
            </Button>
          )}
        </DialogContent>
      </Dialog>

      <CalendarEventDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        series={editing}
        lookups={lookups}
        defaultRange={dialogRange}
        defaultKind={dialogKind}
        calendar={calendar}
      />

      <CalendarImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        lookups={lookups}
        calendar={calendar}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
        title="Remove from the calendar?"
        description={deleting?.body ?? ''}
        confirmLabel="Remove"
        destructive
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  allLabel,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  allLabel: string;
  options: { value: string; label: string }[];
}) {
  // The trigger's text is passed as children rather than left to `SelectValue`:
  // Radix does not register the chosen item until the menu first mounts, so
  // every select in the app paints an empty trigger on first render without it.
  const selected = value === ALL ? allLabel : options.find((o) => o.value === value)?.label;

  return (
    <Select value={value} onValueChange={onChange} disabled={options.length === 0}>
      <SelectTrigger className="h-9 w-auto min-w-40 gap-2" aria-label={label}>
        <Filter className="size-3.5 text-muted-foreground" aria-hidden />
        <SelectValue placeholder={allLabel}>{selected}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The one-line summary under an event's name: dates, closure, audience, repeat. */
function EventMeta({
  series,
  occurrence,
  lookups,
}: {
  series: CalendarSeries;
  occurrence?: CalendarEvent;
  lookups: CalendarLookups;
}) {
  const classNames = series.classIds
    .map((id) => lookups.classes.find((row) => row.id === id)?.name)
    .filter(Boolean) as string[];
  const departmentNames = series.departmentIds
    .map((id) => lookups.departments.find((row) => row.id === id)?.name)
    .filter(Boolean) as string[];

  const range = occurrence
    ? occurrence.start_date === occurrence.end_date
      ? formatDate(occurrence.start_date)
      : `${formatDate(occurrence.start_date)} – ${formatDate(occurrence.end_date)}`
    : series.startsOn === series.endsOn
      ? formatDate(series.startsOn)
      : `${formatDate(series.startsOn)} – ${formatDate(series.endsOn)}`;

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <Badge variant="outline" className="gap-1 font-normal">
        <span
          className="size-1.5 rounded-full"
          style={{ backgroundColor: series.color }}
          aria-hidden
        />
        {eventTypeLabel(series.holidayType)}
      </Badge>

      <span className="tabular-nums">{range}</span>

      {series.closesSchool && (
        <span className="flex items-center gap-1 font-medium text-destructive">
          <CalendarOff className="size-3" aria-hidden />
          {series.isSchoolWide ? 'Leave · school closed' : 'Leave · these classes only'}
        </span>
      )}

      {series.recurrence !== 'none' && (
        <span className="flex items-center gap-1">
          <Repeat className="size-3" aria-hidden />
          {recurrenceLabel(series.recurrence)} · {series.occurrences.length} dates
        </span>
      )}

      <span className="flex min-w-0 items-center gap-1">
        <Users className="size-3 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          {series.isSchoolWide
            ? 'Whole school'
            : [...classNames, ...departmentNames].join(', ') || 'Restricted'}
        </span>
      </span>

      {series.description && <span className="min-w-0 basis-full truncate">{series.description}</span>}
    </div>
  );
}

function EventList({
  series,
  lookups,
  canEdit,
  onEdit,
  onDelete,
}: {
  series: CalendarSeries[];
  lookups: CalendarLookups;
  canEdit: boolean;
  onEdit: (row: CalendarSeries) => void;
  onDelete: (row: CalendarSeries) => void;
}) {
  if (series.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title="Nothing on the calendar"
        description="Add holidays, exams, sports days and meetings here, or import a whole year from a spreadsheet."
      />
    );
  }

  return (
    <Card>
      <CardContent className="p-0">
        <ul className="divide-y">
          {series.map((row) => (
            <li key={row.id} className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0 space-y-1">
                <p className="flex items-center gap-2 font-medium">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: row.color }}
                    aria-hidden
                  />
                  <span className="min-w-0 truncate">{row.name}</span>
                </p>
                <EventMeta series={row} lookups={lookups} />
              </div>

              {canEdit && (
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${row.name}`}
                    onClick={() => onEdit(row)}
                  >
                    <Pencil className="size-4" aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${row.name}`}
                    onClick={() => onDelete(row)}
                  >
                    <Trash2 className="size-4 text-destructive" aria-hidden />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
