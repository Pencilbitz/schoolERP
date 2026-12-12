'use client';

import {
  BadgeCheck,
  FileClock,
  Landmark,
  LayoutTemplate,
  Receipt,
  ScrollText,
  Undo2,
} from '@/components/icon-set';
import Link from 'next/link';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { TemplateSeriesPanel, type SequenceUsage } from '@/features/fees/numbering-manager';
import { feePrintableHref } from '@/features/fees/printables';
import { SERIES_TOKENS } from '@/features/numbering/catalogue';
import type { SeriesRun, SeriesState, TargetOption } from '@/features/numbering/queries';
import {
  NumberAnatomy,
  SeriesPanel,
  SeriesRailEntry,
  type DocStyle,
} from '@/features/numbering/series-panel';
import { cn } from '@/lib/utils';

/**
 * Fee autonumbering — every number a fee document carries, on one screen.
 *
 * ── What this screen used to be ─────────────────────────────────────────────
 * A list of receipt series, and nothing else. That was honest when a receipt
 * was the only fee document with a counter of its own, and it stopped being
 * honest at 0093 and 0094: a challan has its own book, a refund voucher no
 * longer takes numbers out of the receipt run, and the two fee certificates are
 * filed in two registers because the office keeps them apart. A school that
 * came here asking "what will our paid fee certificate be numbered" was told
 * about receipts and sent to a settings screen listing nineteen documents,
 * fourteen of which have nothing to do with money.
 *
 * ── Why it is drawn by the numbering module ─────────────────────────────────
 * The rail, the panel and the run editor are `@/features/numbering`'s, not this
 * module's. A fee series and an admission series are the same row in the same
 * table, saved by the same action under the same guard; two screens drawing
 * them two ways would be two places to fix a wording, and — where the editor is
 * concerned — two forms drifting apart over a table where drift means a number
 * issued twice. What is local to fees is the list of documents, their colours,
 * and the panel below that belongs to no document type at all.
 *
 * ── The two mechanisms, and which wins ──────────────────────────────────────
 * A receipt can be numbered two ways: from the fee receipt series here, or from
 * a series named by the receipt DESIGN it is printed on. The design wins. That
 * is not obvious and it is not derivable from either list, so it is said on the
 * rail entry, on the receipt panel and on the design panel — the three places
 * somebody could be standing when the question occurs to them.
 */

/**
 * A colour and an icon per fee document.
 *
 * Written out as whole class strings because Tailwind scans source text: a
 * class assembled at runtime is a class that was never generated. Taken from
 * the chart ramp rather than the status colours — these are documents, not
 * states, and nothing here is good or bad.
 */
const DOC_STYLE: Record<string, DocStyle> = {
  receipt: { icon: Receipt, tile: 'bg-chart-1/15 text-chart-1', bar: 'bg-chart-1' },
  challan: { icon: ScrollText, tile: 'bg-chart-3/15 text-chart-3', bar: 'bg-chart-3' },
  fee_paid_certificate: { icon: BadgeCheck, tile: 'bg-chart-2/20 text-chart-2', bar: 'bg-chart-2' },
  fee_due_certificate: { icon: FileClock, tile: 'bg-chart-4/15 text-chart-4', bar: 'bg-chart-4' },
  refund: { icon: Undo2, tile: 'bg-chart-5/15 text-chart-5', bar: 'bg-chart-5' },
  /* A bank, not a piece of paper: the reconciliation number is the only entry
     here that numbers an instrument the school is holding rather than a
     document it issues. */
  reconciliation: { icon: Landmark, tile: 'bg-chart-2/15 text-chart-2', bar: 'bg-chart-2' },
  designs: { icon: LayoutTemplate, tile: 'bg-chart-6/15 text-chart-6', bar: 'bg-chart-6' },
};

const DESIGNS = 'designs';

/** The tokens worth offering on a fee number. `{dept}` belongs to staff letters. */
const FEE_TOKENS = SERIES_TOKENS.filter((token) => token.token !== '{dept}');

export function FeeNumberingWorkbench({
  series,
  targetOptions,
  sessionToken,
  sequences,
  canEditSeries,
  canEditSequences,
  canViewSeries,
}: {
  /** The fee documents, in the order the office meets them. */
  series: SeriesState[];
  targetOptions: TargetOption[];
  /** The academic session `{session}` stands for right now. */
  sessionToken: string;
  /** The receipt series that belong to a design — the older mechanism. */
  sequences: SequenceUsage[];
  /** Series live under the `settings` grant; the design series under `fees`. */
  canEditSeries: boolean;
  canEditSequences: boolean;
  canViewSeries: boolean;
}) {
  const [active, setActive] = useState<string>(series[0]?.definition.key ?? DESIGNS);

  const current = series.find((entry) => entry.definition.key === active) ?? null;

  return (
    <div className="space-y-3">
      <NumberAnatomy sessionToken={sessionToken} prefix="RCP" tokens={FEE_TOKENS} />

      {!canViewSeries && (
        <p className="rounded-md border border-l-2 border-l-info bg-info-subtle/50 px-3 py-2 text-xs text-info-strong">
          The fee receipt, challan, refund and certificate series are kept with the
          school&rsquo;s other numbering, and need the Settings permission to
          read. What is below is the receipt series each design carries, which
          belongs to Fees.
        </p>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        {/* `top-16` and not `top-0`: the app header is sticky and 3.5rem tall,
            so a rail stuck any higher slides under it. Six entries fit a laptop
            viewport, so this one does not need its own scroll. */}
        <nav
          aria-label="Fee documents"
          className="flex gap-2 overflow-x-auto pb-1 lg:sticky lg:top-16 lg:flex-col lg:gap-1.5 lg:overflow-visible lg:pb-0"
        >
          {series.map((entry) => (
            <SeriesRailEntry
              key={entry.definition.key}
              style={DOC_STYLE[entry.definition.key] ?? DOC_STYLE.receipt}
              label={entry.definition.label}
              detail={countLabel(entry.runs)}
              preview={entry.runs.find((run) => run.name === null)?.preview ?? ''}
              active={active === entry.definition.key}
              onSelect={() => setActive(entry.definition.key)}
            />
          ))}

          <SeriesRailEntry
            style={DOC_STYLE[DESIGNS]}
            label="Receipt design series"
            detail={
              sequences.length === 0
                ? 'None — receipts use the series above'
                : `${sequences.length} series · overrides the receipt series`
            }
            preview={defaultSequencePreview(sequences)}
            active={active === DESIGNS}
            onSelect={() => setActive(DESIGNS)}
          />
        </nav>

        <div className="min-w-0">
          {current ? (
            <SeriesPanel
              key={current.definition.key}
              state={current}
              style={DOC_STYLE[current.definition.key] ?? DOC_STYLE.receipt}
              targetOptions={targetOptions}
              sessionToken={sessionToken}
              canEdit={canEditSeries}
              /* The catalogue's note is written for the screen that lists every
                 document in the ERP, and for a receipt it ends by sending the
                 reader "to Fees → Autonumbering" — which is this page. Said in
                 this screen's own words instead, with the panel it means one
                 click away. */
              note={
                current.definition.key === 'receipt' ? (
                  <p className="rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground">
                    A receipt printed on a design that names a series of its own is numbered from
                    that one instead of this book.{' '}
                    <button
                      type="button"
                      onClick={() => setActive(DESIGNS)}
                      className="underline underline-offset-4"
                    >
                      Open the design series
                    </button>
                    .
                  </p>
                ) : undefined
              }
            />
          ) : (
            <DesignSeriesPanel
              sequences={sequences}
              canEdit={canEditSequences}
              hasReceiptSeries={series.some((entry) => entry.definition.key === 'receipt')}
              onOpenReceipt={() => setActive('receipt')}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** How many books this document is kept in, said as a phrase rather than a count. */
function countLabel(runs: SeriesRun[]): string {
  const named = runs.filter((run) => run.name !== null).length;
  if (named === 0) return 'One book for the whole school';
  return `${named + 1} books — ${named} for particular classes, heads or designs`;
}

/** What a receipt printed on a design carrying no series of its own would get. */
function defaultSequencePreview(sequences: SequenceUsage[]): string {
  const fallback = sequences.find(
    (entry) => entry.sequence.is_default && !entry.sequence.archived_at,
  );
  if (!fallback) return '';
  const { prefix, next_number, padding } = fallback.sequence;
  return `${prefix}${String(next_number).padStart(padding, '0')}`;
}

/** The older, design-bound receipt series, framed against the one it overrides. */
function DesignSeriesPanel({
  sequences,
  canEdit,
  hasReceiptSeries,
  onOpenReceipt,
}: {
  sequences: SequenceUsage[];
  canEdit: boolean;
  hasReceiptSeries: boolean;
  onOpenReceipt: () => void;
}) {
  const style = DOC_STYLE[DESIGNS];
  const Icon = style.icon;

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className={cn('h-1 w-full', style.bar)} aria-hidden />

      <div className="flex items-start gap-2.5 border-b px-3.5 py-3">
        <span
          className={cn('flex size-9 shrink-0 items-center justify-center rounded-md', style.tile)}
          aria-hidden
        >
          <Icon className="size-4.5" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-[0.9375rem] leading-tight font-semibold">
            Receipt design series
            <Badge variant="outline">Wins over the receipt series</Badge>
          </p>
          <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
            A receipt design can name a series of its own, and a receipt printed on that
            design is numbered from it. Use these when the paper and the
            register go together. The senior wing prints its own receipt and
            keeps its own book.
          </p>
        </div>
      </div>

      <div className="space-y-2.5 p-3">
        <TemplateSeriesPanel sequences={sequences} canEdit={canEdit} />

        {hasReceiptSeries && (
          <p className="rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground">
            A receipt whose design names none of these is numbered from the{' '}
            <button type="button" onClick={onOpenReceipt} className="underline underline-offset-4">
              fee receipt series
            </button>
            . Point a design at one of these on{' '}
            <Link href={feePrintableHref('receipt')} className="underline underline-offset-4">
              the receipt designs screen
            </Link>
            .
          </p>
        )}
      </div>
    </Card>
  );
}
