import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { ActivityMarksGrid } from '@/features/exams/activity-marks-grid';
import { loadMarksEntry } from '@/features/exams/marks-entry';
import { MarksGrid } from '@/features/exams/marks-grid';
import { ReportCardButton } from '@/features/exams/report-card-button';
import { canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
export const metadata: Metadata = { title: 'Enter marks' };

/**
 * Marks for one exam, one subject at a time — §4.1.
 *
 * ── Why the picker offers two kinds of subject ─────────────────────────────
 * A subject mapped into this assessment (0104) is keyed activity by activity
 * and totalled by the engine. A subject that was never mapped is keyed as one
 * whole paper against its timetable allocation, which is what every exam in
 * this product did before the examination module grew activities. Both are
 * offered, and which one a school sees is decided by whether they set the
 * assessment up — not by a migration that took the old screen away.
 *
 * A mapped option is `map:<subjectMapId>:<sectionId>`; a legacy one is the bare
 * `class_subjects` id, which is what the old links already contained.
 */
export default async function ExamMarksPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ subject?: string }>;
}) {
  const { id } = await params;
  const { subject: subjectParam } = await searchParams;
  const session = await requirePage('exams');
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from('exams')
    .select('id, name, status, starts_on, academic_session_id')
    .eq('id', id)
    .maybeSingle();

  if (!exam) notFound();

  const locked = exam.status === 'locked' || exam.status === 'published';
  const editable = await canEditNow(session, 'exams');
  const approver = canApprove({ role: session.role, permissions: session.permissions }, 'exams');

  /**
   * The subjects, the roll and whatever is already keyed — all of it from the
   * one loader `/exams/marks` uses too.
   *
   * This page used to hold that logic itself, and the class-first door added
   * beside it would have been a second copy of "who takes this elective" and
   * "which batch belongs to this section". Two copies of a rule with one right
   * answer is the shape where the wrong copy is the one nobody is looking at.
   */
  const entry = await loadMarksEntry({
    examId: exam.id,
    academicSessionId: exam.academic_session_id,
    subjectParam,
  });

  const {
    mappedOptions,
    legacyOptions,
    chosenMapped,
    chosenLegacy,
    activities,
    activityNodes,
    activityRows,
    batchStatus,
    reviewNote,
    legacyRows,
    keyable,
    approvalMode,
  } = entry;

  const mappedSubjectLabel = chosenMapped?.label ?? '';

  const anyOption = mappedOptions.length + legacyOptions.length;
  const chosenClassId = chosenMapped?.classId ?? chosenLegacy?.classId ?? null;
  const chosenSectionId = chosenMapped?.sectionId ?? chosenLegacy?.sectionId ?? null;

  return (
    <>
      <PageHeader
        title={exam.name}
        description={
          exam.status === 'draft'
            ? 'This exam is a draft. Open it for marks before anything can be entered.'
            : locked
              ? 'Entry is closed. Marks can be read but not changed.'
              : 'Pick a class and subject, then key the marks.'
        }
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: exam.name }]}
        actions={
          <>
            {/*
              The table editor, offered first because it is the one that shows
              the whole class at once. `setup` stays for the per-subject
              settings it alone exposes — custom formulas, best-of-N, splitting
              a column into components.
            */}
            <Link
              href={`/exams/${exam.id}/build`}
              className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
            >
              Subjects, marks &amp; card
            </Link>
            <Link
              href={`/exams/${exam.id}/setup`}
              className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
            >
              Subjects &amp; activities
            </Link>
            <Link
              /* Straight at the one remarks board. `/exams/<id>/remarks` is
                 a redirect onto this and nothing else now. */
              href={`/exams/remarks?exam=${exam.id}`}
              className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
            >
              Remarks
            </Link>
            {/* Beside Remarks rather than inside mark entry: a rubric is a
                judgement written a statement at a time, not a number keyed from
                a sheet — the same reason Remarks is its own screen (0368). */}
            <Link
              href={`/exams/${exam.id}/rubrics`}
              className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
            >
              Rubrics
            </Link>
            <Link
              href={`/exams/${exam.id}/publish`}
              className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-muted"
            >
              Publish
            </Link>
          </>
        }
      />

      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface/60 p-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">Class and subject</span>
          <select
            name="subject"
            defaultValue={subjectParam ?? ''}
            className="h-9 min-w-72 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">Pick a class and subject…</option>
            {mappedOptions.length > 0 && (
              <optgroup label="Mapped to this assessment">
                {mappedOptions.map((row) => (
                  <option key={row.value} value={row.value}>
                    {row.label}
                    {row.keyable ? '' : ' · read only'}
                  </option>
                ))}
              </optgroup>
            )}
            {legacyOptions.length > 0 && (
              <optgroup label="One whole paper (timetable subjects)">
                {legacyOptions.map((row) => (
                  <option key={row.value} value={row.value}>
                    {row.label}
                    {row.keyable ? '' : ' · read only'}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          Show roll
        </button>

        {/* Only once entry is closed: a card printed from an open exam hands a
            parent a number a teacher may change that afternoon. */}
        {chosenClassId && locked && (
          <div className="ml-auto">
            <ReportCardButton
              examId={exam.id}
              classId={chosenClassId}
              sectionId={chosenSectionId}
            />
          </div>
        )}
      </form>

      {anyOption === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No subject to mark yet"
          description="Map subjects into this assessment, or allocate subjects to classes on the timetable."
          action={
            <Link href={`/exams/${exam.id}/build`} className="text-sm underline">
              Set this assessment up
            </Link>
          }
        />
      ) : !chosenMapped && !chosenLegacy ? (
        <EmptyState
          icon={CalendarClock}
          title="Pick a class and subject"
          description="Marks are entered one subject at a time, from the mark sheet in front of you."
        />
      ) : chosenMapped ? (
        activities.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="This subject has no activities yet"
            description="Add the parts of the exam. For example, add Written, Oral and Project. Each part gets its own column for marks."
            action={
              <Link
                href={`/exams/${exam.id}/setup?class=${chosenMapped.classId}`}
                className="text-sm underline"
              >
                Add activities
              </Link>
            }
          />
        ) : activityRows.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="Nobody on this roll"
            description="No active student is in this class and section."
          />
        ) : (
          <ActivityMarksGrid
            subjectMapId={chosenMapped.mapId}
            sectionId={chosenMapped.sectionId}
            subjectLabel={mappedSubjectLabel}
            activities={activities}
            rows={activityRows}
            batchStatus={batchStatus}
            reviewNote={reviewNote}
            nodes={activityNodes}
            calcMethod={chosenMapped.calcMethod}
            canEdit={editable && keyable}
            canApprove={approver}
            examOpen={exam.status === 'open'}
            examId={exam.id}
            examStatus={exam.status}
            approvalMode={approvalMode}
            customFormula={chosenMapped.customFormula}
            customOutOf={chosenMapped.customOutOf}
          />
        )
      ) : legacyRows.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="Nobody on this roll"
          description="No active student is in this class and section."
        />
      ) : (
        <MarksGrid
          examId={exam.id}
          classSubjectId={chosenLegacy!.value}
          maxMarks={chosenLegacy!.maxMarks}
          passMarks={chosenLegacy!.passMarks}
          rows={legacyRows}
          canEdit={editable && keyable}
          locked={locked || !keyable || exam.status === 'draft'}
        />
      )}
    </>
  );
}
