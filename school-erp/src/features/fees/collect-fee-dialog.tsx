'use client';

import { Check, IndianRupee, Loader2 } from '@/components/icon-set';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { recordStudentFee } from '@/features/fees/actions';
import type { CollectionRules } from '@/features/fees/collection-rules';
import { ReceiptActions } from '@/features/fees/receipt-actions-button';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

export interface PayableLine {
  /** "Tuition Fee — Instalment 2", already written for the receipt. */
  label: string;
  amount: number;
  feeTypeId: string;
  /** Null for a head charged for the year with no schedule. */
  installmentId: string | null;
  /**
   * The adhoc charge this line is, when it is one (0271). Null otherwise.
   *
   * Two charges under one head both carry a null `installmentId`, so this is
   * the only thing that tells the receipt which of them was paid.
   */
  adhocChargeId?: string | null;
  /** What is still open on this line after earlier receipts. */
  outstanding: number;
  /**
   * The late fee standing on this line today, if any.
   *
   * Carried beside `outstanding` rather than folded into it: a fine is not
   * fee, it does not settle the instalment, and 0064 gave the receipt a
   * separate column for exactly that reason. The write-off dialog needs it
   * because a penalty is written off against ITSELF, not against the fee.
   */
  fine?: number;
}

/**
 * Labels for the modes this school actually takes.
 *
 * The list is no longer fixed: `rules.modes` decides it, and the same list is
 * enforced by `recordStudentFee`. The dialog reflecting the rule matters less
 * than the action enforcing it, but a clerk who can pick "Card" and is then
 * refused has been wasted, so both.
 */
const MODE_LABELS: Record<string, string> = {
  cash: 'Cash',
  online: 'Online transfer',
  cheque: 'Cheque',
  card: 'Card',
};

/**
 * Taking a payment, from the screen that says what is owed.
 *
 * The two things a clerk is about to retype — what it is for, and how much —
 * are offered as a list built from the card behind this dialog. Picking a line
 * fills both. They stay editable, because a family paying half of Instalment 2
 * in cash is an ordinary Tuesday and a form that refuses it sends the clerk to
 * write a receipt by hand.
 *
 * Picking a line now DOES settle it. Since 0053 a receipt carries allocation
 * rows — head, instalment, amount — so the card can say which instalments are
 * closed rather than only how much has come in. Typing a description by hand
 * still allocates nothing: that tells us what the payment is called, not what
 * it settles, and inferring the second from the first is how a bill silently
 * clears itself.
 *
 * The amount offered is what is still OPEN on the line, not its full price. A
 * family who paid half in July should be asked for the half that is left.
 */
export function CollectFeeDialog({
  studentId,
  studentName,
  outstanding,
  lines,
  banks,
  canPrint,
  rules,
}: {
  studentId: string;
  studentName: string;
  outstanding: number;
  lines: PayableLine[];
  banks: { id: string; name: string }[];
  canPrint: boolean;
  /** What this school's counter offers and insists on. */
  rules: CollectionRules;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<PayableLine | null>(null);
  const [feeFor, setFeeFor] = useState('');
  const [amount, setAmount] = useState('');
  // Whatever this school takes first, which is `cash` unless it has turned
  // cash off — starting on a mode the school does not accept would be refused
  // by the action the moment Save is pressed.
  const [mode, setMode] = useState<string>(rules.modes[0] ?? 'cash');
  const [reference, setReference] = useState('');
  const [bank, setBank] = useState('');
  const [remark, setRemark] = useState('');
  const [pending, startTransition] = useTransition();
  const [done, setDone] = useState<{ no: string; id: string } | null>(null);

  function reset() {
    setPicked(null);
    setFeeFor('');
    setAmount('');
    setMode(rules.modes[0] ?? 'cash');
    setReference('');
    setBank('');
    setRemark('');
    setDone(null);
  }

  function pick(label: string) {
    const line = lines.find((entry) => entry.label === label);
    if (!line) return;
    setPicked(line);
    setFeeFor(line.label);
    // Only when the clerk has not already typed one. Overwriting a figure
    // somebody entered because they then picked a line to describe it would
    // silently change the amount being taken.
    if (amount.trim() === '') setAmount(String(line.outstanding));
  }

  function submit() {
    startTransition(async () => {
      const result = await recordStudentFee({
        student_id: studentId,
        amount,
        fee_for: feeFor,
        // Only when a line was chosen, and never for more than was collected.
        // A clerk who typed a description by hand has told us what the payment
        // is called and not what it settles, and guessing the second from the
        // first is how a bill silently clears itself.
        allocations: picked
          ? [
              {
                fee_type_id: picked.feeTypeId,
                installment_id: picked.installmentId,
                adhoc_charge_id: picked.adhocChargeId ?? null,
                amount: Math.min(Number(amount) || 0, picked.outstanding),
              },
            ]
          : [],
        payment_mode: mode,
        reference_no: reference.trim() === '' ? null : reference.trim(),
        bank_account_id: bank === '' ? null : bank,
        remark: remark.trim() === '' ? null : remark.trim(),
      });
      const data = toastResult(result, 'Receipt recorded.');
      if (data) setDone({ no: data.receiptNo ?? 'Recorded', id: data.receiptId });
    });
  }

  /**
   * The same four rules the action checks, so Save is not offered for a receipt
   * that will be refused. The action remains the authority — this only spares
   * the clerk the round trip.
   */
  const cashless = mode !== 'cash';
  const valid =
    feeFor.trim().length >= 2 &&
    Number(amount) > 0 &&
    !(rules.require_reference && cashless && reference.trim() === '') &&
    !(rules.require_bank && cashless && banks.length > 0 && bank === '') &&
    !(rules.require_allocation && !picked);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <IndianRupee className="size-4" aria-hidden />
          Collect fee
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{done ? 'Receipt recorded' : `Collect from ${studentName}`}</DialogTitle>
          <DialogDescription>
            {done
              ? 'The receipt is on the collection register and on this student’s card.'
              : outstanding > 0
                ? `${formatCurrency(outstanding)} outstanding for the year.`
                : 'Nothing is outstanding for the year — a payment recorded here will show as credit.'}
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-success/40 bg-success-subtle/40 p-4">
            <Check className="size-5 shrink-0 text-success-strong" aria-hidden />
            <p className="text-sm">
              Receipt <span className="font-mono font-semibold">{done.no}</span> for{' '}
              <span className="font-semibold">{formatCurrency(Number(amount))}</span>.
            </p>
            {/* Offered here because this is the moment somebody is standing at
                the counter waiting for it, not on a register they would have
                to go and find. */}
            {canPrint && (
              <ReceiptActions receiptId={done.id} receiptNo={done.no} appearance="labelled" />
            )}
          </div>
        ) : (
          <div className="grid gap-4 py-1">
            {lines.length > 0 && (
              <div className="grid gap-2">
                <Label htmlFor="line">What is being paid</Label>
                <Select value="" onValueChange={pick}>
                  <SelectTrigger id="line">
                    <SelectValue placeholder="Pick an instalment to fill this in" />
                  </SelectTrigger>
                  <SelectContent>
                    {lines.map((line) => (
                      <SelectItem key={line.label} value={line.label}>
                        {line.label} · {formatCurrency(line.outstanding)}
                        {line.outstanding < line.amount && ' still due'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid gap-2 sm:grid-cols-2">
              {picked && Number(amount) > picked.outstanding && (
                <p className="rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs sm:col-span-2">
                  {formatCurrency(picked.outstanding)} is open on {picked.label}. The receipt
                  records {formatCurrency(Number(amount))}; the rest is collected but not
                  attributed to any instalment.
                </p>
              )}

              <div className="grid gap-2 sm:col-span-2">
                <Label htmlFor="fee_for">Description on the receipt</Label>
                <Input
                  id="fee_for"
                  value={feeFor}
                  onChange={(event) => setFeeFor(event.target.value)}
                  maxLength={120}
                  placeholder="Tuition Fee — Instalment 2"
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="amount">Amount</Label>
                <Input
                  id="amount"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
              </div>

              <div className="grid gap-2">
                <Label htmlFor="mode">Paid by</Label>
                <Select value={mode} onValueChange={setMode}>
                  <SelectTrigger id="mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {rules.modes.map((entry) => (
                      <SelectItem key={entry} value={entry}>
                        {MODE_LABELS[entry] ?? entry}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {mode !== 'cash' && (
                <>
                  <div className="grid gap-2">
                    <Label htmlFor="reference">
                      Reference number
                      {rules.require_reference && (
                        <span className="text-destructive" aria-hidden>
                          {' '}*
                        </span>
                      )}
                    </Label>
                    <Input
                      id="reference"
                      value={reference}
                      onChange={(event) => setReference(event.target.value)}
                      maxLength={60}
                      placeholder="UTR, cheque or approval code"
                    />
                  </div>

                  {banks.length > 0 && (
                    <div className="grid gap-2">
                      <Label htmlFor="bank">
                        Into which account
                        {rules.require_bank && (
                          <span className="text-destructive" aria-hidden>
                            {' '}*
                          </span>
                        )}
                      </Label>
                      <Select value={bank} onValueChange={setBank}>
                        <SelectTrigger id="bank">
                          <SelectValue placeholder="Not recorded" />
                        </SelectTrigger>
                        <SelectContent>
                          {banks.map((entry) => (
                            <SelectItem key={entry.id} value={entry.id}>
                              {entry.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </>
              )}

              <div className="grid gap-2 sm:col-span-2">
                <Label htmlFor="remark">Remark</Label>
                <Textarea
                  id="remark"
                  value={remark}
                  onChange={(event) => setRemark(event.target.value)}
                  rows={2}
                  maxLength={300}
                />
              </div>
            </div>
          </div>
        )}

        <DialogFooter>
          {done ? (
            <>
              <Button variant="outline" onClick={reset}>
                Take another
              </Button>
              <Button onClick={() => setOpen(false)}>Done</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button onClick={submit} disabled={pending || !valid}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Record receipt
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
