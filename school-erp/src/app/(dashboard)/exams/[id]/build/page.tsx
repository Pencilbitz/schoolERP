import { BookOpen, CalendarClock, Check, ClipboardCheck, Sparkles } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { ExamStructureEditor } from '@/features/exams/exam-structure-editor';
import { WizardCardStep, type CardOption } from '@/features/exams/wizard-card-step';
import { ExamBuildReview } from '@/features/exams/build-review';
import { loadBuildWorkspace } from '@/features/exams/build-data';
import { canEdit } from '@/lib/auth/permissions';
import { canEditNow, requirePage, requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Set up the assessment' };

/**
 * The inside of an assessment — what it examines, and what it prints on.
 *
 * ── Why this is a page and not the second half of the wizard ──────────────
 * The wizard held everything in one client component and wrote at the end,
 * which meant a clerk who named an assessment and then went to ask the science
 * department what the practical is out of came back to nothing at all. This
 * runs against an assessment that EXISTS: every step saves on its own, the URL
 * says where you are, and closing the tab loses nothing but the step you were
 * looking at.
 *
 * ── Why the step lives in the URL ─────────────────────────────────────────
 * Because it is a place, not a mood. Somebody sends "here is where the Half
 * Yearly is up to" to a colleague, and the link has to arrive at the same
 * screen. It also makes each step a plain server render against fresh data,
 * rather than three steps sharing one stale client draft.
 */

/**
 * The three steps, and what each is actually for.
 *
 * `hint` is one sentence of guidance and it is shown for the CURRENT step
 * only. All three used to be printed at once, under three cards 70px tall —
 * which is 210px of the screen spent explaining two steps nobody is on, above
 * the work itself. The rail says where you are; the sentence says what to do
 * here; the other two are a click away.
 *
 * `optional` is said out loud rather than discovered at the end. The card step
 * finishes with "Nothing is required here", and a numbered rail that does not
 * admit this reads as three things a school must get through before it can key
 * a mark — which is why assessments sat half set up.
 */
const STEPS = [
  {
    key: 'subjects',
    title: 'Subjects and marks',
    hint: 'Choose the subjects for each class. Put them in order. Add the highest mark for each subject. Save each class on its own.',
    icon: BookOpen,
    optional: false,
  },
  {
    key: 'review',
    title: 'Review',
    hint: 'Every class side by side. The one question worth asking here is whether they agree.',
    icon: ClipboardCheck,
    optional: false,
  },
  {
    key: 'card',
    title: 'Report card',
    hint: 'Pick a design for this exam. If you leave it blank, SchoolRadar picks the best matching design.',
    icon: Sparkles,
    optional: true,
  },
] as const;

type StepKey = (typeof STEPS)[number]['key'];

function isStep(value: string | undefined): value is StepKey {
  return STEPS.some((step) => step.key === value);
}

export default async function BuildExamPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ step?: string; class?: string }>;
}) {
  const { id } = await params;
  const { step: stepParam, class: classParam } = await searchParams;
  const session = await requirePage('exams', 'edit');
  const supabase = await createClient();

  const step: StepKey = isStep(stepParam) ? stepParam : 'subjects';

  const { data: exam } = await supabase
    .from('exams')
    .select(
      'id, name, status, academic_session_id, default_entry_mode, default_grade_scale_id',
    )
    .eq('id', id)
    .maybeSingle();

  if (!exam) notFound();

  /**
   * A closed assessment is genuinely not editable — 0327 made the database
   * refuse it — so this says so rather than rendering a screen whose every save
   * would be rejected.
   */
  if (exam.status === 'locked' || exam.status === 'published') {
    return (
      <>
        <PageHeader
          title={exam.name}
          breadcrumbs={[
            { label: 'Examinations', href: '/exams' },
            { label: exam.name, href: `/exams/${exam.id}` },
            { label: 'Set up' },
          ]}
        />
        <EmptyState
          icon={CalendarClock}
          title={`This assessment is ${exam.status}`}
          description="The printed results use these subjects and columns. The settings are locked. Open the exam for marks again if you need to make a change."
          action={
            <Link href={`/exams/${exam.id}`} className="text-sm underline">
              Back to the assessment
            </Link>
          }
        />
      </>
    );
  }

  const workspace = await loadBuildWorkspace({
    examId: exam.id,
    academicSessionId: exam.academic_session_id,
    classId: classParam,
    /* The review reads every class, and so does the design step now: which
       classes can share one design is a question about all of them, and the
       answer is "the ones examined the same way". */
    allClasses: step === 'review' || step === 'card',
  });

  if (workspace.classes.length === 0) {
    return (
      <>
        <PageHeader title={exam.name} />
        <EmptyState
          icon={CalendarClock}
          title="No classes in this academic year"
          description="An assessment examines a class, and this academic year has none."
          action={
            <Link href="/settings/classes" className="text-sm underline">
              Set up classes
            </Link>
          }
        />
      </>
    );
  }

  const editable = await canEditNow(session, 'exams');
  const rights = { role: session.role, permissions: session.permissions };

  /* `builtPerClass` counts every class whatever step asked for the workspace
     (see `loadBuildWorkspace`), so the rail's tick is the same fact on all
     three steps rather than one that appears only where the data happens to
     have been loaded. */
  const anyClassBuilt = Object.values(workspace.builtPerClass).some((n) => n > 0);
  const stepIndex = STEPS.findIndex((entry) => entry.key === step);

  return (
    <>
      <PageHeader
        title={exam.name}
        description="Set up class subjects and mark limits, review the assessment, and choose a report card."
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: exam.name, href: `/exams/${exam.id}` },
          { label: 'Set up' },
        ]}
      />

      <nav
        className="grid gap-2 rounded-card border border-card-border bg-card p-2 shadow-xs sm:grid-cols-3 sm:p-3"
        aria-label="Setup steps"
        aria-describedby="assessment-step-hint"
      >
        {STEPS.map((entry, index) => {
          const here = entry.key === step;
          const Icon = entry.icon;
          const done = entry.key === 'card' ? false : anyClassBuilt;
          return (
            <Link
              key={entry.key}
              href={`/exams/${exam.id}/build?step=${entry.key}${
                workspace.currentClass ? `&class=${workspace.currentClass.id}` : ''
              }`}
              title={entry.hint}
              className={cn(
                'flex min-h-11 min-w-0 items-center gap-2 rounded-lg border px-3 py-2 transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                here
                  ? 'border-info/50 bg-info-subtle text-foreground'
                  : 'border-transparent text-muted-foreground hover:bg-surface hover:text-foreground',
              )}
              aria-current={here ? 'step' : undefined}
            >
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                  here
                    ? 'bg-primary text-primary-foreground'
                    : done
                      ? 'bg-success/15 text-success-strong'
                      : 'bg-muted text-muted-foreground',
                )}
                aria-hidden
              >
                {done && !here ? <Check className="size-3" /> : index + 1}
              </span>
              <span className="flex items-center gap-1.5 text-sm leading-tight font-medium">
                <Icon className="size-3.5 shrink-0" aria-hidden />
                {entry.title}
              </span>
              {entry.optional && (
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  optional
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* The guidance for the step you are ON, and no other. */}
      <p id="assessment-step-hint" className="px-1 text-sm text-muted-foreground">{STEPS[stepIndex].hint}</p>

      {/* ------------------------------------------------ Step 1 — subjects */}
      {step === 'subjects' && workspace.currentClass && (
        <ExamStructureEditor
          /*
            ── Why the class is a key ────────────────────────────────────────
            A class chip is a `<Link>` to the same route with a different
            `?class=`, so React re-renders THIS component instance with new
            props — and `useState(initial)` only reads its argument on the
            first render of an instance. The draft, the map ids behind it and
            the mark counts all stayed on the class you left.

            What that looked like: switch from LKG to Grade 4 and the table
            still showed LKG's six rows, every name fallen back to "Subject"
            because the allocation ids no longer resolved against Grade 4's
            pool. What it DID was worse — the save bar read "Grade 4 · 6
            subjects · Unsaved changes" with the button live, and pressing it
            posted LKG's map ids under Grade 4's class id: the server keeps
            what the screen still has and deletes the rest, so Grade 4's nine
            subjects went, and LKG's six were rewritten with edits made while
            looking at Grade 4.

            The key makes the class an identity rather than a prop, so
            switching mounts a fresh editor. `saveExamStructure` refuses a
            mismatched payload as well — this must not be the only thing
            standing between a stale draft and somebody's structure.
          */
          key={workspace.currentClass.id}
          examId={exam.id}
          classes={workspace.classes}
          currentClassId={workspace.currentClass.id}
          allocations={workspace.pool.filter(
            (allocation) => allocation.classId === workspace.currentClass!.id,
          )}
          existing={workspace.existing}
          scales={workspace.scales}
          builtPerClass={workspace.builtPerClass}
          canEdit={editable}
          canAddSubjects={canEdit(rights, 'subjects')}
          sections={workspace.sections}
          /*
           * 0341 — what the school said when they named this assessment. Without
           * it every subject added here would start on `marks` and the school
           * default scale no matter what was chosen two days ago.
           */
          defaults={{
            method: exam.default_entry_mode ?? 'marks',
            gradeScaleId: exam.default_grade_scale_id ?? '',
          }}
          /*
           * Both links stay inside the wizard. Without them a class chip threw
           * somebody setting an assessment up onto `/exams/<id>/edit`, which
           * looks almost the same and has no step rail — so the way back was
           * the browser's Back button, and the two remaining steps were gone.
           */
          classHref={`/exams/${exam.id}/build?step=subjects&class=:classId`}
          backHref={`/exams/${exam.id}/build?step=review`}
        />
      )}

      {/* -------------------------------------------------- Step 2 — review */}
      {step === 'review' && (
        <ExamBuildReview
          examId={exam.id}
          examName={exam.name}
          classes={workspace.classes}
          summary={workspace.summary}
        />
      )}

      {/* ---------------------------------------------------- Step 3 — card */}
      {step === 'card' && (
        <div className="rounded-card border border-card-border bg-card p-4 shadow-[var(--card-shadow)]">
          <WizardCardStep
            examId={exam.id}
            examName={exam.name}
            suggestedName={workspace.suggestedCardName}
            options={workspace.cardOptions as CardOption[]}
            classes={workspace.classes}
            assessments={workspace.assessments}
            summary={workspace.summary}
            /* The gallery draws each design with the school's own name merged
               in — a thumbnail headed "{{school_name}}" shows the plumbing
               rather than the document. Read only on this step, which is the
               only one that renders a design. */
            schoolName={(await requireTenant()).school.name}
            canDesign={canEdit(rights, 'settings')}
          />
        </div>
      )}
    </>
  );
}
