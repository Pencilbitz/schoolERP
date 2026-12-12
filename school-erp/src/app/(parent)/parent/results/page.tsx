import type { Metadata } from 'next';

import { BookOpen, GraduationCap, Info, TrendingUp, Trophy } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { PanelEmpty, PortalPanel } from '@/features/parents/portal-panel';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { requireParentPage } from '@/lib/auth/parent-session';
import { PreviewNotice } from '@/features/parents/portal-states';
import { createClient } from '@/lib/supabase/server';
import { MyReportCardActions } from '@/features/exams/my-report-card-actions';
import { MyReportCardViewer } from '@/features/exams/my-report-card-viewer';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { isBelowPass, SubjectRow, type SubjectLine } from './results-atoms';

export const metadata: Metadata = { title: 'Results' };

/**
 * A child's report card, as far as the school has released it.
 *
 * ── Why this trusts the database twice over ────────────────────────────────
 * There is no "is it published" check below and no "is this my child" check
 * either. `my_child_results` (0133 §8b) applies both — the same two conditions
 * the `exam_marks` policy applies — and returns the exam and subject NAMES,
 * which a parent cannot read for themselves because `exams` and `subjects` are
 * gated on staff page keys.
 *
 * That last point is the whole reason this page does not simply select from
 * `exam_marks` the way `/my/results` does: that query returns the marks and then
 * finds no exam to hang them on, so the page renders an empty list while the
 * data is sitting right there.
 *
 * ── What a family opens this page to find out ──────────────────────────────
 * Three things, in this order: how did she do, did she pass, and which subject
 * needs help. The page used to answer the first as a row of five badges wrapped
 * into a panel head, the second as one more badge among them, and the third not
 * at all — every subject was "45 / 50" in a list, and a parent had to divide
 * nine pairs of numbers in their head to rank them.
 *
 * So the layout is built around those three questions instead:
 *
 *  1. **A figures block per exam** — the percentage as a ring, then grade, rank,
 *     marks and subjects as a hairline grid that keeps each figure in the same
 *     place on every card and on every screen width.
 *  2. **A sentence** saying the same thing in words, including the subjects that
 *     came in under the school's own pass mark, named rather than counted.
 *  3. **A bar per subject**, scaled to that subject's own paper, with the pass
 *     mark drawn on it as a notch.
 *
 * Beside them, on a wide screen, the two things that give a single result a
 * scale: how this exam compares with the ones before it, and a short note on how
 * to read the page at all.
 */

/** How many exams the trail lists before it stops. A year is five or six. */
const TREND_LIMIT = 8;

type CardLine = {
  subject: string;
  max_marks: number;
  marks_obtained: number | null;
  is_absent: boolean;
  pass_marks: number | null;
  graded: boolean;
  grade: string | null;
};

type ListLine = {
  subject_label: string;
  max_marks: number;
  marks_obtained: number | null;
  is_absent: boolean;
  grade: string | null;
};

/**
 * The subject rows, from the function that carries the pass marks.
 *
 * `graded` is `counts_to_total` under an unhelpful name — 0358 sets it false for
 * a co-scholastic subject and for a marked one the school excluded from the
 * total, which are the two cases the row has to say something about.
 */
function fromCard(rows: CardLine[]): SubjectLine[] {
  return rows.map((row) => ({
    subject: row.subject,
    maxMarks: Number(row.max_marks ?? 0),
    marks: row.marks_obtained === null ? null : Number(row.marks_obtained),
    isAbsent: row.is_absent,
    passMarks: row.pass_marks === null ? null : Number(row.pass_marks),
    countsToTotal: row.graded,
    grade: row.grade,
  }));
}

/**
 * The same rows out of the LIST function, for the case where the card function
 * hands back nothing.
 *
 * The two apply the same three gates and 0352/0358 aligned their subject sets on
 * purpose, so this should never fire — but "should never" is how the portal
 * ended up listing nine subjects beside a card that printed six, and a page that
 * silently shows no subjects at all is a worse failure than one missing notch.
 */
function fromList(rows: ListLine[]): SubjectLine[] {
  return rows.map((row) => ({
    subject: row.subject_label,
    maxMarks: Number(row.max_marks ?? 0),
    marks: row.marks_obtained === null ? null : Number(row.marks_obtained),
    isAbsent: row.is_absent,
    passMarks: null,
    countsToTotal: Number(row.max_marks ?? 0) > 0,
    grade: row.grade,
  }));
}

/** "Maths", "Maths and Science", "Maths, Science and Hindi". */
function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export default async function ParentResultsPage() {
  const session = await requireParentPage('parent_results');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Results" description="Exam marks the school has shared." />
        <PreviewNotice what="results" />
      </>
    );
  }

  const supabase = await createClient();

  const [{ data: lines, error: linesError }, { data: remarks }] = await Promise.all([
    supabase.rpc('my_child_results', { p_student_id: child.id }),
    supabase.rpc('my_child_remarks', { p_student_id: child.id }),
  ]);

  /*
    A failed read is not "the school released nothing".

    The error used to be destructured away, so a transient database fault or a
    permission change told a family — confidently, in the school's voice —
    that no results had been released. That is a statement about what the
    school did, built out of an error nobody saw. Say what actually happened.
  */
  if (linesError) {
    return (
      <>
        <PageHeader title="Results" description="Exam marks the school has shared." />
        <EmptyState
          icon={GraduationCap}
          title="Results could not be loaded right now"
          description="We could not load the results. Please try again in a moment."
        />
      </>
    );
  }

  if (!lines || lines.length === 0) {
    return (
      <>
        <PageHeader title="Results" description="Exam marks the school has shared." />
        <EmptyState
          icon={GraduationCap}
          title="No results yet"
          description="Your report card will appear here when the school shares it."
        />
      </>
    );
  }

  // Highest version first from the RPC, so the first of each kind is current.
  const currentRemark = new Map<string, string>();
  for (const remark of remarks ?? []) {
    const key = `${remark.exam_id}:${remark.remark_type}`;
    if (!currentRemark.has(key)) currentRemark.set(key, remark.text);
  }

  const exams = new Map<
    string,
    { name: string; startsOn: string | null; publishedOn: string | null; lines: typeof lines }
  >();
  for (const line of lines) {
    const existing = exams.get(line.exam_id);
    if (existing) {
      existing.lines.push(line);
    } else {
      exams.set(line.exam_id, {
        name: line.exam_name,
        startsOn: line.starts_on,
        publishedOn: line.published_on,
        lines: [line],
      });
    }
  }

  /**
   * The totals and the pass marks, from the two functions that own them.
   *
   * This page used to add the subjects up itself, and was wrong in three ways a
   * parent would notice: co-scholastic subjects were counted into the total,
   * grace marks were ignored, and the school's pass rules were not applied. The
   * percentage here and the percentage on the printed card could differ for the
   * same child on the same afternoon. `my_child_result_summary` (0140) is the
   * family's doorway onto `exam_results`, which is what the card reads, so the
   * two cannot disagree any more.
   *
   * `my_child_result_lines` (0141/0358) is the second call, and it is what the
   * printed card reads for its rows — it carries each paper's PASS MARK, which
   * the list function does not, and the notch on every bar is that number. Both
   * calls for every exam go out in one wave: a family has five or six released
   * exams in a year, so this is ten round trips issued together, not ten waves
   * one after another (0376).
   */
  const detail = new Map(
    await Promise.all(
      [...exams.keys()].map(async (examId) => {
        const [{ data: summary }, { data: cardLines }] = await Promise.all([
          supabase.rpc('my_child_result_summary', {
            p_student_id: child.id,
            p_exam_id: examId,
          }),
          supabase.rpc('my_child_result_lines', {
            p_student_id: child.id,
            p_exam_id: examId,
          }),
        ]);

        const rows = cardLines && cardLines.length > 0 ? fromCard(cardLines) : null;
        return [examId, { figures: summary?.[0] ?? null, rows }] as const;
      }),
    ),
  );

  /** Everything each panel needs, resolved once so the trail can read it too. */
  const cards = [...exams.entries()].map(([examId, exam]) => {
    const { figures, rows } = detail.get(examId) ?? { figures: null, rows: null };
    const subjects = rows ?? fromList(exam.lines);

    return {
      examId,
      exam,
      figures,
      subjects,
      failed: subjects.filter(isBelowPass).map((line) => line.subject),
      percent:
        figures && figures.percent !== null
          ? Math.round(Number(figures.percent) * 10) / 10
          : null,
    };
  });

  /* The trail: this exam against the ones before it. A single percentage has no
     scale a family can hold it against — 72% is either unremarkable or the best
     term she has had, and the page could not say which. Same order as the
     panels, newest first, so a row and its card are never in conflict. */
  const trail = cards.filter((card) => card.percent !== null).slice(0, TREND_LIMIT);

  return (
    <>
      <PageHeader
        title="Results"
        description={`Every exam the school has released for ${child.first_name}, newest first.`}
        badge={
          <Badge variant="secondary">
            {cards.length} exam{cards.length === 1 ? '' : 's'}
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,19rem)] lg:items-start [&>*]:min-w-0">
        <div className="space-y-4">
          {cards.map(({ examId, exam, figures, subjects, failed, percent }) => {
            const total = figures ? Number(figures.total ?? 0) : null;
            const outOf = figures ? Number(figures.out_of ?? 0) : null;
            const grace = figures ? Number(figures.grace_marks ?? 0) : 0;
            const marked = outOf !== null && outOf > 0;

            const notes = [...currentRemark.entries()].filter(([key]) =>
              key.startsWith(`${examId}:`),
            );

            /* One sentence, in the order a parent asks: what she got, where that
               put her, and what to look at. The pass/fail WORD is the school's
               own label — `exam_passfail_configs.label_pass` — so it is printed
               rather than interpreted. */
            const sentence = [
              marked
                ? `${child.first_name} scored ${total} of ${outOf} in ${exam.name}${
                    percent !== null ? ` — ${percent}%` : ''
                  }.`
                : `${exam.name} was graded rather than marked out of a total.`,
              figures?.rank ? `That is rank ${figures.rank} of ${figures.rank_of} in the class.` : null,
              grace > 0
                ? `The total includes ${grace} grace mark${grace === 1 ? '' : 's'}.`
                : null,
              failed.length > 0
                ? `${failed.length === 1 ? 'One subject is' : `${failed.length} subjects are`} under the school's pass mark: ${listWords(failed)}.`
                : null,
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <PortalPanel
                key={examId}
                tone={failed.length > 0 ? 'amber' : 'sky'}
                icon={GraduationCap}
                title={exam.name}
                hint={
                  [
                    exam.startsOn ? `Held ${formatDate(exam.startsOn)}` : null,
                    exam.publishedOn ? `Released ${formatDate(exam.publishedOn)}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || undefined
                }
                actions={
                  /* View first, then Download. Looking is the commoner want
                     and the cheaper commitment — a family checking a grade on
                     a phone should not have to put a file on it first. */
                  <span className="flex flex-wrap items-center gap-2">
                    <MyReportCardViewer
                      examId={examId}
                      studentId={child.id}
                      examName={exam.name}
                    />
                    <MyReportCardActions
                      examId={examId}
                      studentId={child.id}
                      examName={exam.name}
                    />
                  </span>
                }
                footer={sentence || undefined}
              >
                <div className="space-y-4">
                  {/*
                    One line, not a ring and a four-cell grid.

                    Every exam used to open with a 128px score ring beside a
                    2x2 of Marks / Grade / Result / Rank — roughly 200px of
                    furniture per exam, before the subject list, repeated for
                    every exam on the page. Three of those four figures are
                    already said in the panel's own footer sentence, in
                    ordinary words: "Nitya scored 209 of 400 in Unit Test II —
                    52.3%. That is rank 3 of 4 in the class." A family was
                    reading the same numbers twice, once as captioned cells and
                    once as English.

                    So the figures the sentence does NOT carry — the grade and
                    the result — stay here as two chips, and everything else is
                    left to the sentence. The subject list, which is what a
                    parent actually came to read, now starts near the top of
                    each panel instead of below a screenful of summary.
                  */}
                  {figures ? (
                    (figures.grade || figures.result_status) && (
                      <div className="flex flex-wrap items-center gap-2">
                        {figures.grade && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-info-subtle px-3 py-1 text-xs font-semibold text-info-strong">
                            {`Grade ${figures.grade}`}
                          </span>
                        )}
                        {figures.result_status && (
                          <span
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold',
                              failed.length > 0
                                ? 'bg-warning-subtle text-warning-strong'
                                : 'bg-success-subtle text-success-strong',
                            )}
                          >
                            {figures.result_status}
                          </span>
                        )}
                      </div>
                    )
                  ) : (
                    <p className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
                      The school has shared subject marks for this exam. The total is still missing.
                    </p>
                  )}

                  <div>
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        Subject by subject
                      </h3>
                      <span className="text-xs text-muted-foreground">
                        {subjects.length} subject{subjects.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    {subjects.length === 0 ? (
                      <PanelEmpty>No subject marks were released with this exam.</PanelEmpty>
                    ) : (
                      <ul className="divide-y rounded-lg border">
                        {subjects.map((line, index) => (
                          <SubjectRow key={`${examId}-${line.subject}-${index}`} line={line} />
                        ))}
                      </ul>
                    )}
                  </div>

                  {notes.length > 0 && (
                    <div className="space-y-2">
                      {notes.map(([key, text]) => (
                        <div key={key} className="rounded-lg border border-border bg-muted/50 p-3">
                          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                            {key.split(':')[1].replace(/_/g, ' ')}
                          </p>
                          <p className="mt-1 text-sm">{text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </PortalPanel>
            );
          })}
        </div>

        <div className="space-y-4">
          {trail.length > 1 && (
            <PortalPanel
              tone="violet"
              icon={TrendingUp}
              title="Exam by exam"
              hint="How this year has gone so far."
            >
              <ul className="space-y-3">
                {trail.map((card, index) => {
                  const previous = trail[index + 1];
                  const change =
                    previous && card.percent !== null && previous.percent !== null
                      ? Math.round((card.percent - previous.percent) * 10) / 10
                      : null;

                  return (
                    <li key={card.examId}>
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-medium">
                          {card.exam.name}
                        </p>
                        <span className="shrink-0 text-sm font-semibold tabular-nums">
                          {card.percent}%
                        </span>
                      </div>

                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${Math.max(card.percent ?? 0, 1.5)}%` }}
                        />
                      </div>

                      {/* The arrow carries the direction, not the colour: a
                          family reading this in one hue still gets the answer,
                          and "up" is only good news for as long as the two
                          exams were the same kind of paper. */}
                      {change !== null && (
                        <p
                          className={cn(
                            'mt-1 text-xs tabular-nums',
                            change > 0
                              ? 'text-success-strong'
                              : change < 0
                                ? 'text-destructive'
                                : 'text-muted-foreground',
                          )}
                        >
                          {change === 0
                            ? '→ same as the exam before'
                            : `${change > 0 ? '↑' : '↓'} ${Math.abs(change)} points ${
                                change > 0 ? 'up on' : 'down on'
                              } ${previous.exam.name}`}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </PortalPanel>
          )}

          <PortalPanel
            tone="slate"
            icon={Info}
            title="How to read this"
            hint="What the figures on this page mean."
          >
            <ul className="space-y-2.5 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <BookOpen className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  Each bar is how much of that subject&rsquo;s own paper{' '}
                  {child.first_name} scored, so subjects out of 50 and out of 100 can be compared
                  side by side. The notch on a bar is the pass mark the school set for that
                  paper.
                </span>
              </li>
              <li className="flex gap-2">
                <GraduationCap className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  Some subjects, like Art and PE, use grades. Look at the grade for those subjects.
                </span>
              </li>
              <li className="flex gap-2">
                <Trophy className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  The grade, result and rank match the report card from your school.{' '}
                  <strong className="font-medium text-foreground">View</strong> opens the card
                  on screen, and{' '}
                  <strong className="font-medium text-foreground">Download</strong> saves it
                  as a PDF you can keep, forward, or print from anywhere.
                </span>
              </li>
              <li className="flex gap-2">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  See the marks your school has shared. Ask the class teacher if a mark looks wrong.
                </span>
              </li>
            </ul>
          </PortalPanel>
        </div>
      </div>
    </>
  );
}
