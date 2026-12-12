'use client';

import { Loader2, Plus } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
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
import { raiseAdhocCharge } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/** An adhoc head this student's class is mapped to, with its ceiling. */
export interface AdhocHeadOption {
  id: string;
  name: string;
  maxAmount: number | null;
}

/**
 * Raising an adhoc charge at the counter.
 *
 * ── Why it belongs here and not only on the register ───────────────────────
 * The register is where a school raises the same charge on twelve children at
 * once. The counter is where a parent is already standing at the window and the
 * clerk has just been told about the broken window — and sending them to
 * another screen, in another part of the module, to raise a ₹500 charge they
 * are about to collect in the same breath is how a school ends up writing it in
 * a notebook instead.
 *
 * Raised and NOT collected in one act, deliberately. The charge is a demand and
 * the receipt is the money, and collapsing them would leave no line on the bill
 * for a parent who says they will pay it next week. The page refreshes, the
 * charge appears as a payable line, and the clerk ticks it like any other.
 */
export function AdhocChargeDialog({
  studentId,
  studentName,
  sessionId,
  heads,
}: {
  studentId: string;
  studentName: string;
  /** The student's OWN session — a charge belongs to the year it was raised in. */
  sessionId: string;
  heads: AdhocHeadOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [headId, setHeadId] = useState<string>(heads[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [pending, startTransition] = useTransition();

  const head = heads.find((row) => row.id === headId) ?? null;
  const typed = Number(amount);
  const amountValid = Number.isFinite(typed) && typed > 0;
  const overCeiling = Boolean(head?.maxAmount != null && amountValid && typed > head.maxAmount);
  const reasonShort = reason.trim().length < 3;
  const blocked = !head || !amountValid || overCeiling || reasonShort || pending;

  function submit() {
    if (blocked || !head) return;

    startTransition(async () => {
      const done = toastResult(
        await raiseAdhocCharge({
          fee_type_id: head.id,
          academic_session_id: sessionId,
          student_ids: [studentId],
          amount: typed,
          due_on: dueOn || null,
          reason: reason.trim(),
        }),
        `${head.name} ${formatCurrency(typed)} raised on ${studentName}.`,
      );

      if (done) {
        setOpen(false);
        setAmount('');
        setReason('');
        setDueOn('');
        // The charge is a new payable line on the card behind this dialog, and
        // the clerk's next act is to tick it.
        router.refresh();
      }
    });
  }

  if (heads.length === 0) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {/* A tile, not a button: it sits in the rail beside "Give a discount"
            and the two are a pair of errands, read by their marks before their
            words. */}
        <button
          type="button"
          className="group flex w-full flex-col items-start gap-2 rounded-lg border border-border bg-background p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40"
        >
          <span
            className="flex size-8 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200"
            aria-hidden
          >
            <Plus className="size-4" />
          </span>
          <span className="text-xs leading-snug font-medium">Add a charge</span>
        </button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Raise a charge on {studentName}</DialogTitle>
          <DialogDescription>
            An adhoc head is charged case by case. This puts one line on their bill — it does not
            take the money, so it can be collected now or left standing.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="adhoc-head">Head</Label>
            <Select value={headId} onValueChange={setHeadId}>
              <SelectTrigger id="adhoc-head">
                {/* The label is passed as children: a bare `SelectValue` renders
                    blank across this app. */}
                <SelectValue placeholder="Pick a head">{head?.name ?? 'Pick a head'}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {heads.map((row) => (
                  <SelectItem key={row.id} value={row.id}>
                    {row.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="adhoc-dialog-amount">Amount</Label>
              <Input
                id="adhoc-dialog-amount"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="500"
                aria-invalid={overCeiling}
              />
              <p
                className={cn(
                  'text-xs',
                  overCeiling ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {head?.maxAmount == null
                  ? 'No ceiling set on this head'
                  : overCeiling
                    ? `Over the ${formatCurrency(head.maxAmount)} ceiling`
                    : `Up to ${formatCurrency(head.maxAmount)}`}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adhoc-dialog-due">Due by</Label>
              <Input
                id="adhoc-dialog-due"
                type="date"
                value={dueOn}
                onChange={(event) => setDueOn(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">Blank is payable on sight</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="adhoc-dialog-reason">Reason</Label>
            <Textarea
              id="adhoc-dialog-reason"
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Broke a classroom window on 14 August"
            />
            <p className="text-xs text-muted-foreground">
              This is the line the parent reads on the bill and on the receipt.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={blocked}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Raise the charge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
