'use client';

import { DocumentRowActions } from '@/components/shared/document-row-actions';
import { myReportCard } from '@/features/exams/my-report-card';

/**
 * Save one child's report card, from the family's own results page.
 *
 * ── Why this replaced the pop-up ───────────────────────────────────────────
 * `MyReportCardButton` opened a second window and wrote the card into it. That
 * was the only way to see the card at all, and it had two problems a family
 * feels and a clerk does not: a pop-up blocker eats it on roughly one machine
 * in three, and having got the window open there was still nothing to press —
 * no print, no file. A parent who wanted to keep the card was being handed a
 * browser window and left to work it out.
 *
 * It is gone now rather than merely unused: deleting it from the parent portal
 * and leaving the component in the tree is how `/my/results` went on opening
 * pop-ups at students for as long as it did. The file is deleted, so the next
 * results screen somebody writes cannot reach for it.
 *
 * `DocumentRowActions` is the control every register in the staff app already
 * puts at the end of a document row, and it settles both: Print goes through a
 * hidden frame, so there is nothing to block and the results page stays behind
 * the print sheet, and Download hands over a real PDF rather than a print
 * dialog somebody has to know to "Save as PDF" from.
 *
 * The file is laid out on the design the school STAMPED on the publication
 * (0140), which is also the design the office prints from — so the card a
 * family keeps and the card in the school's file are the same document.
 *
 * ── Why only Download ──────────────────────────────────────────────────────
 * Print is not offered anywhere in the parent portal (asked for directly). The
 * portal is a phone screen with no printer behind it; the PDF is the thing a
 * family can actually keep, forward, or carry to a shop. The staff side, which
 * has a printer and a parent at the counter, still offers both.
 *
 * `appearance="labelled"` because this sits in a panel head with room for the
 * word, and "Download" spelled out is worth more to a family than to a clerk
 * working down a column of forty receipts.
 */
export function MyReportCardActions({
  examId,
  studentId,
  /** The exam's name, so the tooltips and the saved file say which card. */
  examName,
}: {
  examId: string;
  studentId: string;
  examName: string;
}) {
  return (
    <DocumentRowActions
      load={() => myReportCard({ examId, studentId })}
      label={`the ${examName} report card`}
      appearance="labelled"
      offer="download"
    />
  );
}
