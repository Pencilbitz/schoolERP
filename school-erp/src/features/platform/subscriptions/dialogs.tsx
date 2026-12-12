'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { ArrowRight, Loader2, TriangleAlert } from '@/components/icons';
import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Textarea } from '@/components/ui/textarea';
import {
  changeSubscription,
  extendTrial,
  setSubscriptionStatus,
} from '@/features/platform/subscriptions/actions';
import {
  changeSubscriptionSchema,
  extendTrialSchema,
  type ChangeSubscriptionInput,
  type ExtendTrialInput,
} from '@/features/platform/subscriptions/schema';
import {
  listPrice,
  monthlyValue,
  SUBSCRIPTION_STATUSES,
  type BillingCycle,
  type PlanOption,
  type SubscriptionRow,
  type SubscriptionStatus,
} from '@/features/platform/subscriptions/types';
import { useTransition } from '@/hooks/use-transition';
import { formatNumber } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The three subscription conversations, shared by the console list and the
 * tenant's own subscription tab so both behave identically.
 *
 * Each one shows the money consequence *before* the operator commits. Changing a
 * plan without seeing what happens to MRR is how a downgrade gets applied to the
 * wrong tenant and nobody notices until the month closes.
 */

export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trial: 'Trial',
  active: 'Active',
  past_due: 'Past due',
  suspended: 'Suspended',
  cancelled: 'Cancelled',
};

const STATUS_CONSEQUENCE: Record<SubscriptionStatus, string> = {
  trial: 'The school goes back to trying it out. No invoice is raised and it stops counting as revenue.',
  active: 'The school counts as paying and gets full access back.',
  past_due:
    'The school keeps full access and still counts as revenue, but is marked for chasing.',
  suspended:
    'The school is switched off: staff can sign in but the app is read-only until reinstated.',
  cancelled:
    'The subscription ends and stops counting as revenue. Data is retained; nothing is deleted.',
};

const STATUS_OPTIONS = SUBSCRIPTION_STATUSES.map((status) => ({
  value: status,
  label: STATUS_LABELS[status],
}));

function isPaying(status: string): boolean {
  return status === 'active' || status === 'past_due';
}

function today(offsetDays = 0): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

/* -------------------------------------------------------------------------- */
/* Change subscription                                                         */
/* -------------------------------------------------------------------------- */

export function ChangeSubscriptionDialog({
  row,
  plans,
  open,
  onOpenChange,
}: {
  row: SubscriptionRow | null;
  plans: PlanOption[];
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<ChangeSubscriptionInput>({
    resolver: zodResolver(changeSubscriptionSchema),
    values: row
      ? {
          schoolId: row.schoolId,
          planId: row.planId ?? '',
          billingCycle: row.billingCycle,
          amount: row.amount,
          status: row.status,
          renewsOn: row.renewsOn ?? '',
          trialEndsOn: row.trialEndsOn ?? '',
          note: '',
        }
      : undefined,
  });

  if (!row) return null;

  const planId = form.watch('planId');
  const cycle = form.watch('billingCycle') as BillingCycle;
  const amount = Number(form.watch('amount') ?? 0);
  const status = String(form.watch('status') ?? row.status);

  const selectedPlan = plans.find((plan) => plan.id === planId) ?? null;
  const list = listPrice(selectedPlan, cycle);

  const currentMrr = isPaying(row.status) ? row.mrr : 0;
  const nextMrr = isPaying(status) ? monthlyValue(amount, cycle) : 0;

  function onSubmit(values: ChangeSubscriptionInput) {
    startTransition(async () => {
      const result = await changeSubscription(values);
      if (handleActionResult(form, result, { successMessage: 'Subscription updated.' })) {
        onOpenChange(false);
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Change subscription</DialogTitle>
          <DialogDescription>
            {row.schoolName} · {row.schoolCode}
            {row.hasSubscription
              ? ''
              : ' — this school has no subscription yet, so this creates one.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="planId"
                label="Plan"
                allowClear
                clearLabel="No plan"
                options={plans.map((plan) => ({
                  value: plan.id,
                  label: plan.isActive ? plan.name : `${plan.name} (archived)`,
                }))}
              />
              <SelectField
                control={form.control}
                name="billingCycle"
                label="Billing cycle"
                options={[
                  { value: 'monthly', label: 'Monthly' },
                  { value: 'half_yearly', label: 'Half-yearly' },
                  { value: 'yearly', label: 'Yearly' },
                ]}
              />
            </div>

            <div className="space-y-1.5">
              <TextField
                control={form.control}
                name="amount"
                label={`Amount charged per ${cycle === 'yearly' ? 'year' : cycle === 'half_yearly' ? 'half-year' : 'month'}`}
                type="number"
                min={0}
                step="0.01"
                required
              />
              <PriceHint
                list={list}
                amount={amount}
                hasPlan={Boolean(selectedPlan)}
                onUseList={() => form.setValue('amount', list, { shouldDirty: true })}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <SelectField
                control={form.control}
                name="status"
                label="Status"
                options={STATUS_OPTIONS}
              />
              <TextField
                control={form.control}
                name="trialEndsOn"
                label="Trial ends"
                type="date"
                required={status === 'trial'}
              />
              <TextField
                control={form.control}
                name="renewsOn"
                label="Renews on"
                type="date"
                required={status === 'active'}
              />
            </div>

            <MrrPreview current={currentMrr} next={nextMrr} />

            {status === 'suspended' && (
              <Callout>
                Suspending here also switches the school off. Its staff keep their logins but the app
                becomes read-only until the subscription is reinstated.
              </Callout>
            )}

            {selectedPlan && !selectedPlan.isActive && (
              <Callout>
                That plan is archived. Assigning it is allowed — grandfathering an existing customer
                is a normal thing to do — but it is no longer offered to anyone else.
              </Callout>
            )}

            <TextAreaField
              control={form.control}
              name="note"
              label="Note"
              rows={2}
              placeholder="Converted from trial after the Q3 pilot, with the price agreed with the principal."
              description="Recorded against the subscription."
            />

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save subscription
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Extend trial                                                                */
/* -------------------------------------------------------------------------- */

export function ExtendTrialDialog({
  row,
  open,
  onOpenChange,
}: {
  row: SubscriptionRow | null;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<ExtendTrialInput>({
    resolver: zodResolver(extendTrialSchema),
    values: row
      ? { schoolId: row.schoolId, trialEndsOn: row.trialEndsOn ?? today(14), note: '' }
      : undefined,
  });

  if (!row) return null;

  function onSubmit(values: ExtendTrialInput) {
    startTransition(async () => {
      const result = await extendTrial(values);
      if (handleActionResult(form, result, { successMessage: 'Trial extended.' })) {
        onOpenChange(false);
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Extend trial</DialogTitle>
          <DialogDescription>
            {row.schoolName} · currently{' '}
            {row.trialEndsOn ? `ending ${row.trialEndsOn}` : 'has no trial end date'}.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="flex flex-wrap gap-2">
              {[14, 30, 60].map((days) => (
                <Button
                  key={days}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    form.setValue('trialEndsOn', today(days), { shouldDirty: true })
                  }
                >
                  +{days} days
                </Button>
              ))}
            </div>

            <TextField
              control={form.control}
              name="trialEndsOn"
              label="Trial ends on"
              type="date"
              required
            />

            <TextAreaField
              control={form.control}
              name="note"
              label="Note"
              rows={2}
              placeholder="Extended so they can finish the admission cycle before deciding."
            />

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Extend trial
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Status change                                                               */
/* -------------------------------------------------------------------------- */

export function ChangeStatusDialog({
  row,
  intent,
  onClose,
}: {
  row: SubscriptionRow | null;
  /** The status being moved to; null closes the dialog. */
  intent: SubscriptionStatus | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const open = row !== null && intent !== null;

  function confirm() {
    if (!row || !intent) return;
    startTransition(async () => {
      const result = await setSubscriptionStatus({
        schoolId: row.schoolId,
        status: intent,
        reason: reason.trim(),
      });
      if (toastResult(result, `${row.schoolName} is now ${STATUS_LABELS[intent].toLowerCase()}.`)) {
        setReason('');
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) {
          setReason('');
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            Move {row?.schoolName ?? 'this school'} to{' '}
            {intent ? STATUS_LABELS[intent].toLowerCase() : ''}?
          </DialogTitle>
          <DialogDescription>
            {intent ? STATUS_CONSEQUENCE[intent] : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <label htmlFor="status-reason" className="text-sm font-medium">
            Reason <span className="text-destructive">*</span>
          </label>
          <Textarea
            id="status-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            placeholder="Invoice 21 days overdue, fifth reminder sent."
          />
          <p className="text-xs text-muted-foreground">
            At least 10 characters. {reason.trim().length}/10
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={
              intent === 'suspended' || intent === 'cancelled' ? 'destructive' : 'default'
            }
            disabled={pending || reason.trim().length < 10}
            onClick={confirm}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Confirm
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Shared bits                                                                 */
/* -------------------------------------------------------------------------- */

function PriceHint({
  list,
  amount,
  hasPlan,
  onUseList,
}: {
  list: number;
  amount: number;
  hasPlan: boolean;
  onUseList: () => void;
}) {
  if (!hasPlan) {
    return (
      <p className="text-xs text-muted-foreground">
        No plan selected, so there is no list price to compare against.
      </p>
    );
  }

  const matches = Math.abs(list - amount) < 0.005;

  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {matches ? (
        <>List price for this plan and cycle.</>
      ) : (
        <>
          <span className="font-medium text-warning-strong">Custom price.</span>
          <span>List is ₹{formatNumber(list)}.</span>
          <button
            type="button"
            onClick={onUseList}
            className="font-medium text-primary-strong underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Use list price
          </button>
        </>
      )}
    </p>
  );
}

/** The whole point of the dialog: what this change does to recurring revenue. */
function MrrPreview({ current, next }: { current: number; next: number }) {
  const delta = next - current;
  const flat = Math.abs(delta) < 0.005;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-surface px-4 py-3">
      <div>
        <p className="text-xs text-muted-foreground">Paying now, per month</p>
        <p className="text-lg font-semibold tabular-nums">₹{formatNumber(Math.round(current))}</p>
      </div>
      <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div>
        <p className="text-xs text-muted-foreground">After this change</p>
        <p className="text-lg font-semibold tabular-nums">₹{formatNumber(Math.round(next))}</p>
      </div>
      <span
        className={cn(
          'ml-auto rounded-full px-2.5 py-1 text-xs font-medium tabular-nums',
          flat
            ? 'bg-muted text-muted-foreground'
            : delta > 0
              ? 'bg-success-subtle text-success-strong'
              : 'bg-destructive-subtle text-destructive',
        )}
      >
        {flat ? 'No change' : `${delta > 0 ? '+' : '−'}₹${formatNumber(Math.abs(Math.round(delta)))}/mo`}
      </span>
    </div>
  );
}

function Callout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2.5">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
      <p className="text-sm text-foreground/90">{children}</p>
    </div>
  );
}
