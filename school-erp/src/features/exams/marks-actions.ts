'use server';

import { revalidatePath } from 'next/cache';

import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { loadMarkContext, writeActivityMarks, type MarkContext } from '@/features/exams/marks-write';
import {
  notifyMarksReviewed,
  notifyMarksSubmitted,
  notifyMarksUnlocked,
} from '@/features/exams/marks-notify';
import { approvalIsOn } from '@/features/exams/approval-settings';
import { loadExamEntryScope } from '@/features/exams/entry-scope';
import {
  reviewMarksBulkSchema,
  reviewMarksSchema,
  saveActivityMarksSchema,
  submitMarksSchema,
  unlockMarksSchema,
} from '@/features/exams/marks-schema';
import type { ExamBatchStatus } from '@/types/database';

/**
 * Mark entry and the approval workflow.
 *
 * EX-2 of docs/architecture/17-examination-module.md. Nothing here decides
 * whether marks may move — 0105's trigger does, and it refuses a write against
 * an approved batch or a locked exam whatever this file thinks. These actions
 * exist to shape the payload, name the act in the audit trail, and turn the
 * trigger's `raise` into a sentence the screen can show.
 */

export async function saveActivityMarks(
  input: unknown,
): Promise<ActionResult<{ saved: number; cleared: number }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = saveActivityMarksSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const context = await loadMarkContext(parsed.data.subject_map_id);
    if (!context) return fail('That subject is no longer mapped to this assessment.');
    if (context.activities.length === 0) {
      return fail('This subject has no activities to key marks against.');
    }

    const written = await writeActivityMarks({
      schoolId: session.schoolId,
      userId: session.userId,
      context,
      rows: parsed.data.rows,
    });
    if (!written.ok) return fail(written.error);

    await recordAudit({
      action: 'update',
      entityType: 'exam_marks',
      entityId: context.map.id,
      summary:
        `Keyed ${written.data.saved} activity mark(s)` +
        (written.data.cleared ? `, cleared ${written.data.cleared}` : ''),
    });

    revalidatePath(`/exams/${context.map.exam_id}`);
    return ok(written.data);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveActivityMarks' });
  }
}

/* -------------------------------------------------------------------------- */
/* The approval workflow — §4.3                                               */
/* -------------------------------------------------------------------------- */

/**
 * The batch this screen is acting on, and how to label it in a message.
 *
 * ── Why the whole-class row is a FALLBACK rather than a separate batch ─────
 * `loadSubjectGrid` resolves the status it shows as "this section's batch, or
 * the whole-class one" — the same order `exam_batch_status()` uses in the
 * database. The workflow bar posts the section it is filtered to, so a screen
 * showing a whole-class `approved` used to Unlock by INSERTING a fresh
 * section-level `draft` and leaving the approved row standing: the button the
 * reviewer pressed and the batch they were looking at were two different rows,
 * and the audit trail grew one entry per section for an act that happened once.
 * Resolving here in the same order means the write lands on the row the screen
 * read.
 */
async function findBatch(
  subjectMapId: string,
  sectionId: string | null,
): Promise<{ id: string; status: ExamBatchStatus; section_id: string | null; submitted_by: string | null } | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('exam_mark_batches')
    .select('id, status, section_id, submitted_by')
    .eq('subject_map_id', subjectMapId);

  const rows = (data ?? []) as {
    id: string;
    status: ExamBatchStatus;
    section_id: string | null;
    submitted_by: string | null;
  }[];

  return (
    (sectionId ? rows.find((row) => row.section_id === sectionId) : null) ??
    rows.find((row) => row.section_id === null) ??
    null
  );
}

/** "Grade 6 B · Mathematics", for a bell that has to say what is waiting. */
async function describeBatch(context: MarkContext, sectionId: string | null) {
  const supabase = await createClient();
  const [{ data: exam }, { data: klass }, { data: section }, { data: allocation }] =
    await Promise.all([
      supabase.from('exams').select('name').eq('id', context.map.exam_id).maybeSingle(),
      supabase.from('classes').select('name').eq('id', context.map.class_id).maybeSingle(),
      sectionId
        ? supabase.from('sections').select('name').eq('id', sectionId).maybeSingle()
        : Promise.resolve({ data: null as { name: string } | null }),
      supabase
        .from('class_subjects')
        .select('subject_id')
        .eq('id', context.map.class_subject_id)
        .maybeSingle(),
    ]);

  const { data: subject } = allocation?.subject_id
    ? await supabase.from('subjects').select('name').eq('id', allocation.subject_id).maybeSingle()
    : { data: null as { name: string } | null };

  return {
    examName: exam?.name ?? 'this assessment',
    classLabel: [klass?.name, section?.name].filter(Boolean).join(' ') || 'this class',
    subjectLabel: subject?.name ?? 'this subject',
  };
}

/**
 * The two questions 0563 made the school's to answer, asked of the server
 * rather than trusted from the screen.
 *
 * `exam_may_approve()` reads the mode, the named list and the section's class
 * teacher in one place, so a tab left open before an administrator changed the
 * policy cannot act on the policy it was rendered under.
 */
async function assertMayApprove(
  subjectMapId: string,
  sectionId: string | null,
): Promise<string | null> {
  const scope = await loadExamEntryScope();
  if (!approvalIsOn(scope.approval.mode)) {
    return 'This school does not use mark approval — marks are final when they are saved. Turn approval on under Settings › Result rules if you want a signing step.';
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('exam_may_approve', {
    p_map_id: subjectMapId,
    p_section_id: sectionId,
  });
  if (error) return describeError(error);
  if (data !== true) {
    return scope.approval.mode === 'class_teacher'
      ? 'Only the class teacher of this section may sign these marks off.'
      : 'Only the staff this school named as mark approvers may sign these marks off.';
  }
  return null;
}

/**
 * Where a bell about this batch should land: the entry board, already filtered
 * to the class, section, assessment and subject the message is about.
 *
 * `map:<id>` is the board's own subject token — see `marks-entry.ts`. A link to
 * `/exams/marks` with nothing on it would hand a teacher four empty pickers and
 * the question they were just told the answer to.
 */
function marksHref(context: MarkContext, sectionId: string | null): string {
  const params = new URLSearchParams({
    class: context.map.class_id,
    exam: context.map.exam_id,
    subjects: `map:${context.map.id}`,
  });
  if (sectionId) params.set('section', sectionId);
  return `/exams/marks?${params.toString()}`;
}

/**
 * Move one subject-section's batch to a new state.
 *
 * Read-then-write rather than an upsert: the uniqueness of a batch is carried
 * by two PARTIAL indexes (one for a section, one for the whole class), and
 * PostgREST cannot infer a partial index for `on conflict`. Guessing would
 * create a second batch for the same marks, which is exactly the row that makes
 * an approval trail unanswerable.
 *
 * ── Why the row count is checked ──────────────────────────────────────────
 * An UPDATE that RLS refuses matches no row and is not an error. Until 0560 the
 * write policy on this table asked for the EDIT grant while the app gated
 * approving on `approve`, so a reviewer holding exactly what the product tells
 * a school to give them got "Marks approved." followed by a batch that had not
 * moved — and, after an Unlock, marks that went on refusing every keystroke.
 * `select('id')` turns a refused write into a sentence instead of a lie.
 */
async function moveBatch(
  subjectMapId: string,
  sectionId: string | null,
  next: ExamBatchStatus,
  patch: Record<string, unknown>,
): Promise<ActionResult<{ status: ExamBatchStatus; batchId: string; submittedBy: string | null }>> {
  const context = await loadMarkContext(subjectMapId);
  if (!context) return fail('That subject is no longer mapped to this assessment.');
  const { map } = context;
  const supabase = await createClient();

  const existing = await findBatch(subjectMapId, sectionId);

  if (existing) {
    const { data, error } = await supabase
      .from('exam_mark_batches')
      .update({ status: next, ...patch })
      .eq('id', existing.id)
      .select('id');
    if (error) return failed(error, { action: 'moveBatch' });
    if ((data ?? []).length === 0) return fail(REFUSED);
    revalidatePath(`/exams/${map.exam_id}`);
    revalidatePath('/exams/approvals');
    return ok({ status: next, batchId: existing.id, submittedBy: existing.submitted_by });
  }

  const { data, error } = await supabase
    .from('exam_mark_batches')
    .insert({
      school_id: map.school_id,
      exam_id: map.exam_id,
      subject_map_id: subjectMapId,
      class_id: map.class_id,
      section_id: sectionId,
      status: next,
      ...patch,
    })
    .select('id');
  if (error) return failed(error, { action: 'moveBatch' });
  if ((data ?? []).length === 0) return fail(REFUSED);

  revalidatePath(`/exams/${map.exam_id}`);
  revalidatePath('/exams/approvals');
  return ok({ status: next, batchId: data![0].id, submittedBy: null });
}

const REFUSED =
  'Your account may not change this batch. Ask an administrator for the ' +
  'Approve permission on Examinations — or, if the class is outside your scope, ' +
  'for somebody who covers it to act instead.';

export async function submitMarks(input: unknown): Promise<ActionResult<{ status: ExamBatchStatus }>> {
  try {
    const session = await requirePage('exams', 'edit');
    const parsed = submitMarksSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const scope = await loadExamEntryScope();
    if (!approvalIsOn(scope.approval.mode)) {
      return fail(
        'This school does not use mark approval — the marks you saved are already final.',
      );
    }

    const result = await moveBatch(parsed.data.subject_map_id, parsed.data.section_id, 'submitted', {
      submitted_by: session.userId,
      submitted_at: new Date().toISOString(),
      review_note: null,
    });

    if (result.ok) {
      await recordAudit({
        action: 'submit',
        entityType: 'exam_mark_batch',
        entityId: parsed.data.subject_map_id,
        summary: 'Marks submitted for approval',
      });

      const context = await loadMarkContext(parsed.data.subject_map_id);
      if (context) {
        const label = await describeBatch(context, parsed.data.section_id);
        await notifyMarksSubmitted({
          schoolId: session.schoolId,
          batchId: result.data.batchId,
          actorId: session.userId,
          approval: scope.approval,
          classId: context.map.class_id,
          sectionId: parsed.data.section_id,
          ...label,
        });
      }
    }
    return result;
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'submitMarks' });
  }
}

/**
 * Approve, or send back with a remark.
 *
 * Behind `approve` rather than `edit`: the whole value of the step is that the
 * person who keyed the marks is not the person who signs them off.
 */
export async function reviewMarks(input: unknown): Promise<ActionResult<{ status: ExamBatchStatus }>> {
  try {
    const session = await requirePage('exams', 'approve');

    /**
     * The year, asked explicitly.
     *
     * `requirePage(page, 'approve')` does NOT run the year check — the lock in
     * `requirePage` is conditional on `mode === 'edit'`. So this action, which
     * freezes or frees a batch of marks, has been writable against a closed
     * academic year since it was written. Same hole, same shape, as the five
     * found in `publish-actions` and `result-run-actions`; it survived the
     * sweep because `moveBatch` does the writing and `ci:yearlock` was looking
     * for a literal `.update(` in the action's own body.
     */
    const year = await getAcademicYear();
    if (year.isHistorical) return fail(readOnlyMessage(year));
    const parsed = reviewMarksSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const refusal = await assertMayApprove(parsed.data.subject_map_id, parsed.data.section_id);
    if (refusal) return fail(refusal);

    const next: ExamBatchStatus = parsed.data.approve ? 'approved' : 'sent_back';

    const result = await moveBatch(parsed.data.subject_map_id, parsed.data.section_id, next, {
      reviewed_by: session.userId,
      reviewed_at: new Date().toISOString(),
      review_note: parsed.data.note,
    });

    if (result.ok) {
      await recordAudit({
        action: parsed.data.approve ? 'approve' : 'reject',
        entityType: 'exam_mark_batch',
        entityId: parsed.data.subject_map_id,
        summary: parsed.data.approve
          ? 'Marks approved and locked'
          : `Marks sent back${parsed.data.note ? `: ${parsed.data.note}` : ''}`,
      });

      const context = await loadMarkContext(parsed.data.subject_map_id);
      if (context) {
        const label = await describeBatch(context, parsed.data.section_id);
        await notifyMarksReviewed({
          batchId: result.data.batchId,
          submittedBy: result.data.submittedBy,
          actorId: session.userId,
          approved: parsed.data.approve,
          note: parsed.data.note ?? '',
          marksHref: marksHref(context, parsed.data.section_id),
          ...label,
        });
      }
    }
    return result;
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reviewMarks' });
  }
}

/**
 * Sign off several batches at once, from the approval queue.
 *
 * ── Why it reports per batch rather than failing the lot ──────────────────
 * A morning's queue spans several classes, and a reviewer scoped to some of
 * them will be refused on the rest. Aborting on the first refusal would leave
 * the person with no idea which of the twelve went through, so each is
 * attempted and the answer says how many moved and names the first that did
 * not.
 */
export async function reviewMarksBulk(
  input: unknown,
): Promise<ActionResult<{ moved: number; refused: number }>> {
  try {
    const session = await requirePage('exams', 'approve');

    /**
     * The year, asked explicitly.
     *
     * `requirePage(page, 'approve')` does NOT run the year check — the lock in
     * `requirePage` is conditional on `mode === 'edit'`. So this action, which
     * freezes or frees a batch of marks, has been writable against a closed
     * academic year since it was written. Same hole, same shape, as the five
     * found in `publish-actions` and `result-run-actions`; it survived the
     * sweep because `moveBatch` does the writing and `ci:yearlock` was looking
     * for a literal `.update(` in the action's own body.
     */
    const year = await getAcademicYear();
    if (year.isHistorical) return fail(readOnlyMessage(year));
    const parsed = reviewMarksBulkSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const next: ExamBatchStatus = parsed.data.approve ? 'approved' : 'sent_back';
    let moved = 0;
    let refused = 0;
    let firstError: string | null = null;

    for (const target of parsed.data.targets) {
      const refusal = await assertMayApprove(target.subject_map_id, target.section_id);
      if (refusal) {
        refused += 1;
        firstError ??= refusal;
        continue;
      }

      const result = await moveBatch(target.subject_map_id, target.section_id, next, {
        reviewed_by: session.userId,
        reviewed_at: new Date().toISOString(),
        review_note: parsed.data.note,
      });

      if (!result.ok) {
        refused += 1;
        firstError ??= result.error;
        continue;
      }

      moved += 1;
      const context = await loadMarkContext(target.subject_map_id);
      if (context) {
        const label = await describeBatch(context, target.section_id);
        await notifyMarksReviewed({
          batchId: result.data.batchId,
          submittedBy: result.data.submittedBy,
          actorId: session.userId,
          approved: parsed.data.approve,
          note: parsed.data.note ?? '',
          marksHref: marksHref(context, target.section_id),
          ...label,
        });
      }
    }

    if (moved > 0) {
      await recordAudit({
        action: parsed.data.approve ? 'approve' : 'reject',
        entityType: 'exam_mark_batch',
        entityId: parsed.data.targets[0].subject_map_id,
        summary: parsed.data.approve
          ? `Approved ${moved} mark batch(es) from the approval queue`
          : `Sent back ${moved} mark batch(es)${parsed.data.note ? `: ${parsed.data.note}` : ''}`,
      });
    }

    if (moved === 0) return fail(firstError ?? REFUSED);

    revalidatePath('/exams/approvals');
    return ok({ moved, refused });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reviewMarksBulk' });
  }
}

/**
 * §4.3's explicit unlock. The reason is mandatory in the schema, because an
 * unlock with no recorded cause is the row an audit asks about and nobody can
 * answer.
 */
export async function unlockMarks(input: unknown): Promise<ActionResult<{ status: ExamBatchStatus }>> {
  try {
    const session = await requirePage('exams', 'approve');

    /**
     * The year, asked explicitly.
     *
     * `requirePage(page, 'approve')` does NOT run the year check — the lock in
     * `requirePage` is conditional on `mode === 'edit'`. So this action, which
     * freezes or frees a batch of marks, has been writable against a closed
     * academic year since it was written. Same hole, same shape, as the five
     * found in `publish-actions` and `result-run-actions`; it survived the
     * sweep because `moveBatch` does the writing and `ci:yearlock` was looking
     * for a literal `.update(` in the action's own body.
     */
    const year = await getAcademicYear();
    if (year.isHistorical) return fail(readOnlyMessage(year));
    const parsed = unlockMarksSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const result = await moveBatch(parsed.data.subject_map_id, parsed.data.section_id, 'draft', {
      unlocked_by: session.userId,
      unlocked_at: new Date().toISOString(),
      unlock_reason: parsed.data.reason,
    });

    if (result.ok) {
      await recordAudit({
        action: 'unlock',
        entityType: 'exam_mark_batch',
        entityId: parsed.data.subject_map_id,
        summary: `Marks unlocked: ${parsed.data.reason}`,
      });

      const context = await loadMarkContext(parsed.data.subject_map_id);
      if (context) {
        const label = await describeBatch(context, parsed.data.section_id);
        await notifyMarksUnlocked({
          batchId: result.data.batchId,
          submittedBy: result.data.submittedBy,
          actorId: session.userId,
          reason: parsed.data.reason,
          marksHref: marksHref(context, parsed.data.section_id),
          ...label,
        });
      }
    }
    return result;
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'unlockMarks' });
  }
}
