'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import {
  ACTIVE_CHILD_COOKIE,
  ACTIVE_YEAR_COOKIE,
  requireFamilyPortal,
  requireParentPage,
  requireParentPortal,
} from '@/lib/auth/parent-session';
import { createClient } from '@/lib/supabase/server';
import { selectAcademicYearSchema, selectChildSchema } from '@/features/parents/schema';
import { applyStudentLeaveSchema, calcLeaveDays } from '@/features/student-leave/schema';
import { LEAVE_BUCKET } from '@/features/leave/storage';
import {
  staffToTellOfCancelledLeave,
  wasApprovedBeforeCancel,
} from '@/features/leave/cancel-alert';
import { notifyAlert } from '@/features/communication/alert-dispatch';

/**
 * The actions a signed-in PARENT may take. Everything here authorises through
 * `requireParentPortal` / `requireParentPage` — never `requirePage`, which
 * checks the dashboard's grants and would refuse every one of them.
 */

/**
 * Point the portal at a different child.
 *
 * The membership test is the load-bearing line: `session.children` comes from
 * `my_children()`, which is built on `iam.guardian_student_ids()`, so an id
 * posted by hand for somebody else's child is simply not in the list. Writing
 * the cookie unchecked would not leak any data — RLS refuses the rows either
 * way — but it would leave the portal showing a name the parent has no business
 * seeing, which is a leak of exactly one fact.
 */
export async function selectChild(input: unknown): Promise<ActionResult<null>> {
  const parsed = selectChildSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireParentPortal();
    if (!session.children.some((child) => child.id === parsed.data.childId)) {
      return fail('That child is not linked to this login.');
    }

    const store = await cookies();
    store.set(ACTIVE_CHILD_COOKIE, parsed.data.childId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      // A year. The selection is a preference, not a credential — the worst a
      // stale one can do is open the portal on the wrong child of the same
      // family, and re-picking on every visit is the alternative.
      maxAge: 60 * 60 * 24 * 365,
    });

    revalidatePath('/parent', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'selectChild' });
  }
}

/**
 * Point the portal at a different academic year.
 *
 * ── Why this is not just a cookie write ────────────────────────────────────
 * Because a child's `students` row is year-specific, and the CHILD cookie is
 * still holding last year's id. Left alone, `getParentPortalSession` would find
 * that id absent from the new year's list and fall back to the first child —
 * so a parent of three who switched year to check one child's old attendance
 * would land on a different child's, and the only clue would be the name in a
 * header they were not looking at.
 *
 * The session already recovers from this by matching on admission number, but
 * doing it here as well means the cookie itself is right rather than repaired
 * on every subsequent request.
 *
 * ── The membership test is load-bearing ────────────────────────────────────
 * `session.years` is derived from `my_children()`, which is built on
 * `iam.guardian_student_ids()`. A session id posted by hand for a year this
 * family has no child in is simply not in the list. Writing it unchecked would
 * leak no data — RLS refuses the rows either way — but it would open a portal
 * scoped to a year that means nothing to this family.
 */
export async function selectAcademicYear(input: unknown): Promise<ActionResult<null>> {
  const parsed = selectAcademicYearSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireParentPortal();
    if (!session.years.some((year) => year.id === parsed.data.sessionId)) {
      return fail('This login has no child enrolled in that year.');
    }

    const store = await cookies();
    const cookieOptions = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      // A year. The selection is a preference, not a credential.
      maxAge: 60 * 60 * 24 * 365,
    };

    store.set(ACTIVE_YEAR_COOKIE, parsed.data.sessionId, cookieOptions);

    /*
      Carry the same CHILD across, matched on admission number — the one field
      that means "the same person" across two enrolment rows. A parent looking
      at their eldest stays on their eldest.
    */
    const current = session.activeChild;
    if (current?.admission_no) {
      const supabase = await createClient();
      const { data: rows } = await supabase.rpc('my_children');

      const sameChild = (rows ?? []).find(
        (row) =>
          row.academic_session_id === parsed.data.sessionId &&
          row.admission_no === current.admission_no,
      );

      if (sameChild) store.set(ACTIVE_CHILD_COOKIE, sameChild.id, cookieOptions);
    }

    revalidatePath('/parent', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'sameChild' });
  }
}

/**
 * Apply for leave on behalf of the child the portal is currently showing.
 *
 * The parent equivalent of `applyForStudentLeave`. It cannot reuse that action:
 * that one resolves the student from `students.profile_id`, which is null for a
 * guardian login, so every parent submission would fail RLS with nothing on
 * screen to explain why.
 *
 * The class teacher comes from `class_teacher_for_student` (0095) rather than a
 * read of `sections` — a parent holds no grant on that table, and a direct read
 * comes back empty, which would report "no class teacher assigned" for every
 * section that has one.
 */
export async function applyForChildLeave(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = applyStudentLeaveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requireParentPage('parent_leave', 'edit');
    const child = session.activeChild;
    if (!child) return fail('No child is linked to this login.');

    /*
      The portal is fully readable in another year — that is what the year
      switcher is for — but nothing may be written into one. A leave request
      against a session the child was promoted out of is a row no class teacher
      will ever see; one against a session that has not started is a row nobody
      can action yet.
    */
    if (session.isReadOnlyYear) {
      return fail(
        `You are viewing ${session.activeYear?.name ?? 'another year'}. Switch back to the current year to apply for leave.`,
      );
    }

    const supabase = await createClient();

    const { data: teacher } = await supabase
      .rpc('class_teacher_for_student', { p_student_id: child.id })
      .maybeSingle();

    if (!teacher?.id) {
      return fail(
        'This section has no class teacher assigned yet — please call the school office.',
      );
    }

    const days = calcLeaveDays(parsed.data.start_date, parsed.data.end_date);
    if (days > 365) return fail('That range is longer than a year — check the dates.');

    /*
      One day, one request. The decision takes a day to come back, the parent is
      not sure the first one went through, and they send it again — which leaves
      the class teacher two rows to decide and the register counting the same
      absence twice. Only `pending` and `approved` hold their days; a withdrawn
      or refused request releases them, so re-applying over one is legitimate.

      There is no `.eq('school_id')` and no exclusion constraint behind this:
      0093's SELECT policy already narrows the table to this family's children,
      and `.eq('student_id')` narrows it to the child being applied for. Two
      parents on the same child racing this check is the gap it leaves open, and
      a duplicate is a row a teacher can refuse — not corruption.
    */
    const { data: clash } = await supabase
      .from('student_leave_requests')
      .select('start_date, end_date, status')
      .eq('student_id', child.id)
      .in('status', ['pending', 'approved'])
      .lte('start_date', parsed.data.end_date)
      .gte('end_date', parsed.data.start_date)
      .limit(1)
      .maybeSingle();

    if (clash) {
      return fail(
        clash.status === 'approved'
          ? 'Those dates are already approved. Check the list below before applying again.'
          : 'A request for those dates is already with the class teacher. Withdraw it first if the dates have changed.',
      );
    }

    const { data, error } = await supabase
      .from('student_leave_requests')
      .insert({
        school_id: session.schoolId,
        student_id: child.id,
        class_teacher_id: teacher.id,
        leave_type: parsed.data.leave_type,
        start_date: parsed.data.start_date,
        end_date: parsed.data.end_date,
        days,
        reason: parsed.data.reason || null,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'applyForChildLeave' });

    revalidatePath('/parent/leave');
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'applyForChildLeave' });
  }
}

/**
 * Withdraw a request that has not been decided yet.
 *
 * `.eq('student_id', child.id)` is not redundant with RLS — it is what stops a
 * mistyped id from cancelling a pending request belonging to the parent's OTHER
 * child, which RLS would happily allow because both are theirs.
 */
export async function cancelChildLeaveRequest(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requireParentPage('parent_leave', 'edit');
    const child = session.activeChild;
    if (!child) return fail('No child is linked to this login.');

    if (session.isReadOnlyYear) {
      return fail(
        `You are viewing ${session.activeYear?.name ?? 'another year'}. Switch back to the current year to change a request.`,
      );
    }

    const supabase = await createClient();

    const { data, error } = await supabase
      .from('student_leave_requests')
      .update({ status: 'cancelled' })
      .eq('id', id)
      .eq('student_id', child.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (error) return failed(error, { action: 'cancelChildLeaveRequest' });
    if (!data) return fail('That request can no longer be withdrawn.');

    revalidatePath('/parent/leave');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'cancelChildLeaveRequest' });
  }
}

/**
 * Cancel a child's leave that the class teacher has already APPROVED, up to and
 * including its first day (0645).
 *
 * Not the plain update above: approval pre-filled the register with `leave`
 * rows, and `cancel_student_leave` takes those back as well as flipping the
 * status. It also enforces the date rule, on the school's clock, and checks the
 * caller is this child's family.
 */
export async function cancelApprovedChildLeave(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requireParentPage('parent_leave', 'edit');
    const child = session.activeChild;
    if (!child) return fail('No child is linked to this login.');

    if (session.isReadOnlyYear) {
      return fail(
        `You are viewing ${session.activeYear?.name ?? 'another year'}. Switch back to the current year to change a request.`,
      );
    }

    const supabase = await createClient();

    // The same guard as the withdraw above: a mistyped id must not reach the
    // parent's OTHER child, which the function would allow because both are
    // theirs.
    const { data: row } = await supabase
      .from('student_leave_requests')
      .select('id')
      .eq('id', id)
      .eq('student_id', child.id)
      .maybeSingle();
    if (!row) return fail('That request can no longer be cancelled.');

    const { data: request, error } = await supabase.rpc('cancel_student_leave', {
      p_id: id,
      p_reason: 'Cancelled by the family',
    });
    if (error) return failed(error, { action: 'cancelApprovedChildLeave' });

    /*
      The class teacher stopped expecting the child when they approved this;
      tell them, and whoever decided it if that was somebody else
      (`student.leave_cancelled`). The function returns the row it changed, so
      the stamped teacher and the dates come from what was stored.
    */
    if (request && wasApprovedBeforeCancel(request)) {
      const staffIds = staffToTellOfCancelledLeave({
        watcher: request.class_teacher_id,
        approvers: [request.decided_by],
      });
      if (staffIds.length > 0) {
        notifyAlert('student.leave_cancelled', {
          staffIds,
          entity: { type: 'student_leave_requests', id: request.id },
          link: '/students/leave',
          vars: {
            student_name: [child.first_name, child.last_name].filter(Boolean).join(' '),
            from_date: request.start_date,
            to_date: request.end_date,
          },
        });
      }
    }

    revalidatePath('/parent/leave');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'cancelApprovedChildLeave' });
  }
}

/* -------------------------------------------------------------------------- */
/* Documents on a child's leave application (0593)                            */
/* -------------------------------------------------------------------------- */

/**
 * The family's own copies of the three attachment actions.
 *
 * Separate from `features/leave/attachment-actions.ts` for the reason the
 * comment at the top of this file gives: those authorise through
 * `requireTenant`, which reads the dashboard's session, and the portal's
 * elevation path is a different one. `requireFamilyPortal` covers BOTH doors —
 * a parent at `/parent` and a student at `/my` — because a child's leave is
 * reachable from each and `requireStudentPortal` alone would redirect every
 * parent away.
 *
 * Neither checks who owns the request: 0593's `leave_attachments_insert` allows
 * the applicant of a still-pending request and nobody else, and
 * `student_leave_is_mine` resolves a guardian through
 * `iam.guardian_student_ids()`. A family that may not touch a row gets no row.
 */
const MAX_LABEL = 240;

export async function recordChildLeaveFile(input: {
  requestId: string;
  storagePath: string;
  label: string;
  mimeType: string | null;
  sizeBytes: number | null;
}): Promise<ActionResult<{ id: string }>> {
  try {
    const { userId, schoolId } = await requireFamilyPortal();

    // The path must belong to this request in this school. Storage's own policy
    // refused anything else at upload time; this stops a ROW from pointing
    // somewhere the policy would not have allowed. The database carries the
    // same rule as a CHECK, so this is the readable refusal rather than the
    // only one.
    if (!input.storagePath.startsWith(`${schoolId}/student/${input.requestId}/`)) {
      return fail('That document does not belong to this application.');
    }

    const supabase = await createClient();
    const { data, error } = await supabase
      .from('leave_attachments')
      .insert({
        school_id: schoolId,
        leave_request_id: null,
        student_leave_request_id: input.requestId,
        label: input.label.slice(0, MAX_LABEL),
        storage_path: input.storagePath,
        mime_type: input.mimeType,
        size_bytes: input.sizeBytes,
        uploaded_by: userId,
      })
      .select('id')
      .single();

    if (error) {
      // The object is already up there; an unreachable file the school still
      // pays to store is worse than no file.
      await supabase.storage.from(LEAVE_BUCKET).remove([input.storagePath]);
      return fail(
        'The document was uploaded but could not be attached, so it was removed. ' +
          'Documents can only be added while the application is still waiting.',
      );
    }

    revalidatePath('/parent/leave');
    revalidatePath('/my/leave');
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'recordChildLeaveFile' });
  }
}

export async function deleteChildLeaveFile(id: string): Promise<ActionResult<null>> {
  try {
    await requireFamilyPortal();
    const supabase = await createClient();

    const { data: file } = await supabase
      .from('leave_attachments')
      .select('id, storage_path')
      .eq('id', id)
      .maybeSingle();
    if (!file) return fail('That document is no longer on this application.');

    const { data: deleted, error } = await supabase
      .from('leave_attachments')
      .delete()
      .eq('id', id)
      .select('id')
      .maybeSingle();

    if (error) return fail('Could not remove that document.');
    // No error and no row is RLS declining: the class teacher has decided it.
    if (!deleted) {
      return fail(
        'That document cannot be removed — an application that has been decided keeps its papers.',
      );
    }

    // Only once the row is gone; the reverse leaves a row pointing at nothing.
    const { error: storageError } = await supabase.storage
      .from(LEAVE_BUCKET)
      .remove([file.storage_path]);
    if (storageError) console.error('[portal] object not removed:', storageError.message);

    revalidatePath('/parent/leave');
    revalidatePath('/my/leave');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteChildLeaveFile' });
  }
}

/**
 * A link to one document, signed when the family asks for it.
 *
 * Signed on click rather than at render: the URL lives five minutes, and a
 * signed URL is a bearer token — baking a page full of them into the RSC
 * payload puts live grants into a browser cache for documents nobody opened.
 */
export async function getChildLeaveFileUrl(
  id: string,
  mode: 'download' | 'inline' = 'download',
): Promise<ActionResult<{ url: string }>> {
  try {
    await requireFamilyPortal();
    const supabase = await createClient();

    const { data: file } = await supabase
      .from('leave_attachments')
      .select('storage_path, label')
      .eq('id', id)
      .maybeSingle();
    if (!file) return fail('That document is not available to you.');

    // `inline` leaves out the download disposition so the preview can show it.
    const { data, error } = await supabase.storage
      .from(LEAVE_BUCKET)
      .createSignedUrl(
        file.storage_path,
        60 * 5,
        mode === 'inline' ? undefined : { download: file.label },
      );
    if (error || !data) return fail('Could not open that document just now.');

    return ok({ url: data.signedUrl });
  } catch (error) {
    return failed(error, { action: 'getChildLeaveFileUrl' });
  }
}
