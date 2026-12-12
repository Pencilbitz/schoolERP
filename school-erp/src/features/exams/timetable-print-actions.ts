'use server';

import { loadPrintableSheets } from '@/features/exams/timetable-data';
import {
  examTimetableHtml,
  type TimetableLetterhead,
  type TimetablePrintClass,
  type TimetablePrintStudent,
} from '@/features/exams/timetable-print';
import { examTimetablePrintSchema } from '@/features/exams/timetable-schema';
import { describeError, fail, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requireParentPage } from '@/lib/auth/parent-session';
import { requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { applyStudentOrder } from '@/lib/students/order';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';

/**
 * The exam timetable as a document — 0628.
 *
 * Two doors, one builder (`timetable-print.ts`):
 *
 *   printExamTimetable — the office. Class-wise or student-wise, for one class
 *                        or the whole assessment, whether or not the sheet has
 *                        been shown to families yet: printing the notice-board
 *                        copy is not announcing it online.
 *   myExamTimetable    — a family. Their one child, student-wise, read through
 *                        `my_exam_timetable()` — so only a sheet the school has
 *                        RELEASED, for a child that is theirs.
 *
 * Both return `{ html, title }` and never render the PDF themselves: Print and
 * Download start from this one string (see `DocumentRowActions`).
 */

type Printable = { html: string; title: string; count: number };

async function letterheadOf(schoolId: string): Promise<TimetableLetterhead> {
  const supabase = await createClient();
  /* By id, never `limit(1)` — see `loadCertificateData` for what that costs. */
  const { data: school } = await supabase
    .from('schools')
    .select('name, address, phone, email, logo_url')
    .eq('id', schoolId)
    .maybeSingle();
  return {
    name: school?.name ?? 'School',
    address: school?.address,
    phone: school?.phone,
    email: school?.email,
    logoUrl: school?.logo_url,
  };
}

/**
 * The office's timetable: class-wise (a page per class) or student-wise (a slip
 * per child), for one class or every class the assessment examines.
 */
export async function printExamTimetable(input: unknown): Promise<ActionResult<Printable>> {
  try {
    const session = await requirePage('exams', 'print');
    const parsed = examTimetablePrintSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);
    const { exam_id: examId, class_id: classId, layout } = parsed.data;

    const supabase = await createClient();
    const { data: exam } = await supabase
      .from('exams')
      .select('id, name, academic_session_id')
      .eq('id', examId)
      .maybeSingle();
    if (!exam) return fail('That assessment no longer exists.');

    const [sheets, letterhead, { data: academicSession }] = await Promise.all([
      loadPrintableSheets(examId, classId),
      letterheadOf(session.schoolId),
      supabase
        .from('academic_sessions')
        .select('name')
        .eq('id', exam.academic_session_id)
        .maybeSingle(),
    ]);

    if (sheets.length === 0 || sheets.every((sheet) => sheet.papers.length === 0)) {
      return fail('This assessment has no papers to print yet — map subjects in its structure first.');
    }
    if (sheets.every((sheet) => sheet.papers.every((paper) => !paper.examDate))) {
      return fail('No paper has a date yet. Fill in the date sheet and save it first.');
    }

    let classes: TimetablePrintClass[] = sheets.map((sheet) => ({
      className: sheet.name,
      papers: sheet.papers,
    }));
    let count = classes.length;

    if (layout === 'student') {
      /*
        Every active child of the classes being printed — past PostgREST's
        thousand-row page, because "all classes" in a large school is several
        thousand slips and a truncated stack is a class that silently got none.
      */
      const classIds = sheets.map((sheet) => sheet.id);
      const students = await selectAll<{
        first_name: string;
        last_name: string | null;
        admission_no: string | null;
        roll_no: number | null;
        section: string | null;
        class_id: string | null;
      }>(
        () =>
          applyStudentOrder(
            supabase
              .from('students')
              .select('id, first_name, last_name, admission_no, roll_no, section, class_id')
              .in('class_id', classIds)
              .eq('status', 'active'),
          ),
        { label: 'timetable students' },
      );

      const byClass = new Map<string, TimetablePrintStudent[]>();
      for (const student of students) {
        if (!student.class_id) continue;
        const list = byClass.get(student.class_id) ?? [];
        list.push({
          name: fullName(student.first_name, student.last_name),
          admissionNo: student.admission_no,
          rollNo: student.roll_no,
          section: student.section,
        });
        byClass.set(student.class_id, list);
      }

      classes = sheets
        .map((sheet) => ({
          className: sheet.name,
          papers: sheet.papers,
          students: byClass.get(sheet.id) ?? [],
        }))
        .filter((klass) => klass.students.length > 0);

      count = classes.reduce((sum, klass) => sum + (klass.students?.length ?? 0), 0);
      if (count === 0) {
        return fail(
          classId
            ? 'There are no active students in this class to print a timetable for.'
            : 'There are no active students in these classes to print a timetable for.',
        );
      }
    }

    const scope = classId ? sheets[0].name : 'All classes';
    const title = `${exam.name} timetable — ${scope}${layout === 'student' ? ' (student-wise)' : ''}`;

    return ok({
      html: examTimetableHtml(
        {
          letterhead,
          examName: exam.name,
          sessionName: academicSession?.name ?? null,
          layout,
          classes,
          signatures: true,
        },
        title,
      ),
      title,
      count,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}

/**
 * A family's own copy: one child, one assessment, as released.
 *
 * Ownership is checked twice and cheaply: the child must be one of this
 * login's children in the session, and `my_exam_timetable()` only ever answers
 * for the caller's own children's released sheets. The child's details come
 * from the session the portal already resolved, so there is no second read of
 * `students`.
 */
export async function myExamTimetable(input: {
  examId: string;
  studentId: string;
}): Promise<ActionResult<Printable>> {
  try {
    const session = await requireParentPage('parent_results', 'print');
    const child = session.children.find((row) => row.id === input.studentId);
    if (!child) return fail('That child is not linked to this login.');

    const supabase = await createClient();
    const [{ data: rows, error }, letterhead] = await Promise.all([
      supabase.rpc('my_exam_timetable'),
      letterheadOf(session.schoolId),
    ]);
    if (error) return fail(describeError(error));

    const papers = (rows ?? []).filter(
      (row) => row.student_id === child.id && row.exam_id === input.examId,
    );
    if (papers.length === 0) {
      return fail('The school has not released this timetable yet.');
    }

    const examName = papers[0].exam_name;
    const name = fullName(child.first_name, child.last_name);
    const title = `${examName} timetable — ${name}`;

    return ok({
      html: examTimetableHtml(
        {
          letterhead,
          examName,
          sessionName: session.activeYear?.name ?? child.academic_year,
          layout: 'student',
          classes: [
            {
              className: child.class_name ?? 'Class',
              papers: papers.map((paper, index) => ({
                subjectName: paper.subject_name,
                examDate: paper.exam_date,
                startsAt: paper.starts_at?.slice(0, 5) ?? null,
                endsAt: paper.ends_at?.slice(0, 5) ?? null,
                sortOrder: index,
              })),
              students: [
                {
                  name,
                  admissionNo: child.admission_no,
                  rollNo: child.roll_no,
                  section: child.section,
                },
              ],
            },
          ],
          /* The signed copy is the one the school hands out. */
          signatures: false,
        },
        title,
      ),
      title,
      count: 1,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}
