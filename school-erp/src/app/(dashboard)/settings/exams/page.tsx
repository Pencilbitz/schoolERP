import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrowRight, GraduationCap } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { CopyRulesPanel } from '@/features/exams/copy-rules-panel';
import { GradeScaleRulePanel } from '@/features/exams/grade-scale-rule-panel';
import { loadScaleRules } from '@/features/exams/grade-scale-rules';
import {
  EXAM_PASS_MODE_LABELS,
  EXAM_RANK_SCOPE_LABELS,
  EXAM_RANK_SOURCE_LABELS,
  EXAM_ROUND_MODE_LABELS,
} from '@/features/exams/masters-schema';
import { PASS_FALLBACK, RANK_FALLBACK } from '@/features/exams/rule-cascade';
import { loadScopeIndex } from '@/features/exams/rule-index';
import { RuleOverview } from '@/features/exams/rule-overview';
import { RuleResolver } from '@/features/exams/rule-resolver';
import { RulesWorkspace, type SchoolRuleSummary } from '@/features/exams/rules-workspace';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Result rules' };

/**
 * The school's result rules, and where every other one lives.
 *
 * ── The four acts on this screen ──────────────────────────────────────────
 * They used to be five panels stacked down three and a half screens, and they
 * are four different jobs:
 *
 *   1. change what the school does          — the three rules and the scale
 *   2. find the scope you actually want     — every class, assessment and term
 *   3. read what is in force for a pair     — the question the cascade raises
 *   4. apply one scope's rules to others    — because rules are meant in blocks
 *
 * `RulesWorkspace` gives each its own tab and keeps the school rule stated
 * above all four, because an override only means anything beside the thing it
 * overrides. The panels themselves are unchanged in what they write.
 *
 * ── Why act 3 is new ──────────────────────────────────────────────────────
 * Four scopes may each state four rules and the most specific wins. Every page
 * in this section shows ONE scope — so the product could state the rules and
 * could not answer "Grade 5 sitting the Half-Yearly, what applies?" without
 * three tabs and some mental arithmetic. `RuleResolver` answers it from the
 * rows this page already loads, and links to whichever scope said so.
 */
/** One rule's door: what it says today, and where it is edited. */
function RuleDoor({
  href,
  title,
  headline,
  detail,
  hint,
}: {
  href: string;
  title: string;
  headline: string;
  detail: string;
  hint: string;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col gap-2 rounded-card border border-card-border bg-card p-4 shadow-[var(--card-shadow)] transition-shadow hover:shadow-md"
    >
      <span className="flex items-center gap-2">
        <span className="flex-1 font-semibold">{title}</span>
        <ArrowRight
          className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden
        />
      </span>
      <span className="text-sm">
        <span className="font-medium">{headline}</span>
        <span className="text-muted-foreground"> · {detail}</span>
      </span>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </Link>
  );
}

export default async function ExamResultRulesPage() {
  const session = await requirePage('exams');
  const year = await getAcademicYear();
  const supabase = await createClient();

  // A class and an assessment both belong to a session, and an override on last
  // year's Grade 10 is not a row this year's screen can do anything with.
  const sessionId = year.selected?.id ?? null;

  // The school-level rule for each — `exam_id` and `class_id` both null. 0106
  // resolves exam-and-class first, so a class or an assessment can override
  // this without this screen having to know about it.
  const [{ data: rank }, { data: passFail }, { data: examSubjects }] = await Promise.all([
    supabase
      .from('exam_rank_configs')
      .select('*')
      .is('exam_id', null)
      .is('class_id', null)
      .maybeSingle(),
    supabase
      .from('exam_passfail_configs')
      .select('*')
      .is('exam_id', null)
      .is('class_id', null)
      .maybeSingle(),
    // The tie-break subject comes from the ONE subject list (0126).
    supabase.from('subjects').select('id, name').eq('is_active', true).order('name'),
  ]);

  const [scaleRule, index] = await Promise.all([
    loadScaleRules(supabase, {}),
    loadScopeIndex(supabase, sessionId),
  ]);


  const canEdit = await canEditNow(session, 'exams');



  const asTarget = (row: (typeof index.classes)[number]) => ({
    id: row.id,
    name: row.name,
    hasOwn: row.ownRank || row.ownPass || row.ownScale,
  });

  const subjects = (examSubjects ?? []).map((row) => ({ value: row.id, label: row.name }));

  /* ---- What the head band states ----------------------------------------- */

  /*
    The saved row where there is one, and otherwise the same fallbacks the
    engine coalesces to — so an unconfigured school reads what it will actually
    get rather than four dashes.
  */
  const rankView = rank ?? RANK_FALLBACK;
  const passView = passFail ?? PASS_FALLBACK;
  const effectiveScale = scaleRule.scales.find((row) => row.id === scaleRule.effectiveScaleId);

  const allScopes = [...index.classes, ...index.exams, ...index.terms];
  const summary: SchoolRuleSummary = {
    scaleName: effectiveScale?.name ?? null,
    bands: effectiveScale?.bands ?? [],
    passHeadline:
      passView.mode === 'aggregate'
        ? `${Number(passView.min_aggregate_percent)}% aggregate`
        : `${Number(passView.min_subject_percent)}% per subject`,
    passDetail: [
      EXAM_PASS_MODE_LABELS[passView.mode as keyof typeof EXAM_PASS_MODE_LABELS] ?? passView.mode,
      Number(passView.grace_max_marks) > 0
        ? `${Number(passView.grace_max_marks)} grace marks`
        : 'no grace',
      Number(passView.compartment_max_subjects) > 0
        ? `compartment up to ${passView.compartment_max_subjects}`
        : null,
    ]
      .filter(Boolean)
      .join(' · '),
    /*
      0574. Read off the SCALE this school grades against, not off the pass
      rule — the engine stopped reading the pass rule's rounding columns, so
      stating them here would have printed a number that changes nothing.
    */
    roundNote:
      effectiveScale === undefined
        ? 'No scale is in force, so nothing is rounded or graded.'
        : effectiveScale.roundMode === null
          ? 'Rounded half up to two decimals — the standard.'
          : effectiveScale.roundMode === 'none'
            ? 'Not rounded; the two computed decimals are graded as they are.'
            : `${EXAM_ROUND_MODE_LABELS[effectiveScale.roundMode]} to ${effectiveScale.roundDecimals ?? 2} decimal${(effectiveScale.roundDecimals ?? 2) === 1 ? '' : 's'}.`,
    scaleHref: effectiveScale ? `/exams/masters/${effectiveScale.id}` : null,
    rankHeadline: rankView.enabled
      ? (EXAM_RANK_SCOPE_LABELS[rankView.scope as keyof typeof EXAM_RANK_SCOPE_LABELS] ??
        rankView.scope)
      : 'Not published',
    rankDetail: rankView.enabled
      ? [
          EXAM_RANK_SOURCE_LABELS[
            rankView.marks_source as keyof typeof EXAM_RANK_SOURCE_LABELS
          ] ?? rankView.marks_source,
          rankView.include_failed ? 'everybody counted' : 'only those who passed',
          rankView.skip_ranks ? '1-2-2-4' : '1-2-2-3',
        ].join(' · ')
      : 'No place is computed, so no card prints one',
    overrides: allScopes.filter((row) => row.ownRank || row.ownPass || row.ownScale).length,
    scopes: allScopes.length,
  };

  return (
    <>
      <PageHeader
        title="Result rules"
        description="How a result is graded, judged, ranked and rounded, for every assessment your school runs. A term, a class or a single assessment can override any of these."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Result rules' }]}
        actions={
          <Button asChild variant="outline">
            <Link href="/exams/masters">
              <GraduationCap className="size-4" aria-hidden />
              Grading scales
            </Link>
          </Button>
        }
      />

      <RulesWorkspace
        summary={summary}
        copyable={canEdit}
        rule={
          /*
            Two doors, not nineteen controls. Rank and Pass each live on a page
            of their own now — with the same scope bar (school, class,
            assessment) — because the question somebody arrives with is almost
            never about both at once, and each panel's noise drowned the other.
          */
          <div className="grid gap-4 sm:grid-cols-2">
            <RuleDoor
              href="/settings/exams/pass"
              title="Pass & fail rules"
              headline={summary.passHeadline}
              detail={summary.passDetail}
              hint="How a child passes, the grace marks and compartment rules, and what the report card calls each result. A worked example of six students is below the controls."
            />
            <RuleDoor
              href="/settings/exams/rank"
              title="Rank rules"
              headline={summary.rankHeadline}
              detail={summary.rankDetail}
              hint="Whether a rank is published, who is ranked against whom, and what happens when two students share a rank. The same six children are shown as a live example."
            />
          </div>
        }
        scale={
          <GradeScaleRulePanel
            scope={{}}
            scopeLabel="This school"
            inheritsFrom="the default scale"
            effectiveScaleId={scaleRule.effectiveScaleId}
            inheritedScaleId={scaleRule.inheritedScaleId}
            ruleScaleId={scaleRule.ruleScaleId}
            scales={scaleRule.scales}
            canEdit={canEdit}
          />
        }
        where={
          <RuleOverview classes={index.classes} exams={index.exams} terms={index.terms} />
        }
        applies={
          <RuleResolver
            classes={index.classes.map((row) => ({ id: row.id, name: row.name }))}
            exams={index.exams.map((row) => ({
              id: row.id,
              name: row.name,
              termId: index.matrix.examTerm[row.id] ?? null,
            }))}
            terms={index.terms.map((row) => ({ id: row.id, name: row.name }))}
            matrix={index.matrix}
            scales={scaleRule.scales}
            subjects={subjects}
          />
        }
        copy={
          <CopyRulesPanel
            from={{}}
            fromLabel="the school"
            classes={index.classes.map(asTarget)}
            exams={index.exams.map(asTarget)}
            terms={index.terms.map(asTarget)}
            canEdit={canEdit}
          />
        }
      />

      <p className="rounded-card border border-border bg-surface/60 px-4 py-3 text-sm text-muted-foreground">
        Exams themselves are created in{' '}
        <Link href="/exams" className="underline">
          Examinations
        </Link>{' '}
        — an exam is a piece of work rather than a setting. The card a parent receives is designed
        under{' '}
        <Link href="/settings/report-card" className="underline">
          Report Card
        </Link>
        .
      </p>
    </>
  );
}
