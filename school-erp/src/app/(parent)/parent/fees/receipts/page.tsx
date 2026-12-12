import type { Metadata } from 'next';

import { ReceiptText } from '@/components/icons';
/* The same labels the counter and the printed receipt use. A portal that
   invented its own words for "Demand draft" would be the one document in the
   family's hands that did not match the others. */
import { MODE_LABELS } from '@/features/fees/collection-rules';
import { Chip, ForWhat, headSummary } from '@/features/fees/parent-fee-chrome';
import { loadMyChildsReceipts } from '@/features/fees/parent-fee-sections';
import { ParentOnlinePayments } from '@/features/fees/parent-online-payments';
import { ParentReceiptActions } from '@/features/fees/parent-receipt-actions-button';
import { PanelEmpty, PanelList, PortalPanel } from '@/features/parents/portal-panel';
import { PreviewNotice } from '@/features/parents/portal-states';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';
import { formatCurrency, formatDate, formatRupees } from '@/lib/format';

export const metadata: Metadata = { title: 'Payments and receipts' };

/**
 * Every payment the school has recorded, each with its receipt to save.
 *
 * ── Why "fee paid history" and "receipt download" are ONE page ─────────────
 * They were asked for as two, and they are the same list. `fee_receipts` is
 * the only record of money received; a receipt IS the history entry, and the
 * Download button is a control on the row rather than a separate destination.
 * Two pages would show the same payments twice and let you save the paper from
 * only one of them.
 *
 * What was really wrong is fixed by the split itself: on the old single page
 * this panel began 4251px down, so the one document a school hands a family as
 * proof of payment was the hardest thing on the screen to reach. Here it is
 * the first thing.
 *
 * ── Why the gateway attempts are at the bottom and not on the menu ─────────
 * `ParentOnlinePayments` lists what happened at the payment gateway, including
 * the attempts that failed. That is not a second register of money — it is the
 * explanation of this one. A family who tried three times and saw one receipt
 * needs the three attempts directly under the receipt they produced, which is
 * exactly where a history of failures makes the success believable. It does
 * not earn a menu row of its own.
 */
export default async function ParentFeeReceiptsPage() {
  const session = await requireParentPage('parent_fees');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader
          title="Payments and receipts"
          description="Find a payment and open its receipt."
        />
        <PreviewNotice what="payments and receipts" />
      </>
    );
  }

  const receipts = await loadMyChildsReceipts(child.id);
  // The download asks for `print`; a button that can only be refused is not offered.
  const canDownload = sessionCan(session, 'parent_fees', 'print');
  const received = receipts.reduce((sum, row) => sum + row.amount, 0);

  return (
    <>
      <PageHeader
        title="Payments and receipts"
        description="Find a payment and open its receipt."
      />

      <PortalPanel
        tone="emerald"
        icon={ReceiptText}
        title="Payments the school has recorded"
        hint="Newest first. Save any receipt as a PDF to keep."
        footer={receipts.length > 0 ? `${formatRupees(received)} received in total.` : undefined}
      >
        {receipts.length === 0 ? (
          <PanelEmpty>
            The school has not recorded any payment for {child.first_name} yet. If you paid at the office, keep your receipt. Ask the office to check the payment.
          </PanelEmpty>
        ) : (
          <PanelList>
            {receipts.map((row) => {
              /*
               * The part of the money the office never put against a head,
               * shown rather than dropped.
               *
               * Allocations do not have to cover a receipt: money can be taken
               * "towards fees" as a round figure, and a receipt written before
               * the school itemised anything has none at all. Listing only the
               * allocated lines once gave a family a ₹18,850 receipt above a
               * breakdown adding to ₹3,050 and no explanation of the rest —
               * which looks exactly like ₹15,800 having gone missing.
               */
              const allocated = row.heads.reduce((sum, line) => sum + line.amount, 0);
              const unallocated = Math.round((row.amount - allocated) * 100) / 100;

              return (
                <li key={row.id} className="space-y-2 px-4 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1 basis-40">
                      {/* What this receipt was FOR, first. Falls back to the
                          clerk's own `fee_for` where the office allocated the
                          money to nothing — the only name the school recorded. */}
                      <p className="text-sm font-semibold">
                        {headSummary(row.heads.map((line) => line.head)) ?? row.fee_for}
                      </p>
                      <p className="text-xl font-bold tabular-nums">{formatRupees(row.amount)}</p>
                      <p className="text-sm text-muted-foreground">
                        {`Paid on ${formatDate(row.paid_on)}`}
                      </p>
                    </div>
                    <Chip tone="paid">Paid</Chip>
                  </div>

                  {/* How they actually paid it (0317). Every part, in the order
                      it was taken — a receipt whose modes a family cannot
                      recognise is one they ring the office about. Nothing here
                      truncates: a line clipped at "Cash ₹2,000 · Online tra…"
                      says less than the single word it replaced. */}
                  <p className="text-xs text-muted-foreground">
                    {row.parts.length > 0
                      ? `By ${row.parts
                          .map(
                            (part) =>
                              `${MODE_LABELS[part.mode] ?? part.mode} ${formatCurrency(part.amount)}`,
                          )
                          .join(' + ')}`
                      : `By ${MODE_LABELS[row.payment_mode] ?? row.payment_mode}`}
                    {row.receipt_no ? ` · Receipt ${row.receipt_no}` : ''}
                  </p>

                  {row.heads.length > 0 ? (
                    <ForWhat
                      title="You paid for"
                      lines={[
                        ...row.heads.map((line) => ({
                          head: line.head,
                          note: line.installment,
                          amount: line.amount,
                        })),
                        ...(unallocated > 0
                          ? [{ head: `Towards ${row.fee_for}`, note: null, amount: unallocated }]
                          : []),
                      ]}
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">Towards {row.fee_for}</p>
                  )}

                  {/* Save the PDF. The one document a school hands over as
                      proof of payment — so the button says the word. Download
                      only: there is no printer behind a phone. */}
                  {canDownload ? (
                    <ParentReceiptActions
                      receiptId={row.id}
                      label={row.receipt_no ?? 'receipt'}
                      appearance="labelled"
                    />
                  ) : null}
                </li>
              );
            })}
          </PanelList>
        )}
      </PortalPanel>

      <ParentOnlinePayments studentId={child.id} />
    </>
  );
}
