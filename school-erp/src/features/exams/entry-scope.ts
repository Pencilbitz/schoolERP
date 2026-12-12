import 'server-only';

import { cache } from 'react';

import { canApprove, isAdminRole } from '@/lib/auth/permissions';
import { getSession } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  EXAM_APPROVAL_DEFAULTS,
  type ExamApprovalSettings,
  type ExamApprovalState,
} from '@/features/exams/approval-settings';

/**
 * Which marks this person may key, and who signs them off (0563).
 *
 * ── The thing this exists to end ───────────────────────────────────────────
 * `exams:edit` is a grant on a PAGE. Holding it offered a subject teacher every
 * class in the school and every subject in it, and let them save a mark against
 * a child they have never taught. The school's own answer to "whose subject is
 * this" has existed since 0126 — `class_subjects.staff_id`,
 * `class_subject_teachers`, `sections.class_teacher_id` — and no screen in the
 * examination module had ever read it.
 *
 * ── Why the same question is answered twice ───────────────────────────────
 * 0563's `exam_may_key()` is the authority: the entry trigger calls it and it
 * refuses the write whatever a screen believes. This module is what stops the
 * screen from OFFERING what the trigger will refuse — a class picker listing
 * every class in the school, so that a teacher's own two turn up somewhere
 * inside a list of forty, and a subject tab that accepts forty keystrokes and
 * then fails the save. The two must agree, which is why the three rules below
 * are written in the same order and mean the same thing.
 */

export interface ExamEntryScope {
  /** Null for a login with no staff record — an administrator, usually. */
  staffId: string | null;
  /** True for an administrator, and for the exam cell holding `exams:approve`. */
  wholeSchool: boolean;
  /**
   * An administrator specifically — NOT merely somebody who keys every class.
   *
   * The two used to be one flag, and that put an Approve button on every row of
   * the queue for an exam-cell member under `class_teacher` routing: they hold
   * the grant, so the board offered it, and `exam_may_approve` then refused it
   * because they are not that section's class teacher. A button the server
   * refuses teaches people to stop trusting the buttons.
   */
  isAdmin: boolean;
  /** `class_subjects` ids this person teaches. Empty when `wholeSchool`. */
  taughtAllocations: Set<string>;
  /** `sections` ids this person is class teacher (or assistant) of. */
  classTeacherSections: Set<string>;
  /** The classes behind those sections, for the class picker. */
  classTeacherClasses: Set<string>;
  /** Classes behind `taughtAllocations`, likewise. */
  taughtClasses: Set<string>;
  /** The school's approval policy, so a screen can draw the right buttons. */
  approval: ExamApprovalSettings;
}

/** Resolved once per request — the settings row, one function call, one read. */
export const loadExamEntryScope = cache(async (): Promise<ExamEntryScope> => {
  const session = await getSession();
  const supabase = await createClient();

  const { data: settings } = await supabase
    .from('exam_approval_settings')
    .select('mode, approver_ids, allow_self_approval, lock_on_approval, rc_publish_mode')
    .maybeSingle();

  const approval: ExamApprovalSettings = settings
    ? {
        mode: settings.mode,
        approver_ids: settings.approver_ids ?? [],
        allow_self_approval: settings.allow_self_approval,
        lock_on_approval: settings.lock_on_approval,
        /* A tenant that has not run 0578 has no such column, and the row comes
           back without it — the default is the behaviour they are running. */
        rc_publish_mode: settings.rc_publish_mode ?? 'admins_only',
      }
    : { ...EXAM_APPROVAL_DEFAULTS };

  const empty: ExamEntryScope = {
    staffId: null,
    wholeSchool: false,
    isAdmin: false,
    taughtAllocations: new Set(),
    classTeacherSections: new Set(),
    classTeacherClasses: new Set(),
    taughtClasses: new Set(),
    approval,
  };

  if (!session) return empty;

  const isAdmin = isAdminRole(session.role);
  const wholeSchool =
    isAdmin || canApprove({ role: session.role, permissions: session.permissions }, 'exams');

  /**
   * The caller's own timetable, asked of 0564's function rather than read off
   * the tables.
   *
   * ── Why it is not three selects ───────────────────────────────────────────
   * It was, and it silently returned nothing. `class_subjects`,
   * `class_subject_teachers` and `sections` are gated on the `subjects` and
   * `classes` page keys — NOT on `exams` — so a teacher granted Examinations and
   * nothing else read zero rows from all three, and the screen concluded they
   * taught nothing and offered an empty class picker. `exam_my_scope()` is a
   * SECURITY DEFINER function that takes no argument, so it answers this
   * question about the caller and cannot be asked about anybody else.
   */
  const { data: mine, error } = await supabase.rpc('exam_my_scope');
  if (error) console.error('[exams] own-timetable lookup failed:', error.message);

  const rows = mine ?? [];
  const taughtAllocations = new Set<string>();
  const taughtClasses = new Set<string>();
  const classTeacherSections = new Set<string>();
  const classTeacherClasses = new Set<string>();

  for (const row of rows) {
    if (row.kind === 'allocation') {
      taughtAllocations.add(row.id);
      taughtClasses.add(row.class_id);
    } else {
      classTeacherSections.add(row.id);
      classTeacherClasses.add(row.class_id);
    }
  }

  /*
    The caller's own staff id — asked of 0565's function, not of `staff`.

    `staff` answers to the `staff` page key, so a teacher granted Examinations
    and nothing else cannot read their own employee row, and this came back
    null. That id is what `sections.class_teacher_id` is compared against, so a
    class teacher would never have been shown their own Approve button.

    A login with no staff record at all is nobody's subject teacher; for the
    whole-school group that changes nothing, and for everybody else it is an
    empty scope the screen says so about.
  */
  const { data: staffId } = await supabase.rpc('exam_my_staff_id');
  return {
    staffId: staffId ?? null,
    wholeSchool,
    isAdmin,
    taughtAllocations,
    classTeacherSections,
    classTeacherClasses,
    taughtClasses,
    approval,
  };
});

/**
 * May this person key this allocation, for this section?
 *
 * The same three rules as 0563's `exam_may_key`, in the same order. A subject
 * mapped to no allocation at all — which a broken import can produce — is
 * keyable only by the whole-school group, because there is nothing to check it
 * against and guessing in the permissive direction is how this module got here.
 */
export function mayKey(
  scope: ExamEntryScope,
  allocationId: string | null,
  classId: string,
  sectionId: string | null,
): boolean {
  if (scope.wholeSchool) return true;
  if (allocationId && scope.taughtAllocations.has(allocationId)) return true;
  if (sectionId) return scope.classTeacherSections.has(sectionId);
  // A whole-class roll: holding any one of that class's sections is enough to
  // be offered it, and the trigger then narrows the save child by child.
  return scope.classTeacherClasses.has(classId);
}

/**
 * May this person SIGN these marks off — the mirror of `exam_may_approve()`.
 *
 * ── Why a screen needs its own answer ─────────────────────────────────────
 * `assertMayApprove` asks the database, which is right and is what actually
 * decides. But it is asked when the button is PRESSED, and the mark-entry
 * board drew Approve, Send back and Unlock from the bare `exams:approve`
 * grant — so under `class_teacher` routing an administrator saw three buttons
 * on every subject and was refused by all three.
 *
 * `entry-scope.ts` already records exactly the two facts the policy turns on,
 * and the approvals QUEUE was given this treatment when 0563 landed (see the
 * note on `isAdmin` above, which exists for this). The entry board was not.
 * This is that answer, written once.
 *
 * Deliberately not the authority: it decides what is DRAWN. The server still
 * refuses, which is what stops a tab left open across a policy change.
 */
export function maySign(
  scope: ExamEntryScope,
  userId: string,
  sectionId: string | null,
): boolean {
  switch (scope.approval.mode) {
    case 'none':
      /* No signing step exists, so nobody signs — including an administrator.
         The bar draws no workflow at all in this mode. */
      return false;
    case 'named_staff':
      return scope.approval.approver_ids.includes(userId);
    case 'class_teacher':
      /* An administrator keeps the override, because somebody has to be able
         to free a batch whose class teacher has left. A whole-school keyer
         who is NOT an administrator does not: holding the grant is what put
         the refused buttons on screen in the first place. */
      if (scope.isAdmin) return true;
      if (!sectionId) return scope.classTeacherSections.size > 0;
      return scope.classTeacherSections.has(sectionId);
    default:
      return false;
  }
}

/** The classes a class picker should offer. `null` means "every class". */
export function keyableClassIds(scope: ExamEntryScope): Set<string> | null {
  if (scope.wholeSchool) return null;
  return new Set([...scope.taughtClasses, ...scope.classTeacherClasses]);
}

/**
 * May this person RELEASE one class-section's report cards — 0578.
 *
 * The mirror of `exam_may_publish()`, and the same relationship to it that
 * `mayKey` has to `exam_may_key`: the database decides, this decides what is
 * DRAWN. Without it the publish screen would offer a class teacher a Publish
 * button on every class in the school and the server would refuse all but
 * their own, which is how people learn to distrust buttons.
 *
 * `sectionId` null means a whole-class run — covering every section, so any
 * one of that class's class teachers may release it. That is the same reading
 * `mayKey` takes of a whole-class roll.
 */
export function mayPublish(
  scope: ExamEntryScope,
  classId: string,
  sectionId: string | null,
): boolean {
  // The office keeps what it had, whatever the setting says.
  if (scope.wholeSchool) return true;
  if (scope.approval.rc_publish_mode !== 'class_teacher') return false;
  if (sectionId) return scope.classTeacherSections.has(sectionId);
  return scope.classTeacherClasses.has(classId);
}

/**
 * The DATABASE's answer to the same question, for a server action to act on.
 *
 * `mayPublish` above decides what is drawn; this decides what happens. Asked
 * of `exam_may_publish()` so the screen and the server cannot drift, and so a
 * tab left open across a change of policy releases nothing.
 *
 * Returns a sentence when the answer is no, and null when it is yes — the
 * shape the actions' `fail()` wants.
 */
export async function publishRefusal(
  classId: string,
  sectionId: string | null,
): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('exam_may_publish', {
    p_class_id: classId,
    p_section_id: sectionId,
  });

  /*
    A tenant that has not run 0578 has no such function. Falling back to the
    permission the module used BEFORE the setting existed keeps those schools
    working exactly as they did, rather than refusing every release.
  */
  if (error) {
    const session = await getSession();
    const allowed =
      !session ||
      canApprove({ role: session.role, permissions: session.permissions }, 'exams');
    return allowed ? null : 'You do not have permission to release results.';
  }

  if (data) return null;
  return (
    'You may not release this class’s results. Your school lets the office release ' +
    'results, and class teachers release their own class only when that is switched ' +
    'on under Settings → Result rules.'
  );
}

/** The settings screen's shape, from the same read. */
export async function loadExamApprovalState(): Promise<ExamApprovalState> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('exam_approval_settings')
    .select(
      'mode, approver_ids, allow_self_approval, lock_on_approval, rc_publish_mode, updated_at',
    )
    .maybeSingle();

  return {
    settings: data
      ? {
          mode: data.mode,
          approver_ids: data.approver_ids ?? [],
          allow_self_approval: data.allow_self_approval,
          lock_on_approval: data.lock_on_approval,
          rc_publish_mode: data.rc_publish_mode ?? 'admins_only',
        }
      : { ...EXAM_APPROVAL_DEFAULTS },
    configured: Boolean(data),
    updatedAt: data?.updated_at ?? null,
  };
}
