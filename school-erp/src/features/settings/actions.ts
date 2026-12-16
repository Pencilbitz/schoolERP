'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { BRAND_COMPANY } from '@/lib/brand';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { CURRENCY_SYMBOLS } from '@/features/settings/constants';
import { MODULE_CATALOGUE, isModuleLicensed } from '@/features/settings/modules';
import {
  brandingSchema,
  featuresSchema,
  localisationSchema,
  themeSchema,
} from '@/features/settings/schema';
import type { SchoolSettingsRow } from '@/types/database';

/**
 * Tenant configuration writes.
 *
 * Each action reads the current row first so the audit trail carries a real
 * before/after rather than just the new values — "who turned off the transport
 * module" is the question these logs exist to answer.
 */

async function currentSettings(schoolId: string): Promise<SchoolSettingsRow | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('school_settings')
    .select('*')
    .eq('school_id', schoolId)
    .maybeSingle();
  return data;
}

/**
 * Upserts rather than updates: a tenant created before 0010 ran has no settings
 * row, and the first save should create it instead of silently affecting none.
 */
async function saveSettings(
  schoolId: string,
  patch: Partial<SchoolSettingsRow>,
): Promise<{ error: unknown | null }> {
  const supabase = await createClient();
  const { error } = await supabase
    .from('school_settings')
    .upsert({ school_id: schoolId, ...patch }, { onConflict: 'school_id' });
  return { error };
}

export async function updateLocalisation(input: unknown): Promise<ActionResult<null>> {
  const parsed = localisationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('settings', 'edit');
    const before = await currentSettings(session.schoolId);

    const patch = {
      ...parsed.data,
      // The symbol is derived, never typed — it must always match the currency.
      currency_symbol: CURRENCY_SYMBOLS[parsed.data.currency] ?? parsed.data.currency,
    };

    const { error } = await saveSettings(session.schoolId, patch);
    if (error) return failed(error, { action: 'updateLocalisation' });

    await recordAudit({
      action: 'update',
      entityType: 'school_settings',
      entityId: session.schoolId,
      entityLabel: 'Localisation',
      before,
      after: { ...before, ...patch },
      summary: `Localisation set to ${parsed.data.locale} · ${parsed.data.timezone}`,
    });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateLocalisation' });
  }
}

export async function updateTheme(input: unknown): Promise<ActionResult<null>> {
  const parsed = themeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('settings', 'edit');
    const before = await currentSettings(session.schoolId);

    const { error } = await saveSettings(session.schoolId, { theme: parsed.data });
    if (error) return failed(error, { action: 'updateTheme' });

    await recordAudit({
      action: 'update',
      entityType: 'school_settings',
      entityId: session.schoolId,
      entityLabel: 'Theme',
      before: { theme: before?.theme },
      after: { theme: parsed.data },
      summary: 'Tenant theme updated',
    });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateTheme' });
  }
}

export async function updateBranding(input: unknown): Promise<ActionResult<null>> {
  const parsed = brandingSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('settings', 'edit');
    const before = await currentSettings(session.schoolId);

    // Empty strings would render as broken <img> sources; store absence as absence.
    const branding = Object.fromEntries(
      Object.entries(parsed.data).filter(([, value]) => value !== '' && value != null),
    );

    const { error } = await saveSettings(session.schoolId, { branding });
    if (error) return failed(error, { action: 'updateBranding' });

    await recordAudit({
      action: 'update',
      entityType: 'school_settings',
      entityId: session.schoolId,
      entityLabel: 'Branding',
      before: { branding: before?.branding },
      after: { branding },
      summary: 'Tenant branding updated',
    });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateBranding' });
  }
}

export async function updateFeatures(input: unknown): Promise<ActionResult<null>> {
  const parsed = featuresSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('settings', 'edit');
    const before = await currentSettings(session.schoolId);

    // Modules outside the school's licence (0662) cannot be switched on. The
    // database forces them off anyway; this says so instead of a silent "saved".
    const licensed = before?.licensed_modules ?? null;
    const notBought = Object.entries(parsed.data.features)
      .filter(([key, enabled]) => enabled && !isModuleLicensed(licensed, key))
      .map(([key]) => MODULE_CATALOGUE.find((module) => module.key === key)?.label ?? key);
    if (notBought.length) {
      return fail(
        `${notBought.join(', ')} ${notBought.length === 1 ? 'is' : 'are'} not in your school's plan. Contact ${BRAND_COMPANY} to add ${notBought.length === 1 ? 'it' : 'them'}.`,
      );
    }

    const { error } = await saveSettings(session.schoolId, { features: parsed.data.features });
    if (error) return failed(error, { action: 'updateFeatures' });

    const disabled = Object.entries(parsed.data.features)
      .filter(([, enabled]) => !enabled)
      .map(([key]) => key);

    await recordAudit({
      action: 'update',
      entityType: 'school_settings',
      entityId: session.schoolId,
      entityLabel: 'Modules',
      before: { features: before?.features },
      after: { features: parsed.data.features },
      summary: disabled.length
        ? `Modules switched off: ${disabled.join(', ')}`
        : 'All modules enabled',
    });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateFeatures' });
  }
}
