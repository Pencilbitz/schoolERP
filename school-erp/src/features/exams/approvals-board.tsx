'use client';

import { CheckCheck, ClipboardCheck, Loader2, LockOpen, PenLine, Undo2 } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Figure, Meter, Tickable } from '@/components/shared/board-atoms';
import { EmptyState } from '@/components/shared/states';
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
import type { ApprovalRow } from '@/features/exams/approvals';
import { reviewMarks, reviewMarksBulk, unlockMarks } from '@/features/exams/marks-actions';
import { EXAM_BATCH_STATUS_LABELS } from '@/features/exams/marks-schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import {
  EXAM_APPROVAL_MODE_LABELS,
  approvalIsOn,
} from '@/features/exams/approval-settings';

import type { ExamApprovalMode, ExamBatchStatus } from '@/types/database';

/**
 * The approval queue — one screen where everything waiting on a signature is
 * visible, and where signing it off is one click from seeing it.
 *
 * ── Why the tabs are state rather than the URL ────────────────────────────
 * The reviewer's selection has to survive a tab change: approving eleven of the
 * fourteen in Awaiting, then flipping to Sent back to check a remark, then
 * flipping back, is the actual shape of the work. A URL-driven tab would
 * remount the list and drop the ticks — and `url-driven-tabs-revert-the-click`
 * is the other half of that lesson.
 *
 * ── Why "Approve" is offered on `sent_back` too ───────────────────────────
 * A batch that was returned and then corrected is submitted again by the
 * teacher, which is the ordinary path. But a reviewer who sent something back
 * by mistake has, until now, no way to take it back — the teacher has to
 * re-submit before the Approve button reappears. Offering it here on the
 * returned row is the undo that act never had.
 */

const TONE: Record<ExamBatchStatus, string> = {
  draft: 'bg-muted text-muted-foreground',
  submitted: 'bg-primary/10 text-primary-strong',
  sent_back: 'bg-warning/15 text-warning-strong',
  approved: 'bg-success-subtle text-success-strong',
  locked: 'bg-success-subtle text-success-strong',
};

type Tab = 'submitted' | 'sent_back' | 'signed' | 'draft';

const TABS: { key: Tab; label: string; statuses: ExamBatchStatus[] }[] = [
  { key: 'submitted', label: 'Awaiting approval', statuses: ['submitted'] },
  { key: 'sent_back', label: 'Sent back', statuses: ['sent_back'] },
  { key: 'signed', label: 'Approved & locked', statuses: ['approved', 'locked'] },
  { key: 'draft', label: 'Still being keyed', statuses: ['draft'] },
];

export function ApprovalsBoard({
  rows,
  counts,
  canApprove,
  mode,
}: {
  rows: ApprovalRow[];
  counts: Record<ExamBatchStatus, number>;
  canApprove: boolean;
  mode: ExamApprovalMode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [tab, setTab] = useState<Tab>(
    counts.submitted > 0 ? 'submitted' : counts.sent_back > 0 ? 'sent_back' : 'signed',
  );
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<
    | { mode: 'send_back'; rows: ApprovalRow[] }
    | { mode: 'unlock'; rows: ApprovalRow[] }
    | null
  >(null);
  const [note, setNote] = useState('');

  const shown = useMemo(() => {
    const statuses = TABS.find((entry) => entry.key === tab)?.statuses ?? [];
    return rows.filter((row) => statuses.includes(row.status));
  }, [rows, tab]);

  const keyOf = (row: ApprovalRow) => `${row.subjectMapId}:${row.sectionId ?? ''}`;

  /*
    Only what is BOTH ticked and on screen. A reviewer who ticks six in Awaiting
    and then opens the Draft tab must not press "Approve selected" and find it
    acted on rows the tab in front of them never showed.
  */
  const selected = shown.filter((row) => ticked.has(keyOf(row)));

  /**
   * 0563 — the grant is the floor, the school's routing is the answer. Under
   * `class_teacher` the Approve button belongs on one person's rows, not on
   * everybody's, and a button the server would refuse is worse than no button.
   */
  const maySign = (row: ApprovalRow) => canApprove && approvalIsOn(mode) && row.mine;

  const run = (
    work: () => Promise<{ ok: boolean; error?: string } | unknown>,
    message: string,
  ) =>
    start(async () => {
      const result = (await work()) as Parameters<typeof toastResult>[0];
      if (toastResult(result, message)) {
        setDialog(null);
        setNote('');
        setTicked(new Set());
        router.refresh();
      }
    });

  const targets = (list: ApprovalRow[]) =>
    list.map((row) => ({ subject_map_id: row.subjectMapId, section_id: row.sectionId }));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
        <Figure
          icon={ClipboardCheck}
          tone={counts.submitted > 0 ? 'warning' : 'neutral'}
          value={counts.submitted}
          label="Awaiting approval"
          hint={
            approvalIsOn(mode)
              ? `Signed off by: ${EXAM_APPROVAL_MODE_LABELS[mode].toLowerCase()}`
              : 'No approval step — nothing can be waiting'
          }
        />
        <Figure
          icon={Undo2}
          tone={counts.sent_back > 0 ? 'info' : 'neutral'}
          value={counts.sent_back}
          label="Sent back"
          hint="Returned to the teacher for correction"
        />
        <Figure
          icon={CheckCheck}
          tone="success"
          value={counts.approved + counts.locked}
          label="Approved & locked"
          hint="Approved, and locked until someone unlocks them"
        />
        <Figure
          icon={PenLine}
          tone="neutral"
          value={counts.draft}
          label="Still being keyed"
          hint="Started, not yet submitted"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-card border border-card-border bg-card p-1 shadow-[var(--card-shadow)]">
        {TABS.map((entry) => {
          const count = entry.statuses.reduce((sum, status) => sum + (counts[status] ?? 0), 0);
          const current = entry.key === tab;
          return (
            <button
              key={entry.key}
              type="button"
              onClick={() => setTab(entry.key)}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors',
                current
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <span className="font-medium">{entry.label}</span>
              <span
                className={cn(
                  'flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums',
                  current ? 'bg-white text-emerald-700' : 'bg-muted text-muted-foreground',
                )}
              >
                {count}
              </span>
            </button>
          );
        })}

        {selected.length > 0 && selected.every(maySign) && (
          <div className="ml-auto flex items-center gap-2 pr-1">
            <span className="text-xs text-muted-foreground">{selected.length} selected</span>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => setDialog({ mode: 'send_back', rows: selected })}
            >
              Send back
            </Button>
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                run(
                  () =>
                    reviewMarksBulk({ targets: targets(selected), approve: true, note: '' }),
                  `${selected.length} batch${selected.length === 1 ? '' : 'es'} approved.`,
                )
              }
            >
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Approve selected
            </Button>
          </div>
        )}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title={
            tab === 'submitted'
              ? 'Nothing is waiting for approval'
              : tab === 'sent_back'
                ? 'Nothing has been sent back'
                : tab === 'draft'
                  ? 'Nothing is part-keyed'
                  : 'Nothing has been signed off yet'
          }
          description={
            tab === 'submitted'
              ? 'When a teacher presses “Submit for approval” on the mark grid, the subject appears here. Everybody who may sign it off is told.'
              : 'Switch tabs to see the rest of the session’s mark batches.'
          }
          action={
            <Link href="/exams/marks" className="text-sm underline">
              Open mark entry
            </Link>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Class &amp; subject</th>
                  <th className="px-3 py-2 font-medium">Assessment</th>
                  <th className="px-3 py-2 font-medium">Keyed</th>
                  <th className="px-3 py-2 font-medium">State</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const key = keyOf(row);
                  const on = ticked.has(key);
                  const actionable =
                    maySign(row) && (row.status === 'submitted' || row.status === 'sent_back');
                  const frozen = row.status === 'approved' || row.status === 'locked';
                  return (
                    <tr key={key} className="border-t border-border align-top">
                      <td className="px-3 py-2">
                        {actionable ? (
                          <Tickable
                            on={on}
                            onToggle={() =>
                              setTicked((current) => {
                                const next = new Set(current);
                                if (next.has(key)) next.delete(key);
                                else next.add(key);
                                return next;
                              })
                            }
                            className="-ml-2"
                          >
                            <span className="min-w-0">
                              <span className="block font-medium">{row.classLabel}</span>
                              <span className="block text-xs text-muted-foreground">
                                {row.subjectName}
                              </span>
                            </span>
                          </Tickable>
                        ) : (
                          <div>
                            <p className="font-medium">{row.classLabel}</p>
                            <p className="text-xs text-muted-foreground">{row.subjectName}</p>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <p>{row.examName}</p>
                        {row.examStatus !== 'open' && (
                          <p className="text-xs text-muted-foreground">
                            Entry is {row.examStatus === 'draft' ? 'not open yet' : 'closed'}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 w-40">
                        <span className="tabular-nums">
                          {row.keyed} of {row.roll}
                        </span>
                        <Meter done={row.keyed} total={row.roll} className="mt-1" />
                        {row.keyed < row.roll && (
                          <span className="text-xs text-warning-strong">
                            {row.roll - row.keyed} not keyed
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={cn(
                            'rounded-md px-2 py-1 text-xs font-medium',
                            TONE[row.status],
                          )}
                        >
                          {EXAM_BATCH_STATUS_LABELS[row.status]}
                        </span>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {row.status === 'submitted' && row.submittedBy
                            ? `${row.submittedBy} · ${formatDateTime(row.submittedAt)}`
                            : row.status === 'sent_back' && row.reviewedBy
                              ? `${row.reviewedBy} · ${formatDateTime(row.reviewedAt)}`
                              : frozen && row.reviewedBy
                                ? `${row.reviewedBy} · ${formatDateTime(row.reviewedAt)}`
                                : row.status === 'draft' && row.unlockReason
                                  ? `Unlocked: ${row.unlockReason}`
                                  : ''}
                        </p>
                        {row.status === 'submitted' && row.waitingOn && !row.mine && (
                          <p className="text-xs text-muted-foreground">
                            Waiting on {row.waitingOn}
                          </p>
                        )}
                        {row.reviewNote && row.status === 'sent_back' && (
                          <Badge
                            variant="outline"
                            className="mt-1 max-w-full whitespace-normal text-left"
                          >
                            {row.reviewNote}
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap justify-end gap-2">
                          <Link
                            href={row.marksHref}
                            className="inline-flex h-8 items-center rounded-md border border-input px-2.5 text-xs font-medium hover:bg-muted"
                          >
                            Open marks
                          </Link>

                          {actionable && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={pending}
                                onClick={() => setDialog({ mode: 'send_back', rows: [row] })}
                              >
                                Send back
                              </Button>
                              <Button
                                size="sm"
                                disabled={pending}
                                onClick={() =>
                                  run(
                                    () =>
                                      reviewMarks({
                                        subject_map_id: row.subjectMapId,
                                        section_id: row.sectionId,
                                        approve: true,
                                        note: '',
                                      }),
                                    'Marks approved and locked.',
                                  )
                                }
                              >
                                {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                                Approve
                              </Button>
                            </>
                          )}

                          {canApprove && frozen && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={pending}
                              onClick={() => setDialog({ mode: 'unlock', rows: [row] })}
                            >
                              <LockOpen className="mr-1.5 size-3.5" />
                              Unlock
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialog?.mode === 'unlock'
                ? 'Unlock these marks'
                : `Send back ${dialog?.rows.length === 1 ? 'these marks' : `${dialog?.rows.length} batches`}`}
            </DialogTitle>
            <DialogDescription>
              {dialog?.mode === 'unlock'
                ? 'The marks become editable again, and this is recorded against your name in the audit trail. The teacher who submitted them is told.'
                : 'The teacher gets the marks back with your remark attached, and is told.'}
            </DialogDescription>
          </DialogHeader>

          <Textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            placeholder={
              dialog?.mode === 'unlock' ? 'Why are these being unlocked?' : 'What needs correcting?'
            }
          />

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending || (dialog?.mode === 'unlock' && note.trim().length < 3)}
              onClick={() => {
                if (!dialog) return;
                if (dialog.mode === 'unlock') {
                  const row = dialog.rows[0];
                  run(
                    () =>
                      unlockMarks({
                        subject_map_id: row.subjectMapId,
                        section_id: row.sectionId,
                        reason: note,
                      }),
                    'Marks unlocked.',
                  );
                  return;
                }
                run(
                  () =>
                    reviewMarksBulk({
                      targets: targets(dialog.rows),
                      approve: false,
                      note,
                    }),
                  'Sent back to the teacher.',
                );
              }}
            >
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              {dialog?.mode === 'unlock' ? 'Unlock' : 'Send back'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
