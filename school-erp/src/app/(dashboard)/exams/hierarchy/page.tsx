import { CalendarClock, List } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { AssessmentGroupsPanel } from '@/features/exams/assessment-groups-panel';
import { ExamHierarchy } from '@/features/exams/exam-hierarchy';
import { HierarchyCanvas } from '@/features/exams/hierarchy-canvas';
import { loadHierarchy } from '@/features/exams/hierarchy-tree';
import { loadAssessmentGroups, loadAssessmentMaxima } from '@/features/exams/group-data';
import { loadClassSubjects, loadExamSession } from '@/features/exams/session-tree';
import { canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { PreviousPageLabel } from '@/components/layout/nav-trail';

export const metadata: Metadata = { title: 'Examination hierarchy' };

/**
 * The examination year as a tree — academic year, its terms, their assessments,
 * and, once a class is named, the subjects that class is examined on.
 *
 * The same reading of the session as the list next door, drawn to answer a
 * different question: not "what is there and what state is it in" but "how is
 * the year shaped". A term with nothing under it has no row on a list and is
 * one of the most useful things this page shows.
 *
 * ── Why the class is a URL parameter ─────────────────────────────────────
 * The fourth level is assessments × subjects, and only for the one class asked
 * for — see `loadClassSubjects`. The server has to know which class before it
 * queries, so the choice cannot live in component state; and putting it in the
 * URL means "Grade 6's examination year" is a link somebody can send.
 */
export default async function ExamHierarchyPage({
  searchParams,
}: {
  searchParams: Promise<{
    class?: string;
    view?: string;
    term?: string;
    assessment?: string;
    subject?: string;
    activity?: string;
  }>;
}) {
  const session = await requirePage('exams');
  const params = await searchParams;
  const { class: classParam } = params;

  /**
   * Two readings of the same year, and the URL says which.
   *
   * `lanes` is the default because it is the one you SET THE YEAR UP in — six
   * levels, one generation at a time, with every node's settings beside it.
   * `tree` draws every branch at once, which is the better picture for "how is
   * the year shaped" and the worse one for "configure this node". Neither is a
   * lesser version of the other, so both are kept and the toggle is a link.
   */
  const view = params.view === 'tree' ? 'tree' : 'lanes';

  if (view === 'lanes') {
    /**
     * Only the class and the term are read on the server.
     *
     * Everything below them is loaded with the term and drilled through in the
     * browser — see `loadHierarchy`. The remaining three parameters are handed
     * to the canvas as its opening position, so a link to a node still lands on
     * it, but choosing a different one is not a navigation.
     */
    const [tree, editable] = await Promise.all([
      loadHierarchy({ classId: params.class, termId: params.term }),
      canEditNow(session, 'exams'),
    ]);

    return (
      <>
        <PageHeader
          title="Examination hierarchy"
          description={
            tree.className
              ? `Every level ${tree.className} is examined at, from the term down to the statement — and what each one is configured to do.`
              : 'Every level of the examination year, from the term down to the statement.'
          }
          breadcrumbs={[
            { label: 'Examinations', href: '/exams' },
            { label: 'Hierarchy' },
          ]}
          actions={<ViewSwitch view="lanes" classId={tree.classId} termId={tree.termId} />}
        />
        <HierarchyCanvas
          tree={tree}
          canEdit={editable}
          initial={{
            assessment: params.assessment,
            subject: params.subject,
            activity: params.activity,
          }}
        />
      </>
    );
  }

  const data = await loadExamSession();

  if (!data.ready) {
    return (
      <>
        <PageHeader title="Examination hierarchy" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="Set up a school year to see how your exams are grouped."
        />
      </>
    );
  }

  // A class id from another year — or from a stale link — resolves to nothing
  // and simply falls back to the whole session rather than an empty tree.
  const chosenClass = data.classes.find((row) => row.id === classParam) ?? null;

  const supabase = await createClient();
  const [classSubjects, { data: scales }, editable] = await Promise.all([
    chosenClass
      ? loadClassSubjects(
          data.currentSessionId,
          chosenClass.id,
          data.exams.map((exam) => exam.id),
        )
      : Promise.resolve({ subjects: {}, unmapped: {} }),
    // Only needed by the subject editor, and only once a class is named — but
    // it is a dozen rows and asking for it unconditionally keeps this readable.
    supabase.from('grade_scales').select('id, name, is_default').eq('is_active', true).order('name'),
    canEditNow(session, 'exams'),
  ]);

  /**
   * The term-level combined columns — 0346's groups.
   *
   * Loaded here rather than inside the tree because they are a property of the
   * TERM and not of any assessment in it: "Unit Test 1 and Unit Test 2 print as
   * one column out of 50" is a sentence about Term 1, and hanging it off either
   * unit test would make it disappear when that one is deleted.
   */
  const [groups, maxima] = await Promise.all([
    loadAssessmentGroups(data.terms.map((row) => row.id)),
    loadAssessmentMaxima(data.exams.map((row) => row.id)),
  ]);

  return (
    <>
      <PageHeader
        title="Examination hierarchy"
        description={
          chosenClass
            ? `Every term of ${data.sessionName} that ${chosenClass.name} sits, and what it is examined on.`
            : `Every term of ${data.sessionName} and what is sat under it — the shape of the year on one canvas.`
        }
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Hierarchy', href: chosenClass ? '/exams/hierarchy' : undefined },
          ...(chosenClass ? [{ label: chosenClass.name }] : []),
        ]}
        actions={
          <>
            <ViewSwitch view="tree" classId={chosenClass?.id ?? ''} termId={params.term ?? ''} />
            <Button asChild variant="outline">
              <PreviousPageLink fallbackHref="/exams">
                <List className="size-4" aria-hidden />
                <PreviousPageLabel fallback="Back to the list" />
              </PreviousPageLink>
            </Button>
          </>
        }
      />

      <ExamHierarchy
        exams={data.exams}
        terms={data.terms}
        classes={data.classes}
        sessionName={data.sessionName}
        sessionStart={data.sessionStart}
        sessionEnd={data.sessionEnd}
        classId={chosenClass?.id ?? ''}
        className={chosenClass?.name ?? ''}
        subjects={classSubjects.subjects}
        unmapped={classSubjects.unmapped}
        scales={(scales ?? []).map((row) => ({
          id: row.id,
          name: row.name,
          isDefault: Boolean(row.is_default),
        }))}
        canEdit={editable}
        canApprove={canApprove(
          { role: session.role, permissions: session.permissions },
          'exams',
        )}
      />

      {/*
        Combined columns, one panel per term.

        Under the tree rather than inside it, because a group is not a node of
        the hierarchy — it is a reading of several nodes at the same level, and
        drawing it as a fifth kind of card would say it holds marks of its own.
        A term with fewer than two assessments still gets its panel: "there is
        nothing to combine yet" is the answer to the question, and a panel that
        vanished would read as the feature not existing.
      */}
      {data.terms.length > 0 && (
        <section className="space-y-4">
          {data.terms.map((term) => (
            <AssessmentGroupsPanel
              key={term.id}
              termId={term.id}
              termName={term.name}
              assessments={data.exams
                .filter((exam) => exam.termId === term.id)
                .map((exam) => ({
                  id: exam.id,
                  name: exam.name,
                  code: exam.code,
                  /* What a subject is typically out of in it — the commonest
                     maximum among the marks actually keyed. Null where none
                     have been, and the editor says so rather than inventing
                     a number. */
                  outOf: maxima.get(exam.id) ?? null,
                }))}
              groups={groups.filter((group) => group.termId === term.id)}
              scales={(scales ?? []).map((row) => ({ id: row.id, name: row.name }))}
              canEdit={editable}
            />
          ))}
        </section>
      )}
    </>
  );
}

/**
 * Which drawing of the year is on screen.
 *
 * A pair of links rather than a control with state: the view decides what the
 * SERVER queries — the lanes ask for one generation, the tree asks for the
 * whole session — so it cannot live in the browser, and putting it in the URL
 * means either reading is a link somebody can send.
 */
function ViewSwitch({
  view,
  classId,
  termId,
}: {
  view: 'lanes' | 'tree';
  classId: string;
  /**
   * Carried across the switch, because the term is what the SERVER loaded
   * for. Without it, looking at Term II in the lanes and tapping Tree came
   * back on Term I — and tapping Levels again stayed there, so a reader who
   * glanced at the other drawing silently lost their place in the year.
   */
  termId: string;
}) {
  const suffix = `${classId ? `&class=${classId}` : ''}${termId ? `&term=${termId}` : ''}`;

  return (
    <span className="inline-flex rounded-full bg-muted p-0.5 text-sm">
      {(
        [
          { key: 'lanes', label: 'Levels' },
          { key: 'tree', label: 'Tree' },
        ] as const
      ).map((option) => (
        <Link
          key={option.key}
          href={`/exams/hierarchy?view=${option.key}${suffix}`}
          className={
            view === option.key
              ? 'rounded-full bg-primary px-4 py-1.5 font-medium text-primary-foreground'
              : 'rounded-full px-4 py-1.5 text-muted-foreground transition-colors hover:text-foreground'
          }
        >
          {option.label}
        </Link>
      ))}
    </span>
  );
}
