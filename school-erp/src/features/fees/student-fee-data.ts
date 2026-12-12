import type { PayableLine } from '@/features/fees/collect-fee-dialog';
import { NO_CATEGORY_PROBLEM } from '@/features/fees/card-problems';
import { applyConcessions, lateFeeFor } from '@/features/fees/money';
import {
  allocateConcessionBudget,
  annualConcessionCeiling,
  parseConcessionRules,
} from '@/features/fees/concession-rules';
import { parseGlobalSettings } from '@/features/fees/fee-policy';
import { selectAllIn } from '@/lib/supabase/select-all';
import {
  headDisplayNames,
  headGroupKey,
  mergeInOrder,
  sharedRate,
} from '@/features/fees/head-grouping';
import { proRataFor, proRate } from '@/features/fees/pro-rata';
import {
  capStudentFines,
  fineDatesByHead,
  fineStartsOn,
  finesForLine,
  parseFineSettings,
} from '@/features/fees/fine-policy';
import {
  headCategoryMap,
  headChargesOn,
  headReaches,
} from '@/features/fees/head-policy';
import {
  DEFAULT_TAX,
  parseTaxSettings,
  rateForHead,
  taxOn,
  type TaxSettings,
} from '@/features/fees/tax-policy';
import {
  resolveTransportBilling,
  type AssignmentForBilling,
  type ScheduleInstalment,
  type StopInstallmentPricing,
} from '@/features/transport/fee-reallocation';
import { requirePage } from '@/lib/auth/session';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { schoolToday } from '@/lib/school-time';
export { applyConcessions, lateFeeFor } from '@/features/fees/money';

/**
 * Tells a real id from a placeholder.
 *
 * `stop_installment_pricing` is keyed by `fee_schedule_installments.id`, except
 * when the school has mapped no schedule and the pricing screen falls back to
 * `t-inst-1`-style labels. One is an instalment that exists and can be settled;
 * the other is a caption. Nothing downstream can tell them apart by shape
 * alone, and treating a caption as an id is what put `inst-…-0` into an
 * allocation and had the counter refuse the receipt.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FeeClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Everything a bus fare is billed from, read once and scoped to one school.
 *
 * ── Transport is billed from the stop grid, and only from it ──────────────
 * A stop's fare is set per class and per INSTALMENT of the school's own fee
 * schedules (Transport → Fee Settings maps the instalments, Transport → Fee
 * prices them). That is the only place a bus fare comes from — on the fee
 * card, at the counter, on the parent portal and in the dues register alike.
 *
 * Two other sources used to compete with it and are gone:
 *
 *   • A line for the transport head on the class FEE STRUCTURE. It priced the
 *     bus by class rather than by stop, it suppressed the stop grid for every
 *     rider whenever it was present, and — the head being whatever the school
 *     had named it — a MANDATORY head of that name billed every child in the
 *     class whether they rode or not. `transportHeads` is every head behind a
 *     stop, and the structure loops skip them.
 *   • `transport_fee_slabs`, one undated fare for the year. It had no
 *     instalment to fall due in and no line a receipt could name.
 *
 * ── Why the school is named on every read ─────────────────────────────────
 * The parent portal reads with the admin client, where RLS does not narrow a
 * thing. The card used to read `school_settings` with a bare `maybeSingle()`,
 * which on the admin client matched every school's row, errored, and left the
 * stop grid empty: a parent paying online was never charged the bus.
 */
async function loadTransportBillingInputs(
  supabase: FeeClient,
  schoolId: string | null,
  stopIds: string[],
): Promise<{
  transportHeads: Set<string>;
  stops: { id: string; name: string; fee_type_id: string | null }[];
  pricing: StopInstallmentPricing;
  /** With the day each instalment's period opens, for the fee reminders. */
  instalments: Map<string, ScheduleInstalment & { period_start_date: string | null }>;
}> {
  const empty = {
    transportHeads: new Set<string>(),
    stops: [],
    pricing: {} as StopInstallmentPricing,
    instalments: new Map<string, ScheduleInstalment & { period_start_date: string | null }>(),
  };
  if (!schoolId) return empty;

  const wanted = new Set(stopIds);
  const [{ data: stopRows }, { data: settingsRow }] = await Promise.all([
    supabase.from('transport_stops').select('id, name, fee_type_id').eq('school_id', schoolId),
    wanted.size > 0
      ? supabase.from('school_settings').select('features').eq('school_id', schoolId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const transportHeads = new Set(
    (stopRows ?? []).map((row) => row.fee_type_id).filter((id): id is string => Boolean(id)),
  );
  const stops = (stopRows ?? []).filter((row) => wanted.has(row.id));
  if (stops.length === 0) return { ...empty, transportHeads };

  const features = (settingsRow?.features ?? {}) as Record<string, unknown>;
  const pricing = (features.stop_installment_pricing ?? {}) as StopInstallmentPricing;

  /*
   * The instalments the fares on these stops name, so a fare carries the
   * instalment's own name and due date. Only ids that exist come back, which
   * is the whole test `billablePrices` makes of a fare.
   */
  const instalmentIds = new Set<string>();
  for (const stop of stops) {
    for (const byInstalment of Object.values(pricing[stop.id] ?? {})) {
      for (const key of Object.keys(byInstalment ?? {})) {
        if (UUID_RE.test(key)) instalmentIds.add(key);
      }
    }
  }

  const { data: instalmentRows } =
    instalmentIds.size > 0
      ? await supabase
          .from('fee_schedule_installments')
          .select('id, name, seq, due_start_date, due_end_date, period_start_date')
          .eq('school_id', schoolId)
          .in('id', [...instalmentIds])
      : { data: null };

  return {
    transportHeads,
    stops,
    pricing,
    instalments: new Map((instalmentRows ?? []).map((row) => [row.id, row])),
  };
}

function rangesOverlap(
  startsOn: string,
  endsOn: string | null,
  periodStart: string | null,
  periodEnd: string | null,
): boolean {
  if (!periodStart || !periodEnd) return true;
  const start = startsOn;
  const end = endsOn ?? '9999-12-31';
  return start <= periodEnd && end >= periodStart;
}

/** One raised adhoc charge, as this module reads it. See 0271. */
export interface AdhocChargeRow {
  id: string;
  fee_type_id: string;
  amount: number | string;
  charged_on: string;
  due_on: string | null;
  reason: string;
}

/**
 * The adhoc charges on a card, as heads.
 *
 * ── Why they are heads and not instalments on an existing one ──────────────
 * An adhoc head is never on a price list — that is what its nature means — so
 * there is no structure item to hang a line off. The head is synthesised from
 * the charges themselves, one per fee type, the way a transport stop's is.
 *
 * ── What is deliberately NOT applied here ──────────────────────────────────
 * Three things, each for the same reason: the charge is a figure a person chose
 * for one child on one day, and every rule below is written against a price
 * list that this charge is not on.
 *
 *   Concessions — a percentage off a breakage charge is not a thing a school
 *   grants; if the family is to pay less, less is what gets raised. Applying
 *   the year's 20% sibling discount to a fine for a broken window is worse than
 *   wrong, it is unexplainable at the counter.
 *
 *   Pro rata — there is no period to take a fraction of. A charge raised in
 *   October is October's, whole.
 *
 *   Late fees — the fine rules key on a head and an instalment, and these lines
 *   have no instalment. A penalty on a penalty also needs somebody to have
 *   decided it, and nobody has.
 *
 * Tax IS applied, at the head's own rate, because that is a statutory question
 * about what is being supplied and not a question about price lists.
 *
 * Waivers are not read either: `fee_waivers` points at a head and an instalment,
 * so every charge on one head would key to the same "head:year" bucket and one
 * waiver would silently reduce all of them. Withdrawing the charge is what a
 * school does instead, and `withdrawAdhocCharge` is that.
 */
function adhocHeadsFor(options: {
  charges: AdhocChargeRow[];
  typeById: Map<string, FeeTypeRow>;
  taxRule: TaxSettings;
  paidByLine: Map<string, number>;
  today: string;
}): CardHead[] {
  const { charges, typeById, taxRule, paidByLine, today } = options;
  if (charges.length === 0) return [];

  const byHead = new Map<string, AdhocChargeRow[]>();
  for (const charge of charges) {
    const list = byHead.get(charge.fee_type_id) ?? [];
    list.push(charge);
    byHead.set(charge.fee_type_id, list);
  }

  const heads: CardHead[] = [];

  for (const [feeTypeId, list] of byHead) {
    const type = typeById.get(feeTypeId);
    // A charge whose head has vanished is not silently dropped — it is money
    // the family was told they owe — so it is billed under a plain name at the
    // school's own rate rather than not at all.
    const headRate = rateForHead(taxRule, type ?? null);

    const instalments: CardInstalment[] = list
      .slice()
      .sort((a, b) => a.charged_on.localeCompare(b.charged_on) || a.id.localeCompare(b.id))
      .map((charge) => {
        const gross = money(charge.amount);
        const taxed = taxOn(gross, headRate, taxRule.basis);
        // Keyed on the CHARGE, not on the head: two charges under one head both
        // carry a null instalment, and a "head:year" key would settle both with
        // one payment.
        const paid = paidByLine.get(`${feeTypeId}:adhoc:${charge.id}`) ?? 0;
        const due = Math.max(0, taxed.payable - paid);
        // Null means payable on sight, which is what a charge slip handed over
        // at the office means — so the day it was raised is the day it is due.
        const dueOn = charge.due_on ?? charge.charged_on;

        return {
          id: charge.id,
          // The reason IS the line's name. Nothing else on the bill explains
          // this charge, and "Adhoc charge 3" explains nothing at all.
          name: charge.reason,
          dueOn,
          gross,
          listed: gross,
          proRata: null,
          discount: 0,
          net: gross,
          taxRate: taxed.rate,
          tax: taxed.tax,
          payable: taxed.payable,
          applied: [],
          paid,
          waived: 0,
          due,
          overdue: Boolean(due > 0 && dueOn < today),
          lateFee: 0,
          feeTypeId,
          installmentId: null,
          adhocChargeId: charge.id,
        };
      });

    const gross = instalments.reduce((sum, row) => sum + row.gross, 0);

    heads.push({
      id: feeTypeId,
      name: type?.name ?? 'Adhoc charge',
      code: type?.code ?? null,
      // No label, so it never joins a printed group. Two adhoc charges are two
      // decisions and a bill that merged them under one heading would hide the
      // reasons, which are the only thing that explains them.
      label: null,
      sortOrder: type?.sort_order ?? 0,
      colour: (type?.colour ?? 'rose') as FeeColour,
      // Not a schedule. Said in words, because the column is otherwise blank
      // and a blank reads as a configuration somebody forgot.
      scheduleName: 'Raised case by case',
      instalments,
      gross,
      discount: 0,
      net: gross,
      taxRate: headRate,
      tax: instalments.reduce((sum, row) => sum + row.tax, 0),
      payable: instalments.reduce((sum, row) => sum + row.payable, 0),
      paid: instalments.reduce((sum, row) => sum + row.paid, 0),
      due: instalments.reduce((sum, row) => sum + row.due, 0),
      lateFee: 0,
    });
  }

  return heads;
}

import type {
  ConcessionKind,
  FeeColour,
  FeeConcessionRow,
  FeeConcessionTargetRow,
  FeeFineClassRateRow,
  FeeFineDueDateRow,
  FeeFineHeadRow,
  FeeFineRow,
  FeeFineSlabRow,
  FeeFineTargetRow,
  FeeTypeRow,
} from '@/types/database';

import { applyStudentOrder } from '@/lib/students/order';
import { inFeeYear } from './year-scope';
/**
 * What one student is charged, and what has come off it.
 *
 * The fee module has been six screens of configuration — categories, heads,
 * schedules, structures, concessions — with nothing that pointed the result at
 * a person. This is that: the class's structure for the student's category,
 * instalment by instalment, with their approved concessions deducted.
 *
 * ── Derived, never stored ───────────────────────────────────────────────────
 * There is no bill table and this does not invent one. A stored bill is a copy
 * of a calculation, and a copy goes stale the moment somebody corrects a price
 * or approves a concession — a school would then have two answers to "what does
 * this child owe" and no way to tell which is current. Computed on read, there
 * is one.
 *
 * The cost is that nothing here is a promise: it is what the configuration says
 * today, not what was demanded in writing in June. When this school starts
 * issuing demand notes, THAT is the thing to store, because a demand note is a
 * claim made on a date and not a calculation.
 *
 * ── The session is the student's own ────────────────────────────────────────
 * Not the one selected in the sidebar. This page describes a record, and a
 * record belongs to the year it was enrolled in; reading the sidebar would make
 * a Class VI card show Class VII prices the moment somebody switched year to
 * look at something else.
 */

export interface CardInstalment {
  id: string;
  name: string;
  dueOn: string | null;
  /**
   * What is charged for this line, AFTER pro rata and BEFORE concessions.
   *
   * For every student who was here the whole period — which is nearly all of
   * them — this is the price list's figure unchanged.
   */
  gross: number;
  /**
   * The price list's own figure, before pro rata touched it.
   *
   * Carried so a card can show a mid-year joiner both numbers. "₹1,470" beside
   * a schedule that says ₹2,400 is a query at the window; "₹1,470 of ₹2,400 —
   * joined 12 Oct, 19 of 31 days" is not.
   */
  listed: number;
  /** Why this line was reduced, or null when it was not. From `proRataFor`. */
  proRata: string | null;
  /** What the concessions took off, already capped at the gross. */
  discount: number;
  net: number;
  /** Which concessions reached this instalment, for the reader who asks why. */
  applied: string[];
  /** Settled against THIS line by allocated receipts. Since 0053. */
  paid: number;
  /**
   * Written off against THIS line by approved waivers. Since 0129.
   *
   * Kept apart from `paid` deliberately. Both reduce what is due, and they are
   * opposite facts: one is money the school received, the other is money it
   * decided not to collect. Folding them together would make a collection
   * report count forgiven fees as income.
   */
  waived: number;
  /**
   * The rate this line is taxed at, as a percentage. Zero when the school has
   * tax off, or when the head is exempt. Carried per line rather than looked up
   * again downstream so a challan and the card it was built from cannot print
   * two different rates for one instalment.
   */
  taxRate: number;
  /** The tax on `net`, at `taxRate`. Zero when nothing is taxed. */
  tax: number;
  /**
   * What the family actually owes for this line before anything is paid.
   *
   * Under the `exclusive` basis this is `net + tax` — turning tax on genuinely
   * raises the bill. Under `inclusive` it is exactly `net`, because the tax was
   * always inside the price and the document merely says so. Every screen that
   * used to read `net` as "what is owed" reads this instead; `net` keeps its
   * older, narrower meaning of "the priced amount after concessions".
   */
  payable: number;
  /** payable - paid - waived, floored at zero: an overpaid line does not owe a negative. */
  due: number;
  /** Past its due date with something still open. */
  overdue: boolean;
  /** What the school's fines add on this line today. Computed, never stored. */
  lateFee: number;
  /** The head and instalment this line settles, for the collect dialog. */
  feeTypeId: string;
  installmentId: string | null;
  /**
   * The adhoc charge this line IS, when it is one (0271). Null for every line a
   * price list raised, which is nearly all of them.
   *
   * Carried because an adhoc line has no instalment to identify it by: two
   * breakage charges on one head are two lines with the same head and a null
   * instalment, and without this the counter would settle both at once and the
   * paid figures would attach to whichever came first.
   */
  adhocChargeId: string | null;
}

export interface CardHead {
  id: string;
  name: string;
  code: string | null;
  /**
   * The head's grouping word (0288).
   *
   * Carried on the card rather than re-read by each document, because the
   * challan, the fee card and the counter all render from this one object and a
   * label read twice is a label that can be read differently twice. Null is the
   * ordinary case: a head with no label prints alone, under its own name.
   *
   * Since 0542 it is also the word a labelled head PRINTS under, on every fee
   * document — so this is something a parent reads, not an internal key. See
   * `head-grouping`.
   */
  label: string | null;
  /**
   * The school's own ordering.
   *
   * It decides which member of a label group supplies the word every document
   * prints it under — the label's own spelling since 0542, the lowest-ordered
   * member's name before that. See `headDisplayNames`.
   */
  sortOrder: number;
  colour: FeeColour;
  scheduleName: string | null;
  instalments: CardInstalment[];
  gross: number;
  discount: number;
  net: number;
  /** The rate this head is taxed at. One rate per head, by construction (0270). */
  taxRate: number;
  /** Tax across this head's lines. */
  tax: number;
  /** What this head comes to once tax is on it. Equals `net` under the inclusive basis. */
  payable: number;
  paid: number;
  due: number;
  lateFee: number;
}

/**
 * The card's heads as the family's documents itemise them (0288).
 *
 * Heads sharing a `label` collapse into one section, and instalments of the
 * same name inside it add up — so the card reads the way the challan it issues
 * and the receipt that settles it read, which is the whole point of the label.
 *
 * ── Display only, and it has to stay that way ──────────────────────────────
 * The heads themselves are NOT merged. `loadStudentFeeCard` is also what the
 * counter allocates from and what `recordStudentFee` re-reads to check its own
 * arithmetic, and a merged head has no `fee_type_id` to allocate against. So
 * this is a function a screen calls on its way to rendering, never something
 * the loader does on the way out — and the collect dialog keeps listing every
 * head under its own name, because a payment is allocated per head whatever the
 * paper says.
 *
 * `feeTypeId` and `installmentId` on a merged line are the FIRST contributor's.
 * Nothing reads them off a grouped head today; if something ever needs to, it
 * wants the ungrouped list instead of a better guess here.
 */
export function groupCardHeads(heads: CardHead[]): CardHead[] {
  const names = headDisplayNames(heads);

  return mergeInOrder(
    heads.map((head) => ({ ...head, name: names.get(head.id) ?? head.name })),
    (head) => headGroupKey(head),
    (held, next) => {
      const instalments = mergeInOrder(
        [...held.instalments, ...next.instalments],
        (row) => row.name,
        (a, b) => ({
          ...a,
          listed: a.listed + b.listed,
          gross: a.gross + b.gross,
          discount: a.discount + b.discount,
          net: a.net + b.net,
          tax: a.tax + b.tax,
          // Two heads under one label can be taxed differently, and the merged
          // line then has no rate it can honestly print.
          taxRate: sharedRate(a.taxRate, b.taxRate),
          payable: a.payable + b.payable,
          paid: a.paid + b.paid,
          waived: a.waived + b.waived,
          due: a.due + b.due,
          lateFee: a.lateFee + b.lateFee,
          overdue: a.overdue || b.overdue,
          // The earlier date: a merged line is overdue from the moment any part
          // of it was.
          dueOn: a.dueOn && b.dueOn ? (a.dueOn < b.dueOn ? a.dueOn : b.dueOn) : (a.dueOn ?? b.dueOn),
          applied: [...new Set([...a.applied, ...b.applied])],
          // Kept only where both halves were reduced for the same reason. Two
          // different pro-rata sentences on one line explain neither figure.
          proRata: a.proRata === b.proRata ? a.proRata : null,
        }),
      );

      return {
        ...held,
        instalments,
        gross: held.gross + next.gross,
        discount: held.discount + next.discount,
        net: held.net + next.net,
        tax: held.tax + next.tax,
        taxRate: sharedRate(held.taxRate, next.taxRate),
        payable: held.payable + next.payable,
        paid: held.paid + next.paid,
        due: held.due + next.due,
        lateFee: held.lateFee + next.lateFee,
        // Two heads under one label are usually priced by two schedules, and
        // naming one of them beside a total that came from both is a false
        // caption. Named only where they genuinely agree.
        scheduleName: held.scheduleName === next.scheduleName ? held.scheduleName : null,
      };
    },
  );
}

export interface StudentFeeCard {
  student: {
    id: string;
    name: string;
    admissionNo: string | null;
    className: string | null;
  };
  categoryName: string | null;
  sessionName: string | null;
  /**
   * The student's OWN session and class, as ids.
   *
   * Carried beside the names because payment routing is keyed on them (0130)
   * and the caller must not re-read them from the sidebar — a card describes a
   * record, and the record belongs to the year it was enrolled in.
   */
  sessionId: string | null;
  classId: string | null;
  heads: CardHead[];
  totals: {
    gross: number;
    discount: number;
    net: number;
    /** Tax across every head, at whatever rate each one carries. */
    tax: number;
    /** What the year comes to with tax on it. Equals `net` under the inclusive basis. */
    payable: number;
  };
  /**
   * The school's tax rule as it stood when this card was computed.
   *
   * Carried on the card rather than re-read by each screen because the label,
   * the basis and the CGST/SGST split are needed wherever the figures are shown
   * — and a card whose numbers came from one rule and whose heading came from
   * another is the drift this module keeps in one place everywhere else.
   */
  tax: TaxSettings;
  concessions: {
    name: string;
    kind: ConcessionKind;
    label: string;
    /** Approved concessions with no target for this class discount nothing. */
    reaches: boolean;
    /**
     * Held by this student and counted for nothing on any line of this card.
     *
     * Only ever set under `over_count: 'best'` (0350), where a school has said
     * the bill counts its N largest concessions and records the rest. Named
     * rather than hidden: a concession a school can see on a student and cannot
     * find in the arithmetic is a support call, and the card is where the
     * answer belongs.
     */
    outranked: boolean;
  }[];
  /**
   * The school's ceiling on what may be given away to one student (0350), as it
   * bit on THIS card.
   *
   * Carried rather than recomputed by each screen for the same reason `tax` is:
   * the figure depends on the rules as they stood when the card was computed,
   * and a card whose numbers came from one ceiling and whose explanation came
   * from another is the drift this module keeps its arithmetic in one file to
   * avoid.
   */
  concessionLimit: {
    /**
     * The gross the ceiling is measured against.
     *
     * The priced fee heads, and NOT the whole bill. Transport fares and charges
     * raised at the counter are never discounted by a concession, so including
     * them would measure a percentage against money the rule cannot reach: a
     * child whose ₹50,000 bill is ₹30,000 of bus and ₹20,000 of tuition would get
     * a ₹30,000 allowance against ₹20,000 of discountable fee, which is a
     * ceiling that cannot bind. "60% off" means 60% of what can be taken off.
     */
    base: number;
    /** The year's ceiling on this bill, or null when the school set none. */
    ceiling: number | null;
    /** What the ceiling took back, across every line. 0 when it did not bite. */
    trimmed: number;
  };
  received: number;
  /**
   * Approved refunds — money that came in and went back out again.
   *
   * Already subtracted from `received`. Carried separately because "we
   * collected ₹40,000 and returned ₹4,000" and "we collected ₹36,000" are
   * different facts, and only one of them is true.
   */
  refunded: number;
  /**
   * Received that no allocation accounts for.
   *
   * Every receipt written before 0053, and every one taken as a round figure
   * "towards fees", lands here. It is real money and it reduces the year
   * balance; it just cannot say which instalment it closed. Shown separately
   * rather than spread across instalments, because spreading it would be the
   * application inventing an answer the school never gave.
   */
  unattributed: number;
  /** Instalments past their due date with something still open. */
  overdueCount: number;
  overdueAmount: number;
  /**
   * Late fees as they stand today, across every overdue line.
   *
   * Deliberately NOT added into `totals.net`. A late fee is a charge the school
   * may waive at the counter and is not part of what was demanded, so it is
   * carried beside the bill rather than folded into it — and a figure that
   * grows on its own every night should never be the one a parent is quoted
   * without somebody saying so.
   */
  lateFee: number;
  /** Nothing priced, no category allocated, no class — said plainly. */
  problems: string[];
}

function money(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}


/**
 * The card's open lines, in the shape the counter and the write-off dialog take.
 *
 * ── Why this is a function and not two copies ──────────────────────────────
 * The fee card page built this list inline, and the write-off roll needs the
 * identical list for a student it has not rendered a card for. Two derivations
 * of "what is still open on this child" is precisely the drift this module
 * warns about everywhere else — and here it would be worse than a wrong total,
 * because the two lists feed the same action: a line offered by one and not the
 * other is a write-off that submits and is refused.
 *
 * Only lines with something still due are returned. A closed instalment on the
 * list invites a second payment against it, and a write-off against nothing is
 * refused by `requestWaiver` anyway.
 */
export function payableLines(card: StudentFeeCard): PayableLine[] {
  return card.heads.flatMap((head) =>
    head.instalments
      .filter((instalment) => instalment.due > 0)
      .map((instalment) => ({
        label: `${head.name} — ${instalment.name}`,
        // The line's full demand, tax included — the dialog compares it against
        // `outstanding` to say "still due", and comparing a tax-inclusive
        // remainder against a pre-tax price would say so on a settled line.
        amount: instalment.payable,
        outstanding: instalment.due,
        fine: instalment.lateFee,
        feeTypeId: instalment.feeTypeId,
        installmentId: instalment.installmentId,
        adhocChargeId: instalment.adhocChargeId,
      })),
  );
}

/**
 * What one student is charged, and what has come off it.
 *
 * `as` re-prices the year AS IF the student sat in another fee category,
 * without touching the row. It exists for one screen — the reallocation preview
 * (0274), which has to show a bursar both bills side by side before they agree
 * to move a child who has already paid. Every other caller wants the student's
 * own category and must not pass it.
 *
 * Deliberately an override on this function rather than a second loader: the
 * prospective card has to be computed by exactly the arithmetic the real one
 * will use the moment Confirm is pressed — concessions, pro rata, tax, head
 * narrowings and all — and a second implementation of that is a preview that
 * promises a figure the card then contradicts.
 */
export async function loadStudentFeeCard(
  studentId: string,
  as?: {
    categoryId?: string | null;
    /**
     * The day late fees are computed against. Defaults to today (0275).
     *
     * Passed only by the arrears loader, and only for a year the student has
     * been promoted out of: a closed year's penalty is frozen at what it stood
     * at when the year ended, so a family is quoted the same arrear in July as
     * in March. Left alone, every other caller gets the figure as at today,
     * which is what a live year owes.
     *
     * It moves the FINE and nothing else. The due dates, the price list and the
     * concession windows are still read against today, because re-pricing a
     * closed year as at its own last day is a different and much larger claim
     * than freezing a penalty.
     */
    fineAsOf?: string;
    /**
     * "I have already authorised this student by another route."
     *
     * Set ONLY by the parent portal's pay action, which resolves the child from
     * the signed-in guardian's own links before it ever gets here. It does two
     * things: it skips the `fees` page gate — a parent holds no staff grant and
     * never will — and it reads with the admin client, because a family's RLS
     * reaches their challans and receipts and nothing else. `fee_types`,
     * `fee_installments` and `fee_structures` all come back empty for a parent,
     * so a card built on their own session would be a card with no money on it
     * and an order for zero rupees.
     *
     * This is the Node half of the `security definer` pattern the rest of the
     * portal uses in SQL (`my_child_results`, `my_child_transport`): authorise
     * narrowly OUTSIDE, then read with rights the caller does not have. The
     * obligation that comes with it is the caller's — pass this and you are
     * asserting you have checked whose child this is. Nothing downstream
     * re-checks, because there is nothing left that could.
     */
    elevated?: boolean;
  },
): Promise<StudentFeeCard | null> {
  if (!as?.elevated) await requirePage('fees');
  const supabase = as?.elevated ? createAdminClient() : await createClient();

  const { data: student } = await supabase
    .from('students')
    .select(
      // ONE string literal. Split across a `+` it collapses to a row type of
      // `any` and every field below stops being checked.
      'id, school_id, first_name, last_name, admission_no, class_id, class_name, gender, fee_category_id, academic_session_id, date_of_admission',
    )
    .eq('id', studentId)
    .maybeSingle();

  if (!student) return null;

  const name = [student.first_name, student.last_name].filter(Boolean).join(' ');
  const problems: string[] = [];
  // Read once. A date computed per row would let a card rendered across
  // midnight mark two instalments by two different definitions of "today".
  const today = schoolToday();

  const base: StudentFeeCard = {
    student: {
      id: student.id,
      name,
      admissionNo: student.admission_no,
      className: student.class_name,
    },
    categoryName: null,
    sessionName: null,
    sessionId: student.academic_session_id,
    classId: student.class_id,
    heads: [],
    totals: { gross: 0, discount: 0, net: 0, tax: 0, payable: 0 },
    /*
     * Overwritten by `finalizeCardWithTransport`, which every return path goes
     * through. Tax off is the right placeholder rather than the school's real
     * rule: a card that never reaches the finaliser has no heads and no
     * figures, and a heading announcing a rate over an empty card is a claim
     * about money nobody was charged.
     */
    tax: DEFAULT_TAX,
    concessions: [],
    concessionLimit: { base: 0, ceiling: null, trimmed: 0 },
    received: 0,
    refunded: 0,
    unattributed: 0,
    overdueCount: 0,
    overdueAmount: 0,
    lateFee: 0,
    problems,
  };

  const sessionId = student.academic_session_id;
  const classId = student.class_id;
  // `as` now carries two unrelated overrides, so the category is taken only
  // when it was actually named. Testing `as` alone would re-price a card on
  // `{ fineAsOf }` as though the student belonged to no fee category.
  const categoryId = as && 'categoryId' in as ? (as.categoryId ?? null) : student.fee_category_id;

  /**
   * The day fines are computed against. See `fineAsOf` on the parameter.
   */
  const fineAsOf = as?.fineAsOf ?? today;

  /**
   * Every `students` row that is the same child (0275).
   *
   * A promotion copies the child into the new session as a NEW row, so an
   * arrear settled at a 2027-28 counter is a receipt against a row that the
   * 2026-27 card has never heard of. Reading receipts by this student's id
   * alone would show that year's instalment still open the day after it was
   * paid.
   *
   * The RPC is tolerated rather than depended on: a deployment where it has not
   * been applied falls back to this row alone, which is exactly how the card
   * behaved before arrears existed. A counter that fails outright because a
   * lineage walk is unavailable would be a worse trade.
   */
  const { data: lineageRows } = await supabase.rpc('student_lineage', {
    p_student_id: studentId,
  });
  const lineage =
    (lineageRows ?? []).length > 0 ? (lineageRows ?? []).map((row) => row.id) : [studentId];

  // Receipts are totalled whatever else is missing: money received is a fact
  // about this student, and it does not stop being one because nobody has
  // priced their class yet.
  const { data: receipts } = await supabase
    .from('fee_receipts')
    .select('id, amount, student_id, wallet_credit')
    .in('student_id', lineage)
    .is('deleted_at', null);

  /** This row's own takings. The lineage's other rows are their own years'. */
  const ownReceiptIds = new Set(
    (receipts ?? []).filter((row) => row.student_id === studentId).map((row) => row.id),
  );

  /**
   * What the school has EARNED off this child — not what reached the drawer.
   *
   * `amount - wallet_credit`, because a deposit is a liability and not income
   * (0281). A family who handed over ₹60,000 in June to be held has given the
   * school ₹60,000 of cash and settled nothing: counting it here would show
   * their dues cleared for a year the school has not been paid for, and would
   * count the same rupee again on the day it was finally spent — because
   * spending it writes a second receipt, in `wallet` mode, which IS income and
   * IS counted.
   *
   * `wallet_credit` is zero on every receipt written before 0281 and on nearly
   * every one since, so this is the figure it always was for almost everybody.
   */
  const collected = (receipts ?? [])
    .filter((row) => row.student_id === studentId)
    .reduce((sum, row) => sum + money(row.amount) - money(row.wallet_credit), 0);

  /**
   * Money given back.
   *
   * Approved refunds only: a pending one is a request, and a family whose
   * balance moved the moment somebody typed a form would be told they owe
   * money the school has not yet agreed to return.
   *
   * Subtracted from `received` rather than from the receipts themselves,
   * because the receipt IS still a real collection — it was counted in a day
   * book that has already been reconciled. See 0067.
   */
  const { data: refundRows } = await supabase
    .from('fee_refunds')
    .select('id, amount, student_id, wallet_id')
    .in('student_id', lineage)
    .eq('status', 'approved');

  /**
   * And a WALLET PAYOUT is not money given back off a fee (0281).
   *
   * It returns a balance that was never counted as income in the first place —
   * `collected` above already left the deposit out — so subtracting it here
   * would take the same rupee off twice and show a family as having paid
   * negative fees. The payout is on the wallet's own passbook, which is where
   * somebody asking "what happened to our advance" is looking.
   */
  const refunded = (refundRows ?? [])
    .filter((row) => row.student_id === studentId && !row.wallet_id)
    .reduce((sum, row) => sum + money(row.amount), 0);

  // Set here so the early-return paths still report something true. It is
  // adjusted for cross-year settlement once the allocations are read below.
  base.received = Math.max(0, collected - refunded);
  base.refunded = refunded;

  // Allocations are read through the LIVE receipts, not by their own absence: a
  // cancelled receipt keeps its allocation rows, and counting those would show
  // an instalment settled by money the school gave back.
  const receiptIds = (receipts ?? []).map((row) => row.id);
  const refundIds = (refundRows ?? []).map((row) => row.id);

  const [{ data: allocationRows }, { data: refundAllocationRows }] = await Promise.all([
    receiptIds.length > 0
      ? supabase
          .from('fee_receipt_allocations')
          .select(
            'receipt_id, fee_type_id, installment_id, adhoc_charge_id, amount, fine_amount, academic_session_id',
          )
          .in('receipt_id', receiptIds)
      : Promise.resolve({ data: null }),
    refundIds.length > 0
      ? supabase
          .from('fee_refund_allocations')
          .select(
            'refund_id, fee_type_id, installment_id, adhoc_charge_id, amount, fine_amount, academic_session_id',
          )
          .in('refund_id', refundIds)
      : Promise.resolve({ data: null }),
  ]);

  /**
   * Does this allocation line belong to the year this card is about (0275)?
   *
   * A null on the row is read as "the receipt's own year", which is what every
   * line written before 0275 meant and what the migration's backfill states
   * explicitly. A card for a student in no session at all cannot narrow by year
   * and takes every line, which is how it behaved before this existed.
   */
  const belongsHere = (row: { academic_session_id?: string | null }) =>
    !sessionId || (row.academic_session_id ?? sessionId) === sessionId;

  /**
   * An allocation names an instalment OR an adhoc charge (0271), never both.
   *
   * The charge has to take precedence in the key: an adhoc line carries a null
   * `installment_id` by construction, so keying it "head:year" would put every
   * charge under one head into the same bucket and one payment would show all
   * of them settled.
   */
  const lineKey = (row: {
    fee_type_id: string;
    installment_id: string | null;
    adhoc_charge_id?: string | null;
  }) =>
    row.adhoc_charge_id
      ? `${row.fee_type_id}:adhoc:${row.adhoc_charge_id}`
      : `${row.fee_type_id}:${row.installment_id ?? 'year'}`;

  /**
   * What one receipt settled somewhere OTHER than this card's year, and what
   * other years' receipts settled INSIDE it (0275).
   *
   * Both are zero for every school that has never carried an arrear forward,
   * which is why adding them leaves `received` exactly as it was. They exist
   * because one receipt may now span two sessions:
   *
   *   * `crossOut` — this row's receipt paid part of a previous year. That money
   *     is in `collected` but it is not this year's income.
   *   * `crossIn` — a later year's receipt cleared an arrear of THIS year. That
   *     money never touched this row and it IS this year's income.
   *
   * Fines are counted into both, because `fee_receipts.amount` is the whole sum
   * the parent handed over, penalty included.
   */
  let crossOut = 0;
  let crossIn = 0;

  const paidByLine = new Map<string, number>();
  let allocatedTotal = 0;
  for (const row of allocationRows ?? []) {
    const own = ownReceiptIds.has(row.receipt_id);
    if (!belongsHere(row)) {
      if (own) crossOut += money(row.amount) + money(row.fine_amount);
      continue;
    }
    if (!own) crossIn += money(row.amount) + money(row.fine_amount);

    const key = lineKey(row);
    paidByLine.set(key, (paidByLine.get(key) ?? 0) + money(row.amount));
    allocatedTotal += money(row.amount);
  }

  /**
   * And un-settled by what was returned against each line.
   *
   * A refund says which instalments it reopens rather than spreading itself
   * across them: a family who paid two terms and left after one is refunded
   * the second term exactly, and proportional reversal would reopen part of
   * both and be wrong about each.
   */
  for (const row of refundAllocationRows ?? []) {
    if (!belongsHere(row)) continue;
    const key = lineKey(row);
    paidByLine.set(key, Math.max(0, (paidByLine.get(key) ?? 0) - money(row.amount)));
    allocatedTotal -= money(row.amount);
  }

  /*
   * Restated now the cross-year lines are known. Floored at zero: a family
   * whose arrear was refunded out of a later year's receipt reads as having
   * received nothing, not as owing the school a negative.
   */
  base.received = Math.max(0, collected - refunded - crossOut + crossIn);

  /**
   * What has been written off, line by line.
   *
   * Approved only — a pending request has changed nothing yet, and showing it
   * as a reduction would let a clerk tell a family their dues are cleared
   * before anybody agreed to it.
   *
   * Read against the student's OWN session, not the sidebar's, on the same
   * reasoning as the rest of this function: a waiver belongs to the year the
   * debt was incurred in.
   */
  const { data: waiverRows } = sessionId
    ? await supabase
        .from('fee_waivers')
        .select('fee_type_id, installment_id, amount, kind')
        .eq('student_id', studentId)
        .eq('academic_session_id', sessionId)
        .eq('status', 'approved')
    : { data: null };

  /**
   * Two maps, because they come off two different figures.
   *
   * A waiver of the FEE reduces what is payable. A write-off of the FINE
   * reduces a penalty that was never stored in the first place — it is
   * subtracted from the computed figure further down, and folding the two
   * together would take the late fee off the instalment and leave the family
   * owing less tuition than the school charged.
   */
  const waivedByLine = new Map<string, number>();
  const fineWaivedByLine = new Map<string, number>();
  for (const row of waiverRows ?? []) {
    const key = `${row.fee_type_id}:${row.installment_id ?? 'year'}`;
    const into = row.kind === 'fine' ? fineWaivedByLine : waivedByLine;
    into.set(key, (into.get(key) ?? 0) + money(row.amount));
  }

  base.unattributed = Math.max(0, base.received - Math.max(0, allocatedTotal));

  /*
   * Load transport assignments early for this student to resolve transport
   * fees — and the school's settings with them.
   *
   * The settings used to be read further down, beside the fine rules. That is
   * too late for tax: three paths below return the card early, through
   * `finalizeCardWithTransport`, for a student with no session, class or fee
   * category — and a bus seat billed without the tax the school charges on it
   * is the same bug as billing it with no fare.
   */
  const [{ data: studentAssignments }, { data: settingsRow }] = await Promise.all([
    supabase
      .from('transport_assignments')
      // The WHOLE history, not just the live row (0291). A stop change hands
      // the fare over at an instalment boundary rather than re-pricing the
      // year, so the quarters the child rode from the old stop have to still
      // be here to be billed — and the receipts that settled them to still
      // have a line to sit on. `resolveTransportBilling` does the splitting.
      .select('id, stop_id, starts_on, ends_on, fee_effective_installment_id, created_at')
      .eq('student_id', studentId),
    inFeeYear(supabase.from('fee_settings').select('options, tax'), sessionId).maybeSingle(),
  ]);

  // A school with no settings row at all resolves to tax off, which is where
  // every school is until somebody opens the screen.
  const taxRule = parseTaxSettings(settingsRow?.tax);

  const stopIds = (studentAssignments ?? []).map((a) => a.stop_id);
  // Read for every student, rider or not: the structure loop below needs the
  // school's transport heads to keep them off the card's structure lines.
  const transport = await loadTransportBillingInputs(supabase, student.school_id, stopIds);
  const stops = transport.stops;

  /**
   * The other half of the take-up, and the general one (0267).
   *
   * A bus seat is an opt-in the transport module records; a club, a lab or a
   * second language is an opt-in nothing recorded at all until this table, so
   * an optional head that was not a bus stop billed nobody. Both are read into
   * the SAME map on purpose: the engine below asks one question — did this
   * family take this head up — and it must not get two answers depending on
   * which module happened to record it.
   */
  const { data: optionalTakeUps } = sessionId
    ? await supabase
        .from('student_optional_fees')
        .select('fee_type_id, starts_on, ends_on')
        .eq('student_id', studentId)
        .eq('academic_session_id', sessionId)
    : { data: null };

  /**
   * And what has been raised on this child case by case (0271).
   *
   * Read here rather than down in the arithmetic because it must survive the
   * early returns: a child with no fee structure, no category or no class still
   * owes a breakage charge somebody raised on them, and a card that dropped it
   * would show a family nothing owing while the register says otherwise.
   */
  const { data: adhocCharges } = sessionId
    ? await supabase
        .from('fee_adhoc_charges')
        .select('id, fee_type_id, amount, charged_on, due_on, reason')
        .eq('student_id', studentId)
        .eq('academic_session_id', sessionId)
        .order('charged_on')
    : { data: null };

  const feeTypeByStopId = new Map((stops ?? []).map((s) => [s.id, s.fee_type_id]));
  const assignmentsByFeeType = new Map<string, { starts_on: string; ends_on: string | null }[]>();
  for (const row of optionalTakeUps ?? []) {
    const list = assignmentsByFeeType.get(row.fee_type_id) ?? [];
    list.push({ starts_on: row.starts_on, ends_on: row.ends_on });
    assignmentsByFeeType.set(row.fee_type_id, list);
  }
  for (const a of studentAssignments ?? []) {
    const feeTypeId = feeTypeByStopId.get(a.stop_id);
    if (!feeTypeId) continue;
    const list = assignmentsByFeeType.get(feeTypeId) ?? [];
    list.push({ starts_on: a.starts_on, ends_on: a.ends_on });
    assignmentsByFeeType.set(feeTypeId, list);
  }

  const heads: CardHead[] = [];

  const finalizeCardWithTransport = async (targetHeads: CardHead[]) => {
    /**
     * Every ride this child has had, oldest first — not just the live one.
     *
     * This used to filter to `!ends_on || ends_on >= today` and price the
     * whole year from whichever stop survived. Two consequences, both of them
     * money: a stop change in Quarter 3 re-priced Quarters 1 and 2 at the new
     * fare, and ending the service erased the year entirely — including the
     * quarters the child rode and the receipts that settled them, which then
     * showed at the counter as unattributed cash against a head the card no
     * longer carried. 0291 and `resolveTransportBilling` split the year into
     * non-overlapping runs instead, one per assignment.
     */
    const allStudentAssignments = (studentAssignments ?? []) as AssignmentForBilling[];

    /*
     * The heads behind this student's stops, for their tax rate alone.
     *
     * Read here rather than taken from `feeTypeById` below, because this
     * closure also serves the three early returns — where that map does not
     * exist yet. One query, and only for a student who is actually on a bus.
     *
     * A stop with no head behind it is billed at the school's rate, which is
     * what `rateForHead` does with nothing to narrow it: transport is the head
     * schools most often DO tax, and quietly exempting it because the stop was
     * configured without a head is the failure nobody notices.
     */
    const transportHeadIds = (stops ?? [])
      .map((stop) => stop.fee_type_id)
      .filter((id): id is string => Boolean(id));

    const { data: transportHeadRows } =
      allStudentAssignments.length > 0 && transportHeadIds.length > 0
        ? await supabase.from('fee_types').select('id, tax_mode, tax_percent').in('id', transportHeadIds)
        : { data: null };

    const transportHead = new Map((transportHeadRows ?? []).map((row) => [row.id, row]));

    /**
     * The adhoc charges, as heads (0271).
     *
     * Added here, in the one closure every return path goes through, for the
     * same reason the transport heads are: a charge raised on a child with no
     * price list is still a charge, and the three early returns above would
     * otherwise drop it silently.
     *
     * Their heads are read here too rather than from `feeTypeById`, which does
     * not exist on those paths. Whole rows, not just the tax columns transport
     * needs — the name, the code and the colour all come off them.
     */
    const charges = (adhocCharges ?? []) as AdhocChargeRow[];
    if (charges.length > 0) {
      const chargeHeadIds = [...new Set(charges.map((row) => row.fee_type_id))];
      const { data: chargeHeadRows } = await supabase
        .from('fee_types')
        .select('*')
        .in('id', chargeHeadIds);

      targetHeads.push(
        ...adhocHeadsFor({
          charges,
          typeById: new Map(((chargeHeadRows ?? []) as FeeTypeRow[]).map((row) => [row.id, row])),
          taxRule,
          paidByLine,
          today,
        }),
      );
    }

    if (allStudentAssignments.length > 0) {
      try {
        /*
         * The stop grid and the instalments it is keyed by, read once by
         * `loadTransportBillingInputs` for this school. A fare carries its
         * instalment's NAME and DUE DATE rather than a position in a JSON
         * object, and the due date is what makes it fall due and go overdue
         * like every other line on the card. A fare keyed by anything that is
         * not an instalment of a fee schedule is not billed at all — see
         * `billablePrices`.
         */
        const allStopPricing = transport.pricing;
        const transportInstalmentById = transport.instalments;

        /*
         * The split itself — shared with the assign screen's preview (0291).
         *
         * Deliberately NOT reimplemented here. The preview's whole value is
         * that the office can see what a stop change will do to the bill
         * before committing it, and a preview that agrees with the counter
         * only by coincidence is worse than none, because it is believed.
         */
        const billing = resolveTransportBilling({
          assignments: allStudentAssignments,
          stops: (stops ?? []).map((stop) => ({
            id: stop.id,
            name: stop.name,
            fee_type_id: stop.fee_type_id,
          })),
          pricing: allStopPricing,
          classKeys: [classId, student.class_name],
          instalments: transportInstalmentById,
          paidByLine,
          today,
        });

        for (const sentence of billing.problems) {
          if (!problems.includes(sentence)) problems.push(sentence);
        }

        for (const segment of billing.segments) {
          /*
           * No "the structure already prices this head" skip any more. A
           * transport head never reaches the card off the fee structure — the
           * structure loop leaves every head behind a stop to this grid — so
           * the stop's fare is the only charge for it, for every rider.
           */
          const headRate = rateForHead(taxRule, transportHead.get(segment.feeTypeId) ?? null);
          const dynamicInstalments: CardInstalment[] = segment.lines.map((line) => {
            /*
             * The instalment this fare is billed in — always a real one: the
             * resolver drops any fare not keyed by an instalment of a fee
             * schedule. The counter posts this id into the allocation.
             */
            const instId = line.instalmentId;
            const key = `${segment.feeTypeId}:${instId}`;
            const paidVal = paidByLine.get(key) ?? 0;
            const waivedVal = waivedByLine.get(key) ?? 0;
            const taxed = taxOn(line.amount, headRate, taxRule.basis);
            const dueVal = Math.max(0, taxed.payable - paidVal - waivedVal);
            // The instalment's own due date, so a fare falls due when the
            // school says it does.
            const dueOn = line.dueOn ?? segment.startsOn ?? today;

            return {
              id: instId,
              name: line.name,
              dueOn,
              gross: line.amount,
              // Transport is already bounded by the assignment's own dates
              // — a child put on the bus in October is billed from October
              // — so there is nothing for a joining date to prorate.
              listed: line.amount,
              proRata: null,
              discount: 0,
              net: line.amount,
              taxRate: taxed.rate,
              tax: taxed.tax,
              payable: taxed.payable,
              applied: [],
              paid: paidVal,
              waived: waivedVal,
              due: dueVal,
              // Against the line's OWN due date, like every other head.
              // It was measured against the day the child boarded, which
              // makes a fare overdue from the moment it is raised.
              overdue: Boolean(dueVal > 0 && dueOn && dueOn < today),
              lateFee: 0,
              feeTypeId: segment.feeTypeId,
              installmentId: instId,
              // A stop's fare is not an adhoc charge — see 0271.
              adhocChargeId: null,
            };
          });

          if (dynamicInstalments.length === 0) continue;

          /*
           * One head per stop, even when two stops share a fee head.
           *
           * A child who moved from Palladam Bus Stand to Kumaran Nagar in
           * Quarter 3 has two runs of instalments priced differently, and
           * merging them into one head would show the family a single
           * "Transport Fee" whose quarters disagree with each other for no
           * visible reason. Two stops are two charges — which is also why the
           * head carries no `label` and never joins a group.
           */
          const existing = targetHeads.find(
            (head) => head.id === segment.feeTypeId && head.name === `Transport Fee (${segment.stopName})`,
          );
          if (existing) continue;

          const headGross = dynamicInstalments.reduce((sum, row) => sum + row.gross, 0);
          targetHeads.push({
            id: segment.feeTypeId,
            name: `Transport Fee (${segment.stopName})`,
            code: 'TRANS',
            // Synthesised per stop, so it carries no label and never joins
            // a group — two stops are two charges.
            label: null,
            sortOrder: 0,
            colour: 'emerald' as FeeColour,
            scheduleName: 'Transport Schedule',
            instalments: dynamicInstalments,
            gross: headGross,
            discount: 0,
            net: headGross,
            taxRate: headRate,
            tax: dynamicInstalments.reduce((sum, row) => sum + row.tax, 0),
            payable: dynamicInstalments.reduce((sum, row) => sum + row.payable, 0),
            paid: dynamicInstalments.reduce((sum, row) => sum + row.paid, 0),
            due: dynamicInstalments.reduce((sum, row) => sum + row.due, 0),
            lateFee: 0,
          });
        }

        /*
         * No fallback. `transport_fee_slabs` — one undated fare for the year —
         * used to bill a live ride the instalment grid said nothing about. A
         * bus fare is billed in the school's instalments or not at all, and a
         * stop with no fare for this class is already named in `problems` by
         * the resolver above, which is where the office will look for it.
         */
      } catch (err) {
        console.error('Error auto-attaching transport fee head to student fee card:', err);
      }
    }

    base.heads = targetHeads;
    const overdueLines = targetHeads.flatMap((head) => head.instalments).filter((row) => row.overdue);
    base.overdueCount = overdueLines.length;
    base.overdueAmount = overdueLines.reduce((sum, row) => sum + row.due, 0);
    base.lateFee = targetHeads.reduce((sum, head) => sum + head.lateFee, 0);
    base.totals = {
      gross: targetHeads.reduce((sum, head) => sum + head.gross, 0),
      discount: targetHeads.reduce((sum, head) => sum + head.discount, 0),
      net: targetHeads.reduce((sum, head) => sum + head.net, 0),
      tax: targetHeads.reduce((sum, head) => sum + head.tax, 0),
      payable: targetHeads.reduce((sum, head) => sum + head.payable, 0),
    };
    base.tax = taxRule;
    return base;
  };

  if (!sessionId) problems.push('This student is not attached to an academic session.');
  if (!classId) problems.push('This student has no class, so no fee structure applies.');
  if (!categoryId) problems.push(NO_CATEGORY_PROBLEM);
  if (!sessionId || !classId || !categoryId) return await finalizeCardWithTransport(heads);

  const [{ data: sessionRow }, { data: category }] = await Promise.all([
    supabase
      .from('academic_sessions')
      .select('name, start_date, end_date')
      .eq('id', sessionId)
      .maybeSingle(),
    supabase.from('student_fee_categories').select('name').eq('id', categoryId).maybeSingle(),
  ]);

  base.sessionName = sessionRow?.name ?? null;
  base.categoryName = category?.name ?? null;

  /* ---- What the class is charged --------------------------------------- */

  const { data: exact } = await supabase
    .from('fee_structures')
    .select('id')
    .eq('academic_session_id', sessionId)
    .eq('class_id', classId)
    .eq('category_id', categoryId)
    .maybeSingle();

  const { data: classWide } = exact
    ? { data: null }
    : await supabase
        .from('fee_structures')
        .select('id')
        .eq('academic_session_id', sessionId)
        .eq('class_id', classId)
        .is('category_id', null)
        .maybeSingle();

  const structure = exact ?? classWide;

  if (!structure) {
    problems.push(
      `No fee structure has been set up for ${student.class_name ?? 'this class'} in this category.`,
    );
    return await finalizeCardWithTransport(heads);
  }

  const { data: itemRows } = await supabase
    .from('fee_structure_items')
    .select('id, fee_type_id, schedule_id, amount, is_active')
    .eq('structure_id', structure.id);

  const items = (itemRows ?? []).filter((row) => row.is_active);
  if (items.length === 0) {
    problems.push(
      (itemRows ?? []).length === 0
        ? 'This class has a fee structure but no heads have been added to it yet.'
        : 'Every head on this class’s structure is switched off.',
    );
    return await finalizeCardWithTransport(heads);
  }


  const [{ data: typeRows }, { data: priceRows }, { data: headCategoryRows }] = await Promise.all([
    // Deliberately unfiltered, across years as well as across retirement
    // (0405). This map RESOLVES a head — its name, its colour, the ledger it
    // belongs to — including for lines a receipt was allocated against years
    // ago, under a head since retired or under the previous year's copy of a
    // head that has been carried forward since. Whether a head still CHARGES
    // is a different question, asked by `headReaches` below.
    supabase.from('fee_types').select('*').order('sort_order').order('name'),
    supabase
      .from('fee_structure_item_installments')
      .select('item_id, installment_id, amount')
      .in(
        'item_id',
        items.map((row) => row.id),
      ),
    // Which categories each head names (0188). No rows for a head means every
    // category, so this is read whole rather than filtered to this student's.
    supabase.from('fee_type_categories').select('fee_type_id, category_id'),
  ]);

  const feeTypeById = new Map((typeRows ?? []).map((row) => [row.id, row as FeeTypeRow]));

  const priceByItem = new Map<string, Map<string, number>>();
  for (const row of priceRows ?? []) {
    const bag = priceByItem.get(row.item_id) ?? new Map<string, number>();
    bag.set(row.installment_id, money(row.amount));
    priceByItem.set(row.item_id, bag);
  }

  const scheduleIds = [...new Set(items.map((row) => row.schedule_id).filter(Boolean))] as string[];

  const [{ data: schedules }, { data: instalmentRows }] = await Promise.all([
    scheduleIds.length > 0
      ? supabase.from('fee_schedules').select('id, name').in('id', scheduleIds)
      : Promise.resolve({ data: null }),
    scheduleIds.length > 0
      ? supabase
          .from('fee_schedule_installments')
          .select('id, schedule_id, name, seq, due_end_date, period_start_date, period_end_date')
          .in('schedule_id', scheduleIds)
          .order('seq')
      : Promise.resolve({ data: null }),
  ]);

  const scheduleName = new Map((schedules ?? []).map((row) => [row.id, row.name]));
  /**
   * The period dates are carried, not dropped.
   *
   * They are read for a reason: an optional head is billed only on the
   * instalments a family's take-up actually covers, so a child put on the bus
   * in October owes the October term and not April's. That test was reading
   * `period_start_date` off THIS object through an `as any`, and this object
   * never carried it — so it was `undefined` every time, `rangesOverlap`
   * answers `true` to a missing date, and the filter did nothing. The class
   * dues register reads the raw row and does apply it, which left the register
   * and the child's own fee card quoting one family two different figures.
   */
  const instalmentsBySchedule = new Map<
    string,
    {
      id: string;
      name: string;
      dueOn: string | null;
      periodStart: string | null;
      periodEnd: string | null;
    }[]
  >();
  for (const row of instalmentRows ?? []) {
    const list = instalmentsBySchedule.get(row.schedule_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      dueOn: row.due_end_date ?? null,
      periodStart: row.period_start_date ?? null,
      periodEnd: row.period_end_date ?? null,
    });
    instalmentsBySchedule.set(row.schedule_id, list);
  }

  /* ---- What comes off it ------------------------------------------------ */

  const { data: fineRows } = await inFeeYear(
    supabase
      .from('fee_fines')
      .select('*')
      .eq('is_active', true)
      // A retired rule stops charging. Unlike the head and category lookups
      // below, this is not a historical resolution — it decides what to add to
      // a bill being computed now, which is also why it is scoped to the
      // child's own year (0405) rather than read across all of them.
      .is('archived_at', null),
    sessionId,
  );

  const fines = (fineRows ?? []) as FeeFineRow[];
  const finePolicy = parseFineSettings(settingsRow?.options ?? {});

  const fineIds = fines.map((row) => row.id);

  // The map and the bands, read once for the whole card rather than per line.
  // Both are small — a school has a handful of rules — and the alternative is a
  // query inside the instalment loop.
  const [
    { data: targetRowsForFines },
    { data: slabRows },
    { data: classRateRows },
    { data: headRows },
    { data: dueDateRows },
  ] = await Promise.all([
    fineIds.length > 0 && sessionId
      ? supabase
          .from('fee_fine_targets')
          .select('*')
          .in('fine_id', fineIds)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
    fineIds.length > 0
      ? supabase.from('fee_fine_slabs').select('*').in('fine_id', fineIds).order('from_day')
      : Promise.resolve({ data: null }),
    // What this child's class is charged, where it differs from the rule (0494).
    // Read for the class rather than for the school: the card prices one
    // student, and the other twenty classes' rows would never be looked at.
    fineIds.length > 0 && sessionId && classId
      ? supabase
          .from('fee_fine_class_rates')
          .select('*')
          .in('fine_id', fineIds)
          .eq('academic_session_id', sessionId)
          .eq('class_id', classId)
      : Promise.resolve({ data: null }),
    fineIds.length > 0
      ? supabase.from('fee_fine_heads').select('*').in('fine_id', fineIds)
      : Promise.resolve({ data: null }),
    // Read whether or not a rule exists: the override belongs to the head, not
    // to the rule, and reading it conditionally would make a school's setting
    // appear and disappear with its fine rules.
    supabase.from('fee_fine_due_dates').select('*'),
  ]);

  const fineTargets = (targetRowsForFines ?? []) as FeeFineTargetRow[];
  const fineClassRates = (classRateRows ?? []) as FeeFineClassRateRow[];
  // No rows for a rule means every head — the same statement the old nullable
  // column made, and the state most schools are in.
  const fineHeads = (headRows ?? []) as FeeFineHeadRow[];
  const fineDates = fineDatesByHead((dueDateRows ?? []) as FeeFineDueDateRow[]);
  const slabsByFine = new Map<string, FeeFineSlabRow[]>();
  for (const row of (slabRows ?? []) as FeeFineSlabRow[]) {
    slabsByFine.set(row.fine_id, [...(slabsByFine.get(row.fine_id) ?? []), row]);
  }

  /**
   * What this family was charged for cheques the bank returned (0179).
   *
   * Read, not computed — the only figure in this whole function that is. A
   * bounce happened on a date for an amount the rule said THEN, and recomputing
   * it against today's rule would restate a charge the family has already been
   * told about. It lands on the line the bounced cheque was paying, so the
   * counter can settle it and a write-off can forgive it like any other fine.
   */
  const { data: bounceRows } = sessionId
    ? await supabase
        .from('fee_bounce_charges')
        .select('fee_type_id, installment_id, amount')
        .eq('student_id', studentId)
        .eq('academic_session_id', sessionId)
    : { data: null };

  const bouncedByLine = new Map<string, number>();
  for (const row of bounceRows ?? []) {
    const key = `${row.fee_type_id}:${row.installment_id ?? 'year'}`;
    bouncedByLine.set(key, (bouncedByLine.get(key) ?? 0) + money(row.amount));
  }

  // Captured before the helper below closes over it: `student` is narrowed to
  // non-null out here, and TypeScript does not carry that narrowing into a
  // function body.
  const joinedOn = student.date_of_admission;

  /** What the school's rules charge on one line today, before the family cap. */
  function fineOn(feeTypeId: string, installmentId: string | null, dueOn: string | null, open: number, paid: number) {
    const reaching = finesForLine(
      fines,
      fineTargets,
      { classId, feeTypeId, installmentId },
      fineHeads,
      fineClassRates,
    );

    // The penalty may count from a different day than the bill is due (0181).
    // The DUE date is untouched — it is what the family was told — and only the
    // figure below moves.
    const startsOn = fineStartsOn(dueOn, fineDates.get(feeTypeId));

    const charged = reaching.reduce(
      (sum, fine) =>
        sum +
        lateFeeFor(fine, startsOn, open, fineAsOf, {
          slabs: slabsByFine.get(fine.id),
          paid,
          stopWhenPartlyPaid: finePolicy.stop_when_partly_paid,
          joinedOn: finePolicy.skip_before_joining ? joinedOn : null,
        }),
      0,
    );

    // The stamped bounce charges on this line are added to what the rules
    // compute. They are both "fine" to a parent, both collectable through the
    // same column, and both forgivable through the same chain — the difference
    // is only that one is a calculation and the other is a record.
    const key = `${feeTypeId}:${installmentId ?? 'year'}`;
    const bounced = bouncedByLine.get(key) ?? 0;

    // An approved write-off comes off the total. It cannot take it below zero:
    // a penalty forgiven for more than it turned out to be is a stale approval,
    // not a credit.
    const forgiven = fineWaivedByLine.get(key) ?? 0;
    return Math.max(0, Math.round((charged + bounced - forgiven) * 100) / 100);
  }

  const { data: grants } = await supabase
    .from('student_fee_concessions')
    .select('concession_id, status')
    .eq('student_id', studentId)
    .eq('status', 'approved');

  const concessionIds = [...new Set((grants ?? []).map((row) => row.concession_id))];

  const [{ data: concessionRows }, { data: targetRows }] = await Promise.all([
    concessionIds.length > 0
      ? supabase.from('fee_concessions').select('*').in('id', concessionIds)
      : Promise.resolve({ data: null }),
    concessionIds.length > 0
      ? supabase
          .from('fee_concession_targets')
          .select('*')
          .in('concession_id', concessionIds)
          .eq('class_id', classId)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
  ]);

  const concessions = (concessionRows ?? []) as FeeConcessionRow[];
  const targets = (targetRows ?? []) as FeeConcessionTargetRow[];

  /**
   * Which concessions reach a given head and instalment.
   *
   * A target with a null instalment means every instalment of that head — the
   * whole reason 0047 keeps that row rather than writing one per instalment.
   */
  function reaching(feeTypeId: string, instalmentId: string) {
    return targets.filter(
      (target) =>
        target.fee_type_id === feeTypeId &&
        (target.installment_id === null || target.installment_id === instalmentId),
    );
  }

  const concessionById = new Map(concessions.map((row) => [row.id, row]));

  base.concessions = concessions.map((row) => ({
    name: row.name,
    kind: (row.kind ?? 'general') as ConcessionKind,
    label:
      row.concession_type === 'percent'
        ? `${row.value}% off`
        : `${row.value} off each instalment it applies to`,
    // An approved concession that names no head in this class takes nothing
    // off. Saying so beats a card that quietly does not add up.
    reaches: targets.some((target) => target.concession_id === row.id),
    /*
     * Filled in after the lines are computed — `outranked` cannot be known
     * before the arithmetic that decides it has run. Assigned below rather than
     * here, which is why this reads false on every row at this point.
     */
    outranked: false,
  }));

  /* ---- Who this child is, for the narrowings on a head (0188) ------------ */

  const headCategories = headCategoryMap(headCategoryRows ?? []);

  /**
   * Did this child come through Admissions?
   *
   * `head` rather than a row: nothing here needs the enquiry, only whether one
   * exists. A `new_admission` head is now charged for HAVING gone through an
   * admission, not merely for carrying a date inside the session — and a record
   * typed straight into the roll went through none.
   *
   * Not filtered by session or by status. A child admitted in April through an
   * enquiry raised the previous November came through Admissions, and an
   * enquiry that was later reopened or corrected does not un-admit them. The
   * session question is the date test above, which is asked separately.
   */
  const { count: admissionCount } = await supabase
    .from('admission_enquiries')
    .select('id', { count: 'exact', head: true })
    .eq('student_id', studentId);

  const billedStudent = {
    gender: student.gender,
    categoryId,
    joinedOn: student.date_of_admission,
    fromAdmission: (admissionCount ?? 0) > 0,
  };
  const billedSession = {
    startsOn: sessionRow?.start_date ?? null,
    endsOn: sessionRow?.end_date ?? null,
  };

  /**
   * Pro rata, read from the same settings row the fine policy came from.
   *
   * `off` for every school that has not asked for it, in which case
   * `proRataFor` returns 1 on the first line and nothing below changes.
   */
  const proRataBasis = parseGlobalSettings(settingsRow?.options ?? {}).pro_rata;
  /*
   * The school's concession rules (0350), off the row already fetched.
   *
   * Two of the three bind inside `applyConcessions` below, which is handed one
   * line at a time; the third is the year's ceiling, which no single line can
   * decide and which is spent after every head is built.
   */
  const concessionRules = parseConcessionRules(settingsRow?.options ?? {});
  // Deduped: one missing session date would otherwise put the same sentence on
  // the card once per instalment, which for a monthly schedule is twelve.
  const proRataGaps = new Set<string>();
  /* Concessions the best-N rule dropped, for the card to name — see below. */
  const outranked = new Set<string>();

  /* ---- The arithmetic ---------------------------------------------------- */

  for (const item of items) {
    const type = feeTypeById.get(item.fee_type_id);
    if (!type) continue;

    // A head behind a bus stop is billed from the stop grid, per stop and per
    // instalment, by `finalizeCardWithTransport` — never off the structure.
    // See `loadTransportBillingInputs`.
    if (transport.transportHeads.has(item.fee_type_id)) continue;

    /**
     * Does this head reach this child at all?
     *
     * The class's price list says what the CLASS is charged; since 0188 a head
     * may also name a gender, a set of fee categories, a window of dates, or
     * only the children admitted this year. A head that does not reach is
     * simply absent from the card — that is the point of it.
     *
     * Only two kinds of exclusion are said out loud. A girls-only head skipping
     * a boy is the system working. The same head skipping a child whose gender
     * was never entered is a bill that is wrong because of a blank field, and
     * `gap` is what tells the two apart.
     */
    const reach = headReaches(type, billedStudent, billedSession, headCategories.get(type.id));
    if (reach.undecided) problems.push(reach.undecided);
    if (!reach.reaches) {
      if (reach.gap && reach.because) problems.push(reach.because);
      continue;
    }

    /**
     * And an OPTIONAL head is charged only to a family who took it up.
     *
     * A separate question from the narrowings above, asked second because it is
     * about this child's own choice rather than about the rule: transport is
     * offered to the whole class and billed to the children on a bus. Both must
     * pass, and either one alone would bill somebody wrongly — a day scholar
     * charged for the bus, or a bus rider skipped because the head names a
     * category they are not in.
     */
    if (type.nature === 'optional') {
      const studentAss = assignmentsByFeeType.get(type.id);
      if (!studentAss || studentAss.length === 0) {
        continue;
      }
    }

    const prices = priceByItem.get(item.id) ?? new Map<string, number>();
    const all = item.schedule_id ? (instalmentsBySchedule.get(item.schedule_id) ?? []) : [];

    // The window is tested against each instalment's OWN due date, never
    // against today. A head effective only to December keeps its October
    // instalment on the card forever — the family owes it and has been told so
    // — while January's was never raised.
    const list = all.filter((instalment) => headChargesOn(type, instalment.dueOn));

    /*
     * The rate, resolved once for the head rather than per instalment. Every
     * line of a head is taxed at the same rate by construction — the override
     * lives on the head (0270) — and asking per line would be the same lookup
     * twelve times over for a monthly schedule.
     */
    const headRate = rateForHead(taxRule, type);

    const instalments: CardInstalment[] = list
      .filter((instalment) => {
        if (type.nature === 'optional') {
          const studentAss = assignmentsByFeeType.get(type.id) ?? [];
          const overlaps = studentAss.some((a) =>
            rangesOverlap(a.starts_on, a.ends_on, instalment.periodStart, instalment.periodEnd)
          );
          return overlaps;
        }
        return true;
      })
      .map((instalment) => {
      const listed = prices.get(instalment.id) ?? 0;

      /**
       * The part of this instalment the student was actually here for.
       *
       * Applied to the LISTED price, before concessions, because a discount is
       * a proportion of what is charged: 10% off nineteen days of October is
       * 10% of nineteen days, not 10% of the month with the month's worth of
       * discount left standing against a fraction of a bill.
       *
       * `proRataFor` returns a factor of 1 for every continuing student, so
       * this costs nothing for the overwhelming majority of the roll — see the
       * fence documented at the top of `pro-rata.ts`.
       */
      const share = proRataFor({
        basis: proRataBasis,
        joinedOn: billedStudent.joinedOn,
        sessionStart: billedSession.startsOn,
        sessionEnd: billedSession.endsOn,
        period: { start: instalment.periodStart, end: instalment.periodEnd },
        isNewAdmissionHead: type.nature === 'new_admission',
      });
      if (share.gap) proRataGaps.add(share.gap);

      const gross = proRate(listed, share);
      const hits = reaching(type.id, instalment.id);

      // Percentages are summed and capped before they are applied, then fixed
      // amounts come off what is left, and the result cannot go below zero.
      // Applying them one after another instead would make the order matter,
      // and nobody choosing between two concessions is thinking about order.
      const { net, applied, ignored } = applyConcessions(
        gross,
        hits.map((target) => concessionById.get(target.concession_id)).filter(Boolean) as FeeConcessionRow[],
        concessionRules,
      );
      // A concession outranked on this line is outranked everywhere it was
      // outranked, and the card names it once rather than per instalment.
      for (const name of ignored) outranked.add(name);

      /*
       * Tax follows the concession rather than preceding it. A school that
       * discounts ₹1,000 to ₹800 is supplying ₹800 of schooling, and taxing the
       * ₹1,000 would charge tax on money nobody was ever asked for. It follows
       * the pro-rata share for the same reason.
       */
      const taxed = taxOn(net, headRate, taxRule.basis);

      const paid = paidByLine.get(`${type.id}:${instalment.id}`) ?? 0;
      const waived = waivedByLine.get(`${type.id}:${instalment.id}`) ?? 0;
      // Against the PAYABLE, not the net. Under the exclusive basis the tax is
      // part of what the family owes, and settling a line against the pre-tax
      // figure would close it with the tax still outstanding.
      const due = Math.max(0, taxed.payable - paid - waived);

      // Charged on what is still open, not on the full instalment: a family who
      // paid most of it late owes a fine on the remainder, not on the whole.
      const lateFee = fineOn(type.id, instalment.id, instalment.dueOn, due, paid);

      return {
        id: instalment.id,
        name: instalment.name,
        dueOn: instalment.dueOn,
        gross,
        listed,
        proRata: share.applied ? share.note : null,
        discount: Math.max(0, gross - net),
        net,
        taxRate: taxed.rate,
        tax: taxed.tax,
        payable: taxed.payable,
        applied,
        paid,
        waived,
        due,
        // Compared against the day this renders. A due date in the past with
        // nothing left open is simply a paid instalment, not a late one.
        overdue: Boolean(due > 0 && instalment.dueOn && instalment.dueOn < today),
        lateFee,
        feeTypeId: type.id,
        installmentId: instalment.id,
        adhocChargeId: null,
      };
    });

    /*
     * A head bills only through its instalment prices, each of which falls due
     * on its own date. There is no line for a head with none: the item's own
     * `amount` is the yearly figure those prices add up to, never a charge of
     * its own. It used to be — a head carrying an `amount` and no instalments
     * was billed as one "Full year" line with no due date, which could never
     * be late, sat outside every instalment total, and was priced through no
     * screen a school could see. The class register reads it the same way.
     */
    if (instalments.length === 0) continue;

    const gross = instalments.reduce((sum, row) => sum + row.gross, 0);
    const net = instalments.reduce((sum, row) => sum + row.net, 0);

    heads.push({
      id: type.id,
      name: type.name,
      code: type.code,
      label: type.label ?? null,
      sortOrder: type.sort_order ?? 0,
      colour: (type.colour ?? 'sky') as FeeColour,
      scheduleName: item.schedule_id ? (scheduleName.get(item.schedule_id) ?? null) : null,
      instalments,
      gross,
      discount: gross - net,
      net,
      taxRate: headRate,
      // Summed from the lines rather than recomputed on the head total, so a
      // head agrees with the column printed under it to the paisa. Rounding a
      // head's tax independently is how a bill ends up disagreeing with itself.
      tax: instalments.reduce((sum, row) => sum + row.tax, 0),
      payable: instalments.reduce((sum, row) => sum + row.payable, 0),
      paid: instalments.reduce((sum, row) => sum + row.paid, 0),
      due: instalments.reduce((sum, row) => sum + row.due, 0),
      lateFee: instalments.reduce((sum, row) => sum + row.lateFee, 0),
    });
  }

  /* Which held concessions the best-N rule dropped everywhere (0350). */
  for (const row of base.concessions) row.outranked = outranked.has(row.name);

  /**
   * The year's ceiling on what may be given away to this student (0350).
   *
   * ── Why it cannot be done inside the loop above ───────────────────────────
   * The ceiling is per STUDENT and a head cannot know what the other heads have
   * already spent — the same reason the late-fee cap below runs out here. The
   * per-line ceiling and the best-N rule are properties of one line and are
   * decided in `applyConcessions`; this is the half that is not.
   *
   * ── Why the allowance is spent in due-date order ──────────────────────────
   * The arithmetic is `allocateConcessionBudget`, and the note on it carries the
   * reasoning: a proportional trim would reopen instalments a family has already
   * paid at the old discount, against receipts that `fee_records` will not let
   * the school adjust (0126). Spending the allowance oldest-first means the
   * discount runs until the year's limit is used up and the family pays full
   * price from there — which is both safe and a sentence an office can say.
   *
   * ── Why the base excludes transport and counter charges ───────────────────
   * They are attached by `finalizeCardWithTransport`, after this, and neither is
   * ever discounted by a concession. See `concessionLimit.base` on the card type:
   * measuring a percentage against money the rule cannot reach gives a ceiling
   * that cannot bind.
   *
   * ── Why every figure on a trimmed line is recomputed ──────────────────────
   * A discount is upstream of almost everything else on a line. Tax follows the
   * concession, the payable follows the tax, what is due follows the payable, and
   * a late fee is charged on what is due — so putting ₹900 of discount back
   * without recomputing the other four would leave a line whose own columns do
   * not add up. The fine is re-asked through `fineOn`, the same function that
   * charged it the first time, rather than scaled.
   */
  const concessionBase = heads.reduce((sum, head) => sum + head.gross, 0);
  const yearCeiling = annualConcessionCeiling(concessionBase, concessionRules);
  base.concessionLimit = { base: concessionBase, ceiling: yearCeiling, trimmed: 0 };

  if (yearCeiling !== null) {
    const lines = heads.flatMap((head) => head.instalments);
    const wanted = lines.reduce((sum, line) => sum + line.discount, 0);

    if (wanted > yearCeiling) {
      /*
       * Keyed by HEAD and instalment, the way the dues register keys its lines.
       *
       * Not by `line.id`. That is the `fee_schedule_installments` id, and every
       * head billed on the same plan shares it — so "Quarter 1" of Tuition,
       * Transport and Activity are one key between them. Keyed that way the
       * allowance collided: three lines wrote over each other in the map, the
       * ceiling came out under-spent, and a head with no concession on it at all
       * was handed the discount meant for another. Found by reading a card.
       */
      const keyOf = (line: CardInstalment) =>
        `${line.feeTypeId}:${line.installmentId ?? 'annual'}`;

      const allowed = allocateConcessionBudget(
        lines.map((line) => ({
          key: keyOf(line),
          dueOn: line.dueOn,
          discount: line.discount,
        })),
        yearCeiling,
      );

      for (const line of lines) {
        const give = allowed.get(keyOf(line)) ?? 0;
        if (give === line.discount) continue;

        line.discount = give;
        line.net = Math.max(0, line.gross - give);
        const retaxed = taxOn(line.net, line.taxRate, taxRule.basis);
        line.tax = retaxed.tax;
        line.payable = retaxed.payable;
        line.due = Math.max(0, retaxed.payable - line.paid - line.waived);
        line.overdue = Boolean(line.due > 0 && line.dueOn && line.dueOn < today);
        line.lateFee = fineOn(line.feeTypeId, line.installmentId, line.dueOn, line.due, line.paid);
      }

      // Head totals are re-summed from the lines rather than adjusted, for the
      // same reason the late-fee cap re-sums them: a head total that disagreed
      // with the lines printed under it is arithmetic a parent finds and an
      // office cannot explain.
      for (const head of heads) {
        head.discount = head.instalments.reduce((sum, row) => sum + row.discount, 0);
        head.net = head.instalments.reduce((sum, row) => sum + row.net, 0);
        head.tax = head.instalments.reduce((sum, row) => sum + row.tax, 0);
        head.payable = head.instalments.reduce((sum, row) => sum + row.payable, 0);
        head.due = head.instalments.reduce((sum, row) => sum + row.due, 0);
        head.lateFee = head.instalments.reduce((sum, row) => sum + row.lateFee, 0);
      }

      /*
       * Recorded on the card, NOT pushed into `problems`.
       *
       * `problems` is the strip at the top of the card for records that need
       * fixing — no category, nothing priced, a pro-rata date missing. A ceiling
       * doing exactly what a school configured it to do is not one of those, and
       * putting it there printed the same sentence twice on one screen, once at
       * the top and once beside the concessions it is about. The same call
       * `NO_CATEGORY_PROBLEM` already makes on the counter.
       *
       * The screens say it where the question is asked: the fee card above its
       * concession list, and the counter's concession panel.
       */
      base.concessionLimit.trimmed = Math.round((wanted - yearCeiling) * 100) / 100;
    }
  }

  // Anything pro rata could not decide, said once. These are always "charged in
  // FULL because a record is missing" — the rule never quietly reduces a bill
  // over a blank field, so a gap here is a record to fix, not a figure to
  // distrust.
  for (const gap of proRataGaps) problems.push(gap);

  /**
   * The school's ceiling on what one family may be charged in late fees.
   *
   * Applied here rather than inside the loop, because the cap is per STUDENT
   * and a head cannot know what the other heads have already used up. Lines are
   * trimmed oldest first — the order every fee screen lists them in — so the
   * ceiling is spent on the debt that has been outstanding longest.
   *
   * The head totals are recomputed from the trimmed lines rather than capped
   * themselves; a head total that disagreed with the lines under it is the kind
   * of arithmetic a parent finds and an office cannot explain.
   */
  if (finePolicy.student_cap > 0) {
    const lines = heads
      .flatMap((head) => head.instalments)
      .sort((a, b) => (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31'));

    const trimmed = capStudentFines(
      lines.map((line) => line.lateFee),
      finePolicy.student_cap,
    );
    lines.forEach((line, index) => {
      line.lateFee = trimmed[index];
    });

    for (const head of heads) {
      head.lateFee = head.instalments.reduce((sum, row) => sum + row.lateFee, 0);
    }
  }


  /*
   * Transport is attached by `finalizeCardWithTransport`, immediately below,
   * and only there.
   *
   * A second, inline copy of the whole stop-pricing block used to sit here. It
   * ran first on this path, so the closure below found the head already present
   * and skipped — meaning THIS copy was the one that priced every ordinary
   * student, and the closure's only real job was the three early returns. Two
   * implementations of one money rule, and the module's own arithmetic note
   * says why that ends badly: they drift, and a family is shown one number on a
   * screen and charged another on a receipt. They had already drifted — this
   * copy read its tax rate off the fee structure, which does not contain a
   * transport head that was never put in the structure, so a taxed bus fare was
   * taxed on one path and not the other.
   *
   * The closure does everything this did and more (saying so when a stop has
   * no price), so there is one implementation again.
   */
  return await finalizeCardWithTransport(heads);
}

/* -------------------------------------------------------------------------- */
/* A class at a time                                                          */
/* -------------------------------------------------------------------------- */

export interface DuesRow {
  studentId: string;
  name: string;
  admissionNo: string | null;
  categoryName: string | null;
  /**
   * What is owed, with approved waivers already taken off — and with tax on it
   * where the school charges any (0270).
   *
   * Tax is INSIDE this figure rather than beside it, because this column is
   * what the office chases. Under the inclusive basis it changes nothing; under
   * the exclusive basis a register that quoted the pre-tax figure would send
   * every family a reminder for less than they owe.
   */
  payable: number;
  /**
   * How much of `payable` is tax. Zero for a school that charges none.
   *
   * Carried separately for the same reason `waived` is: "we billed ₹40,000 of
   * which ₹1,800 is GST" and "we billed ₹40,000" are different facts, and a
   * school reconciling a return needs the first.
   */
  tax: number;
  /**
   * What has been written off for this child — see migration 0129.
   *
   * Already deducted from `payable`. Carried separately for the same reason
   * `refunded` is on the individual card: "we billed 40,000 and forgave 4,000"
   * and "we billed 36,000" are different facts, and only one is true.
   */
  waived: number;
  received: number;
  outstanding: number;
  /**
   * Still open across the year's LINES, whatever their due date (0275).
   *
   * ── Why this is not `outstanding` ─────────────────────────────────────────
   * `outstanding` is a year balance: everything charged less everything
   * received, including money received as a round figure that named no
   * instalment. `openLines` is the sum of what each individual instalment still
   * owes, exactly as `loadStudentFeeCard` computes `due` — so an unattributed
   * payment reduces the first and not the second.
   *
   * Both are true and they answer different questions. "What is this family's
   * balance" is `outstanding`. "What can be settled at the counter" is
   * `openLines`, because the counter settles lines. A family who paid ₹15,000
   * towards nothing in particular and has a ₹1,200 charge still open reads as
   * ₹13,800 in credit AND ₹1,200 collectable, and both statements are correct.
   *
   * It exists because the arrears column on the counter list has to agree with
   * the arrears panel at the counter, and the panel is built from lines. See
   * `arrears-roll.ts`.
   */
  openLines: number;
  /**
   * Still open on instalments whose due date has passed. Computed from
   * allocations, so an unattributed payment does NOT clear an overdue line —
   * which is right: the school has money and has not said what it was for.
   */
  overdue: number;
  /** Late fees as they stand today. Carried beside the bill, never inside it. */
  lateFee: number;
  /** Nothing priced for this student — not the same as owing nothing. */
  unpriced: boolean;
}

/**
 * One child's standing on ONE head.
 *
 * ── Why this is emitted from the register rather than computed beside it ───
 * "What has Tuition billed, collected and still got open" is a question every
 * school asks, and the arithmetic that answers it is the arithmetic already
 * running here: who a head reaches, what pro rata did to it, which concessions
 * touched it, what tax was added, what a waiver took off. A second function
 * that worked it out again would be a second function free to drift, and the
 * two figures are quoted to the same family.
 *
 * So these lines are accumulated INSIDE the per-student loop below, out of the
 * same variables that make up `DuesRow`. By construction a head breakdown sums
 * to the student row it came from, and the head report and the dues register
 * cannot disagree.
 *
 * ── `paid` here is not `DuesRow.received` ──────────────────────────────────
 * It is money ALLOCATED to this head. A payment taken as a round figure
 * "towards fees" names no head, so it raises `received` and no `paid` here.
 * Both are true and they answer different questions — the same split
 * `openLines` and `outstanding` already make on the student row.
 */
export interface ClassDuesHeadLine {
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  categoryName: string | null;
  feeTypeId: string;
  feeTypeName: string;
  /** Charged for this head, after concessions and tax, with waivers taken off. */
  payable: number;
  /** Written off against this head. Already out of `payable`. */
  waived: number;
  /** Settled against this head by an allocated receipt. */
  paid: number;
  /** `payable - paid`, floored at zero. */
  due: number;
  /** The part of `due` whose instalment is already past its date. */
  overdue: number;
}

/**
 * One still-open instalment, for the things that chase instalments.
 *
 * ── Why this is not `ClassDuesHeadLine` ────────────────────────────────────
 * A head line answers "how much of this child's Tuition is unpaid", summed
 * across the year. The scheduled fee reminders ask a different question — "is
 * anything due on the 15th, and how much" — and the answer is per INSTALMENT,
 * because the due date is the instalment's and a head has several.
 *
 * Without it a reminder could only quote a year balance against no date, which
 * is precisely the message a parent cannot act on: `fee.due_reminder` promises
 * `{{amount}} ... as on {{due_date}}` and both halves have to be true.
 */
export interface ClassDuesLine {
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  feeTypeId: string;
  feeTypeName: string;
  /** Null for a year-level head, which has no instalment and no due date. */
  installmentId: string | null;
  dueOn: string | null;
  /**
   * The day this instalment's period OPENS, which is not the day it is due.
   *
   * `fee.instalment_due` announces "the October term is now payable" and
   * `fee.due_reminder` chases "it is due on the 15th". Both are about the same
   * instalment and they are different days, so a line carrying only `dueOn`
   * would make the two alerts fire together and message every family twice.
   */
  periodStartsOn: string | null;
  /** The instalment's own label — "Term 2", "April". Null for a year head. */
  installmentName: string | null;
  /** Still open on this line, after concessions, waivers and allocated money. */
  open: number;
}

export interface ClassDues {
  klass: { id: string; name: string } | null;
  rows: DuesRow[];
  /**
   * The same money, split by head — empty unless `perHead` was asked for.
   *
   * Off by default because most callers are the counter and the dues register,
   * which want one row per child; building the split for them would be work
   * nobody reads.
   */
  heads: ClassDuesHeadLine[];
  /** Open instalments with their dates — empty unless `perLine` was asked for. */
  lines: ClassDuesLine[];
  totals: {
    payable: number;
    tax: number;
    waived: number;
    received: number;
    outstanding: number;
    overdue: number;
    lateFee: number;
  };
  unpricedCount: number;
  /** The school's tax rule, so the register can name and caption the column. */
  tax: TaxSettings;
}

/**
 * Who owes what, for one class.
 *
 * Batched deliberately. The obvious implementation calls `loadStudentFeeCard`
 * once per student, which for a class of forty is forty structure lookups,
 * forty concession queries and forty receipt queries — and a class list is the
 * screen a school opens most mornings. Everything here is fetched once for the
 * whole class and joined in memory.
 *
 * It shares `applyConcessions` with the individual card rather than repeating
 * the arithmetic, so a student's row in this list and their own card cannot
 * disagree about what they owe.
 *
 * ── The limit, again ────────────────────────────────────────────────────────
 * `outstanding` is a year figure. Receipts carry a description, not a link to
 * an instalment, so this cannot say "two instalments overdue" — only "this much
 * charged, this much received". A due-date-aware ageing report needs that link
 * first, and inventing one from the text on a receipt would be a guess about
 * money.
 */
/**
 * What `fee_config()` (0403) returns.
 *
 * The school's fee CONFIGURATION, which used to be eleven separate reads in
 * two sequential waves — the second waiting on the fine ids the first returned.
 * The rows and columns are unchanged; only the number of round trips is, so
 * every field below is destructured into the same variable the select fed.
 */
interface FeeConfigPayload {
  categories: { id: string; name: string }[];
  structures: { id: string; category_id: string | null }[];
  types: FeeTypeRow[];
  type_categories: { fee_type_id: string; category_id: string }[];
  session: { start_date: string | null; end_date: string | null } | null;
  fines: FeeFineRow[];
  fine_targets: FeeFineTargetRow[];
  /** 0494 — what each class is charged, where it differs from the rule. */
  fine_class_rates: FeeFineClassRateRow[];
  fine_slabs: FeeFineSlabRow[];
  fine_heads: FeeFineHeadRow[];
  fine_due_dates: FeeFineDueDateRow[];
  settings: { options: unknown; tax: unknown } | null;
}

export async function loadClassDues(
  classId: string,
  options?: {
    /**
     * The day late fees are computed against. Defaults to today (0275).
     *
     * Passed only when this class belongs to a year the students have been
     * promoted out of — the batched twin of `loadStudentFeeCard`'s `fineAsOf`,
     * and it exists for the same reason: a closed year's penalty is frozen at
     * what it stood at when the year ended. The two MUST agree, because the
     * counter quotes the card's figure and the roll quotes this one, and a
     * clerk shown ₹4,300 on one screen and ₹4,950 on the next has no way to
     * tell which the family owes.
     *
     * It moves the FINE and nothing else, exactly as on the card.
     */
    fineAsOf?: string;
    /**
     * Also return `heads` — the per-student, per-head split (0289).
     *
     * Opt-in because it is pure extra output: nothing about the student rows
     * changes, and a caller that does not ask pays nothing for it.
     */
    perHead?: boolean;
    /**
     * Also return `lines` — every still-open instalment with its due date.
     *
     * Opt-in for the same reason `perHead` is: it is pure extra output, and the
     * counter and the dues register do not want it. The scheduled fee reminders
     * do, because a date is half of what they say.
     */
    perLine?: boolean;
    /**
     * "I have already authorised this class by another route."
     *
     * The same Node-side `security definer` pattern `loadStudentFeeCard` uses,
     * with one deliberate difference: it takes the SCHOOL rather than a bare
     * boolean, and that difference is the whole safety of it.
     *
     * Set by the scheduled fee reminders in `/api/communication/alerts-dispatch`,
     * which run on pg_cron with no session at all. They cannot hold the `fees`
     * page grant — nobody is signed in — and a class read on an anonymous
     * session comes back empty, so a sweep built on one would quietly remind
     * nobody and report success.
     *
     * ── Why a bare `elevated: true` would have been a hole ─────────────────
     * `createAdminClient()` bypasses tenant RLS completely. With the session
     * client, a `classId` from another school simply returns nothing — RLS is
     * the check. Elevated, it returns that school's children and their parents'
     * money, and the caller passes a class id it read off a rule row. So the
     * school is named here and verified below, and a mismatch returns empty
     * rather than throwing: a sweep is a loop over many schools, and one
     * mis-scoped rule must not take the other schools' reminders down with it.
     *
     * This is `p_school` in the SQL RPCs, moved to Node and made mandatory —
     * the exact hole 0287 closed in the fee functions and that every module
     * built since has re-introduced by making the scope optional.
     */
    elevated?: { schoolId: string };
  },
): Promise<ClassDues> {
  if (!options?.elevated) await requirePage('fees');
  const supabase = options?.elevated ? createAdminClient() : await createClient();

  const { data: klass } = await supabase
    .from('classes')
    // `school_id` is selected unconditionally rather than only when elevated,
    // because a select list that changes shape with a flag is a row type that
    // changes shape with a flag, and the compiler stops helping.
    .select('id, name, academic_session_id, school_id')
    .eq('id', classId)
    .maybeSingle();

  const empty: ClassDues = {
    klass: klass ? { id: klass.id, name: klass.name } : null,
    rows: [],
    heads: [],
    lines: [],
    totals: { payable: 0, tax: 0, waived: 0, received: 0, outstanding: 0, overdue: 0, lateFee: 0 },
    unpricedCount: 0,
    tax: DEFAULT_TAX,
  };

  if (!klass) return empty;

  /*
    The tenancy check RLS would have made, now that RLS is not making it.

    Empty rather than an exception — see the note on `elevated` above. The
    sweeper loops over every school on the platform, and a rule pointing at a
    class that has since moved must cost that one rule its run, not the run.
  */
  if (options?.elevated && klass.school_id !== options.elevated.schoolId) return empty;

  const sessionId = klass.academic_session_id;

  const { data: studentRows } = await applyStudentOrder(
    supabase
      .from('students')
      // ONE string literal — see the fee card. A `+` here collapses the row type.
      .select(
        'id, first_name, last_name, admission_no, gender, fee_category_id, date_of_admission',
      )
      .eq('class_id', classId)
      .eq('status', 'active'),
  );

  const students = studentRows ?? [];
  if (students.length === 0) return empty;

  const studentIds = students.map((row) => row.id);

  /**
   * Every row that is one of these children in a LATER year (0275).
   *
   * A promotion copies a child forward as a new `students` row, so a receipt
   * that cleared one of this class's instalments from a later year's counter
   * belongs to an id this class does not contain. Read by class alone, the
   * register shows that instalment still open for ever.
   *
   * Walked forward only. An EARLIER row's receipts settle an earlier year, and
   * those allocations carry that year's `academic_session_id`, so they are
   * filtered out below whether or not they were fetched — there is nothing to
   * gain by paying for the query.
   *
   * Batched a generation at a time, like everything else here: one query per
   * generation for the whole class, not one per child. Six deep, on the same
   * reasoning as the counter's arrears panel.
   */
  const receiptOwnerOf = new Map<string, string>(studentIds.map((id) => [id, id]));
  {
    let frontier = studentIds;
    for (let generation = 0; generation < 6 && frontier.length > 0; generation++) {
      // Chunked and paged: a truncated generation loses the lineage, and a
      // lost lineage is a receipt from a later year that never gets credited —
      // which is the same "already paid" bug the allocations read had, arriving
      // by a different road.
      const children = await selectAllIn(
        frontier,
        (chunk) =>
          supabase.from('students').select('id, promoted_from_id').in('promoted_from_id', chunk),
        { label: 'students/lineage' },
      );

      if (children.length === 0) break;

      const next: string[] = [];
      for (const child of children) {
        const owner = child.promoted_from_id
          ? receiptOwnerOf.get(child.promoted_from_id)
          : undefined;
        if (!owner) continue;
        receiptOwnerOf.set(child.id, owner);
        next.push(child.id);
      }
      frontier = next;
    }
  }
  const lineageIds = [...receiptOwnerOf.keys()];

  // Load transport assignments in batch for all students in the class
  const classAssignments = await selectAllIn(
    studentIds,
    (chunk) =>
      supabase
        .from('transport_assignments')
        // The whole history, the same columns the card reads: the fare is
        // split across a stop change by `resolveTransportBilling`, below.
        .select('id, student_id, stop_id, starts_on, ends_on, fee_effective_installment_id, created_at')
        .in('student_id', chunk),
    { label: 'transport_assignments/class-dues' },
  );

  const stopIdsForClass = [...new Set((classAssignments ?? []).map((a) => a.stop_id))];
  const transport = await loadTransportBillingInputs(supabase, klass.school_id, stopIdsForClass);
  const stopsForClass = transport.stops;

  const ridesByStudent = new Map<string, AssignmentForBilling[]>();
  for (const row of classAssignments ?? []) {
    ridesByStudent.set(row.student_id, [...(ridesByStudent.get(row.student_id) ?? []), row]);
  }

  // The heads behind these stops, for their tax rate — the same read the card
  // makes, so a taxed bus fare is taxed the same on both.
  const { data: transportHeadRows } =
    stopsForClass.length > 0
      ? await supabase
          .from('fee_types')
          .select('id, tax_mode, tax_percent')
          .in(
            'id',
            stopsForClass.map((stop) => stop.fee_type_id).filter((id): id is string => Boolean(id)),
          )
      : { data: null };
  const transportHeadRate = new Map((transportHeadRows ?? []).map((row) => [row.id, row]));

  // The general take-up, for the whole class at once (0267). Read into the same
  // map as the bus for the same reason as on the card: one question, one answer.
  const classTakeUps = await selectAllIn(
    studentIds,
    (chunk) =>
      supabase
        .from('student_optional_fees')
        .select('student_id, fee_type_id, starts_on, ends_on')
        .in('student_id', chunk)
        .eq('academic_session_id', sessionId),
    { label: 'student_optional_fees/class-dues' },
  );

  const feeTypeByStopIdForClass = new Map((stopsForClass ?? []).map((s) => [s.id, s.fee_type_id]));
  const assignmentsByStudentFeeType = new Map<string, { starts_on: string; ends_on: string | null }[]>();
  for (const row of classTakeUps ?? []) {
    const key = `${row.student_id}:${row.fee_type_id}`;
    const list = assignmentsByStudentFeeType.get(key) ?? [];
    list.push({ starts_on: row.starts_on, ends_on: row.ends_on });
    assignmentsByStudentFeeType.set(key, list);
  }
  for (const a of classAssignments ?? []) {
    const feeTypeId = feeTypeByStopIdForClass.get(a.stop_id);
    if (!feeTypeId) continue;
    const key = `${a.student_id}:${feeTypeId}`;
    const list = assignmentsByStudentFeeType.get(key) ?? [];
    list.push({ starts_on: a.starts_on, ends_on: a.ends_on });
    assignmentsByStudentFeeType.set(key, list);
  }

  /**
   * One call for the configuration, three for the children.
   *
   * This was ELEVEN configuration reads across TWO waves — the fine targets,
   * slabs and heads could not be issued until `fee_fines` had come back with
   * its ids. None of the eleven is about this class: they are the school's
   * heads, categories, price grid, fines, year and settings, re-read for every
   * class a clerk opens. 0403 composes them, and resolves the fine-id
   * dependency as a join rather than as a round trip.
   *
   * The three that remain ARE about the children on screen, so they stay, and
   * they ride alongside rather than behind.
   *
   * No arithmetic moved. `fee_config` only fetches — same rows, same columns,
   * same shapes — so every sum below is computed exactly where it was.
   */
  /**
   * Three of these four are one row per CHILD, so a class multiplies each of
   * them past the thousand-row ceiling on its own. They are chunked and paged;
   * the `fee_config` RPC beside them answers with one row and is left alone.
   *
   * `selectAllIn` resolves to the rows themselves rather than to `{ data }`,
   * which is why three of the four bindings below lost their braces.
   */
  const [{ data: configRow }, grants, receipts, waiverRows] = await Promise.all([
    supabase.rpc('fee_config', { p_session_id: sessionId, p_class_id: classId }),
    selectAllIn(
      studentIds,
      (chunk) =>
        supabase
          .from('student_fee_concessions')
          .select('student_id, concession_id')
          .in('student_id', chunk)
          .eq('status', 'approved'),
      { label: 'student_fee_concessions/class-dues' },
    ),
    selectAllIn(
      // `lineageIds`, not `studentIds` (0275). A receipt raised at a LATER
      // year's counter settles this year's arrear, and it belongs to a
      // `students` row this class has never heard of. Read by class alone, the
      // register would go on showing an instalment open the day after it was
      // paid.
      lineageIds,
      (chunk) =>
        supabase
          .from('fee_receipts')
          .select('id, student_id, amount, academic_session_id')
          .in('student_id', chunk)
          .is('deleted_at', null),
      { label: 'fee_receipts/class-dues' },
    ),
    // Approved write-offs for this class, this year. Read here rather than
    // computed from the individual card because this function deliberately
    // does not call it forty times — but the ARITHMETIC has to agree with it,
    // or the dues register and the child's own fee card give a family two
    // different answers.
    selectAllIn(
      studentIds,
      (chunk) =>
        supabase
          .from('fee_waivers')
          .select('student_id, fee_type_id, installment_id, amount, kind')
          .in('student_id', chunk)
          .eq('academic_session_id', sessionId)
          .eq('status', 'approved'),
      { label: 'fee_waivers/class-dues' },
    ),
  ]);

  const config = (configRow ?? null) as FeeConfigPayload | null;
  const categories = config?.categories ?? [];
  const structures = config?.structures ?? [];
  const typeRows = config?.types ?? [];
  const headCategoryRows = config?.type_categories ?? [];
  const sessionRow = config?.session ?? null;
  const fines = config?.fines ?? [];
  const fineTargetRows = config?.fine_targets ?? [];
  const classRateRows = config?.fine_class_rates ?? [];
  const slabRows = config?.fine_slabs ?? [];
  const headRows = config?.fine_heads ?? [];
  const dueDateRows = config?.fine_due_dates ?? [];
  const settingsRow = config?.settings ?? null;

  const fineTargets = (fineTargetRows ?? []) as FeeFineTargetRow[];
  const fineClassRates = (classRateRows ?? []) as FeeFineClassRateRow[];
  const fineHeads = (headRows ?? []) as FeeFineHeadRow[];
  const fineDates = fineDatesByHead((dueDateRows ?? []) as FeeFineDueDateRow[]);
  const finePolicy = parseFineSettings(settingsRow?.options ?? {});
  const slabsByFine = new Map<string, FeeFineSlabRow[]>();
  for (const row of (slabRows ?? []) as FeeFineSlabRow[]) {
    slabsByFine.set(row.fine_id, [...(slabsByFine.get(row.fine_id) ?? []), row]);
  }

  // Stamped bounce charges for this class, this year (0179). Read here for the
  // same reason the rest is: the individual card computes them the same way,
  // and a register that left them out would show a family owing less penalty
  // than their own fee card does.
  const bounceRows = await selectAllIn(
    studentIds,
    (chunk) =>
      supabase
        .from('fee_bounce_charges')
        .select('student_id, fee_type_id, installment_id, amount')
        .in('student_id', chunk)
        .eq('academic_session_id', sessionId),
    { label: 'fee_bounce_charges/class-dues' },
  );

  const bouncedByStudentLine = new Map<string, number>();
  for (const row of bounceRows ?? []) {
    const key = `${row.student_id}:${row.fee_type_id}:${row.installment_id ?? 'year'}`;
    bouncedByStudentLine.set(key, (bouncedByStudentLine.get(key) ?? 0) + money(row.amount));
  }

  const categoryName = new Map((categories ?? []).map((row) => [row.id, row.name]));

  // Same preference as the individual card: the exact pair wins, a class-wide
  // structure (null category) is the fallback.
  const structureByCategory = new Map<string, string>();
  let classWideStructure: string | null = null;
  for (const row of structures ?? []) {
    if (row.category_id) structureByCategory.set(row.category_id, row.id);
    else classWideStructure = row.id;
  }

  const structureIds = [
    ...new Set([...structureByCategory.values(), classWideStructure].filter(Boolean)),
  ] as string[];

  const { data: itemRows } =
    structureIds.length > 0
      ? await supabase
          .from('fee_structure_items')
          .select('id, structure_id, fee_type_id, schedule_id, amount, is_active')
          .in('structure_id', structureIds)
      : { data: null };

  const items = (itemRows ?? []).filter((row) => row.is_active);

  const { data: priceRows } =
    items.length > 0
      ? await supabase
          .from('fee_structure_item_installments')
          .select('item_id, installment_id, amount')
          .in(
            'item_id',
            items.map((row) => row.id),
          )
      : { data: null };

  const pricesByItem = new Map<string, { installmentId: string; amount: number }[]>();
  for (const row of priceRows ?? []) {
    const list = pricesByItem.get(row.item_id) ?? [];
    list.push({ installmentId: row.installment_id, amount: money(row.amount) });
    pricesByItem.set(row.item_id, list);
  }

  // Concessions, and where each one reaches in THIS class.
  const concessionIds = [...new Set((grants ?? []).map((row) => row.concession_id))];

  const [{ data: concessionRows }, { data: targetRows }] = await Promise.all([
    concessionIds.length > 0
      ? supabase.from('fee_concessions').select('*').in('id', concessionIds)
      : Promise.resolve({ data: null }),
    concessionIds.length > 0
      ? supabase
          .from('fee_concession_targets')
          .select('concession_id, fee_type_id, installment_id')
          .in('concession_id', concessionIds)
          .eq('class_id', classId)
          .eq('academic_session_id', sessionId)
      : Promise.resolve({ data: null }),
  ]);

  const concessionById = new Map(
    ((concessionRows ?? []) as FeeConcessionRow[]).map((row) => [row.id, row]),
  );

  const grantsByStudent = new Map<string, string[]>();
  for (const row of grants ?? []) {
    const list = grantsByStudent.get(row.student_id) ?? [];
    list.push(row.concession_id);
    grantsByStudent.set(row.student_id, list);
  }

  /*
   * A receipt raised against THIS row is this year's money; one raised against
   * a later row is that year's, and only the part of it allocated back here
   * counts. Same two corrections, in the same order, as the individual card —
   * and both are zero for every school that has never carried an arrear
   * forward, which is why this leaves existing registers unchanged.
   */
  const receivedByStudent = new Map<string, number>();
  for (const row of receipts ?? []) {
    if (!row.student_id) continue;
    // Only the child's OWN row. A later year's receipt is added back below,
    // for the part of it that settled a line in this year.
    if (!studentIds.includes(row.student_id)) continue;
    receivedByStudent.set(
      row.student_id,
      (receivedByStudent.get(row.student_id) ?? 0) + money(row.amount),
    );
  }

  // Overdue needs allocations, and allocations are read through the live
  // receipts: a cancelled receipt keeps its rows, and counting those would show
  // an instalment settled by money the school gave back.
  const receiptRow = new Map((receipts ?? []).map((row) => [row.id, row] as const));
  /**
   * The biggest multiplier in this function, and the one that showed families
   * a bill they had already paid.
   *
   * One row per fee line per receipt: a class of a hundred children with eight
   * receipts each and five lines on every receipt is four thousand rows, of
   * which PostgREST returned one thousand. The three thousand it dropped are
   * payments — so every instalment they settled went on showing as open, on
   * the dues register, for the rest of the year.
   *
   * Chunked as well as paged, because the receipt-id list is as long as the
   * class's entire payment history.
   */
  const allocationRows = await selectAllIn(
    (receipts ?? []).map((row) => row.id),
    (chunk) =>
      supabase
        .from('fee_receipt_allocations')
        .select(
          'receipt_id, fee_type_id, installment_id, adhoc_charge_id, amount, fine_amount, academic_session_id',
        )
        .in('receipt_id', chunk),
    { label: 'fee_receipt_allocations/class-dues' },
  );

  // Fee write-offs reduce what is payable; fine write-offs reduce a penalty
  // that was never stored. Same split as the individual card, and it has to be
  // the same split or the register and the card disagree about one family.
  const waivedByStudentLine = new Map<string, number>();
  const fineWaivedByStudentLine = new Map<string, number>();
  for (const row of waiverRows ?? []) {
    const key = `${row.student_id}:${row.fee_type_id}:${row.installment_id ?? 'year'}`;
    const into = row.kind === 'fine' ? fineWaivedByStudentLine : waivedByStudentLine;
    into.set(key, (into.get(key) ?? 0) + money(row.amount));
  }

  const paidByStudentLine = new Map<string, number>();
  for (const row of allocationRows ?? []) {
    const receipt = receiptRow.get(row.receipt_id);
    if (!receipt?.student_id) continue;

    // Whose LINE this settles — the child in this class, whichever of their
    // rows the money arrived against.
    const owner = receiptOwnerOf.get(receipt.student_id);
    if (!owner) continue;

    /*
     * And which YEAR it settled. A line stamped with another session belongs to
     * another year's register, even though the receipt sits on a row in this
     * one — that is precisely the cross-year receipt this all exists for. Null
     * reads as the receipt's own year, which is what every row written before
     * 0275 meant.
     */
    if ((row.academic_session_id ?? receipt.academic_session_id) !== sessionId) {
      // Money this child's own receipt spent on a DIFFERENT year is not this
      // year's income, so it comes back off what they are recorded as having
      // paid here.
      if (receipt.student_id === owner) {
        receivedByStudent.set(
          owner,
          (receivedByStudent.get(owner) ?? 0) - money(row.amount) - money(row.fine_amount),
        );
      }
      continue;
    }

    // A later year's receipt that reached back into this one IS this year's
    // income, and never touched this row's own receipts.
    if (receipt.student_id !== owner) {
      receivedByStudent.set(
        owner,
        (receivedByStudent.get(owner) ?? 0) + money(row.amount) + money(row.fine_amount),
      );
    }

    // An adhoc charge keys on itself, not on "head:year" — the same rule the
    // individual card's `lineKey` states, and for the same reason: two charges
    // under one head would otherwise share a bucket.
    const key = row.adhoc_charge_id
      ? `${owner}:${row.fee_type_id}:adhoc:${row.adhoc_charge_id}`
      : `${owner}:${row.fee_type_id}:${row.installment_id ?? 'year'}`;
    paidByStudentLine.set(key, (paidByStudentLine.get(key) ?? 0) + money(row.amount));
  }

  /**
   * What has been raised on these children case by case (0271).
   *
   * Read for the whole class in one query, on the same batching argument the
   * rest of this function is built on. A register that left adhoc charges out
   * would understate exactly the debts a school is most likely to be chasing —
   * they are raised BECAUSE somebody owes something out of the ordinary.
   */
  const adhocRows = await selectAllIn(
    studentIds,
    (chunk) =>
      supabase
        .from('fee_adhoc_charges')
        .select('id, student_id, fee_type_id, amount, charged_on, due_on')
        .in('student_id', chunk)
        .eq('academic_session_id', sessionId),
    { label: 'fee_adhoc_charges/class-dues' },
  );

  const adhocByStudent = new Map<string, NonNullable<typeof adhocRows>>();
  for (const row of adhocRows ?? []) {
    const list = adhocByStudent.get(row.student_id) ?? [];
    list.push(row);
    adhocByStudent.set(row.student_id, list);
  }

  // Due dates, so a row can say what is late rather than only what is unpaid.
  const scheduleIds = [...new Set(items.map((row) => row.schedule_id).filter(Boolean))] as string[];
  const { data: dueRows } =
    scheduleIds.length > 0
      ? await supabase
          .from('fee_schedule_installments')
          // `name` is here for the reminders — "Term 2 fees are now due" needs
          // the instalment's own label, and nothing else in this register did.
          .select('id, name, due_end_date, period_start_date, period_end_date')
          .in('schedule_id', scheduleIds)
      : { data: null };
  const dueDate = new Map((dueRows ?? []).map((row) => [row.id, row.due_end_date as string | null]));
  const today = schoolToday();
  /** See `fineAsOf` on the parameter — a closed year's penalty is frozen. */
  const fineAsOf = options?.fineAsOf ?? today;

  const itemsByStructure = new Map<string, typeof items>();
  for (const item of items) {
    const list = itemsByStructure.get(item.structure_id) ?? [];
    list.push(item);
    itemsByStructure.set(item.structure_id, list);
  }

  /**
   * Which of these children came through Admissions.
   *
   * One query for the class, on the batching argument the rest of this function
   * is built on — forty `exists` lookups would be forty round trips for a fact
   * that is one `in` away. Same question, same answer as the individual card:
   * a register that decided it differently would put a figure beside a child's
   * name that their own fee card contradicts.
   */
  const admittedRows = await selectAllIn(
    studentIds,
    (chunk) => supabase.from('admission_enquiries').select('student_id').in('student_id', chunk),
    { label: 'admission_enquiries/class-dues' },
  );

  const fromAdmission = new Set(
    admittedRows.map((row) => row.student_id).filter(Boolean) as string[],
  );

  // Everything `headReaches` needs, built once for the class (0188).
  const feeTypeById = new Map(((typeRows ?? []) as FeeTypeRow[]).map((row) => [row.id, row]));
  const headCategories = headCategoryMap(headCategoryRows ?? []);
  const billedSession = {
    startsOn: sessionRow?.start_date ?? null,
    endsOn: sessionRow?.end_date ?? null,
  };
  // Read once for the class, off the same row the fine policy came from.
  const proRataBasis = parseGlobalSettings(settingsRow?.options ?? {}).pro_rata;
  /*
   * The same concession rules the individual card reads, off the row already
   * fetched. Two of the three bind inside `applyConcessions`, the third is the
   * year's ceiling and is spent per student below.
   */
  const concessionRules = parseConcessionRules(settingsRow?.options ?? {});
  /*
   * And the tax rule, from the same row again. A register that resolved a rate
   * its own way would put a figure beside a child's name that their own fee
   * card contradicts — and the family is quoted whichever the office opened
   * first. Same rule, same function, same answer.
   */
  const taxRule = parseTaxSettings(settingsRow?.tax);

  /*
   * What each child has paid on a bus fare, keyed `head:instalment` — the shape
   * `resolveTransportBilling` reads to keep a stop change from re-pricing a
   * quarter already paid for. Taken out of `paidByStudentLine` once, here,
   * rather than scanned for every child.
   */
  const transportPaid = new Map<string, Map<string, number>>();
  for (const [key, amount] of paidByStudentLine) {
    const [owner, head, instalment] = key.split(':');
    if (instalment === 'adhoc' || !transport.transportHeads.has(head)) continue;
    const into = transportPaid.get(owner) ?? new Map<string, number>();
    into.set(`${head}:${instalment}`, amount);
    transportPaid.set(owner, into);
  }

  const wantHeads = options?.perHead === true;
  const headLines: ClassDuesHeadLine[] = [];
  const openLinesOut: ClassDuesLine[] = [];

  const rows: DuesRow[] = students.map((student) => {
    /*
     * Floored at zero, as it is on the individual card. A family whose arrear
     * was refunded out of a later year's receipt should read as having received
     * nothing for this year, not as owing the school a negative.
     */
    const received = Math.max(0, receivedByStudent.get(student.id) ?? 0);
    const structureId = student.fee_category_id
      ? (structureByCategory.get(student.fee_category_id) ?? classWideStructure)
      : classWideStructure;

    const theirItems = structureId ? (itemsByStructure.get(structureId) ?? []) : [];
    const held = (grantsByStudent.get(student.id) ?? [])
      .map((conId) => concessionById.get(conId))
      .filter(Boolean) as FeeConcessionRow[];

    const studentName = [student.first_name, student.last_name].filter(Boolean).join(' ');

    /**
     * This child's figures kept per head, alongside the running totals.
     *
     * Every `addHead` below sits beside the `payable +=` / `openLines +=` that
     * it mirrors, so a branch that starts charging something and forgets to
     * record it here is a visible omission rather than a silent one.
     */
    const perHead = new Map<
      string,
      { payable: number; waived: number; paid: number; due: number; overdue: number }
    >();
    const addHead = (
      feeTypeId: string,
      add: { payable: number; waived: number; paid: number; due: number; overdue: number },
    ) => {
      if (!wantHeads) return;
      const into = perHead.get(feeTypeId) ?? {
        payable: 0,
        waived: 0,
        paid: 0,
        due: 0,
        overdue: 0,
      };
      into.payable += add.payable;
      into.waived += add.waived;
      into.paid += add.paid;
      into.due += add.due;
      into.overdue += add.overdue;
      perHead.set(feeTypeId, into);
    };

    let payable = 0;
    let taxCharged = 0;
    let waived = 0;
    let overdue = 0;
    /** What the counter could settle today — see `DuesRow.openLines`. */
    let openLines = 0;
    const fineLines: { dueOn: string | null; amount: number }[] = [];
    /**
     * Priced first, charged second — because the year's concession ceiling is
     * per STUDENT (0350).
     *
     * This used to be one loop: price a line, discount it, tax it, work out what
     * is owed on it, fine it. It cannot stay one loop, because the school's
     * ceiling on what may be given away to a child is not a property of any line
     * — no head can know what the other heads have already spent of it, exactly
     * as no head can know what they have spent of the late-fee ceiling below.
     *
     * So phase one asks what each line costs and what the concessions would take
     * off it, phase two spends the year's allowance across those lines in
     * due-date order, and phase three charges what is left. The filters — who a
     * head reaches, whether an optional head was taken up, whether the head's
     * window covers this instalment — are asked once, in phase one, and phase
     * three never sees a line that failed one.
     *
     * The individual card does the same three things in the same order with the
     * same two functions. That is not a coincidence to be tidied away: a register
     * that reached its own answer would put a figure beside a child's name that
     * their own fee card contradicts, and the family is quoted whichever the
     * office opened first.
     */
    const priced: {
      feeTypeId: string;
      type: FeeTypeRow;
      installmentId: string;
      dueOn: string | null;
      gross: number;
      /** What the concessions would take off, before the year's ceiling. */
      wanted: number;
    }[] = [];

    for (const item of theirItems) {
      const type = feeTypeById.get(item.fee_type_id);
      if (!type) continue;

      // Bus fares come from the stop grid, further down — the same rule as
      // the card's structure loop.
      if (transport.transportHeads.has(item.fee_type_id)) continue;

      /**
       * Same question, same function as the individual card.
       *
       * A register that decided who a head reaches its own way would put a
       * figure beside a child's name that their own fee card contradicts —
       * and the family would be shown whichever one the office opened first.
       *
       * That applies to BOTH checks here: the narrowings, and the opt-in below.
       *
       * The reasons are not collected here as they are on the card. A class
       * list is forty rows of totals; forty explanations of heads that were
       * never meant to reach would bury the one number it exists to show, and
       * the card is one click away and says it in full.
       */
      const reach = headReaches(
        type,
        {
          gender: student.gender,
          categoryId: student.fee_category_id,
          joinedOn: student.date_of_admission,
          fromAdmission: fromAdmission.has(student.id),
        },
        billedSession,
        headCategories.get(type.id),
      );
      if (!reach.reaches) continue;

      // And an optional head only reaches a family who took it up.
      if (type.nature === 'optional') {
        const studentAss = assignmentsByStudentFeeType.get(`${student.id}:${type.id}`);
        if (!studentAss || studentAss.length === 0) continue;
      }

      const prices = pricesByItem.get(item.id) ?? [];

      // A head bills only through its instalment prices, exactly as the card
      // reads it: one with none charges nothing, whatever its `amount` says.
      if (prices.length === 0) continue;

      for (const price of prices) {
        // The head's window, tested against this instalment's own due date —
        // exactly as the card tests it, and never against today.
        const on = dueDate.get(price.installmentId) ?? null;
        if (!headChargesOn(type, on)) continue;

        // And, for an optional head, the family's own take-up has to cover this
        // instalment: a child put on the bus in October owes the October term
        // and not the April one.
        if (type.nature === 'optional') {
          const studentAss = assignmentsByStudentFeeType.get(`${student.id}:${type.id}`) ?? [];
          const installmentInfo = dueRows?.find((i) => i.id === price.installmentId);
          const overlaps = studentAss.some((a) =>
            rangesOverlap(
              a.starts_on,
              a.ends_on,
              installmentInfo?.period_start_date ?? null,
              installmentInfo?.period_end_date ?? null,
            )
          );
          if (!overlaps) continue;
        }

        const reaching = held.filter((concession) =>
          (targetRows ?? []).some(
            (target) =>
              target.concession_id === concession.id &&
              target.fee_type_id === item.fee_type_id &&
              (target.installment_id === null || target.installment_id === price.installmentId),
          ),
        );

        /**
         * Same question, same function as the individual card.
         *
         * The register cannot decide pro rata its own way for the same reason
         * it cannot decide who a head reaches its own way: the figure beside a
         * child's name here and the figure on their own fee card are quoted to
         * the same family, and whichever the office opens first is the one they
         * are told.
         */
        const periodRow = dueRows?.find((row) => row.id === price.installmentId);
        const share = proRataFor({
          basis: proRataBasis,
          joinedOn: student.date_of_admission,
          sessionStart: billedSession.startsOn,
          sessionEnd: billedSession.endsOn,
          period: {
            start: periodRow?.period_start_date ?? null,
            end: periodRow?.period_end_date ?? null,
          },
          isNewAdmissionHead: type.nature === 'new_admission',
        });

        const gross = proRate(price.amount, share);
        priced.push({
          feeTypeId: item.fee_type_id,
          type,
          installmentId: price.installmentId,
          dueOn: on,
          gross,
          wanted: applyConcessions(gross, reaching, concessionRules).discount,
        });
      }
    }

    /*
     * The year's allowance, spent across this child's lines.
     *
     * `allocateConcessionBudget` is the same function the individual card spends
     * it with, and the note on it carries the reasoning for due-date order: a
     * proportional trim would reopen instalments a family has already paid at the
     * old discount, against receipts `fee_records` will not let the school adjust.
     *
     * The base is these lines' gross and nothing else — see `concessionLimit` on
     * the card type. Transport fares and counter charges are added to this
     * register further down and neither is ever discounted by a concession, so
     * measuring a percentage against them would give a ceiling that cannot bind.
     */
    const allowed = allocateConcessionBudget(
      priced.map((line) => ({
        key: `${line.feeTypeId}:${line.installmentId}`,
        dueOn: line.dueOn,
        discount: line.wanted,
      })),
      annualConcessionCeiling(
        priced.reduce((sum, line) => sum + line.gross, 0),
        concessionRules,
      ),
    );

    for (const line of priced) {
      const { feeTypeId, type, installmentId, dueOn, gross } = line;
      const discount = allowed.get(`${feeTypeId}:${installmentId}`) ?? line.wanted;
      const net = Math.max(0, gross - discount);

      const taxed = taxOn(net, rateForHead(taxRule, type), taxRule.basis);
      const lineWaived =
        waivedByStudentLine.get(`${student.id}:${feeTypeId}:${installmentId}`) ?? 0;
      // Against the taxed figure, not the net. Under the exclusive basis the
      // tax is part of what is owed, and a line reckoned against the pre-tax
      // amount would read as settled with the tax still open.
      const netAfterWaiver = Math.max(0, taxed.payable - lineWaived);
      payable += netAfterWaiver;
      taxCharged += taxed.tax;
      waived += Math.min(taxed.payable, lineWaived);

      const paid = paidByStudentLine.get(`${student.id}:${feeTypeId}:${installmentId}`) ?? 0;
      const open = Math.max(0, netAfterWaiver - paid);
      openLines += open;
      if (dueOn && dueOn < today) overdue += open;

      /*
        Only what is still OPEN, and only when asked.

        A settled instalment is not something to remind anybody about, and
        carrying it would make the reminder finders filter out most of what
        they were handed. `open > 0` here is the same test `overdue` makes one
        line above, so a line that reaches a parent is a line this register
        would also show the office as unpaid.
      */
      if (options?.perLine && open > 0) {
        openLinesOut.push({
          studentId: student.id,
          studentName,
          admissionNo: student.admission_no,
          feeTypeId,
          feeTypeName: feeTypeById.get(feeTypeId)?.name ?? 'Removed fee head',
          installmentId,
          dueOn,
          periodStartsOn: dueRows?.find((row) => row.id === installmentId)?.period_start_date ?? null,
          installmentName: dueRows?.find((row) => row.id === installmentId)?.name ?? null,
          open,
        });
      }

      addHead(feeTypeId, {
        payable: netAfterWaiver,
        waived: Math.min(taxed.payable, lineWaived),
        paid,
        due: open,
        overdue: dueOn && dueOn < today ? open : 0,
      });

      // Same rules, same functions as the individual card. A class list that
      // computed fines its own way would send a family a figure their own
      // fee card contradicts.
      const reachingFines = finesForLine(
        fines,
        fineTargets,
        { classId, feeTypeId, installmentId },
        fineHeads,
        fineClassRates,
      );

      // Same override, same function as the individual card — a register that
      // read a different start date would fine a family on a day their own
      // fee card says they were not yet late.
      const startsOn = fineStartsOn(dueOn, fineDates.get(feeTypeId));

      const charged = reachingFines.reduce(
        (sum, fine) =>
          sum +
          lateFeeFor(fine, startsOn, open, fineAsOf, {
            slabs: slabsByFine.get(fine.id),
            paid,
            stopWhenPartlyPaid: finePolicy.stop_when_partly_paid,
            joinedOn: finePolicy.skip_before_joining ? student.date_of_admission : null,
          }),
        0,
      );

      const lineKey = `${student.id}:${feeTypeId}:${installmentId}`;
      const forgivenFine = fineWaivedByStudentLine.get(lineKey) ?? 0;
      const bounced = bouncedByStudentLine.get(lineKey) ?? 0;

      // Collected per line and summed, so the ceiling below trims a total
      // built the same way the card builds it.
      fineLines.push({ dueOn, amount: Math.max(0, charged + bounced - forgivenFine) });
    }

    /**
     * And what was raised on them case by case (0271).
     *
     * Outside the structure loop because these are not on a structure at all.
     * Taxed at the head's own rate and nothing else applied — no concession, no
     * pro rata, no fine — which is `adhocHeadsFor` on the individual card, in
     * the same order, so the two figures cannot disagree.
     */
    const theirCharges = adhocByStudent.get(student.id) ?? [];
    for (const charge of theirCharges) {
      const type = feeTypeById.get(charge.fee_type_id);
      const taxed = taxOn(money(charge.amount), rateForHead(taxRule, type ?? null), taxRule.basis);
      const paid =
        paidByStudentLine.get(`${student.id}:${charge.fee_type_id}:adhoc:${charge.id}`) ?? 0;
      payable += taxed.payable;
      taxCharged += taxed.tax;
      // Null is payable on sight, so the day it was raised is the day it fell
      // due — a charge with no date is not a charge with no deadline.
      const on = charge.due_on ?? charge.charged_on;
      const chargeOpen = Math.max(0, taxed.payable - paid);
      openLines += chargeOpen;
      if (on < today) overdue += chargeOpen;

      addHead(charge.fee_type_id, {
        payable: taxed.payable,
        // No concession, no pro rata and no waiver reaches an adhoc charge —
        // `adhocHeadsFor` on the individual card applies none of them either.
        waived: 0,
        paid,
        due: chargeOpen,
        overdue: on < today ? chargeOpen : 0,
      });
    }

    /**
     * And the bus, from the stop grid (see `loadTransportBillingInputs`).
     *
     * This register never billed transport at all. It read a child's bus seat
     * only as the take-up for a structure line, so a school pricing transport
     * the way the transport module asks — per stop, per instalment — saw every
     * fare a family paid as money received against nothing, and their
     * outstanding went negative.
     *
     * Same resolver, same tax read, same arithmetic as the card's
     * `finalizeCardWithTransport`: a fare per stop per instalment, taxed at
     * the head's rate, less any write-off — and no concession, pro rata or
     * late fee, because the card charges none of those on a bus fare either.
     */
    const rides = ridesByStudent.get(student.id) ?? [];
    let transportLines = 0;
    if (rides.length > 0) {
      const billing = resolveTransportBilling({
        assignments: rides,
        stops: stopsForClass,
        pricing: transport.pricing,
        classKeys: [classId, klass.name],
        instalments: transport.instalments,
        paidByLine: transportPaid.get(student.id),
        today,
      });

      for (const segment of billing.segments) {
        const rate = rateForHead(taxRule, transportHeadRate.get(segment.feeTypeId) ?? null);
        for (const line of segment.lines) {
          transportLines += 1;
          const lineKey = `${student.id}:${segment.feeTypeId}:${line.instalmentId}`;
          const taxed = taxOn(line.amount, rate, taxRule.basis);
          const lineWaived = waivedByStudentLine.get(lineKey) ?? 0;
          const netAfterWaiver = Math.max(0, taxed.payable - lineWaived);
          payable += netAfterWaiver;
          taxCharged += taxed.tax;
          waived += Math.min(taxed.payable, lineWaived);

          const paid = paidByStudentLine.get(lineKey) ?? 0;
          const open = Math.max(0, netAfterWaiver - paid);
          openLines += open;
          const dueOn = line.dueOn ?? segment.startsOn;
          const late = dueOn < today ? open : 0;
          overdue += late;

          if (options?.perLine && open > 0) {
            openLinesOut.push({
              studentId: student.id,
              studentName,
              admissionNo: student.admission_no,
              feeTypeId: segment.feeTypeId,
              feeTypeName: feeTypeById.get(segment.feeTypeId)?.name ?? 'Transport fee',
              installmentId: line.instalmentId,
              dueOn,
              periodStartsOn: transport.instalments.get(line.instalmentId)?.period_start_date ?? null,
              installmentName: line.name,
              open,
            });
          }

          addHead(segment.feeTypeId, {
            payable: netAfterWaiver,
            waived: Math.min(taxed.payable, lineWaived),
            paid,
            due: open,
            overdue: late,
          });
        }
      }
    }

    // The school's ceiling on one family's late fees, spent oldest debt first —
    // the same rule, in the same order, as the individual card applies.
    const lateFee = capStudentFines(
      [...fineLines]
        .sort((a, b) => (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31'))
        .map((line) => line.amount),
      finePolicy.student_cap,
    ).reduce((sum, amount) => sum + amount, 0);

    const theirCategory = student.fee_category_id
      ? (categoryName.get(student.fee_category_id) ?? null)
      : null;

    for (const [feeTypeId, bucket] of perHead) {
      headLines.push({
        studentId: student.id,
        studentName,
        admissionNo: student.admission_no,
        categoryName: theirCategory,
        feeTypeId,
        feeTypeName: feeTypeById.get(feeTypeId)?.name ?? 'Removed fee head',
        ...bucket,
      });
    }

    return {
      studentId: student.id,
      name: studentName,
      admissionNo: student.admission_no,
      categoryName: theirCategory,
      payable,
      tax: taxCharged,
      waived,
      received,
      outstanding: payable - received,
      openLines,
      overdue,
      lateFee,
      // No structure reached them at all. Distinguished from "priced at zero",
      // because one is a configuration gap and the other is a decision — and
      // from a child who owes only an adhoc charge, which is priced, just not
      // by a list.
      unpriced: theirItems.length === 0 && theirCharges.length === 0 && transportLines === 0,
    };
  });

  return {
    klass: { id: klass.id, name: klass.name },
    rows,
    heads: headLines,
    lines: openLinesOut,
    totals: {
      payable: rows.reduce((sum, row) => sum + row.payable, 0),
      tax: rows.reduce((sum, row) => sum + row.tax, 0),
      waived: rows.reduce((sum, row) => sum + row.waived, 0),
      received: rows.reduce((sum, row) => sum + row.received, 0),
      outstanding: rows.reduce((sum, row) => sum + row.outstanding, 0),
      overdue: rows.reduce((sum, row) => sum + row.overdue, 0),
      lateFee: rows.reduce((sum, row) => sum + row.lateFee, 0),
    },
    unpricedCount: rows.filter((row) => row.unpriced).length,
    tax: taxRule,
  };
}
