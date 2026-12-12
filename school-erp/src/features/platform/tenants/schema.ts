import { z } from 'zod';

import { MASTER_SCHOOL_CODE } from '@/lib/auth/master-code';

/**
 * Suspension always carries a reason.
 *
 * Not paperwork: the reason is what the tenant sees on their lockout screen and
 * what the next operator reads before deciding whether to reinstate. An
 * unexplained suspension is indistinguishable from an outage.
 */
export const setTenantActiveSchema = z.object({
  tenantId: z.uuid(),
  isActive: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});

export type SetTenantActiveInput = z.infer<typeof setTenantActiveSchema>;

export const bulkTenantStatusSchema = z.object({
  tenantIds: z.array(z.uuid()).min(1, 'Select at least one school').max(500),
  isActive: z.boolean(),
  reason: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters')
    .max(500),
});

export type BulkTenantStatusInput = z.infer<typeof bulkTenantStatusSchema>;

export const provisionTenantSchema = z.object({
  schoolName: z.string().trim().min(2, 'School name is required').max(120),
  schoolCode: z
    .string()
    .trim()
    .min(2, 'A school code is required')
    .max(20)
    .regex(/^[A-Za-z0-9-]+$/, 'Only letters, numbers and hyphens')
    .transform((value) => value.toUpperCase())
    // Taking this code would hand the tenant the platform's own sign-in door.
    .refine((value) => value !== MASTER_SCHOOL_CODE, `"${MASTER_SCHOOL_CODE}" is reserved.`),
  board: z.string().trim().max(60).optional().nullable(),
  subdomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$/,
      'Lowercase letters, numbers and hyphens; must start and end with a letter or number',
    )
    .optional()
    .or(z.literal('')),
  adminName: z.string().trim().min(2, 'Administrator name is required').max(120),
  adminEmail: z.email('Enter a valid email address'),
  adminPassword: z.string().min(8, 'Use at least 8 characters'),
});

export type ProvisionTenantInput = z.infer<typeof provisionTenantSchema>;

/**
 * Hostnames that must never resolve to a tenant.
 *
 * Mirrors the `schools_subdomain_format` check constraint so the operator gets
 * a field-level message instead of a raw database error.
 *
 * It said that before 0153 and was not true: `console` was in this list and
 * never in the constraint, so a subdomain arriving from anywhere but this one
 * form was accepted. If you add a name here, add it to the constraint in the
 * same change — the two lists are meant to be the same list.
 */
export const RESERVED_SUBDOMAINS = [
  'www',
  'api',
  'app',
  'admin',
  'super',
  'auth',
  'static',
  'assets',
  'mail',
  'console',
  'master',
  'erp',
] as const;

/**
 * Changing one tenant's vanity host.
 *
 * Separate from `provisionTenantSchema` because the rules differ in one way
 * that matters: provisioning may leave the subdomain blank and come back to it,
 * whereas this form's empty value is a deliberate instruction to REMOVE the
 * host. Both end as null in the column; only one of them is an accident.
 */
export const tenantDomainSchema = z.object({
  tenantId: z.uuid(),
  subdomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$/,
      'Lowercase letters, numbers and hyphens; must start and end with a letter or number',
    )
    .refine(
      (value) => !(RESERVED_SUBDOMAINS as readonly string[]).includes(value),
      'That hostname is reserved by the platform.',
    )
    .or(z.literal('')),
});

export type TenantDomainInput = z.infer<typeof tenantDomainSchema>;
