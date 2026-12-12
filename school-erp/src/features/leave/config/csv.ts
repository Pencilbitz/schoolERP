import { parseCsv } from '@/lib/csv';

/**
 * Reading an uploaded sheet as leave counts.
 *
 * The parsing itself is `lib/csv`'s — RFC 4180 quoting, tabs, the byte-order
 * mark Excel writes — because a leave type named `Casual, Special` is one cell
 * and a second splitter is a second place for that to be got wrong. What lives
 * here is the only part that is about leave: which column is which.
 */

/* -------------------------------------------------------------------------- */
/* Leave counts, staff by staff                                               */
/* -------------------------------------------------------------------------- */

/** The template's columns, in the order it writes them. */
export const LEAVE_COUNT_HEADERS = [
  'employee_no',
  'name',
  'department',
  'leave_type',
  'days_now',
  'used',
  'available',
  'new_days',
  'adjust',
  'opening_used',
] as const;

export interface ParsedLeaveCountRow {
  /** 1-based, counting data rows only — what the person is told to go and look at. */
  line: number;
  employeeNo: string;
  leaveType: string;
  /** Blank means "leave this person's entitlement alone". */
  newDays: string;
  /** Blank or zero means no correction. Signed. */
  adjust: string;
  /** Days already taken before this system. Blank leaves it alone; 0 clears it. */
  openingUsed: string;
}

/**
 * Undo the spreadsheet defusing.
 *
 * `csvCell` prefixes anything starting `= + - @` with an apostrophe so Excel
 * cannot read it as a formula, and `parseCsv` deliberately does not undo that —
 * it is a faithful reader of what is in the file. So every importer has to, and
 * an adjustment of `-2` arrives as `'-2` if it made the round trip through our
 * own export.
 */
function undefuse(cell: string | undefined): string {
  const text = (cell ?? '').trim();
  return text.startsWith("'") ? text.slice(1) : text;
}

/**
 * An uploaded sheet, read as per-person leave counts.
 *
 * Header-driven only, unlike `readAssignmentRows` — positional reading is safe
 * for three columns in a stated order, and reckless for nine where two of them
 * are numbers that change what somebody is owed. A file whose header cannot be
 * found returns nothing rather than guessing that column five was the one to
 * write into.
 */
export function readLeaveCountRows(text: string): ParsedLeaveCountRow[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];

  const header = rows[0].map((cell) => undefuse(cell).toLowerCase().replace(/\s+/g, '_'));
  const at = (name: string) => header.indexOf(name);

  const employeeAt = at('employee_no');
  const typeAt = at('leave_type');
  if (employeeAt === -1 || typeAt === -1) return [];

  const daysAt = at('new_days');
  const adjustAt = at('adjust');
  const openingAt = at('opening_used');

  return rows.slice(1).map((cells, index) => ({
    line: index + 1,
    employeeNo: undefuse(cells[employeeAt]),
    leaveType: undefuse(cells[typeAt]),
    newDays: daysAt >= 0 ? undefuse(cells[daysAt]) : '',
    adjust: adjustAt >= 0 ? undefuse(cells[adjustAt]) : '',
    openingUsed: openingAt >= 0 ? undefuse(cells[openingAt]) : '',
  }));
}
