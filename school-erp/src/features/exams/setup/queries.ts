import 'server-only';

import {
  buildExamReadiness,
  type ExamReadinessInput,
  type ExamSetupStep,
} from '@/features/exams/setup/readiness';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

/**
 * What the examination module looks like right now, in one read.
 *
 * ── Why counts and not rows ───────────────────────────────────────────────
 * Every question this guide asks is "is there any, and how many" — nine of
 * them. Fetching the rows to count them would pull a school's whole year
 * through the page to produce nine integers, and the biggest of those tables
 * (`exam_subject_maps`, `exam_activities`) is exactly the one that would make
 * it slow. `head: true` with an exact count asks PostgREST for the number and
 * no body at all.
 *
 * ── Why the year is a filter and not an assumption ────────────────────────
 * A school that has run three years has three years of assessments, and a
 * checklist that counted all of them would report a module fully set up on
 * the strength of work done in 2024. Everything here is the OPEN year, which
 * is the one the school is about to examine in.
 */
export interface ExamSetupData {
  ready: boolean;
  sessionName: string;
  steps: ExamSetupStep[];
}

export async function loadExamSetup(): Promise<ExamSetupData> {
  const year = await getAcademicYear();
  if (!year.selected) {
    return { ready: false, sessionName: '', steps: [] };
  }

  const supabase = await createClient();
  const sessionId = year.selected.id;
  const count = { count: 'exact' as const, head: true };

  /* The assessments of the open year, needed by name so the subject and
     column counts can be narrowed to them rather than to every year. */
  const { data: exams } = await supabase
    .from('exams')
    .select('id, status')
    .eq('academic_session_id', sessionId);

  const examIds = (exams ?? []).map((row) => row.id);

  const [
    scales,
    defaultScale,
    terms,
    maps,
    designs,
    designsWithHtml,
    mappedClasses,
    approval,
  ] = await Promise.all([
    supabase.from('grade_scales').select('id', count).eq('is_active', true),
    supabase
      .from('grade_scales')
      .select('id', count)
      .eq('is_active', true)
      .eq('is_default', true),
    supabase.from('terms').select('id', count).eq('academic_session_id', sessionId),
    examIds.length
      ? supabase.from('exam_subject_maps').select('id').in('exam_id', examIds)
      : Promise.resolve({ data: [] as { id: string }[] }),
    supabase.from('document_templates').select('id', count).eq('kind', 'report_card'),
    supabase
      .from('document_templates')
      .select('id', count)
      .eq('kind', 'report_card')
      .not('html', 'is', null),
    supabase.from('document_template_classes').select('class_id', count),
    supabase.from('exam_approval_settings').select('mode', count),
  ]);

  const mapIds = (maps.data ?? []).map((row) => row.id);

  /* Which of those subjects actually has a column, and which has a mark. Both
     are "distinct parents in a child table", which PostgREST cannot ask for —
     so the ids come back and are counted here. They are bounded by the year's
     own subject maps, not by the table. */
  const [{ data: activities }, { data: marks }] = await Promise.all([
    mapIds.length
      ? supabase
          .from('exam_activities')
          .select('subject_map_id')
          .in('subject_map_id', mapIds)
          .is('parent_id', null)
      : Promise.resolve({ data: [] as { subject_map_id: string }[] }),
    mapIds.length
      ? supabase
          .from('exam_mark_batches')
          .select('subject_map_id')
          .in('subject_map_id', mapIds)
      : Promise.resolve({ data: [] as { subject_map_id: string }[] }),
  ]);

  const input: ExamReadinessInput = {
    scales: scales.count ?? 0,
    hasDefaultScale: (defaultScale.count ?? 0) > 0,
    terms: terms.count ?? 0,
    assessments: exams?.length ?? 0,
    openAssessments: (exams ?? []).filter((row) => row.status !== 'draft').length,
    subjectMaps: mapIds.length,
    mapsWithColumns: new Set((activities ?? []).map((row) => row.subject_map_id)).size,
    approvalConfigured: (approval.count ?? 0) > 0,
    designs: designs.count ?? 0,
    designsWithHtml: designsWithHtml.count ?? 0,
    mappedClasses: mappedClasses.count ?? 0,
    markedSubjects: new Set((marks ?? []).map((row) => row.subject_map_id)).size,
  };

  return {
    ready: true,
    sessionName: year.selected.name,
    steps: buildExamReadiness(input),
  };
}
