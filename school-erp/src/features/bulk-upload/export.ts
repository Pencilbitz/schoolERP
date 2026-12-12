import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { fold, LOOKUP_FIELDS, type ServerCatalog } from '@/features/bulk-upload/catalog';
import { attachesToStudent, MAX_ROWS, type BulkField } from '@/features/bulk-upload/types';

/**
 * The rows that go into an update file.
 *
 * ── Why the export and the import are the same file ─────────────────────────
 * A school correcting three hundred phone numbers does not want a blank
 * template; it wants the three hundred numbers it already has, in the columns it
 * is about to edit, keyed by the admission number it recognises. So "download
 * for update" is the export, and the export is the template — the same columns,
 * the same headers, the same hidden key row. Edit the cells, upload the file
 * back. Anything else asks a clerk to copy values between two spreadsheets,
 * which is the error this feature was built to remove.
 *
 * ── Why values come back as text ────────────────────────────────────────────
 * A uuid is not editable and a raw `active` is not readable, so what the sheet
 * carries is what the form shows: the fee category's name, the date written
 * DD/MM/YYYY, Yes instead of true. `validate.ts` reads exactly those back —
 * every conversion here has a counterpart there, and the pair is what makes the
 * round trip lossless.
 */

export interface ExportFilters {
  className?: string;
  section?: string;
}

export async function exportRows(
  catalog: ServerCatalog,
  fields: BulkField[],
  filters: ExportFilters,
): Promise<Record<string, string>[]> {
  const supabase = await createClient();
  const reverse = reverseLookups(catalog);

  if (attachesToStudent(catalog.form)) {
    return exportAttached(catalog, fields, filters);
  }

  if (catalog.form === 'student') {
    let query = supabase
      .from('students')
      .select('*')
      .order('class_name')
      .order('section')
      .order('admission_no')
      .limit(MAX_ROWS);

    if (catalog.session) query = query.eq('academic_session_id', catalog.session.id);
    if (filters.className) query = query.eq('class_name', filters.className);
    if (filters.section) query = query.eq('section', filters.section);
    // A promoted row is last year's history and cannot be edited, so offering it
    // in an update file would only produce a row that fails on upload.
    query = query.eq('promoted', false);

    const { data } = await query;
    return (data ?? []).map((row) => toSheetRow(row as RecordRow, fields, reverse));
  }

  const { data } = await supabase
    .from('staff')
    .select('*')
    .order('employee_no')
    .limit(MAX_ROWS);

  return (data ?? []).map((row) => toSheetRow(row as RecordRow, fields, reverse));
}

interface RecordRow {
  [key: string]: unknown;
  details?: Record<string, unknown> | null;
  custom_fields?: Record<string, unknown> | null;
}

function toSheetRow(
  row: RecordRow,
  fields: BulkField[],
  reverse: Record<string, Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};

  for (const field of fields) {
    // The "new number" column asks what a record SHOULD be called, and its own
    // rule is that blank means "leave it alone". Filling it with the current
    // number — which is what reading `field.key` does, because the column
    // deliberately names the one it writes — made every row of an update file
    // request a rename to itself, and made renumbering ten children a job of
    // clearing two thousand cells first.
    if (field.id.startsWith('rename:')) {
      out[field.id] = '';
      continue;
    }

    const raw =
      field.source === 'detail'
        ? (row.details ?? {})[field.key]
        : field.source === 'custom'
          ? (row.custom_fields ?? {})[field.key]
          : row[field.key];

    out[field.id] = display(field, raw, reverse);
  }

  return out;
}

function display(
  field: BulkField,
  value: unknown,
  reverse: Record<string, Record<string, string>>,
): string {
  if (value === null || value === undefined || value === '') return '';

  if (LOOKUP_FIELDS[field.id]) return reverse[field.id]?.[String(value)] ?? '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';

  const text = String(value);

  // Postgres hands dates back as YYYY-MM-DD; the sheet says DD/MM/YYYY in its
  // header and in its column format, and must not contradict itself.
  if (field.type === 'date') {
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  }

  return text;
}

/** id → name, the opposite of what `validate.ts` needs. */
function reverseLookups(catalog: ServerCatalog): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};

  for (const [id, table] of Object.entries(catalog.lookups)) {
    const map: Record<string, string> = {};
    for (const name of table.names) {
      const recordId = table.byName[fold(name)];
      if (recordId) map[recordId] = name;
    }
    out[id] = map;
  }

  return out;
}

/* -------------------------------------------------------------------------- */
/* Rows that hang off a student                                                */
/* -------------------------------------------------------------------------- */

/**
 * What is already on file, for a nurse correcting it.
 *
 * ── Why the child's name is in the download ────────────────────────────────
 * The row is keyed by an admission number and identified by a date, and
 * neither of those tells the person editing the file which child they are
 * looking at. The name, class and section come down with it, marked read-only
 * in the catalogue — recognised on the way back so they are not reported as
 * junk, and ignored so a typo in a name column cannot rename a student from a
 * medical sheet.
 *
 * ── Why the student's own medical columns come too ─────────────────────────
 * A checkup file carries blood group and allergies, so an update file that
 * omitted them would hand back blanks in columns the school can fill in — and
 * a blank is how this importer says "leave it alone". Showing what is stored
 * is the difference between a correction sheet and a trap.
 */
async function exportAttached(
  catalog: ServerCatalog,
  fields: BulkField[],
  filters: ExportFilters,
): Promise<Record<string, string>[]> {
  const supabase = await createClient();
  const form = catalog.form as 'health' | 'immunization';

  let students = supabase
    .from('students')
    .select('id, admission_no, first_name, last_name, class_name, section, blood_group, details')
    .eq('promoted', false)
    .order('class_name')
    .order('section')
    .order('admission_no')
    .limit(MAX_ROWS);

  if (catalog.session) students = students.eq('academic_session_id', catalog.session.id);
  if (filters.className) students = students.eq('class_name', filters.className);
  if (filters.section) students = students.eq('section', filters.section);

  const { data: roll } = await students;
  if (!roll?.length) return [];

  const byId = new Map(roll.map((row) => [row.id, row]));
  const ids = roll.map((row) => row.id);

  const records =
    form === 'health'
      ? (
          await supabase
            .from('student_health_checkups')
            .select('*')
            .in('student_id', ids)
            .order('checked_on', { ascending: false })
            .limit(MAX_ROWS)
        ).data
      : (
          await supabase
            .from('student_immunizations')
            .select('*')
            .in('student_id', ids)
            .order('date_given', { ascending: false })
            .limit(MAX_ROWS)
        ).data;

  const rows: Record<string, string>[] = [];

  for (const record of (records ?? []) as RecordRow[]) {
    const student = byId.get(String(record.student_id));
    if (!student) continue;

    const out: Record<string, string> = {};

    for (const field of fields) {
      if (field.id === 'column:admission_no') {
        out[field.id] = student.admission_no ?? '';
      } else if (field.id === 'column:first_name') {
        out[field.id] = [student.first_name, student.last_name].filter(Boolean).join(' ');
      } else if (field.id === 'column:class_name') {
        out[field.id] = student.class_name ?? '';
      } else if (field.id === 'column:section') {
        out[field.id] = student.section ?? '';
      } else if (field.target === 'student') {
        const raw =
          field.source === 'detail'
            ? ((student.details ?? {}) as Record<string, unknown>)[field.key]
            : (student as unknown as Record<string, unknown>)[field.key];
        out[field.id] = display(field, raw, {});
      } else {
        out[field.id] = display(field, record[field.key], {});
      }
    }

    rows.push(out);
  }

  return rows;
}
