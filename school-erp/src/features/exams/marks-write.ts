import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { describeError } from '@/lib/actions/result';
import { type ExamEntryMode, isNumericEntryMode } from '@/features/exams/masters-schema';
import type { ExamPresence } from '@/types/database';

/**
 * Writing activity marks — the one place marks actually land.
 *
 * Shared by the entry grid's server action and the importer's commit route, so
 * a spreadsheet and a keyboard cannot diverge on what a blank cell means, what
 * counts as over the max, or which rows get removed. Neither caller decides
 * whether marks may move: 0105's trigger refuses a write against an approved
 * batch or a locked exam whatever this file does.
 */

export interface MarkCell {
  activity_id: string;
  marks: number | null;
  presence: ExamPresence;
  /** 0192. Null on a numeric component, and on a graded one not yet keyed. */
  grade: string | null;
}

export interface MarkRowInput {
  student_id: string;
  cells: MarkCell[];
}

export interface WriteResult {
  saved: number;
  cleared: number;
}

export interface MarkContextActivity {
  id: string;
  /** Null for a top-level activity; the parent it is a component of otherwise. */
  parent_id: string | null;
  /** "Theory · Paper 1" — a leaf's name alone is ambiguous once papers repeat. */
  path: string;
  name: string;
  max_marks: number;
  serial_no: number;
  converts_to: number | null;
  calc_included: boolean;
  /** Resolved: the activity's own mode, or the subject's. 0192. */
  entry_mode: ExamEntryMode;
  /**
   * The grades this component will accept, in the scale's own order — empty on
   * a numeric component. Resolved activity → subject → school default, the
   * order 0104 established and `exam_scale_for_activity()` enforces, so the
   * dropdown a teacher sees and the grade the trigger accepts are the same set.
   */
  grades: string[];
}

/**
 * Every activity under the subject, parents included — what the entry grid
 * needs to work out a subject total the same way `exam_activity_score()` does.
 * `activities` above is the leaves alone, because those are the only things a
 * mark may be keyed against.
 */
export interface MarkContextNode {
  id: string;
  parent_id: string | null;
  /** `a3` in a custom formula is the component whose `serial_no` is 3. */
  serial_no: number;
  max_marks: number;
  converts_to: number | null;
  calc_included: boolean;
}

export interface MarkContext {
  map: {
    id: string;
    exam_id: string;
    class_id: string;
    school_id: string;
    /** The allocation this examines — carries the class, section and subject. */
    class_subject_id: string;
    entry_mode: ExamEntryMode;
  };
  activities: MarkContextActivity[];
  nodes: MarkContextNode[];
}

/** The mapping and its components, or null if the mapping is gone. */
export async function loadMarkContext(subjectMapId: string): Promise<MarkContext | null> {
  const supabase = await createClient();

  const { data: map } = await supabase
    .from('exam_subject_maps')
    .select('id, exam_id, class_id, school_id, class_subject_id, entry_mode, grade_scale_id')
    .eq('id', subjectMapId)
    .maybeSingle();

  if (!map) return null;

  const { data: activities } = await supabase
    .from('exam_activities')
    .select(
      'id, name, max_marks, serial_no, converts_to, calc_included, entry_mode, grade_scale_id, parent_id',
    )
    .eq('subject_map_id', subjectMapId)
    .order('serial_no');

  /**
   * 0194: marks live on the LEAVES. A parent's mark is the sum of its
   * components and is worked out by `exam_activity_score()`, and the database
   * refuses one keyed against it — so offering a box for Theory beside boxes
   * for its two papers would be offering a box that cannot be saved.
   */
  const hasChildren = new Set((activities ?? []).map((row) => row.parent_id).filter(Boolean));
  const leaves = (activities ?? []).filter((row) => !hasChildren.has(row.id));

  /** "Theory · Paper 1", so a column headed "Paper 1" says whose paper it is. */
  const pathOf = (row: { id: string; name: string; parent_id: string | null }) => {
    const parts = [row.name];
    let cursor = row.parent_id;
    // Depth is capped at three by 0194's guard, so this cannot run away.
    while (cursor) {
      const parent = (activities ?? []).find((candidate) => candidate.id === cursor);
      if (!parent) break;
      parts.unshift(parent.name);
      cursor = parent.parent_id;
    }
    return parts.join(' · ');
  };

  /**
   * The grades every scale in play offers, fetched once. Only the scales a
   * graded component actually resolves to are asked for — a school with eight
   * scales and a wholly numeric subject makes no extra query at all.
   */
  const graded = leaves.filter(
    (row) => !isNumericEntryMode((row.entry_mode ?? map.entry_mode) as ExamEntryMode),
  );

  /**
   * What a graded component with no scale of its own falls back to.
   *
   * 0338 made that a question with an answer above the subject: the
   * assessment's rule, then the class's, then the term's, then the school's,
   * and only then the scale marked `is_default`. `exam_grade_scale()` is the
   * same resolution the results engine uses — asking it here is what stops the
   * grid from offering A–D while the report card prints A1–E.
   */
  let defaultScaleId: string | null = null;
  if (graded.some((row) => !row.grade_scale_id) && !map.grade_scale_id) {
    const { data: resolved } = await supabase.rpc('exam_grade_scale', {
      p_exam_id: map.exam_id,
      p_class_id: map.class_id,
    });
    defaultScaleId = (resolved as string | null) ?? null;

    if (!defaultScaleId) {
      const { data: fallback } = await supabase
        .from('grade_scales')
        .select('id')
        .eq('is_default', true)
        .maybeSingle();
      defaultScaleId = fallback?.id ?? null;
    }
  }

  const scaleFor = (activityScale: string | null) =>
    activityScale ?? map.grade_scale_id ?? defaultScaleId;

  const wanted = [...new Set(graded.map((row) => scaleFor(row.grade_scale_id)).filter(Boolean))];

  const { data: bands } = wanted.length
    ? await supabase
        .from('grade_bands')
        .select('scale_id, grade, sort_order, min_percent')
        .in('scale_id', wanted as string[])
    : { data: [] };

  const gradesByScale = new Map<string, string[]>();
  for (const scaleId of wanted as string[]) {
    gradesByScale.set(
      scaleId,
      (bands ?? [])
        .filter((band) => band.scale_id === scaleId)
        // An ordinal scale orders itself by `sort_order`; a percentage one has
        // the best band at the top, which is how every grade key in the product
        // already reads.
        .sort(
          (a, b) =>
            a.sort_order - b.sort_order ||
            Number(b.min_percent ?? 0) - Number(a.min_percent ?? 0),
        )
        .map((band) => band.grade),
    );
  }

  return {
    map: { ...map, entry_mode: map.entry_mode as ExamEntryMode },
    nodes: (activities ?? []).map((row) => ({
      id: row.id,
      parent_id: row.parent_id,
      serial_no: row.serial_no,
      max_marks: Number(row.max_marks),
      converts_to: row.converts_to === null ? null : Number(row.converts_to),
      calc_included: row.calc_included,
    })),
    activities: leaves.map((row) => {
      const mode = (row.entry_mode ?? map.entry_mode) as ExamEntryMode;
      const scaleId = scaleFor(row.grade_scale_id);
      return {
        id: row.id,
        parent_id: row.parent_id,
        path: pathOf(row),
        name: row.name,
        max_marks: Number(row.max_marks),
        serial_no: row.serial_no,
        converts_to: row.converts_to === null ? null : Number(row.converts_to),
        calc_included: row.calc_included,
        entry_mode: mode,
        grades: isNumericEntryMode(mode) || !scaleId ? [] : (gradesByScale.get(scaleId) ?? []),
      };
    }),
  };
}

/**
 * Save one grid's worth of cells.
 *
 * A blank box with no flag is "not keyed yet", so it REMOVES whatever was
 * there rather than storing a nought — the same distinction 0071 drew for
 * subject marks, one level down. Everything else is upserted, which is also
 * what makes §4.2's re-import rule work: uploading a corrected file updates the
 * marks that exist instead of adding a second set.
 */
export async function writeActivityMarks(input: {
  schoolId: string;
  userId: string;
  context: MarkContext;
  rows: MarkRowInput[];
}): Promise<{ ok: true; data: WriteResult } | { ok: false; error: string }> {
  const { schoolId, userId, context, rows } = input;
  const supabase = await createClient();
  const byActivity = new Map(context.activities.map((row) => [row.id, row]));

  const keep: Record<string, unknown>[] = [];
  const clear: { activity_id: string; student_id: string }[] = [];

  for (const row of rows) {
    for (const cell of row.cells) {
      const activity = byActivity.get(cell.activity_id);
      // A cell naming an activity that is not in this subject is a stale tab,
      // not a mistake to explain. It is simply not saved.
      if (activity === undefined) continue;

      /**
       * A graded component — 0192. There is no number to hold, so the blank
       * that means "not keyed yet" is an unchosen grade rather than an empty
       * box, and everything the numeric branch says about maxima is moot.
       *
       * The grade is checked against the scale here as well as by 0192's
       * trigger. Not because the trigger might miss it, but because a save is a
       * whole class at once: the trigger would abort the batch on the first bad
       * cell with a message naming no child, and an import of forty rows would
       * fail with nothing keyed and nothing to correct.
       */
      if (!isNumericEntryMode(activity.entry_mode)) {
        if (cell.presence === 'present' && !cell.grade) {
          clear.push({ activity_id: cell.activity_id, student_id: row.student_id });
          continue;
        }

        if (cell.grade && !activity.grades.includes(cell.grade)) {
          return {
            ok: false,
            error:
              `“${cell.grade}” is not a grade on ${activity.name}’s scale. ` +
              (activity.grades.length
                ? `Use one of: ${activity.grades.join(', ')}.`
                : 'That scale has no grades yet — add them in Examination settings.'),
          };
        }

        keep.push({
          school_id: schoolId,
          activity_id: cell.activity_id,
          student_id: row.student_id,
          max_marks: activity.max_marks,
          marks_obtained: null,
          grade: cell.presence === 'present' ? cell.grade : null,
          grade_source: cell.presence === 'present' && cell.grade ? 'entered' : null,
          presence: cell.presence,
          entered_by: userId,
        });
        continue;
      }

      const max = activity.max_marks;

      if (cell.presence === 'present' && cell.marks === null) {
        clear.push({ activity_id: cell.activity_id, student_id: row.student_id });
        continue;
      }

      if (cell.presence === 'present' && cell.marks !== null && cell.marks > max) {
        return { ok: false, error: `${activity.name} is out of ${max}. ${cell.marks} is more than the paper.` };
      }

      keep.push({
        school_id: schoolId,
        activity_id: cell.activity_id,
        student_id: row.student_id,
        max_marks: max,
        marks_obtained: cell.presence === 'present' ? cell.marks : null,
        // A component keyed as a number carries no grade of its own; 0192's
        // trigger refuses one, and clearing it here is what lets a school
        // switch a component back to marks without leaving a stale grade
        // printing on the card.
        grade: null,
        grade_source: null,
        presence: cell.presence,
        entered_by: userId,
      });
    }
  }

  /**
   * What was written, read back — not counted off the payload.
   *
   * `.select()` on an upsert returns the rows that landed. A count taken from
   * the array that was SENT says "47 marks saved" whether forty-seven rows
   * moved or none did, and a PostgREST write that matches no row is a success
   * with an empty result, not an error. The same mistake has been found in
   * three other actions in this codebase; the toast is the only thing most
   * people ever see, so it is the one number that must be true.
   */
  let saved = 0;
  if (keep.length > 0) {
    const { data: written, error } = await supabase
      .from('exam_activity_marks')
      .upsert(keep as never, { onConflict: 'activity_id,student_id' })
      .select('id');
    if (error) return { ok: false, error: describeError(error) };
    saved = written?.length ?? 0;
  }

  /**
   * The blanks, in two round trips instead of N.
   *
   * ── Why not `.in(activity).in(student)` ───────────────────────────────────
   * Because it is a cross product. A grid clearing (Written, Asha) and
   * (Oral, Bhavna) would, through a pair of `in` filters, also clear
   * (Written, Bhavna) and (Oral, Asha) — marks nobody touched. That is why
   * this was a loop, and the reasoning was right.
   *
   * ── Why it need not have been a loop ──────────────────────────────────────
   * The cross product is only wrong as a DELETE. As a READ it is a superset
   * that can be narrowed exactly, in memory, to the pairs that were asked
   * for — and then deleted by primary key in one statement. Same semantics,
   * two round trips.
   *
   * Measured before this: a teacher correcting one mark on a full LKG grid
   * sent 239 sequential DELETEs to a database ~100ms away, so one keystroke
   * cost the best part of half a minute and any failure left the save half
   * done with no way to tell how far it got.
   */
  let cleared = 0;
  if (clear.length > 0) {
    const wanted = new Set(clear.map((one) => `${one.activity_id}\u0000${one.student_id}`));

    const { data: candidates, error: readError } = await supabase
      .from('exam_activity_marks')
      .select('id, activity_id, student_id')
      .in('activity_id', [...new Set(clear.map((one) => one.activity_id))])
      .in('student_id', [...new Set(clear.map((one) => one.student_id))]);
    if (readError) return { ok: false, error: describeError(readError) };

    const ids = (candidates ?? [])
      .filter((row) => wanted.has(`${row.activity_id}\u0000${row.student_id}`))
      .map((row) => row.id);

    if (ids.length > 0) {
      const { data: removed, error } = await supabase
        .from('exam_activity_marks')
        .delete()
        .in('id', ids)
        .select('id');
      if (error) return { ok: false, error: describeError(error) };
      cleared = removed?.length ?? 0;
    }
  }

  return { ok: true, data: { saved, cleared } };
}
