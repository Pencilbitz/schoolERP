import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { PreviewNotice } from '@/features/parents/portal-states';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';
import { createClient } from '@/lib/supabase/server';
import type {
  ParentFormAnswerRow,
  ParentFormQuestionRow,
  ParentFormRow,
} from '@/types/database';
import { answerFromRow, type AnswerMap } from '@/features/parent-forms/schema';
import { FormFiller } from './form-filler';

export const metadata: Metadata = { title: 'Form' };

export default async function ParentFormPage({
  params,
}: {
  params: Promise<{ formId: string }>;
}) {
  const { formId } = await params;
  const session = await requireParentPage('parent_forms');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Form" description="Fill in the form and send your answers to the school." />
        <PreviewNotice what="forms" />
      </>
    );
  }

  const supabase = await createClient();

  const [{ data: form }, { data: questions }] = await Promise.all([
    supabase.from('parent_forms').select('*').eq('id', formId).maybeSingle(),
    supabase.from('parent_form_questions').select('*').eq('form_id', formId).order('position'),
  ]);

  // RLS already refuses a form this family was not issued; a null here means
  // exactly that, and `notFound()` is the honest answer rather than an error.
  if (!form) notFound();

  const { data: response } = await supabase
    .from('parent_form_responses')
    .select('id, status, submitted_at')
    .eq('form_id', formId)
    .eq('student_id', child.id)
    .maybeSingle();

  const { data: answerRows } = response
    ? await supabase.from('parent_form_answers').select('*').eq('response_id', response.id)
    : { data: [] as ParentFormAnswerRow[] };

  /*
   * The saved answers, read through `answerFromRow` rather than column by
   * column.
   *
   * This used to copy all five columns across as they stood, which is the write
   * contract exactly — and so a form the family had answered on the PHONE
   * reopened in a browser with every number, rating, date and checkbox question
   * blank, because the app filed all of them in `answer_text`. The parent then
   * either retyped work they had already done or, worse, sent the form again
   * with those questions empty. `answerFromRow` holds the contract and the
   * repair for rows written against it; see its header in `schema.ts`.
   *
   * A question the row belongs to that is no longer on the form is skipped: the
   * reader needs the KIND to know which column the answer is in, and a stale
   * answer to a deleted question has nowhere to be shown anyway.
   */
  const questionById = new Map(
    ((questions ?? []) as ParentFormQuestionRow[]).map((question) => [question.id, question]),
  );

  const answers: AnswerMap = {};
  for (const row of (answerRows ?? []) as ParentFormAnswerRow[]) {
    const question = questionById.get(row.question_id);
    if (!question) continue;
    answers[row.question_id] = answerFromRow(question, row);
  }

  const { data: isOpen } = await supabase.rpc('parent_form_is_open', { p_form_id: formId });

  return (
    <FormFiller
      form={form as ParentFormRow}
      questions={(questions ?? []) as ParentFormQuestionRow[]}
      child={{ id: child.id, firstName: child.first_name }}
      initialAnswers={answers}
      submitted={response?.status === 'submitted'}
      submittedAt={response?.submitted_at ?? null}
      isOpen={Boolean(isOpen)}
      /* `edit` AND the current year. A form answered against a session the
         child has been promoted out of is a row no member of staff will ever
         look at, which is why `submitParentForm` refuses it too — this only
         stops the family filling a page in before being told. The layout's
         `OtherYearBanner` is already above this page saying which year they
         are in, so the control going quiet is explained without a second
         sentence here. */
      canSubmit={sessionCan(session, 'parent_forms', 'edit') && !session.isReadOnlyYear}
    />
  );
}
