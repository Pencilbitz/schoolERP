'use server';

import { revalidatePath } from 'next/cache';
import { describeError, fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { resolvePaymentSchema } from '@/features/fees/schema';
import { allocationsFromIntent, writeReceiptForOrder } from '@/lib/payments/receipt';
import { createClient } from '@/lib/supabase/server';
import type { FeePaymentOrderRow } from '@/types/database';
import { inFeeYear } from './year-scope';
import { getAcademicYear } from '@/lib/academic-year';

/**
 * Clearing a payment the family made and the school never receipted.
 *
 * ── The three things that are actually wrong, and the one that is not ──────
 * A paid order with no receipt always means the same thing — the money arrived
 * and the ledger does not show it — but it happens for three different reasons,
 * and only a person who has spoken to the family can tell them apart:
 *
 *   1. The webhook failed. The family paid once, for what they said they were
 *      paying for, and the receipt simply never got written.
 *   2. They paid twice. The first payment WAS receipted; this second one is
 *      real money against a line that is already settled.
 *   3. They paid in error, or the school cannot supply what was paid for.
 *
 * ── Why all three write a receipt ──────────────────────────────────────────
 * Because in all three the money is genuinely in the school's bank, and a
 * receipt is the record that says so. The difference is what it settles and
 * what happens next — not whether it exists. Refunding without receipting first
 * would put money out of the ledger that never went in, and
 * `fee_refunds_drawn_against_one_thing` refuses it anyway: a refund must be
 * drawn against a receipt or a wallet.
 *
 * So the outcomes differ only in their allocations and their aftermath:
 *
 *   as_intended  receipt what the order said it was paying
 *   reallocate   receipt it against a DIFFERENT head — case 2
 *   refund       receipt it, then raise a refund for approval — case 3
 *
 * ── Why the refund is raised as pending and not paid out ───────────────────
 * The school already has a refund approval queue with amount bands (0280). A
 * clerk clearing a reconciliation list must not be a second door that pays money
 * out without that approval — the whole point of the bands is that a large
 * refund is somebody else's decision. So this raises the request and stops.
 *
 * ── Why the note is required and long ──────────────────────────────────────
 * Ten characters minimum, recorded permanently. Every one of these actions is
 * somebody deciding, from a telephone call, what a piece of money is for. The
 * next person to look — an auditor, or the same clerk in March — has no other
 * source for why this payment became that receipt.
 */

export async function resolveGatewayPayment(
  input: unknown,
): Promise<ActionResult<{ receiptId: string; refundRaised: boolean }>> {
  const parsed = resolvePaymentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('fees', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    /*
     * Scoped by school as well as by id. The id arrives from a browser, and RLS
     * would already refuse another tenant's row — but a refusal that names the
     * field is worth more than a policy error naming none.
     */
    const { data: order } = await supabase
      .from('fee_payment_orders')
      .select('*')
      .eq('id', values.order_id)
      .eq('school_id', session.schoolId)
      .maybeSingle();

    if (!order) return fail('That payment is not in this school.');

    const row = order as FeePaymentOrderRow;

    // Only a payment that actually succeeded, and only one still unreceipted.
    // Both are re-checked here rather than trusted from the screen the clerk
    // opened, which may have been open for twenty minutes.
    if (row.status !== 'paid') {
      return fail(
        `This payment is ${row.status}, not paid. Only a payment the gateway confirmed can be receipted.`,
      );
    }
    if (row.receipt_id) {
      return fail('This payment already has a receipt. Reload to see it.');
    }

    /*
     * The line a reallocation names must be this school's, and the adhoc
     * charge this student's. Read with the clerk's own client, so RLS already
     * scopes the head and instalment to the school; the receipt below is
     * written with the service role, which would not.
     */
    if (values.outcome === 'reallocate') {
      const [head, instalment, charge] = await Promise.all([
        supabase
          .from('fee_types')
          .select('id')
          .eq('id', values.fee_type_id!)
          .eq('school_id', session.schoolId)
          .maybeSingle(),
        values.installment_id
          ? supabase
              .from('fee_schedule_installments')
              .select('id')
              .eq('id', values.installment_id)
              .eq('school_id', session.schoolId)
              .maybeSingle()
          : Promise.resolve({ data: { id: null } }),
        values.adhoc_charge_id
          ? supabase
              .from('fee_adhoc_charges')
              .select('id')
              .eq('id', values.adhoc_charge_id)
              .eq('school_id', session.schoolId)
              .eq('student_id', row.student_id)
              .maybeSingle()
          : Promise.resolve({ data: { id: null } }),
      ]);

      if (!head.data || !instalment.data || !charge.data) {
        return fail('That fee is not on this student’s bill. Reload and choose it again.');
      }
    }

    /*
     * What the receipt settles.
     *
     * `reallocate` puts the WHOLE payment against one chosen line, because that
     * is what the case is: the family paid a second time and the school is
     * deciding what that second payment buys. Splitting it across several lines
     * is a different job, done on the fee card where the outstanding figures are
     * in front of the clerk.
     */
    const allocations =
      values.outcome === 'reallocate'
        ? [
            {
              fee_type_id: values.fee_type_id!,
              installment_id: values.installment_id,
              /*
               * The charge this settles, when the clerk chose one.
               *
               * An adhoc line has a head and no instalment, so without the
               * charge's own id two breakage charges on one head are the same
               * target and neither of them closes — the money lands on the head
               * and the card still shows both as due.
               */
              adhoc_charge_id: values.adhoc_charge_id,
              /*
               * The SCHOOL's share, not what the parent was charged.
               *
               * `writeReceiptForOrder` writes the receipt for `amount` minus the
               * convenience fee (0315), so allocating the total would settle a
               * line by more than the receipt it belongs to — the fee card would
               * show the surcharge as fees paid, which is money the school never
               * received.
               */
              amount: Number(row.amount) - Number(row.convenience_fee ?? 0),
            },
          ]
        : allocationsFromIntent(row.intent);

    const written = await writeReceiptForOrder(row, {
      referenceNo: row.provider_payment_id,
      remark:
        values.outcome === 'as_intended'
          ? `Receipted by hand after the online payment was confirmed. ${values.note}`
          : values.outcome === 'reallocate'
            ? `Duplicate online payment, put against another fee. ${values.note}`
            : `Online payment receipted for refund. ${values.note}`,
      allocations,
      createdBy: session.userId,
    });

    if (!written.ok) return fail(written.reason);

    /*
     * A refund is a REQUEST. It joins the school's existing queue and its
     * approval bands — this screen is not a second door out for money.
     */
    let refundRaised = false;
    if (values.outcome === 'refund') {
      const { data: student } = await supabase
        .from('students')
        .select('academic_session_id, class_id')
        .eq('id', row.student_id)
        .maybeSingle();

      const { error } = await supabase.from('fee_refunds').insert({
        school_id: session.schoolId,
        student_id: row.student_id,
        academic_session_id: student?.academic_session_id ?? null,
        class_id: student?.class_id ?? null,
        receipt_id: written.receiptId,
        // What the receipt was written for: `amount` less the convenience fee
        // (0315). Refunding the full order amount asked for more back than the
        // receipt holds, and `check_refund_total` refused it after the receipt
        // was already written.
        amount: Number(row.amount) - Number(row.convenience_fee ?? 0),
        reason: values.note,
        mode: values.refund_mode,
        reference_no: row.provider_payment_id,
        bank_account_id: row.bank_account_id,
        status: 'pending',
        requested_by: session.userId,
      });

      if (error) {
        /*
         * The receipt stands. It is correct — the money did arrive — and
         * removing it because the refund request failed would put the school
         * back to having money its books do not show, which is the problem this
         * screen exists to end. The clerk is told to raise the refund on its own
         * screen instead.
         */
        return fail(
          `The receipt was written, but the refund request could not be raised: ${describeError(error)}. Raise it under Fees → Refund to Parent.`,
        );
      }
      refundRaised = true;
    }

    await recordAudit({
      action: 'update',
      entityType: 'fee_payment_order',
      entityId: row.id,
      entityLabel: row.provider_payment_id ?? row.id,
      after: {
        outcome: values.outcome,
        receipt_id: written.receiptId,
        amount: Number(row.amount),
        refund_raised: refundRaised,
      },
      summary:
        `Unreceipted online payment of ${row.amount} resolved as ${values.outcome}` +
        `${refundRaised ? ' · refund requested' : ''} · ${values.note}`,
      schoolId: session.schoolId,
    });

    revalidatePath('/fees/gateway');
    revalidatePath('/fees/gateway/unreceipted');
    revalidatePath('/fees/gateway/transactions');
    revalidatePath('/fees/collection');

    if (written.allocationError) {
      // Reported, not swallowed. The money is receipted and correct; what it
      // settles is not recorded, and the fee card will show it as unattributed.
      return fail(
        `The receipt was written, but what it settles could not be recorded: ${written.allocationError}. Allocate it from the student's fee card.`,
      );
    }

    return ok({ receiptId: written.receiptId, refundRaised });
  } catch (error) {
    return failed(error, { action: 'resolveGatewayPayment' });
  }
}

/**
 * The heads and instalments a reallocated payment may be put against.
 *
 * Loaded on demand by the resolve dialog rather than shipped with every row on
 * the page: a school with forty instalments would otherwise send that list once
 * per unreceipted payment, on a screen that usually has none.
 */
export async function loadReallocationTargets(
  /**
   * Whose adhoc charges to offer.
   *
   * Optional so the heads and instalments — which are the school's, not a
   * child's — still load if a caller has no student in hand.
   */
  studentId?: string,
): Promise<
  ActionResult<{
    heads: { id: string; name: string }[];
    instalments: { id: string; name: string; planName: string }[];
    /** This child's own case-by-case charges. Empty for most students. */
    adhocCharges: { id: string; feeTypeId: string; label: string; amount: number }[];
  }>
> {
  try {
    await requirePage('fees');
    const supabase = await createClient();

    const gatewayYearId = (await getAcademicYear()).selected?.id ?? null;

    const [{ data: heads }, { data: instalments }, { data: charges }] = await Promise.all([
      inFeeYear(
        supabase.from('fee_types').select('id, name').is('archived_at', null),
        gatewayYearId,
      )
        .order('sort_order')
        .order('name'),
      supabase
        .from('fee_schedule_installments')
        .select('id, name, seq, fee_schedules!inner(name)')
        .order('seq'),
      studentId
        ? supabase
            .from('fee_adhoc_charges')
            .select('id, fee_type_id, reason, amount, charged_on')
            .eq('student_id', studentId)
            .order('charged_on', { ascending: false })
        : Promise.resolve({ data: [] }),
    ]);

    return ok({
      adhocCharges: (
        (charges ?? []) as {
          id: string;
          fee_type_id: string;
          reason: string | null;
          amount: number | string;
        }[]
      ).map((row) => ({
        id: row.id,
        // Carried so choosing a charge can set the head for the clerk: the two
        // must agree, and asking somebody to remember which head a breakage
        // charge was raised on is how they end up disagreeing.
        feeTypeId: row.fee_type_id,
        label: row.reason ?? 'Charge',
        amount: Number(row.amount),
      })),
      heads: (heads ?? []) as { id: string; name: string }[],
      instalments: (
        (instalments ?? []) as unknown as {
          id: string;
          name: string;
          fee_schedules: { name: string } | { name: string }[];
        }[]
      ).map((row) => {
        // PostgREST returns a to-one embed as an object but types it as an
        // array often enough that both are handled rather than asserted.
        const plan = Array.isArray(row.fee_schedules) ? row.fee_schedules[0] : row.fee_schedules;
        return { id: row.id, name: row.name, planName: plan?.name ?? 'Plan' };
      }),
    });
  } catch (error) {
    return failed(error, { action: 'loadReallocationTargets' });
  }
}
