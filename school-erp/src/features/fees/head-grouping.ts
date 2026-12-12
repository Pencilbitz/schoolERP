/**
 * Heads that print as one line — `fee_types.label`, finally doing its job.
 *
 * ── What the label was, and what it is now ─────────────────────────────────
 * The fee-type editor used to ask for a label and call it "the short internal
 * word this head is grouped and reported by". Nothing grouped or reported by it:
 * the column was written on create and read by no screen, no document and no
 * report in the product.
 *
 * 0288 gave it the first half of a job. A school splits one charge across
 * several heads for its own bookkeeping — "Tuition Fee" and "Composite Fee" both
 * landing in tuition, because the ledger wants them apart — and then has to hand
 * a parent a receipt itemising a split the family neither asked for nor can read.
 * Giving those heads one label collapses them into a single line on the paper.
 *
 * ── The second half: the label is the WORD, not just the key (0542) ────────
 * 0288 collapsed the line and then headed it with one MEMBER'S real name, on the
 * reasoning that the label was an internal word a family had never seen. The
 * school that sets the labels asked for the opposite, and they were right: a
 * line merging "Tuition Fee" and "Composite Fee" headed "Tuition Fee" reads as
 * though the composite half were missing and the tuition overstated. The label
 * is the only word in the school's vocabulary that describes the whole line.
 *
 * So the label prints — on the receipt, the challan, the fee card and the parent
 * portal alike. One rule and one function, because a challan and the receipt
 * that settles it are read side by side, and two functions differing only in
 * which word they choose is exactly the drift this module exists to prevent.
 *
 * It follows that a label is now something a PARENT reads, and the fee-type
 * editor says so — see the `label` field in `fee-type-form.tsx`. A school that
 * has typed `tuition` into it will see `tuition` on paper; nothing here
 * capitalises or otherwise rewrites a school's own word, because "PTA fund"
 * would come back as "Pta Fund" and a document is not the place to guess.
 *
 * ── What it deliberately does NOT do ──────────────────────────────────────
 * It does not merge the heads. Money is still allocated per `fee_type_id`,
 * every receipt allocation still names the head it settled, and the ledger,
 * the daybook and every report see exactly what they saw before. Grouping is a
 * presentation rule applied at the last moment, on the way to a document — so a
 * school can change a label, or clear it, without a single stored figure
 * moving.
 */

export interface LabelledHead {
  id: string;
  name: string;
  /** The grouping word. Blank or null means "this head prints alone". */
  label?: string | null;
  /** The school's own ordering of its heads — the tie-break for the group's name. */
  sortOrder?: number | null;
}

/**
 * The key two heads must share to print as one line.
 *
 * Case and surrounding space are ignored, because a school typing `Tuition`
 * into one head and `tuition` into another has said the same thing and would
 * never guess otherwise from a receipt that split them anyway.
 *
 * A head with no label keys on its own id, so it can never join a group — the
 * empty string is not a label everybody shares, and treating it as one would
 * collapse an unlabelled school's entire receipt into a single line.
 */
export function headGroupKey(head: Pick<LabelledHead, 'id' | 'label'>): string {
  const label = head.label?.trim().toLowerCase();
  return label ? `label:${label}` : `head:${head.id}`;
}

/**
 * The name each head prints under, keyed by id.
 *
 * The LABEL where the head has one, and the head's own name where it has not —
 * there being no other word available, and the empty string not being a name
 * every unlabelled head shares. A school that sets no labels therefore gets
 * exactly the documents it got before 0542.
 *
 * ── Why the spelling is one member's rather than the first seen ────────────
 * `Tuition` on one head and `tuition` on another are one group (see
 * `headGroupKey`, which ignores case), so a group can hold two spellings of its
 * own label and has to choose between them. It chooses by a fixed rule — lowest
 * `sort_order`, then name, then id — and NOT by, say, whichever head
 * contributed the most money. A receipt is read against the challan it settles
 * and against last term's receipt, and a word that followed the larger amount
 * would print differently on each of them for the same two heads.
 *
 * Heads that are alone in their group are in the map too, so a caller can read
 * every name off this map without asking whether grouping applied.
 */
export function headDisplayNames(heads: LabelledHead[]): Map<string, string> {
  const groups = new Map<string, LabelledHead[]>();
  for (const head of heads) {
    const key = headGroupKey(head);
    const held = groups.get(key);
    if (held) held.push(head);
    else groups.set(key, [head]);
  }

  const names = new Map<string, string>();
  for (const members of groups.values()) {
    const winner = [...members].sort(
      (a, b) =>
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )[0];
    /*
     * The winner's LABEL, falling back to the winner's name. Trimmed, because
     * `headGroupKey` trims when it decides the group and a label of `Tuition `
     * must not print with the space a school did not mean to type.
     */
    const label = winner.label?.trim();
    for (const member of members) names.set(member.id, label || winner.name);
  }

  return names;
}

/**
 * Fold a list onto itself by key, keeping the order the first of each key
 * arrived in.
 *
 * First-appearance order rather than re-sorting, because the lists this runs
 * over are already in an order somebody chose — the school's head order on a
 * card, the instalment order on a challan — and a merge is not the place to
 * overrule it.
 */
export function mergeInOrder<T>(
  items: T[],
  keyOf: (item: T) => string,
  combine: (held: T, next: T) => T,
): T[] {
  const order: string[] = [];
  const held = new Map<string, T>();

  for (const item of items) {
    const key = keyOf(item);
    const seen = held.get(key);
    if (seen === undefined) {
      order.push(key);
      held.set(key, item);
    } else {
      held.set(key, combine(seen, item));
    }
  }

  return order.map((key) => held.get(key) as T);
}

/**
 * The rate two merged lines can honestly print, or none.
 *
 * Two heads under one label may be taxed differently — one exempt, one at 18% —
 * and the merged line has no single rate. Printing either would be a false
 * statement about half the money in it, so the rate is withheld and only the
 * amount prints. It is the same rule `receipt-print` already applies to a
 * receipt settling heads at two rates, kept in one place so the line and the
 * footer cannot disagree.
 */
export function sharedRate(held: number | undefined, next: number | undefined): number {
  const a = held ?? 0;
  const b = next ?? 0;
  return a === b ? a : 0;
}
