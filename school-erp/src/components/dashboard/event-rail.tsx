import Link from 'next/link';

import type { UpcomingEvent } from '@/features/dashboard/home-data';
import { cn } from '@/lib/utils';

/**
 * The month ahead, as a rail.
 *
 * ── Why a date chip and not a date column ─────────────────────────────────
 * Because several things fall on the same day and the eye should only have to
 * read the date once. A chip carrying "03 MAR" beside a stack of that day's
 * entries is how a diary is laid out, and it is the reason this is a rail
 * rather than the flat "what is coming up" list it replaces: that list repeated
 * the date on every row, which on a day with four entries is three wasted lines
 * and a date somebody has to check four times.
 *
 * ── The stripe says whether the school is open ────────────────────────────
 * `closesSchool` is the only fact here that changes what somebody DOES — a
 * holiday that shuts the school moves lessons, a "holiday" that does not is a
 * note. So it gets the one strong mark on the row, and the type is left as a
 * quiet label above the name. See the `closes_school` rule.
 *
 * A server component: a list and some dates.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Groups the run into one entry per calendar day, keeping the given order. */
function byDay(events: UpcomingEvent[]): { date: string; events: UpcomingEvent[] }[] {
  const out: { date: string; events: UpcomingEvent[] }[] = [];
  for (const event of events) {
    const last = out.at(-1);
    if (last && last.date === event.date) last.events.push(event);
    else out.push({ date: event.date, events: [event] });
  }
  return out;
}

export function EventRail({ events, className }: { events: UpcomingEvent[]; className?: string }) {
  if (events.length === 0) {
    return (
      <p className={cn('py-6 text-center text-sm text-muted-foreground', className)}>
        Nothing on the calendar for the weeks ahead.
      </p>
    );
  }

  return (
    <ol className={cn('space-y-2.5', className)}>
      {byDay(events).map((day) => {
        // Sliced rather than parsed: `new Date('2026-03-01')` is UTC midnight,
        // which in IST is still the 1st but in a negative offset is the 28th.
        // See the `toISOString shifts the date` rule.
        const [, month, date] = day.date.split('-');
        return (
          <li key={day.date} className="flex gap-3">
            <div
              aria-hidden
              className="flex size-12 shrink-0 flex-col items-center justify-center rounded-xl border border-border/60 bg-muted/50"
            >
              <span className="text-base leading-none font-semibold tabular-nums">{date}</span>
              <span className="mt-0.5 text-[0.625rem] font-medium tracking-wide text-muted-foreground uppercase">
                {MONTHS[Number(month) - 1]}
              </span>
            </div>

            <ul className="min-w-0 flex-1 space-y-1.5">
              {day.events.map((event) => (
                <li key={event.id}>
                  <Link
                    href="/academics/calendar"
                    prefetch={false}
                    style={{ '--crown': event.closesSchool ? 'var(--destructive)' : event.color } as React.CSSProperties}
                    className={cn(
                      'block rounded-lg border-l-2 bg-muted/40 py-1.5 pr-2 pl-2.5 transition-colors',
                      'border-l-[color:var(--crown)] hover:bg-accent/40',
                      'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-[0.625rem] font-semibold tracking-wide text-muted-foreground uppercase">
                        {event.type}
                      </span>
                      {event.closesSchool && (
                        <span className="shrink-0 text-[0.625rem] font-medium text-destructive">
                          School closed
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-sm font-medium">{event.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
