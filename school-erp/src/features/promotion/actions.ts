'use server';

import { revalidatePath } from 'next/cache';

import { failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import type {
  PromotionKind,
  RevertPromotionsResult,
  RevertSchoolResult,
  SchoolRevertPreview,
} from '@/types/database';

import {
  clearProvisionalSchema,
  loadPromotableSchema,
  loadPromotionRegisterSchema,
  loadSchoolPromotionSchema,
  loadSchoolRevertSchema,
  promoteSchema,
  promoteSchoolSchema,
  revertPromotionSchema,
  revertSchoolSchema,
} from '@/features/promotion/schema';
import { tallyWaiting, type TargetClass, type WaitingClass } from '@/features/promotion/school-plan';

/** Every screen this touches, stale the moment any of these succeed. */
function revalidatePromotion() {
  revalidatePath('/settings/promotion');
  revalidatePath('/students');
  revalidatePath('/dashboard');
}

/**
 * Promote a batch of students forward, finally or on a condition.
 *
 * Delegates to the `promote_students` RPC so copying each student into the new
 * session and marking the old rows as promoted happen in one transaction — a
 * half-finished promotion would leave students in neither year.
 *
 * The same call serves one child and a whole class: the screen decides how many
 * ids to send, so "promote this one" and "promote the forty I ticked" cannot
 * drift apart in what they actually do.
 */
export async function promoteStudents(
  input: unknown,
): Promise<ActionResult<{ promoted: number; kind: PromotionKind }>> {
  const parsed = promoteSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('promote_students', {
      p_student_ids: parsed.data.studentIds,
      p_to_session_id: parsed.data.toSessionId,
      p_to_class_name: parsed.data.toClassName,
      p_kind: parsed.data.kind,
      p_reason: parsed.data.reason ?? null,
    });

    if (error) return failed(error, { action: 'promoteStudents' });

    const promoted = (data as number) ?? 0;

    /**
     * Tell the families — `student.promoted`, catalogued since the alerts
     * screen was written and fired by nothing until now.
     *
     * ── One call for the whole batch, not one per child ──────────────────
     * A promotion run is two hundred students, and `fireAlert` resolves an
     * audience once per call — two hundred calls would be two hundred audience
     * resolutions for an answer that differs only in the name. It does not
     * need to differ here: `class` and `academic_year` are the same for
     * everybody in one run, because `promote_students` takes ONE target class
     * and ONE session.
     *
     * ── Why `student_name` is deliberately NOT passed ────────────────────
     * `fill()` lets anything in `vars` override its defaults, and its default
     * for `student_name` is the child THIS guardian is being written to about
     * — resolved per recipient from `guardian_students.is_primary`. Passing a
     * name here would overwrite that with one child's name for every family in
     * the run, and two hundred parents would be congratulated on somebody
     * else's promotion.
     *
     * Fired after the write and never awaited — `notifyAlert` defers it past
     * the response, and an alert must not be able to fail the promotion it is
     * reporting.
     */
    if (promoted > 0) {
      const { data: session } = await supabase
        .from('academic_sessions')
        .select('name')
        .eq('id', parsed.data.toSessionId)
        .maybeSingle();

      notifyAlert('student.promoted', {
        studentIds: parsed.data.studentIds,
        entity: { type: 'academic_sessions', id: parsed.data.toSessionId },
        vars: {
          class: parsed.data.toClassName,
          academic_year: session?.name ?? '',
        },
      });
    }

    revalidatePromotion();
    return ok({ promoted, kind: parsed.data.kind });
  } catch (error) {
    return failed(error, { action: 'promoteStudents' });
  }
}

/** What the whole-school popup is drawn from. */
export interface SchoolPromotionSnapshot {
  /** Every class with someone still waiting this year, by section. */
  waiting: WaitingClass[];
  /** Next year's classes, in the school's order, each with its sections. */
  targets: TargetClass[];
}

/**
 * Everyone waiting to move up this year, and the classes and sections they
 * could move into.
 *
 * Paged with `selectAll`: a school is past PostgREST's 1,000-row ceiling long
 * before it is large, and a truncated read here would print a plan that leaves
 * the back half of the school out of the totals without saying so.
 */
export async function loadSchoolPromotion(
  input: unknown,
): Promise<ActionResult<SchoolPromotionSnapshot>> {
  const parsed = loadSchoolPromotionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion');
    const supabase = await createClient();
    const { fromSessionId, toSessionId } = parsed.data;

    const [waitingRows, classesResult] = await Promise.all([
      selectAll(
        () =>
          supabase
            .from('students')
            .select('id, class_name, section')
            .eq('academic_session_id', fromSessionId)
            .eq('status', 'active')
            .eq('promoted', false),
        { label: 'loadSchoolPromotion.students' },
      ),
      supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', toSessionId)
        .order('sort_order')
        .order('name'),
    ]);

    if (classesResult.error) return failed(classesResult.error, { action: 'loadSchoolPromotion' });
    const classes = classesResult.data ?? [];

    const sectionsResult =
      classes.length > 0
        ? await supabase
            .from('sections')
            .select('class_id, name')
            .in(
              'class_id',
              classes.map((c) => c.id),
            )
            .order('sort_order')
            .order('name')
        : { data: [], error: null };

    if (sectionsResult.error) {
      return failed(sectionsResult.error, { action: 'loadSchoolPromotion' });
    }

    const sectionsByClass = new Map<string, string[]>();
    for (const section of sectionsResult.data ?? []) {
      const list = sectionsByClass.get(section.class_id) ?? [];
      list.push(section.name);
      sectionsByClass.set(section.class_id, list);
    }

    return ok({
      waiting: tallyWaiting(waitingRows),
      targets: classes.map((c) => ({ name: c.name, sections: sectionsByClass.get(c.id) ?? [] })),
    });
  } catch (error) {
    return failed(error, { action: 'loadSchoolPromotion' });
  }
}

/**
 * Promote the whole school in one go, keeping each child's section where the
 * new class has it and seating the rest where the school chose.
 *
 * One transaction in `promote_school` (0625): a class or section that does not
 * exist next year fails the lot, rather than leaving half the school in each
 * year. Each class is still its own promotion run, so Recent activity and Undo
 * read the same as they do for a class promoted on its own.
 */
export async function promoteWholeSchool(
  input: unknown,
): Promise<ActionResult<{ promoted: number; classes: number }>> {
  const parsed = promoteSchoolSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('promote_school', {
      p_from_session_id: parsed.data.fromSessionId,
      p_to_session_id: parsed.data.toSessionId,
      p_plan: parsed.data.classes.map((entry) => ({
        from_class: entry.fromClass,
        to_class: entry.toClass,
        sections: entry.sections,
      })),
      p_kind: 'permanent',
    });

    if (error) return failed(error, { action: 'promoteWholeSchool' });

    const moved = (data?.classes ?? []).filter((entry) => entry.promoted > 0);

    /*
     * One alert per class, for the reason `promoteStudents` gives above: the
     * class in the message is the same for everybody in a batch, and the
     * child's own name is left for `fill()` to resolve per family.
     */
    if (moved.length > 0) {
      const { data: session } = await supabase
        .from('academic_sessions')
        .select('name')
        .eq('id', parsed.data.toSessionId)
        .maybeSingle();

      for (const entry of moved) {
        notifyAlert('student.promoted', {
          studentIds: entry.student_ids,
          entity: { type: 'academic_sessions', id: parsed.data.toSessionId },
          vars: { class: entry.to_class, academic_year: session?.name ?? '' },
        });
      }
    }

    revalidatePromotion();
    return ok({ promoted: data?.promoted ?? 0, classes: moved.length });
  } catch (error) {
    return failed(error, { action: 'promoteWholeSchool' });
  }
}

/**
 * Who would go back if this year's promotions were undone, and who could not.
 *
 * Read in the database (0626) rather than here: "who cannot go back" is a scan
 * of every table that references a student, read from the catalogue, and only
 * SQL can do that without a hand-kept list of tables going stale.
 */
export async function loadSchoolRevert(
  input: unknown,
): Promise<ActionResult<SchoolRevertPreview>> {
  const parsed = loadSchoolRevertSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('preview_school_revert', {
      p_session_id: parsed.data.sessionId,
    });
    if (error) return failed(error, { action: 'loadSchoolRevert' });

    return ok(data ?? { groups: [], held: [], held_total: 0 });
  } catch (error) {
    return failed(error, { action: 'loadSchoolRevert' });
  }
}

/**
 * Undo the promotion of whole classes — the whole school, when every class is
 * ticked. Each child goes back to the class and section they had before;
 * anyone holding a record in this year is kept and reported, as a single undo
 * would keep them.
 */
export async function revertWholeSchool(
  input: unknown,
): Promise<ActionResult<RevertSchoolResult>> {
  const parsed = revertSchoolSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('revert_school', {
      p_session_id: parsed.data.sessionId,
      p_classes: parsed.data.classes,
    });
    if (error) return failed(error, { action: 'revertWholeSchool' });

    revalidatePromotion();
    return ok(
      data ?? { reverted: 0, blocked: 0, blocked_by: [], not_promoted: 0, classes: [] },
    );
  } catch (error) {
    return failed(error, { action: 'revertWholeSchool' });
  }
}

/**
 * Lift the condition on a provisional promotion.
 *
 * The child stays recorded as having gone up provisionally — that is history,
 * and rewriting it would leave nothing to show the promotion was ever
 * conditional. What changes is that the condition is now met.
 */
export async function clearProvisionalPromotions(
  input: unknown,
): Promise<ActionResult<{ cleared: number }>> {
  const parsed = clearProvisionalSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('clear_provisional_promotions', {
      p_student_ids: parsed.data.studentIds,
      p_note: parsed.data.note ?? null,
    });

    if (error) return failed(error, { action: 'clearProvisionalPromotions' });

    revalidatePromotion();
    return ok({ cleared: (data as number) ?? 0 });
  } catch (error) {
    return failed(error, { action: 'clearProvisionalPromotions' });
  }
}

/**
 * Undo a promotion: delete the new-year rows and reopen the ones they came from.
 *
 * The RPC refuses any child who has already picked up a record in the new year
 * rather than cascading it away, and reports them instead of failing the batch —
 * so the result is a count of what moved and a count of what could not, which is
 * what the screen has to say either way.
 */
export async function revertPromotions(
  input: unknown,
): Promise<ActionResult<RevertPromotionsResult>> {
  const parsed = revertPromotionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('revert_promotions', {
      p_student_ids: parsed.data.studentIds,
    });

    if (error) return failed(error, { action: 'revertPromotions' });

    revalidatePromotion();
    return ok(data as RevertPromotionsResult);
  } catch (error) {
    return failed(error, { action: 'revertPromotions' });
  }
}

export interface PromotableStudent {
  id: string;
  name: string;
  admission_no: string | null;
  section: string | null;
}

/** Students eligible to move forward — already-promoted rows are excluded. */
export async function loadPromotable(
  input: unknown,
): Promise<ActionResult<PromotableStudent[]>> {
  const parsed = loadPromotableSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, section')
      .eq('academic_session_id', parsed.data.fromSessionId)
      .eq('class_name', parsed.data.fromClassName)
      .eq('status', 'active')
      .eq('promoted', false)
      .order('section', { nullsFirst: false })
      .order('roll_no', { nullsFirst: false })
      .order('first_name', { nullsFirst: false });

    if (error) return failed(error, { action: 'loadPromotable' });

    return ok(
      (data ?? []).map((student) => ({
        id: student.id,
        name: [student.first_name, student.last_name].filter(Boolean).join(' '),
        admission_no: student.admission_no,
        section: student.section,
      })),
    );
  } catch (error) {
    return failed(error, { action: 'loadPromotable' });
  }
}

/** A row in either register — the provisional list, or the promoted list. */
export interface PromotionRegisterStudent {
  id: string;
  name: string;
  admission_no: string | null;
  class_name: string | null;
  section: string | null;
  promotion_kind: PromotionKind | null;
  provisional_reason: string | null;
  provisional_cleared_at: string | null;
  created_at: string;
}

/*
 * One string literal, deliberately not two joined with `+`. supabase-js reads
 * the column list as a TEMPLATE LITERAL TYPE to work out the row shape, and TS
 * widens `'a' + 'b'` to plain `string` — which collapses the inferred row to
 * `GenericStringError` and takes every column with it.
 */
const REGISTER_COLUMNS =
  'id, first_name, last_name, admission_no, class_name, section, promotion_kind, provisional_reason, provisional_cleared_at, created_at';

type RegisterRow = {
  id: string;
  first_name: string;
  last_name: string | null;
  admission_no: string | null;
  class_name: string | null;
  section: string | null;
  promotion_kind: PromotionKind | null;
  provisional_reason: string | null;
  provisional_cleared_at: string | null;
  created_at: string;
};

function toRegisterStudent(row: RegisterRow): PromotionRegisterStudent {
  return {
    id: row.id,
    name: [row.first_name, row.last_name].filter(Boolean).join(' '),
    admission_no: row.admission_no,
    class_name: row.class_name,
    section: row.section,
    promotion_kind: row.promotion_kind,
    provisional_reason: row.provisional_reason,
    provisional_cleared_at: row.provisional_cleared_at,
    created_at: row.created_at,
  };
}

/**
 * Everyone still carrying a condition in the chosen session.
 *
 * An absent class name means the whole year, because "who is still provisional
 * anywhere" is the question a head asks near the end of a term, and asking it
 * class by class is how a child gets missed.
 */
export async function loadProvisional(
  input: unknown,
): Promise<ActionResult<PromotionRegisterStudent[]>> {
  const parsed = loadPromotionRegisterSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion');
    const supabase = await createClient();

    let query = supabase
      .from('students')
      .select(REGISTER_COLUMNS)
      .eq('academic_session_id', parsed.data.sessionId)
      .eq('promotion_kind', 'provisional')
      .is('provisional_cleared_at', null)
      .order('class_name', { nullsFirst: false })
      .order('section', { nullsFirst: false })
      .order('roll_no', { nullsFirst: false })
      .order('first_name', { nullsFirst: false })
      .limit(500);

    if (parsed.data.className) query = query.eq('class_name', parsed.data.className);

    const { data, error } = await query;
    if (error) return failed(error, { action: 'loadProvisional' });

    return ok((data ?? []).map(toRegisterStudent));
  } catch (error) {
    return failed(error, { action: 'loadProvisional' });
  }
}

/** Where an undo sends a child: the class and section of the row they came from. */
export interface PromotionBackTo {
  class_name: string | null;
  section: string | null;
  session_id: string | null;
}

/** A row of the undo list — a register row, plus where undoing it sends them. */
export interface PromotedIntoStudent extends PromotionRegisterStudent {
  /** Null only if the row they came from has gone, which `revert_promotions` reports as not promoted. */
  back_to: PromotionBackTo | null;
}

/** How many rows the undo list shows at once — a class never comes near it. */
const PROMOTED_LIST_CAP = 500;

/** One literal, for the reason given above `REGISTER_COLUMNS`. */
const PROMOTED_COLUMNS =
  'id, first_name, last_name, admission_no, class_name, section, promotion_kind, provisional_reason, provisional_cleared_at, created_at, promoted_from_id';

/**
 * Everyone who arrived in this session BY promotion — the list an undo is
 * chosen from. Children admitted straight into the year are absent, because
 * there is no promotion of theirs to undo.
 *
 * Each row says where an undo would send it. Since 0625 a promotion can fold a
 * section into another (C into A), so "Grade 2 · Section A" no longer tells
 * the clerk where the child goes back to — the row they came from does.
 *
 * Capped, and the cap is SAID: one row past it is fetched so the screen can
 * tell "exactly 500" from "500 and more", rather than a whole-school list
 * quietly stopping with no way to reach the rest one by one.
 */
export async function loadPromotedInto(
  input: unknown,
): Promise<ActionResult<{ students: PromotedIntoStudent[]; truncated: boolean }>> {
  const parsed = loadPromotionRegisterSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('promotion');
    const supabase = await createClient();

    let query = supabase
      .from('students')
      .select(PROMOTED_COLUMNS)
      .eq('academic_session_id', parsed.data.sessionId)
      .not('promoted_from_id', 'is', null)
      .order('class_name', { nullsFirst: false })
      .order('section', { nullsFirst: false })
      .order('roll_no', { nullsFirst: false })
      .order('first_name', { nullsFirst: false })
      .limit(PROMOTED_LIST_CAP + 1);

    if (parsed.data.className) query = query.eq('class_name', parsed.data.className);

    const { data, error } = await query;
    if (error) return failed(error, { action: 'loadPromotedInto' });

    const rows = (data ?? []).slice(0, PROMOTED_LIST_CAP);

    // The rows they came from, in chunks — 500 ids in one `.in()` is a URL the
    // proxy refuses (see `IN_CHUNK`).
    const sources = await selectAllIn(
      rows.map((row) => row.promoted_from_id).filter((id): id is string => Boolean(id)),
      (chunk) =>
        supabase
          .from('students')
          .select('id, class_name, section, academic_session_id')
          .in('id', chunk),
      { label: 'loadPromotedInto.sources' },
    );
    const sourceById = new Map(sources.map((source) => [source.id, source]));

    return ok({
      students: rows.map((row) => {
        const source = row.promoted_from_id ? sourceById.get(row.promoted_from_id) : undefined;
        return {
          ...toRegisterStudent(row),
          back_to: source
            ? {
                class_name: source.class_name,
                section: source.section,
                session_id: source.academic_session_id,
              }
            : null,
        };
      }),
      truncated: (data ?? []).length > PROMOTED_LIST_CAP,
    });
  } catch (error) {
    return failed(error, { action: 'loadPromotedInto' });
  }
}
