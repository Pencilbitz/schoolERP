import 'server-only';

import { createClient } from '@/lib/supabase/server';
import type { LeaveAttachmentRow } from '@/types/database';

import { LEAVE_BUCKET } from './storage';

/**
 * Reading a leave application's documents back out.
 *
 * ── Nothing here checks a permission ───────────────────────────────────────
 * On purpose, and it is the load-bearing decision in this file. Migration
 * 0593's `leave_attachments_select` already answers "may this person see this
 * document" — applicant, or somebody in the approval chain — and it answers it
 * for a class teacher who holds no `leave_management` grant, which is the whole
 * reason the attachment feature can exist on her screen at all.
 *
 * Adding a `requirePage` here would therefore not harden anything; it would
 * shut the applicant out of her own certificate. A reader who may not see a
 * row simply gets no row, and the list renders empty.
 *
 * The NAMING and the path rules live in `storage.ts`, which is a plain module
 * because the browser builds the same path this reads back.
 */

/** Short, because a signed link here is followed immediately by a download. */
const LINK_TTL_SECONDS = 60 * 5;

export interface LeaveDocument {
  id: string;
  label: string;
  storagePath: string;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: string;
}

const COLUMNS = 'id, label, storage_path, mime_type, size_bytes, created_at';

function toDocument(row: Pick<
  LeaveAttachmentRow,
  'id' | 'label' | 'storage_path' | 'mime_type' | 'size_bytes' | 'created_at'
>): LeaveDocument {
  return {
    id: row.id,
    label: row.label,
    storagePath: row.storage_path,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
  };
}

/** The documents on one staff application, oldest first — the order they were added. */
export async function getStaffLeaveDocuments(requestId: string): Promise<LeaveDocument[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('leave_attachments')
    .select(COLUMNS)
    .eq('leave_request_id', requestId)
    .order('created_at');
  return (data ?? []).map(toDocument);
}

/** The documents on one child's application. */
export async function getStudentLeaveDocuments(requestId: string): Promise<LeaveDocument[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('leave_attachments')
    .select(COLUMNS)
    .eq('student_leave_request_id', requestId)
    .order('created_at');
  return (data ?? []).map(toDocument);
}

/**
 * Documents for MANY applications at once, keyed by request id.
 *
 * What an approval queue needs: a list of thirty requests should not become
 * thirty round trips, and a queue that shows a paper-clip only after opening
 * each row is a queue whose reader opens all thirty.
 *
 * `kind` picks which column to filter, because a request id from one table must
 * never be matched against the other.
 */
export async function getLeaveDocumentsFor(
  requestIds: string[],
  kind: 'staff' | 'student',
): Promise<Map<string, LeaveDocument[]>> {
  const out = new Map<string, LeaveDocument[]>();
  if (requestIds.length === 0) return out;

  const column = kind === 'staff' ? 'leave_request_id' : 'student_leave_request_id';
  const supabase = await createClient();
  const { data } = await supabase
    .from('leave_attachments')
    .select(`${COLUMNS}, ${column}`)
    .in(column, requestIds)
    .order('created_at');

  for (const row of data ?? []) {
    const parent = (row as Record<string, unknown>)[column];
    if (typeof parent !== 'string') continue;
    const list = out.get(parent);
    if (list) list.push(toDocument(row as never));
    else out.set(parent, [toDocument(row as never)]);
  }
  return out;
}

/**
 * A short-lived link to one document.
 *
 * `download` sets `Content-Disposition: attachment` with the label the
 * applicant gave it, so the bytes never pass through the Next server — which
 * also means this is the one path that works for a portal login, since those
 * cannot reach `/api` routes at all.
 *
 * Returns null rather than throwing: one unreadable object must not cost the
 * reader the rest of the list.
 */
export async function signLeaveDocument(
  storagePath: string,
  downloadName?: string,
): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(LEAVE_BUCKET)
    .createSignedUrl(
      storagePath,
      LINK_TTL_SECONDS,
      downloadName ? { download: downloadName } : undefined,
    );
  if (error || !data) return null;
  return data.signedUrl;
}

/** Every document on a list, signed in one pass. Null entries are dropped. */
export async function signLeaveDocuments(
  documents: LeaveDocument[],
): Promise<(LeaveDocument & { url: string })[]> {
  const signed = await Promise.all(
    documents.map(async (doc) => {
      const url = await signLeaveDocument(doc.storagePath, doc.label);
      return url ? { ...doc, url } : null;
    }),
  );
  return signed.filter((d): d is LeaveDocument & { url: string } => d !== null);
}
