import { z } from 'zod';

export { calcLeaveDays } from '@/features/leave/schema';

export const STUDENT_LEAVE_TYPES = [
  'Sick Leave',
  'Personal Leave',
  'Family Function',
  'Vacation',
  'Other',
] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

export const applyStudentLeaveSchema = z
  .object({
    leave_type: z.enum(STUDENT_LEAVE_TYPES),
    start_date: isoDate,
    end_date: isoDate,
    reason: z.union([z.string().trim().max(500), z.literal('')]).optional().nullable(),
  })
  .refine((values) => values.end_date >= values.start_date, {
    message: 'End date cannot be before the start date.',
    path: ['end_date'],
  });

export type ApplyStudentLeaveInput = z.input<typeof applyStudentLeaveSchema>;

export const decideStudentLeaveSchema = z
  .object({
    id: z.uuid(),
    decision: z.enum(['approved', 'rejected']),
    note: z.union([z.string().trim().max(300), z.literal('')]).optional().nullable(),
  })
  /*
   * A refusal has to say why; an approval does not.
   *
   * `decide_student_leave` (0093) asks for nothing here — it stores
   * `nullif(btrim(coalesce(p_note,'')),'')` and is happy with null — so until
   * 2026-11-25 a class teacher could refuse a child's leave from the browser
   * and leave the family the bare word "Not approved" with nothing to answer.
   * The family's own screen then showed a refusal with no reason on it, and the
   * office took the phone call.
   *
   * Both of the other two surfaces already required it: staff leave refuses a
   * reason-less rejection in `decideLeaveSchema` AND in `decide_leave_approval`
   * ("Say why it was rejected", 0262), and the phone's `LeaveDesk.decide`
   * applies the same rule to a child's leave before calling either RPC
   * ("A reason is needed — the applicant sees this."). This was the one door
   * that let it through.
   *
   * Asked in the schema rather than in `decide_student_leave`, so the error
   * can point at the field instead of arriving as a raw Postgres sentence.
   * The RPC still accepts a null note, which is what keeps both callers' own
   * guards load-bearing — this one and `LeaveDesk.decide` on the phone.
   */
  .refine((values) => values.decision !== 'rejected' || Boolean(values.note?.trim()), {
    message: 'Say why it was refused — the family sees this.',
    path: ['note'],
  });

export type DecideStudentLeaveInput = z.input<typeof decideStudentLeaveSchema>;
