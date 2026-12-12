import 'server-only';

import ExcelJS from 'exceljs';

/**
 * The remarks spreadsheet — written, read back, and handed back marked up.
 *
 * ── Why remarks get a workbook at all ─────────────────────────────────────
 * `remarks-editor.tsx` argues that remarks are written a few at a time while
 * thinking about a child, and that is true of the class teacher writing them.
 * It is not true of the school that already has them: a principal's line for
 * forty children dictated into a document, last year's card re-used and edited,
 * a subject teacher who keeps their comments in a spreadsheet because that is
 * where they have always kept them. Those arrive as a file, and retyping forty
 * sentences into forty boxes is not a considered act — it is transcription.
 *
 * ── Why a sheet per voice ─────────────────────────────────────────────────
 * The same shape as the marks board: one workbook for one roll, one tab per
 * column of work. A class teacher's line, the principal's line and each of the
 * school's own commentary fields are separate columns of work about the same
 * forty children, and asking for four files to fill in one roll is how a
 * shortcut stops being one.
 *
 * ── Why the identity columns are the join and the text is not ─────────────
 * The admission number is written by the server and matched on the way back.
 * Names repeat inside a class — 1370 possible sibling matches in one tenant's
 * data — and a remark filed against the wrong Aarav is a remark that prints.
 */

const META_SHEET = '_erp_remarks';
const HEADER_FILL = 'FFEFF3F8';
const LOCKED_FILL = 'FFF3F4F6';
const ERROR_FILL = 'FFFCE4E4';
const BORDER = 'FFD4D9E0';
const ERROR_HEADER = 'What to fix';

/** The database's own cap, restated so the file can be judged before the save. */
export const REMARK_LIMIT = 600;

export interface RemarkRoster {
  id: string;
  admissionNo: string | null;
  rollNo: string | null;
  name: string;
}

export interface RemarkSheet {
  /** `class_teacher`, `principal`, or a school-defined commentary key. */
  remarkKey: string;
  /** What the school calls it — the column heading. */
  label: string;
  /** Set only on a subject teacher's sheet. */
  subjectMapId: string | null;
  /** Current text per student, so the file goes out filled in. */
  existing: Map<string, string>;
}

export interface RemarkIssue {
  row: number;
  sheet: string;
  message: string;
}

export interface RemarkRowInput {
  studentId: string;
  text: string;
}

export interface RemarkReadEntry {
  remarkKey: string;
  label: string;
  subjectMapId: string | null;
  sheetName: string | null;
  /** Null when the sheet was not in the uploaded file at all. */
  rows: RemarkRowInput[] | null;
  issues: RemarkIssue[];
  unknown: number;
}

/** Excel's own rules: 31 characters, no `: \ / ? * [ ]`, and unique in the book. */
function sheetNameFor(label: string, taken: Set<string>) {
  const base =
    label
      .replace(/[:\\/?*[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 28) || 'Sheet';

  let name = base;
  let suffix = 2;
  while (taken.has(name.toLowerCase())) {
    name = `${base.slice(0, 28 - String(suffix).length)} ${suffix}`;
    suffix += 1;
  }
  taken.add(name.toLowerCase());
  return name;
}

/* -------------------------------------------------------------------------- */
/* Writing                                                                    */
/* -------------------------------------------------------------------------- */

export async function buildRemarksWorkbook(input: {
  examName: string;
  /** "6 · B" — the roll the whole book is for. */
  rollLabel: string;
  roster: RemarkRoster[];
  sheets: RemarkSheet[];
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';

  const taken = new Set<string>([META_SHEET.toLowerCase()]);
  const meta = workbook.addWorksheet(META_SHEET, { state: 'veryHidden' });
  meta.addRow(['version', 1]);
  meta.addRow(['kind', 'remarks']);

  for (const entry of input.sheets) {
    const sheetName = sheetNameFor(entry.label, taken);
    const sheet = workbook.addWorksheet(sheetName, {
      views: [{ state: 'frozen', ySplit: 2, xSplit: 3 }],
    });

    sheet.mergeCells(1, 1, 1, 4);
    const title = sheet.getCell(1, 1);
    title.value = `${input.examName} — ${input.rollLabel} — ${entry.label}`;
    title.font = { bold: true, size: 12 };

    const headerRow = sheet.getRow(2);
    ['Roll No', 'Admission No', 'Student', entry.label].forEach((label, index) => {
      const cell = headerRow.getCell(index + 1);
      cell.value = label;
      cell.font = { bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
      cell.border = {
        top: { style: 'thin', color: { argb: BORDER } },
        bottom: { style: 'thin', color: { argb: BORDER } },
        left: { style: 'thin', color: { argb: BORDER } },
        right: { style: 'thin', color: { argb: BORDER } },
      };
    });
    headerRow.commit();

    sheet.getColumn(1).width = 10;
    sheet.getColumn(2).width = 16;
    sheet.getColumn(3).width = 28;
    sheet.getColumn(4).width = 90;

    input.roster.forEach((student, index) => {
      const row = sheet.getRow(3 + index);
      row.getCell(1).value = student.rollNo ?? '';
      row.getCell(2).value = student.admissionNo ?? '';
      row.getCell(3).value = student.name;

      // The three identity columns are the join key, so they are locked rather
      // than merely asked not to be edited.
      for (const column of [1, 2, 3]) {
        row.getCell(column).fill = {
          type: 'pattern', pattern: 'solid', fgColor: { argb: LOCKED_FILL },
        };
        row.getCell(column).protection = { locked: true };
      }

      // Filled in with what is already written, so a file downloaded, edited
      // and uploaded again corrects a sentence rather than clearing the rest.
      const current = entry.existing.get(student.id);
      if (current) row.getCell(4).value = current;
      row.getCell(4).alignment = { wrapText: true, vertical: 'top' };
      row.commit();
    });

    const note = sheet.getRow(3 + input.roster.length + 1);
    note.getCell(1).value =
      `Up to ${REMARK_LIMIT} characters. A cell left empty leaves that child's remark exactly as it is — ` +
      'clearing a written remark is done on the screen, not here.';
    note.getCell(1).font = { italic: true, color: { argb: 'FF6B7280' } };

    meta.addRow([sheetName, entry.remarkKey, entry.subjectMapId ?? '']);
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Parse an uploaded remarks workbook against the roll and the voices it was
 * built for.
 *
 * ── Why an empty cell is not a deletion ───────────────────────────────────
 * The marks sheet treats a blank as "withdraw that mark", and it is right to:
 * a mark is one number and a blank box unambiguously means there isn't one. A
 * remark is a paragraph somebody wrote, the column is ninety characters wide,
 * and a row scrolled past is indistinguishable from a row cleared on purpose.
 * So a blank leaves what is there, and withdrawing a remark stays a deliberate
 * act on the screen, where the version history is visible.
 */
export async function readRemarksWorkbook(input: {
  file: ArrayBuffer;
  roster: RemarkRoster[];
  sheets: RemarkSheet[];
}): Promise<{ entries: RemarkReadEntry[] } | { error: string }> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(input.file);

  if (workbook.worksheets.filter((w) => w.name !== META_SHEET).length === 0) {
    return { error: 'That workbook has no remark sheets in it.' };
  }

  const meta = workbook.getWorksheet(META_SHEET);

  /** remark key (+ subject) → the tab it was written to. */
  const declared = new Map<string, string>();
  if (meta) {
    meta.eachRow((row, number) => {
      if (number <= 2) return;
      const sheetName = String(row.getCell(1).value ?? '').trim();
      const remarkKey = String(row.getCell(2).value ?? '').trim();
      const subjectMapId = String(row.getCell(3).value ?? '').trim();
      if (sheetName && remarkKey) declared.set(`${remarkKey}:${subjectMapId}`, sheetName);
    });
  }

  const byAdmission = new Map(
    input.roster.filter((row) => row.admissionNo).map((row) => [String(row.admissionNo).trim(), row]),
  );

  const entries = input.sheets.map((entry): RemarkReadEntry => {
    /*
      By the hidden sheet first, then by the name the template would have given
      it. Renaming a tab is the first thing anybody does to a spreadsheet, and
      the hidden sheet is what makes that survive.
    */
    const name = declared.get(`${entry.remarkKey}:${entry.subjectMapId ?? ''}`);
    const sheet =
      (name ? workbook.getWorksheet(name) : undefined) ??
      workbook.worksheets.find(
        (candidate) =>
          candidate.name !== META_SHEET &&
          candidate.name.trim().toLowerCase() === entry.label.trim().toLowerCase(),
      ) ??
      null;

    if (!sheet) {
      return {
        remarkKey: entry.remarkKey,
        label: entry.label,
        subjectMapId: entry.subjectMapId,
        sheetName: null,
        rows: null,
        issues: [],
        unknown: 0,
      };
    }

    const rows: RemarkRowInput[] = [];
    const issues: RemarkIssue[] = [];
    const seen = new Set<string>();
    let unknown = 0;

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber <= 2) return;

      const admission = String(row.getCell(2).value ?? '').trim();
      if (!admission) return; // the trailing note row, and any blank line

      const student = byAdmission.get(admission);
      if (!student) {
        unknown += 1;
        issues.push({
          row: rowNumber,
          sheet: sheet.name,
          message: `No student on this roll has admission number ${admission}.`,
        });
        return;
      }
      if (seen.has(student.id)) {
        issues.push({
          row: rowNumber,
          sheet: sheet.name,
          message: `${student.name} appears more than once.`,
        });
        return;
      }
      seen.add(student.id);

      const raw = row.getCell(4).value;
      /*
        A cell someone typed a formula into comes back as an object with the
        computed result on it. Reading `.result` rather than stringifying the
        object is the difference between the sentence and "[object Object]"
        printed on a report card.
      */
      const text =
        raw === null || raw === undefined
          ? ''
          : typeof raw === 'object' && raw !== null && 'result' in raw
            ? String((raw as { result: unknown }).result ?? '')
            : typeof raw === 'object' && raw !== null && 'richText' in raw
              ? (raw as { richText: { text: string }[] }).richText
                  .map((part) => part.text)
                  .join('')
              : String(raw);

      const trimmed = text.trim();
      if (trimmed === '') return; // blank leaves what is already written

      if (trimmed.length > REMARK_LIMIT) {
        issues.push({
          row: rowNumber,
          sheet: sheet.name,
          message: `${student.name}: ${trimmed.length} characters — the limit is ${REMARK_LIMIT}.`,
        });
        return;
      }

      rows.push({ studentId: student.id, text: trimmed });
    });

    return {
      remarkKey: entry.remarkKey,
      label: entry.label,
      subjectMapId: entry.subjectMapId,
      sheetName: sheet.name,
      rows,
      issues,
      unknown,
    };
  });

  return { entries };
}

/* -------------------------------------------------------------------------- */
/* Handing the file back marked up                                            */
/* -------------------------------------------------------------------------- */

/**
 * The uploaded file with a "What to fix" column appended and the bad rows
 * tinted. Appended rather than inserted so correcting it in place and uploading
 * again still works — the reader only ever looks at the first four columns.
 */
export async function annotateRemarksWorkbook(input: {
  file: ArrayBuffer;
  issues: RemarkIssue[];
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(input.file);

  const bySheet = new Map<ExcelJS.Worksheet, Map<number, string[]>>();
  for (const issue of input.issues) {
    const sheet = workbook.getWorksheet(issue.sheet) ?? workbook.worksheets[0];
    if (!sheet) continue;
    const rows = bySheet.get(sheet) ?? new Map<number, string[]>();
    rows.set(issue.row, [...(rows.get(issue.row) ?? []), issue.message]);
    bySheet.set(sheet, rows);
  }

  for (const [sheet, byRow] of bySheet) {
    const column = 5;
    const header = sheet.getRow(2).getCell(column);
    header.value = ERROR_HEADER;
    header.font = { bold: true };
    sheet.getColumn(column).width = 46;

    for (const [rowNumber, messages] of byRow) {
      const row = sheet.getRow(rowNumber);
      row.getCell(column).value = messages.join(' ');
      for (let index = 1; index <= 4; index += 1) {
        row.getCell(index).fill = {
          type: 'pattern', pattern: 'solid', fgColor: { argb: ERROR_FILL },
        };
      }
      row.commit();
    }
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
