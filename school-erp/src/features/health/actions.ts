'use server';

import { revalidatePath } from 'next/cache';

// Aliased: each of these files already has a local `failed` counter or
// list, and a module import of that name would be shadowed inside the very
// function that reports — `failed(error)` would call a number.
import {
  fail,
  failed as failedWith,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { likeOperand } from '@/lib/db/filter-text';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { markParentsInformed } from '@/features/students/file-actions';
import { autoNotifyIncidentParent } from '@/features/health/notify-incident';
import { sendEmail, sendSms, sendWhatsapp, type SendOutcome } from '@/lib/messaging/send';
import { createClient } from '@/lib/supabase/server';
import type { DetailsBag } from '@/types/database';
import { MEDICAL_DETAIL_KEYS } from '@/features/health/medical-facts';
import {
  acknowledgeIncidentSchema,
  adjustMedicineStockSchema,
  immunizationSchema,
  immunizationScheduleItemSchema,
  incidentEscalationSchema,
  incidentFollowUpSchema,
  medicalFactsSchema,
  medicineSchema,
  notifyIncidentParentSchema,
  nurseVisitSchema,
  sendImmunizationRemindersSchema,
} from '@/features/health/schema';

/**
 * Health & Medical — nurse visits, immunization, medicine stock, and
 * incident escalation (0164).
 *
 * Two different gates in this one file, and that split is deliberate:
 *
 *   - `nurse_visits`, `student_immunizations`, `health_medicines`,
 *     `immunization_schedule`, `nurse_visit_medicines` and
 *     `incident_follow_ups` are new tables, RLS-gated on the `students.health`
 *     resource (page key `'health'`) — the confidential grant 0154 created.
 *   - `student_incidents` itself predates that resource and is still gated on
 *     `'students'` (0102) — see that migration's §5 for why. Any action that
 *     writes to `student_incidents` directly (escalation fields, the
 *     acknowledgement, the notification trigger) must request `'students'`,
 *     not `'health'`, or the RLS policy will refuse a write the app layer
 *     just approved.
 *
 * Every mutation logs through `recordAudit` (0011); nothing here keeps a
 * parallel activity table.
 */

/**
 * One path, not six.
 *
 * The five `/health/<thing>` routes are redirects into `/health?tab=…` now, so
 * revalidating them refreshed pages that no longer render anything. The
 * workspace is the one address every health screen resolves to; the child's own
 * file is the other, because a visit logged from the clinic has to show up on
 * the record it was written about.
 */
function refresh(studentId?: string) {
  revalidatePath('/health');
  if (studentId) revalidatePath(`/students/${studentId}`);
}

function nullable<T>(value: T | '' | null | undefined): T | null {
  if (value === '' || value === undefined || value === null) return null;
  return value;
}

/* -------------------------------------------------------------------------- */
/* Nurse visits                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Log a visit. A `major` severity escalates into `student_incidents`
 * automatically — `trg_nurse_visits_escalate` (0164) does that at the
 * database layer, not here, so it happens exactly the same way regardless of
 * which screen created the visit.
 */
export async function saveNurseVisit(
  input: unknown,
): Promise<ActionResult<{ id: string; incidentId: string | null; parentNotified: boolean }>> {
  const parsed = nurseVisitSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('health', 'edit');
    const supabase = await createClient();

    const { data: visit, error } = await supabase
      .from('nurse_visits')
      .insert({
        school_id: session.schoolId,
        student_id: values.student_id,
        visited_at: values.visited_at,
        referred_by: nullable(values.referred_by),
        symptoms: nullable(values.symptoms),
        temperature: nullable(values.temperature),
        pulse: values.pulse === '' || values.pulse == null ? null : values.pulse,
        bp: nullable(values.bp),
        action_taken: nullable(values.action_taken),
        rest_given: values.rest_given,
        sent_back_to_class: values.sent_back_to_class,
        severity: values.severity,
        recorded_by: session.userId,
      })
      .select('id, incident_id')
      .single();

    if (error || !visit) return failedWith(error, { action: 'saveNurseVisit' });

    if (values.medicines.length > 0) {
      const { error: medError } = await supabase.from('nurse_visit_medicines').insert(
        values.medicines.map((med) => ({
          school_id: session.schoolId,
          nurse_visit_id: visit.id,
          medicine_id: med.medicine_id,
          dosage: nullable(med.dosage),
          quantity: med.quantity,
        })),
      );
      if (medError) return failedWith(medError, { action: 'saveNurseVisit' });
    }

    // Escalation itself already happened in the database
    // (`trg_nurse_visits_escalate`); notifying the family is the automatic
    // half of §4.2 and belongs here, in the request that just created the
    // incident, not behind a separate "notify" click.
    let notified = false;
    if (visit.incident_id) {
      const { data: incident } = await supabase
        .from('student_incidents')
        .select('category, description')
        .eq('id', visit.incident_id)
        .maybeSingle();

      if (incident) {
        const outcomes = await autoNotifyIncidentParent(supabase, {
          schoolId: session.schoolId,
          actorId: session.userId,
          incidentId: visit.incident_id,
          studentId: values.student_id,
          category: incident.category,
          description: incident.description,
        });
        notified = outcomes.some((outcome) => outcome.status === 'sent');
      }
    }

    await recordAudit({
      action: 'create',
      entityType: 'nurse_visit',
      entityId: visit.id,
      summary:
        visit.incident_id != null
          ? `Nurse visit logged — escalated to an incident${notified ? ' and the family notified' : ''}`
          : 'Nurse visit logged',
    });

    refresh(values.student_id);
    return ok({ id: visit.id, incidentId: visit.incident_id, parentNotified: notified });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'saveNurseVisit' });
  }
}

export async function removeNurseVisit(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('health', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('nurse_visits')
      .select('student_id')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That visit is no longer on file.');

    const { error } = await supabase.from('nurse_visits').delete().eq('id', id);
    if (error) return failedWith(error, { action: 'removeNurseVisit' });

    await recordAudit({ action: 'delete', entityType: 'nurse_visit', entityId: id, summary: 'Nurse visit deleted' });

    refresh(row.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'removeNurseVisit' });
  }
}

/* -------------------------------------------------------------------------- */
/* Immunization                                                               */
/* -------------------------------------------------------------------------- */

export async function saveImmunization(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = immunizationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('health', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('student_immunizations')
      .insert({
        school_id: session.schoolId,
        student_id: values.student_id,
        schedule_id: nullable(values.schedule_id),
        vaccine_name: values.vaccine_name,
        date_given: values.date_given,
        next_due_date: nullable(values.next_due_date),
        notes: nullable(values.notes),
        recorded_by: session.userId,
      })
      .select('id')
      .single();

    if (error || !data) return failedWith(error, { action: 'saveImmunization' });

    await recordAudit({
      action: 'create',
      entityType: 'student_immunization',
      entityId: data.id,
      summary: `Immunisation recorded — ${values.vaccine_name}`,
    });

    refresh(values.student_id);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'saveImmunization' });
  }
}

export async function removeImmunization(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('health', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_immunizations')
      .select('student_id')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That record is no longer on file.');

    const { error } = await supabase.from('student_immunizations').delete().eq('id', id);
    if (error) return failedWith(error, { action: 'removeImmunization' });

    await recordAudit({ action: 'delete', entityType: 'student_immunization', entityId: id, summary: 'Immunisation record deleted' });

    refresh(row.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'removeImmunization' });
  }
}

export async function saveImmunizationScheduleItem(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = immunizationScheduleItemSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('health', 'edit');
    const supabase = await createClient();

    const payload = {
      school_id: session.schoolId,
      vaccine_name: values.vaccine_name,
      recommended_age_months:
        values.recommended_age_months === '' || values.recommended_age_months == null
          ? null
          : values.recommended_age_months,
      sort_order: values.sort_order,
      is_active: values.is_active,
    };

    const { data, error } = values.id
      ? await supabase
          .from('immunization_schedule')
          .update(payload)
          .eq('id', values.id)
          .select('id')
          .single()
      : await supabase.from('immunization_schedule').insert(payload).select('id').single();

    if (error || !data) return failedWith(error, { action: 'saveImmunizationScheduleItem' });

    await recordAudit({
      action: values.id ? 'update' : 'create',
      entityType: 'immunization_schedule',
      entityId: data.id,
      summary: `Immunisation schedule — ${values.vaccine_name}`,
    });

    refresh();
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'saveImmunizationScheduleItem' });
  }
}

export async function removeImmunizationScheduleItem(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('health', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('immunization_schedule').delete().eq('id', id);
    if (error) return failedWith(error, { action: 'removeImmunizationScheduleItem' });

    await recordAudit({ action: 'delete', entityType: 'immunization_schedule', entityId: id, summary: 'Removed from the immunization schedule' });

    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'removeImmunizationScheduleItem' });
  }
}

/**
 * Bulk reminder for the students selected on the Immunization Due Report.
 * Sends to whichever of SMS/email the school has configured; a skipped
 * channel is reported, not treated as a failure — `lib/messaging/send.ts`
 * already writes every attempt to `message_log`.
 */
export async function sendImmunizationReminders(
  input: unknown,
): Promise<ActionResult<{ sent: number; skipped: number; failed: number }>> {
  const parsed = sendImmunizationRemindersSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('health', 'edit');
    const supabase = await createClient();

    const { data: due } = await supabase
      .from('student_immunizations')
      .select('student_id, vaccine_name, next_due_date')
      .in('student_id', parsed.data.studentIds)
      .not('next_due_date', 'is', null)
      .order('next_due_date', { ascending: true });

    const nextDueByStudent = new Map<string, { vaccine_name: string; next_due_date: string }>();
    for (const row of due ?? []) {
      if (!row.next_due_date) continue;
      if (!nextDueByStudent.has(row.student_id)) {
        nextDueByStudent.set(row.student_id, { vaccine_name: row.vaccine_name, next_due_date: row.next_due_date });
      }
    }

    const { data: students } = await supabase
      .from('students')
      .select('id, first_name, last_name, phone, guardian_phone, email')
      .in('id', parsed.data.studentIds);

    let sent = 0;
    let skipped = 0;
    let failed = 0;

    for (const student of students ?? []) {
      const upcoming = nextDueByStudent.get(student.id);
      if (!upcoming) continue;

      const name = [student.first_name, student.last_name].filter(Boolean).join(' ');
      const phone = student.guardian_phone || student.phone || null;
      const body = `${name}'s ${upcoming.vaccine_name} immunisation is due on ${upcoming.next_due_date}. Please plan a visit.`;

      const outcomes: SendOutcome[] = [
        await sendSms(
          { schoolId: session.schoolId, actorId: session.userId, purpose: 'immunization_due', entityType: 'students', entityId: student.id },
          phone,
          body,
        ),
        await sendEmail(
          { schoolId: session.schoolId, actorId: session.userId, purpose: 'immunization_due', entityType: 'students', entityId: student.id },
          student.email,
          'Immunisation due',
          `<p>${body}</p>`,
          body,
        ),
      ];

      for (const outcome of outcomes) {
        if (outcome.status === 'sent') sent += 1;
        else if (outcome.status === 'failed') failed += 1;
        else skipped += 1;
      }
    }

    await recordAudit({
      action: 'update',
      entityType: 'student_immunizations',
      summary: `Immunisation reminders sent to ${parsed.data.studentIds.length} student(s)`,
    });

    return ok({ sent, skipped, failed });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'sendImmunizationReminders' });
  }
}

/* -------------------------------------------------------------------------- */
/* Medicine stock                                                             */
/* -------------------------------------------------------------------------- */

export async function saveMedicine(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = medicineSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('health', 'edit');
    const supabase = await createClient();

    const payload = {
      school_id: session.schoolId,
      name: values.name,
      unit: nullable(values.unit),
      reorder_level: values.reorder_level,
      is_active: values.is_active,
    };

    const { data, error } = values.id
      ? await supabase.from('health_medicines').update(payload).eq('id', values.id).select('id').single()
      : await supabase.from('health_medicines').insert(payload).select('id').single();

    if (error || !data) return failedWith(error, { action: 'saveMedicine' });

    await recordAudit({
      action: values.id ? 'update' : 'create',
      entityType: 'health_medicine',
      entityId: data.id,
      summary: `Medicine ${values.id ? 'updated' : 'added'} — ${values.name}`,
    });

    refresh();
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'saveMedicine' });
  }
}

/** Every stock movement outside a nurse visit — a delivery, a recount, a write-off. */
export async function adjustMedicineStock(input: unknown): Promise<ActionResult<null>> {
  const parsed = adjustMedicineStockSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('health', 'edit');
    const supabase = await createClient();

    const { data: medicine } = await supabase
      .from('health_medicines')
      .select('id, name, stock_qty')
      .eq('id', values.id)
      .maybeSingle();

    if (!medicine) return fail('That medicine is no longer on file.');

    const nextQty = medicine.stock_qty + values.delta;
    const { error } = await supabase.from('health_medicines').update({ stock_qty: nextQty }).eq('id', medicine.id);
    if (error) return failedWith(error, { action: 'adjustMedicineStock' });

    await recordAudit({
      action: 'update',
      entityType: 'health_medicine',
      entityId: medicine.id,
      before: { stock_qty: medicine.stock_qty },
      after: { stock_qty: nextQty },
      summary: `${medicine.name} stock ${values.delta > 0 ? 'increased' : 'decreased'} — ${values.reason}`,
    });

    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'adjustMedicineStock' });
  }
}

/* -------------------------------------------------------------------------- */
/* Incident escalation (writes to student_incidents — gated on 'students')   */
/* -------------------------------------------------------------------------- */

export async function saveIncidentEscalation(input: unknown): Promise<ActionResult<null>> {
  const parsed = incidentEscalationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_incidents')
      .select('student_id')
      .eq('id', values.id)
      .maybeSingle();

    if (!row) return fail('That incident is no longer on file.');

    const { error } = await supabase
      .from('student_incidents')
      .update({
        location: nullable(values.location),
        witnesses: nullable(values.witnesses),
        hospital_name: nullable(values.hospital_name),
        transport_mode: nullable(values.transport_mode),
        accompanying_staff: nullable(values.accompanying_staff),
      })
      .eq('id', values.id);

    if (error) return failedWith(error, { action: 'saveIncidentEscalation' });

    await recordAudit({
      action: 'update',
      entityType: 'student_incidents',
      entityId: values.id,
      summary: 'Escalation details recorded',
    });

    refresh(row.student_id);
    revalidatePath(`/health/incidents/${values.id}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'saveIncidentEscalation' });
  }
}

export async function addIncidentFollowUp(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = incidentFollowUpSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('health', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('incident_follow_ups')
      .insert({
        school_id: session.schoolId,
        incident_id: values.incident_id,
        noted_on: values.noted_on,
        note: values.note,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error || !data) return failedWith(error, { action: 'addIncidentFollowUp' });

    await recordAudit({
      action: 'create',
      entityType: 'incident_follow_up',
      entityId: data.id,
      summary: 'Follow-up note added',
    });

    revalidatePath(`/health/incidents/${values.incident_id}`);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'addIncidentFollowUp' });
  }
}

/**
 * Alert the parent through whichever channels were chosen. Delivery is
 * logged by `lib/messaging/send.ts` regardless of outcome; a successful send
 * on at least one channel also marks the incident as informed today, via the
 * same `markParentsInformed` the conduct register already uses.
 */
export async function sendIncidentParentNotification(
  input: unknown,
): Promise<ActionResult<{ outcomes: SendOutcome[] }>> {
  const parsed = notifyIncidentParentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: incident } = await supabase
      .from('student_incidents')
      .select('id, student_id, category, description')
      .eq('id', values.incident_id)
      .maybeSingle();

    if (!incident) return fail('That incident is no longer on file.');

    const { data: student } = await supabase
      .from('students')
      .select('first_name, last_name, phone, guardian_phone, email')
      .eq('id', incident.student_id)
      .maybeSingle();

    if (!student) return fail('The student on this incident could not be found.');

    const name = [student.first_name, student.last_name].filter(Boolean).join(' ');
    const phone = student.guardian_phone || student.phone || null;
    const body = `${name} was involved in a ${incident.category} incident at school: ${incident.description}. Please contact the school office.`;

    const target = {
      schoolId: session.schoolId,
      actorId: session.userId,
      purpose: 'incident_alert',
      entityType: 'student_incidents',
      entityId: incident.id,
    };

    const outcomes: SendOutcome[] = [];
    if (values.channels.includes('sms')) outcomes.push(await sendSms(target, phone, body));
    if (values.channels.includes('whatsapp')) outcomes.push(await sendWhatsapp(target, phone, body));
    if (values.channels.includes('email')) {
      outcomes.push(await sendEmail(target, student.email, 'Incident notification', `<p>${body}</p>`, body));
    }

    if (outcomes.some((outcome) => outcome.status === 'sent')) {
      await markParentsInformed({ id: incident.id, informed_on: new Date().toISOString().slice(0, 10) });
    }

    await recordAudit({
      action: 'update',
      entityType: 'student_incidents',
      entityId: incident.id,
      summary: `Parent notification sent via ${values.channels.join(', ')}`,
    });

    revalidatePath(`/health/incidents/${incident.id}`);
    return ok({ outcomes });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'sendIncidentParentNotification' });
  }
}

/** Staff-entered — "Mother confirmed by phone at 3:40pm" — see 0164's header. */
export async function acknowledgeIncidentNotification(input: unknown): Promise<ActionResult<null>> {
  const parsed = acknowledgeIncidentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: incident } = await supabase
      .from('student_incidents')
      .select('id, parents_informed')
      .eq('id', values.incident_id)
      .maybeSingle();

    if (!incident) return fail('That incident is no longer on file.');
    if (!incident.parents_informed) {
      return fail('Notify the parent before recording their acknowledgement.');
    }

    const { error } = await supabase
      .from('student_incidents')
      .update({ parent_ack_at: new Date().toISOString(), parent_ack_note: values.note })
      .eq('id', incident.id);

    if (error) return failedWith(error, { action: 'acknowledgeIncidentNotification' });

    await recordAudit({
      action: 'update',
      entityType: 'student_incidents',
      entityId: incident.id,
      summary: `Parent acknowledgement recorded — ${values.note}`,
    });

    revalidatePath(`/health/incidents/${incident.id}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'acknowledgeIncidentNotification' });
  }
}

/* -------------------------------------------------------------------------- */
/* Finding the child a record is about                                        */
/* -------------------------------------------------------------------------- */

export interface HealthStudent {
  id: string;
  fullName: string;
  admissionNo: string | null;
  className: string | null;
  section: string | null;
}

/**
 * Search-as-you-type for the clinic's own forms.
 *
 * A visit, a checkup and a vaccine used to be writable only from the child's
 * own file, which is correct about where the fact belongs and wrong about where
 * the person is standing: a nurse with a child in front of them knows the name
 * and does not know the record, and asking them to find the student list, filter
 * it, open the file and then find the Health tab is four screens between a
 * scraped knee and a written line. Nothing gets written.
 *
 * So the form moved to the clinic and brought this with it. The fact still
 * lands on exactly one table, through exactly the same action — the student is
 * now an input to that form rather than an assumption behind it.
 *
 * Ten rows, active students only, gated on `view` because it answers a question
 * about the roll rather than changing anything.
 */
export async function searchStudentsForHealth(query: string): Promise<ActionResult<HealthStudent[]>> {
  try {
    const session = await requirePage('health', 'view');
    const trimmed = query.trim();
    if (trimmed.length < 2) return ok([]);

    const supabase = await createClient();
    // `%`, `,` and brackets inside a PostgREST `or` would be read as syntax
    // rather than as text.
    const clean = (value: string) => value.trim();
    const like = likeOperand(trimmed);

    /*
     * "Aadhya Nair" has to find Aadhya Nair.
     *
     * Matching the whole query against each column separately does not: the
     * child's first name is "Aadhya" and their surname is "Nair", and neither
     * column contains the string "Aadhya Nair", so the one search everybody
     * actually types returns nothing at all. Typing a full name and being told
     * no such child is on the roll is worse than no search.
     *
     * So a query with a space in it also tries first-name-then-surname as a
     * pair. PostgREST spells an AND inside an OR as `and(…)`.
     */
    const conditions = [
      `first_name.ilike.${like}`,
      `last_name.ilike.${like}`,
      `admission_no.ilike.${like}`,
    ];

    const words = clean(trimmed).split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      const first = likeOperand(words[0]);
      const rest = likeOperand(words.slice(1).join(' '));
      conditions.push(`and(first_name.ilike.${first},last_name.ilike.${rest})`);
    }

    const { data, error } = await supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('school_id', session.schoolId)
      .eq('status', 'active')
      .or(conditions.join(','))
      .order('class_name', { nullsFirst: false })
      .order('section', { nullsFirst: false })
      .order('first_name', { nullsFirst: false })
      .limit(10);

    if (error) return failedWith(error, { action: 'clean' });

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        fullName: [row.first_name, row.last_name].filter(Boolean).join(' '),
        admissionNo: row.admission_no,
        className: row.class_name,
        section: row.section,
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'clean' });
  }
}

/* -------------------------------------------------------------------------- */
/* The child's standing medical facts                                         */
/* -------------------------------------------------------------------------- */

/**
 * Fill in a child's blood group, allergies, conditions and the family doctor —
 * from the clinic, without opening the office's student form.
 *
 * ── Why this action exists ──────────────────────────────────────────────────
 * These facts were editable in exactly one place: the Medical section of the
 * student Record tab. That is a 60-field form belonging to the office, and it
 * is the wrong door for the one person who reliably learns that a child is
 * allergic to penicillin — the nurse, at the moment they are told. Every read
 * surface in this module showed the facts and then said "change them on the
 * Record tab", which is a screen the reader may not even be able to open.
 *
 * The fields are the same fields. `MEDICAL_DETAIL_KEYS` is read from the shared
 * Medical section, so this writes exactly the keys the Record tab writes, under
 * exactly the same names — there is one set of answers, reachable from two
 * doors, not two half-copies that disagree.
 *
 * ── Why the gate is `students` and not `health` ─────────────────────────────
 * Because that is what the database enforces, and an app-layer gate that is
 * looser than RLS produces a save that succeeds in the UI and writes nothing.
 * `students_update` requires `students.list` edit (or `can_access('students',
 * true)`); the facts live on the `students` row itself — `blood_group` is a
 * column and the rest are keys in `details`. Same rule this file's header
 * already states for `student_incidents`.
 *
 * So a nurse holding only the confidential `health` grant still cannot write
 * these, and the button is hidden for them rather than shown and refused. That
 * is a deliberate limit, not an oversight: widening it means letting a health
 * grant write to the student record, which is a decision for a migration and a
 * conversation, not for a dialog.
 */
export async function saveStudentMedicalFacts(input: unknown): Promise<ActionResult<null>> {
  const parsed = medicalFactsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    // Read-then-merge, never replace. `details` holds the parents, the address,
    // the previous school and twenty other answers; writing the medical keys as
    // a whole bag would silently delete every one of them.
    const { data: student, error: readError } = await supabase
      .from('students')
      .select('id, details')
      .eq('id', values.student_id)
      .eq('school_id', session.schoolId)
      .maybeSingle();

    if (readError) return failedWith(readError, { action: 'saveStudentMedicalFacts' });
    if (!student) return fail('That student is not on this school’s roll.');

    const details: DetailsBag = { ...(student.details ?? {}) };

    // A whitelist, not a spread: only keys the shared Medical section declares
    // are written, so a crafted payload cannot reach `father_name` through the
    // clinic's form. An emptied box stores '' rather than being skipped —
    // clearing an allergy that turned out to be wrong has to be possible.
    for (const key of MEDICAL_DETAIL_KEYS) {
      const value = values.details[key];
      if (value === undefined) continue;
      details[key] = value.trim();
    }

    const { error } = await supabase
      .from('students')
      .update({
        blood_group: values.blood_group?.trim() ? values.blood_group.trim() : null,
        details,
      })
      .eq('id', values.student_id)
      .eq('school_id', session.schoolId);

    if (error) return failedWith(error, { action: 'saveStudentMedicalFacts' });

    await recordAudit({
      action: 'update',
      entityType: 'students',
      entityId: values.student_id,
      summary: 'Updated the student’s medical details',
    });

    /*
     * Height and weight go to the register they belong to, not to the row above.
     *
     * One checkup per student per day, found and updated rather than appended:
     * there is no unique index on (student_id, checked_on), so opening this
     * form twice in an afternoon would otherwise leave two measurements for the
     * same date and make the growth series say a child shrank and grew back.
     * The existing row's other columns — the dental note, the vision, whoever
     * examined them — are left exactly as they are.
     */
    const height = values.height_cm === '' ? null : (values.height_cm ?? null);
    const weight = values.weight_kg === '' ? null : (values.weight_kg ?? null);

    if (height != null || weight != null) {
      const measuredOn = values.measured_on || new Date().toISOString().slice(0, 10);

      const { data: existing } = await supabase
        .from('student_health_checkups')
        .select('id')
        .eq('student_id', values.student_id)
        .eq('school_id', session.schoolId)
        .eq('checked_on', measuredOn)
        .maybeSingle();

      // Only the measurement that was actually typed is written. A blank weight
      // beside a filled height means "I measured the height", not "the weight
      // on file is wrong".
      const measurement: { height_cm?: number; weight_kg?: number } = {};
      if (height != null) measurement.height_cm = height;
      if (weight != null) measurement.weight_kg = weight;

      const { error: checkupError } = existing
        ? await supabase.from('student_health_checkups').update(measurement).eq('id', existing.id)
        : await supabase.from('student_health_checkups').insert({
            school_id: session.schoolId,
            student_id: values.student_id,
            checked_on: measuredOn,
            recorded_by: session.userId,
            ...measurement,
          });

      if (checkupError) return failedWith(checkupError, { action: 'saveStudentMedicalFacts' });

      await recordAudit({
        action: existing ? 'update' : 'create',
        entityType: 'student_health_checkup',
        entityId: existing?.id ?? values.student_id,
        summary: `Height/weight recorded for ${measuredOn}`,
      });
    }

    refresh(values.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'saveStudentMedicalFacts' });
  }
}
