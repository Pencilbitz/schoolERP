'use server';

import { revalidatePath } from 'next/cache';

import {
  fail,
  failed,
  ok,
  toFieldErrors,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { audienceSchema, formSchema, isAnswerable, type FormInput } from './schema';

/**
 * The school's half of parent forms: build, publish, close.
 *
 * Gated by `communication` throughout — a form is the school asking families a
 * question, and the person who sends the circular is the person who sends the
 * form. See the head of migration 0308.
 */

const LIST_PATH = '/communication/forms';

/* -------------------------------------------------------------------------- */
/* Building                                                                   */
/* -------------------------------------------------------------------------- */

export async function saveParentForm(
  formId: string | null,
  input: FormInput,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('communication', 'edit');
    const parsed = formSchema.safeParse(input);
    if (!parsed.success) return fail('Check the form', toFieldErrors(parsed.error));
    const values = parsed.data;

    const supabase = await createClient();

    /*
     * A published form's QUESTIONS are frozen; its dates and title are not.
     *
     * Re-ordering or deleting a question under a form that already has answers
     * would silently re-attach every answer to the wrong column of the export —
     * the answer rows point at question ids, so a deleted question takes its
     * answers with it and a re-ordered one moves the heading, not the data. A
     * school that needs a different question after publishing closes this form
     * and issues another; that is a worse afternoon than editing, and a much
     * better one than a spreadsheet nobody can trust.
     */
    let frozen = false;
    if (formId) {
      const { data: existing, error: readError } = await supabase
        .from('parent_forms')
        .select('status')
        .eq('id', formId)
        .maybeSingle();
      if (readError) return failed(readError, { action: 'saveParentForm' });
      if (!existing) return fail('That form no longer exists.');
      frozen = existing.status !== 'draft';
    }

    const header = {
      school_id: session.schoolId,
      title: values.title,
      description: values.description,
      opens_on: values.opens_on,
      closes_on: values.closes_on,
      allow_edit: values.allow_edit,
    };

    let id = formId;
    if (id) {
      const { error } = await supabase.from('parent_forms').update(header).eq('id', id);
      if (error) return failed(error, { action: 'saveParentForm' });
    } else {
      const { data, error } = await supabase
        .from('parent_forms')
        .insert({ ...header, created_by: session.userId })
        .select('id')
        .single();
      if (error) return failed(error, { action: 'saveParentForm' });
      id = data.id;
    }

    if (!frozen) {
      const saved = await replaceQuestions(supabase, session.schoolId, id, values.questions);
      if (!saved.ok) return saved;
    }

    revalidatePath(LIST_PATH);
    revalidatePath(`${LIST_PATH}/${id}`);
    return ok({ id });
  } catch (error) {
    return failed(error, { action: 'saveParentForm' });
  }
}

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * Rewrite a draft's question list wholesale.
 *
 * ── Why delete-then-insert, and why that is safe HERE ──────────────────────
 * Diffing would be the right answer if answers could exist, because a delete
 * takes its answers with it. They cannot: this runs only for a `draft`, and a
 * draft has never been visible to a family. So the simple thing is also the
 * correct thing, and the builder gets to treat position as an array index
 * rather than as a value to reconcile.
 *
 * ── Why ids are preserved across the rewrite ───────────────────────────────
 * A condition points at a question id. Re-inserting every row with a fresh id
 * would break every condition on the form on the first save after wiring one.
 * So a block that already has an id keeps it, and only genuinely new blocks are
 * left for the database to name.
 */
async function replaceQuestions(
  supabase: Client,
  schoolId: string,
  formId: string,
  questions: ReturnType<typeof formSchema.parse>['questions'],
): Promise<ActionResult<null>> {
  const { error: clearError } = await supabase
    .from('parent_form_questions')
    .delete()
    .eq('form_id', formId);
  if (clearError) return failed(clearError, { action: 'replaceQuestions' });

  if (questions.length === 0) return ok(null);

  const rows = questions.map((q, index) => ({
    ...(q.id ? { id: q.id } : {}),
    school_id: schoolId,
    form_id: formId,
    position: index + 1,
    kind: q.kind,
    label: q.label,
    help_text: q.help_text,
    // A section heading is never required and never carries choices, whatever
    // the builder had in those fields before the kind was switched.
    is_required: isAnswerable(q.kind) ? q.is_required : false,
    options: q.kind === 'yes_no' || !isAnswerable(q.kind) ? [] : q.options,
    settings: q.settings,
    show_when_question_id: q.show_when_question_id,
    show_when_values: q.show_when_values,
  }));

  const { error } = await supabase.from('parent_form_questions').insert(rows);
  if (error) return failed(error, { action: 'replaceQuestions' });
  return ok(null);
}

/* -------------------------------------------------------------------------- */
/* Issuing                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Publish, or re-issue to children admitted since.
 *
 * Both are the same call. `parent_form_publish` is additive — it never removes
 * a recipient — so the school can widen an audience without orphaning the
 * answers already given under the narrower one.
 */
export async function publishParentForm(
  formId: string,
  audience: unknown,
): Promise<ActionResult<{ added: number }>> {
  try {
    await requirePage('communication', 'edit');
    const parsed = audienceSchema.safeParse(audience);
    if (!parsed.success) return fail('Choose who this form goes to', toFieldErrors(parsed.error));

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('parent_form_publish', {
      p_form_id: formId,
      p_audience: parsed.data,
    });

    // The RPC raises sentences meant for a human — "Add at least one question
    // before publishing this form." `describeError` passes those through, and
    // swallowing `error.message` here would turn every one of them into a
    // generic failure the office cannot act on.
    if (error) return failed(error, { action: 'publishParentForm' });

    revalidatePath(LIST_PATH);
    revalidatePath(`${LIST_PATH}/${formId}`);
    return ok({ added: data ?? 0 });
  } catch (error) {
    return failed(error, { action: 'publishParentForm' });
  }
}

/** Stop accepting answers. Everything stays readable, to the school and the family. */
export async function closeParentForm(formId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('communication', 'edit');
    const supabase = await createClient();
    const { error } = await supabase
      .from('parent_forms')
      .update({ status: 'closed', closed_at: new Date().toISOString() })
      .eq('id', formId);
    if (error) return failed(error, { action: 'closeParentForm' });

    revalidatePath(LIST_PATH);
    revalidatePath(`${LIST_PATH}/${formId}`);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'closeParentForm' });
  }
}

/**
 * Re-open a closed form.
 *
 * Deliberately clears `closes_on` if that date has passed — otherwise the form
 * re-opens and shuts again on the same render, and the office presses the
 * button three times before working out why nothing happened.
 */
export async function reopenParentForm(formId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data: form, error: readError } = await supabase
      .from('parent_forms')
      .select('closes_on')
      .eq('id', formId)
      .maybeSingle();
    if (readError) return failed(readError, { action: 'reopenParentForm' });
    if (!form) return fail('That form no longer exists.');

    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const expired = form.closes_on !== null && form.closes_on < today;

    const { error } = await supabase
      .from('parent_forms')
      .update({ status: 'published', closed_at: null, ...(expired ? { closes_on: null } : {}) })
      .eq('id', formId);
    if (error) return failed(error, { action: 'reopenParentForm' });

    revalidatePath(LIST_PATH);
    revalidatePath(`${LIST_PATH}/${formId}`);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'reopenParentForm' });
  }
}

/**
 * Delete a form.
 *
 * Refused once it has been published, and not for a technical reason: the
 * answers are the families' statements, and a consent form that can be deleted
 * is a consent form that cannot be relied on afterwards. A published form is
 * closed, not removed.
 */
export async function deleteParentForm(formId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data: form, error: readError } = await supabase
      .from('parent_forms')
      .select('status')
      .eq('id', formId)
      .maybeSingle();
    if (readError) return failed(readError, { action: 'deleteParentForm' });
    if (!form) return ok(null);
    if (form.status !== 'draft') {
      return fail('This form has already gone out. Close it instead of deleting it.');
    }

    const { error } = await supabase.from('parent_forms').delete().eq('id', formId);
    if (error) return failed(error, { action: 'deleteParentForm' });

    revalidatePath(LIST_PATH);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteParentForm' });
  }
}
