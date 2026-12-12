import { z } from 'zod';

export const createSchoolWithAdminSchema = z.object({
  schoolName: z.string().trim().min(2, 'School name is required').max(120),
  schoolCode: z
    .string()
    .trim()
    .min(2, 'A school code is required')
    .max(20)
    .regex(/^[A-Za-z0-9-]+$/, 'Only letters, numbers and hyphens')
    .transform((value) => value.toUpperCase()),
  board: z.string().trim().max(60).optional().nullable(),
  adminName: z.string().trim().min(2, 'Administrator name is required').max(120),
  adminEmail: z.email('Enter a valid email address'),
  adminPassword: z.string().min(8, 'Use at least 8 characters'),
});

export type CreateSchoolWithAdminInput = z.infer<typeof createSchoolWithAdminSchema>;

export const toggleSchoolSchema = z.object({
  schoolId: z.uuid(),
  isActive: z.boolean(),
});

export type ToggleSchoolInput = z.infer<typeof toggleSchoolSchema>;
