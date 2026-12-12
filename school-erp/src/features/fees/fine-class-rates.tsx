'use client';

import { Ban, CornerRightDown, RotateCcw, TriangleAlert } from '@/components/icon-set';
import { useMemo } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { describeFineCharge, describeFineCeiling } from '@/features/fees/fine-policy';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FeeFineRow } from '@/types/database';

import type { FineClass } from './fine-data';

/**
 * What each class is charged, where it differs from the rule — 0494.
 *
 * ── The sentence this screen exists for ────────────────────────────────────
 *   "Ten rupees a day for the seniors, five for the primary,
 *    and we don't fine LKG at all."
 *
 * Every school says a version of it, and until this table the only way to
 * express it was to build the same rule three times with a different number in
 * it and then split the class map between the three so none of them claimed
 * another's lines. Four bands meant four names, four grace periods, four
 * ceilings and four effective dates — and the day the grace period changed it
 * had to change in four places or the bands quietly disagreed.
 *
 * ── Why blank means "the rule" rather than "nothing" ───────────────────────
 * The overwhelmingly common answer for a class is "whatever the rule says", and
 * a screen that made a school type that answer twenty times would be answered
 * wrong nineteen times. So an empty field inherits, the rule's own figure is
 * shown as the placeholder so the reader can see what they are inheriting, and
 * a class is only ever an exception because somebody typed into it.
 *
 * Zero is NOT blank. A school may write a rate of nothing and mean it; that is
 * a different statement from "we do not fine them", which is what the Spare
 * button says and what prints differently on every register.
 *
 * ── Why the effective column is words and not a figure ─────────────────────
 * The figure belongs to a due date and an outstanding amount, and this table
 * has neither — the worked example below the form does, and computes it with
 * the engine. What a reader needs HERE is the rule as it now reads for this
 * class, checkable against what they just typed, in the same wording the
 * register prints. Same function, so the two cannot drift.
 */

/** One class's override, as the editor holds it — strings, like every form. */
export interface ClassRateDraft {
  /** Blank inherits the rule. Not the same as "0". */
  value: string;
  /** Blank inherits the rule's ceiling, which may itself be uncapped. */
  max: string;
  exempt: boolean;
}

export type ClassRateValue = Record<string, ClassRateDraft>;

const BLANK: ClassRateDraft = { value: '', max: '', exempt: false };

/** Whether a draft says anything at all. An empty one is not an override. */
export function rateSaysSomething(draft: ClassRateDraft | undefined): boolean {
  if (!draft) return false;
  return draft.exempt || draft.value.trim() !== '' || draft.max.trim() !== '';
}

export function FineClassRates({
  classes,
  rule,
  slabCount,
  value,
  onChange,
  /** Classes this rule actually reaches. Rating one it does not is a no-op. */
  reaches,
  /** Classes the map names, so a spared one can be called out as contradictory. */
  mapped,
  bounce,
  disabled,
}: {
  classes: FineClass[];
  /** The rule as the form currently holds it — the figures a blank inherits. */
  rule: Pick<FeeFineRow, 'fine_type' | 'value' | 'max_amount'>;
  slabCount: number;
  value: ClassRateValue;
  onChange: (next: ClassRateValue) => void;
  reaches: (classId: string) => boolean;
  mapped: (classId: string) => boolean;
  bounce: boolean;
  disabled?: boolean;
}) {
  // A slab rule charges what its bands say — `lateFeeFor` never reads
  // `fine.value` on one — so a per-class rate would be a figure the school set
  // and the engine ignored. Sparing a class still means what it always means.
  const slabbed = rule.fine_type === 'slab';
  const percentish = rule.fine_type === 'percent' || rule.fine_type === 'daily_percent';

  const ruleCharge = describeFineCharge(rule, formatCurrency, { slabCount });
  const ruleCeiling = describeFineCeiling(rule, formatCurrency);

  const counts = useMemo(() => {
    const drafts = classes.map((klass) => value[klass.id]);
    return {
      rated: drafts.filter((draft) => draft && !draft.exempt && rateSaysSomething(draft)).length,
      spared: drafts.filter((draft) => draft?.exempt).length,
    };
  }, [classes, value]);

  function set(classId: string, patch: Partial<ClassRateDraft>) {
    const next = { ...value };
    const draft = { ...(next[classId] ?? BLANK), ...patch };

    // A draft that says nothing is removed rather than kept as an empty row.
    // Held, it would save nothing and read on the next load as a class nobody
    // had touched — so the two states are collapsed here, where a reader can
    // see the field go back to its placeholder.
    if (rateSaysSomething(draft)) next[classId] = draft;
    else delete next[classId];

    onChange(next);
  }

  /**
   * Copy one class's answer down the list.
   *
   * The single most useful thing on this screen, because the sentence a school
   * is writing is almost always a BAND — "Class VI and above pay twenty" — and
   * the classes are already in the school's own order. Without it a nine-class
   * band is nine identical typings and one of them ends up as 2 instead of 20.
   */
  function fillDown(fromIndex: number) {
    if (disabled) return;
    const source = value[classes[fromIndex].id] ?? BLANK;
    const next = { ...value };

    for (const klass of classes.slice(fromIndex + 1)) {
      if (!reaches(klass.id)) continue;
      // A spared class is not overwritten by a fill: sparing is a deliberate
      // carve-out and the fill is a bulk convenience, so the smaller, more
      // specific statement wins rather than being silently undone.
      if (next[klass.id]?.exempt && !source.exempt) continue;
      if (rateSaysSomething(source)) next[klass.id] = { ...source };
      else delete next[klass.id];
    }

    onChange(next);
  }

  const contradictions = classes.filter(
    (klass) => value[klass.id]?.exempt && mapped(klass.id),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-muted-foreground">
          {counts.rated === 0 && counts.spared === 0 ? (
            <>
              Every class is charged the rule — <span className="font-medium">{ruleCharge}</span>
              {slabbed ? '' : `, ${ruleCeiling.toLowerCase()}`}. Type over a class to change it.
            </>
          ) : (
            <>
              <span className="font-medium tabular-nums">
                {counts.rated} {counts.rated === 1 ? 'class pays' : 'classes pay'}
              </span>{' '}
              something else
              {counts.spared > 0 && (
                <>
                  , <span className="font-medium tabular-nums">{counts.spared}</span>{' '}
                  {counts.spared === 1 ? 'is' : 'are'} not fined
                </>
              )}
              . The rest are charged {ruleCharge}.
            </>
          )}
        </p>

        {!disabled && (counts.rated > 0 || counts.spared > 0) && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange({})}>
            <RotateCcw className="size-3.5" aria-hidden />
            Put every class back on the rule
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-3 [&>th]:py-2 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              <th className="pl-4">Class</th>
              <th className="w-32">{percentish ? 'Percentage' : 'Amount'}</th>
              <th className="w-32">Ceiling</th>
              <th>What this class is charged</th>
              <th className="w-24">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border">
            {classes.map((klass, index) => {
              const draft = value[klass.id] ?? BLANK;
              const own = rateSaysSomething(draft);
              const out = !reaches(klass.id);

              // The rule as it reads for THIS class — the rule's row with the
              // class's answers folded in, described by the same function the
              // register uses. Not a second implementation of the override: the
              // shape is identical to `classRateFor`'s, one field at a time.
              const effective = {
                fine_type: rule.fine_type,
                value: draft.value.trim() === '' ? rule.value : Number(draft.value),
                max_amount:
                  draft.max.trim() === '' ? rule.max_amount : Number(draft.max),
              };

              return (
                <tr
                  key={klass.id}
                  className={cn(
                    draft.exempt && 'bg-muted/40',
                    out && !own && 'opacity-55',
                  )}
                >
                  <td className="py-1.5 pr-3 pl-4 align-middle">
                    <span className={cn('font-medium', draft.exempt && 'text-muted-foreground')}>
                      {klass.name}
                    </span>
                    {out && (
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        Not reached by this rule
                      </span>
                    )}
                  </td>

                  <td className="px-3 py-1.5 align-middle">
                    <Input
                      aria-label={`${klass.name} rate`}
                      className="h-8 w-full tabular-nums"
                      inputMode="decimal"
                      // The rule's own figure, so a reader can see what a blank
                      // field is inheriting rather than having to scroll up.
                      placeholder={slabbed ? 'bands' : String(rule.value ?? 0)}
                      value={draft.value}
                      disabled={disabled || draft.exempt || slabbed}
                      onChange={(event) => set(klass.id, { value: event.target.value })}
                    />
                  </td>

                  <td className="px-3 py-1.5 align-middle">
                    <Input
                      aria-label={`${klass.name} ceiling`}
                      className="h-8 w-full tabular-nums"
                      inputMode="decimal"
                      placeholder={
                        rule.max_amount === null || rule.max_amount === undefined
                          ? 'none'
                          : String(rule.max_amount)
                      }
                      value={draft.max}
                      disabled={disabled || draft.exempt || slabbed}
                      onChange={(event) => set(klass.id, { max: event.target.value })}
                    />
                  </td>

                  <td className="px-3 py-1.5 align-middle">
                    {draft.exempt ? (
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <Ban className="size-3.5" aria-hidden />
                        Not fined by this rule
                      </span>
                    ) : (
                      <span className={cn(own && 'font-medium')}>
                        {describeFineCharge(effective, formatCurrency, { slabCount })}
                        {!slabbed && (
                          <span className="text-muted-foreground">
                            {' · '}
                            {describeFineCeiling(effective, formatCurrency).toLowerCase()}
                          </span>
                        )}
                        {bounce && (
                          <span className="text-muted-foreground"> · per returned cheque</span>
                        )}
                      </span>
                    )}
                  </td>

                  <td className="px-3 py-1.5 align-middle">
                    {!disabled && (
                      <div className="flex items-center justify-end gap-0.5">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-7"
                          aria-label={
                            draft.exempt ? `Fine ${klass.name} again` : `Do not fine ${klass.name}`
                          }
                          aria-pressed={draft.exempt}
                          title={
                            draft.exempt
                              ? 'Put this class back on the rule'
                              : 'Do not fine this class at all'
                          }
                          onClick={() =>
                            set(klass.id, { exempt: !draft.exempt, value: '', max: '' })
                          }
                        >
                          <Ban
                            className={cn('size-3.5', draft.exempt && 'text-warning-strong')}
                            aria-hidden
                          />
                        </Button>

                        {index < classes.length - 1 && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7"
                            aria-label={`Copy ${klass.name} to every class below`}
                            title="Copy this answer to every class below, which is how a band is written"
                            onClick={() => fillDown(index)}
                          >
                            <CornerRightDown className="size-3.5" aria-hidden />
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {contradictions.length > 0 && (
        <p className="flex items-start gap-2 text-xs leading-relaxed text-warning-strong">
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>
            {contradictions.map((klass) => klass.name).join(', ')}{' '}
            {contradictions.length === 1 ? 'is' : 'are'} both mapped to this rule and spared from
            it. Untick {contradictions.length === 1 ? 'it' : 'them'} in the map above, or take the
            exemption back — the save will refuse both at once.
          </span>
        </p>
      )}

      {slabbed && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          A slab fine charges what its bands say, so a class cannot be given its own rate here. A
          class may still be spared. For a second set of bands, build a second rule and map it to
          those classes.
        </p>
      )}
    </div>
  );
}
