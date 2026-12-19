'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { ALERT_MODULES } from '@/features/communication/alert-catalogue';
import { failed, ok, type ActionResult } from '@/lib/actions/result';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * How this person wishes to be contacted.
 *
 * ── Why `requireTenant` and no page grant ─────────────────────────────────
 * Same exception `notice-actions.ts` relies on. The RLS policy on
 * `notification_preferences` (0525) allows exactly one row — the caller's own,
 * in the school this session is standing in — so there is nothing for a
 * permission check to add, and a check that duplicated it would be a second
 * opinion to keep in step. A page grant would be actively wrong: these are not
 * the Communication module's rows, they are the reader's, and a class teacher
 * with no communication grant still has a say in whether they are written to.
 *
 * ── Why the school is never taken from the caller ─────────────────────────
 * `session.schoolId`, always. A school id from a form would let one tenant
 * write preferences into another's, and the `with check` clause would be the
 * only thing stopping it — which is one layer, not two.
 */

// The offered channels a person may switch off. `notice` is absent on purpose
// (0525); SMS and WhatsApp were withdrawn on 2026-12-18.
const PREFERENCE_CHANNELS = ['email', 'push'] as const;

const preferenceSchema = z.object({
  module: z.enum(ALERT_MODULES),
  channel: z.enum(PREFERENCE_CHANNELS),
  enabled: z.boolean(),
});

/** `module:channel` → false, for the ones this person has switched off. */
export type PreferenceState = Record<string, boolean>;

/**
 * What this person has declined.
 *
 * Returns only the switched-OFF pairs, because that is all the table stores —
 * absence means enabled, and the screen renders a switch that is on by default
 * because it genuinely is on by default (0525).
 */
export async function myNotificationPreferences(): Promise<ActionResult<PreferenceState>> {
  try {
    const session = await requireTenant();
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('notification_preferences')
      .select('module, channel, is_enabled')
      .eq('profile_id', session.userId)
      .eq('school_id', session.schoolId);

    if (error) return failed(error, { action: 'myNotificationPreferences' });

    const state: PreferenceState = {};
    for (const row of data ?? []) {
      if (!row.is_enabled) state[`${row.module}:${row.channel}`] = false;
    }
    return ok(state);
  } catch (error) {
    return failed(error, { action: 'myNotificationPreferences' });
  }
}

/**
 * Switch one channel of one module on or off.
 *
 * ── Why switching ON deletes rather than updates ──────────────────────────
 * The table holds disagreements, not settings. A row saying `is_enabled = true`
 * is a row recording that somebody agrees with the default, which is every
 * account in the estate — the thing 0525's shape exists to avoid storing. So
 * turning something back on removes the objection, and the table returns to
 * holding only what it is for.
 *
 * The upsert is on the natural key rather than the id, so pressing a switch
 * twice cannot leave two contradictory rows for the sender to choose between.
 */
export async function setNotificationPreference(
  input: unknown,
): Promise<ActionResult<null>> {
  const parsed = preferenceSchema.safeParse(input);
  if (!parsed.success) return failed(parsed.error, { action: 'setNotificationPreference' });

  try {
    const session = await requireTenant();
    const supabase = await createClient();
    const { module, channel, enabled } = parsed.data;

    if (enabled) {
      const { error } = await supabase
        .from('notification_preferences')
        .delete()
        .eq('profile_id', session.userId)
        .eq('school_id', session.schoolId)
        .eq('module', module)
        .eq('channel', channel);
      if (error) return failed(error, { action: 'setNotificationPreference' });
    } else {
      const { error } = await supabase.from('notification_preferences').upsert(
        {
          school_id: session.schoolId,
          profile_id: session.userId,
          module,
          channel,
          is_enabled: false,
        },
        { onConflict: 'school_id,profile_id,module,channel' },
      );
      if (error) return failed(error, { action: 'setNotificationPreference' });
    }

    revalidatePath('/settings/profile');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setNotificationPreference' });
  }
}
