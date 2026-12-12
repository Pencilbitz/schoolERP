import Link from 'next/link';
import type { ReactNode } from 'react';

import { FEE_RAIL, FEE_TILE, FEE_WASH, displayFeeColour, tileInitials } from '@/features/fees/colour';
import { FEE_NATURE_LABELS } from '@/features/fees/schema';
import type {
  CategoryColumn,
  CategorySummary,
  ClassSummary,
  HeadRow,
  StructureCell,
} from '@/features/fees/structure-data';
import { formatCurrency, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The price book — a fee structure drawn the way a school publishes one.
 *
 * ── The comparison three screens of cards could not make ──────────────────
 * Pricing is a drill-down: class, then category, then head. That is the right
 * shape for TYPING a price and the wrong shape for every question asked of a
 * finished price list, all of which are comparisons across a level. Is General
 * the same in Grade 4 as in Grade 5? Is the RTE concession the one we agreed?
 * Which class is the odd one out? Each of those used to mean opening two or
 * three screens and holding a figure in your head between them, because no
 * screen in the product ever put two price lists side by side.
 *
 * A grid does. Rows are the thing being priced and columns are the categories,
 * in the same order on every row, so the eye runs DOWN a column and the odd one
 * out surfaces without anybody reading a number twice.
 *
 * ── The four states a cell has, and why a zero is not one of them ──────────
 * Not offered — the category was never mapped to this class, so there is no
 * price list here and nothing is outstanding. Nothing to price — offered, but
 * no head reaches it. Not priced — a real, empty price list, which is work.
 * And a figure. A cell that printed `₹0.00` for the first three would be a
 * perfectly legible claim that this class is charged nothing, which is the one
 * thing none of them mean.
 *
 * Everything here is a server component: a grid of links and figures has no
 * state, and the drill-down screens that render it fetch in one place.
 */

/** A cell's verdict, so the table and the phone list can never disagree. */
type CellState = 'unoffered' | 'headless' | 'unpriced' | 'partial' | 'complete';

function stateOf(cell: StructureCell): CellState {
  if (!cell.offered) return 'unoffered';
  if (cell.heads === 0) return 'headless';
  if (cell.priced === 0) return 'unpriced';
  return cell.priced === cell.heads ? 'complete' : 'partial';
}

/**
 * One cell's figure and its qualification.
 *
 * The count under the money is what stops a half-finished list reading as a
 * price: ₹12,000 out of three heads priced and ₹12,000 out of nine are
 * different claims, and only the second is the class's fee.
 */
function CellBody({ cell }: { cell: StructureCell }) {
  const state = stateOf(cell);

  if (state === 'unoffered') {
    return <span className="text-sm text-muted-foreground/45">Not offered</span>;
  }

  if (state === 'headless') {
    return <span className="text-sm text-warning-strong">No heads</span>;
  }

  return (
    <>
      <span
        className={cn(
          'block text-sm font-semibold tabular-nums',
          state === 'unpriced' && 'font-normal text-muted-foreground',
        )}
      >
        {state === 'unpriced' ? 'Not priced' : formatCurrency(cell.perAnnum)}
      </span>
      <span
        className={cn(
          'mt-0.5 block text-[0.7rem] leading-tight',
          cell.unpriced > 0
            ? 'font-medium text-warning-strong'
            : state === 'complete'
              ? 'text-success-strong'
              : 'text-muted-foreground',
        )}
      >
        {cell.unpriced > 0
          ? `${formatNumber(cell.unpriced)} on, unpriced`
          : state === 'complete'
            ? `All ${formatNumber(cell.heads)} priced`
            : `${formatNumber(cell.priced)} of ${formatNumber(cell.heads)} priced`}
      </span>
    </>
  );
}

/** The tint a cell carries — never the only signal; every cell also has words. */
function cellTone(state: CellState, silent: boolean): string {
  if (state === 'unoffered') return 'bg-muted/20';
  if (silent || state === 'headless') return 'bg-warning-subtle/45';
  if (state === 'complete') return 'bg-success-subtle/35';
  return '';
}

/** The coloured chip a category is recognised by, at the size a table head wants. */
function CategoryChip({ column, size = 'sm' }: { column: CategoryColumn; size?: 'sm' | 'md' }) {
  const colour = displayFeeColour(column.colour, column.name);
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center rounded font-semibold tracking-wide',
        size === 'sm' ? 'size-6 text-[0.6rem]' : 'size-8 rounded-lg text-xs',
        FEE_TILE[colour] ?? FEE_TILE.sky,
      )}
      aria-hidden
    >
      {tileInitials(column.code, column.name)}
    </span>
  );
}

/* ------------------------------------------------------------------------- */
/* Level one: every class, priced across every category                       */
/* ------------------------------------------------------------------------- */

/**
 * The school's whole price book: a row per class, a column per category.
 *
 * Every money cell is a link straight into that class's price list for that
 * category — the screen the reader wanted, reached in one click rather than the
 * two the drill-down charges. The class name still goes to the middle screen,
 * which is the only thing that screen was ever for.
 */
export function ClassPriceBook({
  classes,
  columns,
}: {
  classes: ClassSummary[];
  columns: CategoryColumn[];
}) {
  const ranges = columns.map((column, index) => {
    const totals = classes
      .map((klass) => klass.cells[index])
      .filter((cell) => cell?.offered && cell.perAnnum > 0)
      .map((cell) => cell.perAnnum);
    return { min: Math.min(...totals), max: Math.max(...totals), count: totals.length };
  });

  return (
    <>
      {/* Ruled like the rest of the fee module: a caption strip in small
          uppercase rather than a table head in body type, and figures right
          under figures. Sideways scroll rather than a crushed money column —
          a price you cannot read is worse than one you scroll to. */}
      <div className="hidden overflow-hidden rounded-card border border-border md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm">
            <thead className="border-b border-border bg-surface">
              <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:align-bottom [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                <th className="min-w-[11rem]">Class</th>
                {columns.map((column) => (
                  <th key={column.id} className="min-w-[9.5rem] text-right">
                    <span className="flex items-center justify-end gap-2">
                      <span className="truncate normal-case">{column.name}</span>
                      <CategoryChip column={column} />
                    </span>
                  </th>
                ))}
                <th className="w-40">Priced</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-border">
              {classes.map((klass) => (
                <ClassRow key={klass.id} klass={klass} columns={columns} />
              ))}
            </tbody>

            {/* What the column says as a column. Summing annual totals down a
                category would be a figure no child is ever charged; the SPREAD
                is the check a bursar actually runs — one range per category,
                and a single figure where every class agrees. */}
            <tfoot className="border-t border-border bg-surface">
              <tr className="[&>td]:px-4 [&>td]:py-3">
                <td className="text-[0.65rem] font-semibold tracking-[0.1em] text-surface-foreground uppercase">
                  Across classes
                </td>
                {ranges.map((range, index) => (
                  <td key={columns[index].id} className="text-right">
                    {range.count === 0 ? (
                      <span className="text-xs text-muted-foreground">Nothing priced</span>
                    ) : (
                      <>
                        <span className="block text-sm font-semibold tabular-nums">
                          {range.min === range.max
                            ? formatCurrency(range.max)
                            : `${formatCurrency(range.min)} – ${formatCurrency(range.max)}`}
                        </span>
                        <span className="mt-0.5 block text-[0.7rem] text-muted-foreground">
                          {range.min === range.max
                            ? `Same in all ${formatNumber(range.count)}`
                            : `Across ${formatNumber(range.count)} classes`}
                        </span>
                      </>
                    )}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* The same book on a phone. A ten-column grid does not survive 390px,
          and a table that scrolls sideways under a thumb hides the column
          heading that said which category the figure belongs to. */}
      <ul className="space-y-3 md:hidden">
        {classes.map((klass) => (
          <li key={klass.id} className="overflow-hidden rounded-card border border-border bg-card">
            <div className="flex items-center gap-3 border-b border-border bg-surface px-4 py-3">
              <div className="min-w-0 flex-1">
                <Link
                  href={`/fees/structures/${klass.id}`}
                  className="block truncate font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {klass.name}
                </Link>
                <p className="truncate text-xs text-muted-foreground">
                  {describeProgress(klass)}
                </p>
              </div>
              <ProgressPill klass={klass} />
            </div>

            {klass.possible === 0 ? (
              <p className="px-4 py-3 text-sm text-warning-strong">{blockerFor(klass)}</p>
            ) : (
              <ul className="divide-y divide-border">
                {columns.map((column, index) => {
                  const cell = klass.cells[index];
                  if (!cell?.offered) return null;
                  return (
                    <li key={column.id}>
                      <Link
                        href={`/fees/structures/${klass.id}/${column.id}`}
                        className="flex items-center gap-3 px-4 py-2.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <CategoryChip column={column} />
                        <span className="min-w-0 flex-1 truncate text-sm">{column.name}</span>
                        <span className="shrink-0 text-right">
                          <CellBody cell={cell} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function ClassRow({ klass, columns }: { klass: ClassSummary; columns: CategoryColumn[] }) {
  const blocked = klass.possible === 0;

  return (
    <tr className={cn('transition-colors hover:bg-accent/25', blocked && 'bg-warning-subtle/25')}>
      <td className="px-4 py-3">
        <Link
          href={`/fees/structures/${klass.id}`}
          className="block rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="block truncate font-medium">{klass.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {formatNumber(klass.categories)} {klass.categories === 1 ? 'category' : 'categories'} ·{' '}
            {formatNumber(klass.heads)} {klass.heads === 1 ? 'head' : 'heads'}
          </span>
        </Link>
      </td>

      {blocked ? (
        /* One sentence across the row rather than a line of identical dashes.
           Nothing is outstanding on this class — the fix is on another screen
           entirely, and naming which one is the only useful thing a row can
           say here. */
        <td colSpan={columns.length} className="px-4 py-3 text-sm text-warning-strong">
          {blockerFor(klass)}
        </td>
      ) : (
        columns.map((column, index) => {
          const cell = klass.cells[index];
          const state = stateOf(cell);
          const tone = cellTone(state, cell.unpriced > 0);

          return (
            <td key={column.id} className={cn('p-0 text-right', tone)}>
              {state === 'unoffered' ? (
                <span className="block px-4 py-3">
                  <CellBody cell={cell} />
                </span>
              ) : (
                <Link
                  href={`/fees/structures/${klass.id}/${column.id}`}
                  aria-label={`${klass.name}, ${column.name}`}
                  className="block px-4 py-3 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
                >
                  <CellBody cell={cell} />
                </Link>
              )}
            </td>
          );
        })
      )}

      <td className="px-4 py-3">
        <ProgressBar klass={klass} />
      </td>
    </tr>
  );
}

/** Why a class cannot be priced, named precisely — "nothing mapped" would send
    a reader to two screens to find out which of them is empty. */
function blockerFor(klass: ClassSummary): string {
  if (klass.categories === 0 && klass.heads === 0) return 'No categories or heads mapped yet';
  if (klass.categories === 0) return 'No category is offered to this class';
  if (klass.heads === 0) return 'No fee head reaches this class';
  return 'No head applies to the categories offered here';
}

function describeProgress(klass: ClassSummary): string {
  if (klass.possible === 0) return 'Nothing to price';
  if (klass.priced === 0) return `Nothing priced of ${formatNumber(klass.possible)}`;
  if (klass.priced === klass.possible) return 'Fully priced';
  return `${formatNumber(klass.priced)} of ${formatNumber(klass.possible)} prices set`;
}

/**
 * How far this class has been priced, as a bar rather than a ring.
 *
 * A ring is right on a card in a grid, where a column of bars would read as a
 * table nobody aligned. In an actual table it is the reverse: the bars line up,
 * and a short one is visible down a column of seven without reading a single
 * percentage.
 */
function ProgressBar({ klass }: { klass: ClassSummary }) {
  const percent = Math.round(klass.percent);
  const blocked = klass.possible === 0;
  const done = !blocked && klass.priced === klass.possible;

  // Nothing to price is not nought per cent. A track drawn at zero is a claim
  // that work is outstanding here, and the row's own sentence already says the
  // opposite — that the fix is on another screen entirely.
  if (blocked) {
    return <span className="text-xs text-muted-foreground">Nothing to price</span>;
  }

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span
          className={cn(
            'text-xs tabular-nums',
            done ? 'font-medium text-success-strong' : 'text-muted-foreground',
          )}
        >
          {`${formatNumber(klass.priced)} / ${formatNumber(klass.possible)}`}
        </span>
        <span className="text-xs font-semibold tabular-nums">{`${percent}%`}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className={cn(
            'h-full rounded-full',
            done ? 'bg-success' : percent === 0 ? 'bg-transparent' : 'bg-primary',
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
      {klass.unpriced > 0 && (
        <p className="text-[0.7rem] leading-tight text-warning-strong">
          {formatNumber(klass.unpriced)} on, unpriced
        </p>
      )}
    </div>
  );
}

/** The same figure at the size a phone card's corner allows. */
function ProgressPill({ klass }: { klass: ClassSummary }) {
  const percent = Math.round(klass.percent);
  const done = klass.possible > 0 && klass.priced === klass.possible;

  return (
    <span
      className={cn(
        'shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums',
        klass.possible === 0
          ? 'border-warning/50 bg-warning-subtle text-warning-strong'
          : done
            ? 'border-success/45 bg-success-subtle text-success-strong'
            : 'border-border text-muted-foreground',
      )}
    >
      {klass.possible === 0 ? 'Blocked' : `${percent}%`}
    </span>
  );
}

/* ------------------------------------------------------------------------- */
/* Level two: one class, every head priced across its categories              */
/* ------------------------------------------------------------------------- */

/**
 * One class's price list in full: a row per head, a column per category.
 *
 * This is the document a school publishes and the one the product could not
 * draw. The figure for one head in one category was three clicks deep, so
 * checking that the RTE line is the concession somebody agreed meant opening
 * two screens and remembering a number in between.
 *
 * The foot carries each category's annual total, which is the only figure a
 * parent is ever quoted — and the column it foots is the one that produced it.
 */
export function ClassHeadBook({
  classId,
  categories,
  rows,
}: {
  classId: string;
  categories: CategorySummary[];
  rows: HeadRow[];
}) {
  return (
    <>
      <div className="hidden overflow-hidden rounded-card border border-border md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[42rem] text-sm">
            <thead className="border-b border-border bg-surface">
              <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:align-bottom">
                <th className="min-w-[13rem] text-[0.65rem] font-semibold tracking-[0.1em] text-surface-foreground uppercase">
                  Fee head
                </th>
                {categories.map((category) => (
                  <th key={category.id} className="min-w-[10rem]">
                    {/* The column head IS the way into that price list — a
                        table whose only door is a cell makes somebody hunt for
                        a priced row before they can open an empty column. */}
                    <Link
                      href={`/fees/structures/${classId}/${category.id}`}
                      className="flex items-center gap-2 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <CategoryChip
                        column={{
                          id: category.id,
                          name: category.name,
                          code: category.code,
                          colour: category.colour,
                        }}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">
                          {category.name}
                        </span>
                        <span
                          className={cn(
                            'block truncate text-[0.7rem] font-normal',
                            category.unpriced > 0
                              ? 'text-warning-strong'
                              : category.heads > 0 && category.priced === category.heads
                                ? 'text-success-strong'
                                : 'text-muted-foreground',
                          )}
                        >
                          {category.heads === 0
                            ? 'No heads apply'
                            : category.unpriced > 0
                              ? `${formatNumber(category.unpriced)} on, unpriced`
                              : `${formatNumber(category.priced)} of ${formatNumber(category.heads)} priced`}
                        </span>
                      </span>
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-border">
              {rows.map((row) => {
                const colour = displayFeeColour(row.feeType.colour, row.feeType.name);
                return (
                  <tr key={row.feeType.id} className="transition-colors hover:bg-accent/25">
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-3">
                        <span
                          className={cn(
                            'flex size-7 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-semibold',
                            FEE_TILE[colour] ?? FEE_TILE.sky,
                          )}
                          aria-hidden
                        >
                          {tileInitials(row.feeType.code, row.feeType.name)}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{row.feeType.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {FEE_NATURE_LABELS[row.feeType.nature]}
                          </span>
                        </span>
                      </span>
                    </td>

                    {row.cells.map((cell) => (
                      <td
                        key={cell.categoryId}
                        className={cn(
                          'px-4 py-3 text-right',
                          cell.applies && cell.on && cell.amount === 0 && 'bg-warning-subtle/45',
                        )}
                      >
                        <HeadCell cell={cell} />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>

            <tfoot className="border-t border-border bg-surface">
              <tr className="[&>td]:px-4 [&>td]:py-3">
                <td className="text-[0.65rem] font-semibold tracking-[0.1em] text-surface-foreground uppercase">
                  Total per annum
                </td>
                {categories.map((category) => (
                  <td key={category.id} className="text-right">
                    <span
                      className={cn(
                        'text-base font-semibold tabular-nums',
                        category.perAnnum === 0 && 'text-sm font-normal text-muted-foreground',
                      )}
                    >
                      {category.perAnnum === 0
                        ? 'Not priced'
                        : formatCurrency(category.perAnnum)}
                    </span>
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* On a phone the book turns by category rather than by head: a parent's
          bill is one category, so that is the page somebody actually reads. */}
      <ul className="space-y-3 md:hidden">
        {categories.map((category) => {
          const colour = displayFeeColour(category.colour, category.name);
          return (
            <li
              key={category.id}
              className="relative overflow-hidden rounded-card border border-border bg-card pl-1.5"
            >
              <span
                className={cn('absolute inset-y-0 left-0 w-1.5', FEE_RAIL[colour] ?? FEE_RAIL.sky)}
                aria-hidden
              />
              <Link
                href={`/fees/structures/${classId}/${category.id}`}
                className={cn(
                  'flex items-center gap-3 border-b border-border px-4 py-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  FEE_WASH[colour] ?? FEE_WASH.sky,
                )}
              >
                <CategoryChip
                  column={{
                    id: category.id,
                    name: category.name,
                    code: category.code,
                    colour: category.colour,
                  }}
                  size="md"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{category.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {category.heads === 0
                      ? 'No heads apply'
                      : `${formatNumber(category.priced)} of ${formatNumber(category.heads)} priced`}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums">
                  {category.perAnnum === 0 ? '—' : formatCurrency(category.perAnnum)}
                </span>
              </Link>

              <ul className="divide-y divide-border">
                {rows.map((row) => {
                  const cell = row.cells.find((item) => item.categoryId === category.id);
                  if (!cell?.applies) return null;
                  return (
                    <li
                      key={row.feeType.id}
                      className="flex items-baseline justify-between gap-3 px-4 py-2"
                    >
                      <span className="min-w-0 truncate text-sm">{row.feeType.name}</span>
                      <span className="shrink-0 text-right">
                        <HeadCell cell={cell} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/**
 * One head, in one category.
 *
 * Four answers and none of them a zero: this head is not charged here, it does
 * not apply here at all, it is charged and nobody priced it, or it costs this.
 * Only the third is a mistake, and it is the one drawn loudest.
 */
function HeadCell({ cell }: { cell: HeadRow['cells'][number] }): ReactNode {
  if (!cell.applies) {
    return <span className="text-xs text-muted-foreground/45">Not offered</span>;
  }
  if (!cell.on) {
    return <span className="text-sm text-muted-foreground">Off</span>;
  }
  if (cell.amount === 0) {
    return <span className="text-sm font-semibold text-warning-strong">Not priced</span>;
  }
  return (
    <>
      <span className="block text-sm font-medium tabular-nums">
        {formatCurrency(cell.amount)}
      </span>
      {cell.installments > 0 && (
        <span className="mt-0.5 block text-[0.7rem] text-muted-foreground">
          {formatNumber(cell.installments)}{' '}
          {cell.installments === 1 ? 'instalment' : 'instalments'}
        </span>
      )}
    </>
  );
}
