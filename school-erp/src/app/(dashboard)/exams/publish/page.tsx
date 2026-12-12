import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { CreateRunButton, ResultRunPanel } from '@/features/exams/result-run-panel';
import { loadResultRuns } from '@/features/exams/result-runs';
import { loadExamEntryScope, mayPublish } from '@/features/exams/entry-scope';
import { canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Publish results' };

/**
 * Long enough to lay a whole class's report cards out.
 *
 * `generateResultRun` renders every card in a class through headless Chrome and
 * stores the file, which is the heaviest thing any button in the app asks for —
 * and a server action inherits its budget from the route that invoked it, not
 * from the route handler next door. Without this it ran on the host's default,
 * which is a fraction of what `/api/documents/pdf` is given for a single
 * certificate. The run then died mid-render holding the `generating` claim, and
 * the screen said the cards were still being built until the claim went stale.
 */
export const maxDuration = 60;

/**
 * Releasing results — one worklist, one screen.
 *
 * ── Why there are no tabs any more ────────────────────────────────────────
 * This page used to be three views behind a switcher in the header: the report
 * card worklist, "One assessment" (the per-assessment publish panel) and "Term
 * result" (a read-only term roll-up). The worklist is the act the office comes
 * here for; the other two were readings that already have homes of their own —
 * `/exams/<id>/publish` is the same per-assessment panel reached from the
 * assessment, and the Term Result report reads the same 0134 figures with
 * filters, export and print. Three doors onto one job read as three jobs.
 *
 * Old links still land somewhere sensible: `?view=assessment&exam=…` goes to
 * that assessment's own publish screen, `?view=term` to the Term Result
 * report, and `?exam=…&class=…` (the marks screen's link) opens the worklist
 * already filtered to them.
 */
export default async function PublishHomePage({
  searchParams,
}: {
  searchParams: Promise<{ exam?: string; term?: string; class?: string; view?: string }>;
}) {
  const { exam: examParam, term: termParam, class: classParam, view } = await searchParams;
  const session = await requirePage('exams');

  /* ---- Old doors, forwarded ---------------------------------------------- */
  if (view === 'assessment' && examParam) redirect(`/exams/${examParam}/publish`);
  if (view === 'term') {
    const query = new URLSearchParams();
    if (termParam) query.set('term_id', termParam);
    if (classParam) query.set('class_id', classParam);
    const suffix = query.toString();
    redirect(`/exams/reports/term-result${suffix ? `?${suffix}` : ''}`);
  }

  const year = await getAcademicYear();

  if (!year.selected) {
    return (
      <>
        <PageHeader title="Publish results" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="Results belong to an assessment, and an assessment belongs to an academic year."
        />
      </>
    );
  }

  const supabase = await createClient();

  /**
   * Has this school set up ANY grading scale?
   *
   * Without one `grade_for` has nothing to resolve, so every Grade cell on
   * every card comes back null — and the card prints the column ruled, headed
   * and empty, which reads as a school that forgot to fill it in. One cheap
   * count, asked where cards are about to be released.
   */
  const [workspace, { count: scaleCount }] = await Promise.all([
    loadResultRuns(year.selected.id),
    supabase.from('grade_scales').select('id', { count: 'exact', head: true }),
  ]);
  const hasGradingScale = (scaleCount ?? 0) > 0;

  const approver = canApprove({ role: session.role, permissions: session.permissions }, 'exams');
  const editable = await canEditNow(session, 'exams');

  /*
    ── Who may release WHICH class (0578) ────────────────────────────────────
    A school may let a class teacher release their own class, so the answer
    differs row by row — and drawing a Publish button a class teacher's own
    server will refuse is how people learn to distrust buttons. `mayPublish`
    is the same rule `exam_may_publish()` enforces.
  */
  const entryScope = approver ? null : await loadExamEntryScope();
  const publishableRunIds = entryScope
    ? workspace.runs
        .filter((run) => mayPublish(entryScope, run.classId, run.sectionId))
        .map((run) => run.id)
    : null;

  /* Filters a link may open on — kept only when they name something real. */
  const initialExamId = workspace.exams.some((row) => row.id === examParam) ? examParam! : null;
  const initialClassId = workspace.classes.some((row) => row.id === classParam)
    ? classParam!
    : null;

  return (
    <>
      <PageHeader
        title="Publish results"
        description="Create a class's report cards, review them, then publish to the parent portal. Nothing reaches a family until you publish — and you can unpublish at any time."
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Publish' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {workspace.runs.length} run{workspace.runs.length === 1 ? '' : 's'}
          </Badge>
        }
        actions={editable ? <CreateRunButton workspace={workspace} /> : undefined}
      />

      {!hasGradingScale && (
        /*
          Said before anything is released, not discovered on a printed card.
          A school may legitimately not grade at all — so this states the
          consequence and offers the door, rather than blocking the release.
        */
        <p className="rounded-card border border-warning/40 bg-warning/5 px-4 py-3 text-sm">
          <strong className="font-medium">No grading scale is set up,</strong> so the Grade column
          prints blank on every card — the marks, totals, rank and pass result are unaffected.{' '}
          <Link href="/exams/masters/new" className="underline">
            Set up a grading scale
          </Link>{' '}
          if your cards show grades.
        </p>
      )}

      <ResultRunPanel
        workspace={workspace}
        canPublish={approver}
        publishableRunIds={publishableRunIds}
        canEdit={editable}
        initialExamId={initialExamId}
        initialClassId={initialClassId}
      />
    </>
  );
}
