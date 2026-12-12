import { CalendarClock, MessageSquare } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { RemarksBoard } from '@/features/exams/remarks-board';
import { keyableClassIds, loadExamEntryScope } from '@/features/exams/entry-scope';
import { loadPhrasesFor, loadRemarkPhrases } from '@/features/exams/remark-phrases';
import { loadRemarkVoices, loadRemarksEntry } from '@/features/exams/remarks-entry';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Remarks' };

/**
 * Remarks, class first — the door a class teacher comes through.
 *
 * ── Why this exists beside `/exams/<id>/remarks` ──────────────────────────
 * The same argument `/exams/marks` makes, and it applies harder here. The
 * exam-first screen presumes you have already picked an assessment, which is
 * how an examination officer thinks. A class teacher does not: they have 6B's
 * cards to write and have to work out which of the open assessments this
 * reporting round is — which meant going to the exam list, opening one, and
 * finding Remarks inside it. The remarks screen had no row in the sidebar at
 * all, so somebody who had not been shown that path could not find it.
 *
 * So this asks in the order the person actually knows the answers: class,
 * section, assessment, voice. Everything after the filter bar is the SAME
 * board — see `remarks-board.tsx` — and the same loader.
 *
 * ── Why the assessment list is not narrowed by class ──────────────────────
 * Unlike mark entry, a remark needs no subject mapping to exist: a class
 * teacher's line is about the child, not about a paper. So every assessment of
 * the session is a real answer, and narrowing the list to the ones with
 * subjects mapped would hide the one a school collects only remarks on.
 */
export default async function RemarksEntryPage({
  searchParams,
}: {
  searchParams: Promise<{
    class?: string;
    section?: string;
    exam?: string;
    type?: string;
    subject?: string;
  }>;
}) {
  const query = await searchParams;
  const session = await requirePage('exams');
  const year = await getAcademicYear();
  const supabase = await createClient();

  if (!year.selected) {
    return (
      <>
        <PageHeader title="Remarks" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="A remark belongs to an assessment, and an assessment belongs to an academic year."
        />
      </>
    );
  }

  const [{ data: classes }, { data: exams }, { data: terms }, { count: commentary }] =
    await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', year.selected.id)
      .order('sort_order'),
    supabase
      .from('exams')
      .select('id, name, status, term_id, remark_types, sort_order, starts_on')
      .eq('academic_session_id', year.selected.id)
      .order('sort_order')
      .order('starts_on', { nullsFirst: false })
      .order('name'),
    supabase
      .from('terms')
      .select('id, name')
      .eq('academic_session_id', year.selected.id)
      .order('sort_order')
      .order('name'),
    /*
      Commentary is SCHOOL-WIDE since 0370 — `loadRemarkVoices` appends every
      active field whatever the assessment's `remark_types` says, and the
      guard accepts them. So an assessment asking for none of the three voices
      still collects "Things I like", and the label below called it "no
      remarks collected". One head count answers for every option in the list.
    */
    supabase
      .from('report_card_comment_fields')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
  ]);

  /**
   * Only the classes this person may actually write for — 0563's scope, which
   * mark entry has used since it landed and this screen did not.
   *
   * It offered every class in the school to anybody holding `exams`, so a
   * subject teacher of two classes hunted for them in a list of forty and a
   * class teacher could open a roll that is not theirs. The classes are the
   * same question on both screens and had two different answers.
   */
  const scope = await loadExamEntryScope();
  const keyable = keyableClassIds(scope);
  const classList = (classes ?? []).filter(
    (row) => keyable === null || keyable.has(row.id),
  );
  const examList = exams ?? [];
  const termName = new Map((terms ?? []).map((row) => [row.id, row.name]));

  /* One class to choose from is not a question. An administrator, whose list
     is the whole school, is still asked. */
  const chosenClass =
    classList.find((row) => row.id === query.class) ??
    (classList.length === 1 ? classList[0] : null);
  const chosenExam = examList.find((row) => row.id === query.exam) ?? null;

  const editable = await canEditNow(session, 'exams');
  const voices = chosenExam ? await loadRemarkVoices(chosenExam.remark_types) : [];

  /**
   * Whether the SCHOOL has a picture kind at all — asked of the school, not of
   * the chosen assessment.
   *
   * ── Why this is separate from `voices` ────────────────────────────────────
   * `voices` is empty until an assessment is picked, so anything derived from
   * it cannot tell three different states apart: "no assessment chosen yet",
   * "this school has never made a picture field", and "it has one". The photo
   * door was keyed off it and so inherited the confusion — it vanished
   * entirely on the landing page, and once a class was picked it announced
   * "No picture remark exists yet" at a school that had one, which sends
   * somebody to Settings to create a second.
   *
   * The comment fields (0367) are school-wide; an assessment chooses which of
   * the three built-in VOICES it asks for, never which fields exist. So the
   * question "can this school file photographs" has an answer before anything
   * is picked, and the door can be honest from the first paint.
   */
  const { data: imageKinds } = await supabase
    .from('report_card_comment_fields')
    .select('field_key, label')
    .eq('field_type', 'image')
    .eq('is_active', true)
    .order('sort_order')
    .limit(1);
  const schoolImageKind = imageKinds?.[0]
    ? { key: imageKinds[0].field_key, label: imageKinds[0].label }
    : null;

  /**
   * The assessment list, grouped by term and ordered by what is live.
   *
   * Same three faults the mark board's list had: a flat run of the whole
   * year in `sort_order`, so a draft from next March outranks the one being
   * reported today; four facts joined with middots, which a native select on a
   * phone truncates from the right so the stage is the first thing lost; and
   * "· draft" as a code rather than a sentence.
   */
  const stageWord: Record<string, string> = {
    draft: 'not open yet',
    open: 'open',
    locked: 'locked',
    published: 'results final',
  };

  const examOptions = examList
    .map((row) => ({
      value: row.id,
      label:
        (row.remark_types ?? []).length === 0 && (commentary ?? 0) === 0
          ? `${row.name} — no remarks collected`
          : `${row.name} — ${stageWord[row.status] ?? row.status}`,
      group: (row.term_id ? termName.get(row.term_id) : null) ?? 'No term',
      rank: row.status === 'open' ? 0 : row.status === 'draft' ? 1 : 2,
    }))
    .sort((a, b) => a.rank - b.rank);

  const examGroups = [
    ...(terms ?? []).map((row) => row.name),
    ...(examOptions.some((option) => option.group === 'No term') ? ['No term'] : []),
  ].filter((name) => examOptions.some((option) => option.group === name));

  /* 0569 — the school's own bank for this class and this voice. Asked after
     the entry load, because `entry.voice` is what resolves a missing `type`
     parameter to the assessment's first voice. */
  const entry = await loadRemarksEntry({
    examId: chosenExam?.id ?? '',
    /*
      The CLASS is enough.

      This used to be `chosenExam && chosenClass`, on the reasoning that a roll
      without an assessment has no remarks to show — true of the roll, and not
      of the SECTIONS, which `loadRemarksEntry` reads from `class_id` alone.
      So picking a class and not yet an assessment left the section control
      empty and disabled under the words "This class has no sections", about a
      class that has two. The board below still renders nothing until there is
      an assessment; the section list no longer waits for one.
    */
    classId: chosenClass?.id ?? null,
    sectionParam: query.section,
    typeParam: query.type,
    subjectParam: query.subject,
    voices,
  });

  const [phrases, phraseRows] = await Promise.all([
    loadPhrasesFor({
      classId: chosenClass?.id ?? null,
      remarkType: entry.voice?.key ?? null,
    }),
    /* The bank as ROWS as well, so the board can manage it in place rather
       than sending a teacher to Settings and asking them which class again. */
    loadRemarkPhrases(),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Remarks"
        description="What the teachers write on the report card. Choose the class, then the assessment, then whose voice you are writing in. Each remark is saved as a new version, so an edit never erases what was written before."
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Remarks' }]}
        actions={
          chosenExam ? (
            <Link
              href={`/exams/${chosenExam.id}`}
              className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
            >
              Open the assessment
            </Link>
          ) : null
        }
      />

      <RemarksBoard
        examId={chosenExam?.id ?? ''}
        examName={chosenExam?.name ?? ''}
        exams={examOptions}
        examGroups={examGroups}
        classes={classList}
        classId={chosenClass?.id ?? ''}
        className={chosenClass?.name ?? ''}
        entry={entry}
        phrases={phrases}
        phraseRows={phraseRows}
        schoolId={session.schoolId}
        /* The school's picture kind, if it has one — see where it is read. */
        schoolImageKind={schoolImageKind}
        canEdit={editable && chosenExam?.status !== 'locked' && chosenExam?.status !== 'published'}
        closedReason={
          !editable
            ? readOnlyMessage(year)
            : chosenExam?.status === 'locked'
              ? `${chosenExam.name} is locked, so its remarks are frozen. Re-open it for marks to change them.`
              : chosenExam?.status === 'published'
                ? `${chosenExam.name} has final results, so its remarks are frozen.`
                : null
        }
      />

      {chosenClass && chosenExam && voices.length === 0 && (
        <EmptyState
          icon={MessageSquare}
          title={`${chosenExam.name} collects no written remarks`}
          description="Its report card shows marks and grades only. Turn on a remark for the assessment if a teacher should write one."
          action={
            <Link href={`/exams/${chosenExam.id}/edit`} className="text-sm underline">
              Edit the assessment
            </Link>
          }
        />
      )}
    </div>
  );
}
