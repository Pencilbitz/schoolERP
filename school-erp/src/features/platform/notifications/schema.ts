import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));

export const saveBroadcastSchema = z
  .object({
    id: z.uuid().nullish(),
    subject: z.string().trim().min(3, 'Give it a subject.').max(200),
    body: z.string().trim().min(10, 'Write at least a sentence.').max(10_000),
    channel: z.enum(['email', 'sms', 'in_app']),
    audience: z.enum(['all', 'active', 'trial', 'overdue', 'plan', 'selected']),
    audiencePlan: text(40),
    audienceSchools: z.array(z.uuid()).nullish(),
    scheduledFor: text(40),
  })
  .refine((v) => v.audience !== 'plan' || Boolean(v.audiencePlan), {
    message: 'Choose which plan.',
    path: ['audiencePlan'],
  })
  .refine((v) => v.audience !== 'selected' || (v.audienceSchools?.length ?? 0) > 0, {
    message: 'Pick at least one school.',
    path: ['audienceSchools'],
  })
  /*
    SMS is charged per message and a platform-wide SMS blast is the single most
    expensive button in this console. Capping the BODY keeps one message to one
    segment — 160 GSM-7 characters — so the cost estimate the form shows is the
    cost that actually arrives rather than a third of it.
  */
  .refine((v) => v.channel !== 'sms' || v.body.trim().length <= 160, {
    message: 'An SMS over 160 characters is billed as several. Shorten it, or send by email.',
    path: ['body'],
  });
export type SaveBroadcastInput = z.infer<typeof saveBroadcastSchema>;

export const broadcastIdSchema = z.object({ id: z.uuid() });

/** Sending is its own action, and it takes a typed confirmation. */
export const sendBroadcastSchema = z.object({
  id: z.uuid(),
  /** Must equal the recipient count the operator was shown. */
  confirmCount: z.number().int().min(0),
});
