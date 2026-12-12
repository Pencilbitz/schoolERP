import {
  plural,
  type DesignSummary,
  type ReadinessStatus,
  type ReadinessStep as SharedReadinessStep,
} from '@/components/shared/setup/readiness';

export type { ReadinessStatus, DesignSummary };
export { readinessGaps, readinessScore } from '@/components/shared/setup/readiness';

/**
 * What "this school can bill and collect" actually means, computed once.
 *
 * ── Why the fee module needed a guide more than any other ──────────────────
 * Every screen in Fees computes what a family owes from a chain: a head has a
 * price, in a structure, for a class and a category, split across a schedule's
 * instalments, and the child has to be in that category. Break any link and the
 * arithmetic still runs — it just produces nothing. "Charged ₹0" renders
 * identically whether a school has collected everything or configured nothing,
 * and only one of those is good news.
 *
 * `features/fees/readiness.ts` already says WHICH link is open, in a banner on
 * the fee dashboard that disappears once the chain is whole. That banner is the
 * right thing for a school that is nearly there and has one gap left. It is the
 * wrong thing for a school on day one, because it names six links without ever
 * saying what a fee head IS, why a category exists when the school charges
 * everybody the same, or that the receipt design is the reason nothing prints.
 *
 * So this is the other half: the same chain, in the order a school answers it,
 * with the four decisions the banner never mentions — concessions, fines, the
 * counter, and the paper — sitting where they actually belong in the sequence.
 *
 * ── Why ten steps and not six ──────────────────────────────────────────────
 * The banner counts only what BLOCKS billing. A guide that did the same would
 * walk a school to the point where a demand exists and stop — one screen before
 * the clerk discovers that the receipt cannot print, the series has no number
 * in it, and the counter was left locked from last week's audit. Those three
 * are not billing gaps; they are the first three things that go wrong on the
 * morning collection actually starts.
 *
 * The status vocabulary, the score and the chrome are the shared ones, so a
 * tick means here what it means on Admission, Student, Staff and Accounts
 * setup. What stays here is the only part that is the fee module's own: which
 * steps exist, and what makes each of them done.
 */

export type FeeSetupKey =
  | 'heads'
  | 'categories'
  | 'schedule'
  | 'structures'
  | 'allocation'
  | 'concessions'
  | 'fines'
  | 'counter'
  | 'numbering'
  | 'receipt';

/** One fee step. The shape is shared; the key union is ours. */
export type FeeReadinessStep = SharedReadinessStep<FeeSetupKey>;

export interface FeeReadinessInput {
  /** The year every one of these counts is filed under. Null = no year at all. */
  sessionName: string | null;

  /** Live heads in this year, and how they are split by nature. */
  headCount: number;
  mandatoryHeads: number;
  optionalHeads: number;
  adhocHeads: number;
  /** Heads not pointed at a ledger — they report under nothing. */
  headsWithoutLedger: number;
  ledgerCount: number;

  categoryCount: number;

  scheduleCount: number;
  installmentCount: number;

  structureCount: number;
  /**
   * Priced lines across every structure, counted rather than listed.
   *
   * A line is priced when it carries a figure — either the pre-0044 single
   * `amount` on the item, or at least one instalment child with an amount on
   * it. Counted in the database because a large school's price list runs past
   * PostgREST's thousand-row ceiling, and a step that silently read the first
   * thousand would report the rest as unpriced.
   */
  pricedLines: number;
  /** Classes in this year, and how many are covered by a structure at all. */
  classCount: number;
  coveredClasses: number;

  activeStudents: number;
  allocatedStudents: number;

  concessionCount: number;

  fineCount: number;
  activeFines: number;

  /** Whether this school has ever saved a fee settings row for this year. */
  hasSettingsRow: boolean;
  /** Modes the counter offers. Never empty — it falls back to all four. */
  modeCount: number;
  /** The switch that stops every collection path in the module. */
  collectionLocked: boolean;
  lockReason: string;
  /** Live, unarchived accounts money can be banked into. */
  bankCount: number;
  /** Whether any offered mode is one that has to name a bank. */
  needsBank: boolean;

  sequenceCount: number;
  hasDefaultSequence: boolean;

  receipts: DesignSummary;
}

export function buildFeeReadiness(input: FeeReadinessInput): FeeReadinessStep[] {
  return [
    {
      key: 'heads',
      title: 'Say what the school charges for',
      description: 'Every line that can appear on a bill, such as Tuition, Transport, Admission and Exam.',
      required: true,
      status: headStatus(input),
      detail: headDetail(input),
    },
    {
      key: 'categories',
      title: 'Say who is charged differently',
      description:
        'General, RTE, Staff Ward. A price list is written for one class AND one category, so at least one has to exist.',
      required: true,
      status: input.categoryCount > 0 ? 'done' : 'todo',
      detail:
        input.categoryCount > 0
          ? `${plural(input.categoryCount, 'category', 'categories')} — every price list is written against one of them`
          : 'No categories, so no price list can be written at all — this blocks the two steps under it',
    },
    {
      key: 'schedule',
      title: 'Decide when it falls due',
      description:
        'The instalments a year is collected in, and the dates each one is due and covers.',
      required: true,
      status: installmentStatus(input),
      detail: installmentDetail(input),
    },
    {
      key: 'structures',
      title: 'Price each class',
      description:
        'What one class in one category pays, head by head, split across the instalments.',
      required: true,
      status: structureStatus(input),
      detail: structureDetail(input),
    },
    {
      key: 'allocation',
      title: 'Put every child in a category',
      description: 'Which price list each enrolled student is billed from.',
      // Nothing to allocate is not a gap. A school mid-admission should not be
      // shown a red step it has no way to clear.
      required: input.activeStudents > 0,
      status: allocationStatus(input),
      detail: allocationDetail(input),
    },
    {
      key: 'concessions',
      title: 'Set up concessions',
      description: 'The named discounts, such as sibling, staff ward and merit, and who may approve each one.',
      required: false,
      status: input.concessionCount > 0 ? 'done' : 'todo',
      detail:
        input.concessionCount > 0
          ? `${plural(input.concessionCount, 'concession')} available to grant`
          : 'None set up — every family pays the list price, and a discount can only be given as a write-off',
    },
    {
      key: 'fines',
      title: 'Decide what late payment costs',
      description: 'The late fee, its grace period, and which heads or classes it applies to.',
      required: false,
      status: fineStatus(input),
      detail: fineDetail(input),
    },
    {
      key: 'counter',
      title: 'Open the counter',
      description:
        'Which ways a family may pay, what the clerk has to record, and the accounts money is banked into.',
      required: false,
      status: counterStatus(input),
      detail: counterDetail(input),
    },
    {
      key: 'numbering',
      title: 'Number the receipts',
      description: 'The prefix and running number a receipt, challan and refund voucher take.',
      required: false,
      status: numberingStatus(input),
      detail: numberingDetail(input),
    },
    {
      key: 'receipt',
      title: 'Design the receipt',
      description: 'The paper a family is handed. Nothing prints until one design has ink on it.',
      // Required, unlike every other printable in this product. A school can
      // run without a fee certificate; it cannot take money at a counter and
      // hand the parent nothing.
      required: true,
      status: receiptStatus(input.receipts),
      detail: receiptDetail(input.receipts),
    },
  ];
}

/**
 * Heads are the one step where a row count is nearly the wrong test.
 *
 * A school whose heads are ALL `optional` or `adhoc` has configured the module
 * and still bills nobody: an optional head charges only the students on its
 * take-up list, and an adhoc head is never on a price list at all — it is
 * raised by hand, one child at a time. Both read as done on any screen that
 * counts rows, and the school finds out when the first demand run produces an
 * empty ledger.
 */
function headStatus(input: FeeReadinessInput): ReadinessStatus {
  if (input.headCount === 0) return 'todo';
  if (input.mandatoryHeads === 0) return 'attention';
  // A head pointed at no ledger still bills correctly; it just reports under
  // nothing. Worth a flag only once the school has said it keeps ledgers.
  if (input.ledgerCount > 0 && input.headsWithoutLedger > 0) return 'attention';
  return 'done';
}

function headDetail(input: FeeReadinessInput): string {
  if (input.headCount === 0) {
    return 'Nothing can be charged until the school says what it charges for';
  }
  if (input.mandatoryHeads === 0) {
    const kinds = [
      input.optionalHeads > 0 ? `${plural(input.optionalHeads, 'optional head')}` : null,
      input.adhocHeads > 0 ? `${plural(input.adhocHeads, 'adhoc head')}` : null,
    ]
      .filter(Boolean)
      .join(' and ');
    return `${kinds || plural(input.headCount, 'head')}, and not one mandatory — an optional head bills only the students on its take-up list, and an adhoc head is never on a price list`;
  }
  const ledgerNote =
    input.ledgerCount > 0 && input.headsWithoutLedger > 0
      ? ` — ${plural(input.headsWithoutLedger, 'head')} report under no ledger`
      : '';
  return `${plural(input.headCount, 'head')}, ${input.mandatoryHeads} charged to everybody${ledgerNote}`;
}

/**
 * A plan with no instalments in it is the trap here.
 *
 * The row exists, the screen lists it, and nothing on the plan has a due date —
 * so no bill is ever overdue, no fine can be computed, and the challan round
 * has no date to print. It reads as configured everywhere except in the one
 * place it matters.
 */
function installmentStatus(input: FeeReadinessInput): ReadinessStatus {
  if (input.scheduleCount === 0) return 'todo';
  return input.installmentCount === 0 ? 'attention' : 'done';
}

function installmentDetail(input: FeeReadinessInput): string {
  if (input.scheduleCount === 0) {
    return 'Without a plan the whole year is charged as one line, and nothing is ever late';
  }
  if (input.installmentCount === 0) {
    return `${plural(input.scheduleCount, 'plan')} with no instalments — nothing has a due date, so nothing can be overdue and no fine can be worked out`;
  }
  return `${plural(input.scheduleCount, 'plan')}, ${plural(input.installmentCount, 'instalment')} between them`;
}

/**
 * Two different empties, and only one of them looks empty.
 *
 * A structure with no priced lines is a class whose families are billed nothing
 * while the school believes it has a price list. A set of structures covering
 * eight of twelve classes is the same failure four more times, hidden behind a
 * row count that says the step is done.
 *
 * Both are asked as counts. "Which classes are priced" would be the sharper
 * question and cannot be asked safely: the answer is one row per head per
 * category per class, which passes PostgREST's thousand-row ceiling at about
 * twenty classes — and a step that read the first thousand would call the rest
 * unpriced on exactly the schools most likely to be using this screen.
 */
function structureStatus(input: FeeReadinessInput): ReadinessStatus {
  if (input.structureCount === 0) return 'todo';
  if (input.pricedLines === 0) return 'attention';
  if (input.classCount > 0 && input.coveredClasses < input.classCount) return 'attention';
  return 'done';
}

function structureDetail(input: FeeReadinessInput): string {
  if (input.structureCount === 0) return 'No class has a price list, so every fee card is empty';
  if (input.pricedLines === 0) {
    return `${plural(input.structureCount, 'structure')} with no figure anywhere in them, which charges everybody in them nothing`;
  }
  const missing = input.classCount - input.coveredClasses;
  if (input.classCount > 0 && missing > 0) {
    return `${plural(input.coveredClasses, 'class', 'classes')} have a price list, ${missing} still without one — those families are billed nothing`;
  }
  return `Every class has a price list, ${plural(input.pricedLines, 'priced line')} between them`;
}

function allocationStatus(input: FeeReadinessInput): ReadinessStatus {
  if (input.activeStudents === 0) return 'todo';
  return input.allocatedStudents === input.activeStudents ? 'done' : 'attention';
}

function allocationDetail(input: FeeReadinessInput): string {
  if (input.activeStudents === 0) {
    return 'No students on the roll yet — come back to this once admissions have run';
  }
  const missing = input.activeStudents - input.allocatedStudents;
  if (missing === 0) return `All ${plural(input.activeStudents, 'student')} are in a category`;
  return `${missing} of ${input.activeStudents} students have no category — they fall back to a class-wide price list if one exists, and are charged nothing if it does not`;
}

function fineStatus(input: FeeReadinessInput): ReadinessStatus {
  if (input.fineCount === 0) return 'todo';
  return input.activeFines === 0 ? 'attention' : 'done';
}

function fineDetail(input: FeeReadinessInput): string {
  if (input.fineCount === 0) {
    return 'No late fee — a bill that is six months overdue costs the same as one paid on the day';
  }
  if (input.activeFines === 0) {
    return `${plural(input.fineCount, 'rule')} set up and every one switched off, so nothing is charged`;
  }
  return `${plural(input.activeFines, 'rule')} in force`;
}

/**
 * The counter is the one step that can be WORSE than unconfigured.
 *
 * Every other step here fails by doing nothing. This one fails by refusing: the
 * collection lock stops `recordStudentFee`, challan issue and wallet deposits
 * alike, and it is the switch a school throws for a day-end count or an audit
 * and then forgets. A clerk meeting it is told the counter is locked and has no
 * way to find out who locked it or why — so it is surfaced here, above the
 * settings it is buried in.
 */
function counterStatus(input: FeeReadinessInput): ReadinessStatus {
  if (input.collectionLocked) return 'attention';
  if (input.needsBank && input.bankCount === 0) return 'attention';
  // No row means the defaults are in force — all four modes, nothing required.
  // That is a working counter, not an unanswered question, so it is `attention`
  // rather than `todo`: there is something to confirm, not something missing.
  return input.hasSettingsRow ? 'done' : 'attention';
}

function counterDetail(input: FeeReadinessInput): string {
  if (input.collectionLocked) {
    return `Collection is LOCKED — nothing can be taken at the counter, by challan or into a wallet${
      input.lockReason ? `: ${input.lockReason}` : ' and no reason was recorded'
    }`;
  }
  if (input.needsBank && input.bankCount === 0) {
    return 'The counter takes a mode that has to name a bank, and no bank account exists to name';
  }
  if (!input.hasSettingsRow) {
    return `Running the defaults — all ${input.modeCount} payment modes, nothing compulsory. Confirm that is how your counter works`;
  }
  return `${plural(input.modeCount, 'payment mode')} offered, ${plural(input.bankCount, 'bank account')} to deposit into`;
}

/**
 * No series is not a failure — it is a fallback nobody chose.
 *
 * A receipt printed with no sequence configured still gets a number, from the
 * module's built-in series. What the school loses is the prefix its auditor
 * expects and any say over where the count starts, and it finds that out on
 * receipt one, which cannot be renumbered afterwards.
 */
function numberingStatus(input: FeeReadinessInput): ReadinessStatus {
  if (input.sequenceCount === 0) return 'todo';
  return input.hasDefaultSequence ? 'done' : 'attention';
}

function numberingDetail(input: FeeReadinessInput): string {
  if (input.sequenceCount === 0) {
    return 'No series — receipts take the built-in numbering, which carries none of your prefixes and cannot be renumbered later';
  }
  if (!input.hasDefaultSequence) {
    return `${plural(input.sequenceCount, 'series')}, none of them marked default — a receipt whose design names no series has nowhere to draw a number from`;
  }
  return `${plural(input.sequenceCount, 'series')}, one of them the default`;
}

/**
 * The one design that is not optional, and the one that most often is not real.
 *
 * `document_templates` rows are listed by every picker and refused by every
 * print path when `html` is empty, so "there is a receipt design" is the test
 * that lets a school believe it can hand a parent a receipt. Counting rows here
 * would report a counter as ready that cannot print.
 */
function receiptStatus(receipts: DesignSummary): ReadinessStatus {
  if (receipts.total === 0) return 'todo';
  return receipts.drawn === 0 ? 'attention' : 'done';
}

function receiptDetail(receipts: DesignSummary): string {
  if (receipts.total === 0) {
    return 'No receipt design — money can be taken and nothing can be handed over';
  }
  if (receipts.drawn === 0) {
    return `${plural(receipts.total, 'design')} with nothing drawn on them — every picker lists them and every print path refuses them`;
  }
  const blank = receipts.total - receipts.drawn;
  return (
    `${plural(receipts.drawn, 'design')} ready to print` +
    (blank > 0 ? `, ${blank} still blank` : '')
  );
}
