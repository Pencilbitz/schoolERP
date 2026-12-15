import type { ComponentProps, ReactNode } from 'react';

import { ArrowLeft, ArrowRight } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * The parts every month grid in the app is built from.
 *
 * One look for all of them: the month's name on the left with two round arrows
 * on the right, the weekday names on a tinted band, then a grid of ruled cells,
 * each with its date in the top-left corner and its entries as small coloured
 * chips underneath. Days from the neighbouring months are drawn faded.
 *
 * These are parts, not a calendar component. The calendars that use them differ
 * in everything except the drawing: one is dragged across to book a range,
 * one is tapped to read a day's mark, one is a server-rendered dashboard panel.
 * Each keeps its own data and behaviour and borrows only the look from here.
 *
 * No hooks and no `'use client'`, so a server component can draw a grid too.
 */

/**
 * Monday first, in every grid.
 *
 * It is how a school week is read, it is the localisation setting's default, and
 * it is what the date picker already did. `date-fns` takes it as
 * `{ weekStartsOn: WEEK_STARTS_ON }`.
 */
export const WEEK_STARTS_ON = 1 as const;

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** The JavaScript weekday (Sunday is 0) drawn in each column. */
export const WEEKDAY_OF_COLUMN = [1, 2, 3, 4, 5, 6, 0] as const;

/** The column a JavaScript weekday (Sunday is 0) is drawn in. */
export function columnOf(weekday: number): number {
  return (weekday + 6) % 7;
}

/* -------------------------------------------------------------------------- */
/* Header                                                                     */
/* -------------------------------------------------------------------------- */

const ROUND_BUTTON =
  'inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4';

/** The two round arrows. Anything passed as children sits to their left. */
export function CalendarNav({
  onPrevious,
  onNext,
  previousDisabled,
  nextDisabled,
  previousLabel = 'Previous month',
  nextLabel = 'Next month',
  children,
  className,
}: {
  onPrevious: () => void;
  onNext: () => void;
  previousDisabled?: boolean;
  nextDisabled?: boolean;
  previousLabel?: string;
  nextLabel?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex shrink-0 items-center gap-1.5', className)}>
      {children}
      <button
        type="button"
        aria-label={previousLabel}
        disabled={previousDisabled}
        onClick={onPrevious}
        className={cn(ROUND_BUTTON, 'text-muted-foreground')}
      >
        <ArrowLeft aria-hidden />
      </button>
      <button
        type="button"
        aria-label={nextLabel}
        disabled={nextDisabled}
        onClick={onNext}
        className={ROUND_BUTTON}
      >
        <ArrowRight aria-hidden />
      </button>
    </div>
  );
}

/** The month's name, an optional line under it, and whatever goes on the right. */
export function CalendarHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-2', className)}>
      <div className="min-w-0">
        <p aria-live="polite" className="text-lg leading-tight font-semibold tracking-tight">
          {title}
        </p>
        {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Grid                                                                       */
/* -------------------------------------------------------------------------- */

/** The tinted band of weekday names. `dim` fades a column, e.g. a weekly off. */
export function CalendarWeekdays({
  dim,
  className,
}: {
  dim?: (column: number) => boolean;
  className?: string;
}) {
  return (
    <div className={cn('grid grid-cols-7 rounded-md bg-muted', className)}>
      {WEEKDAY_LABELS.map((label, column) => (
        <div
          key={label}
          className={cn(
            'py-2 text-center text-xs font-medium sm:text-[0.8125rem]',
            dim?.(column) ? 'text-muted-foreground/60' : 'text-foreground/80',
          )}
        >
          {label}
        </div>
      ))}
    </div>
  );
}

/** The ruled grid. Its cells draw their own right and bottom rules. */
export function CalendarGrid({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      // A marker, not a style: the record-surface rule in globals.css leaves a
      // card holding a month grid on its own ground.
      data-month-grid=""
      className={cn('mt-2 grid grid-cols-7 border-t border-l border-border/80', className)}
      {...props}
    />
  );
}

/**
 * The classes for one day's cell, whatever element it is.
 *
 * A function rather than a component because the cells are a `div` in one grid
 * and a `button` with its own handlers in the next.
 */
export function calendarCell({
  outside,
  interactive,
  className,
}: {
  outside?: boolean;
  interactive?: boolean;
  className?: string;
}) {
  return cn(
    'relative flex min-w-0 flex-col gap-2 border-r border-b border-border/80 bg-card p-1.5 text-left sm:p-2.5',
    interactive &&
      'cursor-pointer transition-colors hover:bg-muted/50 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
    outside && 'text-muted-foreground/45 [&_[data-calendar-chip]]:opacity-40',
    className,
  );
}

/** The date in a cell's corner, two digits. Today's sits on the brand colour. */
export function CalendarDayNumber({
  day,
  today,
  outside,
  className,
}: {
  day: number;
  today?: boolean;
  outside?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center self-start text-[0.8125rem] leading-none tabular-nums sm:text-sm',
        today
          ? 'min-w-6 justify-center rounded-full bg-primary px-1.5 font-semibold text-primary-foreground'
          : outside
            ? 'text-muted-foreground/45'
            : 'text-foreground',
        className,
      )}
    >
      {String(day).padStart(2, '0')}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Chips                                                                      */
/* -------------------------------------------------------------------------- */

export type CalendarChipTone = 'primary' | 'success' | 'destructive' | 'warning' | 'info' | 'muted';

/**
 * Each tone is its colour mixed into the card, with the text kept in the text
 * colour. Mixing into `--card` rather than white is what makes the same chip
 * work in dark mode.
 */
const CHIP_TONE: Record<CalendarChipTone, string> = {
  primary: 'bg-[color-mix(in_oklab,var(--primary)_45%,var(--card))]',
  success: 'bg-[color-mix(in_oklab,var(--success)_40%,var(--card))]',
  destructive: 'bg-[color-mix(in_oklab,var(--destructive)_38%,var(--card))]',
  warning: 'bg-[color-mix(in_oklab,var(--warning)_55%,var(--card))]',
  info: 'bg-[color-mix(in_oklab,var(--info)_32%,var(--card))]',
  muted: 'bg-muted text-muted-foreground',
};

/** One entry in a cell. `color` (any CSS colour) wins over `tone`. */
export function CalendarChip({
  tone = 'primary',
  color,
  className,
  style,
  ...props
}: ComponentProps<'span'> & { tone?: CalendarChipTone; color?: string }) {
  return (
    <span
      data-calendar-chip=""
      className={cn(
        'inline-block max-w-full truncate rounded-md px-1.5 py-0.5 align-top text-[0.6875rem] leading-4 font-semibold text-foreground',
        !color && CHIP_TONE[tone],
        className,
      )}
      style={
        color
          ? { backgroundColor: `color-mix(in oklab, ${color} 42%, var(--card))`, ...style }
          : style
      }
      {...props}
    />
  );
}

/** The chips of one cell, wrapping onto as many lines as they need. */
export function CalendarChips({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn('flex min-w-0 flex-wrap content-start gap-1', className)} {...props} />;
}
