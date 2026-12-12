/**
 * Tax on fees — the rule, and the arithmetic that applies it.
 *
 * ── Why this is a module and not three lines in the loader ─────────────────
 * The same rate has to reach five places that must agree to the paisa: the fee
 * card a parent is shown, the challan a bank stamps, the counter a clerk
 * collects at, the receipt that comes back, and the dues report the school
 * reconciles against. Two implementations of one tax rule is the drift that
 * ends with a family charged one figure and handed a receipt for another, and
 * tax is the part of that arithmetic an auditor actually recomputes.
 *
 * No database client and no `server-only`, for the same reason
 * `collection-rules.ts` has neither: the settings form and the collect dialog
 * are both `'use client'` and both need the shape, the labels and the worked
 * example. Only the query lives in `collection-rules-data.ts`.
 *
 * ── The two bases, and why the difference is not cosmetic ──────────────────
 *   exclusive  the price list is before tax. ₹1,000 at 5% means the family
 *              owes ₹1,050. Turning this on RAISES every outstanding balance
 *              in the school.
 *   inclusive  the price list already contains it. ₹1,000 at 5% means ₹952.38
 *              of fee and ₹47.62 of tax, and the family owes ₹1,000 exactly.
 *              Nothing about what is owed changes; the document discloses the
 *              split, which is what a school that quotes round figures to
 *              parents needs.
 *
 * Both are in real use and neither is the "correct" one, so the school says
 * which and every screen states the consequence before it is saved.
 */

export const TAX_BASES = ['exclusive', 'inclusive'] as const;
export type TaxBasis = (typeof TAX_BASES)[number];

export const TAX_BASIS_LABELS: Record<TaxBasis, string> = {
  exclusive: 'Added to the price',
  inclusive: 'Already in the price',
};

export const TAX_BASIS_HINTS: Record<TaxBasis, string> = {
  exclusive:
    'The fee structure holds the amount before tax, and tax is added on top. What families owe goes up the moment this is switched on.',
  inclusive:
    'The fee structure holds the amount a family actually pays, and the tax inside it is worked backwards. Nobody owes a rupee more; the bill simply shows the split.',
};

/**
 * How the rate is broken out on paper.
 *
 * `cgst_sgst` is not decoration. An Indian intra-state invoice has to show the
 * central and state halves as separate lines with their own rates, and a school
 * printing a single "GST 18%" line has printed a document its auditor will send
 * back. The halves are always exactly half — an unequal split is a different
 * transaction, not a setting.
 */
export const TAX_SPLITS = ['single', 'cgst_sgst'] as const;
export type TaxSplit = (typeof TAX_SPLITS)[number];

export const TAX_SPLIT_LABELS: Record<TaxSplit, string> = {
  single: 'One line',
  cgst_sgst: 'CGST + SGST, half each',
};

/** What a head does about the school's rule. See migration 0270. */
export const HEAD_TAX_MODES = ['default', 'exempt', 'custom'] as const;
export type HeadTaxMode = (typeof HEAD_TAX_MODES)[number];

export const HEAD_TAX_MODE_LABELS: Record<HeadTaxMode, string> = {
  default: "The school's rate",
  exempt: 'Exempt — never taxed',
  custom: 'Its own rate',
};

export interface TaxSettings {
  /** The master switch. Off means every figure below is ignored entirely. */
  enabled: boolean;
  /** What it is called on a document: GST, VAT, Service tax. */
  label: string;
  /** The school's rate, which a head may override or escape. */
  percent: number;
  basis: TaxBasis;
  split: TaxSplit;
  /** The GSTIN or equivalent, printed on the bill. Empty when the school has none. */
  registration: string;
  /**
   * Whether a late fee is taxed too.
   *
   * Off by default and deliberately so: a penalty is usually not a supply, and
   * a school that taxes its fines by accident has under-refunded every family
   * it later waived one for.
   */
  apply_to_fines: boolean;
}

export const DEFAULT_TAX: TaxSettings = {
  enabled: false,
  label: 'GST',
  percent: 0,
  basis: 'exclusive',
  split: 'single',
  registration: '',
  apply_to_fines: false,
};

/**
 * Read the rule, tolerating anything.
 *
 * Same contract as `parseCollectionRules`: `fee_settings.tax` is a free jsonb
 * column that predates this feature by two hundred migrations, so it may hold
 * `{}`, the three-key shape a since-retired action used to write, or something
 * a restored backup left half-formed. All of them have to produce a rule the
 * counter can bill under, and the safe answer to "I cannot read this" is
 * `enabled: false` — charging a family a tax nobody configured is worse than
 * charging none.
 */
export function parseTaxSettings(tax: unknown): TaxSettings {
  const raw = tax && typeof tax === 'object' ? (tax as Record<string, unknown>) : {};

  const percent = Number(raw.percent);
  const basis = TAX_BASES.includes(raw.basis as TaxBasis) ? (raw.basis as TaxBasis) : null;
  const split = TAX_SPLITS.includes(raw.split as TaxSplit) ? (raw.split as TaxSplit) : null;
  const label = typeof raw.label === 'string' ? raw.label.trim() : '';
  const registration = typeof raw.registration === 'string' ? raw.registration.trim() : '';

  return {
    enabled: raw.enabled === true,
    // An empty label would print a bare number in the tax column of a bill.
    label: label || DEFAULT_TAX.label,
    percent: Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : DEFAULT_TAX.percent,
    basis: basis ?? DEFAULT_TAX.basis,
    split: split ?? DEFAULT_TAX.split,
    registration,
    apply_to_fines: raw.apply_to_fines === true,
  };
}

/** The two fields of a head this rule reads. Narrowed so a form can pass its own values. */
export interface TaxableHead {
  tax_mode: HeadTaxMode | string | null;
  tax_percent: number | string | null;
}

/**
 * The rate that actually applies to one head, as a percentage.
 *
 * The single place the three-way override is resolved. Everything downstream —
 * card, challan, counter, receipt, dues — asks this and does no thinking of its
 * own, so a school that marks tuition exempt sees it exempt everywhere or
 * nowhere, never on four screens out of five.
 *
 * A head whose mode is unreadable falls to the school's rate rather than to
 * zero: an unrecognised value is a bug in something that wrote the row, and
 * quietly exempting a head because of it is the failure nobody notices.
 */
export function rateForHead(settings: TaxSettings, head: TaxableHead | null | undefined): number {
  if (!settings.enabled) return 0;
  if (!head) return settings.percent;

  if (head.tax_mode === 'exempt') return 0;

  if (head.tax_mode === 'custom') {
    /*
     * Tested for emptiness BEFORE conversion, because `Number(null)` is 0 and
     * `Number('')` is 0 — both finite, both wrong. Left to `Number.isFinite`
     * alone, a custom head that names no rate would resolve to 0% and be
     * silently exempt: the failure this branch exists to prevent, arriving as a
     * bill that is quietly short rather than as an error anybody sees.
     */
    const raw = head.tax_percent;
    if (raw === null || raw === undefined || raw === '') return settings.percent;

    const own = Number(raw);
    // The database refuses a custom head with no rate (0270). If one reaches
    // here anyway, the school's rate is the honest reading of "taxable".
    return Number.isFinite(own) ? Math.min(100, Math.max(0, own)) : settings.percent;
  }

  return settings.percent;
}

/** Rupees, to the paisa. Money that is not rounded is money that stops adding up. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface TaxedAmount {
  /** What the tax is charged ON. Under `inclusive` this is less than the price. */
  base: number;
  /** The tax itself. */
  tax: number;
  /** What the family actually owes: base + tax, either way. */
  payable: number;
  /** The rate used, carried so a document can print it beside the figure. */
  rate: number;
}

/**
 * One priced amount, taxed.
 *
 * `amount` is what the fee structure says, after concessions — tax follows the
 * discount rather than preceding it, because a school that discounts ₹1,000 to
 * ₹800 is supplying ₹800 of schooling and taxing the ₹1,000 would tax money
 * nobody ever charged.
 *
 * Under `inclusive` the payable equals the amount by construction, so a school
 * switching the disclosure on does not move one balance. Under `exclusive` the
 * payable is larger, which is the whole point and the thing the settings screen
 * says out loud.
 */
export function taxOn(amount: number, rate: number, basis: TaxBasis): TaxedAmount {
  const value = Number.isFinite(amount) ? amount : 0;

  if (!Number.isFinite(rate) || rate <= 0 || value <= 0) {
    return { base: round(value), tax: 0, payable: round(value), rate: 0 };
  }

  if (basis === 'inclusive') {
    const base = round(value / (1 + rate / 100));
    // Subtracted rather than computed, so base + tax is exactly the amount and
    // a bill's column adds up to its own total.
    return { base, tax: round(value - base), payable: round(value), rate };
  }

  const tax = round((value * rate) / 100);
  return { base: round(value), tax, payable: round(value + tax), rate };
}

export interface TaxComponent {
  label: string;
  percent: number;
  amount: number;
}

/**
 * How one tax figure prints: as itself, or as two named halves.
 *
 * The halves are rounded independently and the SECOND absorbs the difference,
 * so CGST + SGST is exactly the tax charged. Halving ₹47.61 twice and printing
 * both as ₹23.81 gives a document whose own columns disagree by a paisa, which
 * is the kind of thing that gets a return rejected.
 */
export function taxComponents(settings: TaxSettings, tax: number, rate: number): TaxComponent[] {
  const total = round(tax);
  if (total <= 0) return [];

  if (settings.split === 'cgst_sgst') {
    const half = round(total / 2);
    return [
      { label: 'CGST', percent: rate / 2, amount: half },
      { label: 'SGST', percent: rate / 2, amount: round(total - half) },
    ];
  }

  return [{ label: settings.label, percent: rate, amount: total }];
}

/**
 * The one-line summary a document prints: "GST 5%" or "CGST 2.5% + SGST 2.5%".
 *
 * Kept here rather than built at each call site because the challan, the
 * receipt and the fee card all need the same words, and a receipt that names
 * the tax differently from the challan it settles is a receipt somebody has to
 * explain.
 */
export function describeRate(settings: TaxSettings, rate: number): string {
  if (rate <= 0) return '';
  const shown = (value: number) => String(Number(value.toFixed(2)));

  return settings.split === 'cgst_sgst'
    ? `CGST ${shown(rate / 2)}% + SGST ${shown(rate / 2)}%`
    : `${settings.label} ${shown(rate)}%`;
}
