import Link from 'next/link';

import {
  CalendarChip,
  CalendarDayNumber,
  CalendarGrid,
  CalendarHeader,
  CalendarWeekdays,
  calendarCell,
  columnOf,
  type CalendarChipTone,
} from '@/components/shared/month-calendar';
import type { MyAttendance } from '@/features/dashboard/personal';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The reader's own month, as a month.
 *
 * ── Why a calendar and not four counters ───────────────────────────────────
 * The counters are here too, underneath. But "you were absent twice in March"
 * and "you were absent on the 3rd and the 4th" are different facts, and only
 * the second one lets somebody recognise the week they were ill and stop
 * worrying about it. A register is read by finding a DAY; a grid is the only
 * shape that supports that, and it costs one row of the panel to draw.
 *
 * ── Every day is coloured by status, and labelled by it too ────────────────
 * Where the panel is wide enough each day's chip says its status in words, and
 * the `title` and the accessible name always do. A grid of thirty coloured
 * marks with no text in it is unreadable to anybody who cannot separate the
 * greens from the reds, and this one has four states that would otherwise be
 * distinguishable only by hue.
 *
 * A server component: it is a date loop.
 */

const STATUS_TONE = {
  present: 'success',
  absent: 'destructive',
  leave: 'warning',
  holiday: 'muted',
} as const satisfies Record<string, CalendarChipTone>;

const STATUS_LABEL = {
  present: 'Present',
  absent: 'Absent',
  leave: 'On leave',
  holiday: 'Holiday',
} as const;

const CELL = 'min-h-12 gap-1.5 @md:min-h-16';

/** `03-14` → `14 Mar`. The form a date chip wants when the year is understood. */
export function monthDay(key: string): string {
  const [month, day] = key.split('-').map(Number);
  const name = new Date(Date.UTC(2000, month - 1, 1)).toLocaleDateString('en-IN', {
    month: 'short',
    timeZone: 'UTC',
  });
  return `${day} ${name}`;
}

export function MyMonth({ mine }: { mine: MyAttendance }) {
  const [year, month] = mine.month.split('-').map(Number);

  // `Date.UTC` throughout: the server's own zone must not decide which day a
  // date falls on — see the `toISOString shifts the date` rule.
  const leading = columnOf(new Date(Date.UTC(year, month - 1, 1)).getUTCDay());
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const daysBefore = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  const trailing = (7 - ((leading + daysInMonth) % 7)) % 7;

  const byDate = new Map(mine.days.map((day) => [day.date, day.status]));
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  const totals = [
    { label: 'Present', value: mine.present, dot: 'bg-success' },
    { label: 'Absent', value: mine.absent, dot: 'bg-destructive' },
    { label: 'On leave', value: mine.leave, dot: 'bg-warning' },
    { label: 'Holidays', value: mine.holiday, dot: 'bg-muted-foreground' },
    { label: 'Not marked', value: mine.notMarked, dot: 'bg-border' },
  ];

  return (
    <div className="space-y-4">
      <div className="@container">
        <CalendarHeader title={monthName} className="mb-3" />
        <CalendarWeekdays />
        <CalendarGrid>
          {/* The neighbouring months' days, faded. `aria-hidden` because they
              are layout, not days somebody can be absent on. */}
          {Array.from({ length: leading }, (_, i) => (
            <div key={`pad-${i}`} className={calendarCell({ outside: true, className: CELL })} aria-hidden>
              <CalendarDayNumber day={daysBefore - leading + 1 + i} outside />
            </div>
          ))}

          {Array.from({ length: daysInMonth }, (_, i) => {
            const day = i + 1;
            const iso = `${mine.month.slice(0, 7)}-${String(day).padStart(2, '0')}`;
            const status = byDate.get(iso);
            return (
              <div
                key={iso}
                title={status ? `${day} — ${STATUS_LABEL[status]}` : `${day} — not marked`}
                aria-label={status ? `${day}, ${STATUS_LABEL[status]}` : `${day}, not marked`}
                className={calendarCell({ className: cn(CELL, status === 'holiday' && 'bg-muted/50') })}
              >
                <CalendarDayNumber day={day} />
                {status && (
                  <>
                    {/* A bar where the panel is too narrow for the word. */}
                    <CalendarChip
                      tone={STATUS_TONE[status]}
                      className="block h-1.5 w-full p-0 @md:hidden"
                      aria-hidden
                    />
                    <CalendarChip tone={STATUS_TONE[status]} className="hidden @md:inline-block">
                      {STATUS_LABEL[status]}
                    </CalendarChip>
                  </>
                )}
              </div>
            );
          })}

          {Array.from({ length: trailing }, (_, i) => (
            <div key={`end-${i}`} className={calendarCell({ outside: true, className: CELL })} aria-hidden>
              <CalendarDayNumber day={i + 1} outside />
            </div>
          ))}
        </CalendarGrid>
      </div>

      <dl className="flex flex-wrap gap-x-4 gap-y-1.5">
        {totals.map((total) => (
          <div key={total.label} className="flex items-center gap-1.5">
            <span className={cn('size-2 shrink-0 rounded-full', total.dot)} aria-hidden />
            <dt className="text-xs text-muted-foreground">{total.label}</dt>
            <dd className="text-xs font-semibold tabular-nums">{formatNumber(total.value)}</dd>
          </div>
        ))}
      </dl>

      {mine.balances.length > 0 && (
        <div>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <p className="eyebrow">Leave balance</p>
            <p className="text-xs text-muted-foreground">Tap a type to apply.</p>
          </div>

          {/* Links, not buttons: applying for leave is a different screen, and
              a tile that opened a dialog here would put a form inside a panel
              the reader can drag around. */}
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-fill-3">
            {mine.balances.map((balance) => (
              <li key={balance.id}>
                <Link
                  href={`/staff/leave/apply?type=${balance.id}`}
                  prefetch={false}
                  style={{ '--tile-tone': balance.colour } as React.CSSProperties}
                  className={cn(
                    'glass-tile glass-tile-interactive block rounded-none border border-border/60 px-2.5 py-2',
                    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    balance.available <= 0 && 'opacity-60',
                  )}
                >
                  <span className="block truncate text-[0.6875rem] text-muted-foreground">
                    {balance.name}
                  </span>
                  <span className="block text-base font-semibold tabular-nums">
                    {formatNumber(balance.available)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/*
        The other own-record this panel is about.

        `loadMyAttendance`'s own header names a payslip as the same class of
        thing as a register — what the school holds about YOU, readable without
        the key that administers the module — and for a long time the loader
        provided only the register. `/payroll/payslip/<id>` admits its owner
        (`payroll_items_select`: `staff_id = iam.current_staff_id()`), and
        nothing in the product linked anybody to it: the register is behind the
        payroll grant, so a teacher's own slip was reachable only by a URL
        somebody in the office pasted to her. `/payroll/my` is the list.

        Drawn unconditionally, and that is deliberate: the page itself says "no
        payslips yet" honestly, and the alternative — asking the payroll module
        whether to draw the link — is the grant that hid it in the first place.
      */}
      <p className="text-xs text-muted-foreground">
        <Link href="/payroll/my" prefetch={false} className="font-medium hover:underline">
          My payslips
        </Link>{' '}
        — the months the payroll office has closed.
      </p>
    </div>
  );
}
