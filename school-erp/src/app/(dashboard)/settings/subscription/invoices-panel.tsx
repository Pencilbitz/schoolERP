'use client';

import { useEffect, useState } from 'react';

import { ReceiptIndianRupee } from '@/components/icon-set';

import { Download, Loader2 } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { HuePanel } from '@/components/shared/hue-panel';
import { invoiceDocumentHtml } from '@/features/platform/billing/invoice-document';
import { invoiceQr } from '@/features/platform/billing/invoice-qr';
import {
  INVOICE_STATUS_LABELS,
  type BillingSeller,
  type InvoiceDetail,
  type InvoiceStatus,
} from '@/features/platform/billing/types';
import { documentFileName } from '@/lib/documents/file-name';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import { downloadPdf, warmPdfRenderer } from '@/lib/print-frame';

/**
 * The school's own invoice ledger.
 *
 * ── What a bursar opens this for ──────────────────────────────────────────
 * Three questions, in this order: what do we owe, what have we paid, and can I
 * have the PDF. So the table is sorted newest first, the balance column is the
 * one that is emphasised, and every issued row carries a download — there is no
 * detail screen to click into first, because the PDF *is* the detail.
 *
 * ── Why the headcount is a column ─────────────────────────────────────────
 * The bill is the school's own active roll times an agreed rate, and the roll
 * moves every month. Showing the number each invoice was built from turns the
 * commonest query a school has ("why is this one higher than last month's")
 * into something they can answer without ringing anybody.
 *
 * ── Nothing here is editable ──────────────────────────────────────────────
 * Not a design compromise: an issued invoice is immutable in the database, and
 * a payment against it is recorded by the provider. A screen with a greyed-out
 * "Pay" button would promise something this product does not yet do — the
 * footer says so in a sentence instead.
 */

const STATUS_TONE: Record<
  InvoiceStatus,
  'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'outline'
> = {
  draft: 'secondary',
  pending_approval: 'secondary',
  rejected: 'outline',
  open: 'default',
  partially_paid: 'warning',
  paid: 'success',
  overdue: 'destructive',
  void: 'outline',
  written_off: 'outline',
};

export function InvoicesPanel({
  hue,
  invoices,
  seller,
}: {
  hue: number;
  invoices: InvoiceDetail[];
  seller: BillingSeller;
}) {
  // Start Chromium before the first click, so the first download is not the
  // slow one. Same reason the console's invoice screen does it.
  useEffect(() => warmPdfRenderer(), []);
  const [downloading, setDownloading] = useState<string | null>(null);

  async function onDownload(invoice: InvoiceDetail) {
    setDownloading(invoice.id);
    // Same split as the console's copy: the QR is async, the document is not.
    const qr = await invoiceQr(invoice, seller);
    await downloadPdf(
      invoiceDocumentHtml(invoice, seller, qr),
      documentFileName(invoice.number ?? 'invoice'),
    );
    setDownloading(null);
  }

  return (
    <HuePanel
      hue={hue}
      icon={<ReceiptIndianRupee className="size-4" />}
      title="Invoices"
      hint="Every invoice raised against this school, newest first."
      bodyClassName="p-0"
    >
      {invoices.length === 0 ? (
        <div className="p-5">
          <EmptyState
            title="No invoices yet"
            description="Invoices appear here once the first one is issued. They are raised automatically as often as agreed in your purchase order."
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">Invoice</th>
                <th className="px-4 py-2.5 font-medium">Period</th>
                <th className="px-4 py-2.5 text-right font-medium">Students</th>
                <th className="px-4 py-2.5 text-right font-medium">Total</th>
                <th className="px-4 py-2.5 text-right font-medium">Paid</th>
                <th className="px-4 py-2.5 text-right font-medium">Balance</th>
                <th className="px-4 py-2.5 font-medium">Due</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id} className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-2.5 font-medium tabular-nums">
                    {invoice.number ?? '—'}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {invoice.periodStart && invoice.periodEnd
                      ? `${formatDate(invoice.periodStart)} – ${formatDate(invoice.periodEnd)}`
                      : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {invoice.billableStudents === null
                      ? '—'
                      : formatNumber(invoice.billableStudents)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {formatCurrency(invoice.total)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                    {formatCurrency(invoice.amountPaid)}
                  </td>
                  <td
                    className={
                      invoice.balance > 0
                        ? 'px-4 py-2.5 text-right font-semibold tabular-nums'
                        : 'px-4 py-2.5 text-right tabular-nums text-muted-foreground'
                    }
                  >
                    {formatCurrency(invoice.balance)}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {invoice.dueDate ? formatDate(invoice.dueDate) : '—'}
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge variant={STATUS_TONE[invoice.status]}>
                      {INVOICE_STATUS_LABELS[invoice.status]}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onDownload(invoice)}
                      disabled={downloading !== null}
                      aria-label={`Download ${invoice.number ?? 'invoice'} as PDF`}
                    >
                      {downloading === invoice.id ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Download className="size-4" aria-hidden />
                      )}
                      PDF
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">
        Payments are recorded by your provider against the invoice they settle. If one is missing,
        send the reference and we will reconcile it — do not pay twice.
      </p>
    </HuePanel>
  );
}
