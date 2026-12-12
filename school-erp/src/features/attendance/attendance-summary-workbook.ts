import 'server-only';

import ExcelJS from 'exceljs';

import type { StudentAttendance } from '@/features/attendance/reports';

/**
 * One student per row, generic columns — the "state return" export and the
 * scheduled monthly email attachment.
 *
 * ── Why one builder for two features ────────────────────────────────────────
 * Both need the same thing: every child on the roll, admission number, class,
 * section, and the month's tallies. Neither is tied to one state government's
 * exact prescribed layout — nothing in this codebase defines one — so this is
 * the general-purpose shape a school can hand to whichever authority asks,
 * rather than two near-identical spreadsheets to keep in sync.
 */

const HEADER_FILL = 'FFEFF3F8';
const BORDER = 'FFD4D9E0';

export async function buildAttendanceSummaryWorkbook(input: {
  schoolName: string;
  monthLabel: string;
  students: StudentAttendance[];
}): Promise<Buffer> {
  const { schoolName, monthLabel, students } = input;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  const sheet = workbook.addWorksheet('Attendance', {
    views: [{ state: 'frozen', ySplit: 2 }],
  });

  const headers = [
    'Admission No',
    'Student',
    'Class',
    'Section',
    'Working days',
    'Present',
    'Absent',
    'Percent',
  ];

  sheet.mergeCells(1, 1, 1, headers.length);
  const title = sheet.getCell(1, 1);
  title.value = `${schoolName} — Attendance — ${monthLabel}`;
  title.font = { bold: true, size: 12 };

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

  sheet.getColumn(1).width = 16;
  sheet.getColumn(2).width = 28;
  sheet.getColumn(3).width = 12;
  sheet.getColumn(4).width = 10;
  sheet.getColumn(5).width = 14;
  sheet.getColumn(6).width = 10;
  sheet.getColumn(7).width = 10;
  sheet.getColumn(8).width = 10;

  const sorted = [...students].sort(
    (a, b) =>
      (a.className ?? '').localeCompare(b.className ?? '', undefined, { numeric: true }) ||
      (a.section ?? '').localeCompare(b.section ?? '') ||
      a.name.localeCompare(b.name),
  );

  sorted.forEach((student, index) => {
    const row = sheet.getRow(3 + index);
    row.getCell(1).value = student.admissionNo ?? '';
    row.getCell(2).value = student.name;
    row.getCell(3).value = student.className ?? '';
    row.getCell(4).value = student.section ?? '';
    row.getCell(5).value = student.marked;
    row.getCell(6).value = student.present;
    row.getCell(7).value = student.absent;
    row.getCell(8).value = student.percent;
    row.commit();
  });

  if (sorted.length === 0) {
    const note = sheet.getRow(3);
    note.getCell(1).value = 'No attendance was marked for this month.';
    note.getCell(1).font = { italic: true, color: { argb: 'FF6B7280' } };
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
