import type { ReactNode } from 'react';

import { PageHeader } from '@/components/shared/page-header';
import {
  Card,
  CardDescription,
  CardHeader,
} from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { FeeColour } from '@/types/database';

import { FEE_RAIL, FEE_TILE, FEE_WASH } from '../colour';

/**
 * The fee module's chrome — the ERP's, now.
 *
 * ── What this used to be, and why it changed ───────────────────────────────
 * These primitives drew a ledger: an ink masthead, sheets whose captions sat in
 * tinted small-caps strips, and rows ruled label-left control-right. The
 * argument was that a school should be able to see it is in the money module
 * before it reads a word, so a bursar who has just archived a store item does
 * not read a fee rule as another record.
 *
 * What it cost was larger than what it bought. Fees became the only module
 * whose chrome had to be learned twice: the header, the actions, the card and
 * the save button were all somewhere else, and every screen a person opened
 * from the settings hub — categories, types, structures, schedules — looked
 * like a different product from the hub that sent them there.
 *
 * So a sheet is a `Card`, the masthead is `PageHeader`, and the save bar is a
 * button after the form, exactly as everywhere else. What is kept is the part
 * that was never about decoration: the ruled row, with the sentence saying what
 * a rule binds to on the SERVER under its label rather than under its control.
 * That sentence is why these rows exist, and stacking it under the input would
 * put three lines between one rule and the next.
 *
 * These primitives are a plain module, not a client one: they hold no state and
 * take no handlers, so a `'use client'` here would open a boundary for nothing
 * and stop server components rendering them.
 */

export interface LedgerCrumb {
  label: string;
  href?: string;
}

/**
 * The head of a fee screen — the ERP's `PageHeader`, with the module's figures
 * in its action slot.
 *
 * Kept as a named export so the handful of pages that assemble their own frame
 * rather than calling `LedgerScreen` did not each need editing.
 */
export function LedgerMasthead({
  title,
  description,
  crumbs,
  meta,
}: {
  /** Accepted and ignored — the breadcrumb already names the module. */
  eyebrow?: string;
  title: string;
  description?: string;
  crumbs?: LedgerCrumb[];
  /** Figures for the right-hand shoulder. Use `<LedgerMeta />`. */
  meta?: ReactNode;
}) {
  return (
    <PageHeader
      title={title}
      description={description}
      breadcrumbs={crumbs}
      actions={meta}
    />
  );
}

/**
 * The header's right shoulder: two or three figures, ruled apart.
 *
 * A number belongs in the head of a money screen for the same reason a bank
 * statement carries the balance at the top — it is the thing you came to check,
 * and making it the last line of the third card means scrolling to find out
 * whether anything is configured at all.
 *
 * Drawn for a light surface now that the header is one. It was written against
 * the ink band, where it used the rail's own palette; those colours on white
 * are a pale block with pale text in it.
 */
export function LedgerMeta({
  items,
}: {
  items: { label: string; value: ReactNode; tone?: 'default' | 'warning' | 'danger' }[];
}) {
  return (
    <dl className="flex flex-wrap items-stretch divide-x divide-border overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      {items.map((item) => (
        <div key={item.label} className="px-3.5 py-1.5">
          <dt className="text-[0.65rem] font-medium tracking-[0.1em] text-muted-foreground uppercase">
            {item.label}
          </dt>
          <dd
            className={cn(
              'text-sm font-semibold tabular-nums',
              item.tone === 'warning'
                ? 'text-warning-strong'
                : item.tone === 'danger'
                  ? 'text-destructive'
                  : 'text-foreground',
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A sheet: a `Card`, with its rows ruled inside it.
 *
 * It used to be its own surface — squarer than a card, its caption in a tinted
 * strip in small uppercase, on the argument that five card titles at 16px read
 * as five separate documents while a settings page is one. That is a real
 * effect and it was the wrong trade: it made every fee screen look unlike every
 * other screen in the product, and a reader arriving from the hub had to work
 * out what a tinted strip was before reading what it said.
 *
 * The rows keep their rules. A card with a divided list inside it is a shape
 * this ERP already uses, and it is what makes eight rules readable in a screen
 * without eight boxes to look at.
 *
 * ── The accented head ──────────────────────────────────────────────────────
 * `accent` opts one sheet into the crown-chip-wash vocabulary `globals.css`
 * permits a work screen: a coloured strip inside the card's rounding, a tinted
 * chip round the caption's glyph, and a faint wash behind the head band. It is
 * opt-in and defaults off, so the fifty sheets that already exist are untouched
 * — a screen where every panel is painted is a screen where the colour has
 * stopped meaning anything.
 *
 * Use it where a form is long enough that a reader scrolling back needs to find
 * a section by its colour rather than by re-reading four captions.
 */
export function LedgerSheet({
  caption,
  note,
  tone = 'default',
  accent,
  icon,
  aside,
  footer,
  children,
  className,
}: {
  caption: string;
  note?: ReactNode;
  /** Tints the frame. Reserve `danger` for a rule that stops money moving. */
  tone?: 'default' | 'warning' | 'danger';
  /**
   * Paints the head band in one of the module's own hues — crown, wash, chip.
   *
   * Left off, this sheet draws exactly as it always has.
   */
  accent?: FeeColour;
  /** The glyph in the accent's chip. Ignored without an `accent` to tint it. */
  icon?: ReactNode;
  /** A control or a figure beside the caption — a count, an "Add" button. */
  aside?: ReactNode;
  children: ReactNode;
  /**
   * A pager or a total, as the sheet's own foot.
   *
   * Optional, and absent on most sheets. It exists because the pager under a
   * register was a second bordered box floating below the card, separated by
   * the page's own gap — which is the rule the shared `DataTable` states about
   * itself: the count and the page controls belong to the rows above them, and
   * a hairline says so more plainly than a gap does.
   */
  footer?: ReactNode;
  className?: string;
}) {
  const frame =
    tone === 'danger'
      ? 'border-destructive/45'
      : tone === 'warning'
        ? 'border-warning/50'
        : undefined;

  return (
    <Card className={cn('min-w-0 gap-0 py-0', frame, className)}>
      {accent && <span className={cn('h-1 w-full rounded-t-card', FEE_RAIL[accent])} aria-hidden />}
      <CardHeader
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 rounded-t-card border-b border-border px-4 py-3.5 sm:px-5 sm:py-4',
          accent ? FEE_WASH[accent] : 'bg-muted/25',
        )}
      >
        <div className="flex min-w-0 flex-[1_1_14rem] items-start gap-3">
          {accent && icon && (
            <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg', FEE_TILE[accent])} aria-hidden>
              {icon}
            </span>
          )}
          <div className="min-w-0 space-y-1">
            <h2 className={cn(
              'text-base font-semibold leading-snug',
              tone === 'danger' && 'text-destructive',
              tone === 'warning' && 'text-warning-strong',
            )}>
              {caption}
            </h2>
            {note && <CardDescription className="leading-snug">{note}</CardDescription>}
          </div>
        </div>
        {aside && <div className="flex max-w-full flex-wrap items-center gap-2">{aside}</div>}
      </CardHeader>
      <div className="min-w-0 divide-y divide-border">{children}</div>
      {footer && <div className="border-t border-border bg-muted/30">{footer}</div>}
    </Card>
  );
}

/**
 * One ruled line of a sheet: what is being set on the left, the control right.
 *
 * The hint lives under the label rather than under the control, which is the
 * opposite of the ERP's shared fields and is the point of the change. A rule
 * about money usually needs a sentence explaining what it binds to on the
 * server, and a sentence under the input pushes the next row down by three
 * lines — a page of eight settings becomes a page of scrolling. Under the
 * label it fills space the left column already has.
 */
export function LedgerRow({
  label,
  hint,
  htmlFor,
  /** Puts the control hard right — for a switch, where the control is a token, not a field. */
  align = 'start',
  /** Drops the label column and lets the content run the full width — for a table or a picker. */
  full = false,
  children,
  className,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  align?: 'start' | 'end';
  full?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  if (full) {
    return <div className={cn('px-4 py-3 sm:px-5 sm:py-4', className)}>{children}</div>;
  }

  return (
    <div
      className={cn(
        'grid gap-x-6 gap-y-2 px-5 py-3.5 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]',
        align === 'end' && 'md:items-center',
        className,
      )}
    >
      <div className="min-w-0">
        {label && (
          <label htmlFor={htmlFor} className="text-sm leading-snug font-medium text-foreground">
            {label}
          </label>
        )}
        {hint && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      <div className={cn('min-w-0', align === 'end' && 'md:flex md:justify-end')}>{children}</div>
    </div>
  );
}

/**
 * An inline note inside a sheet — the consequence of the switch above it.
 *
 * Kept as its own row rather than folded into a hint, because it appears
 * conditionally: "this school takes cash only, so these two rules are off" is
 * true sometimes, and a hint that changes underneath a reader is not read.
 */
export function LedgerNote({
  tone = 'info',
  icon,
  children,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  icon?: ReactNode;
  children: ReactNode;
}) {
  const tones = {
    info: 'border-l-info bg-info-subtle/50 text-info-strong',
    warning: 'border-l-warning bg-warning-subtle text-warning-strong',
    danger: 'border-l-destructive bg-destructive-subtle/50 text-destructive',
    success: 'border-l-success bg-success-subtle/60 text-success-strong',
  } as const;

  return (
    <div className={cn('flex gap-2.5 border-l-2 px-5 py-3 text-sm', tones[tone])}>
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 [&_strong]:font-semibold">{children}</div>
    </div>
  );
}

/**
 * The stack a sheet-based screen is built from. Tighter than the ERP's
 * `space-y-6`: sheets are ruled and self-contained, so they do not need the
 * air that keeps unruled cards apart.
 */
export function LedgerStack({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('space-y-4', className)}>{children}</div>;
}
