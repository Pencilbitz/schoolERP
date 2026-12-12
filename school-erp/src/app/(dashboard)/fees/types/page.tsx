import {
  Coins,
  Landmark,
  Layers,
  Plus,
  TriangleAlert,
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
import { describeHeadReach, headCategoryMap } from '@/features/fees/head-policy';
import { FEE_NATURE_LABELS, FEE_NATURES } from '@/features/fees/schema';
import { LedgerFigure, LedgerScreen } from '@/features/fees/ui';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { formatCurrency, formatNumber } from '@/lib/format';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/server';
import type { FeeNature, FeeTypeRow } from '@/types/database';

export const metadata: Metadata = { title: 'Fee types' };

const ALL = 'all';

/**
 * The heads a school charges under.
 *
 * ── What the grid used to say, and what it left out ────────────────────────
 * A tile per head carrying its name, its nature and a row of grey chips. Which
 * answers "what do we charge" and stops there — while the question a bursar
 * arrives with in April is the one the grid stayed silent on: which of these
 * heads is actually going to bill somebody.
 *
 * Three facts decide that, and none of them were on the card. How many of the
 * session's classes the head is TICKED for; how many of those classes carry a
 * PRICE for it; and, for an optional head, how many families are recorded as
 * taking it. A head mapped to seven classes and priced in two bills five
 * classes nothing, and looked identical to a finished one.
 *
 * So a card is a small report on one head rather than a label with chips under
 * it, a figure row states the school-wide position before any card is read, and
 * the colour — which is the thing that finds "DAY SCHOOL FEE" in a wall of
 * twenty similar names — is carried at three weights: a full-strength rail, the
 * initials chip, and a wash behind the head band. That is the richness
 * `globals.css` permits a work screen, in this module's own palette.
 */
export default async function FeeTypesPage({
  searchParams,
}: {
  searchParams: Promise<{ nature?: string; retired?: string }>;
}) {
  const session = await requirePage('fees');
  const supabase = await createClient();
  const { nature: natureParam, retired: retiredParam } = await searchParams;

  const active: string =
    natureParam && (FEE_NATURES as readonly string[]).includes(natureParam) ? natureParam : ALL;
  const showingRetired = retiredParam === '1';

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const [
    { data },
    { data: ledgerRows },
    { data: categoryRows },
    { data: mapRows },
    { data: takeUpRows },
    { data: classRows },
    { data: classMapRows },
    { data: structureRows },
    { data: chargeRows },
  ] = await Promise.all([
    inFeeYear(supabase.from('fee_types').select('*'), sessionId)
      .order('sort_order')
      .order('name'),
    inFeeYear(supabase.from('fee_ledgers').select('id, name'), sessionId),
    inFeeYear(supabase.from('student_fee_categories').select('id, name'), sessionId),
    supabase.from('fee_type_categories').select('fee_type_id, category_id'),
    /**
     * Who is on each optional head (0267).
     *
     * The one fact this grid could never show and most needed to: an optional
     * head with nobody on it bills zero however carefully it is priced, and
     * looks identical here to one every family in the school is paying.
     */
    sessionId
      ? supabase
          .from('student_optional_fees')
          .select('fee_type_id')
          .eq('academic_session_id', sessionId)
          .is('ends_on', null)
      : Promise.resolve({ data: null }),
    sessionId
      ? supabase.from('classes').select('id').eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    // Which classes each head is ticked for. Session scoped: the map is
    // re-ticked each April because classes belong to a year.
    sessionId
      ? supabase
          .from('fee_type_classes')
          .select('fee_type_id, class_id')
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    sessionId
      ? supabase
          .from('fee_structures')
          .select('id, class_id')
          .eq('academic_session_id', sessionId)
          .is('archived_at', null)
          .eq('is_active', true)
      : Promise.resolve({ data: null }),
    /**
     * What has been raised under each adhoc head (0271).
     *
     * An adhoc head reaches nobody through a price list by design, so the class
     * map is not its story and the reach figure every other card carries would
     * report it as broken. What it has actually charged is — and unfiltered, on
     * the same terms the editor's own count uses, so the two screens agree.
     */
    sessionId
      ? supabase
          .from('fee_adhoc_charges')
          .select('fee_type_id, amount')
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
  ]);

  // `data` is null until 0044 lands — a missing column answers with an error
  // rather than throwing — so the screen shows its empty state instead of a
  // stack trace, and fills in the moment the migration is applied.
  const feeTypes = (data ?? []) as FeeTypeRow[];

  /**
   * Which heads carry a price, and in which classes.
   *
   * A second wave rather than an embedded select: the items are reached through
   * their structure, and the structures are what carry the class and the
   * session. Skipped entirely when a school has priced nothing, which is the
   * state every school is in for the first week of a new year.
   */
  const structureClass = new Map((structureRows ?? []).map((row) => [row.id, row.class_id]));
  const { data: itemRows } = structureClass.size
    ? await supabase
        .from('fee_structure_items')
        .select('fee_type_id, structure_id')
        .in('structure_id', [...structureClass.keys()])
        .eq('is_active', true)
    : { data: null };

  /**
   * Retired heads are a separate list, not a filter crossed with nature.
   *
   * They were mixed into this grid until now, which made a head taken out of
   * use on purpose indistinguishable from one still billing every family in
   * its classes. The two questions a bursar asks here — "what do we charge"
   * and "what did we used to charge" — deserve one answer each.
   */
  const live = feeTypes.filter((type) => !type.archived_at);
  const retired = feeTypes.filter((type) => type.archived_at);
  const pool = showingRetired ? retired : live;
  const shown = active === ALL ? pool : pool.filter((type) => type.nature === active);

  const takingByHead = new Map<string, number>();
  for (const row of takeUpRows ?? []) {
    takingByHead.set(row.fee_type_id, (takingByHead.get(row.fee_type_id) ?? 0) + 1);
  }

  /**
   * Counted as sets of class ids rather than as row totals.
   *
   * A class can carry more than one live structure — a school that split its
   * price list keeps two — and counting rows would then report "9 of 7 classes
   * priced", which is not a sentence.
   */
  const mappedClasses = new Map<string, Set<string>>();
  for (const row of classMapRows ?? []) {
    const seen = mappedClasses.get(row.fee_type_id) ?? new Set<string>();
    seen.add(row.class_id);
    mappedClasses.set(row.fee_type_id, seen);
  }

  const pricedClasses = new Map<string, Set<string>>();
  for (const row of itemRows ?? []) {
    const classId = structureClass.get(row.structure_id);
    if (!classId) continue;
    const seen = pricedClasses.get(row.fee_type_id) ?? new Set<string>();
    seen.add(classId);
    pricedClasses.set(row.fee_type_id, seen);
  }

  const raisedByHead = new Map<string, { count: number; total: number }>();
  for (const row of chargeRows ?? []) {
    const seen = raisedByHead.get(row.fee_type_id) ?? { count: 0, total: 0 };
    seen.count += 1;
    seen.total += Number(row.amount ?? 0);
    raisedByHead.set(row.fee_type_id, seen);
  }

  const classCount = (classRows ?? []).length;

  // The heads that are quietly billing nothing. Optional, in use, and nobody on
  // the roll — which is the state a school lands in by default, because pricing
  // a head and populating it are two different screens.
  const empty = live.filter(
    (type) => type.nature === 'optional' && type.is_active && !takingByHead.get(type.id),
  );

  /**
   * Every live head that will bill nobody as it stands, for any reason.
   *
   * Counted here rather than left to the cards, because a bursar scrolling a
   * grid of twenty reads the ones that look finished and never reaches the two
   * that are not. An adhoc head with no class map is NOT in this list: it never
   * joins a price list by design, and a charge on a named child is what puts it
   * on a bill.
   */
  const silent = live.filter((type) => {
    if (!type.is_active) return true;
    if (type.nature === 'adhoc') return false;
    if ((mappedClasses.get(type.id)?.size ?? 0) === 0) return true;
    return type.nature === 'optional' && !takingByHead.get(type.id);
  });

  const billable = live.filter((type) => type.nature !== 'adhoc');
  const pricedHeads = billable.filter((type) => (pricedClasses.get(type.id)?.size ?? 0) > 0);
  const ledgered = live.filter((type) => type.ledger_id);

  const ledgerName = new Map((ledgerRows ?? []).map((row) => [row.id, row.name]));
  const categoryName = new Map((categoryRows ?? []).map((row) => [row.id, row.name]));
  const categoriesByHead = headCategoryMap(mapRows ?? []);

  const canEdit = await canEditNow(session, 'fees');

  const suffix = showingRetired ? '&retired=1' : '';
  const countByNature = new Map<string, number>();
  for (const type of pool) {
    countByNature.set(type.nature, (countByNature.get(type.nature) ?? 0) + 1);
  }

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Fee types"
      description="Set up charges for tuition, buses and exams."
      help={[
        'Create a fee type for each charge you want to include in a fee structure.',
        'For optional charges, use the student list to record who takes the service.',
        'Set the amounts for each class and category in Fee structure.',
      ]}
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Fee types' }]}
      banner={
        empty.length > 0 ? (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-card border border-warning/50 bg-warning-subtle px-4 py-3.5">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/20 text-warning-strong"
              aria-hidden
            >
              <TriangleAlert className="size-4.5" />
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-semibold text-warning-strong">
                {empty.length === 1
                  ? 'One optional head has nobody taking it'
                  : `${formatNumber(empty.length)} optional heads have nobody taking them`}
              </p>
              <p className="text-sm text-warning-strong/85">
                An optional head is charged only to the students recorded as taking it, so{' '}
                {empty.length === 1 ? 'it bills' : 'they bill'} nothing however{' '}
                {empty.length === 1 ? 'it is' : 'they are'} priced —{' '}
                {empty.map((type, index) => (
                  <span key={type.id}>
                    {index > 0 && ', '}
                    <Link href={`/fees/types/${type.id}/students`} className="underline">
                      {type.name}
                    </Link>
                  </span>
                ))}
                .
              </p>
            </div>
          </div>
        ) : null
      }
      actions={
        canEdit && (
          <Button asChild size="sm">
            <Link href="/fees/types/new">
              <Plus className="size-4" aria-hidden />
              New fee type
            </Link>
          </Button>
        )
      }
      className="space-y-5"
    >
      {feeTypes.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <LedgerFigure
            icon={Layers}
            tone="primary"
            value={formatNumber(live.length)}
            label={live.length === 1 ? 'Head in use' : 'Heads in use'}
            hint={retired.length > 0 ? `${formatNumber(retired.length)} retired` : 'None retired'}
          />
          <LedgerFigure
            icon={Coins}
            tone={billable.length > 0 && pricedHeads.length < billable.length ? 'warning' : 'success'}
            value={
              billable.length === 0
                ? '—'
                : `${formatNumber(pricedHeads.length)} of ${formatNumber(billable.length)}`
            }
            label="Carry a price"
            hint={
              billable.length === 0
                ? 'Every head is raised case by case'
                : pricedHeads.length >= billable.length
                  ? 'Every head is on a price list'
                  : `${formatNumber(billable.length - pricedHeads.length)} on no price list`
            }
          />
          <LedgerFigure
            icon={TriangleAlert}
            tone={silent.length > 0 ? 'warning' : 'success'}
            value={formatNumber(silent.length)}
            label="Billing nobody"
            hint={
              silent.length === 0
                ? 'Every head reaches somebody'
                : 'Paused, unmapped, or with an empty roll'
            }
          />
          <LedgerFigure
            icon={Landmark}
            tone={live.length > 0 && ledgered.length < live.length ? 'info' : 'success'}
            value={
              live.length === 0 ? '—' : `${formatNumber(ledgered.length)} of ${formatNumber(live.length)}`
            }
            label="In the books"
            hint={
              live.length === 0
                ? 'Nothing in use'
                : ledgered.length >= live.length
                  ? 'Every head maps to a ledger'
                  : `${formatNumber(live.length - ledgered.length)} report as “Not mapped”`
            }
          />
        </div>
      )}

      {/* The two filter axes, in one bar and kept visually apart: what kind of
          head on the left, in-use or retired on the right. Links rather than a
          select — the filter belongs in the URL so a shared link opens on the
          same list, and it works before any JavaScript has loaded. */}
      {feeTypes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <nav aria-label="Filter by nature" className="flex flex-wrap gap-1.5">
            {[ALL, ...FEE_NATURES].map((value) => {
              const count = value === ALL ? pool.length : (countByNature.get(value) ?? 0);
              return (
                <Chip
                  key={value}
                  href={
                    value === ALL
                      ? `/fees/types${showingRetired ? '?retired=1' : ''}`
                      : `/fees/types?nature=${value}${suffix}`
                  }
                  on={value === active}
                  count={count}
                >
                  {value === ALL ? 'All' : FEE_NATURE_LABELS[value as FeeNature]}
                </Chip>
              );
            })}
          </nav>

          {/* Offered only when there is something to show: a school that has
              retired nothing should not be asked to consider a list that is
              always empty. */}
          {retired.length > 0 && (
            <nav
              aria-label="In use or retired"
              className="flex gap-1 rounded-full border border-border bg-muted/40 p-1"
            >
              <Segment
                href={active === ALL ? '/fees/types' : `/fees/types?nature=${active}`}
                on={!showingRetired}
              >
                In use ({formatNumber(live.length)})
              </Segment>
              <Segment
                href={
                  active === ALL
                    ? '/fees/types?retired=1'
                    : `/fees/types?nature=${active}&retired=1`
                }
                on={showingRetired}
              >
                Retired ({formatNumber(retired.length)})
              </Segment>
            </nav>
          )}
        </div>
      )}

      {shown.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={
            showingRetired
              ? 'Nothing retired'
              : feeTypes.length === 0
                ? 'No fee types yet'
                : 'Nothing of that nature'
          }
          description={
            showingRetired
              ? 'No head of this kind has been taken out of use.'
              : feeTypes.length === 0
                ? 'Add the heads your school charges under — tuition, transport, activity — before building a structure.'
                : 'No head carries this nature. Clear the filter to see the rest.'
          }
          action={
            canEdit &&
            !showingRetired &&
            feeTypes.length === 0 && (
              <Button asChild size="sm">
                <Link href="/fees/types/new">
                  <Plus className="size-4" aria-hidden />
                  New fee type
                </Link>
              </Button>
            )
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((type) => (
            <HeadCard
              key={type.id}
              type={type}
              classCount={classCount}
              mapped={mappedClasses.get(type.id)?.size ?? 0}
              priced={pricedClasses.get(type.id)?.size ?? 0}
              taking={takingByHead.get(type.id) ?? 0}
              raised={raisedByHead.get(type.id) ?? { count: 0, total: 0 }}
              ledger={type.ledger_id ? (ledgerName.get(type.ledger_id) ?? null) : null}
              notes={describeHeadReach(
                type,
                [...(categoriesByHead.get(type.id) ?? [])]
                  .map((id) => categoryName.get(id))
                  .filter(Boolean) as string[],
              )}
            />
          ))}
        </div>
      )}
    </LedgerScreen>
  );
}


/** One nature filter, with how many heads carry it. */
function Chip({
  href,
  on,
  count,
  children,
}: {
  href: string;
  on: boolean;
  count: number;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={on ? 'true' : undefined}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        on
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      {children}
      <span
        className={cn(
          'text-xs tabular-nums',
          on ? 'text-primary-foreground/75' : 'text-muted-foreground/70',
        )}
      >
        {formatNumber(count)}
      </span>
    </Link>
  );
}

/** One half of the in-use / retired switch. */
function Segment({ href, on, children }: { href: string; on: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={on ? 'true' : undefined}
      className={cn(
        'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        on
          ? 'bg-card text-foreground shadow-[var(--card-shadow)]'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </Link>
  );
}

/**
 * One head, as a small report.
 *
 * ── What it says now that it did not ───────────────────────────────────────
 * The card's answer is its reach: how many of the session's classes this head
 * is ticked for, drawn against how many there are. That was a grey chip before,
 * the same size as the words around it, which left the reader to work out
 * whether four classes was most of the school or a corner of it.
 *
 * Its foot carries the two facts that decide whether the reach turns into
 * money: how many of those classes carry a PRICE for this head, and — per
 * nature — the thing that can silently empty it. An optional head's roll, an
 * adhoc head's ceiling, and for the rest the ledger it reports under.
 *
 * An adhoc head gets a different headline, because the class map is not its
 * story: it never joins a price list, and what puts it on a bill is a clerk
 * raising a charge on a named child.
 */
function HeadCard({
  type,
  classCount,
  mapped,
  priced,
  taking,
  raised,
  ledger,
  notes,
}: {
  type: FeeTypeRow;
  classCount: number;
  mapped: number;
  priced: number;
  taking: number;
  /** Adhoc charges standing under this head this session, and their total. */
  raised: { count: number; total: number };
  ledger: string | null;
  notes: string[];
}) {
  const colour = displayFeeColour(type.colour, type.name);
  const dimmed = Boolean(type.archived_at);
  const nature = (type.nature ?? 'mandatory') as FeeNature;
  const adhoc = nature === 'adhoc';
  const share = classCount > 0 ? Math.round((mapped / classCount) * 100) : 0;

  return (
    <Card
      className={cn(
        'group relative h-full gap-0 overflow-hidden py-0 pl-1.5 transition-all',
        'hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md',
        'focus-within:border-primary/45 focus-within:shadow-md',
        // Faded, not hidden and not struck through: a retired head is still a
        // real record somebody may need to open and restore.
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
          {tileInitials(type.label ?? type.code, type.name)}
        </span>

        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-semibold tracking-tight">
            {/* The overlay IS the card's click target — a grid where only the
                title is clickable makes people aim at a 14px word. `z-0` keeps
                it under anything the foot lifts to `z-10`, so a button inside a
                card stays a button. */}
            <Link
              href={`/fees/types/${type.id}`}
              className="rounded-sm after:absolute after:inset-0 after:z-0 after:content-[''] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {type.name}
            </Link>
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {type.code ? type.code : 'No code'}
            <span className="text-muted-foreground/70">
              {' · '}
              {FEE_NATURE_LABELS[nature]}
            </span>
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          {dimmed && <Note>Retired</Note>}
          {!dimmed && !type.is_active && <Note tone="warning">Paused</Note>}
          {type.is_refundable_deposit && <Note tone="info">Deposit</Note>}
        </div>
      </div>

      <div className="space-y-3 px-4 py-3.5">
        {type.description && (
          <p className="break-words text-sm text-muted-foreground">{type.description}</p>
        )}

        {adhoc ? (
          /* An adhoc head has no reach to draw. It is raised on one child at a
             time, for a figure decided then — so the headline is what bounds
             that figure, which is the only thing this screen can say about it. */
          <div>
            <p className="text-2xl leading-none font-semibold tabular-nums tracking-tight">
              {type.max_amount ? formatCurrency(type.max_amount) : 'No limit'}
              <span className="ml-1.5 text-sm font-normal text-muted-foreground">per charge</span>
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Raised case by case — it joins no price list.
            </p>
          </div>
        ) : (
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-2xl leading-none font-semibold tabular-nums tracking-tight">
                {classCount === 0 ? '—' : formatNumber(mapped)}
                <span className="ml-1.5 text-sm font-normal text-muted-foreground">
                  {classCount === 0
                    ? 'no classes yet'
                    : `of ${formatNumber(classCount)} ${classCount === 1 ? 'class' : 'classes'}`}
                </span>
              </p>
              <span
                className={cn(
                  'text-xs tabular-nums',
                  mapped === 0 && classCount > 0
                    ? 'text-warning-strong'
                    : 'text-muted-foreground',
                )}
              >
                {classCount === 0 ? '' : mapped === 0 ? 'Reaches nobody' : `${share}%`}
              </span>
            </div>

            {/* A reach, not a completion: a head meant for two classes is not
                "15% done", so this never turns amber or green. */}
            <span
              className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuenow={mapped}
              aria-valuemin={0}
              aria-valuemax={classCount}
              aria-label={`Ticked for ${mapped} of ${classCount} classes`}
            >
              <span
                className={cn('h-full rounded-full', FEE_RAIL[colour] ?? FEE_RAIL.sky)}
                style={{ width: `${classCount > 0 ? Math.max(share, mapped > 0 ? 2 : 0) : 0}%` }}
              />
            </span>
          </div>
        )}

        {/* How this head is narrowed INSIDE the classes it reaches, in the same
            words the editor uses — a head charged to girls only, or to one fee
            category, or inside a date window, looked identical to one charged
            to everybody until you opened it. */}
        {notes.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {notes.map((note) => (
              <Note key={note}>{note}</Note>
            ))}
          </div>
        )}
      </div>

      <dl className="mt-auto grid grid-cols-2 divide-x divide-border border-t border-border bg-surface/40">
        {adhoc ? (
          /* Not a warning when it is nought. An adhoc head sits idle until
             something happens the school decides to charge for, which is the
             ordinary case and not a gap in anybody's setup. */
          <Fact
            label="Raised"
            value={
              raised.count === 0
                ? 'Nothing yet'
                : `${formatNumber(raised.count)} ${raised.count === 1 ? 'charge' : 'charges'}`
            }
            unit={raised.count === 0 ? 'Idle this session' : `${formatCurrency(raised.total)} in all`}
          />
        ) : (
          <Fact
            label="Priced in"
            value={mapped === 0 ? '—' : `${formatNumber(priced)} of ${formatNumber(mapped)}`}
            unit={
              mapped === 0
                ? 'Nothing to price'
                : priced === 0
                  ? 'On no price list'
                  : priced >= mapped
                    ? 'Fully priced'
                    : `${formatNumber(mapped - priced)} unpriced`
            }
            warn={mapped > 0 && priced < mapped}
          />
        )}

        {nature === 'optional' ? (
          <Fact
            label="Taking it"
            value={formatNumber(taking)}
            unit={taking === 0 ? 'Bills nobody' : taking === 1 ? 'student' : 'students'}
            warn={taking === 0 && !dimmed}
          />
        ) : (
          <Fact
            label="Books"
            value={ledger ?? 'Not mapped'}
            unit={ledger ? 'Reported here' : 'Reports as unmapped'}
            warn={!ledger}
          />
        )}
      </dl>

      {/* A second destination, on the card — for the one job that cannot wait
          until somebody has opened the record. An optional head bills nobody
          until its roll is filled, and an adhoc head bills nobody until a
          charge is raised; both are a different screen from the editor. Lifted
          above the title's overlay so it is a real button rather than a
          decoration the card's own link swallows. */}
      {!dimmed && (nature === 'optional' || adhoc) && (
        <div className="relative z-10 border-t border-border px-4 py-3">
          <Button
            asChild
            size="sm"
            variant={nature === 'optional' && taking === 0 ? 'default' : 'outline'}
            className="w-full"
          >
            <Link href={`/fees/types/${type.id}/students`}>
              <Users className="size-4" aria-hidden />
              {adhoc
                ? 'Open the register'
                : taking === 0
                  ? 'Map students — none yet'
                  : 'Map students'}
            </Link>
          </Button>
        </div>
      )}
    </Card>
  );
}

/** One half of a card's foot. */
function Fact({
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

/** One of the short phrases on a card. */
function Note({
  tone = 'default',
  children,
}: {
  tone?: 'default' | 'info' | 'warning';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'rounded-full border px-2 py-0.5 text-[11px] leading-tight whitespace-nowrap',
        tone === 'info'
          ? 'border-info/40 bg-info-subtle text-info-strong'
          : tone === 'warning'
            ? 'border-warning/50 bg-warning-subtle text-warning-strong'
            : 'border-border bg-card text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}
