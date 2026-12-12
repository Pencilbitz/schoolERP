import { SIBLING_SIGNAL_LABELS } from '@/features/admission/constants';
import type { StaffParentMatchSignal } from '@/types/database';

/**
 * What the matchers recognised, in the words a registrar would use.
 *
 * Extends the sibling vocabulary (0228) with the one signal only the staff
 * matcher can produce. Written once because the reason a claim is being made is
 * read on the family board, in the record's own workspace and on the pipeline,
 * and a school looking at a wrong match needs the same sentence in all three to
 * know which field to go and correct.
 */
export const FAMILY_SIGNAL_LABELS: Record<StaffParentMatchSignal, string> = {
  ...SIBLING_SIGNAL_LABELS,
  spouse: "the spouse named on the staff record",
};

/** "Same father's name and the spouse named on the staff record". */
export function describeFamilyMatch(signals: readonly string[]): string {
  const words = signals
    .map((signal) => FAMILY_SIGNAL_LABELS[signal as StaffParentMatchSignal])
    .filter(Boolean);
  if (words.length === 0) return "matched on this family's details";
  if (words.length === 1) return words[0];
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}
