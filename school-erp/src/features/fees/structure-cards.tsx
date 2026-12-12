import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  ArrowRight,
  CalendarClock,
  Check,
  Layers,
  LayoutGrid,
  Table2,
  TriangleAlert,
  Wand2,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { FEE_RAIL, FEE_TILE, FEE_WASH, displayFeeColour, tileInitials } from '@/features/fees/colour';
import { CompletionRing } from '@/features/fees/completion-ring';
import type {
  CategoryColumn,
  CategorySummary,
  ClassSummary,
  HeadRow,
  PlanSummary,
} from '@/features/fees/structure-data';
import { formatCurrency, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The faces of the fee structure — the cards a person reads, as opposed to the
 * grid a person compares.
 *
 * ── Why both, and why the card is the default ─────────────────────────────
 * The grid answers "is General the same in Grade 4 as in Grade 5", which is the
 * question somebody asks of a FINISHED price list. Nobody arrives with that
 * question on day one. They arrive with "what am I supposed to do here", and a
 * wall of ruled figures is the worst possible answer to it — every cell equally
 * loud, nothing saying which one is yours.
 *
 * So the default is a card per class: its name big enough to aim at, its state
 * in words, its categories listed with their money, and one button saying what
 * happens if you press it. The grid is a view you switch to, in the URL, when
 * you want to compare rather than to work.
 *
 * ── What makes a card here "attractive" ───────────────────────────────────
 * Not depth. `globals.css` reserves glass, blur and elevation for the
 * dashboards, and a register that borrows them stops the distinction meaning
 * anything. A work-screen card is rich in COLOUR and EDGE: a crown across the
 * top in its own tone, a wash behind the head band, a full-strength rail or
 * tile carrying the category's hue, a ruled foot of facts. That is the
 * vocabulary Fee types and Fee categories already wear, and these are their
 * neighbours.
 */

/* -------------------------------------------------------------------------- */
/* Where am I, and what do I do next                                          */
/* -------------------------------------------------------------------------- */

/**
 * The panel that answers "what am I supposed to do here".
 *
 * ── Why a screen needs this at all ────────────────────────────────────────
 * A fee structure only exists where four separate things line up: a category
 * reaches the class, a head reaches the class, a payment plan exists to hang
 * instalments on, and somebody has typed the money. Three of those live on
 * OTHER screens, and until now a school whose structure was empty was shown a
 * grid of zeroes and left to work out which of the four was missing — which is
 * why "0% priced" was so often nobody's fault and nobody's fix.
 *
 * So the four are stated in order, each either done or naming its own way out,
 * and the panel ends on a single sentence: the next thing to do, with the
 * button that does it. A school that reads one line and presses one button has
 * understood this module.
 */
export function SetupPath({
  sessionName,
  classes,
  columns,
  plans,
  canEdit,
}: {
  sessionName: string | null;
  classes: ClassSummary[];
  columns: CategoryColumn[];
  plans: PlanSummary[];
  canEdit: boolean;
}) {
  const priced = classes.reduce((total, klass) => total + klass.priced, 0);
  const possible = classes.reduce((total, klass) => total + klass.possible, 0);
  const percent = possible === 0 ? 0 : (priced / possible) * 100;

  const withCategory = classes.filter((klass) => klass.categories > 0).length;
  const withHeads = classes.filter((klass) => klass.heads > 0).length;
  const plan = [...plans].sort((a, b) => b.installments - a.installments)[0] ?? null;
  const usable = plans.filter((row) => row.installments > 0);

  /**
   * The first thing that is actually blocking, in the order it blocks.
   *
   * Never a list. A school told "map your categories, map your heads, create a
   * plan and then price 37 cells" reads four jobs and starts none; one told
   * "4 classes have no fee head — map them" does that one and comes back.
   */
  const next: { title: string; body: string; href: string; cta: string; tone: 'warn' | 'go' } =
    classes.length === 0
      ? {
          title: 'This academic year has no classes yet',
          body: 'A price list is built per class, so nothing here can start until the session has some.',
          href: '/settings/classes',
          cta: 'Add classes',
          tone: 'warn',
        }
      : withCategory < classes.length
        ? {
            title: `${formatNumber(classes.length - withCategory)} ${classes.length - withCategory === 1 ? 'class has' : 'classes have'} no fee category`,
            body: 'Every student is billed from a category, such as General, RTE or staff ward. A class with no category mapped to it cannot be priced at all.',
            href: '/fees/categories',
            cta: 'Map categories',
            tone: 'warn',
          }
        : withHeads < classes.length
          ? {
              title: `${formatNumber(classes.length - withHeads)} ${classes.length - withHeads === 1 ? 'class has' : 'classes have'} no fee head`,
              body: 'A price list is built fee head by fee head, such as tuition, transport and activity. Tick the classes each fee head is charged to, and they can then be priced here.',
              href: '/fees/types',
              cta: 'Map fee heads',
              tone: 'warn',
            }
          : usable.length === 0
            ? {
                title: 'There is no payment plan yet',
                body: 'Every amount is charged in an instalment, so an academic year with no schedule cannot hold any figures. Create one plan, either a term plan or a monthly one, and it serves the whole school.',
                href: '/fees/schedules',
                cta: 'Create a plan',
                tone: 'warn',
              }
            : priced === 0
              ? {
                  title: 'Ready to price',
                  body: `Everything is mapped. Give each head the annual figure your committee agreed and the builder divides it across ${plan?.name ?? 'your plan'} for every class at once.`,
                  href: '/fees/structures/build',
                  cta: 'Build price lists',
                  tone: 'go',
                }
              : priced < possible
                ? {
                    title: `${formatNumber(possible - priced)} ${possible - priced === 1 ? 'price is' : 'prices are'} still to set`,
                    body: 'Open any class below to price it head by head, or run the builder again to price several at once.',
                    href: '/fees/structures/build',
                    cta: 'Build the rest',
                    tone: 'go',
                  }
                : {
                    title: 'Every price is set',
                    body: 'The whole school is priced for this academic year. Open a class to change a figure, or switch to the table to compare one category across classes.',
                    href: '/fees/structures?view=table',
                    cta: 'Compare classes',
                    tone: 'go',
                  };

  return (
    <section className="surface-card overflow-hidden">
      {/* Inside the rounding rather than a `border-top`, which would square the
          card's two upper corners off. */}
      <div
        className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
        aria-hidden
      />

      <div className="flex flex-wrap items-center gap-4 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-4 sm:px-5">
        <span
          className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary"
          aria-hidden
        >
          <Layers className="size-5.5" />
        </span>

        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold tracking-tight">
            Fee setup{sessionName ? ` for ${sessionName}` : ''}
          </h2>
          <p className="text-sm text-muted-foreground">
            {possible === 0
              ? 'Nothing can be priced yet — the steps below say why.'
              : `${formatNumber(priced)} of ${formatNumber(possible)} prices set across ${formatNumber(classes.length)} ${classes.length === 1 ? 'class' : 'classes'}.`}
          </p>
        </div>

        <CompletionRing percent={percent} />
      </div>

      {/* The four things that have to line up, in the order they block. Ruled
          apart rather than spaced, because they are four readings of one state
          and a gap between them would read as four separate cards. */}
      <ol className="grid gap-px border-y border-border bg-border sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <PathStep
          n={1}
          label="Fee categories"
          done={withCategory === classes.length && classes.length > 0}
          value={
            columns.length === 0
              ? 'None offered'
              : `${formatNumber(columns.length)} in use`
          }
          hint={
            classes.length === 0
              ? 'No classes yet'
              : withCategory === classes.length
                ? 'Offered to every class'
                : `${formatNumber(classes.length - withCategory)} ${classes.length - withCategory === 1 ? 'class has' : 'classes have'} none`
          }
          href="/fees/categories"
        />
        <PathStep
          n={2}
          label="Fee heads"
          done={withHeads === classes.length && classes.length > 0}
          value={`${formatNumber(withHeads)} of ${formatNumber(classes.length)}`}
          hint={
            withHeads === classes.length && classes.length > 0
              ? 'A head reaches every class'
              : `${formatNumber(classes.length - withHeads)} ${classes.length - withHeads === 1 ? 'class is' : 'classes are'} unreachable`
          }
          href="/fees/types"
        />
        <PathStep
          n={3}
          label="Payment plan"
          done={usable.length > 0}
          value={plan ? plan.name : 'None yet'}
          hint={
            usable.length === 0
              ? 'Nothing can hold a figure'
              : `${formatNumber(plan?.installments ?? 0)} ${plan?.installments === 1 ? 'instalment' : 'instalments'}${plans.length > 1 ? ` · ${formatNumber(plans.length)} plans` : ''}`
          }
          href="/fees/schedules"
        />
        <PathStep
          n={4}
          label="Prices"
          done={possible > 0 && priced === possible}
          value={possible === 0 ? '—' : `${formatNumber(priced)} of ${formatNumber(possible)}`}
          hint={
            possible === 0
              ? 'Nothing to price yet'
              : priced === possible
                ? 'Every head carries a price'
                : `${formatNumber(possible - priced)} left`
          }
          href="/fees/structures/build"
        />
      </ol>

      <div
        className={cn(
          'flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-5',
          next.tone === 'warn' ? 'bg-warning-subtle/45' : 'bg-surface/50',
        )}
      >
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            next.tone === 'warn'
              ? 'bg-warning/20 text-warning-strong'
              : 'bg-primary/12 text-primary',
          )}
          aria-hidden
        >
          {next.tone === 'warn' ? (
            <TriangleAlert className="size-4.5" />
          ) : (
            <Wand2 className="size-4.5" />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <p className="eyebrow">Do this next</p>
          <p
            className={cn(
              'text-sm font-semibold',
              next.tone === 'warn' && 'text-warning-strong',
            )}
          >
            {next.title}
          </p>
          <p
            className={cn(
              'text-sm',
              next.tone === 'warn' ? 'text-warning-strong/85' : 'text-muted-foreground',
            )}
          >
            {next.body}
          </p>
        </div>

        {canEdit && (
          <Button asChild size="sm" variant={next.tone === 'warn' ? 'outline' : 'default'}>
            <Link href={next.href}>
              {next.cta}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        )}
      </div>
    </section>
  );
}

/** One of the four things that have to line up before a price can exist. */
function PathStep({
  n,
  label,
  done,
  value,
  hint,
  href,
}: {
  n: number;
  label: string;
  done: boolean;
  value: string;
  hint: string;
  href: string;
}) {
  return (
    <li>
      <Link
        href={href}
        className="flex h-full items-start gap-3 bg-card px-4 py-3 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
      >
        <span
          className={cn(
            'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[0.7rem] font-semibold tabular-nums',
            done
              ? 'bg-success text-white'
              : 'border border-warning/55 bg-warning-subtle text-warning-strong',
          )}
          aria-hidden
        >
          {done ? <Check className="size-3.5" /> : n}
        </span>
        <span className="min-w-0 flex-1">
          <span className="eyebrow block">{label}</span>
          <span className="mt-0.5 block truncate text-sm font-semibold">{value}</span>
          <span
            className={cn(
              'block truncate text-xs',
              done ? 'text-muted-foreground' : 'text-warning-strong',
            )}
          >
            {hint}
          </span>
        </span>
      </Link>
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/* Cards or grid                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Cards to work in, a table to compare in.
 *
 * Held in the URL rather than in client state, so a link a bursar sends to a
 * colleague opens on the view they were looking at — and so the whole screen
 * stays a server component with nothing to hydrate.
 */
export function ViewSwitch({ base, table }: { base: string; table: boolean }) {
  return (
    <nav
      aria-label="How the price lists are shown"
      className="flex shrink-0 gap-1 rounded-full border border-border bg-muted/40 p-1"
    >
      <ViewOption href={base} on={!table} icon={<LayoutGrid className="size-3.5" />}>
        Cards
      </ViewOption>
      <ViewOption
        href={`${base}${base.includes('?') ? '&' : '?'}view=table`}
        on={table}
        icon={<Table2 className="size-3.5" />}
      >
        Table
      </ViewOption>
    </nav>
  );
}

function ViewOption({
  href,
  on,
  icon,
  children,
}: {
  href: string;
  on: boolean;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={on ? 'true' : undefined}
      className={cn(
        'flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        on
          ? 'bg-card text-foreground shadow-[var(--card-shadow)]'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

/* -------------------------------------------------------------------------- */
/* Level one: a card per class                                                */
/* -------------------------------------------------------------------------- */

/**
 * One class, with its price lists on the face of it.
 *
 * ── What the old card left inside ─────────────────────────────────────────
 * It carried a ring, a range and two grey chips: "₹2,800 – ₹25,800" and
 * "3 categories". Which is three separate price lists flattened into a number
 * that is not any of them — the reader could not tell whether the floor was a
 * deliberate concession or a list somebody abandoned, and had to open the class
 * to find out. Every time.
 *
 * The categories are simply listed now, each with its own money and its own
 * state, and each is its own link into that price list. The card is therefore
 * both the summary and the menu: nothing on it is a number you have to go
 * somewhere else to interpret.
 */
export function ClassCard({
  klass,
  columns,
}: {
  klass: ClassSummary;
  columns: CategoryColumn[];
}) {
  const blocked = klass.possible === 0;
  const done = !blocked && klass.priced === klass.possible;
  const started = klass.priced > 0;

  const state = blocked
    ? { label: 'Nothing to price', tone: 'warning' as const }
    : done
      ? { label: 'Fully priced', tone: 'success' as const }
      : started
        ? { label: 'In progress', tone: 'info' as const }
        : { label: 'Not started', tone: 'muted' as const };

  const cells = columns
    .map((column, index) => ({ column, cell: klass.cells[index] }))
    .filter((row) => row.cell?.offered);

  return (
    <article
      className={cn(
        'group surface-card relative flex h-full flex-col overflow-hidden py-0 transition-all',
        'hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md',
        'focus-within:border-primary/45 focus-within:shadow-md',
      )}
    >
      <div
        className={cn(
          'h-[3px] w-full bg-gradient-to-r',
          blocked
            ? 'from-warning via-warning/60 to-warning/5'
            : done
              ? 'from-success via-success/60 to-success/5'
              : started
                ? 'from-info via-info/60 to-info/5'
                : 'from-violet-500 via-violet-400/60 to-violet-500/5',
        )}
        aria-hidden
      />

      <div
        className={cn(
          'flex items-start gap-3 border-b border-border px-4 py-3.5',
          blocked
            ? FEE_WASH.amber
            : done
              ? FEE_WASH.emerald
              : started
                ? FEE_WASH.sky
                : FEE_WASH.violet,
        )}
      >
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold tracking-tight">
            {/* The overlay IS the card's click target — a grid where only the
                title is clickable makes people aim at a 14px word. `z-0` keeps
                it under the category rows, which are their own links. */}
            <Link
              href={`/fees/structures/${klass.id}`}
              className="rounded-sm after:absolute after:inset-0 after:z-0 after:content-[''] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {klass.name}
            </Link>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {formatNumber(klass.categories)}{' '}
            {klass.categories === 1 ? 'category' : 'categories'} ·{' '}
            {formatNumber(klass.heads)} {klass.heads === 1 ? 'head' : 'heads'}
          </p>
        </div>

        <StatePill tone={state.tone}>{state.label}</StatePill>
      </div>

      {blocked ? (
        /* A blocked class gets the fix, not a foot. It has no per annum to
           report and no progress to draw — printing an empty meter under it
           would claim work is outstanding here, when the work is on another
           screen entirely. */
        <div className="relative z-10 flex flex-1 flex-col gap-3 px-4 py-3.5">
          <p className="flex items-start gap-2.5 text-sm text-warning-strong">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{blockerFor(klass)}</span>
          </p>
          <Button asChild size="sm" variant="outline" className="mt-auto w-full">
            <Link href={klass.categories === 0 ? '/fees/categories' : '/fees/types'}>
              {klass.categories === 0 ? 'Map a category' : 'Map fee heads'}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </Button>
        </div>
      ) : (
        <ul className="relative z-10 flex-1 divide-y divide-border">
          {cells.map(({ column, cell }) => {
            const colour = displayFeeColour(column.colour, column.name);
            const silent = cell.unpriced > 0;
            const full = cell.heads > 0 && cell.priced === cell.heads;

            return (
              <li key={column.id}>
                <Link
                  href={`/fees/structures/${klass.id}/${column.id}`}
                  className={cn(
                    'flex items-center gap-2.5 px-4 py-2.5 transition-colors hover:bg-accent/40',
                    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none',
                    silent && 'bg-warning-subtle/35',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-7 shrink-0 items-center justify-center rounded text-[0.6rem] font-semibold tracking-wide',
                      FEE_TILE[colour] ?? FEE_TILE.sky,
                    )}
                    aria-hidden
                  >
                    {tileInitials(column.code, column.name)}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{column.name}</span>
                    <span
                      className={cn(
                        'block truncate text-[0.7rem]',
                        silent
                          ? 'font-medium text-warning-strong'
                          : full
                            ? 'text-success-strong'
                            : 'text-muted-foreground',
                      )}
                    >
                      {cell.heads === 0
                        ? 'No head applies'
                        : silent
                          ? `${formatNumber(cell.unpriced)} on, unpriced`
                          : full
                            ? `All ${formatNumber(cell.heads)} priced`
                            : `${formatNumber(cell.priced)} of ${formatNumber(cell.heads)} priced`}
                    </span>
                  </span>

                  <span className="shrink-0 text-right">
                    {/* A zero here is not a price of nothing — it is a list
                        nobody has touched. Saying so stops it being read as
                        free. */}
                    <span
                      className={cn(
                        'block text-sm font-semibold tabular-nums',
                        cell.perAnnum === 0 && 'text-xs font-normal text-muted-foreground',
                      )}
                    >
                      {cell.perAnnum === 0 ? 'Not priced' : formatCurrency(cell.perAnnum)}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {!blocked && (
        <div className="mt-auto flex items-center gap-3 border-t border-border bg-surface/40 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="eyebrow">Per annum</p>
            <p className="truncate text-sm font-semibold tabular-nums">
              {klass.perAnnumMax === 0
                ? 'Not priced'
                : klass.perAnnumMin === klass.perAnnumMax
                  ? formatCurrency(klass.perAnnumMax)
                  : `${formatCurrency(klass.perAnnumMin)} – ${formatCurrency(klass.perAnnumMax)}`}
            </p>
          </div>

          <div className="w-24 shrink-0">
            <p className="mb-1 text-right text-xs font-semibold tabular-nums">
              {Math.round(klass.percent)}%
            </p>
            <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
              <span
                className={cn('h-full rounded-full', done ? 'bg-success' : 'bg-primary')}
                style={{ width: `${Math.max(klass.percent, klass.priced > 0 ? 3 : 0)}%` }}
              />
            </span>
          </div>
        </div>
      )}
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/* Level two: a card per category                                             */
/* -------------------------------------------------------------------------- */

/**
 * One category for this class, with its heads on the face of it.
 *
 * The old card showed the annual total and a ring — the ANSWER, with everything
 * that produced it hidden one click deeper. A bursar checking that the RTE
 * concession is the one the trust agreed does not want ₹2,800; they want to see
 * that tuition is ₹2,000 and the exam fee ₹800 and that transport is switched
 * off. So the lines are on the card, and the card foots them.
 */
export function CategoryCard({
  classId,
  category,
  rows,
  canEdit,
}: {
  classId: string;
  category: CategorySummary;
  rows: HeadRow[];
  canEdit: boolean;
}) {
  const colour = displayFeeColour(category.colour, category.name);
  const done = category.heads > 0 && category.priced === category.heads;
  const href = `/fees/structures/${classId}/${category.id}`;

  const lines = rows
    .map((row) => ({ row, cell: row.cells.find((item) => item.categoryId === category.id) }))
    .filter((line) => line.cell?.applies);

  return (
    <article
      className={cn(
        'surface-card relative flex h-full flex-col overflow-hidden py-0 pl-1.5 transition-all',
        'hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md',
        'focus-within:border-primary/45 focus-within:shadow-md',
      )}
    >
      <span
        className={cn('absolute inset-y-0 left-0 w-1.5', FEE_RAIL[colour] ?? FEE_RAIL.sky)}
        aria-hidden
      />

      <div
        className={cn(
          'flex items-start gap-3 border-b border-border px-4 py-3.5',
          FEE_WASH[colour] ?? FEE_WASH.sky,
        )}
      >
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tracking-wide',
            FEE_TILE[colour] ?? FEE_TILE.sky,
          )}
          aria-hidden
        >
          {tileInitials(category.code, category.name)}
        </span>

        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold tracking-tight">
            <Link
              href={href}
              className="rounded-sm after:absolute after:inset-0 after:z-0 after:content-[''] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {category.name}
            </Link>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {category.heads === 0
              ? 'No head applies here'
              : `${formatNumber(category.priced)} of ${formatNumber(category.heads)} heads priced`}
          </p>
        </div>

        <StatePill
          tone={
            category.unpriced > 0
              ? 'warning'
              : done
                ? 'success'
                : category.priced > 0
                  ? 'info'
                  : 'muted'
          }
        >
          {category.unpriced > 0
            ? `${formatNumber(category.unpriced)} unpriced`
            : done
              ? 'Complete'
              : category.priced > 0
                ? `${Math.round(category.percent)}%`
                : 'Not started'}
        </StatePill>
      </div>

      {lines.length === 0 ? (
        <p className="flex flex-1 items-center gap-2.5 px-4 py-4 text-sm text-warning-strong">
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          No fee head reaches this class in this category.
        </p>
      ) : (
        <ul className="flex-1 divide-y divide-border">
          {lines.map(({ row, cell }) => (
            <li
              key={row.feeType.id}
              className={cn(
                'flex items-baseline gap-3 px-4 py-2',
                cell!.on && cell!.amount === 0 && 'bg-warning-subtle/35',
              )}
            >
              <span className="min-w-0 flex-1 truncate text-sm">{row.feeType.name}</span>
              {!cell!.on ? (
                <span className="shrink-0 text-xs text-muted-foreground">Off</span>
              ) : cell!.amount === 0 ? (
                <span className="shrink-0 text-xs font-semibold text-warning-strong">
                  Not priced
                </span>
              ) : (
                <span className="shrink-0 text-sm font-medium tabular-nums">
                  {formatCurrency(cell!.amount)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-auto border-t border-border bg-surface/40">
        <div className="flex items-baseline justify-between gap-3 px-4 py-2.5">
          <span className="eyebrow">Total per annum</span>
          <span
            className={cn(
              'text-base font-semibold tabular-nums',
              category.perAnnum === 0 && 'text-sm font-normal text-muted-foreground',
            )}
          >
            {category.perAnnum === 0 ? 'Not priced' : formatCurrency(category.perAnnum)}
          </span>
        </div>

        {canEdit && (
          <div className="relative z-10 border-t border-border px-4 py-2.5">
            <Button
              asChild
              size="sm"
              variant={category.priced === 0 ? 'default' : 'outline'}
              className="w-full"
            >
              <Link href={href}>
                {category.priced === 0 ? 'Price this category' : 'Edit prices'}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}

/* -------------------------------------------------------------------------- */

/** The card's one-word verdict. Colour is never the only signal. */
function StatePill({
  tone,
  children,
}: {
  tone: 'success' | 'warning' | 'info' | 'muted';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] leading-tight font-medium whitespace-nowrap',
        tone === 'success'
          ? 'border-success/45 bg-success-subtle text-success-strong'
          : tone === 'warning'
            ? 'border-warning/50 bg-warning-subtle text-warning-strong'
            : tone === 'info'
              ? 'border-info/40 bg-info-subtle text-info-strong'
              : 'border-border bg-card text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

/** Why a class cannot be priced, named precisely — "nothing mapped" would send
    a reader to two screens to find out which of them is empty. */
function blockerFor(klass: ClassSummary): string {
  if (klass.categories === 0 && klass.heads === 0) return 'No categories or heads mapped yet.';
  if (klass.categories === 0) return 'No category is offered to this class.';
  if (klass.heads === 0) return 'No fee head reaches this class.';
  return 'No head applies to the categories offered here.';
}

/** The plan banner, shared by the card and table views of level three. */
export function NoPlanBanner() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-card border border-warning/50 bg-warning-subtle px-4 py-3.5">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/20 text-warning-strong"
        aria-hidden
      >
        <CalendarClock className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-semibold text-warning-strong">
          This academic year has no fee schedule
        </p>
        <p className="text-sm text-warning-strong/85">
          Add an instalment before you set any prices.
        </p>
      </div>
      <Button asChild size="sm" variant="outline">
        <Link href="/fees/schedules">Create a schedule</Link>
      </Button>
    </div>
  );
}

/**
 * Which price list am I typing into.
 *
 * ── Why the deepest screen needs a nameplate ──────────────────────────────
 * Level three is the only screen in this module where a person types money, and
 * it is reached by two clicks from a grid of near-identical cells. Its own
 * title is the CLASS — "LKG" — which is exactly half the answer, and somebody
 * who has scrolled twenty heads has the breadcrumb off the top of the screen.
 * Pricing General when you meant RTE is a silent, expensive mistake and the
 * cheapest possible guard against it is saying so, in the category's own
 * colour, above the table.
 *
 * This replaces the three-step strip that used to sit here. That strip taught
 * the drill-down — useful on the way in, and by the third screen it was three
 * boxes of instructions above the one thing you came to do.
 */
export function PriceListHeader({
  klass,
  category,
  charged,
  heads,
  perAnnum,
}: {
  klass: { id: string; name: string };
  category: { name: string; code: string | null; colour: CategoryColumn['colour'] };
  charged: number;
  heads: number;
  perAnnum: number;
}) {
  const colour = displayFeeColour(category.colour, category.name);

  return (
    <section className="surface-card relative overflow-hidden py-0 pl-1.5">
      <span
        className={cn('absolute inset-y-0 left-0 w-1.5', FEE_RAIL[colour] ?? FEE_RAIL.sky)}
        aria-hidden
      />
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5',
          FEE_WASH[colour] ?? FEE_WASH.sky,
        )}
      >
        <span
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tracking-wide',
            FEE_TILE[colour] ?? FEE_TILE.sky,
          )}
          aria-hidden
        >
          {tileInitials(category.code, category.name)}
        </span>

        <div className="min-w-0 flex-1">
          <p className="eyebrow">Price list</p>
          <h2 className="truncate text-lg font-semibold tracking-tight">
            {category.name}
            <span className="font-normal text-muted-foreground"> · {klass.name}</span>
          </h2>
          <p className="truncate text-sm text-muted-foreground">
            {heads === 0
              ? 'No head applies here'
              : `${formatNumber(charged)} of ${formatNumber(heads)} heads charged${perAnnum > 0 ? ` · ${formatCurrency(perAnnum)} a year` : ''}`}
          </p>
        </div>

        <Button asChild size="sm" variant="outline">
          <Link href={`/fees/structures/${klass.id}`}>
            All of {klass.name}
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </Button>
      </div>
    </section>
  );
}
