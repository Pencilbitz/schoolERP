'use server';

import { fail, ok, type ActionResult } from '@/lib/actions/result';
import type { PageKey } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { buildReportWorkbook } from '@/lib/report-workbook';
import type { ReportSheetColumn, ReportSheetRow } from '@/features/reports/report-sheet';

/**
 * Excel, for every report in the product.
 *
 * ── Why one action and not one per module ──────────────────────────────────
 * Because what each module supplies is identical: its own page key, its own
 * columns, and its own rows. Fees, Admission, Library and Discipline had each
 * written this action out — four `'use server'` files differing only in which
 * key they checked and what they named the file — and three more modules had no
 * Excel at all because writing a fifth copy was the price of it. The shape a
 * report comes out as is `buildReportWorkbook`'s problem and always was.
 *
 * ── Why the rows arrive from the client ────────────────────────────────────
 * Because the file has to be the thing on screen. A version that re-queried
 * here would hand back a workbook that quietly disagrees with the totals the
 * reader is looking at — off by a receipt taken in the seconds between, or by
 * a column the reader has hidden, or by a search they have typed — and there
 * is no way to tell from the file which one you have. This is the same
 * reasoning that put Library's and Discipline's rows on the wire first.
 *
 * ── What makes it safe ─────────────────────────────────────────────────────
 * Not the re-query it does not do. `requirePage(pageKey, 'export')` runs on
 * every call, so a login without the export grant for that module cannot turn
 * this into a download whatever it posts — and a caller naming a key it does
 * not hold is refused, so an arbitrary `pageKey` from the client buys nothing.
 * What it can post is its own rows, which it was already displaying.
 *
 * `requirePage` redirects when a page is denied, and a redirect inside an
 * action is an exception; the catch below turns it into a sentence in a toast,
 * which is the right ending for a button the reader pressed by accident on a
 * screen they should not have reached.
 */
export async function exportReportWorkbook(input: {
  /** The module whose export grant this download needs. */
  pageKey: PageKey;
  schoolName: string;
  title: string;
  /** The line under the title: the period, the filters, the row count. */
  subtitle?: string;
  columns: ReportSheetColumn[];
  rows: ReportSheetRow[];
  caveats?: string[];
  /** Without the date or the extension — both are appended here. */
  filenameBase: string;
}): Promise<ActionResult<{ filename: string; base64: string; rows: number }>> {
  try {
    await requirePage(input.pageKey, 'export');

    if (input.columns.length === 0) return fail('There were no columns to export.');

    const buffer = await buildReportWorkbook({
      schoolName: input.schoolName,
      title: input.title,
      subtitle: input.subtitle ?? `${input.rows.length} row(s)`,
      // The sheet and the workbook take the same column declaration, so the
      // screen, the printout and the file cannot describe a column differently.
      columns: input.columns,
      rows: input.rows,
      caveats: input.caveats ?? [],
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
