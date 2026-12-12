'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { activateStudentAccountsSchema } from '@/features/students/schema';
import { slugify } from '@/lib/format';

export interface StudentActivationResult {
  studentId: string;
  name: string;
  ok: boolean;
  username?: string;
  email?: string;
  error?: string;
}

/**
 * Bulk-create parent/student portal logins.
 *
 * Mirrors `activateStaffAccounts` (`@/features/staff/actions`) exactly, one
 * domain suffix apart: `{username}@{school-code}.student.local`. `signIn`
 * (`@/features/auth/actions`) tries the staff domain first for a bare
 * username and falls back to this one, so families type only the school code,
 * their username and their password — same contract as staff.
 */
export async function activateStudentAccounts(
  input: unknown,
): Promise<ActionResult<{ activated: number; results: StudentActivationResult[] }>> {
  const parsed = activateStudentAccountsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can create student logins.');
    }

    const supabase = await createClient();
    const admin = createAdminClient();

    const { data: studentRows, error } = await supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, guardian_phone, login_enabled')
      .in('id', parsed.data.studentIds);

    if (error) return failed(error, { action: 'activateStudentAccounts' });

    const codeSlug = slugify(session.school?.code ?? '');
    if (!codeSlug) return fail('This school has no code configured.');

    /**
     * The portal role every family login now holds (0133).
     *
     * This used to write `role_id: null`, and every file that touched the portal
     * said so in as many words — "a parent's role_id is null by design". That
     * stopped being true when the portal's pages became permission-gated: a
     * login minted here with no role would sign in successfully and find every
     * page refused. 0133 backfilled the accounts that already existed; this is
     * the same fix for the ones this action creates from now on.
     */
    const { data: parentRole } = await supabase
      .from('roles')
      .select('id')
      .eq('school_id', session.schoolId)
      .eq('scope', 'parent')
      .order('created_at')
      .limit(1)
      .maybeSingle();

    const parentRoleId =
      parentRole?.id ??
      (await supabase.rpc('ensure_parent_role', { p_school_id: session.schoolId })).data ??
      null;

    const results: StudentActivationResult[] = [];

    for (const student of studentRows ?? []) {
      const name = [student.first_name, student.last_name].filter(Boolean).join(' ');

      if (student.login_enabled) {
        results.push({ studentId: student.id, name, ok: false, error: 'Already has a login' });
        continue;
      }

      const raw =
        parsed.data.usernameSource === 'admission_no' ? student.admission_no : student.guardian_phone;
      const username = slugify(raw ?? '');
      if (!username) {
        results.push({
          studentId: student.id,
          name,
          ok: false,
          error: `No ${parsed.data.usernameSource === 'admission_no' ? 'admission number' : 'guardian phone'} on record`,
        });
        continue;
      }

      const email = `${username}@${codeSlug}.student.local`;

      const { data: created, error: authError } = await admin.auth.admin.createUser({
        email,
        password: parsed.data.password,
        email_confirm: true,
        user_metadata: { full_name: name, role: 'parent' },
      });

      if (authError || !created.user) {
        results.push({
          studentId: student.id,
          name,
          ok: false,
          error: authError?.message.toLowerCase().includes('already')
            ? `The username "${username}" is already taken`
            : (authError?.message ?? 'Could not create the account'),
        });
        continue;
      }

      const { error: profileError } = await admin.from('profiles').upsert({
        id: created.user.id,
        email,
        full_name: name,
        phone: student.guardian_phone,
        role: 'parent',
        role_id: parentRoleId,
        school_id: session.schoolId,
        is_active: true,
      });

      if (profileError) {
        await admin.auth.admin.deleteUser(created.user.id);
        results.push({ studentId: student.id, name, ok: false, error: profileError.message });
        continue;
      }

      await admin
        .from('students')
        .update({ username, login_enabled: true, profile_id: created.user.id })
        .eq('id', student.id)
        .eq('school_id', session.schoolId);

      results.push({ studentId: student.id, name, ok: true, username, email });
    }

    revalidatePath('/settings/accounts');
    revalidatePath('/students');
    return ok({ activated: results.filter((r) => r.ok).length, results });
  } catch (error) {
    return failed(error, { action: 'activateStudentAccounts' });
  }
}
