'use server';

import { revalidatePath } from 'next/cache';

import {
  examTimetableSchema,
  examTimetableVisibilitySchema,
} from '@/features/exams/timetable-schema';
import { describeError, fail, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * The date sheet's one write — 0579.
 *
 * The screen never says WHICH papers an assessment has; the structure does
 * (`exam_subject_maps`). This action therefore refuses any slot whose map is
 * not a row of the named assessment and class, upserts the dated ones,
 * deletes the cleared ones — and then writes the sheet's span back onto the
 * STRUCTURE: `exams.starts_on / ends_on` become the first and last paper, so
 * the assessment row every other screen reads carries the dates the sheet
 * decided.
 */

const PATHS = ['/exams', '/exams/timetable', '/parent/exams'];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

export async function saveExamTimetable(input: unknown): Promise<ActionResult<{ scheduled: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = examTimetableSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);
    const values = parsed.data;

    const supabase = await createClient();

    /* The structure decides which papers exist — refuse anything outside it. */
    const { data: maps, error: mapsError } = await supabase
      .from('exam_subject_maps')
      .select('id, class_id')
      .eq('exam_id', values.exam_id)
      .eq('class_id', values.class_id);
    if (mapsError) return fail(describeError(mapsError));

    const known = new Set((maps ?? []).map((row) => row.id));
    const unknown = values.slots.find((slot) => !known.has(slot.map_id));
    if (unknown) {
      return fail(
        'A paper on this sheet is not in the assessment’s structure any more — reload and try again.',
      );
    }

    const dated = values.slots.filter((slot) => slot.exam_date);
    const cleared = values.slots.filter((slot) => !slot.exam_date);

    if (dated.length) {
      const { error } = await supabase.from('exam_timetable_slots').upsert(
        dated.map((slot) => ({
          school_id: session.schoolId,
          exam_subject_map_id: slot.map_id,
          exam_id: values.exam_id,
          class_id: values.class_id,
          /* `dated` is the date-holding half of the split above. */
          exam_date: slot.exam_date as string,
          starts_at: slot.starts_at,
          ends_at: slot.ends_at,
          created_by: session.userId,
        })),
        { onConflict: 'exam_subject_map_id' },
      );
      if (error) return fail(describeError(error));
    }

    if (cleared.length) {
      const { error } = await supabase
        .from('exam_timetable_slots')
        .delete()
        .in(
          'exam_subject_map_id',
          cleared.map((slot) => slot.map_id),
        );
      if (error) return fail(describeError(error));
    }

    /*
      The sheet's span becomes the structure's dates. All classes of the
      assessment count — Class V ending Friday must not shrink the window
      Class III sits till Saturday.
    */
    const { data: span } = await supabase
      .from('exam_timetable_slots')
      .select('exam_date')
      .eq('exam_id', values.exam_id)
      .order('exam_date');
    const dates = (span ?? []).map((row) => row.exam_date);
    if (dates.length) {
      await supabase
        .from('exams')
        .update({ starts_on: dates[0], ends_on: dates[dates.length - 1] })
        .eq('id', values.exam_id);
    }

    await recordAudit({
      action: 'update',
      entityType: 'exam',
      entityId: values.exam_id,
      summary: `date sheet — ${dated.length} paper${dated.length === 1 ? '' : 's'} scheduled`,
    });

    refresh();
    return ok({ scheduled: dated.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}

/**
 * Show a class's date sheet to its families, or take it back — 0628.
 *
 * A sheet is an announcement, and saving it is not announcing it: a clerk
 * filling Monday's papers in on Friday afternoon should not have told four
 * hundred families anything yet. So visibility is its own decision, one row
 * per (assessment, class) in `exam_timetable_releases`, and the family's door
 * (`my_exam_timetable()`) reads that row.
 *
 * Showing a class with no dated paper is refused rather than recorded — a
 * family opening an empty timetable reads it as "no exams", which is a
 * different and wrong message. Several classes at once skip the empty ones
 * and say which. Releasing an already-released class keeps its first date:
 * the family was told then, not now.
 */
export async function setExamTimetableVisibility(
  input: unknown,
): Promise<ActionResult<{ changed: number; skipped: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = examTimetableVisibilitySchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);
    const { exam_id: examId, class_ids: classIds, visible } = parsed.data;

    const supabase = await createClient();

    if (!visible) {
      const { error } = await supabase
        .from('exam_timetable_releases')
        .delete()
        .eq('exam_id', examId)
        .in('class_id', classIds);
      if (error) return fail(describeError(error));

      await recordAudit({
        action: 'update',
        entityType: 'exam',
        entityId: examId,
        summary: `date sheet withdrawn from parents — ${classIds.length} class${classIds.length === 1 ? '' : 'es'}`,
      });
      refresh();
      return ok({ changed: classIds.length, skipped: 0 });
    }

    /* Only a class with at least one dated paper has anything to announce. */
    const { data: dated, error: datedError } = await supabase
      .from('exam_timetable_slots')
      .select('class_id')
      .eq('exam_id', examId)
      .in('class_id', classIds);
    if (datedError) return fail(describeError(datedError));

    const ready = [...new Set((dated ?? []).map((row) => row.class_id))];
    if (ready.length === 0) {
      return fail(
        classIds.length === 1
          ? 'Give at least one paper a date and save the sheet before showing it to parents.'
          : 'None of these classes has a dated paper yet — schedule and save a sheet first.',
      );
    }

    const { error } = await supabase.from('exam_timetable_releases').upsert(
      ready.map((classId) => ({
        school_id: session.schoolId,
        exam_id: examId,
        class_id: classId,
        released_by: session.userId,
      })),
      { onConflict: 'exam_id,class_id', ignoreDuplicates: true },
    );
    if (error) return fail(describeError(error));

    await recordAudit({
      action: 'update',
      entityType: 'exam',
      entityId: examId,
      summary: `date sheet shown to parents — ${ready.length} class${ready.length === 1 ? '' : 'es'}`,
    });

    refresh();
    return ok({ changed: ready.length, skipped: classIds.length - ready.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}
