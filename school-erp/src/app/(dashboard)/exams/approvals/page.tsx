import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { loadApprovalsBoard } from '@/features/exams/approvals';
import { ApprovalsBoard } from '@/features/exams/approvals-board';
import { getAcademicYear } from '@/lib/academic-year';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Mark approvals' };

/**
 * Where submitted marks are seen and signed off — §4.3's reviewer half.
 *
 * ── Why this page exists ───────────────────────────────────────────────────
 * "Submit for approval" had no destination. The status went to `submitted`,
 * nobody was told, and the only reader of `exam_mark_batches` anywhere in the
 * product was the entry grid itself — so an approver had to already know the
 * class, section, assessment and subject to find the thing they were meant to
 * approve. See `features/exams/approvals.ts`.
 *
 * ── Why `view` and not `approve` opens it ─────────────────────────────────
 * A teacher who submitted marks has a legitimate question — "has anybody looked
 * at mine yet" — and answering it is what stops them re-submitting. So the list
 * is readable by anybody who may see Examinations, and only the buttons are
 * behind `approve`.
 */
export default async function MarkApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ exam?: string }>;
}) {
  const query = await searchParams;
  const session = await requirePage('exams');
  const year = await getAcademicYear();

  if (!year.selected) {
    return (
      <>
        <PageHeader title="Mark approvals" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="Marks belong to an assessment, and an assessment belongs to an academic year."
        />
      </>
    );
  }

  const board = await loadApprovalsBoard({ examId: query.exam ?? null });
  const approver = canApprove(
    { role: session.role, permissions: session.permissions },
    'exams',
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Mark approvals"
        description="Every set of marks entered in this academic year, and its current status. Approving locks the marks. Sending a set back returns it to the teacher along with your remark."
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Mark approvals' }]}
      />

      {board.mode === 'none' && (
        /*
          A school that has said there is no signing step. The page still opens —
          the batches listed below are real and somebody may need to unlock one —
          but it says why nothing here can be approved, rather than showing four
          empty tabs and letting people conclude the screen is broken.
        */
        <p className="rounded-lg border border-border bg-surface/60 px-4 py-3 text-sm">
          <span className="font-medium">This school does not use mark approval.</span>{' '}
          <span className="text-muted-foreground">
            Marks are final when a teacher saves them. Anything listed below was submitted
            before the policy was set, and can still be unlocked.
          </span>{' '}
          <Link href="/settings/exams" className="underline">
            Change it under Result rules
          </Link>
        </p>
      )}

      <ApprovalsBoard
        rows={board.rows}
        counts={board.counts}
        canApprove={approver}
        mode={board.mode}
      />
    </div>
  );
}
