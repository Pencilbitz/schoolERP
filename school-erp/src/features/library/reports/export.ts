'use server';

import { fail, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { buildReportWorkbook, type WorkbookColumn } from '@/lib/report-workbook';
import { findReport, type ReportResult } from '@/features/library/reports/definitions';

/**
 * Excel export for a Library report (brief §21 — "Excel Export").
 *
 * The rows are already computed on the client (from `runReport`), so this just
 * shapes them into a one-sheet workbook and hands back base64. PDF export is
 * the existing Print button (A4 landscape → the browser's "Save as PDF").
 *
 * The report's own column list goes across untouched rather than being
 * flattened to `headers`/`rows` first. It carries the format of each column,
 * which is what makes a fine arrive as an amount that sums, an issue date as a
 * date that sorts, and every column as wide as what is in it — the previous
 * version stringified the lot and produced a sheet of left-aligned text.
 */
export async function exportLibraryReportXlsx(
  slug: string,
  schoolName: string,
  result: ReportResult,
): Promise<ActionResult<{ filename: string; base64: string }>> {
  const definition = findReport(slug);
  if (!definition) return fail('That report does not exist.');

  try {
    await requirePage(definition.page, 'view');

    const buffer = await buildReportWorkbook({
      schoolName,
      title: definition.title,
      subtitle: `${definition.description}  ·  ${result.rows.length} row(s)`,
      columns: result.columns as WorkbookColumn[],
      rows: result.rows,
      caveats: result.caveats,
    });

    return ok({
      filename: `${slug}-${new Date().toISOString().slice(0, 10)}.xlsx`,
      base64: buffer.toString('base64'),
    });
  } catch {
    return fail('Could not build the workbook.');
  }
}
