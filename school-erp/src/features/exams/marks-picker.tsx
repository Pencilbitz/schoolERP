'use client';

import { ClipboardCheck, Loader2 } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { Crown, PanelHead } from '@/features/exams/grading-ui';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/** The same emerald the rules and graph panels wear. */
const TONE = 'emerald' as const;

/**
 * The three questions in front of the mark-entry grid.
 *
 * ── Why this replaced three forms and three Go buttons ────────────────────
 * The picker was three bare `<select>`s, each in its own `<form>` with its own
 * submit button, because a change on Class must CLEAR the assessment and the
 * subject — carrying a stale id forward renders the wrong roll under the right
 * heading. Three separate forms is a correct way to get that, and it made the
 * screen read as a settings panel rather than a path: nothing said which step
 * you were on, an unreachable step was simply absent, and every choice cost a
 * second click on a button that only ever meant "yes, I meant that".
 *
 * The clearing rule is unchanged and still lives in the URL — it is just
 * expressed here, in `hrefFor`, rather than by which hidden inputs each form
 * happened to carry.
 *
 * ── Why the step still navigates rather than filtering in place ───────────
 * A keyed grid is a URL somebody sends to a colleague ("do 5A's Hindi"), and
 * the marks grid loads its roll on the server. Client-side filtering would
 * make the address bar lie about what is on screen.
 *
 * ── Why native selects ────────────────────────────────────────────────────
 * A class list is a list of forty things on a phone in a staff room. The
 * platform control is the one with a working type-ahead, a working scroll and
 * no app-wide quirk about rendering its own value blank.
 */

export interface PickerOption {
  value: string;
  label: string;
  /** Shown under the label when this one is chosen — "9 subjects mapped". */
  hint?: string;
}

export interface PickerStep {
  /** `class`, `exam`, `subject` — the search param this step writes. */
  key: 'class' | 'exam' | 'subject';
  label: string;
  placeholder: string;
  /**
   * The choices, either flat or under headings — never both.
   *
   * A step used to pass its options twice, once flat for the lookup and once
   * grouped for the rendering, with a documented invariant that the two agree.
   * The picker flattens `groups` itself now, so there is no second list to keep
   * in step and no way to construct a value it cannot name.
   */
  options?: PickerOption[];
  /** Options under headings, for the subject step's two lineages. */
  groups?: { label: string; options: PickerOption[] }[];
  value: string;
  /** Why this step cannot be answered yet. Absent means it can. */
  blockedBy?: string;
}

export function MarksPicker({
  steps,
  summary,
}: {
  steps: PickerStep[];
  /** What the grid below is showing, once all three are answered. */
  summary?: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  /**
   * The address for a choice at one step.
   *
   * ── The rule, which is not "drop everything to the right" ─────────────────
   * The SUBJECT is dropped whenever anything above it changes: it names a
   * subject-map belonging to one class in one assessment, so carrying it
   * forward renders a grid for the wrong roll under the right heading — which
   * reads as correct, and is the reason this rule exists at all.
   *
   * The ASSESSMENT survives a change of class. The list is the session's, not
   * the class's; only the mapped-subject counts beside each option differ. And
   * somebody arriving from the wizard or the publish screen on
   * `/exams/marks?exam=…` has to answer "which class" without silently losing
   * the assessment they just built — that hand-off is what the three separate
   * forms encoded, one hidden input at a time.
   */
  const hrefFor = (changed: PickerStep['key'], value: string) => {
    const params = new URLSearchParams();

    for (const step of steps) {
      const next =
        step.key === changed
          ? value
          : step.key === 'subject' && changed !== 'subject'
            ? ''
            : step.value;

      if (next) params.set(step.key, next);
    }

    const query = params.toString();
    return query ? `/exams/marks?${query}` : '/exams/marks';
  };

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      {/* The module's own panel idiom — `grading-ui` owns the crown and the head
          band, so a retune of either reaches this screen too. */}
      <Crown tone={TONE} />

      <PanelHead
        tone={TONE}
        icon={ClipboardCheck}
        title="Which roll are you keying?"
        hint={summary ?? 'The class in front of you, then the assessment, then the subject.'}
      >
        {pending && (
          <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Loading the roll…
          </span>
        )}
      </PanelHead>

      <ol className="grid gap-px bg-border sm:grid-cols-3 2xl:grid-fill-3">
        {steps.map((step, index) => {
          const options = step.groups?.flatMap((group) => group.options) ?? step.options ?? [];
          const chosen = options.find((option) => option.value === step.value);
          const blocked = Boolean(step.blockedBy);

          return (
            <li key={step.key} className="min-w-0 bg-card px-4 py-3">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                    chosen
                      ? 'bg-primary text-primary-foreground'
                      : blocked
                        ? 'bg-muted text-muted-foreground'
                        : 'bg-primary/15 text-primary-strong',
                  )}
                  aria-hidden
                >
                  {index + 1}
                </span>
                <label
                  htmlFor={`marks-step-${step.key}`}
                  className="text-xs font-medium text-muted-foreground"
                >
                  {step.label}
                </label>
              </div>

              <select
                id={`marks-step-${step.key}`}
                value={step.value}
                disabled={blocked || pending}
                onChange={(event) => {
                  const href = hrefFor(step.key, event.target.value);
                  startTransition(() => router.push(href));
                }}
                className={cn(
                  'mt-2 h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm',
                  'outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40',
                  'disabled:cursor-not-allowed disabled:opacity-60',
                )}
              >
                <option value="">{step.placeholder}</option>
                {step.groups
                  ? step.groups.map((group) => (
                      <optgroup key={group.label} label={group.label}>
                        {group.options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ))
                  : options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
              </select>

              {/*
                Fixed height whether or not there is a line to print, so
                answering step 1 does not shunt steps 2 and 3 down the page
                while somebody is reading them.
              */}
              <p className="mt-1.5 min-h-4 truncate text-xs text-muted-foreground">
                {step.blockedBy ?? chosen?.hint ?? ''}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
