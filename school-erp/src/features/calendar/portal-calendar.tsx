'use client';

import {
  addMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { useMemo, useState } from 'react';

import {
  CalendarDays,
  CalendarOff,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  List,
  Repeat,
} from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { eventTypeLabel, recurrenceLabel } from '@/features/calendar/constants';
import { PortalCalendarList } from '@/features/calendar/portal-calendar-list';
import type { CalendarSeries } from '@/features/calendar/queries';
import { PanelEmpty, PortalPanel } from '@/features/parents/portal-panel';
import { ISO_DATE, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The school calendar, as a family or a student reads it.
 *
 * ── Why a month grid and not only a list ───────────────────────────────────
 * The list this wraps answers "what is next" well and "what does October look
 * like" not at all. A parent planning a trip, or checking whether the fees
 * window falls inside the Diwali break, is asking about a SHAPE — which days of
 * the month are coloured, and whether two of them sit next to each other — and
 * forty rows sorted by date do not have a shape. The admin calendar has had a
 * grid since 0322 for exactly this reason; the portal got the rows only.
 *
 * So the month is the default view and the list is the second tab. Neither is a
 * replacement for the other:
 *
 *  * **Month** — the grid on the left, and the month's events written out on the
 *    right, because a coloured dot is a question and not an answer. Tapping a
 *    day narrows the right-hand column to that day; the panel says so and
 *    offers the way back.
 *  * **All dates** — `PortalCalendarList` unchanged: the next date of everything
 *    still to come, then the most recent date of everything past. That is the
 *    view that crosses month boundaries, which a grid cannot.
 *
 * ── Why the right column exists at all on a phone ─────────────────────────
 * It is not a sidebar; it is the second half of one answer, and it STACKS under
 * the grid below `lg` rather than being hidden. The grid alone on a 390px screen
 * is eleven dots with no names — which is the mistake the attendance grid made
 * with tooltips, where a coloured square was the entire reply on the device
 * nearly every family uses.
 */
export function PortalCalendar({
  series,
  today,
}: {
  series: CalendarSeries[];
  /** The SCHOOL's day — see `lib/school-time`. Never `new Date()` here. */
  today: string;
}) {
  /*
   * The month the reader lands on.
   *
   * Not simply today's: the year switcher can put a family on 2024-25, where
   * every event is eleven months behind and a grid of today's month would be
   * empty with no hint that anything exists. So today when today is inside the
   * year's span, and the nearest edge of that span otherwise.
   */
  const [cursor, setCursor] = useState(() => initialMonth(series, today));
  const [selected, setSelected] = useState<string | null>(null);

  /** Every occurrence exploded onto the days it covers. A range is many days. */
  const byDay = useMemo(() => {
    const map = new Map<string, Entry[]>();

    for (const row of series) {
      for (const occurrence of row.occurrences) {
        for (const day of daysOf(occurrence.start_date, occurrence.end_date)) {
          const bucket = map.get(day);
          if (bucket) bucket.push({ row, occurrence });
          else map.set(day, [{ row, occurrence }]);
        }
      }
    }

    return map;
  }, [series]);

  const grid = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(startOfMonth(cursor)),
        end: endOfWeek(endOfMonth(cursor)),
      }),
    [cursor],
  );

  /**
   * The month's events, once each.
   *
   * An occurrence that starts in September and ends in October belongs to both
   * months and is listed in both, under its own full date range — a family
   * reading October wants the vacation that began in September on the page.
   */
  const monthEntries = useMemo(() => {
    const from = format(startOfMonth(cursor), ISO_DATE);
    const to = format(endOfMonth(cursor), ISO_DATE);

    const entries: Entry[] = [];
    for (const row of series) {
      for (const occurrence of row.occurrences) {
        if (occurrence.start_date <= to && occurrence.end_date >= from) {
          entries.push({ row, occurrence });
        }
      }
    }

    return entries.sort(
      (a, b) =>
        a.occurrence.start_date.localeCompare(b.occurrence.start_date) ||
        a.row.name.localeCompare(b.row.name),
    );
  }, [series, cursor]);

  /** Days of THIS month carrying something, and how many of them shut the school. */
  const monthStats = useMemo(() => {
    const days = grid.filter((day) => isSameMonth(day, cursor) && byDay.has(format(day, ISO_DATE)));
    const closed = days.filter((day) =>
      (byDay.get(format(day, ISO_DATE)) ?? []).some((entry) => entry.occurrence.closes_school),
    );
    return { days: days.length, closed: closed.length };
  }, [grid, cursor, byDay]);

  /** Only the types on screen this month — a legend of eleven is not a legend. */
  const legend = useMemo(() => {
    const seen = new Map<string, { label: string; color: string }>();
    for (const { row } of monthEntries) {
      if (!seen.has(row.holidayType)) {
        seen.set(row.holidayType, { label: eventTypeLabel(row.holidayType), color: row.color });
      }
    }
    return [...seen.entries()].map(([value, meta]) => ({ value, ...meta }));
  }, [monthEntries]);

  /** The next thing still to come, anywhere in the year — the footer's jump. */
  const next = useMemo(() => {
    let best: Entry | null = null;
    for (const row of series) {
      for (const occurrence of row.occurrences) {
        if (occurrence.end_date < today) continue;
        if (!best || occurrence.start_date < best.occurrence.start_date) best = { row, occurrence };
      }
    }
    return best;
  }, [series, today]);

  if (series.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title="Nothing on the calendar yet"
        description="The school hasn't published any dates for this year."
      />
    );
  }

  /* Moving the month drops the selection: a day highlighted in September has no
     cell to belong to once October is drawn, and leaving it set would narrow the
     right-hand column to a date the reader can no longer see or clear. */
  function moveMonth(step: number) {
    setCursor((current) => addMonths(current, step));
    setSelected(null);
  }

  function jumpTo(date: string) {
    setCursor(startOfMonth(parseISO(date)));
    setSelected(date);
  }

  const dayEntries = selected ? byDay.get(selected) ?? [] : [];
  const shown = selected ? dayEntries : monthEntries;

  return (
    <Tabs defaultValue="month" className="space-y-4">
      <TabsList>
        <TabsTrigger value="month">
          <CalendarRange className="size-4" aria-hidden />
          Month
        </TabsTrigger>
        <TabsTrigger value="all">
          <List className="size-4" aria-hidden />
          All dates
        </TabsTrigger>
      </TabsList>

      <TabsContent value="month">
        {/*
          Two columns from `lg` up, one below it — and the grid is FIRST in the
          source, so the stacked phone order is grid then names rather than a
          list of names above the month it describes.

          `minmax(0,1fr)` rather than `1fr`: a grid item's min-width is `auto`,
          so the truncated event names inside the cells would refuse to shrink
          and push the whole page sideways on a narrow desktop.
        */}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_23rem]">
          <PortalPanel
            tone="sky"
            icon={CalendarDays}
            title={format(cursor, 'MMMM yyyy')}
            hint={
              monthStats.days === 0
                ? 'Nothing on the calendar this month.'
                : `${monthStats.days} ${monthStats.days === 1 ? 'day' : 'days'} with something on${
                    monthStats.closed > 0
                      ? ` · ${monthStats.closed} ${monthStats.closed === 1 ? 'closure' : 'closures'}`
                      : ''
                  }`
            }
            actions={
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Previous month"
                  onClick={() => moveMonth(-1)}
                >
                  <ChevronLeft className="size-4" aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => jumpTo(today)}
                  disabled={isSameMonth(cursor, parseISO(today)) && selected === today}
                >
                  Today
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Next month"
                  onClick={() => moveMonth(1)}
                >
                  <ChevronRight className="size-4" aria-hidden />
                </Button>
              </>
            }
            footer={
              next ? (
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: next.row.color }}
                    aria-hidden
                  />
                  <span className="font-medium text-foreground">Next up:</span>
                  {next.row.name}
                  <span>— {whenLabel(next.occurrence.start_date, today) ?? formatDate(next.occurrence.start_date)}</span>
                  <button
                    type="button"
                    onClick={() => jumpTo(next.occurrence.start_date)}
                    className="font-medium text-primary underline underline-offset-2"
                  >
                    Show it
                  </button>
                </span>
              ) : (
                'Everything on this year’s calendar has already happened.'
              )
            }
          >
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {/* Three letters, not initials: "S M T W T F S" has two of each S
                  and T, and telling which is Sunday means counting from the
                  left edge every time. */}
              {WEEKDAYS.map((day) => (
                <div
                  key={day}
                  className="pb-1 text-center text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
                >
                  <span className="sm:hidden">{day.slice(0, 1)}</span>
                  <span className="hidden sm:inline">{day}</span>
                </div>
              ))}

              {grid.map((day) => {
                const iso = format(day, ISO_DATE);
                const entries = byDay.get(iso) ?? [];
                const outside = !isSameMonth(day, cursor);
                const closed = entries.some((entry) => entry.occurrence.closes_school);
                const isToday = iso === today;
                const isSelected = iso === selected;

                const face = cn(
                  'flex min-h-14 w-full flex-col items-center gap-1 rounded-lg border p-1 text-center sm:min-h-20 sm:items-stretch sm:p-1.5 sm:text-left',
                  outside ? 'border-transparent text-muted-foreground/35' : 'border-border/70',
                  closed && !outside && 'border-destructive/30 bg-destructive/5',
                  isToday && 'ring-2 ring-inset ring-primary',
                  isSelected && 'border-primary bg-primary/5 ring-2 ring-primary',
                );

                /* The padding cells are drawn and not clickable. They exist to
                   keep the weeks square; selecting one would move the reader to
                   a day that is not in the month they are looking at. */
                if (outside) {
                  return (
                    <div key={iso} className={face} aria-hidden>
                      <span className="text-xs tabular-nums">{format(day, 'd')}</span>
                    </div>
                  );
                }

                const label = `${formatDate(iso, 'EEEE, d MMMM')} — ${
                  entries.length === 0
                    ? 'nothing on'
                    : entries.map((entry) => entry.row.name).join(', ')
                }`;

                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => setSelected(isSelected ? null : iso)}
                    aria-pressed={isSelected}
                    aria-label={label}
                    title={label}
                    className={cn(
                      face,
                      'cursor-pointer transition hover:border-primary/50 hover:bg-muted/50',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-6 shrink-0 items-center justify-center rounded-full text-xs tabular-nums',
                        isToday && 'bg-primary font-semibold text-primary-foreground',
                        !isToday && entries.length > 0 && 'font-semibold',
                      )}
                    >
                      {format(day, 'd')}
                    </span>

                    {/* Dots on every screen, and the first name as well where
                        there is room for it. The dots are what make a busy week
                        findable at a glance; the name is what stops a desktop
                        reader having to tap a cell to learn anything. */}
                    {entries.length > 0 && (
                      <span className="flex w-full min-w-0 flex-1 flex-col items-center gap-1 sm:items-start">
                        <span className="flex items-center justify-center gap-0.5">
                          {entries.slice(0, 4).map((entry) => (
                            <span
                              key={`${entry.occurrence.id}-dot`}
                              className="size-1.5 rounded-full"
                              style={{ backgroundColor: entry.row.color }}
                              aria-hidden
                            />
                          ))}
                          {entries.length > 4 && (
                            <span className="text-[10px] leading-none text-muted-foreground">
                              +{entries.length - 4}
                            </span>
                          )}
                        </span>

                        <span className="hidden w-full min-w-0 flex-col gap-0.5 lg:flex">
                          <span
                            className="min-w-0 truncate rounded px-1 py-0.5 text-[11px] leading-tight"
                            style={{ backgroundColor: `${entries[0].row.color}1f` }}
                          >
                            {entries[0].row.name}
                          </span>
                          {entries.length > 1 && (
                            <span className="px-1 text-[10px] leading-tight text-muted-foreground">
                              +{entries.length - 1} more
                            </span>
                          )}
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {legend.length > 0 && (
              <ul className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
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
          </PortalPanel>

          {/*
            Sticky and content-height from `lg` up.

            Without `self-start` the panel is stretched to the grid row — the
            month's height — and a five-entry list then leaves a hand's width of
            empty card under it, while a twenty-entry one is cut mid-row by its
            own scroller at a boundary that looks like a rendering fault rather
            than "scroll me". Hugging its content fixes both, and sticking it
            keeps the names beside the grid while a long month scrolls past.
          */}
          <PortalPanel
            className="lg:sticky lg:top-24 lg:self-start"
            tone="violet"
            icon={CalendarRange}
            title={selected ? formatDate(selected, 'EEEE, d MMMM') : `What’s on in ${format(cursor, 'MMMM')}`}
            hint={
              selected
                ? dayEntries.length === 0
                  ? 'Nothing on this day.'
                  : `${dayEntries.length} ${dayEntries.length === 1 ? 'entry' : 'entries'} on this date.`
                : monthEntries.length === 0
                  ? 'Use the arrows to look at another month.'
                  : `${monthEntries.length} ${monthEntries.length === 1 ? 'entry' : 'entries'} this month, earliest first.`
            }
            actions={
              selected && (
                /* Outline, not ghost: this is the way BACK from a narrowed
                   column, and a ghost button in a tinted head band reads as a
                   caption rather than as something to press. */
                <Button type="button" variant="outline" size="sm" onClick={() => setSelected(null)}>
                  Whole month
                </Button>
              )
            }
          >
            {shown.length === 0 ? (
              <PanelEmpty>
                {selected
                  ? 'No holiday, exam or event falls on this date.'
                  : 'The school has published nothing for this month.'}
              </PanelEmpty>
            ) : (
              /* Bounded on a desktop so a month of daily assemblies cannot make
                 the right-hand column three times the height of the grid beside
                 it. Unbounded on a phone, where the page scrolls anyway and a
                 second scroller inside one is a trap. */
              <ul className="space-y-2 lg:max-h-[32rem] lg:overflow-y-auto lg:pr-1">
                {shown.map(({ row, occurrence }) => (
                  <li
                    key={occurrence.id}
                    className="overflow-hidden rounded-lg border border-border bg-muted/20"
                  >
                    <div className="flex gap-2.5">
                      {/* The series colour as a rail rather than a dot: it has to
                          be findable against the grid's dots from across the
                          page, and a 2.5px band is. */}
                      <span
                        className="w-[3px] shrink-0"
                        style={{ backgroundColor: row.color }}
                        aria-hidden
                      />
                      <div className="min-w-0 flex-1 px-1 py-2.5 pr-3">
                        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                          <p className="min-w-0 flex-1 basis-40 text-sm font-medium text-balance">
                            {row.name}
                          </p>
                          <Badge variant="outline" className="shrink-0 font-normal">
                            {eventTypeLabel(row.holidayType)}
                          </Badge>
                        </div>

                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {occurrence.start_date === occurrence.end_date
                            ? formatDate(occurrence.start_date)
                            : `${formatDate(occurrence.start_date)} – ${formatDate(occurrence.end_date)}`}
                          {(() => {
                            const when = whenLabel(occurrence.start_date, today, occurrence.end_date);
                            return when ? ` · ${when}` : '';
                          })()}
                        </p>

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          {occurrence.closes_school && (
                            <span className="flex items-center gap-1 font-medium text-destructive">
                              <CalendarOff className="size-3" aria-hidden />
                              School closed
                            </span>
                          )}
                          {row.recurrence !== 'none' && (
                            <span className="flex items-center gap-1">
                              <Repeat className="size-3" aria-hidden />
                              {recurrenceLabel(row.recurrence).toLowerCase()}
                            </span>
                          )}
                          {!row.isSchoolWide && <span>For your class</span>}
                        </div>

                        {row.description && (
                          <p className="mt-1 text-xs text-muted-foreground">{row.description}</p>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </PortalPanel>
        </div>
      </TabsContent>

      {/* Capped rather than full-bleed: these rows put the name on the left and
          the type badge hard right, and across a 1440px desktop that is a hand's
          width of empty card between the two halves of one row. The month view
          above has a second column to fill the width with; this does not. */}
      <TabsContent value="all" className="max-w-5xl">
        <PortalCalendarList series={series} today={today} />
      </TabsContent>
    </Tabs>
  );
}

type Entry = {
  row: CalendarSeries;
  occurrence: CalendarSeries['occurrences'][number];
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Every ISO day an occurrence covers.
 *
 * The `end < start` guard is not defensive tidiness: `eachDayOfInterval` THROWS
 * on a backwards interval, and one such row — a range typed the wrong way round
 * in the import sheet, which the importer does not reject — would take the whole
 * calendar down with an unhandled error rather than mis-draw one day.
 */
function daysOf(start: string, end: string): string[] {
  const from = parseISO(start);
  const to = parseISO(end < start ? start : end);
  return eachDayOfInterval({ start: from, end: to }).map((day) => format(day, ISO_DATE));
}

/**
 * The month to open on.
 *
 * Today when today is inside the calendar's span, and the nearest end of that
 * span otherwise — which is what makes the year switcher's past years land on a
 * month with something in it instead of on an empty grid eleven months away
 * from the nearest event.
 */
function initialMonth(series: CalendarSeries[], today: string) {
  if (series.length === 0) return startOfMonth(parseISO(today));

  let first = series[0].startsOn;
  let last = series[0].endsOn;
  for (const row of series) {
    if (row.startsOn < first) first = row.startsOn;
    if (row.endsOn > last) last = row.endsOn;
  }

  if (today < first) return startOfMonth(parseISO(first));
  if (today > last) return startOfMonth(parseISO(last));
  return startOfMonth(parseISO(today));
}

/**
 * "Today", "in 3 days", "3 days ago" — or nothing.
 *
 * Nothing past a fortnight in either direction on purpose: "in 214 days" is
 * arithmetic nobody asked for, and the date is already printed beside it.
 */
function whenLabel(start: string, today: string, end = start): string | null {
  if (start <= today && today <= end) return 'Today';

  const days = differenceInCalendarDays(parseISO(start), parseISO(today));
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  if (days > 1 && days <= 14) return `in ${days} days`;
  if (days < -1 && days >= -14) return `${Math.abs(days)} days ago`;
  return null;
}
