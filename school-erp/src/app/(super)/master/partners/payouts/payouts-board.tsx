'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Ban, CircleCheck, Loader2, Sparkles, Wallet } from '@/components/icons';
import { ConsoleEmpty, ConsolePanel } from '@/components/console/console-page';
import { StatusPill } from '@/components/console/status-pill';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import {
  approvePayout,
  buildPayout,
  cancelPayout,
  markPayoutPaid,
} from '@/features/platform/partners/actions';
import {
  monthLabel,
  PAYOUT_METHOD_LABELS,
  PAYOUT_STATUS_LABELS,
  type PayoutMethod,
  type PayoutRow,
} from '@/features/platform/partners/types';
import { useTransition } from '@/hooks/use-transition';
import { formatDate, formatRupees } from '@/lib/format';
import { toastResult } from '@/lib/forms';

interface PartnerOption {
  id: string;
  name: string;
  code: string;
  owed: number;
  tdsPercent: number;
}

/**
 * The payout board.
 *
 * ── Why preparing is per partner and not one big button ───────────────────
 * Because a payout is a payment to ONE person, and a run that silently
 * prepared eleven of them would leave an operator approving money for partners
 * they had not looked at. The month is chosen once at the top; each partner
 * with something owing then has a single button, and the row says what it is
 * about to gather.
 */
export function PayoutsBoard({
  partners,
  payouts,
  unpaidByMonth,
  thisMonth,
  canPrepare,
  canApprove,
}: {
  partners: PartnerOption[];
  payouts: PayoutRow[];
  /** `partnerId|YYYY-MM-01` → what is owed for that month alone. */
  unpaidByMonth: Record<string, number>;
  thisMonth: string;
  canPrepare: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [month, setMonth] = useState(thisMonth.slice(0, 7));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [paying, setPaying] = useState<PayoutRow | null>(null);
  const [cancelling, setCancelling] = useState<PayoutRow | null>(null);

  const monthIso = `${month}-01`;

  /**
   * Partners with something owing FOR THIS MONTH and no live payout for it.
   *
   * Against the month, not against the running total: a partner owed ₹924 for
   * September has nothing to settle in November, and offering it would build an
   * empty payout for somebody to cancel.
   */
  const toPrepare = useMemo(() => {
    const already = new Set(
      payouts
        .filter((payout) => payout.periodStart === monthIso && payout.status !== 'cancelled')
        .map((payout) => payout.partnerId),
    );
    return partners
      .map((partner) => ({ ...partner, thisMonth: unpaidByMonth[`${partner.id}|${monthIso}`] ?? 0 }))
      .filter((partner) => partner.thisMonth > 0 && !already.has(partner.id));
  }, [partners, payouts, unpaidByMonth, monthIso]);

  const monthsPayouts = payouts.filter((payout) => payout.periodStart === monthIso);
  const earlier = payouts.filter((payout) => payout.periodStart !== monthIso);

  function run(id: string, work: () => Promise<unknown>) {
    setBusyId(id);
    startTransition(async () => {
      await work();
      setBusyId(null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="surface-card flex flex-wrap items-end gap-4 p-4">
        <div className="space-y-1.5">
          <Label htmlFor="payout-month">Month to settle</Label>
          <Input
            id="payout-month"
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className="w-44"
          />
        </div>
        <p className="flex-1 text-xs text-muted-foreground">
          A payout gathers every commission earned against invoices whose service period falls in
          this month. Running it again on the same month tops the same draft up rather than making
          a second one.
        </p>
      </div>

      {canPrepare && toPrepare.length > 0 && (
        <ConsolePanel
          module="partners"
          icon={Sparkles}
          title={`Ready to prepare for ${monthLabel(monthIso)}`}
          hint="These partners are owed something and have no payout for this month."
          flush
        >
          <ul className="divide-y divide-border">
            {toPrepare.map((partner) => (
              <li key={partner.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/master/partners/${partner.id}`}
                    className="truncate text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {partner.name}
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {partner.code} · {formatRupees(partner.thisMonth)} earned this month
                    {partner.owed > partner.thisMonth
                      ? ` · ${formatRupees(partner.owed)} owed altogether`
                      : ''}
                    {partner.tdsPercent > 0 ? ` · ${partner.tdsPercent}% TDS` : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending && busyId === partner.id}
                  onClick={() =>
                    run(partner.id, async () => {
                      const result = await buildPayout({ partnerId: partner.id, month: monthIso });
                      toastResult(result, `${monthLabel(monthIso)} prepared for ${partner.name}.`);
                    })
                  }
                >
                  {pending && busyId === partner.id ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Wallet className="size-4" aria-hidden />
                  )}
                  Prepare
                </Button>
              </li>
            ))}
          </ul>
        </ConsolePanel>
      )}

      <ConsolePanel
        module="partners"
        icon={Wallet}
        title={monthLabel(monthIso)}
        hint="Payouts for the month chosen above."
        flush
      >
        {monthsPayouts.length === 0 ? (
          <ConsoleEmpty
            className="m-4 sm:m-5"
            title="Nothing prepared for this month"
            description={
              toPrepare.length > 0
                ? 'Prepare one from the list above.'
                : 'No partner has earned anything against this month yet.'
            }
          />
        ) : (
          <PayoutList
            payouts={monthsPayouts}
            busyId={busyId}
            pending={pending}
            canApprove={canApprove}
            onApprove={(payout) =>
              run(payout.id, async () => {
                const result = await approvePayout({ payoutId: payout.id });
                toastResult(result, 'Approved. It now has a number and can be paid.');
              })
            }
            onPay={setPaying}
            onCancel={setCancelling}
          />
        )}
      </ConsolePanel>

      {earlier.length > 0 && (
        <ConsolePanel
          module="partners"
          icon={CircleCheck}
          title="Other months"
          hint="Everything prepared for any other month, newest first."
          flush
        >
          <PayoutList
            payouts={earlier}
            busyId={busyId}
            pending={pending}
            canApprove={canApprove}
            showMonth
            onApprove={(payout) =>
              run(payout.id, async () => {
                const result = await approvePayout({ payoutId: payout.id });
                toastResult(result, 'Approved. It now has a number and can be paid.');
              })
            }
            onPay={setPaying}
            onCancel={setCancelling}
          />
        </ConsolePanel>
      )}

      <PayDialog
        payout={paying}
        onClose={() => setPaying(null)}
        onDone={() => {
          setPaying(null);
          router.refresh();
        }}
      />

      <CancelDialog
        payout={cancelling}
        onClose={() => setCancelling(null)}
        onDone={() => {
          setCancelling(null);
          router.refresh();
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function PayoutList({
  payouts,
  busyId,
  pending,
  canApprove,
  showMonth = false,
  onApprove,
  onPay,
  onCancel,
}: {
  payouts: PayoutRow[];
  busyId: string | null;
  pending: boolean;
  canApprove: boolean;
  showMonth?: boolean;
  onApprove: (payout: PayoutRow) => void;
  onPay: (payout: PayoutRow) => void;
  onCancel: (payout: PayoutRow) => void;
}) {
  return (
    <ul className="divide-y divide-border">
      {payouts.map((payout) => (
        <li key={payout.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <Link
              href={`/master/partners/${payout.partnerId}`}
              className="truncate text-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {payout.partnerName}
            </Link>
            <p className="truncate text-xs text-muted-foreground">
              {showMonth ? `${monthLabel(payout.periodStart)} · ` : ''}
              {payout.reference ?? 'Not numbered yet'} · {payout.lineCount} school
              {payout.lineCount === 1 ? '' : 's'}
              {payout.paidOn ? ` · paid ${formatDate(payout.paidOn)}` : ''}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <p className="text-sm font-medium tabular-nums">{formatRupees(payout.netAmount)}</p>
            {payout.tdsAmount > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatRupees(payout.grossAmount)} less {formatRupees(payout.tdsAmount)} TDS
              </p>
            )}
          </div>

          <StatusPill
            status={
              payout.status === 'paid'
                ? 'paid'
                : payout.status === 'approved'
                  ? 'approved'
                  : payout.status === 'cancelled'
                    ? 'cancelled'
                    : 'draft'
            }
            label={PAYOUT_STATUS_LABELS[payout.status]}
            size="sm"
          />

          {canApprove && payout.status === 'draft' && (
            <Button
              size="sm"
              disabled={pending && busyId === payout.id}
              onClick={() => onApprove(payout)}
            >
              {pending && busyId === payout.id && (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              )}
              Approve
            </Button>
          )}

          {canApprove && payout.status === 'approved' && (
            <Button size="sm" onClick={() => onPay(payout)}>
              <CircleCheck className="size-4" aria-hidden />
              Record payment
            </Button>
          )}

          {canApprove && payout.status !== 'paid' && payout.status !== 'cancelled' && (
            <Button size="sm" variant="ghost" onClick={() => onCancel(payout)}>
              <Ban className="size-4" aria-hidden />
              Cancel
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/* -------------------------------------------------------------------------- */

function PayDialog({
  payout,
  onClose,
  onDone,
}: {
  payout: PayoutRow | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [paidOn, setPaidOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<PayoutMethod>('bank_transfer');
  const [reference, setReference] = useState('');
  const [saving, startSaving] = useTransition();

  return (
    <Dialog open={payout !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record this payment</DialogTitle>
          <DialogDescription>
            {payout
              ? `${formatRupees(payout.netAmount)} to ${payout.partnerName} for ${monthLabel(payout.periodStart)}.`
              : ''}{' '}
            Every commission on it is marked paid, and cannot be changed afterwards.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="paid-on">Paid on</Label>
            <Input
              id="paid-on"
              type="date"
              value={paidOn}
              onChange={(event) => setPaidOn(event.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="paid-method">How</Label>
            <Select value={method} onValueChange={(value) => setMethod(value as PayoutMethod)}>
              <SelectTrigger id="paid-method">
                {/* The label is passed as children — a bare SelectValue paints
                    an empty trigger until the menu has been opened once. */}
                <SelectValue>{PAYOUT_METHOD_LABELS[method]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PAYOUT_METHOD_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="paid-ref">Reference</Label>
            <Input
              id="paid-ref"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="UTR, cheque number, or whatever the bank gave you"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={saving || !payout}
            onClick={() =>
              startSaving(async () => {
                if (!payout) return;
                const result = await markPayoutPaid({
                  payoutId: payout.id,
                  paidOn,
                  method,
                  reference,
                });
                if (toastResult(result, 'Payment recorded.')) onDone();
              })
            }
          >
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Record payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({
  payout,
  onClose,
  onDone,
}: {
  payout: PayoutRow | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [saving, startSaving] = useTransition();

  return (
    <Dialog open={payout !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel this payout?</DialogTitle>
          <DialogDescription>
            The commissions on it go back to being owed, so the next month&apos;s run picks them up
            again. Nothing the partner earned is lost.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label htmlFor="cancel-reason">Why</Label>
          <Textarea
            id="cancel-reason"
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Prepared for the wrong month."
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button
            variant="destructive"
            disabled={saving || reason.trim().length < 5 || !payout}
            onClick={() =>
              startSaving(async () => {
                if (!payout) return;
                const result = await cancelPayout({ payoutId: payout.id, reason });
                if (toastResult(result, 'Payout cancelled.')) onDone();
              })
            }
          >
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Cancel payout
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
