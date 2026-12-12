import 'server-only';

import ExcelJS from 'exceljs';

import {
  EXAM_PRESENCE_CODES,
  EXAM_PRESENCE_LABELS,
  EXAM_PRESENCES,
  presenceFromCode,
} from '@/features/exams/marks-schema';
import { isNumericEntryMode } from '@/features/exams/masters-schema';
import type { MarkContext, MarkRowInput } from '@/features/exams/marks-write';
import type { ExamPresence } from '@/types/database';

/**
 * The marks spreadsheet — written, read back, and handed back marked up.
 *
 * ── Why this is not the bulk-upload catalog ────────────────────────────────
 * `src/features/bulk-upload` maps a fixed field list to a fixed sheet. A marks
 * template has no fixed columns: they ARE the activities of the subject the
 * person picked, so the same assessment produces a different sheet for Maths
 * and for Art. What is borrowed is the reasoning — a hidden sheet carrying the
 * ids, so a renamed header still uploads; the file re-read from scratch at
 * every step, so nothing the browser says about which rows were valid is
 * trusted, because the browser is not asked.
 *
 * ── Why the roll is written into the template ──────────────────────────────
 * §4.2 asks for it pre-filled with the students. It also removes the entire
 * class of "which Aarav is this" problems: the admission number is written by
 * the server, and the reader matches on it. A row whose admission number was
 * edited is reported as unknown rather than guessed at.
 */

const META_SHEET = '_erp_marks';
const SHEET = 'Marks';
const HEADER_FILL = 'FFEFF3F8';
const LOCKED_FILL = 'FFF3F4F6';
const ERROR_FILL = 'FFFCE4E4';
const BORDER = 'FFD4D9E0';

/** Appended by `annotate`, and skipped by `read` on the way back in. */
const ERROR_HEADER = 'What to fix';

export interface RosterStudent {
  id: string;
  admissionNo: string | null;
  rollNo: string | null;
  name: string;
}

export interface SheetIssue {
  row: number;
  message: string;
  /** Which tab of a multi-subject workbook — absent on a single-sheet one. */
  sheet?: string;
}

export interface ReadResult {
  rows: MarkRowInput[];
  issues: SheetIssue[];
  /** Rows whose admission number matched nobody on the roll. */
  unknown: number;
}

/* -------------------------------------------------------------------------- */
/* Writing                                                                    */
/* -------------------------------------------------------------------------- */

export interface SheetSubject {
  context: MarkContext;
  /** "6 B · Mathematics" — the title line above the columns. */
  subjectLabel: string;
  roster: RosterStudent[];
  existing: Map<
    string,
    Map<string, { marks: number | null; grade: string | null; presence: ExamPresence }>
  >;
}

/**
 * One subject's sheet: a title, a header row, the roll, and a note.
 *
 * Extracted because a workbook may now carry several — one per subject the
 * teacher picked — and a second implementation of "what a marks sheet looks
 * like" is a second answer to what AB means in column four.
 */
function writeSubjectSheet(
  workbook: ExcelJS.Workbook,
  sheetName: string,
  title: string,
  subject: SheetSubject,
) {
  const { context, roster, existing } = subject;

  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 2, xSplit: 3 }],
  });

  sheet.mergeCells(1, 1, 1, 3 + context.activities.length);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 12 };

  const headers = [
    'Roll No',
    'Admission No',
    'Student',
    ...context.activities.map((activity) =>
      isNumericEntryMode(activity.entry_mode)
        ? `${activity.path} (out of ${activity.max_marks})`
        : `${activity.path} (grade)`,
    ),
  ];
  const headerRow = sheet.getRow(2);
  headers.forEach((label, index) => {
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
  context.activities.forEach((_, index) => {
    sheet.getColumn(4 + index).width = 18;
  });

  roster.forEach((student, index) => {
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

    const marks = existing.get(student.id);
    context.activities.forEach((activity, column) => {
      const mark = marks?.get(activity.id);
      const cell = row.getCell(4 + column);
      if (!mark) return;
      // Any status but `present` prints as its code, so re-uploading the file
      // round-trips it rather than silently clearing it back to "not keyed".
      cell.value =
        mark.presence !== 'present'
          ? EXAM_PRESENCE_CODES[mark.presence]
          : isNumericEntryMode(activity.entry_mode)
            ? mark.marks
            : mark.grade;
    });
    row.commit();
  });

  // A note the person filling it in can actually see, rather than a rule they
  // are expected to remember.
  const statuses = EXAM_PRESENCES.filter((key) => key !== 'present')
    .map((key) => `${EXAM_PRESENCE_CODES[key]} ${EXAM_PRESENCE_LABELS[key].toLowerCase()}`)
    .join(', ');
  const graded = [
    ...new Set(
      context.activities
        .filter((activity) => !isNumericEntryMode(activity.entry_mode))
        .flatMap((activity) => activity.grades),
    ),
  ];

  const note = sheet.getRow(3 + roster.length + 1);
  note.getCell(1).value =
    `Type a mark, or a status: ${statuses}. Leave a cell empty for “not marked yet”.` +
    (graded.length
      ? ` A column headed (grade) takes a grade from its scale: ${graded.join(', ')}.`
      : '');
  note.getCell(1).font = { italic: true, color: { argb: 'FF6B7280' } };

  return sheet;
}

/** Excel's own rules: 31 characters, no `: \\ / ? * [ ]`, and unique in the book. */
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

export async function buildMarksWorkbook(input: {
  context: MarkContext;
  subjectLabel: string;
  examName: string;
  roster: RosterStudent[];
  existing: Map<
    string,
    Map<string, { marks: number | null; grade: string | null; presence: ExamPresence }>
  >;
}): Promise<Buffer> {
  const { context, subjectLabel, examName, roster, existing } = input;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';

  writeSubjectSheet(workbook, SHEET, `${examName} — ${subjectLabel}`, {
    context,
    subjectLabel,
    roster,
    existing,
  });

  /**
   * The hidden sheet is what makes a renamed header survive. Headers carry a
   * max mark, and a max mark is the one thing a school may correct between
   * downloading a file and uploading it.
   */
  const meta = workbook.addWorksheet(META_SHEET, { state: 'veryHidden' });
  meta.addRow(['version', 1]);
  meta.addRow(['subject_map_id', context.map.id]);
  meta.addRow(['activities', context.activities.map((activity) => activity.id).join(',')]);

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}

/**
 * One workbook, one sheet per subject — what the mark-entry board downloads.
 *
 * ── Why this is not N files ───────────────────────────────────────────────
 * The board's whole point is that a teacher has one class's pile in front of
 * them and several subjects on it. Handing back eight downloads, each to be
 * filled in and uploaded separately, would make the offline path slower than
 * the screen it was meant to shortcut. One file goes out, one file comes back,
 * and the hidden sheet says which tab is which subject so a renamed tab still
 * lands in the right place.
 *
 * ── Why a subject with no columns is still given a sheet ──────────────────
 * It is not: a subject with no activities has nothing to key, and an empty tab
 * in the middle of the book reads as a mistake in the export. The caller is
 * told which ones were left out so it can say so.
 */
export async function buildMarksWorkbookMulti(input: {
  examName: string;
  /** "6 · B" — the roll the whole book is for, printed on every sheet. */
  rollLabel: string;
  subjects: SheetSubject[];
}): Promise<{ buffer: Buffer; sheets: { subjectMapId: string; sheetName: string }[] }> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';

  const taken = new Set<string>([META_SHEET.toLowerCase()]);
  const sheets: { subjectMapId: string; sheetName: string }[] = [];

  const meta = workbook.addWorksheet(META_SHEET, { state: 'veryHidden' });
  meta.addRow(['version', 2]);
  meta.addRow(['kind', 'multi']);

  for (const subject of input.subjects) {
    if (subject.context.activities.length === 0) continue;
    const sheetName = sheetNameFor(subject.subjectLabel, taken);
    writeSubjectSheet(
      workbook,
      sheetName,
      `${input.examName} — ${input.rollLabel} — ${subject.subjectLabel}`,
      subject,
    );
    sheets.push({ subjectMapId: subject.context.map.id, sheetName });
    meta.addRow([
      sheetName,
      subject.context.map.id,
      subject.context.activities.map((activity) => activity.id).join(','),
    ]);
  }

  const out = await workbook.xlsx.writeBuffer();
  return { buffer: Buffer.from(out), sheets };
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Parse an uploaded workbook against the subject it claims to belong to.
 *
 * Every failure is reported per row and the row is dropped — §4.2's "row-level
 * error report ... without blocking successful rows". The only whole-file
 * refusal is a sheet built for a different subject, because importing Maths
 * marks into Art is not a row-level mistake.
 */
/**
 * Which column of a sheet is which activity.
 *
 * The hidden sheet is asked first. Falling back to the headers is for the file
 * a clerk rebuilt by hand or pasted into a fresh workbook — matched on the
 * PATH, because that is what the header carries since 0194: two activities may
 * both be called "Paper 1" under different parents, and matching on the bare
 * name would put Practical's marks into Theory.
 */
function columnsFor(
  sheet: ExcelJS.Worksheet,
  context: MarkContext,
  declared: string | null,
): string[] | { error: string } {
  if (declared) return declared.split(',').filter(Boolean);

  const header = sheet.getRow(2);
  const byName = new Map(context.activities.map((a) => [a.path.trim().toLowerCase(), a.id]));
  const columnIds: string[] = [];
  for (let column = 4; column <= 3 + context.activities.length; column += 1) {
    const label = String(header.getCell(column).value ?? '')
      .replace(/\s*\((out of|grade).*$/i, '')
      .trim();
    columnIds.push(byName.get(label.toLowerCase()) ?? '');
  }
  if (columnIds.every((id) => !id)) {
    return { error: 'None of the columns in that file match this subject’s activities.' };
  }
  return columnIds;
}

/**
 * Judge one sheet against the subject it belongs to.
 *
 * Every failure is reported per row and the row is dropped — §4.2's "row-level
 * error report ... without blocking successful rows". `sheetName` rides along
 * on each issue so a multi-subject workbook can say WHICH tab row 14 is on;
 * without it, eight sheets produce eight "row 14" messages and no way to tell
 * them apart.
 */
function readSubjectSheet(
  sheet: ExcelJS.Worksheet,
  context: MarkContext,
  roster: RosterStudent[],
  columnIds: string[],
): ReadResult {
  const byAdmission = new Map(
    roster.filter((s) => s.admissionNo).map((s) => [String(s.admissionNo).trim(), s]),
  );

  const rows: MarkRowInput[] = [];
  const issues: SheetIssue[] = [];
  let unknown = 0;
  const seen = new Set<string>();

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

    const cells: MarkRowInput['cells'] = [];
    let rowFailed = false;

    columnIds.forEach((activityId, index) => {
      if (!activityId) return;
      const activity = context.activities.find((a) => a.id === activityId);
      if (!activity) return;

      const raw = row.getCell(4 + index).value;
      const text = raw === null || raw === undefined ? '' : String(raw).trim();

      if (text === '') {
        cells.push({ activity_id: activityId, marks: null, grade: null, presence: 'present' });
        return;
      }
      /**
       * A status code, or the status spelled out — a person filling a
       * spreadsheet in writes "Absent" as readily as "AB", and refusing that
       * would be a rule about abbreviations rather than about marks. 0197.
       */
      const status =
        presenceFromCode(text) ??
        EXAM_PRESENCES.find(
          (key) => key !== 'present' && EXAM_PRESENCE_LABELS[key].toLowerCase() === text.toLowerCase(),
        ) ??
        null;
      if (status) {
        cells.push({ activity_id: activityId, marks: null, grade: null, presence: status });
        return;
      }

      /**
       * A graded column holds a grade (0192). Matched case-insensitively and
       * then stored in the scale's own casing, because a teacher typing "good"
       * into a spreadsheet means Good, and refusing that would be a rule about
       * shift keys rather than about grades.
       */
      if (!isNumericEntryMode(activity.entry_mode)) {
        const matched = activity.grades.find((grade) => grade.toLowerCase() === text.toLowerCase());
        if (!matched) {
          issues.push({
            row: rowNumber,
            sheet: sheet.name,
            message:
              `${activity.path}: “${text}” is not a grade on its scale` +
              (activity.grades.length ? ` (${activity.grades.join(', ')}).` : '.'),
          });
          rowFailed = true;
          return;
        }
        cells.push({ activity_id: activityId, marks: null, grade: matched, presence: 'present' });
        return;
      }

      const value = Number(text);
      if (!Number.isFinite(value)) {
        issues.push({
          row: rowNumber,
          sheet: sheet.name,
          message: `${activity.path}: “${text}” is not a mark, AB or EX.`,
        });
        rowFailed = true;
        return;
      }
      if (value < 0 || value > activity.max_marks) {
        issues.push({
          row: rowNumber,
          sheet: sheet.name,
          message: `${activity.path}: ${value} is outside 0–${activity.max_marks}.`,
        });
        rowFailed = true;
        return;
      }
      cells.push({ activity_id: activityId, marks: value, grade: null, presence: 'present' });
    });

    // A row with one bad cell is dropped whole rather than half-saved: a
    // partial row is the state nobody can see and nobody can correct.
    if (!rowFailed) rows.push({ student_id: student.id, cells });
  });

  return { rows, issues, unknown };
}

/**
 * Parse an uploaded single-subject workbook against the subject it claims to
 * belong to.
 *
 * The only whole-file refusal is a sheet built for a different subject, because
 * importing Maths marks into Art is not a row-level mistake.
 */
export async function readMarksWorkbook(input: {
  file: ArrayBuffer;
  context: MarkContext;
  roster: RosterStudent[];
}): Promise<ReadResult | { error: string }> {
  const { file, context, roster } = input;

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file);

  const meta = workbook.getWorksheet(META_SHEET);
  const sheet =
    workbook.getWorksheet(SHEET) ?? workbook.worksheets.find((w) => w.name !== META_SHEET);
  if (!sheet) return { error: 'That workbook has no marks sheet in it.' };

  let declared: string | null = null;
  if (meta) {
    const declaredMap = String(meta.getRow(2).getCell(2).value ?? '');
    if (declaredMap && declaredMap !== context.map.id) {
      return {
        error:
          'That file was downloaded for a different subject. Download the template for this one and fill that in.',
      };
    }
    const ids = String(meta.getRow(3).getCell(2).value ?? '');
    if (ids) declared = ids;
  }

  const columnIds = columnsFor(sheet, context, declared);
  if ('error' in columnIds) return columnIds;

  return readSubjectSheet(sheet, context, roster, columnIds);
}

export interface MultiReadSubject {
  context: MarkContext;
  subjectLabel: string;
  roster: RosterStudent[];
}

export interface MultiReadEntry {
  subjectMapId: string;
  subjectLabel: string;
  sheetName: string | null;
  result: ReadResult | null;
}

/**
 * Parse a multi-subject workbook, one sheet per subject.
 *
 * ── Why a missing sheet is not an error ───────────────────────────────────
 * A teacher who downloaded eight subjects, filled in three and deleted the
 * rest has done something entirely reasonable. Its subject comes back with a
 * null result and the caller reports it as "not in the file" rather than
 * refusing the upload — the alternative punishes the tidy.
 *
 * ── Why a sheet is found by id and not by name ────────────────────────────
 * Renaming a tab is the first thing anybody does to a spreadsheet. The hidden
 * sheet holds tab-name → subject-map, so a renamed tab is still matched; the
 * name is only the fallback for a workbook rebuilt without it.
 */
export async function readMarksWorkbookMulti(input: {
  file: ArrayBuffer;
  subjects: MultiReadSubject[];
}): Promise<{ entries: MultiReadEntry[] } | { error: string }> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(input.file);

  const meta = workbook.getWorksheet(META_SHEET);

  /** tab name → { subjectMapId, activity ids }, from the hidden sheet. */
  const declaredByMap = new Map<string, { sheetName: string; activities: string }>();
  if (meta) {
    meta.eachRow((row, number) => {
      if (number <= 2) return;
      const sheetName = String(row.getCell(1).value ?? '').trim();
      const subjectMapId = String(row.getCell(2).value ?? '').trim();
      const activities = String(row.getCell(3).value ?? '').trim();
      if (sheetName && subjectMapId) declaredByMap.set(subjectMapId, { sheetName, activities });
    });
  }

  if (workbook.worksheets.filter((w) => w.name !== META_SHEET).length === 0) {
    return { error: 'That workbook has no marks sheets in it.' };
  }

  const entries: MultiReadEntry[] = input.subjects.map((subject) => {
    const declared = declaredByMap.get(subject.context.map.id);

    /*
      By id from the hidden sheet, then by the name the template would have
      given it, then by the subject's own label — the three ways a tab can
      still be recognised once somebody has edited the file.
    */
    const sheet =
      (declared ? workbook.getWorksheet(declared.sheetName) : undefined) ??
      workbook.worksheets.find(
        (candidate) =>
          candidate.name !== META_SHEET &&
          candidate.name.trim().toLowerCase() === subject.subjectLabel.trim().toLowerCase(),
      ) ??
      null;

    if (!sheet) {
      return {
        subjectMapId: subject.context.map.id,
        subjectLabel: subject.subjectLabel,
        sheetName: null,
        result: null,
      };
    }

    const columnIds = columnsFor(sheet, subject.context, declared?.activities ?? null);
    if ('error' in columnIds) {
      return {
        subjectMapId: subject.context.map.id,
        subjectLabel: subject.subjectLabel,
        sheetName: sheet.name,
        result: {
          rows: [],
          issues: [{ row: 2, sheet: sheet.name, message: columnIds.error }],
          unknown: 0,
        },
      };
    }

    return {
      subjectMapId: subject.context.map.id,
      subjectLabel: subject.subjectLabel,
      sheetName: sheet.name,
      result: readSubjectSheet(sheet, subject.context, subject.roster, columnIds),
    };
  });

  return { entries };
}

/* -------------------------------------------------------------------------- */
/* Handing the file back marked up                                            */
/* -------------------------------------------------------------------------- */

/**
 * The uploaded file with a "What to fix" column appended and the bad rows
 * tinted. Appended rather than inserted so correcting it in place and
 * uploading again still works — the extra header matches no activity, and
 * `read` skips it.
 */
export async function annotateMarksWorkbook(input: {
  file: ArrayBuffer;
  issues: SheetIssue[];
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(input.file);

  /*
    Issues are grouped by the tab they came from, so a multi-subject workbook
    gets each sheet marked up in place. An issue with no sheet on it is from a
    single-sheet file and lands on that file's one sheet — which is also what
    happens to a file whose tabs were renamed after it was checked.
  */
  const fallback = workbook.getWorksheet(SHEET) ?? workbook.worksheets[0];
  const bySheet = new Map<ExcelJS.Worksheet, Map<number, string[]>>();

  for (const issue of input.issues) {
    const sheet = (issue.sheet ? workbook.getWorksheet(issue.sheet) : undefined) ?? fallback;
    if (!sheet) continue;
    const rows = bySheet.get(sheet) ?? new Map<number, string[]>();
    rows.set(issue.row, [...(rows.get(issue.row) ?? []), issue.message]);
    bySheet.set(sheet, rows);
  }

  for (const [sheet, byRow] of bySheet) {
    /*
      Appended rather than inserted so correcting it in place and uploading
      again still works — the extra header matches no activity, and the reader
      only ever looks at the columns the hidden sheet named.
    */
    const column = sheet.columnCount + 1;
    const header = sheet.getRow(2).getCell(column);
    header.value = ERROR_HEADER;
    header.font = { bold: true };

    for (const [rowNumber, messages] of byRow) {
      const row = sheet.getRow(rowNumber);
      row.getCell(column).value = messages.join(' ');
      for (let index = 1; index <= sheet.columnCount; index += 1) {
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
