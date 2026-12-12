import { z } from 'zod';

import { API_SCOPES } from '@/features/platform/security/types';

const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));

export const createApiKeySchema = z.object({
  name: z.string().trim().min(2, 'Give the key a name.').max(120),
  /** Blank means platform-wide, which the form warns about rather than forbids. */
  schoolId: z.uuid().nullish().or(z.literal('')),
  scopes: z.array(z.enum(API_SCOPES)).nullish(),
  expiresOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
    .nullish()
    .or(z.literal('')),
  rateLimit: z
    .number()
    .int('Use a whole number of requests.')
    .min(1, 'A rate limit of zero would refuse everything.')
    .max(100_000, 'That rate limit looks wrong.')
    .nullish(),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

export const revokeApiKeySchema = z.object({
  id: z.uuid(),
  reason: z.string().trim().min(3, 'Say why, in at least a few words.').max(500),
});

/**
 * A CIDR block, validated here as well as by the column type.
 *
 * Postgres `cidr` refuses `192.168.1.1/24` — host bits set — with a message
 * about an invalid value, which tells an operator nothing about what to type
 * instead. The check here is deliberately loose (shape only) so the database
 * stays the authority; what it adds is a sentence naming the common mistake.
 */
const cidr = z
  .string()
  .trim()
  .regex(
    /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$|^[0-9a-fA-F:]+(\/\d{1,3})?$/,
    'Use an address or a range, like 203.0.113.4 or 203.0.113.0/24.',
  );

export const createIpRuleSchema = z.object({
  kind: z.enum(['allow', 'deny']),
  cidr,
  note: z.string().trim().min(3, 'Say what this rule is for.').max(200),
});
export type CreateIpRuleInput = z.infer<typeof createIpRuleSchema>;

export const toggleIpRuleSchema = z.object({ id: z.uuid(), active: z.boolean() });
export const removeIpRuleSchema = z.object({ id: z.uuid() });

export const markSecretRotatedSchema = z.object({
  id: z.uuid(),
  rotatedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.'),
  note: text(300),
});
