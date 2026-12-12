import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import type { BankAccountRow, FeePaymentRouteRow } from '@/types/database';

import type {
  BankAccount,
  BankRoute,
  Destination,
  Gateway,
  Instalment,
  Named,
} from './bank-routing';
import { inFeeYear } from './year-scope';

/**
 * Everything the banking screen reads, in one pass.
 *
 * ── Why the accounts and the mapping are loaded together ───────────────────
 * They used to be two pages — Banking listed the accounts, Payment routing said
 * which fees went into them — and the split made both unanswerable. "Is this
 * account still used?" is a routing question asked while looking at the account
 * list; "where does transport money go?" is an account question asked while
 * looking at the rules. Neither screen could answer its own reader's next
 * question, so both were read with the other open in a second tab.
 *
 * One load, one screen, one answer.
 */
export interface BankingBoard {
  sessionId: string | null;
  accounts: BankAccountRow[];
  /** The subset the mapping cares about, as the pure module wants it. */
  mappable: BankAccount[];
  gateways: Gateway[];
  /**
   * The linked accounts each bank settles through — see migration 0310.
   *
   * Empty for a school running none, which is most of them. Loaded here so the
   * audit can report the one fault the mapping table cannot show: a bank that is
   * mapped correctly and still cannot receive money, because the destination
   * attached to it in the master console is off or not yet activated.
   */
  destinations: Destination[];
  routes: BankRoute[];
  classes: Named[];
  heads: Named[];
  instalments: Instalment[];
}

export async function loadBankingBoard(): Promise<BankingBoard> {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const [
    { data: accountData },
    { data: gatewayData },
    { data: routeData },
    { data: classData },
    { data: headData },
    { data: instalmentData },
    { data: destinationData },
  ] = await Promise.all([
    supabase.from('bank_accounts').select('*').order('name'),
    /*
     * Through the definer function, not the table — see 0130.
     *
     * `payment_gateways` answers to `integrations` because it holds API
     * secrets, and this screen answers to `fees`. Reading the table directly
     * returns nothing for a bursar, and the screen would then report that a
     * school running two merchant accounts has none.
     */
    supabase.rpc('payment_gateway_options'),
    sessionId
      ? supabase
          .from('fee_payment_routes')
          .select('*')
          .eq('academic_session_id', sessionId)
          .is('archived_at', null)
          .order('sort_order')
      : Promise.resolve({ data: null }),
    sessionId
      ? supabase
          .from('classes')
          .select('id, name')
          .eq('academic_session_id', sessionId)
          .order('name')
      : Promise.resolve({ data: null }),
    inFeeYear(supabase.from('fee_types').select('id, name').is('archived_at', null), sessionId)
      .order('sort_order')
      .order('name'),
    /*
     * Instalments carry their plan's name.
     *
     * Two schedules may both call their first instalment "Term 1", and a picker
     * offering "Term 1" twice is a coin toss over where money goes. Scoped to
     * the session through the schedule, so last year's plans are not offered.
     *
     * ── Why a retired plan's instalments are still loaded ──────────────────
     * Because a live rule may point at one. Filtering them out does not retire
     * the rule, it just stops the screen being able to name what the rule
     * covers — and an unnamed scope renders as "Any", which is the opposite of
     * what the rule does. They are loaded and marked instead, so the table can
     * say what a rule binds to and the picker can warn before a new rule is
     * hung off a plan nobody bills on.
     */
    sessionId
      ? supabase
          .from('fee_schedule_installments')
          .select('id, name, seq, fee_schedules!inner(name, academic_session_id, archived_at)')
          .eq('fee_schedules.academic_session_id', sessionId)
          .order('seq')
      : Promise.resolve({ data: null }),
    /*
     * Through the definer function, like the gateways above and for the same
     * reason: `payment_linked_accounts` is operator-owned by RLS (0310), and a
     * bursar reading the table directly would get an empty list on a school that
     * has four. It returns no credentials — the gateway-side account id is an
     * identifier that appears in the school's own settlement report.
     */
    supabase.rpc('payment_linked_account_options'),
  ]);

  const accounts = (accountData ?? []) as BankAccountRow[];

  const gateways: Gateway[] = (
    (gatewayData ?? []) as {
      id: string;
      name: string;
      provider: string;
      is_active: boolean;
      bank_account_id: string | null;
    }[]
  ).map((row) => ({
    id: row.id,
    name: row.name,
    provider: row.provider,
    isActive: row.is_active,
    bankAccountId: row.bank_account_id,
  }));

  const destinations: Destination[] = (
    (destinationData ?? []) as {
      id: string;
      gateway_id: string;
      bank_account_id: string;
      name: string;
      status: 'pending' | 'active' | 'suspended';
      is_active: boolean;
    }[]
  ).map((row) => ({
    id: row.id,
    gatewayId: row.gateway_id,
    bankAccountId: row.bank_account_id,
    name: row.name,
    status: row.status,
    isActive: row.is_active,
  }));

  const routes: BankRoute[] = ((routeData ?? []) as FeePaymentRouteRow[]).map((row) => ({
    id: row.id,
    classId: row.class_id,
    feeTypeId: row.fee_type_id,
    installmentId: row.installment_id,
    gatewayId: row.gateway_id,
    bankAccountId: row.bank_account_id,
    sortOrder: row.sort_order,
    note: row.note,
    createdAt: row.created_at,
  }));

  const instalments: Instalment[] = (
    (instalmentData ?? []) as unknown as {
      id: string;
      name: string;
      seq: number;
      fee_schedules:
        | { name: string; archived_at: string | null }
        | { name: string; archived_at: string | null }[];
    }[]
  ).map((row) => {
    // PostgREST returns an embedded to-one as an object, but types it as an
    // array often enough that both are handled rather than asserted.
    const plan = Array.isArray(row.fee_schedules) ? row.fee_schedules[0] : row.fee_schedules;
    return {
      id: row.id,
      name: row.name,
      seq: row.seq,
      planName: plan?.name ?? 'Plan',
      planArchived: plan?.archived_at != null,
    };
  });

  return {
    sessionId,
    accounts,
    mappable: accounts.map((row) => ({
      id: row.id,
      name: row.name,
      isDefault: row.is_default,
      isActive: row.is_active,
      archivedAt: row.archived_at,
    })),
    gateways,
    destinations,
    routes,
    classes: (classData ?? []) as Named[],
    heads: (headData ?? []) as Named[],
    instalments,
  };
}
