import type { Metadata } from 'next';

import { CalendarClock } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/states';
import { requireStudentPage } from '@/lib/auth/student-session';
import { formatDate } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { MyReportCardActions } from '@/features/exams/my-report-card-actions';
import { MyReportCardViewer } from '@/features/exams/my-report-card-viewer';
/* The parent portal's subject row, reused rather than re-drawn: a student and
   their parent read the same released marks, and two renderings of one row are
   two chances for the two logins to say different things about the same paper. */
import {
  isBelowPass,
  SubjectRow,
  type SubjectLine,
} from '@/app/(parent)/parent/results/results-atoms';

export const metadata: Metadata = { title: 'My results' };

/**
 * A family's own results — §6's parent/student half.
 *
 * ── Why this page trusts the database ─────────────────────────────────────
 * There is no "is it published" check anywhere below and no "is this mine"
 * check either. `my_child_results` (0133 §8b) applies both — the same two
 * conditions the `exam_marks` policy applies — so a page that filtered as well
 * would be a second opinion about the same question, and the kind that gets
 * forgotten in the next screen somebody adds.
 *
 * ── Why it no longer reads `exam_marks` directly ──────────────────────────
 * It used to, and then joined `exams`, `exam_subject_maps`, `class_subjects`
 * and `subjects` to find out what each mark was CALLED. Every one of those four
 * is gated on a staff page key. A family login reads zero rows from all of them
 * — verified against a real sign-in, not inferred — so `byExam` was built by
 * mapping over an empty `exams` array and this page rendered "no results" for
 * every family whose results had been published. Marks present, screen blank,
 * status 200, nothing in any log.
 *
 * The definer function is the fix, and it is the same one `/parent/results`
 * uses: the join happens inside a function that has already narrowed to this
 * caller's own children, so the names come back without the lookup tables being
 * opened to anybody.
 */
export default async function MyResultsPage() {
  const session = await requireStudentPage('parent_results');

  if (!session.student) {
    return (
      <EmptyState
        icon={CalendarClock}
        title="No student is linked to this login"
        description="Sign in with your parent or student account to see results."
      />
    );
  }

  const supabase = await createClient();
  const studentId = session.student.id;

  const [{ data: lines }, { data: remarks }] = await Promise.all([
    supabase.rpc('my_child_results', { p_student_id: studentId }),
    supabase.rpc('my_child_remarks', { p_student_id: studentId }),
  ]);

  if (!lines || lines.length === 0) {
    return (
      <EmptyState
        icon={CalendarClock}
        title="No results yet"
        description="Your report card will appear here when the school shares it."
      />
    );
  }

  // Highest version first from the RPC, so the first of each kind is current.
  const remarkFor = new Map<string, string>();
  for (const remark of remarks ?? []) {
    const key = `${remark.exam_id}:${remark.remark_type}`;
    if (!remarkFor.has(key)) remarkFor.set(key, remark.text);
  }

  const exams = new Map<
    string,
    { id: string; name: string; startsOn: string | null; lines: typeof lines }
  >();
  for (const line of lines) {
    const existing = exams.get(line.exam_id);
    if (existing) {
      existing.lines.push(line);
    } else {
      exams.set(line.exam_id, {
        id: line.exam_id,
        name: line.exam_name,
        startsOn: line.starts_on,
        lines: [line],
      });
    }
  }

  /**
   * The totals come from `exam_results`, through the family's own doorway onto
   * it (0140) — not from adding the rows above up here.
   *
   * Adding them up here looks equivalent and is not: it counts co-scholastic
   * subjects into the total, ignores grace marks and knows nothing of the
   * school's pass rules, so the figure on this page could differ from the one
   * on the card the school printed for the same child.
   *
   * ── Why the subject rows come from a SECOND function ──────────────────────
   * `my_child_results` above carries the mark and the maximum and nothing else,
   * so this page printed "Subject / Marks / Out of" — a student reading nine of
   * those had to divide nine pairs of numbers to find out which paper needed
   * work, and was never shown the pass mark the school set for it or the grade
   * it earned. Their own parent, from the same data, got all three.
   *
   * `my_child_result_lines` (0141/0358) is what the printed card reads, and it
   * carries each paper's PASS MARK and whether the subject counts toward the
   * total. Both calls for every exam go out in one wave, the way
   * `/parent/results` issues them (0376). Same gates on both functions — mine,
   * allowed to see Results, released — so a student login reads exactly its own
   * rows.
   */
  const byExam = await Promise.all(
    [...exams.values()].map(async (exam) => {
      const [{ data: summary }, { data: cardLines }] = await Promise.all([
        supabase.rpc('my_child_result_summary', {
          p_student_id: studentId,
          p_exam_id: exam.id,
        }),
        supabase.rpc('my_child_result_lines', {
          p_student_id: studentId,
          p_exam_id: exam.id,
        }),
      ]);
      const figures = summary?.[0] ?? null;

      /* The card's rows where there are any, the list's otherwise. The two
         apply the same gates and 0352/0358 aligned their subject sets on
         purpose, so the fallback should never fire — but a page showing no
         subjects at all is a worse failure than one missing a notch, which is
         the same call `/parent/results` makes. */
      const subjects: SubjectLine[] =
        cardLines && cardLines.length > 0
          ? cardLines.map((row) => ({
              subject: row.subject,
              maxMarks: Number(row.max_marks ?? 0),
              marks: row.marks_obtained === null ? null : Number(row.marks_obtained),
              isAbsent: row.is_absent,
              passMarks: row.pass_marks === null ? null : Number(row.pass_marks),
              /* `graded` is `counts_to_total` under an unhelpful name — 0358
                 sets it false for a co-scholastic subject and for a marked one
                 the school left out of the total. */
              countsToTotal: row.graded,
              grade: row.grade,
            }))
          : exam.lines.map((row) => ({
              subject: row.subject_label,
              maxMarks: Number(row.max_marks ?? 0),
              marks: row.marks_obtained === null ? null : Number(row.marks_obtained),
              isAbsent: row.is_absent,
              passMarks: null,
              countsToTotal: Number(row.max_marks ?? 0) > 0,
              grade: row.grade,
            }));

      return {
        exam,
        figures,
        subjects,
        failed: subjects.filter(isBelowPass).map((line) => line.subject),
        total: figures ? Number(figures.total ?? 0) : 0,
        outOf: figures ? Number(figures.out_of ?? 0) : 0,
        percent:
          figures && figures.percent !== null ? Number(figures.percent) : null,
        classRemark: remarkFor.get(`${exam.id}:class_teacher`) ?? null,
        principalRemark: remarkFor.get(`${exam.id}:principal`) ?? null,
      };
    }),
  );

  return (
    <div className="space-y-4">
      {byExam.map(({
        exam,
        figures,
        subjects,
        failed,
        total,
        outOf,
        percent,
        classRemark,
        principalRemark,
      }) => (
        <Card key={exam.id}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {exam.name}
              {percent !== null && <Badge variant="secondary">{percent.toFixed(1)}%</Badge>}
              {figures?.grade && <Badge variant="outline">{figures.grade}</Badge>}
              {figures?.result_status && <Badge variant="outline">{figures.result_status}</Badge>}
              {figures?.rank ? (
                <Badge variant="outline">
                  Rank {figures.rank} of {figures.rank_of}
                </Badge>
              ) : null}
              {/*
                View, then Download — the same pair `/parent/results` offers,
                and for the same reason.

                This page used to carry `MyReportCardButton`, which opened a
                second window with `window.open` and wrote the card's HTML into
                it. That control was deleted from the parent portal and was
                left behind here, so the student portal was the one surface
                still handing a family a pop-up: a blocker eats it on roughly
                one machine in three, and on the machines where it did open
                there was nothing in the window to press — no print, no file.
                A family who wanted to KEEP the card was being handed a browser
                window and left to work it out.

                `MyReportCardViewer` is a dialog, which cannot be blocked, and
                `MyReportCardActions` hands over a real PDF through
                `/api/documents/pdf`. Both call `myReportCard`, so the card on
                screen, the card in the file and the card the office prints are
                one document on the design the school stamped on the
                publication (0140).
              */}
              <span className="ml-auto flex flex-wrap items-center gap-2">
                <MyReportCardViewer
                  examId={exam.id}
                  studentId={studentId}
                  examName={exam.name}
                />
                <MyReportCardActions
                  examId={exam.id}
                  studentId={studentId}
                  examName={exam.name}
                />
              </span>
            </CardTitle>
            <CardDescription>
              {exam.startsOn ? formatDate(exam.startsOn) : 'Results released by the school'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/*
              A bar per subject, scaled to its own paper, with the school's pass
              mark on it as a notch — `SubjectRow`, the same component
              /parent/results draws, rather than a second rendering of the same
              three facts that could drift from it. Absent is said in words, and
              a graded subject carries its grade instead of "0 / 0".
            */}
            <ul className="divide-y rounded-md border border-border">
              {subjects.map((line, index) => (
                <SubjectRow key={`${exam.id}-${line.subject}-${index}`} line={line} />
              ))}
              {outOf > 0 && (
                <li className="flex items-baseline justify-between gap-3 bg-muted/30 px-3 py-2.5 text-sm font-medium">
                  <span>Total</span>
                  <span className="tabular-nums">
                    {total}
                    <span className="font-normal text-muted-foreground"> / {outOf}</span>
                  </span>
                </li>
              )}
            </ul>

            {/* Named, not counted: "two subjects are under the pass mark" sends
                a student back through nine bars to find out which. The pass
                mark is the school's own number for that paper — nothing here
                invents a threshold. */}
            {failed.length > 0 && (
              <p className="text-sm text-destructive">
                {failed.length === 1
                  ? `${failed[0]} is under the pass mark the school set for it.`
                  : `${failed.length} subjects are under the school's pass mark: ${failed.join(', ')}.`}
              </p>
            )}

            {classRemark && (
              <p className="text-sm">
                <span className="font-medium">Class teacher: </span>
                {classRemark}
              </p>
            )}
            {principalRemark && (
              <p className="text-sm">
                <span className="font-medium">Principal: </span>
                {principalRemark}
              </p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
