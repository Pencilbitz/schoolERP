'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Loader2, Plus, Save, Trash2, TriangleAlert } from '@/components/icons';
import { ConsolePanel } from '@/components/console/console-page';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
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
import {
  addOrderService,
  previewOrderUsage,
  removeOrderService,
  updateOrderService,
} from '@/features/platform/settings/actions';
import {
  addOrderServiceSchema,
  updateOrderServiceSchema,
  type AddOrderServiceInput,
  type UpdateOrderServiceInput,
} from '@/features/platform/settings/schema';
import {
  SERVICE_KIND_LABELS,
  SERVICE_METRIC_LABELS,
  isWithdrawnMetric,
  type OrderService,
  type ServiceRate,
  type ServiceUsage,
} from '@/features/platform/settings/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { formatNumber, formatRupees } from '@/lib/format';

/**
 * What this order sells, besides seats.
 *
 * ── Why this panel is where usage billing actually happens ────────────────
 * The rate card in platform settings is an offer. This is the agreement. An
 * order copies the catalogue when it is raised and then keeps its copy, so a
 * rate changed centrally never re-prices anything already signed (0620 §3).
 * Which means a school is billed for messages only once a service appears
 * HERE — and migration 0620 deliberately did not backfill one onto live
 * orders, because charging a school for sends it has already made, on the
 * strength of a migration deciding it had bought them, is not a migration's
 * decision to take.
 *
 * ── Add is allowed after approval; re-pricing is not ──────────────────────
 * Agreeing to buy something further is an addendum, settled by a signed
 * annexure rather than by tearing up the contract — so an insert is permitted
 * on an approved order and stamped `is_addendum`, which this table shows as a
 * badge. Changing a price or deleting a line is refused by the database, and
 * the refusal arrives as the sentence it wrote.
 *
 * ── The usage preview ─────────────────────────────────────────────────────
 * Reads the same function the generator reads. "Why is this ₹226" is most of
 * what an operator wants from this screen, and answering it after the invoice
 * exists is too late to be useful.
 */

function rateLabel(rate: number): string {
  const fixed = rate.toFixed(4).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return `₹${fixed}`;
}

/** The first and last day of the month before this one, as `yyyy-MM-dd`. */
function lastClosedMonth(): { from: string; to: string; label: string } {
  const now = new Date();
  const year = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  const month = now.getMonth() === 0 ? 12 : now.getMonth();
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${String(last).padStart(2, '0')}`,
    label: new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }),
  };
}

export function OrderServicesPanel({
  purchaseOrderId,
  services,
  catalogue,
  hasSchool,
  canEdit,
  termsLocked,
}: {
  purchaseOrderId: string;
  services: OrderService[];
  catalogue: ServiceRate[];
  /** Without a school there is nothing to meter, so the preview is hidden. */
  hasSchool: boolean;
  canEdit: boolean;
  /** True once approved: add is still allowed, edit and remove are not. */
  termsLocked: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<OrderService | null>(null);
  const [removing, startRemoving] = useTransition();
  const [previewing, startPreviewing] = useTransition();
  const [usage, setUsage] = useState<ServiceUsage[] | null>(null);

  const window = lastClosedMonth();
  const sold = new Set(services.map((s) => s.serviceCode));
  const addable = catalogue.filter(
    (c) => c.isActive && !isWithdrawnMetric(c.usageMetric) && !sold.has(c.code),
  );
  const metered = services.filter((s) => s.kind === 'usage');

  function onRemove(service: OrderService) {
    startRemoving(async () => {
      const result = await removeOrderService({ id: service.id });
      toastResult(result, `${service.name} removed from this order.`);
      if (result.ok) router.refresh();
    });
  }

  function onPreview() {
    startPreviewing(async () => {
      const result = await previewOrderUsage({
        purchaseOrderId,
        from: window.from,
        to: window.to,
      });
      if (result.ok) setUsage(result.data.usage);
      else toastResult(result);
    });
  }

  const usageByMetric = new Map((usage ?? []).map((u) => [u.metric, u.quantity]));

  return (
    <>
      <ConsolePanel
        title="Services on this order"
        hint="These costs are added to the fee per student. We count what the school sent in the last billing period. That amount goes on the next bill."
        module="subscriptions"
        flush
        action={
          canEdit && addable.length > 0 ? (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-4" />
              {termsLocked ? 'Add as addendum' : 'Add service'}
            </Button>
          ) : undefined
        }
      >
        {services.length === 0 ? (
          <div className="p-5">
            <div className="flex items-start gap-3 rounded-card border border-amber-500/40 bg-amber-500/5 p-4">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-semibold">This order sells seats and nothing else</p>
                <p className="text-xs text-muted-foreground">
                  However much the school sends, its invoices will carry only the per-student line.
                  Add a metered service to bill for messages.
                </p>
              </div>
            </div>
          </div>
        ) : (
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
                  {usage && <TableHead className="text-right">{window.label}</TableHead>}
                  {canEdit && <TableHead className="w-20" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {services.map((service) => {
                  const sent = service.usageMetric
                    ? (usageByMetric.get(service.usageMetric) ?? 0)
                    : null;
                  const billable =
                    sent === null ? null : Math.max(0, sent - service.includedFree);
                  return (
                    <TableRow key={service.id}>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{service.name}</span>
                          {service.isAddendum && <Badge variant="outline">Addendum</Badge>}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          <code>{service.serviceCode}</code>
                          {service.usageMetric
                            ? ` · ${SERVICE_METRIC_LABELS[service.usageMetric]}`
                            : ''}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{SERVICE_KIND_LABELS[service.kind]}</Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {service.kind === 'subscription' ? (
                          <span className="text-xs text-muted-foreground">Per-student rate</span>
                        ) : (
                          <>
                            {rateLabel(service.rate)}
                            <span className="text-xs text-muted-foreground">
                              {' '}
                              /{service.unitLabel}
                            </span>
                          </>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {service.includedFree > 0 ? formatNumber(service.includedFree) : '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{service.gstRate}%</TableCell>
                      <TableCell className="text-xs tabular-nums">
                        {service.hsnSac ?? '—'}
                      </TableCell>
                      {usage && (
                        <TableCell className="text-right tabular-nums">
                          {billable === null ? (
                            '—'
                          ) : (
                            <>
                              <div>{formatNumber(billable)}</div>
                              <div className="text-xs text-muted-foreground">
                                {formatRupees(
                                  Math.round(billable * service.rate * 100) / 100,
                                )}
                              </div>
                            </>
                          )}
                        </TableCell>
                      )}
                      {canEdit && (
                        <TableCell>
                          <div className="flex items-center gap-1">
                            {!termsLocked && (
                              <>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setEditing(service)}
                                >
                                  Edit
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={removing}
                                  onClick={() => onRemove(service)}
                                  aria-label={`Remove ${service.name}`}
                                >
                                  <Trash2 className="size-4" />
                                </Button>
                              </>
                            )}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {hasSchool && metered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
            <p className="text-xs text-muted-foreground">
              {usage
                ? `What this school actually sent in ${window.label} — the same figures the generator would bill.`
                : `Check what this school sent in ${window.label}, before an invoice is cut for it.`}
            </p>
            <Button size="sm" variant="outline" disabled={previewing} onClick={onPreview}>
              {previewing && <Loader2 className="size-4 animate-spin" />}
              {usage ? 'Refresh' : 'Preview usage'}
            </Button>
          </div>
        )}

        {termsLocked && (
          <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
            This order is approved. You can add a service by adding a note to the order. To change the price of an existing service, close this order and make a new one. Existing services cannot be removed from this order.
          </p>
        )}
      </ConsolePanel>

      {adding && (
        <AddServiceDialog
          purchaseOrderId={purchaseOrderId}
          catalogue={addable}
          isAddendum={termsLocked}
          onClose={() => setAdding(false)}
        />
      )}
      {editing && <EditServiceDialog service={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function AddServiceDialog({
  purchaseOrderId,
  catalogue,
  isAddendum,
  onClose,
}: {
  purchaseOrderId: string;
  catalogue: ServiceRate[];
  isAddendum: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<AddOrderServiceInput>({
    resolver: zodResolver(addOrderServiceSchema),
    defaultValues: {
      purchaseOrderId,
      serviceCode: catalogue[0]?.code ?? '',
      rate: catalogue[0]?.defaultRate ?? 0,
      includedFree: catalogue[0]?.includedFree ?? 0,
      gstRate: catalogue[0]?.gstRate ?? 18,
      hsnSac: catalogue[0]?.hsnSac ?? '',
      notes: '',
    },
  });

  // `useWatch` rather than `form.watch` — see the note in the rate-card panel.
  const serviceCode = useWatch({ control: form.control, name: 'serviceCode' });
  const picked = catalogue.find((c) => c.code === serviceCode);

  function onSubmit(values: AddOrderServiceInput) {
    startTransition(async () => {
      const created = handleActionResult(form, await addOrderService(values), {
        successMessage: isAddendum
          ? 'Service added to this order as an addendum.'
          : 'Service added to this order.',
      });
      if (created) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isAddendum ? 'Add a service as an addendum' : 'Add a service'}</DialogTitle>
          <DialogDescription>
            {isAddendum
              ? 'This order is approved, so the addition is stamped and shown as an addendum. It cannot be re-priced or removed afterwards.'
              : 'The rate is copied from the platform rate card and belongs to this order from now on.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <SelectField
              control={form.control}
              name="serviceCode"
              label="Service"
              required
              options={catalogue.map((c) => ({
                value: c.code,
                label: `${c.name} · ${SERVICE_KIND_LABELS[c.kind]}`,
              }))}
              onValueChange={(value) => {
                /*
                  Re-seed the terms from the catalogue when the service
                  changes. Without this, picking Email after Storage leaves
                  ₹12.0000 per GB in the rate box and silently sells email at
                  many times its price.
                */
                const next = catalogue.find((c) => c.code === value);
                if (!next) return;
                form.setValue('rate', next.defaultRate);
                form.setValue('includedFree', next.includedFree);
                form.setValue('gstRate', next.gstRate ?? 18);
                form.setValue('hsnSac', next.hsnSac ?? '');
              }}
              description={picked?.description ?? undefined}
            />

            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="rate"
                label={`Rate per ${picked?.unitLabel ?? 'unit'} (₹)`}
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
                disabled={picked?.kind !== 'usage'}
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
              <TextField control={form.control} name="hsnSac" label="HSN/SAC" inputMode="numeric" />
            </FieldGroup>

            <TextAreaField
              control={form.control}
              name="notes"
              label="Note"
              rows={2}
              placeholder="Agreed on the call of 28 Nov; annexure signed."
            />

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

function EditServiceDialog({
  service,
  onClose,
}: {
  service: OrderService;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<UpdateOrderServiceInput>({
    resolver: zodResolver(updateOrderServiceSchema),
    defaultValues: {
      id: service.id,
      rate: service.rate,
      includedFree: service.includedFree,
      gstRate: service.gstRate,
      hsnSac: service.hsnSac ?? '',
      notes: service.notes ?? '',
    },
  });

  function onSubmit(values: UpdateOrderServiceInput) {
    startTransition(async () => {
      const saved = handleActionResult(form, await updateOrderService(values), {
        successMessage: `${service.name} saved.`,
      });
      if (saved !== undefined) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{service.name}</DialogTitle>
          <DialogDescription>
            What this order pays for {service.name.toLowerCase()}. Frozen the moment the order is
            approved.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="rate"
                label={`Rate per ${service.unitLabel} (₹)`}
                type="number"
                step="0.0001"
                min={0}
                required
                disabled={service.kind === 'subscription'}
                description={
                  service.kind === 'subscription'
                    ? 'The per-student price is set on the order itself.'
                    : undefined
                }
              />
              <TextField
                control={form.control}
                name="includedFree"
                label="Included free per period"
                type="number"
                min={0}
                disabled={service.kind !== 'usage'}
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
              <TextField control={form.control} name="hsnSac" label="HSN/SAC" inputMode="numeric" />
            </FieldGroup>

            <TextAreaField control={form.control} name="notes" label="Note" rows={2} />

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
