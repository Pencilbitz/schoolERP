/**
 * The gateway's charge, and who pays it.
 *
 * ── Why a pure module ──────────────────────────────────────────────────────
 * Three places need this number and they must agree to the paisa: the order
 * path that charges the parent, the screen that tells the parent what they are
 * about to be charged, and the settings screen that shows a school what its
 * choice would do to a ₹2,000 bill. A figure computed differently in any of them
 * is a family disputing a charge at the window.
 *
 * ── The rounding rule, stated once ─────────────────────────────────────────
 * Every intermediate is rounded to paise before the next step, not once at the
 * end. It matters: 2% of ₹2,000 is ₹40 exactly, but 2% of ₹1,733 is ₹34.66, and
 * 18% of that is ₹6.2388 — carried unrounded into a total, that is a figure the
 * gateway will refuse, because a payment request is in whole paise.
 *
 * The school's own money is never rounded, because it is never computed here:
 * it is the fee, exactly as billed, and the surcharge is added on top. That
 * direction matters. Computing the surcharge as a share OF the total, which is
 * how a "2% inclusive" contract reads, would leave the school a rupee short on
 * some bills and a rupee up on others.
 */

export interface ConvenienceFeeConfig {
  /**
   * Who bears the gateway's charge.
   *
   * `school` — absorbed. A ₹2,000 bill charges ₹2,000 and the school receives
   * whatever the gateway leaves. This is how the module shipped and stays the
   * default, because the alternative changes what families are charged.
   * `parent` — passed on. A ₹2,000 bill charges ₹2,000 plus the surcharge, and
   * the school receives its ₹2,000.
   */
  borne_by: 'school' | 'parent';
  /** Percentage of the fee. 2 means 2%. */
  percent: number;
  /** A flat amount per transaction, added to the percentage. */
  fixed: number;
  /** GST on the charge itself. 18 means 18%. */
  tax_percent: number;
  /** The most a single payment may be surcharged. 0 is no ceiling. */
  cap: number;
}

export const DEFAULT_CONVENIENCE_FEE: ConvenienceFeeConfig = {
  borne_by: 'school',
  percent: 0,
  fixed: 0,
  tax_percent: 0,
  cap: 0,
};

/** Paise-safe. Applied at every step, for the reason in the header. */
function paise(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface ConvenienceFeeBreakdown {
  /** What the school billed. Untouched. */
  fee: number;
  /** The gateway's charge before tax. */
  charge: number;
  /** GST on that charge. */
  tax: number;
  /** charge + tax, after any cap. This is `convenience_fee` on the order. */
  surcharge: number;
  /** What the parent is charged. This is `amount` on the order. */
  total: number;
  /** True when the cap bit — worth saying on a settings screen. */
  capped: boolean;
}

/**
 * What a parent pays for a bill of `fee`, and what of it is surcharge.
 *
 * Returns a zero surcharge — and a total equal to the fee — whenever the school
 * absorbs the charge or has configured no rate. Callers do not branch on the
 * setting; they add `surcharge` and charge `total`, and both are correct in
 * every case.
 */
export function convenienceFeeFor(
  fee: number,
  config: ConvenienceFeeConfig | null | undefined,
): ConvenienceFeeBreakdown {
  const none: ConvenienceFeeBreakdown = {
    fee: paise(fee),
    charge: 0,
    tax: 0,
    surcharge: 0,
    total: paise(fee),
    capped: false,
  };

  if (!config || config.borne_by !== 'parent') return none;
  if (fee <= 0) return none;

  const percent = Number(config.percent) || 0;
  const fixed = Number(config.fixed) || 0;
  const taxPercent = Number(config.tax_percent) || 0;
  const cap = Number(config.cap) || 0;

  if (percent <= 0 && fixed <= 0) return none;

  const charge = paise((fee * percent) / 100 + fixed);
  const tax = paise((charge * taxPercent) / 100);
  const raw = paise(charge + tax);

  /*
   * The cap applies to the WHOLE surcharge, tax included.
   *
   * A cap on the pre-tax charge would let the figure a parent actually sees
   * exceed the ceiling the school set, which is the number the school quoted
   * when it told families what online payment would cost them.
   */
  const capped = cap > 0 && raw > cap;
  const surcharge = capped ? paise(cap) : raw;

  return {
    fee: paise(fee),
    // Reported proportionally when the cap bit, so the two parts still sum to
    // the surcharge shown. Otherwise a settings screen prints a breakdown whose
    // lines do not add up to its own total.
    charge: capped ? paise(surcharge - paise((surcharge * taxPercent) / (100 + taxPercent))) : charge,
    tax: capped ? paise((surcharge * taxPercent) / (100 + taxPercent)) : tax,
    surcharge,
    total: paise(fee + surcharge),
    capped,
  };
}

/** How a school describes its choice to itself, in one line. */
export function describeConvenienceFee(config: ConvenienceFeeConfig | null | undefined): string {
  if (!config || config.borne_by !== 'parent' || (!config.percent && !config.fixed)) {
    return 'The school absorbs the gateway’s charge — a ₹2,000 bill collects ₹2,000 and the school receives less its commission.';
  }

  const parts: string[] = [];
  if (config.percent) parts.push(`${config.percent}%`);
  if (config.fixed) parts.push(`₹${config.fixed}`);
  const tax = config.tax_percent ? ` plus ${config.tax_percent}% GST` : '';
  const cap = config.cap ? `, capped at ₹${config.cap}` : '';

  return `Parents pay ${parts.join(' + ')}${tax}${cap} on top of the fee, so the school receives the full amount it billed.`;
}
