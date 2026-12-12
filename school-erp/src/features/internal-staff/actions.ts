'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { INTERNAL_STAFF_ROLE, type StaffMode } from '@/lib/auth/internal-staff';
import { createAdminClient, createClient } from '@/lib/supabase/server';

/**
 * Open a school as a SchoolRadar employee (0707).
 *
 * The caller is read from the verified token, never from the form, and the
 * session pinned is the one in that token. `enter_school_as_internal_staff`
 * then asks the whole question again in the database: an internal-staff
 * account, signed in through Google, verified, on the list, sign-in allowed,
 * the session its own and the school active. Any no and nothing is opened.
 */
export async function enterSchoolAsStaff(
  schoolId: string,
): Promise<ActionResult<{ redirectTo: string; mode: StaffMode }>> {
  try {
    if (!z.uuid().safeParse(schoolId).success) return fail('That school could not be found.');

    const supabase = await createClient();
    const { data: claimsData } = await supabase.auth.getClaims();
    const claims = claimsData?.claims as { sub?: string; session_id?: unknown } | undefined;
    const userId = claims?.sub;
    if (!userId) return fail('Your session has ended. Please sign in again.');

    const sessionId = typeof claims?.session_id === 'string' ? claims.session_id : null;
    if (!sessionId) return fail('Your session could not be read. Please sign in again.');

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();
    const accountRole: string | undefined = profile?.role;
    if (accountRole !== INTERNAL_STAFF_ROLE) return fail('This page is for the SchoolRadar team.');

    const admin = createAdminClient();
    const { data: mode, error } = await admin.rpc('enter_school_as_internal_staff', {
      p_user: userId,
      p_school: schoolId,
      p_session: sessionId,
    });
    if (error) throw error;
    if (mode !== 'read' && mode !== 'write') {
      return fail('You cannot open that school. Your access may have been changed.');
    }

    // Every server component holds the previous school's session.
    revalidatePath('/', 'layout');
    return ok({ redirectTo: '/dashboard', mode });
  } catch (error) {
    return failed(error, { action: 'enterSchoolAsStaff' });
  }
}
