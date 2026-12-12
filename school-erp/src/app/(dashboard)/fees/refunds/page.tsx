import type { Metadata } from 'next';

import { UrlPager } from '@/components/shared/url-pager';
import { loadChains, viewChain } from '@/features/fees/approval-bands';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { RefundRegister, type RegisterRefund } from '@/features/fees/refund-register';
import { LedgerFigures, LedgerScreen } from '@/features/fees/ui';
import { can, canApprove } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency, formatNumber, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { PaymentMode, RefundStatus } from '@/types/database';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';

export const metadata: Metadata = { title: 'Fee refunds' };

/**
 * Fee Refund Process.
 *
 * ── Why it opens on what is waiting ─────────────────────────────────────────
 * The only time-sensitive thing on this screen is a refund nobody has decided:
 * a family has been told they are getting money back and the dues have not
 * moved. Approved and refused rows are history.
 *
 * ── Why the lines are shown, not just the figure ────────────────────────────
 * Approving ₹4,000 without seeing that it reopens Term 2 exactly is approving a
 * number. The instalments a refund un-settles are what the approver is actually
 * agreeing to, so they are on the row.
 *
 * ── Why the figures at the top are not filtered ─────────────────────────────
 * They answer "what is the state of refunds at this school", which is a
 * question about the school and not about whatever the reader has currently
 * narrowed the list to. A count that moved when somebody changed a filter would
 * be a different number every time it was quoted.
 */

const SIZES = [15, 25, 50, 100];
const STATUSES: RefundStatus[] = ['pending', 'approved', 'rejected'];

export default async function FeeRefundsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string; size?: string }>;
}) {
  const session = await requirePage('fees');
  const params = await searchParams;
  const supabase = await createClient();

  const status = STATUSES.includes(params.status as RefundStatus)
    ? (params.status as RefundStatus)
    : params.status === '__all__'
      ? null
      : 'pending';
  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 15;
  const page = Math.max(1, Number(params.page) || 1);

  const refundYearId = (await getAcademicYear()).selected?.id ?? null;

  let query = inFeeYear(
    supabase
      .from('fee_refunds')
      .select(
        'id, refund_no, amount, reason, mode, status, requested_at, requested_by, decided_by, decided_at, decision_note, student_id, receipt_id',
        { count: 'exact' },
      ),
    refundYearId,
  );

  if (status) query = query.eq('status', status);

  const { data: rows, count } = await query
    .order('requested_at', { ascending: false })
    .range((page - 1) * size, page * size - 1);

  const refunds = rows ?? [];

  /**
   * The standing of every refund in the school, in one round trip.
   *
   * `amount` and `status` only — the figures need nothing else, and reading the
   * whole table to add up three numbers would be a page load that grows with
   * the register. Not filtered by the status control, deliberately: see above.
   */
  const { data: everyRefund } = await inFeeYear(
    supabase.from('fee_refunds').select('amount, status'),
    refundYearId,
  );
  const tally = (want: RefundStatus) =>
    (everyRefund ?? []).filter((row) => row.status === want);
  const waitingAll = tally('pending');
  const approvedAll = tally('approved');
  const refusedAll = tally('rejected');
  const sum = (list: { amount: number }[]) =>
    list.reduce((total, row) => total + (Number(row.amount) || 0), 0);

  const studentIds = [...new Set(refunds.map((row) => row.student_id))];
  /*
   * Only the vouchers that name one. A wallet payout returns a balance rather
   * than part of a collection (0281), so it has no receipt to fetch and the
   * register shows the wallet in that column instead.
   */
  const receiptIds = [
    ...new Set(refunds.map((row) => row.receipt_id).filter((id): id is string => Boolean(id))),
  ];
  const refundIds = refunds.map((row) => row.id);
  const people = [
    ...new Set(
      refunds.flatMap((row) => [row.requested_by, row.decided_by].filter(Boolean) as string[]),
    ),
  ];

  const [
    { data: students },
    { data: receipts },
    { data: profiles },
    { data: allocations },
    chains,
  ] = await Promise.all([
    studentIds.length
      ? supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section')
          .in('id', studentIds)
      : Promise.resolve({ data: [] }),
    receiptIds.length
      ? supabase.from('fee_receipts').select('id, receipt_no, paid_on').in('id', receiptIds)
      : Promise.resolve({ data: [] }),
    people.length
      ? supabase.from('profiles').select('id, full_name').in('id', people)
      : Promise.resolve({ data: [] }),
    refundIds.length
      ? supabase
          .from('fee_refund_allocations')
          .select('refund_id, fee_type_id, installment_id, amount')
          .in('refund_id', refundIds)
      : Promise.resolve({ data: [] }),
    /**
     * Where each banded refund has got to (0280).
     *
     * One query for the page rather than one per row — `loadChains` takes a
     * list for exactly this reason. A refund with no chain comes back absent,
     * which is what an unbanded school looks like, and the cell says so in
     * words rather than leaving a gap that reads as missing data.
     */
    loadChains('fee_refund', refundIds),
  ]);

  const typeIds = [...new Set((allocations ?? []).map((row) => row.fee_type_id))];
  const instIds = [
    ...new Set((allocations ?? []).map((row) => row.installment_id).filter(Boolean)),
  ] as string[];

  const [{ data: feeTypes }, { data: instalments }] = await Promise.all([
    typeIds.length
      ? supabase.from('fee_types').select('id, name').in('id', typeIds)
      : Promise.resolve({ data: [] }),
    instIds.length
      ? supabase.from('fee_schedule_installments').select('id, name').in('id', instIds)
      : Promise.resolve({ data: [] }),
  ]);

  const typeName = new Map((feeTypes ?? []).map((row) => [row.id, row.name]));
  const instName = new Map((instalments ?? []).map((row) => [row.id, row.name]));
  const byStudent = new Map((students ?? []).map((row) => [row.id, row]));
  const byReceipt = new Map((receipts ?? []).map((row) => [row.id, row]));
  const byProfile = new Map((profiles ?? []).map((row) => [row.id, row.full_name]));

  const linesByRefund = new Map<string, { label: string; amount: number }[]>();
  for (const row of allocations ?? []) {
    const label = [
      typeName.get(row.fee_type_id) ?? 'Fee',
      row.installment_id ? (instName.get(row.installment_id) ?? '') : 'Full year',
    ]
      .filter(Boolean)
      .join(' — ');

    linesByRefund.set(row.refund_id, [
      ...(linesByRefund.get(row.refund_id) ?? []),
      { label, amount: Number(row.amount) },
    ]);
  }

  const items: RegisterRefund[] = refunds.map((refund) => {
    const student = byStudent.get(refund.student_id);
    const receipt = refund.receipt_id ? byReceipt.get(refund.receipt_id) : undefined;

    return {
      id: refund.id,
      refundNo: refund.refund_no,
      amount: Number(refund.amount),
      reason: refund.reason,
      mode: refund.mode as PaymentMode,
      status: refund.status as RefundStatus,
      requestedAt: refund.requested_at,
      decidedAt: refund.decided_at,
      requestedByName: refund.requested_by ? (byProfile.get(refund.requested_by) ?? null) : null,
      decidedByName: refund.decided_by ? (byProfile.get(refund.decided_by) ?? null) : null,
      decisionNote: refund.decision_note,
      studentId: refund.student_id,
      studentName: student ? fullName(student.first_name, student.last_name) : 'Unknown',
      admissionNo: student?.admission_no ?? null,
      className: student
        ? [student.class_name, student.section].filter(Boolean).join(' ') || null
        : null,
      receiptNo: receipt?.receipt_no ?? null,
      receiptPaidOn: receipt?.paid_on ?? null,
      lines: linesByRefund.get(refund.id) ?? [],
      // Resolved on the server: the client cannot be trusted to know who it is,
      // and `decideFeeRefund` refuses it there too.
      ownRequest: refund.requested_by === session.userId,
      chain: viewChain(chains.get(refund.id), session.userId),
    };
  });

  const policy = await loadFeePolicy(session.schoolId);

  /*
   * Two conditions, as on every other queue in this module: the grant says this
   * person may decide, and the year says whether anything in it may still be
   * changed at all. A closed year is why a screen full of Approve buttons would
   * otherwise fail on the click.
   */
  const mayDecide =
    canApprove({ role: session.role, permissions: session.permissions }, 'fees') &&
    (await canEditNow(session, 'fees'));

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Fee Refund Process"
      description="See refunds the school has agreed to, which fees they reopen and who still needs to approve them."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Refunds' }]}
    >
      <LedgerFigures
        items={[
          {
            label: 'Waiting on a decision',
            value: formatCurrency(sum(waitingAll)),
            tone: waitingAll.length > 0 ? 'warning' : 'default',
            hint:
              waitingAll.length === 0
                ? 'Nothing is waiting. Every refund raised has been decided.'
                : `${formatNumber(waitingAll.length)} refund${
                    waitingAll.length === 1 ? '' : 's'
                  }. Until each is decided, the family’s dues have not moved.`,
          },
          {
            label: 'Agreed to give back',
            value: formatCurrency(sum(approvedAll)),
            tone: 'success',
            hint: `${formatNumber(approvedAll.length)} approved. This is money out — it stops counting as collected.`,
          },
          {
            label: 'Refused',
            value: formatNumber(refusedAll.length),
            hint: 'Raised and turned down. The receipt stands and nothing reopened.',
          },
          {
            label: 'Cancel / Refund',
            value: 'Raise one',
            href: '/fees/cancel',
            hint: 'A refund starts from the receipt it gives back. Find it there.',
          },
        ]}
      />

      {!policy.approvals.refund_approval && (
        <p className="rounded-md border border-border bg-surface/60 px-4 py-3 text-sm">
          Approval is switched off for this school, so a refund is marked approved as
          soon as it is raised. But if an amount band is set under Settings →
          Fee Collection → Approvals, that band decides instead, and this does
          not apply to it.
        </p>
      )}

      <RefundRegister
        refunds={items}
        canApprove={mayDecide}
        canPrint={can({ role: session.role, permissions: session.permissions }, 'fees', 'print')}
        fourEyes={policy.approvals.four_eyes}
        /* The register's own foot, not a box under it. */
        footer={<UrlPager page={page} size={size} total={count ?? 0} />}
      />
    </LedgerScreen>
  );
}
