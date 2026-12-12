import 'server-only';

import { cache } from 'react';

import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { confirmOpenOrdersFor } from '@/lib/payments/confirm';
import { displayFeeColour, tileInitials } from '@/features/fees/colour';
import { headDisplayNames } from '@/features/fees/head-grouping';
import type { GlobalSettings } from '@/features/fees/fee-policy';
import type { FeeColour } from '@/types/database';
import {
  groupCardHeads,
  loadStudentFeeCard,
  type StudentFeeCard,
} from '@/features/fees/student-fee-data';
import { requireParentPage } from '@/lib/auth/parent-session';
import { schoolToday } from '@/lib/school-time';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * What a family's receipts actually paid FOR, head by head.
 *
 * ── Why the portal could not say ───────────────────────────────────────────
 * A receipt row on `/parent/fees` carried a number, a date and a mode, and for
 * the question a parent asks about it — "what was this ₹4,500 for?" — it
 * carried `fee_for`, a single free-text line the clerk chose. The lines that
 * answer it properly live in `fee_receipt_allocations`, joined to the school's
 * own head names in `fee_types`, and a guardian's RLS reaches neither: both went
 * in under `apply_tenant_rls(…, 'fees')`, a STAFF page key. Read on the
 * family's own session they come back empty, which is why the receipt PDF has
 * always been produced with elevation too.
 *
 * ── The elevation contract ─────────────────────────────────────────────────
 * The same one `renderMyChildsReceipt` signs, and discharged in the same order:
 *
 *   1. The caller's own session decides who they are and whether the school
 *      shows them fees at all (`requireParentPage('parent_fees')`).
 *   2. The child must be one of `session.children`, which is built from
 *      `guardian_students` and nothing a browser can influence. A student id
 *      that is not theirs returns an empty map — the same answer as a child
 *      with no receipts, so this cannot be used to discover which ids are real.
 *   3. Only then does the admin client read, and it reads FILTERED BY that
 *      student and that school rather than by a list of ids handed in. There is
 *      no receipt id parameter precisely so there is no id to smuggle.
 *
 * Voided receipts are excluded — `deleted_at` is how a school withdraws one,
 * and `!inner` on the embed is what makes that filterable at all: an outer join
 * lets a cancelled receipt's lines through with a null parent, and those are
 * exactly the rows that must not be shown as paid.
 *
 * ── Why the names go through `headDisplayNames` ────────────────────────────
 * Because the paper does. Heads sharing a label collapse onto one line on the
 * receipt (0288) and are named by the label rather than by a member (0542), and
 * a portal that listed the two heads separately — or under a different word —
 * would be showing a family a breakdown that does not match the document in
 * their hand, which is the one thing this screen exists to avoid.
 */
export interface PaidHeadLine {
  /** The word the receipt prints this head under — its label, or its own name. */
  head: string;
  /** The instalment it settled, where the line names one. */
  installment: string | null;
  amount: number;
}

export async function loadMyChildsPaidHeads(
  studentId: string,
): Promise<Map<string, PaidHeadLine[]>> {
  const session = await requireParentPage('parent_fees');
  const byReceipt = new Map<string, PaidHeadLine[]>();

  if (!session.children.some((child) => child.id === studentId)) return byReceipt;

  const admin = createAdminClient();

  const { data } = await admin
    .from('fee_receipt_allocations')
    .select(
      'receipt_id, fee_type_id, installment_id, amount, fee_receipts!inner(student_id, school_id, deleted_at)',
    )
    .eq('fee_receipts.student_id', studentId)
    .eq('fee_receipts.school_id', session.schoolId)
    .is('fee_receipts.deleted_at', null);

  /* The embed is not in the hand-maintained row types — the same cast
     `collection-lock-data` makes for the same join. */
  const rows = (data ?? []) as unknown as {
    receipt_id: string;
    fee_type_id: string;
    installment_id: string | null;
    amount: number | string;
  }[];

  if (rows.length === 0) return byReceipt;

  const typeIds = [...new Set(rows.map((row) => row.fee_type_id))];
  const instIds = [
    ...new Set(rows.map((row) => row.installment_id).filter(Boolean)),
  ] as string[];

  const [{ data: types }, { data: instalments }] = await Promise.all([
    admin.from('fee_types').select('id, name, label, sort_order').in('id', typeIds),
    instIds.length > 0
      ? admin.from('fee_schedule_installments').select('id, name').in('id', instIds)
      : Promise.resolve({ data: null }),
  ]);

  const names = headDisplayNames(
    (types ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      label: row.label,
      sortOrder: row.sort_order,
    })),
  );
  const instName = new Map((instalments ?? []).map((row) => [row.id, row.name] as const));

  for (const row of rows) {
    // A head whose row has since been deleted still settled money, and a line
    // reading "b3f1a2… ₹500" is worse than one that says nothing — the receipt
    // printer makes the same call.
    const head = names.get(row.fee_type_id) ?? 'School fees';
    const installment = row.installment_id ? (instName.get(row.installment_id) ?? null) : null;

    const bag = byReceipt.get(row.receipt_id) ?? [];
    /* Two allocations that print under one name are ONE line here, for the
       same reason they are one line on the paper. */
    const held = bag.find((line) => line.head === head && line.installment === installment);
    if (held) held.amount += Number(row.amount) || 0;
    else bag.push({ head, installment, amount: Number(row.amount) || 0 });
    byReceipt.set(row.receipt_id, bag);
  }

  return byReceipt;
}

/* -------------------------------------------------------------------------- */
/* What the year costs, and what of it is payable today                       */
/* -------------------------------------------------------------------------- */

/**
 * The fee card, as a family may see it.
 *
 * ── Why the portal needed this at all ──────────────────────────────────────
 * `/parent/fees` showed two registers a guardian's RLS can actually read — the
 * challans the office raised, and the receipts it issued — and deliberately
 * computed no balance from them. That is still the right call for those two
 * lists, and it left the page unable to answer the question every parent opens
 * it with, in two ways that were each worse than the other:
 *
 *  * a child can owe a great deal with NEITHER register carrying a row, because
 *    a fee card is a price list and a challan is a demand somebody chose to
 *    raise. Measured on a child carrying ₹18,000 with the first instalment
 *    already overdue, who was told there was nothing on the account;
 *  * and the reverse, which is what the Pay button kept walking into: an open
 *    challan on the page, nothing payable on the card, and a family who tapped
 *    Pay and were told "There is nothing outstanding to pay." The page and the
 *    action were reading two different books.
 *
 * The card is the book the money comes out of — `raisePaymentOrder` charges
 * from it, the counter allocates from it, and the challan was printed from it.
 * So the page reads it too, and the figure on the button is now the figure the
 * order will be raised for.
 *
 * Heads are grouped for display exactly as the paper groups them (0288), so the
 * names a family reads here are the names on the slip in their hand.
 */
export interface ParentCardLine {
  name: string;
  dueOn: string | null;
  payable: number;
  paid: number;
  due: number;
  /**
   * What the school took off this line, and under what name.
   *
   * Carried to the family because it is the half of a fee card a parent is
   * least likely to be told about and most likely to be grateful for. A
   * concession that only ever appears as a smaller number is a concession the
   * school gets no credit for and a family cannot check — and "why is my bill
   * different from my neighbour's" is a question the office answers by hand
   * for want of this line.
   */
  discount: number;
  /** The concessions that reached this line, by name. Empty for most lines. */
  applied: string[];
  /**
   * What the school's fine rules have added on this line TODAY.
   *
   * ── Why the family is told, and why it is not in `due` ───────────────────
   * The staff card has computed this all along and printed it per line, per
   * head and as a card total; the family's projection carried no fine field at
   * all. So a parent at a fine-charging school tapped "Pay the whole year —
   * ₹28,550", was charged exactly that, was receipted — and still owed a
   * penalty the clerk's screen had been showing the whole time. Being charged
   * a fee nobody ever mentioned is the version of this that reaches the
   * office as a complaint.
   *
   * It stays OUT of `due` and out of everything the Pay button charges,
   * because a gateway order carries fee lines and the webhook that turns one
   * into a receipt allocates them against instalments — it has nowhere to put
   * `fine_amount`, which is a column on the receipt and not on an allocation.
   * The counter collects fines (`counter-data.ts`), the online path does not,
   * and quietly adding it to the amount would produce a receipt whose
   * allocations do not add up to the money taken. So the screens SAY it, name
   * where it is paid, and leave the arithmetic alone.
   *
   * Computed, never stored: it grows with every day the line stays open.
   */
  lateFee: number;
}

export interface ParentCardHead {
  /** The name the school created the head under, as its documents print it. */
  name: string;
  /**
   * The head's own hue and its two-letter tile, carried from the fee card.
   *
   * The SAME colour the staff fee grid paints this head in — `displayFeeColour`
   * derives it from the name where the school never picked one, so the two
   * screens cannot drift. Colour is doing real work here rather than
   * decorating: a family scanning six heads finds the orange one long before
   * they finish reading "Examination Fee".
   */
  colour: FeeColour;
  initials: string;
  payable: number;
  paid: number;
  due: number;
  /** The concession across this head's lines. */
  discount: number;
  /** The fine running on this head's lines today. See `ParentCardLine.lateFee`. */
  lateFee: number;
  /**
   * Whether the school collects this head through the gateway at all.
   *
   * False for a head marked "Shown, pay at the office" on the fee-type form
   * (`payable_online`). Those heads stay ON this card — the family owes the
   * money and has to be able to see it — and are kept out of `plan`, so no
   * button quotes a figure the order would refuse. See `officeOnlyDue`.
   */
  payableOnline: boolean;
  lines: ParentCardLine[];
}

/**
 * Which lines a family has chosen to pay.
 *
 * `pick` carries ids; the other two are computed from the card and carry
 * nothing, so the commonest two payments cannot be made to charge a line the
 * school did not ask for. Even `pick` is validated against a freshly read card
 * — see `checkPicked`.
 */
export type PayScope = 'all' | 'due' | 'pick';

/** One unpaid line, as a family sees it on the picker. */
export interface ParentPayLine {
  /**
   * `${feeTypeId}:${cardLineId}` — ONE head's instalment, uniquely.
   *
   * NOT the card line's own id, which is the schedule instalment's and is
   * therefore shared by every head priced on that schedule: Tuition Quarter 1
   * and Activity Quarter 1 carry the same one. Keying the picker on it ticked
   * three rows per tap, collided as a React key, and made "pay the transport
   * only" unexpressible. `raisePaymentOrder` takes these as `lineKeys`.
   */
  id: string;
  head: string;
  name: string;
  dueOn: string | null;
  amount: number;
  /** Its date has come (or it never had one — an adhoc charge is wanted now). */
  isDue: boolean;
  /** What the school took off this line, so the picker can say so as well. */
  discount: number;
}

export interface ParentPayPlan {
  /** Every unpaid line on the card — the whole year. */
  all: { amount: number; count: number; ids: string[] };
  /** Only the lines whose date has arrived. What the school is asking for now. */
  due: { amount: number; count: number; ids: string[] };
  /** When money is next wanted, for a card with nothing due yet. */
  nextDueOn: string | null;
  /** Unpaid lines already past their date. */
  overdue: number;
  /**
   * Every unpaid line, oldest first — the picker's rows.
   *
   * Ordered by date with the undated first, because an undated line is an
   * adhoc charge the school raised today and is wanted now. The order is what
   * the ordering rule reads, so it is computed once here rather than in the
   * screen and again in the action.
   */
  lines: ParentPayLine[];
  /** The school's two decisions, carried so the screen need not re-read them. */
  choice: GlobalSettings['parent_choice'];
  orderLock: boolean;
}

/** Undated lines sort first: an adhoc charge has no date because it is wanted now. */
const dateKey = (line: { dueOn: string | null }) => line.dueOn ?? '';

/**
 * Is this set of lines payable together, under the school's ordering rule?
 *
 * The rule is by DATE, not by position in a list: everything falling due
 * strictly earlier than a picked line must be picked too. Two heads due on the
 * same day are one tier, so a family may take them together or apart — a
 * strict line-by-line order would have made that needlessly rigid without
 * protecting anything, since paying either one leaves the same date open.
 *
 * Returns the lines that are missing, so the refusal can NAME them. "Pay
 * Quarter 1 first" is a sentence a parent can act on; "invalid selection" is
 * not.
 */
export function missingEarlierLines(
  plan: ParentPayPlan,
  picked: Set<string>,
): ParentPayLine[] {
  const latest = plan.lines
    .filter((line) => picked.has(line.id))
    .reduce<string | null>(
      (held, line) => (held === null || dateKey(line) > held ? dateKey(line) : held),
      null,
    );
  if (latest === null) return [];

  return plan.lines.filter((line) => !picked.has(line.id) && dateKey(line) < latest);
}

export interface ParentFeeCardView {
  heads: ParentCardHead[];
  /**
   * `lateFee` is beside the other four and deliberately not inside `due`:
   * every figure a family is QUOTED comes out of `due`, and the online path
   * cannot collect a fine. See `ParentCardLine.lateFee`.
   */
  totals: { payable: number; paid: number; due: number; discount: number; lateFee: number };
  plan: ParentPayPlan;
  /**
   * What is owed on heads the school collects at the office only.
   *
   * Inside `totals.due` and deliberately outside `plan`: the family owes it,
   * and no button here can take it. Carried as its own figure so the answer
   * band can say "₹8,000, at the school office" rather than printing "All
   * paid" over a card that is nothing of the kind — which is what dropping
   * these lines from the plan alone would have done.
   */
  officeOnlyDue: number;
  sessionName: string | null;
}

/**
 * Split the card into "what is due now" and "the whole year".
 *
 * Pure, and exported, because the PAGE draws the two buttons and the ACTION
 * raises the order — and a parent who is shown "Pay ₹4,500 now" must be charged
 * ₹4,500. Two implementations of this split is two ways for those to disagree,
 * and the disagreement would only ever show up on a gateway screen with the
 * family's card already in their hand.
 *
 * A line with no date counts as due now: an adhoc charge (a broken window, a
 * replacement tie) has no instalment to hang a date on, and the school raising
 * it is asking for it now. The counter reads it the same way.
 *
 * The ids are the CARD's line ids, which is what `raisePaymentOrder` filters
 * on. They are never taken from the browser — the action recomputes this from
 * the card before it charges anything.
 */
export function payPlanFor(
  card: StudentFeeCard,
  today: string,
  policy: Pick<GlobalSettings, 'parent_choice' | 'parent_order_lock'>,
): ParentPayPlan {
  /* The head's name travels with the line, because the picker lists lines and
     "Quarter 2" on its own does not say which fee it is a quarter of. Grouped
     for display exactly as the paper groups it — see `loadMyChildsFeeCard`. */
  const names = headDisplayNames(card.heads);
  const open = card.heads.flatMap((head) =>
    head.instalments
      .filter((line) => line.due > 0)
      .map((line) => ({ ...line, head: names.get(head.id) ?? head.name })),
  );

  const dueNow = open.filter((line) => !line.dueOn || line.dueOn <= today);
  const later = open.filter((line) => line.dueOn && line.dueOn > today);

  const total = (rows: typeof open) =>
    Math.round(rows.reduce((sum, row) => sum + row.due, 0) * 100) / 100;

  return {
    /* `all` and `due` keep the CARD LINE ids, which `raisePaymentOrder` reads
       as instalment ids — "Quarter 1 of everything", which is what both of
       those two questions mean. Only the picker needs a head-by-head address;
       see `ParentPayLine.id`. */
    all: { amount: total(open), count: open.length, ids: open.map((row) => row.id) },
    due: { amount: total(dueNow), count: dueNow.length, ids: dueNow.map((row) => row.id) },
    nextDueOn: later.map((row) => row.dueOn as string).sort()[0] ?? null,
    overdue: open.filter((line) => line.dueOn && line.dueOn < today).length,
    lines: [...open]
      .sort(
        (a, b) =>
          dateKey(a).localeCompare(dateKey(b)) ||
          a.head.localeCompare(b.head) ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      )
      .map((line) => ({
        id: `${line.feeTypeId}:${line.id}`,
        head: line.head,
        name: line.name,
        dueOn: line.dueOn,
        amount: line.due,
        isDue: !line.dueOn || line.dueOn <= today,
        discount: line.discount,
      })),
    choice: policy.parent_choice,
    orderLock: policy.parent_order_lock,
  };
}

/**
 * This family's card, or null when the child is not theirs.
 *
 * The elevation contract is the one documented at the top of this file, and the
 * `elevated` flag handed to `loadStudentFeeCard` carries the same obligation:
 * passing it asserts that whose child this is has already been checked. The
 * `find` above it is that check, which is why the two sit together.
 *
 * ── Why it is `cache()`d ───────────────────────────────────────────────────
 * This is the most expensive read in the portal: `loadStudentFeeCard` is some
 * forty table reads — the roll, the lineage, receipts, refunds, two allocation
 * passes, waivers, the transport assignment with its stops and slabs, optional
 * fees, adhoc charges, three looks at `fee_types` — and it cannot be put in the
 * Data Cache, because it is one child's money and must stay behind that child's
 * own authorisation.
 *
 * Since `/parent/fees` became an options menu and five pages, more than one
 * component on a single page wants it: the answer band states the figure and
 * the Pay button charges from it. `cache()` makes that ONE round trip per
 * request. It deliberately does not span a navigation — walking the menu to
 * "Pay fees" reads it twice, which is the honest cost of the split and far
 * cheaper than the four pages that no longer touch it at all.
 */
export const loadMyChildsFeeCard = cache(async (
  studentId: string,
): Promise<ParentFeeCardView | null> => {
  const session = await requireParentPage('parent_fees');
  if (!session.children.some((child) => child.id === studentId)) return null;

  /*
   * Settle anything the family has already paid before showing what is owed.
   * The webhook is the normal path, but a parent who paid must not see the
   * fee as pending because it was late, missing or switched off — see
   * `lib/payments/confirm.ts`. Bounded there to recent open orders; a failure
   * here only means the card shows what the book says, as it did before.
   */
  await confirmOpenOrdersFor(studentId).catch(() => []);

  /* The card and the school's two portal decisions together — the plan below
     cannot be built without both, and asking for them in sequence would cost a
     round trip on a page that already collapsed its reads into one wave. */
  const [card, policy, flags] = await Promise.all([
    loadStudentFeeCard(studentId, { elevated: true }),
    /* Elevated for the same reason `payMyChildsFees` reads it elevated: a
       guardian holds no grant on `fee_settings`, and an unelevated read comes
       back empty and hands out DEFAULTS — which would quietly let a family
       pick lines at a school that never allowed it. */
    loadFeePolicy(session.schoolId, { elevated: true }),
    /**
     * The school's two decisions ABOUT THIS SCREEN, per head.
     *
     * ── What the flags promised and nothing delivered ────────────────────
     * The fee-type form states the consequence to the school in words —
     * "Hidden from parents" / "Shown, payable online" / "Shown, pay at the
     * office" — and until now every reader of those two columns was the form
     * itself and one CSV column. This loader kept every head with a payable,
     * so a staff-welfare head or a refundable deposit the school marked
     * hidden was listed here, counted in the "₹X for the year" the family was
     * quoted, and charged by the Pay button.
     *
     * Elevated like everything else on this page: `fee_types` is behind a
     * staff page key, so the family's own session reads nothing from it.
     * Scoped to their school, and read by school rather than by head id
     * because the card's heads are a handful out of a list of twenty.
     */
    createAdminClient()
      .from('fee_types')
      .select('id, show_in_parent_portal, payable_online')
      .eq('school_id', session.schoolId),
  ]);
  if (!card) return null;

  const hidden = new Set(
    (flags.data ?? [])
      .filter((row) => row.show_in_parent_portal === false)
      .map((row) => row.id),
  );
  const officeOnly = new Set(
    (flags.data ?? []).filter((row) => row.payable_online === false).map((row) => row.id),
  );

  /* A hidden head is not on this card at all — not in the lines, not in the
     totals, not in the plan, and `raisePaymentOrder` drops it a second time so
     a POST cannot reach it either.
     Including one the family has already PAID: hiding the charge and keeping
     the paid figure would leave a head-less rupee in the year total that
     nothing on the page accounts for. The receipt itself still names it on
     the payments page, which is the document the family holds. */
  const visible = card.heads.filter((head) => !hidden.has(head.id));

  /**
   * Which display LABELS are office-only.
   *
   * Grouped heads are merged by label (0288) and a merged head carries the
   * first contributor's id, so the flag cannot be read off the grouped row. It
   * is resolved here, from the ungrouped heads, under the same display name
   * `groupCardHeads` will give them — and a label whose members disagree
   * counts as office-only, which is the safe direction: never offer to collect
   * online what the school has excluded from the gateway.
   */
  const labels = headDisplayNames(visible);
  const officeOnlyLabel = new Set<string>();
  for (const head of visible) {
    if (officeOnly.has(head.id)) officeOnlyLabel.add(labels.get(head.id) ?? head.name);
  }

  const heads: ParentCardHead[] = groupCardHeads(visible)
    .filter((head) => head.payable > 0 || head.paid > 0)
    .map((head) => ({
      name: head.name,
      colour: displayFeeColour(head.colour, head.name),
      initials: tileInitials(head.code, head.name),
      payable: head.payable,
      paid: head.paid,
      due: head.due,
      discount: head.discount,
      lateFee: head.lateFee,
      payableOnline: !officeOnlyLabel.has(head.name),
      lines: head.instalments
        /* A line the school priced at nothing BECAUSE it waived it still
           belongs on the card — `discount > 0` keeps it, so a full waiver
           reads as "₹0.00, concession ₹7,250" rather than vanishing. */
        .filter((line) => line.payable > 0 || line.paid > 0 || line.discount > 0)
        .map((line) => ({
          name: line.name,
          dueOn: line.dueOn,
          payable: line.payable,
          paid: line.paid,
          due: line.due,
          discount: line.discount,
          applied: line.applied,
          lateFee: line.lateFee,
        })),
    }));

  const sum = (pick: (head: ParentCardHead) => number) =>
    Math.round(heads.reduce((total, head) => total + pick(head), 0) * 100) / 100;

  return {
    heads,
    totals: {
      payable: sum((h) => h.payable),
      paid: sum((h) => h.paid),
      due: sum((h) => h.due),
      discount: sum((h) => h.discount),
      lateFee: sum((h) => h.lateFee),
    },
    /* The plan is built from the heads the gateway may actually take, so every
       figure on a pay control is a figure the order can be raised for. The
       money this leaves out is reported as `officeOnlyDue` rather than
       silently dropped. */
    plan: payPlanFor(
      { ...card, heads: visible.filter((head) => !officeOnly.has(head.id)) },
      schoolToday(),
      policy.global,
    ),
    officeOnlyDue:
      Math.round(
        heads
          .filter((head) => !head.payableOnline)
          .reduce((total, head) => total + head.due, 0) * 100,
      ) / 100,
    sessionName: card.sessionName,
  };
});
