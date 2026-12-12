import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max).nullish().or(z.literal(''));

export const createTicketSchema = z.object({
  schoolId: z.uuid().nullish().or(z.literal('')),
  subject: z.string().trim().min(3, 'Give the ticket a subject.').max(200),
  body: z.string().trim().min(5, 'Describe the problem.').max(10_000),
  category: z.enum(['billing', 'technical', 'onboarding', 'feature_request', 'bug', 'other']),
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  /*
    Not a profile id. A ticket routinely arrives from a bursar who has no login
    at all, and a nullable foreign key would quietly lose their name — which is
    the one thing needed to ring them back.
  */
  requesterName: text(120),
  requesterEmail: z.union([z.literal(''), z.email('Enter a valid email address.')]).nullish(),
});
export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const replySchema = z.object({
  ticketId: z.uuid(),
  body: z.string().trim().min(1, 'Write a reply.').max(10_000),
  /**
   * The flag that stops a career-ending mistake.
   *
   * It is a property of the MESSAGE, not of how somebody chose to send it, so
   * an internal note cannot become a customer reply by a later edit, a resend
   * or a bulk operation. The UI makes the two visibly different; this makes
   * them structurally different.
   */
  isInternal: z.boolean(),
});
export type ReplyInput = z.infer<typeof replySchema>;

export const updateTicketSchema = z.object({
  id: z.uuid(),
  status: z.enum(['open', 'pending', 'resolved', 'closed']),
  priority: z.enum(['low', 'normal', 'high', 'urgent']),
  category: z.enum(['billing', 'technical', 'onboarding', 'feature_request', 'bug', 'other']),
  assignedTo: z.uuid().nullish().or(z.literal('')),
});
export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;
