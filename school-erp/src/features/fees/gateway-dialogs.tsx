'use client';

import { AlertTriangle, ArrowRight, CheckCircle2, Landmark, Receipt } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  loadReallocationTargets,
  resolveGatewayPayment,
} from '@/features/fees/gateway-actions';
import type {
  GatewaySettlement,
  GatewayTransaction,
} from '@/features/fees/gateway-data';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The two things a clerk does to one online payment.
 *
 * ── Why these are client components and the tables are not ─────────────────
 * Everything else in this module is server-rendered on purpose — a bursar has
 * it open beside a bank window for twenty minutes and nothing should re-render.
 * These two need state: a dialog is open or it is not, and a form is being
 * filled in. So the interaction lives here, in two components, and the tables
 * stay what they were.
 */

function when(value: string | null): string {
  if (!value) return '—';
  // From the local date parts. `toISOString()` in IST turns a local midnight
  // into the previous day, which files a payment against the wrong date.
  return new Date(value).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/* -------------------------------------------------------------------------- */
/* One payment, in full                                                       */
/* -------------------------------------------------------------------------- */

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="mt-0.5 text-sm break-words">{children}</dd>
    </div>
  );
}

/**
 * How far this payment got, as four steps that are either done or not.
 *
 * ── Why a progress list and not a status word ──────────────────────────────
 * "Paid" is true of a payment sitting at the gateway, a payment settled into
 * the bank, and a payment settled and receipted. Those are three different
 * situations and only one of them is finished, but a clerk reading a status
 * chip cannot tell them apart — which is how a family gets told "it shows as
 * paid" about money the school cannot find.
 */
function Progress({ row }: { row: GatewayTransaction }) {
  const steps = [
    { label: 'Order raised', done: true, detail: when(row.createdAt) },
    {
      label: 'Paid by the family',
      done: row.status === 'paid',
      detail:
        row.status === 'paid'
          ? when(row.settledAt ?? row.createdAt)
          : row.status === 'failed'
            ? (row.failureReason ?? 'The payment did not go through.')
            : 'Not completed.',
    },
    {
      label: 'Settled into the bank',
      done: row.settlementId !== null,
      detail:
        row.settlementId !== null
          ? `${row.settlementUtr ?? 'No UTR'} · ${row.settlementDate ? when(row.settlementDate) : 'date not recorded'}`
          : row.status === 'paid'
            ? 'Still with the gateway.'
            : 'Nothing to settle.',
    },
    {
      label: 'Receipt written',
      done: row.receiptId !== null,
      detail:
        row.receiptId !== null
          ? (row.receiptNo ?? 'Receipt on file')
          : row.status === 'paid'
            ? 'No receipt — the ledger does not show this money.'
            : 'Nothing to receipt.',
    },
  ];

  return (
    <ol className="space-y-2.5">
      {steps.map((step, index) => {
        // The one step whose absence is a problem: paid, and no receipt.
        const alarming = !step.done && index === 3 && row.status === 'paid';
        return (
          <li key={step.label} className="flex gap-3">
            <span
              className={cn(
                'mt-1 size-2 shrink-0 rounded-full',
                step.done ? 'bg-success' : alarming ? 'bg-destructive' : 'bg-border',
              )}
              aria-hidden
            />
            <div className="min-w-0">
              <p
                className={cn(
                  'text-sm font-medium',
                  !step.done && !alarming && 'text-muted-foreground',
                  alarming && 'text-destructive',
                )}
              >
                {step.label}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">{step.detail}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function TransactionDetailDialog({
  row,
  onClose,
}: {
  row: GatewayTransaction;
  onClose: () => void;
}) {
  const charged = row.charges.reduce((sum, line) => sum + line.amount, 0);
  // The intent should add up to the order. When it does not, the difference is
  // said out loud rather than left for somebody to notice by subtracting.
  const chargeGap = Number((row.amount - charged).toFixed(2));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* `sm:` prefix, or the base `sm:max-w-lg` wins and this renders at 512px. */}
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {row.studentName}
            <span className="text-muted-foreground">·</span>
            <span className="tabular-nums">{formatCurrency(row.amount)}</span>
          </DialogTitle>
          <DialogDescription>
            {row.className ?? 'No class on file'} · paid through {row.provider}
            {row.method ? ` by ${row.method}` : ''} · {when(row.createdAt)}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">How far it got</h3>
            <Progress row={row} />

            {row.failureReason && (
              <p className="flex gap-2 rounded-lg border-l-2 border-l-destructive bg-destructive-subtle/50 px-3 py-2.5 text-xs leading-relaxed text-destructive">
                <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
                <span>
                  <strong className="font-semibold">The gateway said:</strong> {row.failureReason}
                </span>
              </p>
            )}
          </section>

          <section className="space-y-4">
            <div>
              <h3 className="mb-2 text-sm font-semibold">What it was for</h3>
              {row.charges.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  The order recorded no breakdown — only a total of{' '}
                  {formatCurrency(row.amount)}.
                </p>
              ) : (
                <dl className="divide-y divide-border rounded-lg border border-border">
                  {row.charges.map((line, index) => (
                    <div
                      key={`${line.label}-${index}`}
                      className="flex items-baseline justify-between gap-3 px-3 py-2"
                    >
                      <dt className="text-sm">{line.label}</dt>
                      <dd className="text-sm font-medium tabular-nums">
                        {formatCurrency(line.amount)}
                      </dd>
                    </div>
                  ))}
                  {chargeGap !== 0 && (
                    <div className="flex items-baseline justify-between gap-3 px-3 py-2 text-destructive">
                      <dt className="text-sm">Not accounted for</dt>
                      <dd className="text-sm font-medium tabular-nums">
                        {formatCurrency(chargeGap)}
                      </dd>
                    </div>
                  )}
                </dl>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-sm font-semibold">Where it goes</h3>
              <div className="space-y-1.5 rounded-lg border border-border px-3 py-2.5">
                <p className="flex items-center gap-1.5 text-sm">
                  <Landmark className="size-3.5 text-muted-foreground" aria-hidden />
                  {row.bankName ?? 'The school default account'}
                </p>
                {row.destinationName ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <ArrowRight className="size-3" aria-hidden />
                    Split directly into {row.destinationName}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Collected into the merchant account and settled on from there.
                  </p>
                )}
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3">
              <Field label="Payment ID">
                <span className="font-mono text-xs">{row.providerPaymentId ?? '—'}</span>
              </Field>
              <Field label="Order ID">
                <span className="font-mono text-xs">{row.providerOrderId ?? '—'}</span>
              </Field>
              <Field label="Merchant account">{row.gatewayName ?? '—'}</Field>
              <Field label="Mode">{row.method ?? 'Not reported'}</Field>
              <Field label="Receipt">
                {row.receiptNo ? (
                  <span className="font-mono text-xs">{row.receiptNo}</span>
                ) : row.status === 'paid' ? (
                  <Badge variant="outline" className="border-destructive/40 text-destructive">
                    None
                  </Badge>
                ) : (
                  '—'
                )}
              </Field>
              <Field label="Description">{row.description ?? '—'}</Field>
            </dl>
          </section>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Resolving a payment that has no receipt                                    */
/* -------------------------------------------------------------------------- */

const OUTCOMES = [
  {
    value: 'as_intended' as const,
    label: 'Write the receipt as they intended',
    hint: 'The family paid once and the receipt was never written. It settles exactly what the order says it was for.',
  },
  {
    value: 'reallocate' as const,
    label: 'They paid twice — put it against another fee',
    hint: 'The first payment is already receipted. This money is real, so it is receipted against a different fee instead of a line that is already settled.',
  },
  {
    value: 'refund' as const,
    label: 'Receipt it and request a refund',
    hint: 'The money is put on the books, then a refund request is raised for approval. It is not paid out from here.',
  },
];

export function ResolvePaymentDialog({
  row,
  onClose,
}: {
  row: GatewayTransaction;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<(typeof OUTCOMES)[number]['value']>('as_intended');
  const [feeTypeId, setFeeTypeId] = useState('');
  const [installmentId, setInstallmentId] = useState('');
  const [note, setNote] = useState('');
  const [targets, setTargets] = useState<{
    heads: { id: string; name: string }[];
    instalments: { id: string; name: string; planName: string }[];
    adhocCharges: { id: string; feeTypeId: string; label: string; amount: number }[];
  } | null>(null);

  /*
   * The pickers are loaded only when they are needed.
   *
   * A school with forty instalments would otherwise ship that list once per
   * unreceipted payment, on a screen that usually has none at all.
   */
  useEffect(() => {
    if (outcome !== 'reallocate' || targets) return;
    let live = true;
    void loadReallocationTargets(row.studentId).then((result) => {
      if (live && result.ok) setTargets(result.data);
    });
    return () => {
      live = false;
    };
  }, [outcome, targets, row.studentId]);

  const chosen = OUTCOMES.find((row) => row.value === outcome);
  const NONE = '__none__';
  /*
   * One picker, two kinds of line.
   *
   * An adhoc charge and an instalment are alternatives — the money settles one
   * or the other — so offering them in two selects would let a clerk pick both
   * and mean nothing by it. The prefix is what tells them apart on submit.
   */
  const ADHOC = 'adhoc:';
  const settlesAdhoc = installmentId.startsWith(ADHOC);
  /*
   * What will actually land on the line.
   *
   * The parent paid `row.amount`; the receipt is written for that less the
   * gateway's charge (0315), and it is the receipt this allocation lives under.
   */
  const settling = row.amount - row.convenienceFee;

  function submit() {
    startTransition(async () => {
      const result = await resolveGatewayPayment({
        order_id: row.id,
        outcome,
        fee_type_id: outcome === 'reallocate' ? feeTypeId || null : null,
        installment_id:
          outcome === 'reallocate' && installmentId && installmentId !== NONE && !settlesAdhoc
            ? installmentId
            : null,
        adhoc_charge_id:
          outcome === 'reallocate' && settlesAdhoc ? installmentId.slice(ADHOC.length) : null,
        refund_mode: 'online',
        note,
      });

      if (
        toastResult(
          result,
          outcome === 'refund'
            ? 'Receipt written and a refund requested for approval.'
            : 'Receipt written.',
        )
      ) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Resolve {formatCurrency(row.amount)} from {row.studentName}</DialogTitle>
          <DialogDescription>
            This money is in the school&rsquo;s bank and the ledger does not show it.
            Confirm with the family what it was for, then say what happens to
            it. A receipt is written either way, because the money did arrive.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs">
            <p className="font-medium">Check this against the gateway before writing anything.</p>
            <p className="mt-1 font-mono text-muted-foreground">
              {row.providerPaymentId ?? 'No payment id'} · {row.provider}
              {row.method ? ` · ${row.method}` : ''}
            </p>
          </div>

          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">What happened</legend>
            {OUTCOMES.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setOutcome(option.value)}
                className={cn(
                  'w-full rounded-lg border p-3 text-left transition-colors',
                  outcome === option.value
                    ? 'border-primary bg-primary-subtle/50'
                    : 'hover:bg-muted/50',
                )}
              >
                <span className="text-sm font-medium">{option.label}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  {option.hint}
                </span>
              </button>
            ))}
          </fieldset>

          {outcome === 'reallocate' && (
            <div className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="resolve-head">Put it against</Label>
                <Select value={feeTypeId} onValueChange={setFeeTypeId}>
                  <SelectTrigger id="resolve-head" className="w-full">
                    <SelectValue placeholder={targets ? 'Pick a fee head' : 'Loading…'}>
                      {targets?.heads.find((head) => head.id === feeTypeId)?.name}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(targets?.heads ?? []).map((head) => (
                      <SelectItem key={head.id} value={head.id}>
                        {head.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="resolve-instalment">Which line</Label>
                <Select
                  value={installmentId}
                  onValueChange={(next) => {
                    setInstallmentId(next);
                    // Choosing a charge names its head too. The two have to
                    // agree, and the clerk has no way of knowing which head a
                    // breakage charge was raised on.
                    const charge = targets?.adhocCharges.find(
                      (item) => `${ADHOC}${item.id}` === next,
                    );
                    if (charge) setFeeTypeId(charge.feeTypeId);
                  }}
                >
                  <SelectTrigger id="resolve-instalment" className="w-full">
                    <SelectValue placeholder="The unscheduled annual line">
                      {targets?.instalments.find((item) => item.id === installmentId)?.name ??
                        targets?.adhocCharges.find(
                          (item) => `${ADHOC}${item.id}` === installmentId,
                        )?.label}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>The unscheduled annual line</SelectItem>
                    {(targets?.instalments ?? []).map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.planName} · {item.name}
                      </SelectItem>
                    ))}
                    {/* This child's own case-by-case charges — a breakage, a
                        replacement book. They have no instalment to be picked
                        by, which is why they are here at all. */}
                    {(targets?.adhocCharges ?? []).map((item) => (
                      <SelectItem key={item.id} value={`${ADHOC}${item.id}`}>
                        Charge · {item.label} ({formatCurrency(item.amount)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <p className="text-xs leading-relaxed text-muted-foreground sm:col-span-2">
                The whole {formatCurrency(settling)} is put against this one line
                {row.convenienceFee > 0
                  ? ` — the family paid ${formatCurrency(row.amount)}, and ${formatCurrency(row.convenienceFee)} of that was the gateway's charge, which was never the school's money`
                  : ''}
                . To split it across several, receipt it as intended and re-allocate from the
                student&rsquo;s fee card, where the outstanding figures are in front of you.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="resolve-note">What was confirmed</Label>
            <Textarea
              id="resolve-note"
              rows={3}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Spoke to the mother on 4 September. She paid twice by mistake, once from the app and once from the link. The second payment was put against Term 2."
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              Recorded permanently on the receipt and in the audit trail. In March this is the only
              record of why this payment became that receipt.
            </p>
          </div>

          {chosen?.value === 'refund' && (
            <p className="flex gap-2 rounded-lg border-l-2 border-l-warning bg-warning-subtle px-3 py-2.5 text-xs leading-relaxed text-warning-strong">
              <Receipt className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                The refund is <strong>requested</strong>, not paid. It joins the approval queue
                under Fees → Refund to Parent and is subject to the school&rsquo;s approval bands.
              </span>
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={
              pending ||
              note.trim().length < 10 ||
              (outcome === 'reallocate' && !feeTypeId)
            }
          >
            {pending ? 'Working…' : 'Write the receipt'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


/* -------------------------------------------------------------------------- */
/* One payout, and the fees inside it                                         */
/* -------------------------------------------------------------------------- */

/**
 * What a bursar actually needs from a settlement line.
 *
 * The table above answers "did ₹30,037.72 arrive". This answers the question
 * that follows it and that nothing in this product could answer before: WHOSE
 * fees were in that ₹30,037.72, and which bank did each one land in. Without
 * it, a payout is a number a school has to take on trust — which is exactly the
 * position they were in with the gateway's own report.
 */
export function SettlementDetailDialog({
  settlement,
  payments,
  onClose,
}: {
  settlement: GatewaySettlement;
  /** The paid orders assigned to this payout. */
  payments: GatewayTransaction[];
  onClose: () => void;
}) {
  const matched = payments.reduce((sum, row) => sum + row.amount, 0);
  const variance = Number((matched - settlement.gross_amount).toFixed(2));
  const deducted = settlement.fee_amount + settlement.tax_amount - settlement.adjustment_amount;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base">{settlement.utr ?? 'No UTR recorded'}</span>
            <span className="text-muted-foreground">·</span>
            <span className="tabular-nums">{formatCurrency(settlement.net_amount)}</span>
          </DialogTitle>
          <DialogDescription>
            Paid into {settlement.bankName ?? 'an account no longer on file'}
            {settlement.destinationName ? ` through ${settlement.destinationName}` : ''} on{' '}
            {settlement.settled_on
              ? new Date(settlement.settled_on).toLocaleDateString('en-IN', {
                  day: '2-digit',
                  month: 'long',
                  year: 'numeric',
                })
              : 'a date not recorded'}
            .
          </DialogDescription>
        </DialogHeader>

        {/* The payout's own arithmetic, ruled as a statement. */}
        <dl className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
          {[
            { label: 'Gross', value: formatCurrency(settlement.gross_amount) },
            { label: 'Gateway kept', value: `−${formatCurrency(deducted)}` },
            { label: 'Arrived', value: formatCurrency(settlement.net_amount) },
            {
              label: 'Payments in it',
              value: String(payments.length),
            },
          ].map((cell) => (
            <div key={cell.label} className="bg-card px-4 py-3">
              <dt className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
                {cell.label}
              </dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums">{cell.value}</dd>
            </div>
          ))}
        </dl>

        <div
          className={cn(
            'flex gap-2.5 rounded-lg border-l-2 px-4 py-3 text-sm',
            variance === 0
              ? 'border-l-success bg-success-subtle/60 text-success-strong'
              : 'border-l-destructive bg-destructive-subtle/50 text-destructive',
          )}
        >
          {variance === 0 ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
          ) : (
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          )}
          <p className="leading-relaxed">
            {variance === 0 ? (
              <>
                The {payments.length} payment{payments.length === 1 ? '' : 's'} below add up to{' '}
                {formatCurrency(matched)}, which is exactly what the gateway says this payout
                contained.
              </>
            ) : (
              <>
                Our records show {formatCurrency(matched)} in this payout and the gateway says{' '}
                {formatCurrency(settlement.gross_amount)} — a difference of{' '}
                {formatCurrency(Math.abs(variance))}. Either a payment was never assigned to it, or
                the gateway settled one this system never raised.
              </>
            )}
          </p>
        </div>

        <div>
          <h3 className="mb-2 text-sm font-semibold">Whose fees are in it</h3>
          {payments.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              No payment in this system is assigned to this payout.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm" style={{ minWidth: '40rem' }}>
                <thead className="bg-muted/60">
                  <tr className="text-left">
                    <th className="px-3 py-2 text-[0.65rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                      Student
                    </th>
                    <th className="px-3 py-2 text-[0.65rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                      What for
                    </th>
                    <th className="px-3 py-2 text-right text-[0.65rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                      Amount
                    </th>
                    <th className="px-3 py-2 text-[0.65rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                      Into
                    </th>
                    <th className="px-3 py-2 text-[0.65rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                      Receipt
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {payments.map((row) => (
                    <tr key={row.id} className={row.receiptId === null ? 'bg-destructive-subtle/25' : undefined}>
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{row.studentName}</div>
                        <div className="text-xs text-muted-foreground">
                          {row.className ?? '—'}
                          {row.method ? ` · ${row.method}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {row.charges.length > 0
                          ? row.charges.map((line) => line.label).join(', ')
                          : (row.description ?? '—')}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium whitespace-nowrap tabular-nums">
                        {formatCurrency(row.amount)}
                      </td>
                      {/*
                        The bank per row, not just per payout. A school running
                        linked accounts gets one payout per destination, so these
                        agree — but a school that has just changed its mapping can
                        have a payout carrying fees that were routed elsewhere,
                        and that is precisely what somebody is checking for.
                      */}
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5 text-xs">
                          <Landmark className="size-3 text-muted-foreground" aria-hidden />
                          {row.bankName ?? 'The school default'}
                        </div>
                        {row.destinationName && (
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            via {row.destinationName}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {row.receiptNo ? (
                          <span className="font-mono text-xs">{row.receiptNo}</span>
                        ) : (
                          <Badge variant="outline" className="border-destructive/40 text-destructive">
                            None
                          </Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-border bg-muted/40">
                  <tr>
                    <td colSpan={2} className="px-3 py-2.5 text-sm font-semibold">
                      Total in this payout
                    </td>
                    <td className="px-3 py-2.5 text-right text-sm font-semibold whitespace-nowrap tabular-nums">
                      {formatCurrency(matched)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
