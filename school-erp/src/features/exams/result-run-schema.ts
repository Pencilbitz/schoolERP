import { z } from 'zod';

/**
 * The result run — what the publish screen may ask for.
 *
 * 0339's table holds the invariants that must not be talked out of (a `ready`
 * run has a file behind it; one live run per class-section; a window that
 * closes after it opens). These are the shapes, so the screen can mark a field
 * rather than failing a save with a constraint name.
 *
 * ── Why the two dates are optional, separately ────────────────────────────
 * They are three different intentions, not one date range with holes in it:
 *
 *   neither  — build the cards and tell nobody. The office looks at the PDF,
 *              hands the class teacher a copy, and no family learns of it.
 *   from     — the results become visible then, and the families are told
 *              then. A past moment means now.
 *   from+to  — the same, and the card stops being readable afterwards.
 *
 * A `to` on its own is refused rather than guessed at: "visible until Friday"
 * with no start is either "from now" or "never", and picking one for a school
 * would be picking whether four hundred parents can see a result today.
 */

/** A `datetime-local` value, an empty box, or nothing at all. */
const optionalMoment = z
  .union([z.string().trim().min(1), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

const optionalUuid = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

export const createResultRunSchema = z
  .object({
    exam_id: z.uuid(),
    class_id: z.uuid(),
    /** Empty means the whole class, matching `exam_publications`. */
    section_id: optionalUuid,
    release_from: optionalMoment,
    release_until: optionalMoment,
  })
  .refine((value) => !(value.release_until && !value.release_from), {
    path: ['release_from'],
    message:
      'Give a date the results open on as well. A closing date on its own does not say when families may start reading.',
  })
  .refine(
    (value) =>
      !value.release_from ||
      !value.release_until ||
      Date.parse(value.release_until) > Date.parse(value.release_from),
    {
      path: ['release_until'],
      message: 'The results cannot stop being readable before they open.',
    },
  );

export type CreateResultRunInput = z.input<typeof createResultRunSchema>;

/** Every act after creation names the run and nothing else. */
export const resultRunIdSchema = z.object({ run_id: z.uuid() });

/**
 * Releasing, and the window the families get.
 *
 * The window used to be asked for at creation, five fields before anything
 * existed — a school choosing a release date for cards it had not seen. It is
 * asked for here instead, at the moment somebody has reviewed the cards and
 * decided to let the parents read them, which is the only moment the answer is
 * actually known.
 *
 * Both dates stay optional, and empty `release_from` means NOW: that is what
 * pressing Publish says. The two refinements are 0339's, repeated here because
 * this is now a second door onto the same two columns.
 */
export const publishResultRunSchema = z
  .object({
    run_id: z.uuid(),
    release_from: optionalMoment,
    release_until: optionalMoment,
  })
  .refine(
    (value) =>
      !value.release_from ||
      !value.release_until ||
      Date.parse(value.release_until) > Date.parse(value.release_from),
    {
      path: ['release_until'],
      message: 'The results cannot stop being readable before they open.',
    },
  )
  /*
    A closing date with no opening one is allowed HERE and refused on the other
    two doors, and the difference is not an oversight: Publish means "from
    now", so "until Friday" has an unambiguous start. On a create or a reschedule
    there is no press to take the start from, and the same pair of fields would
    mean either "from now" or "never".
  */
  .refine(
    (value) =>
      !value.release_until ||
      Date.parse(value.release_until) > Date.now(),
    {
      path: ['release_until'],
      message: 'That closing date has already passed, so the families would never see the cards.',
    },
  );

export const withdrawResultRunSchema = z.object({
  run_id: z.uuid(),
  reason: z
    .union([z.string().trim().max(300), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null),
});

/** Changing the window on a run that has not gone out yet. */
export const rescheduleResultRunSchema = z
  .object({
    run_id: z.uuid(),
    release_from: optionalMoment,
    release_until: optionalMoment,
  })
  .refine((value) => !(value.release_until && !value.release_from), {
    path: ['release_from'],
    message: 'Give a date the results open on as well.',
  })
  .refine(
    (value) =>
      !value.release_from ||
      !value.release_until ||
      Date.parse(value.release_until) > Date.parse(value.release_from),
    {
      path: ['release_until'],
      message: 'The results cannot stop being readable before they open.',
    },
  );

/**
 * How long a run may sit in `generating` before the screen stops believing it.
 *
 * A render is a server action the browser awaits. Close the tab mid-render and
 * the row is left saying "generating" for ever, and the office is looking at a
 * spinner nothing will ever stop. Rather than a background worker this product
 * does not have, the screen treats a stale claim as abandoned and offers the
 * button again — the generate action itself is safe to re-run, because it
 * writes a fresh object key and only then repoints the row.
 *
 * Ten minutes is comfortably longer than the slowest real class (sixty cards
 * through headless Chrome is well under two) and short enough that nobody
 * waits out an afternoon on a render that died.
 */
export const GENERATION_STALE_MS = 10 * 60 * 1000;

export function generationIsStale(startedAt: string | null): boolean {
  if (!startedAt) return true;
  return Date.now() - Date.parse(startedAt) > GENERATION_STALE_MS;
}
