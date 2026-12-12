import { CalendarDays, CalendarOff, History, Repeat } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { PanelEmpty, PortalPanel } from '@/features/parents/portal-panel';
import { eventTypeLabel, recurrenceLabel } from '@/features/calendar/constants';
import type { CalendarSeries } from '@/features/calendar/queries';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The school calendar, as a family or a student reads it.
 *
 * One component for both portals because they had been two copies of the same
 * hundred lines, and the copies had already drifted — `/my` computed "today"
 * with `toISOString()`, which in IST names YESTERDAY until half past five in
 * the morning, so a holiday starting today filed itself under "Earlier" for the
 * first five and a half hours of it. `/parent` had been fixed; `/my` had not.
 * There is now one of them, and it takes today as an argument.
 *
 * A plain module, not a client one: it holds no state, so a `'use client'`
 * directive here would open a boundary for nothing.
 */
export function PortalCalendarList({
  series,
  today,
}: {
  series: CalendarSeries[];
  /** The SCHOOL's day — see `lib/school-time`. Never `new Date()` here. */
  today: string;
}) {
  if (series.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title="Nothing on the calendar yet"
        description="The school hasn't published any dates for this year."
      />
    );
  }

  /*
   * Occurrences, not series: a weekly assembly's NEXT date is what a family
   * wants under "Upcoming", and its first date — six months ago — is not.
   *
   * But one row per occurrence is not right either. A term of Monday assemblies
   * is fifteen identical rows, and on a phone that is three screens of scrolling
   * between the exam window and the Diwali break — the two things the reader
   * actually came for. So a repeating event collapses to its next date and says
   * how many more there are; a one-off is its own single row, which it already
   * was. The admin calendar still draws every occurrence, because somebody
   * checking which Mondays are covered needs to see the Mondays.
   */
  const dates = series
    .flatMap((row) => row.occurrences.map((occurrence) => ({ row, occurrence })))
    .sort((a, b) => a.occurrence.start_date.localeCompare(b.occurrence.start_date));

  const upcoming = collapseSeries(dates.filter((entry) => entry.occurrence.end_date >= today));

  /*
   * Past collapses to the MOST RECENT occurrence, which is why it is reversed
   * before collapsing rather than after: "Morning Assembly, last Monday" is the
   * useful past row, and the one in September is not.
   */
  const past = collapseSeries(dates.filter((entry) => entry.occurrence.end_date < today).reverse());

  return (
    <div className="space-y-4">
      <CalendarSection
        title="Upcoming"
        hint="The next date of everything still to come."
        icon={CalendarDays}
        tone="sky"
        rows={upcoming}
        emptyText="Nothing coming up."
      />
      {past.length > 0 && (
        <CalendarSection
          title="Earlier this year"
          hint="The most recent date of everything already past."
          icon={History}
          tone="slate"
          rows={past}
          muted
        />
      )}
    </div>
  );
}

type Entry = {
  row: CalendarSeries;
  occurrence: CalendarSeries['occurrences'][number];
  /** Dates of the same series still to come after this one, in this section. */
  more: number;
};

/**
 * One row per series, keeping the first occurrence each section reaches.
 *
 * Called with the list already in the order the section displays, so "first
 * reached" means "next" going forwards and "most recent" going backwards, and
 * this function needs to know which way it is being read — it does not.
 */
function collapseSeries(
  entries: { row: CalendarSeries; occurrence: CalendarSeries['occurrences'][number] }[],
): Entry[] {
  const kept = new Map<string, Entry>();

  for (const entry of entries) {
    const existing = kept.get(entry.row.id);
    if (existing) existing.more += 1;
    else kept.set(entry.row.id, { ...entry, more: 0 });
  }

  // Map order is insertion order, which is the order they were reached — so the
  // section stays sorted by the date actually being shown.
  return [...kept.values()];
}

/**
 * One section of the calendar.
 *
 * `PortalPanel` rather than a bare `Card`, so the two portals carry the same
 * crown-and-chip vocabulary as every other portal register and as the staff
 * work screens. The rows keep their own shape — a calendar row is a coloured
 * dot, a date, a stack of qualifiers and a type badge, which is more than
 * `PanelRow`'s label/hint/value can say.
 */
function CalendarSection({
  title,
  hint,
  icon,
  tone,
  rows,
  emptyText,
  muted,
}: {
  title: string;
  hint: string;
  icon: typeof CalendarDays;
  tone: 'sky' | 'slate';
  rows: Entry[];
  emptyText?: string;
  muted?: boolean;
}) {
  return (
    <PortalPanel tone={tone} icon={icon} title={title} hint={hint}>
        {rows.length === 0 ? (
          <PanelEmpty>{emptyText}</PanelEmpty>
        ) : (
          <ul className={cn('divide-y rounded-lg border', muted && 'opacity-70')}>
            {rows.map(({ row, occurrence, more }) => (
              <li key={occurrence.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className="mt-1.5 size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: row.color }}
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="truncate font-medium">{row.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {occurrence.start_date === occurrence.end_date
                        ? formatDate(occurrence.start_date)
                        : `${formatDate(occurrence.start_date)} – ${formatDate(occurrence.end_date)}`}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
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
                          {more > 0 && ` · ${more} more ${more === 1 ? 'date' : 'dates'}`}
                        </span>
                      )}
                      {!row.isSchoolWide && <span>For your class</span>}
                    </div>
                    {row.description && (
                      <p className="mt-1 text-xs text-muted-foreground">{row.description}</p>
                    )}
                  </div>
                </div>

                <Badge variant="outline" className="shrink-0 font-normal">
                  {eventTypeLabel(row.holidayType)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
    </PortalPanel>
  );
}
