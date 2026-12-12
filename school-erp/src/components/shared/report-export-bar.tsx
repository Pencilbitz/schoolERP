'use client';

import { FileSpreadsheet, FileText, Printer } from '@/components/icon-set';
import { useCallback } from 'react';
import { toast } from 'sonner';

import { notifyActionFailure } from '@/components/feedback/notice';
import { Button } from '@/components/ui/button';
import {
  buildReportSheetHtml,
  type ReportSheetColumn,
  type ReportSheetRow,
} from '@/features/reports/report-sheet';
import { exportReportWorkbook } from '@/features/reports/export-workbook';
import { useTransition } from '@/hooks/use-transition';
import type { PageKey } from '@/lib/auth/permissions';
import { downloadPdf, printHtml, warmPdfRenderer } from '@/lib/print-frame';
import { cn } from '@/lib/utils';

/**
 * The three ways a report leaves the screen, on every report in the product.
 *
 * ── Why three, and why these three ─────────────────────────────────────────
 * Asked for on 2026-11-30: "add the download PDF, Excel, print — remove CSV".
 * The three are three different jobs, not three formats of one, which is why
 * they are three buttons rather than one menu with the answer hidden inside it:
 *
 * - **PDF** is the file that goes in an email, into a folder, or in front of a
 *   parent. It is laid out through the same engine as Print, from the same
 *   markup, so the attachment and the paper are the same document.
 * - **Excel** is for somebody who will sort, filter and total it. Typed cells,
 *   rupees in lakh/crore grouping, a SUM at the foot, and the report's caveats
 *   printed under the table.
 * - **Print** is paper, now, without leaving the page.
 *
 * ── Why CSV went ───────────────────────────────────────────────────────────
 * It was the default everywhere and nobody's first choice anywhere. A school
 * asking for "the report" opened the CSV in Excel and got untyped columns —
 * amounts that do not sum, dates that do not sort, `2026-08-03T04:52:11+00:00`
 * in a column eight characters wide — and then asked for it again properly.
 * The Excel button was already next to it on four screens and does that job
 * correctly; on the other six, CSV was the only thing offered, which is how a
 * format meant for feeding another system became the one a bursar used. The
 * writer in `lib/csv.ts` stays where it belongs: on the bulk-upload templates,
 * which exist to be read back in.
 *
 * ── Why the rows come in rather than being fetched ─────────────────────────
 * All three read what is on screen — the columns still ticked in the Columns
 * menu, the sort the reader applied, the search they typed. A file that
 * re-queried would be a file that can disagree with the totals being looked at.
 * The caller passes the visible columns and the sorted rows; see
 * `exportReportWorkbook` for why that is safe.
 */

interface ReportExportBarBase {
  schoolName?: string;
  title: string;
  /** The line under the title: the period, the filters, the row count. */
  subtitle?: string;
  /** Visible, in the order the table shows them. */
  columns: ReportSheetColumn[];
  /** Sorted and filtered as the reader sees them. */
  rows: ReportSheetRow[];
  /** The "how to read this" notes, which travel with the file. */
  caveats?: string[];
  /** Without the date or the extension — the date is appended here. */
  filenameBase: string;
  orientation?: 'portrait' | 'landscape';
  /** Hides nothing; greys all three while a filter query is in flight. */
  disabled?: boolean;
  className?: string;
}

/**
 * Where the workbook comes from — exactly one of two places.
 *
 * ── Why a union and not two optional props ─────────────────────────────────
 * Because "neither" is a bar with a dead Excel button and "both" is a reader
 * who cannot tell which file they are about to get. Spelling it as a union
 * makes both unspellable: a caller either names the page key the shared door
 * checks, or supplies its own handler, and `tsc` refuses the other two shapes.
 *
 * The own-handler side exists for Fees, Admission, Library and the platform
 * console. The first three have a server action that RE-QUERIES the report
 * rather than taking the rows off the wire — deliberately, because those can be
 * asked for more rows than the screen holds and the file is meant to carry the
 * lot. The console's operators are not in a tenant at all, so `requirePage`
 * cannot be what guards their download. Handing any of them the shared action
 * would be a downgrade dressed as consistency; so the BUTTON is shared and the
 * work behind it is theirs. PDF and Print still go through the one document
 * builder, which is the part that has to agree.
 *
 * `excelBusy` greys the bar while their own transition runs.
 */
type ReportExportBarExcel =
  | { pageKey: PageKey; onExcel?: never; excelBusy?: never }
  | { pageKey?: never; onExcel: () => void; excelBusy?: boolean };

export type ReportExportBarProps = ReportExportBarBase & ReportExportBarExcel;

/**
 * Today, from the local calendar.
 *
 * Never `toISOString()`: in IST that serialises anything before half past five
 * in the morning to the previous day, so a report run at eight on Monday
 * morning saves under Sunday's date.
 */
function today(): string {
  const now = new Date();
  const month = `${now.getMonth() + 1}`.padStart(2, '0');
  const day = `${now.getDate()}`.padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function ReportExportBar({
  pageKey,
  schoolName,
  title,
  subtitle,
  columns,
  rows,
  caveats,
  filenameBase,
  orientation,
  disabled,
  onExcel,
  excelBusy,
  className,
}: ReportExportBarProps) {
  const [pending, startTransition] = useTransition();
  const busy = pending || excelBusy === true;
  const empty = rows.length === 0;
  const off = disabled || empty;

  /** The document, built the same way for both endings. */
  const sheet = useCallback(
    () =>
      buildReportSheetHtml({
        schoolName,
        title,
        subtitle,
        columns,
        rows,
        caveats,
        orientation,
      }),
    [schoolName, title, subtitle, columns, rows, caveats, orientation],
  );

  const stem = `${filenameBase}-${today()}`;

  const saveWorkbook = () => {
    if (onExcel) {
      onExcel();
      return;
    }

    startTransition(async () => {
      const response = await exportReportWorkbook({
        // Narrowed by the union above: no `onExcel` means a `pageKey`.
        pageKey: pageKey as PageKey,
        schoolName: schoolName ?? '',
        title,
        subtitle,
        columns,
        rows,
        caveats,
        filenameBase: stem,
      });

      if (!response.ok) {
        notifyActionFailure(response, { title: 'Could not build the workbook.' });
        return;
      }

      saveBase64(response.data.base64, response.data.filename);
      toast.success(`Exported ${response.data.rows} row(s) to Excel.`);
    });
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {/* The renderer is opened on the way to the button, not on the press:
          the first download of a server process pays ~1.5s to launch headless
          Chrome and every one after it a quarter of that. That is the whole of
          the "downloads are slow" complaint. */}
      <Button
        size="sm"
        disabled={off || busy}
        onPointerEnter={() => warmPdfRenderer()}
        onFocus={() => warmPdfRenderer()}
        onClick={() =>
          startTransition(async () => {
            await downloadPdf(sheet(), `${stem}.pdf`);
          })
        }
      >
        <FileText className="size-4" aria-hidden />
        {busy ? 'Preparing…' : 'PDF'}
      </Button>

      <Button size="sm" disabled={off || busy} onClick={saveWorkbook}>
        <FileSpreadsheet className="size-4" aria-hidden />
        {busy ? 'Building…' : 'Excel'}
      </Button>

      {/* A hidden iframe, not a second window: nothing is navigated, no
          pop-up blocker is involved, and the report the reader was looking at
          stays on screen behind the browser's print sheet. */}
      <Button size="sm" disabled={off} onClick={() => printHtml(sheet())}>
        <Printer className="size-4" aria-hidden /> Print
      </Button>
    </div>
  );
}

/** The workbook arrives base64 over the action boundary; a Blob is what saves. */
function saveBase64(base64: string, filename: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);

  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
