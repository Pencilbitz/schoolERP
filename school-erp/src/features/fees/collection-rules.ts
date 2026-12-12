/**
 * Fee Collection — how this school's counter behaves.
 *
 * ── Why these are enforced on the server ────────────────────────────────────
 * A setting that only hides a field in a dialog is not a rule, it is a
 * decoration: the action behind the dialog still accepts whatever is posted to
 * it, so the one clerk who has the old page open, or anything that is not the
 * dialog, carries on as before. Every rule here is checked in
 * `recordStudentFee` and independently reflected in the form, in that order of
 * importance.
 *
 * ── Why they are defaults-open ──────────────────────────────────────────────
 * A school that has never opened the settings screen must behave exactly as it
 * did before the screen existed: all four payment modes, nothing required,
 * arrears collectable from a student who has left. Anything else would mean
 * shipping this changed how an existing school's counter works, which is the
 * kind of change that is discovered by a clerk who cannot take a payment.
 */
export const PAYMENT_MODES = [
  'cash',
  'cheque',
  'dd',
  'challan',
  'online',
  'card',
  'qr',
  'other',
] as const;

/** A way money can ARRIVE at the counter. What a school switches on and off. */
export type CollectableMode = (typeof PAYMENT_MODES)[number];

/**
 * Every value `fee_receipts.payment_mode` may hold — the eight above, and
 * `wallet` (0281).
 *
 * ── Why `wallet` is not in `PAYMENT_MODES` ─────────────────────────────────
 * That list is the school's own answer to "how may a parent pay us", and it is
 * offered as eight checkboxes under Settings → Fee Collection. `wallet` is not
 * one of those answers, for two reasons that both matter:
 *
 *   Nothing arrives. A wallet receipt spends money the school banked weeks ago;
 *   there is no cash to count, no instrument to record and no account to
 *   deposit into. Every figure that answers "what came in today" has to leave
 *   it out, and the eight-item list is what most of those figures are built on.
 *
 *   It is not a setting. A school cannot switch it off, because a family who
 *   has a balance is owed the right to spend it — and it cannot switch it on
 *   for a family who has none. Whether it is available is a fact about the
 *   student, not a policy about the school.
 *
 * So the two lists exist and mean different things: `PAYMENT_MODES` is what the
 * counter OFFERS, `RECEIPT_MODES` is what a receipt may SAY.
 */
export const RECEIPT_MODES = [...PAYMENT_MODES, 'wallet'] as const;
export type PaymentMode = (typeof RECEIPT_MODES)[number];

export const MODE_LABELS: Record<PaymentMode, string> = {
  cash: 'Cash',
  cheque: 'Cheque',
  dd: 'Demand draft',
  challan: 'Bank challan',
  online: 'Online transfer',
  card: 'Card',
  qr: 'QR / UPI',
  other: 'Other',
  /*
   * "From wallet" and not "Wallet". The label is read in a mode column beside
   * "Cash" and "Cheque", where a bare noun reads as a thing the parent handed
   * over — and the whole point of this row is that they handed over nothing
   * today.
   */
  wallet: 'From wallet',
};

/**
 * What each mode asks for beyond the amount.
 *
 * `reference` is the instrument's own number — a cheque number, a UTR, an
 * acquirer's approval code. Cash has none, which is why the school's
 * `require_reference` rule has always exempted it and why this table exists
 * rather than a `mode !== 'cash'` test scattered through the screens.
 */
export const MODE_HINTS: Record<PaymentMode, string> = {
  cash: 'Counted at the window.',
  cheque: 'Cheque number, drawn-on bank and date.',
  dd: 'Draft number and the issuing bank. A draft cannot bounce.',
  challan: 'The challan number on the slip the bank stamped.',
  online: 'The UTR or transaction reference from the statement.',
  card: 'The approval code on the card machine slip.',
  qr: 'The UPI reference from the app.',
  other: 'Say in the remark how this arrived.',
  wallet: 'Settled out of a balance the school was already holding. No money arrives.',
};

/** Modes with no instrument number to quote. */
export const MODES_WITHOUT_REFERENCE: readonly PaymentMode[] = ['cash', 'wallet'];

export interface CollectionRules {
  /**
   * Which payment modes the counter offers. Never empty.
   *
   * The arrival modes only — `wallet` is not a school setting, see
   * `RECEIPT_MODES` above.
   */
  modes: CollectableMode[];
  /** A cheque or transfer with no reference cannot be reconciled to a statement. */
  require_reference: boolean;
  /** Which bank account the money landed in. Only asked when accounts exist. */
  require_bank: boolean;
  /** Force the clerk to say which heads and instalments the payment settles. */
  require_allocation: boolean;
  /** Whether arrears may be taken from a student who has left. */
  allow_inactive: boolean;
  /**
   * Refuse current-year fees while a previous year is still open (0275).
   *
   * On, the counter will not take a 2027-28 instalment from a family who still
   * owes 2026-27: the arrears have to clear first, and the action says so by
   * name and figure rather than silently reordering what the clerk ticked. Off,
   * the arrears are still carried forward, still listed first and still
   * settleable — the school simply is not stopped from taking the new year
   * alongside them.
   *
   * Defaults OFF, on this file's own rule: a school that has never opened the
   * settings screen must behave as it did before the screen existed, and this
   * one would otherwise stop a counter on the morning it shipped.
   *
   * Enforced in `recordStudentFee`, not merely reflected in the workspace. A
   * rule that only greys out a checkbox is not a rule.
   */
  block_on_arrears: boolean;
  /**
   * Close a transport price once money has settled against it.
   *
   * A bus fare is not stored on the child — it is derived on every read from
   * the stop's price list — so editing a price does not change a future
   * charge, it changes what a PAST instalment was worth. Raise Quarter 2 after
   * forty families have paid it and the school has silently invoiced them the
   * difference for a quarter that closed; lower it and every one of those
   * receipts becomes an overpayment against a line that no longer needs it.
   *
   * On, the cell a family has paid is refused — at the pricing grid, at
   * "copy prices to other routes" and in the bulk workbook alike, because a
   * rule enforced at one door is one a clerk gets around at another. The rest
   * of the grid stays open: a quarter nobody has bought is ordinary work.
   *
   * Defaults ON, against this file's usual defaults-open rule and for a
   * reason: transport pricing is new, so no school's counter behaves
   * differently because of it, and the direction that needs a deliberate
   * decision is the one that re-prices money already taken.
   */
  lock_collected_pricing: boolean;
}

export const DEFAULT_COLLECTION_RULES: CollectionRules = {
  modes: [...PAYMENT_MODES],
  require_reference: false,
  require_bank: false,
  require_allocation: false,
  allow_inactive: true,
  block_on_arrears: false,
  lock_collected_pricing: true,
};

/**
 * Read the rules, tolerating anything.
 *
 * `fee_settings.options` is one shared jsonb column — the receipt footer lives
 * in it too — so this cannot assume its own shape is there, or intact. A row
 * written before this feature existed, half-written by a restored backup, or
 * hand-edited, must still produce a usable set of rules rather than an empty
 * mode list that stops the counter dead.
 */
export function parseCollectionRules(options: unknown): CollectionRules {
  const bag =
    options && typeof options === 'object' ? (options as Record<string, unknown>) : {};
  const raw =
    bag.collection && typeof bag.collection === 'object'
      ? (bag.collection as Record<string, unknown>)
      : {};

  const modes = Array.isArray(raw.modes)
    ? (raw.modes.filter((mode): mode is CollectableMode =>
        (PAYMENT_MODES as readonly string[]).includes(mode as string),
      ) as CollectableMode[])
    : [];

  const flag = (key: string, fallback: boolean) =>
    typeof raw[key] === 'boolean' ? (raw[key] as boolean) : fallback;

  return {
    // An empty list would leave a clerk unable to choose anything at all, so a
    // stored list that survived filtering to nothing falls back to every mode.
    modes: modes.length > 0 ? modes : [...PAYMENT_MODES],
    require_reference: flag('require_reference', DEFAULT_COLLECTION_RULES.require_reference),
    require_bank: flag('require_bank', DEFAULT_COLLECTION_RULES.require_bank),
    require_allocation: flag('require_allocation', DEFAULT_COLLECTION_RULES.require_allocation),
    allow_inactive: flag('allow_inactive', DEFAULT_COLLECTION_RULES.allow_inactive),
    block_on_arrears: flag('block_on_arrears', DEFAULT_COLLECTION_RULES.block_on_arrears),
    lock_collected_pricing: flag(
      'lock_collected_pricing',
      DEFAULT_COLLECTION_RULES.lock_collected_pricing,
    ),
  };
}
