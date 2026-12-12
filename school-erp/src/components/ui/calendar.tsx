'use client';

import {
  addDays,
  addMonths,
  addYears,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isAfter,
  isBefore,
  isSameDay,
  isSameMonth,
  isToday,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from '@/components/icon-set';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The one month grid.
 *
 * Written rather than installed: a picker is a week of layout decisions and a
 * day of behaviour, and the layout decisions here are the design system's
 * (`--primary` for the chosen day, a hairline for today, density over air).
 * A third-party calendar would have arrived with its own opinion about all
 * three and been fought with overrides ever since.
 *
 * Behaviour worth keeping in mind if this is ever extended:
 *
 *   * Both year and month get their own step control. A registrar entering a
 *     date of birth is 15 years away from today, and 180 taps on a month arrow
 *     is why people give up and type into the URL bar instead.
 *   * Arrow keys move a day at a time and up/down move a week, which is the
 *     grid's real shape — the roving tabindex means the whole month costs one
 *     Tab stop, not 42.
 *   * `min`/`max` grey days out but never hide them, so a date refused by a
 *     rule still shows the user where the boundary is.
 */
/**
 * What a caller knows about a day that the grid itself cannot.
 *
 * Added for the attendance day picker, where the useful question is not "which
 * date is this" but "which days have I already marked" — a month of dots
 * answers that at a glance, and a list of dates never does. Kept deliberately
 * thin: a colour, some cell styling and a sentence. A caller that wants to
 * render arbitrary content into a cell wants its own grid, not a prop here.
 */
export interface DayMarker {
  /** Tailwind background class for the dot under the number. */
  dot?: string;
  /** Extra classes on the cell itself. */
  className?: string;
  /** Tooltip, and the day's accessible description. */
  label?: string;
}

export interface CalendarProps {
  selected?: Date | null;
  onSelect?: (date: Date) => void;
  /** Bounds, inclusive. Days outside them are rendered but not selectable. */
  min?: Date | null;
  max?: Date | null;
  /** Sunday is 0. Defaults to Monday, the way a school week is read. */
  weekStartsOn?: 0 | 1;
  /** Decoration for a day. Returning null leaves the cell exactly as it was. */
  dayMarker?: (date: Date) => DayMarker | null | undefined;
  /**
   * Fires when the visible month changes.
   *
   * A caller that decorates days has to fetch those decorations from somewhere,
   * and paging to March is the only signal that March's data is wanted.
   */
  onMonthChange?: (month: Date) => void;
  className?: string;
}

export function Calendar({
  selected,
  onSelect,
  min,
  max,
  weekStartsOn = 1,
  dayMarker,
  onMonthChange,
  className,
}: CalendarProps) {
  // Which month the grid is showing. Seeded from the value and thereafter the
  // user's to move: inside `DatePicker` the popover unmounts on close, so the
  // grid re-opens on the selected month every time. A caller that keeps this
  // mounted while the value changes underneath should key it on the value.
  const [month, setMonthState] = useState<Date>(() => startOfMonth(selected ?? new Date()));

  function setMonth(next: Date) {
    setMonthState(next);
    onMonthChange?.(next);
  }

  // The day the arrow keys are sitting on. Separate from `selected`, because
  // moving through the grid must not commit a value the user did not choose.
  const [focused, setFocused] = useState<Date | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focused) return;
    const node = gridRef.current?.querySelector<HTMLButtonElement>(
      `[data-day="${format(focused, 'yyyy-MM-dd')}"]`,
    );
    node?.focus();
  }, [focused]);

  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(month), { weekStartsOn }),
    end: endOfWeek(endOfMonth(month), { weekStartsOn }),
  });

  const weekdays = days.slice(0, 7);
  const cursor = focused ?? selected ?? startOfMonth(month);

  function outOfRange(day: Date) {
    return Boolean(
      (min && isBefore(startOfDay(day), startOfDay(min))) ||
        (max && isAfter(startOfDay(day), startOfDay(max))),
    );
  }

  function move(next: Date) {
    setFocused(next);
    if (!isSameMonth(next, month)) setMonth(startOfMonth(next));
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };

    if (event.key in steps) {
      event.preventDefault();
      move(addDays(cursor, steps[event.key]));
      return;
    }

    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      move(addMonths(cursor, event.key === 'PageUp' ? -1 : 1));
    }
  }

  return (
    <div className={cn('w-[17.5rem] select-none', className)}>
      <div className="flex items-center justify-between gap-1 pb-2">
        <div className="flex items-center gap-0.5">
          <Step label="Previous year" onClick={() => setMonth(addYears(month, -1))}>
            <ChevronsLeft />
          </Step>
          <Step label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
            <ChevronLeft />
          </Step>
        </div>

        <p aria-live="polite" className="text-sm font-medium">
          {format(month, 'LLLL yyyy')}
        </p>

        <div className="flex items-center gap-0.5">
          <Step label="Next month" onClick={() => setMonth(addMonths(month, 1))}>
            <ChevronRight />
          </Step>
          <Step label="Next year" onClick={() => setMonth(addYears(month, 1))}>
            <ChevronsRight />
          </Step>
        </div>
      </div>

      <div className="grid grid-cols-7 pb-1">
        {weekdays.map((day) => (
          <span
            key={day.toISOString()}
            className="text-center text-[0.6875rem] font-medium tracking-wide text-muted-foreground uppercase"
          >
            {format(day, 'EEEEE')}
          </span>
        ))}
      </div>

      {/* One grid, one tab stop: the arrow keys do the rest. */}
      <div
        ref={gridRef}
        role="grid"
        aria-label={format(month, 'LLLL yyyy')}
        onKeyDown={onKeyDown}
        className="grid grid-cols-7 gap-y-0.5"
      >
        {days.map((day) => {
          const isSelected = Boolean(selected && isSameDay(day, selected));
          const disabled = outOfRange(day);
          const outside = !isSameMonth(day, month);
          // Days from the neighbouring months are filler, not part of the month
          // being reported on — decorating them would make February's totals
          // appear inside March.
          const marker = outside ? null : dayMarker?.(day);

          return (
            <button
              key={day.toISOString()}
              type="button"
              role="gridcell"
              data-day={format(day, 'yyyy-MM-dd')}
              tabIndex={isSameDay(day, cursor) ? 0 : -1}
              disabled={disabled}
              aria-selected={isSelected}
              aria-current={isToday(day) ? 'date' : undefined}
              // `aria-label` rather than `aria-description`: a gridcell does not
              // support the latter, and a screen reader that ignores it would
              // announce a bare number where a sighted user sees a coloured dot.
              aria-label={marker?.label ? `${format(day, 'd MMMM')} — ${marker.label}` : undefined}
              title={marker?.label}
              onClick={() => onSelect?.(day)}
              onFocus={() => setFocused(day)}
              className={cn(
                // `relative` so the marker dot can sit under the number without
                // shifting it — every existing caller renders identically.
                'relative mx-auto flex size-9 items-center justify-center rounded-md text-sm tabular-nums',
                'transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                'hover:bg-accent hover:text-accent-foreground',
                outside && 'text-muted-foreground/55',
                isToday(day) && !isSelected && 'border border-primary/60 font-medium text-primary',
                marker?.className,
                isSelected &&
                  'bg-primary font-semibold text-primary-foreground hover:bg-primary-hover hover:text-primary-foreground',
                disabled && 'pointer-events-none opacity-35',
              )}
            >
              {format(day, 'd')}
              {marker?.dot && (
                <span
                  aria-hidden
                  className={cn(
                    'absolute bottom-1 left-1/2 size-1.5 -translate-x-1/2 rounded-full',
                    isSelected ? 'bg-primary-foreground/80' : marker.dot,
                  )}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Step({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
      {children}
    </Button>
  );
}
