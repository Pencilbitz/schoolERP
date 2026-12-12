'use client';

import { Loader2, TriangleAlert } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { requestFeeRefund } from '@/features/fees/actions';
import { chainFor, type ApprovalBand } from '@/features/fees/approval-band-policy';
import { MODE_LABELS, MODES_WITHOUT_REFERENCE, type PaymentMode } from '@/features/fees/collection-rules';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

const MIN_REASON = 10;

/** What a receipt settled, and how much of it is still refundable. */
export interface RefundableLine {
  feeTypeId: string;
  installmentId: string | null;
  /** The adhoc charge this line settled (0271). Null for a priced line. */
  adhocChargeId?: string | null;
  label: string;
  settled: number;
}

export interface RefundTarget {
  receiptId: string;
  receiptNo: string | null;
  studentName: string;
  collected: number;
  /** Already claimed by a pending or approved refund. */
  alreadyRefunded: number;
  lines: RefundableLine[];
}

function money(raw: string): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * What identifies one refundable line.
 *
 * The adhoc charge comes first when there is one (0271): two charges under a
 * single head both carry a null instalment, and a "head:year" key would let a
 * refund typed against July's breakage reopen November's as well.
 */
function keyOf(line: RefundableLine): string {
  return line.adhocChargeId
    ? `${line.feeTypeId}:adhoc:${line.adhocChargeId}`
    : `${line.feeTypeId}:${line.installmentId ?? 'year'}`;
}

/**
 * Refunding part or all of a receipt.
 *
 * ── Why the lines are typed rather than computed ────────────────────────────
 * A family pays ₹10,000 settling Term 1 (₹6,000) and Term 2 (₹4,000), then
 * leaves after Term 1. The refund is ₹4,000 — which is exactly Term 2.
 * Reversing proportionally would reopen ₹2,400 of one and ₹1,600 of the other
 * and be wrong about both, so the clerk says which instalments come back.
 *
 * The amount is pre-filled from the last line backwards, because "the last
 * thing they paid for is the thing they are getting back" is the ordinary case
 * — and it is a starting point, not a decision.
 */
export function RefundDialog({
  target,
  modes,
  needsApproval,
  bands,
  approverNames,
  onDone,
}: {
  target: RefundTarget | null;
  modes: PaymentMode[];
  /** The on/off switch, which decides only where no band covers the amount. */
  needsApproval: boolean;
  /** The school's refund bands (0280), so the dialog can predict the queue. */
  bands: ApprovalBand[];
  /** Approver id → name, for saying WHO rather than "somebody". */
  approverNames: Record<string, string>;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<PaymentMode>(modes[0] ?? 'cash');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);

  const refundable = target ? target.collected - target.alreadyRefunded : 0;
  const value = money(amount);

  /**
   * Fill from the last line backwards, until the amount is used up.
   *
   * Only while the clerk has not touched the lines themselves — once they have,
   * retyping the amount must not silently undo their split.
   */
  const suggested = useMemo(() => {
    if (!target) return {};
    let left = value;
    const out: Record<string, string> = {};
    for (const line of [...target.lines].reverse()) {
      const take = Math.min(line.settled, left);
      left -= take;
      out[keyOf(line)] = take > 0 ? String(take) : '';
    }
    return out;
  }, [target, value]);

  const effective = touched ? lines : suggested;
  const allocated = Object.values(effective).reduce((sum, raw) => sum + money(raw), 0);

  const overRefundable = value > refundable + 0.001;
  const overAllocated = allocated > value + 0.001;
  const short = reason.trim().length < MIN_REASON;

  /**
   * Who has to sign for THIS amount, worked out as the clerk types (0280).
   *
   * The same matcher the server uses when it opens the chain — that is the
   * whole reason `chainFor` lives on the client side of the `server-only` line.
   * If this predicted one thing and the server did another, the sentence the
   * clerk read and the queue they got would disagree, and the clerk would stop
   * believing either.
   *
   * `null` is "not banded at all", which sends the answer back to the on/off
   * switch. It is deliberately NOT the same as `[]`, which is a band that needs
   * nobody and means the refund takes effect as it is raised.
   */
  const chain = chainFor(bands, value);
  const willWait = chain === null ? needsApproval : chain.length > 0;
  const signatories = (chain ?? [])
    .map((id) => approverNames[id] ?? 'somebody who has since left')
    .filter(Boolean);
  const needsReference = !MODES_WITHOUT_REFERENCE.includes(mode);

  function reset() {
    setAmount('');
    setReason('');
    setReference('');
    setLines({});
    setTouched(false);
  }

  function submit() {
    if (!target || value <= 0 || short || overRefundable || overAllocated) return;

    startTransition(async () => {
      const done = toastResult(
        await requestFeeRefund({
          receipt_id: target.receiptId,
          amount: value,
          reason: reason.trim(),
          mode,
          reference_no: reference || null,
          allocations: target.lines
            .map((line) => ({
              fee_type_id: line.feeTypeId,
              installment_id: line.installmentId,
              adhoc_charge_id: line.adhocChargeId ?? null,
              amount: money(effective[keyOf(line)] ?? ''),
            }))
            .filter((line) => line.amount > 0),
        }),
        willWait
          ? 'Refund raised — it needs approving before the dues reopen.'
          : 'Refund recorded.',
      );
      if (done) {
        reset();
        onDone();
        router.refresh();
      }
    });
  }

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onDone();
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Refund receipt {target?.receiptNo}</DialogTitle>
          <DialogDescription>
            The receipt stays live — the payment happened and was counted in a day book that has
            already been reconciled. This records what went back out.
          </DialogDescription>
        </DialogHeader>

        {target && (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Figure label="Collected" value={target.collected} />
              <Figure label="Already claimed" value={target.alreadyRefunded} />
              <Figure label="Refundable" value={refundable} strong />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="refund-amount">Amount to return</Label>
                <input
                  id="refund-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ''))}
                  className={cn(
                    'h-9 w-full rounded-md border bg-background px-3 text-right text-sm tabular-nums',
                    overRefundable ? 'border-destructive text-destructive' : 'border-input',
                  )}
                />
                {overRefundable && (
                  <p className="text-xs text-destructive">
                    That receipt only has {formatCurrency(refundable)} left to give back.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="refund-mode">How it goes back</Label>
                <Select value={mode} onValueChange={(next) => setMode(next as PaymentMode)}>
                  <SelectTrigger id="refund-mode" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {modes.map((option) => (
                      <SelectItem key={option} value={option}>
                        {MODE_LABELS[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {needsReference && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="refund-reference">Reference</Label>
                  <input
                    id="refund-reference"
                    value={reference}
                    maxLength={60}
                    onChange={(event) => setReference(event.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    placeholder="Cheque number, UTR, or however it was sent"
                  />
                </div>
              )}
            </div>

            {target.lines.length > 0 ? (
              <div className="overflow-hidden rounded-md border border-border">
                <div className="flex items-baseline justify-between border-b border-border bg-muted/40 px-3 py-2">
                  <p className="text-sm font-medium">Which instalments reopen</p>
                  <p
                    className={cn(
                      'text-xs tabular-nums',
                      overAllocated ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {formatCurrency(allocated)} of {formatCurrency(value)}
                  </p>
                </div>
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-border">
                    {target.lines.map((line) => {
                      const key = keyOf(line);
                      return (
                        <tr key={key}>
                          <td className="px-3 py-2">{line.label}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                            settled {formatCurrency(line.settled)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <input
                              inputMode="decimal"
                              aria-label={`Reopen on ${line.label}`}
                              value={effective[key] ?? ''}
                              onChange={(event) => {
                                setTouched(true);
                                setLines({
                                  ...effective,
                                  [key]: event.target.value.replace(/[^\d.]/g, ''),
                                });
                              }}
                              className={cn(
                                'h-8 w-24 rounded-md border bg-background px-2 text-right text-sm tabular-nums',
                                money(effective[key] ?? '') > line.settled
                                  ? 'border-destructive text-destructive'
                                  : 'border-input',
                              )}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                <span>
                  This receipt was never matched to instalments, so there is nothing to reopen.
                  The refund will reduce what the family has paid without any
                  line changing. That is right for an overpayment, and wrong
                  for anything else.
                </span>
              </p>
            )}

            <div className="grid gap-2">
              <Label htmlFor="refund-reason">Why</Label>
              <Textarea
                id="refund-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={2}
                maxLength={300}
                placeholder="Left after Term 1 — Term 2 returned."
              />
              <p className="text-xs text-muted-foreground">
                Recorded permanently. {MIN_REASON} characters minimum.
                {willWait && ' This refund will wait for approval before the dues reopen.'}
              </p>
            </div>
          </>
        )}

        {/* Who signs, named, before the clerk commits — not discovered
            afterwards on a queue screen they may never open. A band changes
            with the amount, so this moves as they type, which is the point. */}
        {target && value > 0 && (
          <p
            className={cn(
              'rounded-md border px-3 py-2 text-xs',
              willWait
                ? 'border-warning/40 bg-warning-subtle/40 text-warning-strong'
                : 'border-success/40 bg-success-subtle/40 text-success-strong',
            )}
          >
            {!willWait ? (
              <>
                {formatCurrency(value)} needs no approval at this school, so it is recorded as
                agreed the moment you raise it and the instalments reopen at once.
              </>
            ) : signatories.length > 0 ? (
              <>
                {formatCurrency(value)} needs{' '}
                {signatories.length === 1 ? 'a signature' : `${signatories.length} signatures`} —{' '}
                <strong>{signatories.join(', then ')}</strong>. Nothing reopens and no voucher can
                be printed until they have all signed.
              </>
            ) : (
              <>
                {formatCurrency(value)} waits for one signature from anybody who may approve fees.
                Nothing reopens until it is decided.
              </>
            )}
          </p>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={pending || value <= 0 || short || overRefundable || overAllocated}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {willWait ? 'Raise for approval' : 'Record the refund'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Figure({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('tabular-nums', strong ? 'text-lg font-semibold' : 'font-medium')}>
        {formatCurrency(value)}
      </p>
    </div>
  );
}
