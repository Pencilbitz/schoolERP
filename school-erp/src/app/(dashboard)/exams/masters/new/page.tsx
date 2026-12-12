import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { GradeScaleWizard } from '@/features/exams/grade-scale-wizard';
import { systemsForSchool } from '@/features/exams/scale-presets';
import { requirePage } from '@/lib/auth/session';
import { schoolBoards } from '@/features/school/boards';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'New grading scale' };

/**
 * Drawing a school's grading scale, start to finish.
 *
 * `requirePage(..., 'edit')` rather than a `canEdit` prop: there is nothing to
 * read on this page, so somebody without the grant should be turned away at the
 * door rather than shown a wizard that refuses to save at the end of it.
 *
 * ── Why the school's boards are loaded here ───────────────────────────────
 * The first question the wizard asks is which exam system the scale is for, and
 * the school answered that on its profile (`schools.boards`, 0226). A CBSE
 * school should not have to tell us it is a CBSE school to be shown the CBSE
 * scale — so the boards it recorded come first, and the rest of the catalogue
 * after them, because a school running two wings genuinely needs both.
 */
export default async function NewGradingScalePage() {
  await requirePage('exams', 'edit');
  const supabase = await createClient();

  const [{ data: school }, { count: defaults }] = await Promise.all([
    supabase.from('schools').select('board, boards').limit(1).maybeSingle(),
    // Only the count: whether ANY scale already holds the default decides
    // whether the last step offers it switched on or switched off.
    supabase
      .from('grade_scales')
      .select('id', { count: 'exact', head: true })
      .eq('is_default', true),
  ]);

  const boards = school ? schoolBoards(school) : [];

  return (
    <>
      <PageHeader
        title="New grading scale"
        description="Four steps: where it is used, which template it starts from, the bands themselves, and what to call it. Nothing is saved until the last step."
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Grading scales', href: '/exams/masters' },
          { label: 'New' },
        ]}
      />

      <GradeScaleWizard
        schoolSystems={systemsForSchool(boards)}
        schoolBoardNames={boards}
        hasDefault={(defaults ?? 0) > 0}
      />
    </>
  );
}
