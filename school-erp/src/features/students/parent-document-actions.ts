'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The family's own side of the document checklist.
 *
 * ── What changed, and what deliberately did not ────────────────────────────
 * `/parent/documents` used to say, in its own source: "No upload here: a
 * document arriving without somebody at the office having checked the original
 * against it is not the same document." That reasoning still holds and is
 * preserved in the OUTCOME rather than in the absence of a feature — a copy a
 * family sends lands as `soft_copy`, "Copy received", and only a clerk can move
 * it to `collected`. The office's judgement is not what was removed; the walk
 * to the office to START the conversation is.
 *
 * Whether it is offered at all is the school's call, per role:
 * `parent_documents` now carries `edit` ("Submit") and `print` ("Download")
 * alongside `view`. A school that wants originals presented at the window and
 * nothing else leaves both unticked and the portal draws no control.
 *
 * ── Why the file does not travel through a server action ───────────────────
 * The same reason the staff panel uploads from the browser: a file crossing a
 * server action is a base64 payload in a POST body, and a 4 MB scan is a 5.5 MB
 * request that Next's default body limit refuses. But a guardian cannot write
 * to `student-docs` either — the bucket is private (0394) and no policy admits
 * them, which is correct: a family with blanket write access to a school's
 * document store is a worse problem than an inconvenient upload.
 *
 * So the server mints a SIGNED UPLOAD URL for one path it chose itself, and the
 * browser PUTs to that. The family never picks the path, never gains access to
 * the bucket, and the permission is spent on a single object.
 *
 * ── The elevation contract ─────────────────────────────────────────────────
 * The same one `renderMyChildsReceipt` signs. The grant and the guardianship
 * are checked here, on the caller's own session, BEFORE the admin client is
 * touched; nothing downstream re-checks, because there is nothing left that
 * could.
 */

const BUCKET = 'student-docs';
const MAX_BYTES = 10 * 1024 * 1024;

/** Whose child this is, and may this login act at all. One answer, three uses. */
async function guard(studentId: string, action: 'edit' | 'print') {
  const session = await requireParentPage('parent_documents', action);
  const mine = session.children.some((child) => child.id === studentId);
  return mine ? session : null;
}

/**
 * Somewhere to put one file.
 *
 * The path is built here and never taken from the caller: a name chosen by the
 * browser is a name that can contain `../`, another school's id, or the path of
 * a document this family is not owed. It carries the school, the child and a
 * timestamp, exactly as the staff panel's does, so the two write into one
 * shape and a clerk browsing the bucket sees one convention.
 */
export async function requestMyChildsDocumentUpload(
  studentId: string,
  documentName: string,
  fileName: string,
): Promise<ActionResult<{ path: string; token: string }>> {
  try {
    const session = await guard(studentId, 'edit');
    if (!session) return fail('That is not one of your children.');

    if (session.isReadOnlyYear) {
      return fail(
        'You are looking at another academic year. Switch back to the current year to send a document.',
      );
    }

    const extension = (fileName.split('.').pop() ?? 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
    const safe = documentName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
    const path = `${session.schoolId}/${studentId}/${safe}-${Date.now()}.${extension || 'pdf'}`;

    const admin = createAdminClient();
    const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) return fail('The school could not accept an upload just now.');

    return ok({ path: data.path, token: data.token });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'requestMyChildsDocumentUpload' });
  }
}

/**
 * Record the copy against the checklist.
 *
 * Upserted on `(student_id, name)` — the key 0102 made unique and the staff
 * panel already writes against — so a parent re-sending a clearer scan replaces
 * their own blurred one rather than leaving two rows and a question about which
 * the office should look at.
 *
 * `status` is not a parameter. It is always `soft_copy`, because that is the
 * only thing an upload can truthfully mean, and a caller able to post
 * `collected` could mark their own documents as handed over.
 */
export async function recordMyChildsDocument(
  studentId: string,
  documentName: string,
  path: string,
  note?: string,
): Promise<ActionResult<null>> {
  try {
    const session = await guard(studentId, 'edit');
    if (!session) return fail('That is not one of your children.');

    /*
     * The path must be one this school owns and this child's own folder.
     * `requestMyChildsDocumentUpload` built it a moment ago, but this is a
     * separate endpoint and has to stand on its own: a caller posting a path
     * from another family's folder would otherwise attach their document to
     * this checklist.
     */
    if (!path.startsWith(`${session.schoolId}/${studentId}/`)) {
      return fail('That file does not belong to this child.');
    }

    const admin = createAdminClient();

    /*
     * Everything from here on cleans up after itself.
     *
     * The bytes are already in `student-docs` by the time this is called — the
     * browser PUT them to the signed URL the step before — so a refusal here
     * used to leave an object nobody can reach: invisible to the family, absent
     * from the checklist, permanent, and still counted against the school's
     * storage. `recordFamilyTicketFile` has removed its own orphans since the
     * day it was written; this is the same rule on the same shape of flow.
     *
     * It is safe to remove only because the path was checked above to be this
     * school's folder for this child — the clause exists so a posted path
     * cannot attach somebody else's document to this checklist, and it does
     * double duty here by making sure this cannot be used to DELETE somebody
     * else's object either.
     */
    const discardUpload = async () => {
      await admin.storage.from(BUCKET).remove([path]);
    };

    /*
     * Not into a year the family is only reading.
     *
     * `requestMyChildsDocumentUpload` refuses this, but the check belongs here
     * as well and for the same reason the path check does: this is a separate
     * endpoint and has to stand on its own. A token minted a moment before the
     * family switched the year would otherwise file a copy against an enrolment
     * the child has been promoted out of, which is a row no clerk will look for.
     */
    if (session.isReadOnlyYear) {
      await discardUpload();
      return fail(
        'You are looking at another academic year. Switch back to the current year to send a document.',
      );
    }

    /* The checklist row must already exist — the school decides WHICH documents
       it asks for, and a family adding rows of their own would be inventing the
       checklist rather than answering it. */
    const { data: existing } = await admin
      .from('student_documents')
      .select('id')
      .eq('student_id', studentId)
      .eq('name', documentName)
      .maybeSingle();

    if (!existing) {
      await discardUpload();
      return fail('The school is not asking for that document.');
    }

    const { error } = await admin
      .from('student_documents')
      .update({
        status: 'soft_copy',
        file_url: path,
        uploaded_by: session.userId,
        note: note?.trim() ? note.trim().slice(0, 200) : undefined,
      })
      .eq('id', existing.id);

    if (error) {
      await discardUpload();
      return failed(error, { action: 'recordMyChildsDocument' });
    }

    revalidatePath('/parent/documents');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'recordMyChildsDocument' });
  }
}

/**
 * A link to one document, good for a few minutes.
 *
 * Gated on `print`, separately from `edit`: a school may be glad to receive
 * copies and still not hand its own scans back out on tap.
 *
 * The id is checked against this child's own rows before anything is signed,
 * and a row with no file gets the same refusal as one that is not theirs — so
 * this cannot be used to ask which documents exist.
 */
export async function downloadMyChildsDocument(
  studentId: string,
  documentId: string,
): Promise<ActionResult<{ url: string }>> {
  try {
    const session = await guard(studentId, 'print');
    if (!session) return fail('That document is not available.');

    const admin = createAdminClient();
    const { data: row } = await admin
      .from('student_documents')
      .select('file_url, school_id, student_id')
      .eq('id', documentId)
      .maybeSingle();

    if (!row || row.school_id !== session.schoolId || row.student_id !== studentId || !row.file_url) {
      return fail('That document is not available.');
    }

    const { data, error } = await admin.storage
      .from(BUCKET)
      .createSignedUrl(row.file_url, 300);

    if (error || !data) return fail('That document is not available.');
    return ok({ url: data.signedUrl });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'downloadMyChildsDocument' });
  }
}

/** The ceiling the browser checks before it starts, said once. */
export async function maxDocumentBytes(): Promise<number> {
  return MAX_BYTES;
}
