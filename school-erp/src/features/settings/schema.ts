import { z } from 'zod';

import {
  CURRENCY_OPTIONS,
  DATE_FORMAT_OPTIONS,
  LOCALE_OPTIONS,
  TIMEZONE_OPTIONS,
} from '@/features/settings/constants';

/** Values are constrained to the curated lists so bad data cannot be posted. */
const oneOf = (options: { value: string }[], message: string) =>
  z.string().refine((value) => options.some((o) => o.value === value), message);

export const localisationSchema = z.object({
  timezone: oneOf(TIMEZONE_OPTIONS, 'Choose a supported timezone'),
  locale: oneOf(LOCALE_OPTIONS, 'Choose a supported language'),
  date_format: oneOf(DATE_FORMAT_OPTIONS, 'Choose a supported date format'),
  currency: oneOf(CURRENCY_OPTIONS, 'Choose a supported currency'),
  week_start: z.coerce.number<number>().int().min(0).max(6),
  session_start_month: z.coerce.number<number>().int().min(1).max(12),
});

export type LocalisationInput = z.infer<typeof localisationSchema>;

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export const themeSchema = z.object({
  primary: z.string().regex(HEX, 'Use a hex colour like #007f53'),
  accent: z.string().regex(HEX, 'Use a hex colour like #2971c6'),
  radius: z.enum(['0rem', '0.25rem', '0.5rem', '0.75rem', '1rem']),
  mode: z.enum(['light', 'dark', 'system']),
});

export type ThemeInput = z.infer<typeof themeSchema>;

export const brandingSchema = z.object({
  favicon_url: z.union([z.url('Enter a valid URL'), z.literal('')]).optional().nullable(),
  login_banner_url: z.union([z.url('Enter a valid URL'), z.literal('')]).optional().nullable(),
  report_header_url: z.union([z.url('Enter a valid URL'), z.literal('')]).optional().nullable(),
  tagline: z.string().trim().max(120).optional().nullable(),
});

export type BrandingInput = z.infer<typeof brandingSchema>;

/** A map of module key → enabled. Unlisted modules are treated as enabled. */
export const featuresSchema = z.object({
  features: z.record(z.string(), z.boolean()),
});

export type FeaturesInput = z.infer<typeof featuresSchema>;

export const storageQuotaSchema = z.object({
  storage_quota_mb: z.coerce.number<number>().int().min(0).max(1_048_576),
});
