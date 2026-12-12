import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { getSession } from '@/lib/auth/session';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { loadExamEntryScope } from '@/features/exams/entry-scope';
import type { ExamApprovalMode, ExamBatchStatus } from '@/types/database';

/**
 * The mark-approval queue — the screen §4.3 described and the product never
 * had.
 *
 * ── What was wrong ─────────────────────────────────────────────────────────
 * "Submit for approval" wrote `exam_mark_batches.status = 'submitted'` and
 * stopped. `exam_mark_batches` was read in exactly ONE place in the whole
 * codebase — the entry grid's own loader — so the only way an approver could
 * discover that a subject was waiting was to open `/exams/marks`, pick the same
 * class, the same section, the same assessment and the same subject the teacher
 * had been on, and notice the badge above the grid. There was no list, no
 * count, no bell and no nav row. A teacher who pressed the button reasonably
 * concluded nothing had happened.
 *
 * This is the list. One row per batch, across every assessment in the session,
 * with what is waiting, who sent it, how much of the roll is keyed, and the
 * three acts a reviewer can perform on it.
 *
 * ── Why draft batches are listed too ───────────────────────────────────────
 * "Nothing is waiting" and "nobody has submitted anything yet" are different
 * facts, and an exam cell chasing a deadline needs the second one. A batch that
 * exists in `draft` is a subject somebody started; the Draft tab is what turns
 * this from an inbox into a worklist.
 */

export interface ApprovalRow {
  batchId: string | null;
  subjectMapId: string;
  sectionId: string | null;
  examId: string;
  examName: string;
  examStatus: string;
  classLabel: string;
  subjectName: string;
  status: ExamBatchStatus;
  reviewNote: string | null;
  submittedBy: string | null;
  submittedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  unlockReason: string | null;
  /** Children on this roll, and how many have at least one component keyed. */
  roll: number;
  keyed: number;
  /** Where the grid for this exact batch lives. */
  marksHref: string;
  /** 0563 — may the person reading this page sign THIS batch off? */
  mine: boolean;
  /** Who it is waiting on, in words, when it is not them. */
  waitingOn: string | null;
}

export interface ApprovalsBoard {
  rows: ApprovalRow[];
  counts: Record<ExamBatchStatus, number>;
  /** The school's policy, so the page can say when there is no workflow. */
  mode: ExamApprovalMode;
}

const EMPTY_COUNTS: Record<ExamBatchStatus, number> = {
  draft: 0,
  submitted: 0,
  sent_back: 0,
  approved: 0,
  locked: 0,
};

export async function loadApprovalsBoard(filter?: {
  examId?: string | null;
}): Promise<ApprovalsBoard> {
  const year = await getAcademicYear();
  const scope = await loadExamEntryScope();
  const session = await getSession();
  const mode = scope.approval.mode;
  if (!year.selected) return { rows: [], counts: { ...EMPTY_COUNTS }, mode };

  const supabase = await createClient();

  const { data: exams } = await supabase
    .from('exams')
    .select('id, name, status')
    .eq('academic_session_id', year.selected.id)
    .order('sort_order')
    .order('name');

  const examRows = (exams ?? []).filter(
    (row) => !filter?.examId || row.id === filter.examId,
  );
  if (examRows.length === 0) return { rows: [], counts: { ...EMPTY_COUNTS }, mode };

  const examIds = examRows.map((row) => row.id);

  const { data: batches } = await supabase
    .from('exam_mark_batches')
    // One string literal, not a concatenation: PostgREST's generated types
    // parse the select list at compile time, and `'a, b' + 'c'` is opaque to
    // them — every column on the row then types as `GenericStringError`.
    .select(
      'id, exam_id, subject_map_id, class_id, section_id, status, review_note, submitted_by, submitted_at, reviewed_by, reviewed_at, unlock_reason',
    )
    .in('exam_id', examIds)
    .order('submitted_at', { ascending: false, nullsFirst: false });

  const batchRows = batches ?? [];
  if (batchRows.length === 0) return { rows: [], counts: { ...EMPTY_COUNTS }, mode };

  const mapIds = [...new Set(batchRows.map((row) => row.subject_map_id))];

  /*
   * Labels. Four small reads rather than an embedded join chain: PostgREST
   * cannot follow `exam_subject_maps → class_subjects → subjects` and filter on
   * the far end in one request, and the sets here are one row per batch.
   */
  const { data: maps } = await supabase
    .from('exam_subject_maps')
    .select('id, class_id, class_subject_id')
    .in('id', mapIds);

  const allocationIds = [
    ...new Set((maps ?? []).map((row) => row.class_subject_id).filter(Boolean)),
  ] as string[];

  const { data: allocations } = allocationIds.length
    ? await supabase.from('class_subjects').select('id, subject_id').in('id', allocationIds)
    : { data: [] as { id: string; subject_id: string }[] };

  const subjectIds = [...new Set((allocations ?? []).map((row) => row.subject_id))];

  const [{ data: subjects }, { data: classes }, { data: sections }] = await Promise.all([
    subjectIds.length
      ? supabase.from('subjects').select('id, name').in('id', subjectIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    supabase.from('classes').select('id, name').eq('academic_session_id', year.selected.id),
    supabase.from('sections').select('id, class_id, name'),
  ]);

  const actorIds = [
    ...new Set(
      batchRows
        .flatMap((row) => [row.submitted_by, row.reviewed_by])
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const { data: people } = actorIds.length
    ? await supabase.from('profiles').select('id, full_name, email').in('id', actorIds)
    : { data: [] as { id: string; full_name: string | null; email: string | null }[] };

  /*
   * How much of each roll is keyed.
   *
   * Counted from `exam_activity_marks`, not `exam_marks`: a graded subject never
   * reaches the roll-up table at all (0192 — `exam_recalc_subject` has no number
   * to total), so counting the roll-up here would tell a reviewer that a fully
   * keyed co-scholastic subject was empty. Same blind spot 0352 fixed in the
   * portal and this module carried in three other places.
   */
  const keyedRows = await selectAll<{
    student_id: string;
    subject_map_id: string;
    section_id: string | null;
  }>(
    () =>
      supabase
        .from('exam_activity_marks')
        .select('student_id, subject_map_id, section_id')
        .in('subject_map_id', mapIds),
    { label: 'exam_activity_marks/approvals' },
  );

  const classIds = [...new Set((maps ?? []).map((row) => row.class_id))];
  const { data: students } = classIds.length
    ? await supabase
        .from('students')
        .select('id, class_id, section_id')
        .in('class_id', classIds)
        .eq('status', 'active')
    : { data: [] as { id: string; class_id: string; section_id: string | null }[] };

  const examById = new Map(examRows.map((row) => [row.id, row]));
  const mapById = new Map((maps ?? []).map((row) => [row.id, row]));
  const allocationById = new Map((allocations ?? []).map((row) => [row.id, row]));
  const subjectById = new Map((subjects ?? []).map((row) => [row.id, row.name]));
  const className = new Map((classes ?? []).map((row) => [row.id, row.name]));
  const sectionName = new Map((sections ?? []).map((row) => [row.id, row.name]));
  const personName = new Map(
    (people ?? []).map((row) => [row.id, row.full_name ?? row.email ?? 'Somebody']),
  );

  /**
   * Who signs each batch, resolved once for the whole page — 0563.
   *
   * ── Why the reader's own verdict is computed here ─────────────────────────
   * Under `class_teacher` the Approve button belongs on ELEVEN different
   * people's rows, one each. A board that offered it to everybody holding the
   * grant would put a button on every row and let the server refuse most of
   * them, which is a screen that teaches people to stop trusting its buttons.
   *
   * ── Why the section's teacher is named even when it is not you ────────────
   * "Awaiting approval" with no name is the state the module was in before this
   * screen existed: true, and no use to anybody chasing it.
   */
  const sectionTeacher = new Map<string, string[]>();
  const classTeachers = new Map<string, string[]>();
  const teacherName = new Map<string, string>();

  if (mode === 'class_teacher') {
    /*
      Names through 0565's function, not off `staff`.

      `staff` answers to the `staff` page key, so reading it here returned
      nothing for exactly the people this column is for — a teacher chasing
      their own batch — and the queue then said "no class teacher set" about a
      section that has one. The function returns a name and nothing else, for a
      caller who may already open Examinations.
    */
    const { data: signerRows } = (sections ?? []).length
      ? await supabase.rpc('exam_section_signers', {
          p_section_ids: (sections ?? []).map((row) => row.id),
        })
      : { data: [] as { section_id: string; staff_id: string; full_name: string }[] };

    const heldBySection = new Map<string, string[]>();
    for (const row of signerRows ?? []) {
      teacherName.set(row.staff_id, row.full_name);
      heldBySection.set(row.section_id, [
        ...(heldBySection.get(row.section_id) ?? []),
        row.staff_id,
      ]);
    }

    for (const row of sections ?? []) {
      const held = heldBySection.get(row.id) ?? [];
      sectionTeacher.set(row.id, held);
      classTeachers.set(row.class_id, [...(classTeachers.get(row.class_id) ?? []), ...held]);
    }
  }

  const namedApprovers =
    mode === 'named_staff'
      ? (people ?? [])
          .filter((row) => scope.approval.approver_ids.includes(row.id))
          .map((row) => row.full_name ?? row.email ?? 'Somebody')
      : [];

  const signers = {
    mine(classId: string | null, sectionId: string | null): boolean {
      if (mode === 'none') return false;
      // An administrator signs anything — somebody has to be able to clear a
      // batch whose class teacher has left. Holding the grant alone does not:
      // see `ExamEntryScope.isAdmin`.
      if (scope.isAdmin) return true;
      if (mode === 'named_staff') {
        return session ? scope.approval.approver_ids.includes(session.userId) : false;
      }
      if (!scope.staffId) return false;
      const held = sectionId
        ? (sectionTeacher.get(sectionId) ?? [])
        : (classTeachers.get(classId ?? '') ?? []);
      return held.includes(scope.staffId);
    },
    label(classId: string | null, sectionId: string | null): string | null {
      if (mode === 'none') return null;
      if (mode === 'named_staff') {
        return namedApprovers.length ? namedApprovers.join(', ') : 'nobody named yet';
      }
      const held = sectionId
        ? (sectionTeacher.get(sectionId) ?? [])
        : (classTeachers.get(classId ?? '') ?? []);
      const names = held.map((id) => teacherName.get(id)).filter(Boolean) as string[];
      return names.length ? names.join(', ') : 'no class teacher set';
    },
  };

  const counts = { ...EMPTY_COUNTS };
  const rows: ApprovalRow[] = [];

  for (const batch of batchRows) {
    const exam = examById.get(batch.exam_id);
    if (!exam) continue;
    const map = mapById.get(batch.subject_map_id);
    const allocation = map?.class_subject_id
      ? allocationById.get(map.class_subject_id)
      : undefined;

    const status = batch.status as ExamBatchStatus;
    counts[status] = (counts[status] ?? 0) + 1;

    const classId = batch.class_id ?? map?.class_id ?? null;

    /*
     * A batch with no section covers the WHOLE class, so its roll is the whole
     * class — narrowing it to one section would report a third of the children
     * as missing on a subject that is not split by section at all.
     */
    const roll = (students ?? []).filter(
      (row) =>
        row.class_id === classId &&
        (batch.section_id === null || row.section_id === batch.section_id),
    );
    const rollIds = new Set(roll.map((row) => row.id));

    const keyed = new Set(
      keyedRows
        .filter(
          (row) =>
            row.subject_map_id === batch.subject_map_id &&
            (batch.section_id === null || row.section_id === batch.section_id) &&
            rollIds.has(row.student_id),
        )
        .map((row) => row.student_id),
    ).size;

    const params = new URLSearchParams({
      class: classId ?? '',
      exam: batch.exam_id,
      subjects: `map:${batch.subject_map_id}`,
    });
    if (batch.section_id) params.set('section', batch.section_id);

    rows.push({
      batchId: batch.id,
      subjectMapId: batch.subject_map_id,
      sectionId: batch.section_id,
      examId: batch.exam_id,
      examName: exam.name,
      examStatus: exam.status,
      classLabel:
        [
          classId ? className.get(classId) : null,
          batch.section_id ? sectionName.get(batch.section_id) : null,
        ]
          .filter(Boolean)
          .join(' ') || 'Class',
      subjectName: allocation ? (subjectById.get(allocation.subject_id) ?? 'Subject') : 'Subject',
      status,
      reviewNote: batch.review_note,
      submittedBy: batch.submitted_by ? (personName.get(batch.submitted_by) ?? null) : null,
      submittedAt: batch.submitted_at,
      reviewedBy: batch.reviewed_by ? (personName.get(batch.reviewed_by) ?? null) : null,
      reviewedAt: batch.reviewed_at,
      unlockReason: batch.unlock_reason,
      roll: roll.length,
      keyed,
      marksHref: `/exams/marks?${params.toString()}`,
      mine: signers.mine(classId, batch.section_id),
      waitingOn: signers.label(classId, batch.section_id),
    });
  }

  return { rows, counts, mode };
}
