'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Ban, Download, IndianRupee, Loader2, Printer, Receipt } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { notifyActionFailure } from '@/components/feedback/notice';
import { cancelReceipt, collectApplicationFee } from '@/features/admission/actions';
import { renderAdmissionReceipt } from '@/features/admission/receipt-actions';
import {
  ReceiptBlockedDialog,
  RECEIPT_SETTINGS,
  type BlockedReceipt,
} from '@/features/admission/workspace/receipt-blocked-dialog';
import { collectFeeSchema, type CollectFeeInput } from '@/features/admission/schema';
import {
  ADMISSION_STAGE_LABELS,
  PAYMENT_MODES,
  stageCollectsDocuments,
  stageIndex,
} from '@/features/admission/constants';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDateTime, titleCase } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { ApplicableFee } from '@/features/admission/queries';
import type { AdmissionEnquiryRow, FeeReceiptRow } from '@/types/database';

/**
 * Application-fee collection.
 *
 * ── What the tab enforces ───────────────────────────────────────────────────
 * Money is taken against ONE named fee (0233), never as a loose amount, and
 * only when the school has a receipt design that would print it (0245). Both
 * are re-checked by `collectApplicationFee` — everything here exists so the
 * clerk is told BEFORE filling in a dialog, with the screen to go and fix it
 * on, rather than being refused on submit with no idea what to do about it.
 *
 * Receipts are never deleted: cancelling one soft-deletes it so both "who
 * collected" and "who cancelled" survive, and a cancelled receipt still prints,
 * marked, because an office has to be able to show a family the copy of
 * something that was reversed.
 */
export function FeesTab({
  enquiry,
  receipts,
  applicationFees,
  actorNames,
  sessionName,
  canEdit,
}: {
  enquiry: AdmissionEnquiryRow;
  receipts: FeeReceiptRow[];
  applicationFees: ApplicableFee[];
  actorNames: Record<string, string>;
  sessionName: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [collecting, setCollecting] = useState(false);

  const live = receipts.filter((r) => !r.deleted_at);
  const paid = live.reduce((sum, r) => sum + Number(r.amount), 0);

  const configured = applicationFees.length > 0;
  const due = applicationFees.reduce((sum, fee) => sum + fee.amount, 0);
  const outstanding = configured ? Math.max(due - paid, 0) : null;

  /**
   * Which fees have actually fallen due, and which are still ahead.
   *
   * A fee carries the stage it is collected at (0233), so "due" is a question
   * about this record's position in the pipeline rather than about the tab
   * being open. A fee with no stage is due whenever — the office takes it when
   * it is offered.
   */
  const here = stageIndex(enquiry.status);
  const isDue = (fee: ApplicableFee) =>
    !fee.collect_at_stage || stageIndex(fee.collect_at_stage) <= here;

  const owed = (fee: ApplicableFee) => Math.max(fee.amount - fee.paid, 0);

  /**
   * A fee can be collected when it has fallen due, is not already settled, and
   * the school has something to print its receipt on. All three, because the
   * server insists on all three — a button that opens a dialog the submit
   * cannot survive is worse than a button that says why it is off.
   */
  const collectable = applicationFees.filter(
    (fee) => isDue(fee) && owed(fee) > 0 && fee.has_design,
  );

  /** Due and unpaid, but with no design — the case worth naming on screen. */
  const blocked = applicationFees.filter(
    (fee) => isDue(fee) && owed(fee) > 0 && !fee.has_design,
  );

  /**
   * The tab used to open only at the application stage, full stop. Now that a
   * school can say a fee is collected AT ENQUIRY, that gate would have hidden
   * the money it was configured to take — so the earliest stage any applicable
   * fee names opens it too.
   */
  const earliest = applicationFees
    .map((fee) => (fee.collect_at_stage ? stageIndex(fee.collect_at_stage) : 0))
    .sort((a, b) => a - b)[0];

  const open =
    stageCollectsDocuments(enquiry.status) ||
    (earliest !== undefined && here >= earliest) ||
    live.length > 0;

  if (!open) {
    return (
      <EmptyState
        icon={IndianRupee}
        title="Nothing to collect yet"
        description={
          configured
            ? 'The fees set up for this class fall due at a later stage. Move the record forward to collect them.'
            : 'This class has no application fee yet. Set one up under Settings → Application fees.'
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryTile
          label={applicationFees.length > 1 ? 'Fees due' : 'Application fee'}
          value={configured ? formatCurrency(due) : 'Not set up'}
          hint={
            !configured
              ? 'Set it under Settings → Application fees'
              : `${enquiry.class_applied ?? 'Class'} · ${sessionName ?? 'Session'}`
          }
        />
        <SummaryTile label="Collected" value={formatCurrency(paid)} hint={`${live.length} receipts`} />
        <SummaryTile
          label="Outstanding"
          value={outstanding !== null ? formatCurrency(outstanding) : '—'}
          tone={outstanding !== null && outstanding > 0 ? 'warning' : 'success'}
        />
      </div>

      {configured && (
        <Card>
          <CardContent className="space-y-2">
            <p className="text-sm font-medium">What this applicant owes</p>
            <ul className="divide-y divide-border">
              {applicationFees.map((fee) => (
                <li key={fee.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium">{fee.name}</span>
                  {fee.collect_at_stage && (
                    <Badge variant={isDue(fee) ? 'secondary' : 'info'} className="font-normal">
                      {isDue(fee) ? 'Due' : 'From'} {ADMISSION_STAGE_LABELS[fee.collect_at_stage]}
                    </Badge>
                  )}
                  {owed(fee) <= 0 ? (
                    <Badge variant="secondary" className="font-normal">
                      Paid
                    </Badge>
                  ) : (
                    fee.paid > 0 && (
                      <Badge variant="info" className="font-normal">
                        {formatCurrency(owed(fee))} left
                      </Badge>
                    )
                  )}
                  {!fee.has_design && (
                    <Badge variant="destructive" className="font-normal">
                      No receipt design
                    </Badge>
                  )}
                  <span className="tabular-nums">{formatCurrency(fee.amount)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/*
        The one thing a clerk cannot work out for themselves. A fee with no
        design is not a fee they typed wrong, and the fix is on a settings screen
        they may not have known exists — so it is named, and linked.
      */}
      {canEdit && blocked.length > 0 && (
        <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
          <p className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="size-4" aria-hidden />
            {blocked.length === 1
              ? `“${blocked[0].name}” cannot be collected yet`
              : `${blocked.length} fees cannot be collected yet`}
          </p>
          <p className="mt-1 text-muted-foreground">
            No admission fee receipt has been designed for{' '}
            {enquiry.class_applied ? `${enquiry.class_applied} and ` : ''}
            {blocked.length === 1 ? 'this fee' : 'these fees'}, so there would be nothing to hand
            the family. Money is not taken until there is a receipt to print.
          </p>
          <Button asChild variant="outline" size="sm" className="mt-2">
            <Link href={RECEIPT_SETTINGS}>Design a receipt</Link>
          </Button>
        </div>
      )}

      {canEdit && (
        <div className="flex justify-end">
          <Button onClick={() => setCollecting(true)} disabled={collectable.length === 0}>
            <Receipt className="size-4" aria-hidden />
            Collect fee
          </Button>
        </div>
      )}

      {receipts.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No fee collected yet"
          description="Record a payment to generate a numbered receipt."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y">
              {receipts.map((receipt) => (
                <li
                  key={receipt.id}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {receipt.receipt_no ?? 'Receipt'}
                      <span className="tabular-nums">{formatCurrency(Number(receipt.amount))}</span>
                      {receipt.deleted_at && <Badge variant="destructive">Cancelled</Badge>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {receipt.fee_for} · {titleCase(receipt.payment_mode)} ·{' '}
                      {formatDateTime(receipt.created_at)}
                      {receipt.created_by && ` · by ${actorNames[receipt.created_by] ?? 'Unknown'}`}
                      {receipt.deleted_at &&
                        receipt.deleted_by &&
                        ` · cancelled by ${actorNames[receipt.deleted_by] ?? 'Unknown'}`}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <ReceiptActions receiptId={receipt.id} />
                    {canEdit && !receipt.deleted_at && (
                      <ConfirmDialog
                        trigger={
                          <Button size="sm" variant="ghost" className="text-destructive">
                            <Ban className="size-3.5" aria-hidden />
                            Cancel
                          </Button>
                        }
                        title={`Cancel receipt ${receipt.receipt_no}?`}
                        description="The receipt stays on record marked as cancelled, and the cancellation is written to this enquiry's history."
                        confirmLabel="Cancel receipt"
                        destructive
                        onConfirm={async () => {
                          toastResult(
                            await cancelReceipt(receipt.id, enquiry.id),
                            'Receipt cancelled.',
                          );
                          router.refresh();
                        }}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {collecting && (
        <CollectFeeDialog
          enquiryId={enquiry.id}
          fees={collectable}
          owed={owed}
          onClose={() => setCollecting(false)}
        />
      )}
    </div>
  );
}

function SummaryTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'neutral' | 'success' | 'warning';
}) {
  return (
    <Card>
      <CardContent>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p
          className={
            tone === 'warning'
              ? 'text-xl font-semibold tabular-nums text-warning-strong'
              : tone === 'success'
                ? 'text-xl font-semibold tabular-nums text-success-strong'
                : 'text-xl font-semibold tabular-nums'
          }
        >
          {value}
        </p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

/**
 * Collect one named fee.
 *
 * Mounted only while open, so the fee list and the suggested amount are read
 * once from fresh props rather than kept in sync with a `values` object that
 * has to re-derive them on every render — the version that did keep it open
 * reset the clerk's half-typed amount whenever the page revalidated.
 */
function CollectFeeDialog({
  enquiryId,
  fees,
  owed,
  onClose,
}: {
  enquiryId: string;
  fees: ApplicableFee[];
  owed: (fee: ApplicableFee) => number;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const first = fees[0];

  const form = useForm<CollectFeeInput>({
    resolver: zodResolver(collectFeeSchema),
    defaultValues: {
      enquiry_id: enquiryId,
      application_fee_id: first?.id ?? '',
      amount: first ? owed(first) : ('' as unknown as number),
      payment_mode: 'cash',
      reference_no: '',
      remark: '',
    },
  });

  function onSubmit(values: CollectFeeInput) {
    startTransition(async () => {
      const result = await collectApplicationFee(values);
      if (handleActionResult(form, result, { successMessage: 'Fee collected.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Collect application fee</DialogTitle>
          <DialogDescription>
            A numbered receipt is generated on the design set up for this class and fee.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <SelectField
              control={form.control}
              name="application_fee_id"
              label="Fee"
              required
              options={fees.map((fee) => ({
                label: `${fee.name} · ${formatCurrency(owed(fee))}`,
                value: fee.id,
              }))}
              // Changing the fee re-suggests what is left on it. A clerk who has
              // already typed an amount is not overruled — but a clerk who has
              // not would otherwise be offered the previous fee's figure.
              onValueChange={(value) => {
                const picked = fees.find((fee) => fee.id === value);
                if (picked && !form.formState.dirtyFields.amount) {
                  form.setValue('amount', owed(picked));
                }
              }}
            />
            <TextField
              control={form.control}
              name="amount"
              label="Amount"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              required
              description="A part payment is allowed, but you cannot pay more than the amount outstanding."
            />
            <SelectField
              control={form.control}
              name="payment_mode"
              label="Payment mode"
              options={PAYMENT_MODES.map((mode) => ({ label: titleCase(mode), value: mode }))}
              required
            />
            <TextField
              control={form.control}
              name="reference_no"
              label="Reference / cheque no"
              placeholder="Optional"
            />
            <TextAreaField control={form.control} name="remark" label="Remark" rows={2} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Collect fee
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Print, or download, the school's own receipt.
 *
 * ── Why the print window opens before the await ─────────────────────────────
 * `window.open` after an `await` has crossed a task boundary and every current
 * browser blocks it as a popup. The symptom is "the print button does nothing",
 * intermittently, depending on how fast the server replied. Both the admission
 * form dialog and the fee receipt button learned this the hard way; there is no
 * reason for a third one to learn it again.
 *
 * ── Why download is a separate call, not the same HTML saved ────────────────
 * The server decides whether the document carries the script that raises the
 * print dialog on load. A downloaded file that printed itself the moment it was
 * opened would be unusable as a file, and stripping the script in the browser
 * would put a second, drifting copy of that decision here.
 *
 * ── Why a blocked receipt opens a dialog and not a toast ────────────────────
 * "No receipt has been designed" is not a thing that went wrong, it is a thing
 * the school has not done yet, and the person who pressed Print is usually not
 * the person who designs receipts. A toast states it for four seconds and
 * leaves; the dialog names what is missing, lists the steps in order, and puts
 * the screen that fixes it one click away.
 */
function ReceiptActions({ receiptId }: { receiptId: string }) {
  const [pending, startTransition] = useTransition();
  const [blocked, setBlocked] = useState<BlockedReceipt | null>(null);

  function print() {
    const win = window.open('', '_blank', 'width=900,height=1000');
    if (!win) {
      toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
      return;
    }
    win.document.write('<p style="font:14px sans-serif;padding:24px">Preparing the receipt…</p>');

    startTransition(async () => {
      const result = await renderAdmissionReceipt({ receiptId, mode: 'print' });
      if (!result.ok) {
        win.close();
        notifyActionFailure(result);
        return;
      }
      if (result.data.status !== 'ready') {
        // Closed before the dialog opens: a blank popup left sitting behind the
        // explanation is the thing the clerk clicks back onto and reports as
        // "it printed an empty page".
        win.close();
        setBlocked(result.data);
        return;
      }

      win.document.open();
      win.document.write(result.data.html);
      win.document.close();
      warnAboutBlanks(result.data.unresolved);
    });
  }

  function download() {
    startTransition(async () => {
      const result = await renderAdmissionReceipt({ receiptId, mode: 'download' });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      if (result.data.status !== 'ready') {
        setBlocked(result.data);
        return;
      }

      const blob = new Blob([result.data.html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = result.data.filename;
      link.click();
      URL.revokeObjectURL(url);

      toast.success(`Saved ${result.data.filename}. Open it and print to PDF to keep a copy.`);
      warnAboutBlanks(result.data.unresolved);
    });
  }

  return (
    <>
      <Button size="sm" variant="ghost" onClick={print} disabled={pending}>
        {pending ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <Printer className="size-3.5" aria-hidden />
        )}
        Print
      </Button>
      <Button size="sm" variant="ghost" onClick={download} disabled={pending}>
        <Download className="size-3.5" aria-hidden />
        Download
      </Button>

      <ReceiptBlockedDialog blocked={blocked} onClose={() => setBlocked(null)} />
    </>
  );
}

/**
 * A warning, not an error: an unresolved token renders as itself, which is
 * visible on the paper and gets fixed. Silence here would mean a school handing
 * out receipts with a blank where a field should be and finding out from a
 * parent.
 */
function warnAboutBlanks(unresolved: string[]) {
  if (unresolved.length === 0) return;
  toast.warning(
    `Printed with ${unresolved.length} unfilled field(s): ${unresolved.join(', ')}`,
  );
}
