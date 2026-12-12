'use client';

import Link from 'next/link';

import { ArrowRight, GraduationCap, Scale, Search, Trophy } from '@/components/icons';
import {
  BandChips,
  Crown,
  FILTER_SELECT,
  GRADING_TONES,
  PanelHead,
  type GradingTone,
} from '@/features/exams/grading-ui';
import type { RuleScaleOption } from '@/features/exams/grade-scale-rule-panel';
import {
  EXAM_PASS_MODE_LABELS,
  EXAM_RANK_MEASURE_LABELS,
  EXAM_RANK_SCOPE_LABELS,
  EXAM_RANK_SOURCE_LABELS,
  EXAM_ROUND_MODE_LABELS,
} from '@/features/exams/masters-schema';
import {
  ORIGIN_LABELS,
  PASS_FALLBACK,
  RANK_FALLBACK,
  resolvePass,
  resolveRank,
  resolveScale,
  type RuleOrigin,
} from '@/features/exams/rule-cascade';
import type { RuleMatrix } from '@/features/exams/rule-index';
import { cn } from '@/lib/utils';
import { useState } from 'react';

export interface ResolverScope {
  id: string;
  name: string;
}

export interface ResolverExam extends ResolverScope {
  termId: string | null;
}

/**
 * "Grade 5 sitting the Half-Yearly — what actually applies?"
 *
 * ── Why the screen needed this and not another editor ─────────────────────
 * Four scopes may each state four rules and the most specific wins. Every page
 * in this section shows ONE scope, which means the product could state the
 * rules and could not answer the only question the rules raise: what is in
 * force for a particular class sitting a particular paper. Answering it meant
 * opening the assessment, the class and the school in three tabs and applying
 * the precedence in your head — and the cost of getting that wrong is a report
 * card that grades or fails a child against a rule nobody chose.
 *
 * Every figure here names the scope it came from and links to it, so this
 * screen is a reading and never a fifth place where a rule could be stated.
 */
export function RuleResolver({
  classes,
  exams,
  terms,
  matrix,
  scales,
  subjects,
}: {
  classes: ResolverScope[];
  exams: ResolverExam[];
  terms: ResolverScope[];
  matrix: RuleMatrix;
  scales: RuleScaleOption[];
  subjects: { value: string; label: string }[];
}) {
  const [classId, setClassId] = useState<string>('');
  const [examId, setExamId] = useState<string>('');

  const chosenClass = classes.find((row) => row.id === classId) ?? null;
  const chosenExam = exams.find((row) => row.id === examId) ?? null;

  const rank = resolveRank(matrix, examId || null, classId || null);
  const pass = resolvePass(matrix, examId || null, classId || null);
  const scale = resolveScale(matrix, examId || null, classId || null);

  const rankRule = rank.row ?? RANK_FALLBACK;
  const passRule = pass.row ?? PASS_FALLBACK;
  const scaleRow = scales.find((row) => row.id === scale.scaleId) ?? null;

  // Which page each answer was stated on. The term is the assessment's, since
  // that is the only way a term rule can reach a pair at all.
  const termId = chosenExam?.termId ?? null;
  const href = (origin: RuleOrigin) => {
    if (origin === 'assessment' || origin === 'pair') return examId ? `/settings/exams/assessment/${examId}` : null;
    if (origin === 'class') return classId ? `/settings/exams/class/${classId}` : null;
    if (origin === 'term') return termId ? `/settings/exams/term/${termId}` : null;
    if (origin === 'school') return '/settings/exams';
    return null;
  };
  const originName = (origin: RuleOrigin) => {
    if (origin === 'assessment' || origin === 'pair') return chosenExam?.name ?? null;
    if (origin === 'class') return chosenClass?.name ?? null;
    if (origin === 'term') return terms.find((row) => row.id === termId)?.name ?? null;
    return null;
  };

  const subjectName = rankRule.tie_break_subject_id
    ? (subjects.find((row) => row.value === rankRule.tie_break_subject_id)?.label ?? 'a subject')
    : null;

  const asking = [chosenClass?.name, chosenExam?.name].filter(Boolean).join(' · ');

  return (
    <section className="panel">
      <Crown tone="slate" />
      <PanelHead
        tone="slate"
        icon={Search}
        title="What applies here"
        hint="Choose a class and an exam. Each number shows which rule it uses. Select the number to open the rule."
      />

      <div className="grid gap-px border-b border-border bg-border sm:grid-cols-2">
        <label className="bg-card px-4 py-3">
          <span className="mb-1.5 block text-xs font-medium text-muted-foreground">Class</span>
          <select
            value={classId}
            onChange={(event) => setClassId(event.target.value)}
            className={FILTER_SELECT}
          >
            <option value="">Any class — the rule above it</option>
            {classes.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>

        <label className="bg-card px-4 py-3">
          <span className="mb-1.5 block text-xs font-medium text-muted-foreground">Assessment</span>
          <select
            value={examId}
            onChange={(event) => setExamId(event.target.value)}
            className={FILTER_SELECT}
          >
            <option value="">Any assessment — the rule above it</option>
            {exams.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="border-b border-border bg-surface/50 px-4 py-2 text-xs text-muted-foreground">
        {asking
          ? `In force for ${asking}.`
          : 'Nothing picked, so this is the school rule. A class or an assessment that says nothing of its own gets this.'}
      </p>

      <div className="grid items-start gap-3 p-4 lg:grid-cols-2">
        <Answer
          tone="violet"
          icon={GraduationCap}
          title="Graded on"
          headline={scale.scaleName ?? 'No scale at all'}
          origin={scale.origin}
          originName={originName(scale.origin)}
          href={href(scale.origin)}
        >
          {scaleRow ? (
            <>
              <BandChips bands={scaleRow.bands} limit={8} />
              {/*
                Rounding is shown INSIDE the scale and not as a card of its own.
                It was a fourth card headed "Rounded · Stated by the school
                rule", which stopped being true at 0574 — it belongs to the
                scale now, and a mark is rounded before it is matched against
                the bands directly above this line.
              */}
              <p className="mt-2 border-t border-border pt-2 text-xs text-muted-foreground">
                {scaleRow.roundMode === null
                  ? 'Rounded half up to two decimals — the standard, because this scale states none of its own.'
                  : scaleRow.roundMode === 'none'
                    ? 'Not rounded: the two computed decimals are matched against these bands as they are.'
                    : `${EXAM_ROUND_MODE_LABELS[scaleRow.roundMode]} to ${scaleRow.roundDecimals ?? 2} decimal${(scaleRow.roundDecimals ?? 2) === 1 ? '' : 's'} first, so a mark just under a boundary reaches the band above it.`}{' '}
                <Link href={`/exams/masters/${scaleRow.id}`} className="underline">
                  Set on this scale
                </Link>
              </p>
            </>
          ) : (
            <p className="text-xs text-warning-strong">
              Nothing is marked as the school default, so the aggregate prints no grade.
            </p>
          )}
        </Answer>

        <Answer
          tone="emerald"
          icon={Scale}
          title="Passes by"
          headline={EXAM_PASS_MODE_LABELS[passRule.mode as keyof typeof EXAM_PASS_MODE_LABELS] ?? passRule.mode}
          origin={pass.origin}
          originName={originName(pass.origin)}
          href={href(pass.origin)}
        >
          <Facts
            rows={[
              passRule.mode !== 'aggregate'
                ? ['Per subject', `${Number(passRule.min_subject_percent)}%`]
                : null,
              passRule.mode !== 'each_subject'
                ? ['Aggregate', `${Number(passRule.min_aggregate_percent)}%`]
                : null,
              [
                'Grace',
                Number(passRule.grace_max_marks) > 0
                  ? `up to ${Number(passRule.grace_max_marks)} marks across ${passRule.grace_max_subjects} subject${passRule.grace_max_subjects === 1 ? '' : 's'}`
                  : 'none',
              ],
              [
                'Compartment',
                Number(passRule.compartment_max_subjects) > 0
                  ? `up to ${passRule.compartment_max_subjects} failed subject${passRule.compartment_max_subjects === 1 ? '' : 's'}`
                  : 'not used',
              ],
              ['Printed as', `${passRule.label_pass} / ${passRule.label_fail}`],
            ]}
          />
        </Answer>

        <Answer
          tone="violet"
          icon={Trophy}
          title="Ranked"
          headline={
            rankRule.enabled
              ? (EXAM_RANK_SCOPE_LABELS[rankRule.scope as keyof typeof EXAM_RANK_SCOPE_LABELS] ??
                rankRule.scope)
              : 'No rank published'
          }
          origin={rank.origin}
          originName={originName(rank.origin)}
          href={href(rank.origin)}
        >
          {rankRule.enabled ? (
            <Facts
              rows={[
                [
                  'From',
                  `${EXAM_RANK_SOURCE_LABELS[rankRule.marks_source as keyof typeof EXAM_RANK_SOURCE_LABELS] ?? rankRule.marks_source}, ordered by ${(EXAM_RANK_MEASURE_LABELS[rankRule.measure as keyof typeof EXAM_RANK_MEASURE_LABELS] ?? rankRule.measure).toLowerCase()}`,
                ],
                [
                  'Children who failed',
                  rankRule.include_failed
                    ? rankRule.passed_first
                      ? 'ranked, below everybody who passed'
                      : 'ranked among everybody else'
                    : 'no place, and out of the denominator',
                ],
                ['Shared places', rankRule.skip_ranks ? '1st, 2nd, 2nd, 4th' : '1st, 2nd, 2nd, 3rd'],
                ['Ties broken on', subjectName ?? 'nothing — ties share a place'],
                ['Co-scholastic', rankRule.exclude_co_scholastic ? 'left out' : 'counted'],
                ['Inside each subject', rankRule.subject_rank ? 'also ranked' : 'not ranked'],
              ]}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              No place is computed at all, so the card prints none and the rank reports skip this
              class.
            </p>
          )}
        </Answer>
      </div>

      <p className="border-t border-border bg-surface/50 px-4 py-2.5 text-xs text-muted-foreground">
        Most specific wins: the assessment, then the class, then — for the grading scale only — the
        term, then the school. A subject inside an assessment may still name its own scale, and
        that beats all of it.
      </p>
    </section>
  );
}



/** One resolved rule: what it is, and the scope that said so. */
function Answer({
  tone,
  icon: Icon,
  title,
  headline,
  origin,
  originName,
  href,
  children,
}: {
  tone: GradingTone;
  icon: typeof Trophy;
  title: string;
  headline: string;
  origin: RuleOrigin;
  originName: string | null;
  href: string | null;
  children: React.ReactNode;
}) {
  const source = originName ? `${ORIGIN_LABELS[origin]} — ${originName}` : ORIGIN_LABELS[origin];

  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-border bg-surface/40 p-3">
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg',
            GRADING_TONES[tone].chip,
          )}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {title}
          </p>
          <p className="truncate text-sm font-semibold" title={headline}>
            {headline}
          </p>
        </div>
      </div>

      <div className="mt-2.5 min-w-0">{children}</div>

      <p className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-2 text-xs">
        <span className="text-muted-foreground">Stated by</span>
        {href ? (
          <Link
            href={href}
            className={cn('inline-flex items-center gap-1 font-medium', GRADING_TONES[tone].ink)}
          >
            {source}
            <ArrowRight className="size-3" aria-hidden />
          </Link>
        ) : (
          <span className="font-medium text-muted-foreground">{source}</span>
        )}
      </p>
    </div>
  );
}

/**
 * A definition list drawn as rows.
 *
 * `min-w-0` on the value and not on the row: a long sentence in a grid item
 * whose width is `auto` pushes the card past its column instead of wrapping,
 * which is how a 390px phone gets a 500px page.
 */
function Facts({ rows }: { rows: ([string, string] | null)[] }) {
  return (
    <dl className="space-y-1 text-xs">
      {rows.filter(Boolean).map((row) => (
        <div key={row![0]} className="flex min-w-0 gap-2">
          <dt className="w-32 shrink-0 text-muted-foreground">{row![0]}</dt>
          <dd className="min-w-0 flex-1 font-medium">{row![1]}</dd>
        </div>
      ))}
    </dl>
  );
}
