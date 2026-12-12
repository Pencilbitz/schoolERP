import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { RubricsWorkspace } from '@/features/exams/rubrics-workspace';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { applyStudentOrder } from '@/lib/students/order';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Rubrics' };

/**
 * Judging a class against the statements under one activity (0368).
 *
 * ── Why this is its own screen and not part of mark entry ───────────────────
 * Mark entry is a grid: one number per child per column, keyed from a sheet in
 * one sitting. This is the opposite shape — one ACTIVITY at a time, its
 * statements down the page, and a judgement against each child. A holistic
 * subject carries ten statements under ten activities, and putting a hundred
 * columns on the marks grid would make the marks unusable to serve a card most
 * schools do not print.
 */
export default async function ExamRubricsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ subject?: string; activity?: string; class?: string; section?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const session = await requirePage('exams');
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from('exams')
    .select('id, name')
    .eq('id', id)
    .maybeSingle();

  if (!exam) notFound();

  /* The subjects examined here, and the activities under each. One read: a
     picker that fetched its options per selection would make choosing an
     activity a round trip. */
  const { data: maps } = await supabase
    .from('exam_subject_maps')
    .select('id, class_id, class_subject_id')
    .eq('exam_id', id);

  const mapIds = (maps ?? []).map((row) => row.id);

  const [{ data: activities }, { data: allocations }] = await Promise.all([
    mapIds.length
      ? supabase
          .from('exam_activities')
          .select('id, subject_map_id, name, serial_no')
          .in('subject_map_id', mapIds)
          .is('parent_id', null)
          .order('serial_no')
      : Promise.resolve({ data: [] }),
    mapIds.length
      ? supabase
          .from('class_subjects')
          .select('id, subject_id')
          .in(
            'id',
            (maps ?? []).map((row) => row.class_subject_id),
          )
      : Promise.resolve({ data: [] }),
  ]);

  const subjectIds = (allocations ?? []).map((row) => row.subject_id);
  const classIds = [...new Set((maps ?? []).map((row) => row.class_id).filter(Boolean))];

  /*
    The CLASS, which the chip cannot do without.
    
    An exam spans every class it is sat in, and each carries its own subject map
    — so "English · Written" appeared seven times over, once per class, with
    nothing to tell them apart. A teacher could not pick the right one except by
    trying them, and each try is a page load.
  */
  const [{ data: subjects }, { data: classes }] = await Promise.all([
    subjectIds.length
      ? supabase.from('subjects').select('id, name').in('id', subjectIds)
      : Promise.resolve({ data: [] }),
    classIds.length
      ? supabase.from('classes').select('id, name, sort_order').in('id', classIds as string[])
      : Promise.resolve({ data: [] }),
  ]);

  const className = new Map((classes ?? []).map((row) => [row.id, row.name]));
  const classOrder = new Map((classes ?? []).map((row) => [row.id, row.sort_order]));

  const subjectName = new Map((subjects ?? []).map((row) => [row.id, row.name]));
  const subjectOfAllocation = new Map(
    (allocations ?? []).map((row) => [row.id, subjectName.get(row.subject_id) ?? '—']),
  );

  const columns = (activities ?? [])
    .map((activity) => {
      const map = (maps ?? []).find((row) => row.id === activity.subject_map_id);
      return {
        id: activity.id,
        name: activity.name,
        serialNo: activity.serial_no,
        subjectMapId: activity.subject_map_id,
        classId: map?.class_id ?? null,
        className: map?.class_id ? (className.get(map.class_id) ?? '—') : '—',
        subject: map ? (subjectOfAllocation.get(map.class_subject_id) ?? '—') : '—',
      };
    })
    /* Class first, then subject, then the activity's own place — the order a
       teacher reads the list in, and the only one in which two chips reading
       the same thing sit next to each other rather than pages apart. */
    .sort(
      (a, b) =>
        (classOrder.get(a.classId ?? '') ?? 0) - (classOrder.get(b.classId ?? '') ?? 0) ||
        a.className.localeCompare(b.className) ||
        a.subject.localeCompare(b.subject) ||
        a.serialNo - b.serialNo,
    );

  const chosen = columns.find((column) => column.id === query.activity) ?? columns[0] ?? null;

  if (!chosen) {
    return (
      <>
        <PageHeader
          title="Rubrics"
          description={`${exam.name} — the statements judged under each activity.`}
          breadcrumbs={[{ label: 'Exams', href: '/exams' }, { label: 'Rubrics' }]}
        />
        <EmptyState
          title="No activity to judge against"
          description="Add at least one activity for this subject in the exam setup. Then add the rules for marking that activity."
        />
      </>
    );
  }

  const [{ data: rubrics }, { data: roll }] = await Promise.all([
    supabase
      .from('exam_rubrics')
      .select('id, name, serial_no')
      .eq('activity_id', chosen.id)
      .order('serial_no'),
    chosen.classId
      ? /* Ordered by the one helper every roll in this product uses, so a class
           reads the same here as it does on the marks grid and the register. */
        applyStudentOrder(
          supabase
            .from('students')
            .select('id, first_name, last_name, roll_no, section, class_name')
            .eq('class_id', chosen.classId)
            .eq('status', 'active'),
        )
      : Promise.resolve({ data: [] }),
  ]);

  const rubricIds = (rubrics ?? []).map((row) => row.id);
  const { data: grades } = rubricIds.length
    ? await supabase
        .from('exam_rubric_grades')
        .select('rubric_id, student_id, grade')
        .in('rubric_id', rubricIds)
    : { data: [] };

  const students = (roll ?? []).map((student) => ({
    id: student.id,
    name: fullName(student.first_name, student.last_name),
    rollNo: student.roll_no,
  }));

  const keyed: Record<string, string> = {};
  for (const row of grades ?? []) {
    if (row.grade) keyed[`${row.rubric_id}:${row.student_id}`] = row.grade;
  }

  return (
    <>
      <PageHeader
        title="Rubrics"
        description={`${exam.name} — ${chosen.className}, ${chosen.subject}, ${chosen.name}. Each statement is judged on its own; the card prints them as $!s<n>_a${chosen.serialNo}_b<n>.`}
        breadcrumbs={[{ label: 'Exams', href: '/exams' }, { label: 'Rubrics' }]}
      />

      <RubricsWorkspace
        examId={exam.id}
        activities={columns}
        activityId={chosen.id}
        rubrics={(rubrics ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          serialNo: row.serial_no,
        }))}
        students={students}
        grades={keyed}
        canEdit={await canEditNow(session, 'exams')}
      />
    </>
  );
}
