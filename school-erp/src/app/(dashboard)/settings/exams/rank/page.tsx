import type { Metadata } from 'next';
import Link from 'next/link';

import { Scale, SlidersHorizontal } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { RankPolicyPanel } from '@/features/exams/results-policy';
import { loadRulePage } from '@/features/exams/rule-page-data';
import { RuleOverrideStrip } from '@/features/exams/rule-override-strip';
import { RuleScopeSwitcher } from '@/features/exams/rule-scope-switcher';

export const metadata: Metadata = { title: 'Rank rules' };

/**
 * The rank rule, on a page of its own.
 *
 * ── Why rank left the combined Result Rules panel ──────────────────────────
 * It shared a screen with the pass rule — nineteen controls in two columns —
 * and the question somebody arrives with is almost never about both. "Turn
 * ranking off for the primary wing" is a rank question; the grace marks beside
 * it were noise, and the noise ran in both directions.
 *
 * The page answers for ONE scope at a time, chosen at the top: the whole
 * school (the common rule), one class, or one assessment. The same rows the
 * engine's resolver coalesces (0106), so "follows the school rule" here is
 * what results day will actually do.
 */
export default async function RankRulesPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string; exam?: string }>;
}) {
  const params = await searchParams;
  const data = await loadRulePage({
    classId: params.class ?? null,
    examId: params.exam ?? null,
  });

  const isSchool = !data.scope.classId && !data.scope.examId;

  return (
    <>
      <PageHeader
        title="Rank rules"
        description="Whether a rank is published, who is ranked against whom, and what happens when two students share a rank. Set this for the whole school, or for one class or assessment that is handled differently."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Result rules', href: '/settings/exams' },
          { label: 'Rank' },
        ]}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={rebase('/settings/exams/pass', data.scope)}>
                <Scale className="size-4" aria-hidden />
                Pass &amp; fail rules
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings/exams">
                <SlidersHorizontal className="size-4" aria-hidden />
                All result rules
              </Link>
            </Button>
          </>
        }
      />

      <RuleScopeSwitcher
        base="/settings/exams/rank"
        classes={data.classes}
        exams={data.exams}
        classId={data.scope.classId ?? null}
        examId={data.scope.examId ?? null}
      />

      <RuleOverrideStrip
        base="/settings/exams/rank"
        what="rank rule"
        overrides={data.overrides.rank}
        current={data.scope}
      />

      <div className="mx-auto w-full max-w-3xl">
        <RankPolicyPanel
          rounding={data.rounding}
          rank={data.rank}
          inheritedRank={isSchool ? null : data.schoolRank}
          /* The pass rule IN FORCE at this scope — the preview's "who passed"
             column judges with it, and it is edited on its own page. */
          passFail={data.passFail ?? data.schoolPass}
          subjects={data.subjects}
          scope={data.scope}
          canEdit={data.canEdit}
        />
      </div>
    </>
  );
}

/** Carry the scope across to the sibling page, so the comparison is honest. */
function rebase(base: string, scope: { classId?: string | null; examId?: string | null }) {
  if (scope.examId) return `${base}?exam=${scope.examId}`;
  if (scope.classId) return `${base}?class=${scope.classId}`;
  return base;
}
