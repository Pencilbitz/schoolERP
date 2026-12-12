import type { TemplateKind } from '@/types/database';

/**
 * HOW a design is addressed — the question a school answers before it answers
 * which classes or which heads.
 *
 * ── Why this is a question rather than two lists ───────────────────────────
 * The mapping dialog used to show both pickers at once and leave the school to
 * infer the rule from a sentence above them: an untouched list means "any", so
 * ticking only classes is a class-wise mapping and ticking only heads is a
 * head-wise one. That is true, and it is not something anybody reads off two
 * open lists. What it produced was designs mapped on both axes by accident —
 * somebody ticked a class to "check" it while setting up a transport book — and
 * a design mapped to Class III AND Transport serves Class III transport only,
 * which is not what was meant and does not announce itself anywhere.
 *
 * Asking first makes the claim explicit and makes the picker match it: choose
 * head-wise and there is no class list to tick by accident.
 *
 * ── Why "both" is a first-class answer and not an accident ─────────────────
 * It is a real and useful mapping — the Class III transport book, which 0132
 * ranks above the plain transport book — so it stays available. It is just no
 * longer the thing you get by wandering into it.
 *
 * No server imports, deliberately: this is reached from the `'use client'`
 * gallery and wizard as well as from the actions, the same rule
 * `mapping-overlap` and `primary-axis` keep.
 */
export type MappingType = 'class' | 'head' | 'both';

/**
 * The kinds addressed on TWO axes, and therefore by a type.
 *
 * The three fee documents share `document_template_heads`; the admission
 * counter's receipt has the same shape over its own application fees (0235).
 * Everything else has one axis, no type to choose, and no question to ask.
 *
 * Kept here rather than in the actions module because both sides need it and a
 * `'use server'` file cannot export a const to a client component — it comes
 * back as a reference and `.includes` is not a function on it.
 */
export const SECOND_AXIS_KINDS: readonly TemplateKind[] = [
  'receipt',
  'fee_paid_certificate',
  'fee_due_certificate',
  'admission_receipt',
] as const;

/** Whether a kind is addressed by a type rather than by one list. */
export function hasSecondAxis(kind: TemplateKind): boolean {
  return SECOND_AXIS_KINDS.includes(kind);
}

/**
 * The type a design's existing rows amount to.
 *
 * Null for a design mapped on NEITHER axis. That is not a fourth type — it is
 * a design that has not been addressed yet, and the dialog shows the question
 * unanswered rather than picking one of the three on the school's behalf. A
 * school-wide book is what you get by choosing a type and ticking nothing,
 * which is a decision; defaulting to 'class' here would silently turn "nobody
 * has said" into "class-wise, every class".
 */
export function deriveMappingType(
  classIds: readonly string[],
  headIds: readonly string[],
): MappingType | null {
  const byClass = classIds.length > 0;
  const byHead = headIds.length > 0;

  if (byClass && byHead) return 'both';
  if (byHead) return 'head';
  if (byClass) return 'class';
  return null;
}

/**
 * What a type keeps when it is chosen.
 *
 * Switching type has to CLEAR the axis it drops, or a design moved from
 * "both" to "head-wise" would keep its class rows — invisible, because the
 * class picker is no longer on screen — and go on resolving for that one class
 * only. The selection the school can see is the selection that gets written.
 */
export function axesFor(type: MappingType): { classes: boolean; heads: boolean } {
  return {
    classes: type === 'class' || type === 'both',
    heads: type === 'head' || type === 'both',
  };
}

/** The three answers, in the order they are offered. */
export const MAPPING_TYPES: readonly MappingType[] = ['class', 'head', 'both'] as const;

export interface MappingTypeWords {
  label: string;
  hint: string;
}

/**
 * The words each answer goes by, given what the primary axis is called.
 *
 * Built from the axis noun rather than hardcoded, because a staff design's
 * primary axis is the DEPARTMENT (0533) and "Class-wise" over a list of
 * departments is the same defect `primary-axis` was written to fix.
 */
export function mappingTypeWords(
  type: MappingType,
  words: { one: string; many: string; every: string },
  headNoun: string,
): MappingTypeWords {
  switch (type) {
    case 'class':
      return {
        label: `By ${words.one}`,
        hint: `One design per ${words.one}, whatever is being paid.`,
      };
    case 'head':
      return {
        label: `By ${headNoun}`,
        hint: `Takes that money out of the main book — ${words.every} pays it on this design.`,
      };
    case 'both':
      return {
        label: `By ${words.one} and ${headNoun}`,
        hint: `The narrowest claim, and it is used ahead of either on its own.`,
      };
  }
}
