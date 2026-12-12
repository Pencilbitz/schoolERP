/**
 * What a bus seat costs once the child changes stop mid-year.
 *
 * ── The bug this exists to fix ─────────────────────────────────────────────
 * A transport fare is not stored anywhere. It is derived, on every read, from
 * the child's live assignment and the stop's price list — see
 * `finalizeCardWithTransport` in `features/fees/student-fee-data.ts`. That
 * derivation asked one question, "which stop is this child on TODAY", and
 * priced the whole year from the answer. Two things followed from it, and both
 * were wrong in the direction that costs a school money:
 *
 *   Re-assigning re-priced the past.  A child moved from a ₹1,500 stop to a
 *   ₹2,400 one in Quarter 3 was billed ₹2,400 for Quarters 1 and 2 as well —
 *   quarters they had already been invoiced for, and quite possibly paid.
 *
 *   Ending the service erased the year.  `ends_on` in the past dropped the
 *   assignment from the filter, so every fare vanished off the card, including
 *   the quarters the child rode and the receipts that settled them. The money
 *   was still in `fee_receipt_allocations`, pointing at a head the card no
 *   longer showed, so it surfaced as unattributed cash.
 *
 * ── What replaces it ───────────────────────────────────────────────────────
 * Every assignment a child has ever had owns a CONTIGUOUS RUN of instalments,
 * and the runs do not overlap. A stop change is therefore a hand-over at an
 * instalment boundary rather than a rewrite: Quarters 1-2 stay priced at the
 * stop the child actually rode from, Quarters 3-4 are priced at the new one.
 *
 * Three rules decide the hand-over point, in this order:
 *
 *   1. What the office chose.  The assign dialog's "Fee effective from" is
 *      stored on the assignment (`fee_effective_installment_id`, 0291), and it
 *      is the boundary. A school that wants the new fare from Quarter 3 says
 *      so, and nothing infers otherwise.
 *   2. Failing that, the date.  The first instalment whose period has not
 *      closed by `starts_on`. This is what every row written before 0291 has.
 *   3. Never behind money already taken.  A boundary cannot move an instalment
 *      that has been PAID under the outgoing stop's head. A parent who settled
 *      Quarter 2 at the old fare has bought Quarter 2; re-pricing it would
 *      either raise a demand for a quarter that is closed or strand their
 *      receipt against a head that no longer carries the line. So the boundary
 *      is pushed forward past every settled instalment, and the preview says
 *      it did.
 *
 * This module is deliberately PURE and shared. The fee card derives the
 * charge with it, and the assign screen's preview predicts the charge with it,
 * from the same inputs. A preview that agrees with the counter only by
 * coincidence is worse than no preview, because it is believed.
 */

/** A stop's price list, as `school_settings.features.stop_installment_pricing`
 *  holds it: stop → class → instalment → rupees. */
export type StopInstallmentPricing = Record<string, Record<string, Record<string, number>>>;

/** One instalment of a real fee schedule — the only thing a fare is billed in. */
export interface ScheduleInstalment {
  id: string;
  name: string;
  seq: number;
  due_start_date: string | null;
  due_end_date: string | null;
}

export interface AssignmentForBilling {
  id: string;
  stop_id: string;
  starts_on: string;
  ends_on: string | null;
  /** 0291. The instalment the office chose to charge the new fare from. */
  fee_effective_installment_id?: string | null;
  /** Only used to break ties between two assignments starting the same day. */
  created_at?: string | null;
}

export interface StopForBilling {
  id: string;
  name: string | null;
  fee_type_id: string | null;
}

/** One priced instalment, attributed to the assignment that owns it. */
export interface TransportFeeLine {
  /** The key in the pricing blob — always a real instalment id now. */
  instalmentKey: string;
  /** The `fee_schedule_installments` row this fare is billed in. */
  instalmentId: string;
  name: string;
  /** Position in the year, 1-based, for ordering and for naming a boundary. */
  seq: number;
  dueOn: string | null;
  amount: number;
  /** What has already been settled against this head and instalment. */
  paid: number;
}

/** One assignment's run of instalments. */
export interface TransportFeeSegment {
  assignmentId: string;
  stopId: string;
  stopName: string;
  feeTypeId: string;
  startsOn: string;
  endsOn: string | null;
  /** True for the assignment the child is riding under today. */
  isCurrent: boolean;
  lines: TransportFeeLine[];
  total: number;
}

export interface TransportBillingResult {
  segments: TransportFeeSegment[];
  /** Sentences for the card's `problems` channel — stops that cannot be billed. */
  problems: string[];
  /** The year's instalments in order, whether or not anything is priced on them. */
  order: { key: string; instalmentId: string; name: string; seq: number; dueOn: string | null }[];
}

export interface ResolveTransportBillingInput {
  assignments: AssignmentForBilling[];
  stops: StopForBilling[];
  pricing: StopInstallmentPricing;
  /** The child's class, by every name the pricing blob might hold it under. */
  classKeys: (string | null | undefined)[];
  /** Real instalment rows, by id, for the keys that are real. */
  instalments: Map<string, ScheduleInstalment>;
  /** `${feeTypeId}:${instalmentId ?? 'year'}` → rupees settled. */
  paidByLine?: Map<string, number>;
  /** Today, as `YYYY-MM-DD`. Decides which segment is the current one. */
  today: string;
}

/**
 * The class this child's fares are priced under.
 *
 * By the child's own class or not at all — the same rule the fee card states
 * at length: the first class priced on a stop is an artefact of insertion
 * order in a JSON object, and billing a Class XII child at Class I's fare
 * because that key happened to be written first is a figure the school cannot
 * reproduce from its own settings.
 */
export function matchClassKey(
  stopPricing: Record<string, Record<string, number>>,
  classKeys: (string | null | undefined)[],
): string | null {
  const wanted = classKeys.filter((k): k is string => Boolean(k)).map((k) => k.toLowerCase());
  if (wanted.length === 0) return null;
  return (
    Object.keys(stopPricing).find((key) => wanted.includes(key.toLowerCase())) ?? null
  );
}

/** What one stop costs this class, per instalment. Empty means unpriced. */
export function classPricingFor(
  pricing: StopInstallmentPricing,
  stopId: string,
  classKeys: (string | null | undefined)[],
): Record<string, number> {
  const stopPricing = pricing[stopId] ?? {};
  const key = matchClassKey(stopPricing, classKeys);
  if (!key) return {};
  const row = stopPricing[key] ?? {};
  const out: Record<string, number> = {};
  for (const [instKey, amount] of Object.entries(row)) {
    if (typeof amount === 'number' && amount > 0) out[instKey] = amount;
  }
  return out;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a pricing key could name an instalment, or is a caption. */
export function isRealInstalmentKey(key: string): boolean {
  return UUID_RE.test(key);
}

/**
 * The part of a stop's fares that can be billed: those priced against an
 * instalment that exists in Fees → Fee Schedules.
 *
 * ── Why a fare on anything else is not charged ─────────────────────────────
 * Transport is billed in the school's own instalments — the ones its fee
 * schedules define and Transport → Fee Settings maps to each class — and
 * nowhere else. A fare keyed by a caption (`t-inst-1`, from the sample
 * schedules the settings screen used to invent for a school with none) or by
 * an instalment that has since been deleted has no due date, no period and no
 * place on a receipt. It used to be billed anyway, as one undated "year" line
 * the counter could settle but no instalment ever named; now it is reported,
 * stop by stop, and the school re-prices it against a real instalment.
 */
export function billablePrices(
  prices: Record<string, number>,
  instalments: Map<string, ScheduleInstalment>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, amount] of Object.entries(prices)) {
    if (instalments.has(key)) out[key] = amount;
  }
  return out;
}

/**
 * The year's instalments, in the one order everything else counts in.
 *
 * Built from the union of instalments priced across every stop this child has
 * ridden from, so that a hand-over between two stops priced against the same
 * schedule lands on the same rung of the same ladder. Only real instalments
 * are here — see `billablePrices` — sorted by their place in the schedule.
 */
function instalmentOrder(
  keys: string[],
  instalments: Map<string, ScheduleInstalment>,
): TransportBillingResult['order'] {
  const real: TransportBillingResult['order'] = [];

  for (const key of keys) {
    const row = instalments.get(key);
    if (!row) continue;
    real.push({
      key,
      instalmentId: row.id,
      name: row.name,
      seq: row.seq,
      dueOn: row.due_end_date,
    });
  }

  real.sort((a, b) => a.seq - b.seq);
  return real.map((row, index) => ({ ...row, seq: index + 1 }));
}

/** The sentence for a stop whose fares name no instalment of a fee schedule. */
function unscheduledProblem(stopName: string | null): string {
  return `${stopName ?? 'A transport stop'} is priced against instalments that are not in Fees → Fee Schedules, so those fares are not charged. Re-price it under Transport → Fee.`;
}

/**
 * Where an assignment's fare starts, before money is taken into account.
 *
 * The office's own choice first; the date only when there is nothing stored,
 * which is every row written before 0291. "The first instalment still open on
 * the day the child boards" is the reading a bursar would give: a child put on
 * the bus on 20 July is charged from the quarter that 20 July falls in, not
 * from April.
 */
function chosenBoundary(
  assignment: AssignmentForBilling,
  order: TransportBillingResult['order'],
  instalments: Map<string, ScheduleInstalment>,
): number {
  const chosen = assignment.fee_effective_installment_id;
  if (chosen) {
    const index = order.findIndex((row) => row.instalmentId === chosen || row.key === chosen);
    if (index >= 0) return index;
  }

  for (let index = 0; index < order.length; index += 1) {
    const row = instalments.get(order[index].key);
    const closesOn = row?.due_end_date ?? null;
    if (!closesOn || closesOn >= assignment.starts_on) return index;
  }

  // Every instalment closed before the child boarded. Nothing left to charge.
  return order.length;
}

/** The last instalment a ride that has ENDED and has no successor reaches. */
function terminalBoundary(
  assignment: AssignmentForBilling,
  order: TransportBillingResult['order'],
  instalments: Map<string, ScheduleInstalment>,
): number {
  if (!assignment.ends_on) return order.length - 1;

  let last = -1;
  for (let index = 0; index < order.length; index += 1) {
    const row = instalments.get(order[index].key);
    if (!row) continue;
    const opensOn = row.due_start_date ?? row.due_end_date;
    if (!opensOn || opensOn <= assignment.ends_on) last = index;
  }
  return last;
}

/**
 * Split a child's transport history into non-overlapping runs of instalments.
 *
 * The whole point of the module. See the file header for the three rules.
 */
export function resolveTransportBilling(
  input: ResolveTransportBillingInput,
): TransportBillingResult {
  const { assignments, stops, pricing, classKeys, instalments, today } = input;
  const paidByLine = input.paidByLine ?? new Map<string, number>();
  const problems: string[] = [];

  const stopById = new Map(stops.map((stop) => [stop.id, stop]));

  const sorted = [...assignments].sort((a, b) => {
    if (a.starts_on !== b.starts_on) return a.starts_on < b.starts_on ? -1 : 1;
    return (a.created_at ?? '').localeCompare(b.created_at ?? '');
  });

  /*
   * What each stop charges this class — everything priced, and the part of it
   * that names a real instalment. Only the second is billed; the difference is
   * said out loud, once per stop (see `billablePrices`).
   */
  const pricedFor = (stopId: string) => classPricingFor(pricing, stopId, classKeys);
  const billableFor = (stopId: string) => billablePrices(pricedFor(stopId), instalments);
  const flagged = new Set<string>();
  const flagUnscheduled = (stopId: string) => {
    if (flagged.has(stopId)) return;
    const priced = Object.keys(pricedFor(stopId)).length;
    if (priced === 0 || Object.keys(billableFor(stopId)).length === priced) return;
    flagged.add(stopId);
    const sentence = unscheduledProblem(stopById.get(stopId)?.name ?? null);
    if (!problems.includes(sentence)) problems.push(sentence);
  };

  // Every real instalment priced for this class on any stop the child rides.
  const keys: string[] = [];
  for (const assignment of sorted) {
    for (const key of Object.keys(billableFor(assignment.stop_id))) {
      if (!keys.includes(key)) keys.push(key);
    }
  }
  const order = instalmentOrder(keys, instalments);

  if (sorted.length === 0 || order.length === 0) {
    for (const assignment of sorted) {
      const stop = stopById.get(assignment.stop_id);
      if (!stop?.fee_type_id) {
        problems.push(
          `${stop?.name ?? 'A transport stop'} has no fee head attached, so its fare cannot be billed. Attach one under Transport → Stops.`,
        );
      } else if (Object.keys(pricedFor(assignment.stop_id)).length === 0) {
        problems.push(
          `${stop.name ?? 'A transport stop'} has no fare set for this class, so nothing is being charged for it. Price it under Transport → Fees.`,
        );
      } else {
        flagUnscheduled(assignment.stop_id);
      }
    }
    return { segments: [], problems, order };
  }

  const boundaries = sorted.map((assignment) => chosenBoundary(assignment, order, instalments));

  /*
   * Rule 3 — a boundary may not reach back over money already taken.
   *
   * Walked forwards, so that pushing one boundary past a settled quarter also
   * pushes every later one: three re-assignments in a year must still hand
   * over in the order they happened.
   */
  for (let index = 0; index < sorted.length; index += 1) {
    if (index > 0 && boundaries[index] < boundaries[index - 1]) {
      boundaries[index] = boundaries[index - 1];
    }
    if (index === 0) continue;

    const previous = sorted[index - 1];
    const previousHead = stopById.get(previous.stop_id)?.fee_type_id;
    if (!previousHead) continue;

    // Anything settled under the outgoing head at or after the proposed
    // boundary stays with it, and the boundary moves past it.
    for (let position = boundaries[index]; position < order.length; position += 1) {
      const row = order[position];
      const settled = paidByLine.get(`${previousHead}:${row.instalmentId}`) ?? 0;
      if (settled > 0) boundaries[index] = position + 1;
      else break;
    }
  }

  const segments: TransportFeeSegment[] = [];

  for (let index = 0; index < sorted.length; index += 1) {
    const assignment = sorted[index];
    const stop = stopById.get(assignment.stop_id);

    if (!stop?.fee_type_id) {
      problems.push(
        `${stop?.name ?? 'A transport stop'} has no fee head attached, so its fare cannot be billed. Attach one under Transport → Stops.`,
      );
      continue;
    }

    const from = boundaries[index];
    const to =
      index + 1 < sorted.length
        ? boundaries[index + 1] - 1
        : terminalBoundary(assignment, order, instalments);

    if (Object.keys(pricedFor(assignment.stop_id)).length === 0) {
      problems.push(
        `${stop.name ?? 'A transport stop'} has no fare set for this class, so nothing is being charged for it. Price it under Transport → Fees.`,
      );
      continue;
    }
    flagUnscheduled(assignment.stop_id);
    const prices = billableFor(assignment.stop_id);

    const lines: TransportFeeLine[] = [];
    for (let position = from; position <= to && position < order.length; position += 1) {
      const row = order[position];
      const amount = prices[row.key] ?? 0;
      if (amount <= 0) continue;
      lines.push({
        instalmentKey: row.key,
        instalmentId: row.instalmentId,
        name: row.name,
        seq: row.seq,
        dueOn: row.dueOn ?? assignment.starts_on,
        amount,
        paid: paidByLine.get(`${stop.fee_type_id}:${row.instalmentId}`) ?? 0,
      });
    }

    if (lines.length === 0) continue;

    segments.push({
      assignmentId: assignment.id,
      stopId: assignment.stop_id,
      stopName: stop.name ?? 'Stop',
      feeTypeId: stop.fee_type_id,
      startsOn: assignment.starts_on,
      endsOn: assignment.ends_on,
      isCurrent: !assignment.ends_on || assignment.ends_on >= today,
      lines,
      total: lines.reduce((sum, line) => sum + line.amount, 0),
    });
  }

  return { segments, problems, order };
}
