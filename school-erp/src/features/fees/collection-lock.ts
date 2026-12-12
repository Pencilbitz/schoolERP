import { formatCurrency, formatNumber } from '@/lib/format';

/**
 * What money has already been taken against, and therefore what may no longer
 * be changed.
 *
 * ── The rule, in one sentence ──────────────────────────────────────────────
 * Once a single family has paid against something, that something stops being a
 * setting and becomes a record. A price a receipt was written under, a head a
 * receipt was allocated to, an instalment a receipt settled — each of those is
 * now what the school TOLD somebody they owed, and editing it rewrites history
 * rather than the future.
 *
 * ── Why the lock is this narrow ────────────────────────────────────────────
 * It is per class, per fee category and per head — never per screen. A school
 * that has collected one term's tuition from Class V must still be able to
 * price Class VI, price the activity fee, and lay out next term's plan; that is
 * most of their April. Locking a whole price list because one cell of it has
 * been paid would make the module unusable by the second week of the year, and
 * a rule people cannot work under is a rule they route around.
 *
 * ── And it lifts the moment the money goes back ────────────────────────────
 * A lock is held by LIVE receipts and nothing else. Cancel the receipt — or
 * record the cheque as returned, which `bounceReceipt` stamps the same way —
 * and the head it was allocated to is immediately editable again, because the
 * school is no longer holding anything that the price would restate. Nothing
 * has to be unlocked by hand and there is no override: the register is the
 * only thing that decides, which is what stops a lock from ever being older
 * than the fact behind it.
 *
 * That is worth saying in the refusals as well as here. It is the first
 * question anybody hits — "then how do I ever change this?" — and a refusal
 * that leaves it unanswered is what sends somebody looking for a way round.
 *
 * ── Where the sentences live ───────────────────────────────────────────────
 * Here, with the shape — because the same refusal is produced by a server
 * action AND printed in advance by the screen that is about to attempt it. Two
 * copies would drift, and a screen that promises one thing while the server
 * says another is worse than either sentence on its own. This file is pure so
 * both sides can import it; `collection-lock-data.ts` is what reads the
 * receipts.
 */

/** What has been collected against one thing, and by how many people. */
export interface Collected {
  /** Live receipts touching it. A cancelled or bounced one is not money held. */
  receipts: number;
  /** Distinct students who have paid against it — "any one student" is one. */
  students: number;
  /** Fee settled, excluding fine: a penalty settles no instalment. */
  amount: number;
}

export const NOTHING_COLLECTED: Collected = { receipts: 0, students: 0, amount: 0 };

/** The whole test, in one place: one live receipt is enough. */
export function isLocked(collected: Collected | null | undefined): boolean {
  return (collected?.receipts ?? 0) > 0;
}

/**
 * The evidence, never the verdict — "₹12,000 over 3 receipts from 2 students".
 *
 * The figures are what make a refusal checkable. "This is locked" sends a
 * bursar hunting through the day book to find out whether it is true; this
 * tells them what to look for and roughly where.
 */
export function describeCollection(collected: Collected): string {
  // "live" is load-bearing, not decoration: it is the whole reason the figure
  // can differ from what the day book shows, and the hint that cancelling is
  // what moves it.
  const receipts = `${formatNumber(collected.receipts)} live receipt${collected.receipts === 1 ? '' : 's'}`;
  const students =
    collected.students > 0
      ? ` from ${formatNumber(collected.students)} student${collected.students === 1 ? '' : 's'}`
      : '';

  return `${formatCurrency(collected.amount)} over ${receipts}${students}`;
}

/**
 * The way out, said at the end of every refusal.
 *
 * One constant rather than a sentence per message, because it is one fact and
 * a reader who meets it twice in two wordings will wonder which one is true.
 * It goes LAST in each message: the refusal has to say what is wrong before it
 * says what would undo it, or it reads as an invitation to cancel receipts.
 */
const RELEASED_BY_CANCELLING =
  'If the payment was taken in error, cancelling the receipt releases this — a cancelled or ' +
  'bounced receipt holds nothing locked.';

/**
 * Why a price cannot be touched, and — the half that matters — what to do
 * instead.
 *
 * A refusal that only refuses leaves somebody with a real problem and no route
 * through it, which is how a school ends up editing the database. The route is
 * an adhoc charge or a refund against the student: both leave the bill that was
 * issued standing, which is the whole point.
 */
export function priceLockedMessage(
  headName: string,
  className: string,
  categoryName: string,
  collected: Collected,
): string {
  return (
    `${headName} has already been collected in ${className} · ${categoryName} — ` +
    `${describeCollection(collected)}. Its price and its instalments are fixed for this session: ` +
    `changing them would restate what those families were told they owed after they had paid it. ` +
    `Other classes, other categories and every head nobody has paid against are still open. ` +
    `To charge a different figure, raise an adhoc charge or a refund against the student rather ` +
    `than editing the price list they were billed from. ${RELEASED_BY_CANCELLING}`
  );
}

/** Why an instalment cannot be dropped from a plan. */
export function installmentLockedMessage(name: string, collected: Collected): string {
  return (
    `“${name}” has already been collected — ${describeCollection(collected)}. An instalment that ` +
    `receipts point at cannot be removed: the money would still be on the books with nothing ` +
    `left to say what it settled. Instalments nobody has paid against can still be added, ` +
    `renamed and removed on this plan. ${RELEASED_BY_CANCELLING}`
  );
}

/** Why a class cannot be taken off a head's or a category's map. */
export function classLockedMessage(
  subject: string,
  className: string,
  collected: Collected,
): string {
  return (
    `${className} cannot be unticked: ${describeCollection(collected)} has already been collected ` +
    `there under ${subject}. Removing the class would take the price list away from families who ` +
    `have already paid from it, leaving their receipts pointing at a charge this school no longer ` +
    `makes. Classes nobody has paid from can still be ticked and unticked. ${RELEASED_BY_CANCELLING}`
  );
}

/**
 * Why a fee category cannot be dropped from a head's map.
 *
 * Its own sentence rather than the class one reworded, because the mechanism is
 * the opposite way round and saying it wrongly would teach the reader the wrong
 * model: the class map SELECTS, and the category map NARROWS. Ticking three
 * categories does not add them, it excludes the rest — which is how a category
 * that has already paid gets cut off by an edit that looks like it only added
 * two others.
 */
export function categoryLockedMessage(
  subject: string,
  categoryName: string,
  collected: Collected,
): string {
  return (
    `${categoryName} cannot be left out: ${describeCollection(collected)} has already been ` +
    `collected under ${subject} from students in it. Ticking any category narrows this head to ` +
    `the ones ticked, so leaving this one out stops charging families who have already paid — ` +
    `their receipts would point at a head their category is no longer billed for. Tick it as ` +
    `well, or tick none at all, which charges every category. ${RELEASED_BY_CANCELLING}`
  );
}

/** Why what a head fundamentally IS can no longer be changed. */
export function headSettledMessage(field: string, collected: Collected): string {
  return (
    `${field} cannot be changed once this head has been collected — ${describeCollection(collected)} ` +
    `has been taken under it. It decides how the head is billed and how the money is reported, and ` +
    `the receipts already written assumed today's answer. Retire this head and set up its ` +
    `replacement if the school genuinely charges something different now; everything else on this ` +
    `form is still editable. ${RELEASED_BY_CANCELLING}`
  );
}
