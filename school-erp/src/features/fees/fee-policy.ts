/**
 * Fee Settings — General and Global.
 *
 * `collection-rules.ts` holds what the counter offers and insists on. These are
 * the other two tabs: General is about what a school's own documents and rules
 * look like, Global is about the module as a whole.
 *
 * ── The rule this file is written under ─────────────────────────────────────
 * Every setting here binds to something. Not one of them is a toggle that
 * records a preference nobody reads: a settings screen whose switches do not
 * bind is worse than no settings screen, because it tells a school it has a
 * control it does not have and the first time that matters is an audit.
 *
 * That is why this is shorter than the reference product's. Its General tab has
 * switches for pro rata, for blocking a student login, for hiding report cards,
 * for instalments of the next academic year; its Global tab has a student
 * wallet, Tally, e-NACH, EMI lenders and a mobile app. This product has none of
 * those yet, and a switch for a feature that does not exist is a lie with a
 * toggle on it. They arrive with their features.
 *
 * ── Defaults are how the school behaved before the screen existed ───────────
 * Same reasoning as the collection rules: shipping this must not change how an
 * existing school works. Nothing locked, nothing required, the gateway as it
 * was, and fee consumed before fine — which is what the code did when nobody
 * had ever been asked.
 */
import {
  DEFAULT_CONVENIENCE_FEE,
  type ConvenienceFeeConfig,
} from '@/features/fees/convenience-fee';
import { PRO_RATA_BASES, type ProRataBasis } from '@/features/fees/pro-rata';


export interface GeneralSettings {
  /**
   * Who signs a fee certificate.
   *
   * Blank means the certificate prints its signature block with no name, which
   * is what it did before this existed — the `{{signatory_name}}` token simply
   * renders empty rather than the school discovering a literal `{{...}}` on a
   * document they have already handed to a parent.
   */
  signatory_name: string;
  signatory_role: string;

  /**
   * Nothing may be collected at all.
   *
   * A school closes the counter for a day-end count, an audit, or a session
   * rollover. Enforced in `recordStudentFee` and in challan issue, not merely
   * shown: the point of the switch is that the one clerk with yesterday's page
   * still open is stopped too.
   */
  lock_collection: boolean;
  /** Shown to the clerk who is stopped, so they know whether to wait or ask. */
  lock_reason: string;

  /**
   * Refuse a reference number already used by a live receipt in this school.
   *
   * A cheque number entered twice is either a duplicate receipt or a typo, and
   * both are found at reconciliation weeks later if nothing objects now.
   */
  validate_reference: boolean;

  /** Fill the address tokens on printed receipts and certificates. */
  show_address_on_receipt: boolean;

  /*
   * `max_concessions` used to live here. It moved to `concession_rules` in 0350
   * — see `concession-rules.ts`. It was the only rule in the module asked from
   * the STUDENT's side, filed between the signatory's name and the width a
   * challan pads an admission number to, and it was also not a limit on
   * anything that matters on its own: two concessions of 60% and 50% are inside
   * a cap of two and add to more than the fee. It is now one of four rules a
   * school sets as one policy.
   */

  /**
   * Zero-pad the admission number to this width on a challan. 0 means as-is.
   *
   * Banks reading challans in bulk key on a fixed-width field; a school whose
   * admission numbers run 7 to 3276 hands them five different widths.
   */
  admission_no_padding: number;

  /**
   * How many days back a receipt may be dated. 0 means no limit.
   *
   * A receipt dated last month moves money into a day the cash book has
   * already closed. A school that counts its drawer each evening sets this to
   * keep late entries inside the window it reconciles; somebody holding the
   * fees approve permission can still go further back for a genuine
   * correction. Enforced in `recordStudentFee` and again by the database
   * (0684).
   */
  backdate_days: number;
}

export interface GlobalSettings {
  /**
   * Online payment for fees, at all.
   *
   * The master switch above every payment link and the public `/pay` page. A
   * school mid-way through changing gateway credentials turns this off rather
   * than leaving parents to meet a failure at the bank's end.
   */
  gateway_enabled: boolean;

  /**
   * Which of fee and fine a payment eats first.
   *
   * ₹1,000 due, ₹100 fine, ₹1,000 received:
   *   fee_first  — dues become ₹0 and ₹100 of fine stays open
   *   fine_first — ₹100 clears the fine, ₹900 the dues, and ₹100 of fee stays
   *                open, which goes on accruing fine
   *
   * Schools genuinely differ, and the difference compounds: fine_first keeps
   * the penalty growing on the remainder, which is either the point or a
   * complaint at the window depending on who you ask.
   */
  consume: 'fee_first' | 'fine_first';

  /**
   * Whether giving money back needs a second person's agreement.
   *
   * Off, a refund is written approved the moment it is raised and the trail
   * records who raised it. On, it waits — and the dues do not reopen until
   * somebody decides, because a family whose balance moved the instant a clerk
   * typed a form would be told they owe money the school has not yet agreed to
   * return.
   */
  refund_approval: boolean;

  /**
   * Whether a student admitted mid-year is billed the whole year.
   *
   * `off` — every student is billed every instalment, whenever they joined.
   * How this shipped, and the only value that changes nothing for an existing
   * school.
   * `day` — the instalment they joined during is split on days enrolled, and
   * the ones that closed before they arrived are not charged.
   * `period` — that instalment is charged whole; the earlier ones still are
   * not charged.
   *
   * Applied by `proRataFor` in `pro-rata.ts`, on the server, inside the two
   * loaders every fee screen reads through — so the card, the counter, the
   * dues register, the challan, the certificate and the parent portal cannot
   * disagree about it.
   *
   * Defaults `off`. Not because it is the better rule, but because turning it
   * on changes what four hundred families owe, and that is a decision a school
   * makes rather than one it discovers.
   */
  pro_rata: ProRataBasis;

  /**
   * Who bears the gateway's charge — see 0315 and `convenience-fee.ts`.
   *
   * A school billing ₹2,000 receives ₹1,952.80 when it absorbs the charge, and
   * ₹2,000 when it passes it on. Defaults to absorbing it, because that is how
   * the product behaved before the setting existed and the alternative changes
   * what every family is charged.
   */
  convenience_fee: ConvenienceFeeConfig;

  /**
   * How much say a family has in WHAT they pay, from the portal.
   *
   * `due_only` — the portal offers the two figures the school computed: what
   * has fallen due, and the whole year. This is how the product behaved before
   * the setting existed, so it is the default.
   * `select` — the family may tick the instalments they can afford this month
   * and pay those. A school with families who pay in irregular amounts asks for
   * this; a school that bills strictly by term does not want a parent skipping
   * a term.
   *
   * It governs the PORTAL only. The counter has always let a clerk allocate
   * against whichever lines they choose, because a clerk is a member of staff
   * taking a decision on the school's behalf.
   */
  parent_choice: 'due_only' | 'select';

  /**
   * Must the older instalment be cleared before a later one may be chosen?
   *
   * Only bites when `parent_choice` is `select`, and defaults ON — because a
   * school that lets families choose almost never means "choose in any order".
   * A parent paying Quarter 3 while Quarter 1 stands open leaves the school
   * with an arrear that is now harder to explain, the fine still running on it,
   * and a receipt that says the family has paid.
   *
   * The rule is by DATE, not by position: everything falling due strictly
   * earlier than a line must be in the same payment. Two heads due on the same
   * day are one tier and can be taken together or apart, which is the case a
   * strict line-by-line order would have made needlessly rigid.
   *
   * Enforced in `payMyChildsFees` against a freshly read card, not in the
   * checkbox. A rule that only greys a box is a decoration — see the note at
   * the top of `collection-rules.ts`.
   */
  parent_order_lock: boolean;
}

/**
 * Fee Settings — Wallet (0281, 0283).
 *
 * ── Why this is a settings block at all ────────────────────────────────────
 * Because holding a family's money is a policy decision, not a feature. A
 * school that has never wanted to do it must not find that its clerks now can:
 * an advance the office did not agree to take is a liability on the books with
 * nobody's authority behind it, and the first person to notice is an auditor.
 *
 * That is also why `enabled` defaults OFF, against the pattern of most of this
 * file. The usual rule is "default to how the product behaved before the
 * setting existed" — and before this, the product held nobody's money. Off IS
 * that behaviour.
 */
export interface WalletSettings {
  /**
   * May money be taken IN to be held?
   *
   * Deliberately one-directional, and this is the whole design of the switch.
   * Turning it off stops deposits and stops a clerk parking change; it does NOT
   * stop a family SPENDING a balance the school is already holding, and it does
   * not stop a payout.
   *
   * A switch that stopped all three would strand every rupee a school had
   * already taken — the families would be owed money they could neither spend
   * nor be given back, and the only way out would be turning the setting back
   * on. So "off" means "take no more", which is what a school switching it off
   * actually means, and the balances already held wind down the two ways they
   * always could.
   */
  enabled: boolean;

  /**
   * The most one family may hold on account. 0 means no ceiling.
   *
   * ── Why a ceiling is worth having ─────────────────────────────────────────
   * A wallet balance is money the school owes back. A school that is happy to
   * hold a term's fees in advance is usually not happy to hold ₹4,00,000 from
   * one family, and until there is a number the only control is a clerk's
   * judgement at a window.
   *
   * ── Why it is on the BALANCE and not on each deposit ─────────────────────
   * A per-deposit cap is trivially defeated by two deposits, and a school that
   * set one would believe it had a limit it did not have. The balance is the
   * thing the school is exposed to, so the balance is the thing capped —
   * checked as `balance + this deposit`, in `depositToWallet` and again where a
   * clerk parks change at the counter.
   *
   * Not enforced in the database, and that is a considered exception to this
   * module's usual rule. The ceiling is a policy a school changes; a balance
   * already over a newly-lowered ceiling is legitimate and has to keep
   * existing, and a check constraint would refuse the reversal of a deposit
   * that was fine when it was taken. The two acts that can breach it both go
   * through server actions, and both check.
   */
  max_balance: number;
}

export const DEFAULT_WALLET: WalletSettings = {
  // Off: the product held nobody's money before this existed, and that is the
  // behaviour a school which has never opened this screen must keep.
  enabled: false,
  // No ceiling. A cap invented on a school's behalf would refuse deposits it
  // has always taken on paper.
  max_balance: 0,
};

export const DEFAULT_GENERAL: GeneralSettings = {
  signatory_name: '',
  signatory_role: 'Principal',
  lock_collection: false,
  lock_reason: '',
  validate_reference: false,
  show_address_on_receipt: false,
  admission_no_padding: 0,
  backdate_days: 0,
};

export const DEFAULT_GLOBAL: GlobalSettings = {
  gateway_enabled: true,
  consume: 'fee_first',
  // Defaults ON. Every other setting in this file defaults to how the product
  // behaved before it existed; this one has no "before", and money leaving a
  // school unchecked is the wrong side to err on.
  refund_approval: true,
  // Off. Every other default in this file is "how the product behaved before
  // the setting existed", and this one has more riding on that than any of
  // them: the alternative silently re-bills the whole school.
  pro_rata: 'off',
  // Absorbed, and every rate zero. Same rule as `pro_rata`: the default is how
  // the product behaved before the setting existed, and this one decides what
  // appears on a family's card.
  convenience_fee: DEFAULT_CONVENIENCE_FEE,
  // The two figures the portal already offered. Letting families pick lines is
  // a decision a school takes, not one it discovers.
  parent_choice: 'due_only',
  // On, so a school that switches picking ON does not also, without meaning to,
  // switch off paying in order.
  parent_order_lock: true,
};

function bag(source: unknown, key: string): Record<string, unknown> {
  const outer = source && typeof source === 'object' ? (source as Record<string, unknown>) : {};
  const inner = outer[key];
  return inner && typeof inner === 'object' ? (inner as Record<string, unknown>) : {};
}

const text = (raw: Record<string, unknown>, key: string, fallback: string) =>
  typeof raw[key] === 'string' ? (raw[key] as string) : fallback;

const flag = (raw: Record<string, unknown>, key: string, fallback: boolean) =>
  typeof raw[key] === 'boolean' ? (raw[key] as boolean) : fallback;

const count = (raw: Record<string, unknown>, key: string, fallback: number) => {
  const value = Number(raw[key]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
};

/**
 * A rupee figure out of the bag. Unlike `count`, it keeps the paise.
 *
 * A wallet ceiling of ₹49,999.50 is not a figure any school would type, but a
 * figure silently floored to ₹49,999 is a ceiling that refuses a deposit the
 * school believes it allows — and the clerk meeting that refusal has no way to
 * see the half-rupee that caused it.
 */
const money = (raw: Record<string, unknown>, key: string, fallback: number) => {
  const value = Number(raw[key]);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : fallback;
};

/** Read General, tolerating anything. Same contract as `parseCollectionRules`. */
export function parseGeneralSettings(options: unknown): GeneralSettings {
  const raw = bag(options, 'general');
  return {
    signatory_name: text(raw, 'signatory_name', DEFAULT_GENERAL.signatory_name).slice(0, 80),
    signatory_role: text(raw, 'signatory_role', DEFAULT_GENERAL.signatory_role).slice(0, 60),
    lock_collection: flag(raw, 'lock_collection', DEFAULT_GENERAL.lock_collection),
    lock_reason: text(raw, 'lock_reason', DEFAULT_GENERAL.lock_reason).slice(0, 200),
    validate_reference: flag(raw, 'validate_reference', DEFAULT_GENERAL.validate_reference),
    show_address_on_receipt: flag(
      raw,
      'show_address_on_receipt',
      DEFAULT_GENERAL.show_address_on_receipt,
    ),
    admission_no_padding: Math.min(
      12,
      count(raw, 'admission_no_padding', DEFAULT_GENERAL.admission_no_padding),
    ),
    backdate_days: Math.min(366, count(raw, 'backdate_days', DEFAULT_GENERAL.backdate_days)),
  };
}

/** Read Wallet, tolerating anything. Same contract as `parseCollectionRules`. */
export function parseWalletSettings(options: unknown): WalletSettings {
  const raw = bag(options, 'wallet');
  return {
    enabled: flag(raw, 'enabled', DEFAULT_WALLET.enabled),
    /*
     * Capped at a crore, which is not a policy — it is the same ceiling every
     * money field in this module carries, so a mistyped figure cannot become a
     * limit no deposit could ever reach and which therefore reads as "off".
     */
    max_balance: Math.min(10_000_000, money(raw, 'max_balance', DEFAULT_WALLET.max_balance)),
  };
}

export function parseGlobalSettings(options: unknown): GlobalSettings {
  const raw = bag(options, 'global');
  return {
    gateway_enabled: flag(raw, 'gateway_enabled', DEFAULT_GLOBAL.gateway_enabled),
    consume: raw.consume === 'fine_first' ? 'fine_first' : 'fee_first',
    refund_approval: flag(raw, 'refund_approval', DEFAULT_GLOBAL.refund_approval),
    // Anything unrecognised reads as off. A stored value this build does not
    // know is not a reason to start prorating a school's bills on a guess.
    pro_rata: PRO_RATA_BASES.includes(raw.pro_rata as ProRataBasis)
      ? (raw.pro_rata as ProRataBasis)
      : DEFAULT_GLOBAL.pro_rata,
    convenience_fee: parseConvenienceFee(raw.convenience_fee),
    // Anything unrecognised reads as `due_only`, for the same reason an
    // unknown `pro_rata` reads as off: a stored value this build cannot
    // interpret is not a licence to widen what a parent may do.
    parent_choice: raw.parent_choice === 'select' ? 'select' : 'due_only',
    parent_order_lock: flag(raw, 'parent_order_lock', DEFAULT_GLOBAL.parent_order_lock),
  };
}

/**
 * The surcharge rate, read defensively.
 *
 * Every field is checked and every unrecognised value falls to "absorbed".
 * A stored bag this build does not understand must not be guessed at — the
 * guess would be a figure added to what a family is charged.
 */
function parseConvenienceFee(value: unknown): ConvenienceFeeConfig {
  if (typeof value !== 'object' || value === null) return DEFAULT_CONVENIENCE_FEE;
  const raw = value as Record<string, unknown>;
  const number = (key: string) => {
    const parsed = Number(raw[key]);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  };
  return {
    borne_by: raw.borne_by === 'parent' ? 'parent' : 'school',
    percent: number('percent'),
    fixed: number('fixed'),
    tax_percent: number('tax_percent'),
    cap: number('cap'),
  };
}

/**
 * Spread one payment across what is owed, in the school's configured order.
 *
 * Pure, and separate from the screen, because this is arithmetic a parent will
 * check: the counter uses it to distribute a lump sum, and G7 can call it.
 *
 * Lines are consumed in the order given — due date first, as the counter lists
 * them — and within a line, fine and fee in whichever order the school chose.
 */
export interface PayableLine {
  due: number;
  fine: number;
}

export interface Applied {
  fee: number;
  fine: number;
}

export function distribute(
  amount: number,
  lines: PayableLine[],
  order: GlobalSettings['consume'],
): Applied[] {
  let left = Math.max(0, amount);

  return lines.map((line) => {
    const take = (want: number) => {
      const given = Math.min(Math.max(0, want), left);
      left -= given;
      return given;
    };

    /**
     * Within a line the order decides which claim is met first. Across lines it
     * makes no difference, because a line is exhausted before the next begins.
     *
     * The two calls are sequenced by the setting; the returned object is not.
     * Building `{ fine, fee }` on one branch and `{ fee, fine }` on the other
     * gave two shapes for one type — invisible to TypeScript, and visible the
     * moment anything serialises the result, which the challan's frozen `lines`
     * column does.
     */
    let fee: number;
    let fine: number;

    if (order === 'fine_first') {
      fine = take(line.fine);
      fee = take(line.due);
    } else {
      fee = take(line.due);
      fine = take(line.fine);
    }

    return { fee, fine };
  });
}

/**
 * A student's address, assembled from the loose parts it is stored in.
 *
 * `students` has no address column: it lives in the `details` bag under
 * `addr_line1`, `addr_line2`, `city`, `state`, `pincode`, because the admission
 * form treats them as separate fields and a school edits them separately. A
 * document wants one line, so this is where the joining rule lives rather than
 * three copies of it across the receipt, the certificate and the challan.
 *
 * Empty parts are dropped rather than printed as commas, which is the whole
 * reason this is not a template expression.
 */
export function joinAddress(details: unknown): string {
  const bag = details && typeof details === 'object' ? (details as Record<string, unknown>) : {};
  return ['addr_line1', 'addr_line2', 'city', 'state', 'pincode']
    .map((key) => (typeof bag[key] === 'string' ? (bag[key] as string).trim() : ''))
    .filter(Boolean)
    .join(', ');
}

/**
 * The admission number as a bank wants to read it on a challan.
 *
 * A school whose numbers run 7 to 3276 hands a bank five different widths, and
 * bulk challan readers key on a fixed-width field. Padding is only applied to
 * a number that is entirely digits: `2024/117` is not a short number, it is a
 * different shape, and zero-padding it would produce a value that matches
 * nothing.
 */
export function padAdmissionNo(value: string | null, width: number): string {
  const raw = (value ?? '').trim();
  if (width <= 0 || raw.length >= width || !/^\d+$/.test(raw)) return raw;
  return raw.padStart(width, '0');
}

/**
 * The tokens every printed fee document shares.
 *
 * One function rather than three copies, so a school that sets a signatory sees
 * it on the certificate, the receipt and the challan without three separate
 * bugs being fixed three times.
 */
export function documentValues(
  general: GeneralSettings,
  details: unknown,
): Record<string, string> {
  return {
    signatory_name: general.signatory_name,
    signatory_role: general.signatory_role,
    // Off means the token renders empty, not that it renders literally. A
    // school that has already handed out a template must never discover a raw
    // `{{student_address}}` on a document a parent is holding.
    student_address: general.show_address_on_receipt ? joinAddress(details) : '',
  };
}
