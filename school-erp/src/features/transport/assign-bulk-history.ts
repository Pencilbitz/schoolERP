import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * Who put which children on which buses, when, and from what file.
 *
 * ── Why this exists at all ─────────────────────────────────────────────────
 * One upload decides two things for six hundred families at once: which bus a
 * child boards at 7am, and what they are billed for the year. Before this, the
 * only trace of that was a `created_at` on each assignment row — so "who moved
 * Meera to Route 4 in July, and was it the same upload that moved the other
 * forty" had no answer anywhere in the product.
 *
 * ── Why it writes to `bulk_upload_runs` and does not import that module ────
 * The same reasoning 0288 and 0290 give. The table, the bucket and the RLS
 * shape are exactly right, and a second archive is a second thing to keep
 * working. What is NOT right is the vocabulary — `BulkForm` is a closed union
 * of what the generic importer loads. So the storage is shared and the meaning
 * is local: 0293 taught the database that `transport_assignment` is read under
 * the `transport` grant, and this file is the only thing that writes it.
 *
 * The columns are used as:
 *
 *   total_rows      rows the file had under its header
 *   created_count   children put on a bus who were on none
 *   updated_count   children whose service was changed
 *   failed_count    rows the save refused when it came to write them
 *   skipped_count   rows that changed nothing — unchanged or left blank
 *   flagged_count   rows the preview refused before anything was written
 *   details         the per-row outcome, capped — see below
 *
 * ── Why `details`, when the six counts already exist ───────────────────────
 * A pricing run can live on counts because its subject is a grid anybody can
 * go and look at. An assignment run's subject is six hundred separate
 * decisions that leave no visible trace once next term's fare is charged, and
 * the question a support call actually asks is "was this child in Tuesday's
 * upload". Counts cannot answer it; a capped row log can, and the archived
 * workbook in the bucket is the full copy for the rare case it is not enough.
 *
 * ── Why only a real apply is recorded ──────────────────────────────────────
 * A school checks a file three or four times while the office fills it in. A
 * history that logged every check would bury the two uploads that moved a
 * child under twenty that did not. What is kept is what was written.
 *
 * ── Why the archive never fails the apply ──────────────────────────────────
 * The assignments are already saved. If the bucket write is refused, the right
 * outcome is an apply that succeeded with no copy of its file — not an error
 * telling a clerk six hundred children failed when they did not. Every failure
 * here is swallowed deliberately and logged.
 */

const BUCKET = 'bulk-uploads';
const FORM = 'transport_assignment';

/** How many uploads the history tab shows before it stops. */
export const ASSIGN_HISTORY_LIMIT = 25;

/**
 * How many rows of one upload are kept in `details`.
 *
 * Enough that a normal class-sized upload is kept whole and a whole-school one
 * is kept readably; past it the file in the bucket is the record. A cap rather
 * than everything because this column is read on a list page, and a six
 * hundred row blob per line is a slow tab for a detail nobody has asked for
 * yet.
 */
export const ASSIGN_DETAIL_LIMIT = 300;

/** What one row of the file did, kept for the history's detail view. */
export interface AssignRunRow {
  line: number;
  admissionNo: string;
  name: string;
  className: string;
  section: string;
  /** Where they rode before this upload, in words. */
  wasService: string;
  /** Where the upload put them. */
  service: string;
  scheduleName: string;
  instalmentName: string;
  effectiveFrom: string;
  fare: number;
  outcome: 'new' | 'change' | 'refused';
  message: string | null;
}

export interface AssignRun {
  id: string;
  fileName: string;
  /** False when the object write failed — the run happened, the copy did not. */
  hasFile: boolean;
  fileSize: number;
  rows: number;
  created: number;
  changed: number;
  refused: number;
  unchanged: number;
  invalid: number;
  /** What the children this run moved are billed for the year, in whole rupees. */
  fare: number;
  /** What the same children were billed before it. */
  wasFare: number;
  /** The per-row outcome, as far as it was kept. */
  detail: AssignRunRow[];
  /** Rows the cap left out of `detail`. The file has them all. */
  detailTruncated: number;
  /** The name as it was when the upload ran, so it survives the profile. */
  uploadedBy: string;
  at: string;
}

interface RecordInput {
  schoolId: string;
  sessionId: string | null;
  userId: string | null;
  userName: string | null;
  fileName: string;
  /** The stash id handed back by `stashAssignFile`. Null when nothing was kept. */
  stash: string | null;
  fileSize: number;
  totals: {
    rows: number;
    created: number;
    changed: number;
    refused: number;
    unchanged: number;
    invalid: number;
    fare: number;
    wasFare: number;
  };
  detail: AssignRunRow[];
}

/**
 * Keep the workbook the moment it arrives, before anybody has decided to apply
 * it.
 *
 * ── Why here and not at apply time ─────────────────────────────────────────
 * The file is only ever on the server once: when it is posted to be read. By
 * the time the clerk has looked at the preview and pressed Apply, the browser
 * is sending a grid, not a workbook, and asking it to send the file a second
 * time would double the payload of every apply to keep a copy of something we
 * already had in our hands.
 *
 * ── What the caller gets back ──────────────────────────────────────────────
 * A stash id — a bare uuid, never a path. The apply turns it back into a path
 * using the school id off its OWN session, so a request can name a file but
 * can never name a folder, and the worst a forged stash can reach is another
 * of the same school's own uploads.
 */
export async function stashAssignFile(schoolId: string, file: Buffer): Promise<string | null> {
  try {
    const supabase = await createClient();
    const stash = crypto.randomUUID();

    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(`${schoolId}/${stash}.xlsx`, file, {
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        upsert: false,
      });

    if (error) {
      console.error('[transport/assign-bulk] stash failed', error);
      return null;
    }
    return stash;
  } catch (error) {
    console.error('[transport/assign-bulk] stash failed', error);
    return null;
  }
}

/**
 * A stash id back as an object path, but only if the object is really there.
 *
 * Checked rather than assumed, so a run never claims to have a file that 404s
 * when somebody clicks it a month later — a broken download link in a history
 * is worse than an honest "not on file".
 */
async function claimStash(schoolId: string, stash: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(stash)) return null;

  try {
    const supabase = await createClient();
    const { data } = await supabase.storage
      .from(BUCKET)
      .list(schoolId, { search: `${stash}.xlsx`, limit: 1 });

    return data && data.length > 0 ? `${schoolId}/${stash}.xlsx` : null;
  } catch (error) {
    console.error('[transport/assign-bulk] stash not found', error);
    return null;
  }
}

export async function recordAssignRun(input: RecordInput): Promise<void> {
  try {
    const supabase = await createClient();
    const path = input.stash ? await claimStash(input.schoolId, input.stash) : null;

    const kept = input.detail.slice(0, ASSIGN_DETAIL_LIMIT);

    const { error } = await supabase.from('bulk_upload_runs').insert({
      school_id: input.schoolId,
      academic_session_id: input.sessionId,
      form: FORM,
      // The generic table's other axis. An upload that only moves children
      // between stops is an update; one that seats anybody is an add.
      mode: input.totals.created > 0 ? 'add' : 'update',
      file_name: safeName(input.fileName),
      file_path: path,
      file_size: input.fileSize,
      total_rows: input.totals.rows,
      created_count: input.totals.created,
      updated_count: input.totals.changed,
      failed_count: input.totals.refused,
      skipped_count: input.totals.unchanged,
      flagged_count: input.totals.invalid,
      details: {
        version: 1,
        fare: Math.round(input.totals.fare),
        wasFare: Math.round(input.totals.wasFare),
        truncated: Math.max(input.detail.length - kept.length, 0),
        rows: kept,
      } as never,
      uploaded_by: input.userId,
      uploaded_by_name: input.userName,
    });

    if (error) console.error('[transport/assign-bulk] run not recorded', error);
  } catch (error) {
    console.error('[transport/assign-bulk] run not recorded', error);
  }
}

/**
 * The recent assignment uploads.
 *
 * Not filtered by academic session, on the generic history's reasoning: "we
 * seated the new intake last March" is a question about last March, and the
 * year the shell happens to be on today is not always the year somebody is
 * investigating.
 */
export async function listAssignRuns(limit = ASSIGN_HISTORY_LIMIT): Promise<AssignRun[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('bulk_upload_runs')
    .select(
      'id, file_name, file_path, file_size, total_rows, created_count, updated_count, failed_count, skipped_count, flagged_count, details, uploaded_by_name, created_at',
    )
    .eq('form', FORM)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  return data.map((row) => {
    const details = (row.details ?? {}) as {
      fare?: number;
      wasFare?: number;
      truncated?: number;
      rows?: AssignRunRow[];
    };

    return {
      id: row.id,
      fileName: row.file_name,
      hasFile: Boolean(row.file_path),
      fileSize: row.file_size ?? 0,
      rows: row.total_rows ?? 0,
      created: row.created_count ?? 0,
      changed: row.updated_count ?? 0,
      refused: row.failed_count ?? 0,
      unchanged: row.skipped_count ?? 0,
      invalid: row.flagged_count ?? 0,
      fare: details.fare ?? 0,
      wasFare: details.wasFare ?? 0,
      detail: Array.isArray(details.rows) ? details.rows : [],
      detailTruncated: details.truncated ?? 0,
      uploadedBy: row.uploaded_by_name ?? '',
      at: row.created_at,
    };
  });
}

/**
 * One archived file, read back.
 *
 * The row is fetched first and by id, so the run's own RLS — which 0293 gates
 * on the `transport` grant — decides whether this caller may have it. The
 * object path is never taken from the request; a request that could name its
 * own path could name another school's.
 */
export async function readAssignRunFile(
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
    fileName: safeName(run.file_name || 'transport-assignment.xlsx'),
  };
}

/** A filename that survives a Content-Disposition header and a Windows folder. */
function safeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._ -]/g, '-').trim();
  return cleaned.slice(0, 120) || 'transport-assignment.xlsx';
}
