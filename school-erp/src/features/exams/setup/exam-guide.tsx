'use client';

import { ArrowRight } from '@/components/icons';
import Link from 'next/link';

import { SetupChecklist } from '@/components/shared/setup/checklist';
import { Button } from '@/components/ui/button';
import type { ExamSetupKey, ExamSetupStep } from '@/features/exams/setup/readiness';

/**
 * The examination module, as nine questions in the order they are answered.
 *
 * ── Why a checklist and not a wizard ──────────────────────────────────────
 * Fees and Admission are set up once, by one person, in one sitting — a
 * wizard is right for that. Examinations is not: the grading scale is the
 * office's job, the subjects and columns are the exam cell's, the card design
 * is whoever owns the school's paper, and the marks are forty teachers'. They
 * do it over a fortnight, in that order, and each one wants to know two
 * things — is the step before mine done, and what is left.
 *
 * So every step says where it stands and links straight at the screen that
 * answers it. Nothing here collects an answer of its own: a wizard that
 * half-owned the work would be a tenth screen to keep level with nine.
 *
 * ── The order is the order, and it is not obvious ─────────────────────────
 * This is the whole reason the page exists. Columns before marks, design
 * before mapping, mapping before release — and every one of those failures
 * arrives LATE: a blank card, a teacher who cannot find their class, a result
 * nobody can release. A school that has done step seven without step three
 * finds out in week four.
 */

const WHERE: Record<ExamSetupKey, { href: string; cta: string }> = {
  scale: { href: '/exams/masters', cta: 'Grading scales' },
  terms: { href: '/settings/academic-structure', cta: 'Academic structure' },
  assessment: { href: '/exams/new', cta: 'New assessment' },
  subjects: { href: '/exams/hierarchy', cta: 'Exam structure' },
  columns: { href: '/exams/hierarchy', cta: 'Exam structure' },
  who: { href: '/settings/exam-approval', cta: 'Who keys and who signs' },
  design: { href: '/settings/report-card', cta: 'Report card designs' },
  mapping: { href: '/settings/report-card/mapping', cta: 'Map cards to classes' },
  marks: { href: '/exams/marks', cta: 'Mark entry' },
};

export function ExamSetupGuide({
  steps,
  sessionName,
}: {
  steps: ExamSetupStep[];
  sessionName: string;
}) {
  const open = (key: ExamSetupKey) => {
    if (typeof window !== 'undefined') window.location.href = WHERE[key].href;
  };

  return (
    <div className="space-y-4">
      <SetupChecklist<ExamSetupKey>
        title={`Examination setup — ${sessionName}`}
        noun="examinations"
        steps={steps}
        onOpenStep={open}
        footer={
          <p className="text-xs leading-relaxed text-muted-foreground">
            Work down the list. Each one depends on the ones above it: a subject with
            no columns cannot be keyed, a card nobody is mapped to prints for nobody,
            and a result with no card cannot be released.
          </p>
        }
      />

      {/*
        The same nine as cards, because the checklist above answers "what is
        left" and this answers "what IS this step, and where do I go". Two
        questions, and a row of ticks can only carry one of them.
      */}
      <section className="panel p-5">
        <h2 className="text-sm font-semibold">Every step, and where it is done</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          The order matters. Nothing below works before the thing above it.
        </p>

        <ol className="mt-4 space-y-2">
          {steps.map((step, at) => (
            <li
              key={step.key}
              className="flex flex-wrap items-start gap-3 rounded-lg border border-border px-3 py-2.5"
            >
              <span
                className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums"
                aria-hidden
              >
                {at + 1}
              </span>

              <span className="min-w-48 flex-1">
                <span className="block text-sm font-medium">{step.title}</span>
                <span className="block text-xs text-muted-foreground">
                  {step.description}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground/80">
                  {step.detail}
                </span>
              </span>

              <Button asChild size="sm" variant="outline" className="shrink-0">
                <Link href={WHERE[step.key].href}>
                  {WHERE[step.key].cta}
                  <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </Button>
            </li>
          ))}
        </ol>
      </section>

      {/*
        What happens AFTER the nine, which is not setup and is the part a
        school most often cannot find. Three screens, named in the order they
        are used, because "where do results come out" has been asked on every
        one of these pages.
      */}
      <section className="panel p-5">
        <h2 className="text-sm font-semibold">Once the marks are in</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Set-up is done by then. This is the termly round.
        </p>

        <ol className="mt-4 grid gap-2 sm:grid-cols-3 2xl:grid-fill-3">
          {[
            {
              href: '/exams/remarks',
              title: 'Write the remarks',
              hint: 'What each teacher says about the child. Pick from the school’s phrases, or upload a workbook.',
            },
            {
              href: '/exams/approvals',
              title: 'Approve them',
              hint: 'Only where the school asked for a signing step. Otherwise marks are final when saved.',
            },
            {
              href: '/exams/publish',
              title: 'Publish the cards',
              hint: 'Generate the cards, check them, then release to families.',
            },
          ].map((row, at) => (
            <li key={row.href} className="rounded-lg border border-border p-3">
              <span className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                {`Step ${at + 1}`}
              </span>
              <Link
                href={row.href}
                className="mt-0.5 block text-sm font-medium underline-offset-2 hover:underline"
              >
                {row.title}
              </Link>
              <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                {row.hint}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
