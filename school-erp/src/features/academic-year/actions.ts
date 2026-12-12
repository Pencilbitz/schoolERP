'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';

import { SIDEBAR_COOKIE, YEAR_COOKIE } from '@/lib/academic-year';
import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

const YEAR = 60 * 60 * 24 * 365;

/**
 * Points the whole app at one academic year.
 *
 * Gated on holding a tenant session and nothing more. Choosing which year to
 * *look at* is a read, so requiring an edit grant would stop a class teacher —
 * who can see last year's roll perfectly well — from selecting it. What the
 * selection cannot do is authorise a write: `requirePage` refuses those
 * separately once a past year is selected.
 *
 * The id is checked against the caller's own years rather than trusted. Without
 * that, a hand-set cookie would put another tenant's id into every query this
 * request makes — RLS would return nothing, so the damage is an empty screen
 * rather than a leak, but an empty screen with no explanation is its own bug.
 */
export async function selectAcademicYear(yearId: string): Promise<ActionResult<null>> {
  try {
    await requireTenant();
    const supabase = await createClient();

    const { data: year } = await supabase
      .from('academic_sessions')
      .select('id')
      .eq('id', yearId)
      .maybeSingle();

    if (!year) return fail('That academic year is no longer available.');

    const cookieStore = await cookies();
    cookieStore.set(YEAR_COOKIE, year.id, {
      path: '/',
      maxAge: YEAR,
      sameSite: 'lax',
      httpOnly: true,
    });

    // Every page reads the year, so every page is stale — including the shell,
    // which is what shows the read-only state.
    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'selectAcademicYear' });
  }
}

/**
 * Remembers whether the sidebar is collapsed.
 *
 * Server-side rather than in local storage so the layout renders at the right
 * width on the first paint. Read from local storage it would render wide, then
 * jump — on every navigation, since the shell is server-rendered.
 */
export async function setSidebarCollapsed(collapsed: boolean): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SIDEBAR_COOKIE, collapsed ? '1' : '0', {
    path: '/',
    maxAge: YEAR,
    sameSite: 'lax',
    httpOnly: true,
  });
}
