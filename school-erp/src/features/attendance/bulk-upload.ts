import 'server-only';

import ExcelJS from 'exceljs';

import {
  MARK_CODES,
  MARK_MEANING,
  MAX_REPORTED_ROWS,
  MAX_UPLOAD_ROWS,
  type CellIssue,
  type MarkLetter,
  type UploadAnalysis,
  type UploadCommitSummary,
  type UploadRowReport,
} from '@/features/attendance/bulk-upload-types';
import { loadMonthlyRegister } from '@/features/attendance/register-data';
import { calendarLeaveBetween } from '@/features/calendar/class-leave';
import { getAcademicYear } from '@/lib/academic-year';
import { fullName } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import type { AttendanceStatus } from '@/types/database';

/**
 * A month of the register, as a spreadsheet that goes out and comes back.
 *
 * ── Why a grid and not a list of events ─────────────────────────────────────
 * The obvious file for this is one row per mark — child, date, status — and it
 * is the wrong one. A school bulk-uploading attendance is nearly always doing
 * one of two things: carrying a month across from the system it is leaving, or
 * filling in the fortnight the internet was down. Both are a class and a month,
 * which is a grid: names down the side, dates across the top, one letter in
 * each cell. That is also exactly the sheet the register already prints, so the
 * file a school downloads to fill in is the file it already recognises, and the
 * paper register on the office desk can be typed in straight down a column.
 *
 * One row per mark would multiply thirty children by twenty-four days into
 * seven hundred rows for one class-month, which nobody can proofread, and would
 * make "this child has nothing for the 14th" invisible — in a grid it is a hole
 * you can see.
 *
 * ── Why blank means "leave it alone" ────────────────────────────────────────
 * Not "absent". A file covering the whole month uploaded halfway through it
 * would otherwise mark every remaining day absent, and a file covering one
 * class would say nothing about the rest — which is right — while a file with a
 * gap in it would quietly overwrite marks a teacher made by hand. Blank is the
 * only safe reading, and it makes a partial file a legitimate thing to upload:
 * fill in the three columns you have, leave the rest.
 *
 * ── Why the admission number is the key ─────────────────────────────────────
 * It is the one column a school's old system also had, it is printed on the
 * paper register, and it is what `/bulk-upload` already matches students on. A
 * name would match two children in every second class; a row id would mean the
 * file only works if it was downloaded from here, which defeats the carry-over
 * case that is half the point.
 */

const META_SHEET = '_erp_meta';
const META_VERSION = 1;

const SHEET = 'Attendance';

const HEADER_FILL = 'FFEFF3F8';
const KEY_FILL = 'FFFDF3D7';
const SUNDAY_FILL = 'FFF3F4F6';
const BORDER = 'FFD4D9E0';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const KEY_HEADER = 'Admission no';

/**
 * Headers that are carried for the reader and ignored on the way back.
 *
 * A file that says only "ADM00042, P, P, A" is unproofreadable by the person
 * filling it in, so the name and the roll ride along. Being listed here is what
 * keeps them out of the "columns we did not recognise" warning, which is the
 * difference between a clean upload and one that looks like it half failed.
 */
const READ_ONLY_HEADERS = new Set([
  'roll',
  'roll no',
  'student',
  'student name',
  'name',
  'class',
  'section',
]);

/** What each accepted spelling means. Everything is compared lower-cased. */
const CODE_ALIASES: Record<string, MarkLetter> = {
  p: 'P',
  present: 'P',
  a: 'A',
  ab: 'A',
  absent: 'A',
  l: 'L',
  late: 'L',
  v: 'V',
  lv: 'V',
  leave: 'V',
  'on leave': 'V',
  h: 'H',
  hol: 'H',
  holiday: 'H',
};

const STATUS_OF: Record<MarkLetter, AttendanceStatus> = {
  P: 'present',
  A: 'absent',
  L: 'late',
  V: 'leave',
  H: 'holiday',
};

interface WorkbookMeta {
  v: number;
  kind: 'attendance';
  month: string;
  className: string | null;
  section: string | null;
  /** ISO dates in column order, starting at the first date column. */
  dates: string[];
  /** The column the dates start in, 1-based. */
  firstDateColumn: number;
}

/* -------------------------------------------------------------------------- */
/* The template                                                                */
/* -------------------------------------------------------------------------- */

export interface TemplateOptions {
  className: string;
  section: string | null;
  /** `2026-08`. */
  month: string;
  /**
   * Whether the marks already on the register are written into the grid.
   *
   * On by default, because the common case is a month that is half done — the
   * first fortnight marked on screen, the second on paper — and a template that
   * arrived empty would invite a clerk to retype the half that was already
   * right, or worse, to leave it blank and wonder later why it vanished. Off is
   * for the school that wants a clean sheet to type the paper register into.
   */
  prefill?: boolean;
}

export interface BuiltTemplate {
  buffer: Buffer;
  fileName: string;
  students: number;
  days: number;
}

export async function buildAttendanceTemplate(
  options: TemplateOptions,
): Promise<BuiltTemplate> {
  const { className, section, month, prefill = true } = options;

  // The register is the source of both halves of the sheet: which children are
  // on the roll, and which of their days are already marked. Building the grid
  // from anything else would let the template and the screen disagree.
  const register = await loadMonthlyRegister(className, section, null, null, month);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(SHEET, {
    // Freeze the three name columns as well as the header: a class of forty on
    // a thirty-one day month is scrolled in both directions, and a letter in
    // an unlabelled row belongs to nobody.
    views: [{ state: 'frozen', xSplit: 3, ySplit: 1 }],
  });

  const dates = register.days.map((day) => day.date);
  const firstDateColumn = 4;

  sheet.getRow(1).values = [KEY_HEADER, 'Roll', 'Student', ...dates];
  sheet.getRow(1).height = 28;

  sheet.getColumn(1).width = 16;
  sheet.getColumn(1).numFmt = '@';
  sheet.getColumn(2).width = 7;
  sheet.getColumn(3).width = 28;

  for (let index = 0; index < dates.length; index += 1) {
    const column = sheet.getColumn(firstDateColumn + index);
    column.width = 11;
    // Text, or Excel reads a bare "H" as nothing much and a "P" as a string
    // anyway — but a date column left as General also turns 1/2/3 into numbers
    // if somebody types the day count instead of a letter.
    column.numFmt = '@';
  }

  for (let column = 1; column <= 3 + dates.length; column += 1) {
    const cell = sheet.getCell(1, column);
    const day = column >= firstDateColumn ? register.days[column - firstDateColumn] : null;

    cell.font = { bold: true, size: 10, color: { argb: 'FF1F2937' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: {
        argb: column === 1 ? KEY_FILL : day?.isSunday ? SUNDAY_FILL : HEADER_FILL,
      },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = boxBorder();

    if (day) {
      // The header has to be the ISO date so a file rebuilt by hand — pasted
      // into a fresh workbook, meta sheet and all styling lost — still says
      // which day each column is. The friendly reading goes in the note.
      cell.note = `${weekdayName(day.date)} ${day.day}\n\n${legendText()}`;
    } else if (column === 1) {
      cell.note = 'Required. The admission number as printed on the register.';
    } else {
      cell.note = 'Carried for you to read. Changes here are ignored.';
    }
  }

  register.students.forEach((student, index) => {
    const row = index + 2;
    sheet.getCell(row, 1).value = student.admissionNo ?? '';
    sheet.getCell(row, 2).value = student.rollNo ?? '';
    sheet.getCell(row, 3).value = student.name;

    dates.forEach((date, dateIndex) => {
      const cell = sheet.getCell(row, firstDateColumn + dateIndex);
      if (prefill && student.marks[date]) cell.value = student.marks[date];
      cell.alignment = { horizontal: 'center' };
      cell.dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${MARK_CODES.join(',')}"`],
        showErrorMessage: true,
        // A warning, not a stop: a school pasting a column out of its old
        // system gets "Pres." in four hundred cells, and a hard refusal turns
        // a paste into four hundred dialogs. The upload judges it properly.
        errorStyle: 'warning',
        errorTitle: 'Attendance',
        error: legendText(),
      };
    });
  });

  const meta: WorkbookMeta = {
    v: META_VERSION,
    kind: 'attendance',
    month: register.month,
    className,
    section,
    dates,
    firstDateColumn,
  };
  writeMeta(workbook, meta);

  const scope = [className, section].filter(Boolean).join('-');
  const fileName = `attendance-${scope}-${register.month}`
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9-]/g, '-');

  return {
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    fileName: `${fileName}.xlsx`,
    students: register.students.length,
    days: dates.length,
  };
}

function legendText(): string {
  return MARK_CODES.map((code) => `${code} = ${MARK_MEANING[code]}`).join(', ');
}

function weekdayName(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'long',
    timeZone: 'UTC',
  });
}

function boxBorder(): ExcelJS.Borders {
  const side = { style: 'thin' as const, color: { argb: BORDER } };
  return { top: side, left: side, bottom: side, right: side } as ExcelJS.Borders;
}

function writeMeta(workbook: ExcelJS.Workbook, meta: WorkbookMeta) {
  const sheet = workbook.addWorksheet(META_SHEET);
  sheet.getCell('A1').value = JSON.stringify(meta);
  // `veryHidden` cannot be unhidden from Excel's sheet menu, so nobody wanders
  // in, edits a date, and produces a file that uploads onto the wrong days.
  sheet.state = 'veryHidden';
}

/* -------------------------------------------------------------------------- */
/* Reading it back                                                             */
/* -------------------------------------------------------------------------- */

/** One mark, resolved and ready to be written. */
interface PendingMark {
  studentId: string;
  className: string;
  section: string | null;
  date: string;
  status: AttendanceStatus;
}

interface Prepared {
  analysis: UploadAnalysis;
  marks: PendingMark[];
  sessionId: string | null;
}

/**
 * What the file says, judged against the roll — without writing anything.
 *
 * Called twice per upload, once for the verdict on screen and once again by the
 * commit, and it re-reads the workbook from scratch both times. That is the
 * same bargain `features/bulk-upload` strikes and for the same reason: keeping
 * the parsed file on the server between the two steps means answering what
 * happens when the clerk edits it in between, opens a second tab, or comes back
 * tomorrow. Re-reading costs a moment and removes all of it — nothing the
 * browser says about which rows were valid is trusted, because the browser is
 * not asked.
 */
async function prepare(buffer: Buffer): Promise<Prepared> {
  const year = await getAcademicYear();
  const today = schoolToday();

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return fatal('That file could not be opened as an Excel workbook. Save it as .xlsx and try again.');
  }

  const meta = readMeta(workbook);
  const sheet = workbook.worksheets.find(
    (candidate) => candidate.name !== META_SHEET && candidate.state !== 'veryHidden',
  );
  if (!sheet) return fatal('The workbook has no data sheet.');

  /* ---- Which column is what ---------------------------------------------- */

  const headerRow = sheet.getRow(1);
  const columnCount = Math.max(sheet.columnCount, headerRow.cellCount);

  let keyColumn = 0;
  const dateByColumn = new Map<number, string>();
  const ignored: string[] = [];

  for (let column = 1; column <= columnCount; column += 1) {
    const header = cellText(headerRow.getCell(column).value);
    if (!header) continue;

    const normalised = header.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.*]+$/, '');

    if (!keyColumn && (normalised === 'admission no' || normalised === 'admission number' || normalised === 'adm no')) {
      keyColumn = column;
      continue;
    }
    if (READ_ONLY_HEADERS.has(normalised)) continue;

    // The header itself first — an ISO date survives a file rebuilt by hand,
    // which the meta sheet does not. The meta sheet is the fallback for the
    // file whose headers Excel re-formatted into something else.
    const fromHeader = asIsoDate(headerRow.getCell(column).value);
    const fromMeta =
      meta && column >= meta.firstDateColumn
        ? meta.dates[column - meta.firstDateColumn]
        : undefined;
    const date = fromHeader ?? (fromMeta && ISO_DATE.test(fromMeta) ? fromMeta : undefined);

    if (!date) {
      ignored.push(header);
      continue;
    }
    // A date repeated wins on its first column; the second is reported rather
    // than silently overwriting the first on every row.
    if ([...dateByColumn.values()].includes(date)) {
      ignored.push(header);
      continue;
    }
    dateByColumn.set(column, date);
  }

  if (!keyColumn) {
    return fatal(
      `The file has no "${KEY_HEADER}" column. Download the template and fill that in, or rename your own column to match.`,
    );
  }
  if (dateByColumn.size === 0) {
    return fatal(
      'The file has no date columns. Each day is one column, headed with its date — 2026-08-01 and so on.',
    );
  }

  const dates = [...dateByColumn.values()].sort();

  /* ---- The rows ----------------------------------------------------------- */

  interface RawRow {
    row: number;
    admissionNo: string;
    cells: { date: string; text: string }[];
  }

  const raw: RawRow[] = [];
  let truncated = false;

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    if (raw.length >= MAX_UPLOAD_ROWS) {
      truncated = true;
      return;
    }

    const admissionNo = cellText(row.getCell(keyColumn).value);
    const cells: { date: string; text: string }[] = [];
    for (const [column, date] of dateByColumn) {
      const text = cellText(row.getCell(column).value);
      if (text) cells.push({ date, text });
    }

    // A row with no admission number and nothing marked is the gap a clerk left
    // between two classes, not a record with nothing in it.
    if (!admissionNo && cells.length === 0) return;
    raw.push({ row: rowNumber, admissionNo, cells });
  });

  if (truncated) {
    return fatal(
      `The file has more than ${MAX_UPLOAD_ROWS} rows. Upload it one class — or one month — at a time.`,
    );
  }
  if (raw.length === 0) return fatal('The file has no rows below the header.');

  /* ---- Who the numbers are ------------------------------------------------ */

  const wanted = [...new Set(raw.map((row) => row.admissionNo).filter(Boolean))];
  const supabase = await createClient();

  // RLS scopes this to the caller's school, so an admission number from another
  // tenant's file simply finds nobody and the row is reported as unmatched.
  //
  // The YEAR has to be named as well. An admission number is unique within a
  // year, not across them: a promotion copies the child's row forward and a
  // child enrolled into next year keeps the number they were given. Unscoped,
  // `wanted` matched several rows per number and the map below silently kept
  // whichever PostgREST returned last — so a sheet of this year's marks could
  // be written against last year's student row, under this year's
  // `academic_session_id`. There is nothing on screen that would show it.
  const lookup = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, class_name, section, date_of_admission')
    .in('admission_no', wanted)
    .eq('status', 'active');

  const { data: found } = wanted.length
    ? await (year.selected ? lookup.eq('academic_session_id', year.selected.id) : lookup)
    : { data: [] };

  const byAdmission = new Map(
    (found ?? []).map((student) => [String(student.admission_no), student]),
  );

  /* ---- The verdict, row by row -------------------------------------------- */

  const marks: PendingMark[] = [];
  const reports: UploadRowReport[] = [];
  const seen = new Map<string, number>();

  let errors = 0;
  let warnings = 0;
  let matched = 0;
  let more = 0;

  const from = dates[0];
  const to = dates[dates.length - 1];
  const startsAt = year.selected?.start_date ?? null;
  const endsAt = year.selected?.end_date ?? null;

  // Leave on the school calendar: a class on leave has no register that day,
  // so a mark for it is skipped and said so — the same rule the register
  // screen keeps, and the 0634 trigger would refuse the batch over it.
  const leave = await calendarLeaveBetween(supabase, from, to, year.selected?.id ?? null);

  for (const row of raw) {
    const issues: CellIssue[] = [];
    const student = row.admissionNo ? byAdmission.get(row.admissionNo) : undefined;
    let writes = 0;

    if (!row.admissionNo) {
      issues.push({ date: null, severity: 'error', message: 'No admission number in this row.' });
    } else if (!student) {
      issues.push({
        date: null,
        severity: 'error',
        message: `No active student has admission number ${row.admissionNo}.`,
      });
    } else if (seen.has(row.admissionNo)) {
      issues.push({
        date: null,
        severity: 'error',
        message: `Already filled in on row ${seen.get(row.admissionNo)}. This row was skipped so the two cannot fight over the same days.`,
      });
    } else if (!student.class_name) {
      // Attendance is filed against a class, and a child sitting in none of
      // them has nowhere for the row to go. Rare, and worth naming rather than
      // writing a row the register will never find again.
      issues.push({
        date: null,
        severity: 'error',
        message: 'This student is not in a class, so their attendance has nowhere to be filed.',
      });
    } else {
      seen.set(row.admissionNo, row.row);
      matched += 1;

      for (const cell of row.cells) {
        const code = CODE_ALIASES[cell.text.trim().toLowerCase()];

        if (!code) {
          issues.push({
            date: cell.date,
            severity: 'error',
            message: `"${cell.text}" is not a mark. ${legendText()}.`,
          });
          continue;
        }
        if (cell.date > today) {
          issues.push({
            date: cell.date,
            severity: 'error',
            message: 'That day has not happened yet.',
          });
          continue;
        }
        if ((startsAt && cell.date < startsAt) || (endsAt && cell.date > endsAt)) {
          issues.push({
            date: cell.date,
            severity: 'error',
            message: `Outside ${year.selected?.name ?? 'the academic year'}. Switch year in the sidebar, or take this column out.`,
          });
          continue;
        }
        // Only a register mark is skipped: a holiday or an approved leave agrees
        // with the day off, as the 0634 trigger allows.
        const isMark = !['holiday', 'leave'].includes(STATUS_OF[code]);
        const onLeave = isMark ? leave.on(cell.date, student.class_name) : null;
        if (onLeave) {
          issues.push({
            date: cell.date,
            severity: 'warning',
            message: onLeave.wholeSchool
              ? `A leave day on the school calendar (${onLeave.name}) — skipped.`
              : `${student.class_name} is on leave on the school calendar (${onLeave.name}) — skipped.`,
          });
          continue;
        }
        if (student.date_of_admission && cell.date < student.date_of_admission) {
          issues.push({
            date: cell.date,
            severity: 'warning',
            message: `Before this student joined on ${student.date_of_admission} — skipped.`,
          });
          continue;
        }

        marks.push({
          studentId: student.id,
          className: student.class_name,
          section: student.section ?? null,
          date: cell.date,
          status: STATUS_OF[code],
        });
        writes += 1;
      }
    }

    errors += issues.filter((issue) => issue.severity === 'error').length;
    warnings += issues.filter((issue) => issue.severity === 'warning').length;

    if (issues.length === 0) continue;
    if (reports.length < MAX_REPORTED_ROWS) {
      reports.push({
        row: row.row,
        admissionNo: row.admissionNo,
        student: student ? fullName(student.first_name, student.last_name) : null,
        className: student?.class_name ?? null,
        writes,
        issues,
      });
    } else {
      more += 1;
    }
  }

  const month = from.slice(0, 7);

  return {
    analysis: {
      month,
      monthLabel: monthName(month),
      from,
      to,
      dates,
      rows: raw.length,
      students: matched,
      writes: marks.length,
      errors,
      warnings,
      ignored: [...new Set(ignored)],
      reports,
      more,
    },
    marks,
    sessionId: year.selected?.id ?? null,
  };
}

export async function analyseAttendanceUpload(buffer: Buffer): Promise<UploadAnalysis> {
  const { analysis } = await prepare(buffer);
  return analysis;
}

/* -------------------------------------------------------------------------- */
/* Writing it                                                                  */
/* -------------------------------------------------------------------------- */

/** Upserted in batches, because a whole-school month is tens of thousands of rows. */
const CHUNK = 500;

/**
 * Save every mark the file got right, and say what it could not.
 *
 * ── Why the bad rows do not stop the good ones ──────────────────────────────
 * All-or-nothing sounds safer and is not. A month of forty children with three
 * mistyped letters in it would refuse forty children's attendance over three
 * cells, and the school's next move is to upload it again with the three cells
 * deleted — the same import, minus the evidence of what went wrong. Writing
 * what is unambiguous and naming the rest gets the register right and leaves a
 * list short enough to fix by hand.
 */
export async function commitAttendanceUpload(
  buffer: Buffer,
  userId: string,
  schoolId: string,
): Promise<{ summary: UploadCommitSummary; analysis: UploadAnalysis; error?: string }> {
  const { analysis, marks, sessionId } = await prepare(buffer);

  const summary: UploadCommitSummary = {
    saved: 0,
    students: 0,
    days: 0,
    skipped: analysis.errors + analysis.warnings,
  };

  if (analysis.fatal) return { summary, analysis, error: analysis.fatal };
  if (!sessionId) {
    return { summary, analysis, error: 'This school has no academic year to file attendance against.' };
  }
  if (marks.length === 0) {
    return { summary, analysis, error: 'Nothing in that file could be saved.' };
  }

  const supabase = await createClient();
  const stamp = new Date().toISOString();

  const rows = marks.map((mark) => ({
    school_id: schoolId,
    academic_session_id: sessionId,
    student_id: mark.studentId,
    class_name: mark.className,
    section: mark.section,
    date: mark.date,
    status: mark.status,
    marked_by: userId,
    updated_at: stamp,
  }));

  for (let at = 0; at < rows.length; at += CHUNK) {
    // The same conflict target the marking screen uses, so a day uploaded over
    // a day that was marked by hand corrects it instead of doubling it.
    const { error } = await supabase
      .from('attendance')
      .upsert(rows.slice(at, at + CHUNK), { onConflict: 'student_id,date' });

    if (error) {
      return {
        summary,
        analysis,
        // What did land stays landed — see the note above. The count says how
        // far it got so the school knows the file is now half in.
        error: `${summary.saved} of ${rows.length} marks were saved before this stopped it: ${error.message}`,
      };
    }
    summary.saved += Math.min(CHUNK, rows.length - at);
  }

  summary.students = new Set(marks.map((mark) => mark.studentId)).size;
  summary.days = new Set(marks.map((mark) => mark.date)).size;

  return { summary, analysis };
}

/* -------------------------------------------------------------------------- */
/* Small readers                                                               */
/* -------------------------------------------------------------------------- */

function fatal(message: string): Prepared {
  const today = schoolToday();
  return {
    analysis: {
      month: today.slice(0, 7),
      monthLabel: monthName(today.slice(0, 7)),
      from: today,
      to: today,
      dates: [],
      rows: 0,
      students: 0,
      writes: 0,
      errors: 0,
      warnings: 0,
      ignored: [],
      reports: [],
      more: 0,
      fatal: message,
    },
    marks: [],
    sessionId: null,
  };
}

function monthName(month: string): string {
  const [year, mon] = month.split('-').map(Number);
  return new Date(Date.UTC(year, mon - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * A header cell as an ISO date, when that is what it is.
 *
 * Excel is free to decide that "2026-08-01" is a date and store it as one, and
 * a school that retyped the header may have written 01/08/2026 instead. Both
 * arrive here as a `Date` built on the workbook's UTC epoch, which is why the
 * getters below are the UTC ones: reading them locally moves every column one
 * day west of Greenwich.
 */
function asIsoDate(value: ExcelJS.CellValue): string | undefined {
  const text = cellText(value);
  if (ISO_DATE.test(text)) return text;

  // `dd/mm/yyyy` and `dd-mm-yyyy`, the two a hand-typed header actually uses.
  const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  if (!parts) return undefined;

  const [, day, month, year] = parts;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return ISO_DATE.test(iso) ? iso : undefined;
}

/**
 * A cell as text.
 *
 * The same eight shapes ExcelJS hands back for `features/bulk-upload`, read the
 * same way. Duplicated rather than imported because that module's copy travels
 * with a `BulkField` vocabulary this one has no use for, and a shared helper
 * that both import would be a third module holding one function.
 */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = `${value.getUTCMonth() + 1}`.padStart(2, '0');
    const day = `${value.getUTCDate()}`.padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);

  const object = value as unknown as Record<string, unknown>;
  if (Array.isArray(object.richText)) {
    return (object.richText as { text: string }[]).map((part) => part.text).join('').trim();
  }
  if ('result' in object) return cellText(object.result as ExcelJS.CellValue);
  if ('text' in object) return cellText(object.text as ExcelJS.CellValue);
  if ('error' in object) return '';
  return String(value).trim();
}

function readMeta(workbook: ExcelJS.Workbook): WorkbookMeta | null {
  const sheet = workbook.getWorksheet(META_SHEET);
  if (!sheet) return null;
  try {
    const parsed = JSON.parse(cellText(sheet.getCell('A1').value)) as WorkbookMeta;
    return parsed?.kind === 'attendance' && Array.isArray(parsed.dates) ? parsed : null;
  } catch {
    return null;
  }
}
