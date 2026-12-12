import { Coins, Layers, TriangleAlert, Wallet, Wand2 } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { ClassPriceBook } from '@/features/fees/structure-book';
import { ClassCard, SetupPath, ViewSwitch } from '@/features/fees/structure-cards';
import { loadStructureOverview } from '@/features/fees/structure-data';
import { LedgerFigure, LedgerScreen } from '@/features/fees/ui';
import { formatCurrency, formatNumber } from '@/lib/format';

export const metadata: Metadata = { title: 'Fee structures' };

/**
 * Level one: the school's price book.
 *
 * ── The three things this screen has to do, in order ──────────────────────
 * Tell somebody what to do next. Show them each class in a shape they can act
 * on. And let them compare, once there is something to compare.
 *
 * It used to do only the third, badly. A grid of cards carrying a ring and a
 * range — "₹2,800 – ₹25,800" being three separate price lists flattened into a
 * number that is none of them — and no word anywhere about why a class read 0%
 * or which screen would fix it. A fee structure only exists where four separate
 * things line up, three of which live elsewhere, so "nothing is priced" was
 * usually nobody's fault and nobody's fix.
 *
 * So the setup path comes first and says those four out loud, ending on ONE
 * sentence naming the next job and the button that does it. The class cards
 * follow, each listing its categories with their money and their state, each
 * row its own link into that price list. And the ruled grid — the thing that
 * answers "is General the same in Grade 4 as in Grade 5" — is a view you switch
 * to, kept in the URL so a shared link opens where the sender was.
 */
export default async function FeeStructuresPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const { view } = await searchParams;
  const asTable = view === 'table';

  const { classes, columns, plans, sessionName, canEdit } = await loadStructureOverview();

  const priced = classes.reduce((total, klass) => total + klass.priced, 0);
  const possible = classes.reduce((total, klass) => total + klass.possible, 0);
  const unpriced = classes.reduce((total, klass) => total + klass.unpriced, 0);
  const complete = classes.filter((klass) => klass.possible > 0 && klass.priced === klass.possible);
  // A class nobody can price yet — the categories or the heads have not been
  // mapped to it. Counted apart from the unpriced, because the two need
  // different screens to fix.
  const blocked = classes.filter((klass) => klass.possible === 0);
  const workable = classes.length - blocked.length;

  /**
   * The dearest price list in the school, and which cell it is.
   *
   * Not the dearest CLASS: a class does not have one fee, it has one per
   * category, and the figure a parent is quoted is always a cell. Naming the
   * pair makes the tile a fact somebody can go and check rather than a number
   * with no address.
   */
  let dearest: { amount: number; klass: string; category: string } | null = null;
  for (const klass of classes) {
    klass.cells.forEach((cell, index) => {
      if (!cell.offered || cell.perAnnum <= (dearest?.amount ?? 0)) return;
      dearest = { amount: cell.perAnnum, klass: klass.name, category: columns[index].name };
    });
  }
  const top = dearest as { amount: number; klass: string; category: string } | null;

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Fee structure"
      description={`Review class prices${sessionName ? ` for ${sessionName}` : ''} by student fee category.`}
      help={[
        'Open a class to review prices by student fee category.',
        'Use Build price lists to set the charges for a class and category.',
        'Set up fee categories and fee types before building a price list.',
      ]}
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Fee structure' }]}
      actions={
        canEdit &&
        classes.length > 0 && (
          <Button asChild size="sm">
            <Link href="/fees/structures/build">
              <Wand2 className="size-4" aria-hidden />
              Build price lists
            </Link>
          </Button>
        )
      }
      className="space-y-5"
    >
      {classes.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No classes in this academic year"
          description="Add classes for this school year under Settings. Link fee categories and fee types to each class before you set prices."
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/settings/classes">Go to classes</Link>
            </Button>
          }
        />
      ) : (
        <>
          {/* Where the reader is in the setup, and the single next thing to do.
              This replaces both the old three-step strip and the warning banner
              above it — those said what was wrong in two places and what to do
              about it in neither. */}
          <SetupPath
            sessionName={sessionName}
            classes={classes}
            columns={columns}
            plans={plans}
            canEdit={canEdit}
          />

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <LedgerFigure
              icon={Layers}
              tone="primary"
              value={formatNumber(classes.length)}
              label={classes.length === 1 ? 'Class this session' : 'Classes this session'}
              hint={
                blocked.length === 0
                  ? 'Every class has a price list to fill'
                  : `${formatNumber(workable)} can be priced, ${formatNumber(blocked.length)} cannot`
              }
            />
            <LedgerFigure
              icon={Coins}
              tone={possible > 0 && priced < possible ? 'warning' : 'success'}
              value={possible === 0 ? '—' : `${formatNumber(priced)} of ${formatNumber(possible)}`}
              label="Prices set"
              hint={
                possible === 0
                  ? 'Nothing can be priced yet'
                  : priced >= possible
                    ? `All ${formatNumber(complete.length)} classes finished`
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
              value={top ? formatCurrency(top.amount) : '—'}
              label="Dearest price list"
              hint={top ? `${top.klass} · ${top.category}` : 'Nothing priced yet'}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <h2 className="text-base font-semibold tracking-tight">
                {asTable ? 'Every class, side by side' : 'Your classes'}
              </h2>
              <p className="text-sm text-muted-foreground">
                {asTable
                  ? 'One row per class, one column per category — the foot states each spread across the school.'
                  : 'Open a category on any card to price its heads.'}
              </p>
            </div>
            <ViewSwitch base="/fees/structures" table={asTable} />
          </div>

          {asTable ? (
            <ClassPriceBook classes={classes} columns={columns} />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
              {classes.map((klass) => (
                <ClassCard key={klass.id} klass={klass} columns={columns} />
              ))}
            </div>
          )}
        </>
      )}
    </LedgerScreen>
  );
}
