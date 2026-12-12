'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, ok, refusal, type ActionResult } from '@/lib/actions/result';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import { LEAVE_BUCKET } from './storage';

/**
 * Recording and removing a leave application's documents.
 *
 * ── Two steps, and why the browser does the first ──────────────────────────
 * The bytes go straight from the browser to Storage, and only then does the
 * row get written here. Routing a 10 MB scan through a server action would
 * spend the whole upload inside a Next request — and on the parent portal that
 * is doubly wrong, because a portal login cannot reach an `/api` route at all.
 * Storage's own policy (0593) is the gate on the bytes; this is the gate on the
 * row.
 *
 * ── `requireTenant`, never `requirePage` ───────────────────────────────────
 * The applicant is the person attaching, and an applicant holds no module key:
 * `starting_role_grants()` gives a Teacher no `leave_management`, and a parent
 * has only `parent_leave`. Demanding a page key here would shut exactly the
 * people this feature is for out of it. The authorisation is 0593's
 * `leave_attachments_insert`, which allows the applicant of a still-pending
 * request and nobody else — including, deliberately, no approver.
 *
 * So a refusal arrives as an RLS error, and `refusal()` turns it into a
 * sentence rather than "Something went wrong".
 */

const recordSchema = z.object({
  /** Exactly one of these, matching the table's own CHECK. */
  kind: z.enum(['staff', 'student']),
  requestId: z.string().uuid(),
  storagePath: z.string().min(1).max(1024),
  label: z.string().trim().min(1).max(240),
  mimeType: z.string().max(255).nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
});

export type RecordLeaveFileInput = z.input<typeof recordSchema>;

/** Write the row for an object the browser has already uploaded. */
export async function recordLeaveFile(
  input: RecordLeaveFileInput,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requireTenant();
    const parsed = recordSchema.safeParse(input);
    if (!parsed.success) return fail('That file could not be recorded.');
    const value = parsed.data;

    // The path must belong to this request in this school. Storage's policy
    // already refused anything else at upload time; this stops a ROW from
    // pointing somewhere the policy would not have allowed — the two checks
    // guard different things and neither implies the other.
    const expectedPrefix = `${session.schoolId}/${value.kind}/${value.requestId}/`;
    if (!value.storagePath.startsWith(expectedPrefix)) {
      return fail('That file does not belong to this application.');
    }

    const supabase = await createClient();
    const { data, error } = await supabase
      .from('leave_attachments')
      .insert({
        school_id: session.schoolId,
        leave_request_id: value.kind === 'staff' ? value.requestId : null,
        student_leave_request_id: value.kind === 'student' ? value.requestId : null,
        label: value.label.slice(0, 240),
        storage_path: value.storagePath,
        mime_type: value.mimeType,
        size_bytes: value.sizeBytes,
        uploaded_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      // The object is already up there. Leaving it would be an invisible file
      // nobody can reach and the school still pays to store.
      await supabase.storage.from(LEAVE_BUCKET).remove([value.storagePath]);
      return refusal(
        error,
        'The document was uploaded but could not be attached, so it was removed. ' +
          'Documents can only be added to an application that is still waiting.',
        { action: 'recordLeaveFile', table: 'leave_attachments' },
      );
    }

    revalidateLeave(value.kind);
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'recordLeaveFile' });
  }
}

/**
 * A link to one document, signed when the reader asks for it.
 *
 * Signed on click rather than at render, for two reasons. The URL lives five
 * minutes, and an approver reading a queue of thirty takes longer than that —
 * pre-signed links would be dead by the time they were clicked. And a signed
 * URL is a bearer token: baking thirty of them into the HTML of a page puts
 * thirty live grants into the RSC payload, a browser cache and any proxy in
 * between, for documents the reader may never open.
 *
 * The row read is what authorises it: `leave_attachments_select` (0593) answers
 * only for the applicant and the people in the chain, so a reader who may not
 * see the document gets no row and therefore no link.
 */
export async function getLeaveFileUrl(
  id: string,
  mode: 'download' | 'inline' = 'download',
): Promise<ActionResult<{ url: string }>> {
  try {
    await requireTenant();
    const supabase = await createClient();

    const { data: file } = await supabase
      .from('leave_attachments')
      .select('storage_path, label')
      .eq('id', id)
      .maybeSingle();
    if (!file) return fail('That document is not available to you.');

    // `inline` leaves out the download disposition so the preview dialog can
    // show an image or a PDF in place; the Download button still asks for it.
    const { data, error } = await supabase.storage
      .from(LEAVE_BUCKET)
      .createSignedUrl(
        file.storage_path,
        60 * 5,
        mode === 'inline' ? undefined : { download: file.label },
      );

    if (error || !data) {
      return refusal(error, 'Could not open that document just now.', {
        action: 'getLeaveFileUrl',
      });
    }
    return ok({ url: data.signedUrl });
  } catch (error) {
    return failed(error, { action: 'getLeaveFileUrl' });
  }
}

/** Take a document back off: the row, and then the object it pointed at. */
export async function deleteLeaveFile(id: string): Promise<ActionResult<null>> {
  try {
    await requireTenant();
    const supabase = await createClient();

    const { data: file } = await supabase
      .from('leave_attachments')
      .select('id, storage_path, leave_request_id')
      .eq('id', id)
      .maybeSingle();
    if (!file) return fail('That document is no longer on this application.');

    const { data: deleted, error } = await supabase
      .from('leave_attachments')
      .delete()
      .eq('id', id)
      .select('id')
      .maybeSingle();

    if (error) {
      return refusal(error, 'Could not remove that document.', {
        action: 'deleteLeaveFile',
        table: 'leave_attachments',
      });
    }
    // No error and no row is RLS declining: the request has been decided, or it
    // was never this person's to change.
    if (!deleted) {
      return fail(
        'You cannot remove that document. An application that has been decided keeps its papers.',
      );
    }

    // The row is the index; a leftover object is invisible and still billed.
    // The order matters — remove the object only once the row is definitely
    // gone, because the reverse leaves a row pointing at nothing.
    const { error: storageError } = await supabase.storage
      .from(LEAVE_BUCKET)
      .remove([file.storage_path]);
    if (storageError) console.error('[leave] object not removed:', storageError.message);

    revalidateLeave(file.leave_request_id ? 'staff' : 'student');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteLeaveFile' });
  }
}

/**
 * Both halves of the module, plus the portal.
 *
 * A document added by a parent has to show up in the class teacher's queue, and
 * one added by a teacher in HR's — so the approver's route is revalidated as
 * well as the applicant's, not instead of it.
 */
function revalidateLeave(kind: 'staff' | 'student') {
  if (kind === 'staff') {
    revalidatePath('/staff/leave');
    revalidatePath('/staff/leave/approvals');
  } else {
    revalidatePath('/students/leave');
    revalidatePath('/students/leave/approvals');
    revalidatePath('/parent/leave');
  }
}
