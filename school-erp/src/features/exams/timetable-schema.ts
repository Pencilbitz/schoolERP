import { z } from 'zod';

/**
 * The date sheet's input — 0579.
 *
 * The structure decides WHICH papers exist (`exam_subject_maps`); this screen
 * only ever says WHEN. So a slot is addressed by its map id and carries
 * nothing but the date and the hours — a cleared date unschedules the paper.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const slotSchema = z.object({
  map_id: z.string().uuid(),
  /** Null (or '') = this paper is not scheduled; its row is deleted. */
  exam_date: z
    .string()
    .regex(DATE_RE, 'Use the date picker — YYYY-MM-DD.')
    .nullable()
    .or(z.literal('').transform(() => null)),
  starts_at: z
    .string()
    .regex(TIME_RE, 'Hours are HH:MM.')
    .nullable()
    .or(z.literal('').transform(() => null)),
  ends_at: z
    .string()
    .regex(TIME_RE, 'Hours are HH:MM.')
    .nullable()
    .or(z.literal('').transform(() => null)),
});

export const examTimetableSchema = z
  .object({
    exam_id: z.string().uuid(),
    class_id: z.string().uuid(),
    slots: z.array(slotSchema).min(1).max(200),
  })
  .superRefine((value, ctx) => {
    value.slots.forEach((slot, index) => {
      if (!slot.exam_date && (slot.starts_at || slot.ends_at)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['slots', index, 'exam_date'],
          message: 'An hour needs its date.',
        });
      }
      if (slot.starts_at && slot.ends_at && slot.ends_at <= slot.starts_at) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['slots', index, 'ends_at'],
          message: 'A paper cannot end before it starts.',
        });
      }
    });
  });

export type ExamTimetableInput = z.infer<typeof examTimetableSchema>;

/**
 * Show a class's sheet to its families, or take it back — 0628.
 *
 * A list of classes rather than one, so "show every class" is one press and
 * one audit line, not forty.
 */
export const examTimetableVisibilitySchema = z.object({
  exam_id: z.string().uuid(),
  class_ids: z.array(z.string().uuid()).min(1).max(200),
  visible: z.boolean(),
});

export type ExamTimetableVisibilityInput = z.infer<typeof examTimetableVisibilitySchema>;

/**
 * Which timetable to print. `class_id` null = every class of the assessment.
 *
 *   class    — one page per class
 *   student  — one slip per child, each class on a fresh page
 */
export const examTimetablePrintSchema = z.object({
  exam_id: z.string().uuid(),
  class_id: z.string().uuid().nullable(),
  layout: z.enum(['class', 'student']),
});

export type ExamTimetablePrintInput = z.infer<typeof examTimetablePrintSchema>;
