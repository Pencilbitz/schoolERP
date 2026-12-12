import Link from 'next/link';
import type { ComponentType, ReactNode } from 'react';

import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * The money at the top of a fee screen, set as a statement rather than a card.
 *
 * ── Why not the dashboard kit ──────────────────────────────────────────────
 * `DashHero` and `MetricTile` are the ERP's overview furniture: tinted glass
 * panels, floating tiles with an icon in a rounded square, a delta chip. They
 * are used by Students, Staff, Inventory, Admission and Exams, which is exactly
 * the problem — the fee overview is the one screen in this product where the
 * numbers ARE the record, checked against a bank statement and a cash box, not
 * an impression of how the term is going.
 *
 * A statement of account is how that is set on paper: one figure large enough
 * to read across a desk, its qualifications ruled beside it, and no decoration
 * competing with the digits. Everything here is in lining figures for the same
 * reason — a column of totals that does not line up is a column you have to
 * read twice.
 */
export function LedgerStatement({
  label,
  value,
  caption,
  facts,
  tone = 'default',
}: {
  label: string;
  value: string;
  caption?: ReactNode;
  /** The qualifications — today's take, receipts today, fines inside the total. */
  facts?: { label: string; value: string }[];
  tone?: 'default' | 'success' | 'warning';
}) {
  return (
    <Card
      className={cn(
        'min-w-0 gap-0 overflow-hidden py-0',
        tone === 'success'
          ? 'border-success/40'
          : tone === 'warning'
            ? 'border-warning/45'
            : undefined,
      )}
    >
      <div className="grid gap-px bg-border md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 bg-card p-4 sm:p-5">
          <p className="text-sm font-medium text-muted-foreground">
            {label}
          </p>
          <p
            className={cn(
              'mt-2 break-words text-3xl leading-tight font-semibold tracking-tight tabular-nums sm:text-4xl',
              tone === 'success' ? 'text-success-strong' : 'text-foreground',
            )}
          >
            {value}
          </p>
          {caption && (
            <p className="mt-2 max-w-prose text-sm leading-snug text-muted-foreground">
              {caption}
            </p>
          )}
        </div>

        {facts && facts.length > 0 && (
          <dl className="grid grid-cols-2 gap-px bg-border">
            {facts.map((fact) => (
              <div key={fact.label} className="min-w-0 bg-card px-4 py-3.5 sm:px-5">
                <dt className="text-sm text-muted-foreground">
                  {fact.label}
                </dt>
                <dd className="mt-1 break-words text-lg leading-tight font-semibold tabular-nums">{fact.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </Card>
  );
}

/**
 * A band of figures, ruled apart — the ledger's answer to a row of metric tiles.
 *
 * One frame with hairlines through it rather than four floating cards. Four
 * cards with four icons and four shadows read as four separate things a school
 * might click; these are four readings of the same account, and a rule between
 * them says that where a gap does not.
 *
 * A figure with an `href` is a whole clickable column, not a title with a link
 * in it: aiming at a 12px label is a worse target than the block it sits in.
 */
export function LedgerFigures({
  items,
}: {
  items: {
    label: string;
    value: string;
    hint?: string;
    href?: string;
    tone?: 'default' | 'success' | 'warning' | 'danger';
  }[];
}) {
  const TONES = {
    default: 'text-foreground',
    success: 'text-success-strong',
    warning: 'text-warning-strong',
    danger: 'text-destructive',
  } as const;

  return (
    <div className={cn(
      'grid gap-3',
      items.length > 1 && 'sm:grid-cols-2',
      items.length === 3 && 'xl:grid-cols-3',
      items.length >= 4 && 'xl:grid-cols-4',
    )}>
      {items.map((item) => {
        const body = (
          <Card className={cn('h-full min-w-0 gap-1.5 p-4', item.href && 'group-hover:bg-accent/50')}>
            <p className="text-sm font-medium text-muted-foreground">
              {item.label}
            </p>
            <p
              className={cn(
                'break-words text-2xl leading-tight font-semibold tracking-tight tabular-nums',
                TONES[item.tone ?? 'default'],
              )}
            >
              {item.value}
            </p>
            {item.hint && (
              <p className="text-sm leading-snug text-muted-foreground">{item.hint}</p>
            )}
          </Card>
        );

        return item.href ? (
          <Link
            key={item.label}
            href={item.href}
            className="group min-w-0 rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {body}
          </Link>
        ) : (
          <div key={item.label} className="min-w-0">
            {body}
          </div>
        );
      })}
    </div>
  );
}

/**
 * One figure from a school-wide position, as an icon tile.
 *
 * ── Why this is here and not `board-atoms` ─────────────────────────────────
 * The shared `Figure` next door is a client component. A fee overview is a
 * server component that has no other reason to open a boundary, so Fee types
 * and Fee categories each hand-rolled this same tile — which is precisely the
 * state this module's own notes warn about: two copies is how one screen's
 * "0 unmapped" ends up amber and the other's green, a distinction nobody made.
 *
 * So it is one component now, in the module's kit, with the same shape and the
 * same paddings as the client one — a row of these reads as the product's
 * whichever screen prints it.
 *
 * A tile with an `href` is a whole clickable block rather than a title with a
 * link in it: aiming at a 12px label is a worse target than the box it sits in.
 */
export function LedgerFigure({
  icon: Icon,
  tone,
  value,
  label,
  hint,
  href,
}: {
  icon: ComponentType<{ className?: string }>;
  tone: 'neutral' | 'primary' | 'info' | 'warning' | 'success' | 'destructive';
  value: string;
  label: string;
  hint: string;
  /** A tile that is also the way out of the state it reports. */
  href?: string;
}) {
  const chip = {
    neutral: 'bg-muted text-muted-foreground',
    primary: 'bg-primary-subtle text-primary-subtle-foreground',
    info: 'bg-info-subtle text-info-strong',
    warning: 'bg-warning-subtle text-warning-foreground',
    success: 'bg-success-subtle text-success-strong',
    destructive: 'bg-destructive-subtle text-destructive',
  }[tone];

  const body = (
    <>
      <span
        className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', chip)}
        aria-hidden
      >
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <p className="break-words text-2xl leading-tight font-semibold tracking-tight tabular-nums">
          {value}
        </p>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-xs leading-snug text-muted-foreground">{hint}</p>
      </div>
    </>
  );

  const className = cn(
    'surface-card flex min-w-0 items-center gap-3.5 px-4 py-3.5',
    href && 'surface-lift',
  );

  return href ? (
    <Link href={href} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
