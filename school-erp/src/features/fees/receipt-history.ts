import 'server-only';

import type { PaymentMode } from '@/features/fees/collection-rules';
import { createClient } from '@/lib/supabase/server';
import type { RefundStatus } from '@/types/database';

/**
 * Every receipt this family has ever been handed, for the counter to hand out
 * again.
 *
 * ── Why a counter needs the old ones ────────────────────────────────────────
 * "Can I have last term's receipt, we lost it" is one of the two things a
 * parent asks at a fee window, and until now the only answer was to leave the
 * counter, open the collection register, filter it by a date nobody remembers
 * and search for a name. The receipt belongs on the screen where the family is
 * standing — every receipt on this child, printable and downloadable, without
 * navigating away from a payment that may be half built.
 *
 * ── Why it reads the lineage and not the row ────────────────────────────────
 * A promotion copies the child into the new year as a NEW `students` row, so
 * the receipts a family collected in 2025-26 belong to a row this year's
 * counter has never heard of. Reading by `studentId` alone would show a parent
 * "3 receipts" for a child who has been at the school for four years. Same walk
 * `loadCounter` and the fee card make, and for the same reason.
 *
 * ── Why the refunds are on the receipt and not in a list of their own ───────
 * Because "how much did we actually keep" is a question about a receipt, and a
 * counter that shows ₹12,000 collected beside a family who were handed ₹4,000
 * back is telling a clerk something untrue at the exact moment they are asked
 * about it. The refund is not a separate event to be looked up elsewhere — it
 * is the second half of what happened to that payment, and the voucher the
 * school signed for it prints from the same row (0280).
 *
 * Pending refunds are shown and NOT subtracted: nothing has left the building
 * until somebody approves it, and a counter that netted off a request would be
 * quoting a balance the school has not agreed to.
 *
 * ── Why cancelled receipts are kept, not filtered ───────────────────────────
 * A cancelled receipt is the reason a family thinks they have paid. Dropping it
 * from the list makes the counter unable to explain the one thing it is most
 * often asked to explain, and the paper the school owes them in that case — the
 * cancellation note — is reachable from nowhere else. They are listed, marked,
 * and excluded from every total.
 */
export interface PastReceipt {
  id: string;
  receiptNo: string | null;
  /** The whole sum, fine included — what the paper says. */
  amount: number;
  /** How much of `amount` was late fee rather than fee. */
  fineAmount: number;
  feeFor: string;
  mode: PaymentMode;
  referenceNo: string | null;
  /** The day the money arrived (0277), not the day the row was written. */
  paidOn: string;
  /** When the row was written — shown only where it disagrees with `paidOn`. */
  createdAt: string;
  sessionId: string | null;
  sessionName: string | null;
  /**
   * Standing. `bounced` is a cancellation the school did not choose (0179), and
   * it is worth telling apart on a counter screen: a returned cheque is money
   * the family still owes and is about to be asked for again.
   */
  state: 'live' | 'cancelled' | 'bounced';
  /** The number on the note handed over when it was cancelled (0276). */
  cancellationNo: string | null;
  /** Raised at a different year's counter — see the note on the lineage above. */
  otherYear: boolean;
  /**
   * Money given back against this receipt (0067), newest first.
   *
   * Both decided and undecided, marked as such — see the note above on why a
   * pending one is shown but not netted off.
   */
  refunds: PastRefund[];
  /** Approved refunds only. What the school has actually handed back. */
  refunded: number;
}

/** One refund against one receipt, as the counter needs to read it. */
export interface PastRefund {
  id: string;
  refundNo: string | null;
  amount: number;
  status: RefundStatus;
  reason: string;
  /** When it was decided, which is the date on the voucher. */
  decidedOn: string | null;
}

export interface ReceiptHistory {
  /** Newest first: a reprint is nearly always of the most recent one. */
  receipts: PastReceipt[];
  /** Live receipts only. A cancelled one collected nothing. */
  total: number;
  liveCount: number;
  /** How many were cancelled or bounced, so the panel can say so up front. */
  voidCount: number;
  /**
   * Approved refunds against those live receipts.
   *
   * Kept beside `total` rather than taken off it: the two are different facts —
   * what the family paid, and what they were given back — and a counter is
   * asked about both. Netting them into one figure would leave a clerk unable
   * to answer either question exactly.
   */
  refundedTotal: number;
  /** Raised and not yet decided. Nothing has left the building for these. */
  refundsWaiting: number;
}

const EMPTY: ReceiptHistory = {
  receipts: [],
  total: 0,
  liveCount: 0,
  voidCount: 0,
  refundedTotal: 0,
  refundsWaiting: 0,
};

/**
 * Never throws. A counter that will not load because a receipt list could not
 * be built is a counter that cannot take money — the panel simply shows
 * nothing, which is what it shows for a new admission anyway.
 */
export async function loadReceiptHistory(studentId: string): Promise<ReceiptHistory> {
  const supabase = await createClient();

  /*
   * The RPC is tolerated rather than depended on, exactly as the fee card
   * tolerates it: a deployment without the lineage walk falls back to this row
   * alone, which lists this year's receipts and no earlier ones. Fewer receipts
   * is a smaller answer; a failed page is no answer.
   */
  const { data: lineageRows } = await supabase.rpc('student_lineage', {
    p_student_id: studentId,
  });
  const lineage =
    (lineageRows ?? []).length > 0 ? (lineageRows ?? []).map((row) => row.id) : [studentId];

  const { data: rows } = await supabase
    .from('fee_receipts')
    .select(
      'id, receipt_no, amount, fine_amount, fee_for, payment_mode, reference_no, paid_on, created_at, academic_session_id, student_id, deleted_at, bounced_at, cancellation_no',
    )
    .in('student_id', lineage)
    .order('paid_on', { ascending: false })
    .order('created_at', { ascending: false });

  if (!rows || rows.length === 0) return EMPTY;

  /*
   * Every refund raised against any of them, in one round trip. Withdrawn
   * refunds do not exist — a refund is refused, not withdrawn — so the three
   * statuses here are the whole set.
   */
  const { data: refundRows } = await supabase
    .from('fee_refunds')
    .select('id, receipt_id, refund_no, amount, status, reason, decided_at')
    .in(
      'receipt_id',
      rows.map((row) => row.id),
    )
    .order('requested_at', { ascending: false });

  const refundsByReceipt = new Map<string, PastRefund[]>();
  for (const row of refundRows ?? []) {
    // A wallet payout names no receipt (0281), so no receipt in this history
    // has been refunded by it. It shows on the wallet's own passbook instead.
    if (!row.receipt_id) continue;
    refundsByReceipt.set(row.receipt_id, [
      ...(refundsByReceipt.get(row.receipt_id) ?? []),
      {
        id: row.id,
        refundNo: row.refund_no,
        amount: Number(row.amount) || 0,
        status: row.status as RefundStatus,
        reason: row.reason,
        decidedOn: row.decided_at,
      },
    ]);
  }

  /*
   * The years, named. A receipt carries a session id and nothing a human can
   * read; "2025-26" is the word a parent uses when they ask for the receipt,
   * so it is the word the list has to be searchable and groupable by.
   */
  const sessionIds = [...new Set(rows.map((row) => row.academic_session_id).filter(Boolean))];
  const { data: sessions } = sessionIds.length
    ? await supabase.from('academic_sessions').select('id, name').in('id', sessionIds as string[])
    : { data: null };
  const sessionName = new Map((sessions ?? []).map((row) => [row.id, row.name] as const));

  const receipts: PastReceipt[] = rows.map((row) => ({
    id: row.id,
    receiptNo: row.receipt_no,
    amount: Number(row.amount) || 0,
    fineAmount: Number(row.fine_amount) || 0,
    feeFor: row.fee_for,
    mode: row.payment_mode as PaymentMode,
    referenceNo: row.reference_no,
    paidOn: row.paid_on,
    createdAt: row.created_at,
    sessionId: row.academic_session_id,
    sessionName: row.academic_session_id
      ? (sessionName.get(row.academic_session_id) ?? null)
      : null,
    state: row.bounced_at ? 'bounced' : row.deleted_at ? 'cancelled' : 'live',
    cancellationNo: row.cancellation_no,
    otherYear: row.student_id !== studentId,
    refunds: refundsByReceipt.get(row.id) ?? [],
    refunded: (refundsByReceipt.get(row.id) ?? [])
      .filter((refund) => refund.status === 'approved')
      .reduce((sum, refund) => sum + refund.amount, 0),
  }));

  const live = receipts.filter((receipt) => receipt.state === 'live');

  return {
    receipts,
    total: live.reduce((sum, receipt) => sum + receipt.amount, 0),
    liveCount: live.length,
    voidCount: receipts.length - live.length,
    // Against LIVE receipts only. A refund against a receipt that was later
    // cancelled has been reversed twice over on paper, and counting it here
    // would overstate what the school has handed back.
    refundedTotal: live.reduce((sum, receipt) => sum + receipt.refunded, 0),
    refundsWaiting: live.reduce(
      (sum, receipt) =>
        sum +
        receipt.refunds
          .filter((refund) => refund.status === 'pending')
          .reduce((inner, refund) => inner + refund.amount, 0),
      0,
    ),
  };
}
