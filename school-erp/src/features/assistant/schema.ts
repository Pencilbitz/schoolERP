import { z } from 'zod';

import { ASSISTANT_QUESTION_MAX } from '@/features/assistant/config';

/**
 * What the panel posts to `/api/assistant/chat`.
 *
 * `audience` is the shell the question came from, not a claim about who the
 * caller is: `resolveAssistantCaller` checks it against the session and refuses
 * the combination that would be an escalation. See the note at the top of
 * `context.ts`.
 *
 * Validated rather than cast, because this is a route handler — the one door in
 * the product a caller can POST to with a body of their own choosing.
 */
export const askSchema = z.object({
  question: z.string().trim().min(1, 'Type a question first.').max(ASSISTANT_QUESTION_MAX),
  /** Continue a conversation, or omit for a new one. */
  threadId: z.string().uuid().nullish(),
  audience: z.enum(['staff', 'family', 'operator']),
  /**
   * The screen the question was asked from. A hint for the model and the most
   * useful column on the monitoring console — but a caller-supplied string, so
   * it is length-capped and never interpolated into anything but a prompt and a
   * text column.
   */
  pagePath: z.string().max(300).nullish(),
});

export type AskInput = z.infer<typeof askSchema>;
