'use client';

import { Ban, Loader2, ReceiptText, TriangleAlert, Undo2 } from '@/components/icons';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { loadReceiptDetail, type ReceiptDetail } from '@/features/fees/actions';
import { ReceiptActions } from '@/features/fees/receipt-actions-button';
import { MODE_LABELS, type PaymentMode } from '@/features/fees/collection-rules';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate, formatDateTime, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * One receipt, opened up.
 *
 * ── What a register could not answer before this ───────────────────────────
 * Every fee list in this module showed a receipt as five facts — number, payer,
 * mode, date, total — and stopped. The question people actually arrive with is
 * the sixth: *what did that ₹12,000 pay for?* Answering it meant printing the
 * receipt, which is a signed-looking document produced to settle a phone call,
 * and which a reader without the `print` grant could not produce at all. So the
 * commonest question at a fee counter was the one the fee screens could not be
 * asked.
 *
 * This panel is that answer, and it is arranged as a RECONCILIATION rather than
 * as a profile, because that is the shape of every real use of it:
 *
 *   what arrived  →  how it arrived  →  what it settled  →  what happened since
 *
 * The reader is nearly always holding one figure and trying to find out where
 * it went, so the lines add up in public: the breakdown carries its own total,
 * and anything the lines do NOT account for is stated as its own row rather
 * than left for the reader to subtract. A receipt whose parts do not reach its
 * total is the single most useful thing this screen can surface, and the old
 * behaviour was to show the total alone and let the difference stay invisible.
 *
 * ── Why it loads on open and not with the page ─────────────────────────────
 * A register lists five hundred receipts and a reader opens one. Resolving the
 * allocations, tenders, tax policy, refunds and actor names for all of them to
 * populate a panel nobody may open would put that work on every page load; the
 * dialog fetches its own receipt on the click that needs it.
 */
export function ReceiptDetailDialog({
  receiptId,
  receiptNo,
  canPrint,
  children,
}: {
  receiptId: string;
  receiptNo: string | null;
  /** Whether this reader may produce the document itself. Reading it is `view`. */
  canPrint: boolean;
  /** The row's own trigger — a receipt number, a button, a menu item. */
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<ReceiptDetail | null>(null);
  const [pending, startTransition] = useTransition();

  function show() {
    setOpen(true);
    // Re-read on every open rather than caching: a receipt is cancelled and
    // refunded from other screens, and a panel that remembered "Paid" after a
    // colleague voided it is worse than one that takes a moment.
    startTransition(async () => {
      const result = await loadReceiptDetail(receiptId);
      if (!result.ok) {
        setOpen(false);
        notifyActionFailure(result);
        return;
      }
      setDetail(result.data);
    });
  }

  return (
    <>
      <span onClick={show}>{children}</span>

      <Dialog open={open} onOpenChange={setOpen}>
        {/* `sm:` or it loses to the base `sm:max-w-lg` and renders at 512px. */}
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader icon={ReceiptText}>
            <DialogTitle className="-wrap">
              <span className="font-mono">{receiptNo ?? 'Receipt'}</span>
              {detail && <StatusBadge status={detail.status} />}
            </DialogTitle>
            <DialogDescription>
              {detail
                ? `${detail.payerName}${detail.className ? ` · ${detail.className}` : ''}`
                : 'Opening the receipt…'}
            </DialogDescription>
          </DialogHeader>

          {pending || !detail ? (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              Reading the receipt…
            </p>
          ) : (
            <Body detail={detail} canPrint={canPrint} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * What a refund's state means to the person reading the receipt.
 *
 * The raw words are a workflow's vocabulary, not a clerk's: "approved" says
 * nothing about whether the family has the money, which is the only thing being
 * asked. Anything this map does not cover falls back to the word itself, title-
 * cased, so a status added later reads as English rather than as a database
 * value.
 */
const REFUND_STATUS: Record<string, string> = {
  pending: 'Awaiting a decision',
  approved: 'Paid back',
  rejected: 'Refused',
  cancelled: 'Withdrawn',
};

function StatusBadge({ status }: { status: ReceiptDetail['status'] }) {
  if (status === 'cancelled') return <Badge variant="destructive">Cancelled</Badge>;
  if (status === 'bounced') return <Badge variant="warning">Bounced</Badge>;
  return <Badge variant="success">Paid</Badge>;
}

function Body({ detail, canPrint }: { detail: ReceiptDetail; canPrint: boolean }) {
  const kept = detail.amount - detail.refundedApproved;

  return (
    <div className="grid gap-4">
      {/* ── Withdrawn, said first ──────────────────────────────────────────
          Above the money rather than under it. Somebody reading a cancelled
          receipt has to know that before they read a single figure on it —
          under the total, the number is quoted down a telephone first and the
          cancellation found afterwards. */}
      {detail.cancellation && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <Ban className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <p>
            {detail.cancellation.bounced
              ? 'The bank returned this payment'
              : 'This receipt was cancelled'}{' '}
            on {formatDate(detail.cancellation.at)}
            {detail.cancellation.by && ` by ${detail.cancellation.by}`}.{' '}
            {detail.cancellation.noteNo ? (
              <>
                Cancellation note{' '}
                <span className="font-mono font-medium">{detail.cancellation.noteNo}</span> was
                issued.
              </>
            ) : (
              'It was voided before cancellation notes were numbered, so there is no note behind it.'
            )}{' '}
            Nothing on it is owed to the school and nothing on it counts as collected.
          </p>
        </div>
      )}

      {/* ── What arrived ────────────────────────────────────────────────── */}
      <section className="overflow-hidden rounded-md border border-border">
        <div className="bg-gradient-to-br from-primary-subtle/60 to-transparent px-4 py-3">
          <p className="eyebrow">Received</p>
          <p className="mt-0.5 text-3xl font-semibold tabular-nums">
            {formatCurrency(detail.amount)}
          </p>
          {detail.refundedApproved > 0 && (
            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
              less {formatCurrency(detail.refundedApproved)} refunded —{' '}
              <span className="font-medium text-foreground">{formatCurrency(kept)}</span> kept
            </p>
          )}
        </div>
        <dl className="grid gap-x-4 gap-y-2.5 border-t border-border p-4 sm:grid-cols-2">
          <Fact label="Collected on" value={formatDate(detail.paidOn)} />
          {/* Said only when the two differ. On an ordinary receipt they are the
              same day, and stating it twice is noise; when they differ, the
              pair IS the fact — a back-dated receipt read as a same-day one is
              how a day book stops agreeing with a drawer. */}
          {detail.backDated && (
            <Fact
              label="Entered"
              value={formatDateTime(detail.enteredAt)}
              hint="Back-dated, meaning it was entered after the day it is counted under"
            />
          )}
          <Fact label="Collected by" value={detail.collectedBy ?? 'Not recorded'} />
          <Fact label="Towards" value={detail.feeFor} />
          {detail.admissionNo && <Fact label="Admission no" value={detail.admissionNo} />}
          {detail.sessionName && <Fact label="Academic year" value={detail.sessionName} />}
          {detail.remark && <Fact label="Remark" value={detail.remark} />}
        </dl>
      </section>

      {/* ── How it arrived ──────────────────────────────────────────────── */}
      <Panel title="How it was paid">
        {detail.tenders.length > 0 ? (
          /* A split says every part, not just the largest (0317). "Online
             transfer" over a receipt that was ₹2,000 cash and ₹8,000 transfer
             is exactly the reading that puts a drawer out by ₹2,000. */
          <ul className="divide-y divide-border">
            {detail.tenders.map((tender, index) => (
              <li
                key={`${tender.mode}-${index}`}
                className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm"
              >
                <span className="min-w-0">
                  {tender.label}
                  {tender.reference && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      Ref {tender.reference}
                    </span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums">{formatCurrency(tender.amount)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-2.5 text-sm">
            {MODE_LABELS[detail.mode as PaymentMode] ?? detail.mode}
            {detail.reference && (
              <span className="ml-2 text-xs text-muted-foreground">Ref {detail.reference}</span>
            )}
          </p>
        )}
      </Panel>

      {/* ── What it settled ─────────────────────────────────────────────── */}
      <Panel title="What it settled">
        {detail.lines.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            Nothing on this receipt was matched to a fee head. The money is held on
            account, not set against any demand.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr className="text-left [&>th]:px-4 [&>th]:py-2 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:uppercase [&>th]:text-muted-foreground">
                <th>Head</th>
                <th>Instalment</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {detail.lines.map((line, index) => (
                <tr key={`${line.particular}-${index}`}>
                  <td className="px-4 py-2.5">
                    {line.particular}
                    {/* Filled only on an ARREAR — the one case a single receipt
                        spans two years, and then it is the most important word
                        on the row (0275). */}
                    {line.session && (
                      <Badge variant="secondary" className="ml-2">
                        {line.session}
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{line.installment || '—'}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {formatCurrency(line.amount)}
                    {/* The penalty on THIS line, recorded since 0064 and shown
                        nowhere until 0542 — so a clerk could see a receipt's
                        total penalty and never which instalment ran late, which
                        is the question a parent disputing it asks. */}
                    {line.fine > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {`+ ${formatCurrency(line.fine)} late fee`}
                      </span>
                    )}
                    {line.concession > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {`priced at ${formatCurrency(line.amount + line.concession)}, less ${formatCurrency(line.concession)}`}
                      </span>
                    )}
                    {line.tax > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        incl. {formatCurrency(line.tax)} tax at {line.taxRate}%
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-border">
              <tr className="[&>td]:px-4 [&>td]:py-2.5">
                <td colSpan={2} className="font-medium">
                  Allocated to heads
                </td>
                <td className="text-right font-semibold tabular-nums">
                  {formatCurrency(detail.lineTotal)}
                </td>
              </tr>
              {detail.fineAmount > 0 && (
                <tr className="[&>td]:px-4 [&>td]:pb-2.5 text-muted-foreground">
                  <td colSpan={2} className="text-xs">
                    of which late fee
                  </td>
                  <td className="text-right text-xs tabular-nums">
                    {formatCurrency(detail.fineAmount)}
                  </td>
                </tr>
              )}
              {/* What the school gave away on these lines (0542). Named and NOT
                  added in: nobody handed it over, so a total that counted it
                  would overstate the morning's takings by the discount. */}
              {detail.concession.amount > 0 && (
                <tr className="[&>td]:px-4 [&>td]:pb-2.5 text-muted-foreground">
                  <td colSpan={2} className="text-xs">
                    {detail.concession.names.length > 0
                      ? `concession allowed — ${detail.concession.names.join(' · ')}`
                      : 'concession allowed'}
                  </td>
                  <td className="text-right text-xs tabular-nums">
                    {formatCurrency(detail.concession.amount)}
                  </td>
                </tr>
              )}
              {/* Money taken and deliberately not set against anything — a
                  deposit, or change left on account (0281). A liability, not
                  income, so it is named rather than folded into the total. */}
              {detail.walletCredit > 0 && (
                <tr className="[&>td]:px-4 [&>td]:py-2.5">
                  <td colSpan={2}>
                    Held on the student&rsquo;s wallet
                    <span className="block text-xs text-muted-foreground">
                      Taken now, owed back or spent later. It is not income until it settles a demand.
                    </span>
                  </td>
                  <td className="text-right tabular-nums">
                    {formatCurrency(detail.walletCredit)}
                  </td>
                </tr>
              )}
            </tfoot>
          </table>
        )}

        {/* The reconciliation, stated rather than left to be noticed. Nearly
            always absent: it appears only when the parts genuinely do not
            reach the total, which is the state somebody chasing a mismatch
            opened this panel to find. */}
        {detail.unaccounted !== 0 && (
          <p className="flex items-start gap-2 border-t border-warning/40 bg-warning/5 p-3 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
            <span>
              <span className="font-medium tabular-nums">
                {formatCurrency(Math.abs(detail.unaccounted))}
              </span>{' '}
              {detail.unaccounted > 0
                ? 'of this receipt is not accounted for by any head or by the wallet.'
                : 'more has been allocated than this receipt received.'}{' '}
              The total on the paper and the parts behind it do not agree — worth raising before
              the day is filed.
            </span>
          </p>
        )}
      </Panel>

      {/* ── Tax, where the school charges any ───────────────────────────── */}
      {detail.tax.amount > 0 && (
        <Panel title={`${detail.tax.label} inside this receipt`}>
          <ul className="divide-y divide-border">
            {detail.tax.components.map((component) => (
              <li
                key={component.label}
                className="flex items-baseline justify-between gap-3 px-4 py-2 text-sm"
              >
                <span>
                  {component.label} at {component.percent}%
                </span>
                <span className="tabular-nums">{formatCurrency(component.amount)}</span>
              </li>
            ))}
          </ul>
          <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
            Already inside the {formatCurrency(detail.amount)} above — money arrives tax-inclusive
            under either basis, so this is broken out of the receipt, never added to it.
            {detail.tax.registration && ` Registration ${detail.tax.registration}.`}
          </p>
        </Panel>
      )}

      {/* ── What has happened since ─────────────────────────────────────── */}
      {detail.refunds.length > 0 && (
        <Panel title="Refunded against this receipt">
          <ul className="divide-y divide-border">
            {detail.refunds.map((refund, index) => (
              <li key={refund.refundNo ?? index} className="px-4 py-2.5 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Undo2 className="size-3.5 text-muted-foreground" aria-hidden />
                    <span className="font-mono">{refund.refundNo ?? 'Not yet numbered'}</span>
                    <Badge
                      variant={
                        refund.status === 'approved'
                          ? 'success'
                          : refund.status === 'pending'
                            ? 'warning'
                            : 'outline'
                      }
                    >
                      {REFUND_STATUS[refund.status] ?? titleCase(refund.status)}
                    </Badge>
                  </span>
                  <span className="tabular-nums">{formatCurrency(refund.amount)}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {formatDate(refund.at)} — {refund.reason}
                </p>
              </li>
            ))}
          </ul>
          {detail.refundPending > 0 && (
            <p className="border-t border-border px-4 py-2 text-xs text-warning-strong">
              {formatCurrency(detail.refundPending)} is asked for and not yet decided. Nothing has
              left the school for it, so it is not taken off what was collected.
            </p>
          )}
        </Panel>
      )}

      {/* ── The paper itself ────────────────────────────────────────────── */}
      {canPrint && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface/60 p-3">
          <p className="text-sm text-muted-foreground">
            {detail.status === 'live'
              ? 'Reissue the receipt under the number it was issued with.'
              : 'This receipt no longer stands — reprinting it asserts a payment the school has voided.'}
          </p>
          {detail.status === 'live' ? (
            <ReceiptActions
              receiptId={detail.id}
              receiptNo={detail.receiptNo}
              appearance="labelled"
            />
          ) : (
            <Button size="sm" variant="outline" disabled title="A cancelled receipt cannot be reissued">
              Reprint unavailable
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="eyebrow">{label}</dt>
      {/* `break-words`, not `truncate`: a grid item is `min-width:auto`, so a
          long remark in a truncating cell widens the whole dialog instead of
          clipping inside it. */}
      <dd className="text-sm break-words">{value}</dd>
      {hint && <dd className="text-xs text-warning-strong">{hint}</dd>}
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={cn('overflow-hidden rounded-md border border-border')}>
      <h3 className="border-b border-border bg-muted/40 px-4 py-2 text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}
