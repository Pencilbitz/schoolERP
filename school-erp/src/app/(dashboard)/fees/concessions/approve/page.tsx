import { ShieldCheck } from '@/components/icons';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/shared/states';
import {
  ConcessionApprove,
  type PendingConcession,
} from '@/features/fees/concession-approve';
import { loadChains, viewChain } from '@/features/fees/approval-bands';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { ConcessionTabs } from '@/features/fees/concession-tabs';
import { CONCESSION_STALE_DAYS } from '@/features/fees/concession-tone';
import { LedgerMeta, LedgerScreen } from '@/features/fees/ui';
import { canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency, formatNumber, formatRelative, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type {
  ConcessionKind,
  FeeConcessionRow,
  StudentFeeConcessionRow,
} from '@/types/database';

export const metadata: Metadata = { title: 'Approve concession' };

/**
 * The second signature.
 *
 * Everything here is money the school has offered to give away and not yet
 * agreed to. A pending row discounts nothing, so this list is the difference
 * between what a clerk proposed and what the school owes — which is why it is
 * its own screen rather than a filter on the assignment table.
 */
export default async function ApproveConcessionPage() {
  const session = await requirePage('fees');
  const supabase = await createClient();

  const { data: pendingData } = await supabase
    .from('student_fee_concessions')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  const pending = (pendingData ?? []) as StudentFeeConcessionRow[];

  const [{ data: students }, { data: concessions }] =
    pending.length > 0
      ? await Promise.all([
          supabase
            .from('students')
            .select('id, first_name, last_name, admission_no, class_id')
            .in('id', [...new Set(pending.map((row) => row.student_id))]),
          supabase
            .from('fee_concessions')
            .select('*')
            .in('id', [...new Set(pending.map((row) => row.concession_id))]),
        ])
      : [{ data: null }, { data: null }];

  const studentRows = (students ?? []) as {
    id: string;
    first_name: string;
    last_name: string | null;
    admission_no: string | null;
    class_id: string | null;
  }[];

  // Classes and requesters are looked up by the ids actually present rather
  // than loaded wholesale — the queue is a handful of rows and the school is
  // not.
  const classIds = [...new Set(studentRows.map((row) => row.class_id).filter(Boolean))] as string[];
  const requesterIds = [
    ...new Set(pending.map((row) => row.requested_by).filter(Boolean)),
  ] as string[];

  const [{ data: classRows }, { data: profileRows }] = await Promise.all([
    classIds.length > 0
      ? supabase.from('classes').select('id, name').in('id', classIds)
      : Promise.resolve({ data: null }),
    requesterIds.length > 0
      ? supabase.from('profiles').select('id, full_name').in('id', requesterIds)
      : Promise.resolve({ data: null }),
  ]);

  const className = new Map(
    ((classRows ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]),
  );
  const personName = new Map(
    ((profileRows ?? []) as { id: string; full_name: string | null }[]).map((row) => [
      row.id,
      row.full_name,
    ]),
  );
  const studentById = new Map(studentRows.map((row) => [row.id, row]));
  const concessionById = new Map(
    ((concessions ?? []) as FeeConcessionRow[]).map((row) => [row.id, row]),
  );

  const now = new Date().getTime();

  // One query for the whole queue — see the same note on the waiver queue.
  const chains = await loadChains(
    'fee_concession',
    pending.map((row) => row.id),
  );

  const rows: PendingConcession[] = pending.map((row) => {
    const student = studentById.get(row.student_id);
    const concession = concessionById.get(row.concession_id);
    const percent = concession?.concession_type === 'percent';

    return {
      id: row.id,
      studentName: student ? fullName(student.first_name, student.last_name) : 'Unknown student',
      admissionNo: student?.admission_no ?? null,
      className: student?.class_id ? (className.get(student.class_id) ?? null) : null,
      concessionName: concession?.name ?? 'Unknown concession',
      kind: (concession?.kind ?? 'general') as ConcessionKind,
      value: concession
        ? percent
          ? `${concession.value}%`
          : formatCurrency(concession.value)
        : '—',
      rawValue: Number(concession?.value ?? 0),
      percent,
      isAdhoc: Boolean(concession?.is_adhoc),
      remark: row.remark,
      requestedOn: row.created_at,
      requestedBy: row.requested_by ? (personName.get(row.requested_by) ?? null) : null,
      // Compared as ids, not as names. Two members of staff share a name often
      // enough that a check on the rendered string would bar the wrong person
      // from a decision, and let the right one through.
      ownRequest: row.requested_by === session.userId,
      waited: formatRelative(row.created_at),
      // Measured once, here, against the server's clock. See the note on
      // `PendingConcession` for why the queue does not read the time itself.
      stale: now - new Date(row.created_at).getTime() > CONCESSION_STALE_DAYS * 86_400_000,
      chain: viewChain(chains.get(row.id), session.userId),
    };
  });

  // Two conditions, not one. The grant says this person may approve; the year
  // says whether anything in it may still be changed at all — and `requirePage`
  // will refuse the write on both counts, so the buttons should not pretend
  // otherwise.
  // Two figures the queue itself cannot show without being read: how many
  // families are behind these rows, and how long the one at the back has been
  // waiting. A queue of twelve rows against three students is a different
  // morning's work from twelve rows against twelve.
  const families = new Set(pending.map((row) => row.student_id));
  const oldest =
    pending.length > 0
      ? formatRelative(
          pending.reduce(
            (earliest, row) => (row.created_at < earliest ? row.created_at : earliest),
            pending[0].created_at,
          ),
        )
      : '—';

  const mayDecide =
    canApprove({ role: session.role, permissions: session.permissions }, 'fees') &&
    (await canEditNow(session, 'fees'));

  // The two-person rule, read here so the queue can say what the action would
  // refuse. `decideConcession` has always enforced it; this screen was the one
  // place that did not show it, so somebody who both assigned and approves was
  // offered a button, made to type a ten-character reason, and then told no.
  const { approvals } = await loadFeePolicy(session.schoolId);

  return (
    <LedgerScreen
      eyebrow="Fees"
      title="Approve concession"
      description="Concessions proposed but not yet granted. Nothing here has come off a bill."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Concessions', href: '/fees/concessions' },
        { label: 'Approve' },
      ]}
      meta={
        rows.length > 0 && (
          <LedgerMeta
            items={[
              { label: 'Waiting', value: formatNumber(rows.length), tone: 'warning' },
              { label: 'Students', value: formatNumber(families.size) },
              { label: 'Oldest', value: oldest },
            ]}
          />
        )
      }
    >
      <ConcessionTabs active="approve" />

      {rows.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="Nothing waiting for approval"
          description="Student discounts stay here until someone who can approve fee changes makes a decision."
        />
      ) : (
        <ConcessionApprove
          rows={rows}
          canApprove={mayDecide}
          fourEyes={approvals.four_eyes}
        />
      )}

    </LedgerScreen>
  );
}
