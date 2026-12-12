'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  refusal,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { selectAllIn } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import { resolveCustomFields } from '@/features/custom-fields/apply';
import { enforceRequiredFields } from '@/features/custom-fields/enforce';
import {
  exitBulkSchema,
  exitDecisionSchema,
  exitCancelSchema,
  exitIssueSchema,
  exitReviseDateSchema,
  exitRequestSchema,
  externalSiblingSchema,
  MERGEABLE_COLUMNS,
  MERGEABLE_KEYS,
  studentSchema,
} from '@/features/students/schema';
import {
  loadTcTemplate,
  booksOutFor,
  outstandingFor,
  transferCertificateHtml,
} from '@/features/students/exit-print';
import { exitTypeLabel } from '@/features/students/exit-types';
import {
  idCardBundleHtml,
  idCardGroups,
  idCardSheetHtml,
  idCardValues,
  loadIdCardTemplate,
} from '@/features/students/id-card-print';
import { canApprove } from '@/lib/auth/permissions';
import { getAcademicYear } from '@/lib/academic-year';
import { likeOperand } from '@/lib/db/filter-text';
import { fullName } from '@/lib/format';
import { dayAfter, schoolToday } from '@/lib/school-time';
import type { TablesInsert, TablesUpdate } from '@/types/database';

const PATHS = ['/students', '/dashboard'];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

/**
 * Which uniqueness a save fell foul of.
 *
 * `students` carries two unique indexes a clerk can collide with by typing:
 * the admission number, and `idx_students_roll_no` — one roll number per
 * class-section per session. Reporting both as "admission number already used"
 * sends somebody to correct a field that was never wrong, which is what this
 * said until the roll number became editable (0015 added the column; nothing
 * could write it until the form did).
 */
function duplicateMessage(error: { message?: string; details?: string }, admissionNo: unknown): string {
  const text = `${error.message ?? ''} ${error.details ?? ''}`;
  if (text.includes('roll_no')) {
    return 'That roll number is already used by another student in this class and section.';
  }
  return `Admission number "${admissionNo}" is already used by another student in this school.`;
}

/**
 * The sentence a save should show, when the database wrote one.
 *
 * An admission number that belongs to another child in another year is refused
 * by a trigger rather than an index (0505), and a trigger's refusal arrives as
 * `P0001` with a sentence that names the child holding the number. That is the
 * whole value of it, and `describeError` would replace it with "Something went
 * wrong" — a RAISE EXCEPTION never reaches a toast unless the action reads
 * `error.message` itself.
 */
function saveRefusal(
  error: { code?: string; message?: string; details?: string },
  admissionNo: unknown,
): string {
  if (error.code === '23505') return duplicateMessage(error, admissionNo);
  if (error.code === 'P0001' && error.message) return error.message;
  return describeError(error);
}

/** Empty strings from the form become NULL, never ''. */
function normalise(values: Record<string, unknown>): TablesUpdate<'students'> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value === '' ? null : value]),
  ) as TablesUpdate<'students'>;
}

/**
 * Carry the family's mobile number out of `details` and onto the row.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * The admission form captures the father's, mother's and guardian's numbers
 * into the `details` bag — `details.father_mobile` and friends. Every screen
 * that shows a contact number reads the COLUMNS instead: the roll, the CSV
 * export and the fee counter all resolve `guardian_phone ?? phone`, and the
 * form never wrote either. So a child admitted through the form with a mobile
 * typed in showed an em dash on the roll and "No number on file" at the fee
 * counter — the one screen where somebody is about to ring the family about an
 * overdue bill.
 *
 * Only ever FILLS a blank. A number typed straight into the `phone` field, or
 * one already on the row, is left exactly as it is — this is not a sync, and it
 * must never overwrite what the office put there deliberately.
 */
function withFamilyContact(row: TablesUpdate<'students'>): TablesUpdate<'students'> {
  const details = (row.details ?? {}) as Record<string, unknown>;
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = details[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
  };

  const out = { ...row };
  // Father first, then mother — the same precedence the parent directory uses
  // when it derives one login per number.
  if (!out.phone) out.phone = pick('father_mobile', 'mother_mobile');
  // The guardian's own number is a different fact from the parents', so it only
  // ever fills `guardian_phone`.
  if (!out.guardian_phone) out.guardian_phone = pick('guardian_mobile');
  return out;
}

/**
 * Is there a seat left in the section this child is being put into?
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * `sections.capacity` was written on the Classes screen and then read by
 * nothing but tiles: the strength bars, the admission demand report and the
 * class list all drew a percentage against it, and every one of them could
 * show 45 of 40 without anything having refused anybody. A capacity that
 * cannot refuse is a decoration, and the school that set it believes it is a
 * limit.
 *
 * ── Why it resolves by NAME ────────────────────────────────────────────────
 * A student row carries `class_name` and `section` as text, not as foreign
 * keys — deliberately, since a child's record has to survive a class being
 * renamed or removed. So the seat count has to be found the same way the child
 * is filed: the class of that name in that session, then the section of that
 * name in that class. A placement that matches no such section is not refused;
 * it is a class the school has not set up here, and refusing it would make this
 * check a second, accidental rule about which names are allowed.
 *
 * Only `active` children occupy a seat. An inactive record is a child who has
 * left mid-year, and holding their chair against the next admission is exactly
 * the kind of quiet wrongness this is meant to prevent.
 *
 * @param excludeId the student being edited — their own seat is not in their way.
 * @returns the sentence to refuse with, or null when there is room.
 */
async function seatRefusal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: {
    schoolId: string;
    sessionId: string | null;
    className: string | null;
    section: string | null;
    excludeId?: string;
  },
): Promise<string | null> {
  const { schoolId, sessionId, className, section, excludeId } = input;
  if (!sessionId || !className || !section) return null;

  const { data: cls } = await supabase
    .from('classes')
    .select('id')
    .eq('school_id', schoolId)
    .eq('academic_session_id', sessionId)
    .eq('name', className)
    .maybeSingle();
  if (!cls) return null;

  const { data: row } = await supabase
    .from('sections')
    .select('capacity')
    .eq('class_id', cls.id)
    .eq('name', section)
    .maybeSingle();

  const capacity = row?.capacity ?? null;
  if (!capacity || capacity <= 0) return null;

  let query = supabase
    .from('students')
    .select('id', { count: 'exact', head: true })
    .eq('academic_session_id', sessionId)
    .eq('class_name', className)
    .eq('section', section)
    .eq('status', 'active');
  if (excludeId) query = query.neq('id', excludeId);

  const { count } = await query;
  const taken = count ?? 0;
  if (taken < capacity) return null;

  const seats = capacity === 1 ? 'its only seat is taken' : `all ${capacity} seats are taken`;
  return (
    `${className} \u2014 Section ${section} is full: ${seats}. ` +
    'Put this child in another section, or raise the section\u2019s seats under ' +
    'Settings \u2192 Classes & sections.'
  );
}

/**
 * What the school's admission register would give the next child added here.
 *
 * The same question `peekNextAdmissionNo` in the admission module asks, behind
 * the students page's own permission — a clerk who adds children from the
 * student list may have no access to admissions at all, and the confirm
 * dialog's copy is not reachable from here.
 *
 * `''` means the register could not answer, which the form reads as "this
 * school numbers by hand" and turns into a plain box.
 */
export async function peekNextAdmissionNo(
  className?: string | null,
  sessionId?: string | null,
): Promise<ActionResult<string>> {
  try {
    const session = await requirePage('students');
    const supabase = await createClient();

    /*
     * The class by id as well as by name.
     *
     * A run targeted at a class is matched on the ID — the name only keys the
     * counter afterwards — so sending the name alone silently falls back to the
     * school-wide ADM series and a school that had set up per-class numbering
     * saw none of it. `assign_admission_no` does the same lookup, so the number
     * offered here is the run the save will use.
     */
    const { data: klass } = className?.trim()
      ? await supabase
          .from('classes')
          .select('id')
          .eq('school_id', session.schoolId)
          .eq('name', className)
          .maybeSingle()
      : { data: null };

    /*
     * Every argument by name. PostgREST picks the overload from the set of
     * names it is handed and the nine-argument form declares no defaults, so
     * leaving one out resolves to nothing and the call fails — which this form
     * would read as "no register configured" and answer with a plain box.
     */
    const { data, error } = await supabase.rpc('preview_series_no', {
      p_school_id: session.schoolId,
      p_doc_type: 'admission',
      p_template: null,
      // A school keeping one admission register per class has a different next
      // number for each, and the year can carry a run of its own (0241/0505).
      p_class: className || null,
      p_fee_type: null,
      p_fee_category: null,
      p_template_id: null,
      p_class_id: klass?.id ?? null,
      p_session_id: sessionId || null,
    });
    if (error) return failed(error, { action: 'peekNextAdmissionNo' });

    return ok((data as string | null) ?? '');
  } catch (error) {
    return failed(error, { action: 'peekNextAdmissionNo' });
  }
}

export async function createStudent(
  input: unknown,
): Promise<ActionResult<{ id: string; admissionNo: string }>> {
  const parsed = studentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const custom = await resolveCustomFields(['student'], parsed.data.custom_fields);
    if (!custom.ok) return fail('Please correct the highlighted fields.', custom.fieldErrors);


    const required = await enforceRequiredFields('student', parsed.data);

    if (!required.ok) return fail('Please correct the highlighted fields.', required.fieldErrors);

    const full = await seatRefusal(supabase, {
      schoolId: session.schoolId,
      sessionId: parsed.data.academic_session_id || null,
      className: parsed.data.class_name || null,
      section: parsed.data.section || null,
    });
    if (full) return fail(full, { section: ['This section is full.'] });

    const payload = {
      ...withFamilyContact(normalise(parsed.data)),
      custom_fields: custom.values,
      school_id: session.schoolId,
    } as TablesInsert<'students'>;

    /*
     * A blank admission number is not a gap any more.
     *
     * `assign_admission_no` fills it from the school's register inside this
     * insert (0505), so the number comes back on the returning clause rather
     * than being decided here — which is what lets the form offer one without
     * two counters saving the same child twice.
     */
    const { data, error } = await supabase
      .from('students')
      .insert(payload)
      .select('id, admission_no')
      .single();

    if (error) return fail(saveRefusal(error, parsed.data.admission_no));

    /**
     * The welcome, when the school sends one.
     *
     * A child created at the counter often has no guardian row for a minute or
     * two — the family is added on the next tab — and the alert then records
     * that it reached nobody. That is honest and visible on the alerts screen,
     * and better than holding the message until some later save that might
     * never come.
     */
    notifyAlert('student.enrolled', {
      studentIds: [data.id],
      entity: { type: 'students', id: data.id },
      link: `/students/${data.id}`,
      vars: {
        student_name: [parsed.data.first_name, parsed.data.last_name]
          .filter(Boolean)
          .join(' '),
        admission_no: data.admission_no ?? '',
        class: parsed.data.class_name ?? '',
      },
    });

    refresh();
    return ok({ id: data.id, admissionNo: data.admission_no ?? '' });
  } catch (error) {
    return failed(error, { action: 'createStudent' });
  }
}

export async function updateStudent(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = studentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    // A promoted row is the previous year's history and must stay as it was.
    // `custom_fields` rides along on the same read: this student's bag can hold
    // answers captured at enquiry by fields that never appear on this form, and
    // they have to be merged forward rather than overwritten.
    const { data: existing } = await supabase
      .from('students')
      .select('promoted, custom_fields, fee_category_id, class_name, section, academic_session_id, status')
      .eq('id', id)
      .maybeSingle();

    if (existing?.promoted) {
      return fail('This student has been promoted, so the previous year\'s record is read-only.');
    }

    /**
     * The fee category, once money has come in, is not a field on this form.
     *
     * Before anybody has paid it is an ordinary setting and this form may change
     * it. After a receipt exists, changing it re-prices a year that has been
     * partly paid for — the payments are attached to lines of the OLD price
     * list, and a bare column write leaves them pointing at instalments the new
     * one does not raise. The fee card then shows a family owing a year they
     * have already paid, and nothing on any screen says why.
     *
     * Refused here rather than quietly reallocating, because the reallocation
     * is a decision with a table under it and a refund at the end of it (0274),
     * and this form is not where somebody agrees to that.
     */
    if (
      existing &&
      parsed.data.fee_category_id !== undefined &&
      (parsed.data.fee_category_id || null) !== existing.fee_category_id
    ) {
      const { count } = await supabase
        .from('fee_receipts')
        .select('id', { count: 'exact', head: true })
        .eq('student_id', id)
        .is('deleted_at', null);

      if ((count ?? 0) > 0) {
        return fail(
          'This student has already paid, so their fee category cannot be changed from here — ' +
            'the money they have paid has to be re-attached to the new price list first. ' +
            'Do it under Fees → Categories → Allocate, which shows what happens to every rupee ' +
            'before anything changes.',
          { fee_category_id: ['Change this under Fees → Categories → Allocate'] },
        );
      }
    }

    const custom = await resolveCustomFields(
      ['student'],
      parsed.data.custom_fields,
      existing?.custom_fields,
    );
    if (!custom.ok) return fail('Please correct the highlighted fields.', custom.fieldErrors);


    const required = await enforceRequiredFields('student', parsed.data);

    if (!required.ok) return fail('Please correct the highlighted fields.', required.fieldErrors);

    /*
      Only a child ARRIVING in a section is checked against its seats.

      Saving a form that never touched the placement must not fail because the
      section has been full since before this edit — correcting a spelling in a
      child's name would then be impossible for every child in a full section.
      The same goes for a child already sitting there: the seat they occupy is
      not in their own way. So the check runs when the class, the section, the
      year or the status changes into a live placement, and then it counts every
      OTHER active child.
    */
    const moved =
      (parsed.data.class_name || null) !== (existing?.class_name ?? null) ||
      (parsed.data.section || null) !== (existing?.section ?? null) ||
      (parsed.data.academic_session_id || null) !== (existing?.academic_session_id ?? null) ||
      (parsed.data.status === 'active' && existing?.status !== 'active');

    if (moved && parsed.data.status === 'active') {
      const full = await seatRefusal(supabase, {
        schoolId: session.schoolId,
        sessionId: parsed.data.academic_session_id || null,
        className: parsed.data.class_name || null,
        section: parsed.data.section || null,
        excludeId: id,
      });
      if (full) return fail(full, { section: ['This section is full.'] });
    }

    const { error } = await supabase
      .from('students')
      .update({ ...withFamilyContact(normalise(parsed.data)), custom_fields: custom.values })
      .eq('id', id);

    if (error) return fail(saveRefusal(error, parsed.data.admission_no));

    refresh();
    revalidatePath(`/students/${id}`);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateStudent' });
  }
}

export async function deleteStudent(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('students').delete().eq('id', id);
    if (error) {
      return refusal(error,
        error.code === '23503'
          ? 'This student has attendance or fee records and cannot be deleted. Mark them inactive instead.'
          : describeError(error),
        { action: 'deleteStudent' },
      );
    }

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteStudent' });
  }
}

/**
 * What a status change actually did.
 *
 * `updated` alone stopped being enough once a leaving date could point at a
 * morning that has not arrived: the same call now either takes forty children
 * off the roll or writes forty dates into the future, and a toast that says
 * "40 students marked inactive" for the second is a lie the clerk will only
 * catch when the register still lists them tomorrow.
 */
export interface StatusChange {
  updated: number;
  /** True when nothing came off the roll yet — the sweep will do it. */
  scheduled: boolean;
  /** The morning they come off, or null when this was a reactivation. */
  effectiveOn: string | null;
}

/**
 * Why a student is being taken off the roll.
 *
 * Required going inactive, ignored coming back. The kind is what reports count
 * and the reason is what a human reads; neither is optional, because "inactive
 * and nobody knows why" is the state this exists to stop happening.
 */
const deactivationSchema = z.object({
  type: z.string().min(1, 'Choose what kind of leaving this is.'),
  reason: z.string().trim().min(3, 'Say briefly why, in a few words at least.').max(500),
  /** The date they actually stopped attending, not today. */
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Give the date they stopped attending.'),
});

export type StudentDeactivation = z.infer<typeof deactivationSchema>;

/**
 * Bulk status change, from the list's selection toolbar or one record's toggle.
 *
 * ── Why the reason is written here and not by the caller ───────────────────
 * Two screens flip this switch and both must leave the same trail. Letting each
 * write its own columns is how one of them ends up not writing `inactive_from`,
 * and a report over leavers silently misses everyone who left through that
 * screen.
 *
 * ── Why it is also audited ─────────────────────────────────────────────────
 * The columns hold the CURRENT reason, and 0252's trigger clears them when a
 * student comes back — which is right, because a returned student has no
 * leaving reason. But "who took them off the roll in March, and who put them
 * back in June" is a different question, and the columns cannot answer it after
 * the second flip. `audit_logs` already stamps the actor from `auth.uid()` and
 * keeps the row after the student is edited again, so the history goes there.
 */
export async function setStudentsStatus(
  ids: string[],
  status: 'active' | 'inactive',
  deactivation?: unknown,
): Promise<ActionResult<StatusChange>> {
  if (ids.length === 0) return ok({ updated: 0, scheduled: false, effectiveOn: null });

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    let details: StudentDeactivation | null = null;
    if (status === 'inactive') {
      const parsed = deactivationSchema.safeParse(deactivation);
      if (!parsed.success) return invalid(parsed.error);
      details = parsed.data;
    }

    /*
     * Now, or on a morning still to come.
     *
     * The date the clerk gave is the LAST DAY THE CHILD ATTENDS, so they are on
     * the roll for the whole of it and come off the next morning — which means
     * a date of today schedules for tomorrow rather than applying at once. That
     * reads as a surprise until you say it out loud: a child marked as leaving
     * today was in class today, and taking them out of today's register would
     * lose today's attendance. The dialog says which morning it will be, so
     * nobody has to infer the rule from the behaviour.
     *
     * Anything already past applies immediately, which is the ordinary case:
     * most of these are recorded weeks after the child stopped coming.
     */
    const scheduled = details !== null && details.effectiveFrom >= schoolToday();
    const effectiveOn = details ? dayAfter(details.effectiveFrom) : null;

    // Read first, so the audit trail can name the students and so the count
    // below reflects the rows that were actually eligible to change.
    // `inactive_from` comes too: it is the only way to tell a plain reactivation
    // from the cancelling of a schedule, and those are different sentences.
    const { data: before } = await supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, status, inactive_from')
      .in('id', ids)
      .eq('promoted', false);

    const note = details
      ? {
          inactive_type: details.type,
          inactive_reason: details.reason,
          inactive_from: details.effectiveFrom,
          // When it was RECORDED, not when it takes effect. A schedule entered
          // in March for an April leaving stamps March here.
          deactivated_at: new Date().toISOString(),
          deactivated_by: session.userId,
        }
      : null;

    /*
     * A scheduled leaving deliberately does not write `status` at all.
     *
     * Writing `status: 'active'` would be the same value for the rows this can
     * touch, but it would also fire 0252's trigger on any row that was already
     * inactive — and that trigger's whole job is to wipe the note we are in the
     * middle of writing. Leaving the column out of the statement makes that
     * impossible rather than merely unlikely, and the `status = 'active'`
     * filter below keeps the scope honest either way.
     */
    const patch: TablesUpdate<'students'> = note
      ? scheduled
        ? note
        : { status: 'inactive', ...note }
      : // Cleared by 0252's trigger as well; set here too so the row this
        // statement returns is not one the caller has to re-read to trust —
        // and because cancelling a schedule never changes `status`, so on that
        // path the trigger does not fire at all and this IS the clearing.
        {
          status: 'active',
          inactive_type: null,
          inactive_reason: null,
          inactive_from: null,
          deactivated_at: null,
          deactivated_by: null,
        };

    let statement = supabase
      .from('students')
      .update(patch, { count: 'exact' })
      .in('id', ids)
      .eq('promoted', false);

    // Scheduling only makes sense for somebody still on the roll. Without this
    // an already-inactive row in a bulk selection would silently acquire a
    // future leaving date it can never act on.
    if (scheduled) statement = statement.eq('status', 'active');

    const { error, count } = await statement;

    if (error) return failed(error, { action: 'setStudentsStatus' });

    for (const student of before ?? []) {
      const wasScheduled = student.status === 'active' && Boolean(student.inactive_from);

      // A flip that changed nothing is not a status change and does not earn a
      // line in the trail. Scheduling is the exception: the status is the same
      // afterwards, and the fact that a date was set is the whole event.
      if (details) {
        if (scheduled && student.status !== 'active') continue;
        if (!scheduled && student.status === 'inactive') continue;
      } else if (student.status === 'active' && !wasScheduled) {
        continue;
      }

      const name = [student.first_name, student.last_name].filter(Boolean).join(' ');
      await recordAudit({
        action: 'update',
        entityType: 'student',
        entityId: student.id,
        entityLabel: name,
        before: { status: student.status, inactive_from: student.inactive_from },
        // What the row actually says now — which on the scheduled path is still
        // 'active', however the caller phrased the request.
        after: { status: scheduled ? student.status : status, ...(details ?? {}) },
        summary: details
          ? scheduled
            ? `Leaving scheduled — ${exitTypeLabel(details.type)}, last day ${details.effectiveFrom}; comes off the roll ${effectiveOn}. ${details.reason}`
            : `Marked inactive — ${exitTypeLabel(details.type)}, from ${details.effectiveFrom}. ${details.reason}`
          : wasScheduled
            ? `Scheduled leaving cancelled — was to come off the roll ${dayAfter(student.inactive_from!)}`
            : 'Made active again',
      });
    }

    refresh();
    return ok({ updated: count ?? 0, scheduled, effectiveOn });
  } catch (error) {
    return failed(error, { action: 'setStudentsStatus' });
  }
}

/* -------------------------------------------------------------------------- */
/* Siblings                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Link two students as siblings.
 *
 * One row is written; the trigger added in 0068 writes the mirror. That is why
 * this does not insert both directions itself — two inserts from the client
 * could half-succeed, and a one-way sibling link is a family tree that
 * disagrees with itself depending on which child you open.
 */
export async function linkSibling(
  studentId: string,
  siblingId: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('students', 'edit');
    if (studentId === siblingId) return fail('A student cannot be their own sibling.');

    const supabase = await createClient();

    // Read through the tenant client first: a foreign key does not care which
    // school a row belongs to, and RLS on `student_siblings` would not catch it
    // because the row being written is ours. Another school's id reads as
    // missing, and missing is refused.
    const { data: sibling } = await supabase
      .from('students')
      .select('id')
      .eq('id', siblingId)
      .maybeSingle();

    if (!sibling) return fail('That student is not on this school\'s roll.');

    const { data, error } = await supabase
      .from('student_siblings')
      .insert({
        school_id: session.schoolId,
        student_id: studentId,
        sibling_id: siblingId,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      // The unique index is the real guard; this turns it into a sentence.
      if (error.code === '23505') return fail('They are already linked as siblings.');
      return failed(error, { action: 'linkSibling' });
    }

    revalidatePath(`/students/${studentId}`);
    revalidatePath(`/students/${siblingId}`);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'linkSibling' });
  }
}

/** Remove the link — from both sides, which the delete trigger takes care of. */
export async function unlinkSibling(linkId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: link } = await supabase
      .from('student_siblings')
      .select('student_id, sibling_id')
      .eq('id', linkId)
      .maybeSingle();

    if (!link) return fail('That link no longer exists.');

    const { error } = await supabase.from('student_siblings').delete().eq('id', linkId);
    if (error) return failed(error, { action: 'unlinkSibling' });

    revalidatePath(`/students/${link.student_id}`);
    revalidatePath(`/students/${link.sibling_id}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'unlinkSibling' });
  }
}

/** A sibling who is not at this school — four fields, no link to follow. */
export async function addExternalSibling(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('students', 'edit');
    const parsed = externalSiblingSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { data, error } = await supabase
      .from('student_external_siblings')
      .insert({
        school_id: session.schoolId,
        student_id: parsed.data.student_id,
        name: parsed.data.name,
        gender: parsed.data.gender || null,
        dob: parsed.data.dob || null,
        institution: parsed.data.institution || null,
        course: parsed.data.course || null,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'addExternalSibling' });

    revalidatePath(`/students/${parsed.data.student_id}`);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'addExternalSibling' });
  }
}

export async function removeExternalSibling(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_external_siblings')
      .select('student_id')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That entry no longer exists.');

    const { error } = await supabase.from('student_external_siblings').delete().eq('id', id);
    if (error) return failed(error, { action: 'removeExternalSibling' });

    revalidatePath(`/students/${row.student_id}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeExternalSibling' });
  }
}

/**
 * Copy chosen parent fields from one sibling's record onto another.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * Two children of one family are usually entered by two different people on two
 * different days, and their parents end up spelt two different ways with two
 * different phone numbers. Linking them is the moment somebody notices — and
 * the moment they can say which version is right.
 *
 * ── Why it takes a field list rather than "overwrite" ───────────────────────
 * Neither record is authoritative. The elder child may have the father's
 * correct mobile and the younger the correct email. So the caller sends exactly
 * the keys to copy and the value chosen for each, and nothing else is touched.
 */
export async function mergeSiblingDetails(
  targetId: string,
  values: Record<string, string>,
): Promise<ActionResult<{ copied: number }>> {
  try {
    await requirePage('students', 'edit');
    const keys = Object.keys(values).filter((key) => MERGEABLE_KEYS.has(key));
    if (keys.length === 0) return fail('Nothing was chosen to copy.');

    const supabase = await createClient();
    const { data: target } = await supabase
      .from('students')
      .select('id, details')
      .eq('id', targetId)
      .maybeSingle();

    if (!target) return fail('That student no longer exists.');

    const details = { ...((target.details ?? {}) as Record<string, unknown>) };
    for (const key of keys) details[key] = values[key];

    // A key that is also a column is written to both. The column is what the
    // rest of the product reads; the detail is kept in step so a record that
    // still holds the old shadow value does not disagree with itself.
    const columns: Record<string, string> = {};
    for (const key of keys) {
      const column = MERGEABLE_COLUMNS[key];
      if (column) columns[column] = values[key];
    }

    const { error } = await supabase
      .from('students')
      .update({ ...columns, details: details as never })
      .eq('id', targetId);

    if (error) return failed(error, { action: 'mergeSiblingDetails' });

    revalidatePath(`/students/${targetId}`);
    return ok({ copied: keys.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'mergeSiblingDetails' });
  }
}

/* -------------------------------------------------------------------------- */
/* Leaving, and the certificate that says so                                  */
/* -------------------------------------------------------------------------- */

/**
 * Start the exit process.
 *
 * Writes a row and nothing else. The student stays on the roll, stays in every
 * class list and stays billable until the certificate is actually issued —
 * because a child whose parent has merely asked about leaving is still at
 * school on Monday.
 */
/**
 * Whether this school makes somebody approve an exit before a certificate can
 * be issued. On unless it has said otherwise — see 0084.
 */
async function exitApprovalRequired(schoolId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('student_settings')
    .select('exit_approval_required')
    .eq('school_id', schoolId)
    .maybeSingle();

  return data?.exit_approval_required ?? true;
}

/**
 * The columns that make a request its own approval.
 *
 * A school with approval switched off does not get a relaxed database rule: a
 * certificate is still only issued against an APPROVED exit. The request
 * approves itself here, in the same insert, recorded against whoever made it —
 * so the trail still names a person and says, in the note, why there is only
 * one. The alternative was a guard with a hole in it, and a hole in that guard
 * is a child taken off the roll by nobody.
 */
function selfApproval(required: boolean, userId: string) {
  if (required) return {};
  return {
    status: 'approved' as const,
    decided_by: userId,
    decided_at: new Date().toISOString(),
    decision_note: 'Approved on request, because this school does not require a separate approval.',
  };
}

export async function initiateExit(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('students', 'edit');
    const parsed = exitRequestSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { data: student } = await supabase
      .from('students')
      .select('id, status, class_id, academic_session_id')
      .eq('id', parsed.data.student_id)
      .maybeSingle();

    if (!student) return fail('That student no longer exists.');
    if (student.status !== 'active') {
      return fail('That student is already off the roll.');
    }

    const approval = await exitApprovalRequired(session.schoolId);

    const { data, error } = await supabase
      .from('student_exits')
      .insert({
        school_id: session.schoolId,
        student_id: student.id,
        class_id: student.class_id,
        academic_session_id: student.academic_session_id,
        leaving_date: parsed.data.leaving_date,
        reason: parsed.data.reason,
        destination: parsed.data.destination || null,
        requested_by: session.userId,
        ...selfApproval(approval, session.userId),
      })
      .select('id')
      .single();

    if (error) {
      // The partial unique index is the real guard; this makes it a sentence.
      if (error.code === '23505') {
        return fail('An exit is already in progress for this student.');
      }
      return failed(error, { action: 'initiateExit' });
    }

    revalidatePath('/students/exits');
    revalidatePath(`/students/${student.id}`);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'initiateExit' });
  }
}

/**
 * Agree, or refuse.
 *
 * Needs the `approve` grant, like a concession and a refund. A clerk who may
 * record that a family has asked to leave is not thereby entitled to agree on
 * the school's behalf.
 */
export async function decideExit(input: unknown): Promise<ActionResult<{ status: string }>> {
  try {
    const session = await requirePage('students', 'edit');
    if (!canApprove({ role: session.role, permissions: session.permissions }, 'students')) {
      return fail('You do not have permission to approve a student leaving.');
    }

    const parsed = exitDecisionSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    // Whether this school routes exits to particular people. The database
    // refuses the update either way (0085); this reads the setting first so the
    // refusal can name who it is waiting for rather than repeat a trigger.
    const { data: route } = await supabase
      .from('approval_routes')
      .select('approver_ids')
      .eq('school_id', session.schoolId)
      .eq('action_key', 'student_exit')
      .maybeSingle();

    const approvers = route?.approver_ids ?? [];
    if (approvers.length > 0 && !approvers.includes(session.userId)) {
      const { data: named } = await supabase
        .from('profiles')
        .select('full_name, email')
        .in('id', approvers);

      const names = (named ?? [])
        .map((row) => row.full_name ?? row.email)
        .filter(Boolean)
        .join(', ');

      return fail(
        names
          ? `This school routes exits to ${names}. Only they can decide this one.`
          : 'This school routes exits to a named approver, and you are not one of them.',
      );
    }

    const { data, error } = await supabase
      .from('student_exits')
      .update({
        status: parsed.data.decision,
        decided_by: session.userId,
        decided_at: new Date().toISOString(),
        decision_note: parsed.data.note || null,
      })
      .eq('id', parsed.data.id)
      .eq('status', 'requested')
      .select('id, status, student_id')
      .maybeSingle();

    if (error) return failed(error, { action: 'names' });
    if (!data) return fail('That request has already been decided.');

    revalidatePath('/students/exits');
    // The certificate's own page reads this status to decide whether it may be
    // issued from there. Without this the clerk who has just approved an exit
    // opens the certificate and is told it is still waiting for a decision.
    revalidatePath(`/students/exits/${data.id}`);
    revalidatePath(`/students/${data.student_id}`);
    return ok({ status: data.status });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'names' });
  }
}

/**
 * Issue the certificate, and take the student off the roll.
 *
 * ── Why the balance is read here ────────────────────────────────────────────
 * A TC is the school's last leverage over an unpaid balance, and issuing one to
 * a family that still owes is the most expensive clerical mistake in a school
 * office. So the outstanding figure is read at the moment of issue, stamped on
 * the row, and printed on the certificate.
 *
 * It is NOT a hard block. A school forgiving the last ₹200 of a family that has
 * moved city is an ordinary Tuesday, and a product that refused would send the
 * clerk to a Word document where nothing is recorded at all. What it insists on
 * is that somebody says why — the database will not accept the row otherwise.
 *
 * ── Why the template is resolved first ──────────────────────────────────────
 * Same rule as a challan: a number burnt on a certificate nobody can print is a
 * gap in a run of documents that a board will eventually ask about.
 */
/**
 * Correct the date a child actually left.
 *
 * ── Why this did not exist ────────────────────────────────────────────────
 * Both writes of `leaving_date` were INSERTs — the single exit and the bulk
 * one. Once an exit was raised the date was final, and a school that had
 * written the wrong day had no way to say so except by cancelling the exit and
 * starting again, which throws away the approval and the certificate number
 * with it.
 *
 * ── The trap, and the reason this is not a plain UPDATE ──────────────────
 * `apply_student_exit` sets `students.inactive_from` when the status becomes
 * `issued`, and only then. So a date changed AFTER issue would move the
 * certificate and the register's intent apart: the exit would say one day and
 * the student row would still carry the day it was issued under, and the child
 * would drop off the roll on a date nobody had chosen. The propagation below
 * is the whole reason this is an action rather than a form field.
 *
 * ── What it deliberately does NOT do ─────────────────────────────────────
 * It does not re-mint the certificate number or re-issue anything. A family
 * holding a printed copy has the old date on it; that is a fact about paper
 * and cannot be fixed from here. The register, the roll and any copy
 * downloaded from now on agree — which is what a school can actually act on.
 */
export async function reviseLeavingDate(input: unknown): Promise<ActionResult<null>> {
  const parsed = exitReviseDateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: before } = await supabase
      .from('student_exits')
      .select('id, student_id, status, leaving_date, tc_no')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (!before) return fail('That exit no longer exists.');
    if (before.leaving_date === parsed.data.leaving_date) {
      return fail('That is already the leaving date.');
    }

    const { error } = await supabase
      .from('student_exits')
      .update({ leaving_date: parsed.data.leaving_date })
      .eq('id', before.id);

    if (error) return failed(error, { action: 'reviseLeavingDate' });

    /*
     * Issued exits only. Before issue the student row carries nothing yet —
     * the trigger will write the corrected date when the certificate goes out,
     * and writing it here would take a child off the roll for an exit nobody
     * has approved.
     */
    if (before.status === 'issued') {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      await supabase
        .from('students')
        .update({
          inactive_from: parsed.data.leaving_date,
          // The same rule the trigger uses: a date still to come schedules, a
          // date already past applies. A correction that moves the day
          // FORWARD must put a child who was taken off the roll back on it.
          status: parsed.data.leaving_date < today ? 'inactive' : 'active',
        })
        .eq('id', before.student_id)
        .eq('school_id', session.schoolId);
    }

    await recordAudit({
      action: 'update',
      entityType: 'student_exit',
      entityId: before.id,
      entityLabel: before.tc_no ?? undefined,
      before: { leaving_date: before.leaving_date },
      after: { leaving_date: parsed.data.leaving_date },
      summary: `Leaving date moved from ${before.leaving_date} to ${parsed.data.leaving_date} — ${parsed.data.reason}`,
    });

    revalidatePath('/students/exits');
    revalidatePath(`/students/exits/${before.id}`);
    revalidatePath('/students');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reviseLeavingDate' });
  }
}

/**
 * Withdraw a certificate that has already been issued, so it can be made again.
 *
 * ── What cancelling has to undo ──────────────────────────────────────────
 * Issuing did three things: it minted a number, it stamped the exit, and —
 * through `apply_student_exit` — it wrote the child's deactivation onto the
 * student row. Cancelling that has to undo all three or it undoes none of
 * them usefully: an exit back at `approved` whose student is still marked
 * transferred is a child off the roll for a certificate that no longer exists.
 *
 * ── Why the number is NOT given back ─────────────────────────────────────
 * `next_series_no` has already advanced, and re-issuing takes the next one.
 * That is deliberate: a certificate number is a claim about a document that
 * left the building, and handing the same number to a second piece of paper is
 * how two different certificates come to say TC0007. The cancelled number is
 * recorded in the audit instead, where it can be explained.
 *
 * ── Why `status: 'active'` is written even when it looks redundant ───────
 * `clear_student_deactivation` wipes the deactivation fields when a student
 * moves TO active from something else — so a child already taken off the roll
 * is restored by that trigger alone. A child whose leaving date is still in
 * the future is `active` ALREADY, with `inactive_from` set and waiting, and
 * for them the trigger does not fire at all. They are the case that needs the
 * explicit nulls, and they are the case a school hits most: cancelling
 * usually happens before the child has actually gone.
 */
export async function cancelTransferCertificate(input: unknown): Promise<ActionResult<null>> {
  const parsed = exitCancelSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: exit } = await supabase
      .from('student_exits')
      .select('id, student_id, status, tc_no, issued_on, leaving_date')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (!exit) return fail('That exit no longer exists.');
    if (exit.status !== 'issued') {
      return fail('Only a certificate that has been issued can be cancelled.');
    }

    /*
     * Back to `approved`, which is exactly the state `issueTransferCertificate`
     * requires — so making it again is the ordinary path rather than a second
     * one written for this. The number and the date go with the status: an
     * exit that is not issued must not carry the marks of having been.
     */
    const { data: undone, error } = await supabase
      .from('student_exits')
      .update({
        status: 'approved',
        tc_no: null,
        issued_on: null,
        issued_by: null,
        dues_at_issue: null,
      })
      .eq('id', exit.id)
      .eq('status', 'issued')
      .select('id')
      .maybeSingle();

    if (error) return failed(error, { action: 'cancelTransferCertificate' });
    if (!undone) return fail('Somebody else has just changed this certificate.');

    // See the header for why both the status and the nulls are written.
    const { error: rollError } = await supabase
      .from('students')
      .update({
        status: 'active',
        inactive_type: null,
        inactive_reason: null,
        inactive_from: null,
        deactivated_at: null,
        deactivated_by: null,
      })
      .eq('id', exit.student_id)
      .eq('school_id', session.schoolId);

    if (rollError) {
      /*
       * Said out loud rather than swallowed. The exit is already back at
       * approved, so the certificate is withdrawn either way — but a child
       * left marked as transferred is the half that matters, and a school
       * that is not told will not go looking.
       */
      return failed(rollError, { action: 'cancelTransferCertificate' });
    }

    await recordAudit({
      action: 'update',
      entityType: 'student_exit',
      entityId: exit.id,
      entityLabel: exit.tc_no ?? undefined,
      before: { status: 'issued', tc_no: exit.tc_no, issued_on: exit.issued_on },
      after: { status: 'approved', tc_no: null, issued_on: null },
      summary: `Certificate ${exit.tc_no ?? '(unnumbered)'} cancelled — ${parsed.data.reason}. The child is back on the roll; re-issuing will take a new number.`,
    });

    revalidatePath('/students/exits');
    revalidatePath(`/students/exits/${exit.id}`);
    revalidatePath('/students');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'cancelTransferCertificate' });
  }
}

export async function issueTransferCertificate(
  input: unknown,
): Promise<ActionResult<{ html: string; title: string; tcNo: string | null; dues: number }>> {
  try {
    const session = await requirePage('students', 'edit');
    const parsed = exitIssueSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { data: exit } = await supabase
      .from('student_exits')
      .select('id, student_id, status, leaving_date, reason, tc_no, issued_on, dues_at_issue')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (!exit) return fail('That exit no longer exists.');
    if (exit.status === 'issued') return fail('That certificate has already been issued.');
    if (exit.status !== 'approved') {
      return fail('The exit has to be approved before a certificate can be issued.');
    }

    const template = await loadTcTemplate();
    if (!template) {
      return fail(
        'No transfer certificate has been designed yet. Design one under Settings → Transfer Certificate.',
      );
    }

    /**
     * What is outstanding — and it is not only money.
     *
     * `outstandingFor` answers in rupees from the fee card, so a child holding
     * library books owed nothing by it and the certificate went out with a
     * dues line of zero. A school issuing a "no dues" certificate means no
     * dues of ANY kind, and the books leave with the family: eight were out
     * across this estate when this was found, the oldest overdue since August.
     *
     * Asked in parallel — two independent reads, and the slower of them is
     * what the clerk waits for either way.
     */
    const [dues, booksOut] = await Promise.all([
      outstandingFor(exit.student_id),
      booksOutFor(exit.student_id),
    ]);

    if ((dues > 0 || booksOut > 0) && parsed.data.dues_waived_reason.trim().length < 10) {
      /*
       * Both halves named, because a clerk told only "this family still owes
       * 0.00" while the real blocker is two unreturned books is being sent to
       * look in the wrong place.
       */
      const owing = [
        dues > 0 ? `still owes ${dues.toFixed(2)}` : null,
        booksOut > 0
          ? `has ${booksOut} library book${booksOut === 1 ? '' : 's'} still out`
          : null,
      ]
        .filter(Boolean)
        .join(' and ');

      return fail(
        `This family ${owing}. Say why the certificate is being issued anyway — at least 10 characters.`,
        { dues_waived_reason: ['Required while anything is outstanding'] },
      );
    }

    // The child's class and the family's fee category go with the request, so a
    // school keeping its senior TCs — or its RTE ones — in a book of their own
    // can point a named run at them. With no such run the number is identical
    // to yesterday's, off the identical counter: `series_counter_key` ignores
    // both until a run says otherwise. See 0094.
    const { data: subject } = await supabase
      .from('students')
      .select('class_name, class_id, fee_category_id')
      .eq('id', exit.student_id)
      .maybeSingle();

    const { data: numbered } = await supabase.rpc('next_series_no', {
      p_school_id: session.schoolId,
      p_doc_type: 'transfer_certificate',
      p_template: null,
      p_class: subject?.class_name ?? null,
      p_fee_type: null,
      p_fee_category: subject?.fee_category_id ?? null,
      p_template_id: null,
      p_class_id: subject?.class_id ?? null,
    });

    const today = new Date().toISOString().slice(0, 10);

    const { data, error } = await supabase
      .from('student_exits')
      .update({
        status: 'issued',
        tc_no: numbered,
        issued_on: today,
        dues_at_issue: dues,
        dues_waived_reason: parsed.data.dues_waived_reason || null,
        certificate_fields: parsed.data.certificate_fields,
        issued_by: session.userId,
      })
      .eq('id', exit.id)
      .eq('status', 'approved')
      .select('id, tc_no, issued_on, leaving_date, reason, dues_at_issue')
      .maybeSingle();

    if (error) return failed(error, { action: 'issueTransferCertificate' });
    if (!data) return fail('Somebody else has just issued this certificate.');

    const printable = await transferCertificateHtml(
      {
        tcNo: data.tc_no,
        leavingDate: data.leaving_date,
        reason: data.reason,
        issuedOn: data.issued_on,
        duesAtIssue: Number(data.dues_at_issue ?? 0),
      },
      exit.student_id,
      template,
      parsed.data.certificate_fields,
    );

    /**
     * The certificate exists, so the family is told it is ready to collect.
     *
     * Fired on ISSUE and not on approval: an approved exit is a decision
     * inside the school, and a parent told to come and collect a certificate
     * that has not been numbered yet arrives to be turned away.
     */
    notifyAlert('student.tc_issued', {
      studentIds: [exit.student_id],
      entity: { type: 'student_exits', id: exit.id },
      link: `/students/exits/${exit.id}`,
      vars: { tc_no: data.tc_no ?? '', date: data.issued_on ?? today },
    });

    revalidatePath('/students/exits');
    revalidatePath(`/students/exits/${exit.id}`);
    revalidatePath('/students');
    revalidatePath(`/students/${exit.student_id}`);

    return ok({ ...printable, tcNo: data.tc_no, dues });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'issueTransferCertificate' });
  }
}

/**
 * Print an already-issued certificate again.
 *
 * Writes nothing and mints no number: reprinting a document the school has
 * already handed over is not a second certificate. On `print`, not `edit`.
 */
export async function reprintTransferCertificate(
  exitId: string,
): Promise<ActionResult<{ html: string; title: string }>> {
  try {
    await requirePage('students', 'print');
    const supabase = await createClient();

    const { data: exit } = await supabase
      .from('student_exits')
      .select(
        'student_id, status, tc_no, issued_on, leaving_date, reason, dues_at_issue, certificate_fields',
      )
      .eq('id', exitId)
      .maybeSingle();

    if (!exit) return fail('That exit no longer exists.');
    if (exit.status !== 'issued') return fail('No certificate has been issued for this yet.');

    const template = await loadTcTemplate();
    if (!template) {
      return fail('No transfer certificate design exists, so there is nothing to print it on.');
    }

    return ok(
      await transferCertificateHtml(
        {
          tcNo: exit.tc_no,
          leavingDate: exit.leaving_date,
          reason: exit.reason,
          issuedOn: exit.issued_on,
          duesAtIssue: Number(exit.dues_at_issue ?? 0),
        },
        exit.student_id,
        template,
        // What was typed when it was issued. Without this a reprint would come
        // back with the conduct line empty, and the school would be handing over
        // two different certificates under one number.
        (exit.certificate_fields ?? {}) as Record<string, string>,
      ),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reprintTransferCertificate' });
  }
}

/**
 * Correct what was typed on a certificate already issued, and print it again.
 *
 * The number does not move and no second certificate appears. A school that
 * mistyped the conduct line has to be able to fix it; a school that wants to
 * issue a different certificate issues one, and then there are two, which is
 * the truth of what happened.
 */
export async function updateTcFields(
  exitId: string,
  fields: unknown,
): Promise<ActionResult<{ html: string; title: string }>> {
  try {
    await requirePage('students', 'edit');
    const parsed = z.record(z.string().max(60), z.string().max(500)).safeParse(fields);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: exit } = await supabase
      .from('student_exits')
      .select('student_id, status, tc_no, issued_on, leaving_date, reason, dues_at_issue')
      .eq('id', exitId)
      .maybeSingle();

    if (!exit) return fail('That exit no longer exists.');
    if (exit.status !== 'issued') {
      return fail('Nothing has been issued for this exit yet, so there is nothing to correct.');
    }

    const template = await loadTcTemplate();
    if (!template) {
      return fail('No transfer certificate design exists, so there is nothing to print it on.');
    }

    const { error } = await supabase
      .from('student_exits')
      .update({ certificate_fields: parsed.data })
      .eq('id', exitId);
    if (error) return failed(error, { action: 'updateTcFields' });

    revalidatePath('/students/exits');
    /*
     * And the certificate's own page, which is where this was typed.
     *
     * Without it the page that asked for the correction re-renders from the
     * cached payload — the row it just wrote is in the database and the boxes
     * on screen come back holding what they held before it. Which reads, from
     * the clerk's side, as a Save button that discards what they typed.
     */
    revalidatePath(`/students/exits/${exitId}`);

    return ok(
      await transferCertificateHtml(
        {
          tcNo: exit.tc_no,
          leavingDate: exit.leaving_date,
          reason: exit.reason,
          issuedOn: exit.issued_on,
          duesAtIssue: Number(exit.dues_at_issue ?? 0),
        },
        exit.student_id,
        template,
        parsed.data,
      ),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateTcFields' });
  }
}

export interface ExitCandidate {
  id: string;
  name: string;
  admissionNo: string | null;
  classSection: string | null;
  /** Already part-way out. Shown, and not tickable — see below. */
  inProgress: boolean;
}

/**
 * Who could be marked as leaving, in one class.
 *
 * Children already part-way through an exit come back too, flagged rather than
 * filtered out. A clerk who ticks "everyone" and gets thirty-eight of forty
 * needs to see which two were left behind and why — a silently shorter list is
 * how a child ends up on the roll in September that nobody meant to keep.
 */
export async function exitRollFor(input: unknown): Promise<ActionResult<ExitCandidate[]>> {
  const parsed = z
    .object({
      className: z.string().trim().max(60),
      sections: z.array(z.string().trim().max(20)).max(20).default([]),
    })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('students');
    const supabase = await createClient();
    const year = await getAcademicYear();

    let query = supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('status', 'active')
      .eq('promoted', false)
      .eq('class_name', parsed.data.className);

    if (year.selected) query = query.eq('academic_session_id', year.selected.id);
    if (parsed.data.sections.length) query = query.in('section', parsed.data.sections);

    const { data, error } = await query.order('section').order('first_name').limit(300);
    if (error) return failed(error, { action: 'exitRollFor' });

    const ids = (data ?? []).map((row) => row.id);
    const { data: open } = ids.length
      ? await supabase
          .from('student_exits')
          .select('student_id')
          .in('student_id', ids)
          .in('status', ['requested', 'approved'])
      : { data: [] };

    const inProgress = new Set((open ?? []).map((row) => row.student_id));

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        admissionNo: row.admission_no,
        classSection: [row.class_name, row.section].filter(Boolean).join(' - ') || null,
        inProgress: inProgress.has(row.id),
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'ids' });
  }
}

/**
 * One child, found by name or admission number — the register's own "Initiate
 * TC", for the clerk with a parent at the counter who should not have to open
 * the child's file first.
 *
 * Same shape and the same rule as `exitRollFor`: active children only, and
 * anybody already part-way out comes back flagged rather than missing, so a
 * search that finds the child but will not let them be picked says why.
 */
export async function searchExitCandidates(
  query: string,
): Promise<ActionResult<ExitCandidate[]>> {
  try {
    await requirePage('students');
    const trimmed = String(query ?? '').trim().slice(0, 60);
    if (trimmed.length < 2) return ok([]);

    const supabase = await createClient();
    const like = likeOperand(trimmed);

    const { data, error } = await supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('status', 'active')
      .or(`first_name.ilike.${like},last_name.ilike.${like},admission_no.ilike.${like}`)
      .order('first_name', { nullsFirst: false })
      .limit(10);

    if (error) return failed(error, { action: 'searchExitCandidates' });

    const ids = (data ?? []).map((row) => row.id);
    const { data: open } = ids.length
      ? await supabase
          .from('student_exits')
          .select('student_id')
          .in('student_id', ids)
          .in('status', ['requested', 'approved'])
      : { data: [] };

    const inProgress = new Set((open ?? []).map((row) => row.student_id));

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        admissionNo: row.admission_no,
        classSection: [row.class_name, row.section].filter(Boolean).join(' - ') || null,
        inProgress: inProgress.has(row.id),
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'searchExitCandidates' });
  }
}

/**
 * Many children leaving at once — a class closing, a family of four moving city.
 *
 * One date and one reason for all of them, because that is what makes it one
 * act; anything that differs per child is a reason to raise them one at a time.
 * Each exit is still its own row with its own approval and its own certificate,
 * so nothing downstream can tell a bulk request from a single one — which is
 * what stops a bulk path quietly skipping a rule the single path enforces.
 */
export async function initiateExitsBulk(
  input: unknown,
): Promise<ActionResult<{ created: number; skipped: number }>> {
  try {
    const session = await requirePage('students', 'edit');
    const parsed = exitBulkSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    /*
     * Chunked and paged, because this is a BULK act.
     *
     * A clerk exiting a whole cohort sends every id in one `.in()` — a query
     * string the proxy refuses past a couple of thousand, and answered with at
     * most a thousand rows before that. Either way the children who fell off the
     * end are silently not exited, and the screen reports the run as finished.
     */
    const students = await selectAllIn<{
      id: string;
      status: string;
      class_id: string | null;
      academic_session_id: string | null;
    }>(
      parsed.data.student_ids,
      (chunk) =>
        supabase
          .from('students')
          .select('id, status, class_id, academic_session_id')
          .in('id', chunk)
          .eq('status', 'active'),
      { label: 'students/bulk-exit' },
    );

    if (!students.length) return fail('None of those students are on the roll.');

    // Anybody already part-way through leaving is left alone rather than
    // failing the batch: the partial unique index would refuse the row, and one
    // child whose exit was raised yesterday must not stop the other thirty.
    /*
     * Same treatment, and here truncation would undo the very thing the comment
     * above describes: an exit that did not arrive in the first thousand rows
     * reads as "not started", the child is treated as fresh, and the partial
     * unique index refuses the row — which is the batch failure this set exists
     * to prevent.
     */
    const openExits = await selectAllIn<{ student_id: string }>(
      students.map((row) => row.id),
      (chunk) =>
        supabase
          .from('student_exits')
          .select('student_id')
          .in('student_id', chunk)
          .in('status', ['requested', 'approved']),
      { label: 'student_exits/bulk-exit' },
    );

    const inProgress = new Set(openExits.map((row) => row.student_id));
    const fresh = students.filter((row) => !inProgress.has(row.id));

    if (fresh.length === 0) {
      return fail('An exit is already in progress for every student ticked.');
    }

    const approval = await exitApprovalRequired(session.schoolId);

    const { error } = await supabase.from('student_exits').insert(
      fresh.map((student) => ({
        school_id: session.schoolId,
        student_id: student.id,
        class_id: student.class_id,
        academic_session_id: student.academic_session_id,
        leaving_date: parsed.data.leaving_date,
        reason: parsed.data.reason,
        destination: parsed.data.destination || null,
        requested_by: session.userId,
        ...selfApproval(approval, session.userId),
      })),
    );

    if (error) return failed(error, { action: 'initiateExitsBulk' });

    revalidatePath('/students/exits');
    revalidatePath('/students');
    return ok({
      created: fresh.length,
      skipped: parsed.data.student_ids.length - fresh.length,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'initiateExitsBulk' });
  }
}

/* -------------------------------------------------------------------------- */
/* Identity cards                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Print identity cards for one or many students, as a sheet.
 *
 * ── Why one action for one card and forty ──────────────────────────────────
 * A card printed from a student's record and a class printed at the start of
 * term are the same document with a different number of copies. Two actions
 * would be two places for the layout, the missing-photo fallback and the cut
 * guides to drift apart — and the single-card case is the one a school checks
 * before committing to a whole roll.
 *
 * On `print`, not `edit`: nothing is written. A card is a rendering of the
 * record, not a record of its own — reprinting a lost card is not an event the
 * school needs a row for.
 */
/**
 * How many cards one bulk run may lay out.
 *
 * Six hundred is sixty sheets — a morning's work for one laser printer and
 * about as much HTML as a browser will lay out before the print dialog starts
 * to feel broken. A school bigger than that prints half its classes and then
 * the other half, which is how the paper is loaded anyway.
 */
const BULK_CARD_LIMIT = 600;

const idCardBundleSchema = z.object({
  selections: z
    .array(
      z.object({
        className: z.string().trim().min(1),
        // Null is a section of its own — the children who have none.
        section: z.string().trim().min(1).nullable().default(null),
      }),
    )
    .min(1, 'Pick at least one class.')
    .max(200),
  skipWithoutPhoto: z.boolean().default(false),
});

/**
 * A whole session's identity cards in one run.
 *
 * ── Why the classes are named and the children are not ──────────────────────
 * The class picker sends the ids it was showing, because the clerk unticked two
 * of them and the server has to honour exactly that. This one sends the
 * QUESTION — these classes, this section, skip the ones without a photograph —
 * and the roll is resolved here. Eight hundred UUIDs is a query string no
 * gateway will carry, and a roll that changed between the page load and the
 * click should print as it is now, not as it was.
 *
 * ── Why the count is checked before the cards are built ─────────────────────
 * Rendering six hundred cards and then refusing them wastes the whole wait. The
 * roll is grouped first — which is one query — and the total is known before a
 * single card is merged.
 */
export async function printIdCardBundle(input: {
  selections: { className: string; section?: string | null }[];
  skipWithoutPhoto?: boolean;
}): Promise<
  ActionResult<{
    html: string;
    title: string;
    count: number;
    /* The design's own paper, so the preview desk and the PDF agree. */
    pageSize: string;
    groups: { label: string; count: number }[];
  }>
> {
  try {
    await requirePage('students', 'print');

    const parsed = idCardBundleSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    // Resolved BEFORE the roll is read: a school with no design should be told
    // so in one sentence rather than after a wait.
    const template = await loadIdCardTemplate();
    if (!template) {
      return fail(
        'No identity card has been designed yet. Design one under Settings → Identity Card.',
      );
    }

    const groups = await idCardGroups({
      selections: parsed.data.selections.map((pick) => ({
        className: pick.className,
        section: pick.section ?? null,
      })),
      skipWithoutPhoto: parsed.data.skipWithoutPhoto,
    });

    const count = groups.reduce((total, group) => total + group.cards.length, 0);
    if (count === 0) {
      return fail(
        parsed.data.skipWithoutPhoto
          ? 'Nobody in those classes has a photograph on file, so there is nothing to print.'
          : 'No active student is in those classes.',
      );
    }
    if (count > BULK_CARD_LIMIT) {
      return fail(
        `That is ${count} cards. Print at most ${BULK_CARD_LIMIT} in one run — choose fewer classes.`,
      );
    }

    const title =
      groups.length === 1
        ? `Identity cards — ${groups[0].label}`
        : `Identity cards — ${groups.length} classes, ${count} cards`;

    // No self-printing script: the sheet is shown in the preview's frame first,
    // and Print there hands the identical markup to `printHtml` while Download
    // saves it. A document that raised a print dialog on load would raise one
    // behind the preview, and again every time a school opened the saved file.
    return ok({
      ...idCardBundleHtml(groups, template, title, { autoPrint: false }),
      groups: groups.map((group) => ({ label: group.label, count: group.cards.length })),
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'printIdCardBundle' });
  }
}

export async function printIdCards(
  studentIds: string[],
): Promise<
  ActionResult<{ html: string; title: string; count: number; pageSize: string }>
> {
  try {
    await requirePage('students', 'print');

    if (studentIds.length === 0) return fail('Pick at least one student.');
    // A bound on how long one request may sit there, not a guess about roll
    // size. Forty cards is four sheets; four hundred is a spinner nobody can
    // interpret and a print dialog that may never open.
    if (studentIds.length > 200) {
      return fail('Print at most 200 cards at a time — that is twenty sheets.');
    }

    // Resolved BEFORE the students are read: a school with no design should be
    // told so in one sentence rather than after a wait.
    const template = await loadIdCardTemplate();
    if (!template) {
      return fail(
        'No identity card has been designed yet. Design one under Settings → Identity Card.',
      );
    }

    const cards = await idCardValues(studentIds);
    if (cards.length === 0) return fail('Those students no longer exist.');

    const title =
      cards.length === 1 ? `Identity card — ${cards[0].name}` : `Identity cards — ${cards.length}`;

    // No self-printing script: the sheet is shown in the preview's frame first,
    // and Print there hands the identical markup to `printHtml` while Download
    // saves it. A document that raised a print dialog on load would raise one
    // behind the preview, and again every time a school opened the saved file.
    return ok(idCardSheetHtml(cards, template, title, { autoPrint: false }));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'printIdCards' });
  }
}
