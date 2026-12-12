import type { AdmissionStage } from '@/types/database';

/**
 * What each step means, in the words an office uses.
 *
 * Deliberately a second set of sentences rather than a reuse of
 * `ADMISSION_STAGE_DESCRIPTIONS`: those are written for the admission pipeline,
 * where the reader is looking at records sitting in a stage. Here the reader is
 * deciding whether the school performs that step at all, which is a different
 * question and takes a different sentence.
 */
export const STAGE_PLAIN: Record<AdmissionStage, string> = {
  enquiry: 'Someone asks about a seat and you take down their details.',
  application: 'The family fills in the full form, hands over documents and pays the form fee.',
  evaluation: 'The child sits an entrance exam or interview and the marks are entered.',
  confirmation: 'You take the final decision and the child becomes a student.',
};

/** Why the two locked steps cannot be switched off. */
export const STAGE_LOCK_REASON: Partial<Record<AdmissionStage, string>> = {
  enquiry: 'Every record starts here, so there is nowhere else for a new one to land.',
  confirmation: 'The student record is created here. Without it nobody ever gets admitted.',
};
