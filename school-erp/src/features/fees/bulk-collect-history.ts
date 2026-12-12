import 'server-only';

import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

/**
 * Who uploaded a collection file, when, and what it did.
 *
 * ── Why this writes to `bulk_upload_runs` and does not import that module ──
 * The table, the bucket and the RLS shape are exactly right and re-inventing
 * them would be a second archive to keep working. What is NOT right is the
 * vocabulary: `BulkForm` is a closed union of the four things the generic
 * importer loads, and `created / updated / failed / skipped / flagged` are its
 * words for what happened to a record. Widening that union would push a fee
 * concept through a shared module that has no other reason to know about money,
 * and every `Record<BulkForm, …>` in it. So the storage is shared and the
 * meaning is local: 0288 taught the database that `fee_collection` is read
 * under the `fees` grant, and this file is the only thing that writes it.
 *
 * The columns are used as:
 *
 *   total_rows      rows the file had under its header
 *   created_count   receipts actually written
 *   failed_count    rows the counter refused when it came to write them
 *   skipped_count   rows that collected nothing — the ordinary case
 *   flagged_count   rows the preview refused before anything was written
 *   updated_count   the money, in whole rupees, so the list can say how much
 *
 * ── Why only a real collection is recorded ─────────────────────────────────
 * A school checks a file three or four times while the office fills it in. A
 * history that logged every check would bury the two uploads that took money
 * under twenty that did not. What is kept is what was written — and, unlike the
 * generic importer, that includes an upload where every row was refused, because
 * "we tried to collect on Tuesday and none of it went through" is precisely the
 * thing somebody comes here to find out.
 *
 * ── Why the archive never fails the collection ─────────────────────────────
 * The receipts are already written. If the bucket write is refused, the right
 * outcome is a collection that succeeded with no copy of its file — not an
 * error telling a clerk their forty receipts failed when they did not. Every
 * failure here is swallowed deliberately and logged.
 */

const BUCKET = 'bulk-uploads';
const FORM = 'fee_collection';

/** How many uploads the panel shows before it stops. */
export const COLLECTION_HISTORY_LIMIT = 15;

export interface CollectionRun {
  id: string;
  fileName: string;
  /** False when the object write failed — the run happened, the copy did not. */
  hasFile: boolean;
  fileSize: number;
  /** Rows the file had under its header. */
  rows: number;
  /** Receipts written. */
  collected: number;
  /** Rows the counter refused at the moment of writing. */
  refused: number;
  /** Rows that collected nothing. */
  skipped: number;
  /** Rows the preview refused before anything was written. */
  invalid: number;
  /** What the written receipts came to. */
  amount: number;
  /** The name as it was when the upload ran, so it survives the profile. */
  uploadedBy: string;
  at: string;
  /**
   * What has become of the receipts this upload wrote (0381).
   *
   * ── Why these are counted and not a `reversed` boolean ────────────────────
   * Because a reversal is not always all-or-nothing, and the half-done states
   * are the ones somebody needs to see. A school that queues cancellations gets
   * forty requests and no struck receipts until forty signatures land, so "is
   * this reversed?" has no true answer for days. A school that does not still
   * has rows a reversal can refuse — a receipt whose cheque has already
   * bounced, one already struck by hand at the counter this morning. A flag
   * would have to pick one of those to mean, and every screen reading it would
   * be guessing which.
   *
   * So the row says how many of its receipts are still standing, how many are
   * struck, and how many are waiting on somebody to sign. `linked` is the total
   * it actually knows about, which is NOT `collected` for a run from before
   * 0381 — see `reversible`.
   */
  linked: number;
  standing: number;
  cancelled: number;
  awaiting: number;
  /**
   * Whether this run can be taken back as a batch at all.
   *
   * False for every upload that ran before 0381, because those receipts carry
   * no link to their file and there is nothing honest to reverse. The panel
   * says so rather than offering a button that would find no work.
   */
  reversible: boolean;
}

/** One receipt an upload wrote, and where it now stands. */
export interface CollectionRunReceipt {
  id: string;
  receiptNo: string | null;
  studentId: string | null;
  studentName: string;
  admissionNo: string;
  amount: number;
  paidOn: string;
  feeFor: string;
  /**
   * `standing` still counts as money received. `cancelled` has been struck —
   * by this reversal, by a clerk at the counter, or by a returned cheque.
   * `awaiting` is standing AND has an unsigned cancellation request against it.
   */
  state: 'standing' | 'cancelled' | 'awaiting';
  /** Set on a struck receipt: the reason recorded when it was struck. */
  note: string;
}

interface RecordInput {
  schoolId: string;
  sessionId: string | null;
  userId: string | null;
  userName: string | null;
  /** What the school called the file, or a stand-in when they pasted rows. */
  fileName: string;
  /** The workbook or CSV exactly as it was uploaded. Null when rows were pasted. */
  file: Buffer | null;
  totals: {
    rows: number;
    collected: number;
    refused: number;
    skipped: number;
    invalid: number;
    amount: number;
  };
  /**
   * The receipts this upload actually wrote, in the order it wrote them (0381).
   *
   * Stamped onto `fee_receipts.bulk_run_id` here rather than at the moment each
   * receipt was written, because the run id does not exist until this function
   * has inserted the row — and inserting the run FIRST would mean a run row
   * claiming a collection that had not happened yet, which is the one thing the
   * note at the top of this file says the history must never contain.
   *
   * The consequence is honest and small: for the few milliseconds between the
   * last receipt landing and the stamp, those receipts are unlinked, exactly as
   * every receipt written before 0381 is. Nothing reads the link in that window.
   */
  receiptIds?: string[];
}

/**
 * Was this same file collected a few minutes ago?
 *
 * A collection is not idempotent: posting the same file twice reads fresh fee
 * cards the second time and spreads every row onto whatever is still open —
 * next term's instalments — so a double-click or a re-sent upload looks like a
 * genuine second payment from every family in it. Matched on the stored file
 * name and row count within a short window; a genuinely different file of the
 * same name can be renamed. Rows that are pasted rather than uploaded have no
 * name to match on and are not checked.
 */
export async function recentlyCollected(
  schoolId: string,
  fileName: string,
  rows: number,
  withinMinutes = 15,
): Promise<{ at: string; by: string | null } | null> {
  if (!fileName) return null;

  const supabase = await createClient();
  const since = new Date(Date.now() - withinMinutes * 60_000).toISOString();

  const { data } = await supabase
    .from('bulk_upload_runs')
    .select('created_at, uploaded_by_name')
    .eq('school_id', schoolId)
    .eq('form', FORM)
    .eq('file_name', safeName(fileName))
    .eq('total_rows', rows)
    .gt('created_count', 0)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  return data ? { at: data.created_at as string, by: (data.uploaded_by_name as string | null) ?? null } : null;
}

export async function recordCollectionRun(input: RecordInput): Promise<void> {
  try {
    const supabase = await createClient();
    let path: string | null = null;

    if (input.file) {
      const candidate = `${input.schoolId}/${crypto.randomUUID()}.xlsx`;
      const stored = await supabase.storage.from(BUCKET).upload(candidate, input.file, {
        contentType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        upsert: false,
      });

      if (stored.error) console.error('[fees/bulk-collect] archive failed', stored.error);
      else path = candidate;
    }

    const { data: run, error } = await supabase.from('bulk_upload_runs').insert({
      school_id: input.schoolId,
      academic_session_id: input.sessionId,
      form: FORM,
      // The generic table's other axis. A collection only ever adds receipts;
      // there is no update mode, and the column is not null.
      mode: 'add',
      file_name: safeName(input.fileName),
      file_path: path,
      file_size: input.file?.byteLength ?? 0,
      total_rows: input.totals.rows,
      created_count: input.totals.collected,
      // Whole rupees — see the note at the top about what these columns mean
      // here. The column is an integer count in its own module.
      updated_count: Math.round(input.totals.amount),
      failed_count: input.totals.refused,
      skipped_count: input.totals.skipped,
      flagged_count: input.totals.invalid,
      uploaded_by: input.userId,
      uploaded_by_name: input.userName,
    })
      .select('id')
      .single();

    if (error || !run) {
      console.error('[fees/bulk-collect] run not recorded', error);
      return;
    }

    /**
     * The receipts, pointed back at the run that wrote them (0381).
     *
     * ── Why this is swallowed like everything else here ───────────────────────
     * Same reasoning as the archive write above, and it holds more firmly: the
     * receipts are already written and the money is already in. A stamp that
     * fails costs the school the ability to reverse this one upload as a batch —
     * they can still cancel each receipt at the counter — and that is not a
     * reason to tell a clerk their forty receipts failed when forty receipts
     * exist.
     *
     * Chunked, because `in` with a thousand uuids in it is a URL no PostgREST
     * deployment promises to accept, and `MAX_BULK_ROWS` allows more than one
     * chunk's worth.
     */
    const ids = input.receiptIds ?? [];

    for (let i = 0; i < ids.length; i += 200) {
      const { error: stamped } = await supabase
        .from('fee_receipts')
        .update({ bulk_run_id: run.id })
        .in('id', ids.slice(i, i + 200));

      if (stamped) {
        console.error('[fees/bulk-collect] receipts not linked to the run', stamped);
        break;
      }
    }
  } catch (error) {
    console.error('[fees/bulk-collect] run not recorded', error);
  }
}

/**
 * The recent collection uploads.
 *
 * Not filtered by academic session, on the generic history's reasoning: "we
 * uploaded the camp sheet last March" is a question about last March, and the
 * year the shell happens to be on today is not always the year somebody is
 * investigating.
 */
export async function listCollectionRuns(
  limit = COLLECTION_HISTORY_LIMIT,
): Promise<CollectionRun[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('bulk_upload_runs')
    .select(
      'id, file_name, file_path, file_size, total_rows, created_count, updated_count, failed_count, skipped_count, flagged_count, uploaded_by_name, created_at',
    )
    .eq('form', FORM)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  /**
   * Where each run's receipts now stand — two queries for the whole page, not
   * two per run.
   *
   * ── Why the state is derived rather than stored on the run ────────────────
   * Because the receipt is the record, and it can move without this module
   * being told. A clerk strikes one of Tuesday's forty at the counter this
   * afternoon; a bank returns a cheque next week; an approver signs the last
   * signature of a queued reversal on Friday. A `reversed_at` on the run would
   * be correct at the moment a reversal ran and quietly wrong from then on, and
   * the screen it feeds is the one somebody uses to decide whether to reverse.
   * Counted from the receipts, the row cannot disagree with the register.
   */
  const state = await collectionRunState(supabase, data.map((row) => row.id));

  return data.map((row) => {
    const held = state.get(row.id);
    const linked = held?.linked ?? 0;

    return {
      id: row.id,
      fileName: row.file_name,
      hasFile: Boolean(row.file_path),
      fileSize: row.file_size ?? 0,
      rows: row.total_rows ?? 0,
      collected: row.created_count ?? 0,
      refused: row.failed_count ?? 0,
      skipped: row.skipped_count ?? 0,
      invalid: row.flagged_count ?? 0,
      amount: row.updated_count ?? 0,
      uploadedBy: row.uploaded_by_name ?? '',
      at: row.created_at,
      linked,
      standing: held?.standing ?? 0,
      cancelled: held?.cancelled ?? 0,
      awaiting: held?.awaiting ?? 0,
      /*
       * A run is reversible when it has receipts of its own still standing that
       * nobody is already waiting to sign for. `linked === 0` is the pre-0381
       * upload — it wrote receipts, and none of them can be found from here.
       */
      reversible: (held?.standing ?? 0) > 0,
    };
  });
}

/* -------------------------------------------------------------------------- */
/* What became of an upload's receipts                                        */
/* -------------------------------------------------------------------------- */

interface RunState {
  linked: number;
  standing: number;
  cancelled: number;
  awaiting: number;
}

/**
 * The standing of every receipt belonging to a page of runs.
 *
 * Two queries whatever the page size: the receipts of all the runs at once, and
 * the unsigned cancellation requests against those receipts. Counted in
 * JavaScript rather than by a database aggregate because `bulk_upload_runs` and
 * `fee_receipts` are read under different policies, and a view that joined them
 * would have to pick one — see the note in 0381 about which grant reads what.
 */
async function collectionRunState(
  supabase: Awaited<ReturnType<typeof createClient>>,
  runIds: string[],
): Promise<Map<string, RunState>> {
  const state = new Map<string, RunState>();
  if (runIds.length === 0) return state;

  const { data: receipts } = await supabase
    .from('fee_receipts')
    .select('id, bulk_run_id, deleted_at')
    .in('bulk_run_id', runIds);

  if (!receipts || receipts.length === 0) return state;

  /*
   * Only asked about the receipts that are still standing. A request against an
   * already-struck receipt is history — the strike is the fact — and counting it
   * as "awaiting" would show a finished reversal as still in progress for ever.
   */
  const live = receipts.filter((row) => !row.deleted_at).map((row) => row.id);
  const pending = new Set<string>();

  for (let i = 0; i < live.length; i += 200) {
    const { data: asked } = await supabase
      .from('fee_cancellation_requests')
      .select('receipt_id')
      .eq('status', 'pending')
      .in('receipt_id', live.slice(i, i + 200));

    for (const row of asked ?? []) pending.add(row.receipt_id);
  }

  for (const row of receipts) {
    const runId = row.bulk_run_id;
    if (!runId) continue;

    const held = state.get(runId) ?? { linked: 0, standing: 0, cancelled: 0, awaiting: 0 };
    held.linked += 1;

    if (row.deleted_at) held.cancelled += 1;
    else if (pending.has(row.id)) held.awaiting += 1;
    else held.standing += 1;

    state.set(runId, held);
  }

  return state;
}

/**
 * One upload opened into the receipts it wrote (0381).
 *
 * ── Why the drill-in is its own query and not part of the list ─────────────
 * A history page of fifteen runs is up to fifteen hundred receipts, and the
 * list needs four numbers from each. Loading every child's name to paint
 * "12 receipted" would make the panel that answers "did somebody already upload
 * this?" the most expensive thing in the dialog. So the counts come with the
 * list and the names come when somebody opens a run — which is the moment they
 * are deciding whether to take it back, and the only moment they matter.
 *
 * The run is fetched by id first, so its own RLS decides whether this caller may
 * have it; the receipts are then read by the link rather than by anything the
 * request named.
 */
export async function listCollectionRunReceipts(
  id: string,
): Promise<CollectionRunReceipt[] | null> {
  const supabase = await createClient();

  const { data: run } = await supabase
    .from('bulk_upload_runs')
    .select('id')
    .eq('id', id)
    .eq('form', FORM)
    .maybeSingle();

  if (!run) return null;

  const { data, error } = await supabase
    .from('fee_receipts')
    .select(
      'id, receipt_no, amount, paid_on, fee_for, remark, deleted_at, student_id, students(first_name, last_name, admission_no)',
    )
    .eq('bulk_run_id', id)
    .order('created_at', { ascending: true });

  if (error || !data) return [];

  const live = data.filter((row) => !row.deleted_at).map((row) => row.id);
  const pending = new Set<string>();

  for (let i = 0; i < live.length; i += 200) {
    const { data: asked } = await supabase
      .from('fee_cancellation_requests')
      .select('receipt_id')
      .eq('status', 'pending')
      .in('receipt_id', live.slice(i, i + 200));

    for (const row of asked ?? []) pending.add(row.receipt_id);
  }

  return data.map((row) => {
    // The embed is an object for a to-one relation, but PostgREST's generated
    // types call it an array on a nullable FK. Normalised once, here.
    const student = (Array.isArray(row.students) ? row.students[0] : row.students) as
      | { first_name: string | null; last_name: string | null; admission_no: string | null }
      | null
      | undefined;

    return {
      id: row.id,
      receiptNo: row.receipt_no,
      studentId: row.student_id,
      // `students` has no `name` column — a child's name is two columns
      // everywhere in this codebase, joined by `fullName`.
      studentName: student ? fullName(student.first_name, student.last_name) : 'Unknown student',
      admissionNo: student?.admission_no ?? '',
      amount: Number(row.amount) || 0,
      paidOn: row.paid_on,
      feeFor: row.fee_for ?? '',
      state: row.deleted_at
        ? ('cancelled' as const)
        : pending.has(row.id)
          ? ('awaiting' as const)
          : ('standing' as const),
      // `applyReceiptStrike` writes the reason into `remark`, so on a struck
      // receipt this IS why it was struck. On a standing one it is whatever the
      // sheet's Remark column said, which is not worth showing beside a state.
      note: row.deleted_at ? (row.remark ?? '') : '',
    };
  });
}

/**
 * One archived file, read back.
 *
 * The row is fetched first and by id, so the run's own RLS — which 0288 gates
 * on the `fees` grant — decides whether this caller may have it. The object
 * path is never taken from the request; a request that could name its own path
 * could name another school's.
 */
export async function readCollectionRunFile(
  id: string,
): Promise<{ body: Buffer; fileName: string } | null> {
  const supabase = await createClient();

  const { data: run } = await supabase
    .from('bulk_upload_runs')
    .select('file_name, file_path, form')
    .eq('id', id)
    .eq('form', FORM)
    .maybeSingle();

  if (!run?.file_path) return null;

  const { data, error } = await supabase.storage.from(BUCKET).download(run.file_path);
  if (error || !data) return null;

  return {
    body: Buffer.from(await data.arrayBuffer()),
    fileName: safeName(run.file_name || 'fee-collection.xlsx'),
  };
}

/** A filename that survives a Content-Disposition header and a Windows folder. */
function safeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._ -]/g, '-').trim();
  return cleaned.slice(0, 120) || 'fee-collection.xlsx';
}
