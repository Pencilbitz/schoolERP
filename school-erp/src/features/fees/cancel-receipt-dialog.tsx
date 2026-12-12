'use client';

import { Ban, Loader2, Undo2 } from '@/components/icon-set';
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
import { bounceReceipt, cancelFeeReceipt } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { toast } from 'sonner';

/** The audit wrapper's own floor, restated so the form can mark the field. */
const MIN_REASON = 10;

/**
 * Cancelling a receipt, or recording that the bank returned the cheque.
 *
 * ── Why one dialog does both ───────────────────────────────────────────────
 * The effect on the books is identical — the money stops counting, the number
 * stays used, the paper stays printable — and the difference is a fact about
 * WHO decided, plus a charge. A separate dialog would duplicate the reason
 * field, the minimum length, the concurrency message and the wording about what
 * survives, and the copy that drifts is always the one used less.
 *
 * ── Why the bounce is a different button rather than a checkbox ────────────
 * "Cancel this receipt, and also it bounced" is not how anybody at a counter
 * thinks. A returned cheque arrives from the bank as its own event, days later,
 * and the person recording it is answering a bank statement — not correcting a
 * mistake. Two buttons, each saying what it does.
 *
 * The reason is required and permanent on both. Money the school has stopped
 * claiming to have received is precisely the act somebody asks about a year
 * later.
 */
export function CancelReceiptDialog({
  receiptId,
  receiptNo,
  amount,
  /** Only a cheque can be returned by a bank — the action refuses the rest. */
  canBounce = false,
  iconOnly = false,
}: {
  receiptId: string;
  receiptNo: string | null;
  amount: number;
  canBounce?: boolean;
  /**
   * Drop the words and keep the icons, for a register whose rows are already
   * six columns wide. The words survive as the accessible name and the hover
   * title; this trims the column, it does not make the buttons anonymous.
   */
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'cancel' | 'bounce'>('cancel');
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const short = reason.trim().length < MIN_REASON;
  const bounce = mode === 'bounce';

  function submit() {
    if (short) return;
    startTransition(async () => {
      if (bounce) {
        const done = toastResult(
          await bounceReceipt({ id: receiptId, reason: reason.trim() }),
          `Cheque on receipt ${receiptNo ?? ''} recorded as returned.`,
        );
        if (done) {
          setOpen(false);
          setReason('');
        }
        return;
      }

      /*
       * No message passed in. Since 0280 a school may have put cancelling
       * behind a queue, in which case this filed a request and the receipt is
       * still standing — and the server is the only thing that knows which of
       * the two happened. "Cancelled" on a request nobody has decided is how a
       * parent gets told their payment was reversed when it was not.
       */
      const done = toastResult(await cancelFeeReceipt({ id: receiptId, reason: reason.trim() }));
      if (done) {
        toast.success(
          done.queued
            ? `Asked for receipt ${done.receiptNo ?? ''} to be struck — it stands until somebody decides. See Fees → Cancel / Refund.`
            : `Receipt ${done.receiptNo ?? ''} cancelled.`,
        );
        setOpen(false);
        setReason('');
      }
    });
  }

  function openWith(next: 'cancel' | 'bounce') {
    setMode(next);
    setReason('');
    setOpen(true);
  }

  return (
    <>
      <Button
        variant="ghost"
        size={iconOnly ? 'icon-sm' : 'sm'}
        onClick={() => openWith('cancel')}
        title={iconOnly ? 'Cancel this receipt' : undefined}
      >
        <Ban className="size-4" aria-hidden />
        {iconOnly ? <span className="sr-only">Cancel this receipt</span> : 'Cancel'}
      </Button>

      {canBounce && (
        <Button
          variant="ghost"
          size={iconOnly ? 'icon-sm' : 'sm'}
          onClick={() => openWith('bounce')}
          title={iconOnly ? 'Returned by the bank' : undefined}
        >
          <Undo2 className="size-4" aria-hidden />
          {iconOnly ? <span className="sr-only">Returned by the bank</span> : 'Returned'}
        </Button>
      )}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setReason('');
        }}
      >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {bounce ? `Cheque returned — receipt ${receiptNo}` : `Cancel receipt ${receiptNo}`}
          </DialogTitle>
          <DialogDescription>
            {bounce ? (
              <>
                {formatCurrency(amount)} stops counting as received and the dues it settled
                reopen. If this school has a cheque bounce fine, it is charged to the family now
                — against the line the cheque was paying — and stays at today&rsquo;s figure
                even if the rule changes later.
              </>
            ) : (
              <>
                {formatCurrency(amount)} stops counting as received. The receipt number stays
                used, and the paper can still be printed — stamped CANCELLED — so the office can
                show a parent the copy of what was reversed.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2 py-1">
          <Label htmlFor="reason">Reason</Label>
          <Textarea
            id="reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={300}
            placeholder={
              bounce
                ? 'Returned by the bank on the 12th — funds insufficient.'
                : 'Entered twice — the family paid once, on the 4th.'
            }
          />
          <p className="text-xs text-muted-foreground">
            Recorded permanently against this receipt and in the audit trail.{' '}
            {MIN_REASON} characters minimum.
          </p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Keep it
          </Button>
          <Button variant="destructive" onClick={submit} disabled={pending || short}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {bounce ? 'Record the return' : 'Cancel receipt'}
          </Button>
        </DialogFooter>
      </DialogContent>
      </Dialog>
    </>
  );
}
