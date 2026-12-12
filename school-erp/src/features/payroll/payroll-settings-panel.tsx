'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Check, Loader2, Plus } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { saveComponent, savePayrollSettings, setComponentActive } from '@/features/payroll/actions';
import { CALC_LABELS } from '@/features/payroll/schema';
import { useTransition } from '@/hooks/use-transition';
import type {
  PayrollComponentRow,
  PayrollComponentSlabRow,
  PayrollSettingsRow,
} from '@/types/database';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

const BLANK = {
  code: '',
  name: '',
  kind: 'earning' as 'earning' | 'deduction',
  calc: 'fixed' as 'fixed' | 'percent_of_basic' | 'slab',
  value: 0,
  prorate: true,
  in_gross: true,
  taxable: true,
  is_active: true,
  sort_order: 100,
};

export function PayrollSettingsPanel({
  components,
  slabs,
  settings,
}: {
  components: PayrollComponentRow[];
  slabs: PayrollComponentSlabRow[];
  settings: PayrollSettingsRow | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<(typeof BLANK & { id?: string }) | null>(null);

  const [form, setForm] = useState({
    lop_mode: settings?.lop_mode ?? 'proportionate',
    lop_percent: settings?.lop_percent ?? 100,
    period_basis: settings?.period_basis ?? 'calendar',
    rounding: settings?.rounding ?? 'nearest',
    round_to: settings?.round_to ?? 1,
    pay_day: settings?.pay_day ?? 1,
  });

  function run(action: () => Promise<unknown>, message: string) {
    startTransition(async () => {
      const result = (await action()) as Parameters<typeof toastResult>[0];
      if (toastResult(result, message) !== undefined) {
        setDraft(null);
        router.refresh();
      }
    });
  }

  const earnings = components.filter((component) => component.kind === 'earning');
  const deductions = components.filter((component) => component.kind === 'deduction');

  function renderList(list: PayrollComponentRow[]) {
    return list.map((component) => {
      const mine = slabs.filter((slab) => slab.component_id === component.id);
      return (
        <div
          key={component.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
        >
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 font-medium">
              {component.name}
              <Badge variant="outline" className="font-mono text-xs">
                {component.code}
              </Badge>
              {!component.is_active && <Badge variant="outline">Inactive</Badge>}
            </p>
            <p className="text-xs text-muted-foreground">
              {CALC_LABELS[component.calc] ?? component.calc}
              {component.calc === 'percent_of_basic' && ` · ${component.value}% of basic`}
              {component.calc === 'fixed' && ` · ${formatCurrency(component.value)}`}
              {component.calc === 'slab' && ` · ${mine.length} band(s)`}
              {component.prorate ? ' · reduced by absence' : ' · charged in full'}
            </p>
          </div>
          <div className="flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setDraft({
                  id: component.id,
                  code: component.code,
                  name: component.name,
                  kind: component.kind,
                  calc: component.calc,
                  value: component.value,
                  prorate: component.prorate,
                  in_gross: component.in_gross,
                  taxable: component.taxable,
                  is_active: component.is_active,
                  sort_order: component.sort_order,
                })
              }
            >
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() =>
                run(
                  () => setComponentActive(component.id, !component.is_active),
                  component.is_active ? 'Component deactivated.' : 'Component reactivated.',
                )
              }
            >
              {component.is_active ? 'Deactivate' : 'Reactivate'}
            </Button>
          </div>
        </div>
      );
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div>
              <CardTitle>Earnings</CardTitle>
              <CardDescription>What adds to someone&apos;s pay.</CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDraft({ ...BLANK, kind: 'earning' })}
            >
              <Plus className="size-4" aria-hidden />
              Add
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">{renderList(earnings)}</CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <div>
              <CardTitle>Deductions</CardTitle>
              <CardDescription>
                What comes off it. Statutory ones are normally charged in full whatever the
                attendance.
              </CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setDraft({ ...BLANK, kind: 'deduction', prorate: false, in_gross: false })
              }
            >
              <Plus className="size-4" aria-hidden />
              Add
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">{renderList(deductions)}</CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>How a month is worked out</CardTitle>
          <CardDescription>
            These decide the denominator every prorated component is divided by.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
            <div className="space-y-1.5">
              <Label>A month&apos;s days are</Label>
              <Select
                value={form.period_basis}
                onValueChange={(value) =>
                  setForm({ ...form, period_basis: value as typeof form.period_basis })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="calendar">Every calendar day</SelectItem>
                  <SelectItem value="working_days">Only days the school is open</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Calendar matches what most offer letters describe.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>A lost day costs</Label>
              <Select
                value={form.lop_mode}
                onValueChange={(value) =>
                  setForm({ ...form, lop_mode: value as typeof form.lop_mode })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="proportionate">A full day&apos;s pay</SelectItem>
                  <SelectItem value="percentage">A percentage of a day</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.lop_mode === 'percentage' && (
              <div className="space-y-1.5">
                <Label htmlFor="lop-pct">Percentage</Label>
                <Input
                  id="lop-pct"
                  type="number"
                  min={0}
                  max={100}
                  value={form.lop_percent}
                  onChange={(event) =>
                    setForm({ ...form, lop_percent: Number(event.target.value) })
                  }
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Round amounts</Label>
              <Select
                value={form.rounding}
                onValueChange={(value) =>
                  setForm({ ...form, rounding: value as typeof form.rounding })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not at all (to the paisa)</SelectItem>
                  <SelectItem value="nearest">To the nearest</SelectItem>
                  <SelectItem value="up">Always up</SelectItem>
                  <SelectItem value="down">Always down</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pay-day">Salary paid on day</Label>
              <Input
                id="pay-day"
                type="number"
                min={1}
                max={28}
                value={form.pay_day}
                onChange={(event) => setForm({ ...form, pay_day: Number(event.target.value) })}
              />
            </div>
          </div>

          <div className="border-t pt-4">
            <Button
              disabled={pending}
              onClick={() => run(() => savePayrollSettings(form), 'Payroll settings saved.')}
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Check className="size-4" aria-hidden />
              )}
              Save
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog open={draft !== null} onOpenChange={(next) => !next && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? 'Edit component' : 'New component'}</DialogTitle>
            <DialogDescription>
              A percentage is always of basic pay, never of the running total.
            </DialogDescription>
          </DialogHeader>

          {draft && (
            <div className="grid gap-3 py-2">
              <div className="grid grid-cols-[1fr_2fr] gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="pc-code">Code</Label>
                  <Input
                    id="pc-code"
                    value={draft.code}
                    onChange={(event) =>
                      setDraft({ ...draft, code: event.target.value.toUpperCase() })
                    }
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pc-name">Name</Label>
                  <Input
                    id="pc-name"
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Worked out as</Label>
                  <Select
                    value={draft.calc}
                    onValueChange={(value) =>
                      setDraft({ ...draft, calc: value as typeof draft.calc })
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="fixed">Fixed amount</SelectItem>
                      <SelectItem value="percent_of_basic">% of basic</SelectItem>
                      <SelectItem value="slab">Slab table</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {draft.calc !== 'slab' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="pc-value">
                      {draft.calc === 'percent_of_basic' ? 'Percentage' : 'Amount'}
                    </Label>
                    <Input
                      id="pc-value"
                      type="number"
                      min={0}
                      value={draft.value}
                      onChange={(event) => setDraft({ ...draft, value: Number(event.target.value) })}
                    />
                  </div>
                )}
              </div>

              <div className="flex items-start gap-3">
                <Checkbox
                  checked={draft.prorate}
                  onCheckedChange={(next) => setDraft({ ...draft, prorate: Boolean(next) })}
                  className="mt-0.5"
                />
                <div className="space-y-0.5 leading-none">
                  <Label className="cursor-pointer">Reduced by absence</Label>
                  <p className="text-xs text-muted-foreground">
                    On for anything earned by being at work. Off for a statutory deduction, which is
                    charged on the month rather than the days.
                  </p>
                </div>
              </div>

              {draft.kind === 'earning' && (
                <div className="flex items-start gap-3">
                  <Checkbox
                    checked={draft.in_gross}
                    onCheckedChange={(next) => setDraft({ ...draft, in_gross: Boolean(next) })}
                    className="mt-0.5"
                  />
                  <Label className="cursor-pointer leading-none">
                    Counts toward gross (and anything computed from it)
                  </Label>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              disabled={pending || !draft?.code || !draft?.name}
              onClick={() =>
                draft &&
                run(
                  () => saveComponent(draft.id ?? null, draft),
                  draft.id ? 'Component updated.' : 'Component added.',
                )
              }
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
