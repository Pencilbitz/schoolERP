import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Info } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyRulesPanel } from '@/features/exams/copy-rules-panel';
import { GradeScaleRulePanel } from '@/features/exams/grade-scale-rule-panel';
import { loadExamSystem, loadScaleRules } from '@/features/exams/grade-scale-rules';
import { ResultsPolicy } from '@/features/exams/results-policy';
import { loadScopeIndex } from '@/features/exams/rule-index';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Result rules for an assessment' };

/**
 * One assessment's result rules — the narrowest scope 0106 resolves.
 *
 * The same three panels as the school and the class, because they are the same
 * three rules; only the sentence under each head changes, and what it falls
 * back to. A pre-board that ranks where nothing else does, or a unit test that
 * needs no aggregate, is set here and nowhere else.
 */
export default async function AssessmentResultRulesPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const { examId } = await params;
  const session = await requirePage('exams');
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from('exams')
    .select('id, name, status')
    .eq('id', examId)
    .maybeSingle();
  if (!exam) notFound();

  /*
    This assessment's own rows, and the school rows the panels open on while it
    has none. A class rule cannot be the seed here because no class is chosen —
    which is also what `exam_rank_config(exam, null)` resolves to, so the form
    starts on the row the engine would have used.
  */
  const [
    { data: rank },
    { data: passFail },
    { data: schoolRank },
    { data: schoolPass },
    { data: subjects },
  ] = await Promise.all([
    supabase
      .from('exam_rank_configs')
      .select('*')
      .eq('exam_id', examId)
      .is('class_id', null)
      .maybeSingle(),
    supabase
      .from('exam_passfail_configs')
      .select('*')
      .eq('exam_id', examId)
      .is('class_id', null)
      .maybeSingle(),
    supabase.from('exam_rank_configs').select('*').is('class_id', null).is('exam_id', null).maybeSingle(),
    supabase
      .from('exam_passfail_configs')
      .select('*')
      .is('class_id', null)
      .is('exam_id', null)
      .maybeSingle(),
    supabase.from('subjects').select('id, name').eq('is_active', true).order('name'),
  ]);

  const year = await getAcademicYear();
  const [scaleRule, index, editable, system] = await Promise.all([
    loadScaleRules(supabase, { examId }),
    loadScopeIndex(supabase, year.selected?.id ?? null),
    canEditNow(session, 'exams'),
    /*
      The school's, not a class's: an assessment sits under a TERM and is
      examined by every class that sits it, so it has no single board of its
      own. A two-wing school that rules one wing differently does it on the
      class, which is the scope that knows its board.
    */
    loadExamSystem(supabase),
  ]);

  const asTarget = (row: (typeof index.classes)[number]) => ({
    id: row.id,
    name: row.name,
    hasOwn: row.ownRank || row.ownPass || row.ownScale,
  });

  return (
    <>
      <PageHeader
        title={exam.name}
        description="How this assessment is ranked, judged and rounded. Anything left alone follows the class, and then the school."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Result rules', href: '/settings/exams' },
          { label: exam.name },
        ]}
        badge={
          <Badge variant={rank || passFail ? 'info' : 'secondary'}>
            {rank || passFail ? 'Overrides the rules above' : 'Follows the rules above'}
          </Badge>
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={`/exams/${examId}`}>The assessment</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings/exams">School rule</Link>
            </Button>
          </>
        }
      />

      <GradeScaleRulePanel
        scope={{ examId }}
        scopeLabel={exam.name}
        inheritsFrom="the class, term and school rules"
        effectiveScaleId={scaleRule.effectiveScaleId}
        inheritedScaleId={scaleRule.inheritedScaleId}
        ruleScaleId={scaleRule.ruleScaleId}
        scales={scaleRule.scales}
        canEdit={editable}
      />

      <ResultsPolicy
        rank={rank}
        passFail={passFail}
        inheritedRank={schoolRank}
        inheritedPassFail={schoolPass}
        subjects={(subjects ?? []).map((row) => ({ value: row.id, label: row.name }))}
        scope={{ examId, label: exam.name, inheritsFrom: 'the class and school rules' }}
        system={system}
        canEdit={editable}
      />

      <CopyRulesPanel
        from={{ examId }}
        fromLabel={exam.name}
        classes={index.classes.map(asTarget)}
        exams={index.exams.filter((row) => row.id !== examId).map(asTarget)}
        terms={index.terms.map(asTarget)}
        canEdit={editable}
      />

      <p className="flex items-start gap-2 rounded-card border border-border bg-surface/60 px-4 py-3 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          Changing a rule after results are published changes what the next reader sees.
          A card already given to a family keeps the design it was published
          with, but the figures behind it come from these rules. So a rounding
          change after publication is a change to results families already
          have.
        </span>
      </p>
    </>
  );
}
