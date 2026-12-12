import 'server-only';

import ExcelJS from 'exceljs';

import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

import {
  RUN_KIND_LABEL,
  isRunKind,
  loadRoster,
  loadRuns,
  type RosterRow,
  type RunKind,
  type RunMark,
} from './run-register';

/**
 * The bus register as a spreadsheet: one day, one run (pick-up or drop), every
 * bus or one.
 *
 * One row per child, keyed by the hidden route and student ids so a renamed
 * route or a duplicated admission number cannot send a mark to the wrong
 * child; the admission number is the fallback for a sheet typed up from
 * scratch. Blank status means "leave it alone", as in the attendance upload —
 * a half-filled sheet must not mark the other half absent.
 *
 * Every write goes through `transport_mark_run`, the same definer the app and
 * the marking page use, so the upload cannot mark a bus the uploader could not
 * mark by hand.
 */

const SHEET = 'Bus register';
const META_SHEET = '_erp_meta';
const META_KIND = 'transport-run-register';
const META_VERSION = 1;
const MAX_ROWS = 5000;

const COLUMNS = [
  { key: 'route', header: 'Route', width: 22 },
  { key: 'stop', header: 'Stop', width: 22 },
  { key: 'time', header: 'Time', width: 8 },
  { key: 'admission', header: 'Admission No', width: 14 },
  { key: 'student', header: 'Student', width: 26 },
  { key: 'class', header: 'Class', width: 12 },
  { key: 'status', header: 'Status (P / A)', width: 14 },
  { key: 'routeId', header: 'route_id', width: 4 },
  { key: 'studentId', header: 'student_id', width: 4 },
] as const;

const HEADER_ROW = 4;

export interface RegisterIssue {
  row: number;
  message: string;
}

export interface RegisterAnalysis {
  fatal: string | null;
  date: string | null;
  kind: RunKind | null;
  rows: number;
  present: number;
  absent: number;
  blank: number;
  routes: number;
  issues: RegisterIssue[];
}

export interface RegisterCommit {
  saved: number;
  skipped: number;
  failedRoutes: { route: string; error: string }[];
}

/* -------------------------------------------------------------------------- */
/* Template                                                                    */
/* -------------------------------------------------------------------------- */

export async function buildRegisterTemplate(options: {
  date: string;
  kind: RunKind;
  routeId: string | null;
}): Promise<{ buffer: Buffer; fileName: string; rows: number }> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const { runs, error } = await loadRuns(supabase, options.date, year.selected?.id ?? null);
  if (error) throw new Error(error.message);

  const chosen = runs.filter(
    (run) => run.kind === options.kind && (!options.routeId || run.routeId === options.routeId),
  );

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  const sheet = workbook.addWorksheet(SHEET, { views: [{ state: 'frozen', ySplit: HEADER_ROW }] });

  sheet.getCell('A1').value = `Bus register — ${RUN_KIND_LABEL[options.kind]} — ${options.date}`;
  sheet.getCell('A1').font = { bold: true, size: 13 };
  sheet.getCell('A2').value =
    'Type P for present or A for absent in the Status column. Leave it blank to keep what is already marked. Do not change the date, the run or the grey columns.';
  sheet.getCell('A2').font = { italic: true, size: 9, color: { argb: 'FF666666' } };

  COLUMNS.forEach((column, index) => {
    sheet.getColumn(index + 1).width = column.width;
    const cell = sheet.getRow(HEADER_ROW).getCell(index + 1);
    cell.value = column.header;
    cell.font = { bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
  });
  sheet.getColumn(8).hidden = true;
  sheet.getColumn(9).hidden = true;

  let rowNo = HEADER_ROW + 1;
  for (const run of chosen) {
    const { rows, error: rosterError } = await loadRoster(supabase, run.routeId, run.kind, options.date);
    if (rosterError) throw new Error(rosterError.message);
    for (const rider of rows) {
      const row = sheet.getRow(rowNo++);
      row.values = [
        run.routeName,
        rider.stopName,
        rider.stopTime ?? '',
        rider.admissionNo ?? '',
        rider.studentName,
        rider.classLabel ?? '',
        rider.status === 'present' ? 'P' : rider.status === 'absent' ? 'A' : '',
        run.routeId,
        rider.studentId,
      ];
      row.getCell(7).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"P,A"'],
      };
    }
  }

  const meta = workbook.addWorksheet(META_SHEET, { state: 'veryHidden' });
  meta.addRow(['kind', META_KIND]);
  meta.addRow(['version', META_VERSION]);
  meta.addRow(['date', options.date]);
  meta.addRow(['run', options.kind]);

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return {
    buffer,
    fileName: `bus-register-${options.kind}-${options.date}.xlsx`,
    rows: rowNo - HEADER_ROW - 1,
  };
}

/* -------------------------------------------------------------------------- */
/* Reading a filled sheet                                                      */
/* -------------------------------------------------------------------------- */

interface ParsedRow {
  row: number;
  route: string;
  routeId: string;
  admission: string;
  studentId: string;
  status: RunMark | null;
}

function text(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text.trim();
    if ('result' in value && value.result != null) return String(value.result).trim();
    if ('richText' in value) return value.richText.map((part) => part.text).join('').trim();
  }
  return String(value).trim();
}

function readStatus(raw: string): RunMark | null | 'bad' {
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  if (value === 'p' || value === 'present') return 'present';
  if (value === 'a' || value === 'absent') return 'absent';
  return 'bad';
}

interface Resolved {
  analysis: RegisterAnalysis;
  /** Marks to write, by route id. */
  byRoute: Map<string, { routeName: string; marks: { studentId: string; status: RunMark }[] }>;
}

async function resolve(buffer: Buffer): Promise<Resolved> {
  const analysis: RegisterAnalysis = {
    fatal: null,
    date: null,
    kind: null,
    rows: 0,
    present: 0,
    absent: 0,
    blank: 0,
    routes: 0,
    issues: [],
  };
  const byRoute: Resolved['byRoute'] = new Map();

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const meta = workbook.getWorksheet(META_SHEET);
  const sheet = workbook.getWorksheet(SHEET);
  const metaValue = (key: string) => {
    if (!meta) return '';
    for (let i = 1; i <= meta.rowCount; i++) {
      const row = meta.getRow(i);
      if (text(row.getCell(1).value) === key) return text(row.getCell(2).value);
    }
    return '';
  };

  if (!sheet || metaValue('kind') !== META_KIND) {
    analysis.fatal =
      'This is not a bus register downloaded from here. Download the template, fill in the Status column and upload that file.';
    return { analysis, byRoute };
  }

  const date = metaValue('date');
  const kind = metaValue('run');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRunKind(kind)) {
    analysis.fatal = 'The date or run in this file has been changed. Download a fresh template.';
    return { analysis, byRoute };
  }
  analysis.date = date;
  analysis.kind = kind;

  const parsed: ParsedRow[] = [];
  for (let i = HEADER_ROW + 1; i <= sheet.rowCount; i++) {
    const row = sheet.getRow(i);
    const route = text(row.getCell(1).value);
    const admission = text(row.getCell(4).value);
    const statusRaw = text(row.getCell(7).value);
    const routeId = text(row.getCell(8).value);
    const studentId = text(row.getCell(9).value);
    if (!route && !admission && !statusRaw && !studentId) continue;

    analysis.rows++;
    if (analysis.rows > MAX_ROWS) {
      analysis.fatal = `A file can carry at most ${MAX_ROWS} rows. Split it by route.`;
      return { analysis, byRoute };
    }

    const status = readStatus(statusRaw);
    if (status === 'bad') {
      analysis.issues.push({ row: i, message: `"${statusRaw}" is not P or A.` });
      continue;
    }
    if (status === null) {
      analysis.blank++;
      continue;
    }
    parsed.push({ row: i, route, routeId, admission, studentId, status });
  }

  if (parsed.length === 0) {
    if (analysis.issues.length === 0) analysis.fatal = 'No row has a P or an A in it.';
    return { analysis, byRoute };
  }

  // The runs this person may see that day, by id and by name.
  const supabase = await createClient();
  const year = await getAcademicYear();
  const { runs, error } = await loadRuns(supabase, date, year.selected?.id ?? null);
  if (error) {
    analysis.fatal = error.message;
    return { analysis, byRoute };
  }
  const forKind = runs.filter((run) => run.kind === kind);
  const runById = new Map(forKind.map((run) => [run.routeId, run]));
  const runByName = new Map(forKind.map((run) => [run.routeName.trim().toLowerCase(), run]));

  const rosters = new Map<string, RosterRow[]>();
  for (const item of parsed) {
    const run = runById.get(item.routeId) ?? runByName.get(item.route.toLowerCase());
    if (!run) {
      analysis.issues.push({
        row: item.row,
        message: `No ${RUN_KIND_LABEL[kind].toLowerCase()} run called "${item.route}" on ${date}.`,
      });
      continue;
    }
    if (!run.canMark) {
      analysis.issues.push({ row: item.row, message: `You may not mark ${run.routeName}.` });
      continue;
    }

    let roster = rosters.get(run.routeId);
    if (!roster) {
      const loaded = await loadRoster(supabase, run.routeId, kind, date);
      roster = loaded.rows;
      rosters.set(run.routeId, roster);
    }
    const rider =
      roster.find((r) => r.studentId === item.studentId) ??
      (item.admission
        ? roster.find((r) => (r.admissionNo ?? '').toLowerCase() === item.admission.toLowerCase())
        : undefined);
    if (!rider) {
      analysis.issues.push({
        row: item.row,
        message: `${item.admission || 'This child'} does not ride ${run.routeName} on ${date}.`,
      });
      continue;
    }

    let bucket = byRoute.get(run.routeId);
    if (!bucket) {
      bucket = { routeName: run.routeName, marks: [] };
      byRoute.set(run.routeId, bucket);
    }
    bucket.marks.push({ studentId: rider.studentId, status: item.status! });
    if (item.status === 'present') analysis.present++;
    else analysis.absent++;
  }

  analysis.routes = byRoute.size;
  analysis.issues = analysis.issues.slice(0, 200);
  return { analysis, byRoute };
}

export async function analyseRegisterUpload(buffer: Buffer): Promise<RegisterAnalysis> {
  return (await resolve(buffer)).analysis;
}

export async function commitRegisterUpload(
  buffer: Buffer,
): Promise<{ analysis: RegisterAnalysis; result: RegisterCommit }> {
  const { analysis, byRoute } = await resolve(buffer);
  const result: RegisterCommit = { saved: 0, skipped: 0, failedRoutes: [] };
  if (analysis.fatal || !analysis.date || !analysis.kind) return { analysis, result };

  const supabase = await createClient();
  for (const [routeId, bucket] of byRoute) {
    const { data, error } = await supabase.rpc('transport_mark_run', {
      p_route: routeId,
      p_kind: analysis.kind,
      p_date: analysis.date,
      p_marks: bucket.marks.map((mark) => ({ student_id: mark.studentId, status: mark.status })),
      p_method: 'upload',
    });
    if (error) {
      result.failedRoutes.push({ route: bucket.routeName, error: error.message });
      continue;
    }
    const counts = (data ?? {}) as { saved?: number; skipped?: number };
    result.saved += counts.saved ?? 0;
    result.skipped += counts.skipped ?? 0;
  }
  return { analysis, result };
}
