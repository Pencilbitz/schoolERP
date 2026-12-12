import {
  MODES_WITHOUT_REFERENCE,
  MODE_LABELS,
  type CollectionRules,
  type PaymentMode,
} from '@/features/fees/collection-rules';

/**
 * What each payment mode actually asks for — one table, read by both sides.
 *
 * ── The problem this replaces ──────────────────────────────────────────────
 * The counter asked every non-cash mode for one thing called "Reference
 * number", and asked it in exactly the same words whether the clerk was holding
 * a cheque, a card slip or a UPI screenshot. So the field was frequently left
 * empty, frequently filled with the wrong thing, and a cheque — which is a
 * number AND a date AND a drawn-on bank — could only ever record a third of
 * itself. "Reference number" is not a question anybody at a counter is
 * answering; "Cheque number" is.
 *
 * ── Why it is a table and not a switch in the form ─────────────────────────
 * Because the form is not where rules live. `recordStudentFee` accepts whatever
 * is posted to it, so a mode's requirements have to be checkable on the server
 * from the same description the form drew itself from — otherwise the two drift
 * and the screen starts promising something the action does not enforce, or
 * refusing something it would have accepted. `validateInstrument` below is that
 * one check, called from both.
 *
 * ── What this deliberately does NOT do ─────────────────────────────────────
 * It does not make anything compulsory that was not compulsory before. The
 * module's standing rule is that a school which has never opened the settings
 * screen behaves exactly as it did — so whether the instrument NUMBER is
 * required is still `rules.require_reference`, unchanged, and the two new
 * fields are optional everywhere. What is new is that a field which IS filled
 * gets checked: a cheque dated next week is refused, because there is no reading
 * of the world in which that is right.
 */

/** The three things an instrument can carry beyond the amount. */
export type InstrumentField = 'reference' | 'instrument_date' | 'instrument_bank';

export interface InstrumentFieldSpec {
  key: InstrumentField;
  /** What the clerk is actually being asked, in the words of the thing in their hand. */
  label: string;
  placeholder?: string;
  /** Under the field. Says what to copy, not what the field is. */
  hint?: string;
  /**
   * Compulsory whatever the school has configured.
   *
   * Nothing sets this today, deliberately — see the note above. It exists so a
   * later "cheques must carry a date" rule has somewhere to go that both the
   * form and the action already read.
   */
  alwaysRequired?: boolean;
}

export interface ModeSpec {
  /** One line under the mode's name, saying what this mode means. */
  hint: string;
  fields: InstrumentFieldSpec[];
  /**
   * May one of these be split across several children? (0279)
   *
   * True for the two modes where the school is holding ONE physical thing worth
   * more than one receipt — a cheque and a demand draft. False everywhere else,
   * and not as a restriction: a card swipe, a UPI collect and a bank transfer
   * are each already one transaction per payment with a reference the bank
   * issued, and cash is counted per payment. Pooling those would invent a shared
   * instrument that does not exist and give it a number the bank never heard of.
   */
  poolable?: boolean;
  /**
   * The remark is the only record of how this arrived, so it is asked for.
   *
   * True only for `other`, whose whole meaning is "none of the above" — a
   * receipt filed under it with a blank remark says nothing at all about where
   * the money came from.
   */
  requiresRemark?: boolean;
}

const DATED = (label: string, hint: string): InstrumentFieldSpec => ({
  key: 'instrument_date',
  label,
  hint,
});

export const MODE_SPECS: Record<PaymentMode, ModeSpec> = {
  cash: {
    hint: 'Counted at the counter. There is no cheque or draft to record.',
    fields: [],
  },
  /**
   * No money arrives, so there is nothing to describe (0281).
   *
   * Present in the table rather than special-cased out of it, because every
   * caller here indexes `MODE_SPECS[mode]` and a missing key would be a crash
   * on a screen showing a payment that had already been taken. Not poolable, no
   * fields, no remark: what the receipt is drawn against is the passbook, and
   * the passbook says more than a reference box ever could.
   */
  wallet: {
    hint: 'Spent out of the balance the school is holding for this student.',
    fields: [],
  },
  cheque: {
    hint: 'Not money yet — it clears, or it comes back.',
    poolable: true,
    fields: [
      {
        key: 'reference',
        label: 'Cheque number',
        placeholder: '004417',
        hint: 'The six digits along the bottom of the leaf.',
      },
      DATED('Cheque date', 'The date written on the cheque, not today.'),
      {
        key: 'instrument_bank',
        label: 'Drawn on',
        placeholder: 'HDFC Bank, Anna Nagar',
        hint: 'The parent\'s bank, which is what goes on the deposit slip.',
      },
    ],
  },
  dd: {
    hint: 'A draft is already paid for, so it cannot bounce.',
    poolable: true,
    fields: [
      { key: 'reference', label: 'Draft number', placeholder: '112233' },
      DATED('Draft date', 'The date printed on the draft.'),
      {
        key: 'instrument_bank',
        label: 'Issued by',
        placeholder: 'State Bank of India',
        hint: 'The bank that issued the draft.',
      },
    ],
  },
  challan: {
    hint: 'Paid into the school’s account at a bank counter.',
    fields: [
      {
        key: 'reference',
        label: 'Challan number',
        placeholder: 'On the stamped slip',
        hint: 'The number the bank stamped, not the one this system issued.',
      },
      DATED('Deposited on', 'The date the bank stamped the slip.'),
    ],
  },
  online: {
    hint: 'A transfer that has already been credited. Check the bank statement before accepting it.',
    fields: [
      {
        key: 'reference',
        label: 'UTR / transaction reference',
        placeholder: 'HDFCN52026090112345',
        hint: 'From the statement or the parent’s confirmation.',
      },
      DATED('Transferred on', 'The value date on the statement.'),
    ],
  },
  card: {
    hint: 'Swiped or tapped on the school’s card machine.',
    fields: [
      {
        key: 'reference',
        label: 'Approval code',
        placeholder: '004417',
        hint: 'The approval or RRN on the card machine slip.',
      },
    ],
  },
  qr: {
    hint: 'Scanned at the counter. Confirm the app showed success before accepting it.',
    fields: [
      {
        key: 'reference',
        label: 'UPI reference',
        placeholder: '426512345678',
        hint: 'The 12-digit reference in the parent’s app.',
      },
    ],
  },
  other: {
    hint: 'Anything the list above does not cover. Say what it was.',
    fields: [
      { key: 'reference', label: 'Reference', placeholder: 'If it has one' },
    ],
    requiresRemark: true,
  },
};

/** Does this mode ask for this field at all? */
export function modeAsks(mode: PaymentMode, field: InstrumentField): boolean {
  return MODE_SPECS[mode].fields.some((spec) => spec.key === field);
}

/**
 * Is the instrument number compulsory for this mode at this school?
 *
 * Exactly the rule that was there before this module existed — the school's
 * `require_reference` flag, exempting the modes that have no number to quote.
 * Restated here so the form and the action ask one function rather than
 * repeating the condition, which is how the two came to differ in the first
 * place.
 */
export function referenceRequired(mode: PaymentMode, rules: CollectionRules): boolean {
  return rules.require_reference && !MODES_WITHOUT_REFERENCE.includes(mode);
}

export interface InstrumentValues {
  reference: string;
  instrument_date: string;
  instrument_bank: string;
  remark: string;
}

/** Field key → what is wrong with it. Empty means the payment may be saved. */
export type InstrumentErrors = Partial<Record<InstrumentField | 'remark', string>>;

/**
 * How stale a cheque may be before the screen says so.
 *
 * Three months is the banking rule in India: a cheque is valid for three months
 * from the date written on it and a bank will return it after that. This is a
 * WARNING and not a refusal — a school entering an old book, or recording a
 * cheque it has already banked, is doing something legitimate, and refusing it
 * would send them to a paper receipt book. It is the clerk holding the leaf who
 * can tell the difference, so they are told rather than stopped.
 */
export const CHEQUE_STALE_DAYS = 90;

/**
 * Everything wrong with the instrument, in one pass.
 *
 * Pure, so the form can call it on every keystroke and `recordStudentFee` can
 * call it on what was actually posted. Both get the same sentences, which is
 * the point: a clerk should never be refused by the server in different words
 * from the ones the screen was using.
 *
 * `paidOn` is the day the money was taken (0277), and it is what a date is
 * compared against rather than "now" — on a back-dated receipt, "the future"
 * means after the day it was collected.
 */
export function validateInstrument(
  mode: PaymentMode,
  values: InstrumentValues,
  rules: CollectionRules,
  paidOn: string,
): InstrumentErrors {
  const errors: InstrumentErrors = {};
  const spec = MODE_SPECS[mode];
  const reference = values.reference.trim();
  const bank = values.instrument_bank.trim();
  const date = values.instrument_date.trim();

  const asksReference = modeAsks(mode, 'reference');

  if (asksReference && !reference && referenceRequired(mode, rules)) {
    const label = spec.fields.find((f) => f.key === 'reference')?.label ?? 'Reference';
    errors.reference = `${label} is required — this school does not take ${MODE_LABELS[
      mode
    ].toLowerCase()} without one.`;
  }

  /**
   * A number typed against a mode that has none.
   *
   * Cash is the case: there is no instrument, so anything in the box is either
   * a note the clerk meant to put in Remarks or a mode chosen by mistake.
   * Caught rather than silently dropped, because a receipt whose reference
   * quietly disappeared is one nobody can reconcile later.
   */
  if (!asksReference && reference) {
    errors.reference = `${MODE_LABELS[mode]} has no reference number. Put it in the remark instead.`;
  }

  if (!modeAsks(mode, 'instrument_bank') && bank) {
    errors.instrument_bank = `${MODE_LABELS[mode]} has no bank to record.`;
  }

  if (!modeAsks(mode, 'instrument_date') && date) {
    errors.instrument_date = `${MODE_LABELS[mode]} has no date of its own.`;
  }

  if (date && modeAsks(mode, 'instrument_date')) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      errors.instrument_date = 'Use a real date.';
    } else if (date > paidOn) {
      // Compared against the payment date, not against today: a post-dated
      // cheque is not money, and taking one dated after the day it was
      // collected would put a receipt in the book for funds nobody has.
      const label = spec.fields.find((f) => f.key === 'instrument_date')?.label ?? 'Date';
      errors.instrument_date = `${label} cannot be after the payment date.`;
    }
  }

  if (spec.requiresRemark && !values.remark.trim()) {
    errors.remark = 'Say how this payment arrived — it is the only record of it.';
  }

  for (const field of spec.fields) {
    if (!field.alwaysRequired) continue;
    const value = values[field.key].trim();
    if (!value) errors[field.key] = `${field.label} is required.`;
  }

  return errors;
}

/**
 * A cheque old enough that a bank would refuse it — a caution, never a refusal.
 *
 * Returns the number of days, or null when there is nothing to say. Only ever
 * asked about instruments that go stale; a demand draft has its own validity
 * and a transfer has already happened.
 */
export function staleBy(
  mode: PaymentMode,
  instrumentDate: string,
  paidOn: string,
): number | null {
  if (mode !== 'cheque' || !instrumentDate) return null;
  const from = Date.parse(`${instrumentDate}T00:00:00`);
  const to = Date.parse(`${paidOn}T00:00:00`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  const days = Math.round((to - from) / 86_400_000);
  return days > CHEQUE_STALE_DAYS ? days : null;
}
