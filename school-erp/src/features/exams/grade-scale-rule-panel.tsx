'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ArrowRight, Check, GraduationCap, Loader2, Undo2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  BandChips,
  Crown,
  GRADING_TONES,
  PanelHead,
  ScaleKindChip,
  type BandPreview,
} from '@/features/exams/grading-ui';
import {
  clearGradeScaleRule,
  saveGradeScaleRule,
  type GradeScaleRuleScope,
} from '@/features/exams/masters-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ExamRoundMode, GradeScaleKind } from '@/types/database';

export interface RuleScaleOption {
  id: string;
  name: string;
  kind: GradeScaleKind;
  isDefault: boolean;
  /**
   * What this scale rounds a mark to before matching it against its bands
   * (0573), or null for the engine default — half up, two decimals.
   *
   * Carried on the option so the Result rules head band can STATE the rounding
   * in force without asking for it: 0574 made the scale the only place it is
   * set, and that page no longer has a control for it.
   */
  roundMode: ExamRoundMode | null;
  roundDecimals: number | null;
  bands: BandPreview[];
}

/**
 * The scale this scope grades against — 0338.
 *
 * ── Why the scales are cards and not a dropdown ───────────────────────────
 * The names are "CBSE scholastic" and "Primary", and the decision is which of
 * them turns 87% into which letter. A `<select>` of names asks somebody to
 * remember what they hold; the cards draw the bands, which is the only form in
 * which the question is answerable. The wizard's step 2 learned this first.
 *
 * ── Why "follows the rule above" is a card too ────────────────────────────
 * Inheriting is a choice, and it is the RIGHT choice for almost every scope —
 * a school states one scale and means it everywhere. Drawing it as an option
 * beside the scales, selected, is what stops somebody from pinning the current
 * default onto a class and quietly freezing it there.
 */
export function GradeScaleRulePanel({
  scope,
  scopeLabel,
  inheritsFrom,
  /** The scale this scope resolves to today, however it got there. */
  effectiveScaleId,
  /** What it would fall back to if the rule here were removed. */
  inheritedScaleId,
  /** The rule written at THIS scope, if any. */
  ruleScaleId,
  scales,
  canEdit,
}: {
  scope: GradeScaleRuleScope;
  scopeLabel: string;
  inheritsFrom: string;
  effectiveScaleId: string | null;
  inheritedScaleId: string | null;
  ruleScaleId: string | null;
  scales: RuleScaleOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const isSchool = !scope.termId && !scope.classId && !scope.examId;

  const choose = (scaleId: string) => {
    setBusy(scaleId);
    start(async () => {
      const result = await saveGradeScaleRule(scope, scaleId);
      toastResult(result, 'Grading scale set.');
      setBusy(null);
      if (result.ok) router.refresh();
    });
  };

  const inherit = () => {
    setBusy('inherit');
    start(async () => {
      const result = await clearGradeScaleRule(scope);
      toastResult(result, `${scopeLabel} follows ${inheritsFrom} again.`);
      setBusy(null);
      if (result.ok) router.refresh();
    });
  };

  const effective = scales.find((scale) => scale.id === effectiveScaleId) ?? null;
  // The follow card describes the scope ABOVE, which is not the same scale as
  // the one in force whenever this scope has a rule of its own.
  const inherited = scales.find((scale) => scale.id === inheritedScaleId) ?? null;

  return (
    <section className="panel">
      <Crown tone="violet" />
      <PanelHead
        tone="violet"
        icon={GraduationCap}
        title="Grading scale"
        /*
          The head always names the scale actually in force. "Follows the school
          rule" is true and useless on its own — the question being asked at
          this panel is which letters this scope prints.
        */
        hint={
          ruleScaleId
            ? `${scopeLabel} grades against ${effective ? `“${effective.name}”` : 'a scale of its own'}.`
            : isSchool
              ? `Everything grades against ${effective ? `“${effective.name}”` : 'nothing yet'} unless a term, a class or an assessment says otherwise.`
              : `${scopeLabel} follows ${inheritsFrom}${effective ? ` — “${effective.name}” today` : ''}.`
        }
      >
        <Button asChild size="sm" variant="ghost">
          <Link href="/exams/masters">
            Manage scales
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </Button>
      </PanelHead>

      {scales.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          This school has no grading scale yet, so there is nothing to grade against.{' '}
          <Link href="/exams/masters/new" className="underline">
            Draw one
          </Link>
          .
        </p>
      ) : (
        <>
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {!isSchool && (
              <button
                type="button"
                disabled={!canEdit || pending || !ruleScaleId}
                onClick={inherit}
                aria-pressed={!ruleScaleId}
                className={cn(
                  'rounded-xl border border-dashed p-3 text-left transition-all',
                  !ruleScaleId
                    ? cn('border-2 border-solid bg-surface/60', GRADING_TONES.violet.edge)
                    : 'border-border hover:border-violet-400/60',
                )}
              >
                {/* The icon is centred on the first line of the title, not on
                    the whole of it: on a phone the title runs to two lines. */}
                <span className="flex items-start gap-2 font-medium">
                  <span className="flex h-[1lh] shrink-0 items-center">
                    {busy === 'inherit' && pending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Undo2 className="size-4 text-muted-foreground" aria-hidden />
                    )}
                  </span>
                  <span>Follow {inheritsFrom}</span>
                </span>
                <span className="mt-1.5 block text-xs leading-snug text-muted-foreground">
                  {inherited
                    ? `Today that is “${inherited.name}”, and it keeps up when the rule above changes.`
                    : 'Whatever the scope above grades against, now and later.'}
                </span>
              </button>
            )}

            {scales.map((scale) => {
              const on = scale.id === ruleScaleId;
              return (
                <button
                  key={scale.id}
                  type="button"
                  disabled={!canEdit || pending}
                  onClick={() => choose(scale.id)}
                  aria-pressed={on}
                  className={cn(
                    'rounded-xl border p-3 text-left transition-all',
                    on
                      ? cn('border-2 bg-surface/60 shadow-sm', GRADING_TONES.violet.edge)
                      : 'border-border hover:border-violet-400/60 hover:shadow-sm',
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">{scale.name}</span>
                    {busy === scale.id && pending ? (
                      <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
                    ) : (
                      on && (
                        <Check
                          className="size-4 shrink-0 text-violet-600 dark:text-violet-300"
                          aria-hidden
                        />
                      )
                    )}
                  </span>

                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <ScaleKindChip kind={scale.kind} />
                    {scale.isDefault && (
                      <span className="text-[11px] text-muted-foreground">school default</span>
                    )}
                  </span>

                  <span className="mt-2 block">
                    <BandChips bands={scale.bands} limit={6} />
                  </span>
                </button>
              );
            })}
          </div>

          <p className="border-t border-border bg-surface/50 px-4 py-3 text-xs text-muted-foreground">
            A subject inside an assessment can name its own scale — a co-scholastic list
            beside a percentage card — and that always wins. This scale is
            what every subject that names none falls back to, and what the
            total on the report card is graded against.
          </p>
        </>
      )}
    </section>
  );
}
