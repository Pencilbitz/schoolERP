import type { Metadata } from 'next';
import Link from 'next/link';

import { CalendarRange, ClipboardList, Clock, Eye } from '@/components/icons';
import { Figure } from '@/components/shared/board-atoms';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { TimetableEditor } from '@/features/exams/timetable-editor';
import { loadDateSheet, loadReleases } from '@/features/exams/timetable-data';
import { TimetableShareBar } from '@/features/exams/timetable-share';
import { getAcademicYear } from '@/lib/academic-year';
import { canPrint } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Exam timetable' };

/**
 * The date sheet — 0579.
 *
 * Which papers an assessment holds is the STRUCTURE's decision, already made
 * on the assessment's own screens (`exam_subject_maps`). This page never asks
 * it again: pick an assessment and a class and the papers are simply there,
 * one row each, asking only a date and the hours. Saving writes the sheet's
 * span back onto the assessment (`starts_on`/`ends_on`), so the structure
 * carries the dates the sheet decided — and the sheet is class-wise because
 * the structure is: the same assessment examines Class III and Class V with
 * different papers on different mornings.
 */
export default async function ExamTimetablePage({
  searchParams,
}: {
  searchParams: Promise<{ exam?: string; class?: string }>;
}) {
  const session = await requirePage('exams');
  const year = await getAcademicYear();

  /* The same first-step guard every sibling exams screen has. */
  if (!year.selected) {
    return (
      <>
        <PageHeader title="Exam timetable" />
        <EmptyState
          icon={CalendarRange}
          title="Create an academic session first"
          description="A date sheet schedules one session's assessment, so there is nothing to schedule yet."
        />
      </>
    );
  }

  const supabase = await createClient();
  const params = await searchParams;

  const { data: examRows } = await supabase
    .from('exams')
    .select('id, name, status, starts_on, ends_on')
    .eq('academic_session_id', year.selected.id)
    .order('sort_order')
    .order('name');

  const exams = examRows ?? [];
  const exam = exams.find((row) => row.id === params.exam) ?? exams[0] ?? null;

  if (!exam) {
    return (
      <>
        <PageHeader
          title="Exam timetable"
          description="Pick an assessment, and its papers ask only for a date and an hour."
          breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Timetable' }]}
        />
        <EmptyState
          icon={ClipboardList}
          title="No assessments this academic year"
          description="Create an assessment first. A date sheet schedules the subjects of an assessment."
          action={
            <Button asChild>
              <Link href="/exams/new">New assessment</Link>
            </Button>
          }
        />
      </>
    );
  }

  const [sheetForClasses, releases] = await Promise.all([
    loadDateSheet(exam.id, null),
    loadReleases(exam.id),
  ]);
  const classes = sheetForClasses.classes;
  const chosenClass = classes.find((row) => row.id === params.class) ?? classes[0] ?? null;
  const sheet = chosenClass ? await loadDateSheet(exam.id, chosenClass.id) : sheetForClasses;
  const canEdit = await canEditNow(session, 'exams');
  const mayPrint = canPrint({ role: session.role, permissions: session.permissions }, 'exams');

  const totalPapers = classes.reduce((sum, row) => sum + row.paperCount, 0);
  const totalScheduled = classes.reduce((sum, row) => sum + row.scheduledCount, 0);
  const span =
    exam.starts_on && exam.ends_on
      ? exam.starts_on === exam.ends_on
        ? exam.starts_on
        : `${exam.starts_on} → ${exam.ends_on}`
      : 'not set';

  return (
    <>
      <PageHeader
        title="Exam timetable"
        description="The exam setup lists the papers. This page sets the dates. Save to update the start and end dates on the exam."
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Timetable' }]}
      />

      {/* Which assessment — a link per assessment, the scope contract of the
          rank, pass and graphs pages. */}
      <div className="flex flex-wrap items-center gap-2">
        {exams.map((row) => (
          <Button
            key={row.id}
            asChild
            size="sm"
            variant={row.id === exam.id ? 'default' : 'outline'}
          >
            <Link href={`/exams/timetable?exam=${row.id}`}>{row.name}</Link>
          </Button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Figure
          icon={ClipboardList}
          tone="primary"
          value={totalPapers}
          label="Papers in the structure"
          hint={`${classes.length} class${classes.length === 1 ? '' : 'es'} examined`}
        />
        <Figure
          icon={CalendarRange}
          tone={totalScheduled === totalPapers && totalPapers > 0 ? 'success' : 'warning'}
          value={`${totalScheduled}/${totalPapers}`}
          label="Papers scheduled"
          hint={totalScheduled === totalPapers && totalPapers > 0 ? 'the sheet is complete' : 'unscheduled papers have no date yet'}
        />
        <Figure
          icon={Clock}
          tone="info"
          value={span}
          label="Assessment span"
          hint="starts_on → ends_on, written by this sheet"
        />
      </div>

      {classes.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No papers in this assessment yet"
          description="Map subjects to classes in the assessment's structure first. The date sheet schedules exactly those rows."
          action={
            <Button asChild variant="outline">
              <Link href={`/exams/${exam.id}/build`}>Open the structure</Link>
            </Button>
          }
        />
      ) : (
        <>
          {/* 0628 — who can see it, and the paper copies. */}
          <TimetableShareBar
            examId={exam.id}
            examName={exam.name}
            classes={classes.map((row) => ({
              id: row.id,
              name: row.name,
              scheduledCount: row.scheduledCount,
              paperCount: row.paperCount,
              released: releases.has(row.id),
            }))}
            chosenClass={chosenClass ? { id: chosenClass.id, name: chosenClass.name } : null}
            canEdit={canEdit}
            canPrint={mayPrint}
          />

          {/* Class-wise: the sheet is one class at a time, like the register. */}
          <div className="flex flex-wrap items-center gap-2">
            {classes.map((row) => (
              <Link
                key={row.id}
                href={`/exams/timetable?exam=${exam.id}&class=${row.id}`}
                className={cn(
                  'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                  chosenClass?.id === row.id
                    ? 'border-primary bg-primary/10 text-primary-strong'
                    : 'border-border text-muted-foreground hover:bg-muted',
                )}
              >
                {row.name}
                <span className="text-xs tabular-nums opacity-70">
                  {row.scheduledCount}/{row.paperCount}
                </span>
                {releases.has(row.id) ? (
                  <Eye className="size-3.5" aria-label="Visible to parents" />
                ) : null}
              </Link>
            ))}
          </div>

          {chosenClass ? (
            <TimetableEditor
              key={`${exam.id}:${chosenClass.id}`}
              examId={exam.id}
              classId={chosenClass.id}
              papers={sheet.papers}
              canEdit={canEdit}
              released={releases.has(chosenClass.id)}
            />
          ) : null}
        </>
      )}
    </>
  );
}
