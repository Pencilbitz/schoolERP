import { z } from 'zod';

/**
 * Schema and vocabulary for messaging a selection of applicants.
 *
 * In its own module, not in `message-actions.ts`. That file is `'use server'`,
 * which may export only async functions — a Zod schema exported from it reaches
 * the client as `undefined`, and `zodResolver(undefined)` throws when the dialog
 * mounts. Same reasoning as `print-schema.ts`, and the same crash twice shipped.
 */

/**
 * The channels an applicant can be reached on.
 *
 * A subset of `COMMUNICATION_CHANNELS`: `notice` is a board a family reads in
 * the portal and an applicant has no portal until their application is
 * approved, and `push` needs an app installed against a profile an applicant
 * does not have. Offering either would be a tick box that sends nothing —
 * exactly the bug `deliver.ts` was written to fix, reintroduced one screen
 * over.
 */
export const ADMISSION_MESSAGE_CHANNELS = ['sms', 'email', 'whatsapp'] as const;

export type AdmissionMessageChannel = (typeof ADMISSION_MESSAGE_CHANNELS)[number];

export const ADMISSION_MESSAGE_CHANNEL_LABELS: Record<AdmissionMessageChannel, string> = {
  sms: 'SMS',
  email: 'Email',
  whatsapp: 'WhatsApp',
};

/**
 * Mirrors `bulkPrintSchema`'s cap, and for a related reason.
 *
 * Each message is one call to a gateway, made in sequence so a failure at the
 * ninth does not lose the other three hundred. Two hundred of those on two
 * channels is four hundred round trips inside one server action, which is the
 * outside of what a request may take. A season-wide campaign belongs in the
 * message composer, which schedules; this is for a selection somebody ticked.
 */
export const MESSAGE_LIMIT = 200;

/** What `message_log.purpose` records these under. */
export const ADMISSION_MESSAGE_PURPOSE = 'admission.message';

/**
 * The placeholders a body may carry, and what each resolves to.
 *
 * Substituted literally, exactly as `deliver.ts` does it and for the same
 * reason: a body typed by a school secretary and sent to four hundred families
 * must not be able to evaluate anything. An unknown placeholder survives as
 * visible text rather than becoming an error — a parent seeing `{{nmae}}` tells
 * the school something a silent blank does not.
 */
export const ADMISSION_MESSAGE_TOKENS: { token: string; describes: string }[] = [
  { token: '{{name}}', describes: 'The parent, or the applicant when no parent is recorded' },
  { token: '{{student}}', describes: 'The applicant' },
  { token: '{{class}}', describes: 'The class applied for' },
  { token: '{{stage}}', describes: 'Where the record stands in the pipeline' },
  { token: '{{enquiry_no}}', describes: 'The enquiry number' },
  { token: '{{application_no}}', describes: 'The application number, once one is issued' },
  { token: '{{school}}', describes: 'The school’s name' },
];

/** The fields a token can be resolved from. Whatever the list row already has. */
export interface AdmissionMessageSubject {
  student_name: string;
  parent_name: string | null;
  class_applied: string | null;
  enquiry_no: string | null;
  application_no: string | null;
  status: string;
}

/**
 * Resolve the placeholders above against one applicant.
 *
 * A PLAIN function in a plain module, deliberately. The compose dialog previews
 * the message against the first person selected, and that preview is only worth
 * showing if it is the same substitution the send performs — importing the
 * server module into the dialog is a build error, and retyping the
 * substitution there is how the preview and the message drift apart.
 *
 * `{{name}}` falls back to the child when no parent is recorded. A message
 * opening "Dear ," is worse than one addressed to the applicant.
 */
export function personaliseAdmission(
  text: string,
  subject: AdmissionMessageSubject,
  stageLabel: string,
  schoolName: string,
): string {
  return text
    .replaceAll('{{name}}', subject.parent_name?.trim() || subject.student_name)
    .replaceAll('{{student}}', subject.student_name)
    .replaceAll('{{class}}', subject.class_applied ?? '')
    .replaceAll('{{stage}}', stageLabel)
    .replaceAll('{{enquiry_no}}', subject.enquiry_no ?? '')
    .replaceAll('{{application_no}}', subject.application_no ?? '')
    .replaceAll('{{school}}', schoolName);
}

/**
 * One message to the applicants somebody ticked.
 *
 * ── Why SMS drags a DLT registration in with it ───────────────────────────
 * The same rule `composeSchema` states, enforced in the same place, because a
 * school must not be able to sidestep it by sending from a different screen.
 * Indian operators refuse a transactional SMS whose body does not match a
 * template registered on the DLT portal, and they refuse it QUIETLY: the
 * gateway accepts the request and the message is dropped downstream, so the
 * office sees "sent" and the parent sees nothing. Compose time is the only
 * place this application can turn that silence into a form error.
 *
 * ── Why the subject is only asked for by email ────────────────────────────
 * An SMS has no subject line. Requiring one unconditionally would have the
 * office typing a heading nobody ever reads, and would make the field look
 * broken on a school that has only SMS switched on.
 */
export const admissionMessageSchema = z
  .object({
    ids: z
      .array(z.uuid())
      .min(1, 'Select at least one applicant.')
      .max(MESSAGE_LIMIT, `Message at most ${MESSAGE_LIMIT} applicants at a time.`),
    channels: z
      .array(z.enum(ADMISSION_MESSAGE_CHANNELS))
      .min(1, 'Pick at least one way to send this.'),
    subject: z
      .union([z.string().trim().max(200), z.literal('')])
      .optional()
      .transform((value) => value || null),
    body: z.string().trim().min(3, 'Write the message').max(2000),
    dlt_template_id: z
      .union([z.string().trim().max(60), z.literal(''), z.null()])
      .optional()
      .transform((value) => value || null),
    /** The saved communication template this was started from, when it was. */
    template_id: z
      .union([z.uuid(), z.literal(''), z.null()])
      .optional()
      .transform((value) => value || null),
  })
  .superRefine((values, ctx) => {
    if (values.channels.includes('email') && !values.subject) {
      ctx.addIssue({
        code: 'custom',
        path: ['subject'],
        message: 'An email needs a subject line.',
      });
    }

    if (values.channels.includes('sms') && !values.dlt_template_id) {
      ctx.addIssue({
        code: 'custom',
        path: ['dlt_template_id'],
        message: 'SMS needs a DLT-approved template, or operators will drop it silently.',
      });
    }
  });

export type AdmissionMessageInput = z.input<typeof admissionMessageSchema>;

/** What came of a send, per channel and in total. */
export interface AdmissionMessageOutcome {
  /** Applicants the message was attempted for. */
  recipients: number;
  sent: number;
  failed: number;
  skipped: number;
  /** What each channel actually carried. */
  perChannel: Record<string, number>;
  /**
   * Selected applicants no channel could reach, by name.
   *
   * Named rather than counted: "3 could not be reached" is a number an office
   * can do nothing with, and the three are exactly the families somebody now
   * has to telephone.
   */
  unreachable: string[];
  /** Selected, then not found on re-read: deleted meanwhile, or out of scope. */
  missing: number;
}
