import { z } from 'zod';

import type { ExamApprovalMode, ExamApprovalSettingsRow } from '@/types/database';

/**
 * Mark approval — the settings half (0563).
 *
 * Kept out of the actions module because that one is `'use server'` and may
 * export only async functions: a constant exported from it arrives at the
 * client as `undefined`, and a form reading its defaults renders blank. Same
 * reason `communication/approval-settings.ts` exists beside its own actions —
 * see [[use-server-const-export-breaks-silently]].
 */

export type ExamApprovalSettings = Omit<
  ExamApprovalSettingsRow,
  'school_id' | 'updated_at' | 'updated_by'
>;

export const EXAM_APPROVAL_MODES = ['none', 'class_teacher', 'named_staff'] as const;

export const EXAM_APPROVAL_MODE_LABELS: Record<ExamApprovalMode, string> = {
  none: 'No approval — save is final',
  class_teacher: 'The class teacher of that section',
  named_staff: 'Named staff, for the whole school',
};

export const EXAM_APPROVAL_MODE_HINTS: Record<ExamApprovalMode, string> = {
  none:
    'A teacher keys the marks and they are done. Nothing is submitted, nobody signs, and no Submit button is drawn on the grid. Marks still freeze when the assessment is locked.',
  class_teacher:
    'Every subject goes to the class teacher of the section it was keyed for. Good for a school where the class teacher already checks the sheets before they go to the office.',
  named_staff:
    'Every subject in the school goes to the same one or two people — the exam cell. Good where one office checks everything before results are built.',
};

/**
 * Who may release report cards to families — 0578.
 *
 * A separate question from mark approval, asked at the other end of the same
 * process: that one is "who signs the marks", this is "who sends the card".
 * They share a settings row because a school setting one looks for the other
 * beside it, and they share nothing else.
 */
export const RC_PUBLISH_MODES = ['admins_only', 'class_teacher'] as const;

export type RcPublishMode = (typeof RC_PUBLISH_MODES)[number];

export const RC_PUBLISH_MODE_LABELS: Record<RcPublishMode, string> = {
  admins_only: 'The office only',
  class_teacher: 'The office, and each class teacher for their own class',
};

export const RC_PUBLISH_MODE_HINTS: Record<RcPublishMode, string> = {
  admins_only:
    'Administrators and anyone holding Examinations → Approve may release results, for any class. This is how the module has always worked. It suits a school that checks the figures centrally before anything reaches a parent.',
  class_teacher:
    'As above, and a class teacher may also release their OWN class’s cards, and no other class’s. This is good where the class teacher already owns their class end to end. They still cannot release a class they are not class teacher of, and they still need the Examinations module.',
};

/**
 * What a school that has never opened the screen is running.
 *
 * `none`, because that is how the module actually behaved before this existed:
 * the Submit and Approve buttons were drawn for anybody with the grant, led to
 * no screen, and nothing ever required them. Turning approval on for every
 * school at once would have left keyed marks sitting unsigned in schools that
 * never asked for a workflow.
 *
 * These MUST match the column defaults in 0563 — this object is what the screen
 * shows before a row exists, and the row is what `exam_may_approve()` reads.
 */
export const EXAM_APPROVAL_DEFAULTS: ExamApprovalSettings = {
  mode: 'none',
  approver_ids: [],
  allow_self_approval: true,
  lock_on_approval: true,
  /* 0578's default IS the old behaviour, so a school that never opens the
     control releases results exactly as it did before the setting existed. */
  rc_publish_mode: 'admins_only',
};

export interface ExamApprovalState {
  settings: ExamApprovalSettings;
  /** False until an administrator has saved once. */
  configured: boolean;
  updatedAt: string | null;
}

export const examApprovalSchema = z
  .object({
    mode: z.enum(EXAM_APPROVAL_MODES).default('none'),
    approver_ids: z.array(z.uuid()).max(20).default([]),
    allow_self_approval: z.boolean().default(true),
    lock_on_approval: z.boolean().default(true),
    rc_publish_mode: z.enum(RC_PUBLISH_MODES).default('admins_only'),
  })
  /**
   * `named_staff` with an empty list is a school that has switched approval on
   * and addressed it to nobody: every batch would sit in `submitted` for ever
   * and no screen could explain why. Refused at the form rather than saved and
   * discovered a fortnight later.
   */
  .refine((value) => value.mode !== 'named_staff' || value.approver_ids.length > 0, {
    message: 'Name at least one person who signs marks off.',
    path: ['approver_ids'],
  });

export type ExamApprovalInput = z.input<typeof examApprovalSchema>;

/** Whether this mode draws a Submit button at all. */
export function approvalIsOn(mode: ExamApprovalMode): boolean {
  return mode !== 'none';
}
