import Link from 'next/link';
import { notFound } from 'next/navigation';

import {
  CircleCheck,
  Receipt,
  TriangleAlert,
  Wallet,
} from '@/components/icons';
import { ConsoleEmpty, ConsolePanel, ConsoleSection } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { StatusPill } from '@/components/console/status-pill';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getTenantLedger } from '@/features/platform/billing/queries';
import {
  CREDIT_NOTE_REASON_LABELS,
  INVOICE_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  isPreIssue,
} from '@/features/platform/billing/types';
import { getTenant } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatRupees } from '@/lib/format';

export const dynamic = 'force-dynamic';

/**
 * One school's billing position.
 *
 * ── The question the console could not answer ─────────────────────────────
 * There were two views of billing — every invoice across the platform, and one
 * invoice in full — and nothing in between. "Where does St Xavier's stand?" is
 * what a support call actually opens with, and answering it meant filtering the
 * global list by eye. This tab was a placeholder for exactly that gap.
 *
 * ── Why the order's services are on a BILLING page ────────────────────────
 * Because the commonest billing question after "what do they owe" is "why is
 * this invoice so small", and the answer is routinely that the order sells
 * seats and nothing else — so however much the school sends, no message is ever
 * billed. That looks identical to a broken meter from the outside. The panel
 * names it rather than leaving it to be deduced from an invoice that has one
 * line where it ought to have four.
 */
export default async function TenantBillingPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  await requireModule('tenants', 'view');
  const { tenantId } = await params;

  const [tenant, ledger] = await Promise.all([getTenant(tenantId), getTenantLedger(tenantId)]);
  if (!tenant) notFound();

  const pending = ledger.invoices.filter((i) => i.status === 'pending_approval');

  const stats: StatItem[] = [
    {
      key: 'billed',
      label: 'Billed',
      value: formatRupees(ledger.billed),
      hint: 'Every issued invoice, ever',
      icon: Receipt,
      tone: 'primary',
    },
    {
      key: 'collected',
      label: 'Collected',
      value: formatRupees(ledger.collected),
      hint: ledger.credited > 0 ? `${formatRupees(ledger.credited)} credited back` : 'Cash in',
      icon: Wallet,
      tone: 'success',
    },
    {
      key: 'outstanding',
      label: 'Outstanding',
      value: formatRupees(ledger.outstanding),
      hint: ledger.nextDue?.dueDate
        ? `Next due ${formatDate(ledger.nextDue.dueDate)}`
        : 'Nothing owed',
      icon: ledger.outstanding > 0 ? TriangleAlert : CircleCheck,
      tone: ledger.outstanding > 0 ? 'warning' : 'success',
    },
    {
      key: 'overdue',
      label: 'Overdue',
      value: formatRupees(ledger.overdue),
      hint: ledger.overdue > 0 ? 'Past its due date' : 'Nothing past due',
      icon: ledger.overdue > 0 ? TriangleAlert : CircleCheck,
      tone: ledger.overdue > 0 ? 'destructive' : 'success',
    },
  ];

  return (
    <div className="space-y-6">
      <StatStrip items={stats} />

      {pending.length > 0 && (
        <div className="surface-card border-l-4 border-l-amber-500 p-4">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold">
                {pending.length === 1
                  ? 'One invoice is waiting for approval'
                  : `${pending.length} invoices are waiting for approval`}
              </p>
              <p className="text-xs text-muted-foreground">
                These bills use the student list. The school can see and pay them after they are issued. The totals above leave them out.{' '}
                <Link href="/master/billing" className="underline underline-offset-2">
                  Clear the queue
                </Link>
                .
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <ConsolePanel
          title="Who is billed"
          hint="The account belongs to the trust that signed the agreement and pays the bills."
          module="billing"
        >
          {ledger.account ? (
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Legal name</dt>
                <dd className="text-right font-medium">{ledger.account.legalName}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">GSTIN</dt>
                <dd className="text-right tabular-nums">{ledger.account.gstin ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Place of supply</dt>
                <dd className="text-right tabular-nums">{ledger.account.stateCode ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Billing email</dt>
                <dd className="truncate text-right">{ledger.account.billingEmail ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Payment terms</dt>
                <dd className="text-right">{ledger.account.paymentTermsDays} days</dd>
              </div>
              {ledger.account.creditBalance > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Credit balance</dt>
                  <dd className="text-right font-medium">
                    {formatRupees(ledger.account.creditBalance)}
                  </dd>
                </div>
              )}
              {ledger.account.isTaxExempt && (
                <Badge variant="outline" className="mt-1">
                  Tax exempt — invoices carry no GST
                </Badge>
              )}
            </dl>
          ) : (
            <ConsoleEmpty
              title="No billing account yet"
              description="The first invoice creates this record using the school’s application details."
            />
          )}
        </ConsolePanel>

        <ConsolePanel
          title="What they pay for"
          hint="The purchase order's terms, and which services it actually meters."
          module="subscriptions"
        >
          {ledger.purchaseOrder ? (
            <div className="space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Order</span>
                <Link
                  href={`/master/onboarding/purchase-orders/${ledger.purchaseOrder.id}`}
                  className="font-medium underline underline-offset-2"
                >
                  {ledger.purchaseOrder.number ?? 'Draft order'}
                </Link>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Rate</span>
                <span className="text-right tabular-nums">
                  {formatRupees(ledger.purchaseOrder.ratePerStudent)} per student,{' '}
                  {ledger.purchaseOrder.billingCycle.replace('_', '-')}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Minimum</span>
                <span className="tabular-nums">
                  {ledger.purchaseOrder.minimumStudents || '—'}
                </span>
              </div>
              <div className="border-t border-border pt-3">
                <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Metered services
                </p>
                {ledger.purchaseOrder.meteredServices.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {ledger.purchaseOrder.meteredServices.map((name) => (
                      <Badge key={name} variant="secondary">
                        {name}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-amber-700 dark:text-amber-500">
                    This order bills only for student seats. Add a message service to the order before any messages can appear on a bill.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <ConsoleEmpty
              title="No purchase order"
              description="This school does not use purchase orders for billing. SchoolRadar does not make bills for it automatically."
            />
          )}
        </ConsolePanel>
      </div>

      <ConsoleSection
        module="billing"
        title="Invoices"
        description="See this school’s invoices, newest first. Draft and cancelled invoices appear in the list and stay out of the totals."
      >
        <div className="surface-card overflow-hidden">
          {ledger.invoices.length === 0 ? (
            <div className="p-5">
              <ConsoleEmpty
                title="Nothing billed yet"
                description="Invoices appear once the purchase order's first service period starts."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Invoice</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                    <TableHead>Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.invoices.map((inv) => {
                    const muted = inv.status === 'void' || isPreIssue(inv.status);
                    return (
                      <TableRow key={inv.id} className={muted ? 'opacity-60' : undefined}>
                        <TableCell>
                          {inv.number ? (
                            <Link
                              href={`/master/billing/invoices/${inv.id}`}
                              className="font-medium underline underline-offset-2"
                            >
                              {inv.number}
                            </Link>
                          ) : (
                            <Link
                              href={`/master/billing/invoices/${inv.id}`}
                              className="text-muted-foreground underline underline-offset-2"
                            >
                              Not yet issued
                            </Link>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {inv.periodStart ? formatDate(inv.periodStart) : '—'}
                          {inv.usagePeriodStart && (
                            <div>usage {formatDate(inv.usagePeriodStart)}</div>
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusPill
                            status={inv.status}
                            label={INVOICE_STATUS_LABELS[inv.status]}
                            size="sm"
                          />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatRupees(inv.total)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatRupees(inv.amountPaid)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatRupees(inv.balance)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {inv.dueDate ? formatDate(inv.dueDate) : '—'}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </ConsoleSection>

      <div className="grid gap-5 lg:grid-cols-2">
        <ConsolePanel title="Payments" hint="Cash in, newest first." module="billing" flush>
          {ledger.payments.length === 0 ? (
            <div className="p-5">
              <ConsoleEmpty title="No payments recorded" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Received</TableHead>
                    <TableHead>Against</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="text-xs">{formatDate(p.receivedAt)}</TableCell>
                      <TableCell className="text-xs">{p.invoiceNumber ?? '—'}</TableCell>
                      <TableCell className="text-xs">
                        {PAYMENT_METHOD_LABELS[p.method] ?? p.method}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatRupees(p.amount)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </ConsolePanel>

        <ConsolePanel
          title="Credit notes"
          hint="What was credited back, and why."
          module="billing"
          flush
        >
          {ledger.creditNotes.length === 0 ? (
            <div className="p-5">
              <ConsoleEmpty title="Nothing credited" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Note</TableHead>
                    <TableHead>Against</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.creditNotes.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="text-xs font-medium">{c.number ?? 'Draft'}</TableCell>
                      <TableCell className="text-xs">{c.invoiceNumber ?? '—'}</TableCell>
                      <TableCell className="text-xs">
                        {CREDIT_NOTE_REASON_LABELS[c.reasonCode] ?? c.reasonCode}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatRupees(c.total)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </ConsolePanel>
      </div>
    </div>
  );
}
