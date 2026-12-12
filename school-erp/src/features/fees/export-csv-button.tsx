'use client';

import { Download } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { downloadCsv, toCsv } from '@/lib/csv';

/**
 * Take this screen to a spreadsheet.
 *
 * The rows are handed in already shaped, not fetched again: the file has to be
 * the thing on screen. A button that re-queried would produce a download that
 * quietly disagrees with the totals the reader is looking at — different by a
 * receipt taken in the seconds between, or by a filter the query does not know
 * about, and there is no way to tell from the file which one you have.
 *
 * That also means the export inherits the screen's limits, including the
 * 1,000-row cap, which is why the screens that can truncate say so on the page
 * rather than leaving the CSV to imply completeness it does not have.
 */
export function ExportCsvButton({
  filename,
  headers,
  rows,
  label = 'Export',
  disabled,
}: {
  /** Without `.csv` — the date is appended here so every file sorts by when it was taken. */
  filename: string;
  headers: string[];
  rows: (string | number | null)[][];
  label?: string;
  disabled?: boolean;
}) {
  function save() {
    // The clock is read in the handler, never during render: a component that
    // reads it while rendering produces different output from identical props,
    // which the React compiler refuses to optimise and a reader cannot predict.
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(`${filename}-${stamp}.csv`, toCsv(headers, rows));
  }

  return (
    <Button variant="outline" size="sm" onClick={save} disabled={disabled || rows.length === 0}>
      <Download className="size-4" aria-hidden />
      {label}
    </Button>
  );
}
