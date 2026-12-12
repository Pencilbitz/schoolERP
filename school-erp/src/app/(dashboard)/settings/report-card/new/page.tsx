import type { Metadata } from 'next';

import { getTemplates } from '@/features/templates/queries';
import { ReportCardCreate } from '@/features/templates/report-card-create';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'New report card' };

/**
 * Creating a report card, scope and all.
 *
 * ── Why the classes, term and assessment are read here ────────────────────
 * Because the card is created WITH them. A report card that exists but claims
 * nothing is the failure mode this route was added to end (§5.1): it either
 * beats every properly-mapped card by covering everything, or covers nothing
 * once something narrower is mapped — and either way the school finds out on
 * results day. `getTemplates` already returns the classes and the library, so
 * only the year's terms and assessments are a query of their own.
 */
export default async function NewReportCardPage() {
  const session = await requirePage('admission_forms');
  const { templates, classes, library } = await getTemplates('report_card');

  const year = await getAcademicYear();
  const supabase = await createClient();

  const [{ data: terms }, { data: exams }] = year.selected
    ? await Promise.all([
        supabase
          .from('terms')
          .select('id, name')
          .eq('academic_session_id', year.selected.id)
          .order('sort_order')
          .order('name'),
        supabase
          .from('exams')
          // `term_id` so the picker can nest assessments under their terms.
          .select('id, name, term_id')
          .eq('academic_session_id', year.selected.id)
          .order('sort_order')
          .order('name'),
      ])
    : [{ data: [] }, { data: [] }];

  /* The same level-first shape the mapping and copy dialogs ask with (0575). */
  const scopeTerms = (terms ?? []).map((term) => ({
    id: term.id,
    name: term.name,
    assessments: (exams ?? [])
      .filter((exam) => exam.term_id === term.id)
      .map((exam) => ({ id: exam.id, name: exam.name })),
  }));

  return (
    <ReportCardCreate
      classes={classes}
      scopeTerms={scopeTerms}
      takenNames={templates.map((row) => row.name)}
      library={library}
      canEdit={await canEditNow(session, 'admission_forms')}
    />
  );
}
