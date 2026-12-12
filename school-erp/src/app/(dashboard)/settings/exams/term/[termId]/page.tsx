import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Info } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyRulesPanel } from '@/features/exams/copy-rules-panel';
import { GradeScaleRulePanel } from '@/features/exams/grade-scale-rule-panel';
import { loadScaleRules } from '@/features/exams/grade-scale-rules';
import { loadScopeIndex } from '@/features/exams/rule-index';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Grading for a term' };

/**
 * One term's grading scale.
 *
 * ── Why a term has only this panel and not the other three ────────────────
 * A term is a period, not a population. "Everything in term 2 is graded on the
 * primary scale" is a sentence a school says; "term 2 ranks by section" is not
 * — ranking and the pass mark are stated for a class or for one assessment,
 * and those two scopes have their own pages. So the term page offers exactly
 * the rule a term can carry, rather than three panels of which two would write
 * rows nothing resolves.
 *
 * The assessments inside the term are listed underneath, because a term rule
 * is invisible from the assessment that obeys it and "why is this exam graded
 * like that" has to be answerable from here.
 */
export default async function TermGradingPage({
  params,
}: {
  params: Promise<{ termId: string }>;
}) {
  const { termId } = await params;
  const session = await requirePage('exams');
  const supabase = await createClient();

  const { data: term } = await supabase
    .from('terms')
    .select('id, name, code, start_date, end_date')
    .eq('id', termId)
    .maybeSingle();
  if (!term) notFound();

  const year = await getAcademicYear();
  const [scaleRule, { data: exams }, index, editable] = await Promise.all([
    loadScaleRules(supabase, { termId }),
    supabase.from('exams').select('id, name, status').eq('term_id', termId).order('starts_on'),
    loadScopeIndex(supabase, year.selected?.id ?? null),
    canEditNow(session, 'exams'),
  ]);

  const asTarget = (row: (typeof index.classes)[number]) => ({
    id: row.id,
    name: row.name,
    hasOwn: row.ownRank || row.ownPass || row.ownScale,
  });

  const effective = scaleRule.scales.find((scale) => scale.id === scaleRule.effectiveScaleId);

  return (
    <>
      <PageHeader
        title={term.name}
        description="What every assessment in this term grades against, unless the assessment or the class says otherwise."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Result rules', href: '/settings/exams' },
          { label: term.name },
        ]}
        badge={
          <Badge variant={scaleRule.ruleScaleId ? 'info' : 'secondary'}>
            {scaleRule.ruleScaleId
              ? `Graded on ${effective?.name ?? 'its own scale'}`
              : 'Follows the school rule'}
          </Badge>
        }
        actions={
          <Button asChild variant="outline">
            <Link href="/settings/exams">School rule</Link>
          </Button>
        }
      />

      <GradeScaleRulePanel
        scope={{ termId }}
        scopeLabel={term.name}
        inheritsFrom="the school rule"
        effectiveScaleId={scaleRule.effectiveScaleId}
        inheritedScaleId={scaleRule.inheritedScaleId}
        ruleScaleId={scaleRule.ruleScaleId}
        scales={scaleRule.scales}
        canEdit={editable}
      />

      <CopyRulesPanel
        from={{ termId }}
        fromLabel={term.name}
        classes={index.classes.map(asTarget)}
        exams={index.exams.map(asTarget)}
        terms={index.terms.filter((row) => row.id !== termId).map(asTarget)}
        canEdit={editable}
      />

      <section className="panel">
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Assessments in this term</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Each one may name a scale of its own, which overrides the term&rsquo;s scale.
          </p>
        </div>
        {(exams ?? []).length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted-foreground">
            Nothing sits in this term yet.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {(exams ?? []).map((exam) => (
              <li key={exam.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{exam.name}</span>
                <Badge variant="secondary" className="shrink-0 capitalize">
                  {exam.status}
                </Badge>
                <Button asChild size="sm" variant="ghost">
                  <Link href={`/settings/exams/assessment/${exam.id}`}>Its rules</Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="flex items-start gap-2 rounded-card border border-border bg-surface/60 px-4 py-3 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          Most specific wins: the assessment, then the class, then the term, then the school.
          Terms themselves are created under{' '}
          <Link href="/settings/terms" className="underline">
            Terms
          </Link>
          .
        </span>
      </p>
    </>
  );
}
