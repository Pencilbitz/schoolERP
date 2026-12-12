'use client';

import { ClipboardCheck, Loader2, Save, Settings2, UserRoundCheck } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/shared/states';
import { saveEvaluation } from '@/features/admission/actions';
import { DecideDialog } from '@/features/admission/workspace/decide-dialog';
import {
  ADMISSION_OUTCOME_LABELS,
  EVALUATION_VERDICT,
  describePassRule,
  isEnquiryLocked,
  stageIndex,
} from '@/features/admission/constants';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type {
  AdmissionEnquiryRow,
  AdmissionEvaluationVerdict,
  AdmissionExamMarkRow,
  AdmissionExamRuleRow,
  AdmissionExamSubjectRow,
  Json,
} from '@/types/database';

/** The remark is the only thing still in `details.evaluation`; marks moved out. */
function readRemark(details: Record<string, Json | undefined>): string {
  const raw = details.evaluation;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '';
  const bag = raw as Record<string, Json | undefined>;
  return typeof bag.remark === 'string' ? bag.remark : '';
}

/**
 * Entrance-assessment marks, scored against the class's own rule.
 *
 * Marks live in `admission_exam_marks`, one row per (candidate, paper), keyed
 * by SUBJECT ID. They were a jsonb bag keyed by subject name until migration
 * 0033 — which meant renaming a paper silently orphaned every mark recorded
 * against it, and ranking a cohort was not a question the model could answer.
 *
 * "Absent" is a state of its own rather than a blank. A blank means nobody has
 * entered this paper yet; absent means the candidate did not sit it. They read
 * identically in a single nullable number and mean different things to the
 * person deciding, so the toggle is explicit — and an absence scores zero and
 * fails its paper, because the alternative is a pass for not turning up.
 *
 * ── Why the verdict is computed here as well as in the database ────────────
 * `vw_admission_evaluation` (0232) is the authority, and the admission list
 * reads it. This screen recomputes the same rule from the same three inputs so
 * the badge moves AS MARKS ARE TYPED, before anything is saved. The two agree
 * because they apply one rule to one set of numbers; the copy that would drift
 * is a copy of the RULE, and the rule arrives as data.
 */
export function EvaluationTab({
  enquiry,
  examSubjects,
  examMarks,
  examRule,
  canEdit,
  onConfirm,
}: {
  enquiry: AdmissionEnquiryRow;
  examSubjects: AdmissionExamSubjectRow[];
  examMarks: AdmissionExamMarkRow[];
  /** The class's pass rule. Null means the papers alone decide. */
  examRule: AdmissionExamRuleRow | null;
  canEdit: boolean;
  /**
   * Open the confirmation dialog, which lives on the workspace beside every
   * other control that can raise it.
   *
   * Passed in rather than mounted here because the decision that follows a set
   * of marks is taken ON this tab — the examiner types the last paper, sees the
   * verdict, and the next thing they want is the button, not a scroll back to
   * the rail. The dialog itself is one instance for the whole record.
   */
  onConfirm: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const savedById = useMemo(
    () => new Map(examMarks.map((mark) => [mark.subject_id, mark])),
    [examMarks],
  );

  const [marks, setMarks] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      examSubjects.map((subject) => {
        const saved = savedById.get(subject.id);
        return [
          subject.id,
          saved && saved.marks_obtained !== null ? String(saved.marks_obtained) : '',
        ];
      }),
    ),
  );
  const [absent, setAbsent] = useState<Set<string>>(
    () => new Set(examMarks.filter((mark) => mark.is_absent).map((mark) => mark.subject_id)),
  );
  const [remark, setRemark] = useState(() => readRemark(enquiry.details));

  const requireEach = examRule?.require_each_subject ?? true;
  const passPercent = examRule?.pass_percent == null ? null : Number(examRule.pass_percent);

  const result = useMemo(() => {
    let obtained = 0;
    let total = 0;
    let entered = 0;
    let failedPapers = 0;

    for (const subject of examSubjects) {
      total += Number(subject.max_marks);

      if (absent.has(subject.id)) {
        // Absent is entered, and scores zero. Skipping it would quietly inflate
        // the percentage of a candidate who did not sit the paper.
        entered += 1;
        failedPapers += 1;
        continue;
      }

      const raw = marks[subject.id];
      if (raw === '' || raw === undefined) continue;
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      obtained += value;
      entered += 1;
      if (value < Number(subject.pass_marks)) failedPapers += 1;
    }

    const percent = total > 0 ? (obtained / total) * 100 : 0;

    // The same four-way answer the database gives (0232): a half-typed sheet is
    // not a failure, and saying so is the whole reason the badge is trusted.
    const verdict: AdmissionEvaluationVerdict =
      entered === 0
        ? 'not_started'
        : entered < examSubjects.length
          ? 'in_progress'
          : (requireEach && failedPapers > 0) || (passPercent !== null && percent < passPercent)
            ? 'fail'
            : 'pass';

    return { obtained, total, entered, failedPapers, percent, verdict };
  }, [examSubjects, marks, absent, requireEach, passPercent]);

  if (stageIndex(enquiry.status) < stageIndex('evaluation')) {
    return (
      <EmptyState
        icon={ClipboardCheck}
        title="Marks are entered at the entrance exam step"
        description="Move this record forward once the candidate has sat the entrance exam, and the papers for their class will appear here."
      />
    );
  }

  if (examSubjects.length === 0) {
    // The decision still has to be reachable. A class with no papers is a class
    // whose candidates are judged on an interview, and sending that examiner
    // back to the rail to record it is the same walk this tab exists to save.
    return (
      <div className="space-y-4">
        <EmptyState
          icon={ClipboardCheck}
          title={`No entrance papers for ${enquiry.class_applied ?? 'this class'}`}
          description="Nothing can be marked until this class has papers. Set them up once, and every candidate for the class is scored against them."
          action={
            <Button asChild variant="outline">
              <Link href="/settings/admission-setup?tab=exam">
                <Settings2 className="size-4" aria-hidden />
                Set up the entrance exam
              </Link>
            </Button>
          }
        />
        <DecisionBar enquiry={enquiry} canEdit={canEdit} onConfirm={onConfirm} />
      </div>
    );
  }

  function save() {
    startTransition(async () => {
      const payload = Object.fromEntries(
        Object.entries(marks).map(([subjectId, value]) => [
          subjectId,
          value === '' ? null : Number(value),
        ]),
      );
      toastResult(
        await saveEvaluation({
          enquiryId: enquiry.id,
          marks: payload,
          absent: [...absent],
          remark,
        }),
        'Entrance exam saved.',
      );
      router.refresh();
    });
  }

  const locked = !canEdit || enquiry.outcome === 'confirmed' || Boolean(enquiry.student_id);
  const verdict = EVALUATION_VERDICT[result.verdict];
  const pendingPapers = examSubjects.length - result.entered;
  const needed =
    passPercent !== null && result.total > 0
      ? Math.ceil((passPercent / 100) * result.total)
      : null;

  return (
    <div className="space-y-4">
      {/* ---- The result, and the rule it was judged by --------------------- */}
      <Card>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="eyebrow">Result</p>
              <p className="mt-1 flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    'rounded-md px-2 py-1 text-sm font-semibold',
                    verdict.tone,
                  )}
                >
                  {verdict.label}
                </span>
                {pendingPapers > 0 && result.entered > 0 && (
                  <span className="text-xs text-muted-foreground">
                    {pendingPapers} paper{pendingPapers === 1 ? '' : 's'} still to enter
                  </span>
                )}
              </p>
              <p className="mt-2 max-w-lg text-xs leading-relaxed text-muted-foreground">
                {describePassRule({
                  pass_percent: passPercent,
                  require_each_subject: requireEach,
                  total_marks: result.total,
                })}{' '}
                {result.verdict === 'fail' && requireEach && result.failedPapers > 0 && (
                  <span className="text-destructive">
                    {result.failedPapers} paper{result.failedPapers === 1 ? '' : 's'} below the
                    pass mark.
                  </span>
                )}
              </p>
            </div>

            <div className="text-right">
              <p className="text-2xl font-semibold tabular-nums">
                {result.obtained}
                <span className="text-base text-muted-foreground"> / {result.total}</span>
              </p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {result.percent.toFixed(1)}%
                {needed !== null && ` · needs ${needed}`}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Progress value={Math.min(result.percent, 100)} />
            {passPercent !== null && (
              <p className="text-xs text-muted-foreground">
                The bar for {enquiry.class_applied} is {passPercent}%.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ---- The papers -------------------------------------------------- */}
      <Card>
        <CardContent className="space-y-4">
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-surface text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 text-left font-medium">Paper</th>
                  <th className="px-3 py-2.5 text-left font-medium">Duration</th>
                  <th className="w-20 px-3 py-2.5 text-right font-medium">Out of</th>
                  <th className="w-20 px-3 py-2.5 text-right font-medium">Pass</th>
                  <th className="w-28 px-3 py-2.5 text-right font-medium">Scored</th>
                  <th className="w-20 px-3 py-2.5 text-center font-medium">Absent</th>
                  <th className="w-28 px-3 py-2.5 text-left font-medium">Outcome</th>
                </tr>
              </thead>
              <tbody>
                {examSubjects.map((subject) => {
                  const raw = marks[subject.id] ?? '';
                  const isAbsent = absent.has(subject.id);
                  const value = raw === '' ? null : Number(raw);
                  const failed = value !== null && value < Number(subject.pass_marks);
                  const over = value !== null && value > Number(subject.max_marks);

                  return (
                    <tr key={subject.id} className="border-t">
                      <td className="px-3 py-2 font-medium">{subject.subject_name}</td>
                      <td className="px-3 py-2 text-muted-foreground">{subject.duration || '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{subject.max_marks}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                        {subject.pass_marks}
                      </td>
                      <td className="px-3 py-2">
                        <Label htmlFor={`marks-${subject.id}`} className="sr-only">
                          Marks for {subject.subject_name}
                        </Label>
                        <Input
                          id={`marks-${subject.id}`}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={Number(subject.max_marks)}
                          value={isAbsent ? '' : raw}
                          disabled={locked || isAbsent}
                          onChange={(event) =>
                            setMarks((current) => ({
                              ...current,
                              [subject.id]: event.target.value,
                            }))
                          }
                          className={cn(
                            'h-8 text-right tabular-nums',
                            over && 'border-destructive text-destructive',
                            failed && !over && 'text-destructive',
                          )}
                          aria-invalid={over}
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        <Label htmlFor={`absent-${subject.id}`} className="sr-only">
                          {subject.subject_name}: candidate was absent
                        </Label>
                        <Checkbox
                          id={`absent-${subject.id}`}
                          checked={isAbsent}
                          disabled={locked}
                          onCheckedChange={(checked) =>
                            setAbsent((current) => {
                              const next = new Set(current);
                              if (checked) {
                                next.add(subject.id);
                                // Clear the score: a mark and an absence cannot
                                // both be true, and leaving the old number
                                // visible invites someone to un-tick and submit
                                // a stale value.
                                setMarks((m) => ({ ...m, [subject.id]: '' }));
                              } else {
                                next.delete(subject.id);
                              }
                              return next;
                            })
                          }
                        />
                      </td>
                      <td className="px-3 py-2">
                        <PaperOutcome
                          absent={isAbsent}
                          over={over}
                          value={value}
                          passMarks={Number(subject.pass_marks)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-2">
            <Label htmlFor="evaluation-remark">Examiner&rsquo;s remark</Label>
            <Textarea
              id="evaluation-remark"
              rows={2}
              value={remark}
              disabled={locked}
              onChange={(event) => setRemark(event.target.value)}
              placeholder="What the interview or the paper showed, read by whoever decides on this candidate."
            />
          </div>

          {!locked && (
            <div className="flex flex-wrap items-center justify-end gap-3">
              <p className="mr-auto text-xs text-muted-foreground">
                A score does not decide anything on its own, so record the decision below.
              </p>
              <Button onClick={save} disabled={pending}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Save className="size-4" aria-hidden />
                )}
                Save marks
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <DecisionBar enquiry={enquiry} canEdit={canEdit} onConfirm={onConfirm} />
    </div>
  );
}

/**
 * What happens to this candidate, on the screen where the marks are.
 *
 * ── Why the decision is repeated here at all ────────────────────────────────
 * It is on the rail as well, at the top of the record. But the examiner typing
 * the last paper is at the BOTTOM of a long table, has just watched the verdict
 * badge settle, and the one thing they want next is to act on it. Sending them
 * back up to a control they have scrolled past is how a shortlist ends up full
 * of records nobody ever decided.
 *
 * ── Why it shows a different button at each stage ───────────────────────────
 * A record still at Evaluation cannot be confirmed — `confirm_admission`
 * refuses anything that is not already at Confirmation, and it is right to.
 * So at Evaluation the act is the decision that moves it; at Confirmation the
 * act is admitting the child. One control, naming whichever is actually
 * available, rather than two buttons of which one always fails.
 */
function DecisionBar({
  enquiry,
  canEdit,
  onConfirm,
}: {
  enquiry: AdmissionEnquiryRow;
  canEdit: boolean;
  onConfirm: () => void;
}) {
  const [deciding, setDeciding] = useState(false);

  if (!canEdit || isEnquiryLocked(enquiry)) return null;

  const atEvaluation = enquiry.status === 'evaluation';
  const atConfirmation = enquiry.status === 'confirmation';
  if (!atEvaluation && !atConfirmation) return null;

  const declined = enquiry.outcome === 'rejected';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-surface p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">
          {atEvaluation
            ? 'Decide on this candidate'
            : declined
              ? 'This application was declined'
              : 'Ready to admit'}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {atEvaluation
            ? 'Shortlist, waitlist or decline — the decision moves the record to Confirmation with it.'
            : declined
              ? 'A declined application cannot be confirmed. Change the outcome on the record header first.'
              : `Currently ${(enquiry.outcome ? ADMISSION_OUTCOME_LABELS[enquiry.outcome] : 'undecided').toLowerCase()}. Confirming creates the student record and applies the fees and transport agreed above.`}
        </p>
      </div>

      {atEvaluation ? (
        <Button size="sm" onClick={() => setDeciding(true)}>
          Decide &amp; move to Confirmation
        </Button>
      ) : (
        <Button size="sm" onClick={onConfirm} disabled={declined}>
          <UserRoundCheck className="size-4" aria-hidden />
          Confirm admission
        </Button>
      )}

      <DecideDialog
        open={deciding}
        enquiryId={enquiry.id}
        studentName={enquiry.student_name}
        onClose={() => setDeciding(false)}
      />
    </div>
  );
}

/** One paper's own outcome, which is not the candidate's. */
function PaperOutcome({
  absent,
  over,
  value,
  passMarks,
}: {
  absent: boolean;
  over: boolean;
  value: number | null;
  passMarks: number;
}) {
  if (over) {
    return <span className="text-xs font-medium text-destructive">Above the total</span>;
  }
  if (absent) {
    return (
      <span className="rounded px-1.5 py-0.5 text-xs font-medium bg-destructive/10 text-destructive">
        Absent
      </span>
    );
  }
  if (value === null) {
    return <span className="text-xs text-muted-foreground">Not entered</span>;
  }
  return value < passMarks ? (
    <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">
      Below pass
    </span>
  ) : (
    <span className="rounded bg-success-subtle px-1.5 py-0.5 text-xs font-medium text-success-strong">
      Cleared
    </span>
  );
}
