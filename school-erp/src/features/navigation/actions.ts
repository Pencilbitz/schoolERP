'use server';

import { revalidatePath } from 'next/cache';

import { failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { navPrefsSchema } from '@/features/navigation/schema';

/**
 * Remembers how somebody wants their menu drawn.
 *
 * ── Why there is no permission check ───────────────────────────────────────
 * Deliberately, and for the same reason `saveDashboardLayout` has none: there
 * is nothing here to protect. The value is a menu shape and a list of module
 * names this person wants in a certain order, and every module it can name is
 * gated by the page that renders it and by RLS underneath that. Naming a module
 * you cannot open does not open it — `resolveNav()` arranges the list the
 * layout already filtered through `canView`, so an href with no grant behind it
 * arranges nothing.
 *
 * `requireTenant()` is still awaited, but as the way to learn WHOSE row this
 * is, not as a gate. Which is also why the update is keyed on `session.userId`
 * rather than on anything the caller sent: `profiles_update` (0001) lets a
 * school admin write any profile in their school, so an id taken from the
 * request would let one administrator quietly rearrange another's menu. The
 * only row this action can ever touch is the caller's own.
 *
 * `revalidatePath('/', 'layout')` because the menu IS the layout — the mode
 * decides which chrome the dashboard shell renders, so the shell has to be
 * rebuilt rather than just the page inside it.
 */
export async function saveNavPrefs(input: unknown): Promise<ActionResult<null>> {
  const parsed = navPrefsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireTenant();
    const supabase = await createClient();

    const { error } = await supabase
      .from('profiles')
      .update({ nav_prefs: parsed.data })
      .eq('id', session.userId);

    if (error) return failed(error, { action: 'saveNavPrefs' });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveNavPrefs' });
  }
}
