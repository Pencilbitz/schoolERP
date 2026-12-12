import 'server-only';

import {
  buildReportWorkbook,
  type WorkbookColumn,
  type WorkbookFormat,
} from '@/lib/report-workbook';

/**
 * A one-sheet workbook for a report that is already a flat table — the
 * Shortage, Irregular and Summary "by class" reports all shape their rows to
 * `headers`/`rows` and call this once (`attendance-summary-workbook.ts` stays
 * separate because its shape — one fixed row per student on the roll — is a
 * load-bearing contract for the state-return export and the scheduled email,
 * not a report-specific table).
 *
 * The writing itself moved to `lib/report-workbook`, which types each cell from
 * its column's declared format. These callers have no such declaration — they
 * hand over two string arrays — so the format is inferred from the column's own
 * contents below. A column of numbers becomes numbers, right-aligned and
 * summable; a column of ISO dates becomes dates, sortable; anything mixed stays
 * text, because guessing wrong is worse than leaving it alone.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T|$)/;

/** What a whole column looks like, judged from every value in it. */
function inferFormat(values: (string | number)[]): WorkbookFormat {
  const present = values.filter((value) => value !== '' && value !== null && value !== undefined);
  if (present.length === 0) return 'text';
  if (present.every((value) => typeof value === 'number')) return 'number';
  if (present.every((value) => typeof value === 'string' && ISO_DATE.test(value))) return 'date';
  return 'text';
}

export async function buildSimpleReportWorkbook(input: {
  schoolName: string;
  title: string;
  headers: string[];
  rows: (string | number)[][];
}): Promise<Buffer> {
  const { schoolName, title, headers, rows } = input;

  const columns: WorkbookColumn[] = headers.map((label, index) => ({
    key: String(index),
    label,
    format: inferFormat(rows.map((row) => row[index])),
  }));

  return buildReportWorkbook({
    schoolName,
    title,
    subtitle: `${rows.length} row(s)`,
    columns,
    rows: rows.map((values) => Object.fromEntries(values.map((value, index) => [String(index), value]))),
  });
}
