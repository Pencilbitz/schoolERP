import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import type { MessageRoutingSettingsRow } from '@/types/database';

/**
 * Channel policy (0440) — the settings half.
 *
 * Kept out of the actions module for the same reason `approval-settings.ts` is:
 * that file is `'use server'` and may export only async functions, so a
 * constant exported from it arrives at the client as `undefined` and a form
 * reading its defaults renders blank.
 */

export type RoutingSettings = Omit<
  MessageRoutingSettingsRow,
  'school_id' | 'updated_at' | 'updated_by'
>;

/**
 * What a school that has never opened the screen is running.
 *
 * Off. The values underneath are what it would do if switched on, and they MUST
 * match the column defaults in 0440: this object is what the screen shows
 * before a row exists, and the row is what the sender reads.
 */
export const ROUTING_DEFAULTS: RoutingSettings = {
  is_enabled: false,
  preferred_channel: 'whatsapp',
  fallback_channel: 'sms',
  urgent_up_to: 1,
  urgent_channel: 'sms',
};

export interface RoutingSettingsState {
  settings: RoutingSettings;
  /** False until an administrator has saved once. */
  configured: boolean;
  updatedAt: string | null;
}

export const routingSettingsSchema = z
  .object({
    is_enabled: z.boolean().default(false),
    preferred_channel: z.enum(['sms', 'whatsapp']).default('whatsapp'),
    fallback_channel: z.enum(['sms', 'whatsapp']).default('sms'),
    urgent_up_to: z.coerce.number().int().min(0).max(5).default(1),
    urgent_channel: z.enum(['sms', 'whatsapp']).default('sms'),
  })
  /**
   * A preference that falls back to itself is not a fallback.
   *
   * Saved, it would look like a safety net and be nothing: a number with no
   * WhatsApp account would be tried on WhatsApp, refused, moved to WhatsApp,
   * and refused again until its attempts ran out. Refused at the door rather
   * than stored and silently inert — the same rule the approval screen applies
   * to "on, with no channels ticked".
   */
  .refine((values) => values.preferred_channel !== values.fallback_channel, {
    message: 'The fallback must be a different channel from the preferred one',
    path: ['fallback_channel'],
  });

export type RoutingSettingsInput = z.input<typeof routingSettingsSchema>;

export async function getRoutingSettings(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<RoutingSettingsState> {
  const { data } = await supabase
    .from('message_routing_settings')
    .select('*')
    .eq('school_id', schoolId)
    .maybeSingle();

  if (!data) {
    return { settings: { ...ROUTING_DEFAULTS }, configured: false, updatedAt: null };
  }

  const row = data as MessageRoutingSettingsRow;
  return {
    settings: {
      is_enabled: row.is_enabled,
      preferred_channel: row.preferred_channel,
      fallback_channel: row.fallback_channel,
      urgent_up_to: row.urgent_up_to,
      urgent_channel: row.urgent_channel,
    },
    configured: true,
    updatedAt: row.updated_at,
  };
}

/* -------------------------------------------------------------------------- */
/* How the policy reads in a sentence                                         */
/* -------------------------------------------------------------------------- */

export const CHANNEL_LABELS: Record<'sms' | 'whatsapp', string> = {
  sms: 'SMS',
  whatsapp: 'WhatsApp',
};

/**
 * The policy as one sentence, for the screen and for the settings hub.
 *
 * Worth having in one place: an administrator reading four dropdowns has to
 * assemble this in their head, and the commonest way to misconfigure a router
 * is to understand each field and not the result.
 */
export function routingSentence(settings: RoutingSettings): string {
  if (!settings.is_enabled) {
    return 'Off — every channel an alert ticks gets its own message, as before.';
  }

  const preferred = CHANNEL_LABELS[settings.preferred_channel];
  const fallback = CHANNEL_LABELS[settings.fallback_channel];
  const urgent = CHANNEL_LABELS[settings.urgent_channel];

  return (
    `Messages go by ${preferred}, falling back to ${fallback} for anyone ${preferred} ` +
    `cannot reach. Urgent messages always go by ${urgent}.`
  );
}
