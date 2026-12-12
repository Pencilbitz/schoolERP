'use client';

import { AlertTriangle } from '@/components/icon-set';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { AdmissionReceiptRender } from '@/features/admission/print-schema';

/** Where a school designs the paper its admission counter hands over. */
export const RECEIPT_SETTINGS = '/settings/admission-receipts';

/** The two states a receipt can be in that stop it printing but can be fixed. */
export type BlockedReceipt = Exclude<AdmissionReceiptRender, { status: 'ready' }>;

/**
 * Why the receipt did not print, and what to do about it.
 *
 * The steps are numbered and in the order they must be done, because the two
 * halves of "configured" fail independently and fixing one is not obviously
 * progress: a design that exists but is switched off, and a design that is
 * switched on but mapped to other classes, both look like "I already made one".
 * Each step names the screen it happens on, and the button goes straight there.
 */
export function ReceiptBlockedDialog({
  blocked,
  onClose,
}: {
  blocked: BlockedReceipt | null;
  onClose: () => void;
}) {
  if (!blocked) return null;

  const configuring = blocked.status === 'not_configured';

  const forWhat = configuring
    ? [blocked.className, blocked.feeName ? `“${blocked.feeName}”` : null]
        .filter(Boolean)
        .join(' and ')
    : '';

  const steps = configuring
    ? [
        <>
          Open <strong>Settings → Admission fee receipts</strong>.
        </>,
        <>
          Add a design, or open one you already have. A design with an{' '}
          <strong>empty layout does not count</strong> — it would print a blank page, so it is
          treated as if it were not there.
        </>,
        <>
          Make sure it is switched on. <strong>Available for printing</strong> off means the same
          as no design at all.
        </>,
        <>
          Check who it is for. A design mapped to particular classes or fees serves{' '}
          <strong>only</strong> those — leave everything unticked to make it serve all of them.
          {forWhat ? <> This receipt needs one that covers {forWhat}.</> : null}
        </>,
        <>Come back to this tab and press Print again. Nothing else needs redoing.</>,
      ]
    : [
        <>
          Open the <strong>Record</strong> tab on this enquiry.
        </>,
        <>
          Fill in {blocked.missing.join(' and ')}, then save.
        </>,
        <>Come back here and press Print again.</>,
      ];

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader icon={AlertTriangle} tone="warning">
          <DialogTitle>
            {configuring ? 'No receipt design to print this on' : 'This record is not ready to print'}
          </DialogTitle>
          <DialogDescription>
            {configuring ? (
              <>
                The payment is recorded and nothing has been lost — but this school has not designed
                the receipt {forWhat ? <>for {forWhat}</> : null}, so there is no paper to put it
                on.
              </>
            ) : (
              <>
                A receipt has to name who paid and what they applied for. This one cannot yet, so it
                would print with blanks where those belong.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
          {steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {configuring && (
            <Button asChild onClick={onClose}>
              <Link href={RECEIPT_SETTINGS}>Design a receipt</Link>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
