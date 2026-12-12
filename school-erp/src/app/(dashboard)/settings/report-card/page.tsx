import type { Metadata } from 'next';

import { loadCardClaims } from '@/features/templates/report-card-claims';
import { ReportCardBuilder } from '@/features/templates/report-card-builder';
import { ReportCardJourney } from '@/features/templates/report-card-journey';
import { getTemplates } from '@/features/templates/queries';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Report card builder' };

/**
 * The report card gallery.
 *
 * One line per subject, repeated by the same `{{line_…}}` engine the fee
 * receipt uses. Class mappings mean a primary card can differ from a senior
 * one, and §5.1's other two axes — the term and the assessment — let a Unit
 * Test slip differ from a Final Term card over the same classes (0108).
 *
 * ── Why this one gallery does not use `TemplatesManager` ───────────────────
 * Because it is the one gallery where the picture is not the fact. Twelve
 * report cards look identical as thumbnails and differ only in what they are
 * mapped to, so the shared thumbnail grid could show everything about them
 * except the thing a school opens the screen for. `ReportCardBuilder` reads the
 * same designs as a table along whichever axis is being asked about, and
 * `TemplatesManager` is left exactly as the other fourteen kinds need it.
 */
export default async function ReportCardTemplatePage() {
  const session = await requirePage('admission_forms');
  const { templates, classes, mappedClasses, library, schoolName } = await getTemplates('report_card');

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
          // `term_id` so the mapping dialog can nest assessments under their
          // terms — its picker asks the level first, then the list (0575).
          .select('id, name, term_id')
          .eq('academic_session_id', year.selected.id)
          .order('sort_order')
          .order('name'),
      ])
    : [{ data: [] }, { data: [] }];

  /*
    Terms with their assessments nested, for the dialog's level-first picker —
    plus each design's current claims so it opens on what is already true.
  */
  const scopeTerms = (terms ?? []).map((term) => ({
    id: term.id,
    name: term.name,
    assessments: (exams ?? [])
      .filter((exam) => exam.term_id === term.id)
      .map((exam) => ({ id: exam.id, name: exam.name })),
  }));

  const claims = await loadCardClaims(supabase, templates.map((row) => row.id));
  const mappedTerms = Object.fromEntries(claims.termsOf);
  const mappedExams = Object.fromEntries(claims.examsOf);

  return (
    <div className="space-y-4">
      {/*
        Where this screen sits in the four steps between a blank page and a
        card in a parent's hand. The journey crosses three modules and four
        URLs, each of which named itself from the inside, so a clerk had no way
        to know what came next — see `report-card-journey.tsx`.
      */}
      <ReportCardJourney current="design" />

      <ReportCardBuilder
      templates={templates}
      classes={classes}
      mappedClasses={mappedClasses}
      terms={(terms ?? []).map((row) => ({ value: row.id, label: row.name }))}
      exams={(exams ?? []).map((row) => ({ value: row.id, label: row.name }))}
      scopeTerms={scopeTerms}
      mappedTerms={mappedTerms}
      mappedExams={mappedExams}
      library={library}
      schoolName={schoolName}
      canEdit={await canEditNow(session, 'admission_forms')}
      />
    </div>
  );
}
