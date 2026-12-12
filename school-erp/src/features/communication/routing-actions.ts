'use server';

import { revalidatePath } from 'next/cache';

import { failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { routingSettingsSchema } from '@/features/communication/routing-settings';

/**
 * Channel policy (0440) — the act of changing it.
 *
 * ── Why this is one action and not five toggles ───────────────────────────
 * Because the fields only mean anything together. "Prefer WhatsApp" with no
 * fallback is a policy that silently drops every parent who has not got it;
 * "fall back to WhatsApp" while preferring WhatsApp is a loop. The schema
 * refuses both, and it can only refuse them if it sees the whole form.
 */
export async function saveRoutingSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = routingSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('settings', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('message_routing_settings').upsert(
      {
        school_id: session.schoolId,
        ...parsed.data,
        updated_at: new Date().toISOString(),
        updated_by: session.userId,
      },
      { onConflict: 'school_id' },
    );

    if (error) return failed(error, { action: 'saveRoutingSettings' });

    /**
     * The sender memoises nothing about this.
     *
     * `loadRoutingPolicy` reads the row once per firing, so a change here is
     * live on the next alert with no cache to wait out — which is the property
     * that makes it safe to switch a school's channel at four in the afternoon.
     */
    revalidatePath('/settings/message-routing');
    revalidatePath('/settings/communication');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveRoutingSettings' });
  }
}
