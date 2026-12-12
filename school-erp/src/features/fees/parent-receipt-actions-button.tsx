'use client';

import { DocumentRowActions } from '@/components/shared/document-row-actions';
import { renderMyChildsReceipt } from '@/features/fees/parent-receipt-actions';

/**
 * Download one receipt, on the family's own fees page.
 *
 * ── Why it is `DocumentRowActions` and not a button of its own ─────────────
 * That component is what every register in the staff app puts at the end of a
 * document row, and it already settles the two decisions this needs: Print goes
 * through a hidden frame rather than a pop-up (nothing to be blocked, and the
 * page stays behind the print sheet), and Download hands over a real PDF rather
 * than opening a print dialog that a parent has to know to "Save as PDF" from.
 *
 * Reusing it also means the family's copy and the office's copy come off the
 * same control. The staff row and this row differ in exactly one thing — which
 * server action remakes the document, and therefore which authorisation is
 * checked — and that is the only thing that should differ.
 *
 * `appearance` is the caller's, and defaults to the icons. The fees page asks
 * for `"labelled"`: a lone download glyph at the end of a money row is a symbol
 * the reader has to already know, and on a screen built for a parent who may
 * read little English it was the control most worth finding and the one hardest
 * to. Anywhere with a narrow column — a table's last cell — keeps the icon.
 *
 * ── Why the family gets no Print button ────────────────────────────────────
 * Asked for directly: print is not wanted in the portal. It is also the right
 * shape. The portal is read on a phone, where there is no printer at the other
 * end — Print there either does nothing useful or raises a system sheet the
 * parent has to back out of, and it was sitting first in the pair, so it was
 * the button most likely to be pressed. A family wanting paper takes the PDF
 * to a shop or to the school office, which is what they do anyway. The OFFICE
 * keeps both halves, because the office has a printer and a parent in front of
 * it — see `ReceiptActions`.
 */
export function ParentReceiptActions({
  receiptId,
  label,
  appearance = 'icons',
}: {
  receiptId: string;
  /** The receipt number, for the screen-reader labels and the saved file name. */
  label: string;
  /** `'labelled'` where the row has the width to say "Download" in words. */
  appearance?: 'icons' | 'labelled';
}) {
  return (
    <DocumentRowActions
      load={() => renderMyChildsReceipt(receiptId)}
      label={label}
      appearance={appearance}
      offer="download"
    />
  );
}
