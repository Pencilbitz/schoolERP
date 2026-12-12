'use client';

import { useState } from 'react';

import { BookOpen, Check, Info, Trophy } from '@/components/icons';
import { cn } from '@/lib/utils';
import type { PassFailConfigInput, RankConfigInput } from '@/features/exams/masters-schema';
import {
  RANK_RULE_PRESETS,
  matchRankPreset,
  matchRulePreset,
  rulePresetsFor,
  type RankRulePreset,
  type ResultRulePreset,
} from '@/features/exams/result-rule-presets';
import type { ScaleSystem } from '@/features/exams/scale-presets';

/**
 * "Start from your board's rule" — and, just as useful, "this is what your rule
 * already is, in board terms".
 *
 * ── Why a rule panel needs a starting point at all ────────────────────────
 * The pass rule is six numbers and three words. Every one of them differs by
 * board, none of them is derivable from the form, and getting the first one
 * wrong fails a child who passed. It was being typed in from memory with the
 * board's circular open in another window. `result-rule-presets.ts` holds them.
 *
 * ── Why the row also names the CURRENT rule ───────────────────────────────
 * The harder half of the problem is not setting the rule, it is reading one
 * somebody else set three years ago. "33, 0, 1, Essential Repeat, half up, 0
 * decimals" is the CBSE secondary rule and nothing on the screen said so — so
 * the line under the chips says which board rule the saved values ARE, or that
 * they are the school's own. Read before it is ever clicked.
 */

/* -------------------------------------------------------------------------- */

function StarterShell({
  icon: Icon,
  title,
  hint,
  standing,
  note,
  children,
}: {
  icon: typeof BookOpen;
  title: string;
  hint: string;
  /** What the rule as it stands already is, in one phrase. */
  standing: string;
  /** The note of whatever is being pointed at, or of the standing match. */
  note: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-border bg-surface/40 p-3">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
        <Icon className="size-4 shrink-0 text-primary-strong" aria-hidden />
        {title}
        <span className="text-xs font-normal text-muted-foreground">{hint}</span>
      </p>

      <div className="mt-2.5 flex flex-wrap gap-1.5">{children}</div>

      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          <span className="font-medium text-foreground">{standing}</span>
          {note && <> {note}</>}
        </span>
      </p>
    </div>
  );
}

function Chip({
  label,
  on,
  disabled,
  title,
  onPoint,
  onClick,
}: {
  label: string;
  on: boolean;
  disabled: boolean;
  title: string;
  onPoint: () => void;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-pressed={on}
      onClick={onClick}
      onMouseEnter={onPoint}
      onFocus={onPoint}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
        on
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-input bg-background text-muted-foreground hover:text-foreground',
        disabled && 'cursor-not-allowed opacity-50',
      )}
    >
      {on && <Check className="size-3" aria-hidden />}
      {label}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* The pass rule                                                              */
/* -------------------------------------------------------------------------- */

export function PassRuleStarters({
  system,
  values,
  onApply,
  canEdit,
}: {
  /** The school's exam system, so a CBSE school reads CBSE first. */
  system: ScaleSystem | null;
  /** The form as it stands, so the row can say what the rule already is. */
  values: PassFailConfigInput;
  onApply: (preset: ResultRulePreset) => void;
  canEdit: boolean;
}) {
  const presets = rulePresetsFor({ system });
  const standing = matchRulePreset(values);
  const [pointed, setPointed] = useState<string | null>(null);

  const shown = presets.find((preset) => preset.key === pointed) ?? standing;

  return (
    <StarterShell
      icon={BookOpen}
      title="Start from a board’s rule"
      hint="Applies every field below at once. Nothing is saved until you press Save."
      standing={
        standing
          ? `This rule is ${standing.label}.`
          : 'This is the school’s own rule — it matches no board’s exactly.'
      }
      note={shown?.note ?? null}
    >
      {presets.map((preset) => (
        <Chip
          key={preset.key}
          label={preset.label}
          on={standing?.key === preset.key}
          disabled={!canEdit}
          title={preset.hint}
          onPoint={() => setPointed(preset.key)}
          onClick={() => onApply(preset)}
        />
      ))}
    </StarterShell>
  );
}

/* -------------------------------------------------------------------------- */
/* The rank rule                                                              */
/* -------------------------------------------------------------------------- */

export function RankRuleStarters({
  values,
  onApply,
  canEdit,
}: {
  values: RankConfigInput;
  onApply: (preset: RankRulePreset) => void;
  canEdit: boolean;
}) {
  const standing = matchRankPreset(values);
  const [pointed, setPointed] = useState<string | null>(null);
  const shown = RANK_RULE_PRESETS.find((preset) => preset.key === pointed) ?? standing;

  return (
    <StarterShell
      icon={Trophy}
      title="How schools usually publish a place"
      hint="No board publishes a rank, so there is no board answer to look up."
      standing={
        standing
          ? `This rule is “${standing.label}”.`
          : 'This is a combination of your own.'
      }
      note={shown?.note ?? null}
    >
      {RANK_RULE_PRESETS.map((preset) => (
        <Chip
          key={preset.key}
          label={preset.label}
          on={standing?.key === preset.key}
          disabled={!canEdit}
          title={preset.hint}
          onPoint={() => setPointed(preset.key)}
          onClick={() => onApply(preset)}
        />
      ))}
    </StarterShell>
  );
}
