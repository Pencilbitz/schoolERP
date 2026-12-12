import { formatCurrency, formatDate, formatDateTime, formatNumber } from '@/lib/format';

/**
 * A report as a printable document.
 *
 * ── One builder, because Print and Download must not disagree ──────────────
 * Every report screen offers both, and they are the same sheet with two
 * endings: Print lays this markup out in a hidden iframe, Download posts the
 * identical string to `/api/documents/pdf` and gets the PDF back from the same
 * engine. That invariant — same markup, two endings — is what every register in
 * this codebase is built on, and the only way to keep it is for there to be one
 * place the markup comes from.
 *
 * It replaced nine copies. Each report module had grown its own `printReport`
 * with its own stylesheet, and they had drifted: three printed the school's
 * name and six did not, two printed the caveats, one right-aligned its figures,
 * and the A4 margins differed by a millimetre or two across the set. A school
 * filing one report beside another could tell which module had produced which.
 *
 * ── Why it is a string and not a component ─────────────────────────────────
 * Because it has to exist before any await. A pop-up or a print frame opened
 * after a task boundary is no longer attributable to a user gesture, and the
 * PDF door takes markup rather than a tree. Rendering React to a string on the
 * client would mean shipping the server renderer to the browser for a table.
 *
 * Nothing in here is interpolated unescaped — the values are student names,
 * remarks typed at a counter and filter labels, and this string is both written
 * into a frame and posted to a renderer.
 */

/** Mirrors `WorkbookColumn.format`, so one declaration drives screen, sheet and file. */
export type ReportSheetFormat = 'text' | 'number' | 'currency' | 'date' | 'percent';

export interface ReportSheetColumn {
  key: string;
  label: string;
  format?: ReportSheetFormat;
  /** Totalled at the foot of the table, and summed in the workbook. */
  total?: boolean;
  /**
   * Right-aligned without being totalled or reformatted.
   *
   * A column that is already a formatted string on screen — '92.4%', '₹1,200'
   * — has no `format`, but a column of figures is still read down its right
   * edge, on paper as on screen.
   */
  numeric?: boolean;
}

export type ReportSheetCell = string | number | boolean | null | undefined;
export type ReportSheetRow = Record<string, ReportSheetCell>;

export interface ReportSheetInput {
  /** Printed above the title. Omitted only where the school is not known. */
  schoolName?: string;
  title: string;
  /** The line under the title: the period, the filters, the row count. */
  subtitle?: string;
  columns: ReportSheetColumn[];
  rows: ReportSheetRow[];
  /**
   * The same "how to read this" notes the screen carries.
   *
   * A report leaves the building as this sheet. Stripping the qualifications on
   * the way out turns "confirmed admissions, excluding those with no class
   * recorded" into a number somebody puts in front of a trustee.
   */
  caveats?: string[];
  /** Portrait suits a four-column list; everything else is read across. */
  orientation?: 'portrait' | 'landscape';
}

const isNumeric = (column: ReportSheetColumn) =>
  column.numeric === true ||
  column.format === 'number' ||
  column.format === 'currency' ||
  column.format === 'percent';

const hasTime = (value: string) => value.includes('T') || value.includes(' ');

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(
    /[<>&"]/g,
    (character) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[character] ?? character,
  );
}

/**
 * What a cell reads as on paper.
 *
 * An em-dash for nothing, rather than a blank: a column of amounts with gaps in
 * it cannot be told apart from a column that failed to load, and a printed
 * sheet has nobody to ask.
 */
export function renderSheetCell(value: ReportSheetCell, column: ReportSheetColumn): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';

  switch (column.format) {
    case 'currency':
      return formatCurrency(Number(value));
    case 'number':
      return Number.isFinite(Number(value)) ? formatNumber(Number(value)) : String(value);
    case 'percent':
      return `${value}%`;
    case 'date':
      return hasTime(String(value)) ? formatDateTime(String(value)) : formatDate(String(value));
    default:
      return String(value);
  }
}

/**
 * The stylesheet, written once.
 *
 * `@page` carries the size and the margins because `page.pdf({
 * preferCSSPageSize: true })` reads them — so the PDF is the print sheet, not
 * an approximation of it. `thead { display: table-header-group }` repeats the
 * header on every sheet of a long report, which is the difference between a
 * forty-page export and a forty-page export somebody can read.
 */
function stylesheet(orientation: 'portrait' | 'landscape'): string {
  return `
  @page { size: A4 ${orientation}; margin: 12mm; }
  body { font: 11px Arial, Helvetica, sans-serif; color: #111; margin: 0; }
  .school { font-size: 12px; font-weight: bold; letter-spacing: .02em; color: #333; margin: 0 0 2px; }
  h1 { font-size: 16px; margin: 0; }
  .meta { color: #555; font-size: 11px; margin: 2px 0 12px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #ccc; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { background: #f2f2f2; font-weight: bold; }
  /* A column of figures is read down its right edge, on paper as on screen. */
  td.num, th.num { text-align: right; white-space: nowrap; }
  tbody tr:nth-child(even) { background: #fafafa; }
  tfoot td { font-weight: bold; background: #f3f4f6; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr { page-break-inside: avoid; }
  .empty { padding: 16px 6px; color: #666; font-style: italic; }
  .notes { margin-top: 12px; font-size: 10px; color: #444; page-break-inside: avoid; }
  .notes ul { margin: 4px 0 0; padding-left: 16px; }
  .notes li { margin-bottom: 2px; }`;
}

/** The totals row, or nothing if no column asked to be totalled. */
function totalsRow(columns: ReportSheetColumn[], rows: ReportSheetRow[]): string {
  if (rows.length === 0 || !columns.some((column) => column.total)) return '';

  const cells = columns.map((column, index) => {
    if (!column.total) {
      return `<td class="${isNumeric(column) ? 'num' : ''}">${index === 0 ? 'Total' : ''}</td>`;
    }
    const sum = rows.reduce((running, row) => running + (Number(row[column.key]) || 0), 0);
    return `<td class="num">${escapeHtml(renderSheetCell(sum, column))}</td>`;
  });

  return `<tfoot><tr>${cells.join('')}</tr></tfoot>`;
}

/**
 * The whole document.
 *
 * `orientation` defaults to landscape: a report is wide more often than it is
 * tall, and a table of eleven columns squeezed onto portrait A4 is unreadable
 * in a way a four-column list on landscape merely is not pretty.
 */
export function buildReportSheetHtml(input: ReportSheetInput): string {
  const {
    schoolName,
    title,
    subtitle,
    columns,
    rows,
    caveats = [],
    orientation = 'landscape',
  } = input;

  const head = columns
    .map((column) => `<th class="${isNumeric(column) ? 'num' : ''}">${escapeHtml(column.label)}</th>`)
    .join('');

  const body =
    rows.length === 0
      ? `<tr><td class="empty" colspan="${Math.max(columns.length, 1)}">Nothing to report — no records matched these filters.</td></tr>`
      : rows
          .map(
            (row) =>
              `<tr>${columns
                .map(
                  (column) =>
                    `<td class="${isNumeric(column) ? 'num' : ''}">${escapeHtml(
                      renderSheetCell(row[column.key], column),
                    )}</td>`,
                )
                .join('')}</tr>`,
          )
          .join('');

  const notes =
    caveats.length > 0
      ? `<div class="notes"><strong>How to read this</strong><ul>${caveats
          .map((caveat) => `<li>${escapeHtml(caveat)}</li>`)
          .join('')}</ul></div>`
      : '';

  return `<!doctype html><html><head><meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>${stylesheet(orientation)}</style></head><body>
${schoolName ? `<p class="school">${escapeHtml(schoolName)}</p>` : ''}
<h1>${escapeHtml(title)}</h1>
<p class="meta">${escapeHtml(subtitle ?? `${rows.length} row(s)`)}</p>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${totalsRow(columns, rows)}</table>
${notes}
</body></html>`;
}
