import { parseCsv } from '@/lib/csv';

/**
 * Reading an uploaded sheet as reporting-manager pairs.
 *
 * The parsing itself is `lib/csv`'s — RFC 4180 quoting, tabs, the byte-order
 * mark Excel writes — so an employee number like `"EMP,7"` stays one cell. What
 * lives here is the only part that is about reporting lines: which column is
 * which, however the school happened to label them.
 */

const HEADERS: Record<'employeeNo' | 'manager', string[]> = {
  employeeNo: [
    'employee_no', 'employee no', 'employee number', 'emp no', 'empno', 'employee id', 'employee',
    'staff no', 'staff id',
  ],
  manager: [
    'manager_employee_no', 'manager employee no', 'manager no', 'manager', 'reporting manager',
    'reporting_manager', 'reports to', 'reports_to', 'reporting head', 'reporting_head', 'head',
  ],
};

export interface ParsedReportingRow {
  /** 1-based, counting data rows only — what the person is told to go and look at. */
  line: number;
  employeeNo: string;
  managerEmployeeNo: string;
}

/**
 * A pasted or uploaded file, read as reporting rows.
 *
 * The header is optional. A school that deletes it, or pastes two columns out
 * of another sheet, gets positional reading — employee number, then manager's
 * employee number — which is the order the template writes and the order the
 * instructions on the dialog state.
 */
export function readReportingRows(text: string): ParsedReportingRow[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];

  const first = rows[0].map((cell) => cell.trim().toLowerCase());
  const find = (names: string[]) => first.findIndex((cell) => names.includes(cell));

  const employeeAt = find(HEADERS.employeeNo);
  const hasHeader = employeeAt !== -1;

  const columns = hasHeader
    ? { employeeNo: employeeAt, manager: find(HEADERS.manager) }
    : { employeeNo: 0, manager: 1 };

  const body = hasHeader ? rows.slice(1) : rows;

  return body
    .map((cells, index) => ({
      line: index + 1,
      employeeNo: ((columns.employeeNo >= 0 ? cells[columns.employeeNo] : '') ?? '').trim(),
      managerEmployeeNo: ((columns.manager >= 0 ? cells[columns.manager] : '') ?? '').trim(),
    }))
    // A trailing newline is one empty row, and every spreadsheet writes one.
    .filter((row) => row.employeeNo !== '' || row.managerEmployeeNo !== '');
}
