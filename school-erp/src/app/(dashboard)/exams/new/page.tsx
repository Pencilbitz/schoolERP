import { CalendarClock } from '@/components/icons';
import { loadRemarkVoices } from '@/features/exams/remarks-entry';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { AssessmentCreateForm } from '@/features/exams/assessment-create-form';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'New assessment' };

/**
 * Naming an assessment. Just that.
 *
 * ── Why this page got much smaller ────────────────────────────────────────
 * It used to load everything four wizard steps could possibly need — every
 * class, every section, every subject allocation in the school, every grading
 * scale with its bands, and every report card design — because the wizard held
 * all of it in one client component and wrote at the end. That is a large query
 * set to answer the question "what shall we call it?".
 *
 * Now the assessment is created here and described inside itself, so this page
 * needs the two lists the naming actually refers to: the terms it can sit under
 * and the scales its letters can come from. Everything else is fetched by
 * `/exams/[id]/build`, against an assessment that exists.
 *
 * ── Why the terms are filtered and the exams are loaded ───────────────────
 * A term carries `is_active` (0126): off keeps it for history and takes it out
 * of this year's result. The picker offered them all, so an assessment could be
 * filed under a term the school had closed — and nothing downstream would ever
 * count it. Only the live ones are offered now, and they come down with their
 * dates so the form can say the exam week falls outside the term it was filed
 * under BEFORE it is written.
 *
 * The session's existing assessments come down for the same reason: the unique
 * index on (session, name) is the only thing that catches a duplicate today,
 * and it catches it after the write, as a constraint error on a screen that has
 * already navigated away. Names and numbers-within-a-term are cheap to hold and
 * turn that into a sentence under the box.
 */
export default async function NewExamPage() {
  const session = await requirePage('exams', 'edit');
  const year = await getAcademicYear();
  const supabase = await createClient();

  if (!year.selected) {
    return (
      <>
        <PageHeader title="New assessment" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="An assessment belongs to an academic year, so there is nowhere to create one yet."
          action={
            <Link href="/settings/academic-sessions" className="text-sm underline">
              Set up the academic year
            </Link>
          }
        />
      </>
    );
  }

  const [{ data: terms }, { data: scales }, { data: existing }] = await Promise.all([
    supabase
      .from('terms')
      .select('id, name, code, start_date, end_date, weightage, sort_order')
      .eq('academic_session_id', year.selected.id)
      .eq('is_active', true)
      .order('sort_order')
      .order('start_date', { nullsFirst: false })
      .order('name'),
    supabase
      .from('grade_scales')
      .select('id, name, is_default')
      .eq('is_active', true)
      .order('name'),
    supabase
      .from('exams')
      .select('name, code, term_id, sort_order')
      .eq('academic_session_id', year.selected.id),
  ]);

  /*
    The school's OWN remark kinds — 0367's commentary fields, school-wide
    since 0370. Listed on the form beside the three chips it does choose, so a
    row of three does not read as the whole list.
  */
  const customKinds = (await loadRemarkVoices([]))
    .filter((voice) => !voice.builtIn)
    .map((voice) => ({ key: voice.key, label: voice.label }));

  /*
    No `PageHeader` here on purpose. The form is one centred column, and a
    left-aligned page title beside it reads as two things that failed to line
    up — so the title, its sentence and the way back live in the column's own
    first card, exactly as `report-card-create` does it. The shell's back arrow
    is unaffected; it is rendered above every route either way.
  */
  return (
    <>
      <AssessmentCreateForm
        sessionName={year.selected.name}
        sessionStart={year.selected.start_date}
        sessionEnd={year.selected.end_date}
        terms={(terms ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          code: row.code,
          startDate: row.start_date,
          endDate: row.end_date,
          weightage: Number(row.weightage),
          sortOrder: row.sort_order ?? 0,
        }))}
        scales={(scales ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          isDefault: Boolean(row.is_default),
        }))}
        existing={(existing ?? []).map((row) => ({
          name: row.name,
          code: row.code,
          termId: row.term_id,
          sortOrder: row.sort_order ?? 0,
        }))}
        customKinds={customKinds}
      canCreateScales={canEdit(
          { role: session.role, permissions: session.permissions },
          'settings',
        )}
      />
    </>
  );
}
