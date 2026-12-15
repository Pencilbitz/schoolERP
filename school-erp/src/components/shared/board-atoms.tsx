'use client';

import Link from 'next/link';
import { useId, type ComponentType, type ReactNode } from 'react';

import { Check, ChevronLeft, ChevronRight, Copy } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

/**
 * The pieces a "board" screen is built from — a figure row, a row action, a
 * footer band, a capped chip strip, and a tick that does not freeze the tab.
 *
 * ── Why these are shared rather than private to one screen ────────────────
 * They started on the rebuilt Subjects screen and were wanted verbatim by
 * Subject Teacher Mapping the same week. Two copies of a figure tile is how one
 * screen's "0 unmapped" ends up amber and the other's green, which reads as a
 * distinction nobody made; two copies of `Tickable` is how the freeze bug it
 * exists to avoid comes back on the screen that copied the older shape.
 *
 * Nothing here reaches for `.glass` or elevation. `globals.css` reserves depth
 * for the dashboards and the settings hub — a work screen gets its richness
 * from a crown, a tinted chip and a wash, which is what the title cards above
 * these use.
 */

/** How many chips a cell prints before it starts counting instead. */
export const CHIP_LIMIT = 3;

/** Keep in step with `AUDIT_PAGE_SIZES` in `features/audit/queries` — a
    server-paged board rejects a size its reader does not list, and does it
    silently. */
export const ROWS_PER_PAGE = [10, 25, 50, 100];

/**
 * A figure tile.
 *
 * Deliberately not `StatCard`: that one animates in on a stagger, which is
 * right for a dashboard opening and wrong for a row that re-renders every time
 * a filter moves — a tile that fades in again on each click reads as the page
 * reloading.
 */
export function Figure({
  icon: Icon,
  tone,
  value,
  label,
  hint,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  tone: 'neutral' | 'primary' | 'info' | 'warning' | 'success' | 'destructive';
  value: number | string;
  label: string;
  hint?: string;
  className?: string;
}) {
  const { chip, tab } = {
    neutral: { chip: 'bg-muted text-muted-foreground', tab: 'bg-muted-foreground/40' },
    primary: { chip: 'bg-primary-subtle text-primary-subtle-foreground', tab: 'bg-primary' },
    info: { chip: 'bg-info-subtle text-info-strong', tab: 'bg-info' },
    warning: { chip: 'bg-warning-subtle text-warning-foreground', tab: 'bg-warning' },
    success: { chip: 'bg-success-subtle text-success-strong', tab: 'bg-success' },
    destructive: { chip: 'bg-destructive-subtle text-destructive', tab: 'bg-destructive' },
  }[tone];

  // The same column as `StatCard` — label and glyph, then the figure, then the
  // footnote — so a board's tiles and a list's tiles are one family.
  return (
    <div
      className={cn(
        'relative flex min-w-0 flex-col border border-paper-border bg-paper px-4 pt-3.5 pb-3 rounded-xl shadow-[var(--paper-shadow)]',
        className,
      )}
    >
      <span aria-hidden className={cn('absolute top-0 left-4 h-[3px] w-8', tab)} />
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 truncate text-[0.8125rem] leading-snug font-medium text-muted-foreground">{label}</p>
        <span className={cn('flex size-7 shrink-0 items-center justify-center', chip)} aria-hidden>
          <Icon className="size-4" />
        </span>
      </div>
      <p className="mt-2.5 text-2xl leading-none font-semibold tracking-tight tabular-nums">{value}</p>
      {/* A hint is very often a relative time ("most recent 2 minutes ago"),
          which the server and the hydrating browser compute seconds apart —
          and a mismatched string here fails hydration and regenerates the
          tree rather than patching the word. See `WhenCell`. */}
      {hint && (
        <p className="mt-1.5 truncate text-xs text-muted-foreground" suppressHydrationWarning>
          {hint}
        </p>
      )}
    </div>
  );
}

/** One row action. A link when it navigates, a button when it acts. */
export function IconButton({
  icon: Icon,
  label,
  href,
  newTab,
  onClick,
  disabled,
  destructive,
}: {
  icon: typeof Copy;
  label: string;
  href?: string;
  /**
   * Opens the link in its own tab — for a row action that shows a DOCUMENT
   * rather than another screen. Navigating the list away to a PDF loses the
   * filters and the page somebody was working down, and Back from a rendered
   * file does not always come back.
   */
  newTab?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  const className = cn(
    'size-8 text-muted-foreground',
    destructive ? 'hover:bg-destructive-subtle hover:text-destructive' : 'hover:text-foreground',
  );

  if (href) {
    return (
      <Button asChild variant="ghost" size="icon" className={className} title={label}>
        <Link
          href={href}
          aria-label={label}
          {...(newTab ? { target: '_blank', rel: 'noreferrer' } : {})}
        >
          <Icon className="size-4" aria-hidden />
        </Link>
      </Button>
    );
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
    >
      <Icon className="size-4" aria-hidden />
    </Button>
  );
}

/** The footer band under a table. */
export function TablePager({
  page,
  pageCount,
  perPage,
  from,
  to,
  total,
  onPage,
  onPerPage,
}: {
  page: number;
  pageCount: number;
  perPage: number;
  from: number;
  to: number;
  total: number;
  onPage: (page: number) => void;
  onPerPage: (perPage: number) => void;
}) {
  /* A board can carry two of these at once — the two halves of a split screen
     each own a footer — so the id that ties the caption to the trigger has to
     be per-instance, not a constant. */
  const perPageId = useId();

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2 border-t border-border bg-surface/40 px-4 py-2.5 text-sm text-muted-foreground sm:px-5">
      <div className="flex items-center gap-2">
        {/* Caption and trigger are SIBLINGS tied by `htmlFor` — see `Tickable`
            below for why a wrapping label around a Radix control is a trap. */}
        <label htmlFor={perPageId} className="cursor-pointer">
          Rows
        </label>
        <Select value={String(perPage)} onValueChange={(next) => onPerPage(Number(next))}>
          <SelectTrigger id={perPageId} size="sm" className="h-8 w-auto min-w-16">
            {/* The label is passed as children, not left to `SelectValue` to
                resolve: the app-wide Radix quirk is that a trigger rendered
                before its content mounts paints blank. */}
            <SelectValue>{perPage}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {ROWS_PER_PAGE.map((value) => (
              <SelectItem key={value} value={String(value)}>
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <span className="tabular-nums">
        {from}–{to} of {total}
      </span>

      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={page <= 1}
          onClick={() => onPage(Math.max(1, page - 1))}
          aria-label="Previous page"
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <span className="min-w-14 text-center text-xs tabular-nums">
          {page} / {pageCount}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={page >= pageCount}
          onClick={() => onPage(Math.min(pageCount, page + 1))}
          aria-label="Next page"
        >
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/**
 * A tick and its label, as ONE control.
 *
 * ── Why this is not `<label><Checkbox/>…</label>` ─────────────────────────
 * Because that shape freezes the tab. Radix's `Checkbox` renders a `<button>`,
 * a button is a labelable element, and a `<label>` forwards activation to the
 * control it wraps — so the button's own click bubbles to the label, the label
 * re-fires it at the button, and the two loop until the main thread stops
 * answering. It does not present as an error: the page paints, and then every
 * script on it times out, which reads exactly like a dead server.
 *
 * One button, drawing its own box. Nothing nested, nothing to forward to, and
 * `role="checkbox"` with `aria-checked` keeps it what it claims to be for a
 * screen reader.
 *
 * The rule is about the wrapping, not the tick: `Switch`, `RadioGroupItem` and
 * `SelectTrigger` are Radix `<button>`s too, and so is anything else labelable
 * — and `<Label>` from `ui/label` emits a native `<label>`, so it is the same
 * trap spelt with a capital. Where a tick-plus-text is not one control, pair
 * them instead: give the control an `id` and make the wording a SIBLING
 * `<label htmlFor>`, the way `TablePager` above does.
 */
export function Tickable({
  on,
  onToggle,
  disabled,
  title,
  className,
  children,
}: {
  on: boolean;
  onToggle: () => void;
  disabled?: boolean;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      disabled={disabled}
      title={title}
      onClick={onToggle}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
        disabled
          ? 'cursor-not-allowed opacity-70'
          : 'cursor-pointer hover:bg-accent/40',
        on && !disabled && 'bg-primary-subtle/40',
        className,
      )}
    >
      <span
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded border transition-colors',
          on ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
        )}
        aria-hidden
      >
        {on && <Check className="size-3" />}
      </span>
      {children}
    </button>
  );
}

/** A run of chips, capped.
 *
 * A subject taught by twenty classes is a paragraph if every name prints, and
 * the fact the reader wants from that cell — "is it everywhere, or nowhere" —
 * survives the cap intact.
 */
export function ChipStrip({
  items,
  empty,
  className,
  limit = CHIP_LIMIT,
}: {
  items: string[];
  empty: string;
  /**
   * Merged onto the strip's own row.
   *
   * Added for a table that holds every row to ONE line: the default wraps,
   * which is right on a card and is what makes a dense list 80px a row. Such a
   * caller passes `flex-nowrap overflow-hidden`; everyone else is unchanged.
   */
  className?: string;
  /**
   * How many chips are drawn before the rest become "+N more".
   *
   * `CHIP_LIMIT` (3) unless a caller says otherwise. A one-line table row
   * passes 2: with `flex-nowrap` the strip's MIN-CONTENT width is the sum of
   * every chip drawn — nothing wraps away any more — so the chip count is the
   * column's floor, and three of them held a 220px floor in a row that had
   * eight other columns to fit.
   */
  limit?: number;
}) {
  if (items.length === 0) return <span className="text-sm text-muted-foreground">{empty}</span>;

  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {items.slice(0, limit).map((item) => (
        <Badge key={item} variant="secondary" className="shrink-0 font-normal">
          {item}
        </Badge>
      ))}
      {items.length > limit && (
        <span className="shrink-0 text-xs text-muted-foreground">+{items.length - limit} more</span>
      )}
    </div>
  );
}

/**
 * How far along something is, as a bar.
 *
 * ── Why a bar and not just the badge that was there ───────────────────────
 * "9 / 16 staffed" is precise and unreadable down a list of fourteen classes:
 * every row is two numbers the eye has to divide before it can rank them. A bar
 * is ranked at a glance, which is the whole job of a screen somebody opens
 * asking "where are the gaps". The numbers stay — beside it, not instead of it.
 *
 * ── The tone is a choice, not a calculation ──────────────────────────────
 * `auto` means the bar is COMPLETION: full is the success tone, short of it is
 * the warning one, and "9 of 16 staffed" is a thing to finish.
 *
 * `primary` means the bar is a COMPARISON — this row against the largest row —
 * and nothing about it is good or bad. Getting that wrong is not cosmetic: a
 * workload column drawn in `auto` paints the busiest teacher green and every
 * other member of staff amber, which reads as "one person is fine and eleven
 * are behind" when what it says is "one person carries the most".
 */
export function Meter({
  done,
  total,
  tone = 'auto',
  className,
}: {
  done: number;
  total: number;
  tone?: 'auto' | 'primary';
  className?: string;
}) {
  const complete = total > 0 && done === total;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const fill =
    tone === 'primary' ? 'bg-primary' : complete ? 'bg-success' : 'bg-warning';

  return (
    <span
      className={cn('flex h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}
      role="progressbar"
      aria-valuenow={done}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-label={`${done} of ${total}`}
    >
      <span
        className={cn('h-full rounded-full transition-[width]', fill)}
        style={{ width: `${pct}%` }}
      />
    </span>
  );
}
