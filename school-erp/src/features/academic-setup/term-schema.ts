import { z } from 'zod';

/**
 * A term, as the form fills it in.
 *
 * Terms moved off the Academic Structure tab strip and onto their own screen
 * in 0225, and grew the two fields that move justified: a `code` for the places
 * a name does not fit, and a class list for the school that runs three terms in
 * the primary wing and two semesters in the senior one.
 *
 * ── Dates and classes are both required now ───────────────────────────────
 * Neither was, and both produced a term that looked saved and did nothing.
 *
 * A term with no dates cannot be placed: `termKey` in the workspace reads it
 * as "upcoming" for ever, it is left out of the year's timeline entirely, and
 * nothing can say whether it is the term running today — which is the question
 * every exam and result screen asks of it.
 *
 * `class_ids` empty used to mean "every class in the session", which reads well
 * until somebody means it as "I have not chosen yet" — and the two are
 * indistinguishable in the row. Existing terms saved that way keep their
 * meaning (nothing rewrites them, and the readers still treat no rows as all
 * classes); what changes is that the form can no longer produce one, so a term
 * created from today onwards says which classes it covers.
 */
const requiredDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
  .min(1, 'Pick a date');

export const termSchema = z
  .object({
    academic_session_id: z.uuid('Pick an academic session'),
    name: z.string().trim().min(1, 'Term name is required').max(60),
    // Upper-cased on the way in: a code is a label on a printed column, and
    // "t1" beside "SEM2" is the kind of inconsistency nobody notices until the
    // report cards are printed.
    code: z
      .union([z.string().trim().max(12, 'Keep the code to 12 characters'), z.literal('')])
      .optional()
      .nullable()
      .transform((value) => (value ? value.toUpperCase() : null)),
    start_date: requiredDate,
    end_date: requiredDate,
    /**
     * `weightage` and `sort_order` are deliberately absent.
     *
     * Both are still columns on `terms` and both still matter — `year_result()`
     * (0134) rolls the terms into a year weighted by `weightage`, and the
     * session rollover carries both forward — but neither was a question worth
     * putting to the person typing in "Term 1".
     *
     * Leaving them out is also a fix rather than only a tidy-up. The form
     * offered weightage at a default of 0, and `year_result()` counts only
     * terms `where weightage > 0`: every term created here and left alone was
     * silently absent from the year's result, which is the kind of wrong number
     * that surfaces at the end of the year on a report card. Omitted from the
     * insert, the column takes its own default of 100 (0131) — all terms weigh
     * the same, and a year over three terms is the mean of the three, which is
     * what a school that never asked to weight them expects.
     *
     * `sort_order` goes for a simpler reason: terms have dates, and the screen
     * now orders by them. A hand-typed rank competing with the calendar could
     * only ever disagree with it.
     */
    is_active: z.boolean().default(true),
    class_ids: z
      .array(z.uuid())
      .min(1, 'Pick at least one class this term covers')
      .default([]),
  })
  .refine(
    (values) => !values.start_date || !values.end_date || values.start_date <= values.end_date,
    { message: 'The end date must fall after the start date', path: ['end_date'] },
  );

export type TermInput = z.input<typeof termSchema>;
export type TermValues = z.output<typeof termSchema>;
