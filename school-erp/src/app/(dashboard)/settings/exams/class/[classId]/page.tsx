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

export const metadata: Metadata = { title: 'Result rules for a class' };

/**
 * One class's result rules.
 *
 * ── Why a class is a page and not a row in a dialog ───────────────────────
 * "Grade 1 does not rank, and Grade 10 needs 40% to pass" are the two things
 * every school says, and both were unreachable: the tables have carried a
 * `class_id` since 0106 and only the school row and an assessment row had a
 * screen. The rules are long — a rank rule, a pass rule with grace and
 * compartments, and a rounding rule — so the scope gets an address and the
 * same three panels, rather than a modal that can only show one of them.
 *
 * Nothing is copied down. A class with no row of its own follows the school
 * rule and keeps following it when the school rule changes; saving here starts
 * an override, and the button beside it hands the class back.
 */
export default async function ClassResultRulesPage({
  params,
}: {
  params: Promise<{ classId: string }>;
}) {
  const { classId } = await params;
  const session = await requirePage('exams');
  const supabase = await createClient();

  const { data: klass } = await supabase
    .from('classes')
    .select('id, name, board')
    .eq('id', classId)
    .maybeSingle();
  if (!klass) notFound();

  /*
    This class's own rows, and the school rows beside them. The second pair is
    what the panels open on while the class has nothing of its own: an override
    starts as a copy of the rule in force, so that turning ranking off here
    cannot also drop the school's grace marks. `exam_passfail_config(null,
    class)` resolves to exactly this row, so the screen and the engine agree
    about what "follows the school rule" means.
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
      .eq('class_id', classId)
      .is('exam_id', null)
      .maybeSingle(),
    supabase
      .from('exam_passfail_configs')
      .select('*')
      .eq('class_id', classId)
      .is('exam_id', null)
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
    loadScaleRules(supabase, { classId }),
    loadScopeIndex(supabase, year.selected?.id ?? null),
    canEditNow(session, 'exams'),
    // THIS class's board where it names one (0226), so a two-wing school is
    // offered its IGCSE rule on the IGCSE classes and its CBSE rule elsewhere.
    loadExamSystem(supabase, { classId }),
  ]);

  const asTarget = (row: (typeof index.classes)[number]) => ({
    id: row.id,
    name: row.name,
    hasOwn: row.ownRank || row.ownPass || row.ownScale,
  });

  return (
    <>
      <PageHeader
        title={klass.name}
        description="How this class is ranked, judged and rounded. Anything left alone follows the school rule."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Result rules', href: '/settings/exams' },
          { label: klass.name },
        ]}
        badge={
          <Badge variant={rank || passFail ? 'info' : 'secondary'}>
            {rank || passFail ? 'Overrides the school rule' : 'Follows the school rule'}
          </Badge>
        }
        actions={
          <Button asChild variant="outline">
            <Link href="/settings/exams">School rule</Link>
          </Button>
        }
      />

      <GradeScaleRulePanel
        scope={{ classId }}
        scopeLabel={klass.name}
        inheritsFrom="the school rule"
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
        scope={{ classId, label: klass.name, inheritsFrom: 'the school rule' }}
        system={system}
        canEdit={editable}
      />

      <CopyRulesPanel
        from={{ classId }}
        fromLabel={klass.name}
        classes={index.classes.filter((row) => row.id !== classId).map(asTarget)}
        exams={index.exams.map(asTarget)}
        terms={index.terms.map(asTarget)}
        canEdit={editable}
      />

      <p className="flex items-start gap-2 rounded-card border border-border bg-surface/60 px-4 py-3 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          A single assessment can still overrule this class — an annual exam that ranks where the
          class ordinarily does not. Most specific wins: assessment, then class, then school.
        </span>
      </p>
    </>
  );
}
