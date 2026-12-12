'use client';

import { useRouter } from 'next/navigation';

import { BarChart3, Building2, GraduationCap, Layers } from '@/components/icons';
import { FILTER_SELECT } from '@/features/exams/grading-ui';
import {
  EXAM_GRAPH_CHART_LABELS,
  EXAM_GRAPH_CHART_TYPES,
} from '@/features/exams/graph-schema';
import { cn } from '@/lib/utils';
import type { ExamGraphChartType } from '@/types/database';

/**
 * Which graphs the register is showing — everything, one class's, or one
 * assessment's — and which chart types within that.
 *
 * ── Why the same shape as the rank and pass pages ──────────────────────────
 * Those two ask "whose rule am I editing"; this asks "whose pictures am I
 * looking at" — but the person is the same person, and the second screen
 * should not make them relearn the first. Scope is the URL here too, so "the
 * graphs Grade 3 gets" is a link somebody can be sent.
 *
 * ── What the two narrow scopes actually mean ──────────────────────────────
 * A graph is OFFERED to a class (pinned, or offered to every class) and can
 * DRAW an assessment (named in `exam_ids`, or reached through its term, or
 * drawn at session level). Neither is a column equality, so the page computes
 * membership and this bar only states the question.
 */
export function GraphScopeBar({
  classes,
  exams,
  classId,
  examId,
  chartType,
  counts,
}: {
  classes: { id: string; name: string }[];
  exams: { id: string; name: string; termName: string | null }[];
  classId: string | null;
  examId: string | null;
  chartType: ExamGraphChartType | null;
  /** How many graphs of each type are in the CURRENT scope, for the chips. */
  counts: Record<'all' | ExamGraphChartType, number>;
}) {
  const router = useRouter();
  const level: 'all' | 'class' | 'exam' = examId ? 'exam' : classId ? 'class' : 'all';

  /** The URL for a scope+type pair — one builder, so no link can drift. */
  const href = (next: { classId?: string | null; examId?: string | null; type?: string | null }) => {
    const params = new URLSearchParams();
    if (next.examId) params.set('exam', next.examId);
    else if (next.classId) params.set('class', next.classId);
    if (next.type) params.set('type', next.type);
    const query = params.toString();
    return query ? `/exams/graphs?${query}` : '/exams/graphs';
  };

  const options = [
    {
      key: 'all' as const,
      icon: Building2,
      title: 'Every graph',
      hint: 'The whole register, with the every-class set first, then each class\'s own.',
      go: () => router.push(href({ type: chartType })),
    },
    {
      key: 'class' as const,
      icon: GraduationCap,
      title: 'One class',
      hint: 'What this class is offered: its own graphs, and the every-class set beside them.',
      go: () => classes[0] && router.push(href({ classId: classes[0].id, type: chartType })),
    },
    {
      key: 'exam' as const,
      icon: Layers,
      title: 'One assessment',
      hint: 'Every graph that can draw it. It may be named directly, reached through its term, or set for the whole academic year.',
      go: () => exams[0] && router.push(href({ examId: exams[0].id, type: chartType })),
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

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-3">
        {level !== 'all' && (
          <label className="block min-w-0 flex-1 sm:max-w-md">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">
              {level === 'class' ? 'Which class?' : 'Which assessment?'}
            </span>
            {level === 'class' ? (
              <select
                value={classId ?? ''}
                onChange={(event) =>
                  router.push(href({ classId: event.target.value, type: chartType }))
                }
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
                onChange={(event) =>
                  router.push(href({ examId: event.target.value, type: chartType }))
                }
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
        )}

        {/* The chart types, as counted chips — "all type graph" at a glance,
            and one tap to see only the lines or only the columns. */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chart types">
          <TypeChip
            label="All types"
            count={counts.all}
            on={chartType === null}
            onClick={() => router.push(href({ classId, examId }))}
          />
          {EXAM_GRAPH_CHART_TYPES.map((type) => (
            <TypeChip
              key={type}
              label={EXAM_GRAPH_CHART_LABELS[type]}
              count={counts[type]}
              on={chartType === type}
              onClick={() => router.push(href({ classId, examId, type }))}
            />
          ))}
          <BarChart3 className="ml-1 size-4 text-muted-foreground" aria-hidden />
        </div>
      </div>
    </section>
  );
}

function TypeChip({
  label,
  count,
  on,
  onClick,
}: {
  label: string;
  count: number;
  on: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
        on
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-input bg-background text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
      <span className="ml-1.5 tabular-nums opacity-70">{count}</span>
    </button>
  );
}
