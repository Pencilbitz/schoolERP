import { Coins, Layers, TriangleAlert, Wallet } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { ClassHeadBook } from '@/features/fees/structure-book';
import { CategoryCard, ViewSwitch } from '@/features/fees/structure-cards';
import { loadClassCategories } from '@/features/fees/structure-data';
import { LedgerFigure, LedgerScreen } from '@/features/fees/ui';
import { formatCurrency, formatNumber } from '@/lib/format';

export const metadata: Metadata = { title: 'Fee structure' };

/**
 * Level two: one class, priced once per category.
 *
 * ── What three cards left inside ──────────────────────────────────────────
 * A card per category carrying a ring and an annual total, on a page with room
 * for twenty. Which states the ANSWER — ₹25,800 for General — and hides
 * everything that produced it. The two questions a bursar opens a class with
 * are "is the concession the one we agreed" and "which line is different", and
 * both are about the heads: General tuition at ₹12,000 against RTE tuition at
 * ₹2,000 is the fact, and no arrangement of three totals can show it.
 *
 * So the heads are on the card now, each with its own figure, and the card
 * foots them. For the reader who wants the comparison rather than the list, the
 * table view rules the whole class out at once — a row per head, a column per
 * category — which is the document a school actually publishes, and the first
 * time this product has been able to draw it.
 */
export default async function ClassStructurePage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { classId } = await params;
  const { view } = await searchParams;
  const asTable = view === 'table';

  const { klass, categories, rows, heads, canEdit } = await loadClassCategories(classId);

  if (!klass) notFound();

  const priced = categories.reduce((total, category) => total + category.priced, 0);
  const possible = categories.reduce((total, category) => total + category.heads, 0);
  const unpriced = categories.reduce((total, category) => total + category.unpriced, 0);
  const finished = categories.filter(
    (category) => category.heads > 0 && category.priced === category.heads,
  );

  // The spread across this class's categories, and what sits at the top of it.
  // Only priced categories join: an unfinished one totals zero, and a range
  // whose floor is not a price anybody set is worse than no range.
  const totals = categories.filter((category) => category.perAnnum > 0);
  const dearest = totals.reduce<(typeof totals)[number] | null>(
    (top, category) => (top && top.perAnnum >= category.perAnnum ? top : category),
    null,
  );
  const cheapest = totals.reduce<(typeof totals)[number] | null>(
    (low, category) => (low && low.perAnnum <= category.perAnnum ? low : category),
    null,
  );

  return (
    <LedgerScreen
      eyebrow="Fees"
      title={klass.name}
      description="See the price of each fee for every category in this class."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fee structure', href: '/fees/structures' },
        { label: klass.name },
      ]}
      banner={
        // A class with categories but no heads is the state that reads as
        // "0% priced" on every card while nothing on this screen can fix it.
        categories.length > 0 && heads === 0 ? (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-card border border-warning/50 bg-warning-subtle px-4 py-3.5">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/20 text-warning-strong"
              aria-hidden
            >
              <TriangleAlert className="size-4.5" />
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-semibold text-warning-strong">
                No fee heads reach {klass.name}
              </p>
              <p className="text-sm text-warning-strong/85">
                Set a price for each fee in the category. Link a fee to this class to start.
              </p>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/fees/types">Map fee heads</Link>
            </Button>
          </div>
        ) : null
      }
      className="space-y-5"
    >
      {categories.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No categories mapped to this class"
          description="Go to Fee categories and link a category to this class. Then come back to set its prices."
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/fees/categories">Go to fee categories</Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <LedgerFigure
              icon={Layers}
              tone="primary"
              value={formatNumber(categories.length)}
              label={categories.length === 1 ? 'Category offered' : 'Categories offered'}
              hint={
                finished.length === categories.length
                  ? 'Every price list is finished'
                  : `${formatNumber(finished.length)} finished, ${formatNumber(categories.length - finished.length)} open`
              }
              href="/fees/categories"
            />
            <LedgerFigure
              icon={Coins}
              tone={possible > 0 && priced < possible ? 'warning' : 'success'}
              value={possible === 0 ? '—' : `${formatNumber(priced)} of ${formatNumber(possible)}`}
              label="Prices set"
              hint={
                possible === 0
                  ? 'No head applies to these categories'
                  : priced >= possible
                    ? 'Every head carries a price'
                    : `${formatNumber(possible - priced)} left to price`
              }
            />
            <LedgerFigure
              icon={TriangleAlert}
              tone={unpriced > 0 ? 'warning' : 'success'}
              value={formatNumber(unpriced)}
              label="Charged, worth nothing"
              hint={
                unpriced > 0 ? 'Switched on, never priced' : 'Every charged head carries an amount'
              }
            />
            <LedgerFigure
              icon={Wallet}
              tone="info"
              value={dearest ? formatCurrency(dearest.perAnnum) : '—'}
              label="Dearest category"
              hint={
                !dearest || !cheapest
                  ? 'Nothing priced yet'
                  : dearest.id === cheapest.id
                    ? `${dearest.name} — the only one priced`
                    : `${dearest.name}, against ${formatCurrency(cheapest.perAnnum)} for ${cheapest.name}`
              }
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight">
                {asTable ? 'Every head, side by side' : `What ${klass.name} pays`}
              </h2>
              <p className="text-sm text-muted-foreground">
                {asTable
                  ? 'A row per head, a column per category — the price list as a school publishes it.'
                  : 'One card per category, with the heads that make up its total.'}
              </p>
            </div>
            <ViewSwitch base={`/fees/structures/${klass.id}`} table={asTable} />
          </div>

          {rows.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="No head applies to these categories"
              description="Go to Fee types and link a fee to this class. Choose a fee that can be used in this category. Then come back to set the price."
              action={
                <Button asChild size="sm" variant="outline">
                  <Link href="/fees/types">Go to fee types</Link>
                </Button>
              }
            />
          ) : asTable ? (
            <ClassHeadBook classId={klass.id} categories={categories} rows={rows} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
              {categories.map((category) => (
                <CategoryCard
                  key={category.id}
                  classId={klass.id}
                  category={category}
                  rows={rows}
                  canEdit={canEdit}
                />
              ))}
            </div>
          )}
        </>
      )}
    </LedgerScreen>
  );
}
