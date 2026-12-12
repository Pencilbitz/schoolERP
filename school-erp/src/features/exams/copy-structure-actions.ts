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
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { ExamCalcMethod, ExamEntryMode } from '@/types/database';
import {
  copyPreviewSchema,
  copyStructureSchema,
  type CopyMissingAction,
  type CopyOutcome,
  type CopyPlan,
  type CopySourceSubject,
  type CopySubjectState,
  type CopyTargetPlan,
} from '@/features/exams/copy-structure-schema';

/**
 * "The same subjects, over there too."
 *
 * ── Why this is not a loop around `saveExamStructure` ─────────────────────
 * That action is a DIFF: what the screen still shows is kept and every stored
 * row it does not mention is deleted. Pointing it at a target assessment with
 * a payload built from a different one would be read as "the target has
 * nothing left", and the delete would take components somebody had already
 * keyed marks against. 0327 refuses that at the database, so it would not
 * silently lose data — it would fail halfway, with some targets written and
 * some not.
 *
 * This is additive by construction. It inserts what is not there, updates what
 * is when asked to, and **never deletes anything at all**. That is a weaker
 * guarantee than "the target now matches the source" and it is the honest one:
 * the strong version cannot be offered without offering to destroy marks.
 *
 * ── Why the preview is a separate round trip ──────────────────────────────
 * The interesting half of this feature is the refusal, not the write. A school
 * copying LKG's six subjects onto UKG discovers that UKG is not allocated two
 * of them — and the moment to discover that is before the copy, by name, with
 * a choice, not afterwards from a count. So the plan is computed and shown,
 * and the apply re-computes it rather than trusting what came back.
 */

const PATHS = ['/exams', '/exams/hierarchy'];

const revalidate = () => {
  for (const path of PATHS) revalidatePath(path);
};

/** The columns that describe how a subject is examined — everything copied. */
const MAP_COLUMNS =
  'id, exam_id, class_id, class_subject_id, calc_method, best_of_n, custom_formula, custom_out_of, grade_scale_id, pass_marks, counts_to_total, entry_mode, sort_order, max_marks, cut_off_percent, is_mandatory, add_distinction, hyphen_for_absentees';

const ACTIVITY_COLUMNS =
  'id, subject_map_id, parent_id, name, serial_no, max_marks, min_pass_marks, converts_to, grade_scale_id, entry_mode, calc_included, is_mandatory, cut_off_percent';

type MapRow = {
  id: string;
  exam_id: string;
  class_id: string;
  class_subject_id: string;
  calc_method: ExamCalcMethod;
  best_of_n: number | null;
  custom_formula: string | null;
  custom_out_of: number | null;
  grade_scale_id: string | null;
  pass_marks: number | null;
  counts_to_total: boolean;
  entry_mode: ExamEntryMode;
  sort_order: number;
  max_marks: number | null;
  cut_off_percent: number | null;
  is_mandatory: boolean;
  add_distinction: boolean;
  hyphen_for_absentees: boolean;
};

type ActivityRow = {
  id: string;
  subject_map_id: string;
  parent_id: string | null;
  name: string;
  serial_no: number;
  max_marks: number;
  min_pass_marks: number | null;
  converts_to: number | null;
  grade_scale_id: string | null;
  entry_mode: ExamEntryMode | null;
  calc_included: boolean;
  is_mandatory: boolean;
  cut_off_percent: number | null;
};

type AllocationRow = {
  id: string;
  class_id: string;
  subject_id: string;
  section_id: string | null;
  max_marks: number;
  pass_marks: number;
  weekly_periods: number;
  is_elective: boolean;
  sort_order: number;
};

/**
 * One allocation per (class, subject) — the class-wide one wins.
 *
 * `class_subjects` carries two unique indexes: one per (class, subject) where
 * the section is null, and one per (class, section, subject) where it is not.
 * A school that gives 6A its own science teacher therefore has THREE rows for
 * Science in Grade 6, and an examination maps the class-wide one. Picking the
 * first row off the query would have made "which structure got copied" depend
 * on `sort_order` among rows that are not about examining at all.
 */
function pickAllocation(rows: AllocationRow[]): AllocationRow | null {
  return rows.find((row) => row.section_id === null) ?? rows[0] ?? null;
}

function keyOf(classId: string, subjectId: string) {
  return `${classId}:${subjectId}`;
}

/* -------------------------------------------------------------------------- */
/* Reading the plan                                                           */
/* -------------------------------------------------------------------------- */

/**
 * What a copy would do, before it does it.
 *
 * Returns the source's subjects once and then one verdict per subject per
 * target, which is the smallest shape that lets the dialog answer both
 * questions a person has: "what travels" and "what will not land".
 */
export async function previewStructureCopy(
  input: unknown,
): Promise<ActionResult<CopyPlan>> {
  try {
    await requirePage('exams', 'edit');
    const parsed = copyPreviewSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const { source, targets } = parsed.data;
    const supabase = await createClient();

    /* ---- The source ------------------------------------------------------ */

    const [{ data: sourceMaps }, { data: sourceExam }, { data: sourceClass }] =
      await Promise.all([
        supabase
          .from('exam_subject_maps')
          .select(MAP_COLUMNS)
          .eq('exam_id', source.examId)
          .eq('class_id', source.classId)
          .order('sort_order'),
        supabase
          .from('exams')
          .select('id, name, term_id')
          .eq('id', source.examId)
          .maybeSingle(),
        supabase.from('classes').select('id, name').eq('id', source.classId).maybeSingle(),
      ]);

    if (!sourceExam || !sourceClass) return fail('That assessment no longer exists.');

    const maps = (sourceMaps ?? []) as MapRow[];

    /* The allocations behind the source maps, so each one can be named by its
       SUBJECT rather than by the allocation that happens to carry it — the
       allocation id means nothing in another class. */
    const sourceAllocationIds = [...new Set(maps.map((row) => row.class_subject_id))];
    const { data: sourceAllocations } = sourceAllocationIds.length
      ? await supabase
          .from('class_subjects')
          .select('id, class_id, subject_id, section_id, max_marks, pass_marks, weekly_periods, is_elective, sort_order')
          .in('id', sourceAllocationIds)
      : { data: [] as AllocationRow[] };

    const allocationById = new Map(
      ((sourceAllocations ?? []) as AllocationRow[]).map((row) => [row.id, row]),
    );

    const subjectIds = [
      ...new Set(
        maps
          .map((row) => allocationById.get(row.class_subject_id)?.subject_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const [{ data: subjectRows }, { data: columnRows }] = await Promise.all([
      subjectIds.length
        ? supabase.from('subjects').select('id, name, code').in('id', subjectIds)
        : Promise.resolve({ data: [] as { id: string; name: string; code: string | null }[] }),
      maps.length
        ? supabase
            .from('exam_activities')
            .select('id, subject_map_id')
            .in('subject_map_id', maps.map((row) => row.id))
        : Promise.resolve({ data: [] as { id: string; subject_map_id: string }[] }),
    ]);

    const subjectById = new Map((subjectRows ?? []).map((row) => [row.id, row]));

    const columnsByMap = new Map<string, number>();
    for (const row of columnRows ?? []) {
      columnsByMap.set(row.subject_map_id, (columnsByMap.get(row.subject_map_id) ?? 0) + 1);
    }

    const subjects: CopySourceSubject[] = maps.flatMap((row) => {
      const allocation = allocationById.get(row.class_subject_id);
      const subject = allocation ? subjectById.get(allocation.subject_id) : undefined;
      /* An allocation deleted out from under a map leaves a row that names no
         subject. It cannot be copied — there is nothing to look for in the
         target class — so it is left out rather than listed as a mystery. */
      if (!allocation || !subject) return [];
      return [
        {
          mapId: row.id,
          subjectId: subject.id,
          name: subject.name,
          code: subject.code,
          maxMarks:
            row.max_marks == null
              ? allocation.max_marks == null
                ? null
                : Number(allocation.max_marks)
              : Number(row.max_marks),
          entryMode: row.entry_mode,
          columns: columnsByMap.get(row.id) ?? 0,
        },
      ];
    });

    /* The term names, read flat rather than embedded. PostgREST types a to-one
       embed as an array-or-object and every caller has to unpick it; two extra
       ids on one `in` is cheaper than that ambiguity. */
    const plan: CopyPlan = {
      source: { examName: sourceExam.name, className: sourceClass.name, termName: '' },
      subjects,
      targets: [],
      gaps: [],
    };

    if (targets.length === 0 || subjects.length === 0) {
      const { data: term } = await supabase
        .from('terms')
        .select('name')
        .eq('id', sourceExam.term_id)
        .maybeSingle();
      return ok({ ...plan, source: { ...plan.source, termName: term?.name ?? '' } });
    }

    /* ---- The targets ----------------------------------------------------- */

    const targetExamIds = [...new Set(targets.map((pair) => pair.examId))];
    const targetClassIds = [...new Set(targets.map((pair) => pair.classId))];

    const [{ data: targetExams }, { data: targetClasses }, { data: targetAllocations }] =
      await Promise.all([
        supabase.from('exams').select('id, name, status, term_id').in('id', targetExamIds),
        supabase.from('classes').select('id, name').in('id', targetClassIds),
        supabase
          .from('class_subjects')
          .select('id, class_id, subject_id, section_id, max_marks, pass_marks, weekly_periods, is_elective, sort_order')
          .in('class_id', targetClassIds)
          .in('subject_id', subjectIds)
          .order('sort_order'),
      ]);

    const { data: termRows } = await supabase
      .from('terms')
      .select('id, name')
      .in('id', [
        ...new Set([
          sourceExam.term_id,
          ...(targetExams ?? []).map((row) => row.term_id),
        ]),
      ]);

    const termNameById = new Map((termRows ?? []).map((row) => [row.id, row.name]));
    plan.source.termName = termNameById.get(sourceExam.term_id) ?? '';

    /* Every subject already examined at any of the target pairs, in one read
       rather than one per pair — a seven-class term is sixty of them. */
    const { data: existingMaps } = await supabase
      .from('exam_subject_maps')
      .select('exam_id, class_id, class_subject_id')
      .in('exam_id', targetExamIds)
      .in('class_id', targetClassIds);

    const examById = new Map((targetExams ?? []).map((row) => [row.id, row]));
    const classById = new Map((targetClasses ?? []).map((row) => [row.id, row]));

    /** (class, subject) → the allocation the target class examines it through. */
    const allocationFor = new Map<string, AllocationRow>();
    const grouped = new Map<string, AllocationRow[]>();
    for (const row of (targetAllocations ?? []) as AllocationRow[]) {
      const key = keyOf(row.class_id, row.subject_id);
      grouped.set(key, [...(grouped.get(key) ?? []), row]);
    }
    for (const [key, rows] of grouped) {
      const chosen = pickAllocation(rows);
      if (chosen) allocationFor.set(key, chosen);
    }

    /** Which allocations each target assessment already examines. */
    const examined = new Set(
      (existingMaps ?? []).map((row) => `${row.exam_id}:${row.class_subject_id}`),
    );

    const gaps = new Map<string, CopyPlan['gaps'][number]>();

    const targetPlans: CopyTargetPlan[] = targets.map((pair) => {
      const exam = examById.get(pair.examId);
      const klass = classById.get(pair.classId);
      const frozen =
        exam?.status === 'locked' || exam?.status === 'published'
          ? `This assessment is ${exam.status}, so its setup is frozen.`
          : null;

      const states: Record<string, CopySubjectState> = {};
      for (const subject of subjects) {
        const allocation = allocationFor.get(keyOf(pair.classId, subject.subjectId));
        if (!allocation) {
          states[subject.subjectId] = 'missing';
          const key = keyOf(pair.classId, subject.subjectId);
          if (!gaps.has(key)) {
            gaps.set(key, {
              classId: pair.classId,
              className: klass?.name ?? 'That class',
              subjectId: subject.subjectId,
              subjectName: subject.name,
            });
          }
          continue;
        }
        states[subject.subjectId] = examined.has(`${pair.examId}:${allocation.id}`)
          ? 'present'
          : 'ready';
      }

      return {
        examId: pair.examId,
        classId: pair.classId,
        examName: exam?.name ?? 'That assessment',
        className: klass?.name ?? 'That class',
        termName: exam ? (termNameById.get(exam.term_id) ?? '') : '',
        blocked: exam ? frozen : 'That assessment no longer exists.',
        states,
      };
    });

    return ok({ ...plan, targets: targetPlans, gaps: [...gaps.values()] });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'previewStructureCopy' });
  }
}

/* -------------------------------------------------------------------------- */
/* Doing it                                                                   */
/* -------------------------------------------------------------------------- */

export async function applyStructureCopy(
  input: unknown,
): Promise<ActionResult<CopyOutcome>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = copyStructureSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const { source, targets, whenMissing, whenPresent, includeColumns, overrides } =
      parsed.data;
    const supabase = await createClient();

    /* A pair cannot be its own target. Silently dropped rather than refused:
       ticking "the same class" while the source assessment is also ticked is a
       natural way to express "and the rest of them", not a mistake. */
    const wanted = targets.filter(
      (pair) => !(pair.examId === source.examId && pair.classId === source.classId),
    );
    if (wanted.length === 0) return fail('Pick somewhere other than this one to copy to.');

    /* ---- Read the source ------------------------------------------------- */

    const { data: sourceMapRows } = await supabase
      .from('exam_subject_maps')
      .select(MAP_COLUMNS)
      .eq('exam_id', source.examId)
      .eq('class_id', source.classId)
      .order('sort_order');

    const sourceMaps = (sourceMapRows ?? []) as MapRow[];
    if (sourceMaps.length === 0) {
      return fail('This assessment has no subjects for this class yet, so there is nothing to copy.');
    }

    const sourceAllocationIds = [...new Set(sourceMaps.map((row) => row.class_subject_id))];
    const { data: sourceAllocationRows } = await supabase
      .from('class_subjects')
      .select('id, class_id, subject_id, section_id, max_marks, pass_marks, weekly_periods, is_elective, sort_order')
      .in('id', sourceAllocationIds);

    const sourceAllocations = new Map(
      ((sourceAllocationRows ?? []) as AllocationRow[]).map((row) => [row.id, row]),
    );

    const { data: sourceColumnRows } = includeColumns
      ? await supabase
          .from('exam_activities')
          .select(ACTIVITY_COLUMNS)
          .in('subject_map_id', sourceMaps.map((row) => row.id))
          .order('serial_no')
      : { data: [] as ActivityRow[] };

    const sourceColumns = (sourceColumnRows ?? []) as ActivityRow[];

    /* The statements under those components — only a school running a holistic
       card has any, so this is usually an empty read rather than a skipped one. */
    const { data: sourceRubricRows } = sourceColumns.length
      ? await supabase
          .from('exam_rubrics')
          .select('id, activity_id, name, serial_no')
          .in('activity_id', sourceColumns.map((row) => row.id))
          .order('serial_no')
      : { data: [] as { id: string; activity_id: string; name: string; serial_no: number }[] };

    const rubricsByActivity = new Map<string, { name: string; serial_no: number }[]>();
    for (const row of sourceRubricRows ?? []) {
      rubricsByActivity.set(row.activity_id, [
        ...(rubricsByActivity.get(row.activity_id) ?? []),
        { name: row.name, serial_no: row.serial_no },
      ]);
    }

    const columnsByMap = new Map<string, ActivityRow[]>();
    for (const row of sourceColumns) {
      columnsByMap.set(row.subject_map_id, [...(columnsByMap.get(row.subject_map_id) ?? []), row]);
    }

    /* ---- Read every target in two queries, not two per target ------------ */

    const targetExamIds = [...new Set(wanted.map((pair) => pair.examId))];
    const targetClassIds = [...new Set(wanted.map((pair) => pair.classId))];
    const subjectIds = [
      ...new Set(
        sourceMaps
          .map((row) => sourceAllocations.get(row.class_subject_id)?.subject_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const [{ data: targetExams }, { data: targetClasses }, { data: allocationRows }] =
      await Promise.all([
        supabase.from('exams').select('id, name, status').in('id', targetExamIds),
        supabase
          .from('classes')
          .select('id, name, academic_session_id')
          .in('id', targetClassIds),
        supabase
          .from('class_subjects')
          .select('id, class_id, subject_id, section_id, max_marks, pass_marks, weekly_periods, is_elective, sort_order')
          .in('class_id', targetClassIds)
          .in('subject_id', subjectIds)
          .order('sort_order'),
      ]);

    const examById = new Map((targetExams ?? []).map((row) => [row.id, row]));
    const classById = new Map((targetClasses ?? []).map((row) => [row.id, row]));

    /** (class, subject) → allocation. Added to as allocations are created. */
    const allocationFor = new Map<string, AllocationRow>();
    {
      const grouped = new Map<string, AllocationRow[]>();
      for (const row of (allocationRows ?? []) as AllocationRow[]) {
        const key = keyOf(row.class_id, row.subject_id);
        grouped.set(key, [...(grouped.get(key) ?? []), row]);
      }
      for (const [key, rows] of grouped) {
        const chosen = pickAllocation(rows);
        if (chosen) allocationFor.set(key, chosen);
      }
    }

    const decision = new Map<string, CopyMissingAction>(
      overrides.map((row) => [keyOf(row.classId, row.subjectId), row.action]),
    );

    const outcome: CopyOutcome = {
      added: 0,
      updated: 0,
      kept: 0,
      allocated: 0,
      skipped: 0,
      columns: 0,
      refused: [],
    };

    /* ---- Write ----------------------------------------------------------- */

    for (const pair of wanted) {
      const exam = examById.get(pair.examId);
      const klass = classById.get(pair.classId);

      if (!exam || !klass) {
        outcome.refused.push(exam?.name ?? klass?.name ?? 'A target that no longer exists');
        continue;
      }

      /**
       * A frozen assessment is skipped, not refused.
       *
       * The whole run would otherwise be lost to one locked target in a tick
       * list of twelve — and the person would have no way to tell which one
       * without opening them. The summary names it instead.
       */
      if (exam.status === 'locked' || exam.status === 'published') {
        outcome.refused.push(`${exam.name} · ${klass.name} (${exam.status})`);
        continue;
      }

      const { data: existingRows } = await supabase
        .from('exam_subject_maps')
        .select('id, class_subject_id, sort_order')
        .eq('exam_id', pair.examId)
        .eq('class_id', pair.classId);

      const existingByAllocation = new Map(
        (existingRows ?? []).map((row) => [row.class_subject_id, row]),
      );

      /* Where this target's own numbering has got to, so a copied subject is
         appended rather than fighting for a place with what is already there. */
      let nextSort =
        (existingRows ?? []).reduce((high, row) => Math.max(high, row.sort_order ?? 0), -1) + 1;

      for (const map of sourceMaps) {
        const sourceAllocation = sourceAllocations.get(map.class_subject_id);
        if (!sourceAllocation) continue;
        const subjectId = sourceAllocation.subject_id;
        const key = keyOf(pair.classId, subjectId);

        /* -- Somewhere for it to land ------------------------------------- */

        let allocation = allocationFor.get(key) ?? null;

        if (!allocation) {
          if ((decision.get(key) ?? whenMissing) === 'skip') {
            outcome.skipped += 1;
            continue;
          }

          const { data: made, error } = await supabase
            .from('class_subjects')
            .insert({
              school_id: session.schoolId,
              /* The TARGET class's year, not the source's. A class is already
                 session-scoped, so reading it off the class is the only
                 reading that cannot file an allocation under the wrong one. */
              academic_session_id: klass.academic_session_id,
              class_id: pair.classId,
              subject_id: subjectId,
              /* Class-wide. A section-specific allocation is about who TEACHES
                 it, which is not a thing an examination copy knows. */
              section_id: null,
              is_elective: sourceAllocation.is_elective,
              max_marks: sourceAllocation.max_marks,
              pass_marks: sourceAllocation.pass_marks,
              weekly_periods: sourceAllocation.weekly_periods,
              sort_order: sourceAllocation.sort_order,
            })
            .select('id, class_id, subject_id, section_id, max_marks, pass_marks, weekly_periods, is_elective, sort_order')
            .single();

          if (error) return refusal(error, describeError(error), { action: 'applyStructureCopy' });

          allocation = made as AllocationRow;
          allocationFor.set(key, allocation);
          outcome.allocated += 1;
        }

        /* -- The subject row ----------------------------------------------- */

        const values = {
          calc_method: map.calc_method,
          best_of_n: map.best_of_n,
          custom_formula: map.custom_formula,
          custom_out_of: map.custom_out_of,
          grade_scale_id: map.grade_scale_id,
          pass_marks: map.pass_marks,
          counts_to_total: map.counts_to_total,
          entry_mode: map.entry_mode,
          max_marks: map.max_marks,
          cut_off_percent: map.cut_off_percent,
          is_mandatory: map.is_mandatory,
          add_distinction: map.add_distinction,
          hyphen_for_absentees: map.hyphen_for_absentees,
        };

        const already = existingByAllocation.get(allocation.id);
        let targetMapId: string;

        if (already) {
          if (whenPresent === 'keep') {
            outcome.kept += 1;
            continue;
          }
          const { error } = await supabase
            .from('exam_subject_maps')
            .update(values)
            .eq('id', already.id);
          if (error) return refusal(error, describeError(error), { action: 'applyStructureCopy' });
          targetMapId = already.id;
          outcome.updated += 1;
        } else {
          const { data: made, error } = await supabase
            .from('exam_subject_maps')
            .insert({
              ...values,
              school_id: session.schoolId,
              exam_id: pair.examId,
              class_subject_id: allocation.id,
              sort_order: nextSort,
            })
            .select('id')
            .single();

          if (error) {
            /* The unique index on (exam_id, class_subject_id) is the only thing
               standing between a double-click and two readings of one subject.
               Reaching it here means the target gained the subject between the
               read above and this insert; treating it as "already there" is
               the same answer the preview would have given a second later. */
            if (error.code === '23505') {
              outcome.kept += 1;
              continue;
            }
            return refusal(error, describeError(error), { action: 'applyStructureCopy' });
          }

          targetMapId = made.id;
          nextSort += 1;
          existingByAllocation.set(allocation.id, {
            id: made.id,
            class_subject_id: allocation.id,
            sort_order: nextSort - 1,
          });
          outcome.added += 1;
        }

        /* -- Its components ------------------------------------------------ */

        if (!includeColumns) continue;
        const columns = columnsByMap.get(map.id) ?? [];
        if (columns.length === 0) continue;

        const copied = await copyColumns({
          supabase,
          schoolId: session.schoolId,
          columns,
          rubricsByActivity,
          targetMapId,
          /* Only an UPDATE can meet components that are already there; a row
             just inserted has none, so the read is skipped for the common case. */
          merge: Boolean(already),
        });

        if (!copied.ok) return copied;
        outcome.columns += copied.data;
      }
    }

    await recordAudit({
      action: 'update',
      entityType: 'exam',
      entityId: source.examId,
      summary: `Copied the structure onto ${wanted.length === 1 ? '1 place' : `${wanted.length} places`}`,
    });

    revalidate();
    return ok(outcome);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return refusal(error, describeError(error), { action: 'applyStructureCopy' });
  }
}

/* -------------------------------------------------------------------------- */
/* The components inside a subject                                            */
/* -------------------------------------------------------------------------- */

/**
 * Written, Oral, Project — and anything split out of them, and the statements
 * under those.
 *
 * ── Why this is matched by NAME and never deletes ─────────────────────────
 * A component is where marks actually live: `exam_activity_marks` references
 * it, and 0327 refuses to delete one that has been keyed. So "make the target
 * look like the source" is not on offer. What is on offer is "the target is
 * missing Oral — add it", and the only identity two components in two
 * different assessments can share is their name.
 *
 * ── Why the serials are pushed past what is there ─────────────────────────
 * `serial_no` is unique per subject map at the top level and per parent below
 * it. Copying a source numbered 1, 2, 3 onto a target that already holds 1 and
 * 2 collides on the first insert; the target's own high-water mark is what the
 * copies count on from.
 */
async function copyColumns({
  supabase,
  schoolId,
  columns,
  rubricsByActivity,
  targetMapId,
  merge,
}: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  schoolId: string;
  columns: ActivityRow[];
  rubricsByActivity: Map<string, { name: string; serial_no: number }[]>;
  targetMapId: string;
  merge: boolean;
}): Promise<ActionResult<number>> {
  const { data: presentRows } = merge
    ? await supabase
        .from('exam_activities')
        .select('id, parent_id, name, serial_no')
        .eq('subject_map_id', targetMapId)
    : { data: [] as { id: string; parent_id: string | null; name: string; serial_no: number }[] };

  const present = presentRows ?? [];

  /** (parent, name) → the row already there, so a second copy adds nothing. */
  const presentByName = new Map(
    present.map((row) => [`${row.parent_id ?? ''}:${row.name.trim().toLowerCase()}`, row]),
  );

  /** Where each level's numbering has got to, keyed by parent. */
  const nextSerial = new Map<string, number>();
  for (const row of present) {
    const key = row.parent_id ?? '';
    nextSerial.set(key, Math.max(nextSerial.get(key) ?? 0, row.serial_no));
  }

  const childrenOf = new Map<string, ActivityRow[]>();
  for (const row of columns) {
    const key = row.parent_id ?? '';
    childrenOf.set(key, [...(childrenOf.get(key) ?? []), row]);
  }

  let written = 0;

  /**
   * Parents before their components, because a component carries `parent_id`
   * and the id it needs does not exist until its parent is inserted. Three
   * levels deep is the most 0194's `guard_exam_activity_parent` allows, and
   * the recursion follows the data rather than assuming a depth.
   */
  const walk = async (
    sourceParentId: string,
    targetParentId: string | null,
  ): Promise<ActionResult<never> | null> => {
    for (const column of childrenOf.get(sourceParentId) ?? []) {
      const nameKey = `${targetParentId ?? ''}:${column.name.trim().toLowerCase()}`;
      const existing = presentByName.get(nameKey);

      let targetId: string;

      if (existing) {
        /* Left exactly as it is. Updating a component's maximum under a
           teacher who has already keyed marks against it changes what those
           marks mean without touching them, which is worse than not copying. */
        targetId = existing.id;
      } else {
        const level = targetParentId ?? '';
        const serial = (nextSerial.get(level) ?? 0) + 1;
        nextSerial.set(level, serial);

        const { data: made, error } = await supabase
          .from('exam_activities')
          .insert({
            school_id: schoolId,
            subject_map_id: targetMapId,
            parent_id: targetParentId,
            name: column.name,
            serial_no: serial,
            max_marks: column.max_marks,
            min_pass_marks: column.min_pass_marks,
            converts_to: column.converts_to,
            grade_scale_id: column.grade_scale_id,
            entry_mode: column.entry_mode,
            calc_included: column.calc_included,
            is_mandatory: column.is_mandatory,
            cut_off_percent: column.cut_off_percent,
          })
          .select('id')
          .single();

        if (error) return refusal(error, describeError(error), { action: 'applyStructureCopy' });
        targetId = made.id;
        written += 1;

        const statements = rubricsByActivity.get(column.id) ?? [];
        if (statements.length > 0) {
          const { error: rubricError } = await supabase.from('exam_rubrics').insert(
            statements.map((statement, index) => ({
              school_id: schoolId,
              activity_id: targetId,
              name: statement.name,
              serial_no: index + 1,
            })),
          );
          if (rubricError) return refusal(rubricError, describeError(rubricError), { action: 'applyStructureCopy' });
          written += statements.length;
        }
      }

      const problem = await walk(column.id, targetId);
      if (problem) return problem;
    }
    return null;
  };

  const problem = await walk('', null);
  if (problem) return problem;

  return ok(written);
}
