import 'server-only';

import { cache } from 'react';

import { ADMISSION_ENTRY_WORDS, entryStagesFor } from '@/features/admission/constants';
import { getTenantSettings, isFeatureEnabled } from '@/features/settings/queries';
import { getAcademicYear } from '@/lib/academic-year';
import { canEdit } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * What to say before a child is enrolled straight onto the roll.
 *
 * ── Why this question exists at all ────────────────────────────────────────
 * Two screens create a student: `/students/new`, which writes the row, and the
 * Admission Desk's confirmation, which writes the same row through
 * `confirm_admission` — with the admission number taken off the register, the
 * seat counted against the class, the fee category chosen at evaluation, and
 * the enquiry linked to the child so the trail survives the enrolment.
 *
 * A school that runs admissions and whose clerk uses the student form instead
 * gets a roll that is correct and a pipeline that is a lie: the child is on the
 * roll and in no admission report, counted in no intake, and still sitting in
 * somebody's follow-up list as an enquiry nobody closed. That is not an error
 * the school can find later — the two records never knew about each other.
 *
 * So the direct door is not closed; it is ANNOUNCED. A transfer mid-term, a
 * staff child, a record being re-keyed after an exit — all of them are real,
 * and all of them are the clerk's call, not ours.
 *
 * ── When nothing is asked ──────────────────────────────────────────────────
 * Admissions switched off for the tenant, or a user with no edit grant on it.
 * Both mean the desk is not the route for this school or this person, and a
 * dialog pointing at a module they cannot open — or one the school decided it
 * does not run — is a nag with no answer behind it.
 */
export interface DirectEnrolNotice {
  /** Whether the choice has to be put to the clerk at all. */
  ask: boolean;
  /** The admission door, at the furthest stage this school starts records at. */
  href: string;
  /** What that door is called on the desk itself — "Direct admission". */
  label: string;
  /** Records still open in this year's pipeline: the duplicate the clerk may be about to make. */
  openRecords: number;
}

const NO_ASK: DirectEnrolNotice = {
  ask: false,
  href: '/admission/new',
  label: 'New enquiry',
  openRecords: 0,
};

export const getDirectEnrolNotice = cache(async (): Promise<DirectEnrolNotice> => {
  const session = await getSession();
  if (!session?.schoolId) return NO_ASK;

  const settings = await getTenantSettings();
  if (!isFeatureEnabled(settings?.features, 'admissions')) return NO_ASK;

  if (!canEdit({ role: session.role, permissions: session.permissions }, 'admissions')) {
    return NO_ASK;
  }

  const supabase = await createClient();
  const year = await getAcademicYear();

  /**
   * Open means "could still become this child".
   *
   * Confirmed records already have a student and rejected ones were decided, so
   * neither is the duplicate anybody is about to create. Written as an `or` over
   * the three live outcomes rather than `not.in`, because the column is NULL for
   * every record nobody has decided yet and a `not.in` drops NULLs — which is
   * most of the pipeline.
   */
  let open = supabase
    .from('admission_enquiries')
    .select('id', { count: 'exact', head: true })
    .is('student_id', null)
    .or('outcome.is.null,outcome.eq.shortlist,outcome.eq.waitlist');

  if (year.selected?.id) open = open.eq('academic_session_id', year.selected.id);

  const [{ data: admission }, { count }] = await Promise.all([
    supabase
      .from('admission_settings')
      .select('entry_stages, skipped_stages, direct_entry_enabled')
      .eq('school_id', session.schoolId)
      .maybeSingle(),
    open,
  ]);

  /*
   * The furthest door the school has opened.
   *
   * `confirmation` — the desk's own "Direct admission" — is the exact
   * equivalent of this screen and is what we would like to offer. A school that
   * has not opened it means that: everything is walked forward from wherever it
   * does start, so the deepest allowed stage is the shortest honest route, and
   * `entryStagesFor` already answers in pipeline order.
   */
  const stages = entryStagesFor(admission);
  const stage = stages[stages.length - 1] ?? 'enquiry';

  return {
    ask: true,
    href: stage === 'enquiry' ? '/admission/new' : `/admission/new?stage=${stage}`,
    label: ADMISSION_ENTRY_WORDS[stage].button,
    openRecords: count ?? 0,
  };
});
