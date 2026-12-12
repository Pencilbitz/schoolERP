import { z } from 'zod';

/**
 * Kept out of `elective-actions.ts` because that module is `'use server'` and
 * may export only async functions. A schema exported from there arrives at the
 * client as `undefined`, and the page renders a 200 with the component missing
 * — the failure class that broke four screens on 2026-08-01 and that G2.1
 * exists to catch.
 */
export const setElectiveRollSchema = z.object({
  class_subject_id: z.uuid(),
  student_ids: z.array(z.uuid()).max(400),
});

export type SetElectiveRollInput = z.input<typeof setElectiveRollSchema>;
