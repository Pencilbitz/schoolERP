import Link from 'next/link';

import { FileSignature, ListChecks, Printer, Send } from '@/components/icons';
import { cn } from '@/lib/utils';

/**
 * The four steps between a blank page and a card in a parent's hand.
 *
 * ── Why this exists ───────────────────────────────────────────────────────
 * The journey is real and it is always the same, and until now nothing said
 * so. It crosses three modules and four URLs, and each one named itself from
 * the inside:
 *
 *   /settings/report-card          "Report Card Builder"
 *   /settings/report-card/mapping  "Report card mapping"
 *   /exams/<id>/build?step=card    "Report card"
 *   /exams/publish                 "Result runs" / "One assessment"
 *
 * So a clerk who had been shown the gallery once had no way to know that
 * designing a card is step one of four, that a card does nothing until a class
 * is pointed at it, or that "publish" lives in Examinations rather than in
 * Settings beside the design. They learnt the route by being walked through it
 * and relearnt it every term.
 *
 * ── Why the same strip on every screen rather than a wizard ───────────────
 * These are not four pages of one form. A school designs a card in August and
 * releases cards in December; the steps are revisited out of order, by
 * different people, months apart. A wizard would force a sequence nobody
 * actually follows. A strip that says where you are and what comes next leaves
 * the order alone and still answers "what do I do after this".
 */

export type JourneyStep = 'design' | 'who' | 'build' | 'release';

const STEPS: {
  key: JourneyStep;
  title: string;
  hint: string;
  href: string;
  icon: typeof Send;
}[] = [
  {
    key: 'design',
    title: 'Design the card',
    hint: 'What it looks like and what prints on it',
    href: '/settings/report-card',
    icon: FileSignature,
  },
  {
    key: 'who',
    title: 'Say who uses it',
    hint: 'Which classes, terms and assessments it is for',
    href: '/settings/report-card/mapping',
    icon: ListChecks,
  },
  {
    key: 'build',
    title: 'Publish the cards',
    hint: "Lay out one class's cards from the marks",
    href: '/exams/publish',
    icon: Printer,
  },
  {
    key: 'release',
    title: 'Release to families',
    hint: 'Let parents see them, and tell them',
    href: '/exams/publish',
    icon: Send,
  },
];

export function ReportCardJourney({ current }: { current: JourneyStep }) {
  const at = STEPS.findIndex((step) => step.key === current);

  return (
    <nav className="flex flex-wrap gap-2" aria-label="Report card steps">
      {STEPS.map((step, index) => {
        const here = step.key === current;
        const done = index < at;
        const Icon = step.icon;

        return (
          <Link
            key={step.key}
            href={step.href}
            aria-current={here ? 'step' : undefined}
            className={cn(
              /* Full width below `sm` for the reason the setup rail gives:
                 four cards sharing 390px break every title mid-word. */
              'group flex w-full min-w-0 items-start gap-3 rounded-card border bg-card p-3 shadow-[var(--card-shadow)] transition-colors sm:w-auto sm:flex-1 sm:basis-56',
              here
                ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                : 'border-card-border hover:border-primary/40 hover:bg-surface/60',
            )}
          >
            <span
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-lg text-sm font-semibold',
                here
                  ? 'bg-primary text-primary-foreground'
                  : done
                    ? 'bg-success-subtle text-success-strong'
                    : 'bg-muted text-muted-foreground',
              )}
              aria-hidden
            >
              {index + 1}
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-sm leading-tight font-semibold">
                <Icon className="size-3.5 shrink-0" aria-hidden />
                {step.title}
              </span>
              <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                {step.hint}
              </span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
