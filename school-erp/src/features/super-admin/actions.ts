'use server';

import { revalidatePath } from 'next/cache';

import { describeError, fail, failed, invalid, ok, type ActionResult, refusal } from '@/lib/actions/result';
import { requireSuperAdmin } from '@/lib/auth/session';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { ensureStaffRecordForProfile } from '@/features/staff/provision';
import {
  createSchoolWithAdminSchema,
  toggleSchoolSchema,
} from '@/features/super-admin/schema';

/**
 * Provision a tenant: create the school, mint its first administrator, and bind
 * the two together.
 *
 * Minting an auth user needs the service role, which is why this runs on the
 * server behind an explicit super-admin check rather than through RLS. If the
 * user cannot be created, the school is rolled back so no orphan tenant is left
 * behind — the same compensation the reference edge function performed.
 */
export async function createSchoolWithAdmin(
  input: unknown,
): Promise<ActionResult<{ schoolId: string; adminId: string }>> {
  const parsed = createSchoolWithAdminSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireSuperAdmin();
  } catch {
    return fail('Only platform administrators can create schools.');
  }

  const { schoolName, schoolCode, board, adminName, adminEmail, adminPassword } = parsed.data;
  const admin = createAdminClient();

  const { data: school, error: schoolError } = await admin
    .from('schools')
    .insert({ name: schoolName, code: schoolCode, board: board || null })
    .select('id')
    .single();

  if (schoolError) {
    return fail(
      schoolError.code === '23505'
        ? `The school code "${schoolCode}" is already taken.`
        : describeError(schoolError),
    );
  }

  const { data: created, error: authError } = await admin.auth.admin.createUser({
    email: adminEmail,
    password: adminPassword,
    email_confirm: true,
    user_metadata: { full_name: adminName, role: 'admin' },
  });

  if (authError || !created.user) {
    await admin.from('schools').delete().eq('id', school.id);
    return refusal(authError,
      authError?.message.toLowerCase().includes('already')
        ? 'An account with that email already exists.'
        : describeError(authError),
      { action: 'createSchoolWithAdmin' },
    );
  }

  // The seed trigger has already created the Administrator role for this tenant.
  const { data: adminRole } = await admin
    .from('roles')
    .select('id')
    .eq('school_id', school.id)
    .eq('name', 'Administrator')
    .maybeSingle();

  const { error: profileError } = await admin.from('profiles').upsert({
    id: created.user.id,
    email: adminEmail,
    full_name: adminName,
    role: 'admin',
    role_id: adminRole?.id ?? null,
    school_id: school.id,
    is_active: true,
  });

  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id);
    await admin.from('schools').delete().eq('id', school.id);
    return failed(profileError, { action: 'createSchoolWithAdmin' });
  }

  // The administrator is an employee of the school they were just given, so
  // they belong on its establishment — and `iam.current_staff_id()` cannot
  // resolve them to one without this row. Not part of the compensation above:
  // a tenant with a working login and no staff record is a school that opens,
  // where tearing it down over a directory entry is not.
  const staffed = await ensureStaffRecordForProfile(admin, {
    schoolId: school.id,
    profileId: created.user.id,
    fullName: adminName,
    email: adminEmail,
    roleId: adminRole?.id ?? null,
    designation: 'Administrator',
  });

  if (!staffed.ok) {
    console.error(
      `[provisioning] ${schoolCode}: the administrator has a login but no staff record — ${staffed.error}`,
    );
  }

  revalidatePath('/master/tenants');
  return ok({ schoolId: school.id, adminId: created.user.id });
}

/** Suspend or reinstate a tenant. Inactive schools fail the login lookup. */
export async function setSchoolActive(input: unknown): Promise<ActionResult<null>> {
  const parsed = toggleSchoolSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireSuperAdmin();
  } catch {
    return fail('Only platform administrators can change a school’s status.');
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from('schools')
    .update({ is_active: parsed.data.isActive })
    .eq('id', parsed.data.schoolId);

  if (error) return failed(error, { action: 'setSchoolActive' });

  revalidatePath('/master/tenants');
  return ok(null);
}
