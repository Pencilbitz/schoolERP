import { z } from 'zod';

import { COMMUNICATION_AUDIENCES } from '@/features/communication/schema';

/**
 * One piece of SMS wording approved on the company's default header (0638).
 *
 * Every school that sends on that header can pick it in the composer, so the
 * body has to be the approved wording exactly, `{#var#}` blanks included. The
 * DLT id is required: only approved wording belongs here, because every school
 * will rely on it carrying.
 */
export const platformSmsTemplateSchema = z.object({
  name: z.string().trim().min(2, 'Give the template a name').max(80),
  title: z.string().trim().min(3, 'Give the message a subject').max(120),
  body: z.string().trim().min(3, 'Paste the approved wording').max(2000),
  category: z.string().trim().max(40).default('general'),
  audience: z.enum(COMMUNICATION_AUDIENCES).default('all'),
  dlt_template_id: z
    .string()
    .trim()
    .min(3, 'Enter the DLT template ID the operator approved this wording under')
    .max(60),
  note: z
    .union([z.string().trim().max(400), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number<number>().int().min(0).default(0),
});

export type PlatformSmsTemplateInput = z.input<typeof platformSmsTemplateSchema>;
