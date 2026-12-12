'use server';

import { fail, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { buildReportWorkbook } from '@/lib/report-workbook';
import type { ReportSheetColumn, ReportSheetRow } from '@/features/reports/report-sheet';

/**
 * Excel for the platform console's own reports.
 *
 * ── Why not the shared door ────────────────────────────────────────────────
 * `exportReportWorkbook` guards on `requirePage`, which resolves a TENANT
 * first. A console operator has `school_id` null and belongs to no school, so
 * that check cannot pass for them and would not mean anything if it did — the
 * authority here is the operator's console role, which is what `requireModule`
 * reads. Same builder, same shape of file, different door.
 *
 * The rows arrive from the client for the same reason they do everywhere else:
 * the file has to be the twelve months the operator is looking at, not a
 * re-query that may have moved since the page was drawn.
 */
export async function exportPlatformReportWorkbook(input: {
  title: string;
  subtitle?: string;
  columns: ReportSheetColumn[];
  rows: ReportSheetRow[];
  /** Without the date or the extension — both are appended here. */
  filenameBase: string;
}): Promise<ActionResult<{ filename: string; base64: string; rows: number }>> {
  try {
    await requireModule('reports', 'export');

    if (input.columns.length === 0) return fail('There were no columns to export.');

    const buffer = await buildReportWorkbook({
      // The console is the platform, not a school — so the sheet is headed with
      // the product rather than with a tenant that does not apply.
      schoolName: 'SchoolRadar — platform',
      title: input.title,
      subtitle: input.subtitle ?? `${input.rows.length} row(s)`,
      columns: input.columns,
      rows: input.rows,
    });

    return ok({
      filename: `${input.filenameBase}.xlsx`,
      base64: buffer.toString('base64'),
      rows: input.rows.length,
    });
  } catch {
    return fail('Could not build the workbook.');
  }
}
