import { z } from 'zod';

import { PAYMENT_MODES, RECEIPT_MODES } from '@/features/fees/collection-rules';
import { HEAD_TAX_MODES, TAX_BASES, TAX_SPLITS } from '@/features/fees/tax-policy';

/**
 * Fee configuration schemas.
 *
 * Kept out of `actions.ts` because that module is `'use server'` and may export
 * only async functions — a schema exported from it arrives at the client as
 * `undefined`, and `zodResolver(undefined)` throws when the dialog mounts.
 */

const optionalText = (max = 200) =>
  z.union([z.string().trim().max(max), z.literal(''), z.null()]).optional();

const isoDate = (message = 'Use a valid date') =>
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, message);

const optionalIsoDate = () => z.union([isoDate(), z.literal(''), z.null()]).optional();

/**
 * A sum of money, as this module accepts one.
 *
 * ── Why the decimal places are checked rather than rounded ─────────────────
 * Every money column here is `numeric(12, 2)`, and Postgres ROUNDS silently on
 * the way in: a clerk who types 1234.567 gets a receipt for 1234.57 and no
 * indication that the figure they entered is not the figure on the paper. For
 * one receipt that is trivial; for an imported price list it is a structure
 * that disagrees with its source by a few paise per line and nobody can say
 * where the difference came from.
 *
 * ── Why the ceiling is here at all ────────────────────────────────────────
 * `numeric(12, 2)` holds ten digits before the point, so the database would
 * take 99,999,999.99 without complaint. Ten million is not a limit on what a
 * school may charge — it is a typo guard, and it is the same one
 * `feeConcessionSchema` has used since it was written. A school that genuinely
 * bills more than this per line has a different problem.
 */
/**
 * The paise rule, in one place.
 *
 * `noun` names the figure in the negative-value message and nothing else. It
 * exists because the concession editor labels its field "Value" — it holds a
 * percentage as often as a rupee figure — and telling that form "An amount
 * cannot be negative" describes a field it does not have. One rule about
 * decimal places, worded for the screen it is refusing.
 */
const money = (max = 10_000_000, noun = 'An amount') =>
  z.coerce
    .number()
    .refine((value) => Number.isFinite(value), 'Enter a number')
    .refine((value) => value >= 0, `${noun} cannot be negative`)
    .refine((value) => value <= max, 'That amount is not plausible — check the figure')
    .refine(
      // Compared as integers: 0.07 * 100 is 7.000000000000001 in binary
      // floating point, and a naive `% 0.01` test rejects perfectly good money.
      (value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6,
      'Money is kept to two decimal places',
    );

/** The palette the category and fee-type pickers offer. */
export const FEE_COLOURS = ['sky', 'amber', 'lime', 'emerald', 'rose', 'violet'] as const;

/**
 * What a head IS — a different question from how often it repeats. Transport is
 * recurring AND optional; an admission fee is neither; an adhoc charge is
 * neither but gets raised anyway.
 */
export const FEE_NATURES = ['mandatory', 'optional', 'adhoc', 'new_admission'] as const;

export const FEE_NATURE_LABELS: Record<(typeof FEE_NATURES)[number], string> = {
  mandatory: 'Mandatory',
  optional: 'Optional',
  adhoc: 'Adhoc',
  new_admission: 'New admission only',
};

/**
 * Class maps are session scoped, so every one of them carries the session the
 * classes belong to. The database holds that session to the class's own through
 * a composite key; this is the form's half of the same rule.
 */
const classMap = z.object({
  academic_session_id: z.uuid('Pick a session'),
  class_ids: z.array(z.uuid()).default([]),
});

/**
 * The two kinds of account fee collection is reported under (0187).
 *
 * `liability` is not a nicety: a refundable deposit is money the school holds
 * on a family's behalf, and totalling it as collection overstates what the
 * school earned by whatever it will have to hand back.
 */
export const LEDGER_GROUPS = ['income', 'liability'] as const;

export const LEDGER_GROUP_LABELS: Record<(typeof LEDGER_GROUPS)[number], string> = {
  income: 'Income — the school earned it',
  liability: 'Liability — the school is holding it',
};

export const feeLedgerSchema = z.object({
  name: z.string().trim().min(2, 'Ledger name is required').max(80),
  code: optionalText(20),
  ledger_group: z.enum(LEDGER_GROUPS).default('income'),
  description: optionalText(200),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number().int().min(0).default(0),
});

/**
 * Who a head reaches, beyond the classes it is mapped to (0188).
 *
 * Every field here defaults to the answer the module gave before it existed —
 * no gender, no window, every category — so a head nobody has narrowed behaves
 * exactly as it did.
 */
export const FEE_GENDERS = ['male', 'female', 'other'] as const;

export const FEE_GENDER_LABELS: Record<(typeof FEE_GENDERS)[number], string> = {
  male: 'Boys only',
  female: 'Girls only',
  other: 'Other only',
};

export const feeTypeSchema = classMap.extend({
  name: z.string().trim().min(2, 'Fee type name is required').max(80),
  code: optionalText(20),
  label: optionalText(40),
  /**
   * The tile colour, and optional on purpose.
   *
   * The editor asks for it — a school's fee grid is twenty heads whose names
   * begin with the same two words, and the office already thinks of transport
   * as the amber one. Absent it is not "sky": `saveFeeType` paints a new head
   * from its name and leaves an existing one exactly as it is, which is what
   * stops an untouched picker repainting a card on the next unrelated save.
   * See `autoFeeColour`.
   */
  colour: z.enum(FEE_COLOURS).optional(),
  nature: z.enum(FEE_NATURES).default('mandatory'),
  /**
   * Where this head lands in the books (0187). Null is not mapped yet, which
   * the reports say out loud rather than dropping the collection.
   */
  ledger_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  /** Who it reaches (0188). Empty string is the picker's "everyone". */
  applies_to_gender: z.union([z.enum(FEE_GENDERS), z.literal(''), z.null()]).optional(),
  /** No ids means every category — the convention `fee_fine_heads` set. */
  category_ids: z.array(z.uuid()).default([]),
  // Two switches, not one. Hiding a head and showing it as pay-at-office are
  // different promises, and collapsing them makes "cash only" indistinguishable
  // from "none of the parent's business".
  show_in_parent_portal: z.boolean().default(true),
  payable_online: z.boolean().default(true),
  is_refundable_deposit: z.boolean().default(false),
  /**
   * What this head does about the school's tax rule (0270).
   *
   * Defaulted to `default` rather than required, so an import or an older
   * client that knows nothing about tax creates a head on the school's rate —
   * which is the state every head created before 0270 is in.
   */
  tax_mode: z.enum(HEAD_TAX_MODES).default('default'),
  /**
   * Only read when `tax_mode` is `custom`. The editor clears it otherwise.
   *
   * `z.null()` FIRST, for the same reason as `max_amount` below — and here the
   * consequence was money rather than a refused form. `z.coerce.number()`
   * accepts null and returns 0, so a head switched to "its own rate" with the
   * box left empty arrived at the check below already holding 0, not null. The
   * guard asks `tax_percent === null`, which could therefore never be true: the
   * head saved silently as **taxed at 0%** instead of being refused, and the tax
   * the school meant to charge was simply not charged.
   */
  tax_percent: z
    .union([z.null(), z.coerce.number().min(0, 'A rate cannot be negative').max(100, 'A rate cannot exceed 100%')])
    .optional(),
  /**
   * The ceiling on one adhoc charge raised under this head (0271).
   *
   * Only read when `nature` is 'adhoc' — every other nature is priced by a
   * structure, and a ceiling on a price list means nothing. Null is no ceiling,
   * which is what the editor sends when the box is left empty.
   *
   * `z.null()` and the empty string come FIRST, and the order is load-bearing.
   * `money()` is built on `z.coerce.number()`, which accepts null and '' and
   * turns both into 0 — so with `money()` first the union resolved the editor's
   * own default of null to the NUMBER ZERO before `z.null()` was ever tried,
   * and the ceiling check below then refused it. The box is only rendered for
   * an adhoc head, so on every other nature the message had no field to appear
   * under: the form simply stopped submitting, with no error, no request and no
   * way to tell what was wrong. No fee head of any other nature could be
   * created at all — which is step one of the whole module.
   */
  max_amount: z.union([z.null(), z.literal(''), money()]).optional(),
  description: optionalText(200),
  is_recurring: z.boolean().default(false),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number().int().min(0).default(0),
})
  .superRefine((value, ctx) => {
    /*
     * A head asking for its own tax rate has to name one. 0270 refuses it in
     * the database too; this is the half that puts the message under the empty
     * box rather than as a failed save carrying a constraint name.
     */
    if (value.tax_mode === 'custom' && (value.tax_percent === null || value.tax_percent === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['tax_percent'],
        message: "Name the rate this head is taxed at, or put it back on the school's rate.",
      });
    }

    /*
     * A ceiling of zero is not a ceiling — it is a head nobody can ever be
     * charged under, saved from a form that reads as though a limit was set.
     * 0271 refuses it in the database too; this puts the message under the box.
     *
     * Asked only of an adhoc head, because that is the only nature whose box is
     * rendered and the only nature whose ceiling is ever read. A message on a
     * field nobody can see is a form that refuses without saying why.
     */
    if (value.nature === 'adhoc' && typeof value.max_amount === 'number' && value.max_amount <= 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_amount'],
        message: 'A limit of zero charges no one. Leave it blank for no limit.',
      });
    }
  });

export const feeCategorySchema = classMap.extend({
  name: z.string().trim().min(2, 'Category name is required').max(80),
  code: optionalText(20),
  /**
   * Optional, and the editor no longer sends it — the tile colour is derived
   * from the name on create and left alone on save. Kept in the shape so a
   * category whose colour a school did choose keeps it, and so an import that
   * carries one is still accepted.
   */
  colour: z.enum(FEE_COLOURS).optional(),
  is_rte: z.boolean().default(false),
  description: optionalText(200),
});

/**
 * Putting students into a category.
 *
 * A category is less a property of a child than a decision about how to charge
 * them, and schools take that decision in batches — "this whole class is
 * General, these four are Staff Ward, that one is RTE". So this carries a list
 * rather than one id, and the screen that posts it is a roll with tick boxes.
 *
 * `category_id` is nullable on purpose. Taking a student back out of every
 * category has to be possible: an RTE allocation made by mistake changes what a
 * family is billed, and a form that could only ever set a category would leave
 * the correction to somebody with database access.
 *
 * The ceiling is a class-sized number rather than a school-sized one. Not a
 * performance limit — it is the same reason the assignment screens work a class
 * at a time: an action that could silently reprice nine hundred children from
 * one click is not one anybody should be able to take by accident.
 */
/**
 * Taking an optional head up, for a batch of students.
 *
 * ── Why this schema exists at all ──────────────────────────────────────────
 * `nature = 'optional'` has always meant "charged only to a family who took it
 * up", and outside transport nothing in the product could record that a family
 * had. The head was priced and billed to nobody. This is the statement that was
 * missing, and 0267 is the table it is written to.
 *
 * `taking_up` is one boolean rather than two actions because it is one
 * decision, and the screen that posts it is a roll with tick boxes: the clerk
 * selects children and says in or out. Correcting a mistake is the same act as
 * making the allocation, which is why removal is not a second, scarier control.
 *
 * The ceiling is class-sized, on the same reasoning as the category assignment:
 * a screen that could put nine hundred children onto a priced head from one
 * click is not one anybody should be able to reach by accident.
 */
export const optionalFeeTakeUpSchema = z.object({
  fee_type_id: z.uuid(),
  academic_session_id: z.uuid(),
  student_ids: z
    .array(z.uuid())
    .min(1, 'Pick at least one student')
    .max(200, 'Too many students at once — do it a class at a time'),
  taking_up: z.boolean(),
  /**
   * When they joined it. Blank means today, which is what a clerk ticking a box
   * in October means — and it matters, because the billing engine overlaps this
   * against each instalment's own period rather than charging the year.
   */
  starts_on: optionalIsoDate(),
});

/**
 * Raising an adhoc charge, on a batch of students (0271).
 *
 * ── Why it carries the amount and the take-up schema does not ──────────────
 * An optional head is PRICED by a structure and the take-up only says who is in
 * it. An adhoc head is never on a structure at all — that is what its nature
 * means — so the figure has nowhere else to live. It arrives here, once, and
 * applies to every student in the batch: "₹500 breakage, these four children"
 * is one decision, and four amounts would be four decisions typed on one form.
 *
 * ── Why the reason is required ─────────────────────────────────────────────
 * This is the one line on a bill no price list explains. A parent standing at
 * the counter asking what a ₹1,500 charge is must be answerable from the row,
 * and "Adhoc charge" typed by a form that made the field optional answers
 * nothing three months later.
 *
 * The ceiling itself is NOT checked here: it lives on the head, the head is
 * read on the server, and a client-side copy of a limit is one that goes stale
 * the moment somebody edits the head in another tab. The action checks it, and
 * 0271's trigger checks it again.
 */
export const adhocChargeSchema = z
  .object({
    fee_type_id: z.uuid(),
    academic_session_id: z.uuid(),
    student_ids: z
      .array(z.uuid())
      .min(1, 'Pick at least one student')
      .max(200, 'Too many students at once — do it a class at a time'),
    amount: money().refine((value) => value > 0, 'Enter an amount greater than zero'),
    /** Blank means today — a charge raised at a counter is raised now. */
    charged_on: optionalIsoDate(),
    /** Blank means payable on sight, which is what a breakage slip means. */
    due_on: optionalIsoDate(),
    reason: z
      .string()
      .trim()
      .min(3, 'Say what this charge is for — nothing else on the bill explains it')
      .max(200),
  })
  .refine((value) => !value.due_on || !value.charged_on || value.due_on >= value.charged_on, {
    message: 'A charge cannot be due before it was raised',
    path: ['due_on'],
  });

export type AdhocChargeInput = z.input<typeof adhocChargeSchema>;

/**
 * Withdrawing one.
 *
 * A charge with a receipt against it is refused by the database (0271 restricts
 * the allocation's foreign key), and the action says so in words rather than
 * passing the constraint name through — a charge that has been paid is undone
 * by refunding it, not by deleting the evidence that it was raised.
 */
export const adhocChargeDeleteSchema = z.object({ id: z.uuid() });

export const feeCategoryAssignSchema = z.object({
  student_ids: z
    .array(z.uuid())
    .min(1, 'Pick at least one student')
    .max(200, 'Too many students at once — do it a class at a time'),
  category_id: z.uuid().nullable(),
});

/**
 * One installment of a plan, with its two pairs of dates.
 *
 * The due pair is what a parent sees and what a fine keys off. The period pair
 * is what the installment COVERS, and is what pro rata is computed over. They
 * are not interchangeable: an installment covering July–September can perfectly
 * well be due in June, and charging a August joiner pro rata over the
 * collection window rather than the period covered is simply the wrong sum.
 */
export const feeScheduleInstallmentSchema = z
  .object({
    /**
     * Carried so an edit updates the installment rather than replacing it.
     * Structure prices point at these rows with `on delete restrict`, so a save
     * that deleted and re-inserted every installment would either fail on a
     * schedule in use or quietly orphan what was priced against it.
     */
    id: z.uuid().optional(),
    seq: z.coerce.number().int().min(1),
    name: z.string().trim().min(1, 'Name the instalment').max(60),
    due_start_date: isoDate('The instalment needs a due date'),
    due_end_date: isoDate('The instalment needs an overdue date'),
    period_start_date: optionalIsoDate(),
    period_end_date: optionalIsoDate(),
  })
  .refine((v) => v.due_end_date >= v.due_start_date, {
    message: 'Overdue cannot fall before the due date',
    path: ['due_end_date'],
  })
  .refine(
    (v) => !v.period_start_date || !v.period_end_date || v.period_end_date >= v.period_start_date,
    { message: 'The period cannot end before it starts', path: ['period_end_date'] },
  );

export const feeScheduleSchema = classMap
  .extend({
    name: z.string().trim().min(2, 'Give the schedule a name').max(80),
    description: optionalText(200),
    is_active: z.boolean().default(true),
    installments: z
      .array(feeScheduleInstallmentSchema)
      .min(1, 'A schedule needs at least one instalment'),
    /**
     * Why a due date is moving, when one is.
     *
     * Optional and deliberately not on the instalment: a school extending a
     * quarter gives one reason for the act, not four identical ones for the four
     * lines it touched. It is recorded against every line that actually moved
     * (0273) and ignored entirely on a save that moved none.
     */
    due_date_reason: optionalText(300),
  })
  // Checked here rather than left to the unique index, so the form says which
  // row is the duplicate instead of the save failing with a constraint name.
  .refine(
    (v) => new Set(v.installments.map((i) => i.seq)).size === v.installments.length,
    { message: 'Two instalments share a position', path: ['installments'] },
  );

export const CONCESSION_KINDS = ['general', 'staff', 'sibling', 'smart_pay'] as const;

export const CONCESSION_KIND_LABELS: Record<(typeof CONCESSION_KINDS)[number], string> = {
  general: 'General',
  staff: 'Staff',
  sibling: 'Sibling',
  smart_pay: 'Smart Pay',
};

/** What each kind means, said where a school is choosing between them. */
export const CONCESSION_KIND_NOTES: Record<(typeof CONCESSION_KINDS)[number], string> = {
  general: 'No eligibility test — the school decides who gets it.',
  staff: 'Only a staff member\u2019s child qualifies.',
  sibling: 'Only where a sibling is already enrolled.',
  smart_pay: 'An early-payment discount.',
};

export const feeConcessionSchema = z
  .object({
    name: z.string().trim().min(2, 'Concession name is required').max(80),
    code: optionalText(20),
    kind: z.enum(CONCESSION_KINDS).default('general'),
    // The screens call this Logic: Fixed Amount or Fixed Percentage.
    concession_type: z.enum(['percent', 'amount']).default('percent'),
    value: money(10_000_000, 'Value'),
    description: optionalText(200),
    is_active: z.boolean().default(true),
  })
  .refine((values) => values.concession_type !== 'percent' || values.value <= 100, {
    message: 'A percentage concession cannot exceed 100',
    path: ['value'],
  });

/**
 * Giving one student a concession.
 *
 * There is no fee type here on purpose. A concession already carries the heads
 * and instalments it reaches, per class, in `fee_concession_targets` — asking
 * again at the moment of assignment would let a clerk point a Tuition-only
 * discount at Transport, and the two answers would then disagree with no way to
 * tell which was meant.
 */
export const studentConcessionSchema = z.object({
  student_id: z.uuid('Pick a student'),
  concession_id: z.uuid('Pick a concession'),
  remark: optionalText(200),
});

/**
 * A one-off discount raised at the counter, against named bill lines (0334).
 *
 * ── Why the LINES and not the head ─────────────────────────────────────────
 * `fee_concession_targets` may name a head with a null instalment, meaning
 * "every instalment of it" — and the card applies the concession's value once
 * PER INSTALMENT. So a scheme reading "₹2,000 off Tuition" takes ₹2,000 off
 * each of four quarters, which is the correct behaviour for a policy and a
 * ₹6,000 accident for a clerk who meant "₹2,000 off the tuition this year".
 *
 * A one-off discount therefore names the exact lines it comes off, instalment
 * included, and the dialog quotes the total before it is raised. Nothing is
 * inferred: the school gives away precisely the lines somebody ticked.
 */
export const adhocConcessionLineSchema = z.object({
  fee_type_id: z.uuid(),
  /** Null for a head charged for the year with no schedule behind it. */
  installment_id: z.uuid().nullable(),
});

export const adhocConcessionSchema = z.object({
  student_id: z.uuid('Pick a student'),
  class_id: z.uuid('This student is not in a class, so nothing can be targeted'),
  academic_session_id: z.uuid('Pick the year this discount belongs to'),
  lines: z.array(adhocConcessionLineSchema).min(1, 'Pick at least one line to discount'),
  concession_type: z.enum(['amount', 'percent']),
  value: z.number().positive('A discount has to be more than nothing'),
  /* The sentence the parent is owed and the approver has to judge. Not
     optional: an adhoc discount with no reason is money off a bill that nobody
     can account for later, which is the whole thing this queue exists to
     prevent. */
  reason: z.string().trim().min(3, 'Say what this discount is for').max(200),
});

/**
 * A named ceiling on what one person may give away, and who is on it (0336).
 *
 * ── Why the whole membership is sent ───────────────────────────────────────
 * The same convention every list in this module follows: the screen sends its
 * whole answer, so "take this person off" is expressible. A diff would make a
 * removal indistinguishable from a person the form simply did not mention.
 */
export const discountLimitSchema = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(2, 'Give the limit a name people will recognise').max(60),
    /* Null is "no ceiling of that kind" — a school that only cares about rupees
       leaves the percentage empty, and vice versa. */
    max_amount: z.number().min(0).nullable(),
    max_percent: z.number().min(0).max(100, 'A discount cannot exceed 100%').nullable(),
    is_active: z.boolean().default(true),
    members: z.array(z.uuid()).max(200),
  })
  .superRefine((value, ctx) => {
    // A group with neither ceiling restricts nothing and would sit on a
    // settings screen looking like a control. Say so where it is typed.
    if (value.max_amount === null && value.max_percent === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['max_amount'],
        message: 'Set a rupee limit, a percentage limit, or both. Otherwise this limits nothing.',
      });
    }
  });

export const CONCESSION_DECISIONS = ['approved', 'rejected'] as const;

/**
 * The second signature.
 *
 * The reason is not optional and not short: `AUDIT_EVENTS['fee.concession']`
 * declares `requiresReason`, and a rejection a parent will be told about needs
 * to say something more than "no". Ten characters is the audit wrapper's own
 * floor, restated here so the form can mark the field rather than failing the
 * submit with a sentence about the trail.
 */
export const concessionDecisionSchema = z.object({
  id: z.uuid(),
  decision: z.enum(CONCESSION_DECISIONS),
  reason: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters — this is recorded permanently.')
    .max(300),
  /**
   * Granted at a different figure than it was asked for (0336).
   *
   * Optional, and ignored on a refusal — there is nothing to amend about a
   * request nobody is granting. `raiseAdhocConcession` writes the proposal and
   * this is where an approver says "yes, but ₹1,200", which is the commonest
   * real answer to a discount request and used to require a refusal, a phone
   * call and a second request.
   *
   * Refused on a CATALOGUE concession by the action, not by this schema, since
   * only the action can see which kind it is: a scheme's value is shared by
   * every student holding it, so amending one child's approval would silently
   * re-price all of them.
   */
  amended_value: z.number().positive().optional(),
});

/**
 * A routing rule: "money for THIS goes THERE".
 *
 * ── Why every scope is optional and none of them is a list ─────────────────
 * Each of class, head and instalment may be left blank, meaning "any". Blank is
 * the whole mechanism — it is how a school says "all transport, whatever the
 * class" without enumerating classes, and how the school-wide default is
 * expressed at all.
 *
 * They are single values rather than lists because a rule matching four classes
 * is four rules, and four rules can each be read, changed and retired on their
 * own. A list would collapse them into one row that resolves four ways and
 * cannot be partly undone.
 *
 * ── What the database checks that this cannot ──────────────────────────────
 * That a class belongs to the session named (a composite foreign key), and that
 * no two live rules share a scope (five partial unique indexes, because every
 * scoping column is nullable and nulls are distinct). Both are refusals this
 * schema has no way to make, and `saveFeePaymentRoute` turns them into
 * sentences.
 */
export const feePaymentRouteSchema = z
  .object({
    academic_session_id: z.uuid('Pick a session'),
    class_id: z.union([z.uuid(), z.null()]).default(null),
    fee_type_id: z.union([z.uuid(), z.null()]).default(null),
    installment_id: z.union([z.uuid(), z.null()]).default(null),
    /**
     * Optional since 0268. A school that collects at a counter has no merchant
     * account and still has to be able to say which bank a fee belongs in.
     */
    gateway_id: z.union([z.uuid(), z.null()]).default(null),
    bank_account_id: z.union([z.uuid(), z.null()]).default(null),
    sort_order: z.coerce.number().int().min(0).default(0),
    note: optionalText(200),
  })
  /*
   * The check constraint, restated so the refusal names a field.
   *
   * The database refuses a route that names neither, and it is right to — but
   * a constraint violation surfaces as a sentence about a constraint. Said
   * here, it lands on the bank picker, which is the field the reader most
   * likely meant to fill.
   */
  .refine((value) => value.gateway_id !== null || value.bank_account_id !== null, {
    path: ['bank_account_id'],
    message: 'Pick the account this money belongs in.',
  });

export type FeePaymentRouteInput = z.infer<typeof feePaymentRouteSchema>;

/**
 * One cell of the mapping tree — the scope a checkbox stands for.
 *
 * The same three columns `feePaymentRouteSchema` carries, without the account:
 * the account is chosen once for a whole batch, which is the point of the tree.
 */
export const bankMappingScopeSchema = z.object({
  class_id: z.union([z.uuid(), z.null()]).default(null),
  fee_type_id: z.union([z.uuid(), z.null()]).default(null),
  installment_id: z.union([z.uuid(), z.null()]).default(null),
});

/**
 * A whole tree's worth of ticks and unticks, saved at once.
 *
 * ── Why a batch and not a rule at a time ───────────────────────────────────
 * Because mapping a school is not one decision. A bursar sitting down to say
 * "these nine classes bank here, transport banks there" was, one dialog per
 * rule, nine dialogs and nine round trips — and a half-finished job left the
 * mapping in a state nobody had intended. Ticking a tree and pressing save once
 * is the same shape as pricing a fee structure, which is the screen this is
 * modelled on and the one a bursar already knows.
 */
export const bankMappingBatchSchema = z.object({
  academic_session_id: z.uuid('Pick a session'),
  bank_account_id: z.uuid('Pick the account these settle into'),
  assign: z.array(bankMappingScopeSchema).default([]),
  clear: z.array(bankMappingScopeSchema).default([]),
});

export type BankMappingScope = z.infer<typeof bankMappingScopeSchema>;

/**
 * A merchant account, credentials included.
 *
 * ── Why the secrets are here after all ─────────────────────────────────────
 * An earlier version of this schema deliberately left them out, on the grounds
 * that the Integrations tab already had the "blank means unchanged" handling
 * and the audit rules for credentials. That was wrong, and wrong in a way that
 * made the whole feature unusable: the integrations screen edits the school's
 * PRIMARY account only, so a second gateway added here could never be given a
 * key. A school could name a Transport account, route transport fees to it, and
 * every payment would fail at the counter with "the gateway is missing its key
 * ID or secret".
 *
 * ── Blank means unchanged, and it has to ───────────────────────────────────
 * A stored secret is never sent back to the browser, so the field always
 * renders empty. Treating empty as "clear it" would wipe the credentials of
 * every account whose name somebody tidied. There is deliberately no way to
 * blank a secret from this form — retire the account instead.
 */
export const paymentGatewaySchema = z.object({
  name: z.string().trim().min(2, 'Name the account').max(80),
  provider: z.string().trim().min(1, 'Choose a provider'),
  mode: z.enum(['test', 'live']).default('test'),
  /**
   * Whose keys reach this account (0721). `own`: the school's Key ID and
   * secret below. `partner`: SchoolRadar's partner key, acting on the school's
   * Razorpay account named by `account_id`.
   */
  connection: z.enum(['own', 'partner']).default('own'),
  /** The school's Razorpay account id. Required for `partner`, ignored otherwise. */
  account_id: z.string().trim().max(40).optional().nullable(),
  /** The publishable half. Reaches the browser, so it is config and not secret. */
  key_id: z.string().trim().max(200).default(''),
  display_name: optionalText(120),
  /** Blank means unchanged. Never populated from the server. */
  key_secret: z.string().max(400).optional().nullable(),
  webhook_secret: z.string().max(400).optional().nullable(),
  bank_account_id: z.union([z.uuid(), z.null()]).default(null),
  is_active: z.boolean().default(false),
  sort_order: z.coerce.number().int().min(0).default(0),
}).superRefine((value, ctx) => {
  if (value.connection === 'partner') {
    if (value.provider !== 'razorpay') {
      ctx.addIssue({ code: 'custom', path: ['connection'], message: 'The SchoolRadar partner key is for Razorpay accounts only.' });
    }
    if (!value.account_id || !/^acc_[A-Za-z0-9]{6,32}$/.test(value.account_id)) {
      ctx.addIssue({ code: 'custom', path: ['account_id'], message: 'Enter the school\u2019s Razorpay account id — it starts with acc_.' });
    }
  } else if (!value.key_id) {
    ctx.addIssue({ code: 'custom', path: ['key_id'], message: 'Key ID is required' });
  }
});

export type PaymentGatewayInput = z.infer<typeof paymentGatewaySchema>;

/**
 * A settlement destination under one merchant account — see migration 0310.
 *
 * ── Why there are no credentials on this form ──────────────────────────────
 * There is nothing to hold. A linked account is addressed by an id the gateway
 * issued (`acc_XXXX`, a vendor id, a sub-merchant id) and charged through the
 * PARENT merchant account's keys. That is the entire point of the linked-account
 * model and the reason it replaces "one full merchant account per bank": a
 * school with four banks now needs one set of credentials rather than four
 * onboardings.
 *
 * ── Why the bank is required ───────────────────────────────────────────────
 * `bank_account_id` is what routing resolves through. A destination with no
 * bank is unreachable — nothing in `fee_payment_routes` can point at it,
 * because routing speaks in banks — so it would be a row that reads as
 * configuration and settles nothing. The DB refuses it too (NOT NULL); this is
 * the same refusal said in a sentence somebody can act on.
 *
 * ── Why `status` is entered by hand ───────────────────────────────────────
 * This product cannot see the KYC state of somebody else's sub-account, and
 * inventing one would be worse than asking. It is what the operator read off
 * the gateway's dashboard, and it gates payment: anything but `active` refuses
 * the order rather than letting the gateway hold the money.
 */
export const paymentLinkedAccountSchema = z.object({
  gateway_id: z.uuid('Pick the merchant account this sits under'),
  bank_account_id: z.uuid('Pick the bank account this settles into'),
  name: z.string().trim().min(2, 'Name the account').max(80),
  /**
   * Shape-checked per provider at the action, not here.
   *
   * A Razorpay id is `acc_` plus a token; a Cashfree vendor id is whatever the
   * merchant chose; PayU and Atom impose nothing this repository can verify. A
   * single regex covering all of them would either reject valid ids or check
   * nothing, so the schema takes any non-empty identifier and
   * `PROVIDER_SPLIT_PROFILES` decides what is plausible for the provider the
   * chosen gateway actually uses.
   */
  provider_account_id: z
    .string()
    .trim()
    .min(3, 'Paste the account id from the gateway')
    .max(120),
  status: z.enum(['pending', 'active', 'suspended']).default('pending'),
  is_active: z.boolean().default(false),
  note: optionalText(300),
});

export type PaymentLinkedAccountInput = z.infer<typeof paymentLinkedAccountSchema>;

/**
 * Clearing an online payment that never became a receipt.
 *
 * ── Why this lives here and not beside its action ──────────────────────────
 * It was written in the action file and that file carries `'use server'`, where
 * every export must be an async function — a plain const crosses the boundary as
 * something the client cannot call, and the failure is silent: the picker it
 * feeds simply never loads and the promise rejects with nothing in it. The
 * repository's own G2 boundary guard exists for exactly this.
 *
 * ── The outcomes ───────────────────────────────────────────────────────────
 *   as_intended  the webhook failed; receipt what the order says it was for
 *   reallocate   the family paid twice; put this money against another fee
 *   refund       receipt it, then raise a refund request for approval
 *
 * All three write a receipt, because in all three the money is genuinely in the
 * school's bank. `fee_refunds_drawn_against_one_thing` requires it too: a refund
 * must be drawn against a receipt or a wallet, never against nothing.
 */
export const resolvePaymentSchema = z
  .object({
    order_id: z.uuid(),
    outcome: z.enum(['as_intended', 'reallocate', 'refund']),
    /** Where the money goes instead. Required for `reallocate` by the refinement. */
    fee_type_id: z.union([z.uuid(), z.null()]).default(null),
    installment_id: z.union([z.uuid(), z.null()]).default(null),
    /**
     * The adhoc charge this money should settle, when it is one.
     *
     * Mutually exclusive with `installment_id` in practice — a line is either a
     * priced instalment or a case-by-case charge — and null for the ordinary
     * reallocation onto a scheduled fee.
     */
    adhoc_charge_id: z.union([z.uuid(), z.null()]).default(null),
    refund_mode: z
      .enum(['cash', 'cheque', 'dd', 'challan', 'online', 'card', 'qr', 'other'])
      .default('online'),
    /**
     * Ten characters, recorded permanently.
     *
     * Every one of these actions is somebody deciding, from a telephone call,
     * what a piece of money is for. In March this is the only source for why
     * this payment became that receipt.
     */
    note: z
      .string()
      .trim()
      .min(
        10,
        'Say what was confirmed with the family — at least 10 characters, recorded permanently.',
      )
      .max(500),
  })
  .refine((value) => value.outcome !== 'reallocate' || value.fee_type_id !== null, {
    message: 'Pick the fee this money should settle instead.',
    path: ['fee_type_id'],
  });

export type ResolvePaymentInput = z.input<typeof resolvePaymentSchema>;

export const WAIVER_DECISIONS = ['approved', 'rejected'] as const;

/**
 * Asking to write off what a family owes.
 *
 * ── Why the amount is validated but not capped here ────────────────────────
 * The obvious rule — "a waiver cannot exceed what is outstanding" — cannot be
 * enforced in this schema, and pretending otherwise would be worse than not
 * trying. The outstanding figure is computed from the structure, the schedule,
 * the approved concessions and every receipt allocated to the line; it changes
 * when a parent pays at another counter thirty seconds later. A ceiling checked
 * in the browser would be a number from whenever the page was opened.
 *
 * So the cap is applied where the figure is true: `requestWaiver` recomputes
 * the line's due server-side and refuses anything larger, and the approver is
 * shown the outstanding amount as it stands at the moment of approval. What is
 * checked here is only what is knowable from the form itself.
 */
export const feeWaiverSchema = z.object({
  student_id: z.uuid('Pick a student'),
  /**
   * Fee money, or the penalty computed on it (0178).
   *
   * Defaulted rather than required, so every caller written before fine
   * write-offs existed keeps asking for exactly what it always asked for.
   */
  kind: z.enum(['fee', 'fine']).default('fee'),
  fee_type_id: z.uuid('Pick the head being written off'),
  /** Null is the unscheduled annual line, matching the allocation's meaning. */
  installment_id: z.union([z.uuid(), z.null()]).default(null),
  // Through `money()` for its paise rule — a write-off is money leaving the
  // ledger, so it is held to exactly the precision the ledger stores. The
  // ceiling it brings is the same one `feeConcessionSchema` uses, and for the
  // same reason: it catches a mistyped figure, not a legitimate large one.
  amount: money().refine((value) => value > 0, 'A waiver has to be for more than nothing'),
  reason: z
    .string()
    .trim()
    .min(10, 'Say why this is being written off — at least 10 characters, recorded permanently.')
    .max(300),
});

/**
 * Writing off several lines of one family's bill in a single act.
 *
 * ── Why a second schema rather than an array on the first ──────────────────
 * `feeWaiverSchema` is one waiver, which is what one ROW of `fee_waivers` is,
 * and every caller of `requestWaiver` still means exactly that. This describes
 * the DECISION a school actually takes — "the transport for the whole year is
 * being written off for this family" — which is one reason, one signature, and
 * as many rows as the year has instalments. Folding the two into one shape
 * would make every existing caller pass a one-element array to say what it
 * already says perfectly well.
 *
 * ── Why the reason is on the batch and the amount is on the line ───────────
 * Because that is where each is true. The reason is why the school gave the
 * money up, and it is the same sentence for every line — asked once, and
 * recorded on every waiver so a row read on its own still explains itself. The
 * amount is not: each line has its own ceiling, and a single figure spread
 * across lines is either an allocation the clerk did not make or a rule that
 * silently overshoots one line to satisfy another.
 *
 * The per-line ceiling is still not checked here, for the reason given above
 * `feeWaiverSchema`: this shape cannot know what is outstanding. `requestWaivers`
 * recomputes every line against a freshly read card.
 */
export const feeWaiverBatchSchema = z.object({
  student_id: z.uuid('Pick a student'),
  kind: z.enum(['fee', 'fine']).default('fee'),
  lines: z
    .array(
      z.object({
        fee_type_id: z.uuid('Pick the head being written off'),
        /** Null is the unscheduled annual line, matching the allocation's meaning. */
        installment_id: z.union([z.uuid(), z.null()]).default(null),
        amount: money().refine(
          (value) => value > 0,
          'A waiver has to be for more than nothing',
        ),
      }),
    )
    .min(1, 'Pick at least one line to write off')
    /*
     * A ceiling on the LINES, not on the money. A family's whole bill is a few
     * dozen instalments at the very most, so anything past this is a form that
     * has been driven by something other than a person — and each line is its
     * own insert, its own band lookup and its own audit row.
     */
    .max(60, 'That is more lines than one write-off can carry')
    /*
     * The same line twice would be two waivers against one instalment, which
     * the database's partial unique index refuses anyway — but it refuses the
     * SECOND one, after the first has been written. Catching it here means the
     * clerk is told about their form rather than told half of it worked.
     */
    .refine(
      (lines) =>
        new Set(lines.map((line) => `${line.fee_type_id}:${line.installment_id ?? 'year'}`)).size ===
        lines.length,
      'The same line is listed twice',
    ),
  reason: z
    .string()
    .trim()
    .min(10, 'Say why this is being written off — at least 10 characters, recorded permanently.')
    .max(300),
});

/**
 * Deciding one.
 *
 * A remark is required on a REJECTION as well as an approval, which the
 * database also insists on (0129). A refused write-off is the one the family
 * will ask about, and "no" on its own cannot be repeated back to them.
 */
export const waiverDecisionSchema = z.object({
  id: z.uuid(),
  decision: z.enum(WAIVER_DECISIONS),
  remark: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters — this is recorded permanently.')
    .max(300),
});

export type FeeWaiverInput = z.infer<typeof feeWaiverSchema>;
export type FeeWaiverBatchInput = z.infer<typeof feeWaiverBatchSchema>;
export type WaiverDecisionInput = z.infer<typeof waiverDecisionSchema>;

/**
 * Taking money from an enrolled student.
 *
 * Until now the only receipt this product could write was an admission
 * application fee. A school could describe its fees in six screens, see what a
 * child owed, and had nowhere to record them paying it.
 *
 * `fee_for` is a sentence, not a foreign key, because that is what the column
 * is. It is prefilled from the head being paid so the receipt reads "Tuition
 * Fee — Instalment 2" rather than "Fee", but nothing downstream parses it and
 * nothing should: attributing a payment to an instalment needs a column that
 * does not exist yet, and a string that looks structured invites code that
 * pretends it is.
 */
export const receiptAllocationSchema = z
  .object({
    fee_type_id: z.uuid(),
    /** Null for a head charged for the year — not "unknown". */
    installment_id: z.union([z.uuid(), z.null()]),
    /**
     * The adhoc charge this line settles (0271). Null for every priced line.
     *
     * Carried because an adhoc charge has no instalment to point at, and two of
     * them on one head would otherwise be the same allocation twice over.
     */
    adhoc_charge_id: z.union([z.uuid(), z.null()]).default(null),
    /**
     * The academic year this line settles (0275). Null means the student's own.
     *
     * Sent only for an arrear — a line from a year the child has been promoted
     * out of, which one receipt may now settle alongside this year's. The
     * action does not trust it: a session that is neither the student's own nor
     * one of their open previous years is refused, because an allocation
     * pointing at an arbitrary year would attribute money to a bill nobody
     * raised.
     */
    academic_session_id: z.union([z.uuid(), z.null()]).default(null),
    amount: money(),
    /**
     * The late-fee part of this line, since 0064.
     *
     * Separate from `amount` because it is not fee: it does not settle the
     * instalment, and a receipt that folded it in would leave the line looking
     * overpaid by exactly the penalty.
     */
    fine_amount: money().default(0),
  })
  .refine((line) => line.amount > 0 || line.fine_amount > 0, {
    message: 'A line must settle fee, penalty, or both',
    path: ['amount'],
  });

/**
 * One part of a split payment (0317).
 *
 * ── Shape only, here ───────────────────────────────────────────────────────
 * WHICH modes a school takes, what each leg's instrument must carry, whether
 * the parts add up to the receipt and whether the payment may be split at all
 * are `validateTenders` and `splitBlocked` in `tenders.ts` — rules that have to
 * be the same sentence on the screen and in the action, which a Zod refinement
 * here could not be without duplicating the mode table.
 *
 * `PAYMENT_MODES` and not `RECEIPT_MODES`: a leg may not be `wallet`. A wallet
 * payment debits the family's balance by the WHOLE receipt (0281), so a ₹2,000
 * wallet leg on a ₹10,000 receipt would take ₹10,000 off the passbook. The
 * database refuses it too.
 */
export const receiptTenderSchema = z.object({
  payment_mode: z.enum(PAYMENT_MODES),
  amount: money().refine((value) => value >= 0.01, 'Say how much arrived this way'),
  /** This leg's own instrument, on 0278's reasoning one level down. */
  reference_no: optionalText(60),
  instrument_date: optionalIsoDate(),
  instrument_bank: optionalText(80),
  /** Where THIS leg landed. Null falls back to the receipt's own account. */
  bank_account_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
});

export const studentFeeReceiptSchema = z
  .object({
  student_id: z.uuid(),
  /**
   * What this payment settles. Optional, and the screens say so: a school
   * taking a round figure "towards fees" is an ordinary Tuesday, and refusing
   * it would send the clerk to a paper receipt book where nothing is recorded
   * at all.
   */
  allocations: z.array(receiptAllocationSchema).default([]),
  /**
   * The face value of the receipt.
   *
   * Through `money()` like every other figure in the module, and it was not:
   * this was a bare `z.coerce.number()`, which is the one money field in the
   * fee schema that accepted more than two decimal places. Every ALLOCATION was
   * already held to paise, so a receipt could be posted for 5000.004 against
   * lines totalling 5000.00 — the column is `numeric(12,2)`, so the database
   * rounded the stored figure and the receipt then printed a total its own
   * lines did not add up to. A third of a paisa is not money anybody can
   * reconcile, and the place to refuse it is here, before it is stored.
   *
   * `min` stays 0.01 rather than `money()`'s zero floor: a receipt for nothing
   * is not a payment.
   */
  amount: money().refine((value) => value >= 0.01, 'Enter an amount greater than zero'),
  fee_for: z.string().trim().min(2, 'Say what this payment is for').max(120),
  /**
   * `RECEIPT_MODES` and not `PAYMENT_MODES`, because `wallet` is not a mode a
   * school switches on (0281) — it is available exactly when the family has a
   * balance, which is a fact about the student. `recordStudentFee` checks the
   * school's list for the eight arrival modes and lets `wallet` through, which
   * is the same split this enum is drawing.
   */
  payment_mode: z.enum(RECEIPT_MODES).default('cash'),
  reference_no: optionalText(60),
  bank_account_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  remark: optionalText(300),
  /**
   * How much of this payment the school is HOLDING rather than earning (0281).
   *
   * Zero on nearly every receipt. Set when a clerk takes a round figure and
   * ticks off less than all of it — the ₹1,400 change off a ₹5,000 note that
   * used to be either forced into the last instalment or handed back with no
   * record. What may be parked is what the lines did not settle, which is
   * `validatePark` in `wallet.ts` — the same function the counter runs as the
   * clerk types, for the reason `instrument_date` gives above.
   */
  wallet_credit: money().default(0),
  /**
   * The challan this payment settles, when the parent paid at a bank against a
   * slip this system issued. Optional: a school may take a challan payment it
   * never issued a challan for, and refusing that would send the clerk to a
   * paper receipt book.
   */
  challan_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  /**
   * The day the money arrived (0277).
   *
   * Optional, and blank means today — which is what every payment taken at the
   * window is. It is accepted from the form because a school entering Saturday's
   * cash on Monday has to be able to say so; how far back it may go, and that it
   * may not be in the future, is decided in `recordStudentFee` where the reason
   * can be said in a sentence.
   */
  paid_on: optionalIsoDate(),
  /**
   * The instrument's own date and bank (0278).
   *
   * Shape only, here. WHICH modes may carry them, and what makes one invalid,
   * is `validateInstrument` in `mode-fields.ts` — a rule that has to be the
   * same sentence on the screen and in the action, which a Zod refinement here
   * could not be without duplicating the mode table.
   */
  instrument_date: optionalIsoDate(),
  instrument_bank: optionalText(80),
  /**
   * The pooled cheque this payment is drawn on (0279).
   *
   * One of three states, and the three are mutually exclusive:
   *
   *   both null            the instrument is this child's alone — the ordinary
   *                        payment, unchanged since before 0279
   *   `instrument_id`      drawn on a cheque already on file, quoted by its
   *                        reconciliation number
   *   `instrument_amount`  a cheque covering more children than this one: the
   *                        face value, from which a reconciliation number is
   *                        issued and this receipt takes the first share
   *
   * That they are exclusive is refined below. Whether the mode may pool at all,
   * and whether the balance covers this receipt, is `validatePool` in
   * `instrument-pool.ts` — the same function the counter runs as the clerk
   * types, for the reason `instrument_date` gives just above.
   */
  instrument_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  instrument_amount: z.union([
    z.coerce.number().min(0.01, 'Enter what the whole instrument is for').max(10_000_000),
    z.null(),
  ]).optional(),
  /**
   * How this payment arrived, when it arrived in more than one way (0317).
   *
   * Empty on nearly every receipt, and empty means what it has always meant:
   * the whole payment arrived as `payment_mode` says. Two or more legs mean the
   * parent paid part in one mode and part in another — ₹2,000 in cash and
   * ₹8,000 by transfer — and they must add up to `amount` exactly.
   *
   * One leg is refused below rather than accepted as a long-winded single-mode
   * payment: it would leave `payment_mode` and the leg free to disagree about
   * the same money, and the counter cannot produce it.
   */
  tenders: z.array(receiptTenderSchema).max(6).default([]),
  })
  /**
   * A payment draws on a cheque, or opens one. Never both.
   *
   * Both together is not a request that can be honoured in one reading: it
   * either means "open a second cheque and ignore the one you picked" or
   * "change the face value of a cheque other receipts are already drawn on",
   * and picking either would be guessing on a screen about money. The counter
   * cannot produce it — the choice is a three-way switch — so this only ever
   * fires on something posting to the action directly.
   */
  .refine(
    (values) =>
      !(values.instrument_id && values.instrument_amount !== null && values.instrument_amount !== undefined),
    {
      message: 'A payment either draws on a cheque already on file or opens a new one, not both',
      path: ['instrument_id'],
    },
  )
  /**
   * What the lines add up to cannot exceed what was collected.
   *
   * ── Why this is checked here as well as in the database ───────────────────
   * `check_receipt_allocation` (0053) already refuses it, so nothing wrong can
   * be stored either way. What it cannot do is say it usefully: it is a
   * deferred constraint trigger, so it fires after the receipt row is already
   * written, and its message is "This receipt is for 5000 but 6200 has been
   * allocated against it" — two numbers, no field, arriving as a failed save on
   * a form the clerk has to reconstruct.
   *
   * Worse, the receipt is written FIRST and the allocations after (see
   * `collectStudentFee`), so the failure lands in the branch that reports
   * "Receipt was saved, but what it settles could not be recorded" — money
   * recorded and unattributed, from a mistake the form could have caught before
   * anything was written at all.
   *
   * Fines are counted in because they are part of `amount`: the receipt total
   * is what the parent handed over, penalty included.
   */
  .refine(
    (values) => {
      const allocated = values.allocations.reduce(
        (sum, line) => sum + line.amount + line.fine_amount,
        0,
      );
      /*
       * Parked money counts against the same total (0281). A ₹5,000 payment
       * that settles ₹5,000 of instalments AND holds ₹1,400 on account is
       * ₹6,400 out of a ₹5,000 note: the same rupee both settling a term and
       * sitting in the wallet, which is the one thing the wallet must never be
       * able to say.
       *
       * Compared in paise. Summing floats then testing `<= amount` rejects a
       * set of lines that add up exactly, roughly one time in a thousand.
       */
      const held = Math.round(allocated * 100) + Math.round((values.wallet_credit ?? 0) * 100);
      return held <= Math.round(values.amount * 100);
    },
    {
      message: 'The lines and what is held on account add up to more than was collected',
      path: ['allocations'],
    },
  )
  /**
   * Money paid OUT of a wallet cannot be parked back INTO it.
   *
   * The database refuses it too (`fee_receipts_wallet_mode_is_not_cash`), and
   * it is refused here so the counter can say which field is wrong rather than
   * failing the save with a constraint name. The screen cannot produce it — the
   * park field is hidden in wallet mode — so this only fires on something
   * posting to the action directly.
   */
  .refine((values) => !(values.payment_mode === 'wallet' && (values.wallet_credit ?? 0) > 0), {
    message: 'A payment made from the wallet cannot also put money into it',
    path: ['wallet_credit'],
  })
  /**
   * A split arrives in at least two parts (0317).
   *
   * One leg is not a split; it is a single-mode payment described twice, with
   * `payment_mode` and the leg free to drift apart about the same money. The
   * counter cannot produce it — the split panel starts at two rows and will not
   * go below them — so this only fires on something posting to the action
   * directly.
   */
  .refine((values) => values.tenders.length !== 1, {
    message: 'A split payment arrives in at least two parts',
    path: ['tenders'],
  })
  /**
   * The parts add up to the receipt, exactly.
   *
   * ── Why exactly, when the allocations only have to fit ────────────────────
   * Allocations may total LESS than the receipt: a round figure taken towards
   * fees settles nothing in particular, which is an ordinary Tuesday. Legs may
   * not. A receipt for ₹10,000 whose legs come to ₹9,000 is a receipt that
   * cannot account for ₹1,000 of itself — and the whole reason legs exist is
   * that the day book's mode breakdown must reconcile against the cash box.
   *
   * Refused here as well as by the database's deferred trigger, and for
   * `allocations`' reason directly above: the trigger fires after the receipt
   * row is already written and reports two numbers with no field attached.
   *
   * Compared in paise. Summing floats then testing equality misses an exact
   * match roughly one time in a thousand.
   */
  .refine(
    (values) =>
      values.tenders.length === 0 ||
      values.tenders.reduce((sum, leg) => sum + Math.round(leg.amount * 100), 0) ===
        Math.round(values.amount * 100),
    {
      message: 'The payment modes do not add up to what was collected',
      path: ['tenders'],
    },
  )
  /**
   * And the two payments that cannot be split at all.
   *
   * A wallet payment debits the balance by the whole receipt (0281); a pooled
   * cheque is drawn on for the whole receipt (0279). Splitting either would
   * take more off the passbook or off the leaf than actually came in that way.
   * Both are refused by the database as well, in the same words.
   */
  .refine(
    (values) => !(values.tenders.length > 0 && values.payment_mode === 'wallet'),
    {
      message:
        'A payment made from the wallet cannot be split across payment methods, because the balance is debited for the whole receipt',
      path: ['tenders'],
    },
  )
  .refine(
    (values) =>
      !(
        values.tenders.length > 0 &&
        (values.instrument_id ||
          (values.instrument_amount !== null && values.instrument_amount !== undefined))
      ),
    {
      message:
        'A payment made from a pooled cheque cannot be split across payment methods. The whole receipt is taken from that cheque',
      path: ['tenders'],
    },
  );

export type StudentFeeReceiptInput = z.input<typeof studentFeeReceiptSchema>;

/**
 * Closing a pooled cheque — nothing more may be drawn on it (0279).
 *
 * ── Why closing is not cancelling ──────────────────────────────────────────
 * The receipts already drawn on it stand. Closing says only that the school
 * will not spend the rest: the cheque came back, or a ₹200 residue is never
 * going to be claimed and is cluttering the counter's picker. Reversing what
 * was taken is the receipt register's job, one receipt at a time, and doing it
 * from here would let one click void money that three different families were
 * given paper for.
 *
 * ── Why the reason is compulsory ───────────────────────────────────────────
 * A balance that disappeared from the counter with nobody's name on it is the
 * exact state this table exists to prevent, and it is the question an auditor
 * asks first. The database refuses a closure without one too.
 */
export const closeFeeInstrumentSchema = z.object({
  id: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(3, 'Say why nothing more will be drawn on it')
    .max(200),
});

export type CloseFeeInstrumentInput = z.input<typeof closeFeeInstrumentSchema>;

/**
 * Cancelling a receipt.
 *
 * The reason is not optional. `AUDIT_EVENTS['fee.cancelled']` declares
 * `requiresReason`, and rightly: a cancelled receipt is money the school has
 * stopped claiming to have received, and somebody will eventually ask which
 * clerk decided that and why. Ten characters is the audit wrapper's own floor,
 * restated here so the dialog can mark the field rather than failing the submit
 * with a sentence about the trail.
 */
export const cancelReceiptSchema = z.object({
  id: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters — this is recorded permanently.')
    .max(300),
});

/**
 * Taking back a whole bulk collection (0381).
 *
 * The same reason field, and required for the same cause — every receipt struck
 * carries it — but asked ONCE for the batch, because one upload going in the
 * wrong direction has one explanation. Asking per receipt would get forty copies
 * of the same sentence, or thirty-nine blanks and one that was typed.
 *
 * `run` and not `id`, so a caller cannot get this and `cancelReceiptSchema`
 * confused: they take the same shape and mean entirely different scopes, and the
 * mistake would be a whole upload struck where one receipt was meant.
 */
export const reverseCollectionRunSchema = z.object({
  run: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(10, 'Say why this upload is being taken back — this is recorded permanently.')
    .max(300),
});

/**
 * Fee Settings — General.
 *
 * The lock reason is required WHEN the lock is on: a clerk stopped mid-payment
 * with no explanation rings the office, and whoever answers does not know
 * either.
 */
export const generalSettingsSchema = z
  .object({
    signatory_name: z.string().trim().max(80).default(''),
    signatory_role: z.string().trim().max(60).default(''),
    lock_collection: z.boolean().default(false),
    lock_reason: z.string().trim().max(200).default(''),
    validate_reference: z.boolean().default(false),
    show_address_on_receipt: z.boolean().default(false),
    admission_no_padding: z.coerce.number().int().min(0).max(12).default(0),
    backdate_days: z.coerce.number().int().min(0).max(366).default(0),
  })
  .refine((values) => !values.lock_collection || values.lock_reason.length >= 4, {
    message: 'Say why collection is locked. The clerk who is stopped sees this message.',
    path: ['lock_reason'],
  });

export type GeneralSettingsInput = z.input<typeof generalSettingsSchema>;

/**
 * Fee Settings — Concession rules (0350).
 *
 * Four rules a school sets as one policy: how many concessions one student may
 * hold, what happens when they are at that number, and the ceilings on how much
 * of their bill may be given away — for the year, and for any one line.
 *
 * Zero means "no rule" in every numeric box, which is why none of them has a
 * minimum above zero. `max_count` is capped at 20 and the percentages at 100
 * because neither has a meaning beyond that: a 140% ceiling is not a looser
 * limit than 100%, it is a limit no bill can reach, which reads on the screen as
 * a rule that is switched on and is not.
 *
 * ── Why `over_count` is refused when no cap is set ─────────────────────────
 * "Count only the best 2" with no number is not a rule, it is a rule with its
 * subject missing — and saved that way the bill would go on counting everything
 * while the screen claimed otherwise. A settings page whose switches do not bind
 * is the one failure this module's settings are written to avoid, so the form
 * refuses it rather than storing it.
 */
export const concessionRulesSchema = z
  .object({
    max_count: z.coerce.number().int().min(0).max(20).default(0),
    over_count: z.enum(['refuse', 'best']).default('refuse'),
    max_annual_percent: z.coerce.number().min(0).max(100).default(0),
    max_annual_amount: z.coerce.number().min(0).max(10_000_000).default(0),
    max_line_percent: z.coerce.number().min(0).max(100).default(0),
    max_line_amount: z.coerce.number().min(0).max(10_000_000).default(0),
  })
  .refine((values) => values.over_count === 'refuse' || values.max_count > 0, {
    message:
      'First set how many concessions count, then choose to count only the best ones. The best 0 would discount nothing.',
    path: ['max_count'],
  });

export type ConcessionRulesInput = z.input<typeof concessionRulesSchema>;

export const globalSettingsSchema = z.object({
  gateway_enabled: z.boolean().default(true),
  consume: z.enum(['fee_first', 'fine_first']).default('fee_first'),
  refund_approval: z.boolean().default(true),
  /**
   * Pro rata by joining date. Defaults `off` — see `DEFAULT_GLOBAL`: this is
   * the one setting in the module whose other values re-bill the whole school.
   */
  pro_rata: z.enum(['off', 'day', 'period']).default('off'),
  /**
   * Who bears the gateway's charge — see 0315 and `convenience-fee.ts`.
   *
   * Flattened rather than nested, because `zodResolver` needs `z.input` and
   * `z.output` to agree and a nested object with defaults makes them differ.
   * `parseGlobalSettings` reassembles it into the shape the policy carries.
   */
  convenience_borne_by: z.enum(['school', 'parent']).default('school'),
  convenience_percent: z.coerce.number().min(0).max(100).default(0),
  convenience_fixed: z.coerce.number().min(0).max(100_000).default(0),
  convenience_tax_percent: z.coerce.number().min(0).max(100).default(0),
  /** 0 is no ceiling. Applied to the whole surcharge, GST included. */
  convenience_cap: z.coerce.number().min(0).max(100_000).default(0),
  /**
   * What the parent portal lets a family choose to pay — see `GlobalSettings`.
   *
   * Defaults `due_only`, which is what the portal offered before the setting
   * existed; `parent_order_lock` defaults on so that turning picking ON does
   * not silently also allow paying a later term before an earlier one.
   */
  parent_choice: z.enum(['due_only', 'select']).default('due_only'),
  parent_order_lock: z.boolean().default(true),
});

export type GlobalSettingsInput = z.input<typeof globalSettingsSchema>;

/**
 * Fee Settings — Wallet (0281).
 *
 * Two controls, and both bind. `enabled` is checked in `depositToWallet` and in
 * `recordStudentFee` before a clerk may park change; `max_balance` is checked
 * in the same two places against `balance + what is being added`.
 *
 * Neither is checked before money goes OUT, deliberately — see
 * `WalletSettings.enabled`. A school turning the wallet off means "take no
 * more", and a switch that also froze the balances already held would leave
 * families owed money they could neither spend nor be given back.
 */
export const walletSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  /**
   * The most one family may hold. 0 is no ceiling.
   *
   * `money()` rather than a plain number so ₹49,999.50 survives: a ceiling
   * silently floored to the rupee is a ceiling that refuses a deposit the
   * school believes it allows, and the clerk meeting the refusal cannot see
   * the half-rupee that caused it.
   */
  max_balance: money().default(0),
});

export type WalletSettingsInput = z.input<typeof walletSettingsSchema>;

/**
 * Fee Settings — Approvals.
 *
 * Flat booleans with no cross-field rule, deliberately. "A concession needs
 * approval" and "nobody approves their own" are independent: a school may want
 * the second signature without the two-person rule (one authority, many
 * clerks), or the two-person rule without a queue (approval is implicit, but
 * not by the person who asked). Refusing either combination here would be this
 * screen inventing a policy the school did not ask for.
 */
export const approvalSettingsSchema = z.object({
  concession_approval: z.boolean().default(true),
  /** The counter's own one-off discounts (0334). See `ApprovalSettings`. */
  adhoc_concession_approval: z.boolean().default(true),
  waiver_approval: z.boolean().default(true),
  refund_approval: z.boolean().default(true),
  cancel_approval: z.boolean().default(false),
  /** Striking a receipt becomes a request somebody decides (0280). */
  cancel_queue: z.boolean().default(false),
  four_eyes: z.boolean().default(true),
});

export type ApprovalSettingsInput = z.input<typeof approvalSettingsSchema>;

/**
 * Fee Settings — Approvals, the amount bands.
 *
 * ── Why this is not folded into `approvalSettingsSchema` ───────────────────
 * The switches are five booleans in a jsonb bag; the bands are rows in a table
 * with their own constraints and their own audit line. One schema over both
 * would mean flipping the two-person rule rewrote every band, and a validation
 * failure in a band would refuse a switch that had nothing wrong with it.
 *
 * ── Why the cross-field rules are here and not only in the database ────────
 * 0272 refuses two open-ended bands and two bands sharing a ceiling, which is
 * the half that must hold whatever writes the row. What it cannot say is
 * "you have named a ceiling above which nobody is responsible" — that is a
 * property of the SET, and the set only exists in one place: this form, which
 * sends its whole answer at once. So the shape is checked here, in sentences a
 * bursar can act on, and the database still refuses the half it can see.
 */
export const feeApprovalBandSchema = z.object({
  /**
   * Inclusive top of the band. Null is the open-ended one.
   *
   * `nullish` rather than `nullable`: the editor's last row has an empty box
   * for the ceiling, which arrives as undefined, and "I left the top open" and
   * "I cleared the box" are the same intention.
   */
  upper: z.coerce
    .number()
    .positive('A band ceiling has to be more than nothing')
    .max(10_000_000, 'That is not a plausible ceiling')
    .nullish()
    .transform((value) => value ?? null),
  /**
   * Who signs, in order. Empty is the point of the feature, not an omission:
   * it says this band needs no approval at all.
   */
  approvers: z
    .array(z.uuid())
    .max(6, 'Six signatures on one write-off is a committee, not a chain')
    .default([]),
});

export const feeApprovalBandsSchema = z
  .object({
    /*
     * Every banded act, not two of them.
     *
     * This enum listed only `fee_waiver` and `fee_concession` while the
     * settings tab has rendered four editors since 0280 — so pressing Save on
     * the refund or receipt-cancellation bands failed validation and the school
     * was told nothing useful. `fee_adhoc_concession` (0335) is the fifth, and
     * it would have walked into the same wall.
     *
     * Kept in step with `BAND_ACTIONS` and with the CHECK constraint on
     * `fee_approval_bands.action_key`; all three name the same five.
     */
    action_key: z.enum([
      'fee_waiver',
      'fee_concession',
      'fee_adhoc_concession',
      'fee_refund',
      'fee_receipt_cancel',
    ]),
    bands: z.array(feeApprovalBandSchema).max(8, 'Eight bands is more scale than a school has'),
  })
  .superRefine((value, ctx) => {
    const at = (index: number, path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: ['bands', index, path], message });

    // Nobody may appear twice in one chain. Two signatures from one person is
    // one signature, and the second step would sit there for ever waiting for
    // somebody who has already signed.
    value.bands.forEach((band, index) => {
      if (new Set(band.approvers).size !== band.approvers.length) {
        at(index, 'approvers', 'The same person is named twice in this chain.');
      }
    });

    const open = value.bands.filter((band) => band.upper === null);
    if (value.bands.length > 0 && open.length === 0) {
      at(
        value.bands.length - 1,
        'upper',
        'Leave the last band’s ceiling empty. Without it, nobody is responsible for an amount above your highest band.',
      );
    }
    if (open.length > 1) {
      at(
        value.bands.findLastIndex((band) => band.upper === null),
        'upper',
        'Only one band can be open-ended — it is the one that catches everything above the rest.',
      );
    }

    const ceilings = value.bands
      .map((band) => band.upper)
      .filter((upper): upper is number => upper !== null);

    ceilings.forEach((ceiling, index) => {
      if (ceilings.indexOf(ceiling) !== index) {
        at(index, 'upper', 'Two bands cannot stop at the same amount.');
      }
    });
  });

export type FeeApprovalBandsInput = z.input<typeof feeApprovalBandsSchema>;

/**
 * Withdrawing a challan.
 *
 * The reason is required for the same reason a cancelled receipt's is: a demand
 * the school stopped making is something somebody asks about later, and the
 * register is the only place the answer can live.
 */
export const cancelChallanSchema = z.object({
  id: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters — this is recorded permanently.')
    .max(300),
});

/**
 * Issuing challans for one or more classes.
 *
 * Bounded at 200 not as a guess about class size but as a bound on how long one
 * request may sit there: each student costs a fee-card computation and an
 * insert, and a clerk who ticked a whole school would watch a spinner with no
 * way to tell whether anything had been issued. The bound is on STUDENTS, which
 * is what the work is proportional to — a term-start run over four small
 * classes is cheaper than one large one, and the cap should say so.
 *
 * `class_ids` is a list because a challan run is a term-start job, not a
 * per-class errand: the same clerk issues LKG and UKG in one pass and wants one
 * stack off the printer. It is still required rather than derived from the
 * students, because the challan DESIGN is resolved per class — the server has
 * to know which classes are in play before it burns a number, so it can refuse
 * a class with nothing to print on instead of issuing into the void.
 */
export const generateChallansSchema = z.object({
  class_ids: z.array(z.uuid()).min(1, 'Pick at least one class').max(40),
  student_ids: z.array(z.uuid()).min(1, 'Pick at least one student').max(200),
});

export type GenerateChallansInput = z.input<typeof generateChallansSchema>;

/**
 * Issuing fee certificates for a roll rather than a child.
 *
 * ── Why the kind is on the batch and not the row ───────────────────────────
 * A run is "paid certificates for everybody in Class 6 who has paid", never a
 * mixture: the two certificates are asked for by different people for different
 * errands, and a stack containing both is a stack somebody has to sort. So one
 * kind per run, and the screen has a tab for each.
 *
 * ── Why 200, again ─────────────────────────────────────────────────────────
 * The same bound `generateChallansSchema` carries, for the same reason: each
 * student costs a fee-card computation, a design lookup and a numbering call,
 * and the cost is proportional to students. A certificate run is normally one
 * class, so the cap is a guard on a pasted selection rather than a limit
 * anybody meets in a day's work.
 *
 * `label` only names the file that comes out — the class the run covers. It is
 * scrubbed to a filename on the server, so what is typed into a class name
 * cannot decide what lands in somebody's Downloads folder.
 */
export const certificateBatchSchema = z.object({
  student_ids: z.array(z.uuid()).min(1, 'Pick at least one student').max(200),
  kind: z.enum(['fee_paid_certificate', 'fee_due_certificate']),
  label: z.string().max(80).optional(),
});

export type CertificateBatchInput = z.input<typeof certificateBatchSchema>;

/**
 * Raising a refund.
 *
 * The reason floor is ten characters, matching a cancellation's, and for the
 * same reason: money leaving the school is what somebody asks about later.
 *
 * Allocations are optional but strongly meant. A refund with none is money
 * returned that un-settles nothing — real, occasionally right (an overpayment
 * that never settled a line), and the screen says so rather than silently
 * accepting it as normal.
 */
export const feeRefundSchema = z
  .object({
  receipt_id: z.uuid(),
  amount: money().refine((value) => value >= 0.01, 'Enter an amount greater than zero'),
  reason: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters — this is recorded permanently.')
    .max(300),
  mode: z.enum(PAYMENT_MODES).default('cash'),
  reference_no: optionalText(60),
  bank_account_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  allocations: z
    .array(
      z.object({
        fee_type_id: z.uuid(),
        installment_id: z.union([z.uuid(), z.null()]),
        /** The adhoc charge this line reopens (0271). Null for a priced line. */
        adhoc_charge_id: z.union([z.uuid(), z.null()]).default(null),
        amount: money().refine((value) => value >= 0.01, 'A refund line cannot be zero'),
      }),
    )
    .default([]),
  })
  /**
   * The same rule as a receipt, for the same reason and in the opposite
   * direction: what is being reopened cannot exceed what is being returned.
   *
   * A refund whose lines total more than its amount would reopen instalments
   * the school has not actually given money back for, and the family's card
   * would show a due that nobody owes.
   */
  .refine(
    (values) => {
      const allocated = values.allocations.reduce((sum, line) => sum + line.amount, 0);
      return Math.round(allocated * 100) <= Math.round(values.amount * 100);
    },
    {
      message: 'The lines add up to more than the refund itself',
      path: ['allocations'],
    },
  );

export type FeeRefundInput = z.input<typeof feeRefundSchema>;

/* -------------------------------------------------------------------------- */
/* The student fee wallet (0281)                                              */
/* -------------------------------------------------------------------------- */

/**
 * Taking money in to be held.
 *
 * ── Why this is not `recordStudentFee` with everything ticked off ──────────
 * Because nothing is being settled. A deposit has no allocations by
 * construction — that is what makes it a deposit — and the counter's own rules
 * include one a school can switch on that says every payment must say which
 * heads it settles. Sending a deposit through that path would either break the
 * rule or lie about it, and the clerk would be told to tick instalments the
 * parent explicitly did not want to pay yet.
 *
 * ── Why it still writes a receipt ──────────────────────────────────────────
 * Money physically arrived. It goes in the drawer, it is banked, it is counted
 * in the day book and the parent is handed paper with a number on it. See 0281.
 */
export const walletDepositSchema = z.object({
  student_id: z.uuid(),
  amount: money().refine((value) => value >= 0.01, 'Enter an amount greater than zero'),
  /** The eight arrival modes. `wallet` is meaningless here — see 0281. */
  payment_mode: z.enum(PAYMENT_MODES).default('cash'),
  reference_no: optionalText(60),
  instrument_date: optionalIsoDate(),
  instrument_bank: optionalText(80),
  bank_account_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  /** The day the money arrived. Blank is today — see `studentFeeReceiptSchema`. */
  paid_on: optionalIsoDate(),
  /**
   * Why the family is leaving money with the school.
   *
   * Not compulsory, and deliberately: "an advance" is the whole answer most of
   * the time, and a required box that everybody fills with one word is a box
   * that has stopped meaning anything. What IS compulsory is the reason for
   * every act that MOVES the money afterwards — paying it out, adjusting it,
   * closing the wallet — because those are the ones somebody disputes.
   */
  remark: optionalText(300),
});

export type WalletDepositInput = z.input<typeof walletDepositSchema>;

/**
 * Giving it back — the end-of-year act.
 *
 * A payout is a `fee_refunds` row and goes through the refund machinery whole:
 * the voucher number, the approval bands (0280), the register, the printed
 * note. What it does NOT carry is allocation lines, because wallet money
 * settled nothing — see `guard_wallet_refund_allocation`.
 *
 * The reason floor is the refund's own ten characters, restated here so the
 * dialog can mark the field rather than failing the submit on a database
 * sentence about `length(btrim(reason))`.
 */
export const walletPayoutSchema = z.object({
  wallet_id: z.uuid(),
  amount: money().refine((value) => value >= 0.01, 'Enter an amount greater than zero'),
  reason: z
    .string()
    .trim()
    .min(10, 'Give a reason of at least 10 characters — this is recorded permanently.')
    .max(300),
  mode: z.enum(PAYMENT_MODES).default('cash'),
  reference_no: optionalText(60),
  bank_account_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
});

export type WalletPayoutInput = z.input<typeof walletPayoutSchema>;

/**
 * Closing a wallet — nothing more goes in or out.
 *
 * The same shape and the same argument as closing a pooled cheque
 * (`closeFeeInstrumentSchema`): a balance that disappeared from the register
 * with nobody's name on it is the exact state the register exists to prevent.
 *
 * Closing is not emptying. A wallet closed with money still on it keeps that
 * money and keeps its passbook, and the reason is where the school says what
 * happened to it — which is why the floor here is a sentence and not a word.
 */
export const closeWalletSchema = z.object({
  id: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(10, 'Say what happened to the balance — this is recorded permanently.')
    .max(300),
});

export type CloseWalletInput = z.input<typeof closeWalletSchema>;

/**
 * A correction made by hand.
 *
 * ── Why this exists at all, given every other movement is a document ───────
 * Because the money that arrives at a school does not always arrive through
 * this product. A balance carried in from the register the school kept before
 * it, a bank charge the family agreed to absorb, a ₹3 rounding that has made
 * two screens disagree for a year — none of them has a receipt, and a wallet
 * that could only be moved by receipts would be a wallet the office quietly
 * stopped trusting and went back to a diary for.
 *
 * ── Why it is the only movement with a compulsory reason ───────────────────
 * Every other line on the passbook is explained by the document beside it. This
 * one is explained by nothing but the person who typed it, so the database
 * refuses it without a sentence and so does this.
 */
export const walletAdjustmentSchema = z.object({
  student_id: z.uuid(),
  direction: z.enum(['in', 'out']),
  amount: money().refine((value) => value >= 0.01, 'Enter an amount greater than zero'),
  note: z
    .string()
    .trim()
    .min(10, 'Say why the balance is being moved by hand — this is recorded permanently.')
    .max(300),
});

export type WalletAdjustmentInput = z.input<typeof walletAdjustmentSchema>;

/**
 * Moving a balance to another child (0286).
 *
 * ── Why the reason floor is the permanent-record one ───────────────────────
 * Every other movement on a wallet has a document behind it — a receipt, a
 * voucher — that says what happened. A transfer has nothing but this sentence,
 * and it is the first thing anybody will ask for when the family whose money
 * moved wants to know where it went. The database refuses it under ten
 * characters too; this is here so the dialog can mark the field rather than
 * failing the submit on a constraint name.
 *
 * ── Why the two ids are refused as equal here as well as in the database ───
 * The picker cannot produce it — the source is fixed by the page — so this only
 * fires on something posting to the action directly. It is still worth stating:
 * a self-transfer would write two lines that cancel out, leave the balance
 * untouched, and put a movement in the passbook that never happened.
 */
export const walletTransferSchema = z
  .object({
    from_student_id: z.uuid(),
    to_student_id: z.uuid(),
    amount: money().refine((value) => value >= 0.01, 'Enter an amount greater than zero'),
    note: z
      .string()
      .trim()
      .min(10, 'Say why the balance is moving — this is the only record of it.')
      .max(300),
  })
  .refine((values) => values.from_student_id !== values.to_student_id, {
    message: 'A balance cannot be moved to the same student',
    path: ['to_student_id'],
  });

export type WalletTransferInput = z.input<typeof walletTransferSchema>;

export const refundDecisionSchema = z.object({
  id: z.uuid(),
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(300).default(''),
});

/**
 * Deciding a request to strike a receipt (0280).
 *
 * The note is required on a REFUSAL and optional on an approval, which is the
 * rule the database enforces too. The asymmetry is deliberate: approving a
 * cancellation means agreeing with the reason already on the request, while
 * refusing one contradicts it — and the clerk who has to go back to the family
 * needs to know what they are contradicting it with.
 */
export const cancellationDecisionSchema = z
  .object({
    id: z.uuid(),
    decision: z.enum(['approved', 'rejected']),
    note: z.string().trim().max(300).default(''),
  })
  .refine((values) => values.decision === 'approved' || values.note.length >= 4, {
    message: 'Say why it is refused. The clerk who asked has to explain it to a family.',
    path: ['note'],
  });

export type CancellationDecisionInput = z.input<typeof cancellationDecisionSchema>;

/**
 * The five ways a late fee can climb, in the order the editor offers them —
 * cheapest to explain first.
 */
export const FINE_TYPES = ['fixed', 'daily', 'percent', 'daily_percent', 'slab'] as const;

export const FINE_TYPE_LABELS: Record<(typeof FINE_TYPES)[number], string> = {
  fixed: 'Flat amount',
  daily: 'Amount per day late',
  percent: 'Percentage of what is open',
  daily_percent: 'Percentage per day late',
  slab: 'Slab table',
};

/** What the fine editor says the rule DOES, in one sentence a bursar can check. */
export const FINE_TYPE_NOTES: Record<(typeof FINE_TYPES)[number], string> = {
  fixed:
    'Charged once, the day the grace period ends. The same figure on day one and on day ninety.',
  daily: 'Multiplied by the days late. Cap it, or ten rupees a day is nine hundred by March.',
  percent: 'Taken once, off whatever is still open on the line — so a part payment shrinks it.',
  daily_percent:
    'Off what is still open, for every day late. Half a per cent on ₹20,000 is ₹100 a day.',
  slab: 'The rate itself changes with how late the payment is — the way a fine notice is written.',
};

/**
 * What sets a fine off.
 *
 * A late fine is a function of the due date and today. A cheque bounce fine is
 * an event: the bank returned the cheque, and the charge is stamped the moment
 * that is recorded. They share a table because they are both "what this school
 * charges when something goes wrong with a payment", and nothing else.
 */
export const FINE_KINDS = ['late', 'cheque_bounce'] as const;

export const FINE_KIND_LABELS: Record<(typeof FINE_KINDS)[number], string> = {
  late: 'Late fine',
  cheque_bounce: 'Cheque bounce fine',
};

export const FINE_KIND_NOTES: Record<(typeof FINE_KINDS)[number], string> = {
  late: 'Charged when a fee is paid after its due date. Grows with the delay unless it is a flat amount.',
  cheque_bounce:
    'Charged once, when the bank returns a cheque. No due date, no grace, no days — the event is the charge, and it is stamped on the family at the moment the bounce is recorded.',
};

/** How a slab table is read — see migration 0179. */
export const SLAB_MODES = ['applicable', 'cumulative'] as const;

export const SLAB_MODE_LABELS: Record<(typeof SLAB_MODES)[number], string> = {
  applicable: 'Applicable slab only',
  cumulative: 'Every slab passed through',
};

export const SLAB_MODE_NOTES: Record<(typeof SLAB_MODES)[number], string> = {
  applicable:
    'Only the band the overdue days fall into is charged. “₹600 for 31–60 days” means ₹600 — what a flat table means, and what a parent reading it expects.',
  cumulative:
    'Every band the delay passed through charges its own portion. What a table of daily rates means: ₹10 a day for a week then ₹20 is 7×10 + 7×20 over a fortnight.',
};

export const FINE_MAPPINGS = ['fee_type', 'installment', 'class'] as const;

export const FINE_MAPPING_LABELS: Record<(typeof FINE_MAPPINGS)[number], string> = {
  fee_type: 'A fee head',
  installment: 'Named instalments',
  class: 'Whole classes',
};

/**
 * One band of a climbing fine.
 *
 * `to_day` empty is "and onwards" — a slab table without one stops charging
 * past its last band, which is a rule no school means to write.
 */
export const feeFineSlabSchema = z
  .object({
    from_day: z.coerce.number().int().min(1, 'A band starts on day 1 at the earliest').max(3650),
    to_day: z.union([z.coerce.number().int().min(1).max(3650), z.literal(''), z.null()]).optional(),
    slab_type: z.enum(['fixed', 'daily', 'percent']).default('fixed'),
    value: money(),
  })
  .refine((band) => !band.to_day || Number(band.to_day) >= band.from_day, {
    message: 'The band ends before it starts',
    path: ['to_day'],
  })
  .refine((band) => band.slab_type !== 'percent' || band.value <= 100, {
    message: 'A percentage cannot exceed 100',
    path: ['value'],
  });

export const feeFineSchema = z
  .object({
    name: z.string().trim().min(2, 'Fine name is required').max(80),
    /** Late, or a returned cheque. The second ignores every date field below. */
    fine_kind: z.enum(FINE_KINDS).default('late'),
    fine_type: z.enum(FINE_TYPES).default('fixed'),
    /** Which reading of the slab table. Ignored by every other type. */
    slab_mode: z.enum(SLAB_MODES).default('applicable'),
    /** Unused by a slab fine — the bands carry the rates. */
    value: money(),
    /** What the rule attaches to. The classes and instalments travel separately. */
    mapping_mode: z.enum(FINE_MAPPINGS).default('fee_type'),
    /**
     * The heads it charges on (0180). EMPTY MEANS EVERY HEAD.
     *
     * Not a single id and not a required list: a school with one blanket late
     * fee should not have to enumerate its heads to get it, and a school that
     * fines tuition and transport but not hostel could not say so at all until
     * this was a list.
     */
    fee_type_ids: z.array(z.uuid()).default([]),
    grace_days: z.coerce.number().int().min(0).max(365).default(0),
    /**
     * A daily fine without a ceiling reaches nine hundred rupees by March.
     *
     * ── Why the blank branches come FIRST ─────────────────────────────────
     * `money()` is built on `z.coerce.number()`, and `Number('')` is 0. With
     * the numeric branch first, a union tries it, succeeds, and an empty
     * ceiling field parses to a ceiling of ZERO — which `lateFeeFor` then
     * applies as `Math.min(raw, 0)`. Every fine the rule computes comes to
     * nothing, the rule reads as configured on every screen, and the school
     * finds out in March. `feeConcessionSchema` has had the branches in this
     * order since it was written; this one did not.
     */
    max_amount: z.union([z.literal(''), z.null(), money()]).optional(),
    /**
     * Instalments that fell due before this date are not fined.
     *
     * Held to a real date rather than any string. It was `z.string()`, which
     * accepted anything and handed it to a `date` column — so a mistyped year
     * failed at the database with a cast error rather than in the field.
     */
    effective_from: optionalIsoDate(),
    is_active: z.boolean().default(true),
  })
  /**
   * A percentage fine cannot exceed 100.
   *
   * `feeConcessionSchema` has had this guard since it was written and this
   * schema never did, though it has the identical shape — a `percent` type
   * beside a `value` that went up to ten million. A fine entered as 500
   * meaning "five hundred rupees", on a rule left as Percent, multiplies an
   * instalment by five rather than adding a penalty to it, and it does so
   * silently on every overdue line in the school.
   */
  .refine(
    (values) =>
      (values.fine_type !== 'percent' && values.fine_type !== 'daily_percent') ||
      values.value <= 100,
    {
      message: 'A percentage fine cannot be more than 100. Change the type to Fixed for a rupee amount',
      path: ['value'],
    },
  )
  /**
   * A bounce fine has no delay, so it has none of the machinery of one.
   *
   * The same three rules the database holds (0179), restated here so the form
   * says which field is wrong rather than the save failing with a constraint
   * name. A "₹50 per day" bounce fine has no days to multiply; five days' grace
   * on a returned cheque is grace against nothing.
   */
  .refine(
    (values) =>
      values.fine_kind !== 'cheque_bounce' ||
      values.fine_type === 'fixed' ||
      values.fine_type === 'percent',
    {
      message:
        'A bounce fine is charged once, either as a fixed amount or as a percentage of the returned cheque',
      path: ['fine_type'],
    },
  )
  .refine(
    (values) => values.fine_kind !== 'cheque_bounce' || Number(values.grace_days ?? 0) === 0,
    { message: 'A returned cheque is not a late payment, so there is no grace period to apply', path: ['grace_days'] },
  )
  .refine((values) => values.fine_kind !== 'cheque_bounce' || values.mapping_mode === 'fee_type', {
    message: 'A bounce fine is attached to a fee head, not to instalments. It has no line to be late on',
    path: ['mapping_mode'],
  })
  /**
   * A ceiling below the fine it caps is a rule that cannot mean anything, and
   * it only makes sense on the type that accumulates.
   */
  .refine(
    (values) =>
      values.fine_type !== 'fixed' ||
      !values.max_amount ||
      Number(values.max_amount) >= values.value,
    { message: 'The ceiling is below the fine itself', path: ['max_amount'] },
  );

/**
 * Fee Settings — Fines.
 *
 * `charge_on` is locked by the ACTION while any live rule exists, not by this
 * schema: whether a school has fines is a fact about the database, and a form
 * schema that pretended to know it would either be wrong or would need the
 * answer passed in from a screen that could be stale.
 */
export const fineSettingsSchema = z.object({
  charge_on: z.enum(['fee_type', 'installment']).default('fee_type'),
  skip_before_joining: z.boolean().default(false),
  stop_when_partly_paid: z.boolean().default(false),
  /** 0 is no ceiling. Held to money's two places like every other sum here. */
  student_cap: money().default(0),
});

export type FineSettingsInput = z.input<typeof fineSettingsSchema>;

/**
 * Which date a late fee counts from, for one head — see migration 0181.
 *
 * `installment` is the editor's word for "no rule", and it is what the action
 * writes as the absence of a row. Carrying it as a mode here rather than as an
 * optional row keeps the screen's state one shape: every head has an answer,
 * and one of the answers is "the instalment's own date".
 */
export const FINE_DATE_MODES = ['installment', 'offset', 'day_of_month', 'fixed'] as const;

export const FINE_DATE_MODE_LABELS: Record<(typeof FINE_DATE_MODES)[number], string> = {
  installment: 'The instalment’s own due date',
  offset: 'A number of days after it',
  day_of_month: 'A day of that month',
  fixed: 'One fixed date, all year',
};

export const fineDueDateSchema = z
  .object({
    fee_type_id: z.uuid(),
    mode: z.enum(FINE_DATE_MODES).default('installment'),
    offset_days: z.coerce.number().int().min(-365).max(365).default(0),
    day_of_month: z.coerce.number().int().min(1).max(31).default(1),
    fixed_date: z.union([isoDate(), z.literal(''), z.null()]).optional(),
  })
  /**
   * A fixed rule with no date would compute nothing and look configured, which
   * is the failure this whole module is written against. The database refuses
   * it too (0181); this is the layer that can point at the field.
   */
  .refine((row) => row.mode !== 'fixed' || Boolean(row.fixed_date), {
    message: 'Pick the date the fine starts from',
    path: ['fixed_date'],
  });

export const fineDueDatesSchema = z.object({
  rules: z.array(fineDueDateSchema).default([]),
});

export type FineDueDateInput = z.input<typeof fineDueDateSchema>;
export type FineDueDatesInput = z.input<typeof fineDueDatesSchema>;
export type FeeFineSlabInput = z.input<typeof feeFineSlabSchema>;

/**
 * Where a rule lands, as the editor sends it: one row per class, carrying the
 * instalments ticked within it.
 *
 * An empty `installmentIds` on a class-mapped rule is the whole class — the
 * null row in `fee_fine_targets`, and the same convention the concession
 * editor's targets use.
 */
export const fineTargetSchema = z.object({
  classId: z.uuid(),
  installmentIds: z.array(z.uuid()).default([]),
});

export type FineTargetInput = z.input<typeof fineTargetSchema>;

/**
 * What ONE class is charged by a rule, where it differs from it — 0494.
 *
 * ── Why every field is optional and the row still has to say something ─────
 * A class with no row is charged the rule, and that is the state every class
 * starts in. So an override exists only because somebody typed into it, and a
 * row that came back with all three fields empty is a row somebody opened and
 * abandoned — invisible on every screen afterwards, indistinguishable from the
 * class never having been touched, and therefore exactly the "it looked
 * configured" failure this module is written against. Refused here, and by the
 * database, rather than stored.
 *
 * ── Why exemption may not carry a rate ─────────────────────────────────────
 * Two answers on one row. A reader — or the engine — would have to guess which
 * half the school meant, and the guess would be about money.
 */
export const fineClassRateSchema = z
  .object({
    classId: z.uuid(),
    /**
     * Read exactly as the rule's own value is. Blank inherits it.
     *
     * Blank branches first, for the reason `feeFineSchema.max_amount` states:
     * `money()` coerces, and an empty field that parsed as 0 would turn
     * "charge this class the rule" into "charge this class nothing" — the two
     * statements this table exists to keep apart.
     */
    value: z.union([z.literal(''), z.null(), money()]).optional(),
    /** This class's ceiling. Blank inherits the rule's, which may be uncapped. */
    max_amount: z.union([z.literal(''), z.null(), money()]).optional(),
    is_exempt: z.boolean().default(false),
  })
  .refine(
    (row) =>
      !row.is_exempt ||
      ((row.value === '' || row.value === null || row.value === undefined) &&
        (row.max_amount === '' || row.max_amount === null || row.max_amount === undefined)),
    {
      message: 'A class that is exempted cannot also be given a rate. Clear one of the two',
      path: ['value'],
    },
  )
  .refine(
    (row) =>
      row.is_exempt ||
      !(row.value === '' || row.value === null || row.value === undefined) ||
      !(row.max_amount === '' || row.max_amount === null || row.max_amount === undefined),
    {
      message: 'Give this class a rate or a ceiling, spare it, or leave it on the rule',
      path: ['value'],
    },
  );

export type FineClassRateInput = z.input<typeof fineClassRateSchema>;

/**
 * Recording that the bank returned a cheque.
 *
 * The amount is NOT here. It comes from the school's own bounce rule, computed
 * server-side at the moment of the bounce — a figure posted from a browser is a
 * figure somebody could change, and this one is a charge against a family.
 */
export const bounceReceiptSchema = z.object({
  id: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(10, 'Say what the bank returned it for — at least 10 characters, recorded permanently.')
    .max(300),
});

export type BounceReceiptInput = z.input<typeof bounceReceiptSchema>;

export const bankAccountSchema = z.object({
  name: z.string().trim().min(2, 'Account name is required').max(80),
  account_number: optionalText(40),
  ifsc: optionalText(20),
  branch: optionalText(80),
  is_default: z.boolean().default(false),
  is_active: z.boolean().default(true),
});

export const feeStructureSchema = z.object({
  academic_session_id: z.uuid('Pick a session'),
  class_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  category_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  name: z.string().trim().min(2, 'Give the structure a name').max(80),
  is_active: z.boolean().default(true),
});

/** What one head costs in one installment of the plan it is billed on. */
/**
 * Copying one class's price list onto others.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * A structure prices one class and one category, so a school of thirteen
 * classes and three categories has thirty-nine grids to fill in by hand, most
 * of which differ from their neighbour by a few hundred rupees or by nothing at
 * all. Priced once and copied is how a school actually thinks about it.
 *
 * ── The uplift ─────────────────────────────────────────────────────────────
 * Senior classes usually cost a little more than junior ones, and the increase
 * is expressed as a percentage in every fee committee meeting that has ever
 * happened. Applied to whole rupees, because a fee of ₹4,383.50 is not
 * something a counter can take in cash.
 *
 * Negative is allowed — a junior class priced down from a senior one is the
 * same act — and the floor is -100, below which a price would go negative.
 */
export const structureCopySchema = z.object({
  source_class_id: z.uuid(),
  category_id: z.uuid(),
  target_class_ids: z
    .array(z.uuid())
    .min(1, 'Pick at least one class to copy to')
    .max(60, 'That is more classes than any school has'),
  uplift_percent: z.coerce
    .number()
    .min(-100, 'A price cannot fall by more than all of it')
    .max(500)
    .default(0),
  /**
   * Whether a class that is already priced gets overwritten.
   *
   * Off by default and named for what it does. Copying over a class somebody
   * spent an afternoon pricing is not recoverable from this screen, so it is
   * never the thing that happens because a box was already ticked.
   */
  replace: z.boolean().default(false),
});

/**
 * What the price-list builder writes: one pass over many classes and categories.
 *
 * ── Why the annual figure is the input ────────────────────────────────────
 * A fee committee agrees annual amounts — "tuition is twenty-four thousand" —
 * and the database stores per instalment, because that is what a bill is raised
 * against. Somebody has to divide, and asking the school to do it by hand once
 * per head per category per class is two hundred divisions on setup day, each a
 * chance to typo a figure nobody can spot afterwards. So the builder takes what
 * the committee agreed and `splitAcrossInstallments` does the arithmetic, under
 * G7 where it can be checked.
 *
 * ── And why a category carries a percentage rather than its own prices ────
 * A school does not price RTE from scratch; it prices the school and then says
 * what RTE pays of it. `percent: 0` is a free category, `50` is half, `100` is
 * the same as General. Stating the relationship is also what keeps it true next
 * April, when the base moves and somebody has to remember which of eight
 * hand-typed lists to move with it.
 */
export const structureBuildSchema = z.object({
  class_ids: z
    .array(z.uuid())
    .min(1, 'Pick at least one class')
    .max(80, 'That is more classes than any school has'),
  schedule_id: z.uuid('Pick the plan these instalments belong to'),
  categories: z
    .array(
      z.object({
        category_id: z.uuid(),
        /** What this category pays of the annual figures below. */
        percent: z.coerce
          .number()
          .min(0, 'A category cannot pay less than nothing')
          .max(500, 'A category paying five times the base is not a fee, it is a typo')
          .default(100),
      }),
    )
    .min(1, 'Pick at least one fee category')
    .max(40),
  heads: z
    .array(
      z.object({
        fee_type_id: z.uuid(),
        /** The whole year, before the category's percentage. */
        annual: money(10_000_000, 'A price'),
        /**
         * Which instalments of the plan this head is charged in. Empty means
         * every one of them — the normal case, and not the same as none.
         */
        installment_ids: z.array(z.uuid()).default([]),
      }),
    )
    .min(1, 'Price at least one head')
    .max(120),
  /**
   * Whether a price list that already has lines gets rebuilt.
   *
   * Off by default and named for what it does. Overwriting a list somebody
   * spent an afternoon on is not recoverable from this screen, so it is never
   * the thing that happens because a box was already ticked.
   */
  replace: z.boolean().default(false),
});

export const feeStructureItemInstallmentSchema = z.object({
  installment_id: z.uuid(),
  // `money()` rather than a bare number: this is the price list, and a figure
  // carrying a third decimal here is silently rounded by the `numeric(12,2)`
  // column and then disagrees with every bill computed from the form's copy.
  amount: money(),
});

export const feeStructureItemSchema = z
  .object({
    structure_id: z.uuid(),
    fee_type_id: z.uuid('Pick a fee type'),
    /** The Status switch. Off keeps the amounts, so a head switched off for one
     *  term and on again the next does not have to be repriced. */
    is_active: z.boolean().default(true),
    schedule_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    /** Priced per selected installment. A head mapped to two of four has two
     *  entries — a school charging in Q1 and Q3, stated rather than computed. */
    installments: z.array(feeStructureItemInstallmentSchema).default([]),
    /** The yearly figure the instalments above add up to. Never billed on its
     *  own — a head is charged only through instalments, each with a due date. */
    amount: money(),
    due_date: optionalIsoDate(),
    installment: optionalText(40),
    sort_order: z.coerce.number().int().min(0).default(0),
  })
  // The database refuses an installment whose schedule disagrees with the
  // head's; this refuses the state that produces it, which is priced
  // installments with no plan chosen at all.
  .refine((v) => v.installments.length === 0 || Boolean(v.schedule_id), {
    message: 'Choose a fee schedule before pricing its instalments',
    path: ['schedule_id'],
  })
  // A yearly figure with no instalment beneath it is a charge with no due date,
  // and nothing bills one any more — so it is refused rather than saved as a
  // price the school would believe it had set.
  .refine((v) => v.installments.length > 0 || !(Number(v.amount) > 0), {
    message: 'Price this head on instalments — an amount needs an instalment and its due date',
    path: ['amount'],
  })
  .refine(
    (v) =>
      new Set(v.installments.map((i) => i.installment_id)).size === v.installments.length,
    { message: 'The same instalment is priced twice', path: ['installments'] },
  );

/** Free-form fee configuration: tax rules and challan options. */
/*
 * `receiptNumberingSchema` lived here until 0089 and `receiptDesignSchema`
 * until the receipt settings screen went.
 *
 * A receipt's number is built the same way every other document's is now, and
 * is configured on one screen for the whole school — see `@/features/numbering`.
 * Its footer is part of the receipt DESIGN, written in the template designer
 * like every other block on the paper. What stays a fee decision, and stays
 * here, is which named SERIES a receipt template draws from.
 */

/**
 * The school's tax rule.
 *
 * ── Why this is its own schema and its own action ──────────────────────────
 * `feeSettingsSchema` below used to carry three tax fields, and the action
 * behind it wrote `fee_settings.tax` as `{ enabled, label, percent }`. Nothing
 * ever called it and nothing ever read the column, so the shape was never
 * wrong in production — but leaving it there once tax is real would give one
 * jsonb column two writers with two different shapes, and the loser is
 * whichever screen was saved last. See `tax-policy.ts` for the shape that
 * stands.
 *
 * The refinements below are the two configurations that look deliberate and
 * charge nobody. Neither is caught by a range check, and both are discovered
 * at a counter rather than here.
 */
export const feeTaxSchema = z
  .object({
    enabled: z.boolean().default(false),
    label: z
      .string()
      .trim()
      .min(1, 'Give the tax a name — it is printed on every bill')
      .max(30)
      .default('GST'),
    percent: z.coerce
      .number()
      .min(0, 'A rate cannot be negative')
      .max(100, 'A rate cannot exceed 100%')
      .default(0),
    basis: z.enum(TAX_BASES).default('exclusive'),
    split: z.enum(TAX_SPLITS).default('single'),
    /**
     * The GSTIN or equivalent. Not required — a school may be taxed under a
     * scheme that issues no number, and refusing to save without one would
     * stop it configuring a rate it is genuinely liable for.
     */
    registration: z.string().trim().max(30).default(''),
    apply_to_fines: z.boolean().default(false),
    /**
     * Not stored. The screen sends how many heads carry their own rate so the
     * "switched on and taxing nothing" check below can tell a school that has
     * set every rate on the heads from one that has set no rate at all.
     */
    heads_with_own_rate: z.coerce.number().int().min(0).default(0),
  })
  .superRefine((value, ctx) => {
    if (value.enabled && value.percent === 0 && value.heads_with_own_rate === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['percent'],
        message:
          'Tax is on at 0%, and no fee head carries a rate of its own, so every bill would show a tax line of zero. Set a rate, or turn tax off.',
      });
    }

    /*
     * Halves have to be halves. A rate that will not divide into two equal
     * paisa-clean components prints two lines that do not add to the total, and
     * an invoice whose own columns disagree is one that gets sent back.
     */
    if (value.enabled && value.split === 'cgst_sgst' && Math.round(value.percent * 100) % 2 !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['percent'],
        message:
          'A rate split into CGST and SGST must divide evenly in two. Use a rate with an even number of paise: 18 splits into 9 and 9, and 5 splits into 2.5 and 2.5.',
      });
    }
  });

export const feeSettingsSchema = z.object({
  receipt_footer: optionalText(300),
  challan_note: optionalText(300),
});

export type FeeTaxInput = z.input<typeof feeTaxSchema>;
export type FeeTypeInput = z.input<typeof feeTypeSchema>;
export type FeeLedgerInput = z.input<typeof feeLedgerSchema>;
export type FeeCategoryInput = z.input<typeof feeCategorySchema>;
export type FeeCategoryAssignInput = z.input<typeof feeCategoryAssignSchema>;
export type OptionalFeeTakeUpInput = z.input<typeof optionalFeeTakeUpSchema>;
export type FeeConcessionInput = z.input<typeof feeConcessionSchema>;
export type StudentConcessionInput = z.input<typeof studentConcessionSchema>;
export type AdhocConcessionInput = z.input<typeof adhocConcessionSchema>;
export type ConcessionDecisionInput = z.input<typeof concessionDecisionSchema>;
export type DiscountLimitInput = z.input<typeof discountLimitSchema>;
export type FeeFineInput = z.input<typeof feeFineSchema>;
export type BankAccountInput = z.input<typeof bankAccountSchema>;
export type FeeStructureInput = z.input<typeof feeStructureSchema>;
export type FeeStructureItemInput = z.input<typeof feeStructureItemSchema>;
export type StructureCopyInput = z.input<typeof structureCopySchema>;
export type StructureBuildInput = z.input<typeof structureBuildSchema>;
export type FeeScheduleInput = z.input<typeof feeScheduleSchema>;
export type FeeScheduleInstallmentInput = z.input<typeof feeScheduleInstallmentSchema>;
export type FeeStructureItemInstallmentInput = z.input<
  typeof feeStructureItemInstallmentSchema
>;
export type FeeSettingsInput = z.input<typeof feeSettingsSchema>;

/**
 * A named receipt numbering series.
 *
 * `next_number` is where the series will go NEXT, not where it has been. That
 * is the field schools get wrong: setting it back to a number already issued
 * fails at the counter with a parent waiting, because the number is stamped by
 * the database as the receipt is written. The action refuses it up front.
 */
export const feeSequenceSchema = z.object({
  name: z.string().trim().min(2, 'Give the series a name').max(60),
  prefix: z
    .string()
    .trim()
    .min(1, 'A prefix is required')
    .max(20)
    .regex(/^[A-Za-z0-9/-]+$/, 'Letters, digits, hyphen and slash only'),
  next_number: z.coerce
    .number()
    .int()
    .min(1, 'The next number starts at 1')
    .max(99_999_999),
  padding: z.coerce.number().int().min(1).max(10),
  is_default: z.boolean(),
});

export type FeeSequenceInput = z.input<typeof feeSequenceSchema>;

/** Point a receipt template at a series, or back at the school default. */
export const templateSequenceSchema = z.object({
  templateId: z.uuid(),
  sequenceId: z.uuid().nullable(),
});

/**
 * Fee Collection — counter behaviour.
 *
 * `modes` must keep at least one: a school with none could not take money at
 * all, and the form that produced it would have looked perfectly reasonable.
 */
export const collectionRulesSchema = z.object({
  modes: z
    .array(z.enum(PAYMENT_MODES))
    .min(1, 'Keep at least one payment mode — the counter needs something to offer'),
  require_reference: z.boolean(),
  require_bank: z.boolean(),
  require_allocation: z.boolean(),
  allow_inactive: z.boolean(),
  /**
   * Refuse the current year while a previous one is open (0275). Defaults false
   * for the reason `DEFAULT_COLLECTION_RULES` gives — a school that never
   * opened this screen must keep collecting exactly as it did.
   */
  block_on_arrears: z.boolean().default(false),
  /**
   * Close a transport price once money has settled against it. Defaults true —
   * see `CollectionRules` for why this one breaks the defaults-open rule.
   */
  lock_collected_pricing: z.boolean().default(true),
});

export type CollectionRulesInput = z.input<typeof collectionRulesSchema>;
