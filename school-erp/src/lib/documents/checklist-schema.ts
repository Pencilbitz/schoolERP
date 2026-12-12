import { z } from 'zod';

/**
 * One line of a document checklist.
 *
 * There are two masters since 0253 — `admission_documents`, what an applicant
 * hands over at the counter, and `student_document_types`, what an enrolled
 * child's file must hold — and they take the same four decisions: what is
 * collected, whether its absence should flag the record, which classes it
 * applies to, and where it sits on the list.
 *
 * One schema rather than two identical ones, for the same reason there is one
 * editing screen: 0253 split the master so the two lists could be maintained by
 * different people under different grants, not so this shape could drift into
 * two versions of itself. A list that genuinely needs a field the other does
 * not is the moment to split this too, and not before.
 *
 * `min(2)` rather than the `min(1)` a per-child attachment uses: a master a
 * whole school works from earns a name somebody else can read, where a one-off
 * document on a single file does not.
 */
export const documentChecklistSchema = z.object({
  name: z.string().trim().min(2, 'Document name is required').max(120),
  is_required: z.boolean().default(false),
  /** Empty is the common answer, and it means EVERY class — not an unset one. */
  class_names: z.array(z.string()).default([]),
  sort_order: z.coerce.number().int().min(0).default(0),
});

export type DocumentChecklistInput = z.input<typeof documentChecklistSchema>;
export type DocumentChecklistValues = z.output<typeof documentChecklistSchema>;
