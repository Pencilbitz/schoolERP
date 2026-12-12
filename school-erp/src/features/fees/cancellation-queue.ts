import 'server-only';

import { viewChain, loadChains } from '@/features/fees/approval-bands';
import type { ChainView } from '@/features/fees/approval-chain-cell';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { CancellationRequestStatus, PaymentMode } from '@/types/database';

/**
 * Receipts somebody has asked to strike, and nobody has struck (0280).
 *
 * ── Why this is a queue and not a column on the register ───────────────────
 * The cancel screen is a register of receipts, filtered to the one a clerk is
 * looking for. A request is not a property of a receipt — it is an act by a
 * person, waiting on another person, and it has a reason and a refusal of its
 * own. Hung off the receipt row it would be visible only to somebody who
 * happened to search for that receipt, which is nobody: the approver does not
 * know the number, they know that something is waiting.
 *
 * ── Why refused requests come back too ─────────────────────────────────────
 * A refused request is the answer to "I asked for that to be cancelled last
 * week, what happened". If it vanished on refusal the clerk would raise it
 * again, and the approver would refuse it again, and neither would know the
 * other had already had the conversation.
 */
export interface QueuedCancellation {
  id: string;
  receiptId: string;
  receiptNo: string | null;
  /** What the receipt collected when the request was raised. */
  amount: number;
  reason: string;
  status: CancellationRequestStatus;
  studentId: string | null;
  studentName: string;
  admissionNo: string | null;
  className: string | null;
  /** How the money came in — a returned cheque reads differently from cash. */
  mode: PaymentMode | null;
  paidOn: string | null;
  requestedOn: string;
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  decidedOn: string | null;
  /**
   * True when the signed-in user raised it, resolved on the server.
   *
   * The client cannot be trusted to know who it is, and
   * `decideCancellationRequest` refuses it there too — this is only what lets
   * the screen SAY so instead of showing a button that fails.
   */
  ownRequest: boolean;
  /** Where the signatures have got to, or null when the act is not banded. */
  chain: ChainView | null;
}

/**
 * The queue, newest first.
 *
 * `statuses` rather than one status because the screen shows what is waiting
 * and what was recently decided in one place, and two round trips to build one
 * list would be two round trips.
 */
export async function loadCancellationQueue(
  viewerId: string,
  statuses: CancellationRequestStatus[] = ['pending'],
  limit = 40,
): Promise<QueuedCancellation[]> {
  const supabase = await createClient();

  const { data: rows } = await supabase
    .from('fee_cancellation_requests')
    .select(
      'id, receipt_id, student_id, amount, reason, status, requested_by, requested_at, decided_by, decided_at, decision_note',
    )
    .in('status', statuses)
    .order('requested_at', { ascending: false })
    .limit(limit);

  const requests = rows ?? [];
  if (requests.length === 0) return [];

  const receiptIds = [...new Set(requests.map((row) => row.receipt_id))];
  const studentIds = [...new Set(requests.map((row) => row.student_id).filter(Boolean))] as string[];
  const people = [
    ...new Set(
      requests.flatMap((row) => [row.requested_by, row.decided_by].filter(Boolean) as string[]),
    ),
  ];

  const [{ data: receipts }, { data: students }, { data: profiles }, chains] = await Promise.all([
    supabase
      .from('fee_receipts')
      .select('id, receipt_no, payment_mode, paid_on')
      .in('id', receiptIds),
    studentIds.length
      ? supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section')
          .in('id', studentIds)
      : Promise.resolve({ data: [] }),
    people.length
      ? supabase.from('profiles').select('id, full_name').in('id', people)
      : Promise.resolve({ data: [] }),
    // One query for the whole queue — `loadChains` takes a list for exactly
    // this reason. A request with no chain comes back absent, which is what an
    // unbanded school looks like and is rendered as a sentence, not a gap.
    loadChains(
      'fee_receipt_cancel',
      requests.map((row) => row.id),
    ),
  ]);

  const byReceipt = new Map((receipts ?? []).map((row) => [row.id, row]));
  const byStudent = new Map((students ?? []).map((row) => [row.id, row]));
  const byProfile = new Map((profiles ?? []).map((row) => [row.id, row.full_name]));

  return requests.map((row) => {
    const receipt = byReceipt.get(row.receipt_id);
    const student = row.student_id ? byStudent.get(row.student_id) : null;

    return {
      id: row.id,
      receiptId: row.receipt_id,
      receiptNo: receipt?.receipt_no ?? null,
      amount: Number(row.amount) || 0,
      reason: row.reason,
      status: row.status as CancellationRequestStatus,
      studentId: row.student_id,
      studentName: student ? fullName(student.first_name, student.last_name) : 'Unknown',
      admissionNo: student?.admission_no ?? null,
      className: student
        ? [student.class_name, student.section].filter(Boolean).join(' ') || null
        : null,
      mode: (receipt?.payment_mode as PaymentMode) ?? null,
      paidOn: receipt?.paid_on ?? null,
      requestedOn: row.requested_at,
      requestedByName: row.requested_by ? (byProfile.get(row.requested_by) ?? null) : null,
      decidedByName: row.decided_by ? (byProfile.get(row.decided_by) ?? null) : null,
      decisionNote: row.decision_note,
      decidedOn: row.decided_at,
      ownRequest: row.requested_by === viewerId,
      chain: viewChain(chains.get(row.id), viewerId),
    };
  });
}

/**
 * Which of these receipts already has somebody waiting on it.
 *
 * The register needs this to stop a clerk raising a second request against a
 * receipt whose first one is still open — the database refuses it with a unique
 * violation, and a screen that lets somebody type a reason before saying so has
 * wasted their time and taught them nothing.
 */
export async function openCancellationsFor(receiptIds: string[]): Promise<Set<string>> {
  if (receiptIds.length === 0) return new Set();

  const supabase = await createClient();
  const { data } = await supabase
    .from('fee_cancellation_requests')
    .select('receipt_id')
    .eq('status', 'pending')
    .in('receipt_id', receiptIds);

  return new Set((data ?? []).map((row) => row.receipt_id));
}
