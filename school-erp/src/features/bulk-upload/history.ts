import 'server-only';

import { createClient } from '@/lib/supabase/server';
import type { BulkForm, BulkMode, BulkRun } from '@/features/bulk-upload/types';

/**
 * What was loaded, by whom, and the file itself.
 *
 * ── Why the workbook is kept ────────────────────────────────────────────────
 * "Who imported Grade 6?" is answerable from a summary row. "What did the file
 * we imported on Tuesday actually say?" is not, and it is the question that
 * gets asked — usually by somebody looking at forty children with the same
 * guardian phone number, wondering whether that is what the sheet said or what
 * the importer did. Keeping the sheet answers it in one click and settles the
 * argument in the school's own document rather than in a reconstruction.
 *
 * ── Why a failed upload leaves no row ───────────────────────────────────────
 * Only a commit is recorded. Validation is a question, and a school checks a
 * file three or four times while the office fills it in; a history that logged
 * every check would bury the four imports that changed the database under
 * forty that did not. What is kept is what was written.
 *
 * ── Why the archive never fails the import ──────────────────────────────────
 * The records are already in. If the bucket is full, or the object write is
 * refused, the correct outcome is an import that succeeded with no copy of its
 * file — not an error page telling a clerk their three thousand rows failed
 * when they did not. Every failure here is swallowed deliberately and logged.
 */

const BUCKET = 'bulk-uploads';

/** How many runs the history panel shows before it stops. */
export const HISTORY_LIMIT = 20;

interface RecordRunInput {
  schoolId: string;
  sessionId: string | null;
  userId: string | null;
  userName: string | null;
  form: BulkForm;
  mode: BulkMode;
  fileName: string;
  file: Buffer;
  totals: {
    total: number;
    created: number;
    updated: number;
    failed: number;
    skipped: number;
    flagged: number;
  };
}

export async function recordRun(input: RecordRunInput): Promise<void> {
  try {
    const supabase = await createClient();
    const path = `${input.schoolId}/${crypto.randomUUID()}.xlsx`;

    const stored = await supabase.storage.from(BUCKET).upload(path, input.file, {
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      upsert: false,
    });

    if (stored.error) console.error('[bulk-upload] archive failed', stored.error);

    const { error } = await supabase.from('bulk_upload_runs').insert({
      school_id: input.schoolId,
      academic_session_id: input.sessionId,
      form: input.form,
      mode: input.mode,
      file_name: safeName(input.fileName),
      // Null when the object write failed: the run is still worth recording,
      // and the history says "file not kept" rather than offering a download
      // that 404s.
      file_path: stored.error ? null : path,
      file_size: input.file.byteLength,
      total_rows: input.totals.total,
      created_count: input.totals.created,
      updated_count: input.totals.updated,
      failed_count: input.totals.failed,
      skipped_count: input.totals.skipped,
      flagged_count: input.totals.flagged,
      uploaded_by: input.userId,
      uploaded_by_name: input.userName,
    });

    if (error) console.error('[bulk-upload] run not recorded', error);
  } catch (error) {
    console.error('[bulk-upload] run not recorded', error);
  }
}

/**
 * The recent imports for one form.
 *
 * Not filtered by academic session. A student import belongs to the year it
 * was filed under, and the year the sidebar is on today is not always the year
 * somebody is investigating — "we loaded the roll last March" is a question
 * about last March. The row carries its session so the list can say which.
 */
export async function listRuns(form: BulkForm, limit = HISTORY_LIMIT): Promise<BulkRun[]> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('bulk_upload_runs')
    .select(
      'id, form, mode, file_name, file_path, file_size, total_rows, created_count, updated_count, failed_count, skipped_count, flagged_count, uploaded_by_name, academic_session_id, created_at',
    )
    .eq('form', form)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !data) return [];

  // The year is fetched separately rather than embedded. PostgREST would join
  // it in one round trip, and the hand-written `Database` type in this project
  // declares no relationships, so the embedded shape has no type to be. Twenty
  // rows point at two or three years between them; this is one small query.
  const sessionIds = [...new Set(data.map((row) => row.academic_session_id).filter(Boolean))];
  const years = new Map<string, string>();

  if (sessionIds.length > 0) {
    const { data: sessions } = await supabase
      .from('academic_sessions')
      .select('id, name')
      .in('id', sessionIds as string[]);

    for (const year of sessions ?? []) years.set(year.id, year.name);
  }

  return data.map((row) => ({
    id: row.id,
    form: row.form as BulkForm,
    mode: row.mode as BulkMode,
    fileName: row.file_name,
    hasFile: Boolean(row.file_path),
    fileSize: row.file_size ?? 0,
    total: row.total_rows ?? 0,
    created: row.created_count ?? 0,
    updated: row.updated_count ?? 0,
    failed: row.failed_count ?? 0,
    skipped: row.skipped_count ?? 0,
    flagged: row.flagged_count ?? 0,
    uploadedBy: row.uploaded_by_name ?? '',
    sessionName: row.academic_session_id ? (years.get(row.academic_session_id) ?? null) : null,
    at: row.created_at,
  }));
}

/**
 * One archived workbook, read back.
 *
 * The row is fetched first and by id, so the run's own RLS — which gates on
 * the module the file belongs to — decides whether this caller may have it.
 * The object path is never taken from the request; a request that could name
 * its own path could name another school's.
 */
export async function readRunFile(
  id: string,
): Promise<{ buffer: Buffer; fileName: string } | null> {
  const supabase = await createClient();

  const { data: run } = await supabase
    .from('bulk_upload_runs')
    .select('file_name, file_path')
    .eq('id', id)
    .maybeSingle();

  if (!run?.file_path) return null;

  const { data, error } = await supabase.storage.from(BUCKET).download(run.file_path);
  if (error || !data) return null;

  return {
    buffer: Buffer.from(await data.arrayBuffer()),
    fileName: safeName(run.file_name || 'bulk-upload.xlsx'),
  };
}

/** A filename that survives a Content-Disposition header and a Windows folder. */
function safeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._ -]/g, '-').trim();
  return cleaned.slice(0, 120) || 'bulk-upload.xlsx';
}
