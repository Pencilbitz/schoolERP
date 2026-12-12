'use server';

import { getAcademicYear } from '@/lib/academic-year';
import { fail, ok, type ActionResult } from '@/lib/actions/result';
import { buildReportWorkbook, type WorkbookColumn } from '@/lib/report-workbook';
import { requirePage } from '@/lib/auth/session';
import { schoolToday } from '@/lib/school-time';
import {
  findReport,
  type ReportColumn,
  type ReportFilters,
  type ReportRow,
} from '@/features/admission/reports/definitions';
import { runReport } from '@/features/admission/reports/queries';

/**
 * The Excel export for an admission report.
 *
 * ── Why the rows are not sent up from the page ─────────────────────────────
 * The obvious shape is for the client to post the table it is already holding.
 * That breaks on the reports worth exporting: the detailed list runs to tens of
 * thousands of rows and a server action body is capped at a megabyte, so the
 * export would fail on exactly the report somebody opened it for. The screen
 * sends what it is looking AT — the filters, the columns left visible, the text
 * in the search box — and the server runs the same query again and writes the
 * file from that.
 *
 * It also means the file cannot disagree with the permission: `runReport` does
 * its own `requirePage` and reads as the caller, so an export is never a way
 * around a grant the screen enforces.
 */
export async function exportAdmissionReportXlsx(input: {
  slug: string;
  filters: ReportFilters;
  /** The columns still ticked in the Columns menu, in the order shown. */
  visibleColumns: string[];
  /** Whatever is in the table's search box, applied the same way. */
  search: string;
  schoolName: string;
}): Promise<ActionResult<{ filename: string; base64: string; rows: number }>> {
  const definition = findReport(input.slug);
  if (!definition) return fail('That report does not exist.');
  if (definition.unavailable) return fail(definition.unavailable);

  try {
    await requirePage(definition.page, 'view');

    const year = await getAcademicYear();
    // 'file' — the workbook is written here and streamed out, so it is bounded
    // by what a report may READ, not by what a browser can hold. This is the
    // path the screen's own refusal points people at.
    const result = await runReport(input.slug, input.filters, 'file');

    const chosen = new Set(input.visibleColumns);
    const columns: ReportColumn[] = chosen.size
      ? result.columns.filter((column) => chosen.has(column.key))
      : result.columns;

    const rows = matching(result.rows, columns, input.search);

    const buffer = await buildReportWorkbook({
      schoolName: input.schoolName,
      title: definition.title,
      subtitle: subtitle(definition.description, year.selected?.name ?? null, input, rows.length),
      columns: columns as WorkbookColumn[],
      rows,
      caveats: result.caveats,
    });

    return ok({
      filename: filename(input.slug, year.selected?.name ?? null),
      base64: buffer.toString('base64'),
      rows: rows.length,
    });
  } catch (cause) {
    // A report that will not run says why — "narrow the date range" is
    // actionable in a way that "export failed" is not.
    return fail(cause instanceof Error ? cause.message : 'Could not build the workbook.');
  }
}

/**
 * The table's search box, reproduced.
 *
 * TanStack's global filter is a case-insensitive substring test against each
 * visible column's raw value, matching a row if any one of them hits. Anything
 * cleverer here and the file would hold a different set of rows from the screen
 * that asked for it.
 */
function matching(rows: ReportRow[], columns: { key: string }[], search: string): ReportRow[] {
  const term = search.trim().toLowerCase();
  if (!term) return rows;

  return rows.filter((row) =>
    columns.some((column) => {
      const value = row[column.key];
      return value !== null && value !== undefined && String(value).toLowerCase().includes(term);
    }),
  );
}

/** The line under the title: what was asked for, so the file can be read cold. */
function subtitle(
  description: string,
  sessionName: string | null,
  input: { filters: ReportFilters; search: string },
  rowCount: number,
): string {
  const applied = [
    input.filters.from || input.filters.to
      ? `${input.filters.from ?? 'the beginning'} to ${input.filters.to ?? 'today'}`
      : null,
    input.filters.classApplied,
    input.filters.stage,
    input.filters.outcome,
    input.filters.source,
    input.search.trim() ? `search “${input.search.trim()}”` : null,
  ].filter(Boolean);

  return [
    description,
    sessionName ? `Session ${sessionName}` : 'All sessions',
    applied.length ? `Filtered by ${applied.join(', ')}` : 'No filters applied',
    `${rowCount} row(s)`,
  ].join('  ·  ');
}

/**
 * Dated on the school's clock, not the server's.
 *
 * This runs wherever the app is deployed, and `toISOString()` there is UTC —
 * a workbook built at 9am in Coimbatore would be stamped with the day before
 * for the first five and a half hours of every day.
 */
function filename(slug: string, sessionName: string | null): string {
  const session = sessionName ? `-${sessionName.replace(/\W+/g, '-')}` : '';
  return `${slug}${session}-${schoolToday()}.xlsx`;
}
