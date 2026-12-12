'use client';

import { DocumentRowActions } from '@/components/shared/document-row-actions';
import { renderFeeReceipt } from '@/features/fees/actions';

/**
 * Print or download one receipt, anywhere in the staff app.
 *
 * ── What this replaced ─────────────────────────────────────────────────────
 * `PrintReceiptButton`, which offered print alone and delivered it by opening a
 * pop-up window and writing a self-printing document into it. Three separate
 * things were wrong with that, and all three were things a clerk met rather
 * than things only a reader of the code would notice:
 *
 *  1. **There was no way to a file.** A school asked to email a parent their
 *     receipt — the single most-asked-for fee document there is — had to print
 *     it, choose "Save as PDF" inside the browser's own sheet, find the file,
 *     and attach it. The parent portal had handed families a real PDF since
 *     0340; the office could not produce the same thing.
 *  2. **A pop-up is blocked on roughly one machine in three**, and the symptom
 *     is a button that silently does nothing.
 *  3. **The register went away behind the new window.** A clerk working down a
 *     day's receipts lost their place on every one.
 *
 * `DocumentRowActions` settles all three the way every other register in the
 * app already settles them — a hidden frame for paper, `/api/documents/pdf`
 * for a file — and it is the SAME control the family's own copy comes off
 * (`ParentReceiptActions`). The office and the parent pressing the same button
 * therefore get the same piece of paper, which is the property a receipt
 * register exists to have.
 *
 * The authorisation is unchanged and is the server's: `renderFeeReceipt` is
 * gated on `requirePage('fees', 'print')`, so somebody who may read the
 * collection register is still not thereby entitled to produce a receipt from
 * it. `canPrint` at the call sites hides a button that would refuse; it does
 * not decide anything.
 */
export function ReceiptActions({
  receiptId,
  receiptNo,
  appearance = 'icons',
}: {
  receiptId: string;
  /** The number on the paper — names the buttons and the saved file. */
  receiptNo: string | null;
  appearance?: 'icons' | 'labelled';
}) {
  return (
    <DocumentRowActions
      load={() => renderFeeReceipt(receiptId)}
      label={receiptNo ? `receipt ${receiptNo}` : 'this receipt'}
      appearance={appearance}
    />
  );
}
