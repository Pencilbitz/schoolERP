'use server';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { recordActivity } from '@/lib/audit';
import { revealIssuedPasswords } from '@/lib/auth/issued-password';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { revealPasswordsSchema } from '@/features/accounts/schema';

/**
 * Show the password the school issued, for the rows an administrator asked about.
 *
 * Keyed on the staff or guardian row id the screen already holds, and resolved
 * to a login through the RLS-bound client, so a crafted id from another school
 * finds no row and reveals nothing. Answers `null` for a row whose owner has
 * changed the password, or whose password was never the school's to know.
 *
 * Every reveal is written to the activity log: being able to read a password is
 * exactly the kind of power somebody should be able to audit afterwards.
 */
export async function revealIssuedPassword(
  input: unknown,
): Promise<ActionResult<Record<string, string | null>>> {
  const parsed = revealPasswordsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can see passwords.');
    }

    const supabase = await createClient();
    const rows: { id: string; profile_id: string | null }[] = [];

    for (let at = 0; at < parsed.data.ids.length; at += 200) {
      const chunk = parsed.data.ids.slice(at, at + 200);
      const { data, error } =
        parsed.data.kind === 'staff'
          ? await supabase.from('staff').select('id, profile_id').in('id', chunk)
          : await supabase.from('guardians').select('id, profile_id').in('id', chunk);
      if (error) return failed(error, { action: 'revealIssuedPassword' });
      rows.push(...(data ?? []));
    }

    const profileIds = rows
      .map((row) => row.profile_id)
      .filter((value): value is string => Boolean(value));

    const passwords = await revealIssuedPasswords(session.schoolId, profileIds);

    const out: Record<string, string | null> = {};
    let shown = 0;
    for (const row of rows) {
      const value = row.profile_id ? (passwords.get(row.profile_id) ?? null) : null;
      out[row.id] = value;
      if (value) shown += 1;
    }

    if (shown > 0) {
      await recordActivity({
        action: 'view',
        pageKey: 'accounts',
        detail: `Revealed ${shown} issued ${parsed.data.kind} password${shown === 1 ? '' : 's'}`,
      });
    }

    return ok(out);
  } catch (error) {
    return failed(error, { action: 'revealIssuedPassword' });
  }
}
