import { ShieldCheck } from '@/components/icons';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/shared/states';
import { WaiverApprove, type PendingWaiver } from '@/features/fees/waiver-approve';
import { WaiverTabs } from '@/features/fees/waiver-tabs';
import { loadChains, viewChain } from '@/features/fees/approval-bands';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { LedgerScreen } from '@/features/fees/ui';
import { canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { FeeWaiverRow } from '@/types/database';

export const metadata: Metadata = { title: 'Approve fee waiver' };

/**
 * Money the school has been asked to stop collecting.
 *
 * Nothing on this screen has changed a bill. A pending waiver reduces no due —
 * `student-fee-data` reads approved rows only — so this list is exactly the gap
 * between what a clerk proposed and what the school has actually forgiven.
 */
export default async function ApproveWaiverPage() {
  const session = await requirePage('fees');
  const supabase = await createClient();

  const { data: pendingData } = await supabase
    .from('fee_waivers')
    .select('*')
    .eq('status', 'pending')
    .order('requested_at', { ascending: false });

  const pending = (pendingData ?? []) as FeeWaiverRow[];

  const studentIds = [...new Set(pending.map((row) => row.student_id))];
  const requesterIds = [
    ...new Set(pending.map((row) => row.requested_by).filter(Boolean)),
  ] as string[];

  /*
   * Everything else on the page needs only the queue above, so it is read in
   * ONE wave. It used to be four in a row — names, then cards, then chains,
   * then the policy — each a full round trip that waited for the one before.
   *
   * One fee card per STUDENT, not per row. The card is the only thing that
   * knows what a line is called and what is still open on it, and recomputing
   * that here would be a second implementation of the dues arithmetic — the
   * mistake `loadClassDues` has a paragraph warning about. A family with four
   * pending waivers costs one card, not four, and the queue is a handful of
   * rows rather than a school-sized list.
   *
   * Where each banded request has got to: one query for the whole queue rather
   * than one per row — the loader takes a list for exactly this reason. A
   * request with no chain comes back absent, which is what an unbanded school
   * looks like and is rendered as a sentence rather than a gap.
   *
   * Two conditions decide, as on the concession queue: the grant says this
   * person may approve, the year says whether anything in it may still be
   * changed at all. And the two-person rule is read so the queue can show what
   * `decideWaiver` would otherwise refuse only after the reason had been typed.
   */
  const [{ data: profileRows }, cardEntries, chains, editableNow, { approvals }] =
    await Promise.all([
      requesterIds.length > 0
        ? supabase.from('profiles').select('id, full_name').in('id', requesterIds)
        : Promise.resolve({ data: null }),
      Promise.all(studentIds.map(async (id) => [id, await loadStudentFeeCard(id)] as const)),
      loadChains(
        'fee_waiver',
        pending.map((row) => row.id),
      ),
      canEditNow(session, 'fees'),
      loadFeePolicy(session.schoolId),
    ]);

  const cards = new Map(cardEntries);

  const personName = new Map(
    ((profileRows ?? []) as { id: string; full_name: string | null }[]).map((row) => [
      row.id,
      row.full_name,
    ]),
  );

  const rows: PendingWaiver[] = pending.map((row) => {
    const card = cards.get(row.student_id) ?? null;
    const head = card?.heads.find((entry) => entry.id === row.fee_type_id) ?? null;
    const line =
      head?.instalments.find((entry) => entry.installmentId === row.installment_id) ?? null;

    return {
      id: row.id,
      studentName: card?.student.name ?? 'Unknown student',
      admissionNo: card?.student.admissionNo ?? null,
      className: card?.student.className ?? null,
      headName: head?.name ?? 'Unknown head',
      // A line that has since disappeared from the structure is named plainly
      // rather than blank: the approver needs to know the request no longer
      // points at anything, and `decideWaiver` will refuse it.
      instalmentName: line?.name ?? 'No longer charged',
      kind: row.kind,
      amount: Number(row.amount),
      // The ceiling this request is judged against: a fine write-off is bounded
      // by the penalty, never by the fee under it.
      outstanding: (row.kind === 'fine' ? line?.lateFee : line?.due) ?? 0,
      reason: row.reason,
      requestedOn: row.requested_at,
      requestedBy: row.requested_by ? (personName.get(row.requested_by) ?? null) : null,
      // Compared as ids, not as the name above. See the note on the field.
      ownRequest: row.requested_by === session.userId,
      chain: viewChain(chains.get(row.id), session.userId),
    };
  });

  const mayDecide =
    canApprove({ role: session.role, permissions: session.permissions }, 'fees') && editableNow;

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Approve fee waiver"
      description="Write-offs proposed but not yet agreed. Nothing here has come off a family's dues."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Waivers', href: '/fees/waivers' },
        { label: 'Approve' },
      ]}
    >
      <WaiverTabs active="approve" />

      {rows.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="Nothing waiting for approval"
          description="A waiver requested against a student's dues appears here until someone with fee approval permission decides it."
        />
      ) : (
        <WaiverApprove rows={rows} canApprove={mayDecide} fourEyes={approvals.four_eyes} />
      )}
    </LedgerScreen>
  );
}

