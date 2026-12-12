import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';
import type { SubjectType } from '@/types/database';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import {
  AssessmentSetup,
  type PickableSubject,
  type SetupSubject,
  type SubjectGroup,
} from '@/features/exams/assessment-setup';
import { AssessmentPlacement } from '@/features/exams/assessment-placement';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Assessment setup' };

/**
 * Which subjects one assessment examines, for one class, and what each subject
 * is made of.
 *
 * §2.3 and §2.4. The class comes from the query string like the marks screen's
 * subject picker does, so the page is linkable and a refresh keeps its place.
 */
export default async function AssessmentSetupPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ class?: string }>;
}) {
  const { id } = await params;
  const { class: classParam } = await searchParams;
  const session = await requirePage('exams');
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from('exams')
    .select('id, name, status, term_id, assessment_type, sort_order, academic_session_id')
    .eq('id', id)
    .maybeSingle();

  if (!exam) notFound();

  const [{ data: classes }, { data: terms }, { data: subjects }, { data: scales }] =
    await Promise.all([
      supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', exam.academic_session_id)
        .order('sort_order'),
      supabase
        .from('terms')
        .select('id, name, is_active')
        .eq('academic_session_id', exam.academic_session_id)
        .order('sort_order')
        .order('name'),
      // The ONE subject list, through the classes it is mapped to (0126).
      supabase
        .from('class_subjects')
        .select('id, class_id, section_id, subject_id, sort_order, is_elective')
        .eq('academic_session_id', exam.academic_session_id)
        .order('sort_order'),
      supabase.from('grade_scales').select('id, name').eq('is_active', true).order('name'),
    ]);

  const classList = classes ?? [];
  const chosenClass = classList.find((row) => row.id === classParam) ?? classList[0] ?? null;

  // Everything this class is timetabled to take, which is exactly what an
  // assessment may examine. No second list to keep in step (0126).
  const classAllocations = (subjects ?? []).filter(
    (row) => row.class_id === chosenClass?.id,
  );

  const { data: subjectRows } = classAllocations.length
    ? await supabase
        .from('subjects')
        .select('id, name, code, subject_type, is_graded')
        .in('id', classAllocations.map((row) => row.subject_id))
    : { data: [] };

  const subjectById = new Map((subjectRows ?? []).map((row) => [row.id, row]));

  /**
   * §9's three headings, from the ONE subject list. `non_scholastic` arrived in
   * 0195; everything that is neither it nor co-scholastic is academic.
   */
  const groupOf = (type: SubjectType | undefined): SubjectGroup =>
    type === 'co_scholastic' || type === 'non_scholastic' ? type : 'scholastic';

  const pickable: PickableSubject[] = classAllocations.map((allocation) => {
    const subject = subjectById.get(allocation.subject_id);
    return {
      id: allocation.id,
      name: subject?.name ?? 'Subject',
      code: subject?.code ?? null,
      group: groupOf(subject?.subject_type),
      isElective: allocation.is_elective,
    };
  });

  let mapped: SetupSubject[] = [];
  if (chosenClass) {
    const { data: maps } = await supabase
      .from('exam_subject_maps')
      .select(
        'id, class_subject_id, calc_method, best_of_n, custom_formula, custom_out_of, grade_scale_id, pass_marks, counts_to_total, entry_mode, sort_order',
      )
      .eq('exam_id', exam.id)
      .eq('class_id', chosenClass.id)
      .order('sort_order');

    const mapIds = (maps ?? []).map((row) => row.id);
    const { data: activities } = mapIds.length
      ? await supabase
          .from('exam_activities')
          .select(
            'id, subject_map_id, name, serial_no, max_marks, min_pass_marks, converts_to, grade_scale_id, entry_mode, calc_included, parent_id',
          )
          .in('subject_map_id', mapIds)
          .order('serial_no')
      : { data: [] };

    mapped = (maps ?? []).map((row) => {
      const allocation = (subjects ?? []).find((a) => a.id === row.class_subject_id);
      const subject = allocation ? subjectById.get(allocation.subject_id) : undefined;
      return {
        mapId: row.id,
        subjectId: row.class_subject_id,
        name: subject?.name ?? 'Subject',
        code: subject?.code ?? null,
        group: groupOf(subject?.subject_type),
        calcMethod: row.calc_method,
        bestOfN: row.best_of_n,
        customFormula: row.custom_formula,
        customOutOf: row.custom_out_of === null ? null : Number(row.custom_out_of),
        gradeScaleId: row.grade_scale_id,
        passMarks: row.pass_marks === null ? null : Number(row.pass_marks),
        countsToTotal: row.counts_to_total,
        entryMode: row.entry_mode,
        sortOrder: row.sort_order,
        activities: (activities ?? [])
          .filter((activity) => activity.subject_map_id === row.id)
          .map((activity) => ({
            id: activity.id,
            parentId: activity.parent_id,
            name: activity.name,
            serialNo: activity.serial_no,
            maxMarks: Number(activity.max_marks),
            minPassMarks: activity.min_pass_marks === null ? null : Number(activity.min_pass_marks),
            convertsTo: activity.converts_to === null ? null : Number(activity.converts_to),
            gradeScaleId: activity.grade_scale_id,
            entryMode: activity.entry_mode,
            calcIncluded: activity.calc_included,
          })),
      };
    });
  }

  const editable = await canEditNow(session, 'exams');
  const locked = exam.status === 'locked' || exam.status === 'published';

  return (
    <>
      <PageHeader
        title={`${exam.name} — setup`}
        description={
          locked
            ? 'This assessment is closed. Its subjects and activities can be read but not changed.'
            : 'Which subjects this assessment examines, and what each subject is made of.'
        }
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: exam.name, href: `/exams/${exam.id}` },
          { label: 'Setup' },
        ]}
      />

      <AssessmentPlacement
        examId={exam.id}
        termId={exam.term_id}
        assessmentType={exam.assessment_type}
        sortOrder={exam.sort_order}
        /* Only the terms the school still runs — a closed term (0126) is kept
           for history and takes no part in this year's result, so moving an
           assessment INTO one files it where nothing will count it. The one
           exception is the term this assessment is already in: dropping that
           from the list would leave the picker showing a blank selection and
           no way to read where the assessment currently sits. */
        terms={(terms ?? [])
          .filter((row) => row.is_active || row.id === exam.term_id)
          .map((row) => ({
            value: row.id,
            label: row.is_active ? row.name : `${row.name} — closed`,
          }))}
        canEdit={editable && !locked}
      />

      {classList.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No classes in this academic year"
          description="A subject is mapped to an assessment for one class at a time."
          action={
            <Link href="/settings/classes" className="text-sm underline">
              Set up classes
            </Link>
          }
        />
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface/60 p-3">
            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted-foreground">Class</span>
              <select
                name="class"
                defaultValue={chosenClass?.id ?? ''}
                className="h-9 min-w-56 rounded-md border border-input bg-background px-3 text-sm"
              >
                {classList.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Show subjects
            </button>
          </form>

          {chosenClass && (
            <AssessmentSetup
              examId={exam.id}
              classId={chosenClass.id}
              mapped={mapped}
              pickable={pickable}
              scaleOptions={(scales ?? []).map((row) => ({ value: row.id, label: row.name }))}
              canEdit={editable}
              locked={locked}
            />
          )}
        </>
      )}
    </>
  );
}
