import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import {
  ApprovalPolicyForm,
  type ApproverChoice,
} from '@/features/exams/approval-policy-form';
import { loadExamApprovalState } from '@/features/exams/entry-scope';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Who keys and who signs' };

/**
 * 0563's policy — who may key a mark, and who signs it off.
 *
 * ── Why it is not a tab of Result Rules ───────────────────────────────────
 * Because it is not one. Result Rules answers what a result is GRADED,
 * judged, ranked and rounded by; this answers who is ALLOWED to touch it.
 * Two different questions, and the note that put this tab there said as much
 * — "the four figures above are what a result means, and this is who is
 * allowed to touch it" — then stacked them anyway, on the longest settings
 * page in the module.
 *
 * The cost showed up the moment anybody went looking: a school that wanted to
 * turn mark approval on, or off, had to know it lived behind the fourth tab
 * of a page named for pass marks and rounding. "Is approval needed, and where
 * do I switch it off" is the commonest question this module gets, and it had
 * no findable answer.
 */
export default async function ExamApprovalPage() {
  const session = await requirePage('exams');
  const supabase = await createClient();

  /**
   * The policy, and the only people who could be named in it.
   *
   * `approval_candidates` rather than a staff list: naming somebody who does
   * not hold `exams:approve` would be naming somebody the server refuses, and
   * the form would have quietly built a queue with nobody at the end of it.
   */
  const [approval, canEdit, { data: candidates }] = await Promise.all([
    loadExamApprovalState(),
    canEditNow(session, 'exams'),
    supabase.rpc('approval_candidates', {
      p_school_id: session.schoolId,
      p_page_key: 'exams',
    }),
  ]);

  const approverChoices: ApproverChoice[] = (candidates ?? []).map((row) => ({
    id: row.id,
    name: row.full_name ?? row.email ?? 'Staff member',
    isAdmin: row.is_admin,
  }));

  return (
    <>
      <PageHeader
        title="Who keys and who signs"
        description="Choose who can enter marks. Choose if someone must check and approve the marks first."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Examinations', href: '/settings/examinations' },
          { label: 'Who keys and who signs' },
        ]}
      />

      <section className="panel p-5">
        <ApprovalPolicyForm
          settings={approval.settings}
          configured={approval.configured}
          candidates={approverChoices}
          canEdit={canEdit}
        />
      </section>
    </>
  );
}
