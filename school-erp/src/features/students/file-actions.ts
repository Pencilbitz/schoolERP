'use server';

import { revalidatePath } from 'next/cache';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { autoNotifyIncidentParent, warrantsAutoNotification } from '@/features/health/notify-incident';
import {
  healthCheckupSchema,
  incidentSchema,
  studentDocumentSchema,
  studentNoteSchema,
  studentPhotoSchema,
} from '@/features/students/schema';

/**
 * The student's file — the four registers 0102 added, plus the photograph.
 *
 * Kept out of `actions.ts` because that file is already a thousand lines of
 * the record, the exits and the certificates. These are their own concern and
 * share one thing: they are all writes about a child that are not writes to
 * the child's row.
 *
 * Every one of them gates on `students` with `edit`, which is the same grant
 * the record form needs. See 0102 §5 for why health and conduct do not have
 * grants of their own yet.
 */

/** Blank strings from a form become NULL. A date column will not take ''. */
function nullable(value: string | number | null | undefined): string | number | null {
  if (value === '' || value === undefined) return null;
  return value;
}

function refresh(studentId: string) {
  revalidatePath(`/students/${studentId}`);
}

/* -------------------------------------------------------------------------- */
/* The photograph                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Set (or clear) a child's photograph.
 *
 * `students.photo_url` has been read by the ID card, the roll, the fee counter
 * and the letters picker since 0004 and written by nothing — so every card
 * this product printed carried an empty box. This is the write.
 *
 * The upload itself happens in the browser against the `student-docs` bucket,
 * for the same reason the staff form does it that way: a file crossing a
 * server action is a base64 payload in a POST body, and a 4 MB photograph is
 * a 5.5 MB request that Next's default body limit refuses.
 */
export async function setStudentPhoto(input: unknown): Promise<ActionResult<null>> {
  const parsed = studentPhotoSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('students')
      .update({ photo_url: parsed.data.photo_url })
      .eq('id', parsed.data.student_id);

    if (error) return failed(error, { action: 'setStudentPhoto' });

    refresh(parsed.data.student_id);
    // The roll and the ID card sheet both show the photograph.
    revalidatePath('/students');
    revalidatePath('/students/id-cards');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setStudentPhoto' });
  }
}

/* -------------------------------------------------------------------------- */
/* Documents                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * File a document against a child, or update the one already there.
 *
 * Upserted on `(student_id, name)` — the same key 0102 made unique — so
 * re-scanning a smudged birth certificate replaces it rather than leaving two
 * rows and a question about which is current.
 */
export async function saveStudentDocument(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = studentDocumentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('student_documents')
      .upsert(
        {
          school_id: session.schoolId,
          student_id: parsed.data.student_id,
          document_id: parsed.data.document_id || null,
          name: parsed.data.name,
          status: parsed.data.status,
          file_url: nullable(parsed.data.file_url) as string | null,
          issued_on: nullable(parsed.data.issued_on) as string | null,
          expires_on: nullable(parsed.data.expires_on) as string | null,
          note: nullable(parsed.data.note) as string | null,
          uploaded_by: session.userId,
        },
        { onConflict: 'student_id,name' },
      )
      .select('id')
      .single();

    if (error) return failed(error, { action: 'saveStudentDocument' });

    refresh(parsed.data.student_id);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveStudentDocument' });
  }
}

export async function removeStudentDocument(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    // Read the owner first so the right record can be revalidated — and so a
    // row already gone reports itself rather than reporting a silent success.
    const { data: row } = await supabase
      .from('student_documents')
      .select('student_id')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That document is no longer on file.');

    const { error } = await supabase.from('student_documents').delete().eq('id', id);
    if (error) return failed(error, { action: 'removeStudentDocument' });

    refresh(row.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeStudentDocument' });
  }
}

/* -------------------------------------------------------------------------- */
/* Health                                                                     */
/* -------------------------------------------------------------------------- */

export async function saveHealthCheckup(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = healthCheckupSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('student_health_checkups')
      .insert({
        school_id: session.schoolId,
        student_id: parsed.data.student_id,
        checked_on: parsed.data.checked_on,
        height_cm: nullable(parsed.data.height_cm) as number | null,
        weight_kg: nullable(parsed.data.weight_kg) as number | null,
        vision_left: nullable(parsed.data.vision_left) as string | null,
        vision_right: nullable(parsed.data.vision_right) as string | null,
        dental: nullable(parsed.data.dental) as string | null,
        ear_nose_throat: nullable(parsed.data.ear_nose_throat) as string | null,
        bp: nullable(parsed.data.bp) as string | null,
        pulse: nullable(parsed.data.pulse) as number | null,
        remarks: nullable(parsed.data.remarks) as string | null,
        examined_by: nullable(parsed.data.examined_by) as string | null,
        hearing_left: nullable(parsed.data.hearing_left) as string | null,
        hearing_right: nullable(parsed.data.hearing_right) as string | null,
        uses_glasses: parsed.data.uses_glasses,
        uses_hearing_aid: parsed.data.uses_hearing_aid,
        recorded_by: session.userId,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'saveHealthCheckup' });

    refresh(parsed.data.student_id);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveHealthCheckup' });
  }
}

export async function removeHealthCheckup(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_health_checkups')
      .select('student_id')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That checkup is no longer on file.');

    const { error } = await supabase.from('student_health_checkups').delete().eq('id', id);
    if (error) return failed(error, { action: 'removeHealthCheckup' });

    refresh(row.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeHealthCheckup' });
  }
}

/* -------------------------------------------------------------------------- */
/* Conduct                                                                    */
/* -------------------------------------------------------------------------- */

export async function saveIncident(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = incidentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('student_incidents')
      .insert({
        school_id: session.schoolId,
        student_id: parsed.data.student_id,
        occurred_on: parsed.data.occurred_on,
        category: parsed.data.category,
        severity: parsed.data.severity,
        description: parsed.data.description,
        action_taken: nullable(parsed.data.action_taken) as string | null,
        reported_by: nullable(parsed.data.reported_by) as string | null,
        parents_informed: parsed.data.parents_informed,
        informed_on: nullable(parsed.data.informed_on) as string | null,
        status: parsed.data.status,
        resolved_on: nullable(parsed.data.resolved_on) as string | null,
        resolution: nullable(parsed.data.resolution) as string | null,
        recorded_by: session.userId,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'saveIncident' });

    // Automatic, not staff-triggered — a Major or Serious entry alerts the
    // family the moment it's saved, exactly like a nurse-visit escalation
    // does. Skipped only when the form itself already said the family knows
    // (parents_informed checked at entry), since that is the honest case
    // where an outbound alert would tell someone something they were just
    // told belongs on the record, not that it's new.
    if (warrantsAutoNotification(parsed.data.severity) && !parsed.data.parents_informed) {
      await autoNotifyIncidentParent(supabase, {
        schoolId: session.schoolId,
        actorId: session.userId,
        incidentId: data.id,
        studentId: parsed.data.student_id,
        category: parsed.data.category,
        description: parsed.data.description,
      });
    }

    refresh(parsed.data.student_id);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveIncident' });
  }
}

/**
 * Close an incident.
 *
 * Separate from `saveIncident` because it is a different act: recording what
 * happened and recording that it is finished are done by different people, at
 * different times, and the second must not be able to quietly rewrite the
 * first. Only the three resolution columns move.
 */
export async function resolveIncident(input: {
  id: string;
  resolution: string;
  resolved_on: string;
}): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_incidents')
      .select('student_id, status')
      .eq('id', input.id)
      .maybeSingle();

    if (!row) return fail('That incident is no longer on file.');
    if (row.status === 'resolved') return fail('That incident is already closed.');

    const { error } = await supabase
      .from('student_incidents')
      .update({
        status: 'resolved',
        resolved_on: input.resolved_on || null,
        resolution: input.resolution.trim() || null,
      })
      .eq('id', input.id);

    if (error) return failed(error, { action: 'resolveIncident' });

    refresh(row.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'resolveIncident' });
  }
}

/**
 * Record that the family was told, and on what day.
 *
 * The question a school is asked six months later is not "did somebody ring
 * them" but "when", and a memory is not an answer.
 */
export async function markParentsInformed(input: {
  id: string;
  informed_on: string;
}): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_incidents')
      .select('student_id')
      .eq('id', input.id)
      .maybeSingle();

    if (!row) return fail('That incident is no longer on file.');

    const { error } = await supabase
      .from('student_incidents')
      // Both together: `student_incidents_informed_ck` refuses a date without
      // the fact it dates, and it is right to.
      .update({ parents_informed: true, informed_on: input.informed_on || null })
      .eq('id', input.id);

    if (error) return failed(error, { action: 'markParentsInformed' });

    refresh(row.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'markParentsInformed' });
  }
}

export async function removeIncident(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_incidents')
      .select('student_id')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That incident is no longer on file.');

    const { error } = await supabase.from('student_incidents').delete().eq('id', id);
    if (error) return failed(error, { action: 'removeIncident' });

    refresh(row.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeIncident' });
  }
}

/* -------------------------------------------------------------------------- */
/* Notes                                                                      */
/* -------------------------------------------------------------------------- */

export async function saveStudentNote(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = studentNoteSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('student_notes')
      .insert({
        school_id: session.schoolId,
        student_id: parsed.data.student_id,
        noted_on: parsed.data.noted_on,
        category: parsed.data.category,
        body: parsed.data.body,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'saveStudentNote' });

    refresh(parsed.data.student_id);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveStudentNote' });
  }
}

export async function removeStudentNote(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('student_notes')
      .select('student_id')
      .eq('id', id)
      .maybeSingle();

    if (!row) return fail('That note is no longer on file.');

    const { error } = await supabase.from('student_notes').delete().eq('id', id);
    if (error) return failed(error, { action: 'removeStudentNote' });

    refresh(row.student_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeStudentNote' });
  }
}
