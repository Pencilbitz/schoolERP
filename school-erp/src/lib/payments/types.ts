/**
 * What every payment gateway has to be able to do, said once.
 *
 * A plain module: these are types and a registry of names, and the settings
 * screen needs both. No `server-only` here, so the provider list can be shown
 * to somebody choosing one.
 *
 * ── The shape of the contract ───────────────────────────────────────────────
 * Three operations, and no more, because three is all a school fee flow needs:
 * raise an order, verify what came back, and read a webhook. Everything else a
 * gateway offers — refunds, subscriptions — is a different feature and would
 * drag every adapter into implementing it.
 *
 * Split settlement was on that list of exclusions until 0310, and it came off
 * for a reason worth writing down: it is not an extra thing a gateway can do,
 * it is WHERE THE MONEY GOES. A school that has mapped transport fees to the
 * transport account and gets a payment settled into the tuition account has not
 * received a lesser feature, it has received the wrong outcome. So the split
 * rides on `createOrder` as an optional instruction rather than becoming a
 * fourth method, and every adapter declares whether it actually transmits
 * one — see `splits` below, and `resolveGatewayForLines` which refuses rather
 * than letting a mapped payment settle somewhere else.
 *
 * `verifySignature` is separate from `parseWebhook` deliberately. Verification
 * is the security boundary and must happen against the RAW body, before any
 * parsing: JSON.parse then re-stringify changes bytes, and a signature computed
 * over re-serialised JSON is a signature over something the gateway never sent.
 */

export const PAYMENT_PROVIDER_IDS = [
  'razorpay',
  'cashfree',
  'payu',
  'atom',
  'stripe',
  'ccavenue',
] as const;

export type PaymentProviderId = (typeof PAYMENT_PROVIDER_IDS)[number];

/** Credentials as one school has them. Never leaves the server. */
export interface GatewayConfig {
  provider: string;
  mode: 'test' | 'live';
  keyId: string;
  keySecret: string;
  webhookSecret: string | null;
  displayName: string | null;
  /**
   * The school's own account at the gateway, when the keys above are the
   * PLATFORM's partner key rather than the school's (see 0721).
   *
   * Null means "these are the school's own keys", and every call acts on the
   * account they belong to. Set, every call names this account
   * (`X-Razorpay-Account`), so the order, the payment and the settlement are
   * the school's even though SchoolRadar's key signed the request. Sending the
   * partner key WITHOUT it would take the money into SchoolRadar's account,
   * which is why the resolver refuses a partner account with no id.
   */
  accountId?: string | null;
}

/**
 * Send this payment to one linked account rather than to the merchant itself.
 *
 * The destination is resolved from the bank the fee is routed to — see
 * migration 0310 — so by the time an instruction reaches an adapter the
 * question "which account does this belong to" has already been answered once,
 * in the school's own vocabulary, on the school's own screen.
 *
 * ── Why there is no share, and no second destination ───────────────────────
 * One order settles into one account, whole. `resolveGatewayForLines` refuses a
 * payment whose lines are mapped to two different banks precisely so that this
 * type can stay a single destination taking 100%: the alternative is an adapter
 * apportioning money across accounts, and an apportionment that is wrong is
 * indistinguishable from one that is right until somebody reconciles.
 */
export interface SplitInstruction {
  /** The gateway's own id — `acc_XXXX`, a vendor id, a sub-merchant id. */
  providerAccountId: string;
  /** Rupees, and always the full order amount. Adapters convert as they must. */
  amount: number;
  /** What the school calls this destination. For error messages only. */
  label: string;
}

/**
 * What one gateway calls its linked accounts, and what its ids look like.
 *
 * ── Why this exists separately from the adapters ───────────────────────────
 * Because the owner panel has to render a working form for a provider whose
 * adapter does not exist yet. A school on Atom can configure its merchant
 * account and its sub-merchants today and be charged the day the adapter
 * lands; asking them to wait, or showing them a field labelled "linked account
 * ID" when their dashboard says "sub-merchant ID", is how configuration gets
 * entered wrong.
 *
 * Every entry here is a claim about somebody else's product, so each one names
 * the screen an operator reads the id off. When a gateway renames its feature —
 * and they do — this table is the one place to change.
 */
export interface ProviderSplitProfile {
  /** The gateway's marketing name for the feature. "Route", "Easy Split". */
  featureLabel: string;
  /** What one destination is called there. Used in field labels. */
  accountNoun: string;
  /** Where an operator finds the id. Shown under the field. */
  where: string;
  /**
   * Source of a RegExp the id must match, or null where the gateway imposes no
   * recognisable shape. A string rather than a RegExp so this module can be
   * imported by a client component.
   */
  idPattern: string | null;
  /** Said when `idPattern` rejects. Names the shape, not the regex. */
  idHint: string;
}

export const PROVIDER_SPLIT_PROFILES: Record<string, ProviderSplitProfile> = {
  razorpay: {
    featureLabel: 'Route',
    accountNoun: 'linked account',
    where: 'Razorpay Dashboard → Route → Linked Accounts',
    idPattern: '^acc_[A-Za-z0-9]{10,}$',
    idHint: 'A Razorpay linked account id looks like acc_LxWq93hR2mKtPz.',
  },
  cashfree: {
    featureLabel: 'Easy Split',
    accountNoun: 'vendor',
    where: 'Cashfree Merchant Dashboard → Easy Split → Vendors',
    // Cashfree vendor ids are merchant-chosen, so only the character set the
    // API accepts can be checked. Refusing a valid id is worse than accepting
    // a typo the gateway will reject loudly at order time.
    idPattern: '^[A-Za-z0-9_-]{3,50}$',
    idHint: 'A Cashfree vendor id is 3–50 letters, digits, hyphens or underscores.',
  },
  payu: {
    featureLabel: 'Split Settlement',
    accountNoun: 'sub-merchant',
    where: 'PayU Dashboard → Split Settlement → Aggregator sub-merchants',
    idPattern: null,
    idHint: 'The merchant key PayU issued for this sub-merchant.',
  },
  atom: {
    featureLabel: 'sub-merchant settlement',
    accountNoun: 'sub-merchant',
    where: 'Atom (NTT DATA) merchant portal → Sub-merchant configuration',
    idPattern: null,
    idHint: 'The sub-merchant id Atom issued for this account.',
  },
  ccavenue: {
    featureLabel: 'Split Payment',
    accountNoun: 'sub-account',
    where: 'CCAvenue Dashboard → Settlement → Sub-account',
    idPattern: null,
    idHint: 'The sub-account id CCAvenue issued for this account.',
  },
  stripe: {
    featureLabel: 'Connect',
    accountNoun: 'connected account',
    where: 'Stripe Dashboard → Connect → Accounts',
    idPattern: '^acct_[A-Za-z0-9]{10,}$',
    idHint: 'A Stripe connected account id looks like acct_1NxYzAB2cDeFgHiJ.',
  },
};

/** The profile for a provider, or a neutral one for a gateway nobody has described. */
export function splitProfileFor(provider: string): ProviderSplitProfile {
  return (
    PROVIDER_SPLIT_PROFILES[provider] ?? {
      featureLabel: 'split settlement',
      accountNoun: 'linked account',
      where: 'the gateway\u2019s own dashboard',
      idPattern: null,
      idHint: 'The id this gateway issued for the account.',
    }
  );
}

export interface CreateOrderInput {
  /** In rupees. Adapters convert to whatever unit their gateway wants. */
  amount: number;
  /** Our own order id, sent along so the webhook can be traced back. */
  reference: string;
  description: string;
  payerName: string;
  payerPhone: string | null;
  payerEmail: string | null;
  /**
   * Where this money must settle, when it is not the merchant account itself.
   *
   * Null means "the merchant account", which is what every school without
   * linked accounts gets and is the behaviour that existed before 0310. An
   * adapter whose `splits` is false will never be handed a non-null one — the
   * payment path refuses first, rather than dropping the instruction and
   * settling into the wrong account.
   */
  split?: SplitInstruction | null;
}

export interface CreatedOrder {
  /** The gateway's id for this order. Stored, and matched by the webhook. */
  providerOrderId: string;
  /**
   * What the browser needs to open the gateway. Deliberately opaque: a
   * Razorpay checkout takes a key and an order id, a Cashfree one takes a
   * session token, and pretending they are the same shape helps nobody.
   */
  checkout: Record<string, string>;
}

/** One webhook event, reduced to what the settle path acts on. */
export interface WebhookEvent {
  /**
   * What the gateway is telling us happened.
   *
   * `paid` is the only one that turns into money. The other three are recorded
   * against the order and nothing else, because each of them is a fact the
   * school needs and none of them is a receipt:
   *
   *   authorised  the card was authorised and the money was NOT captured. On an
   *               account with auto-capture switched off this is where every
   *               payment stops, and until 0316 nothing here heard it at all —
   *               the family saw a successful checkout, the school saw nothing,
   *               and the money sat at the gateway until it lapsed.
   *   refunded    money went back from the gateway's own dashboard. It does not
   *               cancel the receipt by itself — a refund in this product is a
   *               request with an approval band behind it (0280) — but a school
   *               that cannot see it happened cannot begin that.
   *   failed      the payment was attempted and did not succeed.
   */
  kind: 'paid' | 'failed' | 'authorised' | 'refunded' | 'ignored';
  providerOrderId: string | null;
  providerPaymentId: string | null;
  /** In rupees, converted back from the gateway's unit. */
  amount: number | null;
  failureReason: string | null;
  /**
   * What was sent back, in rupees, on a `refunded` event.
   *
   * Held apart from `amount` — which stays the PAYMENT's figure — because a
   * partial refund is the ordinary case and a reader comparing the two is the
   * whole point of recording it.
   */
  refundAmount?: number | null;
}

/**
 * One payout from the gateway into the school's bank, as the provider reports it.
 *
 * ── Why this is a separate shape from `gateway_settlements` ────────────────
 * The table holds what the school believes, including rows a bursar keyed by
 * hand off a PDF. This is only ever what a provider said, in rupees, with the
 * provider's own ids on it — so the import can be read as "these figures came
 * from Razorpay" and nothing in the table has to be trusted more than it earns.
 *
 * Amounts are RUPEES. Every adapter converts at its own boundary, for the same
 * reason `createOrder` does: paise leaking into a table that stores rupees is a
 * hundredfold error that reconciles as a rounding difference.
 */
export interface ProviderSettlement {
  providerSettlementId: string;
  /** The bank reference. What a human actually matches against a statement. */
  utr: string | null;
  /** Before anything was taken off. */
  gross: number;
  /** The provider's commission. */
  fee: number;
  /** GST on that commission — apart from the fee, because it is reclaimable. */
  tax: number;
  /** What arrived. */
  net: number;
  /** The date on the statement, `yyyy-mm-dd`. */
  settledOn: string | null;
  status: 'pending' | 'processed' | 'failed' | 'reversed';
  /**
   * The provider's payment ids this payout carried, where it will say.
   *
   * Empty is not "none" — it is "this provider does not tell us", and the
   * importer treats it that way: it never un-assigns a payment on the strength
   * of an empty list.
   */
  paymentIds: string[];
  /**
   * OUR own order ids this payout carried, where the provider echoes them back.
   *
   * ── Why a second matching key ──────────────────────────────────────────────
   * A payout made to a SPLIT DESTINATION is not a list of payments: the money
   * reached that account as a transfer, and a provider reporting the linked
   * account's own payouts may name the transfer and say nothing about the
   * payment that funded it. The reference is sent in the split instruction for
   * exactly this reason — see `SplitInstruction` and the `notes` every adapter
   * attaches — so it is the key that survives the hop.
   *
   * These are `fee_payment_orders.id` values, and the importer treats them with
   * the same suspicion as everything else a provider says: anything that is not
   * shaped like one of our ids is dropped rather than queried.
   */
  orderReferences: string[];
}

/**
 * One split destination, as much of it as a SETTLEMENT read needs.
 *
 * Deliberately smaller than `SplitInstruction`: raising an order needs an
 * amount and a label to charge against, while asking "what did this account get
 * paid out" needs only the account. Sharing one shape would have the importer
 * inventing an amount it has no business knowing.
 */
export interface SettlementDestination {
  /** The gateway's own id for the destination — `acc_XXXX` on Razorpay. */
  providerAccountId: string;
  /** What the school calls it. For error messages the bursar has to read. */
  name: string;
}

export interface PaymentAdapter {
  id: PaymentProviderId;
  label: string;
  /**
   * Does `createOrder` actually transmit `input.split` to the gateway?
   *
   * Declared rather than inferred, and checked before an order is raised. A
   * false here with a mapped destination in hand is a refusal, not a silent
   * fallback: settling into the merchant account would contradict a mapping the
   * school wrote down, and it would do so invisibly — the payment succeeds, the
   * receipt is correct, and only the settlement report disagrees.
   */
  splits: boolean;
  /**
   * Can `fetchSettlements` be scoped to ONE split destination?
   *
   * Declared rather than attempted, because the failure mode of guessing is
   * silent and wrong in the same direction every time: an adapter that ignores
   * the destination returns the MERCHANT's payouts, which the importer would
   * then store once per linked account with a different bank stamped on each
   * copy — the same payout reported as having landed in three banks, and a
   * reconciliation that balances against none of them.
   *
   * False with destinations configured is a skip with their names in it, which
   * is the same contract `fetchSettlements` itself has: a school told to key
   * those payouts in by hand is in the position it was in before, which is a
   * position it can work from.
   */
  settlementsByDestination: boolean;
  createOrder(config: GatewayConfig, input: CreateOrderInput): Promise<CreatedOrder>;
  /** Over the RAW body. Never over anything that has been parsed and re-emitted. */
  verifySignature(config: GatewayConfig, rawBody: string, headers: Headers): boolean;
  parseWebhook(rawBody: string): WebhookEvent;
  /**
   * Ask the gateway what happened to one order, instead of waiting to be told.
   *
   * The webhook is the normal path, but it is not guaranteed: it may not be
   * registered yet, may be late, or may have been switched off after failures.
   * Without this a parent who has paid is shown the fee as pending. Returns
   * the same event shape a webhook would produce, so it settles through the
   * same `settlePayment`, or null when the gateway has nothing for the order.
   */
  fetchOrderStatus?(config: GatewayConfig, providerOrderId: string): Promise<WebhookEvent | null>;
  /**
   * The payouts this account made in a window, if the provider exposes them.
   *
   * Optional, and the reason it is optional is the same reason `splits` is
   * declared rather than assumed: a school on a provider without this gets a
   * settlements screen it fills in by hand, which is what every school had
   * before, rather than a button that silently does nothing.
   *
   * `from` and `to` are `yyyy-mm-dd`, inclusive.
   *
   * `destination` null — the ordinary call — asks for the MERCHANT account's own
   * payouts. A non-null one asks for that linked account's, which is a separate
   * payout stream with its own UTRs landing in its own bank, and is only ever
   * passed to an adapter whose `settlementsByDestination` is true.
   */
  fetchSettlements?(
    config: GatewayConfig,
    from: string,
    to: string,
    destination?: SettlementDestination | null,
  ): Promise<ProviderSettlement[]>;
}

export class GatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GatewayError';
  }
}
