'use server';

import { revalidatePath } from 'next/cache';

import {
  describeError,
  fail,
  invalid,
  isRedirectError,
  ok,
  refusal,
  type ActionResult,
} from '@/lib/actions/result';
import { getAcademicYear } from '@/lib/academic-year';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  activityNodeSchema,
  assessmentNodeSchema,
  nodeGroupSchema,
  rubricNodeSchema,
  subjectCalcSchema,
  subjectNodeSchema,
  termNodeSchema,
  totalMethodSchema,
} from '@/features/exams/hierarchy-schema';

/**
 * Every write the hierarchy canvas makes, one function per level.
 *
 * ── Why these are not folded into `masters-actions.ts` ────────────────────
 * A masters action writes one table from one form. Two of these write two, and
 * they have to: 0372 put the examination module's opinion of a term on
 * `exam_term_configs` precisely so `terms` could stay an academic master, and
 * the person filling the panel in should not have to know that "Name" and
 * "Show a hyphen for absentees" land in different places. Doing the pairing
 * here means the form posts one shape and either both rows move or neither
 * does — see the ordering note on `saveTermNode`.
 *
 * ── What is deliberately NOT here ─────────────────────────────────────────
 * Deleting a subject map, deleting an activity and reordering subjects already
 * exist in `masters-actions.ts` and are used by three screens. The canvas calls
 * those. A second delete that skipped 0327's marked-row guard would be a way to
 * lose a teacher's marks from a screen that looks like a diagram.
 */

const PATHS = ['/exams', '/exams/hierarchy', '/settings/exams'];

const revalidate = () => {
  for (const path of PATHS) revalidatePath(path);
};

/* -------------------------------------------------------------------------- */
/* Term                                                                       */
/* -------------------------------------------------------------------------- */

export async function saveTermNode(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = termNodeSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;
    const session = await requirePage('exams', 'edit');

    /**
     * The academic row first, the examination row second.
     *
     * If the first fails nothing has moved. If the SECOND fails the term has a
     * new name and no new settings, which is a state a person can see on the
     * screen and fix by pressing Save again. The other order leaves settings
     * describing a term under its old name, which looks correct and is not.
     */
    const { error: termError } = await supabase
      .from('terms')
      .update({
        name: values.name,
        code: values.short_name,
        start_date: values.start_date,
        end_date: values.end_date,
        weightage: values.weightage,
        sort_order: values.sort_order,
      })
      .eq('id', values.id);
    if (termError) return refusal(termError, describeError(termError), { action: 'saveTermNode' });

    const config = {
      school_id: session.schoolId,
      term_id: values.id,
      /* The toggle is the statement, not the boxes: turning it off clears the
         window so a later "on" does not silently resurrect last year's dates. */
      attendance_starts_on: values.attendance_differs ? values.attendance_starts_on : null,
      attendance_ends_on: values.attendance_differs ? values.attendance_ends_on : null,
      is_mandatory: values.is_mandatory,
      hyphen_for_absentees: values.hyphen_for_absentees,
      max_marks: values.max_marks,
      cut_off_percent: values.cut_off_percent,
      grade_scale_id: values.grade_scale_id,
      updated_at: new Date().toISOString(),
    };

    const { error: configError } = await supabase
      .from('exam_term_configs')
      .upsert(config, { onConflict: 'term_id' });
    if (configError) return refusal(configError, describeError(configError), { action: 'saveTermNode' });

    await recordAudit({
      action: 'update',
      entityType: 'exam',
      entityId: values.id,
      summary: `${values.name} — term settings`,
    });

    revalidate();
    return ok({ id: values.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveTermNode' });
  }
}

/* -------------------------------------------------------------------------- */
/* Assessment                                                                 */
/* -------------------------------------------------------------------------- */

export async function saveAssessmentNode(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = assessmentNodeSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;

    /**
     * Where it is being filed — asked only when the assessment is NEW.
     *
     * ── Why this is here at all ───────────────────────────────────────────
     * `/exams/new` has asked these three questions since it was written
     * (`checkPlacement` in `create-actions.ts`): does the term belong to this
     * year, is it still open, and do the dates fall inside it. This action is
     * the OTHER door into the same table — the hierarchy canvas's "Add
     * assessment" — and it asked none of them. So a term the school had closed
     * refused an assessment from one screen and accepted it from the other,
     * and the row that got in was counted by nothing, which is the whole
     * reason 0126's switch exists.
     *
     * Only on create. An assessment that is already under a closed term has to
     * stay correctable — refusing the edit would strand it with whatever was
     * typed the day the term was open.
     */
    if (!values.id) {
      const { data: term } = await supabase
        .from('terms')
        .select('name, start_date, end_date, is_active, academic_session_id')
        .eq('id', values.term_id)
        .maybeSingle();

      if (!term) return fail('That term no longer exists.', { term_id: ['Pick a term'] });

      const year = await getAcademicYear();
      if (year.selected && term.academic_session_id !== year.selected.id) {
        return fail('That term belongs to another academic year.', {
          term_id: ['Not a term of this year'],
        });
      }
      if (!term.is_active) {
        return fail(`${term.name} has been closed, so nothing new can be filed under it.`, {
          term_id: ['This term is closed'],
        });
      }
      if (term.start_date && values.starts_on && values.starts_on < term.start_date) {
        return fail(`${term.name} does not start until ${term.start_date}.`, {
          starts_on: ['Before the term begins'],
        });
      }
      const lastDay = values.ends_on ?? values.starts_on;
      if (term.end_date && lastDay && lastDay > term.end_date) {
        return fail(`${term.name} is over by ${term.end_date}.`, {
          ends_on: ['After the term ends'],
        });
      }
    }

    /**
     * The sequence is unique per TERM in the school's reading of it, and the
     * canvas prints it on the card. Two cards with a 2 on them is not a
     * database error — nothing constrains it — but it is a diagram that lies,
     * so it is refused here with the name of the thing already holding it.
     *
     * Both tables, not just `exams`. A combined column is drawn in the SAME
     * lane as the assessments it reads, from the same `sort_order`, and this
     * check used to look at one of the two — so DEMO's Term I shipped with two
     * cards numbered 1 and two numbered 2. Whichever door you come in by, the
     * number is checked against everything the lane will draw.
     */
    const [{ data: clash }, { data: groupClash }] = await Promise.all([
      supabase
        .from('exams')
        .select('id, name')
        .eq('term_id', values.term_id)
        .eq('sort_order', values.sort_order)
        .limit(2),
      supabase
        .from('exam_assessment_groups')
        .select('id, name')
        .eq('term_id', values.term_id)
        .eq('sort_order', values.sort_order)
        .limit(1),
    ]);

    const taken =
      (clash ?? []).find((row) => row.id !== values.id) ?? (groupClash ?? [])[0];
    if (taken && values.sort_order > 0) {
      return fail(`“${taken.name}” is already number ${values.sort_order} in this term.`, {
        sort_order: ['Already taken'],
      });
    }

    const row = {
      term_id: values.term_id,
      name: values.name,
      code: values.short_name,
      starts_on: values.starts_on,
      ends_on: values.ends_on,
      sort_order: values.sort_order,
      scholastic_type: values.scholastic_type,
      /* 0104's column, read as the Summative switch. A second boolean saying
         the same thing would be two places to read and one to forget. */
      assessment_type: values.is_summative ? ('summative' as const) : ('formative' as const),
      is_mandatory: values.is_mandatory,
      default_grade_scale_id: values.grade_scale_id,
      max_marks: values.max_marks,
      cut_off_percent: values.cut_off_percent,
      hyphen_for_absentees: values.hyphen_for_absentees,
      weightage: values.weightage,
    };

    let examId = values.id || null;

    if (examId) {
      const { error } = await supabase.from('exams').update(row).eq('id', examId);
      if (error) return refusal(error, describeError(error), { action: 'saveAssessmentNode' });
    } else {
      const year = await getAcademicYear();
      if (!year.selected) return fail('There is no academic year to create this in.');

      const { data, error } = await supabase
        .from('exams')
        .insert({
          ...row,
          school_id: session.schoolId,
          academic_session_id: year.selected.id,
          created_by: session.userId,
        })
        .select('id')
        .single();
      if (error) return refusal(error, describeError(error), { action: 'saveAssessmentNode' });
      examId = data.id;
    }

    /**
     * "Use the same grade system for all below levels."
     *
     * Written as two updates rather than a cascade in the database, because it
     * is an ACT the person asked for once, not a rule: a subject changed
     * afterwards must keep its own answer, which a trigger could not tell from
     * the cascade that set it.
     */
    if (values.cascade_grade_scale && values.grade_scale_id) {
      const { data: maps } = await supabase
        .from('exam_subject_maps')
        .select('id')
        .eq('exam_id', examId);

      const mapIds = (maps ?? []).map((map) => map.id);
      if (mapIds.length > 0) {
        await supabase
          .from('exam_subject_maps')
          .update({ grade_scale_id: values.grade_scale_id })
          .in('id', mapIds);
        await supabase
          .from('exam_activities')
          .update({ grade_scale_id: values.grade_scale_id })
          .in('subject_map_id', mapIds);
      }
    }

    await recordAudit({
      action: values.id ? 'update' : 'create',
      entityType: 'exam',
      entityId: examId as string,
      summary: `${values.name} — ${values.scholastic_type === 'co_scholastic' ? 'co-scholastic' : 'scholastic'}${values.is_mandatory ? ', mandatory to pass' : ''}`,
    });

    revalidate();
    return ok({ id: examId as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveAssessmentNode' });
  }
}

/* -------------------------------------------------------------------------- */
/* Subject                                                                    */
/* -------------------------------------------------------------------------- */

export async function saveSubjectNode(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = subjectNodeSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;

    const { error } = await supabase
      .from('exam_subject_maps')
      .update({
        calc_method: values.calc_method,
        best_of_n: values.calc_method === 'best_of' ? values.best_of_n : null,
        sort_order: values.sort_order,
        entry_mode: values.entry_mode,
        grade_scale_id: values.grade_scale_id,
        max_marks: values.max_marks,
        pass_marks: values.pass_marks,
        cut_off_percent: values.cut_off_percent,
        is_mandatory: values.is_mandatory,
        add_distinction: values.add_distinction,
        hyphen_for_absentees: values.hyphen_for_absentees,
        counts_to_total: values.counts_to_total,
      })
      .eq('id', values.id);
    if (error) return refusal(error, describeError(error), { action: 'saveSubjectNode' });

    await recordAudit({
      action: 'update',
      entityType: 'exam',
      entityId: values.id,
      summary: `Subject settings — out of ${values.max_marks ?? 'the class allocation'}`,
    });

    revalidate();
    return ok({ id: values.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveSubjectNode' });
  }
}

/* -------------------------------------------------------------------------- */
/* Sub activity                                                               */
/* -------------------------------------------------------------------------- */

export async function saveActivityNode(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = activityNodeSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;

    const row = {
      subject_map_id: values.subject_map_id,
      parent_id: values.parent_id,
      name: values.name,
      serial_no: values.serial_no,
      max_marks: values.max_marks,
      min_pass_marks: values.min_pass_marks,
      converts_to: values.converts_to,
      grade_scale_id: values.grade_scale_id,
      entry_mode: values.entry_mode,
      calc_included: values.calc_included,
      is_mandatory: values.is_mandatory,
      cut_off_percent: values.cut_off_percent,
    };

    let activityId = values.id || null;

    if (activityId) {
      const { error } = await supabase.from('exam_activities').update(row).eq('id', activityId);
      if (error) return fail(describeActivityError(error));
    } else {
      const { data, error } = await supabase
        .from('exam_activities')
        .insert({ ...row, school_id: session.schoolId })
        .select('id')
        .single();
      if (error) return fail(describeActivityError(error));
      activityId = data.id;
    }

    await recordAudit({
      action: values.id ? 'update' : 'create',
      entityType: 'exam',
      entityId: activityId as string,
      summary: `${values.name} — out of ${values.max_marks}`,
    });

    revalidate();
    return ok({ id: activityId as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveActivityNode' });
  }
}

/* -------------------------------------------------------------------------- */
/* Rubric                                                                     */
/* -------------------------------------------------------------------------- */

export async function saveRubricNode(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = rubricNodeSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;
    const row = {
      activity_id: values.activity_id,
      name: values.name,
      serial_no: values.serial_no,
    };

    let rubricId = values.id || null;

    if (rubricId) {
      const { error } = await supabase.from('exam_rubrics').update(row).eq('id', rubricId);
      if (error) return fail(describeRubricError(error));
    } else {
      const { data, error } = await supabase
        .from('exam_rubrics')
        .insert({ ...row, school_id: session.schoolId })
        .select('id')
        .single();
      if (error) return fail(describeRubricError(error));
      rubricId = data.id;
    }

    revalidate();
    return ok({ id: rubricId as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveRubricNode' });
  }
}

export async function deleteRubricNode(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    /* A rubric that has been graded takes a teacher's judgement with it. The
       grades cascade at the database level, so the check has to be here. */
    const { data: graded } = await supabase
      .from('exam_rubric_grades')
      .select('id')
      .eq('rubric_id', id)
      .limit(1);

    if ((graded ?? []).length > 0) {
      return fail('That statement has already been graded, so it cannot be removed.');
    }

    const { error } = await supabase.from('exam_rubrics').delete().eq('id', id);
    if (error) return refusal(error, describeError(error), { action: 'deleteRubricNode' });

    revalidate();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'deleteRubricNode' });
  }
}

/**
 * Which of a class's subjects an assessment does not yet examine.
 *
 * ── Why this is a round trip and not read off the tree ────────────────────
 * The canvas holds `allocations` — every subject the class takes — and
 * `subjects`, the maps of whichever assessment is OPEN. The card menu can be
 * opened on any card in the lane, including one that is not open, and
 * subtracting the open assessment's maps from the class's allocations would
 * have offered a list that was right only for one card in five and silently
 * wrong for the rest. One query answers it for the card actually asked about.
 */
export async function loadImportCandidates(input: {
  examId: string;
  classId: string;
}): Promise<
  ActionResult<{ id: string; name: string; code: string | null; mapped: boolean }[]>
> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    const [{ data: allocations }, { data: maps }] = await Promise.all([
      supabase
        .from('class_subjects')
        .select('id, subject_id, sort_order')
        .eq('class_id', input.classId)
        .order('sort_order'),
      supabase
        .from('exam_subject_maps')
        .select('class_subject_id')
        .eq('exam_id', input.examId)
        .eq('class_id', input.classId),
    ]);

    const rows = allocations ?? [];
    const subjectIds = [...new Set(rows.map((row) => row.subject_id))];

    const { data: subjects } = subjectIds.length
      ? await supabase.from('subjects').select('id, name, code').in('id', subjectIds)
      : { data: [] as { id: string; name: string; code: string | null }[] };

    const named = new Map((subjects ?? []).map((row) => [row.id, row]));
    const mapped = new Set((maps ?? []).map((row) => row.class_subject_id));

    return ok(
      rows.map((row) => ({
        id: row.id,
        name: named.get(row.subject_id)?.name ?? 'Subject',
        code: named.get(row.subject_id)?.code ?? null,
        mapped: mapped.has(row.id),
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'loadImportCandidates' });
  }
}

/**
 * Deleting a whole assessment, from the card's own menu.
 *
 * ── Why this needs five guards and the other deletes need one ─────────────
 * Everything hanging off `exams` cascades: the subject maps, the components
 * under them, `exam_marks`, `exam_activity_marks`, `exam_rubric_grades`, the
 * publications, the result runs. One DELETE against one row takes a term's
 * marking with it and the database will not say a word — there is no trigger
 * on `exams` matching 0327's on the structure below it, because nothing had
 * ever been able to delete one.
 *
 * So the refusals are the feature, and each one names what has to be cleared
 * rather than saying no. A school that genuinely wants an assessment gone
 * before anybody has used it gets exactly that, in one click, from the card.
 */
export async function deleteAssessmentNode(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    const { data: exam } = await supabase
      .from('exams')
      .select('id, name, status')
      .eq('id', id)
      .maybeSingle();

    if (!exam) return fail('That assessment no longer exists.');

    if (exam.status === 'locked' || exam.status === 'published') {
      return fail(
        `“${exam.name}” is ${exam.status}. Re-open it for marks before anything about it can be removed.`,
      );
    }

    /* Five reads in one round rather than five round trips: a card menu that
       takes a second to answer reads as a click that missed. */
    const [marks, activityMarks, rubricGrades, publications, runs] = await Promise.all([
      supabase.from('exam_marks').select('id').eq('exam_id', id).limit(1),
      supabase.from('exam_activity_marks').select('id').eq('exam_id', id).limit(1),
      supabase.from('exam_rubric_grades').select('id').eq('exam_id', id).limit(1),
      supabase.from('exam_publications').select('id').eq('exam_id', id).limit(1),
      supabase.from('exam_result_runs').select('id').eq('exam_id', id).limit(1),
    ]);

    const held =
      (marks.data ?? []).length > 0 ||
      (activityMarks.data ?? []).length > 0 ||
      (rubricGrades.data ?? []).length > 0
        ? 'marks have already been keyed against it'
        : (publications.data ?? []).length > 0
          ? 'results have been published from it'
          : (runs.data ?? []).length > 0
            ? 'a result run has been built from it'
            : null;

    if (held) {
      return fail(
        `“${exam.name}” cannot be deleted because ${held}. Deleting it would take that with it.`,
      );
    }

    const { error } = await supabase.from('exams').delete().eq('id', id);
    if (error) return refusal(error, describeError(error), { action: 'deleteAssessmentNode' });

    await recordAudit({
      action: 'delete',
      entityType: 'exam',
      entityId: id,
      summary: `${exam.name} — assessment deleted`,
    });

    revalidate();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'deleteAssessmentNode' });
  }
}

/* -------------------------------------------------------------------------- */
/* The child ticks                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The Hierarchy tab's sub-level list, one row at a time.
 *
 * ── Why these are three small actions and not one form ────────────────────
 * The list is a run of ticks, and a tick is finished the moment it is clicked.
 * Collecting them into a form would mean a Save button for a decision the
 * person has already made, and — worse — a list whose ticks disagree with the
 * database until they press it, which is exactly the state the canvas exists to
 * make visible. Each writes one column of one row and says so.
 */
export async function setSubjectCounts(
  id: string,
  countsToTotal: boolean,
): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    /**
     * 0192's rule, enforced before the write rather than after.
     *
     * A subject keyed as a grade has no numerator and no denominator, so it
     * cannot move a percentage. The database refuses it with a constraint name;
     * this refuses it with the sentence that says what to do instead.
     */
    if (countsToTotal) {
      const { data: row } = await supabase
        .from('exam_subject_maps')
        .select('entry_mode')
        .eq('id', id)
        .maybeSingle();

      if (row && row.entry_mode !== 'marks' && row.entry_mode !== 'marks_and_grade') {
        return fail(
          'That subject is entered as a grade, so it has no marks to add to the total. Change how it is keyed first.',
        );
      }
    }

    const { error } = await supabase
      .from('exam_subject_maps')
      .update({ counts_to_total: countsToTotal })
      .eq('id', id);
    if (error) return refusal(error, describeError(error), { action: 'setSubjectCounts' });

    revalidate();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'setSubjectCounts' });
  }
}

export async function setActivityFlags(
  id: string,
  flags: { calcIncluded?: boolean; isMandatory?: boolean },
): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    const patch: { calc_included?: boolean; is_mandatory?: boolean } = {};
    if (flags.calcIncluded !== undefined) patch.calc_included = flags.calcIncluded;
    if (flags.isMandatory !== undefined) patch.is_mandatory = flags.isMandatory;
    if (Object.keys(patch).length === 0) return ok(null);

    const { error } = await supabase.from('exam_activities').update(patch).eq('id', id);
    if (error) return refusal(error, describeError(error), { action: 'setActivityFlags' });

    revalidate();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'setActivityFlags' });
  }
}

/**
 * How a subject totals its components — the selector under the sub-level list.
 *
 * Its own action rather than a field of `saveSubjectNode`, because it sits on
 * the Hierarchy tab beside the ticks, and everything on that tab is finished
 * the moment it is clicked. A Save button for a dropdown the person has already
 * changed would leave the list disagreeing with the database until they found
 * it.
 */
export async function setSubjectCalc(
  id: string,
  method: string,
  bestOfN: number | null,
): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = subjectCalcSchema.safeParse({ calc_method: method, best_of_n: bestOfN });
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { error } = await supabase
      .from('exam_subject_maps')
      .update({
        calc_method: parsed.data.calc_method,
        best_of_n: parsed.data.calc_method === 'best_of' ? parsed.data.best_of_n : null,
      })
      .eq('id', id);
    if (error) return refusal(error, describeError(error), { action: 'setSubjectCalc' });

    revalidate();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'setSubjectCalc' });
  }
}

/**
 * Whether an assessment counts towards its term.
 *
 * `exams.weightage` is a RELATIVE weight — a weighted mean, not a percentage of
 * the term — and a nought means "excluded" (0347). So the tick writes 0 or 100
 * rather than a boolean, and a school that has set 40 and 60 keeps its numbers:
 * untick then tick again returns it to 100, which the panel says out loud
 * rather than pretending the old weight was remembered.
 */
export async function setAssessmentCounts(
  id: string,
  counts: boolean,
): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('exams')
      .update({ weightage: counts ? 100 : 0 })
      .eq('id', id);
    if (error) return refusal(error, describeError(error), { action: 'setAssessmentCounts' });

    revalidate();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'setAssessmentCounts' });
  }
}

/* -------------------------------------------------------------------------- */
/* Grouping, at either level                                                  */
/* -------------------------------------------------------------------------- */

/**
 * "Group at same level", for terms and for assessments.
 *
 * One entry point because the panel draws one form whichever card is open; two
 * table pairs underneath because 0346's readers depend on an assessment group's
 * members being `exams` rows. The members are rewritten rather than diffed —
 * nothing hangs off a membership row but an order, and a group holds a handful.
 */
export async function saveNodeGroup(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = nodeGroupSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;
    const isTermGroup = values.level === 'term';

    /**
     * A group is drawn in the same lane as the things it combines, from the
     * same `sort_order` — so it has to clear the same numbering as they do.
     *
     * `saveAssessmentNode` has refused a clash since it was written; this
     * never did, which made the guard decorative: whatever number an
     * assessment was refused, a group took without a word. The lane then drew
     * two cards with the same figure on them, which is what the refusal exists
     * to stop.
     */
    if (values.sort_order > 0) {
      /* `parent_id` is the term for an assessment group and BLANK for a term
         group — the year is its scope, not a card. The two reads are written
         out rather than built from a conditional table and column, which the
         compiler cannot narrow (the same reason the member inserts below
         are). */
      const clash = await (async () => {
        if (isTermGroup) {
          const year = await getAcademicYear();
          if (!year.selected) return null;
          const [{ data: groups }, { data: siblings }] = await Promise.all([
            supabase
              .from('exam_term_groups')
              .select('id, name')
              .eq('academic_session_id', year.selected.id)
              .eq('sort_order', values.sort_order)
              .limit(2),
            supabase
              .from('terms')
              .select('id, name')
              .eq('academic_session_id', year.selected.id)
              .eq('sort_order', values.sort_order)
              .limit(1),
          ]);
          return (
            (groups ?? []).find((row) => row.id !== values.id) ?? (siblings ?? [])[0] ?? null
          );
        }

        const [{ data: groups }, { data: siblings }] = await Promise.all([
          supabase
            .from('exam_assessment_groups')
            .select('id, name')
            .eq('term_id', values.parent_id)
            .eq('sort_order', values.sort_order)
            .limit(2),
          supabase
            .from('exams')
            .select('id, name')
            .eq('term_id', values.parent_id)
            .eq('sort_order', values.sort_order)
            .limit(1),
        ]);
        return (
          (groups ?? []).find((row) => row.id !== values.id) ?? (siblings ?? [])[0] ?? null
        );
      })();

      if (clash) {
        return fail(`“${clash.name}” is already number ${values.sort_order} here.`, {
          sort_order: ['Already taken'],
        });
      }
    }

    const memberTable = isTermGroup
      ? 'exam_term_group_members'
      : 'exam_assessment_group_members';

    const shared = {
      name: values.name,
      short_name: values.short_name,
      converts_to: values.converts_to,
      calc_method: values.calc_method,
      best_of_n: values.calc_method === 'best_of' ? values.best_of_n : null,
      rounding: values.rounding,
      decimals: values.decimals,
      cut_off_percent: values.cut_off_percent,
      grade_scale_id: values.grade_scale_id,
      sort_order: values.sort_order,
      is_active: values.is_active,
    };

    let groupId = values.id || null;

    if (isTermGroup) {
      const row = { ...shared, is_session_level: values.is_session_level };
      if (groupId) {
        const { error } = await supabase.from('exam_term_groups').update(row).eq('id', groupId);
        if (error) return fail(describeGroupError(error));
      } else {
        const year = await getAcademicYear();
        if (!year.selected) return fail('There is no academic year to create this in.');

        const { data, error } = await supabase
          .from('exam_term_groups')
          .insert({
            ...row,
            school_id: session.schoolId,
            academic_session_id: year.selected.id,
            created_by: session.userId,
          })
          .select('id')
          .single();
        if (error) return fail(describeGroupError(error));
        groupId = data.id;
      }
    } else {
      const row = { ...shared, term_id: values.parent_id };
      if (groupId) {
        const { error } = await supabase
          .from('exam_assessment_groups')
          .update(row)
          .eq('id', groupId);
        if (error) return fail(describeGroupError(error));
      } else {
        const { data, error } = await supabase
          .from('exam_assessment_groups')
          .insert({ ...row, school_id: session.schoolId, created_by: session.userId })
          .select('id')
          .single();
        if (error) return fail(describeGroupError(error));
        groupId = data.id;
      }
    }

    const { error: cleared } = await supabase
      .from(memberTable)
      .delete()
      .eq('group_id', groupId);
    if (cleared) return refusal(cleared, describeError(cleared), { action: 'saveNodeGroup' });

    /* The two member tables differ by one column name, so the inserts are
       written out rather than built from a union the compiler cannot narrow. */
    const { error: added } = isTermGroup
      ? await supabase.from('exam_term_group_members').insert(
          values.member_ids.map((memberId, index) => ({
            school_id: session.schoolId,
            group_id: groupId as string,
            term_id: memberId,
            sort_order: index + 1,
          })),
        )
      : await supabase.from('exam_assessment_group_members').insert(
          values.member_ids.map((memberId, index) => ({
            school_id: session.schoolId,
            group_id: groupId as string,
            exam_id: memberId,
            sort_order: index + 1,
          })),
        );
    if (added) return fail(describeGroupError(added));

    await recordAudit({
      action: values.id ? 'update' : 'create',
      entityType: 'exam',
      entityId: groupId as string,
      summary: `${values.name} — ${values.member_ids.length} ${isTermGroup ? 'terms' : 'assessments'} combined out of ${values.converts_to}`,
    });

    revalidate();
    return ok({ id: groupId as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveNodeGroup' });
  }
}

export async function deleteNodeGroup(
  id: string,
  level: 'term' | 'assessment',
): Promise<ActionResult<null>> {
  try {
    await requirePage('exams', 'edit');
    const supabase = await createClient();

    /* The members go with it by cascade. A group is a reading of marks and
       never a place they are stored, so removing one cannot lose a mark. */
    const { error } = await supabase
      .from(level === 'term' ? 'exam_term_groups' : 'exam_assessment_groups')
      .delete()
      .eq('id', id);
    if (error) return refusal(error, describeError(error), { action: 'deleteNodeGroup' });

    revalidate();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'deleteNodeGroup' });
  }
}

/* -------------------------------------------------------------------------- */
/* Horizontal or vertical                                                     */
/* -------------------------------------------------------------------------- */

export async function saveTotalMethod(input: unknown): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = totalMethodSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const values = parsed.data;

    const year = await getAcademicYear();
    if (!year.selected) return fail('There is no academic year to set this against.');
    const sessionId = year.selected.id;

    /**
     * Upsert by hand rather than through `onConflict`.
     *
     * The uniqueness is two PARTIAL indexes — one for a class's answer, one for
     * the school-wide row — because a plain unique treats every null
     * `class_id` as distinct and a school would accumulate contradictory
     * school-wide rows. PostgREST cannot name a partial index as a conflict
     * target, so the read-then-write is the honest spelling.
     */
    const existing = supabase
      .from('exam_total_methods')
      .select('id')
      .eq('academic_session_id', sessionId);

    const { data: found } = values.class_id
      ? await existing.eq('class_id', values.class_id).maybeSingle()
      : await existing.is('class_id', null).maybeSingle();

    if (found) {
      const { error } = await supabase
        .from('exam_total_methods')
        .update({
          method: values.method,
          updated_by: session.userId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', found.id);
      if (error) return refusal(error, describeError(error), { action: 'saveTotalMethod' });
    } else {
      const { error } = await supabase.from('exam_total_methods').insert({
        school_id: session.schoolId,
        academic_session_id: sessionId,
        class_id: values.class_id || null,
        method: values.method,
        updated_by: session.userId,
      });
      if (error) return refusal(error, describeError(error), { action: 'saveTotalMethod' });
    }

    await recordAudit({
      action: 'update',
      entityType: 'exam',
      entityId: values.class_id || sessionId,
      summary: `Total marks are calculated ${values.method}ly`,
    });

    revalidate();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'saveTotalMethod' });
  }
}

/* -------------------------------------------------------------------------- */
/* The refusals, said as sentences                                            */
/* -------------------------------------------------------------------------- */

function describeGroupError(error: { code?: string; message?: string }): string {
  if (error.code === '23505') return 'A group with that name already exists here.';
  if (error.code === '23514') {
    return 'That combination of calculation and “best of” is not one a group can hold.';
  }
  return describeError(error);
}

function describeActivityError(error: { code?: string; message?: string }): string {
  if (error.code === '23505') {
    return 'Another component of this subject is already at that number.';
  }
  return describeError(error);
}

function describeRubricError(error: { code?: string; message?: string }): string {
  if (error.code === '23505') {
    return 'Another statement under this component is already at that number.';
  }
  return describeError(error);
}
