import { z } from 'zod';

/**
 * Promotion schemas.
 *
 * Kept out of `actions.ts` because that module is `'use server'` and may export
 * only async functions — a schema exported from it arrives at the client as
 * `undefined`, and `zodResolver(undefined)` throws when the form mounts.
 */

/** Final, or granted on a condition the school still has to clear. */
export const promotionKindSchema = z.enum(['permanent', 'provisional']);

export type PromotionKindInput = z.infer<typeof promotionKindSchema>;

/**
 * A batch is capped at 500 on the way in. The screen promotes a class at a
 * time, and a cap the action enforces itself means a hand-built request cannot
 * turn one click into a whole-school rewrite.
 */
const studentIds = z.array(z.uuid()).min(1, 'Select at least one student').max(500);

export const promoteSchema = z.object({
  studentIds,
  toSessionId: z.uuid('Pick the session to promote into'),
  toClassName: z.string().trim().min(1, 'Pick the class to promote into'),
  kind: promotionKindSchema.default('permanent'),
  /** Why the promotion is conditional. Only recorded for a provisional one. */
  reason: z.string().trim().max(300).optional(),
});

export type PromoteInput = z.infer<typeof promoteSchema>;

/**
 * The two years a whole-school promotion runs between. Read before the popup
 * opens and again when it is confirmed, so both ends name the same pair.
 */
const schoolYears = {
  fromSessionId: z.uuid('Pick the year to promote from'),
  toSessionId: z.uuid('Pick the year to promote into'),
};

const differentYears = {
  check: (value: { fromSessionId: string; toSessionId: string }) =>
    value.fromSessionId !== value.toSessionId,
  message: 'Pick a different academic year to promote into',
};

export const loadSchoolPromotionSchema = z
  .object(schoolYears)
  .refine(differentYears.check, { message: differentYears.message, path: ['toSessionId'] });

/**
 * A whole-school promotion. No student ids: the database picks everyone still
 * waiting in each listed class, so the 500-id cap above does not apply and a
 * school of three thousand goes through in one call.
 *
 * `sections` is keyed by the source section's compared name ("" = no section)
 * and names a section of the target class, or null to leave the child unseated.
 */
export const promoteSchoolSchema = z
  .object({
    ...schoolYears,
    classes: z
      .array(
        z.object({
          fromClass: z.string().trim().min(1),
          toClass: z.string().trim().min(1, 'Every ticked class needs a class to move into'),
          sections: z.record(z.string(), z.string().trim().min(1).nullable()),
        }),
      )
      .min(1, 'Tick at least one class to promote')
      .max(200),
  })
  .refine(differentYears.check, { message: differentYears.message, path: ['toSessionId'] });

export type PromoteSchoolInput = z.infer<typeof promoteSchoolSchema>;

/** The year a whole-school undo looks at — the one students were promoted INTO. */
export const loadSchoolRevertSchema = z.object({ sessionId: z.uuid() });

/**
 * A whole-school undo: the classes of that year to send back, by the name of
 * the class the children are in NOW. Like the promotion, no ids — the database
 * picks everyone promoted into those classes, and keeps anyone it must.
 */
export const revertSchoolSchema = z.object({
  sessionId: z.uuid(),
  classes: z
    .array(z.string().trim().min(1))
    .min(1, 'Tick at least one class to undo')
    .max(200),
});

export type RevertSchoolInput = z.infer<typeof revertSchoolSchema>;

export const loadPromotableSchema = z.object({
  fromSessionId: z.uuid(),
  fromClassName: z.string().trim().min(1),
});

/** Lifts the condition on a provisional promotion — one child or a class. */
export const clearProvisionalSchema = z.object({
  studentIds,
  note: z.string().trim().max(300).optional(),
});

export type ClearProvisionalInput = z.infer<typeof clearProvisionalSchema>;

/**
 * Undoes a promotion. The ids are the NEW-year rows, which is what the screen
 * is listing when the button is pressed.
 */
export const revertPromotionSchema = z.object({ studentIds });

export type RevertPromotionInput = z.infer<typeof revertPromotionSchema>;

/**
 * The register behind both the provisional and the promoted lists: one session,
 * optionally one class. An empty class name means the whole year, which is how
 * the provisional register is read when a school wants to see everyone still
 * carrying a condition.
 */
export const loadPromotionRegisterSchema = z.object({
  sessionId: z.uuid(),
  className: z.string().trim().optional(),
});
