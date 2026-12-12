import { Ban, IndianRupee, Receipt, TriangleAlert, Undo2 } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { FEE_WASH } from '@/features/fees/colour';
import { Figure } from '@/components/shared/board-atoms';
import { canExport, canPrint } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatCurrency } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { selectAllIn } from '@/lib/supabase/select-all';
import { RECEIPT_BUNDLE_LIMIT } from '@/features/fees/receipt-bundle';
import { CollectionTable, type ReceiptListItem } from './collection-table';
import { LedgerScreen } from '@/features/fees/ui';

export const metadata: Metadata = { title: 'Fee receipts' };

export default async function FeeCollectionPage() {
  const session = await requirePage('fees');
  const supabase = await createClient();

  /*
   * How many receipts this register holds at once.
   *
   * The cap is not new; SAYING it is. The page has always fetched the most
   * recent 500 and rendered them as though they were everything, so a school
   * past that number read a "Collected" figure that was the last five hundred
   * receipts rather than the year — and the two agree right up until the day
   * they do not. The tiles below still describe what is on screen, which is the
   * only thing they can honestly describe; the notice says so, and points at
   * the two screens that answer a bounded question properly.
   */
  const LIMIT = 500;

  const { data: receipts } = await supabase
    .from('fee_receipts')
    .select(
      'id, receipt_no, fee_for, amount, payment_mode, reference_no, paid_on, created_at, deleted_at, enquiry_id, student_id, academic_session_id',
    )
    .order('created_at', { ascending: false })
    .limit(LIMIT);

  const rows = receipts ?? [];
  const truncated = rows.length === LIMIT;

  // Resolve payer names in a few round trips each, rather than per row.
  const enquiryIds = [...new Set(rows.map((r) => r.enquiry_id).filter(Boolean))] as string[];
  const studentIds = [...new Set(rows.map((r) => r.student_id).filter(Boolean))] as string[];

  const receiptIds = rows.map((row) => row.id);

  /*
   * In chunks, through `selectAllIn` — not one `.in()` of every id.
   *
   * Five hundred receipt ids in one filter is a ~19 KB query string, and the
   * gateway in front of PostgREST refuses it: measured 2026-12-02 on the bulk
   * school, the refunds read failed with `fetch failed` after 8.6 seconds. The
   * page waited those nine seconds on every open and then, because the failure
   * arrived as `data: null`, drew a register with NO refunds against any
   * receipt. The students read was at 324 ids and ~12 KB — working, and about
   * 130 payers short of failing the same way. Chunks of 200 stay near 8 KB,
   * and `selectAll` throws on an error instead of returning nothing.
   */
  const [enquiries, students, refunds] = await Promise.all([
    selectAllIn(
      enquiryIds,
      (chunk) =>
        supabase.from('admission_enquiries').select('id, student_name, class_applied').in('id', chunk),
      { label: 'fee collection payers (enquiries)' },
    ),
    selectAllIn(
      studentIds,
      (chunk) =>
        supabase.from('students').select('id, first_name, last_name, class_name').in('id', chunk),
      { label: 'fee collection payers (students)' },
    ),
    /*
     * What has been given back against any of them. Pending rows come too, and
     * are counted separately: a refund nobody has decided has not left the
     * school, and a register that netted it off would be quoting a figure the
     * school has not agreed to.
     */
    selectAllIn(
      receiptIds,
      (chunk) =>
        supabase
          .from('fee_refunds')
          .select('receipt_id, amount, status')
          .in('receipt_id', chunk)
          .in('status', ['pending', 'approved']),
      { label: 'fee collection refunds' },
    ),
  ]);

  const refundedBy = new Map<string, number>();
  const waitingBy = new Map<string, number>();
  for (const row of refunds ?? []) {
    // A wallet payout names no receipt (0281) — it gives back a balance, not a
    // collection — so no row in this register is refunded by it.
    if (!row.receipt_id) continue;
    const target = row.status === 'approved' ? refundedBy : waitingBy;
    target.set(row.receipt_id, (target.get(row.receipt_id) ?? 0) + (Number(row.amount) || 0));
  }

  const payerById = new Map<string, { name: string; className: string | null }>();
  for (const enquiry of enquiries ?? []) {
    payerById.set(enquiry.id, { name: enquiry.student_name, className: enquiry.class_applied });
  }
  for (const student of students ?? []) {
    payerById.set(student.id, {
      name: [student.first_name, student.last_name].filter(Boolean).join(' '),
      className: student.class_name,
    });
  }

  const items: ReceiptListItem[] = rows.map((receipt) => {
    const payer = payerById.get(receipt.enquiry_id ?? receipt.student_id ?? '');
    return {
      id: receipt.id,
      receipt_no: receipt.receipt_no,
      fee_for: receipt.fee_for,
      amount: Number(receipt.amount),
      payment_mode: receipt.payment_mode,
      reference_no: receipt.reference_no,
      created_at: receipt.created_at,
      paid_on: receipt.paid_on,
      cancelled: receipt.deleted_at !== null,
      refunded: refundedBy.get(receipt.id) ?? 0,
      refundPending: waitingBy.get(receipt.id) ?? 0,
      payer_name: payer?.name ?? 'Unknown',
      class_name: payer?.className ?? null,
      source: receipt.enquiry_id ? 'admission' : 'student',
    };
  });

  const live = items.filter((item) => !item.cancelled);
  const collected = live.reduce((sum, item) => sum + item.amount, 0);
  const cancelled = items.filter((item) => item.cancelled);
  // Against live receipts only: a refund on a receipt later cancelled has been
  // reversed twice on paper, and counting it would overstate what went out.
  const refundedOut = live.reduce((sum, item) => sum + item.refunded, 0);

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Fee receipts"
      description="Find a payment by name or receipt number."
      helpIconOnly
      help={[
        'Search by payer or receipt number. Use the filters to narrow the list.',
        'Select receipts to print or download together as a PDF if you have printing access.',
        'The summary covers the receipts loaded here. Gross collected excludes cancelled receipts and is shown before refunds.',
      ]}
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Receipts' }]}
    >
      {truncated && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            Summary covers the latest {LIMIT} receipts.{' '}
            <Link href="/fees/daybook" className="underline">
              Day book
            </Link>
            {' · '}
            <Link href="/fees/reports" className="underline">
              Fee reports
            </Link>
          </span>
        </p>
      )}

      {/* `Figure`, not `StatCard`. This is a work screen: `StatCard` fades in
          on a stagger, which is right for a dashboard opened once and reads as
          the page reloading every time a filter re-mounts the row. The tiles
          also say what they MEAN now — a bare "₹4,12,000 / Collected" left the
          reader to guess whether refunds were already off it, which is the one
          thing anybody reconciling this screen needs to know. */}
      <section aria-label="Receipt summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Figure
          className={FEE_WASH.emerald}
          icon={IndianRupee}
          tone="success"
          value={formatCurrency(collected)}
          label="Gross collected"
        />
        <Figure
          className={FEE_WASH.sky}
          icon={Receipt}
          tone="primary"
          value={live.length}
          label="Active receipts"
        />
        {/* What went back out, beside what came in. The two belong on one
            screen: "collected" on its own is not what the school kept, and a
            bursar reconciling a month needs both figures in the same glance. */}
        <Figure
          className={FEE_WASH.amber}
          icon={Undo2}
          tone="warning"
          value={formatCurrency(refundedOut)}
          label="Refunded"
          hint={
            refundedOut > 0
              ? `Net collected ${formatCurrency(collected - refundedOut)}`
              : undefined
          }
        />
        <Figure
          className={FEE_WASH.rose}
          icon={Ban}
          tone="destructive"
          value={cancelled.length}
          label="Cancelled"
        />
      </section>

      <CollectionTable
        receipts={items}
        canPrint={canPrint({ role: session.role, permissions: session.permissions }, 'fees')}
        canCancel={await canEditNow(session, 'fees')}
        canExport={canExport({ role: session.role, permissions: session.permissions }, 'fees')}
        bundleLimit={RECEIPT_BUNDLE_LIMIT}
      />
    </LedgerScreen>
  );
}
