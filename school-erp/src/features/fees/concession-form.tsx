'use client';

import { Check, Copy, ListChecks } from '@/components/icon-set';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Form } from '@/components/ui/form';
import { saveConcession } from '@/features/fees/actions';
import {
  CONCESSION_KINDS,
  CONCESSION_KIND_LABELS,
  CONCESSION_KIND_NOTES,
  feeConcessionSchema,
  type FeeConcessionInput,
} from '@/features/fees/schema';
import {
  LedgerFooter,
  LedgerNote,
  LedgerSelect,
  LedgerSheet,
  LedgerSlot,
  LedgerStack,
  LedgerText,
  LedgerToggle,
} from '@/features/fees/ui';
import type { ConcessionRules } from '@/features/fees/concession-rules';
import { applyConcessions } from '@/features/fees/money';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { formatCurrency, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FeeColour, FeeConcessionRow } from '@/types/database';

import { FEE_RAIL, FEE_TILE, tileInitials } from './colour';
import {
  CONCESSION_CHIP,
  CONCESSION_COLOUR,
  describeConcessionValue,
} from './concession-tone';
import type {
  ConcessionCategory,
  ConcessionClass,
  ConcessionFeeType,
  ConcessionPrice,
  ConcessionTarget,
} from './concession-data';

/**
 * The concession editor.
 *
 * Two panes, because the question has two halves: what the discount IS, and
 * where it lands. The left is the thirteen classes and the right is the heads
 * that apply to whichever one is selected — a flat list of every head against
 * every class would be a hundred and sixty rows to answer a question about one.
 *
 * The class list carries a count, so a school can see at a glance which classes
 * they have configured and which they have not reached yet. That is the whole
 * reason the pane exists rather than a dropdown: a dropdown shows one class and
 * hides the twelve you have forgotten.
 */
export function ConcessionForm({
  concession,
  classes,
  feeTypesByClass,
  initialTargets,
  categories,
  prices,
  feeTypeNames,
  concessionRules,
  canEdit,
}: {
  concession: FeeConcessionRow | null;
  classes: ConcessionClass[];
  feeTypesByClass: Record<string, ConcessionFeeType[]>;
  initialTargets: ConcessionTarget[];
  /** The categories a class can be priced for — a structure is one of each. */
  categories: ConcessionCategory[];
  /** Keyed `${classId}:${categoryId}` — what that price list actually charges. */
  prices: Record<string, ConcessionPrice[]>;
  feeTypeNames: Record<string, { name: string; code: string | null; colour: FeeColour }>;
  /**
   * The school's concession rules (0350) — only the per-line ceiling bites here.
   *
   * Passed in so the example is computed by the rule the bill will use rather
   * than by the rule the form can see. A school that caps a line at ₹2,000 and is
   * shown "50% off = ₹4,500" has been told a figure no family will ever get.
   */
  concessionRules: ConcessionRules;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [activeClass, setActiveClass] = useState(classes[0]?.id ?? '');

  // Keyed `${class}:${feeType}`, value = chosen instalments. An empty array is
  // meaningful: it is "every instalment", which is what the null row records.
  const [targets, setTargets] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      initialTargets.map((t) => [`${t.classId}:${t.feeTypeId}`, t.installmentIds]),
    ),
  );

  const form = useForm<FeeConcessionInput>({
    resolver: zodResolver(feeConcessionSchema),
    defaultValues: {
      name: concession?.name ?? '',
      code: concession?.code ?? '',
      kind: concession?.kind ?? 'general',
      concession_type: concession?.concession_type ?? 'percent',
      value: concession?.value ?? 0,
      description: concession?.description ?? '',
      is_active: concession?.is_active ?? true,
    },
  });

  const kind = useWatch({ control: form.control, name: 'kind' });
  const logic = useWatch({ control: form.control, name: 'concession_type' });
  const name = useWatch({ control: form.control, name: 'name' });
  const amount = useWatch({ control: form.control, name: 'value' });
  const code = useWatch({ control: form.control, name: 'code' });

  const feeTypes = feeTypesByClass[activeClass] ?? [];
  const mappedHere = feeTypes.filter((type) => `${activeClass}:${type.id}` in targets).length;
  const countByClass = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const key of Object.keys(targets)) {
      const classId = key.split(':')[0];
      counts[classId] = (counts[classId] ?? 0) + 1;
    }
    return counts;
  }, [targets]);

  function toggleFeeType(feeTypeId: string) {
    const key = `${activeClass}:${feeTypeId}`;
    setTargets((previous) => {
      const next = { ...previous };
      if (key in next) delete next[key];
      else next[key] = [];
      return next;
    });
  }

  function toggleInstallment(feeTypeId: string, installmentId: string, total: number) {
    const key = `${activeClass}:${feeTypeId}`;
    setTargets((previous) => {
      const chosen = previous[key] ?? [];
      const next = chosen.includes(installmentId)
        ? chosen.filter((id) => id !== installmentId)
        : [...chosen, installmentId];
      // Every instalment ticked is the same statement as "all of them", and
      // recording it as the null row keeps it true when a term is added later.
      return { ...previous, [key]: next.length === total ? [] : next };
    });
  }

  /**
   * Every head in this class, or none of them.
   *
   * A school that gives a staff ward "half of everything" was ticking eleven
   * boxes per class across thirteen classes to say it, which is a hundred and
   * forty-three deliberate acts to record one sentence.
   */
  function setAllForClass(on: boolean) {
    setTargets((previous) => {
      const next = { ...previous };
      for (const type of feeTypes) {
        const key = `${activeClass}:${type.id}`;
        if (on) next[key] = next[key] ?? [];
        else delete next[key];
      }
      return next;
    });
  }

  /**
   * This class's map, copied onto every other class.
   *
   * Only onto heads that class actually charges — a head not mapped to a class
   * cannot be discounted there, and writing the row anyway would produce a
   * target the bill never looks at. The chosen instalments carry over because
   * they belong to the head's own plan, not to the class.
   */
  function copyToEveryClass() {
    setTargets((previous) => {
      const next = { ...previous };
      const mine = Object.entries(previous).filter(([key]) => key.startsWith(`${activeClass}:`));

      for (const klass of classes) {
        if (klass.id === activeClass) continue;
        const available = new Set((feeTypesByClass[klass.id] ?? []).map((type) => type.id));
        for (const [key, chosen] of mine) {
          const feeTypeId = key.split(':')[1];
          if (!available.has(feeTypeId)) continue;
          next[`${klass.id}:${feeTypeId}`] = chosen;
        }
      }

      return next;
    });
  }

  /* ---- The worked example ------------------------------------------------ */

  /**
   * Which price list the example is computed against.
   *
   * A structure is one class AND one category, so "what does this come to" has
   * no answer until both are named — the same 50% is ₹6,000 off a General bill
   * and ₹3,000 off an RTE one. The class comes from the pane on the left; the
   * category is asked for here, and defaults to the first one this class is
   * actually priced for rather than to a category with no structure behind it.
   */
  const pricedCategories = useMemo(
    () => categories.filter((category) => (prices[`${activeClass}:${category.id}`] ?? []).length > 0),
    [categories, prices, activeClass],
  );

  const [category, setCategory] = useState<string | null>(null);
  const activeCategory =
    pricedCategories.find((row) => row.id === category)?.id ?? pricedCategories[0]?.id ?? null;

  /**
   * What the rule comes to, computed by the code that charges it.
   *
   * `applyConcessions` is the same function the fee card and the dues list run,
   * so this is not a second reading of the rule — it is the rule, against the
   * school's own prices. The two things it makes visible are the two a
   * percentage hides: that a concession mapped to two of four instalments takes
   * half of what a reader assumes, and that a head left unticked is charged in
   * full however large the number at the top of the form is.
   */
  const example = useMemo(() => {
    if (!activeCategory) return null;

    const list = prices[`${activeClass}:${activeCategory}`] ?? [];
    if (list.length === 0) return null;

    const shaped = {
      name: name || 'This concession',
      concession_type: (logic ?? 'percent') as 'percent' | 'amount',
      value: Number(amount) || 0,
    };

    const lines = list.map((price) => {
      const key = `${activeClass}:${price.feeTypeId}`;
      const targeted = key in targets;
      const chosen = targets[key] ?? [];
      const instalments = Object.entries(price.byInstallment);

      let gross = 0;
      let net = 0;
      let hits = 0;

      if (instalments.length === 0) {
        // A head charged for the year rather than on a plan. One charge, one
        // decision: it is either mapped or it is not.
        gross = price.annual;
        net = targeted ? applyConcessions(gross, [shaped], concessionRules).net : gross;
        if (targeted) hits = 1;
      } else {
        for (const [installmentId, value] of instalments) {
          gross += value;
          // An empty target list means every instalment — the null row — so it
          // must not be read as "none of them".
          const covered = targeted && (chosen.length === 0 || chosen.includes(installmentId));
          net += covered ? applyConcessions(value, [shaped], concessionRules).net : value;
          if (covered) hits += 1;
        }
      }

      const head = feeTypeNames[price.feeTypeId];

      return {
        id: price.feeTypeId,
        name: head?.name ?? 'Unnamed head',
        code: head?.code ?? null,
        colour: head?.colour ?? ('sky' as FeeColour),
        gross,
        net,
        discount: Math.max(0, gross - net),
        hits,
        instalments: instalments.length,
        targeted,
      };
    });

    // The heads this concession touches first: on a price list of eleven, the
    // three it comes off are the answer and the other eight are the context.
    lines.sort((a, b) => b.discount - a.discount || a.name.localeCompare(b.name));

    return {
      lines,
      gross: lines.reduce((sum, line) => sum + line.gross, 0),
      discount: lines.reduce((sum, line) => sum + line.discount, 0),
      net: lines.reduce((sum, line) => sum + line.net, 0),
    };
  }, [activeCategory, activeClass, prices, targets, name, logic, amount, feeTypeNames]);

  function onSubmit(values: FeeConcessionInput) {
    const payload = Object.entries(targets).map(([key, installmentIds]) => {
      const [classId, feeTypeId] = key.split(':');
      return { classId, feeTypeId, installmentIds };
    });

    startTransition(async () => {
      const result = await saveConcession(concession?.id ?? null, values, payload);
      if (handleActionResult(form, result, { successMessage: 'Concession saved.' })) {
        router.push('/fees/concessions');
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <LedgerStack>
          <LedgerSheet
            caption="What the discount is"
            note="Applied per fee type, per instalment, to whichever students the concession is later assigned to."
          >
            <LedgerText
              control={form.control}
              name="name"
              label="Concession name"
              placeholder="Staff concession"
              required
              disabled={!canEdit}
            />
            <LedgerText
              control={form.control}
              name="code"
              label="Code"
              placeholder="SC"
              width="xs"
              disabled={!canEdit}
            />
            {/* The kind, as four cards rather than a dropdown.
                It is the field that decides who may receive the discount, and
                in a select it was one line of text whose meaning lived in a
                hint that changed underneath the reader. Four cards state all
                four rules at once, in the colour each kind is painted in
                everywhere else in the module — so the card being chosen here
                is recognisably the card that will appear in the grid. */}
            <LedgerSlot
              label="Concession type"
              hint="Who may receive it. The kind is what an eligibility rule can be written against, and it does not change the amount."
              error={form.formState.errors.kind?.message}
            >
              <div role="radiogroup" aria-label="Concession type" className="grid gap-2 sm:grid-cols-2">
                {CONCESSION_KINDS.map((value) => {
                  const on = (kind ?? 'general') === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={!canEdit}
                      onClick={() =>
                        form.setValue('kind', value, { shouldDirty: true, shouldValidate: true })
                      }
                      className={cn(
                        'relative overflow-hidden rounded-md border py-2.5 pr-3 pl-4 text-left transition-colors',
                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        on
                          ? 'border-primary bg-primary-subtle/50'
                          : 'border-border hover:bg-accent/50',
                        !canEdit && 'cursor-not-allowed opacity-60',
                      )}
                    >
                      <span
                        className={cn(
                          'absolute inset-y-0 left-0 w-1',
                          FEE_RAIL[CONCESSION_COLOUR[value]] ?? FEE_RAIL.sky,
                        )}
                        aria-hidden
                      />
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[11px] font-medium',
                            CONCESSION_CHIP[value] ?? CONCESSION_CHIP.general,
                          )}
                        >
                          {CONCESSION_KIND_LABELS[value]}
                        </span>
                        {on && <Check className="size-3.5 text-primary-strong" aria-hidden />}
                      </span>
                      <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">
                        {CONCESSION_KIND_NOTES[value]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </LedgerSlot>
            <LedgerSelect
              control={form.control}
              name="concession_type"
              label="Logic"
              required
              disabled={!canEdit}
              options={[
                { value: 'amount', label: 'Fixed amount' },
                { value: 'percent', label: 'Fixed percentage' },
              ]}
              hint="A percentage changes when the price rises, but a fixed amount does not. The name a school gives a concession rarely makes clear which one it means."
              width="sm"
            />
            <LedgerText
              control={form.control}
              name="value"
              label={logic === 'percent' ? 'Percentage' : 'Amount'}
              type="number"
              min={0}
              required
              disabled={!canEdit}
              width="sm"
              prefix={logic === 'percent' ? undefined : '₹'}
              suffix={logic === 'percent' ? '%' : undefined}
              hint="Applied per fee type, per instalment."
            />
            <LedgerToggle
              control={form.control}
              name="is_active"
              label="Active"
              hint="A retired concession stays on the students who already hold it. It is only kept out of new assignments."
              disabled={!canEdit}
              states={{ on: 'Active', off: 'Retired' }}
            />
          </LedgerSheet>

          {/* The card this form is writing, drawn as it will appear in the
              grid. The fields above are eight separate answers; this is the one
              sentence they add up to, and it is the sentence a bursar checks
              before saving — "Staff, 50%, off 6 heads in 13 classes". */}
          <div className="relative overflow-hidden rounded-lg border border-border bg-surface/60 py-4 pr-5 pl-6">
            <span
              className={cn(
                'absolute inset-y-0 left-0 w-1',
                FEE_RAIL[CONCESSION_COLOUR[kind ?? 'general']] ?? FEE_RAIL.sky,
              )}
              aria-hidden
            />
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={cn(
                    'flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tracking-wide',
                    FEE_TILE[CONCESSION_COLOUR[kind ?? 'general']] ?? FEE_TILE.sky,
                  )}
                  aria-hidden
                >
                  {tileInitials(code ?? null, name || 'New concession')}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{name || 'Unnamed concession'}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 font-medium',
                        CONCESSION_CHIP[kind ?? 'general'] ?? CONCESSION_CHIP.general,
                      )}
                    >
                      {CONCESSION_KIND_LABELS[kind ?? 'general']}
                    </span>
                    <span>
                      {Object.keys(targets).length === 0
                        ? 'Comes off nothing yet'
                        : `${formatNumber(Object.keys(targets).length)} head${
                            Object.keys(targets).length === 1 ? '' : 's'
                          } across ${formatNumber(Object.keys(countByClass).length)} ${
                            Object.keys(countByClass).length === 1 ? 'class' : 'classes'
                          }`}
                    </span>
                  </p>
                </div>
              </div>
              <p className="text-2xl leading-none font-semibold tracking-tight tabular-nums">
                {describeConcessionValue(logic === 'percent', Number(amount) || 0)}
              </p>
            </div>
          </div>

          {classes.length === 0 ? (
            <LedgerSheet caption="Where it comes off">
              <p className="px-5 py-8 text-center text-sm text-muted-foreground">
                This academic year has no classes yet, so there is nothing to apply a concession to.
              </p>
            </LedgerSheet>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
              <LedgerSheet
                caption="Classes"
                // Pinned while the right-hand pane scrolls: the heads grid and
                // the worked example under it are longer than a screen, and a
                // reader working down them should not have to scroll back up to
                // find out which class they are configuring.
                className="h-fit lg:sticky lg:top-4"
                aside={
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    {formatNumber(classes.length)}
                  </span>
                }
              >
                <ul className="space-y-0.5 p-1.5">
                  {classes.map((klass, index) => {
                    const on = klass.id === activeClass;
                    const count = countByClass[klass.id] ?? 0;
                    return (
                      <li key={klass.id}>
                        <button
                          type="button"
                          onClick={() => setActiveClass(klass.id)}
                          aria-current={on ? 'true' : undefined}
                          className={cn(
                            // The left rule again, as in the settings index —
                            // one marker for "you are here" across the module.
                            'flex w-full items-center gap-2.5 rounded-r-sm border-l-2 px-3 py-2 text-left text-sm transition-colors',
                            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                            on
                              ? 'border-l-primary bg-primary-subtle font-medium text-primary-subtle-foreground'
                              : 'border-l-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                          )}
                        >
                          <span className="w-4 shrink-0 text-xs tabular-nums opacity-70">
                            {index + 1}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{klass.name}</span>
                          {/* The count is what makes the unconfigured classes
                              visible; a dropdown would hide all twelve. */}
                          <span
                            className={cn(
                              'shrink-0 text-xs tabular-nums',
                              count > 0 ? 'font-semibold text-primary-strong' : 'opacity-50',
                            )}
                          >
                            {count > 0 ? count : '–'}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </LedgerSheet>

              <LedgerSheet
                caption="Heads and instalments this comes off"
                aside={
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <p className="text-xs text-muted-foreground tabular-nums">
                      <span className="font-semibold text-foreground">
                        {formatNumber(mappedHere)}
                      </span>{' '}
                      of {formatNumber(feeTypes.length)} mapped
                    </p>
                    {canEdit && feeTypes.length > 0 && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setAllForClass(mappedHere !== feeTypes.length)}
                        >
                          <ListChecks className="size-4" aria-hidden />
                          {mappedHere === feeTypes.length ? 'Clear class' : 'All heads'}
                        </Button>
                        {/* The one control that turns thirteen identical class
                            maps into one decision. Offered only when there is
                            something here to copy. */}
                        {mappedHere > 0 && classes.length > 1 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={copyToEveryClass}
                            title="Apply this class's heads and instalments to every other class that charges them"
                          >
                            <Copy className="size-4" aria-hidden />
                            Copy to all classes
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                }
              >
                {feeTypes.length === 0 ? (
                  <p className="px-5 py-8 text-center text-sm text-muted-foreground">
                    No fee types are mapped to this class. Map them under Fee types first.
                  </p>
                ) : (
                  // `items-start`: a head with its four instalment chips open
                  // is twice the height of one without, and stretching its
                  // neighbour to match prints an empty half-card beside every
                  // ticked head.
                  <div className="grid items-start gap-3 p-5 sm:grid-cols-2">
                    {feeTypes.map((type) => {
                      const key = `${activeClass}:${type.id}`;
                      const on = key in targets;
                      const chosen = targets[key] ?? [];
                      const all = on && chosen.length === 0;

                      return (
                        <div
                          key={type.id}
                          className={cn(
                            'rounded-sm border p-3.5 transition-colors',
                            on ? 'border-primary/50 bg-primary-subtle/40' : 'border-border',
                          )}
                        >
                          <div className="flex items-start gap-2.5">
                            <Checkbox
                              checked={on}
                              disabled={!canEdit}
                              onCheckedChange={() => toggleFeeType(type.id)}
                              aria-label={`Apply to ${type.name}`}
                            />
                            <span
                              className={cn(
                                'flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                                FEE_TILE[type.colour] ?? FEE_TILE.sky,
                              )}
                              aria-hidden
                            >
                              {tileInitials(type.code, type.name)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium">{type.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {type.installments.length === 0
                                  ? 'No instalment plan'
                                  : type.installments.length === 1
                                    ? 'One instalment'
                                    : all
                                      ? `All ${formatNumber(type.installments.length)} instalments`
                                      : on
                                        ? `${formatNumber(chosen.length)} of ${formatNumber(type.installments.length)} instalments`
                                        : `${formatNumber(type.installments.length)} instalments`}
                              </p>
                            </div>
                          </div>

                          {on && type.installments.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-border pt-3">
                              {type.installments.map((installment) => {
                                const ticked = all || chosen.includes(installment.id);
                                return (
                                  <button
                                    key={installment.id}
                                    type="button"
                                    disabled={!canEdit}
                                    onClick={() =>
                                      toggleInstallment(
                                        type.id,
                                        installment.id,
                                        type.installments.length,
                                      )
                                    }
                                    aria-pressed={ticked}
                                    className={cn(
                                      'flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
                                      'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                      ticked
                                        ? 'border-primary bg-primary text-primary-foreground'
                                        : 'border-border text-muted-foreground hover:bg-accent',
                                    )}
                                  >
                                    {ticked && <Check className="size-3" aria-hidden />}
                                    {installment.name}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </LedgerSheet>
            </div>
          )}

          {/* The worked example: same function, same arithmetic, real prices.
              A concession is written as an instruction — "50%", "₹2,000" — and
              what a school needs to see before saving it is money: what this
              class is charged now, what comes off, and what a family is left
              paying. Computed here, it is checked before it is saved rather
              than in April by a parent holding a bill. */}
          {classes.length > 0 && (
            <LedgerSheet
              caption="What this comes to"
              note="Computed by the same code that discounts a bill, on the values above and the school's own price list."
              aside={
                activeClass && (
                  <span className="rounded-full border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground">
                    {classes.find((klass) => klass.id === activeClass)?.name ?? ''}
                  </span>
                )
              }
            >
              {pricedCategories.length === 0 ? (
                <p className="px-5 py-8 text-center text-sm text-muted-foreground">
                  This class has no live price list yet, so there is nothing to compute a
                  discount against. Build one under Fee structures.
                </p>
              ) : (
                <>
                  {/* Which price list. Only the categories this class is
                      actually priced for: offering the rest would answer with
                      an empty table and look like a fault. */}
                  {pricedCategories.length > 1 && (
                    <LedgerSlot
                      label="Priced as"
                      hint="A structure is one class and one category. The same rule is worth different money in each."
                    >
                      <div className="flex flex-wrap gap-1.5">
                        {pricedCategories.map((row) => {
                          const on = row.id === activeCategory;
                          return (
                            <button
                              key={row.id}
                              type="button"
                              onClick={() => setCategory(row.id)}
                              aria-pressed={on}
                              className={cn(
                                'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                on
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                              )}
                            >
                              {row.name}
                            </button>
                          );
                        })}
                      </div>
                    </LedgerSlot>
                  )}

                  {example === null ? (
                    <p className="px-5 py-8 text-center text-sm text-muted-foreground">
                      Nothing is priced for this class and category.
                    </p>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-border text-left [&>th]:px-5 [&>th]:py-2 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-muted-foreground [&>th]:uppercase">
                              <th>Head</th>
                              <th className="w-36">Applies to</th>
                              <th className="w-28 text-right">Charged</th>
                              <th className="w-28 text-right">Concession</th>
                              <th className="w-28 text-right">Payable</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {example.lines.map((line) => (
                              <tr
                                key={line.id}
                                className={cn(!line.targeted && 'text-muted-foreground')}
                              >
                                <td className="px-5 py-2.5">
                                  <span className="flex items-center gap-2.5">
                                    <span
                                      className={cn(
                                        'flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                                        FEE_TILE[line.colour] ?? FEE_TILE.sky,
                                        !line.targeted && 'opacity-50',
                                      )}
                                      aria-hidden
                                    >
                                      {tileInitials(line.code, line.name)}
                                    </span>
                                    <span className="min-w-0 truncate">{line.name}</span>
                                  </span>
                                </td>
                                <td className="px-5 py-2.5 text-xs">
                                  {!line.targeted
                                    ? 'Not mapped'
                                    : line.instalments === 0
                                      ? 'The whole year'
                                      : line.instalments === 1
                                        ? 'Its one instalment'
                                        : line.hits === line.instalments
                                          ? `All ${formatNumber(line.instalments)} instalments`
                                          : `${formatNumber(line.hits)} of ${formatNumber(line.instalments)} instalments`}
                                </td>
                                <td className="px-5 py-2.5 text-right tabular-nums">
                                  {formatCurrency(line.gross)}
                                </td>
                                <td
                                  className={cn(
                                    'px-5 py-2.5 text-right tabular-nums',
                                    line.discount > 0
                                      ? 'font-medium text-success-strong'
                                      : 'text-muted-foreground',
                                  )}
                                >
                                  {line.discount > 0 ? `− ${formatCurrency(line.discount)}` : '—'}
                                </td>
                                <td className="px-5 py-2.5 text-right font-medium tabular-nums">
                                  {formatCurrency(line.net)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* The three figures the whole screen is for, ruled apart
                          the way the module states money everywhere else. */}
                      <div className="grid gap-px bg-border sm:grid-cols-3 2xl:grid-fill-3">
                        <div className="bg-card px-5 py-3">
                          <p className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                            Charged for the year
                          </p>
                          <p className="mt-1 text-xl font-semibold tabular-nums">
                            {formatCurrency(example.gross)}
                          </p>
                        </div>
                        <div className="bg-card px-5 py-3">
                          <p className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                            Given away
                          </p>
                          <p
                            className={cn(
                              'mt-1 text-xl font-semibold tabular-nums',
                              example.discount > 0 ? 'text-success-strong' : 'text-muted-foreground',
                            )}
                          >
                            {example.discount > 0 ? `− ${formatCurrency(example.discount)}` : '—'}
                          </p>
                        </div>
                        <div className="bg-card px-5 py-3">
                          <p className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                            Family pays
                          </p>
                          <p className="mt-1 text-xl font-semibold tabular-nums">
                            {formatCurrency(example.net)}
                          </p>
                        </div>
                      </div>

                      {/* The rule, said once, where the figures are — because
                          the figures are what prompt the question. */}
                      <LedgerNote tone="info">
                        {logic === 'percent'
                          ? `${Number(amount) || 0}% comes off each mapped instalment, not off the year's total — the two are the same figure only when every instalment is mapped.`
                          : `${formatCurrency(Number(amount) || 0)} comes off each mapped instalment, so a head mapped in four instalments gives away four times that.`}{' '}
                        Where a student holds several concessions, the percentages are summed and
                        capped at 100, then fixed amounts come off what remains.
                      </LedgerNote>

                      {example.discount === 0 && (
                        <LedgerNote tone="warning">
                          This class gets no discount. Check that the amount is above zero and choose at least one fee.
                        </LedgerNote>
                      )}
                    </>
                  )}
                </>
              )}
            </LedgerSheet>
          )}

          <LedgerFooter
            label={concession ? 'Update concession' : 'Create concession'}
            pending={pending}
            canEdit={canEdit}
            /* The bar's own count reads the form's dirty fields, and the
               head/instalment map is React state rather than a field — so left
               to itself it would report "no changes" to somebody who has just
               ticked thirty heads. The mapping is the count worth showing here
               anyway. */
            status={
              <>
                <span className="font-semibold text-foreground">
                  {formatNumber(Object.keys(targets).length)}
                </span>{' '}
                head{Object.keys(targets).length === 1 ? '' : 's'} mapped across{' '}
                {formatNumber(Object.keys(countByClass).length)}{' '}
                {Object.keys(countByClass).length === 1 ? 'class' : 'classes'}.
              </>
            }
            secondary={
              <Button
                type="button"
                variant="outline"
                onClick={() => router.push('/fees/concessions')}
              >
                Cancel
              </Button>
            }
          />
        </LedgerStack>
      </form>
    </Form>
  );
}
