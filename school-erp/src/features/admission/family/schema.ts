import { z } from 'zod';

import { GENDERS } from '@/features/admission/constants';

/**
 * What the family board is allowed to be asked to do.
 *
 * ── Why the client sends a key and not a payload ───────────────────────────
 * A candidate row's key is `kind:enquiryId:targetId` — three identifiers and
 * nothing else. Everything the decision records about the match (which signals
 * fired, how strong, which parent) is re-read on the server from the guess
 * table, because a browser that can post `matched_on` is a browser that can
 * post `["mobile"]` for a match that was made on a shared surname, and the
 * stored reason for a confirmation is precisely the thing a later dispute
 * turns on.
 */

const candidateKey = z
  .string()
  .regex(
    /^(sibling|staff_child):[0-9a-f-]{36}:[0-9a-f-]{36}$/i,
    'That row could not be identified.',
  );

export const familyDecisionSchema = z.object({
  keys: z
    .array(candidateKey)
    .min(1, 'Select at least one match.')
    // The board pages long before this. A guard against a whole season
    // arriving as one statement, not a limit anybody should meet.
    .max(500, 'Answer fewer than 500 matches at a time.'),
  decision: z.enum(['confirmed', 'rejected']),
  note: z.string().trim().max(300).optional(),
});

export const familyUndoSchema = z.object({
  keys: z.array(candidateKey).min(1, 'Select at least one match.').max(500),
});

/**
 * One child on the bulk sheet.
 *
 * Only the name is required, and deliberately: the whole point of applying for
 * a sibling from the family that is already here is that the office types the
 * two things it does not already know — who the child is and which class — and
 * the eight things it does know are copied. A sheet that demanded a date of
 * birth per row would be retyped from the elder child's file, which is where
 * it already is.
 */
export const familyChildSchema = z.object({
  student_name: z.string().trim().min(2, "Enter the child's name").max(120),
  class_applied: z.string().trim().max(60).optional().default(''),
  section: z.string().trim().max(20).optional().default(''),
  dob: z
    .string()
    .trim()
    .refine((value) => value === '' || /^\d{4}-\d{2}-\d{2}$/.test(value), 'Enter a valid date.')
    .optional()
    .default(''),
  gender: z
    .string()
    .trim()
    .refine((value) => value === '' || (GENDERS as readonly string[]).includes(value), 'Pick one.')
    .optional()
    .default(''),
});

export const familyApplicationsSchema = z.object({
  kind: z.enum(['sibling', 'staff_child']),
  /** The enrolled student, or the member of staff, the family is known by. */
  sourceId: z.uuid('Pick the family first.'),
  children: z
    .array(familyChildSchema)
    .min(1, 'Add at least one child.')
    // A family with more than twenty children being admitted at once is a
    // paste into the wrong box, and one statement is the wrong place to find
    // that out.
    .max(20, 'Add up to twenty children at a time.'),
});

export type FamilyChildInput = z.input<typeof familyChildSchema>;
export type FamilyApplicationsInput = z.input<typeof familyApplicationsSchema>;
