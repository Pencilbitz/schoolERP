'use client';

import { FeeHelp } from '@/features/fees/ui/fee-help';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { CalendarClock, Check, Coins, Layers, Lock, TriangleAlert, Users } from '@/components/icons';
import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { buildFeeStructures } from '@/features/fees/actions';
import type {
  BuilderCategory,
  BuilderClass,
  BuilderHead,
  BuilderPair,
} from '@/features/fees/builder-data';
import { FEE_TILE, displayFeeColour, tileInitials } from '@/features/fees/colour';
import { splitAcrossInstallments } from '@/features/fees/money';
import { FEE_NATURE_LABELS } from '@/features/fees/schema';
import type { ScheduleOption } from '@/features/fees/structure-grid';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Build a school's whole price book from the sentence a fee committee agreed.
 *
 * ── What setting a fee structure up used to cost ──────────────────────────
 * One cell at a time. Open a class, open a category, switch a head on, open its
 * dialog, choose a plan, tick the instalments, type a figure into each, save —
 * then again for the next head, the next category, the next class. Seven
 * classes, three categories and six heads is a hundred and twenty-six of those,
 * and most of the work is dividing an annual figure by four, by hand, with a
 * fresh chance to typo every time. A school's first day on this product was
 * spent doing arithmetic.
 *
 * The committee's decision is four sentences: these classes, on this plan,
 * these heads at these annual figures, and RTE pays nothing while staff wards
 * pay half. This screen is those four sentences, and it writes every cell they
 * imply.
 *
 * ── Why a percentage rather than a second set of prices ───────────────────
 * Nobody prices RTE from scratch. They price the school and then say what RTE
 * pays OF it — which is also the form that stays true next April, when the base
 * moves and a school with eight hand-typed lists has to remember which seven to
 * move with it.
 *
 * ── Why it can be read before it is run ───────────────────────────────────
 * The whole result is worked out here as you tick — what will be written, what
 * will be skipped and why, and what each class will come to. A bulk write that
 * can only be understood after the fact is one a school is right to be afraid
 * of, and fear of this screen would send them back to the hundred and twenty-six
 * dialogs. The server re-checks everything anyway: the locks in particular,
 * because a lock that was true when the page loaded is not a lock at the moment
 * of writing.
 */

/** What one class × category pair would become if the build ran now. */
interface Outcome {
  classId: string;
  className: string;
  categoryId: string;
  categoryName: string;
  /** The heads that would actually be written there. */
  heads: string[];
  total: number;
  verdict: 'write' | 'replace' | 'priced' | 'unoffered' | 'unreachable' | 'locked';
}

const VERDICT_WHY: Record<Outcome['verdict'], string> = {
  write: 'Will be built',
  replace: 'Will be rebuilt — its current prices are replaced',
  priced: 'Already priced — left alone',
  unoffered: 'This category is not offered to the class',
  unreachable: 'None of these heads reach this class and category',
  locked: 'Already collected — its prices are fixed for this session',
};

export function StructureBuilder({
  classes,
  categories,
  heads,
  schedules,
  pairs,
  canEdit,
}: {
  classes: BuilderClass[];
  categories: BuilderCategory[];
  heads: BuilderHead[];
  schedules: ScheduleOption[];
  pairs: BuilderPair[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [replace, setReplace] = useState(false);

  const [classIds, setClassIds] = useState<Set<string>>(new Set());
  const [percents, setPercents] = useState<Record<string, string>>({});
  const [chosenCategories, setChosenCategories] = useState<Set<string>>(new Set());
  /**
   * The plan with the most instalments, not the first alphabetically.
   *
   * A session usually carries two: the term or monthly plan almost everything
   * is billed on, and a one-shot "Annual" plan that exists for the admission
   * fee. Sorted by name, the one-shot wins — so the screen opened offering to
   * charge a school's whole fee in a single April instalment, which is both
   * wrong and the kind of wrong somebody only notices in July.
   */
  const [scheduleId, setScheduleId] = useState(
    () =>
      [...schedules].sort((a, b) => b.installments.length - a.installments.length)[0]?.id ?? '',
  );
  const [annual, setAnnual] = useState<Record<string, string>>({});
  const [perHeadInstallments, setPerHeadInstallments] = useState<Record<string, Set<string>>>({});

  const schedule = schedules.find((option) => option.id === scheduleId) ?? null;
  const installments = useMemo(() => schedule?.installments ?? [], [schedule]);

  /** A head is priced only once it has been given a figure. */
  const pricedHeads = useMemo(
    () => heads.filter((head) => Number(annual[head.id]) > 0),
    [heads, annual],
  );

  const priced = useMemo(() => new Set(pairs.filter((pair) => pair.priced > 0).map((pair) => `${pair.classId}:${pair.categoryId}`)), [pairs]);
  const lockedPairs = useMemo(
    () => new Set(pairs.filter((pair) => pair.locked.length > 0).map((pair) => `${pair.classId}:${pair.categoryId}`)),
    [pairs],
  );

  /** What this head costs a student in this category, for the whole year. */
  function annualFor(headId: string, categoryId: string): number {
    const base = Number(annual[headId]) || 0;
    const percent = percentOf(categoryId);
    return Math.max(0, Math.round((base * percent) / 100));
  }

  function percentOf(categoryId: string): number {
    const raw = percents[categoryId];
    if (raw === undefined || raw.trim() === '') return 100;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.max(0, value) : 100;
  }

  function installmentsFor(headId: string): string[] {
    const chosen = perHeadInstallments[headId];
    if (!chosen || chosen.size === 0) return installments.map((row) => row.id);
    return installments.filter((row) => chosen.has(row.id)).map((row) => row.id);
  }

  /**
   * Every pair the current choices touch, with its verdict.
   *
   * Recomputed on every tick, which sounds expensive and is not: fifteen
   * classes by eight categories by twenty heads is a few thousand comparisons
   * over arrays already in memory, and the alternative — asking the server what
   * a tick would do — makes a form that is mostly ticking feel like a form that
   * is mostly waiting.
   */
  const outcomes = useMemo<Outcome[]>(() => {
    const out: Outcome[] = [];

    for (const klass of classes) {
      if (!classIds.has(klass.id)) continue;
      const mapped = new Set(klass.heads);
      const offered = new Set(klass.categories);

      for (const category of categories) {
        if (!chosenCategories.has(category.id)) continue;

        const key = `${klass.id}:${category.id}`;
        const usable = pricedHeads.filter((head) => {
          if (!mapped.has(head.id)) return false;
          // A head that names categories is charged only in those (0188).
          return head.categories.length === 0 || head.categories.includes(category.id);
        });

        const total = usable.reduce((sum, head) => {
          const chosen = installmentsFor(head.id);
          if (chosen.length === 0) return sum;
          // Totalled from the SPLIT, not from the annual figure — the split is
          // what gets written, and a preview that quotes the input rather than
          // the output is a preview of the wrong thing.
          return sum + splitAcrossInstallments(annualFor(head.id, category.id), chosen.length).reduce((a, b) => a + b, 0);
        }, 0);

        const verdict: Outcome['verdict'] = !offered.has(category.id)
          ? 'unoffered'
          : usable.length === 0
            ? 'unreachable'
            : lockedPairs.has(key)
              ? 'locked'
              : priced.has(key)
                ? replace
                  ? 'replace'
                  : 'priced'
                : 'write';

        out.push({
          classId: klass.id,
          className: klass.name,
          categoryId: category.id,
          categoryName: category.name,
          heads: usable.map((head) => head.name),
          total,
          verdict,
        });
      }
    }

    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classes, categories, classIds, chosenCategories, pricedHeads, annual, percents, perHeadInstallments, installments, priced, lockedPairs, replace]);

  const willWrite = outcomes.filter((row) => row.verdict === 'write' || row.verdict === 'replace');
  const willSkip = outcomes.filter((row) => row.verdict !== 'write' && row.verdict !== 'replace');
  const blocked = willWrite.length === 0 || !scheduleId || installments.length === 0;

  function toggleClass(id: string) {
    setClassIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleCategory(id: string) {
    setChosenCategories((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleInstallment(headId: string, installmentId: string) {
    setPerHeadInstallments((previous) => {
      const current = previous[headId] ?? new Set(installments.map((row) => row.id));
      const next = new Set(current);
      if (next.has(installmentId)) next.delete(installmentId);
      else next.add(installmentId);
      return { ...previous, [headId]: next };
    });
  }

  function build() {
    startTransition(async () => {
      const result = await buildFeeStructures({
        class_ids: [...classIds],
        schedule_id: scheduleId,
        categories: [...chosenCategories].map((id) => ({
          category_id: id,
          percent: percentOf(id),
        })),
        heads: pricedHeads.map((head) => ({
          fee_type_id: head.id,
          annual: Number(annual[head.id]) || 0,
          // Sent as an explicit list only when it is NOT every instalment —
          // an empty list means "all of them", so a plan that gains a term
          // later still charges this head in it.
          installment_ids:
            installmentsFor(head.id).length === installments.length ? [] : installmentsFor(head.id),
        })),
        replace,
      });

      toastResult(result, 'Price lists built.');
      if (result.ok) {
        setConfirming(false);
        router.push('/fees/structures');
      }
    });
  }

  if (schedules.length === 0) {
    return (
      <Blocker
        icon={<CalendarClock className="size-5" />}
        title="This academic year has no fee schedule"
        body="Every amount is stored against an instalment, so a price list cannot exist until there is a plan to attach it to. Create one — a term plan or a monthly one — and this screen will be able to price against it."
        href="/fees/schedules"
        cta="Create a fee schedule"
      />
    );
  }

  if (classes.length === 0) {
    return (
      <Blocker
        icon={<Users className="size-5" />}
        title="No classes in this academic year"
        body="A price list is built per class, so there is nothing for this screen to build until the session has some."
        href="/settings/classes"
        cta="Go to classes"
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* ---- 1. Classes -------------------------------------------------- */}
      <Step
        n={1}
        icon={<Users className="size-4.5" />}
        title="Which classes"
        hint="The same prices are written to every class you tick. Price the ones that agree, then come back for the ones that differ."
        done={classIds.size > 0}
        action={
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setClassIds(
                classIds.size === classes.length ? new Set() : new Set(classes.map((k) => k.id)),
              )
            }
          >
            {classIds.size === classes.length ? 'Clear all' : 'Select all'}
          </Button>
        }
      >
        <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
          {classes.map((klass) => {
            // A class with no category or no head cannot carry a price list,
            // and offering it as a tick would write nothing and say nothing.
            const reachable = klass.categories.length > 0 && klass.heads.length > 0;
            return (
              <li key={klass.id}>
                <Tickable
                  on={classIds.has(klass.id)}
                  disabled={!reachable}
                  onToggle={() => toggleClass(klass.id)}
                  title={reachable ? undefined : 'Nothing is mapped to this class yet'}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{klass.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {reachable
                        ? `${formatNumber(klass.categories.length)} ${klass.categories.length === 1 ? 'category' : 'categories'} · ${formatNumber(klass.heads.length)} ${klass.heads.length === 1 ? 'head' : 'heads'}`
                        : klass.categories.length === 0
                          ? 'No category offered here'
                          : 'No head reaches this class'}
                    </span>
                  </span>
                </Tickable>
              </li>
            );
          })}
        </ul>
      </Step>

      {/* ---- 2. Categories and what each pays ---------------------------- */}
      <Step
        n={2}
        icon={<Layers className="size-4.5" />}
        title="Which categories, and what each pays"
        hint="A percentage of the annual figures below. 100 is the full fee, 0 is free, and 50 is half. This is how a concession is agreed, and it stays correct when the base price changes."
        done={chosenCategories.size > 0}
      >
        {categories.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No fee categories yet. Add one under{' '}
            <Link href="/fees/categories" className="underline">
              fee categories
            </Link>{' '}
            — every student is billed from one.
          </p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
            {categories.map((category) => {
              const on = chosenCategories.has(category.id);
              const colour = displayFeeColour(category.colour, category.name);
              const percent = percentOf(category.id);

              return (
                <li
                  key={category.id}
                  className={cn(
                    'flex items-center gap-3 rounded-md border px-3 py-2 transition-colors',
                    on ? 'border-primary/45 bg-primary-subtle/30' : 'border-border',
                  )}
                >
                  <Tickable on={on} onToggle={() => toggleCategory(category.id)} className="flex-1">
                    <span className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span
                        className={cn(
                          'flex size-7 shrink-0 items-center justify-center rounded text-[0.65rem] font-semibold',
                          FEE_TILE[colour] ?? FEE_TILE.sky,
                        )}
                        aria-hidden
                      >
                        {tileInitials(category.code, category.name)}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{category.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {!on
                            ? 'Not included'
                            : percent === 100
                              ? 'Pays the full fee'
                              : percent === 0
                                ? 'Pays nothing'
                                : `Pays ${formatNumber(percent)}% of it`}
                        </span>
                      </span>
                    </span>
                  </Tickable>

                  <span className="flex shrink-0 items-center gap-1">
                    <Input
                      type="number"
                      min={0}
                      max={500}
                      inputMode="decimal"
                      disabled={!on}
                      aria-label={`What ${category.name} pays, as a percentage`}
                      className="w-20 text-right tabular-nums"
                      placeholder="100"
                      value={percents[category.id] ?? ''}
                      onChange={(event) =>
                        setPercents((previous) => ({
                          ...previous,
                          [category.id]: event.target.value,
                        }))
                      }
                    />
                    <span className="text-sm text-muted-foreground">%</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Step>

      {/* ---- 3. The plan ------------------------------------------------- */}
      <Step
        n={3}
        icon={<CalendarClock className="size-4.5" />}
        title="When it falls due"
        hint="Every amount is charged in an instalment. Choose the plan these prices are billed on. Each fee head can still be limited to some of its instalments below."
        done={Boolean(scheduleId) && installments.length > 0}
      >
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[16rem] flex-1 space-y-2">
            <Label htmlFor="build-schedule">Fee schedule</Label>
            <Select
              value={scheduleId}
              onValueChange={(next) => {
                setScheduleId(next);
                // Another plan's instalments are different rows entirely, so
                // carrying per-head selections across would charge instalments
                // nobody chose.
                setPerHeadInstallments({});
              }}
            >
              <SelectTrigger id="build-schedule">
                <SelectValue placeholder="Pick a schedule">{schedule?.name}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {schedules.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.name} — {formatNumber(option.installments.length)}{' '}
                    {option.installments.length === 1 ? 'instalment' : 'instalments'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="min-w-0 flex-[2]">
            {installments.length === 0 ? (
              <p className="text-sm text-warning-strong">
                This plan has no instalments yet, so nothing can be priced against it. Add them
                under{' '}
                <Link href="/fees/schedules" className="underline">
                  fee schedules
                </Link>
                .
              </p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {installments.map((installment) => (
                  <li
                    key={installment.id}
                    className="rounded-full border border-border bg-surface/60 px-3 py-1 text-xs"
                  >
                    <span className="font-medium">{installment.name}</span>
                    <span className="text-muted-foreground">
                      {' · '}
                      {formatDate(installment.due_start_date)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Step>

      {/* ---- 4. The heads and their annual prices ------------------------ */}
      <Step
        n={4}
        icon={<Coins className="size-4.5" />}
        title="What each head costs for the year"
        hint="Type the annual figure a committee agreed. It is divided across the instalments for you, to the rupee, and the division always adds back to what you typed."
        done={pricedHeads.length > 0}
      >
        {heads.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No fee heads yet. Add the heads your school charges under —{' '}
            <Link href="/fees/types" className="underline">
              fee types
            </Link>{' '}
            — before building a structure.
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
            {heads.map((head) => {
              const colour = displayFeeColour(head.colour, head.name);
              const value = Number(annual[head.id]) || 0;
              const chosen = installmentsFor(head.id);
              const split = splitAcrossInstallments(value, chosen.length);
              const even = split.length > 0 && split.every((part) => part === split[0]);

              return (
                <li key={head.id} className={cn('px-3.5 py-3', value > 0 && 'bg-primary-subtle/15')}>
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                        FEE_TILE[colour] ?? FEE_TILE.sky,
                        value === 0 && 'opacity-55',
                      )}
                      aria-hidden
                    >
                      {tileInitials(head.code, head.name)}
                    </span>

                    <span className="min-w-[10rem] flex-1">
                      <span className="block truncate text-sm font-medium">{head.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {FEE_NATURE_LABELS[head.nature]}
                        {head.categories.length > 0 && ' · charged in some categories only'}
                      </span>
                    </span>

                    <span className="flex shrink-0 items-center gap-2">
                      <Label htmlFor={`annual-${head.id}`} className="text-xs text-muted-foreground">
                        Per annum
                      </Label>
                      <Input
                        id={`annual-${head.id}`}
                        type="number"
                        min={0}
                        inputMode="decimal"
                        placeholder="0.00"
                        className="w-32 text-right tabular-nums"
                        value={annual[head.id] ?? ''}
                        onChange={(event) =>
                          setAnnual((previous) => ({ ...previous, [head.id]: event.target.value }))
                        }
                      />
                    </span>
                  </div>

                  {/* The division, printed. A school that can see 24,000 become
                      four 6,000s trusts the box; one that cannot is going to
                      open a calculator and check, which is the work this screen
                      exists to remove. */}
                  {value > 0 && installments.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-11">
                      {installments.map((installment) => {
                        const on = chosen.includes(installment.id);
                        const index = chosen.indexOf(installment.id);
                        return (
                          <button
                            key={installment.id}
                            type="button"
                            role="checkbox"
                            aria-checked={on}
                            onClick={() => toggleInstallment(head.id, installment.id)}
                            className={cn(
                              'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors',
                              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                              on
                                ? 'border-primary/45 bg-primary-subtle/50 text-foreground'
                                : 'border-border text-muted-foreground line-through hover:text-foreground',
                            )}
                          >
                            {on && <Check className="size-3" aria-hidden />}
                            <span>{installment.name}</span>
                            {on && (
                              <span className="font-semibold tabular-nums">
                                {formatCurrency(split[index] ?? 0)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                      {!even && chosen.length > 1 && (
                        <span className="text-[0.7rem] text-muted-foreground">
                          The odd rupee goes on the first instalment
                        </span>
                      )}
                      {chosen.length === 0 && (
                        <span className="text-xs text-warning-strong">
                          Charged in no instalment, so this fee head would bill nothing
                        </span>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Step>

      {/* ---- What it comes to -------------------------------------------- */}
      {outcomes.length > 0 && <Preview outcomes={outcomes} categories={categories} />}

      {/* Pinned to the bottom of the column, because the form is four sections
          long and the answer to "is this right yet" should not be a scroll away
          from the button that acts on it. `sticky` rather than `fixed`: the
          shell's sidebar width is not a variable this component can know, and a
          fixed bar guesses it wrong on every breakpoint. */}
      <div className="sticky bottom-4 z-30">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-card border border-border bg-card px-4 py-3 shadow-[var(--card-shadow)]">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">
              {willWrite.length === 0
                ? 'Nothing to build yet'
                : `${formatNumber(willWrite.length)} price ${willWrite.length === 1 ? 'list' : 'lists'} ready to build`}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {willWrite.length === 0
                ? 'Tick classes and categories, then give at least one head a price.'
                : `${formatNumber(pricedHeads.length)} ${pricedHeads.length === 1 ? 'head' : 'heads'} across ${formatNumber(classIds.size)} ${classIds.size === 1 ? 'class' : 'classes'}${willSkip.length > 0 ? ` · ${formatNumber(willSkip.length)} skipped` : ''}`}
            </p>
          </div>

          <Button
            type="button"
            disabled={!canEdit || blocked || pending}
            onClick={() => setConfirming(true)}
          >
            Review and build
          </Button>
        </div>
      </div>

      {confirming && (
        <ConfirmDialog
          write={willWrite}
          skip={willSkip}
          replace={replace}
          onReplace={setReplace}
          somethingPriced={outcomes.some(
            (row) => row.verdict === 'priced' || row.verdict === 'replace',
          )}
          pending={pending}
          onConfirm={build}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/** One numbered step of the form, ruled like a panel rather than a wizard page. */
function Step({
  n,
  icon,
  title,
  hint,
  done,
  action,
  children,
}: {
  n: number;
  icon: React.ReactNode;
  title: string;
  hint: string;
  done: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-card border border-border bg-card">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-3">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            done ? 'bg-success-subtle text-success-strong' : 'bg-muted text-muted-foreground',
          )}
          aria-hidden
        >
          {done ? <Check className="size-4.5" /> : icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">
            <span className="text-muted-foreground tabular-nums">{n}. </span>
            {title}
          </p>
        </div>
        <FeeHelp iconOnly title={title}>{hint}</FeeHelp>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

/**
 * What the build would come to, as the price book it is about to write.
 *
 * The same grid the structure screens print — classes down, categories across —
 * so the thing being previewed is recognisably the thing that will exist
 * afterwards, rather than a list of intentions in a different shape.
 */
function Preview({
  outcomes,
  categories,
}: {
  outcomes: Outcome[];
  categories: BuilderCategory[];
}) {
  const classRows = [...new Map(outcomes.map((row) => [row.classId, row.className])).entries()];
  const columns = categories.filter((category) =>
    outcomes.some((row) => row.categoryId === category.id),
  );

  return (
    <section className="overflow-hidden rounded-card border border-border bg-card">
      <div className="border-b border-border bg-surface px-4 py-3">
        <p className="text-sm font-semibold">What this will write</p>
        <p className="text-xs text-muted-foreground">
          The price book as it will stand. Every figure is the sum of the instalments,
          not the annual box, because the instalments are what bills.
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="border-b border-border bg-surface/60">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              <th className="min-w-[10rem]">Class</th>
              {columns.map((category) => (
                <th key={category.id} className="min-w-[9rem] text-right">
                  <span className="normal-case">{category.name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {classRows.map(([classId, className]) => (
              <tr key={classId}>
                <td className="px-4 py-2.5 font-medium">{className}</td>
                {columns.map((category) => {
                  const cell = outcomes.find(
                    (row) => row.classId === classId && row.categoryId === category.id,
                  );
                  const writing = cell?.verdict === 'write' || cell?.verdict === 'replace';

                  return (
                    <td
                      key={category.id}
                      className={cn(
                        'px-4 py-2.5 text-right',
                        cell?.verdict === 'replace' && 'bg-warning-subtle/40',
                        cell?.verdict === 'write' && 'bg-success-subtle/30',
                      )}
                    >
                      {writing ? (
                        <>
                          <span className="block font-semibold tabular-nums">
                            {formatCurrency(cell.total)}
                          </span>
                          <span
                            className={cn(
                              'mt-0.5 block text-[0.7rem]',
                              cell.verdict === 'replace'
                                ? 'font-medium text-warning-strong'
                                : 'text-muted-foreground',
                            )}
                          >
                            {cell.verdict === 'replace'
                              ? `Replaces what is there · ${formatNumber(cell.heads.length)} heads`
                              : `${formatNumber(cell.heads.length)} ${cell.heads.length === 1 ? 'head' : 'heads'}`}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {cell ? VERDICT_WHY[cell.verdict] : '—'}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * The last thing before a bulk write.
 *
 * It states the two counts, and then — only when something WOULD be overwritten
 * — offers the switch that allows it. A replace toggle that is always on screen
 * is one somebody eventually flips out of habit; one that appears with the
 * sentence naming what it would destroy is a decision.
 */
function ConfirmDialog({
  write,
  skip,
  replace,
  onReplace,
  somethingPriced,
  pending,
  onConfirm,
  onClose,
}: {
  write: Outcome[];
  skip: Outcome[];
  replace: boolean;
  onReplace: (next: boolean) => void;
  somethingPriced: boolean;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const replacing = write.filter((row) => row.verdict === 'replace');
  const locked = skip.filter((row) => row.verdict === 'locked');

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] sm:max-h-[85vh] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Build these price lists</DialogTitle>
          <DialogDescription>
            {write.length === 0
              ? 'Nothing would be written.'
              : `${formatNumber(write.length)} class and category ${write.length === 1 ? 'pair' : 'pairs'} will be priced${skip.length > 0 ? `, and ${formatNumber(skip.length)} passed over` : ''}.`}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
          {somethingPriced && (
            <div className="space-y-2 rounded-md border border-warning/50 bg-warning-subtle px-3.5 py-3">
              <div className="flex items-start gap-2.5">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                <p className="min-w-0 flex-1 text-sm text-warning-strong">
                  <strong className="font-semibold">Some of these are already priced.</strong>{' '}
                  {replace
                    ? `Their current prices will be deleted and rebuilt — ${formatNumber(replacing.length)} ${replacing.length === 1 ? 'list' : 'lists'}. That cannot be undone from this screen.`
                    : 'They will be left exactly as they are. Turn this on only if you mean to overwrite them.'}
                </p>
              </div>
              <div className="flex items-center gap-2.5 pl-6.5">
                <Switch
                  checked={replace}
                  onCheckedChange={onReplace}
                  aria-label="Rebuild price lists that already have prices"
                />
                <span className="text-sm text-warning-strong">
                  Rebuild lists that already have prices
                </span>
              </div>
            </div>
          )}

          {locked.length > 0 && (
            <p className="flex items-start gap-2.5 rounded-md border border-info/50 bg-info-subtle/60 px-3.5 py-2.5 text-sm text-info-strong">
              <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                <strong className="font-semibold">
                  {formatNumber(locked.length)}{' '}
                  {locked.length === 1 ? 'list has' : 'lists have'} already been collected
                </strong>{' '}
                and cannot be touched, whatever this screen is told — what those families were
                billed has to keep matching what they paid.{' '}
                {locked.map((row) => `${row.className} · ${row.categoryName}`).join(', ')}.
              </span>
            </p>
          )}

          {write.length > 0 && (
            <div>
              <p className="eyebrow mb-1.5">Will be built</p>
              {/* Two columns only when there are two things to put in them. The
                  hairline grid paints its gaps with the border colour, so a
                  lone entry in a two-column grid sits beside a grey rectangle
                  that reads as a second, broken row. */}
              <ul
                className={cn(
                  'grid gap-px overflow-hidden rounded-md border border-border bg-border',
                  write.length > 1 && 'sm:grid-cols-2',
                )}
              >
                {write.map((row) => (
                  <li
                    key={`${row.classId}:${row.categoryId}`}
                    className="flex items-baseline justify-between gap-3 bg-card px-3 py-2"
                  >
                    <span className="min-w-0 truncate text-sm">
                      {row.className}
                      <span className="text-muted-foreground"> · {row.categoryName}</span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {formatCurrency(row.total)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {skip.length > 0 && (
            <div>
              <p className="eyebrow mb-1.5">Passed over</p>
              <ul className="space-y-1">
                {skip.map((row) => (
                  <li
                    key={`${row.classId}:${row.categoryId}`}
                    className="flex flex-wrap items-baseline gap-x-2 text-xs"
                  >
                    <span className="font-medium">
                      {row.className} · {row.categoryName}
                    </span>
                    <span className="text-muted-foreground">{VERDICT_WHY[row.verdict]}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={onConfirm} disabled={pending || write.length === 0}>
            {pending
              ? 'Building…'
              : `Build ${formatNumber(write.length)} price ${write.length === 1 ? 'list' : 'lists'}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The screen cannot run at all until something upstream exists. */
function Blocker({
  icon,
  title,
  body,
  href,
  cta,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  href: string;
  cta: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-card border border-warning/50 bg-warning-subtle px-4 py-4">
      <span
        className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-warning/20 text-warning-strong"
        aria-hidden
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-semibold text-warning-strong">{title}</p>
        <p className="text-sm text-warning-strong/85">{body}</p>
      </div>
      <Button asChild size="sm" variant="outline">
        <Link href={href}>{cta}</Link>
      </Button>
    </div>
  );
}
