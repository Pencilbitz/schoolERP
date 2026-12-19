'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Loader2, Plus, Save, TriangleAlert } from '@/components/icons';
import { ConsolePanel } from '@/components/console/console-page';
import { FieldGroup, SelectField, SwitchField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Badge } from '@/components/ui/badge';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { createServiceRate, updateServiceRate } from '@/features/platform/settings/actions';
import {
  createServiceRateSchema,
  updateServiceRateSchema,
  type CreateServiceRateInput,
  type UpdateServiceRateInput,
} from '@/features/platform/settings/schema';
import {
  SERVICE_KIND_HINTS,
  SERVICE_KIND_LABELS,
  SERVICE_METRIC_LABELS,
  isWithdrawnMetric,
  type ServiceRate,
} from '@/features/platform/settings/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { formatNumber } from '@/lib/format';

/**
 * The platform's rate card.
 *
 * ── The GST column is the reason this screen exists ───────────────────────
 * Before 0620 there was one rate for everything, on `billing_settings`, applied
 * to the only line an invoice could hold. Software and resold services are
 * different supplies under different SAC codes, and an invoice that taxes them
 * identically because the schema could not hold two numbers is wrong in a way
 * no amount of care at the keyboard could fix. Each row here answers for its
 * own tax.
 *
 * ── Why a blank GST cell is not zero ──────────────────────────────────────
 * Blank means "tax this at the platform's fallback rate"; 0% means "this supply
 * is not taxed". They are opposite instructions, and the table shows the
 * fallback in muted text rather than printing 18% as though it were set here —
 * otherwise clearing an override looks identical to setting it.
 *
 * ── "On N orders" ─────────────────────────────────────────────────────────
 * A rate is safe to change when nobody has bought it. Once an order has, that
 * order keeps its own copy (0620 §3 freezes it), so editing here never
 * re-prices anything already signed — it changes what the NEXT order is
 * offered. The count is shown so an operator can tell which case they are in
 * instead of guessing.
 */

/** The meters a new service may count. Older services keep their own label. */
const METRICS = ['email', 'push', 'storage_gb'] as const;

function rateLabel(rate: number): string {
  /*
    Four decimals, trailing zeros trimmed. ₹0.20 and ₹0.2000 are the same
    money, but a column of ₹0.2000 / ₹0.0500 / ₹12.0000 is harder to read than
    ₹0.20 / ₹0.05 / ₹12 — and rounding to two would hide ₹0.1450, which is a
    real per-message rate and the whole reason the column is numeric(12,4).
  */
  const fixed = rate.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return `₹${fixed}`;
}

export function ServiceRatesPanel({
  rates,
  fallbackGstRate,
  canEdit,
}: {
  rates: ServiceRate[];
  fallbackGstRate: number;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState<ServiceRate | null>(null);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <ConsolePanel
        title="Rate card"
        hint="What each service costs and how it is taxed. A purchase order copies these when it is raised, and keeps its copy."
        module="settings"
        flush
        action={
          canEdit ? (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-4" />
              Add service
            </Button>
          ) : undefined
        }
      >
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Service</TableHead>
                <TableHead>Billed</TableHead>
                <TableHead className="text-right">Rate</TableHead>
                <TableHead className="text-right">Free</TableHead>
                <TableHead className="text-right">GST</TableHead>
                <TableHead>HSN/SAC</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                {canEdit && <TableHead className="w-10" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rates.map((rate) => (
                <TableRow key={rate.id} className={rate.isActive ? undefined : 'opacity-55'}>
                  <TableCell>
                    <div className="font-medium">{rate.name}</div>
                    <div className="text-xs text-muted-foreground">
                      <code>{rate.code}</code>
                      {rate.usageMetric ? ` · ${SERVICE_METRIC_LABELS[rate.usageMetric]}` : ''}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant="secondary">{SERVICE_KIND_LABELS[rate.kind]}</Badge>
                      {rate.billByDefault && <Badge variant="outline">Default</Badge>}
                      {!rate.isActive && <Badge variant="outline">Off</Badge>}
                      {isWithdrawnMetric(rate.usageMetric) && (
                        <Badge variant="outline">No longer sold</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rate.kind === 'subscription' ? (
                      <span className="text-xs text-muted-foreground">On the order</span>
                    ) : (
                      <>
                        {rateLabel(rate.defaultRate)}
                        <span className="text-xs text-muted-foreground"> /{rate.unitLabel}</span>
                      </>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rate.includedFree > 0 ? formatNumber(rate.includedFree) : '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rate.gstRate === null ? (
                      <span className="text-muted-foreground">{fallbackGstRate}%*</span>
                    ) : (
                      `${rate.gstRate}%`
                    )}
                  </TableCell>
                  <TableCell className="text-xs tabular-nums">{rate.hsnSac ?? '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rate.orderCount > 0 ? rate.orderCount : '—'}
                  </TableCell>
                  {canEdit && (
                    <TableCell>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(rate)}>
                        Edit
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
          * falls back to the platform rate above. A blank cell means &ldquo;tax at the
          default&rdquo;, not &ldquo;do not tax&rdquo;.
        </p>
      </ConsolePanel>

      {editing && (
        <EditServiceDialog
          rate={editing}
          fallbackGstRate={fallbackGstRate}
          onClose={() => setEditing(null)}
        />
      )}
      {adding && <AddServiceDialog onClose={() => setAdding(false)} />}
    </>
  );
}

function EditServiceDialog({
  rate,
  fallbackGstRate,
  onClose,
}: {
  rate: ServiceRate;
  fallbackGstRate: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<UpdateServiceRateInput>({
    resolver: zodResolver(updateServiceRateSchema),
    defaultValues: {
      id: rate.id,
      name: rate.name,
      description: rate.description ?? '',
      defaultRate: rate.defaultRate,
      includedFree: rate.includedFree,
      gstRate: rate.gstRate,
      hsnSac: rate.hsnSac ?? '',
      unitLabel: rate.unitLabel,
      isActive: rate.isActive,
      billByDefault: rate.billByDefault,
    },
  });

  function onSubmit(values: UpdateServiceRateInput) {
    startTransition(async () => {
      const saved = handleActionResult(form, await updateServiceRate(values), {
        successMessage: `${values.name} saved.`,
      });
      if (saved !== undefined) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{rate.name}</DialogTitle>
          <DialogDescription>{SERVICE_KIND_HINTS[rate.kind]}</DialogDescription>
        </DialogHeader>

        {rate.orderCount > 0 && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <p className="text-xs text-muted-foreground">
              {rate.orderCount === 1
                ? 'One purchase order already buys this service.'
                : `${rate.orderCount} purchase orders already buy this service.`}{' '}
              Each keeps the price it agreed, so changing the rate here affects only orders raised
              from now on.
            </p>
          </div>
        )}

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <TextField control={form.control} name="name" label="Name" required />
              <TextField
                control={form.control}
                name="unitLabel"
                label="Unit"
                required
                description="message, GB, student — printed on the invoice line."
              />
              <TextField
                control={form.control}
                name="defaultRate"
                label="Rate per unit (₹)"
                type="number"
                step="0.0001"
                min={0}
                disabled={rate.kind === 'subscription'}
                description={
                  rate.kind === 'subscription'
                    ? 'The per-student price lives on each purchase order, not here.'
                    : 'Up to four decimal places, for prices in fractions of a paisa.'
                }
              />
              <TextField
                control={form.control}
                name="includedFree"
                label="Included free per period"
                type="number"
                min={0}
                disabled={rate.kind !== 'usage'}
                description="Deducted before the rate is applied."
              />
              <TextField
                control={form.control}
                name="gstRate"
                label="GST rate (%)"
                type="number"
                step="0.01"
                min={0}
                max={100}
                description={`Clear it to use the platform fallback of ${fallbackGstRate}%.`}
              />
              <TextField
                control={form.control}
                name="hsnSac"
                label="HSN/SAC"
                inputMode="numeric"
                description="The code this supply is classified under."
              />
            </FieldGroup>

            <TextAreaField
              control={form.control}
              name="description"
              label="Description"
              rows={2}
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <SwitchField
                control={form.control}
                name="isActive"
                label="Available"
                description="Off hides it from new orders and stops it being billed on existing ones."
              />
              <SwitchField
                control={form.control}
                name="billByDefault"
                label="Add to new orders"
                description="Pre-selected when a purchase order is raised."
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function AddServiceDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<CreateServiceRateInput>({
    resolver: zodResolver(createServiceRateSchema),
    defaultValues: {
      code: '',
      name: '',
      description: '',
      kind: 'fixed',
      usageMetric: null,
      unitLabel: 'unit',
      defaultRate: 0,
      includedFree: 0,
      gstRate: 18,
      hsnSac: '',
      isActive: true,
      billByDefault: false,
    },
  });

  // `useWatch`, not `form.watch`: the React Compiler cannot memoize the latter
  // and skips the whole component, which is the repo's reason for preferring it
  // everywhere else too.
  const kind = useWatch({ control: form.control, name: 'kind' });

  function onSubmit(values: CreateServiceRateInput) {
    startTransition(async () => {
      const created = handleActionResult(form, await createServiceRate(values), {
        successMessage: `${values.name} added to the rate card.`,
      });
      if (created) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a service</DialogTitle>
          <DialogDescription>
            A metered service is counted from what schools actually do. A one-off is
            charged once, on the first invoice of an order.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="name"
                label="Name"
                required
                description="Printed as the invoice line description."
              />
              <TextField
                control={form.control}
                name="code"
                label="Code"
                required
                placeholder="voice_call"
                description="Lowercase, letters, numbers and underscores. Permanent."
              />
              <SelectField
                control={form.control}
                name="kind"
                label="How it is billed"
                required
                options={[
                  { value: 'usage', label: 'Metered — counted from what the school did' },
                  { value: 'fixed', label: 'One-off — charged once per order' },
                ]}
              />
              <SelectField
                control={form.control}
                name="usageMetric"
                label="What it counts"
                required={kind === 'usage'}
                disabled={kind !== 'usage'}
                allowClear
                clearLabel="Not metered"
                options={METRICS.map((m) => ({ value: m, label: SERVICE_METRIC_LABELS[m] }))}
                description={
                  kind === 'usage'
                    ? 'The meter that answers "how many". Only these are recorded.'
                    : 'A one-off charge is not metered.'
                }
              />
              <TextField control={form.control} name="unitLabel" label="Unit" required />
              <TextField
                control={form.control}
                name="defaultRate"
                label="Rate per unit (₹)"
                type="number"
                step="0.0001"
                min={0}
                required
              />
              <TextField
                control={form.control}
                name="includedFree"
                label="Included free per period"
                type="number"
                min={0}
                disabled={kind !== 'usage'}
              />
              <TextField
                control={form.control}
                name="gstRate"
                label="GST rate (%)"
                type="number"
                step="0.01"
                min={0}
                max={100}
              />
              <TextField
                control={form.control}
                name="hsnSac"
                label="HSN/SAC"
                inputMode="numeric"
                className="sm:col-span-2"
              />
            </FieldGroup>

            <TextAreaField control={form.control} name="description" label="Description" rows={2} />

            <div className="grid gap-3 sm:grid-cols-2">
              <SwitchField control={form.control} name="isActive" label="Available" />
              <SwitchField
                control={form.control}
                name="billByDefault"
                label="Add to new orders"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                Add service
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
