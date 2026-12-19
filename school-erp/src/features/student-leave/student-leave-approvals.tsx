'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { CalendarClock, Check, Loader2, MessageSquareText, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { decideStudentLeaveRequest } from '@/features/student-leave/actions';
import type { LeaveDocument } from '@/features/leave/attachments';
import { LeaveDocumentRows } from '@/features/leave/leave-documents';
import { dayCount, leaveDateRange } from '@/features/student-leave/leave-display';
import type { StudentLeaveRequestWithNames } from '@/features/student-leave/queries';
import { useTransition } from '@/hooks/use-transition';
import { formatRelative } from '@/lib/format';
import { toastResult } from '@/lib/forms';

/**
 * Approving here also marks the attendance register — see `decide_student_leave`
 * (0093) — so the teacher deciding does not need a separate step to keep the
 * two in step.
 */
export function StudentLeaveApprovals({
  rows,
  documents = {},
}: {
  rows: StudentLeaveRequestWithNames[];
  /**
   * The papers on each request, keyed by request id (0593).
   *
   * On the queue itself rather than behind a click: a doctor's certificate is
   * usually the whole basis of the decision, and a queue that hides it is a
   * queue decided without it. Read-only — 0593 gives an approver no delete and
   * no insert.
   */
  documents?: Record<string, LeaveDocument[]>;
}) {
  const router = useRouter();
  const [deciding, setDeciding] = useState<{
    row: StudentLeaveRequestWithNames;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [note, setNote] = useState('');
  const [pending, startTransition] = useTransition();

  function open(row: StudentLeaveRequestWithNames, decision: 'approved' | 'rejected') {
    setDeciding({ row, decision });
    setNote('');
  }

  function submit() {
    if (!deciding) return;
    startTransition(async () => {
      const result = await decideStudentLeaveRequest({
        id: deciding.row.id,
        decision: deciding.decision,
        note: note.trim(),
      });
      const done = toastResult(
        result,
        deciding.decision === 'approved'
          ? 'Approved. Attendance marked as leave for those dates.'
          : 'Request refused.',
      );
      if (done !== undefined) {
        setDeciding(null);
        router.refresh();
      }
    });
  }

  if (rows.length === 0) return null;

  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table className="min-w-[40rem]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Student</TableHead>
              <TableHead>Leave</TableHead>
              <TableHead>Dates</TableHead>
              <TableHead className="hidden xl:table-cell">Reason</TableHead>
              <TableHead className="w-52 text-right">Decision</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} className="align-top">
                <TableCell className="py-3">
                  <p className="font-medium">{row.student_name}</p>
                  {row.student_class && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{row.student_class}</p>
                  )}
                </TableCell>

                <TableCell className="py-3 whitespace-nowrap">
                  <p>{row.leave_type}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Applied {formatRelative(row.created_at)}
                  </p>
                </TableCell>

                <TableCell className="py-3">
                  <p className="flex items-center gap-1.5 whitespace-nowrap">
                    <CalendarClock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    {leaveDateRange(row.start_date, row.end_date)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{dayCount(row.days)}</p>
                </TableCell>

                {/* `TableCell` is `whitespace-nowrap` and the text inherits it, so the
                    reason also needs `whitespace-normal` or it never wraps at all.
                    The cap is on a block INSIDE the cell: `max-width` on a table cell
                    is ignored, so the reason used to run out on one line, stretch
                    the table past the screen and slide under the buttons. */}
                <TableCell className="hidden py-3 xl:table-cell">
                  {row.reason ? (
                    <p className="max-w-64 text-sm break-words whitespace-normal text-muted-foreground">
                      {row.reason}
                    </p>
                  ) : (
                    <span className="text-sm text-muted-foreground">—</span>
                  )}
                </TableCell>

                <TableCell className="py-3">
                  <div className="flex justify-end gap-2 whitespace-nowrap">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => open(row, 'rejected')}
                      disabled={pending}
                    >
                      <X className="size-4" aria-hidden />
                      Refuse
                    </Button>
                    <Button size="sm" onClick={() => open(row, 'approved')} disabled={pending}>
                      <Check className="size-4" aria-hidden />
                      Approve
                    </Button>
                  </div>

                  {/* The reason is the whole point of the row, so it moves under
                      the buttons rather than disappearing on a narrow screen. */}
                  {row.reason && (
                    <p className="mt-2 ml-auto max-w-64 text-left text-xs break-words whitespace-normal text-muted-foreground xl:hidden">
                      {row.reason}
                    </p>
                  )}

                  {(documents[row.id]?.length ?? 0) > 0 && (
                    <div className="mt-2">
                      <LeaveDocumentRows documents={documents[row.id]!} surface="staff" />
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={deciding !== null} onOpenChange={(next) => !next && setDeciding(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {deciding?.decision === 'approved' ? 'Approve this leave' : 'Refuse this leave'}
            </DialogTitle>
            <DialogDescription>
              {deciding && (
                <>
                  {deciding.row.student_name}
                  {deciding.row.student_class ? ` (${deciding.row.student_class})` : ''} ·{' '}
                  {deciding.row.leave_type} ·{' '}
                  {leaveDateRange(deciding.row.start_date, deciding.row.end_date)} ·{' '}
                  {dayCount(deciding.row.days)}
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {deciding?.row.reason && (
            <p className="rounded-md bg-muted/60 px-3 py-2 text-sm">
              <span className="font-medium">Reason given: </span>
              {deciding.row.reason}
            </p>
          )}

          {deciding?.decision === 'approved' && (
            <p className="rounded-md bg-info-subtle px-3 py-2 text-sm text-info-strong">
              Attendance for these dates will be marked as leave.
            </p>
          )}

          <div className="grid gap-2">
            {/* A refusal must say why; an approval need not.
                The label used to read "optional" for both, which is what let a
                refusal reach a family as the bare word "Not approved" — the
                staff-leave dialog has said "Reason for refusing" since 0162,
                and the phone has demanded one on a child's leave too. The
                schema now refines it, so an optional-looking field would just
                turn the first refusal into a surprise error. */}
            <Label htmlFor="student-decision-note" className="flex items-center gap-1.5">
              <MessageSquareText className="size-3.5" aria-hidden />
              {deciding?.decision === 'rejected'
                ? 'Why it is refused'
                : 'Note for the family (optional)'}
            </Label>
            <Textarea
              id="student-decision-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              maxLength={300}
              placeholder={
                deciding?.decision === 'approved'
                  ? 'Noted, get well soon.'
                  : 'This clashes with the unit test — please apply for a different week.'
              }
            />
            <p className="text-xs text-muted-foreground">
              The family sees this on their leave screen.
              {deciding?.decision === 'rejected' &&
                ' A refusal with no reason on it comes back to the office as a phone call.'}
            </p>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeciding(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              onClick={submit}
              disabled={pending || (deciding?.decision === 'rejected' && note.trim() === '')}
              variant={deciding?.decision === 'rejected' ? 'destructive' : 'default'}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {deciding?.decision === 'approved' ? 'Approve' : 'Refuse'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
