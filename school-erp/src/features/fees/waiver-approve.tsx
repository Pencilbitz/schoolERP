'use client';

import { Check, X } from '@/components/icon-set';
import { useState } from 'react';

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
import { Textarea } from '@/components/ui/textarea';
import { decideWaiver } from '@/features/fees/actions';
import { ApprovalChainCell, type ChainView } from '@/features/fees/approval-chain-cell';
import { OWN_REQUEST_DEADLOCK, OWN_REQUEST_REFUSAL } from '@/features/fees/approval-policy';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import type { WaiverKind } from '@/types/database';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** The floor the audit wrapper and the database both hold to. Restated so the form can say it. */
const MIN_REASON = 10;

export interface PendingWaiver {
  id: string;
  studentName: string;
  admissionNo: string | null;
  className: string | null;
  headName: string;
  instalmentName: string;
  /** Fee money, or the penalty computed on it (0178). */
  kind: WaiverKind;
  amount: number;
  /**
   * What still stands on that line right now — the fee, or the penalty, matching
   * `kind`.
   *
   * Shown because it is the number the approver is actually deciding about, and
   * it can have moved since the request was made: a parent may have paid in
   * between, and a late fee GROWS while the request sits in this queue.
   * `decideWaiver` re-checks it server-side and refuses an approval that would
   * drive the line negative, so this is a warning rather than the enforcement.
   */
  outstanding: number;
  reason: string;
  requestedOn: string;
  requestedBy: string | null;
  /**
   * True when the person reading the queue is the one who raised it.
   *
   * Settled on the server against the requester's id — the queue carries the
   * requester's NAME for display, and two members of staff sharing a name is
   * common enough that comparing the rendered string would bar the wrong
   * person from a decision and let the right one through.
   */
  ownRequest: boolean;
  /**
   * The signatures this amount calls for, and how far along they are.
   *
   * Null when the request is not banded — a school with no bands, or a request
   * raised before 0272 — which is decided in one act exactly as it always was.
   */
  chain: ChainView | null;
}

/**
 * The waiver approval queue.
 *
 * ── Why this is a separate screen from the concession queue ────────────────
 * They look alike and they are not the same decision. A concession applies a
 * published rule to a category of child; a waiver forgives one family's
 * existing debt. The person who may do the first is often not the person who
 * should do the second, and putting them in one list invites clearing both with
 * the same attention.
 *
 * ── Why the outstanding figure is on every row ─────────────────────────────
 * A waiver is only meaningful against what is still owed. An approver looking
 * at "₹5,000" cannot tell whether that clears the line, part of it, or more
 * than remains — and the last case is the one that silently creates a credit
 * balance. Showing both makes the comparison the default rather than an extra
 * click.
 */
export function WaiverApprove({
  rows,
  canApprove,
  fourEyes,
}: {
  rows: PendingWaiver[];
  canApprove: boolean;
  /**
   * Whether the school forbids deciding your own request.
   *
   * The `approve` grant is not the whole question: somebody who may both raise
   * a write-off and approve one is, on their own row, one signature wearing two
   * hats, and `decideWaiver` refuses it. Until this prop the queue did not
   * know, so it offered Approve on the row you raised and the refusal arrived
   * as a toast after a ten-character reason had been typed.
   *
   * Passed rather than assumed: a school small enough that one person genuinely
   * is both the clerk and the authority may turn the rule off, and a screen
   * that hid the buttons regardless would be stricter than the school's policy.
   */
  fourEyes: boolean;
}) {
  const [deciding, setDeciding] = useState<{
    row: PendingWaiver;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [remark, setRemark] = useState('');
  const [pending, startTransition] = useTransition();

  const short = remark.trim().length < MIN_REASON;

  function open(row: PendingWaiver, decision: 'approved' | 'rejected') {
    setDeciding({ row, decision });
    setRemark('');
  }

  function submit() {
    if (!deciding || short) return;
    startTransition(async () => {
      const result = await decideWaiver({
        id: deciding.row.id,
        decision: deciding.decision,
        remark: remark.trim(),
      });
      const done = toastResult(
        result,
        deciding.decision === 'approved' ? 'Waiver approved.' : 'Waiver refused.',
      );
      if (done) setDeciding(null);
    });
  }

  /**
   * Is this signature the last one?
   *
   * Derived once and read by the title, the description and the button, because
   * three independent recalculations of "is this the act that moves the money"
   * is three chances for the dialog to say two different things about one click.
   */
  const chain = deciding?.row.chain ?? null;
  const midChain = Boolean(chain && chain.total > 0 && chain.signed + 1 < chain.total);

  return (
    <>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              <th>Student</th>
              <th>What is being written off</th>
              <th className="w-32  text-right font-medium">Waiver</th>
              <th className="w-32  text-right font-medium">Outstanding</th>
              <th className="w-40">Requested</th>
              <th className="w-48">Signatures</th>
              {canApprove && (
                <th className="w-52">
                  <span className="sr-only">Decision</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="px-4 py-3 align-top">
                  <p className="font-medium">{row.studentName}</p>
                  <p className="text-xs text-muted-foreground">
                    {[row.admissionNo, row.className].filter(Boolean).join(' · ') || '—'}
                  </p>
                </td>
                <td className="px-4 py-3 align-top">
                  <p className="flex flex-wrap items-center gap-1.5 font-medium">
                    {row.headName} — {row.instalmentName}
                    {/* A ₹120 row read as a fee waiver looks like a clerical
                        slip. It is a penalty, and the approver is deciding
                        against a figure that is still climbing. */}
                    {row.kind === 'fine' && (
                      <span className="rounded-sm bg-warning-subtle px-1.5 py-0.5 text-[0.65rem] font-semibold tracking-wide text-warning-strong uppercase">
                        Late fee
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{row.reason}</p>
                </td>
                <td className="px-4 py-3 text-right align-top font-semibold tabular-nums">
                  {formatCurrency(row.amount)}
                </td>
                <td className="px-4 py-3 text-right align-top tabular-nums">
                  <span
                    className={
                      row.amount > row.outstanding ? 'font-semibold text-destructive' : undefined
                    }
                  >
                    {formatCurrency(row.outstanding)}
                  </span>
                  {row.amount > row.outstanding && (
                    // Said on the row rather than saved for the failed submit:
                    // the approver should see the problem before deciding, not
                    // after being refused.
                    <p className="mt-0.5 text-xs text-destructive">
                      More than is still owed
                    </p>
                  )}
                </td>
                <td className="px-4 py-3 align-top text-xs text-muted-foreground">
                  <p>{formatDate(row.requestedOn)}</p>
                  {row.requestedBy && <p>{row.requestedBy}</p>}
                </td>
                <td className="px-4 py-3 align-top">
                  <ApprovalChainCell chain={row.chain} />
                </td>
                {canApprove && (
                  <td className="px-4 py-3 align-top">
                    {/*
                      A banded request is only actionable by the person its next
                      step names. Showing the buttons to everybody else would be
                      offering a decision the server refuses — so the row says
                      who it is with instead, which is the thing the reader
                      actually wanted to know.
                    */}
                    {row.chain && row.chain.total > 0 && !row.chain.yours ? (
                      <p className="text-end text-xs text-muted-foreground">
                        {row.chain.waitingOn
                          ? `Waiting on ${row.chain.waitingOn}`
                          : 'Fully signed — reload'}
                      </p>
                    ) : row.ownRequest && fourEyes ? (
                      /*
                        Their own, at a school that forbids deciding it. Said
                        rather than left blank — the person who raised it is
                        exactly the one who needs to know why the buttons are
                        gone, and an empty cell reads as a permissions fault
                        they go looking for an administrator about.

                        Reached here with `chain.yours`, the band names THEM as
                        this step's approver, so no colleague can sign it
                        either; "somebody else has to decide it" would send
                        them to wait for a person who cannot exist.
                      */
                      <p
                        className={cn(
                          'text-end text-xs',
                          row.chain?.yours ? 'text-warning-strong' : 'text-muted-foreground',
                        )}
                      >
                        {row.chain?.yours ? OWN_REQUEST_DEADLOCK : OWN_REQUEST_REFUSAL}
                      </p>
                    ) : (
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => open(row, 'rejected')}>
                          <X className="size-3.5" aria-hidden />
                          Refuse
                        </Button>
                        <Button size="sm" onClick={() => open(row, 'approved')}>
                          <Check className="size-3.5" aria-hidden />
                          {row.chain && row.chain.total > 1 ? 'Sign' : 'Approve'}
                        </Button>
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={deciding !== null} onOpenChange={(next) => !next && setDeciding(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {deciding?.decision !== 'approved'
                ? 'Refuse this waiver'
                : midChain
                  ? 'Add your signature'
                  : 'Approve this waiver'}
            </DialogTitle>
            <DialogDescription>
              {deciding?.decision !== 'approved'
                ? 'The request stays on record with your reason, which the family may be told. A refusal at any step ends the request — it does not pass to the next signatory.'
                : midChain && chain
                  ? // Not yet. Promising the due will drop when two more people
                    // still have to sign would be the screen telling the
                    // approver something the database will not do.
                    `Your signature is step ${chain.signed + 1} of ${chain.total}. Nothing comes off ${deciding.row.studentName}'s dues until the rest have signed too — but your agreement is recorded permanently against your name.`
                  : `${formatCurrency(deciding?.row.amount ?? 0)} will stop being owed by ${deciding?.row.studentName}. This is recorded permanently against your name.`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="waiver-remark">Reason</Label>
            <Textarea
              id="waiver-remark"
              value={remark}
              onChange={(event) => setRemark(event.target.value)}
              rows={3}
              placeholder={
                deciding?.decision === 'approved'
                  ? 'Agreed by the trustees on 12 March.'
                  : 'Why the school is not writing this off.'
              }
            />
            {short && (
              <p className="text-xs text-muted-foreground">
                At least {MIN_REASON} characters — this is recorded permanently.
              </p>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDeciding(null)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={short || pending}>
              {deciding?.decision !== 'approved'
                ? 'Refuse waiver'
                : midChain
                  ? 'Sign and pass on'
                  : 'Approve waiver'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
