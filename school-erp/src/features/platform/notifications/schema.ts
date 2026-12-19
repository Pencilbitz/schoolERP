import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));

export const saveBroadcastSchema = z
  .object({
    id: z.uuid().nullish(),
    subject: z.string().trim().min(3, 'Give it a subject.').max(200),
    body: z.string().trim().min(10, 'Write at least a sentence.').max(10_000),
    channel: z.enum(['email', 'in_app']),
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
  });
export type SaveBroadcastInput = z.infer<typeof saveBroadcastSchema>;

export const broadcastIdSchema = z.object({ id: z.uuid() });

/** Sending is its own action, and it takes a typed confirmation. */
export const sendBroadcastSchema = z.object({
  id: z.uuid(),
  /** Must equal the recipient count the operator was shown. */
  confirmCount: z.number().int().min(0),
});
