'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { getAcademicYear } from '@/lib/academic-year';
import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getSession, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import {
  MAX_ASSIGN_ROWS,
  key as normalise,
  findAssignHeaderRow,
  readAssignGrid,
  type AssignPayload,
  type ReadAssignResult,
} from './assign-sheet';
import { loadAssignWorkspace } from './assign-bulk-data';
import { recordAssignRun, type AssignRunRow } from './assign-bulk-history';

/**
 * Applying a roll of bus assignments.
 *
 * ── Why the apply re-reads everything ──────────────────────────────────────
 * The browser sends the grid it previewed, never the verdicts it reached.
 * Nothing about it is trusted: the workspace is rebuilt from the database and
 * every row is judged again here before a child is moved. A payload naming a
 * stop belonging to another school, or a child who left last term, dies on
 * this side regardless of what the preview said.
 *
 * ── Why closing and inserting are one act, and reversible ──────────────────
 * `transport_assignments` allows one live row per child per direction, so a
 * child who already rides cannot be given a new stop until the old row is
 * closed. That makes every change two writes with a gap between them, and the
 * gap is where a child ends up riding nothing at all: the close succeeds, the
 * insert is refused, and the office finds out in the morning at the bus stop.
 *
 * So a batch that fails is retried row by row, and any row whose insert is
 * refused has its closes put back exactly as they were. The worst outcome is
 * then a row reported as refused with the child still on the bus they were on
 * — which is the state the clerk expects when they read "refused".
 */

const importSchema = z.object({
  file_name: z.string().max(200).default(''),
  file_size: z.number().int().min(0).max(64 * 1024 * 1024).default(0),
  /**
   * Where the upload route parked the workbook. A bare uuid, never a path —
   * the folder is re-derived from this session's own school, so a forged value
   * can name a file but never a tenant.
   */
  stash: z.string().uuid().nullable().default(null),
  /**
   * The grid the browser read, sent back verbatim rather than the verdicts it
   * reached. Judging happens here; the client's opinion is a preview, not an
   * input. Sending the grid also means one reader runs over one shape on both
   * sides, so the sentence a clerk saw is the sentence the server would give.
   */
  grid: z.array(z.array(z.string())).min(1).max(MAX_ASSIGN_ROWS + 40),
});

export interface AssignImportResult {
  created: number;
  changed: number;
  refused: number;
  unchanged: number;
  invalid: number;
  /** What the children who moved are billed for the year, and what they were. */
  fare: number;
  wasFare: number;
  /** The refusals, in the sheet's own row numbers. */
  failures: { line: number; message: string }[];
}

/**
 * How many assignments go in one insert.
 *
 * Small enough that a refusal isolates quickly — a failed chunk is retried a
 * row at a time — and large enough that six hundred children are a handful of
 * round trips rather than six hundred.
 */
const CHUNK = 100;

export async function importTransportAssignments(
  input: unknown,
): Promise<ActionResult<AssignImportResult>> {
  try {
    const session = await requirePage('transport', 'edit');
    const parsed = importSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const grid = parsed.data.grid;

    /* Only the children this file names, on the loader's own reasoning. */
    const workspace = await loadAssignWorkspace({ kind: 'keys', ...gridKeys(grid) });

    const read = readAssignGrid(grid, workspace);
    if (read.fatal) return fail(read.fatal);

    const ready = read.rows
      .map((row) => row.payload)
      .filter((payload): payload is AssignPayload => Boolean(payload));

    if (ready.length === 0) {
      return fail(
        read.errors > 0
          ? `Nothing to apply — ${read.errors} row${read.errors === 1 ? '' : 's'} still need fixing.`
          : 'Nothing to apply — every row already matches the service that child rides.',
      );
    }

    /*
     * A second, independent pass over the payloads.
     *
     * `readAssignGrid` has already refused an unknown stop, so this is
     * belt-and-braces — but it is the last thing standing between a crafted
     * payload and a child on somebody else's bus, and it costs a loop.
     */
    const stopIds = new Set(workspace.stops.map((stop) => stop.id));
    const studentIds = new Set(workspace.students.map((student) => student.id));
    const rideById = new Map(
      Object.values(workspace.live)
        .flat()
        .map((ride) => [ride.id, ride]),
    );

    const failures: AssignImportResult['failures'] = [];
    const accepted: AssignPayload[] = [];

    for (const payload of ready) {
      if (!studentIds.has(payload.studentId)) {
        failures.push({ line: payload.line, message: 'That child is not on this school’s roll.' });
        continue;
      }
      if (!stopIds.has(payload.stopId)) {
        failures.push({ line: payload.line, message: 'That stop is not one of this school’s.' });
        continue;
      }
      if (payload.closes.some((id) => !rideById.has(id))) {
        failures.push({
          line: payload.line,
          message: 'The service this row replaces has changed since the file was checked. Upload it again.',
        });
        continue;
      }
      accepted.push(payload);
    }

    if (accepted.length === 0) {
      return fail('Every row was refused. Nothing was saved.');
    }

    const supabase = await createClient();
    const written = new Set<number>();

    for (let index = 0; index < accepted.length; index += CHUNK) {
      const chunk = accepted.slice(index, index + CHUNK);

      const closed = await closeRides(supabase, chunk);
      if (closed.error) {
        for (const payload of chunk) {
          failures.push({
            line: payload.line,
            message: `The current service could not be closed (${closed.error}).`,
          });
        }
        continue;
      }

      const { error } = await supabase
        .from('transport_assignments')
        .insert(chunk.map((payload) => rowFor(payload, session.schoolId, session.userId)));

      if (!error) {
        for (const payload of chunk) written.add(payload.line);
        continue;
      }

      /*
       * One bad row must not cost the other ninety-nine. Retried singly, and a
       * row that still fails has its closes put back — see the note at the top
       * about the gap between the two writes.
       */
      for (const payload of chunk) {
        const single = await supabase
          .from('transport_assignments')
          .insert(rowFor(payload, session.schoolId, session.userId));

        if (!single.error) {
          written.add(payload.line);
          continue;
        }

        await reopenRides(supabase, payload, rideById);
        failures.push({ line: payload.line, message: explain(single.error) });
      }
    }

    const applied = read.rows.filter((row) => row.payload && written.has(row.line));
    const created = applied.filter((row) => row.status === 'new').length;
    const changed = applied.filter((row) => row.status === 'change').length;

    if (applied.length === 0) {
      return fail(
        failures[0]
          ? `Nothing was saved. Row ${failures[0].line}: ${failures[0].message}`
          : 'Nothing was saved.',
      );
    }

    /*
     * The upload itself, recorded — who, when, what file, and what happened to
     * every row. After the write and never fatal: the children are already on
     * their buses, and a history row that could not be written is a gap in a
     * log, not a reason to tell a clerk their six hundred assignments failed.
     */
    const year = await getAcademicYear();
    const fullSession = await getSession();

    await recordAssignRun({
      schoolId: session.schoolId,
      sessionId: year.selected?.id ?? null,
      userId: session.userId,
      userName: fullSession?.profile?.full_name ?? session.email ?? null,
      fileName: parsed.data.file_name || 'transport-assignment.xlsx',
      stash: parsed.data.stash,
      fileSize: parsed.data.file_size,
      totals: {
        rows: read.rows.length,
        created,
        changed,
        refused: failures.length,
        unchanged: read.unchanged + read.skipped,
        invalid: read.errors,
        fare: applied.reduce((sum, row) => sum + row.fare, 0),
        wasFare: applied.reduce((sum, row) => sum + row.wasFare, 0),
      },
      detail: detailRows(read, written, failures),
    });

    revalidatePath('/transport/assign');
    revalidatePath('/transport/assign/bulk');
    revalidatePath('/transport');

    return ok({
      created,
      changed,
      refused: failures.length,
      unchanged: read.unchanged + read.skipped,
      invalid: read.errors,
      fare: applied.reduce((sum, row) => sum + row.fare, 0),
      wasFare: applied.reduce((sum, row) => sum + row.wasFare, 0),
      failures,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'importTransportAssignments' });
  }
}

/* -------------------------------------------------------------------------- */
/* The two writes                                                             */
/* -------------------------------------------------------------------------- */

function rowFor(payload: AssignPayload, schoolId: string, userId: string | null) {
  return {
    school_id: schoolId,
    student_id: payload.studentId,
    stop_id: payload.stopId,
    direction: payload.direction,
    starts_on: payload.startsOn,
    ends_on: null,
    fee_schedule_id: payload.scheduleId,
    fee_effective_installment_id: payload.instalmentId,
    notes: payload.notes,
    created_by: userId,
  };
}

/**
 * Close the services the chunk replaces, on the day each replacement starts.
 *
 * Grouped by date rather than run per row, because a whole class normally
 * moves on one day and that is one statement instead of forty. Closed on the
 * start date and not the day before, so the two runs of instalments meet
 * without overlapping — the same boundary `resolveTransportBilling` splits on.
 */
async function closeRides(
  supabase: Awaited<ReturnType<typeof createClient>>,
  chunk: AssignPayload[],
): Promise<{ error: string | null }> {
  const byDate = new Map<string, string[]>();
  for (const payload of chunk) {
    if (payload.closes.length === 0) continue;
    const bucket = byDate.get(payload.startsOn) ?? [];
    bucket.push(...payload.closes);
    byDate.set(payload.startsOn, bucket);
  }

  for (const [date, ids] of byDate) {
    const { error } = await supabase
      .from('transport_assignments')
      .update({ ends_on: date })
      .in('id', ids);

    if (error) return { error: describeError(error) };
  }

  return { error: null };
}

/** Put a refused row's closes back exactly as they were. */
async function reopenRides(
  supabase: Awaited<ReturnType<typeof createClient>>,
  payload: AssignPayload,
  rideById: Map<string, { endsOn: string | null }>,
): Promise<void> {
  for (const id of payload.closes) {
    const before = rideById.get(id);
    if (!before) continue;
    const { error } = await supabase
      .from('transport_assignments')
      .update({ ends_on: before.endsOn })
      .eq('id', id);

    if (error) console.error('[transport/assign-bulk] could not reopen', id, error);
  }
}

/** A database refusal as a sentence the office can act on. */
function explain(error: { code?: string; message?: string }): string {
  if (error.code === '23505') {
    return 'This child already rides in that direction, and the current service could not be closed. Open the child’s own screen and end it there.';
  }
  if (error.code === '23503') {
    return 'The child or the stop on this row no longer exists. Download a fresh template.';
  }
  return describeError(error);
}

/* -------------------------------------------------------------------------- */
/* What the history keeps                                                     */
/* -------------------------------------------------------------------------- */

function detailRows(
  read: ReadAssignResult,
  written: Set<number>,
  failures: { line: number; message: string }[],
): AssignRunRow[] {
  const refusal = new Map(failures.map((failure) => [failure.line, failure.message]));

  /*
   * What is kept is what the upload DID: the rows it wrote and the rows it
   * refused. The rows a clerk left blank are the file's business, not the
   * history's — keeping six hundred "unchanged" lines per upload would bury
   * the eleven that moved.
   */
  return read.rows
    .filter((row) => written.has(row.line) || refusal.has(row.line))
    .map((row) => ({
      line: row.line,
      admissionNo: row.admissionNo,
      name: row.studentName,
      className: row.className,
      section: row.section,
      wasService: row.wasService,
      service: row.service,
      scheduleName: row.scheduleName,
      instalmentName: row.instalmentName,
      effectiveFrom: row.effectiveFrom,
      fare: Math.round(row.fare),
      outcome: written.has(row.line)
        ? row.status === 'new'
          ? ('new' as const)
          : ('change' as const)
        : ('refused' as const),
      message: refusal.get(row.line) ?? null,
    }));
}

/* -------------------------------------------------------------------------- */
/* Which children a file is about                                             */
/* -------------------------------------------------------------------------- */

/**
 * The student ids and admission numbers a grid names.
 *
 * Read here rather than in the loader so the loader stays a query and this
 * stays the one place that knows what a column means. Uses the same header
 * finder the reader does, so a file whose columns are in a different order —
 * or which has no band above them — is still understood.
 */
function gridKeys(grid: string[][]): { studentIds: string[]; admissionNos: string[] } {
  const headerIndex = findAssignHeaderRow(grid);
  if (headerIndex < 0) return { studentIds: [], admissionNos: [] };

  const header = (grid[headerIndex] ?? []).map((cell) => normalise(cell ?? ''));
  const idAt = header.indexOf(normalise('Student ID'));
  const admissionAt = header.indexOf(normalise('Admission No'));

  const studentIds = new Set<string>();
  const admissionNos = new Set<string>();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  for (let index = headerIndex + 1; index < grid.length; index += 1) {
    const cells = grid[index] ?? [];
    const id = idAt >= 0 ? (cells[idAt] ?? '').trim() : '';
    const admission = admissionAt >= 0 ? (cells[admissionAt] ?? '').trim() : '';

    // A malformed id is dropped rather than sent — PostgREST answers an `in`
    // list carrying a non-uuid with an error for the whole query, which would
    // fail the upload over one cell somebody typed into.
    if (uuid.test(id)) studentIds.add(id);
    if (admission) admissionNos.add(admission);
  }

  return { studentIds: [...studentIds], admissionNos: [...admissionNos] };
}
