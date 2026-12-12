'use client';

import { useRouter } from 'next/navigation';

import { Building2, GraduationCap, Layers } from '@/components/icons';
import { FILTER_SELECT } from '@/features/exams/grading-ui';
import { cn } from '@/lib/utils';

/**
 * Who a rule page is editing — the whole school, one class, or one assessment.
 *
 * ── Why this is navigation and not client state ───────────────────────────
 * The rule rows live on the server and differ per scope, so switching scope is
 * loading a different record — a real navigation, done with `router.push` and
 * a search param. That also makes every scope ADDRESSABLE: "the rank rule for
 * Grade 3" is a URL somebody can be sent, which a client-side tab is not. And
 * it dodges the trap where a tab recorded from the URL springs back when the
 * RSC transition lands carrying the old value — here the URL is the state.
 *
 * ── Why three cards and not a dropdown of everything ──────────────────────
 * "The whole school" is not one option among forty — it is the default the
 * other thirty-nine override, and a picker that lists it beside every class
 * buries that structure. The level is chosen first, the thing second, exactly
 * as the report-card scope picker asks.
 */
export function RuleScopeSwitcher({
  base,
  classes,
  exams,
  classId,
  examId,
}: {
  /** The page this switches scopes ON — '/settings/exams/rank' or '…/pass'. */
  base: string;
  classes: { id: string; name: string }[];
  exams: { id: string; name: string; termName: string | null }[];
  classId: string | null;
  examId: string | null;
}) {
  const router = useRouter();
  const level: 'school' | 'class' | 'exam' = examId ? 'exam' : classId ? 'class' : 'school';

  const options = [
    {
      key: 'school' as const,
      icon: Building2,
      title: 'The whole school',
      hint: 'The common rule. Every class and assessment follows it unless one says otherwise.',
      go: () => router.push(base),
    },
    {
      key: 'class' as const,
      icon: GraduationCap,
      title: 'One class',
      hint: 'Its own rule, kept even when the school rule changes. A primary wing that does not rank students is one example.',
      go: () => classes[0] && router.push(`${base}?class=${classes[0].id}`),
    },
    {
      key: 'exam' as const,
      icon: Layers,
      title: 'One assessment',
      hint: 'This exam rule takes priority over the class and school rules.',
      go: () => exams[0] && router.push(`${base}?exam=${exams[0].id}`),
    },
  ];

  return (
    <section className="panel">
      <div className="grid gap-2 p-4 sm:grid-cols-3 2xl:grid-fill-3">
        {options.map((option) => {
          const on = level === option.key;
          return (
            <button
              key={option.key}
              type="button"
              aria-pressed={on}
              onClick={() => {
                if (on) return;
                option.go();
              }}
              className={cn(
                'rounded-lg border p-3 text-left transition-all',
                on
                  ? 'border-2 border-primary bg-primary-subtle/30'
                  : 'border-border hover:border-primary/50',
              )}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <option.icon className="size-4 shrink-0 text-primary-strong" aria-hidden />
                {option.title}
              </span>
              <span className="mt-1 block text-xs leading-snug text-muted-foreground">
                {option.hint}
              </span>
            </button>
          );
        })}
      </div>

      {level !== 'school' && (
        <div className="border-t border-border px-4 py-3">
          <label className="block sm:max-w-md">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">
              {level === 'class' ? 'Which class?' : 'Which assessment?'}
            </span>
            {level === 'class' ? (
              <select
                value={classId ?? ''}
                onChange={(event) => router.push(`${base}?class=${event.target.value}`)}
                className={FILTER_SELECT}
              >
                {classes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={examId ?? ''}
                onChange={(event) => router.push(`${base}?exam=${event.target.value}`)}
                className={FILTER_SELECT}
              >
                {exams.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.termName ? `${row.name} — ${row.termName}` : row.name}
                  </option>
                ))}
              </select>
            )}
          </label>
        </div>
      )}
    </section>
  );
}
