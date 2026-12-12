'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { selectAll } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { EXAM_ENTRY_MODES } from '@/features/exams/masters-schema';

/**
 * Saving a change to an assessment that already exists.
 *
 * ── Why this is a diff and not a rewrite ──────────────────────────────────
 * The obvious implementation of "save the table" is: delete this class's
 * subject maps, insert what the screen shows. It is much less code, and it
 * destroys every mark in the assessment — the maps cascade to their activities,
 * which cascade to `exam_activity_marks`. 0327 now refuses that outright, so
 * the shortcut does not merely lose data, it fails; but the reason to write the
 * diff is the first one.
 *
 * So each row is matched to what is already there and only what changed is
 * written:
 *
 *   * a subject on screen with no `mapId`      → insert
 *   * a subject with a `mapId`                 → update in place, keeping marks
 *   * a stored subject missing from the screen → delete, and only if unmarked
 *
 * and the same three cases for the columns inside each subject.
 *
 * ── Why deletion is checked here as well as in the database ───────────────
 * 0327's trigger is what makes it TRUE; this check is what makes it a sentence.
 * A trigger firing mid-loop aborts the statement with a message about a table,
 * after some of the other changes have already been applied. Checking first
 * means the whole save is refused before anything moves, and the message names
 * the subject.
 */

/**
 * One column, and the components it may be split into.
 *
 * Spelled out three levels deep rather than written with `z.lazy`, because
 * three is the depth 0194's `guard_exam_activity_parent` allows — "an activity,
 * its components, and their papers" — and a schema that accepted a fourth would
 * be accepting a payload the database refuses, which arrives as an exception
 * about a table halfway through a save that has already written some of the
 * rows above it. The nesting is the rule, so the nesting is the type.
 */
const columnFields = {
  /** Absent for a column being added. */
  activityId: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  name: z.string().trim().min(1, 'Name the column').max(60),
  /**
   * What it is out of.
   *
   * Sent even for a split column, where it is the sum of the components — the
   * screen derives it and `exam_sync_parent_max` derives it again on write, so
   * the two agree. It is sent rather than omitted because `max_marks` is NOT
   * NULL with a `> 0` CHECK, and the parent row has to be inserted BEFORE the
   * components that will roll up into it.
   */
  maxMarks: z.coerce.number<number>().gt(0, 'A column needs a maximum above nought').max(1000),
  minPassMarks: z
    .preprocess(
      (value) => (value === '' || value === undefined ? null : value),
      z.union([z.null(), z.coerce.number<number>().min(0).max(1000)]),
    )
    .default(null),
  convertsTo: z
    .preprocess(
      (value) => (value === '' || value === undefined ? null : value),
      z.union([z.null(), z.coerce.number<number>().gt(0).max(1000)]),
    )
    .default(null),
  entryMode: z.enum(EXAM_ENTRY_MODES).default('marks'),
  gradeScaleId: z.union([z.uuid(), z.literal(''), z.null()]).optional().default(''),
  calcIncluded: z.boolean().default(true),
};

/** Depth 3 — the bottom. Nothing may hang under it. */
const leafSchema = z.object({ ...columnFields, parts: z.tuple([]).default([]) });

/** Depth 2 — a component, which may itself be split into papers. */
const partSchema = z.object({
  ...columnFields,
  parts: z.array(leafSchema).max(12).default([]),
});

/** Depth 1 — a column of the subject. */
const columnSchema = z.object({
  ...columnFields,
  parts: z.array(partSchema).max(12).default([]),
});

type PostedColumn = z.infer<typeof columnSchema>;

/** Every column of a subject, parents and components alike, depth-first. */
function flattenColumns(
  columns: PostedColumn[],
): { column: PostedColumn; depth: number }[] {
  const out: { column: PostedColumn; depth: number }[] = [];
  const walk = (rows: PostedColumn[], depth: number) => {
    for (const row of rows) {
      out.push({ column: row, depth });
      walk((row.parts ?? []) as PostedColumn[], depth + 1);
    }
  };
  walk(columns, 1);
  return out;
}

const subjectSchema = z.object({
  /** Absent for a subject being added to the assessment. */
  mapId: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  allocationId: z.uuid(),
  countsToTotal: z.boolean().default(true),
  entryMode: z.enum(EXAM_ENTRY_MODES).default('marks'),
  gradeScaleId: z.union([z.uuid(), z.literal(''), z.null()]).optional().default(''),
  passMarks: z
    .preprocess(
      (value) => (value === '' || value === undefined ? null : value),
      z.union([z.null(), z.coerce.number<number>().min(0).max(1000)]),
    )
    .default(null),
  columns: z.array(columnSchema).min(1, 'A subject needs at least one column').max(20),
});

const editSchema = z.object({
  exam_id: z.uuid(),
  class_id: z.uuid(),
  subjects: z.array(subjectSchema).max(40),
});

export async function saveExamStructure(
  input: unknown,
): Promise<ActionResult<{ added: number; updated: number; removed: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = editSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: exam } = await supabase
      .from('exams')
      .select('id, name, status')
      .eq('id', parsed.data.exam_id)
      .maybeSingle();

    if (!exam) return fail('That assessment no longer exists.');
    if (exam.status === 'locked' || exam.status === 'published') {
      return fail(
        `This assessment is ${exam.status}, so its setup is frozen. Re-open it for marks first.`,
      );
    }

    /* ---- What is stored now ---------------------------------------------- */

    const { data: storedMaps } = await supabase
      .from('exam_subject_maps')
      .select('id, class_subject_id')
      .eq('exam_id', exam.id)
      .eq('class_id', parsed.data.class_id);

    const stored = storedMaps ?? [];
    const storedIds = new Set(stored.map((row) => row.id));

    /**
     * The payload has to be about the class it says it is about.
     *
     * ── What this refuses, and why it is worth a query ───────────────────
     * Everything below is a diff: what the screen still has is kept, and
     * every stored row it does not mention is deleted. That is only safe
     * while the screen and `class_id` agree about which class they describe.
     * When they disagreed — a stale client draft surviving a class switch —
     * not one posted map id belonged to the posted class, so the diff read as
     * "this class has nothing left" and removed the lot, then updated the
     * OTHER class's rows by id, because an update by primary key does not
     * care which class it lands on.
     *
     * `class_subject_id` deserves the same check: `class_id` is not written
     * by this action at all, it is synced from the allocation by a trigger
     * (`sync_exam_subject_map_class`), so an allocation belonging to another
     * class does not fail — it quietly files the new row under that class
     * instead, whatever `class_id` the caller passed.
     *
     * Both are impossible from the screen now (the editor is keyed on the
     * class, so switching mounts a fresh one). This is here because the cost
     * of being wrong about it is somebody's setup, and a refusal a reload
     * fixes is the cheapest possible version of that.
     */
    const strayMap = parsed.data.subjects.find(
      (subject) => subject.mapId && !storedIds.has(subject.mapId),
    );

    const posted = [...new Set(parsed.data.subjects.map((subject) => subject.allocationId))];
    const { data: ownAllocations } = posted.length
      ? await supabase
          .from('class_subjects')
          .select('id')
          .eq('class_id', parsed.data.class_id)
          .in('id', posted)
      : { data: [] as { id: string }[] };

    if (strayMap || (ownAllocations ?? []).length !== posted.length) {
      return fail(
        'This screen is showing another class’s subjects, so nothing was saved. Reload the page and make the change again.',
      );
    }

    const { data: storedActivities } = stored.length
      ? await supabase
          .from('exam_activities')
          .select('id, subject_map_id, name')
          .in('subject_map_id', stored.map((row) => row.id))
      : { data: [] as { id: string; subject_map_id: string; name: string }[] };

    /* ---- What the screen says -------------------------------------------- */

    const keptMapIds = new Set(
      parsed.data.subjects.map((subject) => subject.mapId).filter(Boolean) as string[],
    );
    /*
     * Every level of every subject.
     *
     * This set is what "the screen still has it" means, and anything stored but
     * missing from it is deleted below. Reading only the top level meant a
     * component was never in the set, so every save deleted the split — see
     * `stored-columns.ts` for the other half of that bug.
     */
    const keptActivityIds = new Set(
      parsed.data.subjects
        .flatMap((subject) =>
          flattenColumns(subject.columns).map(({ column }) => column.activityId),
        )
        .filter(Boolean) as string[],
    );

    const mapsToDelete = stored.filter((row) => !keptMapIds.has(row.id));
    const activitiesToDelete = (storedActivities ?? []).filter(
      (row) => storedIds.has(row.subject_map_id) && !keptActivityIds.has(row.id),
    );

    /* ---- Nothing that has been marked may go ------------------------------ */

    if (mapsToDelete.length > 0 || activitiesToDelete.length > 0) {
      const doomedMapIds = mapsToDelete.map((row) => row.id);
      const doomedActivityIds = activitiesToDelete.map((row) => row.id);

      /*
       * Every marked row, not the first thousand — and this is the read where
       * that matters most in the whole module.
       *
       * These two sets are what REFUSE the deletion of a column somebody has
       * already keyed marks against. One row per child per activity, so a class
       * of three hundred passes the ceiling inside one subject; the rows that
       * did not arrive are read as "nothing keyed here", the guard below lets
       * the column go, and the marks go with it. A truncation that silently
       * turns a refusal into a deletion is not a slow page, it is data loss.
       */
      const [byActivity, byPaper] = await Promise.all([
        doomedActivityIds.length || doomedMapIds.length
          ? selectAll<{ activity_id: string; subject_map_id: string }>(
              () =>
                supabase
                  .from('exam_activity_marks')
                  .select('activity_id, subject_map_id')
                  .or(
                    [
                      doomedActivityIds.length
                        ? `activity_id.in.(${doomedActivityIds.join(',')})`
                        : null,
                      doomedMapIds.length
                        ? `subject_map_id.in.(${doomedMapIds.join(',')})`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(','),
                  ),
              { label: 'exam_activity_marks/delete-guard' },
            )
          : Promise.resolve([] as { activity_id: string; subject_map_id: string }[]),
        doomedMapIds.length
          ? selectAll<{ subject_map_id: string | null }>(
              () =>
                supabase
                  .from('exam_marks')
                  .select('subject_map_id')
                  .in('subject_map_id', doomedMapIds),
              { label: 'exam_marks/delete-guard' },
            )
          : Promise.resolve([] as { subject_map_id: string | null }[]),
      ]);

      const markedActivity = new Set((byActivity ?? []).map((row) => row.activity_id));
      const markedMap = new Set([
        ...(byActivity ?? []).map((row) => row.subject_map_id),
        ...(byPaper ?? []).map((row) => row.subject_map_id).filter(Boolean),
      ]);

      const blockedColumn = activitiesToDelete.find((row) => markedActivity.has(row.id));
      if (blockedColumn) {
        return fail(
          `“${blockedColumn.name}” already has marks keyed against it, so it cannot be removed. Clear its marks on the entry screen first.`,
        );
      }

      const blockedSubject = mapsToDelete.find((row) => markedMap.has(row.id));
      if (blockedSubject) {
        return fail(
          'One of the subjects you removed already has marks in this assessment. Clear its marks on the entry screen first.',
        );
      }
    }

    /* ---- Apply ------------------------------------------------------------ */

    let added = 0;
    let updated = 0;

    /**
     * Columns first, then subjects.
     *
     * A subject map cannot be deleted while its activities exist and are
     * marked, and deleting the map cascades — so removing the columns first
     * means the cascade has nothing left to take by surprise. The order also
     * makes a partial failure land on the smaller unit.
     */
    if (activitiesToDelete.length > 0) {
      const { error } = await supabase
        .from('exam_activities')
        .delete()
        .in('id', activitiesToDelete.map((row) => row.id));
      if (error) return failed(error, { action: 'activitiesToDelete' });
    }

    if (mapsToDelete.length > 0) {
      const { error } = await supabase
        .from('exam_subject_maps')
        .delete()
        .in('id', mapsToDelete.map((row) => row.id));
      if (error) return failed(error, { action: 'activitiesToDelete' });
    }

    for (const [index, subject] of parsed.data.subjects.entries()) {
      let mapId = subject.mapId || null;

      const mapValues = {
        counts_to_total: subject.countsToTotal,
        entry_mode: subject.entryMode,
        grade_scale_id: subject.gradeScaleId || null,
        pass_marks: subject.passMarks,
        sort_order: index,
      };

      if (mapId) {
        const { error } = await supabase
          .from('exam_subject_maps')
          .update(mapValues)
          .eq('id', mapId);
        if (error) return failed(error, { action: 'activitiesToDelete' });
        updated += 1;
      } else {
        const { data, error } = await supabase
          .from('exam_subject_maps')
          .insert({
            ...mapValues,
            school_id: session.schoolId,
            exam_id: exam.id,
            class_subject_id: subject.allocationId,
            calc_method: 'sum',
          })
          .select('id')
          .single();

        if (error) {
          return error.code === '23505'
            ? fail('That subject is already in this assessment.')
            : failed(error, { action: 'activitiesToDelete' });
        }
        mapId = data.id;
        added += 1;
      }

      /**
       * One level at a time, parents before their components.
       *
       * A component carries `parent_id`, and a component of a column being
       * ADDED has no parent id to carry until its parent has been inserted. So
       * the walk is depth-first and the parent's row id — the stored one, or
       * the one the insert returns — is what the recursion passes down.
       */
      const writeLevel = async (
        columns: PostedColumn[],
        parentId: string | null,
      ): Promise<ActionResult<never> | null> => {
        for (const [position, column] of columns.entries()) {
          const columnValues = {
            name: column.name,
            /**
             * Renumbered from the screen's order, and pushed clear of the
             * existing numbers first. `serial_no` is unique per subject at the
             * top level and per parent below it, so swapping two rows one at a
             * time is refused by the index halfway through — the same trap 0199
             * solved for the reorder RPC.
             */
            serial_no: position + 1 + 1000,
            max_marks: column.maxMarks,
            min_pass_marks: column.minPassMarks,
            converts_to: column.convertsTo,
            entry_mode: column.entryMode,
            grade_scale_id: column.gradeScaleId || null,
            calc_included: column.calcIncluded,
            parent_id: parentId,
          };

          let activityId = column.activityId || null;

          if (activityId) {
            const { error } = await supabase
              .from('exam_activities')
              .update(columnValues)
              .eq('id', activityId);
            if (error) return failed(error, { action: 'writeLevel' });
          } else {
            const { data, error } = await supabase
              .from('exam_activities')
              .insert({ ...columnValues, school_id: session.schoolId, subject_map_id: mapId })
              .select('id')
              .single();
            if (error) return failed(error, { action: 'writeLevel' });
            activityId = data.id;
          }

          const parts = (column.parts ?? []) as PostedColumn[];
          if (parts.length > 0) {
            const problem = await writeLevel(parts, activityId);
            if (problem) return problem;
          }
        }
        return null;
      };

      const wrote = await writeLevel(subject.columns as PostedColumn[], null);
      if (wrote) return wrote;

      /*
       * Second pass: bring the serials back down now every row is out of the
       * way. Per LEVEL, because that is how the two unique indexes 0194 added
       * are scoped — `(subject_map_id, serial_no) where parent_id is null` and
       * `(parent_id, serial_no)`. Renumbering the whole subject in one sequence
       * gave a component the number a sibling of its parent already held.
       */
      const { data: mine } = await supabase
        .from('exam_activities')
        .select('id, parent_id')
        .eq('subject_map_id', mapId)
        .order('serial_no');

      const byParent = new Map<string | null, { id: string }[]>();
      for (const row of mine ?? []) {
        const bucket = byParent.get(row.parent_id);
        if (bucket) bucket.push({ id: row.id });
        else byParent.set(row.parent_id, [{ id: row.id }]);
      }

      for (const siblings of byParent.values()) {
        for (const [position, row] of siblings.entries()) {
          const { error } = await supabase
            .from('exam_activities')
            .update({ serial_no: position + 1 })
            .eq('id', row.id);
          if (error) return failed(error, { action: 'parts' });
        }
      }
    }

    await recordAudit({
      action: 'update',
      entityType: 'exam',
      entityId: exam.id,
      summary: `${exam.name} setup edited — ${added} subject(s) added, ${updated} changed, ${
        mapsToDelete.length
      } removed`,
    });

    revalidatePath('/exams');
    revalidatePath(`/exams/${exam.id}`);
    revalidatePath(`/exams/${exam.id}/build`);
    revalidatePath(`/exams/${exam.id}/setup`);

    return ok({ added, updated, removed: mapsToDelete.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'parts' });
  }
}
