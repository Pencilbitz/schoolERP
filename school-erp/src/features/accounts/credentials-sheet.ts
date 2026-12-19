import { z } from 'zod';

/**
 * The credential sheet — for parents and for staff — and who may ask for one.
 *
 * ── Why the browser sends the rows ─────────────────────────────────────────
 * Because the server cannot rebuild them. A generated password exists in
 * readable form for exactly one moment: the response to the batch that created
 * it. Afterwards the auth server holds a bcrypt hash and nothing anywhere can
 * read it back, which is the point. So the only copy is the one on the screen
 * the administrator is looking at, and the download has to be built from that,
 * not from a fresh query.
 *
 * That makes this an unusual route: it accepts content rather than a filter.
 * The guard is therefore about the ACT — may this person handle credentials at
 * all — and never about trusting the payload, which is written into cells and
 * read by nothing. Nothing here is stored.
 *
 * ── Why one module for two audiences ───────────────────────────────────────
 * The two sheets differ only in who the row is ABOUT — a child and their
 * admission number, or an employee and their department. Everything that makes
 * the file dangerous and everything that makes it useful (the password column,
 * the warning, the delivery statuses, the guard) is identical, and was
 * identical in two copies for exactly as long as it took to add a column to one
 * of them. `kind` picks the identity columns; the rest is shared.
 *
 * A plain module — no `'use server'`, no `server-only` — so the route that
 * writes the file and the client that fills it in agree on one column list.
 */

export const SHEET_KINDS = ['parent', 'staff'] as const;
export type SheetKind = (typeof SHEET_KINDS)[number];

/**
 * The columns every credential sheet ends with, whoever it is about. A sheet
 * of passwords has the Password column; a directory export has Login instead.
 */
const CREDENTIAL_TAIL = [
  { key: 'username', label: 'User Name', format: 'text' as const },
  { key: 'password', label: 'Password', format: 'text' as const },
  { key: 'login_status', label: 'Login', format: 'text' as const },
  { key: 'email_status', label: 'Email sent', format: 'text' as const },
];

/**
 * Who the row is about.
 *
 * ── Why a parent sheet has a row per child ─────────────────────────────────
 * A parent with three children produces three rows carrying the same username
 * and password. That looks like duplication until you watch what the file is
 * for: it is sorted by class and cut into slips, and a slip handed to a class
 * teacher has to carry the admission number of the child in HER register. One
 * row per family would put two of those children on somebody else's list and
 * the third on nobody's. A staff sheet has no such fan-out — one employee is
 * one row.
 */
const IDENTITY: Record<SheetKind, { key: string; label: string; format: 'text' }[]> = {
  parent: [
    { key: 'admission_no', label: 'Admission No', format: 'text' },
    { key: 'student_name', label: 'Student Name', format: 'text' },
    { key: 'class_label', label: 'Class', format: 'text' },
    { key: 'academic_year', label: 'Academic Year', format: 'text' },
    { key: 'parent_name', label: 'Parent Name', format: 'text' },
    { key: 'relation', label: 'Relation', format: 'text' },
    { key: 'phone', label: 'Mobile', format: 'text' },
    { key: 'email', label: 'Email', format: 'text' },
  ],
  staff: [
    { key: 'employee_no', label: 'Employee ID', format: 'text' },
    { key: 'staff_name', label: 'Staff Name', format: 'text' },
    { key: 'designation', label: 'Designation', format: 'text' },
    { key: 'department', label: 'Department', format: 'text' },
    { key: 'role_name', label: 'Role', format: 'text' },
    { key: 'phone', label: 'Mobile', format: 'text' },
    { key: 'email', label: 'Email', format: 'text' },
  ],
};

export function sheetColumns(kind: SheetKind, withPasswords: boolean) {
  const columns = [...IDENTITY[kind], ...CREDENTIAL_TAIL];
  const dropped = withPasswords ? 'login_status' : 'password';
  return columns.filter((column) => column.key !== dropped);
}

const cell = z.string().max(200).optional().default('');

/**
 * Every column either sheet can carry, all optional.
 *
 * Deliberately not a discriminated union on `kind`: the payload is written into
 * cells and read by nothing, so a stricter schema would buy no safety and would
 * make adding a column a two-place change. `sheetColumns` decides what is
 * actually written; anything else in the row is ignored.
 */
export const credentialSheetSchema = z.object({
  kind: z.enum(SHEET_KINDS).default('parent'),
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().max(240).optional().default(''),
  /** False for a directory export, which has no password column at all. */
  withPasswords: z.boolean().default(true),
  rows: z
    .array(
      z.object({
        admission_no: cell,
        student_name: cell,
        class_label: cell,
        academic_year: cell,
        parent_name: cell,
        relation: cell,
        employee_no: cell,
        staff_name: cell,
        designation: cell,
        department: cell,
        role_name: cell,
        phone: cell,
        email: cell,
        username: cell,
        password: cell,
        login_status: cell,
        email_status: cell,
      }),
    )
    .min(1, 'There is nothing to export.')
    // A school is a few thousand people. Ten thousand rows is a mistake or a
    // misuse, and either way the answer is the same.
    .max(10_000, 'That is more rows than a school has parents or staff.'),
});

export type CredentialSheetInput = z.infer<typeof credentialSheetSchema>;

/**
 * A row as a CALLER builds one — the schema's INPUT, not its output.
 *
 * Every cell carries `.default('')`, so `z.infer` describes what the ROUTE
 * receives (all seventeen columns present) while a screen fills in only the
 * seven or eight its audience has. Handing a parent screen the output type
 * makes it declare `employee_no` and `staff_name` on every row to satisfy the
 * compiler — which is how a shared shape turns back into two shapes. Same
 * input/output split as `GuardianFormInput`.
 */
export type CredentialSheetRow = z.input<typeof credentialSheetSchema>['rows'][number];

/**
 * The warning that travels with the file.
 *
 * `buildReportWorkbook` prints caveats under the table, which is the only place
 * they survive being emailed on. A spreadsheet of live passwords with nothing on
 * it saying so ends up in a shared drive.
 */
export function credentialSheetCaveats(kind: SheetKind, withPasswords: boolean): string[] {
  const who = kind === 'staff' ? 'staff member' : 'parent';

  if (!withPasswords) {
    return [
      `Usernames only. A password cannot be read back from the system once it has been set, so this file has no password column — issue a new one from the ${kind === 'staff' ? 'Accounts' : 'Parents'} screen if a ${who} has lost theirs.`,
    ];
  }

  const notes = [
    'This file contains live passwords. Hand the slips out, then delete it.',
    `Each ${who} signs in with the school code, the user name in this sheet and the password beside it. Ask them to change it after the first sign-in.`,
  ];

  if (kind === 'parent') {
    notes.push(
      'A parent with more than one child appears once per child. The user name and password on those rows are the same login.',
    );
  }

  return notes;
}
