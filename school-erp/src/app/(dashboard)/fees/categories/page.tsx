import {
  Layers,
  Plus,
  School,
  TriangleAlert,
  UserCheck,
  UserMinus,
  Users,
} from '@/components/icons';
import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/states';
import {
  FEE_RAIL,
  FEE_TILE,
  FEE_WASH,
  displayFeeColour,
  tileInitials,
} from '@/features/fees/colour';
import { LedgerFigure, LedgerScreen } from '@/features/fees/ui';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { StudentFeeCategoryRow } from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';

export const metadata: Metadata = { title: 'Student fee categories' };

/**
 * The categories a school charges under.
 *
 * ── What this screen was missing ───────────────────────────────────────────
 * A grid of tiles, each carrying a headcount. Which is the answer to "how many
 * are in General" and to nothing else — and the questions a bursar actually
 * arrives with are the three the grid stayed silent on: is anybody left out,
 * does this category reach the classes I think it does, and has anyone put a
 * price on it.
 *
 * All three are on the page now. A figure row states the school-wide position
 * before any card is read; and every card says how far it reaches AND how far
 * it is priced, because a category mapped to six classes with a structure on
 * two of them bills four classes nothing — and looked identical to a category
 * that was finished.
 *
 * ── Why the layout changed ─────────────────────────────────────────────────
 * The counts used to be a three-cell strip wedged into the header beside two
 * buttons, and the cards were a four-column grid of thin tiles — so a school
 * with three categories got three slivers across the top of an otherwise empty
 * page, and the numbers that matter most were the smallest type on it.
 *
 * The figures are now tiles in the body at the size the rest of the product
 * states a figure, and the cards are three to a row with room for the reach and
 * the pricing under the headcount. A card is a small report on one category
 * rather than a label with a number beside it.
 *
 * Retired categories are listed apart rather than mixed in. "What do we charge"
 * and "what did we used to charge" are different questions, and the same grid
 * cannot answer both.
 */
export default async function FeeCategoriesPage() {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const [{ data }, { data: classRows }, { data: mapRows }, { data: structureRows }] =
    await Promise.all([
      inFeeYear(supabase.from('student_fee_categories').select('*'), sessionId).order('name'),
      sessionId
        ? supabase.from('classes').select('id').eq('academic_session_id', sessionId)
        : Promise.resolve({ data: null }),
      sessionId
        ? supabase
            .from('fee_category_classes')
            .select('category_id, class_id')
            .eq('academic_session_id', sessionId)
        : Promise.resolve({ data: null }),
      // The fact the grid never carried: mapping a category to a class only
      // says it is offered there. Until a structure exists for that pair the
      // class is priced at nothing, and the card looked finished either way.
      sessionId
        ? supabase
            .from('fee_structures')
            .select('category_id, class_id')
            .eq('academic_session_id', sessionId)
            .is('archived_at', null)
            .eq('is_active', true)
        : Promise.resolve({ data: null }),
    ]);

  // Null until 0044 lands: PostgREST answers a missing column with an error
  // rather than throwing, so this degrades to the empty state.
  const categories = (data ?? []) as StudentFeeCategoryRow[];
  const live = categories.filter((category) => !category.archived_at);
  const retired = categories.filter((category) => category.archived_at);
  const classCount = (classRows ?? []).length;

  /**
   * Counted as sets of class ids rather than as row totals.
   *
   * A class can carry more than one live structure for the same category — a
   * school that split its price list keeps two — and counting rows would then
   * report "9 of 7 classes priced", which is not a sentence.
   */
  const mappedClasses = new Map<string, Set<string>>();
  const coveredClasses = new Set<string>();
  for (const row of mapRows ?? []) {
    const seen = mappedClasses.get(row.category_id) ?? new Set<string>();
    seen.add(row.class_id);
    mappedClasses.set(row.category_id, seen);
    coveredClasses.add(row.class_id);
  }

  const pricedClasses = new Map<string, Set<string>>();
  for (const row of structureRows ?? []) {
    if (!row.category_id || !row.class_id) continue;
    const seen = pricedClasses.get(row.category_id) ?? new Set<string>();
    seen.add(row.class_id);
    pricedClasses.set(row.category_id, seen);
  }

  // A headcount per card, counted in the database rather than by pulling the
  // roll — `head: true` returns the count and no rows, so this stays exact at
  // any roll size. One query per category, and a school has a handful.
  const counts = await Promise.all(
    categories.map(async (category) => {
      const query = supabase
        .from('students')
        .select('id', { count: 'exact', head: true })
        .eq('fee_category_id', category.id)
        .eq('status', 'active');

      const { count } = sessionId ? await query.eq('academic_session_id', sessionId) : await query;

      return [category.id, count ?? 0] as const;
    }),
  );
  const countById = new Map(counts);

  /**
   * The children nobody has allocated, and the roll they came out of.
   *
   * The first is counted rather than inferred from the roll minus the tiles,
   * because the two are not the same number: a student can sit in a category
   * that has since been retired, and subtracting would report them as
   * allocated. The roll is what a card's share bar is drawn against — "2
   * students" means one thing in a school of 8 and another in a school of 800,
   * and the card never said which school this was.
   */
  const unallocatedQuery = supabase
    .from('students')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'active')
    .is('fee_category_id', null);

  const rollQuery = supabase
    .from('students')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'active');

  const [{ count: unallocatedCount }, { count: rollCount }] = await Promise.all([
    sessionId ? unallocatedQuery.eq('academic_session_id', sessionId) : unallocatedQuery,
    sessionId ? rollQuery.eq('academic_session_id', sessionId) : rollQuery,
  ]);

  const unallocated = unallocatedCount ?? 0;
  const roll = rollCount ?? 0;
  const allocated = live.reduce((total, category) => total + (countById.get(category.id) ?? 0), 0);
  const canEdit = await canEditNow(session, 'fees');

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Student fee categories"
      description="Group students who follow the same fee rules, such as General or Staff Ward."
      help={[
        'Create a category for each group that needs its own prices.',
        'Use Assign students to place students in the right category.',
        'Set prices for each class and category in Fee structure.',
      ]}
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Categories' }]}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {/* Defining a category and putting students in it are two different
              jobs, and this page only ever did the first — which is how a
              school ends up with four categories and nobody allocated to
              any of them. */}
          {live.length > 0 && (
            <Button asChild size="sm" variant="outline">
              <Link href="/fees/categories/assign">
                <Users className="size-4" aria-hidden />
                Assign students
              </Link>
            </Button>
          )}
          {canEdit && (
            <Button asChild size="sm">
              <Link href="/fees/categories/new">
                <Plus className="size-4" aria-hidden />
                New category
              </Link>
            </Button>
          )}
        </div>
      }
      banner={
        // Only once there is somewhere to put them. A school mid-setup, with no
        // categories at all, is not behind on anything yet.
        live.length > 0 && unallocated > 0 ? (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-card border border-warning/50 bg-warning-subtle px-4 py-3.5">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/20 text-warning-strong"
              aria-hidden
            >
              <TriangleAlert className="size-4.5" />
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-semibold text-warning-strong">
                <span className="tabular-nums">{formatNumber(unallocated)}</span> of{' '}
                <span className="tabular-nums">{formatNumber(roll)}</span> active{' '}
                {roll === 1 ? 'student is' : 'students are'} in no category
              </p>
              <p className="text-sm text-warning-strong/85">
                No price list reaches them, so nothing is billed until they are allocated.
              </p>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/fees/categories/assign">Allocate now</Link>
            </Button>
          </div>
        ) : null
      }
      className="space-y-5"
    >
      {categories.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <LedgerFigure
            icon={Layers}
            tone="primary"
            value={formatNumber(live.length)}
            label={live.length === 1 ? 'Category in use' : 'Categories in use'}
            hint={
              retired.length > 0 ? `${formatNumber(retired.length)} retired` : 'None retired'
            }
          />
          <LedgerFigure
            icon={UserCheck}
            tone="success"
            value={formatNumber(allocated)}
            label="Students allocated"
            hint={`of ${formatNumber(roll)} on the roll`}
          />
          <LedgerFigure
            icon={UserMinus}
            tone={unallocated > 0 ? 'warning' : 'success'}
            value={formatNumber(unallocated)}
            label="In no category"
            hint={unallocated > 0 ? 'Nothing is billed for them' : 'Everybody is allocated'}
            href={unallocated > 0 ? '/fees/categories/assign' : undefined}
          />
          <LedgerFigure
            icon={School}
            tone={classCount > 0 && coveredClasses.size < classCount ? 'warning' : 'info'}
            value={
              classCount === 0
                ? '—'
                : `${formatNumber(coveredClasses.size)} of ${formatNumber(classCount)}`
            }
            label="Classes covered"
            hint={
              classCount === 0
                ? 'No classes in this academic year'
                : coveredClasses.size >= classCount
                  ? 'Every class has a category'
                  : `${formatNumber(classCount - coveredClasses.size)} reached by none`
            }
          />
        </div>
      )}

      {live.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={categories.length === 0 ? 'No fee categories yet' : 'Every category is retired'}
          description={
            categories.length === 0
              ? 'Set up fee groups. Each student can be in one fee group.'
              : 'There are no fee groups in use. Bring back a group from the list below or add a new one.'
          }
          action={
            canEdit && (
              <Button asChild size="sm">
                <Link href="/fees/categories/new">
                  <Plus className="size-4" aria-hidden />
                  New category
                </Link>
              </Button>
            )
          }
        />
      ) : (
        <CategoryGrid>
          {live.map((category) => (
            <CategoryCard
              key={category.id}
              category={category}
              students={countById.get(category.id) ?? 0}
              roll={roll}
              mapped={mappedClasses.get(category.id)?.size ?? 0}
              priced={pricedClasses.get(category.id)?.size ?? 0}
              classCount={classCount}
            />
          ))}
        </CategoryGrid>
      )}

      {retired.length > 0 && (
        <section className="space-y-3 pt-1">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-muted-foreground">
              Retired ({formatNumber(retired.length)})
            </h2>
            <span className="h-px flex-1 bg-border" aria-hidden />
          </div>
          <CategoryGrid>
            {retired.map((category) => (
              <CategoryCard
                key={category.id}
                category={category}
                students={countById.get(category.id) ?? 0}
                roll={roll}
                mapped={mappedClasses.get(category.id)?.size ?? 0}
                priced={pricedClasses.get(category.id)?.size ?? 0}
                classCount={classCount}
              />
            ))}
          </CategoryGrid>
        </section>
      )}
    </LedgerScreen>
  );
}

/** The grid the cards sit in — three to a row, not four: a card that carries a
 *  share bar and two reach figures needs the width to state them on one line
 *  each, and a school has three to six categories rather than twenty heads. */
function CategoryGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>;
}


/**
 * One category, as a small report.
 *
 * ── What it says now that it did not ───────────────────────────────────────
 * The headcount used to be a line of grey text, which made "2 students" the
 * same size as the word beside it and left the reader to work out whether two
 * was most of the school or almost none of it. It is the card's answer, so it
 * is the card's largest thing, drawn against the roll.
 *
 * Under it, the two facts that decide whether this category bills anybody:
 * how many of the session's classes it is OFFERED in, and how many of those are
 * PRICED. They are different numbers and the grid showed neither — a category
 * offered in seven classes and priced in two charges five classes nothing, and
 * nothing on the old tile distinguished it from a finished one.
 *
 * The colour is kept where it was earning its place — a full-strength rail down
 * the edge and the initials chip — and added as a wash behind the head band,
 * which is the richness `globals.css` permits a work screen. A category left on
 * the column's default takes the hue of its own name instead, so a school set up
 * before the palette existed is not three identical blue cards. See
 * `displayFeeColour`.
 */
function CategoryCard({
  category,
  students,
  roll,
  mapped,
  priced,
  classCount,
}: {
  category: StudentFeeCategoryRow;
  students: number;
  roll: number;
  mapped: number;
  priced: number;
  classCount: number;
}) {
  const colour = displayFeeColour(category.colour, category.name);
  const dimmed = Boolean(category.archived_at);
  const share = roll > 0 ? Math.round((students / roll) * 100) : 0;

  return (
    <Card
      className={cn(
        'group relative h-full gap-0 overflow-hidden py-0 pl-1.5 transition-all',
        'hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md',
        'focus-within:border-primary/45 focus-within:shadow-md',
        // Faded, not hidden and not struck through: a retired category is still
        // a real record somebody may need to open and restore.
        dimmed && 'opacity-60',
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
          <h3 className="break-words text-base font-semibold tracking-tight">
            {/* The overlay IS the card's click target — a grid where only the
                title is clickable makes people aim at a 14px word. */}
            <Link
              href={`/fees/categories/${category.id}`}
              className="rounded-sm after:absolute after:inset-0 after:z-0 after:content-[''] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {category.name}
            </Link>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {category.code ? category.code : 'No code'}
          </p>
        </div>

        {(dimmed || category.is_rte) && (
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            {dimmed && <Note>Retired</Note>}
            {category.is_rte && <Note tone="info">RTE</Note>}
          </div>
        )}
      </div>

      <div className="space-y-3 px-4 py-3.5">
        {category.description && (
          <p className="break-words text-sm text-muted-foreground">{category.description}</p>
        )}

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-2xl leading-none font-semibold tabular-nums tracking-tight">
              {formatNumber(students)}
              <span className="ml-1.5 text-sm font-normal text-muted-foreground">
                {students === 1 ? 'student' : 'students'}
              </span>
            </p>
            <span className="text-xs text-muted-foreground tabular-nums">
              {roll > 0 ? `${share}% of the roll` : 'No roll'}
            </span>
          </div>

          {/* A comparison, not a completion: a category holding a tenth of the
              school is not "10% done", so this never turns amber or green. */}
          <span
            className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={students}
            aria-valuemin={0}
            aria-valuemax={roll}
            aria-label={`${students} of ${roll} on the roll`}
          >
            <span
              className={cn('h-full rounded-full', FEE_RAIL[colour] ?? FEE_RAIL.sky)}
              style={{ width: `${roll > 0 ? Math.max(share, students > 0 ? 2 : 0) : 0}%` }}
            />
          </span>
        </div>
      </div>

      {/* The two reach figures as the card's foot, ruled apart. Offered and
          priced are different questions and the answer to the first is worth
          nothing without the second. */}
      <dl className="mt-auto grid grid-cols-2 divide-x divide-border border-t border-border bg-surface/40">
        <Reach
          label="Offered in"
          value={
            classCount === 0
              ? '—'
              : `${formatNumber(mapped)} of ${formatNumber(classCount)}`
          }
          unit={classCount === 0 ? 'No classes yet' : mapped === 1 ? 'class' : 'classes'}
          warn={classCount > 0 && mapped === 0}
        />
        <Reach
          label="Priced in"
          value={mapped === 0 ? '—' : `${formatNumber(priced)} of ${formatNumber(mapped)}`}
          unit={
            mapped === 0
              ? 'Nothing to price'
              : priced === 0
                ? 'No structure yet'
                : priced >= mapped
                  ? 'Fully priced'
                  : `${formatNumber(mapped - priced)} unpriced`
          }
          warn={mapped > 0 && priced < mapped}
        />
      </dl>
    </Card>
  );
}

/** One half of a card's foot. */
function Reach({
  label,
  value,
  unit,
  warn,
}: {
  label: string;
  value: string;
  unit: string;
  warn?: boolean;
}) {
  return (
    <div className="min-w-0 px-4 py-2.5">
      <dt className="truncate text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="truncate text-sm font-semibold tabular-nums">{value}</dd>
      <dd
        className={cn(
          'truncate text-xs',
          warn ? 'text-warning-strong' : 'text-muted-foreground/80',
        )}
      >
        {unit}
      </dd>
    </div>
  );
}

/** One of the short phrases in a card's head band. */
function Note({ tone = 'default', children }: { tone?: 'default' | 'info'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-full border px-2 py-0.5 text-[11px] leading-tight whitespace-nowrap',
        tone === 'info'
          ? 'border-info/40 bg-info-subtle text-info-strong'
          : 'border-border bg-card text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}
