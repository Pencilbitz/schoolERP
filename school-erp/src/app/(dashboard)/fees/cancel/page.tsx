import { subDays } from 'date-fns';
import type { Metadata } from 'next';

import { CancelFeeTable, type CancellableReceipt } from '@/features/fees/cancel-fee-table';
import { CancellationQueue } from '@/features/fees/cancellation-queue-panel';
import { loadApprovalBands, loadBandCandidates } from '@/features/fees/approval-bands';
import {
  loadCancellationQueue,
  openCancellationsFor,
} from '@/features/fees/cancellation-queue';
import { UrlPager } from '@/components/shared/url-pager';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import type { RefundableLine, RefundTarget } from '@/features/fees/refund-dialog';
import { LedgerFigures, LedgerScreen } from '@/features/fees/ui';
import { requirePage, canEditNow } from '@/lib/auth/session';
import { canApprove, canPrint } from '@/lib/auth/permissions';
import { formatNumber, fullName } from '@/lib/format';
import { signOn } from '@/lib/storage/signed';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import type { PaymentMode } from '@/types/database';
import { getAcademicYear } from '@/lib/academic-year';

export const metadata: Metadata = { title: 'Cancel fee' };

/**
 * Cancel Fee.
 *
 * ── Why this is its own screen ──────────────────────────────────────────────
 * Cancelling has been possible from the receipt register since it was built,
 * but that screen is a ledger of everything ever taken — five hundred rows,
 * sorted by date, with no way to find one family's payment. A clerk cancelling
 * a receipt is answering a specific question ("the Sundarams paid twice") and
 * needs to find one row, see its status, and be told exactly what reversing it
 * will do.
 *
 * ── Cancel and Refund are not the same act ─────────────────────────────────
 * A cancellation says the money was never properly received: the collection
 * stops counting and a day book that has already been reconciled silently
 * changes. A refund says the payment happened and some of it has gone back out
 * — the receipt stays live and a second record says what left and why.
 *
 * They sit on one screen because the clerk arrives with a receipt and a family
 * in front of them, and choosing between the two IS the decision. The dialogs
 * say which is which rather than leaving it to the label on a menu item.
 */

const SIZES = [15, 25, 50, 100];

export default async function CancelFeePage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    session?: string;
    status?: string;
    page?: string;
    size?: string;
  }>;
}) {
  const session = await requirePage('fees');
  const params = await searchParams;
  const supabase = await createClient();

  const term = (params.q ?? '').trim().slice(0, 60);
  const like = likeOperand(term);
  const status = params.status === 'cancelled' ? 'cancelled' : params.status === '__all__' ? 'all' : 'active';
  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 15;
  const page = Math.max(1, Number(params.page) || 1);

  const { data: sessions } = await supabase
    .from('academic_sessions')
    .select('id, name')
    .order('start_date', { ascending: false });

  let query = supabase
    .from('fee_receipts')
    .select(
      'id, receipt_no, fee_for, amount, fine_amount, payment_mode, reference_no, created_at, deleted_at, remark, student_id, enquiry_id',
      { count: 'exact' },
    );

  // Active by default. A register that opens on everything ever cancelled puts
  // the rows nobody can act on at the top of the one screen for acting.
  if (status === 'active') query = query.is('deleted_at', null);
  if (status === 'cancelled') query = query.not('deleted_at', 'is', null);
  /*
   * The year. An explicit `?session=` wins — this screen has its own picker,
   * and an auditor chasing a cancelled receipt across a year boundary needs
   * it. With nothing chosen it falls to the year the rest of the app is
   * showing rather than to every year at once (0405 audit), which is what a
   * register opening on two years of receipts ordered by date amounts to.
   */
  const cancelYearId = params.session || ((await getAcademicYear()).selected?.id ?? null);
  if (cancelYearId) query = query.eq('academic_session_id', cancelYearId);
  if (term.length >= 2) {
    query = query.or([`receipt_no.ilike.${like}`, `reference_no.ilike.${like}`].join(','));
  }

  const { data: rows, count } = await query
    .order('created_at', { ascending: false })
    .range((page - 1) * size, page * size - 1);

  const receipts = rows ?? [];

  /**
   * The two counts the status switch hides.
   *
   * The table shows one side of the register at a time — Active by default —
   * so "how many have been cancelled at all" is a question the screen could not
   * answer without flipping the filter and losing the row being looked at. Both
   * counts honour the session and the search but NOT the status, because the
   * status is the thing they exist to describe.
   *
   * `head: true` fetches no rows: three counts cost three index scans, not
   * three page loads.
   */
  function scoped() {
    let counted = supabase
      .from('fee_receipts')
      .select('id', { count: 'exact', head: true });
    if (params.session) counted = counted.eq('academic_session_id', params.session);
    if (term.length >= 2) {
      counted = counted.or([`receipt_no.ilike.${like}`, `reference_no.ilike.${like}`].join(','));
    }
    return counted;
  }

  // A month is the window a bursar reconciles in, and a run of cancellations
  // inside it is the thing worth noticing on a screen built for cancelling.
  const since = subDays(new Date(), 30).toISOString();

  const [
    { count: liveCount },
    { count: voidCount },
    { count: recentCount },
    { count: pendingRefunds },
    { count: pendingCancels },
  ] = await Promise.all([
    scoped().is('deleted_at', null),
    scoped().not('deleted_at', 'is', null),
    scoped().gte('deleted_at', since),
    // Not scoped by the filters: a refund waiting on somebody is a thing to
    // clear, not a property of whatever is being searched for. It belongs on
    // this screen because Refund is the other half of the button being pressed.
    supabase
      .from('fee_refunds')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
    // Nor is a cancellation waiting on somebody (0280) — same reasoning, and
    // this one is the queue that lives on this very screen.
    supabase
      .from('fee_cancellation_requests')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
  ]);

  /* ---- Payers and challans, one round trip each rather than per row ------ */
  const studentIds = [...new Set(receipts.map((row) => row.student_id).filter(Boolean))] as string[];
  const enquiryIds = [...new Set(receipts.map((row) => row.enquiry_id).filter(Boolean))] as string[];

  const receiptIds = receipts.map((row) => row.id);

  const [
    policy,
    { data: students },
    { data: enquiries },
    { data: challans },
    { data: allocations },
    { data: claimed },
  ] = await Promise.all([
    loadFeePolicy(session.schoolId),
    studentIds.length
      ? supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section, photo_url')
          .in('id', studentIds)
      : Promise.resolve({ data: [] }),
    enquiryIds.length
      ? supabase
          .from('admission_enquiries')
          .select('id, student_name, enquiry_no, class_applied')
          .in('id', enquiryIds)
      : Promise.resolve({ data: [] }),
    // Which of these receipts closed a challan. The dialog names it, because
    // "the demand reopens" is a consequence a clerk should see before they act.
    receiptIds.length
      ? supabase
          .from('fee_challans')
          .select('challan_no, settled_receipt_id')
          .in('settled_receipt_id', receiptIds)
      : Promise.resolve({ data: [] }),
    // What each receipt settled, so the refund dialog can offer the lines
    // rather than fetching them one receipt at a time when it opens.
    receiptIds.length
      ? supabase
          .from('fee_receipt_allocations')
          .select('receipt_id, fee_type_id, installment_id, adhoc_charge_id, amount')
          .in('receipt_id', receiptIds)
      : Promise.resolve({ data: [] }),
    // Refunds already claimed against them. Pending counts: two clerks each
    // raising a full refund would otherwise both look valid on this screen.
    receiptIds.length
      ? supabase
          .from('fee_refunds')
          .select('receipt_id, amount')
          .in('receipt_id', receiptIds)
          .in('status', ['pending', 'approved'])
      : Promise.resolve({ data: [] }),
  ]);

  /* ---- Names for the lines the refund dialog offers ---------------------- */
  const typeIds = [...new Set((allocations ?? []).map((row) => row.fee_type_id))];
  const instIds = [
    ...new Set((allocations ?? []).map((row) => row.installment_id).filter(Boolean)),
  ] as string[];

  // An adhoc line has no instalment to be named by, so it is named by why it
  // was raised (0271) — "Breakage — Full year" would be a lie about a charge
  // made on one day, and the reason is the only thing that explains the line.
  const adhocIds = [
    ...new Set((allocations ?? []).map((row) => row.adhoc_charge_id).filter(Boolean)),
  ] as string[];

  const [{ data: feeTypes }, { data: instalments }, { data: adhocRows }] = await Promise.all([
    typeIds.length
      ? supabase.from('fee_types').select('id, name').in('id', typeIds)
      : Promise.resolve({ data: [] }),
    instIds.length
      ? supabase.from('fee_schedule_installments').select('id, name').in('id', instIds)
      : Promise.resolve({ data: [] }),
    adhocIds.length
      ? supabase.from('fee_adhoc_charges').select('id, reason').in('id', adhocIds)
      : Promise.resolve({ data: [] }),
  ]);

  const typeName = new Map((feeTypes ?? []).map((row) => [row.id, row.name]));
  const instName = new Map((instalments ?? []).map((row) => [row.id, row.name]));
  const adhocReason = new Map((adhocRows ?? []).map((row) => [row.id, row.reason]));

  const linesByReceipt = new Map<string, RefundableLine[]>();
  for (const row of allocations ?? []) {
    const label = [
      typeName.get(row.fee_type_id) ?? 'Fee',
      row.adhoc_charge_id
        ? (adhocReason.get(row.adhoc_charge_id) ?? 'Adhoc charge')
        : row.installment_id
          ? (instName.get(row.installment_id) ?? '')
          : 'Full year',
    ]
      .filter(Boolean)
      .join(' — ');

    linesByReceipt.set(row.receipt_id, [
      ...(linesByReceipt.get(row.receipt_id) ?? []),
      {
        feeTypeId: row.fee_type_id,
        installmentId: row.installment_id,
        adhocChargeId: row.adhoc_charge_id,
        label,
        settled: Number(row.amount),
      },
    ]);
  }

  const claimedByReceipt = new Map<string, number>();
  for (const row of claimed ?? []) {
    // A wallet payout names no receipt (0281): it returns a balance that was
    // never attached to a collection, so it claims against nothing here.
    if (!row.receipt_id) continue;
    claimedByReceipt.set(
      row.receipt_id,
      (claimedByReceipt.get(row.receipt_id) ?? 0) + Number(row.amount),
    );
  }

  /**
   * What is waiting, and what was recently decided (0280).
   *
   * Refused and withdrawn rows are carried alongside the pending ones so a
   * clerk can see their own request was turned down and why — otherwise they
   * raise it again, and the approver refuses it again, and neither knows the
   * conversation has already happened.
   */
  const [queue, alreadyAsked, bands, candidates] = await Promise.all([
    loadCancellationQueue(session.userId, ['pending', 'rejected'], 25),
    openCancellationsFor(receiptIds),
    // The refund bands, so the refund dialog can say who signs for the amount
    // being typed rather than leaving it to be discovered on a queue screen.
    loadApprovalBands(session.schoolId),
    loadBandCandidates(session.schoolId),
  ]);

  const approverNames = Object.fromEntries(
    candidates.map((person) => [person.id, person.name] as const),
  );

  // `photo_url` is a storage path since 0394. Signed for the whole page in one
  // call, before the rows are indexed, so the lookup below hands back a row
  // that is already displayable.
  const byStudent = new Map(
    (await signOn('student-docs', students ?? [], 'photo_url')).map((row) => [row.id, row]),
  );
  const byEnquiry = new Map((enquiries ?? []).map((row) => [row.id, row]));
  const challanFor = new Map(
    (challans ?? []).map((row) => [row.settled_receipt_id as string, row.challan_no]),
  );

  const items: CancellableReceipt[] = receipts.map((receipt) => {
    const student = receipt.student_id ? byStudent.get(receipt.student_id) : undefined;
    const enquiry = receipt.enquiry_id ? byEnquiry.get(receipt.enquiry_id) : undefined;

    return {
      id: receipt.id,
      receiptNo: receipt.receipt_no,
      amount: Number(receipt.amount),
      fineAmount: Number(receipt.fine_amount ?? 0),
      mode: receipt.payment_mode as PaymentMode,
      reference: receipt.reference_no,
      feeFor: receipt.fee_for,
      at: receipt.created_at,
      cancelled: receipt.deleted_at !== null,
      cancelReason: receipt.deleted_at ? receipt.remark : null,
      studentId: receipt.student_id,
      payerName: student
        ? fullName(student.first_name, student.last_name)
        : (enquiry?.student_name ?? 'Unknown'),
      admissionNo: student?.admission_no ?? enquiry?.enquiry_no ?? null,
      classSection: student
        ? [student.class_name, student.section].filter(Boolean).join(' - ') || null
        : (enquiry?.class_applied ?? null),
      photoUrl: student?.photo_url ?? null,
      challanNo: challanFor.get(receipt.id) ?? null,
      // Somebody has already asked for this one and nobody has decided. The
      // database refuses a second request; the row says so before a clerk
      // types a reason nobody will read.
      cancelPending: alreadyAsked.has(receipt.id),
      refund:
        receipt.student_id && !receipt.deleted_at
          ? ({
              receiptId: receipt.id,
              receiptNo: receipt.receipt_no,
              studentName: student
                ? fullName(student.first_name, student.last_name)
                : (enquiry?.student_name ?? 'Unknown'),
              collected: Number(receipt.amount),
              alreadyRefunded: claimedByReceipt.get(receipt.id) ?? 0,
              lines: linesByReceipt.get(receipt.id) ?? [],
            } satisfies RefundTarget)
          : null,
    };
  });

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Cancel / Refund"
      description="Find the receipt first. Cancel it if the payment did not go through. If the school received the money and is giving it back, use Refund."
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Cancel / Refund' }]}
    >
      <LedgerFigures
        items={[
          {
            label: 'Live receipts',
            value: formatNumber(liveCount ?? 0),
            tone: 'success',
            hint: 'Still counting as money received.',
          },
          {
            label: 'Cancelled',
            value: formatNumber(voidCount ?? 0),
            tone: 'danger',
            hint: 'Cancelled at some point, so the dues they settled are open again.',
          },
          {
            label: 'Cancelled in 30 days',
            value: formatNumber(recentCount ?? 0),
            tone: (recentCount ?? 0) > 0 ? 'warning' : 'default',
            hint: 'Inside the window a bursar reconciles.',
          },
          {
            label: policy.approvals.cancel_queue ? 'Cancellations waiting' : 'Refunds waiting',
            value: formatNumber(
              (policy.approvals.cancel_queue ? pendingCancels : pendingRefunds) ?? 0,
            ),
            tone:
              ((policy.approvals.cancel_queue ? pendingCancels : pendingRefunds) ?? 0) > 0
                ? 'warning'
                : 'default',
            href: policy.approvals.cancel_queue ? undefined : '/fees/refunds',
            hint: policy.approvals.cancel_queue
              ? 'Asked for and not yet decided. Nothing here has been struck.'
              : 'Raised and not yet decided — across every session.',
          },
        ]}
      />

      {/* Above the register, because it is the only thing on this screen that
          somebody is waiting on. The register is a place to look things up;
          this is a list of things to do.

          The id is what /fees/approvals aims at: the queue is a panel on this
          screen rather than one of its own, and landing an approver at the top
          of five hundred receipts to scroll for it would waste the click. The
          scroll margin keeps it clear of the sticky header. */}
      <div id="cancellation-queue" className="scroll-mt-24">
      <CancellationQueue
        requests={queue}
        canApprove={
          canApprove({ role: session.role, permissions: session.permissions }, 'fees') &&
          (await canEditNow(session, 'fees'))
        }
        fourEyes={policy.approvals.four_eyes}
      />
      </div>

      <CancelFeeTable
        receipts={items}
        sessions={sessions ?? []}
        canCancel={await canEditNow(session, 'fees')}
        canPrint={canPrint({ role: session.role, permissions: session.permissions }, 'fees')}
        modes={policy.collection.modes}
        refundNeedsApproval={policy.approvals.refund_approval}
        refundBands={bands.fee_refund}
        approverNames={approverNames}
        cancelQueued={policy.approvals.cancel_queue}
        /* The table's own foot, not a box under it — see the prop's note. */
        footer={<UrlPager page={page} size={size} total={count ?? 0} />}
      />
    </LedgerScreen>
  );
}
