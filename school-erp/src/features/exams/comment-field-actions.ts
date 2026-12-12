'use server';

import { z } from 'zod';

import { createCrudActions } from '@/lib/actions/crud';
import type { ActionResult } from '@/lib/actions/result';

/**
 * The commentary fields a school defines for its own report card (0367).
 *
 * ── Why `field_key` is fixed once and not editable ──────────────────────────
 * The key IS the token: a card prints it as `$!cs_<field_key>`, and it is also
 * what every sentence a teacher has written is stored under in `exam_remarks`.
 * Renaming it would orphan the remarks AND break the design in one move, and
 * neither would say anything — the card would simply print blank.
 *
 * So the key is taken once, at creation, derived from the label; the LABEL is
 * freely editable, because that is what a teacher reads and what a school
 * actually wants to reword.
 */
const KEY = /^[a-z][a-z0-9_]*$/;

const commentFieldSchema = z.object({
  field_key: z
    .string()
    .trim()
    .min(1, 'A key is required')
    .max(60)
    .regex(KEY, 'Lower-case letters, digits and underscores only, starting with a letter'),
  label: z.string().trim().min(1, 'A label is required').max(80),
  field_type: z.enum(['text', 'multiline', 'number', 'image']),
  sort_order: z.coerce.number<number>().int().min(0).max(999).default(0),
  is_active: z.boolean().default(true),
});

/** Editing leaves the key alone — see above. */
const editSchema = commentFieldSchema.omit({ field_key: true });

export type CommentFieldInput = z.input<typeof commentFieldSchema>;

const PATHS = ['/settings/report-card-comments', '/exams'];

const createCrud = createCrudActions({
  table: 'report_card_comment_fields',
  page: 'settings',
  schema: commentFieldSchema,
  revalidate: PATHS,
  label: 'commentary field',
});

/**
 * Flipping `is_active`, and nothing else.
 *
 * ── Why retiring needed its own schema ────────────────────────────────────
 * It used `editCrud`, whose `update` runs a FULL `safeParse` of its input.
 * `editSchema` requires `label` and `field_type` with no defaults, and the
 * retire call passes `{ is_active: false }` alone — so the parse failed, the
 * action returned `invalid(...)` before touching the database, and a field a
 * school had finished with stayed on every teacher's screen for ever. The
 * archive button reported the failure as a validation error about fields the
 * caller was never asked for.
 */
const activeCrud = createCrudActions({
  table: 'report_card_comment_fields',
  page: 'settings',
  schema: z.object({ is_active: z.boolean() }),
  revalidate: PATHS,
  label: 'commentary field',
});

const editCrud = createCrudActions({
  table: 'report_card_comment_fields',
  page: 'settings',
  schema: editSchema,
  revalidate: PATHS,
  label: 'commentary field',
});

export async function createCommentField(input: unknown): Promise<ActionResult<{ id: string }>> {
  return createCrud.create(input);
}

export async function updateCommentField(
  id: string,
  input: unknown,
): Promise<ActionResult<null>> {
  return editCrud.update(id, input);
}

/**
 * Retire a field rather than delete it.
 *
 * `is_active` is what the entry screen and the card read. Removing the row
 * would leave every sentence written under it addressable by nothing — see the
 * migration's note on why there is deliberately no foreign key. Retiring stops
 * it being offered and keeps the record.
 */
export async function retireCommentField(id: string): Promise<ActionResult<null>> {
  return activeCrud.update(id, { is_active: false });
}

/**
 * …and the way back.
 *
 * Retiring is reversible by design — the row is kept precisely so a school can
 * change its mind — but there was no act that did it, so "retired" was a state
 * with no exit. One key, same schema.
 */
export async function restoreCommentField(id: string): Promise<ActionResult<null>> {
  return activeCrud.update(id, { is_active: true });
}
