'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';

import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createClient } from '@/lib/supabase/server';
import type { ParentFormQuestionRow, ParentFormUpload } from '@/types/database';
import { UPLOAD_BUCKET, extensionOf } from './files';
import {
  isAnswerable,
  missingRequired,
  visibleQuestionIds,
  type AnswerMap,
} from './schema';
import { acceptsFileName, describeAccept } from './file-types';

/**
 * The family's half: filling a form in, attaching files to it, sending it.
 *
 * Everything here authorises through `requireParentPage('parent_forms', …)` —
 * never `requirePage`, which checks the dashboard's grants and would refuse a
 * parent every time. Underneath, migration 0308's policies re-decide the same
 * questions in the database, so an action that forgot a check would write
 * nothing rather than the wrong thing.
 */

const PORTAL_PATH = '/parent/forms';

/* -------------------------------------------------------------------------- */
/* The one preflight every write here shares                                  */
/* -------------------------------------------------------------------------- */

interface WriteContext {
  supabase: Awaited<ReturnType<typeof createClient>>;
  schoolId: string;
  userId: string;
  questions: ParentFormQuestionRow[];
  responseId: string;
  allowEdit: boolean;
  alreadySubmitted: boolean;
}

/**
 * Resolve the child, the form and the draft response in one place.
 *
 * ── Why the response row is created here, lazily ───────────────────────────
 * A file upload needs a `response_id` to hang off, and a parent's first act on
 * a form with an upload question is very often to attach the photograph before
 * typing anything. Creating the row when the form is merely OPENED would fill
 * the school's "started, not sent" count with families who glanced at it and
 * closed it. Creating it on the first actual write gets both right.
 */
async function openForWriting(
  formId: string,
  studentId: string,
): Promise<ActionResult<WriteContext>> {
  const session = await requireParentPage('parent_forms', 'edit');

  // `session.children` comes from `my_children()`, built on
  // `iam.guardian_student_ids()`. An id posted by hand is simply not in it.
  if (!session.children.some((child) => child.id === studentId)) {
    return fail('That child is not linked to this login.');
  }

  /*
   * Not into a year the family has left, or has not started.
   *
   * The portal's rule is that every write checks this, and forms were the one
   * write that never did — `payMyChildsFees` and `applyStudentLeave` both
   * refuse here and this did not, on any of its four endpoints. The year
   * switcher makes the whole portal readable in another session and the banner
   * above the page promises that session cannot be acted on; an answer
   * submitted under it is a row against an enrolment the child was promoted
   * out of, which no member of staff is ever going to look at.
   *
   * It sits in `openForWriting` rather than in the four callers because that
   * is what makes it true of all of them — saving a draft, submitting,
   * attaching a file and removing one all come through here, and a check
   * copied four times is a check that will be three next time an endpoint is
   * added.
   *
   * The sentence names the year, the way the leave refusal does, because
   * "switch back" is only an instruction if the reader knows where they are.
   */
  if (session.isReadOnlyYear) {
    return fail(
      `You are viewing ${session.activeYear?.name ?? 'another year'}. Switch back to the current year to answer this form.`,
    );
  }

  const supabase = await createClient();

  const [{ data: form, error: formError }, { data: questions, error: questionError }] =
    await Promise.all([
      supabase
        .from('parent_forms')
        .select('id, status, allow_edit')
        .eq('id', formId)
        .maybeSingle(),
      supabase
        .from('parent_form_questions')
        .select('*')
        .eq('form_id', formId)
        .order('position'),
    ]);

  if (formError) return failed(formError, { action: 'openForWriting' });
  if (questionError) return failed(questionError, { action: 'openForWriting' });
  if (!form) return fail('That form is no longer available.');

  // The database says the same thing in `parent_form_is_open()`; this is here so
  // the parent gets a sentence instead of a silent refusal.
  const { data: isOpen } = await supabase.rpc('parent_form_is_open', { p_form_id: formId });
  if (!isOpen) return fail('This form has closed and is no longer accepting answers.');

  const { data: existing, error: responseError } = await supabase
    .from('parent_form_responses')
    .select('id, status')
    .eq('form_id', formId)
    .eq('student_id', studentId)
    .maybeSingle();
  if (responseError) return failed(responseError, { action: 'openForWriting' });

  if (existing && existing.status === 'submitted' && !form.allow_edit) {
    return fail('This form has already been sent and cannot be changed.');
  }

  let responseId = existing?.id ?? null;
  if (!responseId) {
    const { data: created, error: createError } = await supabase
      .from('parent_form_responses')
      .insert({
        school_id: session.schoolId,
        form_id: formId,
        student_id: studentId,
        status: 'draft',
      })
      .select('id')
      .single();
    if (createError) return failed(createError, { action: 'openForWriting' });
    responseId = created.id;
  }

  return ok({
    supabase,
    schoolId: session.schoolId,
    userId: session.userId,
    questions: (questions ?? []) as ParentFormQuestionRow[],
    responseId,
    allowEdit: form.allow_edit,
    alreadySubmitted: existing?.status === 'submitted',
  });
}

/* -------------------------------------------------------------------------- */
/* Writing the answers                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Split each answer across the five typed columns and upsert it.
 *
 * Which column takes which kind is THE write contract, and it is written out
 * once — in the header above `answerFromRow` in `./schema.ts` — rather than
 * being inferred from the expression below. Any client that writes
 * `parent_form_answers` is holding to that contract or breaking it; the phone
 * app broke it by putting all eleven kinds in `answer_text`, and every reading
 * end now goes through `answerFromRow` to repair the rows that left behind.
 *
 * ── Why all four scalar columns are named on every row ─────────────────────
 * Not for tidiness. The upsert conflicts on `(response_id, question_id)` and
 * therefore UPDATES, so a write that named only the column it had something to
 * say about would leave the previous answer standing in one of the others — a
 * parent changing a set of ticks to a typed sentence would leave the old ticks
 * behind, and the office would go on reading them. Naming all four means the
 * row always describes exactly one answer.
 *
 * `files` is deliberately NOT written here. Uploads are their own action with
 * their own storage side effect, and letting a draft save carry a file list
 * would mean a stale client could resurrect an attachment the parent had just
 * removed — or drop one they had just added from another tab.
 */
async function persistAnswers(
  ctx: WriteContext,
  answers: AnswerMap,
): Promise<ActionResult<null>> {
  const answerable = ctx.questions.filter((q) => isAnswerable(q.kind));
  const visible = visibleQuestionIds(ctx.questions, answers);

  const rows = [];
  const clear: string[] = [];

  for (const question of answerable) {
    if (question.kind === 'file') continue; // Owned by the upload actions.

    /*
     * An answer to a question that is no longer on screen is DISCARDED.
     *
     * A parent ticks "travels by bus", names a stop, then changes their mind
     * and ticks "no". Keeping the stop would put an answer in the export
     * against a child who does not ride the bus, and the school would act on
     * it. What the parent can see is what the parent has said.
     */
    if (!visible.has(question.id)) {
      clear.push(question.id);
      continue;
    }

    const value = answers[question.id];
    if (!value) {
      clear.push(question.id);
      continue;
    }

    const isMulti = question.kind === 'multi_choice';
    const number =
      question.kind === 'number' || question.kind === 'rating'
        ? typeof value.number === 'number' && Number.isFinite(value.number)
          ? value.number
          : null
        : null;

    const row = {
      school_id: ctx.schoolId,
      response_id: ctx.responseId,
      question_id: question.id,
      answer_text: isMulti || question.kind === 'number' || question.kind === 'rating' || question.kind === 'date'
        ? null
        : (value.text ?? null) || null,
      answer_number: number,
      answer_date: question.kind === 'date' ? (value.date ?? null) || null : null,
      answer_options: isMulti ? (value.options ?? []) : [],
    };

    const empty =
      row.answer_text === null &&
      row.answer_number === null &&
      row.answer_date === null &&
      row.answer_options.length === 0;

    if (empty) clear.push(question.id);
    else rows.push(row);
  }

  if (clear.length > 0) {
    const { error } = await ctx.supabase
      .from('parent_form_answers')
      .delete()
      .eq('response_id', ctx.responseId)
      .in('question_id', clear);
    if (error) return failed(error, { action: 'persistAnswers' });
  }

  if (rows.length > 0) {
    const { error } = await ctx.supabase
      .from('parent_form_answers')
      .upsert(rows, { onConflict: 'response_id,question_id' });
    if (error) return failed(error, { action: 'persistAnswers' });
  }

  return ok(null);
}

/** Keep what has been typed so far, without telling the school anything. */
export async function saveParentFormDraft(
  formId: string,
  studentId: string,
  answers: AnswerMap,
): Promise<ActionResult<null>> {
  try {
    const opened = await openForWriting(formId, studentId);
    if (!opened.ok) return opened;

    const written = await persistAnswers(opened.data, answers);
    if (!written.ok) return written;

    revalidatePath(`${PORTAL_PATH}/${formId}`);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveParentFormDraft' });
  }
}

/**
 * Send it.
 *
 * The required-question check is re-run HERE against the same
 * `missingRequired` the screen used, because the client's opinion is not a
 * check — and because a question hidden by a condition must not be required,
 * which is a rule that only holds if both sides compute visibility the same
 * way. They do: it is one function, in `schema.ts`.
 */
export async function submitParentForm(
  formId: string,
  studentId: string,
  answers: AnswerMap,
): Promise<ActionResult<null>> {
  try {
    const opened = await openForWriting(formId, studentId);
    if (!opened.ok) return opened;
    const ctx = opened.data;

    const written = await persistAnswers(ctx, answers);
    if (!written.ok) return written;

    // File answers live in storage, so the check reads them back rather than
    // trusting the map the browser posted.
    const { data: fileRows } = await ctx.supabase
      .from('parent_form_answers')
      .select('question_id, files')
      .eq('response_id', ctx.responseId);

    const withFiles: AnswerMap = { ...answers };
    for (const row of fileRows ?? []) {
      withFiles[row.question_id] = {
        ...withFiles[row.question_id],
        files: (row.files ?? []) as ParentFormUpload[],
      };
    }

    const missing = missingRequired(ctx.questions, withFiles);
    if (missing.length > 0) {
      const names = missing.slice(0, 3).map((q) => `“${q.label}”`).join(', ');
      const more = missing.length > 3 ? ` and ${missing.length - 3} more` : '';
      return fail(`Please answer ${names}${more} before sending.`);
    }

    const { error } = await ctx.supabase
      .from('parent_form_responses')
      .update({
        status: 'submitted',
        submitted_by: ctx.userId,
        submitted_at: new Date().toISOString(),
      })
      .eq('id', ctx.responseId);
    if (error) return failed(error, { action: 'submitParentForm' });

    revalidatePath(PORTAL_PATH);
    revalidatePath(`${PORTAL_PATH}/${formId}`);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'submitParentForm' });
  }
}

/* -------------------------------------------------------------------------- */
/* Attachments                                                                */
/* -------------------------------------------------------------------------- */

/** The bucket's own ceiling (0308). Checked here so the parent gets a sentence. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Attach one file to one question.
 *
 * ── Why the object is named with a uuid ────────────────────────────────────
 * The readable name — `Arjun_Kumar_ADM1042_VI-A.pdf` — is derived at DOWNLOAD,
 * not stored. See the head of `files.ts`: a name baked in at upload asserts a
 * class the child may have left by the time anybody opens it. The path is
 * `{school}/{form}/{student}/{uuid}{ext}`, which is also what lets the storage
 * policies check the tenant and the child from the path itself.
 *
 * ── Why the row is written after the upload ────────────────────────────────
 * The other order leaves a row pointing at bytes that never arrived, which the
 * export then reports as a file the office cannot find. This order can leave an
 * orphaned object in the bucket if the row write fails — invisible, costs a few
 * kilobytes, and is the cheaper of the two failures by a wide margin.
 */
export async function uploadParentFormFile(
  formData: FormData,
): Promise<ActionResult<{ files: ParentFormUpload[] }>> {
  try {
    const formId = String(formData.get('formId') ?? '');
    const studentId = String(formData.get('studentId') ?? '');
    const questionId = String(formData.get('questionId') ?? '');
    const file = formData.get('file');

    if (!(file instanceof File) || file.size === 0) return fail('Choose a file to upload.');
    if (file.size > MAX_UPLOAD_BYTES) {
      return fail('That file is larger than 10 MB. Please upload a smaller copy.');
    }

    const opened = await openForWriting(formId, studentId);
    if (!opened.ok) return opened;
    const ctx = opened.data;

    const question = ctx.questions.find((q) => q.id === questionId);
    if (!question || question.kind !== 'file') return fail('That question does not take a file.');
    /* The filler's picker already narrows to these; this is the rule behind it,
       for a file dragged in or sent from an older app. */
    if (!acceptsFileName(question.settings?.accept, file.name)) {
      return fail(`This question takes ${describeAccept(question.settings?.accept)} files only.`);
    }

    const { data: existingRow } = await ctx.supabase
      .from('parent_form_answers')
      .select('files')
      .eq('response_id', ctx.responseId)
      .eq('question_id', questionId)
      .maybeSingle();

    const existing = ((existingRow?.files ?? []) as ParentFormUpload[]) ?? [];
    const maxFiles = question.settings?.maxFiles ?? 1;
    if (existing.length >= maxFiles) {
      return fail(
        maxFiles === 1
          ? 'Remove the file already attached before uploading another.'
          : `You may attach at most ${maxFiles} files to this question.`,
      );
    }

    const path = `${ctx.schoolId}/${formId}/${studentId}/${randomUUID()}${extensionOf(file.name)}`;

    const { error: uploadError } = await ctx.supabase.storage
      .from(UPLOAD_BUCKET)
      .upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
    if (uploadError) return failed(uploadError, { action: 'existing' });

    const files: ParentFormUpload[] = [
      ...existing,
      {
        path,
        name: file.name,
        size: file.size,
        type: file.type || 'application/octet-stream',
      },
    ];

    const { error } = await ctx.supabase.from('parent_form_answers').upsert(
      {
        school_id: ctx.schoolId,
        response_id: ctx.responseId,
        question_id: questionId,
        files,
      },
      { onConflict: 'response_id,question_id' },
    );
    if (error) {
      // Put the bucket back the way it was; a row that failed to write must not
      // leave bytes the parent believes are attached.
      await ctx.supabase.storage.from(UPLOAD_BUCKET).remove([path]);
      return failed(error, { action: 'existing' });
    }

    revalidatePath(`${PORTAL_PATH}/${formId}`);
    return ok({ files });
  } catch (error) {
    return failed(error, { action: 'existing' });
  }
}

/** Detach a file, and delete the bytes behind it. */
export async function removeParentFormFile(
  formId: string,
  studentId: string,
  questionId: string,
  path: string,
): Promise<ActionResult<{ files: ParentFormUpload[] }>> {
  try {
    const opened = await openForWriting(formId, studentId);
    if (!opened.ok) return opened;
    const ctx = opened.data;

    const { data: row, error: readError } = await ctx.supabase
      .from('parent_form_answers')
      .select('files')
      .eq('response_id', ctx.responseId)
      .eq('question_id', questionId)
      .maybeSingle();
    if (readError) return failed(readError, { action: 'removeParentFormFile' });

    const existing = ((row?.files ?? []) as ParentFormUpload[]) ?? [];
    // The path is checked against the row rather than trusted, so a posted path
    // cannot be used to delete somebody else's object through this action.
    if (!existing.some((f) => f.path === path)) return fail('That file is no longer attached.');

    const files = existing.filter((f) => f.path !== path);

    const { error } = await ctx.supabase
      .from('parent_form_answers')
      .update({ files })
      .eq('response_id', ctx.responseId)
      .eq('question_id', questionId);
    if (error) return failed(error, { action: 'existing' });

    await ctx.supabase.storage.from(UPLOAD_BUCKET).remove([path]);

    revalidatePath(`${PORTAL_PATH}/${formId}`);
    return ok({ files });
  } catch (error) {
    return failed(error, { action: 'existing' });
  }
}

/*
 * Nothing is re-exported from here.
 *
 * This file used to end `export type { AnswerValue }`, which reads as harmless
 * — a type, erased at compile time. It is not harmless in a `'use server'`
 * module: the server-actions transform walks every export, and because the name
 * had been brought in with an inline `type` import it was already erased from
 * the import statement, so the re-export survived into the compiled chunk as a
 * reference to a binding that no longer existed. The module threw
 *
 *   ReferenceError: AnswerValue is not defined
 *
 * the moment it was evaluated — so SENDING A FORM crashed and the family's
 * answers were lost, while the page itself rendered fine because the client
 * component erases the type on its own import.
 *
 * It was also unused: `form-filler.tsx`, the one consumer, already imports the
 * type straight from `./schema`, which is where types belong. G2 now fails on
 * this shape rather than whitelisting it.
 */
