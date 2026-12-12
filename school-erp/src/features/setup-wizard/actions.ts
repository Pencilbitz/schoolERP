'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { setupWizardSchema } from '@/features/setup-wizard/schema';
import { SETUP_DONE_COOKIE, SETUP_LATER_COOKIE, getSetupStatus } from '@/features/setup-wizard/status';

const YEAR = 60 * 60 * 24 * 365;
const WEEK = 60 * 60 * 24 * 7;

/**
 * Save the first-run wizard.
 *
 * The school's details and the administrator's own are always saved. The
 * academic year, classes and terms are created only where the school has none
 * — a school set up from the CRM keeps exactly what it was given — so running
 * the wizard twice cannot duplicate a class.
 *
 * Through the administrator's own client: row security decides, the same as
 * Settings → Academic sessions and Classes would.
 */
export async function completeSchoolSetup(input: unknown): Promise<ActionResult<{ created: string[] }>> {
  const parsed = setupWizardSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const data = parsed.data;

  try {
    const session = await requirePage('settings', 'edit');
    if (session.role !== 'admin') return fail('Only the school administrator can run the set-up.');
    const supabase = await createClient();
    const created: string[] = [];

    // 1. The school's details. `board` alone: the 0226 trigger folds it into
    //    `boards` as the primary affiliation.
    const { error: schoolError } = await supabase
      .from('schools')
      .update({
        board: data.school.board,
        address: data.school.address,
        city: data.school.city,
        state: data.school.state,
        pincode: data.school.pincode,
        phone: data.school.phone,
        email: data.school.email,
        website: data.school.website,
      })
      .eq('id', session.schoolId);
    if (schoolError) return failed(schoolError, { action: 'completeSchoolSetup', table: 'schools' });

    // 2. The administrator.
    const { error: meError } = await supabase
      .from('profiles')
      .update({ full_name: data.me.fullName, phone: data.me.phone || null })
      .eq('id', session.userId);
    if (meError) return failed(meError, { action: 'completeSchoolSetup', table: 'profiles' });

    // 3. The academic year, unless one is already active.
    const status = await getSetupStatus();
    let sessionId = status.session?.id ?? null;
    if (!sessionId) {
      if (!data.year) return fail('Set the academic year.', { year: ['Set the academic year.'] });
      const { data: year, error } = await supabase
        .from('academic_sessions')
        .insert({
          school_id: session.schoolId,
          name: data.year.name,
          start_date: data.year.start,
          end_date: data.year.end,
          is_active: true,
        })
        .select('id')
        .single();
      if (error || !year) return failed(error, { action: 'completeSchoolSetup', table: 'academic_sessions' });
      sessionId = year.id;
      await supabase.from('schools').update({ academic_year: data.year.name }).eq('id', session.schoolId);
      created.push(`academic year ${data.year.name}`);
    }

    // 4. Classes and their sections, unless the year already has classes.
    if (status.classCount === 0 && data.classes?.length) {
      const { data: classes, error } = await supabase
        .from('classes')
        .insert(
          data.classes.map((entry, index) => ({
            school_id: session.schoolId,
            academic_session_id: sessionId!,
            name: entry.name,
            sort_order: index + 1,
          })),
        )
        .select('id, name');
      if (error) return failed(error, { action: 'completeSchoolSetup', table: 'classes' });

      const idByName = new Map((classes ?? []).map((entry) => [entry.name, entry.id]));
      const sections = data.classes.flatMap((entry) => {
        const classId = idByName.get(entry.name);
        return classId
          ? entry.sections.map((name, index) => ({
              school_id: session.schoolId,
              class_id: classId,
              name,
              sort_order: index + 1,
            }))
          : [];
      });
      if (sections.length) {
        const { error: sectionError } = await supabase.from('sections').insert(sections);
        if (sectionError) return failed(sectionError, { action: 'completeSchoolSetup', table: 'sections' });
      }
      created.push(`${data.classes.length} classes, ${sections.length} sections`);
    }

    // 5. Terms, unless the year already has them.
    if (status.termCount === 0 && data.terms?.length) {
      const { error } = await supabase.from('terms').insert(
        data.terms.map((term, index) => ({
          school_id: session.schoolId,
          academic_session_id: sessionId!,
          name: term.name,
          start_date: term.start || null,
          end_date: term.end || null,
          sort_order: index + 1,
        })),
      );
      if (error) return failed(error, { action: 'completeSchoolSetup', table: 'terms' });
      created.push(`${data.terms.length} terms`);
    }

    const after = await getSetupStatus();
    const jar = await cookies();
    jar.delete(SETUP_LATER_COOKIE);
    if (after.ready) jar.set(SETUP_DONE_COOKIE, '1', { maxAge: YEAR, path: '/', sameSite: 'lax', httpOnly: true });

    revalidatePath('/', 'layout');
    return ok({ created });
  } catch (error) {
    return failed(error, { action: 'completeSchoolSetup' });
  }
}

/** "Finish later": no wizard on sign-in for a week. */
export async function setupLater(): Promise<ActionResult<null>> {
  const jar = await cookies();
  jar.set(SETUP_LATER_COOKIE, '1', { maxAge: WEEK, path: '/', sameSite: 'lax', httpOnly: true });
  return ok(null);
}
