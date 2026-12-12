import 'server-only';

import { pushBell } from '@/features/notifications/ring';
import { getSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { ExamApprovalSettings } from '@/features/exams/approval-settings';

/**
 * Telling somebody a mark batch moved — §4.3's missing half.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * "Submit for approval" was a button that changed a column and told nobody.
 * There was no bell, no list, and no screen anywhere in the product that read
 * `exam_mark_batches` except the entry grid itself — so the only way an
 * approver could learn a subject was waiting was to open the same class,
 * section and subject the teacher had been on and notice the badge. A queue
 * nobody can see is not a queue.
 *
 * ── Why `notify_users` rather than an insert ───────────────────────────────
 * `notifications` is insert-gated on the row's own `user_id` being the caller,
 * so a teacher cannot ring an approver's bell from their own session client.
 * 0012's SECURITY DEFINER sender is the door every feature uses for that, and
 * it already skips recipients outside the caller's school.
 *
 * ── Best-effort, always ────────────────────────────────────────────────────
 * A bell that failed to ring must never undo a submission that happened. Every
 * function here swallows its own errors and logs them, and no caller branches
 * on the result: there is no version of "your marks were submitted but we could
 * not tell anyone" that a teacher can act on.
 */

const CATEGORY = 'exams';

async function ring(input: {
  userIds: readonly string[];
  title: string;
  body: string;
  kind: 'info' | 'success' | 'warning';
  link: string;
  batchEntityId: string;
}): Promise<void> {
  const unique = [...new Set(input.userIds.filter(Boolean))];
  if (unique.length === 0) return;

  const supabase = await createClient();
  const { error } = await supabase.rpc('notify_users', {
    p_user_ids: unique,
    p_title: input.title,
    p_body: input.body,
    p_kind: input.kind,
    p_category: CATEGORY,
    p_link: input.link,
    p_entity_type: 'exam_mark_batches',
    p_entity_id: input.batchEntityId,
  });
  if (error) {
    console.error('[exams] mark-batch notification failed:', error.message);
    return;
  }
  // The bell alone reached nobody whose app was closed. Same people, same
  // school (`notify_users` reads it from this session too).
  const session = await getSession();
  if (session?.schoolId) {
    pushBell({
      schoolId: session.schoolId,
      profileIds: unique,
      title: input.title,
      body: input.body,
      category: CATEGORY,
      link: input.link,
      entityType: 'exam_mark_batches',
      entityId: input.batchEntityId,
      exceptProfileId: session.userId,
    });
  }
}

/**
 * Everyone who holds the approve permission on Examinations.
 *
 * `approval_candidates` is 0087's own answer to that question — admins by
 * bypass, everybody else by their role's matrix — and it is already the list
 * the approval-route picker offers. Asking it here is what keeps "who gets
 * told" and "who may act" from being two different sets.
 */
export async function examApprovers(schoolId: string): Promise<{ id: string; name: string }[]> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('approval_candidates', {
      p_school_id: schoolId,
      p_page_key: 'exams',
    });
    if (error) {
      console.error('[exams] approver lookup failed:', error.message);
      return [];
    }
    return (data ?? []).map((row) => ({
      id: row.id as string,
      name: (row.full_name as string | null) ?? (row.email as string | null) ?? 'Approver',
    }));
  } catch (error) {
    console.error('[exams] approver lookup threw:', error);
    return [];
  }
}

/**
 * Who this particular batch is waiting on — 0563.
 *
 * ── Why the grant alone is not the answer ─────────────────────────────────
 * Ringing everybody who COULD approve is right only for a school that never
 * said who should. A school on `class_teacher` has eleven people holding the
 * grant and one of them owns this section; telling the other ten is how a bell
 * becomes something people stop reading. So the mode narrows it, and the grant
 * is the floor underneath — somebody named in the settings who has since lost
 * `exams:approve` is dropped rather than told to do something the server will
 * refuse.
 */
async function approversFor(input: {
  schoolId: string;
  approval: ExamApprovalSettings;
  classId: string | null;
  sectionId: string | null;
}): Promise<string[]> {
  const granted = await examApprovers(input.schoolId);
  const grantedIds = new Set(granted.map((row) => row.id));

  if (input.approval.mode === 'named_staff') {
    return input.approval.approver_ids.filter((id) => grantedIds.has(id));
  }

  if (input.approval.mode === 'class_teacher') {
    const supabase = await createClient();

    /*
      The sections in play, then who holds them — 0565's function rather than a
      read of `staff`, which answers to the `staff` page key and comes back
      empty for the teacher who is usually the one submitting.
    */
    let query = supabase.from('sections').select('id');
    query = input.sectionId
      ? query.eq('id', input.sectionId)
      : input.classId
        ? query.eq('class_id', input.classId)
        : query.eq('id', '00000000-0000-0000-0000-000000000000');

    const { data: rows } = await query;
    const sectionIds = (rows ?? []).map((row) => row.id);
    if (sectionIds.length === 0) return [];

    const { data: signers } = await supabase.rpc('exam_section_signers', {
      p_section_ids: sectionIds,
    });
    const staffIds = [...new Set((signers ?? []).map((row) => row.staff_id))];
    if (staffIds.length === 0) return [];

    /*
      Staff → login. This one read IS of `staff`, and it is the caller's own
      client on purpose: `notify_users` skips anybody outside the school anyway,
      and a submitter who cannot resolve the approver's profile simply rings no
      bell rather than ringing the wrong one. The queue at /exams/approvals is
      the backstop, and it never depended on this.
    */
    const { data: staff } = await supabase
      .from('staff')
      .select('profile_id')
      .in('id', staffIds);

    return (staff ?? [])
      .map((row) => row.profile_id)
      .filter((id): id is string => id !== null && grantedIds.has(id));
  }

  return [];
}

/** Marks are waiting on somebody. Everyone who can sign them off is told. */
export async function notifyMarksSubmitted(input: {
  schoolId: string;
  batchId: string;
  actorId: string;
  subjectLabel: string;
  classLabel: string;
  examName: string;
  approval: ExamApprovalSettings;
  classId: string | null;
  sectionId: string | null;
}): Promise<void> {
  try {
    const approvers = await approversFor({
      schoolId: input.schoolId,
      approval: input.approval,
      classId: input.classId,
      sectionId: input.sectionId,
    });
    await ring({
      // Not the person who just pressed the button, even when they hold both
      // grants — a small school where one person keys and signs is the common
      // case, and a bell for your own click is noise.
      userIds: approvers.filter((id) => id !== input.actorId),
      title: `Marks waiting for approval — ${input.classLabel}`,
      body: `${input.subjectLabel} · ${input.examName}`,
      kind: 'info',
      link: '/exams/approvals',
      batchEntityId: input.batchId,
    });
  } catch (error) {
    console.error('[exams] notifyMarksSubmitted threw:', error);
  }
}

/**
 * A reviewer answered. Only the teacher who submitted hears it — this is the
 * reply to their submission, not news for the staffroom.
 */
export async function notifyMarksReviewed(input: {
  batchId: string;
  submittedBy: string | null;
  actorId: string;
  approved: boolean;
  note: string;
  subjectLabel: string;
  classLabel: string;
  examName: string;
  marksHref: string;
}): Promise<void> {
  try {
    if (!input.submittedBy || input.submittedBy === input.actorId) return;
    await ring({
      userIds: [input.submittedBy],
      title: input.approved
        ? `Marks approved — ${input.classLabel}`
        : `Marks sent back — ${input.classLabel}`,
      body: input.approved
        ? `${input.subjectLabel} · ${input.examName} is signed off and locked.`
        : `${input.subjectLabel} · ${input.examName}${input.note ? `: ${input.note}` : ''}`,
      kind: input.approved ? 'success' : 'warning',
      link: input.marksHref,
      batchEntityId: input.batchId,
    });
  } catch (error) {
    console.error('[exams] notifyMarksReviewed threw:', error);
  }
}

/**
 * Locked marks were opened again. The teacher is told because it is their work
 * that just became editable, and because an unlock they did not ask for is
 * exactly the change §4.3 wants on the record in front of them.
 */
export async function notifyMarksUnlocked(input: {
  batchId: string;
  submittedBy: string | null;
  actorId: string;
  reason: string;
  subjectLabel: string;
  classLabel: string;
  examName: string;
  marksHref: string;
}): Promise<void> {
  try {
    if (!input.submittedBy || input.submittedBy === input.actorId) return;
    await ring({
      userIds: [input.submittedBy],
      title: `Marks unlocked — ${input.classLabel}`,
      body: `${input.subjectLabel} · ${input.examName}: ${input.reason}`,
      kind: 'warning',
      link: input.marksHref,
      batchEntityId: input.batchId,
    });
  } catch (error) {
    console.error('[exams] notifyMarksUnlocked threw:', error);
  }
}
