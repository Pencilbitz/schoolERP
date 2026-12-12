'use client';

import {
  ArrowRight,
  Check,
  CircleDashed,
  MinusCircle,
  TriangleAlert,
  type AppIcon,
} from '@/components/icon-set';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

import { readinessGaps, readinessScore, type ReadinessStatus, type ReadinessStep } from './readiness';

/**
 * Where this school stands on one module, in one panel.
 *
 * ── Why this replaced the summary tiles it was written for ─────────────────
 * Admission's four tiles answered four questions well and left three
 * unanswered: whether the documents list existed, whether the entrance test had
 * papers, whether the age ranges covered every class. All three are invisible
 * until an applicant is turned away — or worse, not turned away — so a screen
 * that showed four of seven was quietly reporting a school as configured.
 *
 * This shows every step, scores only the ones in use, and every row is the way
 * to fix itself. `off` rows are drawn grey and left out of the score: a skipped
 * step is an answer, and counting it as a gap teaches people to ignore the
 * score.
 *
 * ── Why it is generic ──────────────────────────────────────────────────────
 * It reads nothing but `ReadinessStep`, so the second module that wanted a
 * checklist needed no second checklist. `noun` is the only word it borrows from
 * the module, and it is only there so the headline can say "admissions" or
 * "the student module" instead of "this".
 */

const STATUS: Record<
  ReadinessStatus,
  { icon: AppIcon; label: string; wash: string; text: string }
> = {
  done: {
    icon: Check,
    label: 'Done',
    wash: 'bg-success-subtle text-success-strong',
    text: 'text-success-strong',
  },
  attention: {
    icon: TriangleAlert,
    label: 'Needs attention',
    wash: 'bg-warning-subtle text-warning-foreground',
    text: 'text-warning-foreground',
  },
  todo: {
    icon: CircleDashed,
    label: 'Not set up',
    wash: 'bg-muted text-muted-foreground',
    text: 'text-muted-foreground',
  },
  off: {
    icon: MinusCircle,
    label: 'Not in use',
    wash: 'bg-muted text-muted-foreground',
    text: 'text-muted-foreground',
  },
};

export function SetupChecklist<K extends string>({
  title,
  noun,
  steps,
  onOpenStep,
  footer,
}: {
  /** The panel's own heading — "Admission readiness", "Student readiness". */
  title: string;
  /** How the summary sentence names the module: "admissions", "student records". */
  noun: string;
  steps: ReadinessStep<K>[];
  onOpenStep: (key: K) => void;
  /** Optional row under the list — where the guided walkthrough is offered. */
  footer?: React.ReactNode;
}) {
  const { done, total } = readinessScore(steps);
  const gaps = readinessGaps(steps);
  const offSteps = steps.filter((step) => step.status === 'off').length;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);

  /*
   * Three sentences, because there are three states and only two of them are
   * "gaps". A school with no age ranges and no blocking gap was being told
   * "every part of admissions is configured" directly above a row reading "Not
   * set up" — the headline has to answer to the score, not only to what is
   * urgent, or it argues with the list underneath it.
   */
  const outstanding = total - done;
  const summary =
    outstanding === 0
      ? `Every part of ${noun} is configured. Open a row to change it.`
      : gaps.length > 0
        ? `${gaps.length === 1 ? 'One thing needs' : `${gaps.length} things need`} your attention before this is ready.`
        : `${outstanding === 1 ? 'One optional step is' : `${outstanding} optional steps are`} still to set up. Nothing is holding ${noun} back.`;

  return (
    <Card>
      <CardHeader className="border-b">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="min-w-0 space-y-1">
            <CardTitle className="text-base">{title}</CardTitle>
            <p className="text-sm text-muted-foreground">{summary}</p>
          </div>

          <div className="w-40 shrink-0 space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="eyebrow">Set up</span>
              <span className="text-sm font-semibold tabular-nums">
                {done} of {total}
              </span>
            </div>
            <Progress value={percent} aria-label={`${done} of ${total} steps in use are set up`} />
            {/* Why the score can be out of six while seven rows are listed
                below it: `readinessScore` leaves out the steps the school has
                switched off, and an unexplained gap between the two numbers
                reads as an arithmetic error on the school's own screen. */}
            {offSteps > 0 && (
              <p className="text-[11px] leading-snug text-muted-foreground">
                {offSteps === 1
                  ? '1 step is switched off and is not counted'
                  : `${offSteps} steps are switched off and are not counted`}
              </p>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <ol className="divide-y">
          {steps.map((step, index) => (
            <ChecklistRow
              key={step.key}
              step={step}
              index={index + 1}
              onSelect={() => onOpenStep(step.key)}
            />
          ))}
        </ol>
        {footer && <div className="border-t p-4">{footer}</div>}
      </CardContent>
    </Card>
  );
}

function ChecklistRow<K extends string>({
  step,
  index,
  onSelect,
}: {
  step: ReadinessStep<K>;
  index: number;
  onSelect: () => void;
}) {
  const { icon: Icon, label, wash, text } = STATUS[step.status];

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          'group flex w-full items-start gap-3 px-4 py-3 text-left transition-colors',
          'hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        )}
      >
        <span
          className={cn('flex size-7 shrink-0 items-center justify-center rounded-full', wash)}
          aria-hidden
        >
          <Icon className="size-3.5" />
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm font-medium">
              <span className="mr-1.5 text-xs text-muted-foreground tabular-nums">{index}.</span>
              {step.title}
            </span>
            {/* The status word only where it is not obvious from the tick. */}
            {step.status !== 'done' && (
              <span className={cn('text-[11px] font-medium', text)}>{label}</span>
            )}
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
            {step.detail}
          </span>
        </span>

        <ArrowRight
          className="mt-1.5 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
          aria-hidden
        />
      </button>
    </li>
  );
}
