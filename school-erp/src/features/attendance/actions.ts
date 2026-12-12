'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { schoolClockTime } from '@/lib/school-time';
import { signOn } from '@/lib/storage/signed';
import { selectAllBuilt } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import {
  registerLeaveOn,
  registerLeaveRefusal,
  type CalendarLeaveDay,
} from '@/features/calendar/class-leave';
import type { AttendanceStatus } from '@/types/database';

import {
  attendanceReportScheduleSchema,
  closeDaySchema,
  loadRegisterSchema,
  markedDaysSchema,
  markHolidaySchema,
  saveAttendanceSchema,
} from '@/features/attendance/schema';

/**
 * Save a class register for one day.
 *
 * Upserts on the (student_id, date) unique key so re-marking a day corrects the
 * existing rows instead of duplicating them.
 */
export async function saveAttendance(
  input: unknown,
): Promise<ActionResult<{ saved: number }>> {
  const parsed = saveAttendanceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('attendance', 'edit');
    const supabase = await createClient();

    /**
     * A class on leave on the school calendar — the whole school's, or its own
     * — has no register that day. The screen already says so and offers no
     * Save; this is the same answer for a request that arrives anyway. The
     * 0634 trigger repeats it below every client.
     */
    const leave = await registerLeaveOn(
      supabase,
      parsed.data.date,
      parsed.data.academic_session_id,
      parsed.data.class_name,
    );
    if (leave) return fail(registerLeaveRefusal(leave, parsed.data.class_name, parsed.data.date));

    /**
     * The school's own statuses on this register (0627), read back rather than
     * trusted: what a status counts as is the school's setting, not something
     * the screen gets to say. An archived one is still accepted — re-saving a
     * class must not refuse the day a child was already marked with it — but
     * one this school never had is not.
     */
    const typeIds = [
      ...new Set(parsed.data.entries.map((entry) => entry.status_type_id).filter(Boolean)),
    ] as string[];
    const countsAs = new Map<string, AttendanceStatus>();
    if (typeIds.length > 0) {
      const { data: types, error: typeError } = await supabase
        .from('student_attendance_status_types')
        .select('id, counts_as')
        .in('id', typeIds);
      if (typeError) return failed(typeError, { action: 'saveAttendance' });
      for (const type of types ?? []) countsAs.set(type.id, type.counts_as);
      if (countsAs.size < typeIds.length) {
        return fail('One of the statuses on this register has been removed. Reload the page and mark again.');
      }
    }

    const statusOf = (entry: (typeof parsed.data.entries)[number]): AttendanceStatus =>
      (entry.status_type_id ? countsAs.get(entry.status_type_id) : undefined) ??
      (entry.status as AttendanceStatus);

    const rows = parsed.data.entries.map((entry) => ({
      school_id: session.schoolId,
      academic_session_id: parsed.data.academic_session_id,
      student_id: entry.student_id,
      class_name: parsed.data.class_name,
      section: parsed.data.section || null,
      date: parsed.data.date,
      status: statusOf(entry),
      // Always sent, null included: an upsert leaves out what it is not given,
      // and a child moved from "On Duty" back to plain present must lose the name.
      status_type_id: entry.status_type_id ?? null,
      remark: entry.remark || null,
      marked_by: session.userId,
      updated_at: new Date().toISOString(),
    }));

    const marked = new Map(parsed.data.entries.map((entry) => [entry.student_id, statusOf(entry)]));
    const ids = [...marked.keys()];

    /**
     * What the register already said, read BEFORE the write replaces it.
     *
     * The alerts below have to know which of these marks are NEW, and a
     * moment later that is unanswerable: the upsert corrects the row in place
     * and the previous status is gone. So it is read first — together with the
     * children's names, because neither read depends on the write and two
     * queries in one wave cost what one does.
     *
     * `entries` is capped at 500 by the schema, so neither `in` list can reach
     * PostgREST's 1,000-row ceiling and neither answer can be silently short.
     */
    const [before, named] = await Promise.all([
      supabase
        .from('attendance')
        .select('student_id, status, first_in')
        .eq('date', parsed.data.date)
        .in('student_id', ids),
      supabase.from('students').select('id, first_name, last_name').in('id', ids),
    ]);

    const { error } = await supabase
      .from('attendance')
      .upsert(rows, { onConflict: 'student_id,date' });

    if (error) return failed(error, { action: 'saveAttendance' });

    /**
     * Tell the families, if the school has asked us to.
     *
     * ── Why one firing per child and not one for the class ────────────────
     * Because the message names the child. A guardian with two children in the
     * school is reached through whichever of them the register happens to have
     * marked first, and a single firing for twelve absentees would tell every
     * one of those families about somebody else's child. Twelve firings is
     * also twelve rows in `communication_alert_log`, which is what makes
     * "was THIS parent told" answerable at all.
     *
     * ── Why `notifyAlert` and not `await fireAlert` ───────────────────────
     * The register is saved. Whether the SMS gateway answers is a separate
     * matter, and a teacher pressing Save at the end of a period must not wait
     * on it — nor see it fail. Every outcome, including the refusals, is in the
     * alert log.
     *
     * ── Why only a mark that CHANGED is announced ─────────────────────────
     * Save submits the whole class, every time. A teacher who opens the
     * register at 15:08 to add one child's remark re-submits the twelve
     * absences marked at 15:06 — and this used to re-fire all twelve, because
     * the upsert could not tell a correction from a fresh mark. It cannot, but
     * `before` can: a child whose status is the same one the school already
     * announced is not news, and every one of those firings was a second "was
     * marked absent" to the same family, on the bell and on the SMS bill.
     *
     * Only the status is compared, not the remark — the message quotes neither
     * the remark nor the time, so a corrected remark has nothing new to say. A
     * child moved to present and back to absent IS announced again, which is
     * right: the school changed its answer twice and the family was told the
     * truth each time.
     */
    const previous = new Map((before.data ?? []).map((row) => [row.student_id, row.status]));
    const punchedIn = new Map((before.data ?? []).map((row) => [row.student_id, row.first_in]));
    const savedAt = new Date();

    const on = `${parsed.data.date}`;
    for (const student of named.data ?? []) {
      const status = marked.get(student.id);
      if (status !== 'absent' && status !== 'late') continue;
      if (previous.get(student.id) === status) continue;

      const studentName = [student.first_name, student.last_name].filter(Boolean).join(' ');
      const shared = {
        studentIds: [student.id],
        entity: { type: 'students', id: student.id },
        link: '/attendance',
      };

      if (status === 'absent') {
        notifyAlert('attendance.student_absent', {
          ...shared,
          vars: { student_name: studentName, date: on, class_name: parsed.data.class_name },
        });
      } else {
        notifyAlert('attendance.late_arrival', {
          ...shared,
          // The gate punch when the child has one (`first_in`, kept on this
          // row by the device sync and untouched by the upsert above), and
          // otherwise the moment the school marked it — which is why the
          // wording says "marked late at", not "reached school at". It used to
          // be sent empty, and the parent read "reached school at  on".
          vars: {
            student_name: studentName,
            date: on,
            time: schoolClockTime(punchedIn.get(student.id) ?? savedAt),
          },
        });
      }
    }

    revalidatePath('/attendance');
    revalidatePath('/dashboard');
    return ok({ saved: rows.length });
  } catch (error) {
    return failed(error, { action: 'saveAttendance' });
  }
}

/**
 * A leave request that covers the date being marked.
 *
 * Carried on the register row rather than fetched separately by the screen so
 * that "this child is absent" and "this child told us why" arrive together. A
 * teacher who cannot see the reason marks the absence and the office answers
 * the parent's phone call an hour later.
 */
/** One row of `attendance` as the register reads it. */
interface DayMarkRow {
  student_id: string;
  status: AttendanceStatus;
  status_type_id: string | null;
  remark: string | null;
  first_in: string | null;
  source: string | null;
}

export interface RegisterLeave {
  id: string;
  status: 'pending' | 'approved';
  leave_type: string;
  start_date: string;
  end_date: string;
  reason: string | null;
}

export interface RegisterRow {
  student_id: string;
  name: string;
  admission_no: string | null;
  roll_no: number | null;
  section: string | null;
  /**
   * The child's photograph, when the school has one.
   *
   * A register is read by a person matching names to faces in a room, and for
   * a teacher covering a class that is not theirs the names alone are close to
   * useless. Every other screen that lists children already shows the picture;
   * the one screen where recognising them is the actual task did not.
   */
  photo_url: string | null;
  status: AttendanceStatus;
  /**
   * Which of the school's own statuses (0627) this day was marked with, if
   * any. `status` is already what it counts as.
   */
  status_type_id: string | null;
  remark: string | null;
  /** True when a row already exists for this student and date. */
  existing: boolean;
  /**
   * The first punch of the day, when a terminal recorded one.
   *
   * Shown beside the name so the teacher can see at a glance which children the
   * hardware already accounted for and which ones the register is still
   * guessing at — the difference between a row that is evidence and a row that
   * is a default nobody has looked at yet.
   */
  first_in: string | null;
  /** True when this row was written by a terminal rather than by hand. */
  from_device: boolean;
  /**
   * "Has a severe allergy" — the one flag the health module surfaces to a
   * class teacher who does not hold the confidential `health` grant. Nothing
   * else about the record travels with it (no text, no diagnosis) — a badge
   * with no detail, meant to prompt "check the health card" rather than to
   * substitute for it. See `features/health/notify-incident.ts`'s neighbour
   * discussion for why this stays additive: the teacher taking attendance
   * already holds `students` view on this roster, and could already read the
   * full Allergies field on the Record tab — this only saves them from
   * having to open it for every child, every day.
   */
  has_allergy: boolean;
  /**
   * The leave this child applied for, when one covers this date.
   *
   * An APPROVED one also changes the default: an unmarked child normally falls
   * to present, which is the right guess for a room the teacher can see, and
   * exactly the wrong one for a child the school has already agreed is away.
   * Marking them present would quietly cancel the leave the office granted.
   */
  leave: RegisterLeave | null;
}

/**
 * Load the class roll for a date, pre-filled with anything already marked.
 * Students with no row default to present, matching the reference ERP — except
 * where the school has already approved a leave for the date, which is a
 * decision the register should not silently reverse.
 */
export async function loadRegister(input: unknown): Promise<ActionResult<RegisterRow[]>> {
  const parsed = loadRegisterSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('attendance');
    const supabase = await createClient();

    let query = supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, roll_no, section, photo_url, details')
      .eq('academic_session_id', parsed.data.academic_session_id)
      .eq('class_name', parsed.data.class_name)
      .eq('status', 'active')
      .eq('promoted', false);

    if (parsed.data.section) query = query.eq('section', parsed.data.section);

    /**
     * Leave is read on its own policy, not attendance's.
     *
     * `student_leave_requests` admits a class teacher, somebody with the
     * `student_leave` grant, or somebody with `students` — and nobody else. A
     * user holding only `attendance` therefore gets an empty list rather than
     * an error, and the register still marks perfectly well without the
     * annotations. That is the intended degradation: leave context is an aid to
     * the person marking, never a precondition for marking.
     */
    /*
     * The day's marks, scoped to this class and paged.
     *
     * This used to ask for every mark in the SCHOOL on that date and keep the
     * ones it recognised. PostgREST answers with at most 1,000 rows and says
     * nothing about the rest, so at a school of any size this class's children
     * could fall outside the answer entirely — and `byStudent` below reads a
     * missing row as "not marked yet". The register would have shown a finished
     * day as an empty one, and the teacher would have marked it again.
     *
     * Scoping is exact rather than approximate: both writers — `saveAttendance`
     * above and the bulk upload — stamp `class_name` and `section` from the same
     * parameters this loader filters the roster by. One class on one date cannot
     * reach the ceiling, and the paging means it could not matter if it did.
     */
    let dayMarks = supabase
      .from('attendance')
      .select('student_id, status, status_type_id, remark, first_in, source')
      .eq('date', parsed.data.date)
      .eq('academic_session_id', parsed.data.academic_session_id)
      .eq('class_name', parsed.data.class_name);

    if (parsed.data.section) dayMarks = dayMarks.eq('section', parsed.data.section);

    const [{ data: students, error }, marked, { data: leaves }] = await Promise.all([
      query.order('roll_no', { nullsFirst: false }).order('first_name'),
      selectAllBuilt<DayMarkRow>(dayMarks, {
        orderBy: 'student_id',
        label: 'loadRegister.attendance',
      }),
      supabase
        .from('student_leave_requests')
        .select('id, student_id, leave_type, start_date, end_date, status, reason')
        .lte('start_date', parsed.data.date)
        .gte('end_date', parsed.data.date)
        .in('status', ['approved', 'pending']),
    ]);

    if (error) return failed(error, { action: 'loadRegister' });

    const byStudent = new Map(marked.map((row) => [row.student_id, row]));

    // An approved request beats a pending one where a child has both, because
    // the approved one is the school's own answer and the pending one is still
    // a question.
    const leaveByStudent = new Map<string, RegisterLeave>();
    for (const row of leaves ?? []) {
      const held = leaveByStudent.get(row.student_id);
      if (held?.status === 'approved') continue;
      leaveByStudent.set(row.student_id, {
        id: row.id,
        status: row.status as 'pending' | 'approved',
        leave_type: row.leave_type,
        start_date: row.start_date,
        end_date: row.end_date,
        reason: row.reason,
      });
    }

    return ok(
      (await signOn('student-docs', students ?? [], 'photo_url')).map((student) => {
        const existing = byStudent.get(student.id);
        const leave = leaveByStudent.get(student.id) ?? null;
        return {
          student_id: student.id,
          name: [student.first_name, student.last_name].filter(Boolean).join(' '),
          admission_no: student.admission_no,
          roll_no: student.roll_no,
          section: student.section,
          photo_url: student.photo_url,
          status:
            existing?.status ?? (leave?.status === 'approved' ? 'leave' : 'present'),
          status_type_id: existing?.status_type_id ?? null,
          remark: existing?.remark ?? null,
          existing: Boolean(existing),
          first_in: existing?.first_in ?? null,
          from_device: existing?.source === 'device',
          has_allergy: typeof student.details?.allergies === 'string' && student.details.allergies.trim().length > 0,
          leave,
        };
      }),
    );
  } catch (error) {
    return failed(error, { action: 'loadRegister' });
  }
}

/**
 * The school calendar's leave for one register, if the class has any that day.
 *
 * Read beside `loadRegister` rather than folded into it, so the roll keeps its
 * shape for every caller and the register screen can show the leave without
 * waiting on, or re-reading, the roll.
 */
export async function loadCalendarLeaveDay(
  input: unknown,
): Promise<ActionResult<CalendarLeaveDay | null>> {
  const parsed = loadRegisterSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('attendance');
    const supabase = await createClient();
    return ok(
      await registerLeaveOn(
        supabase,
        parsed.data.date,
        parsed.data.academic_session_id,
        parsed.data.class_name,
      ),
    );
  } catch (error) {
    return failed(error, { action: 'loadCalendarLeaveDay' });
  }
}

/**
 * Close a day: everyone who never punched, and whom nobody has answered for,
 * becomes an absence.
 *
 * ── Why this exists at all ─────────────────────────────────────────────────
 * A hand-marked register has no absentees problem — the teacher looks at the
 * room and marks them. A biometric one does: the children who were away are
 * exactly the ones who left no trace, and a register where absence is
 * represented by the *absence of a row* cannot be printed, counted, or
 * defended. Every percentage in the app already treats an unmarked day as a
 * day nobody is punished for, which is right for a day nobody got round to and
 * wrong for a day that is over.
 *
 * ── Why it is a call and not a schedule ────────────────────────────────────
 * Only a person knows the school day is finished. At 09:05 a missing punch is a
 * late bus; at 16:00 it is an absence. A nightly job would be the same decision
 * made by a clock that does not know about a half-day, a sports fixture, or a
 * terminal that spent the morning switched off.
 *
 * The database function does the work — see 0086 for why it refuses future
 * dates, never overwrites an answer somebody has already given, and skips
 * children admitted after the date in question.
 */
export async function closeDay(
  input: unknown,
): Promise<ActionResult<{ marked: number }>> {
  const parsed = closeDaySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    // Closing a day on leave would mark a class absent on a day it had off.
    if (parsed.data.class_name) {
      const leave = await registerLeaveOn(
        supabase,
        parsed.data.date,
        parsed.data.academic_session_id,
        parsed.data.class_name,
      );
      if (leave) return fail(registerLeaveRefusal(leave, parsed.data.class_name, parsed.data.date));
    }

    const { data, error } = await supabase.rpc('close_attendance_day', {
      p_date: parsed.data.date,
      p_class_name: parsed.data.class_name || null,
      p_section: parsed.data.section || null,
      // 0546 — the sweep is confined to the year the register is showing.
      p_session_id: parsed.data.academic_session_id,
    });

    if (error) return failed(error, { action: 'closeDay' });

    revalidatePath('/attendance');
    revalidatePath('/attendance/reports/register');
    return ok({ marked: data ?? 0 });
  } catch (error) {
    return failed(error, { action: 'closeDay' });
  }
}

/**
 * Declare a day a holiday for the children.
 *
 * ── Why this is not "mark everyone holiday" through `saveAttendance` ───────
 * Because that action takes a list of children, and the list is the problem.
 * `saveAttendanceSchema` caps `entries` at 500 and the register only ever
 * holds one class, so a school-wide holiday would be one request per class —
 * twelve chances to half-finish an announcement, and twelve lists built from a
 * roll the client had to page for itself.
 *
 * 0612 does it in one statement instead, and gets the four rules that come
 * with it for free: the school from the session, a future date refused, the
 * promotion copies excluded, and no row for a child admitted after the date.
 * See the migration for why an existing hand-marked row is overwritten and a
 * punched one is not.
 *
 * ── What the count means ──────────────────────────────────────────────────
 * Rows written. A day where every child already carried a device punch returns
 * zero and that is the correct answer, not a failure — so the caller says
 * "nothing to mark" rather than claiming a holiday it did not write.
 */
export async function markStudentHoliday(
  input: unknown,
): Promise<ActionResult<{ marked: number }>> {
  const parsed = markHolidaySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('mark_attendance_holiday', {
      p_date: parsed.data.date,
      // A school-wide holiday passes neither, and the function reads a null
      // as "every class". Sending the loaded class here would silently make
      // the wider claim the narrower one.
      p_class_name: parsed.data.scope === 'class' ? parsed.data.class_name || null : null,
      p_section: parsed.data.scope === 'class' ? parsed.data.section || null : null,
      p_session_id: parsed.data.academic_session_id,
    });

    // The function raises in sentences — a future date, no school in context —
    // and `error.message` is the only place they survive the round trip.
    if (error) return fail(error.message || 'The holiday could not be marked.');

    revalidatePath('/attendance');
    revalidatePath('/attendance/reports/register');
    return ok({ marked: data ?? 0 });
  } catch (error) {
    return failed(error, { action: 'markStudentHoliday' });
  }
}

/* -------------------------------------------------------------------------- */
/* Emailing the monthly report                                                */
/* -------------------------------------------------------------------------- */

export interface AttendanceReportSchedule {
  recipients: string[];
  dayOfMonth: number;
  isEnabled: boolean;
  lastSentMonth: string | null;
}

export async function loadAttendanceReportSchedule(): Promise<
  ActionResult<AttendanceReportSchedule>
> {
  try {
    const session = await requirePage('attendance');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('attendance_report_schedules')
      .select('recipients, day_of_month, is_enabled, last_sent_month')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    if (error) return failed(error, { action: 'loadAttendanceReportSchedule' });

    return ok({
      recipients: data?.recipients ?? [],
      dayOfMonth: data?.day_of_month ?? 1,
      isEnabled: data?.is_enabled ?? true,
      lastSentMonth: data?.last_sent_month ?? null,
    });
  } catch (error) {
    return failed(error, { action: 'loadAttendanceReportSchedule' });
  }
}

/**
 * One row per school — saving replaces the whole schedule rather than
 * patching it, since a recipient list with nobody removed from it is not
 * really a different feature from one that replaces the list outright.
 */
export async function saveAttendanceReportSchedule(
  input: unknown,
): Promise<ActionResult<null>> {
  const parsed = attendanceReportScheduleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('attendance_report_schedules').upsert(
      {
        school_id: session.schoolId,
        recipients: parsed.data.recipients,
        day_of_month: parsed.data.day_of_month,
        is_enabled: parsed.data.is_enabled,
        created_by: session.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'school_id' },
    );

    if (error) return failed(error, { action: 'saveAttendanceReportSchedule' });

    revalidatePath('/attendance/reports');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveAttendanceReportSchedule' });
  }
}

/* -------------------------------------------------------------------------- */
/* Which days of a month have been marked                                     */
/* -------------------------------------------------------------------------- */

/** One day of a month, as the picker's dots describe it. */
export interface DayMark {
  date: string;
  /** How many children on the roll have an answer for that day. */
  marked: number;
  absent: number;
  leave: number;
}

export interface MonthMarks {
  month: string;
  /** The size of the roll the counts are measured against. */
  roll: number;
  days: DayMark[];
}

/**
 * What a month looks like before you open it.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The one thing a register cannot tell you is what it is missing. A teacher
 * back from three days off has to guess which of them anybody covered, and the
 * only way to find out was to type each date into the picker and look. So the
 * picker now answers it: a dot under every day that has been marked, a hollow
 * one under every day that has not, for the class actually in front of them.
 *
 * ── Why partly-marked is its own state ─────────────────────────────────────
 * A day where 12 of 40 children have rows is not a marked day — it is usually a
 * register somebody abandoned halfway, or a handful of biometric punches with
 * nobody having answered for the rest. Reporting it as done is how it stays
 * undone, so it gets its own colour and its own sentence.
 */
export async function loadMarkedDays(input: unknown): Promise<ActionResult<MonthMarks>> {
  const parsed = markedDaysSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('attendance');
    const supabase = await createClient();

    const { month } = parsed.data;
    // Day 01 of the next month, walked back by one — cheaper and less wrong
    // than a table of month lengths, and it gets February right on its own.
    const [year, mon] = month.split('-').map(Number);
    const last = new Date(Date.UTC(year, mon, 0)).getUTCDate();
    const from = `${month}-01`;
    const to = `${month}-${String(last).padStart(2, '0')}`;

    let roll = supabase
      .from('students')
      .select('id', { count: 'exact', head: true })
      .eq('academic_session_id', parsed.data.academic_session_id)
      .eq('class_name', parsed.data.class_name)
      .eq('status', 'active')
      .eq('promoted', false);

    /*
     * The same year as the roll it is counted against.
     *
     * `class_name` is a string, so a school in its second year has two UKGs
     * under one name and this query was totalling both. The grid colours a day
     * by comparing `marked` against `roll` — a year-agnostic numerator over a
     * year-scoped denominator reaches the roll early and paints a half-marked
     * day as finished, which is precisely the failure the note above this
     * function exists to prevent.
     */
    let marks = supabase
      .from('attendance')
      .select('date, status')
      .eq('academic_session_id', parsed.data.academic_session_id)
      .eq('class_name', parsed.data.class_name)
      .gte('date', from)
      .lte('date', to);

    if (parsed.data.section) {
      roll = roll.eq('section', parsed.data.section);
      marks = marks.eq('section', parsed.data.section);
    }

    /*
     * Paged, because a month is a multiplication.
     *
     * One class of forty over twenty-six school days is 1,040 rows — already
     * past the ceiling before any school is large. The tally below counted
     * whatever arrived, so the month grid quietly showed the last few days of
     * every month as unmarked.
     */
    const [{ count }, rows] = await Promise.all([
      roll,
      selectAllBuilt<{ date: string; status: string }>(marks, {
        orderBy: 'date',
        label: 'loadMarkedDays.attendance',
      }),
    ]);

    const byDate = new Map<string, DayMark>();
    for (const row of rows) {
      const day = byDate.get(row.date) ?? { date: row.date, marked: 0, absent: 0, leave: 0 };
      day.marked += 1;
      if (row.status === 'absent') day.absent += 1;
      if (row.status === 'leave') day.leave += 1;
      byDate.set(row.date, day);
    }

    return ok({ month, roll: count ?? 0, days: [...byDate.values()] });
  } catch (error) {
    return failed(error, { action: 'loadMarkedDays' });
  }
}
