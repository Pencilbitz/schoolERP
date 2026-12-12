import { CalendarClock, ClipboardCheck, ListChecks } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { ActivityMarksGrid } from '@/features/exams/activity-marks-grid';
import {
  BOARD_SUBJECT_LIMIT,
  listBoardSubjects,
  loadMarksBoard,
  type BoardOption,
} from '@/features/exams/marks-entry';
import { MarksFilterBar, type SubjectChoice } from '@/features/exams/marks-filters';
import { MarksGrid } from '@/features/exams/marks-grid';
import { MarksTabs, type MarksTab } from '@/features/exams/marks-tabs';
import { keyableClassIds, loadExamEntryScope, maySign } from '@/features/exams/entry-scope';
import { canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Mark entry' };

/**
 * Mark entry, class first — the door a teacher comes through.
 *
 * ── Why this exists beside `/exams/<id>` ──────────────────────────────────
 * The exam-first screen presumes you have already picked an assessment, which
 * is how an examination officer thinks: the Half Yearly exists, now who sits
 * it. A teacher does not think that way. They have 6B's scripts in front of
 * them and have to work out which of the four open assessments this pile
 * belongs to.
 *
 * So this asks in the order the person actually knows the answers: class,
 * section, assessment, subjects.
 *
 * ── Why the subject is plural now ─────────────────────────────────────────
 * The pile in front of a class teacher is not one subject. It used to be one
 * navigation per subject — key English, wait, key Maths, wait — with the
 * section folded into the subject list so the same subject appeared once per
 * section. Now the section is its own filter and the subjects are tabs: all of
 * them loaded, each holding its own draft and its own Save, and one workbook
 * covering the lot for anybody who would rather key it offline.
 *
 * Everything below the filter bar is the SAME grid and the same loader the
 * exam-first door uses — see `marks-entry.ts` for why that is not two
 * implementations of "who is on this roll".
 */
/** The stage of an assessment, said the way the workflow bar says it. */
function stageHint(status: string): string {
  if (status === 'draft') return 'Not opened for marks yet — nothing can be keyed';
  if (status === 'locked') return 'Entry is locked — marks can be read, not changed';
  if (status === 'published') return 'Results are final — marks are frozen';
  return 'Open for marks';
}

export default async function MarkEntryPage({
  searchParams,
}: {
  searchParams: Promise<{
    class?: string;
    section?: string;
    exam?: string;
    subjects?: string;
    /** Carried by links written before the board existed. */
    subject?: string;
  }>;
}) {
  const query = await searchParams;
  const session = await requirePage('exams');
  const year = await getAcademicYear();
  const supabase = await createClient();

  /**
   * 0563 — what this person is actually allowed to key.
   *
   * The class list below used to be every class in the school for anybody
   * holding `exams:edit`, which meant a subject teacher of two classes hunting
   * for them inside a list of forty, and a grid that took forty keystrokes
   * before the save was refused. See `features/exams/entry-scope.ts`.
   */
  const scope = await loadExamEntryScope();

  if (!year.selected) {
    return (
      <>
        <PageHeader title="Mark entry" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="Marks belong to an assessment, and an assessment belongs to an academic year."
        />
      </>
    );
  }

  const [{ data: classes }, { data: exams }, { data: terms }] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name')
      .eq('academic_session_id', year.selected.id)
      .order('sort_order'),
    supabase
      .from('exams')
      .select('id, name, code, status, term_id, sort_order, starts_on')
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
  ]);

  const keyableClasses = keyableClassIds(scope);
  /** How many classes the TIMETABLE says are theirs — see the empty state below. */
  const mapped = new Set([...scope.taughtClasses, ...scope.classTeacherClasses]).size;
  const classList = (classes ?? []).filter(
    (row) => keyableClasses === null || keyableClasses.has(row.id),
  );
  const examList = exams ?? [];
  const termName = new Map((terms ?? []).map((row) => [row.id, row.name]));

  /**
   * The class, defaulted when there is only one it could be.
   *
   * A subject teacher scoped to a single class was still asked which class —
   * from a list with one entry on it. `keyableClassIds` already knows; so the
   * answer is taken rather than demanded. An administrator, whose list is the
   * whole school, is still asked, because for them it is a real question.
   */
  const chosenClass =
    classList.find((row) => row.id === query.class) ??
    (classList.length === 1 ? classList[0] : null);
  const chosenExam = examList.find((row) => row.id === query.exam) ?? null;

  /**
   * How many subjects each assessment has mapped for the chosen class.
   *
   * One query for every exam at once rather than one per exam: a school with
   * fifteen assessments would otherwise make fifteen round trips to draw a
   * picker, every time somebody changes class.
   */
  const { data: mapCounts } =
    chosenClass && examList.length
      ? await supabase
          .from('exam_subject_maps')
          .select('exam_id')
          .eq('class_id', chosenClass.id)
          .in('exam_id', examList.map((row) => row.id))
      : { data: [] };

  const mappedCount = new Map<string, number>();
  for (const row of mapCounts ?? []) {
    mappedCount.set(row.exam_id, (mappedCount.get(row.exam_id) ?? 0) + 1);
  }

  /* ---- What is keyable for this class in this assessment ----------------- */

  const catalogue =
    chosenClass && chosenExam
      ? await listBoardSubjects({
          examId: chosenExam.id,
          classId: chosenClass.id,
          academicSessionId: year.selected.id,
        })
      : { options: [] as BoardOption[], sections: [] };

  const chosenSection =
    catalogue.sections.find((row) => row.id === query.section) ?? null;

  /**
   * A subject bound to one section is offered only when the section filter
   * agrees with it. Offering 6C's Sanskrit while the filter says 6B would open
   * a tab for a roll the filter above claims is not on screen.
   *
   * ── And only the subjects this person actually holds ──────────────────────
   * The board used to offer EVERY subject the class is examined in and mark
   * the ones that were not yours read-only. So a subject teacher of
   * Mathematics opened Grade 5 and met nine tabs, eight of them locked — a
   * list that is mostly other people's work, with their children's marks
   * legible inside it.
   *
   * `keyable` is `mayKey`, which is 0563's rule in the same order, so this one
   * filter says all three things the school means at once:
   *
   *   • a CLASS TEACHER holds every subject of their own section, so nothing
   *     is taken from them — they still see the whole sheet;
   *   • a SUBJECT TEACHER holds the allocations the timetable gives them, and
   *     now sees those and nothing else;
   *   • the office — administrators and the exam cell — is whole-school and
   *     keeps the lot.
   *
   * Hiding rather than locking is the school's own answer: a mark a teacher
   * may not change is usually one they have no business reading either.
   */
  const offered = catalogue.options.filter(
    (option) =>
      option.keyable &&
      (!option.fixedSectionId ||
        !chosenSection ||
        option.fixedSectionId === chosenSection.id),
  );

  /**
   * Which subjects are open.
   *
   * `subjects` is the board's own parameter. `subject` is what every link
   * written before the board existed carries — `map:<id>:<section>` or a bare
   * allocation id — and is translated rather than ignored, because those links
   * are in the wizard, the publish screen and people's browser history.
   */
  const requested = (query.subjects ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  const legacyLink = !query.subjects && query.subject ? query.subject : null;
  const legacyValue = legacyLink
    ? legacyLink.startsWith('map:')
      ? `map:${legacyLink.split(':')[1]}`
      : `cs:${legacyLink}`
    : null;

  /**
   * Nothing named — so open the pile.
   *
   * ── The step this removes ─────────────────────────────────────────────────
   * The flow asked four questions and the fourth was always the same answer.
   * A class teacher with 6B's scripts in front of them has the whole pile;
   * they picked the class and the assessment, and were then shown an empty
   * board reading "pick the subjects whose scripts are in front of you" with
   * a picker to open, a list to read and a button to press — to say "all of
   * them", which is what the previous two answers already implied.
   *
   * So an ABSENT `subjects` parameter means "whatever this class is examined
   * on", up to the board's limit. `subjects=none` is the sentinel for the
   * person who closed them on purpose, and it is what the filter bar writes
   * when the last tab is closed — otherwise closing them all would read as
   * never having asked, and the page would cheerfully reopen the lot.
   *
   * Closed subjects are opened too. A locked assessment is read-only
   * everywhere below, and "show me what was keyed" is the commonest reason to
   * open one at all.
   */
  const askedForNone = query.subjects === 'none';

  const wanted = legacyValue
    ? [legacyValue]
    : requested.length > 0 || askedForNone
      ? requested
      : offered.map((option) => option.value);

  const chosen = wanted
    .map((value) => offered.find((option) => option.value === value))
    .filter((option): option is BoardOption => Boolean(option))
    .slice(0, BOARD_SUBJECT_LIMIT);

  /*
    The section a legacy link named, so `?subject=map:<id>:<sectionId>` still
    lands on the same roll it did before the section became a filter of its own.
  */
  const legacySection =
    legacyLink && legacyLink.startsWith('map:') ? (legacyLink.split(':')[2] || null) : null;
  const effectiveSection = chosenSection?.id ?? legacySection;

  const board =
    chosenClass && chosenExam && chosen.length > 0
      ? await loadMarksBoard({
          examId: chosenExam.id,
          classId: chosenClass.id,
          sectionId: effectiveSection,
          chosen,
        })
      : [];

  const editable = await canEditNow(session, 'exams');
  const approver = canApprove({ role: session.role, permissions: session.permissions }, 'exams');
  const examOpen = chosenExam?.status === 'open';
  const closed = chosenExam?.status === 'locked' || chosenExam?.status === 'published';

  /* ---- The filter bar's four lists --------------------------------------- */

  const subjectChoices: SubjectChoice[] = offered.map((option) => ({
    value: option.value,
    label: option.subjectName,
    hint:
      option.kind === 'legacy'
        ? 'One whole paper — from the timetable'
        : option.columns === 0
          ? 'No columns set up yet'
          : `${option.columns} column${option.columns === 1 ? '' : 's'}`,
    kind: option.kind,
    /* Everything offered is keyable by construction now — see `offered`. Only
       the assessment's own stage can lock what is left. */
    locked: closed,
  }));

  /**
   * The assessment list, in the order a teacher wants it.
   *
   * ── Three things this had wrong ───────────────────────────────────────────
   * 1. Every option read "not set up" until a class was chosen, because the
   *    mapped-subject count is only queried once there IS a class. A school
   *    opening this page saw its whole examination year reported as
   *    unconfigured, and the empty state below then explained what "not set
   *    up" meant — about a count that had not been taken.
   * 2. The list was the session's, in `sort_order`, so the term you are in
   *    sits wherever the year put it and a draft assessment from next March
   *    outranks the one open for marks today.
   * 3. Four facts were joined with middots into one line — name, term, count,
   *    stage — which a native select on a phone truncates from the right, so
   *    the stage was the first thing lost.
   *
   * Now: grouped by term (the platform draws an `<optgroup>` heading), open
   * ones first inside each group, and the count only once it has been counted.
   */
  const stageWord: Record<string, string> = {
    draft: 'not open yet',
    open: 'open for marks',
    locked: 'locked',
    published: 'results final',
  };

  const examOptions = examList
    .map((row) => {
      const count = mappedCount.get(row.id) ?? 0;
      return {
        value: row.id,
        label: `${row.name} — ${stageWord[row.status] ?? row.status}`,
        group: (row.term_id ? termName.get(row.term_id) : null) ?? 'No term',
        /* Only where a class has been named, which is the only time it is a
           fact rather than a zero nobody asked for. */
        hint: !chosenClass
          ? stageHint(row.status)
          : count === 0
            ? 'No subjects are mapped to this class in this assessment yet'
            : `${count} subject${count === 1 ? '' : 's'} for ${chosenClass.name} · ${stageHint(row.status)}`,
        /* Open first, then not-yet-open, then closed — and the sort is stable
           so the year's own order survives inside each band. */
        rank: row.status === 'open' ? 0 : row.status === 'draft' ? 1 : 2,
      };
    })
    .sort((a, b) => a.rank - b.rank);

  /* The term headings, in the year's order, with any assessment that has no
     term last rather than first. */
  const examGroups = [
    ...(terms ?? []).map((row) => row.name),
    ...(examOptions.some((option) => option.group === 'No term') ? ['No term'] : []),
  ].filter((name) => examOptions.some((option) => option.group === name));

  const rollLabel = [chosenClass?.name, chosenSection?.name].filter(Boolean).join(' · ');

  const keyed = board.reduce((sum, subject) => sum + subject.keyed, 0);
  const outOf = board.reduce((sum, subject) => sum + subject.total, 0);

  const summary =
    board.length > 0
      ? `${rollLabel} · ${chosenExam?.name} · ${board.length} subject${board.length === 1 ? '' : 's'} open · ${keyed} of ${outOf} rolls keyed`
      : chosenExam && chosenClass
        ? `${chosenExam.name} for ${chosenClass.name} — pick the subjects whose scripts are in front of you.`
        : null;


  const tabs: MarksTab[] = board.map((subject) => ({
    key: subject.value,
    label: subject.subjectName,
    hint:
      subject.total === 0
        ? 'nobody on this roll'
        : `${subject.keyed} of ${subject.total} keyed`,
    /* `draft` belongs here too. `ActivityMarksGrid` is read-only on a draft
       (`readOnly = … || !examOpen`) and the legacy grid locks on it by name,
       but the TAB said nothing — so a draft's tabs looked keyable and the grid
       under them was not, which reads as a grid that failed to load. */
    locked:
      closed ||
      chosenExam?.status === 'draft' ||
      !subject.keyable ||
      subject.batchStatus === 'approved' ||
      subject.batchStatus === 'locked',
    node:
      subject.kind === 'mapped' ? (
        subject.activities.length === 0 ? (
          <EmptyState
            icon={ClipboardCheck}
            title={`${subject.subjectName} has no columns yet`}
            description="Add the parts of the exam. For example, add Written, Oral and Project. Each part gets its own column for marks."
            action={
              <Link href={`/exams/${chosenExam!.id}/build`} className="text-sm underline">
                Add columns
              </Link>
            }
          />
        ) : subject.rows.length === 0 ? (
          <EmptyState
            icon={ClipboardCheck}
            title="Nobody on this roll"
            description="There is no active student in this class and section, or none of them takes this optional subject."
          />
        ) : (
          <ActivityMarksGrid
            /**
             * Keyed on the ROLL, not just the subject.
             *
             * ── What this stops ──────────────────────────────────────────────
             * The grid seeds its draft from `rows` once and deliberately never
             * re-seeds it, so a teacher's typing survives the refresh after a
             * save. But a tab's identity is `map:<mapId>`, which carries no
             * section — so changing the Section filter was a navigation that
             * kept the SAME component mounted while `rows`, `sectionId` and
             * the heading all changed underneath it.
             *
             * The result, measured: narrow a whole-class grid to one section
             * and the heading reads "6 · B" over all eighty children, the
             * grid's own counter says 80 while the tab above says 40, and
             * nothing on screen says which is true.
             *
             * And the save is a whole-grid replace — a blank cell is an
             * explicit DELETE — so pressing Save on that grid submits deletes
             * for the children of the two sections no longer on the roll. If
             * their teacher keyed them in the meantime, those marks go, and
             * the toast says "Marks saved."
             *
             * Putting the section in the key remounts the grid on a section
             * change, which re-seeds it from the roll actually being shown.
             * A draft typed before the change is lost — which is the honest
             * outcome, and the one `beforeunload` already warns about.
             */
            key={`${subject.value}:${subject.sectionId ?? 'all'}`}
            tabKey={subject.value}
            subjectMapId={subject.mapId}
            sectionId={subject.sectionId}
            subjectLabel={`${rollLabel} · ${subject.subjectName}`}
            activities={subject.activities}
            rows={subject.rows}
            batchStatus={subject.batchStatus}
            reviewNote={subject.reviewNote}
            nodes={subject.nodes}
            calcMethod={subject.calcMethod}
            canEdit={editable && subject.keyable}
            /* The school's policy, not the bare grant — see `maySign`. An
               administrator under `class_teacher` routing used to be shown
               Approve, Send back and Unlock on every subject and refused by
               all three. */
            canApprove={approver && maySign(scope, session.userId, subject.sectionId)}
            examOpen={examOpen}
            examId={chosenExam!.id}
            examStatus={chosenExam!.status}
            approvalMode={scope.approval.mode}
            customFormula={subject.customFormula}
            customOutOf={subject.customOutOf}
          />
        )
      ) : subject.legacyRows.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="Nobody on this roll"
          description="No active student is in this class and section."
        />
      ) : (
        <MarksGrid
          tabKey={subject.value}
          examId={chosenExam!.id}
          classSubjectId={subject.classSubjectId}
          maxMarks={subject.maxMarks}
          passMarks={subject.passMarks}
          rows={subject.legacyRows}
          canEdit={editable && subject.keyable}
          locked={closed || !subject.keyable || chosenExam!.status === 'draft'}
        />
      ),
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Mark entry"
        description="Choose the class and section, then the assessment, then each subject. Enter the marks tab by tab, or upload one completed workbook."
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Mark entry' }]}
        actions={
          <>
            {/*
              ── One bulk door, not two ────────────────────────────────────
              This header carried both: a dialog that did the four steps in a
              modal, and a link to the page that does the same four steps with
              room to read what a bad file got wrong. Two controls a word apart
              meaning the same act is a screen asking somebody to guess which
              one is the real one.

              The page won. It is the one that can hold forty validation
              messages as a table and the record of who imported what — the
              parts that matter exactly when the quick path has failed — and a
              workbook is not a thing anybody does in the flow of keying a
              class anyway. `?exam=` and `?class=` carry whatever the board
              already has, so arriving from a set-up roll still answers none of
              its questions.
            */}
            <Link
              href={`/exams/marks/upload${
                chosenExam
                  ? `?exam=${chosenExam.id}${chosenClass ? `&class=${chosenClass.id}` : ''}`
                  : ''
              }`}
              className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
            >
              Bulk upload
            </Link>
            {/*
              Where a submission goes. "Submit for approval" used to be a button
              with no destination anywhere on the screen or in the menu, so the
              teacher who pressed it had no way to check whether anybody had
              looked — and the person who was meant to look had no way to find
              out there was anything to look at.
            */}
            <Link
              href={`/exams/approvals${chosenExam ? `?exam=${chosenExam.id}` : ''}`}
              className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
            >
              Mark approvals
            </Link>
            {chosenExam && (
              <Link
                href={`/exams/publish?exam=${chosenExam.id}${
                  chosenClass ? `&class=${chosenClass.id}` : ''
                }`}
                className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
              >
                Publish results
              </Link>
            )}
          </>
        }
      />

      <MarksFilterBar
        classes={classList.map((row) => ({ value: row.id, label: row.name }))}
        classId={chosenClass?.id ?? ''}
        sections={catalogue.sections.map((row) => ({ value: row.id, label: row.name }))}
        sectionId={chosenSection?.id ?? ''}
        exams={examOptions}
        examGroups={examGroups}
        examId={chosenExam?.id ?? ''}
        subjects={subjectChoices}
        chosen={chosen.map((option) => option.value)}
        limit={BOARD_SUBJECT_LIMIT}
        summary={summary}
      />

      {classList.length === 0 ? (
        /*
          Two different reasons the picker can be empty, and telling them apart
          is the whole value of saying anything.

          `exam_my_scope()` is SECURITY DEFINER, so it answers "what do I teach"
          for ANY signed-in teacher. The class list above is an ordinary read of
          `classes`, which answers to the `academics` page key — not to `exams`.
          So a role granted Examinations and nothing else is mapped to four
          subjects and still reads zero classes, and the old message blamed the
          mapping for a missing grant. One is a job for the office's timetable;
          the other is a job for its permission matrix.
        */
        mapped > 0 ? (
          <EmptyState
            icon={ClipboardCheck}
            title="Your account cannot read the class list"
            description={`You are mapped to ${mapped} class${mapped === 1 ? '' : 'es'}, but this login holds no view permission on Academics, Students or Subjects — so the pickers and the roll come back empty. Ask an administrator to add those three to your role alongside Examinations.`}
            action={
              <Link href="/settings/roles" className="text-sm underline">
                Roles &amp; Permissions
              </Link>
            }
          />
        ) : scope.wholeSchool ? (
          /*
            Whole-school scope with zero classes is a school starting from
            nothing, not a teacher nobody mapped — and the person reading this
            IS the office the old copy told them to ask.
          */
          <EmptyState
            icon={ClipboardCheck}
            title="This academic year has no classes yet"
            description="Marks are entered class by class. Create the classes first, then a term and an assessment. The entry grid is then filled in automatically."
            action={
              <Link href="/settings/classes" className="text-sm underline">
                Set up classes
              </Link>
            }
          />
        ) : (
          <EmptyState
            icon={ClipboardCheck}
            title="No class is assigned to you"
            description="Marks are entered by the subject teacher mapped to a class, or by that section's class teacher. Ask the office to map you under Subject Teacher Mapping, or to set you as a class teacher."
            action={
              <Link href="/academics/subject-teacher-mapping" className="text-sm underline">
                Subject Teacher Mapping
              </Link>
            }
          />
        )
      ) : !chosenClass ? (
        <EmptyState
          icon={ClipboardCheck}
          title="Which class?"
          description={
            chosenExam
              ? `${chosenExam.name} is picked. Choose the class whose scripts are in front of you.`
              : scope.wholeSchool
                ? 'Marks are keyed one class at a time, from the sheet in front of you.'
                : 'These are the classes you teach or are class teacher of.'
          }
        />
      ) : !chosenExam ? (
        <EmptyState
          icon={ClipboardCheck}
          title={`Which assessment for ${chosenClass.name}?`}
          description="This assessment has no subjects mapped for this class, so there is nothing to enter. Choose an assessment that has subjects, or map its subjects first."
          action={
            <Link href="/exams/new" className="text-sm underline">
              Set up a new assessment
            </Link>
          }
        />
      ) : offered.length === 0 && catalogue.options.length > 0 ? (
        /*
          The assessment IS set up — this person simply holds none of it.
          Saying "no subjects are mapped" here would blame the office for a
          timetable question, and point a subject teacher at a setup screen
          they have no reason to open.
        */
        <EmptyState
          icon={ClipboardCheck}
          title={`None of ${chosenClass.name}'s subjects in ${chosenExam.name} are yours`}
          description="You are shown the subjects the timetable assigns to you, and the whole sheet for a class you are the class teacher of. If one of these should be yours, ask the office to set it under Subject Teacher Mapping."
          action={
            <Link href="/academics/subject-teacher-mapping" className="text-sm underline">
              Subject Teacher Mapping
            </Link>
          }
        />
      ) : offered.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title={`${chosenExam.name} has no subjects for ${chosenClass.name}`}
          description="Map the subjects this class studies, and each one becomes a tab here."
          action={
            <Link href={`/exams/${chosenExam.id}/build`} className="text-sm underline">
              Set this assessment up
            </Link>
          }
        />
      ) : tabs.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="Pick the subjects on the pile"
          description={`${offered.length} subject${offered.length === 1 ? ' is' : 's are'} keyable for ${rollLabel || chosenClass.name}. Open as many as ${BOARD_SUBJECT_LIMIT} at once — each becomes a tab with its own Save.`}
        />
      ) : (
        <MarksTabs tabs={tabs} />
      )}
    </div>
  );
}
