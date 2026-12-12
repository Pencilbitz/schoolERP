'use client';

import { Loader2, LockOpen, RotateCcw } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { setExamStatus } from '@/features/exams/actions';
import { reviewMarks, submitMarks, unlockMarks } from '@/features/exams/marks-actions';
import {
  EXAM_BATCH_STATUS_HINTS,
  EXAM_BATCH_STATUS_LABELS,
} from '@/features/exams/marks-schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import {
  EXAM_APPROVAL_MODE_LABELS,
  approvalIsOn,
} from '@/features/exams/approval-settings';
import type { ExamApprovalMode, ExamBatchStatus } from '@/types/database';

const TONE: Record<ExamBatchStatus, string> = {
  draft: 'bg-muted text-muted-foreground',
  submitted: 'bg-primary/10 text-primary-strong',
  sent_back: 'bg-warning/15 text-warning-strong',
  approved: 'bg-success-subtle text-success-strong',
  locked: 'bg-success-subtle text-success-strong',
};

/**
 * Submit → approve or send back → lock, and the two unlocks that undo it. §4.3.
 *
 * ── Why approving and unlocking sit behind a different grant ──────────────
 * The whole value of the step is that the person who keyed the marks is not the
 * person who signs them off. `canEdit` keys; `canApprove` reviews. A user who
 * holds both sees both, which is the small school's reality and is fine — what
 * is not fine is a screen that never asked.
 *
 * ── Why an unlock demands a reason ────────────────────────────────────────
 * §4.3 says the unlock is logged. A log entry with no cause is the row an audit
 * asks about and nobody can answer, so the reason is required rather than
 * offered.
 *
 * ── The two different locks, and why BOTH are answered here ───────────────
 * A grid can refuse a keystroke for two unrelated reasons, and 0105's trigger
 * checks them in this order:
 *
 *   1. the ASSESSMENT is `locked` or `published` — nothing in it may move;
 *   2. this BATCH is `approved` or `locked` — this subject-section is frozen.
 *
 * Only the second had a button. A school that locked the assessment — which is
 * what the publish screen tells them to do before releasing anything — then
 * found the grid read-only with an Unlock button that unlocked the batch and
 * changed nothing, because the exam-level refusal was still standing and lives
 * on a different screen. Re-open is here now, behind the same `approve` grant
 * `setExamStatus` already demands of it, and the two are labelled so they
 * cannot be mistaken for each other.
 *
 * ── Why "submitted" says where it went ────────────────────────────────────
 * It used to say "With the class teacher or exam coordinator for checking" and
 * stop. There was no such place to look, so the sentence described a queue that
 * did not exist. It links to `/exams/approvals` now, which is that queue.
 */
export function MarksWorkflowBar({
  subjectMapId,
  sectionId,
  status,
  reviewNote,
  canEdit,
  canApprove,
  examId,
  examStatus,
  approvalMode = 'none',
  unsaved = 0,
}: {
  subjectMapId: string;
  sectionId: string | null;
  status: ExamBatchStatus;
  reviewNote: string | null;
  canEdit: boolean;
  canApprove: boolean;
  /** Absent on a caller that has not been given the assessment — see below. */
  examId?: string;
  examStatus?: string;
  /** 0563. `none` — the default — draws no workflow at all. */
  approvalMode?: ExamApprovalMode;
  /**
   * Boxes changed and not yet saved, from the grid above.
   *
   * Submit used to be offered regardless. It does not save — it moves the
   * batch to `submitted` — so a teacher who keyed a column and pressed Submit
   * sent an empty sheet for approval and had their own typing frozen out from
   * under them by the batch lock. The bar could not even tell there was a
   * draft: the two components are siblings and nothing passed between them.
   */
  unsaved?: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<'send_back' | 'unlock' | null>(null);
  const [note, setNote] = useState('');

  const target = { subject_map_id: subjectMapId, section_id: sectionId };
  const frozen = status === 'approved' || status === 'locked';
  const examClosed = examStatus === 'locked' || examStatus === 'published';
  /**
   * 0563. A school running `none` has said there is no signing step, so the bar
   * shows the state and offers nothing — no Submit, no Approve. The one act
   * that survives is Unlock, because a batch approved BEFORE the school turned
   * approval off is still frozen by 0105's trigger and somebody has to be able
   * to free it.
   */
  const workflow = approvalIsOn(approvalMode);
  /**
   * Nothing may be signed for an assessment nobody may key.
   *
   * `submitMarks` has no such check, so Submit was offered on a DRAFT
   * assessment — where every box in the grid is disabled — and it succeeded,
   * moving an empty batch to `submitted` and freezing it. The approver then
   * had a queue entry for a sheet with no marks on it, and the teacher could
   * not key it even after the assessment was opened.
   */
  const examNotOpen = examStatus !== undefined && examStatus !== 'open';

  /**
   * Why the grid below is read-only, when it is — in one sentence, first.
   *
   * ── The contradiction this ends ───────────────────────────────────────────
   * Two unrelated things in this module are called "draft". A BATCH is draft
   * while it is being keyed, and `EXAM_BATCH_STATUS_HINTS.draft` says so:
   * "Being keyed in. Marks can still be changed." An ASSESSMENT is draft
   * before it has been opened for entry, and in that state the grid disables
   * every box in it.
   *
   * Both were on screen at once — measured on DEMO: thirteen children, twenty
   * six boxes, every one `disabled`, under a banner promising the marks could
   * still be changed. Nothing anywhere said "open the assessment first". A
   * teacher's only reading is that the page is broken.
   *
   * So the blocking reason is said first, in the bar's own voice, and the
   * batch's hint is kept for when nothing is blocking.
   */
  const blocked =
    examStatus === 'draft'
      ? 'This assessment has not been opened for marks yet, so every box below is closed. Open it for mark entry and the grid comes alive.'
      : examStatus === 'locked'
        ? 'Mark entry is locked for this assessment. Re-open it to change anything.'
        : examStatus === 'published'
          ? 'Results are final for this assessment, so the marks are frozen.'
          : frozen
            ? null
            : !canEdit
              ? 'You can read these marks but not key them.'
              : null;

  const run = (work: () => Promise<{ ok: boolean; error?: string } | unknown>, message: string) =>
    start(async () => {
      const result = (await work()) as Parameters<typeof toastResult>[0];
      const done = toastResult(result, message);
      if (done) {
        setDialog(null);
        setNote('');
        router.refresh();
      }
    });

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface/60 p-3 text-sm">
        <span className={cn('rounded-md px-2 py-1 text-xs font-medium', TONE[status])}>
          {EXAM_BATCH_STATUS_LABELS[status]}
        </span>
        {/*
          0563 — the canned hint for `submitted` reads "With the class teacher or
          exam coordinator for checking", which was written when the workflow had
          no destination and no routing. Now that the school has SAID which of
          those two it is, printing both beside the answer contradicts it. So the
          hint stands for every other state and the link speaks for this one.
        */}
        {blocked ? (
          <span className="font-medium text-warning-strong">{blocked}</span>
        ) : (
          !(status === 'submitted' && workflow) && (
            <span className="text-muted-foreground">{EXAM_BATCH_STATUS_HINTS[status]}</span>
          )
        )}

        {status === 'submitted' && (
          <Link href="/exams/approvals" className="text-xs underline">
            {workflow
              ? `With ${EXAM_APPROVAL_MODE_LABELS[approvalMode].toLowerCase()} — see it in Mark approvals`
              : 'See it in Mark approvals'}
          </Link>
        )}

        {/*
          Said only where it changes what the buttons do. A school running no
          approval should not be reminded of a workflow it switched off on every
          grid it opens — but a DRAFT batch with no Submit button beside it is a
          missing button until somebody says why.
        */}
        {!workflow && status === 'draft' && !blocked && (
          <span className="text-xs text-muted-foreground">
            This school keys and saves — no approval step.{' '}
            <Link href="/settings/exam-approval" className="underline underline-offset-2">
              Turn approval on
            </Link>
          </span>
        )}

        {status === 'sent_back' && reviewNote && (
          <Badge variant="outline" className="max-w-full whitespace-normal text-left">
            {reviewNote}
          </Badge>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {workflow &&
            canEdit &&
            !examClosed &&
            !examNotOpen &&
            (status === 'draft' || status === 'sent_back') && (
              <Button
                size="sm"
                variant="outline"
                disabled={pending || (unsaved ?? 0) > 0}
                title={
                  (unsaved ?? 0) > 0
                    ? `Save your ${unsaved} unsaved mark${unsaved === 1 ? '' : 's'} first — submitting freezes the sheet as it stands on the server.`
                    : undefined
                }
                onClick={() => run(() => submitMarks(target), 'Sent for approval.')}
              >
                {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                {(unsaved ?? 0) > 0 ? 'Save before submitting' : 'Submit for approval'}
              </Button>
            )}

          {workflow && canApprove && !examClosed && status === 'submitted' && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => setDialog('send_back')}
              >
                Send back
              </Button>
              <Button
                size="sm"
                disabled={pending}
                onClick={() =>
                  run(() => reviewMarks({ ...target, approve: true, note: '' }), 'Marks approved.')
                }
              >
                {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                Approve and lock
              </Button>
            </>
          )}

          {canApprove && frozen && !examClosed && (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setDialog('unlock')}>
              <LockOpen className="mr-1.5 size-3.5" />
              Unlock these marks
            </Button>
          )}
        </div>
      </div>

      {/*
        The assessment-level refusal, said plainly and answered in place.

        Drawn as its own band rather than folded into the row above because it
        OUTRANKS everything there: while the assessment is closed, neither
        submitting nor unlocking the batch will make a single cell editable, and
        a bar that went on offering those buttons is the screen that sent people
        looking for a bug in mark entry.
      */}
      {examClosed && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
          <span className="font-medium">
            Entry is closed for this assessment
          </span>
          <span className="text-muted-foreground">
            {examStatus === 'published'
              ? 'Results have been released. Marks can be read, not changed — unlocking one subject will not re-open them.'
              : 'The assessment is locked. Marks can be read, not changed — unlocking one subject will not re-open them.'}
          </span>
          {canApprove && examId && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              disabled={pending}
              onClick={() =>
                run(
                  () => setExamStatus({ id: examId, status: 'open' }),
                  'Entry re-opened for this assessment.',
                )
              }
            >
              {pending ? (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              ) : (
                <RotateCcw className="mr-1.5 size-3.5" />
              )}
              Re-open entry
            </Button>
          )}
        </div>
      )}

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{dialog === 'unlock' ? 'Unlock these marks' : 'Send back for correction'}</DialogTitle>
            <DialogDescription>
              {dialog === 'unlock'
                ? 'The marks become editable again, and this is recorded against your name in the audit trail. The teacher who submitted them is told.'
                : 'The teacher gets the marks back with your remark attached, and is told.'}
            </DialogDescription>
          </DialogHeader>

          <Textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            placeholder={
              dialog === 'unlock'
                ? 'Why are these being unlocked?'
                : 'What needs correcting?'
            }
          />

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending || (dialog === 'unlock' && note.trim().length < 3)}
              onClick={() =>
                dialog === 'unlock'
                  ? run(() => unlockMarks({ ...target, reason: note }), 'Marks unlocked.')
                  : run(
                      () => reviewMarks({ ...target, approve: false, note }),
                      'Sent back to the teacher.',
                    )
              }
            >
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              {dialog === 'unlock' ? 'Unlock' : 'Send back'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
