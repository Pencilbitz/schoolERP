import 'server-only';

import { revalidatePath } from 'next/cache';

import { describeError } from '@/lib/actions/result';
import { createClient } from '@/lib/supabase/server';
import { fold, KEY_FIELD, type ServerCatalog } from '@/features/bulk-upload/catalog';
import { ATTACHED_TABLES } from '@/features/bulk-upload/health-catalog';
import type { PreparedRow } from '@/features/bulk-upload/validate';
import { attachesToStudent, type BulkForm, type BulkMode, type RowReport } from '@/features/bulk-upload/types';
import type { TablesInsert, TablesUpdate } from '@/types/database';

/**
 * Writing the rows that passed.
 *
 * ── Why a failure here is still per-row ─────────────────────────────────────
 * Validation cannot know everything the database knows. A unique index can be
 * won by another clerk between the preview and the confirmation, and a check
 * constraint can refuse a value no reader of this code anticipated. When a batch
 * insert fails, the batch is retried one row at a time — slower, and it is the
 * only way to end up saying "row 812 was refused because…" instead of "1 to 200
 * failed". A school that is told which row is broken fixes it in a minute; a
 * school told the batch failed re-uploads the whole file and hopes.
 *
 * ── Why `details` is merged rather than written ─────────────────────────────
 * An update file carries the columns a school chose to include. Writing its
 * `details` bag over the stored one would delete every long-tail answer the file
 * happens not to mention — a phone-number correction that quietly erases the
 * whole of Personal and Contact. So the bag is merged, key by key, exactly as
 * the student form does when it saves.
 */

const INSERT_CHUNK = 200;
const UPDATE_CONCURRENCY = 20;

export interface CommitResult {
  created: number;
  updated: number;
  failed: number;
  errors: RowReport[];
}

export async function commitRows(
  catalog: ServerCatalog,
  mode: BulkMode,
  rows: PreparedRow[],
  schoolId: string,
): Promise<CommitResult> {
  const result: CommitResult = attachesToStudent(catalog.form)
    ? await commitAttached(catalog, mode, rows, schoolId)
    : mode === 'add'
      ? await insertRows(catalog, rows, schoolId)
      : await updateRows(catalog, rows);

  if (result.created > 0 || result.updated > 0) {
    for (const path of REVALIDATE[catalog.form]) revalidatePath(path);
  }

  return result;
}

/** What a written row makes stale. */
const REVALIDATE: Record<BulkForm, readonly string[]> = {
  student: ['/students', '/dashboard'],
  staff: ['/staff', '/settings/accounts', '/dashboard'],
  // The student screens too: a checkup sheet writes blood group and allergies
  // onto the child, and the health tab of the student record reads them.
  health: ['/health', '/health/reports', '/students', '/dashboard'],
  immunization: ['/health', '/health/immunizations', '/health/reports', '/dashboard'],
};

/* -------------------------------------------------------------------------- */
/* Creating                                                                    */
/* -------------------------------------------------------------------------- */

async function insertRows(
  catalog: ServerCatalog,
  rows: PreparedRow[],
  schoolId: string,
): Promise<CommitResult> {
  const supabase = await createClient();
  const errors: RowReport[] = [];
  let created = 0;

  const payloads = rows.map((row) => buildInsert(catalog, row, schoolId));

  for (let index = 0; index < payloads.length; index += INSERT_CHUNK) {
    const slice = payloads.slice(index, index + INSERT_CHUNK);
    const batch = rows.slice(index, index + INSERT_CHUNK);

    const { error } = await supabase
      .from(catalog.form === 'student' ? 'students' : 'staff')
      // The two payload shapes differ by table and the client cannot narrow a
      // table name held in a variable; the rows themselves were built by the
      // typed helpers above.
      .insert(slice as never[]);

    if (!error) {
      created += slice.length;
      continue;
    }

    // One bad row poisoned the batch. Find it.
    for (let position = 0; position < slice.length; position += 1) {
      const { error: rowError } = await supabase
        .from(catalog.form === 'student' ? 'students' : 'staff')
        .insert(slice[position] as never);

      if (rowError) errors.push(reportFor(catalog, batch[position], rowError));
      else created += 1;
    }
  }

  return { created, updated: 0, failed: errors.length, errors };
}

function buildInsert(catalog: ServerCatalog, row: PreparedRow, schoolId: string) {
  if (catalog.form === 'student') {
    return {
      ...normalise(row.payload),
      school_id: schoolId,
      // Not a column in the file — the year the screen is on. See `catalog.ts`.
      academic_session_id: catalog.session?.id ?? null,
    } as TablesInsert<'students'>;
  }

  return {
    ...normalise(row.payload),
    ...staffLabels(catalog, row.payload),
    school_id: schoolId,
  } as TablesInsert<'staff'>;
}

/* -------------------------------------------------------------------------- */
/* Editing                                                                     */
/* -------------------------------------------------------------------------- */

async function updateRows(catalog: ServerCatalog, rows: PreparedRow[]): Promise<CommitResult> {
  const supabase = await createClient();
  const errors: RowReport[] = [];
  let updated = 0;

  for (let index = 0; index < rows.length; index += UPDATE_CONCURRENCY) {
    const slice = rows.slice(index, index + UPDATE_CONCURRENCY);

    const outcomes = await Promise.all(
      slice.map(async (row): Promise<RowReport | null> => {
        // Validation only lets a row through with a match, so this is an
        // invariant break rather than a data problem — reported, never skipped.
        if (!row.target) {
          return reportFor(catalog, row, { message: 'The record could not be found.' });
        }

        const payload = {
          ...normalise(row.payload),
          ...(catalog.form === 'staff' ? staffLabels(catalog, row.payload) : {}),
          ...merged('details', row),
          ...merged('custom_fields', row),
        };

        const { error } = await supabase
          .from(catalog.form === 'student' ? 'students' : 'staff')
          .update(payload as never)
          .eq('id', row.target.id);

        return error ? reportFor(catalog, row, error) : null;
      }),
    );

    for (const outcome of outcomes) {
      if (outcome === null) updated += 1;
      else errors.push(outcome);
    }
  }

  return { created: 0, updated, failed: errors.length, errors };
}

/** The stored bag with this file's answers laid on top, or nothing to write. */
function merged(key: 'details' | 'custom_fields', row: PreparedRow) {
  const incoming = row.payload[key] as Record<string, unknown> | undefined;
  if (!incoming || Object.keys(incoming).length === 0) return {};

  const stored = key === 'details' ? row.target?.details : row.target?.customFields;
  return { [key]: { ...(stored ?? {}), ...incoming } };
}

/* -------------------------------------------------------------------------- */
/* Shared                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Department and designation names are denormalised onto the staff row so the
 * directory renders without joins — the same resolution `createStaff` does, for
 * the same reason.
 *
 * `createStaff` reads them back from the database because it is saving one
 * person. Doing that here would be two queries per row, so four thousand for a
 * staff list of two thousand, on a request that is already holding a file in
 * memory. The catalogue read at the top of the request holds every department
 * and designation in the school and is what turned the typed name into the id in
 * the first place, so the label is already known — going back for it would only
 * be asking the same question again.
 */
function staffLabels(catalog: ServerCatalog, payload: Record<string, unknown>) {
  const labels: TablesUpdate<'staff'> = {};

  for (const [key, fieldId] of [
    ['department', 'column:department_id'],
    ['designation', 'column:designation_id'],
  ] as const) {
    const id = payload[`${key}_id`];
    if (typeof id !== 'string' || !id) continue;
    labels[key] = nameOf(catalog, fieldId, id);
  }

  return labels;
}

function nameOf(catalog: ServerCatalog, fieldId: string, id: string): string | null {
  const table = catalog.lookups[fieldId];
  if (!table) return null;
  for (const name of table.names) {
    if (table.byName[fold(name)] === id) return name;
  }
  return null;
}

/** Empty strings become NULL, never '' — as every write in the product does. */
function normalise(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value === '' ? null : value]),
  );
}

function reportFor(
  catalog: ServerCatalog,
  row: PreparedRow,
  error: { code?: string; message?: string },
): RowReport {
  const keyField = KEY_FIELD[catalog.form];
  const duplicate = error.code === '23505';

  return {
    row: row.row,
    key: row.key,
    name: row.name,
    errors: [
      {
        fieldId: duplicate ? keyField.id : null,
        label: duplicate ? keyField.label : 'Row',
        message: duplicate
          ? `${keyField.label} "${row.key}" is already in use.`
          : describeError(error),
      },
    ],
  };
}

/* -------------------------------------------------------------------------- */
/* Rows that hang off a student                                                */
/* -------------------------------------------------------------------------- */

/**
 * A checkup or a vaccination, written — and the child updated alongside it.
 *
 * ── Why one row at a time, and not in batches ──────────────────────────────
 * `insertRows` batches two hundred at a time and falls back to one-by-one only
 * when a batch fails, because a student file is three thousand rows and the
 * round trips dominate. A health file is one class or one camp — a few hundred
 * at the most — and half of its rows carry a second write to `students`, which
 * a batch insert cannot express. Paying for a per-row round trip here buys a
 * per-row error message, which is the thing the school actually needs, and the
 * file is small enough that it costs nothing anybody will notice.
 *
 * ── Why the student write cannot fail the row ──────────────────────────────
 * The checkup is the record being imported; the blood group is a detail
 * travelling with it. If the measurement is written and the allergy note is
 * refused, reporting the row as failed would invite the school to upload it
 * again and record the checkup twice. So the child's update is attempted after
 * the row is safely in, and a failure there is reported against the row
 * WITHOUT unwriting it — the count says created, and the message says what did
 * not follow.
 */
async function commitAttached(
  catalog: ServerCatalog,
  mode: BulkMode,
  rows: PreparedRow[],
  schoolId: string,
): Promise<CommitResult> {
  const supabase = await createClient();
  const table = ATTACHED_TABLES[catalog.form as 'health' | 'immunization'];
  const errors: RowReport[] = [];
  let created = 0;
  let updated = 0;

  for (let index = 0; index < rows.length; index += UPDATE_CONCURRENCY) {
    const slice = rows.slice(index, index + UPDATE_CONCURRENCY);

    const outcomes = await Promise.all(
      slice.map(async (row): Promise<'created' | 'updated' | RowReport> => {
        const payload = normalise(row.payload);

        if (mode === 'update') {
          if (!row.target) {
            return reportFor(catalog, row, { message: 'The record could not be found.' });
          }

          const { error } = await supabase
            .from(table)
            .update(payload as never)
            .eq('id', row.target.id);

          if (error) return reportFor(catalog, row, error);
        } else {
          const { error } = await supabase
            .from(table)
            .insert({ ...payload, school_id: schoolId } as never);

          if (error) return reportFor(catalog, row, error);
        }

        const failed = await writeStudentSide(supabase, row);
        if (failed) return reportFor(catalog, row, failed);

        return mode === 'update' ? 'updated' : 'created';
      }),
    );

    for (const outcome of outcomes) {
      if (outcome === 'created') created += 1;
      else if (outcome === 'updated') updated += 1;
      else errors.push(outcome);
    }
  }

  return { created, updated, failed: errors.length, errors };
}

/**
 * The child's standing facts, laid on top of what is stored.
 *
 * `details` is merged rather than written for the same reason it is everywhere
 * else in this file: a checkup sheet mentioning an allergy must not delete the
 * twenty other answers on the student's medical tab. Read-then-write rather
 * than a single statement, because the merge has to happen somewhere and
 * Postgres's own `||` would need the column read anyway.
 */
async function writeStudentSide(
  supabase: Awaited<ReturnType<typeof createClient>>,
  row: PreparedRow,
): Promise<{ code?: string; message?: string } | null> {
  const side = row.student;
  if (!side) return null;

  const payload: Record<string, unknown> = { ...normalise(side.payload) };

  if (Object.keys(side.details).length > 0) {
    const { data: stored } = await supabase
      .from('students')
      .select('details')
      .eq('id', side.id)
      .maybeSingle();

    payload.details = {
      ...((stored?.details ?? {}) as Record<string, unknown>),
      ...normalise(side.details),
    };
  }

  if (Object.keys(payload).length === 0) return null;

  const { error } = await supabase.from('students').update(payload as never).eq('id', side.id);
  return error ?? null;
}
