import 'server-only';

import { configuredChannels } from '@/lib/messaging/send';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import type { AccountsSetupData } from './setup-data';

/**
 * Everything the guided account setup is built from, in one read.
 *
 * ── Why the rows and not the counts ────────────────────────────────────────
 * Four of the six steps are decided by what is MISSING — a role on a staff
 * record, a child on a parent, a portal role on a login, a send that never
 * happened — and a `head: true` count answers none of those. The staffroom is
 * hundreds of rows and the directory is a few thousand at the largest school
 * this serves, so both are read whole and counted here.
 *
 * ── Why the grant is `accounts` ────────────────────────────────────────────
 * The same grant the desks are gated on, because this reads the same tables to
 * say the same things about them. Creating a login is one act whoever it is
 * for, and a readiness list RLS had emptied would report a fully configured
 * school as blank — asking up front turns that into an honest refusal.
 *
 * ── Why the channels come from the messaging module ────────────────────────
 * `configuredChannels` answers by exactly the rule the sender sends by: a
 * school's own integration row wins, the shared platform account is the
 * fallback, and the fallback only counts when the school has stated the sender
 * identity that account cannot supply. Re-deriving that here from a count of
 * `school_integrations` would produce a page that says SMS is ready about a
 * school whose every message is refused downstream. Booleans only — it is
 * built never to hand a screen a credential.
 */
export async function loadAccountsSetup(): Promise<AccountsSetupData> {
  const session = await requirePage('accounts');
  const supabase = await createClient();

  const [
    { data: roles },
    { data: grants },
    { data: staff },
    { data: guardians },
    { data: links },
    { data: students },
    { data: parentProfiles },
    channels,
    canEdit,
  ] = await Promise.all([
    supabase.from('roles').select('id, scope'),
    // Which roles have anything ticked at all. Read as rows rather than as a
    // count per role: one select answers it for every role in the school.
    supabase.from('role_permissions').select('role_id'),
    supabase.from('staff').select('id, role_id, profile_id, login_enabled').eq('status', 'active'),
    supabase
      .from('guardians')
      .select('id, email, profile_id, login_enabled, credentials_sent_at'),
    supabase.from('guardian_students').select('guardian_id, student_id'),
    // This year's roll, by the same rule the parent desk lists children by: a
    // promoted row is the same child in a session that has moved on, and
    // counting it would report every family as one child short.
    supabase
      .from('students')
      .select('id')
      .eq('status', 'active')
      .eq('promoted', false),
    supabase.from('profiles').select('id, role_id').eq('role', 'parent'),
    configuredChannels(session.schoolId),
    canEditNow(session, 'accounts'),
  ]);

  const rolesWithGrants = new Set((grants ?? []).map((row) => row.role_id));
  const roleRows = roles ?? [];

  const staffRows = staff ?? [];
  const guardianRows = guardians ?? [];

  const claimedStudents = new Set((links ?? []).map((row) => row.student_id));
  const guardiansWithLink = new Set((links ?? []).map((row) => row.guardian_id));

  const portalRoleByProfile = new Map(
    (parentProfiles ?? []).map((row) => [row.id, row.role_id] as const),
  );

  return {
    staffRoleCount: roleRows.filter((row) => row.scope === 'staff').length,
    parentRoleCount: roleRows.filter((row) => row.scope === 'parent').length,
    rolesWithoutGrants: roleRows.filter((row) => !rolesWithGrants.has(row.id)).length,

    activeStaff: staffRows.length,
    // `login_enabled` alone cannot answer "does an account exist" — it is false
    // for a login that was created and then disabled, and that person needs a
    // reset rather than a second account. Same test the staff desk makes.
    staffWithLogin: staffRows.filter((row) => row.profile_id).length,
    staffWithoutRole: staffRows.filter((row) => !row.role_id).length,

    activeStudents: (students ?? []).length,
    studentsWithoutGuardian: (students ?? []).filter((row) => !claimedStudents.has(row.id)).length,

    guardianCount: guardianRows.length,
    guardiansWithLogin: guardianRows.filter((row) => row.profile_id).length,
    guardiansWithoutChild: guardianRows.filter((row) => !guardiansWithLink.has(row.id)).length,
    loginsWithoutPortalRole: guardianRows.filter(
      (row) => row.profile_id && !portalRoleByProfile.get(row.profile_id),
    ).length,
    credentialsSent: guardianRows.filter((row) => row.credentials_sent_at).length,
    guardiansWithEmail: guardianRows.filter((row) => row.email).length,

    channels,

    canEdit,
  };
}
