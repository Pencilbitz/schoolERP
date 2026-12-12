import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * Which subject a mark belongs to — the one statement of the rule.
 *
 * ── Why this module exists ────────────────────────────────────────────────
 * `exam_marks` has two lineages. A mark keyed as one whole paper carries
 * `class_subject_id`; a mark the engine totalled from columns carries
 * `subject_map_id` and leaves the allocation NULL, which is what every
 * assessment the product itself builds produces.
 *
 * A reader that resolves only the first sees NOTHING on a normally-built
 * school — not an error, not a partial: a clean zero. That has been found and
 * fixed four times (0351, 0352, 0355 and `dashboard-analytics`), each time
 * after it had shipped, because the failure reads exactly like a school that
 * has not keyed anything.
 *
 * ── Why one rule and not two correct ones ─────────────────────────────────
 * By the time this was written the rule had two spellings in TypeScript alone:
 *
 *     dashboard-analytics   row.class_subject_id ?? map.get(row.subject_map_id)
 *     graph-data            map.get(row.subject_map_id) ?? row.class_subject_id
 *
 * Both are correct TODAY, and only because `exam_marks_has_a_subject` makes the
 * two columns mutually exclusive in practice — so the precedence never decides
 * anything. That is a coincidence holding two files together, and the cost of
 * relying on it is that the next reader copies whichever it happens to find and
 * nobody can say which is authoritative. One function, one answer.
 *
 * There is also `public.vw_exam_mark_sheet` (0131), a view carrying the same
 * join. It is not used here because these callers want the allocation ID to
 * join on rather than a resolved subject NAME, and the view additionally joins
 * `students` and calls `grade_for()` per row — work a paged dashboard read
 * should not pay for.
 */

/** The two columns any caller must select for this to work. */
export interface MarkLineage {
  class_subject_id: string | null;
  subject_map_id: string | null;
}

/**
 * Resolve a batch of marks to their `class_subjects` allocation.
 *
 * Returns a lookup rather than mutating the rows, so a caller can keep whatever
 * shape it already reads. One query for the maps, none per row.
 */
export async function allocationResolver(rows: MarkLineage[]): Promise<{
  /** The allocation this mark belongs to, however it was keyed. */
  allocationOf: (row: MarkLineage) => string | null;
  /** Every distinct allocation the batch touches, for a follow-up read. */
  allocationIds: string[];
}> {
  const mapIds = [...new Set(rows.map((row) => row.subject_map_id).filter(Boolean))] as string[];

  const { data: maps } = mapIds.length
    ? await createClient().then((client) =>
        client.from('exam_subject_maps').select('id, class_subject_id').in('id', mapIds),
      )
    : { data: [] as { id: string; class_subject_id: string }[] };

  const allocationOfMap = new Map((maps ?? []).map((row) => [row.id, row.class_subject_id]));

  /*
    The allocation first, then the map.

    The order is arbitrary in practice — a row carries exactly one of them — but
    it is written down HERE so that it is written down once. Stating it in two
    files with the operands swapped is how a coincidence starts looking like a
    decision.
  */
  const allocationOf = (row: MarkLineage) =>
    row.class_subject_id ??
    (row.subject_map_id ? (allocationOfMap.get(row.subject_map_id) ?? null) : null);

  const allocationIds = [...new Set(rows.map(allocationOf).filter(Boolean))] as string[];

  return { allocationOf, allocationIds };
}
