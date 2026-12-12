import 'server-only';

import { createClient } from '@/lib/supabase/server';

/** One line of a receipt, as much of it as the mapping cares about. */
export interface MappedLine {
  feeTypeId: string;
  installmentId: string | null;
}

export type BankVerdict =
  /** No mapping covers these lines — the clerk's choice stands. */
  | { ok: true; bankAccountId: null }
  /** Exactly one account is mapped. It is what the receipt must be settled into. */
  | { ok: true; bankAccountId: string }
  /** The lines are mapped to different accounts and cannot share one receipt. */
  | { ok: false; reason: string };

/**
 * The account a counter receipt must be settled into, if the school has said.
 *
 * ── Why the counter is bound by the mapping at all ─────────────────────────
 * Because otherwise the mapping is decoration for most of the schools running
 * this system. Online routing binds the gateway, but a school that takes cash
 * and cheques at a desk never goes through a gateway — and it is exactly that
 * school which needs "transport money belongs in the transport account" to be
 * true of what the clerk records. A rule that only holds for a payment method
 * the school does not use is not a rule.
 *
 * ── Why a contradiction is refused rather than corrected ───────────────────
 * Silently rewriting the clerk's choice would be worse than either alternative:
 * the receipt would name an account the person who raised it did not pick, and
 * they would find out at reconciliation. A blank is filled, because a blank is
 * not a choice; a contradiction is refused and names both accounts, because
 * that is a disagreement between the clerk and the school's own configuration
 * and only a person can settle it.
 *
 * ── Why two mapped accounts on one receipt is refused ──────────────────────
 * A receipt carries ONE `bank_account_id`. A payment settling tuition and
 * hostel, mapped to two accounts, has no honest answer — picking either files
 * half the money against the wrong account, which is the precise failure the
 * mapping exists to prevent. Two receipts is the answer, and the message says
 * so.
 */
export async function bankForReceipt(
  schoolId: string,
  sessionId: string | null,
  classId: string | null,
  lines: MappedLine[],
): Promise<BankVerdict> {
  if (!sessionId || lines.length === 0) return { ok: true, bankAccountId: null };

  const supabase = await createClient();

  // Deduped: a receipt settling four instalments of one head asks the resolver
  // one question, not four.
  const asked = new Map<string, MappedLine>();
  for (const line of lines) {
    asked.set(`${line.feeTypeId}|${line.installmentId ?? ''}`, line);
  }

  const resolved = await Promise.all(
    [...asked.values()].map(async (line) => {
      const { data } = await supabase.rpc('resolve_payment_route', {
        p_school_id: schoolId,
        p_session_id: sessionId,
        p_class_id: classId,
        p_fee_type: line.feeTypeId,
        p_installment: line.installmentId,
      });
      const hit = (Array.isArray(data) ? data[0] : null) as { bank_account_id: string | null } | null;
      return { line, bank: hit?.bank_account_id ?? null };
    }),
  );

  const banks = [...new Set(resolved.map((row) => row.bank).filter((id): id is string => !!id))];

  if (banks.length === 0) return { ok: true, bankAccountId: null };
  if (banks.length === 1) return { ok: true, bankAccountId: banks[0] };

  // Named, not counted. "These heads bank differently" sends a clerk to the
  // mapping screen; "two accounts matched" sends them to support.
  const [{ data: heads }, { data: accounts }] = await Promise.all([
    supabase
      .from('fee_types')
      .select('id, name')
      .in('id', [...new Set(resolved.map((row) => row.line.feeTypeId))]),
    supabase.from('bank_accounts').select('id, name').in('id', banks),
  ]);

  const headName = new Map((heads ?? []).map((row) => [row.id, row.name]));
  const accountName = new Map((accounts ?? []).map((row) => [row.id, row.name]));

  const byBank = new Map<string, Set<string>>();
  for (const row of resolved) {
    if (!row.bank) continue;
    const names = byBank.get(row.bank) ?? new Set<string>();
    names.add(headName.get(row.line.feeTypeId) ?? 'a fee head');
    byBank.set(row.bank, names);
  }

  return {
    ok: false,
    reason:
      'These heads are mapped to different bank accounts and cannot go on one receipt: ' +
      [...byBank.entries()]
        .map(([bank, names]) => `${[...names].join(', ')} → ${accountName.get(bank) ?? 'an account'}`)
        .join(' | ') +
      '. Take them as separate receipts, or map them to one account under Fees → Banking.',
  };
}
