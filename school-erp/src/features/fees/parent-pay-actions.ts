'use server';

import { fail, ok, type ActionResult } from '@/lib/actions/result';
import {
  loadMyChildsFeeCard,
  missingEarlierLines,
  type PayScope,
} from '@/features/fees/parent-fee-detail';
import { raisePaymentOrder, schoolTakesOnlinePayments } from '@/features/fees/payment-order';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createAdminClient } from '@/lib/supabase/server';

/** A payment page the same parent opened this recently is reused, not replaced. */
const REUSE_WINDOW_MS = 60_000;
/** How many orders one child may have raised within `PAY_WINDOW_MS`. */
const MAX_ORDERS_IN_WINDOW = 6;
const PAY_WINDOW_MS = 15 * 60_000;

/**
 * The family's own way to pay, from `/parent/fees`.
 *
 * ── Why this exists at all ─────────────────────────────────────────────────
 * The gateway module has always been able to take a family's money, but only
 * the counter could ask for it: a clerk raised a link and sent it by SMS. So a
 * parent looking at "CHL0002 · ₹1,200.00 · Due" in the portal had a screen that
 * named the debt and offered nothing to do about it, and the only route to
 * paying it was to ring the office and ask them to send a message. This is the
 * same order, raised by the person who owes it.
 *
 * ── Why it is a separate module and not another export in `actions.ts` ─────
 * `features/fees/actions.ts` is a very large `'use server'` file, and every
 * export in one is a public endpoint the client bundle can reference. A portal
 * page pulling it in to reach one function widens both the bundle and the
 * surface. This file has exactly one endpoint, and its whole body is the
 * authorisation that endpoint needs.
 *
 * ── The authorisation, which is the entire point ───────────────────────────
 * `raisePaymentOrder` trusts its caller — it has to, because it reads the fee
 * card with the admin client and a guardian's own RLS cannot see a price list.
 * So the check has to be complete here, and it is deliberately the narrowest
 * one available: not "is this a parent", but "is this student one of the
 * children THIS login is linked to", taken from the portal session, which is
 * built from `guardian_students` and nothing the browser can influence.
 *
 * A student id posted by hand for another family's child fails that test and
 * gets the same refusal as a child who has left. There is no id in the request
 * that widens what this can charge: the amount is computed from the school's
 * own card, never taken from the caller — the same rule the counter follows.
 *
 * ── The three things a family can pay ──────────────────────────────────────
 * `scope` is a WORD: `'due'` for what the school is asking for today, `'all'`
 * for the rest of the year as well, `'pick'` for the lines the family ticked.
 * Which lines the first two come to is worked out here, from the card, by the
 * same `payPlanFor` the page drew its buttons with — so "Pay ₹4,500 now"
 * charges ₹4,500. A browser that posts an unknown word gets `'all'`, which is
 * the safe way to be wrong about an enum: it can only offer to pay MORE of
 * what is genuinely owed, never something that is not.
 *
 * ── Why `'pick'` is the only one carrying ids, and what that costs ─────────
 * It has to: the family chose. So every id is checked against a card read in
 * THIS request —
 *
 *   * the school must actually allow picking (`parent_choice`), because a
 *     control the portal never drew is not an authorisation. A school that
 *     turned picking off after a parent left the page open must not be charged
 *     against;
 *   * every id must be an open line on this child's own card. Ids that are not
 *     are dropped rather than argued with, and if nothing survives the payment
 *     is refused;
 *   * and the ordering rule, where the school keeps it, is applied to what
 *     survived — with the earlier instalments NAMED, because "pay Quarter 1
 *     first" is a sentence a parent can act on.
 *
 * The amount is still never taken from the caller. It is summed from the card's
 * own figures for the lines that passed, the same way the counter does it.
 */
export async function payMyChildsFees(
  studentId: string,
  /** `'due'` — the instalments whose date has come. `'all'` — the year. `'pick'` — `lineIds`. */
  scope: PayScope = 'all',
  /** The lines the family ticked. Read only for `'pick'`, and validated. */
  lineIds: string[] = [],
): Promise<ActionResult<{ orderId: string; amount: number; convenienceFee: number }>> {
  /*
   * `parent_fees` at VIEW, deliberately — not at edit.
   *
   * `edit` looks like the safer gate and is in fact a dead one: the portal's
   * permission catalogue offers `parent_fees` only `['view', 'print']`, so no
   * school can tick edit and `parentCan(..., 'edit')` is false for every real
   * parent that ever signs in. Gating on it did not make this cautious, it made
   * it unreachable — the first click bounced to `/parent?denied=parent_fees`.
   *
   * Two conditions actually decide this, and neither is a new checkbox:
   * whether the school shows this family their fees at all, and whether the
   * school takes money online. Both are checked here.
   */
  const session = await requireParentPage('parent_fees');

  const child = session.children.find((row) => row.id === studentId);
  if (!child) {
    return fail('That is not one of your children.');
  }

  /*
   * Not from a year the family is only reading.
   *
   * The portal's year switcher points every page at a different `students`
   * row — last year's enrolment, or next year's — and says so in a banner that
   * promises nothing there can be acted on. Paying is an action. Raising an
   * order against a non-current enrolment would also compute the amount from
   * that year's fee card, which is not the bill the family owes today.
   */
  if (session.isReadOnlyYear) {
    return fail(
      'You are looking at another academic year. Switch back to the current year to pay.',
    );
  }

  /*
   * The school's own switch, checked here and not only where the button is
   * drawn. A hidden control is not an authorisation: this is a server action,
   * addressable by anybody holding a session, and "the page would not have
   * shown it" is not a sentence that survives a POST.
   *
   * `raisePaymentOrder` refuses again further in — once on the gateway flag and
   * once on there being an account that can take the lines. That duplication is
   * intended. This one exists to give the family a sentence they can act on
   * instead of a gateway-shaped error.
   */
  if (!(await schoolTakesOnlinePayments(session.schoolId))) {
    return fail(
      'This school is not taking fee payments online at the moment. Please pay at the school office.',
    );
  }

  /*
   * What is actually payable, asked BEFORE the gateway is involved.
   *
   * `raisePaymentOrder` would work this out for itself and refuse with "There
   * is nothing outstanding to pay." — which is a true sentence and a useless
   * one to a parent looking at an open challan on the page behind it. The two
   * were reading different books: the page totalled the CHALLANS the office
   * raised, the order charges from the CARD, and a challan the office has not
   * closed against a card with nothing left on it put a family on a dead
   * button. Reading the card here means the refusal can say which of the two
   * it is, and the page can offer the right figure in the first place.
   */
  const card = await loadMyChildsFeeCard(studentId);
  if (!card) return fail('That is not one of your children.');

  const plan = card.plan;
  if (plan.all.amount <= 0) {
    return fail(
      'There is nothing left to pay online on this account. If the school office has given you a bill, please pay it at the office.',
    );
  }
  if (scope === 'due' && plan.due.amount <= 0) {
    return fail('Nothing is due yet. You can still choose to pay the whole year.');
  }

  /* What `'pick'` resolves to, checked line by line before anything is raised. */
  let picked: string[] = [];
  if (scope === 'pick') {
    if (plan.choice !== 'select') {
      return fail(
        'This school does not let families choose which instalments to pay. Please use the amounts shown on the page.',
      );
    }

    const open = new Map(plan.lines.map((line) => [line.id, line] as const));
    picked = [...new Set(lineIds)].filter((id) => open.has(id));
    if (picked.length === 0) {
      return fail('Please tick at least one instalment to pay.');
    }

    if (plan.orderLock) {
      const missing = missingEarlierLines(plan, new Set(picked));
      if (missing.length > 0) {
        /* Two named, then a count. The whole list of eleven in a toast is a
           wall of text nobody reads, and the page has just greyed these rows
           with the same rule — this is the belt behind that brace. */
        const named = missing
          .slice(0, 2)
          .map((line) => `${line.head} — ${line.name}`)
          .join(', ');
        return fail(
          missing.length <= 2
            ? `This school asks for the earlier instalments first. Please include ${named}.`
            : `This school asks for the earlier instalments first. Please include ${named} and ${missing.length - 2} more.`,
        );
      }
    }
  }

  /*
   * One payment page at a time, and not an endless supply of them.
   *
   * Every call here asks the gateway for a new order, and raising one expires
   * the family's other open orders. A second tab, a retried request or an
   * impatient double tap used to raise two orders that each expired the other,
   * leaving the parent on "this link has closed". So:
   *   · an order this parent raised for this child in the last minute, still
   *     open, is handed back instead of a new one;
   *   · more than a handful of orders in a quarter of an hour is refused — no
   *     family needs that many, and each one is a call to the gateway.
   * Read with the service role: families cannot read the orders table.
   */
  {
    const admin = createAdminClient();
    const now = Date.now();

    const { data: recent } = await admin
      .from('fee_payment_orders')
      .select('id, amount, convenience_fee, status, created_by, created_at')
      .eq('school_id', session.schoolId)
      .eq('student_id', studentId)
      .gte('created_at', new Date(now - PAY_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false });

    const rows = recent ?? [];
    const open = rows.find(
      (row) =>
        row.status === 'created' &&
        row.created_by === session.userId &&
        now - new Date(row.created_at as string).getTime() <= REUSE_WINDOW_MS,
    );

    if (open) {
      return ok({
        orderId: open.id as string,
        amount: Number(open.amount),
        convenienceFee: Number(open.convenience_fee ?? 0),
      });
    }

    if (rows.length >= MAX_ORDERS_IN_WINDOW) {
      return fail(
        'Several payment pages have been opened for this child in the last few minutes. Please wait a little before trying again, or check your bank before paying twice.',
      );
    }
  }

  const raised = await raisePaymentOrder(
    {
      schoolId: session.schoolId,
      userId: session.userId,
      // The Node half of `security definer` — see `OrderCaller.elevated`. Safe
      // only because of the `find` above, which is why the two sit together.
      elevated: true,
    },
    studentId,
    /* Empty for the whole card — the same "whatever is outstanding" the counter
       passes, rather than a list this module built and could get wrong. */
    scope === 'due' ? plan.due.ids : [],
    /* A pick is addressed head by head, because a card line's id names the
       shared schedule instalment rather than one head's share of it — see
       `raisePaymentOrder`'s `lineKeys`. */
    scope === 'pick' ? { lineKeys: picked } : undefined,
  );

  if (!raised.ok) return raised;

  /*
   * The order id and the figures, and nothing else.
   *
   * The counter's caller gets the checkout blob back because it opens the
   * gateway widget in place. The portal deliberately does not: it sends the
   * family to `/pay/<orderId>`, the page the SMS link already points at, so a
   * parent who pays from the portal and a parent who pays from a message are
   * on the same screen looking at the same figures. One checkout to keep
   * working, not two.
   */
  return ok({
    orderId: raised.data.orderId,
    amount: raised.data.amount,
    convenienceFee: raised.data.convenienceFee,
  });
}
