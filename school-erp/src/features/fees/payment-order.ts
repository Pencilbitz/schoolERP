import 'server-only';

import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { convenienceFeeFor } from '@/features/fees/convenience-fee';
import { liveGatewaysFor, resolveGatewayForLines } from '@/lib/payments/gateway';
import { expireSupersededLinks } from '@/lib/payments/links';
import { GatewayError } from '@/lib/payments/types';
import { createAdminClient, createClient } from '@/lib/supabase/server';

/**
 * Raising a gateway order, for whoever is allowed to raise one.
 *
 * ── Why this is not in `actions.ts` ────────────────────────────────────────
 * There are two callers now — the counter's "Send a payment link" and the
 * family's own "Pay now" — and they differ ONLY in how the caller proved they
 * may charge this child. Everything after that point is identical and must
 * stay identical: which merchant account takes it, the convenience fee, the
 * split to the linked account, the intent blob the webhook builds allocations
 * from, and the retirement of the links this one supersedes. A second copy of
 * that for the portal would be a second way for a family to be charged, and
 * the first bug fixed in one of them would live on in the other.
 *
 * It cannot live in `actions.ts` because that file is `'use server'`: every
 * export there is a callable endpoint. Exporting this from it would publish an
 * order-raising function with NO authorisation of its own to anybody who can
 * post to the app — which is precisely the thing `caller` exists to prevent.
 *
 * ── The contract ───────────────────────────────────────────────────────────
 * `caller` is an assertion, not a check. Whoever builds one has already decided
 * this student may be charged by this user, and nothing below re-opens that
 * question. Both call sites do it in the line above their call, on purpose:
 * `requirePage('fees', 'edit')` for the counter, and a lookup against the
 * signed-in guardian's own children for the portal.
 */
export interface OrderCaller {
  schoolId: string;
  userId: string;
  /**
   * Read the fee card with the admin client rather than the caller's own.
   *
   * True for the portal only. A guardian's RLS reaches their children, their
   * challans and their receipts — and none of the price list the card is
   * computed from — so a card built on their session comes back empty and the
   * order would be raised for nothing. See `loadStudentFeeCard`.
   */
  elevated?: boolean;
}

export async function raisePaymentOrder(
  caller: OrderCaller,
  studentId: string,
  /** Which lines the family is paying. Empty means "whatever is outstanding". */
  installmentIds: string[] = [],
  opts?: {
    /**
     * Lines addressed as `${feeTypeId}:${cardLineId}` — ONE head's instalment.
     *
     * ── Why this exists beside `installmentIds` ────────────────────────────
     * A card line's `id` is the SCHEDULE INSTALMENT's id, and a schedule is
     * shared: Tuition Quarter 1, Transport Quarter 1 and Exam Quarter 1 are
     * three lines carrying one id. So `installmentIds` cannot say "Quarter 1 of
     * the tuition only" — it means "Quarter 1 of everything", which is exactly
     * right for the counter and for the portal's "pay what is due now", and is
     * why it stays untouched.
     *
     * The parent portal's line picker needs the other question answered, since
     * a family choosing to clear the bus fare first must not be charged the
     * tuition alongside it. Passing this REPLACES the instalment filter; pass
     * one or the other, never both.
     */
    lineKeys?: string[];
  },
): Promise<
  ActionResult<{
    orderId: string;
    provider: string;
    amount: number;
    convenienceFee: number;
    checkout: Record<string, string>;
  }>
> {
  try {
    const card = await loadStudentFeeCard(studentId, caller.elevated ? { elevated: true } : undefined);
    if (!card) return fail('That student no longer exists.');

    /*
     * One client for the whole call, elevated for the portal.
     *
     * `fee_types` and `fee_payment_orders` are both staff tables — a guardian
     * can select from neither — so the portal's own session reads the flags
     * below as an empty set and would have the order refused by RLS after the
     * gateway had already been told about it. Authorisation happened in the
     * caller; this is the reading and the writing it authorised.
     */
    const supabase = caller.elevated ? createAdminClient() : await createClient();

    /**
     * The heads this school does not collect online.
     *
     * ── Two switches the fee-type form promised and nothing honoured ──────
     * A head carries `show_in_parent_portal` and `payable_online`, and the
     * form states the consequence to the school in words — "Hidden from
     * parents" / "Shown, payable online" / "Shown, pay at the office". Every
     * reader of those columns was the form itself and one CSV column: no
     * parent loader filtered on them and this function filtered lines on
     * `due > 0` alone. So a staff-welfare head or a refundable deposit marked
     * hidden was listed on the family's breakdown, counted in the year total
     * they were quoted, and charged by the Pay button; and a head the school
     * marked "pay at the office" was collected through a gateway it had
     * deliberately excluded it from.
     *
     * Both flags land here, for both callers. A payment LINK the counter sends
     * is an online payment too — it opens the same `/pay/<order>` page for the
     * same family — so a head the school keeps off that path must not travel
     * by either door.
     *
     * Default is `true` on both columns (0044), so a school that has never
     * touched them is unaffected.
     */
    const { data: headFlags } = await supabase
      .from('fee_types')
      .select('id, show_in_parent_portal, payable_online')
      .eq('school_id', caller.schoolId);
    const atOfficeOnly = new Set(
      (headFlags ?? [])
        .filter((row) => row.payable_online === false || row.show_in_parent_portal === false)
        .map((row) => row.id),
    );

    const wanted = new Set(installmentIds);
    const wantedKeys = new Set(opts?.lineKeys ?? []);
    /* What the flags took off this order, so the refusal below can say so
       rather than claiming there is nothing outstanding — the family is
       looking at a card that says otherwise. */
    let heldAtOffice = 0;
    const lines = card.heads.flatMap((head) =>
      head.instalments
        .filter((row) => {
          /* Asked for FIRST, then the flags. Counting every office-only due on
             the card would have made "pick the tuition, which is already
             settled" report "these fees are collected at the office" about a
             head the family never ticked. */
          const asked =
            row.due > 0 &&
            (wantedKeys.size > 0
              ? wantedKeys.has(`${row.feeTypeId}:${row.id}`)
              : wanted.size === 0 || wanted.has(row.id));
          if (!asked) return false;
          if (atOfficeOnly.has(row.feeTypeId)) {
            heldAtOffice += row.due;
            return false;
          }
          return true;
        })
        .map((row) => ({
          fee_type_id: row.feeTypeId,
          installment_id: row.installmentId,
          /*
           * The charge this line IS, when it is an adhoc one (0271).
           *
           * Carried into the intent because the webhook has nothing else to
           * identify it by: an adhoc line has a head and a null instalment, so
           * an allocation written without this settles "the head" and leaves
           * the charge itself showing as due on a card whose balance is
           * already nil. Every other counter path writes it; this one dropped
           * it on the floor between the order and the receipt.
           */
          adhoc_charge_id: row.adhocChargeId ?? null,
          amount: row.due,
          /*
           * What the concession takes off the part of this line being paid
           * (0542), worked out HERE because here is where the card is.
           *
           * The webhook that turns this order into a receipt has no card and
           * must not build one: it runs as the service role with nobody to
           * authorise, and half the fee card's reads are scoped by RLS alone. So
           * the figure travels in the intent blob, the same route
           * `adhoc_charge_id` travels for the same reason.
           *
           * Without it a family paying online would be handed a receipt that
           * states no concession while the identical payment at the counter
           * states one — two documents from one school disagreeing about what it
           * gave away.
           *
           * Per rupee of `payable` and capped at the whole discount: see the
           * note in `recordStudentFee`, which is the counter's copy of this.
           */
          concession_amount:
            row.payable > 0
              ? Math.min(
                  Math.round((row.discount * row.due * 100) / row.payable) / 100,
                  row.discount,
                )
              : 0,
          /** The schemes that reached this line, for the receipt to name. */
          concession_names: row.discount > 0 ? row.applied : [],
          label: `${head.name} — ${row.name}`,
        })),
    );

    const amount = Math.round(lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;
    if (amount <= 0) {
      /* Named, because "nothing outstanding" in front of a card showing
         ₹8,000 is the refusal a family rings the office about. */
      return fail(
        heldAtOffice > 0
          ? 'These fees are collected at the school office and cannot be paid online. Please pay them at the office.'
          : 'There is nothing outstanding to pay.',
      );
    }

    /**
     * The module-level switch, checked before the gateway's own credentials.
     *
     * A school mid-way through changing providers turns online payment off
     * here rather than leaving parents to discover the problem at the bank's
     * end, holding a link the school has already sent them.
     */
    const policy = await loadFeePolicy(caller.schoolId, { elevated: caller.elevated });
    if (!policy.global.gateway_enabled) {
      return fail(
        'Online fee payment is switched off for this school. Turn it on under Settings → Fee Collection → Global.',
      );
    }

    /**
     * Which merchant account takes this, given what it settles.
     *
     * Since 0130 a school may run several — transport money into the bus
     * account, tuition into the main one — so the gateway is a function of the
     * LINES being paid rather than of the school. A set of lines routed to two
     * different accounts is refused with the heads named, because one gateway
     * order settles into one bank and picking either would put half the money
     * in the wrong place.
     *
     * A school that has configured no routing gets its default account, which
     * is exactly the behaviour that existed before.
     *
     * Since 0310 this also resolves the LINKED ACCOUNT the routed bank settles
     * into, so one merchant account can put transport money in the transport
     * bank without the school holding a second set of credentials. A bank whose
     * destination is configured but not usable is refused here rather than
     * quietly settling into the merchant account.
     */
    const gateway = await resolveGatewayForLines(
      caller.schoolId,
      card.sessionId,
      card.classId,
      lines.map((line) => ({
        feeTypeId: line.fee_type_id,
        installmentId: line.installment_id,
        label: line.label,
      })),
    );
    if (!gateway.ok) return fail(gateway.reason);

    /**
     * The gateway's charge, when the school passes it on — see 0315.
     *
     * `amount` above is what the school BILLED. What the parent is charged is
     * that plus the surcharge, and the two are kept apart from here on: the
     * gateway is asked for the total, the receipt is written for the fee, and
     * a Route transfer moves the fee — leaving the surcharge in the merchant
     * balance, which is where the gateway deducts its commission from.
     *
     * A school that absorbs the charge gets a surcharge of zero and every one
     * of those figures collapses back to `amount`, which is the behaviour that
     * existed before the setting.
     */
    const surcharge = convenienceFeeFor(amount, policy.global.convenience_fee);

    /* `supabase` is the one built at the top of this call — elevated for the
       portal, for the reason stated there. */
    const description =
      lines.length === 1 ? lines[0].label : `School fees — ${lines.length} instalments`;

    // Written before the gateway is called. `provider` is stamped on the row
    // rather than read back later, so a school that switches gateway next term
    // can still settle this one.
    // Written with the service role whoever the caller is (0682): users may
    // read orders but not write them, so a clerk cannot re-point an order at
    // another child, another amount or another merchant's checkout. The caller
    // has already been authorised — `fees` edit for staff, guardianship for a
    // parent — and every value below is the server's own.
    const { data: order, error } = await createAdminClient()
      .from('fee_payment_orders')
      .insert({
        school_id: caller.schoolId,
        student_id: studentId,
        provider: gateway.gateway.config.provider,
        // The row, not just the provider name: two accounts can share a
        // provider, and the settle path has to find the right credentials.
        gateway_id: gateway.gateway.gatewayId,
        bank_account_id: gateway.gateway.bankAccountId,
        // What the parent is charged, and how much of it is not fee income.
        // `amount` is the total because it is what the gateway processes and
        // what the webhook's amount check compares against.
        //
        // ── For every reader of this row, in any client ──────────────────
        // `convenience_fee` is the part of `amount` that is NOT fee — it is
        // INSIDE it, never beside it. `amount + convenience_fee` is not a
        // figure that exists anywhere: not what the gateway took, not what the
        // receipt says, not what the bank statement shows. The mobile app built
        // its row that way and overstated every online payment by the
        // surcharge — ₹10,236 charged, ₹10,472 displayed, beside a receipt
        // number for ₹10,000. Show `amount`, and name the part of it that is
        // not fee, the way `parent-online-payments.tsx` does.
        convenience_fee: surcharge.surcharge,
        /**
         * The destination this order was split into — see migration 0310.
         *
         * Stamped here, beside the bank, and for the same reason: the mapping
         * gets re-cut, and a settlement queried six weeks from now has to
         * report where this money ACTUALLY went rather than where a fee of this
         * kind would go today. Null when the school runs no linked account for
         * the routed bank, which means the merchant account took it.
         */
        linked_account_id: gateway.gateway.linkedAccount?.id ?? null,
        amount: surcharge.total,
        intent: lines.map(
          ({
            fee_type_id,
            installment_id,
            adhoc_charge_id,
            amount: value,
            concession_amount,
            concession_names,
          }) => ({
            fee_type_id,
            installment_id,
            // Carried, not dropped: the webhook builds the receipt's allocations
            // out of this blob and has no other way to know which adhoc charge a
            // line settles — see `allocationsFromIntent`.
            adhoc_charge_id,
            amount: value,
            // Nor which concession discounted it (0542). Same route, same
            // reason: the webhook has no fee card and cannot build one.
            concession_amount,
            concession_names,
          }),
        ),
        description,
        created_by: caller.userId,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'raisePaymentOrder' });

    const created = await gateway.gateway.adapter.createOrder(gateway.gateway.config, {
      amount: surcharge.total,
      reference: order.id,
      description,
      payerName: card.student.name,
      payerPhone: null,
      payerEmail: null,
      /**
       * The whole amount, to the account the school mapped this fee to.
       *
       * Null here is not a fallback — `resolveGatewayForLines` refuses a
       * payment whose destination exists but cannot take money, so a null at
       * this point means the school genuinely runs no linked account for this
       * bank and the merchant account is the right place for it.
       */
      split: gateway.gateway.linkedAccount
        ? {
            providerAccountId: gateway.gateway.linkedAccount.providerAccountId,
            // The FEE, not the total. The surcharge stays in the merchant
            // balance, which is what the gateway takes its commission out of —
            // transferring it away would leave the merchant account short by
            // exactly the charge it exists to cover.
            amount,
            label: gateway.gateway.linkedAccount.name,
          }
        : null,
    });

    // Only now is the order findable by a webhook — which is correct: before
    // this the gateway had never heard of it.
    const linked = await createAdminClient()
      .from('fee_payment_orders')
      .update({
        provider_order_id: created.providerOrderId,
        /**
         * Stored, not rebuilt later — see migration 0135.
         *
         * A Razorpay checkout could be reassembled from the key and the order
         * id. A Cashfree one needs a `payment_session_id` the gateway minted
         * just now and that exists nowhere else; without keeping it, the
         * parent's link has nothing to open.
         *
         * Publishable material only. This is served to anybody holding the
         * link — the adapter decides what goes in, and no adapter may put a
         * secret here.
         */
        checkout: created.checkout,
      })
      .eq('id', order.id);

    if (linked.error) return failed(linked.error, { action: 'raisePaymentOrder' });

    /*
     * Retire the links this one replaces.
     *
     * Every link is raised for EVERYTHING outstanding, so an earlier one asks
     * for a subset of this one — and until now it stayed payable for ever, so a
     * family holding two messages could pay the same fee twice and the school
     * got two receipts and a credit balance to unpick. Done after the gateway
     * has accepted this order, never before: a refused order must not take the
     * school's working link down with it.
     */
    await expireSupersededLinks(
      studentId,
      order.id,
      'Closed automatically — a newer payment link was raised for this student.',
    );

    return ok({
      orderId: order.id,
      provider: gateway.gateway.config.provider,
      // The figure the parent will see on the checkout, so a caller showing a
      // confirmation cannot quote the fee and then charge the total.
      amount: surcharge.total,
      convenienceFee: surcharge.surcharge,
      checkout: created.checkout,
    });
  } catch (error) {
    /*
     * A family is not shown the gateway's own words.
     *
     * A `GatewayError` carries the provider's message, which can name the
     * school's merchant or linked-account ids and means nothing to a parent.
     * Staff still get it (they configure the account and need it); a family
     * gets a sentence they can act on, and the detail goes to the log.
     */
    if (caller.elevated && error instanceof GatewayError) {
      console.error('[fees/pay] gateway refused an order raised from the portal', error.message);
      return fail(
        'The payment page could not be opened just now. Please try again in a few minutes, or pay at the school office.',
      );
    }
    return failed(error, { action: 'raisePaymentOrder' });
  }

}

/**
 * Can this school actually take a payment from a family right now?
 *
 * The portal asks before it draws a Pay button, because the alternative is a
 * button that always appears and sometimes explains, after the tap, that the
 * school does not do this. Two conditions, and both have to hold:
 *
 *   1. Online payment is switched on (Settings → Fee Collection → Global).
 *   2. At least one gateway account is configured, active and holds usable
 *      credentials — `liveGatewaysFor` drops the ones that do not.
 *
 * Deliberately NOT a permission. A school that wants families to see their
 * fees but not pay from the portal turns the gateway switch off; a school with
 * no merchant account at all never had a Pay button to hide. Inventing a third
 * switch would put the answer in two places and let them disagree.
 *
 * Reads with admin rights throughout — every table involved is a staff one, and
 * the question is about the SCHOOL, not about the caller.
 */
export async function schoolTakesOnlinePayments(schoolId: string): Promise<boolean> {
  const [policy, gateways] = await Promise.all([
    loadFeePolicy(schoolId, { elevated: true }),
    liveGatewaysFor(schoolId),
  ]);
  return policy.global.gateway_enabled && gateways.length > 0;
}
