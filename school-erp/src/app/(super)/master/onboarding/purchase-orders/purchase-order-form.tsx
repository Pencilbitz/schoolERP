'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useForm, useWatch } from 'react-hook-form';

import { Loader2, Save } from '@/components/icons';
import { DateField, FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { createPurchaseOrder, updatePurchaseOrder } from '@/features/platform/onboarding/actions';
import {
  createPurchaseOrderSchema,
  type CreatePurchaseOrderInput,
} from '@/features/platform/onboarding/schema';
import {
  CYCLE_LABELS,
  CYCLES_PER_YEAR,
  cycleCharge,
  type BillingCycle,
  type PurchaseOrderDetail,
} from '@/features/platform/onboarding/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { formatCurrency, formatNumber, formatRupees } from '@/lib/format';

/**
 * The commercials.
 *
 * ── The preview is the point ──────────────────────────────────────────────
 * A rate per student and a minimum are two numbers that produce a third one
 * nobody can do in their head reliably, and the third one is what the customer
 * actually argues about. So the form shows it as it is typed: what one cycle
 * costs at the roll this order is sized against, what a year of it comes to,
 * and — the trap worth naming — whether the minimum is what is actually being
 * charged rather than the roll.
 *
 * It is computed by `cycleCharge`, the same function the preview, the order
 * detail and the generator's arithmetic all read, so what is shown here and
 * what the first invoice says cannot drift apart by a rounding rule.
 *
 * ── Why `firstInvoiceOn` is required on a draft ───────────────────────────
 * It is the anchor every future service period is stepped from. Without it the
 * order is not a draft of anything — and it is the single question the customer
 * asks most often ("when does billing start").
 */

/**
 * Locked, not greyed.
 *
 * `TextField` distinguishes `readOnly` (shown, selectable, copyable) from
 * `disabled` (greyed out and unreachable), and a locked application is the
 * first case: its details are the record of what two people approved, and the
 * commonest thing anybody does with them afterwards is read a GSTIN back down
 * a phone line or copy an address onto an invoice. A greyed-out box is the one
 * thing nobody can do either with.
 *
 * `SelectField`, `DateField` and `TextAreaField` have no `readOnly`, so those
 * stay `disabled` — the inconsistency is in the component kit, not here, and
 * faking it with a `pointer-events: none` wrapper would make them unreachable
 * to a screen reader as well as to a mouse.
 */
const CYCLES: BillingCycle[] = ['monthly', 'half_yearly', 'yearly'];

export function PurchaseOrderForm({
  applicationId,
  order,
  plans,
  expectedStudents,
  readOnly = false,
}: {
  applicationId: string;
  order?: PurchaseOrderDetail;
  plans: { id: string; name: string }[];
  /** The roll the preview is sized against when no estimate has been typed. */
  expectedStudents: number | null;
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<CreatePurchaseOrderInput>({
    resolver: zodResolver(createPurchaseOrderSchema),
    defaultValues: {
      applicationId,
      planId: order?.planId ?? '',
      ratePerStudent: order?.ratePerStudent ?? 0,
      minimumStudents: order?.minimumStudents ?? 0,
      billingCycle: order?.billingCycle ?? 'monthly',
      firstInvoiceOn: order?.firstInvoiceOn ?? '',
      contractStart: order?.contractStart ?? '',
      contractEnd: order?.contractEnd ?? '',
      paymentTermsDays: order?.paymentTermsDays ?? 15,
      estimatedStudents: order?.estimatedStudents ?? expectedStudents ?? null,
      terms: order?.terms ?? '',
      notes: order?.notes ?? '',
    },
  });

  const watched = useWatch({ control: form.control });
  const rate = Number(watched.ratePerStudent ?? 0);
  const minimum = Number(watched.minimumStudents ?? 0);
  const roll = Number(watched.estimatedStudents ?? expectedStudents ?? 0);
  const cycle = (watched.billingCycle ?? 'monthly') as BillingCycle;
  const preview = cycleCharge(rate, minimum, roll);

  function onSubmit(values: CreatePurchaseOrderInput) {
    startTransition(async () => {
      if (order) {
        const saved = handleActionResult(
          form,
          await updatePurchaseOrder({ ...values, purchaseOrderId: order.id }),
          { successMessage: 'Purchase order saved.' },
        );
        if (saved) router.refresh();
        return;
      }

      const created = handleActionResult(form, await createPurchaseOrder(values), {
        successMessage: 'Purchase order drafted.',
      });
      if (created) router.push(`/master/onboarding/purchase-orders/${created.purchaseOrderId}`);
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8" noValidate>
        <FieldGroup
          title="What is charged"
          description="Each cycle bills the school's real active roll on the day, never below the minimum."
        >
          <TextField
            control={form.control}
            name="ratePerStudent"
            label="Rate per student"
            type="number"
            min={0}
            step="0.01"
            required
            readOnly={readOnly}
          />
          <TextField
            control={form.control}
            name="minimumStudents"
            label="Minimum billable students"
            type="number"
            min={0}
            description="The fewest students we bill for, even if fewer are enrolled. 0 means we bill exactly the number enrolled."
            readOnly={readOnly}
          />
          <SelectField
            control={form.control}
            name="billingCycle"
            label="How often we invoice"
            options={CYCLES.map((c) => ({ value: c, label: CYCLE_LABELS[c] }))}
            required
            disabled={readOnly}
          />
          <TextField
            control={form.control}
            name="estimatedStudents"
            label="Students expected"
            type="number"
            min={0}
            description="This is an estimate only. Invoices are calculated from the actual number of enrolled students."
            readOnly={readOnly}
          />
          <SelectField
            control={form.control}
            name="planId"
            label="Plan"
            options={plans.map((plan) => ({ value: plan.id, label: plan.name }))}
            allowClear
            clearLabel="None"
            description="Names the line on the invoice."
            disabled={readOnly}
          />
          <TextField
            control={form.control}
            name="paymentTermsDays"
            label="Payment terms (days)"
            type="number"
            min={0}
            max={180}
            readOnly={readOnly}
          />
        </FieldGroup>

        <InvoicePreview
          rate={rate}
          roll={roll}
          cycle={cycle}
          billable={preview.billable}
          amount={preview.amount}
          atMinimum={preview.atMinimum}
        />

        <FieldGroup
          title="When it runs"
          description="The first invoice date anchors every service period after it."
        >
          <DateField
            control={form.control}
            name="firstInvoiceOn"
            label="First invoice on"
            required
            disabled={readOnly}
          />
          <DateField control={form.control} name="contractStart" label="Contract starts" disabled={readOnly} />
          <DateField
            control={form.control}
            name="contractEnd"
            label="Contract ends"
            description="Leave blank for an open-ended term."
            disabled={readOnly}
          />
        </FieldGroup>

        <FieldGroup columns={1}>
          <TextAreaField
            control={form.control}
            name="terms"
            label="Terms"
            rows={4}
            placeholder="What was agreed as well as the rate, such as support hours, onboarding or data migration."
            disabled={readOnly}
          />
          <TextAreaField
            control={form.control}
            name="notes"
            label="Internal notes"
            rows={2}
            disabled={readOnly}
          />
        </FieldGroup>

        {!readOnly && (
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              {order ? 'Save order' : 'Create draft order'}
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}

function InvoicePreview({
  rate,
  roll,
  cycle,
  billable,
  amount,
  atMinimum,
}: {
  rate: number;
  roll: number;
  cycle: BillingCycle;
  billable: number;
  amount: number;
  atMinimum: boolean;
}) {
  const yearly = amount * CYCLES_PER_YEAR[cycle];

  return (
    <section className="rounded-lg border border-border bg-muted/30 p-4 sm:p-5">
      <p className="text-sm font-semibold">What one invoice will say</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {rate > 0 ? (
          <>
            {formatNumber(billable)} students × {formatRupees(rate)} ={' '}
            <span className="font-medium text-foreground tabular-nums">{formatCurrency(amount)}</span>{' '}
            before tax, {CYCLE_LABELS[cycle].toLowerCase()} — about{' '}
            <span className="font-medium text-foreground tabular-nums">{formatCurrency(yearly)}</span>{' '}
            a year.
          </>
        ) : (
          'Set a rate per student to see what a cycle comes to.'
        )}
      </p>
      {rate > 0 && atMinimum && (
        <p className="mt-2 text-xs text-warning-strong">
          At this roll the minimum is what is charged: {formatNumber(roll)} students would bill as{' '}
          {formatNumber(billable)}. The bill only starts tracking the roll above{' '}
          {formatNumber(billable)} students.
        </p>
      )}
    </section>
  );
}
