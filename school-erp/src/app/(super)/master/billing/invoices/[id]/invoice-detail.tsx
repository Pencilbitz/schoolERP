'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { ArrowLeft, Ban, CreditCard, Download, Loader2, ShieldCheck, Undo2, Users, X } from '@/components/icons';
import { ConsolePageHeader, ConsoleSection } from '@/components/console/console-page';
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
import { Textarea } from '@/components/ui/textarea';
import { issueCreditNote, recordPayment, voidInvoice } from '@/features/platform/billing/actions';
import { reviewInvoice } from '@/features/platform/onboarding/actions';
import { invoiceDocumentHtml } from '@/features/platform/billing/invoice-document';
import { invoiceQr } from '@/features/platform/billing/invoice-qr';
import {
  BILLING_CYCLE_LABELS,
  CREDIT_NOTE_REASON_LABELS,
  CREDIT_NOTE_REASONS,
  describeDays,
  INVOICE_STATUS_LABELS,
  isPreIssue,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  type BillingSeller,
  type InvoiceDetail,
} from '@/features/platform/billing/types';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { documentFileName } from '@/lib/documents/file-name';
import { formatCurrency, formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { downloadPdf, warmPdfRenderer } from '@/lib/print-frame';
import { cn } from '@/lib/utils';

interface Props {
  invoice: InvoiceDetail;
  seller: BillingSeller;
  canEdit: boolean;
  canApprove: boolean;
}

export function InvoiceDetailView({ invoice, seller, canEdit, canApprove }: Props) {
  const [paying, setPaying] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const [rejecting, setRejecting] = useState(false);

  /*
    Everything money-related is gated on the invoice having been ISSUED.

    0588 put two states in front of `open` — `pending_approval` and `rejected` —
    and both are documents the school has never seen. Taking a payment against
    one, crediting it, or voiding it are all operations on a debt that does not
    exist yet. The old guards here tested `!== 'draft'`, which was the complete
    set of pre-issue states when it was written and is now two thirds of it.
  */
  const preIssue = isPreIssue(invoice.status);
  const awaitingApproval = invoice.status === 'pending_approval';
  const canTakePayment = canEdit && invoice.balance > 0 && invoice.status !== 'void' && !preIssue;
  const canVoid = canEdit && invoice.amountPaid === 0 && invoice.status !== 'void' && !preIssue;
  const canCredit = canEdit && invoice.status !== 'void' && !preIssue;

  const liveCredits = invoice.credits.filter((c) => c.status !== 'void');
  const creditTotal = liveCredits.reduce((sum, c) => sum + c.total, 0);
  const netDue = Math.max(0, invoice.balance - creditTotal);

  // Launch Chromium a beat early, so the first download is not the slow one.
  useEffect(() => warmPdfRenderer(), []);
  const [downloading, setDownloading] = useState(false);
  async function onDownload() {
    setDownloading(true);
    /*
      The QR is rendered here rather than inside `invoiceDocumentHtml`, which
      is deliberately synchronous and import-free so that printing does not
      pull the `qrcode` package into every bundle that merely wants the HTML.
    */
    const qr = await invoiceQr(invoice, seller);
    await downloadPdf(
      invoiceDocumentHtml(invoice, seller, qr),
      documentFileName(invoice.number ?? 'invoice'),
    );
    setDownloading(false);
  }

  return (
    <div className="space-y-6">
      <Link
        href="/master/billing"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden />
        All invoices
      </Link>

      <ConsolePageHeader
        module="billing"
        /*
          An invoice has no number until it is approved, so the title falls back
          to naming the STATE rather than to "Draft invoice" — which it is not,
          and which told the reader the opposite of what the page then says in
          its banner.
        */
        title={
          invoice.number ??
          (invoice.status === 'pending_approval'
            ? 'Invoice awaiting approval'
            : invoice.status === 'rejected'
              ? 'Withdrawn invoice'
              : 'Draft invoice')
        }
        badge={<StatusPill status={invoice.status} label={INVOICE_STATUS_LABELS[invoice.status]} />}
        description={`${invoice.schoolName}${invoice.schoolCode ? ` · ${invoice.schoolCode}` : ''}`}
        actions={
          <>
            {awaitingApproval && canApprove && (
              <>
                <ApproveButton invoiceId={invoice.id} />
                <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
                  <X className="size-4" aria-hidden />
                  Withdraw
                </Button>
              </>
            )}
            {!preIssue && (
              <Button size="sm" variant="outline" onClick={onDownload} disabled={downloading}>
                {downloading ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Download className="size-4" aria-hidden />
                )}
                PDF
              </Button>
            )}
            {canTakePayment && (
              <Button size="sm" onClick={() => setPaying(true)}>
                <CreditCard className="size-4" aria-hidden />
                Record payment
              </Button>
            )}
            {canCredit && (
              <Button size="sm" variant="outline" onClick={() => setCrediting(true)}>
                <Undo2 className="size-4" aria-hidden />
                Credit note
              </Button>
            )}
            {canVoid && (
              <Button size="sm" variant="outline" onClick={() => setVoiding(true)}>
                <Ban className="size-4" aria-hidden />
                Void
              </Button>
            )}
          </>
        }
        meta={[
          {
            label: 'Service period',
            value:
              invoice.periodStart && invoice.periodEnd
                ? `${formatDate(invoice.periodStart)} – ${formatDate(invoice.periodEnd)}`
                : '—',
          },
          {
            label: 'Billed',
            value: invoice.cycle ? BILLING_CYCLE_LABELS[invoice.cycle] : '—',
          },
          {
            label: 'Issued',
            value: invoice.issuedAt ? formatDate(invoice.issuedAt) : 'Not issued',
          },
          {
            label: 'Due',
            value: invoice.dueDate ? `${formatDate(invoice.dueDate)} · ${describeDays(invoice.daysToDue)}` : '—',
          },
          { label: 'Place of supply', value: invoice.placeOfSupply ?? 'Inter-state' },
          ...(invoice.poNumber
            ? [
                {
                  label: 'Purchase order',
                  value: invoice.poNumber,
                  href: `/master/onboarding/purchase-orders/${invoice.purchaseOrderId}`,
                },
              ]
            : []),
        ]}
      />

      {awaitingApproval && (
        <p className="rounded-md border border-warning/40 bg-warning/5 px-4 py-3 text-sm text-warning-strong">
          This invoice has been generated but not issued. It has no number, its due date has not
          started, and the school cannot see it. Approving it mints the number and issues it.
        </p>
      )}

      {invoice.status === 'rejected' && invoice.rejectionReason && (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <span className="font-medium">Withdrawn:</span> {invoice.rejectionReason} The service
          period is free again, so a corrected run will re-cut it.
        </p>
      )}

      <HeadcountPanel invoice={invoice} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <ConsoleSection module="billing" title="Lines">
            <div className="surface-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Description</th>
                      <th className="px-4 py-2.5 font-medium">HSN/SAC</th>
                      <th className="px-4 py-2.5 text-right font-medium">Qty</th>
                      <th className="px-4 py-2.5 text-right font-medium">Rate</th>
                      <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.lines.map((line) => (
                      <tr key={line.id} className="border-b border-border/60 align-top">
                        <td className="px-4 py-3">
                          <p className="font-medium">{line.description}</p>
                          {line.detail && (
                            <p className="text-xs text-muted-foreground">{line.detail}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground tabular-nums">
                          {line.hsnSac ?? '—'}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{line.quantity}</td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatCurrency(line.unitPrice)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatCurrency(line.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <dl className="space-y-1.5 border-t border-border px-4 py-4 text-sm sm:px-5">
                <Row label="Subtotal" value={formatCurrency(invoice.subtotal)} />
                {invoice.taxTotal > 0 && (
                  <Row
                    label={`Tax${invoice.taxKind === 'gst_intra' ? ' (CGST + SGST)' : invoice.taxKind === 'gst_inter' ? ' (IGST)' : ''}`}
                    value={formatCurrency(invoice.taxTotal)}
                  />
                )}
                <Row label="Total" value={formatCurrency(invoice.total)} strong />
                <Row label="Paid" value={formatCurrency(invoice.amountPaid)} />
                <Row
                  label="Balance"
                  value={formatCurrency(invoice.balance)}
                  strong={creditTotal === 0}
                  tone={invoice.balance > 0 ? 'warning' : 'muted'}
                />
                {creditTotal > 0 && (
                  <>
                    <Row label="Credit notes" value={`− ${formatCurrency(creditTotal)}`} />
                    <Row
                      label="Net due"
                      value={formatCurrency(netDue)}
                      strong
                      tone={netDue > 0 ? 'warning' : 'muted'}
                    />
                  </>
                )}
              </dl>
            </div>
          </ConsoleSection>

          <ConsoleSection module="billing" title="Payments">
            {invoice.payments.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                No payment recorded yet.
              </p>
            ) : (
              <ul className="surface-card divide-y divide-border">
                {invoice.payments.map((payment) => (
                  <li key={payment.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {PAYMENT_METHOD_LABELS[payment.method]}
                        {payment.reference && (
                          <span className="font-normal text-muted-foreground"> · {payment.reference}</span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateTime(payment.receivedAt)}
                        {payment.number ? ` · ${payment.number}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 tabular-nums">{formatCurrency(payment.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </ConsoleSection>

          {liveCredits.length > 0 && (
            <ConsoleSection module="billing" title="Credit notes">
              <ul className="surface-card divide-y divide-border">
                {liveCredits.map((note) => (
                  <li key={note.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium tabular-nums">
                        {note.number ?? 'Draft'}
                        <span className="ml-2 font-normal text-muted-foreground">
                          {CREDIT_NOTE_REASON_LABELS[note.reasonCode]}
                        </span>
                      </p>
                      {note.reason && (
                        <p className="truncate text-xs text-muted-foreground">{note.reason}</p>
                      )}
                    </div>
                    <span className="shrink-0 tabular-nums text-success-strong">
                      − {formatCurrency(note.total)}
                    </span>
                  </li>
                ))}
              </ul>
            </ConsoleSection>
          )}
        </div>

        <ConsoleSection module="billing" title="Billed to">
          <div className="surface-card space-y-3 p-4 text-sm sm:p-5">
            <div>
              <p className="font-medium">{invoice.account?.legalName ?? invoice.schoolName}</p>
              {invoice.account?.billingEmail && (
                <p className="text-xs text-muted-foreground">{invoice.account.billingEmail}</p>
              )}
            </div>
            <dl className="space-y-1.5 text-xs">
              <Row label="GSTIN" value={invoice.account?.gstin ?? 'Not on file'} small />
              <Row label="State code" value={invoice.account?.stateCode ?? '—'} small />
              <Row
                label="Payment terms"
                value={`${invoice.account?.paymentTermsDays ?? 15} days`}
                small
              />
              <Row label="Status" value={INVOICE_STATUS_LABELS[invoice.status]} small />
            </dl>
            {invoice.voidReason && (
              <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                Voided: {invoice.voidReason}
              </p>
            )}
          </div>
        </ConsoleSection>
      </div>

      <RecordPaymentDialog
        invoice={invoice}
        open={paying}
        onOpenChange={setPaying}
      />
      <VoidDialog invoice={invoice} open={voiding} onOpenChange={setVoiding} />
      <CreditNoteDialog invoice={invoice} open={crediting} onOpenChange={setCrediting} />
      <WithdrawDialog invoice={invoice} open={rejecting} onOpenChange={setRejecting} />
    </div>
  );
}

function Row({
  label,
  value,
  strong,
  small,
  tone,
}: {
  label: string;
  value: string;
  strong?: boolean;
  small?: boolean;
  tone?: 'warning' | 'muted';
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className={cn('text-muted-foreground', small && 'text-xs')}>{label}</dt>
      <dd
        className={cn(
          'tabular-nums',
          strong && 'font-semibold',
          tone === 'warning' && 'text-warning-strong',
          tone === 'muted' && 'text-muted-foreground',
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function RecordPaymentDialog({
  invoice,
  open,
  onOpenChange,
}: {
  invoice: InvoiceDetail;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [amount, setAmount] = useState(String(invoice.balance));
  const [method, setMethod] = useState<string>('upi');
  const [reference, setReference] = useState('');

  function onSubmit() {
    startTransition(async () => {
      const result = await recordPayment({
        invoiceId: invoice.id,
        amount: Number(amount),
        method,
        reference: reference || undefined,
      });
      if (toastResult(result, 'Payment recorded.')) {
        onOpenChange(false);
        setReference('');
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            {invoice.number} · balance {formatCurrency(invoice.balance)}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="pay-amount">Amount (₹)</Label>
            <Input
              id="pay-amount"
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-method">Method</Label>
            <select
              id="pay-method"
              value={method}
              onChange={(event) => setMethod(event.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-ref">Reference (UTR, cheque no.)</Label>
            <Input
              id="pay-ref"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Optional"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onSubmit} disabled={pending || Number(amount) <= 0}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Record {formatCurrency(Number(amount) || 0)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VoidDialog({
  invoice,
  open,
  onOpenChange,
}: {
  invoice: InvoiceDetail;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState('');

  function onSubmit() {
    startTransition(async () => {
      const result = await voidInvoice({ invoiceId: invoice.id, reason });
      if (toastResult(result, `${invoice.number} voided.`)) {
        onOpenChange(false);
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Void this invoice?</DialogTitle>
          <DialogDescription>
            Voiding {invoice.number} withdraws it. It cannot be undone — a new invoice must be
            generated to bill the period again. Only possible while nothing is paid.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label htmlFor="void-reason">Reason</Label>
          <Textarea
            id="void-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Why is this invoice being voided?"
            rows={3}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onSubmit} disabled={pending || reason.trim().length < 3}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Void invoice
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreditNoteDialog({
  invoice,
  open,
  onOpenChange,
}: {
  invoice: InvoiceDetail;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [amount, setAmount] = useState(String(invoice.subtotal));
  const [reasonCode, setReasonCode] = useState<string>('billing_error');
  const [reason, setReason] = useState('');

  const rate = invoice.subtotal > 0 ? invoice.taxTotal / invoice.subtotal : 0;
  const credited = Number(amount) || 0;
  const estTax = Math.round(credited * rate * 100) / 100;

  function onSubmit() {
    startTransition(async () => {
      const result = await issueCreditNote({
        invoiceId: invoice.id,
        amount: credited,
        reasonCode,
        reason: reason || undefined,
      });
      if (toastResult(result, 'Credit note issued.')) {
        onOpenChange(false);
        setReason('');
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Issue a credit note</DialogTitle>
          <DialogDescription>
            An issued invoice cannot be edited, so a credit note is how {invoice.number} is
            corrected. Tax mirrors the invoice.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cn-amount">Credit before tax (₹)</Label>
            <Input
              id="cn-amount"
              type="number"
              min="0"
              step="0.01"
              max={invoice.subtotal}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              + {formatCurrency(estTax)} tax · total {formatCurrency(credited + estTax)} (invoice net{' '}
              {formatCurrency(invoice.subtotal)})
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cn-reason-code">Reason</Label>
            <select
              id="cn-reason-code"
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {CREDIT_NOTE_REASONS.map((code) => (
                <option key={code} value={code}>
                  {CREDIT_NOTE_REASON_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cn-reason">Note</Label>
            <Textarea
              id="cn-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Optional — what this credit is for."
              rows={2}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={onSubmit}
            disabled={pending || credited <= 0 || credited > invoice.subtotal}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Issue credit note
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Approval                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Approving is what ISSUES the invoice.
 *
 * Its own small component because it owns a transition: the click mints a
 * gapless number inside a database transaction, and a second click while the
 * first is in flight would ask for a second number. Disabling the button for
 * the duration is the cheapest way to make that impossible.
 */
function ApproveButton({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await reviewInvoice({ invoiceId, approve: true, reason: '' });
          const data = toastResult(
            result,
            result?.ok && result.data.number
              ? `Issued as ${result.data.number}.`
              : 'Invoice issued.',
          );
          if (data) router.refresh();
        })
      }
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <ShieldCheck className="size-4" aria-hidden />
      )}
      Approve & issue
    </Button>
  );
}

function WithdrawDialog({
  invoice,
  open,
  onOpenChange,
}: {
  invoice: InvoiceDetail;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState('');

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Withdraw this invoice</DialogTitle>
          <DialogDescription>
            Nothing is cancelled, because nothing was ever issued — no number is burnt and the
            school never saw it. The service period becomes free again, so the next run will cut a
            fresh invoice for {invoice.periodStart ? formatDate(invoice.periodStart) : 'this period'}.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          placeholder="The students were counted mid-transfer, and 40 students had not been marked active."
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={pending || reason.trim().length < 5}
            onClick={() =>
              startTransition(async () => {
                const result = await reviewInvoice({
                  invoiceId: invoice.id,
                  approve: false,
                  reason,
                });
                if (toastResult(result, 'Invoice withdrawn.')) {
                  onOpenChange(false);
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Withdraw
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The arithmetic, written out.
 *
 * An invoice built from a headcount invites exactly one question — "why this
 * number" — and the answer is three figures that are all stamped on the row:
 * how many were active, on what date, and what was charged for. Showing them
 * turns a disputed invoice into a five-second check instead of a query against
 * the students table.
 *
 * Absent on a legacy invoice billed from a plan price, which has no headcount
 * behind it and would otherwise render a panel full of dashes.
 */
function HeadcountPanel({ invoice }: { invoice: InvoiceDetail }) {
  if (invoice.studentCount === null && invoice.billableStudents === null) return null;

  const active = invoice.studentCount ?? 0;
  const billable = invoice.billableStudents ?? active;
  const atMinimum = billable > active;

  return (
    <section className="surface-card flex flex-wrap items-center gap-x-8 gap-y-3 p-4 sm:px-5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Users className="size-4" aria-hidden />
      </span>
      <Fact
        label={invoice.countedOn ? `Active on ${formatDate(invoice.countedOn)}` : 'Active students'}
        value={formatNumber(active)}
      />
      <Fact
        label="Billed for"
        value={formatNumber(billable)}
        note={atMinimum ? 'the order’s minimum' : 'the roll itself'}
      />
      {invoice.ratePerStudent !== null && (
        <Fact label="Rate each" value={formatCurrency(invoice.ratePerStudent)} />
      )}
      <Fact label="Net" value={formatCurrency(invoice.subtotal)} />
      {invoice.approvedAt && (
        <Fact
          label="Approved"
          value={formatDate(invoice.approvedAt)}
          note={invoice.approvedByName ?? undefined}
        />
      )}
    </section>
  );
}

function Fact({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}
