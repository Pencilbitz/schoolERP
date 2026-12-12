import 'server-only';

import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { RECEIPT_MODES } from '@/features/fees/collection-rules';
import { dayRange } from '@/lib/school-time';
import type { PaymentMode } from '@/types/database';

/**
 * The day book: what came in, and whether the cash box agrees.
 *
 * This is the report an accountant opens first and the one they trust least
 * until it reconciles, so everything here is arranged around a single question
 * — "does the money in the drawer match the screen" — rather than around what
 * is easy to query.
 *
 * ── The day is the school's day, not the server's ───────────────────────────
 * `created_at` is a `timestamptz`, and the process this runs in is almost
 * certainly on UTC. A day book that ran on UTC boundaries would close at half
 * past five in the morning: every payment taken after 5:30am IST would land in
 * "tomorrow", and the previous evening's cash would be missing from the day it
 * was actually taken. So the boundaries are built with an explicit +05:30
 * offset and Postgres compares them properly.
 *
 * Hard-coded rather than read from a setting, because there is no timezone
 * column on `schools` and inventing one here would be a schema decision made
 * sideways. Stated plainly on the screen so nobody has to guess. An
 * international deployment is the moment to add the column — and this comment
 * is the note that says where to look.
 *
 * ── Cancelled receipts are counted, not hidden ──────────────────────────────
 * A receipt taken and reversed on the same day is money that passed through the
 * drawer and back out. Dropping it silently makes a day book that balances only
 * if nobody made a mistake, and the days it fails to balance are exactly the
 * days somebody needs to see what happened.
 */

/**
 * The day boundaries now live in `school-day.ts`, shared with the fee reports.
 * Two copies of this arithmetic is how a Day Book and a monthly report end up
 * disagreeing about which day a payment fell in.
 */

export interface DayBookRow {
  id: string;
  receiptNo: string | null;
  payerName: string;
  className: string | null;
  feeFor: string;
  amount: number;
  mode: PaymentMode;
  reference: string | null;
  collectedBy: string | null;
  /**
   * When the row was written — the timestamp the time column shows.
   *
   * Kept alongside `paidOn` rather than replaced by it, because on a back-dated
   * receipt the two are the interesting pair: a person reconciling Saturday
   * wants to see that Saturday's ₹5,000 was keyed on Monday morning.
   */
  at: string;
  /** The day the money arrived — the day this row is counted under (0277). */
  paidOn: string;
  cancelled: boolean;
  source: 'student' | 'admission';
  /**
   * How this receipt arrived, when it arrived in parts (0317).
   *
   * Empty on nearly every row. `mode` above is still filled, with the largest
   * part, so the column beside it goes on saying something true — but on a
   * ₹10,000 receipt that was ₹2,000 cash and ₹8,000 transfer, "Online transfer"
   * alone is the misreading that puts the cash box out by ₹2,000, and this is
   * what the row says instead.
   */
  parts: { mode: PaymentMode; amount: number; reference: string | null }[];
}

export interface DayBook {
  from: string;
  to: string;
  rows: DayBookRow[];
  /**
   * Money that stayed: everything not cancelled, and nothing settled out of a
   * fee wallet.
   *
   * This is the figure the cash box is counted against, so it has to be what
   * physically reached the school today. A receipt in `wallet` mode moved no
   * money — the balance it spent was banked on the day it was deposited, and
   * counted in THAT day's book — so including it here would leave the drawer
   * short by exactly the amount of wallet spending, every day, for ever (0281).
   */
  net: number;
  /**
   * Settled out of balances the school was already holding (0281).
   *
   * Shown apart from `net` rather than dropped, because it explains a gap: a
   * day on which ₹40,000 of fees were receipted and ₹12,000 reached the drawer
   * is a day somebody has to be able to account for without re-reading every
   * row. Zero for every school that has never taken a deposit.
   */
  fromWallet: number;
  /** Taken and reversed inside the range. Shown because it explains a gap. */
  reversed: number;
  /**
   * What came in each way — counted per PART, not per receipt (0317).
   *
   * A split receipt contributes its cash to the cash line and its transfer to
   * the transfer line, which is the only breakdown a drawer can be counted
   * against. `count` therefore counts parts rather than receipts on a day that
   * had any: two lines each naming one ₹10,000 receipt would add to ₹20,000,
   * which is worse than a count that reads slightly high.
   */
  byMode: { mode: PaymentMode; count: number; amount: number }[];
  byCollector: { name: string; count: number; amount: number }[];
  byClass: { name: string; count: number; amount: number }[];
  /** True when more receipts exist in the range than were fetched. */
  truncated: boolean;
}

/*
 * Every mode a receipt may carry, `wallet` included (0281) — not the eight the
 * school switches on. A day book that omitted the wallet line would show a
 * breakdown whose parts did not add up to the receipts above it, which is the
 * one thing a reconciling screen may never do.
 */
const MODES: PaymentMode[] = [...RECEIPT_MODES];

/** PostgREST caps a response at 1000 rows; asking for more is how a day silently shortens. */
const LIMIT = 1000;

export async function loadDayBook(
  requestedFrom?: string | null,
  requestedTo?: string | null,
): Promise<DayBook> {
  await requirePage('fees');
  const supabase = await createClient();

  // Defaulted here, and the resolved range is returned, so the screen shows the
  // dates it actually queried rather than the ones it hoped for.
  // The offset timestamps this used to take are no longer needed for the
  // receipt query: `paid_on` is a plain date in the school's own calendar
  // (0277). The offset arithmetic inside `dayRange` still decides which day
  // "today" is when neither bound was asked for.
  const { from, to } = dayRange(requestedFrom, requestedTo);

  const { data, count } = await supabase
    .from('fee_receipts')
    .select(
      'id, receipt_no, fee_for, amount, payment_mode, reference_no, paid_on, created_at, created_by, deleted_at, student_id, enquiry_id, class_id',
      { count: 'exact' },
    )
    /**
     * Bounded on `paid_on`, not on `created_at` (0277).
     *
     * The day book asks what came in ON a day, and since a receipt can be
     * back-dated those are two different questions: Saturday's cash keyed on
     * Monday belongs in Saturday's book, which is the book the cash box is
     * being counted against. Filtering on when the row was written would put it
     * in Monday's, and neither day would then reconcile.
     *
     * It also makes the boundaries plain dates rather than offset timestamps —
     * `paid_on` is already the school's own calendar day, so there is no
     * timezone left to get wrong. The offset arithmetic above is still what
     * decides which day "today" is.
     */
    .gte('paid_on', from)
    .lte('paid_on', to)
    .order('paid_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(LIMIT);

  const receipts = data ?? [];

  /**
   * How the split receipts in this range arrived (0317).
   *
   * One query for the whole range rather than one per receipt: the day book is
   * already a batch of lookups against the same set of ids, and the legs are
   * the same shape of question. Nothing comes back on a day with no split
   * payments, which is most days at most schools.
   */
  const { data: tenders } = receipts.length
    ? await supabase
        .from('fee_receipt_tenders')
        .select('receipt_id, seq, payment_mode, amount, reference_no')
        .in(
          'receipt_id',
          receipts.map((r) => r.id),
        )
        .order('seq')
    : { data: null };

  const partsOf = new Map<string, { mode: PaymentMode; amount: number; reference: string | null }[]>();
  for (const leg of tenders ?? []) {
    const bag = partsOf.get(leg.receipt_id) ?? [];
    bag.push({
      mode: leg.payment_mode,
      amount: Number(leg.amount),
      reference: leg.reference_no,
    });
    partsOf.set(leg.receipt_id, bag);
  }

  const studentIds = [...new Set(receipts.map((r) => r.student_id).filter(Boolean))] as string[];
  const enquiryIds = [...new Set(receipts.map((r) => r.enquiry_id).filter(Boolean))] as string[];
  const actorIds = [...new Set(receipts.map((r) => r.created_by).filter(Boolean))] as string[];
  const classIds = [...new Set(receipts.map((r) => r.class_id).filter(Boolean))] as string[];

  const [{ data: students }, { data: enquiries }, { data: actors }, { data: classes }] =
    await Promise.all([
      studentIds.length
        ? supabase
            .from('students')
            .select('id, first_name, last_name, class_name')
            .in('id', studentIds)
        : Promise.resolve({ data: null }),
      enquiryIds.length
        ? supabase
            .from('admission_enquiries')
            .select('id, student_name, class_applied')
            .in('id', enquiryIds)
        : Promise.resolve({ data: null }),
      actorIds.length
        ? supabase.from('profiles').select('id, full_name, email').in('id', actorIds)
        : Promise.resolve({ data: null }),
      classIds.length
        ? supabase.from('classes').select('id, name').in('id', classIds)
        : Promise.resolve({ data: null }),
    ]);

  const student = new Map((students ?? []).map((r) => [r.id, r]));
  const enquiry = new Map((enquiries ?? []).map((r) => [r.id, r]));
  const className = new Map((classes ?? []).map((r) => [r.id, r.name]));
  const actorName = new Map(
    (actors ?? []).map((r) => [r.id, r.full_name ?? r.email ?? 'Unknown']),
  );

  const rows: DayBookRow[] = receipts.map((receipt) => {
    const s = receipt.student_id ? student.get(receipt.student_id) : null;
    const e = receipt.enquiry_id ? enquiry.get(receipt.enquiry_id) : null;

    return {
      id: receipt.id,
      receiptNo: receipt.receipt_no,
      payerName: s
        ? [s.first_name, s.last_name].filter(Boolean).join(' ')
        : (e?.student_name ?? 'Unknown'),
      className:
        (receipt.class_id ? className.get(receipt.class_id) : null) ??
        s?.class_name ??
        e?.class_applied ??
        null,
      feeFor: receipt.fee_for,
      amount: Number(receipt.amount),
      mode: receipt.payment_mode,
      reference: receipt.reference_no,
      collectedBy: receipt.created_by ? (actorName.get(receipt.created_by) ?? null) : null,
      at: receipt.created_at,
      paidOn: receipt.paid_on,
      cancelled: Boolean(receipt.deleted_at),
      source: receipt.student_id ? 'student' : 'admission',
      parts: partsOf.get(receipt.id) ?? [],
    };
  });

  const live = rows.filter((row) => !row.cancelled);

  /*
   * Grouped over everything live, wallet receipts included.
   *
   * Deliberately not over `arrived`. "What did this clerk take today" and "what
   * did this class pay today" are questions about the counter's work and the
   * family's obligation, not about the drawer — and a clerk who spent four
   * families' balances all morning did that work. The drawer's question is
   * `net`, which is the one figure that excludes them.
   */
  function group(key: (row: DayBookRow) => string | null) {
    const bag = new Map<string, { count: number; amount: number }>();
    for (const row of live) {
      const name = key(row) ?? 'Not recorded';
      const current = bag.get(name) ?? { count: 0, amount: 0 };
      current.count += 1;
      current.amount += row.amount;
      bag.set(name, current);
    }
    return [...bag.entries()]
      .map(([name, value]) => ({ name, ...value }))
      .sort((a, b) => b.amount - a.amount);
  }

  /*
   * Split before anything is totalled. `arrived` is what the drawer and the
   * bank saw; `fromWallet` is fees settled out of money banked on some earlier
   * day. Every figure below picks the one it means, deliberately and by name.
   */
  const arrived = live.filter((row) => row.mode !== 'wallet');
  const spentFromWallet = live.filter((row) => row.mode === 'wallet');

  return {
    from,
    to,
    rows,
    net: arrived.reduce((sum, row) => sum + row.amount, 0),
    fromWallet: spentFromWallet.reduce((sum, row) => sum + row.amount, 0),
    reversed: rows.filter((row) => row.cancelled).reduce((sum, row) => sum + row.amount, 0),
    // Every mode is listed, including the ones with nothing in them: a cash
    // line reading zero is information, and its absence looks like an oversight.
    byMode: MODES.map((mode) => {
      /*
       * Per PART, not per receipt (0317). A receipt that arrived as ₹2,000 cash
       * and ₹8,000 transfer belongs to two lines here, for ₹2,000 and ₹8,000 —
       * and NOT for ₹10,000 twice, which is what reading `row.mode` alone used
       * to produce the moment a payment stopped arriving one way.
       *
       * A row with no parts is a single-mode receipt, which is nearly all of
       * them and every one written before 0317: it counts whole, under its own
       * mode, exactly as it always did.
       */
      const of = live.flatMap((row) =>
        row.parts.length > 0
          ? row.parts.filter((part) => part.mode === mode).map((part) => part.amount)
          : row.mode === mode
            ? [row.amount]
            : [],
      );
      return { mode, count: of.length, amount: of.reduce((sum, amount) => sum + amount, 0) };
    }),
    byCollector: group((row) => row.collectedBy),
    byClass: group((row) => row.className),
    truncated: (count ?? 0) > receipts.length,
  };
}
