import 'server-only';

import type { PooledInstrument } from '@/features/fees/instrument-pool';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';

/**
 * The cheques the school is holding money on — the read half of 0279.
 *
 * ── What "open" means ──────────────────────────────────────────────────────
 * Not closed, and with something left. Both halves matter and neither implies
 * the other: a cheque fully drawn down is not offered because there is nothing
 * to draw, and a cheque with a ₹200 residue somebody has closed is not offered
 * because the school has said it will not be spent. Anything the picker keeps
 * showing that cannot actually be used is the fastest way to make a clerk stop
 * reading the picker.
 *
 * ── Why the whole school and not this student's family ─────────────────────
 * Because the counter cannot know what a family is. Siblings are linked in some
 * schools and not in others; a grandparent pays for two unrelated children; a
 * company writes one cheque for eleven staff children. Narrowing the list to a
 * guess would hide exactly the cheque the clerk is holding, and the list is
 * small — a school has a handful of live pooled cheques at a time, because a
 * pooled cheque exists only between the first child and the last.
 *
 * ── Why the names are read ─────────────────────────────────────────────────
 * "RECO0007 · Cheque 004417 · HDFC" is not enough to recognise a cheque at a
 * window; "…already used for Aarav and Diya Kumar" is. The clerk taking the
 * second child is usually not the clerk who took the first, and the one fact
 * they can check against the parent in front of them is who it has been spent
 * on.
 */

/** Beyond this the picker stops being a picker. Newest first — a pool is short-lived. */
const MAX_OPEN = 60;

export async function loadOpenInstruments(schoolId: string): Promise<PooledInstrument[]> {
  const supabase = await createClient();

  const { data: rows } = await supabase
    .from('fee_instruments')
    // One literal, not a concatenation: PostgREST's types are derived from the
    // string itself, and a joined one degrades every column to `unknown`.
    .select(
      'id, reco_no, payment_mode, reference_no, instrument_date, instrument_bank, bank_account_id, amount, utilised_amount, balance_amount, remark, created_at',
    )
    .eq('school_id', schoolId)
    .is('closed_at', null)
    .gt('balance_amount', 0)
    .order('created_at', { ascending: false })
    .limit(MAX_OPEN);

  if (!rows || rows.length === 0) return [];

  const ids = rows.map((row) => row.id);
  const accountIds = [...new Set(rows.map((row) => row.bank_account_id).filter(Boolean))] as string[];

  /*
   * Flat queries rather than embeds. `Relationships` is empty on every table in
   * this project's database contract, so a PostgREST embed is untyped here — and
   * a list this short is cheaper asked flat in any case. Each is keyed by id, so
   * none of them can change the number of instruments shown.
   */
  const [{ data: accounts }, { data: receipts }] = await Promise.all([
    accountIds.length > 0
      ? supabase.from('bank_accounts').select('id, name').in('id', accountIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    supabase
      .from('fee_receipts')
      .select('instrument_id, student_id')
      .in('instrument_id', ids)
      // Cancelled and bounced receipts are not money the cheque has been spent
      // on, and listing their children would tell the clerk the cheque had been
      // used for somebody it has not.
      .is('deleted_at', null),
  ]);

  const accountName = new Map((accounts ?? []).map((row) => [row.id, row.name]));

  const studentIds = [
    ...new Set((receipts ?? []).map((row) => row.student_id).filter(Boolean)),
  ] as string[];

  const { data: children } =
    studentIds.length > 0
      ? await supabase.from('students').select('id, first_name, last_name').in('id', studentIds)
      : { data: [] as { id: string; first_name: string; last_name: string | null }[] };

  const childName = new Map(
    (children ?? []).map((row) => [row.id, fullName(row.first_name, row.last_name)]),
  );

  const spentOn = new Map<string, string[]>();
  for (const row of receipts ?? []) {
    const name = row.student_id ? childName.get(row.student_id) : null;
    if (!row.instrument_id || !name) continue;
    const names = spentOn.get(row.instrument_id) ?? [];
    // The same child paying twice off one cheque is one name in the line, not
    // two: the list answers "who has this been used for", not "how many times".
    if (!names.includes(name)) names.push(name);
    spentOn.set(row.instrument_id, names);
  }

  return rows.map((row) => ({
    id: row.id,
    recoNo: row.reco_no,
    mode: row.payment_mode,
    referenceNo: row.reference_no,
    instrumentDate: row.instrument_date,
    instrumentBank: row.instrument_bank,
    bankAccountId: row.bank_account_id,
    bankAccountName: row.bank_account_id ? (accountName.get(row.bank_account_id) ?? null) : null,
    amount: Number(row.amount),
    utilised: Number(row.utilised_amount),
    balance: Number(row.balance_amount),
    remark: row.remark,
    takenFrom: spentOn.get(row.id) ?? [],
    createdAt: row.created_at,
  }));
}
