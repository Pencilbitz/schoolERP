'use client';

import { ReportExportBar } from '@/components/shared/report-export-bar';
import type { ReportColumn, ReportRow } from '@/features/discipline/report-shape';

export interface ExportPayload {
  /** Heads the workbook and the printed page. */
  title: string;
  /** The line underneath — what is filtered, and how many rows. */
  subtitle?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** What the numbers do NOT include. Travels with the file, not just the screen. */
  caveats?: string[];
  /** Without the date or extension. */
  filenameBase: string;
  schoolName: string;
}

/**
 * PDF, Excel and Print for any Discipline table.
 *
 * ── What this used to be ───────────────────────────────────────────────────
 * CSV, Excel and a button labelled PDF that opened the browser's print window
 * and left the reader to pick "Save as PDF" from it — defended here on the
 * grounds that "this repo carries no PDF engine". It carries one now
 * (`/api/documents/pdf`, headless Chrome), so PDF means a PDF, laid out from
 * the identical markup Print uses.
 *
 * CSV went with it. Excel was sitting beside it doing the same job properly:
 * typed cells, a totals row that is a real SUM formula, and the caveats printed
 * under the table. A flat file for feeding another system is not what anybody
 * was pressing it for.
 *
 * ── Why this is now three lines ────────────────────────────────────────────
 * Because the work moved to where every module shares it. Discipline's own
 * `exportDisciplineWorkbook` action went: the shared `exportReportWorkbook`
 * checks the same `discipline` export grant and builds through the same
 * `buildReportWorkbook`, so the file is byte-for-byte the job it was doing.
 * What remains here is the payload shape the three Discipline panels already
 * assemble, which is worth keeping — it is their vocabulary, not the bar's.
 */
export function ExportButtons({ payload, disabled }: { payload: ExportPayload; disabled?: boolean }) {
  return (
    <ReportExportBar
      pageKey="discipline"
      schoolName={payload.schoolName}
      title={payload.title}
      subtitle={payload.subtitle ?? `${payload.rows.length} row(s)`}
      columns={payload.columns}
      rows={payload.rows}
      caveats={payload.caveats}
      filenameBase={payload.filenameBase}
      disabled={disabled}
    />
  );
}
