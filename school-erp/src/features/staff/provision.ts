import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * Give a login its staff record.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * Provisioning a school mints an auth user and a `profiles` row for its first
 * administrator, and stops there. That administrator can sign in, holds full
 * access, and does not appear on /staff — because /staff reads `staff`, and
 * nothing ever wrote a row there for them. The school's own principal is
 * invisible on the school's own establishment list.
 *
 * It is worse than a missing name on a screen. `iam.current_staff_id()`
 * resolves a login to an employee THROUGH `staff.profile_id`, so an
 * administrator without a staff row is nobody as far as every "my own records"
 * scope is concerned: they cannot apply for leave, cannot be marked present,
 * cannot be a reporting head, and cannot be issued a letter or an ID card.
 *
 * `activateStaffAccounts` already walks this road in the other direction —
 * staff record first, login minted for it — and sets `profile_id` for exactly
 * this reason. This is the same link, made at the only other moment an account
 * is born.
 *
 * ── Adopt before insert ────────────────────────────────────────────────────
 * A staff row may already exist for this person and simply not be linked (a
 * seeded tenant, a record typed in before the login was made). Inserting a
 * second one would put the same human on the establishment twice, so a row
 * matching on email is adopted instead. `uq_staff_profile` — unique on
 * `profile_id` — is the backstop if two callers race.
 */
export async function ensureStaffRecordForProfile(
  admin: AdminClient,
  input: {
    schoolId: string;
    profileId: string;
    fullName: string;
    email: string | null;
    phone?: string | null;
    roleId?: string | null;
    /** Denormalised label the directory renders without a join. */
    designation?: string | null;
  },
): Promise<{ ok: true; staffId: string; adopted: boolean } | { ok: false; error: string }> {
  const { schoolId, profileId, fullName, email } = input;

  // Already linked — nothing to do, and re-running must stay harmless.
  const { data: linked } = await admin
    .from('staff')
    .select('id')
    .eq('profile_id', profileId)
    .maybeSingle();

  if (linked) return { ok: true, staffId: linked.id, adopted: true };

  if (email) {
    const { data: orphan } = await admin
      .from('staff')
      .select('id')
      .eq('school_id', schoolId)
      .ilike('email', email)
      .is('profile_id', null)
      .limit(1)
      .maybeSingle();

    if (orphan) {
      const { error } = await admin
        .from('staff')
        .update({ profile_id: profileId, login_enabled: true })
        .eq('id', orphan.id);

      if (error) return { ok: false, error: error.message };
      return { ok: true, staffId: orphan.id, adopted: true };
    }
  }

  const [first, ...rest] = fullName.trim().split(/\s+/);

  const { data, error } = await admin
    .from('staff')
    .insert({
      school_id: schoolId,
      profile_id: profileId,
      employee_no: await nextEmployeeNo(admin, schoolId),
      first_name: first || fullName || 'Administrator',
      last_name: rest.join(' ') || null,
      email,
      phone: input.phone ?? null,
      role_id: input.roleId ?? null,
      designation: input.designation ?? null,
      date_of_joining: new Date().toISOString().slice(0, 10),
      status: 'active',
      login_enabled: true,
    })
    .select('id')
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, staffId: data.id, adopted: false };
}

/**
 * The next free `EMP####` in this school.
 *
 * Employee numbers are typed by hand everywhere else in the app, so there is no
 * series to draw from — but a blank one puts the very first record into the
 * "records with gaps" tile on the day the school opens. Numbers that do not fit
 * the pattern are ignored rather than parsed: a school that numbers its people
 * "T-14" keeps doing so, and this only avoids colliding with `EMP0001`.
 */
async function nextEmployeeNo(admin: AdminClient, schoolId: string): Promise<string> {
  const { data } = await admin
    .from('staff')
    .select('employee_no')
    .eq('school_id', schoolId)
    .like('employee_no', 'EMP%');

  const highest = (data ?? []).reduce((max, row) => {
    const match = /^EMP(\d+)$/.exec(row.employee_no ?? '');
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);

  return `EMP${String(highest + 1).padStart(4, '0')}`;
}
