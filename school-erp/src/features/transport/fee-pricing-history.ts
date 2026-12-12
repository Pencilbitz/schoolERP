import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * Who priced the routes, when, from which file, and what it moved.
 *
 * ── Why this exists at all ─────────────────────────────────────────────────
 * A stop's price is typed once and then charged to every child who boards
 * there for a year, and it is stored in a JSON blob that is overwritten in
 * place. Before this, "why did the Kumaran Nagar fare go up in September" had
 * no answer anywhere in the product: the previous figures were simply gone,
 * and so was any record of who replaced them.
 *
 * ── Why it writes to `bulk_upload_runs` and does not import that module ────
 * Same reasoning 0288 gives for fee collection. The table, the bucket and the
 * RLS shape are exactly right, and a second archive is a second thing to keep
 * working. What is NOT right is the vocabulary — `BulkForm` is a closed union
 * of what the generic importer loads, and `created / updated / failed` are its
 * words. So the storage is shared and the meaning is local: 0290 taught the
 * database that `transport_fee_pricing` is read under the `transport` grant,
 * and this file is the only thing that writes it.
 *
 * The columns are used as:
 *
 *   total_rows      rows the file had under its header
 *   created_count   stop-and-class prices actually written
 *   updated_count   what those rows now bill for the year, in whole rupees
 *   failed_count    rows the save refused when it came to write them
 *   skipped_count   rows that changed nothing — unchanged or blank
 *   flagged_count   rows the preview refused before anything was written
 *
 * ── Why only a real apply is recorded ──────────────────────────────────────
 * A school checks a file three or four times while the office fills it in. A
 * history that logged every check would bury the two uploads that changed a
 * fare under twenty that did not. What is kept is what was written — including
 * an upload where every row was refused, because "we tried to reprice on
 * Tuesday and none of it went through" is exactly what somebody comes here to
 * find out.
 *
 * ── Why the archive never fails the apply ──────────────────────────────────
 * The prices are already saved. If the bucket write is refused, the right
 * outcome is an apply that succeeded with no copy of its file — not an error
 * telling a clerk their nine hundred prices failed when they did not. Every
 * failure here is swallowed deliberately and logged.
 */

const BUCKET = 'bulk-uploads';
const FORM = 'transport_fee_pricing';

/** How many uploads the history tab shows before it stops. */
export const PRICING_HISTORY_LIMIT = 25;

export interface PricingRun {
  id: string;
  fileName: string;
  /** False when the object write failed — the run happened, the copy did not. */
  hasFile: boolean;
  fileSize: number;
  /** Rows the file had under its header. */
  rows: number;
  /** Stop-and-class prices written. */
  applied: number;
  /** Rows the save refused at the moment of writing. */
  refused: number;
  /** Rows that changed nothing. */
  unchanged: number;
  /** Rows the preview refused before anything was written. */
  invalid: number;
  /** What the written rows now bill for the year. */
  amount: number;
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
  /** The stash id handed back by `stashPricingFile`. Null when nothing was kept. */
  stash: string | null;
  /** Bytes the upload weighed, for the history line. */
  fileSize: number;
  totals: {
    rows: number;
    applied: number;
    refused: number;
    unchanged: number;
    invalid: number;
    amount: number;
  };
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
 *
 * Files parsed and never applied are left behind. That is the deliberate
 * trade: a few kilobytes per abandoned check, against a school that presses
 * Apply and finds the evidence gone.
 */
export async function stashPricingFile(
  schoolId: string,
  file: Buffer,
): Promise<string | null> {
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
      console.error('[transport/fee-pricing] stash failed', error);
      return null;
    }
    return stash;
  } catch (error) {
    console.error('[transport/fee-pricing] stash failed', error);
    return null;
  }
}

/**
 * A stash id back as an object path, but only if the object is really there.
 *
 * Checked rather than assumed, so a run never claims to have a file that
 * 404s when somebody clicks it a month later — a broken download link in a
 * history is worse than an honest "not on file".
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
    console.error('[transport/fee-pricing] stash not found', error);
    return null;
  }
}

export async function recordPricingRun(input: RecordInput): Promise<void> {
  try {
    const supabase = await createClient();
    const path = input.stash ? await claimStash(input.schoolId, input.stash) : null;

    const { error } = await supabase.from('bulk_upload_runs').insert({
      school_id: input.schoolId,
      academic_session_id: input.sessionId,
      form: FORM,
      // The generic table's other axis. Repricing a stop always overwrites what
      // was there, and the column is not null.
      mode: 'update',
      file_name: safeName(input.fileName),
      file_path: path,
      file_size: input.fileSize,
      total_rows: input.totals.rows,
      created_count: input.totals.applied,
      // Whole rupees — see the note at the top about what these columns mean
      // here. The column is an integer count in its own module.
      updated_count: Math.round(input.totals.amount),
      failed_count: input.totals.refused,
      skipped_count: input.totals.unchanged,
      flagged_count: input.totals.invalid,
      uploaded_by: input.userId,
      uploaded_by_name: input.userName,
    });

    if (error) console.error('[transport/fee-pricing] run not recorded', error);
  } catch (error) {
    console.error('[transport/fee-pricing] run not recorded', error);
  }
}

/**
 * The recent pricing uploads.
 *
 * Not filtered by academic session, on the generic history's reasoning: "we
 * repriced the routes last March" is a question about last March, and the year
 * the shell happens to be on today is not always the year somebody is
 * investigating.
 */
export async function listPricingRuns(limit = PRICING_HISTORY_LIMIT): Promise<PricingRun[]> {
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

  return data.map((row) => ({
    id: row.id,
    fileName: row.file_name,
    hasFile: Boolean(row.file_path),
    fileSize: row.file_size ?? 0,
    rows: row.total_rows ?? 0,
    applied: row.created_count ?? 0,
    refused: row.failed_count ?? 0,
    unchanged: row.skipped_count ?? 0,
    invalid: row.flagged_count ?? 0,
    amount: row.updated_count ?? 0,
    uploadedBy: row.uploaded_by_name ?? '',
    at: row.created_at,
  }));
}

/**
 * One archived file, read back.
 *
 * The row is fetched first and by id, so the run's own RLS — which 0290 gates
 * on the `transport` grant — decides whether this caller may have it. The
 * object path is never taken from the request; a request that could name its
 * own path could name another school's.
 */
export async function readPricingRunFile(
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
    fileName: safeName(run.file_name || 'transport-fee.xlsx'),
  };
}

/** A filename that survives a Content-Disposition header and a Windows folder. */
function safeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._ -]/g, '-').trim();
  return cleaned.slice(0, 120) || 'transport-fee.xlsx';
}
