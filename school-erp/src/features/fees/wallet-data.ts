import 'server-only';

import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { selectAllIn } from '@/lib/supabase/select-all';
import { withRunningBalance, type StudentWallet, type WalletLine } from '@/features/fees/wallet';
import type { WalletDirection, WalletEntryKind } from '@/types/database';

/**
 * What the wallet screens read (0281).
 *
 * ── Why the register and the passbook are two loaders ──────────────────────
 * They are two different questions with two different shapes. The register asks
 * "which families is this school holding money for", which is one row per child
 * across a roll of two thousand; the passbook asks "how did THIS balance come
 * to be", which is every line ever written against one of them. A single loader
 * would either fetch every passbook line in the school to render a list, or
 * make the passbook screen re-query for the thing it was opened to show.
 *
 * ── Why the claim is read everywhere the balance is ────────────────────────
 * A pending payout voucher is money the school has been ASKED to give back. It
 * has not left — the balance still shows it — but a second clerk who spends it
 * leaves the first one's voucher unpayable. So every screen that shows a
 * balance shows what is spoken for beside it, and the two are read together
 * rather than one of them being fetched by whoever remembers.
 */

/** One line of the register — a family, and what is on their wallet. */
export interface WalletRegisterRow extends StudentWallet {
  studentName: string;
  admissionNo: string | null;
  className: string | null;
  /**
   * Whether the child is still on the roll.
   *
   * The year-end question is almost entirely about this column: a balance on an
   * active child carries forward and nobody need do anything, and a balance on
   * a child who has left is money the school owes somebody who is not coming
   * back for it.
   */
  status: string;
  /** When money last moved. What the register sorts by. */
  lastMovedAt: string | null;
}

export interface WalletRegister {
  rows: WalletRegisterRow[];
  /** Every open wallet's balance, added up. What the school is holding in total. */
  holding: number;
  /** Of that, how much is waiting on a payout somebody has to sign. */
  claimed: number;
  /**
   * Balances sitting on children who are no longer active.
   *
   * The year-end figure, and the reason this screen has a year-end tab at all:
   * it is the money the school is holding for families who have stopped coming
   * and will not spend it on a fee.
   */
  owedToLeavers: number;
  truncated: boolean;
}

/** PostgREST caps a response at 1000 rows; asking for more is how a register silently shortens. */
const LIMIT = 1000;

export type WalletFilter = 'holding' | 'all' | 'leavers' | 'closed';

/**
 * The register.
 *
 * Defaults to wallets with money on them, because a wallet at zero is a family
 * who used their advance exactly — which is the system working, and not
 * something anybody opens this screen to look at. The other three filters are
 * the three real questions: everything ever opened, what is owed to families
 * who have left, and what has been closed and why.
 */
export async function loadWalletRegister(
  filter: WalletFilter = 'holding',
): Promise<WalletRegister> {
  await requirePage('fees');
  const supabase = await createClient();

  let query = supabase
    .from('student_fee_wallets')
    .select(
      'id, student_id, credited_amount, debited_amount, balance_amount, closed_at, close_reason, updated_at',
      { count: 'exact' },
    )
    .order('updated_at', { ascending: false })
    .limit(LIMIT);

  if (filter === 'closed') {
    query = query.not('closed_at', 'is', null);
  } else if (filter !== 'all') {
    /*
     * Open, and with something on it. `leavers` narrows further once the
     * students are known — the roll status is not on this table, and putting it
     * there would be a copy that goes stale the day a child is struck off.
     */
    query = query.is('closed_at', null).gt('balance_amount', 0);
  }

  const { data, count } = await query;
  const wallets = data ?? [];

  if (wallets.length === 0) {
    return { rows: [], holding: 0, claimed: 0, owedToLeavers: 0, truncated: false };
  }

  const walletIds = wallets.map((row) => row.id);
  const studentIds = wallets.map((row) => row.student_id);

  /*
   * Three reads for the whole register, chunked and paged.
   *
   * Each was already one query rather than one per wallet — a register of four
   * hundred leavers as four hundred round trips is the difference between a
   * screen and a screen nobody opens. What they were not is bounded: `LIMIT`
   * above lets a thousand wallets through, so each id list went into the URL a
   * thousand uuids long, and each answer came back capped at PostgREST's
   * thousand rows whatever was asked for.
   *
   * The entries read is the one where that was wrong rather than merely large.
   * A thousand wallets carry several thousand movements between them, so
   * `lastMoved` below was built from the first thousand of them and every
   * wallet past that showed a blank "last moved" — the column the register
   * sorts the year-end question by. `selectAllIn` cuts the ids into chunks of
   * 200 and pages each chunk to its end.
   */
  const [students, claims, lastLines] = await Promise.all([
    selectAllIn(
      studentIds,
      (chunk) =>
        supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section, status')
          .in('id', chunk),
      { label: 'students/wallet-register' },
    ),
    selectAllIn(
      walletIds,
      (chunk) =>
        supabase
          .from('fee_refunds')
          .select('wallet_id, amount')
          .in('wallet_id', chunk)
          .eq('status', 'pending'),
      { label: 'fee_refunds/wallet-register' },
    ),
    /*
     * Still newest first, and still only the first row per wallet is read.
     * The chunking is of the ID list, so a wallet's movements all land in the
     * same chunk and arrive in the same order they did when this was one
     * query — the first one seen for a wallet is its latest either way.
     */
    selectAllIn(
      walletIds,
      (chunk) =>
        supabase
          .from('student_wallet_entries')
          .select('wallet_id, created_at')
          .in('wallet_id', chunk)
          .order('created_at', { ascending: false }),
      { label: 'student_wallet_entries/wallet-register' },
    ),
  ]);

  const byStudent = new Map(students.map((row) => [row.id, row]));

  const claimedBy = new Map<string, number>();
  for (const claim of claims) {
    if (!claim.wallet_id) continue;
    claimedBy.set(claim.wallet_id, (claimedBy.get(claim.wallet_id) ?? 0) + (Number(claim.amount) || 0));
  }

  // Newest first out of the database, so the first one seen per wallet is the
  // latest. Cheaper than a per-wallet max and it reads the same.
  const lastMoved = new Map<string, string>();
  for (const line of lastLines) {
    if (!lastMoved.has(line.wallet_id)) lastMoved.set(line.wallet_id, line.created_at);
  }

  let rows: WalletRegisterRow[] = wallets.map((row) => {
    const student = byStudent.get(row.student_id);

    return {
      id: row.id,
      studentId: row.student_id,
      credited: Number(row.credited_amount) || 0,
      debited: Number(row.debited_amount) || 0,
      balance: Number(row.balance_amount) || 0,
      claimed: claimedBy.get(row.id) ?? 0,
      closedAt: row.closed_at,
      closeReason: row.close_reason,
      updatedAt: row.updated_at,
      studentName: student
        ? [student.first_name, student.last_name].filter(Boolean).join(' ')
        : 'Removed student',
      admissionNo: student?.admission_no ?? null,
      className: student
        ? [student.class_name, student.section].filter(Boolean).join(' ') || null
        : null,
      status: student?.status ?? 'unknown',
      lastMovedAt: lastMoved.get(row.id) ?? null,
    };
  });

  /*
   * The three totals are taken BEFORE the leavers filter narrows the list, so
   * the tiles keep saying what the school is holding in total while the table
   * below shows the slice being worked through. A screen whose headline figure
   * changed with its filter would make "what do we owe" a question you have to
   * remember to ask in the right tab.
   */
  const open = rows.filter((row) => !row.closedAt);
  const holding = open.reduce((sum, row) => sum + row.balance, 0);
  const claimed = open.reduce((sum, row) => sum + row.claimed, 0);
  const owedToLeavers = open
    .filter((row) => row.status !== 'active' && row.balance > 0)
    .reduce((sum, row) => sum + row.balance, 0);

  if (filter === 'leavers') {
    rows = rows.filter((row) => row.status !== 'active' && row.balance > 0);
  }

  return {
    rows,
    holding,
    claimed,
    owedToLeavers,
    truncated: (count ?? 0) > wallets.length,
  };
}

/** One child's wallet, and every line ever written against it. */
export interface WalletPassbook {
  wallet: StudentWallet;
  studentName: string;
  admissionNo: string | null;
  className: string | null;
  status: string;
  lines: WalletLine[];
  /** Vouchers raised against it and still waiting to be signed for. */
  waiting: { id: string; refundNo: string | null; amount: number; reason: string }[];
  truncated: boolean;
}

/**
 * The passbook.
 *
 * Returns null rather than an empty passbook when the child has no wallet: the
 * two are different states and the screen says different things about them.
 * "No wallet" is an invitation to take a deposit; "an empty passbook" would be
 * a page saying nothing happened to something that does not exist.
 */
export async function loadWalletPassbook(studentId: string): Promise<WalletPassbook | null> {
  await requirePage('fees');
  const supabase = await createClient();

  const { data: wallet } = await supabase
    .from('student_fee_wallets')
    .select(
      'id, student_id, credited_amount, debited_amount, balance_amount, closed_at, close_reason, updated_at',
    )
    .eq('student_id', studentId)
    .maybeSingle();

  if (!wallet) return null;

  const [{ data: student }, { data: entries, count }, { data: waiting }] = await Promise.all([
    supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section, status')
      .eq('id', studentId)
      .maybeSingle(),
    supabase
      .from('student_wallet_entries')
      .select(
        'id, direction, kind, amount, note, created_at, created_by, receipt_id, refund_id, reverses_id, academic_session_id',
        { count: 'exact' },
      )
      .eq('wallet_id', wallet.id)
      .order('created_at', { ascending: false })
      .limit(LIMIT),
    supabase
      .from('fee_refunds')
      .select('id, refund_no, amount, reason')
      .eq('wallet_id', wallet.id)
      .eq('status', 'pending')
      .order('requested_at', { ascending: false }),
  ]);

  const rows = entries ?? [];

  /*
   * The documents each line cites, and the people who wrote them, in three
   * queries rather than three per line. A passbook with fifty movements on it
   * is a normal one for a family with three children and a bus pass.
   */
  const receiptIds = [...new Set(rows.map((row) => row.receipt_id).filter(Boolean))] as string[];
  const refundIds = [...new Set(rows.map((row) => row.refund_id).filter(Boolean))] as string[];
  const actorIds = [...new Set(rows.map((row) => row.created_by).filter(Boolean))] as string[];
  const sessionIds = [
    ...new Set(rows.map((row) => row.academic_session_id).filter(Boolean)),
  ] as string[];

  /*
   * Chunked, because the lists they are built from are not short. A passbook
   * reads up to `LIMIT` movements, so a long-standing wallet can cite several
   * hundred receipts — and `.in()` puts every one of those ids in the URL.
   * `selectAllIn` returns the rows themselves rather than `{ data }`, and it
   * issues nothing at all for an empty list, which is what the `length` guards
   * these replaced were for.
   *
   * All four feed a lookup map, so the order rows come back in never mattered
   * here and does not now.
   */
  const [receipts, refunds, actors, sessions] = await Promise.all([
    selectAllIn(
      receiptIds,
      (chunk) => supabase.from('fee_receipts').select('id, receipt_no').in('id', chunk),
      { label: 'fee_receipts/wallet-passbook' },
    ),
    selectAllIn(
      refundIds,
      (chunk) => supabase.from('fee_refunds').select('id, refund_no').in('id', chunk),
      { label: 'fee_refunds/wallet-passbook' },
    ),
    selectAllIn(
      actorIds,
      (chunk) => supabase.from('profiles').select('id, full_name, email').in('id', chunk),
      { label: 'profiles/wallet-passbook' },
    ),
    selectAllIn(
      sessionIds,
      (chunk) => supabase.from('academic_sessions').select('id, name').in('id', chunk),
      { label: 'academic_sessions/wallet-passbook' },
    ),
  ]);

  const receiptNo = new Map(receipts.map((row) => [row.id, row.receipt_no]));
  const refundNo = new Map(refunds.map((row) => [row.id, row.refund_no]));
  const actorName = new Map(
    actors.map((row) => [row.id, row.full_name ?? row.email ?? 'Unknown']),
  );
  const sessionName = new Map(sessions.map((row) => [row.id, row.name]));

  // Which lines have already been undone, so the passbook can rule them through
  // rather than leaving a reader to match reversals up by amount and date.
  const reversed = new Set(rows.map((row) => row.reverses_id).filter(Boolean) as string[]);

  const lines = withRunningBalance(
    rows.map((row) => ({
      id: row.id,
      direction: row.direction as WalletDirection,
      kind: row.kind as WalletEntryKind,
      amount: Number(row.amount) || 0,
      at: row.created_at,
      note: row.note,
      byName: row.created_by ? (actorName.get(row.created_by) ?? null) : null,
      receiptId: row.receipt_id,
      receiptNo: row.receipt_id ? (receiptNo.get(row.receipt_id) ?? null) : null,
      refundId: row.refund_id,
      refundNo: row.refund_id ? (refundNo.get(row.refund_id) ?? null) : null,
      reversed: reversed.has(row.id),
      sessionName: row.academic_session_id
        ? (sessionName.get(row.academic_session_id) ?? null)
        : null,
    })),
  );

  const claimed = (waiting ?? []).reduce((sum, row) => sum + (Number(row.amount) || 0), 0);

  return {
    wallet: {
      id: wallet.id,
      studentId: wallet.student_id,
      credited: Number(wallet.credited_amount) || 0,
      debited: Number(wallet.debited_amount) || 0,
      balance: Number(wallet.balance_amount) || 0,
      claimed,
      closedAt: wallet.closed_at,
      closeReason: wallet.close_reason,
      updatedAt: wallet.updated_at,
    },
    studentName: student
      ? [student.first_name, student.last_name].filter(Boolean).join(' ')
      : 'Removed student',
    admissionNo: student?.admission_no ?? null,
    className: student
      ? [student.class_name, student.section].filter(Boolean).join(' ') || null
      : null,
    status: student?.status ?? 'unknown',
    lines,
    waiting: (waiting ?? []).map((row) => ({
      id: row.id,
      refundNo: row.refund_no,
      amount: Number(row.amount) || 0,
      reason: row.reason,
    })),
    truncated: (count ?? 0) > rows.length,
  };
}

/**
 * The balance for one student, for the counter.
 *
 * Deliberately the thinnest read in this file: it runs on every visit to a
 * payment screen, for every family, and nearly all of them have no wallet at
 * all. Two queries and no joins, returning null the moment the first one
 * misses.
 */
export async function loadStudentWallet(studentId: string): Promise<StudentWallet | null> {
  const supabase = await createClient();

  const { data: row } = await supabase
    .from('student_fee_wallets')
    .select(
      'id, student_id, credited_amount, debited_amount, balance_amount, closed_at, close_reason, updated_at',
    )
    .eq('student_id', studentId)
    .maybeSingle();

  if (!row) return null;

  const { data: claims } = await supabase
    .from('fee_refunds')
    .select('amount')
    .eq('wallet_id', row.id)
    .eq('status', 'pending');

  return {
    id: row.id,
    studentId: row.student_id,
    credited: Number(row.credited_amount) || 0,
    debited: Number(row.debited_amount) || 0,
    balance: Number(row.balance_amount) || 0,
    claimed: (claims ?? []).reduce((sum, claim) => sum + (Number(claim.amount) || 0), 0),
    closedAt: row.closed_at,
    closeReason: row.close_reason,
    updatedAt: row.updated_at,
  };
}
