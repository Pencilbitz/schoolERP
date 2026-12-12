/**
 * Writing a spreadsheet a school can actually open.
 *
 * Every fee screen ends the same way: somebody asks for it in Excel. The
 * admission module grew its own escaping inline, which worked, and the second
 * copy of that logic is where the two start to differ — so it lives here, with
 * no DOM and no imports, which is also what lets G8 assert it.
 *
 * ── Formula injection is the reason this is not four lines ──────────────────
 * A cell beginning `=`, `+`, `-`, `@`, or a tab/CR is a FORMULA to Excel,
 * LibreOffice and Google Sheets — including `=cmd|'/c calc'!A1`, which several
 * of them will offer to run. The values here come from parents: a student named
 * `+Ravi`, a remark pasted from an email, a reference number a clerk typed. A
 * school opening its own dues list should not be executing what somebody wrote
 * into an admission form.
 *
 * The defence is a leading apostrophe, which every spreadsheet reads as "this
 * is text" and does not display. Quoting alone does NOT help: `"=1+1"` is still
 * evaluated once the quotes are stripped by the parser.
 */

const RISKY = /^[=+\-@\t\r]/;

/** One cell, escaped for RFC 4180 and defused for spreadsheets. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  // A number typed by us is not user input and stays a number, so a column of
  // amounts still sums in the spreadsheet. `-500` from a Number is arithmetic;
  // `-500` from a text field is somebody's idea of a joke.
  const defused = typeof value !== 'number' && RISKY.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(defused) ? `"${defused.replace(/"/g, '""')}"` : defused;
}

/**
 * A whole sheet.
 *
 * `\r\n` per RFC 4180, and a byte-order mark in front, without which Excel on
 * Windows reads UTF-8 as Latin-1 and every Hindi name in the file arrives as
 * mojibake. Both are the difference between a file a school uses and one they
 * send back saying it is broken.
 */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))];
  return `﻿${lines.join('\r\n')}`;
}

/**
 * Hand it to the browser.
 *
 * Client-side only, and deliberately not a route: the rows are already on the
 * page, and asking the server for them again would produce a file that can
 * disagree with what the reader is looking at.
 */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Reading one back.
 *
 * The writer above has always been half the story: a school that can download
 * its data asks, immediately and every time, to send a corrected copy back. RFC
 * 4180 quoting is the whole of the difficulty — a subject called
 * `Physics, Practical` is ONE cell, and a splitter that does not know that
 * imports half a name and reports the other half as a column nobody recognises.
 *
 * Tabs are accepted as separators alongside commas, because a person pasting
 * three columns out of Excel into a text box produces tab-separated text and
 * has no idea that they have.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some((value) => value !== '')) rows.push(row);
    row = [];
  };

  // The byte-order mark the writer above emits, and the one Excel emits, would
  // otherwise become part of the first header and stop it matching anything.
  const source = text.replace(/^﻿/, '');

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];

    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') quoted = true;
    else if (char === ',' || char === '\t') endCell();
    else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }

  endRow();
  return rows;
}
