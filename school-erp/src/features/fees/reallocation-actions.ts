'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { auditedAction } from '@/lib/audit/with-audit';
import {
  describeError,
  fail,
  failed,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import {
  loadReallocationPreview,
  type ReallocationPreview,
} from '@/features/fees/reallocation-data';
import type { Json, RefundStatus } from '@/types/database';

/**
 * Moving a student to another fee category, once money is involved.
 *
 * ── Two actions, because they answer two different questions ───────────────
 * `previewFeeCategoryChange` answers "what would this do", and writes nothing.
 * `applyFeeCategoryChange` answers "do it", and re-computes the whole preview
 * again before it does — it does NOT take the client's table on trust. A screen
 * left open while somebody at the counter takes another ₹5,000 is not a rare
 * case in a fee office; it is a Tuesday.
 *
 * ── What is compared, and what is not ──────────────────────────────────────
 * The client sends back the three figures it showed a human: what was
 * collected, what will be re-attached, and what will be refunded. If the
 * freshly-computed plan disagrees with any of them the action refuses and says
 * so, because the thing that was agreed to is no longer the thing that would
 * happen. It does not compare the allocation rows themselves — those are
 * derived from the same figures, and diffing them would refuse harmless
 * re-orderings while catching nothing the totals do not.
 */

const previewSchema = z.object({
  student_id: z.uuid(),
  category_id: z.union([z.uuid(), z.null()]),
});

const applySchema = previewSchema.extend({
  /** What the screen showed, so the server can refuse to write something else. */
  agreed: z.object({
    collected: z.number().nonnegative(),
    reallocated: z.number().nonnegative(),
    refunded: z.number().nonnegative(),
  }),
  reason: z.string().trim().max(500).optional(),
  /** How the excess goes back out, when there is any. */
  refund_mode: z
    .enum(['cash', 'cheque', 'dd', 'challan', 'online', 'card', 'qr', 'other'])
    .default('cash'),
});

export async function previewFeeCategoryChange(
  input: unknown,
): Promise<ActionResult<ReallocationPreview>> {
  try {
    await requirePage('fees');
    const parsed = previewSchema.safeParse(input);
    if (!parsed.success) return fail('That is not a student and a category.');

    const preview = await loadReallocationPreview(parsed.data.student_id, parsed.data.category_id);
    if (!preview) return fail('That student could not be found.');

    return ok(preview);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'previewFeeCategoryChange' });
  }
}

/** Paise, so a comparison of two figures is not a comparison of two floats. */
function paise(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export async function applyFeeCategoryChange(input: unknown) {
  return auditedAction({
    page: 'fees' as const,
    event: 'student.updated' as const,
    schema: applySchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      // Recomputed here, from the database as it stands now. The table the
      // client is holding is a photograph, and this is the money.
      const preview = await loadReallocationPreview(values.student_id, values.category_id);
      if (!preview) throw new Error('That student could not be found.');

      if (preview.blockers.length > 0) throw new Error(preview.blockers[0]);

      const drifted =
        paise(preview.collected) !== paise(values.agreed.collected) ||
        paise(preview.reallocated) !== paise(values.agreed.reallocated) ||
        paise(preview.excess) !== paise(values.agreed.refunded);

      if (drifted) {
        throw new Error(
          'This student’s fees have changed since that table was drawn — a payment, a refund or a price has moved. Nothing has been changed; open the preview again to see where they stand now.',
        );
      }

      /**
       * Whether the excess needs a second pair of hands.
       *
       * The school's own refund rule, not a rule of its own: a school that made
       * refunds an approved act did so because money leaving the building is
       * the decision they wanted two people on, and money leaving because a
       * category changed is no different.
       */
      const { approvals } = await loadFeePolicy(session.schoolId);
      const refundStatus: RefundStatus =
        preview.refunds.length > 0 && approvals.refund_approval ? 'pending' : 'approved';

      const { data, error } = await supabase.rpc('apply_fee_category_reallocation', {
        p_student: values.student_id,
        p_to_category: values.category_id,
        p_allocations: preview.allocations.map((row) => ({
          receipt_id: row.receiptId,
          fee_type_id: row.feeTypeId,
          installment_id: row.installmentId,
          adhoc_charge_id: row.adhocChargeId,
          amount: row.amount,
        })) as unknown as Json,
        p_refunds: preview.refunds.map((row) => ({
          receipt_id: row.receiptId,
          amount: row.amount,
        })) as unknown as Json,
        p_lines: preview.rows.map((row) => ({
          fee_type_id: row.feeTypeId,
          fee_type_name: row.feeTypeName,
          installment_id: row.installmentId,
          installment_name: row.installmentName,
          disposition: row.disposition,
          previous_payable: row.previousPayable,
          previous_paid: row.previousPaid,
          new_payable: row.newPayable,
          new_paid: row.newPaid,
          new_pending: row.newPending,
          sort_order: row.sortOrder,
        })) as unknown as Json,
        p_totals: {
          previousPayable: preview.previousPayable,
          newPayable: preview.newPayable,
          collected: preview.collected,
          reallocated: preview.reallocated,
          refunded: preview.excess,
          pending: preview.pending,
        } as unknown as Json,
        p_reason: values.reason ?? null,
        p_refund_status: refundStatus,
        p_refund_mode: values.refund_mode,
        p_refund_reason: null,
      });

      /**
       * The database's own sentence, not the code map's.
       *
       * Every refusal this RPC raises is written to be read by the person who
       * pressed Confirm — "settle the pending refund first", "the plan names a
       * receipt that does not belong to this student". They are raised as
       * `check_violation`, which `describeError` would flatten to "Some values
       * are outside the allowed range" — true of nothing anybody can act on.
       */
      if (error) throw new Error(error.message || describeError(error));

      const result = (data ?? {}) as {
        change_id?: string;
        refunds?: { id: string; refund_no: string | null; amount: number }[];
      };

      for (const path of [
        '/fees',
        '/fees/categories',
        '/fees/categories/assign',
        '/fees/collect',
        '/fees/dues',
        '/fees/refunds',
        // The dashboard, not the report index: /fees/reports is now a wall of
        // cards with no figures on it, and re-priced money shows up in the
        // collection breakdowns rather than in the catalogue.
        '/fees/reports/summary',
      ]) {
        revalidatePath(path);
      }
      revalidatePath(`/students/${values.student_id}/fees`);
      revalidatePath(`/fees/collect/${values.student_id}`);

      return {
        changeId: result.change_id ?? null,
        student: preview.student.name,
        from: preview.fromCategory.name,
        to: preview.toCategory.name,
        collected: preview.collected,
        reallocated: preview.reallocated,
        refunded: preview.excess,
        pending: preview.pending,
        refundStatus: preview.refunds.length > 0 ? refundStatus : null,
        refunds: result.refunds ?? [],
      };
    },
    describe: (result, values) => ({
      entityId: values.student_id,
      entityLabel: result.student,
      before: { fee_category: result.from, allocated: result.collected },
      after: { fee_category: result.to, allocated: result.reallocated, refunded: result.refunded },
      summary:
        `${result.student} moved from ${result.from ?? 'no category'} to ${result.to ?? 'no category'}` +
        (result.collected > 0
          ? ` — ${result.reallocated} of ${result.collected} re-attached` +
            (result.refunded > 0 ? `, ${result.refunded} refunded` : '')
          : ''),
    }),
  });
}
