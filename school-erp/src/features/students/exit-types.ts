/**
 * Why a student came off the roll.
 *
 * ── Why a fixed catalogue rather than a free-text box ──────────────────────
 * The reason IS free text, and stays free text — the box below the dropdown is
 * where a clerk writes what actually happened. What the catalogue adds is the
 * one thing free text cannot answer: how many children the school lost this
 * year, and to what. Typed, that question has as many answers as it has
 * spellings — "moved city", "Shifted", "relocation", "family relocated" — and a
 * report over them counts four kinds of nothing.
 *
 * ── Why in code rather than a settings table ───────────────────────────────
 * Same reasoning as `class-levels.ts`: this is the same list at every school,
 * and a per-school table would mean a screen to maintain it, seed data for a
 * new tenant, and a toggle that cannot be used until somebody has filled it in.
 * If a school genuinely needs its own kinds, that is a table — but the answer
 * to "why did they leave" is not where schools differ.
 *
 * Client-safe: the dialog that offers these is a client component.
 */

export interface ExitType {
  /** Stored in `students.inactive_type`. Never shown. */
  value: string;
  label: string;
  /** Sits under the label in the dropdown; the distinctions are not obvious. */
  hint: string;
}

export const EXIT_TYPES: readonly ExitType[] = [
  {
    value: 'transferred',
    label: 'Transferred to another school',
    hint: 'Leaving for a named school, which usually follows the transfer certificate path.',
  },
  {
    value: 'relocated',
    label: 'Relocated',
    hint: 'The family has moved away, and no receiving school was named.',
  },
  {
    value: 'completed',
    label: 'Completed schooling',
    hint: 'Finished the highest class the school runs.',
  },
  {
    value: 'long_absence',
    label: 'Long absence',
    hint: 'Stopped attending, and the school has given up on their return.',
  },
  {
    value: 'withdrawn',
    label: 'Withdrawn by family',
    hint: 'The family asked for the child to be removed from the school.',
  },
  {
    value: 'financial',
    label: 'Financial',
    hint: 'Left over fees. Any outstanding balance stays on the record.',
  },
  {
    value: 'disciplinary',
    label: 'Disciplinary',
    hint: 'Removed by the school.',
  },
  {
    value: 'deceased',
    label: 'Deceased',
    hint: 'Suppresses the family from message runs.',
  },
  {
    value: 'duplicate',
    label: 'Duplicate record',
    hint: 'Admitted twice. The record stays for the references already pointing at it.',
  },
  {
    value: 'other',
    label: 'Other',
    hint: 'Anything else — say what in the reason.',
  },
];

/** The label for a stored value, or the value itself if the catalogue has grown past it. */
export function exitTypeLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return EXIT_TYPES.find((type) => type.value === value)?.label ?? value;
}
