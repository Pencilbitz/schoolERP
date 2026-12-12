import type { Metadata } from 'next';
import Link from 'next/link';

import { SlidersHorizontal, Trophy } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { PassPolicyPanel } from '@/features/exams/results-policy';
import { loadRulePage } from '@/features/exams/rule-page-data';
import { RuleOverrideStrip } from '@/features/exams/rule-override-strip';
import { RuleScopeSwitcher } from '@/features/exams/rule-scope-switcher';

export const metadata: Metadata = { title: 'Pass & fail rules' };

/**
 * The pass rule, on a page of its own — see the rank page for why the two
 * stopped sharing a screen. The board starters, the grouped questions and the
 * worked six-child preview all travel with the panel.
 */
export default async function PassRulesPage({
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
        title="Pass &amp; fail rules"
        description="How a student passes, the help given to borderline students through grace marks and compartment exams, and the wording the report card uses for each result. Set it for the whole school, or for one class or assessment that is judged differently."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Result rules', href: '/settings/exams' },
          { label: 'Pass & fail' },
        ]}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href={rebase('/settings/exams/rank', data.scope)}>
                <Trophy className="size-4" aria-hidden />
                Rank rules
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
        base="/settings/exams/pass"
        classes={data.classes}
        exams={data.exams}
        classId={data.scope.classId ?? null}
        examId={data.scope.examId ?? null}
      />

      <RuleOverrideStrip
        base="/settings/exams/pass"
        what="pass rule"
        overrides={data.overrides.pass}
        current={data.scope}
      />

      <div className="mx-auto w-full max-w-3xl">
        <PassPolicyPanel
          rounding={data.rounding}
          passFail={data.passFail}
          inheritedPassFail={isSchool ? null : data.schoolPass}
          scope={data.scope}
          system={data.system}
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
