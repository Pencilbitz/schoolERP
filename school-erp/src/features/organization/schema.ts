import { z } from 'zod';

/**
 * Department and designation schemas.
 *
 * Kept out of `actions.ts` because that module is `'use server'` and may export
 * only async functions — a schema exported from it arrives at the client as
 * `undefined`, and `zodResolver(undefined)` throws when the dialog opens.
 */

export const departmentSchema = z.object({
  name: z.string().trim().min(2, 'Department name is required').max(80),
  /**
   * Level 2 of the leave approval chain (0160). Optional, and an empty select
   * lands here as `''` rather than as a missing key — both mean "nobody", and
   * both must reach the database as NULL, which is what 0162 reads as a level
   * to skip rather than a request to stall.
   */
  head_staff_id: z
    .union([z.uuid(), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
});

export const designationSchema = z.object({
  department_id: z.uuid('Pick a department'),
  name: z.string().trim().min(2, 'Designation name is required').max(80),
});

export type DepartmentInput = z.infer<typeof departmentSchema>;
/**
 * What the form holds before the schema runs: `head_staff_id` is still
 * optional there, because an untouched select never writes the key. The
 * transform above is what turns that into the `null` the actions expect, so
 * the form has to be typed on the input side and the submit on the output.
 */
export type DepartmentFormValues = z.input<typeof departmentSchema>;
export type DesignationInput = z.infer<typeof designationSchema>;
