import 'server-only';

import { cashfree } from '@/lib/payments/cashfree';
import { razorpay } from '@/lib/payments/razorpay';
import { GatewayError, type GatewayConfig, type PaymentAdapter } from '@/lib/payments/types';
import { createAdminClient } from '@/lib/supabase/server';
import type { Json } from '@/types/database';

/**
 * Which gateway a given school uses, and the credentials for it.
 *
 * Every school configures its own — that is the whole point of keeping this in
 * `school_integrations` rather than in the environment. One school on Razorpay
 * and the next on Cashfree is a row difference, not a deployment.
 *
 * ── Why the service role ────────────────────────────────────────────────────
 * Same reasoning as the messaging module. `school_integrations` is admin-only
 * by RLS because it holds API secrets, but the people who need payment to work
 * are a clerk raising an order and a webhook with no session at all. So the
 * credentials are read in the Node process and never leave it: no action
 * returns them, no prop carries them, and the browser is given only what a
 * checkout widget needs.
 *
 * Every function here is called from a route or an action that has ALREADY
 * decided who may do this. Nothing in this file re-checks, because it cannot
 * see who is asking — do not export something from here that takes a school id
 * straight off a request body.
 */

const ADAPTERS: Record<string, PaymentAdapter> = {
  razorpay,
  cashfree,
};

/**
 * The adapters that exist, as against the providers the settings screen offers.
 *
 * A school can save Cashfree credentials today and will be told plainly that
 * nothing can charge them yet. That is better than hiding the option — the
 * settings list is what a school uses to tell us what they want — and far
 * better than a half-adapter that fails at the counter.
 */
export function adapterFor(provider: string): PaymentAdapter | null {
  return ADAPTERS[provider] ?? null;
}

export function implementedProviders(): string[] {
  return Object.keys(ADAPTERS);
}

function text(bag: Record<string, Json | undefined>, key: string): string | null {
  const value = bag[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export interface ResolvedGateway {
  adapter: PaymentAdapter;
  config: GatewayConfig;
  /**
   * The `payment_gateways` row this came from, stamped onto the order.
   *
   * Null only for a school still on the pre-0130 `school_integrations` row that
   * the migration could not carry across. `provider` alone stopped being enough
   * to identify credentials the moment a school could run two accounts on the
   * same provider.
   */
  gatewayId: string | null;
  /** Where the routing says this money should land. Recorded on the order. */
  bankAccountId: string | null;
  /**
   * The linked account that bank settles into, when the school runs any.
   *
   * Null means the money settles into the merchant account itself — which is
   * correct for a school with no linked accounts, and is the behaviour that
   * existed before 0310. It is NOT a silent fallback for a bank that HAS a
   * destination configured: an unusable one is refused, because settling into
   * the merchant account would contradict a mapping the school wrote down.
   */
  linkedAccount: ResolvedLinkedAccount | null;
}

/** One settlement destination, as much of it as an adapter needs. */
export interface ResolvedLinkedAccount {
  id: string;
  /** The gateway's own id, sent verbatim in the split instruction. */
  providerAccountId: string;
  /** What the school calls it. For the audit trail and for error messages. */
  name: string;
}

interface GatewayRow {
  id: string;
  provider: string;
  config: Record<string, Json | undefined>;
  secrets: Record<string, Json | undefined>;
  bank_account_id: string | null;
}

/** A Razorpay account id, as the partner dashboard shows it. */
export const RAZORPAY_ACCOUNT_ID = /^acc_[A-Za-z0-9]{6,32}$/;

/** SchoolRadar's partner key, from `platform_integrations` (0721). */
interface PartnerKey {
  keyId: string;
  keySecret: string;
  webhookSecret: string | null;
  mode: 'test' | 'live';
}

function isPartnerRow(row: GatewayRow): boolean {
  return text(row.config, 'connection') === 'partner';
}

/**
 * The partner key, but only when one of these rows needs it.
 *
 * Read with the service role, like every other secret here, and never
 * returned past the adapter. Null when it is not entered or switched off,
 * which `credentialsFrom` turns into a sentence naming where to fix it.
 */
async function partnerKeyFor(rows: GatewayRow[]): Promise<PartnerKey | null> {
  if (!rows.some(isPartnerRow)) return null;

  const { data } = await createAdminClient()
    .from('platform_integrations')
    .select('is_enabled, config, secrets')
    .eq('kind', 'payment_partner')
    .maybeSingle();

  if (!data?.is_enabled) return null;
  const config = (data.config ?? {}) as Record<string, Json | undefined>;
  const secrets = (data.secrets ?? {}) as Record<string, Json | undefined>;
  const keyId = text(config, 'key_id');
  const keySecret = text(secrets, 'key_secret');
  if (!keyId || !keySecret) return null;

  return {
    keyId,
    keySecret,
    webhookSecret: text(secrets, 'webhook_secret'),
    mode: text(config, 'mode') === 'test' ? 'test' : 'live',
  };
}

/**
 * Turn a stored row into credentials, or say precisely what is missing.
 *
 * Returns a sentence rather than throwing, because every one of these failures
 * is a setup step somebody has to go and do, and "payment is not available"
 * sends them to the wrong person.
 */
function credentialsFrom(
  row: GatewayRow,
  bankAccountId: string | null,
  partner: PartnerKey | null,
): { ok: true; gateway: ResolvedGateway } | { ok: false; reason: string } {
  const adapter = adapterFor(row.provider);
  if (!adapter) {
    return {
      ok: false,
      reason: `${row.provider} is configured, but nothing can charge through it yet — only ${implementedProviders().join(', ')} is wired up.`,
    };
  }

  const mode = text(row.config, 'mode') === 'live' ? 'live' : 'test';

  /*
   * Partner-connected: SchoolRadar's partner key, acting on the school's own
   * account. Every refusal here is deliberate, because each one is a way for
   * the partner key to be sent WITHOUT a school account, and that request
   * would succeed — into SchoolRadar's account instead of the school's.
   */
  if (isPartnerRow(row)) {
    if (row.provider !== 'razorpay') {
      return { ok: false, reason: 'The SchoolRadar partner key is for Razorpay accounts only.' };
    }
    const accountId = text(row.config, 'account_id');
    if (!accountId || !RAZORPAY_ACCOUNT_ID.test(accountId)) {
      return {
        ok: false,
        reason: 'This account uses the SchoolRadar partner key but has no Razorpay account id (acc_…).',
      };
    }
    if (!partner) {
      return {
        ok: false,
        reason:
          'This account uses the SchoolRadar partner key, which is not set up or switched on — Master → Integrations → Razorpay partner key.',
      };
    }
    if (partner.mode !== mode) {
      return {
        ok: false,
        reason: `This account is in ${mode} mode but the SchoolRadar partner key is a ${partner.mode} key.`,
      };
    }
    return {
      ok: true,
      gateway: {
        adapter,
        gatewayId: row.id,
        bankAccountId: bankAccountId ?? row.bank_account_id,
        linkedAccount: null,
        config: {
          provider: row.provider,
          mode,
          keyId: partner.keyId,
          keySecret: partner.keySecret,
          // A webhook registered on the school's own dashboard has its own
          // secret; one registered once in the partner dashboard has the
          // partner's. The account's own wins where both exist.
          webhookSecret: text(row.secrets, 'webhook_secret') ?? partner.webhookSecret,
          displayName: text(row.config, 'display_name'),
          accountId,
        },
      },
    };
  }

  const keyId = text(row.config, 'key_id');
  const keySecret = text(row.secrets, 'key_secret');
  if (!keyId || !keySecret) {
    return { ok: false, reason: 'The gateway is missing its key ID or secret.' };
  }

  return {
    ok: true,
    gateway: {
      adapter,
      gatewayId: row.id,
      bankAccountId: bankAccountId ?? row.bank_account_id,
      // Attached separately, by `attachLinkedAccount`. Null here rather than
      // undefined so a caller that forgets to attach gets "settles into the
      // merchant account", which is the safe reading and the old behaviour.
      linkedAccount: null,
      config: {
        provider: row.provider,
        mode,
        keyId,
        keySecret,
        webhookSecret: text(row.secrets, 'webhook_secret'),
        displayName: text(row.config, 'display_name'),
        accountId: null,
      },
    },
  };
}

/** One billable line, as much of it as routing cares about. */
export interface RoutableLine {
  feeTypeId: string;
  installmentId: string | null;
  label: string;
}

/**
 * Which gateway a school uses when nothing more specific is known.
 *
 * The lowest `sort_order` live account. Used by the payment-link page, which
 * has an order in hand and only needs the publishable key, and as the fallback
 * when no route matches.
 */
export async function resolveGateway(
  schoolId: string,
): Promise<{ ok: true; gateway: ResolvedGateway } | { ok: false; reason: string }> {
  const supabase = createAdminClient();

  const { data } = await supabase
    .from('payment_gateways')
    .select('id, provider, config, secrets, bank_account_id')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .is('archived_at', null)
    .order('sort_order')
    .order('created_at')
    .limit(1)
    .maybeSingle();

  if (!data) {
    return {
      ok: false,
      reason: 'No payment gateway is switched on — add one under Settings → Payment gateways.',
    };
  }

  const gatewayRow = data as unknown as GatewayRow;
  return credentialsFrom(gatewayRow, null, await partnerKeyFor([gatewayRow]));
}

/**
 * Which gateway takes THIS payment, given what it settles.
 *
 * ── Why one order cannot span two gateways ─────────────────────────────────
 * A gateway order is one transaction against one merchant account, and the
 * money it collects settles into one bank. So when a parent pays tuition and
 * transport together, and the school has routed those to different accounts,
 * there is no honest answer: the payment has to go somewhere, and picking
 * either one silently puts half the money in the wrong bank — which is the
 * exact problem multiple gateways were configured to solve.
 *
 * This refuses, and names the heads that disagree. The parent pays twice, which
 * is a mild annoyance, rather than the school reconciling a mixed settlement by
 * hand every month, which is the thing they were doing before.
 *
 * ── Why an unmatched line is not an error ──────────────────────────────────
 * A line with no route falls to the school's default account, so a school that
 * has configured nothing keeps working exactly as it did before 0130. Only a
 * genuine disagreement between two CONFIGURED routes is refused.
 */
export async function resolveGatewayForLines(
  schoolId: string,
  sessionId: string | null,
  classId: string | null,
  lines: RoutableLine[],
): Promise<{ ok: true; gateway: ResolvedGateway } | { ok: false; reason: string }> {
  const merchant = await resolveMerchantForLines(schoolId, sessionId, classId, lines);
  if (!merchant.ok) return merchant;
  return attachLinkedAccount(merchant.gateway);
}

/**
 * The merchant account and the bank, before the destination is looked up.
 *
 * Split out from `resolveGatewayForLines` so that every one of its four exits —
 * no session, no matched route, bank-only routes, and a routed gateway — passes
 * through `attachLinkedAccount` on the way out. Doing it at each `return` was
 * the first version and it was wrong within a day: the "no route matched" exit
 * was missed, so a school whose DEFAULT bank had a linked account settled that
 * money into the merchant account instead, which is exactly the failure this
 * whole path exists to prevent and the hardest one to notice.
 */
async function resolveMerchantForLines(
  schoolId: string,
  sessionId: string | null,
  classId: string | null,
  lines: RoutableLine[],
): Promise<{ ok: true; gateway: ResolvedGateway } | { ok: false; reason: string }> {
  if (!sessionId || lines.length === 0) return resolveGateway(schoolId);

  const supabase = createAdminClient();

  // Resolved line by line rather than once for the set: two lines of the same
  // head can still differ when a route names an instalment.
  const routed = await Promise.all(
    lines.map(async (line) => {
      const { data } = await supabase.rpc('resolve_payment_route', {
        p_school_id: schoolId,
        p_session_id: sessionId,
        p_class_id: classId,
        p_fee_type: line.feeTypeId,
        p_installment: line.installmentId,
      });

      const hit = Array.isArray(data) ? data[0] : null;
      return { line, hit: hit ?? null };
    }),
  );

  const matched = routed.filter((entry) => entry.hit !== null);
  if (matched.length === 0) return resolveGateway(schoolId);

  /*
   * A route may name no gateway at all since 0268 — it is a decision about a
   * bank, not about a merchant account. Those lines have no opinion on which
   * gateway takes the money, so they are left out of the disagreement test and
   * ride along with whatever the others chose (or with the school default when
   * every matched line is bank-only).
   */
  const gatewayIds = [
    ...new Set(
      matched
        .map((entry) => entry.hit!.gateway_id)
        .filter((id): id is string => id !== null && id !== undefined),
    ),
  ];

  if (gatewayIds.length > 1) {
    // Named, not counted. "These heads route differently" sends the clerk to
    // the routing screen; "two gateways matched" sends them to support.
    const byGateway = new Map<string, string[]>();
    for (const entry of matched) {
      // Bank-only lines named no gateway, so they are not part of THIS
      // disagreement and must not be listed as if they had taken a side.
      const id = entry.hit!.gateway_id;
      if (!id) continue;
      byGateway.set(id, [...(byGateway.get(id) ?? []), entry.line.label]);
    }

    return {
      ok: false,
      reason:
        'These heads are routed to different payment accounts and cannot be paid in one transaction: ' +
        [...byGateway.values()].map((labels) => labels.join(', ')).join(' | ') +
        '. Collect them separately, or change the mapping under Fees → Banking.',
    };
  }

  /*
   * ── Why two banks is refused, and is not a smaller problem than two gateways ─
   *
   * This used to take `banks[0]` — whichever matched route the loop happened to
   * see first — and that is the same bug the gateway check above exists to
   * prevent, one level down. One gateway order settles into ONE bank account. A
   * parent paying tuition and hostel together, where the school has mapped those
   * to two accounts through the same merchant account, produced an order whose
   * bank was decided by array order: half the money landed in the wrong place
   * and the receipt named an account the school had not chosen for it.
   *
   * So a disagreement about the BANK refuses exactly as a disagreement about the
   * gateway does, and names the heads. That is what makes "it settles into the
   * mapped account" a guarantee rather than a hope — the only two outcomes are
   * the mapped account, or a refusal saying why.
   *
   * Unrouted lines still ride along: they have no opinion, and the school HAS
   * said where the routed money goes.
   */
  const banks = [
    ...new Set(
      matched
        .map((entry) => entry.hit!.bank_account_id)
        .filter((id): id is string => id !== null && id !== undefined),
    ),
  ];

  if (banks.length > 1) {
    const byBank = new Map<string, string[]>();
    for (const entry of matched) {
      const bank = entry.hit!.bank_account_id;
      if (!bank) continue;
      byBank.set(bank, [...(byBank.get(bank) ?? []), entry.line.label]);
    }

    return {
      ok: false,
      reason:
        'These heads are mapped to different bank accounts and cannot be paid in one transaction: ' +
        [...byBank.values()].map((labels) => labels.join(', ')).join(' | ') +
        '. Collect them separately, or map them to one account under Fees → Banking.',
    };
  }

  /*
   * Every matched line was bank-only. There is no routed gateway to use, so the
   * school's default merchant account carries the transaction — but the bank the
   * mapping named is what the order is stamped with, which is the decision the
   * school actually took.
   */
  if (gatewayIds.length === 0) {
    const fallback = await resolveGateway(schoolId);
    if (!fallback.ok) return fallback;
    return {
      ok: true,
      gateway: { ...fallback.gateway, bankAccountId: banks[0] ?? fallback.gateway.bankAccountId },
    };
  }

  const { data: row } = await supabase
    .from('payment_gateways')
    .select('id, provider, config, secrets, bank_account_id')
    .eq('id', gatewayIds[0])
    .maybeSingle();

  if (!row) {
    return { ok: false, reason: 'The gateway this fee is routed to no longer exists.' };
  }

  const gatewayRow = row as unknown as GatewayRow;
  return credentialsFrom(gatewayRow, banks[0] ?? null, await partnerKeyFor([gatewayRow]));
}

/**
 * Where the routed bank actually settles, and whether it can.
 *
 * ── The join, and why it is the whole feature ──────────────────────────────
 * The school said "transport money belongs in the Transport A/C" on its own
 * screen, in its own vocabulary, without ever seeing a credential. The operator
 * said "the Transport A/C is linked account acc_Txxx under this merchant" in
 * the master console. Neither of them had to know about the other, and this
 * function is the single place those two statements meet. Migration 0310 backs
 * it with a unique index on (gateway_id, bank_account_id), so the query below
 * can only ever return one row — the answer is a function of the mapping, not a
 * pick from a list.
 *
 * ── The three outcomes, and why only one of them is silent ─────────────────
 *
 *  1. NO ROW. The school runs no linked account for this bank, so the money
 *     settles into the merchant account. Silent, because nothing was promised:
 *     this is every school that has not configured Route at all, and it is the
 *     behaviour that existed before 0310.
 *
 *  2. A ROW THAT CANNOT TAKE MONEY — switched off here, or not yet activated at
 *     the gateway. REFUSED, and this is the important one. The tempting thing
 *     is to fall back to outcome 1, and it would be wrong: the school HAS said
 *     where this money goes, and quietly settling it somewhere else produces a
 *     payment that succeeds, a receipt that is correct, and a settlement report
 *     that disagrees with both — discovered weeks later, by which time there are
 *     hundreds of them. A refusal costs one parent one attempt and names the
 *     screen that fixes it.
 *
 *  3. A LIVE ROW. Attached, and carried into the adapter as a split.
 *
 * ── And the adapter that cannot send it ────────────────────────────────────
 * Refused for the same reason as 2. `splits` is declared per adapter precisely
 * so this check can exist: a provider wired up for ordinary collection but not
 * for split settlement would otherwise drop the instruction on the floor, and
 * the drop is invisible from every screen in this product.
 */
async function attachLinkedAccount(
  gateway: ResolvedGateway,
): Promise<{ ok: true; gateway: ResolvedGateway } | { ok: false; reason: string }> {
  // Nothing to look up. A pre-0130 gateway carries no row id, and a payment
  // with no routed bank has no destination to resolve.
  if (!gateway.gatewayId || !gateway.bankAccountId) return { ok: true, gateway };

  const supabase = createAdminClient();

  const { data } = await supabase
    .from('payment_linked_accounts')
    .select('id, name, provider_account_id, status, is_active')
    .eq('gateway_id', gateway.gatewayId)
    .eq('bank_account_id', gateway.bankAccountId)
    .is('archived_at', null)
    .maybeSingle();

  // Outcome 1.
  if (!data) return { ok: true, gateway };

  // Outcome 2 — switched off by the operator.
  if (!data.is_active) {
    return {
      ok: false,
      reason:
        `This fee is mapped to a bank account that settles through “${data.name}”, which is ` +
        'switched off. Switch it on under the school’s Payment accounts in the master ' +
        'console, or change the mapping under Fees → Banking.',
    };
  }

  // Outcome 2 — the gateway has not activated it. A pending Route account
  // accepts the transfer and HOLDS the money, which is worse than a refusal
  // because it looks like a successful payment from every angle this product
  // can see.
  if (data.status !== 'active') {
    return {
      ok: false,
      reason:
        `This fee settles through “${data.name}”, which the gateway has not activated yet ` +
        `(${data.status}). Money sent to it would be held rather than settled. Complete the ` +
        'account’s verification at the gateway, then mark it active in the master console.',
    };
  }

  if (!gateway.adapter.splits) {
    return {
      ok: false,
      reason:
        `This fee settles through “${data.name}”, but ${gateway.adapter.label} split settlement ` +
        'is not wired up in this system yet — the money would land in the main merchant account ' +
        'instead. Collect it at the counter, or remove the mapping under Fees → Banking.',
    };
  }

  return {
    ok: true,
    gateway: {
      ...gateway,
      linkedAccount: {
        id: data.id,
        providerAccountId: data.provider_account_id,
        name: data.name,
      },
    },
  };
}

/**
 * Every settlement destination under one merchant account.
 *
 * ── Why this is not `liveGatewaysFor`'s job ────────────────────────────────
 * A gateway resolves to ONE destination at order time, because one payment
 * settles in one place and the mapping decides which. Reconciliation runs the
 * other way round: the school holds several payout streams at once — the
 * merchant account's own and one per linked account — and has to fetch all of
 * them to account for a month.
 *
 * ── Why archived-only is the filter, and `is_active` is not ────────────────
 * `attachLinkedAccount` demands an active, gateway-activated destination before
 * it will send money there, and that is right: it is deciding where money is
 * ABOUT to go. This decides where money ALREADY WENT. A destination the
 * operator switched off this morning was still receiving fees last week, and
 * its payouts land days after the last payment into it — so skipping the
 * inactive ones would lose exactly the reconciliation a school needs when it
 * stops using an account.
 *
 * Archived rows are excluded because the unique indexes in 0310 exclude them:
 * an archived destination may share its bank with a live one, and importing
 * both would stamp two destinations onto one bank's payouts.
 */
export async function settlementDestinationsFor(
  gatewayId: string,
): Promise<{ id: string; providerAccountId: string; name: string; bankAccountId: string }[]> {
  const supabase = createAdminClient();

  const { data } = await supabase
    .from('payment_linked_accounts')
    .select('id, name, provider_account_id, bank_account_id')
    .eq('gateway_id', gatewayId)
    .is('archived_at', null)
    .order('name');

  return ((data ?? []) as {
    id: string;
    name: string;
    provider_account_id: string;
    bank_account_id: string;
  }[]).map((row) => ({
    id: row.id,
    providerAccountId: row.provider_account_id,
    name: row.name,
    bankAccountId: row.bank_account_id,
  }));
}

/**
 * Every live gateway a school has, for a webhook to try in turn.
 *
 * ── Why the webhook cannot just resolve "the" gateway ──────────────────────
 * The webhook URL is per school — `/api/payments/[code]` — and it has to be,
 * because a gateway is configured with one endpoint and knows nothing about
 * which class or fee head a payment was for. Before 0130 that was fine: one
 * school, one gateway, one webhook secret.
 *
 * With several accounts live it is a bug that fails closed and silently. A
 * webhook from the transport gateway, verified against the tuition gateway's
 * secret, does not verify — so the endpoint answers 401, the gateway retries
 * for a day and gives up, and the school has money at the gateway with no
 * receipt against it and nothing in the log except "signature did not verify".
 *
 * So the caller tries each. That is not a weakening: every secret in this list
 * belongs to this school, and a body that verifies against one of them was
 * genuinely sent by an account this school owns. What it is NOT is an
 * invitation to skip verification when the list is empty — an empty list must
 * refuse, and the route does.
 */
export async function liveGatewaysFor(schoolId: string): Promise<ResolvedGateway[]> {
  const supabase = createAdminClient();

  const { data } = await supabase
    .from('payment_gateways')
    .select('id, provider, config, secrets, bank_account_id')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .is('archived_at', null)
    .order('sort_order')
    .order('created_at');

  const rows = (data ?? []) as unknown as GatewayRow[];
  const partner = await partnerKeyFor(rows);
  const resolved: ResolvedGateway[] = [];
  for (const row of rows) {
    const one = credentialsFrom(row, null, partner);
    // A misconfigured account is skipped rather than failing the whole list:
    // one gateway missing its secret must not stop another one's webhook.
    if (one.ok) resolved.push(one.gateway);
  }
  return resolved;
}

/**
 * The accounts a webhook may be verified against: every live one, then any
 * switched-off or archived account that still has an order the gateway could
 * take money on.
 *
 * Switching a gateway off stops NEW orders being raised through it. It cannot
 * stop a parent finishing a checkout that was already open, or the gateway
 * retrying a webhook for a payment made the minute before. Verifying only
 * against live accounts answered those with a 401 for ever — money at the
 * gateway, the order stuck at `created`, and nothing on the "paid, not
 * receipted" list.
 *
 * A retired account is only tried while it has such an order, so a secret that
 * was retired because it leaked stops being accepted once nothing is open on
 * it. Live accounts come first so the common case is unchanged.
 */
export async function webhookGatewaysFor(schoolId: string): Promise<ResolvedGateway[]> {
  const live = await liveGatewaysFor(schoolId);
  const supabase = createAdminClient();

  const { data: open } = await supabase
    .from('fee_payment_orders')
    .select('gateway_id')
    .eq('school_id', schoolId)
    .in('status', ['created', 'failed', 'expired'])
    .not('gateway_id', 'is', null);

  const liveIds = new Set(live.map((entry) => entry.gatewayId));
  const retiredIds = [
    ...new Set((open ?? []).map((row) => row.gateway_id as string)),
  ].filter((id) => !liveIds.has(id));

  if (retiredIds.length === 0) return live;

  const { data } = await supabase
    .from('payment_gateways')
    .select('id, provider, config, secrets, bank_account_id')
    .eq('school_id', schoolId)
    .in('id', retiredIds);

  const retiredRows = (data ?? []) as unknown as GatewayRow[];
  const retiredPartner = await partnerKeyFor(retiredRows);
  const retired: ResolvedGateway[] = [];
  for (const row of retiredRows) {
    const one = credentialsFrom(row, null, retiredPartner);
    if (one.ok) retired.push(one.gateway);
  }
  return [...live, ...retired];
}

/** Thrown only where a caller has no sensible way to continue. */
export function requireGateway(
  result: Awaited<ReturnType<typeof resolveGateway>>,
): ResolvedGateway {
  if (!result.ok) throw new GatewayError(result.reason);
  return result.gateway;
}
