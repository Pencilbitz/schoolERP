'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Check, Loader2, Lock, LockOpen, Play, Receipt } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { generatePayroll, setCycleStatus, waivePayrollLop } from '@/features/payroll/actions';
import { CYCLE_STATUS_LABELS, monthLabel } from '@/features/payroll/schema';
import type { PayrollItemWithStaff } from '@/features/payroll/queries';
import { useTransition } from '@/hooks/use-transition';
import type { PayrollCycleRow } from '@/types/database';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

export function PayrollRunPanel({
  cycle,
  items,
  canApprove,
}: {
  cycle: PayrollCycleRow;
  items: PayrollItemWithStaff[];
  canApprove: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [waiving, setWaiving] = useState<PayrollItemWithStaff | null>(null);
  const [waiveDays, setWaiveDays] = useState('0');

  const isDraft = cycle.status === 'draft';

  const totals = items.reduce(
    (acc, item) => ({
      gross: acc.gross + Number(item.gross),
      deductions: acc.deductions + Number(item.deductions),
      net: acc.net + Number(item.net),
    }),
    { gross: 0, deductions: 0, net: 0 },
  );

  function run(action: () => Promise<unknown>, message: string) {
    startTransition(async () => {
      const result = (await action()) as Parameters<typeof toastResult>[0];
      if (toastResult(result, message) !== undefined) {
        setWaiving(null);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              {monthLabel(cycle.month)}
              <Badge variant={isDraft ? 'outline' : 'secondary'}>
                {CYCLE_STATUS_LABELS[cycle.status] ?? cycle.status}
              </Badge>
            </CardTitle>
            <CardDescription>
              {cycle.period_start && cycle.period_end
                ? `Paid for ${cycle.period_start} to ${cycle.period_end}`
                : 'Not generated yet — run it to work out everybody’s days and pay.'}
            </CardDescription>
          </div>

          <div className="flex flex-wrap gap-2">
            {isDraft && (
              <Button
                size="sm"
                disabled={pending}
                onClick={() => run(() => generatePayroll(cycle.id), 'Payroll generated.')}
              >
                {pending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Play className="size-4" aria-hidden />
                )}
                {items.length > 0 ? 'Re-run' : 'Generate'}
              </Button>
            )}

            {/*
              Locking is where the figures stop moving. Gated on `approve`
              rather than `edit` — 0164 enforces that too, so a clerk without
              the grant simply does not see the button rather than pressing it
              and being refused.
            */}
            {isDraft && items.length > 0 && canApprove && (
              <ConfirmDialog
                trigger={
                  <Button size="sm" variant="outline" disabled={pending}>
                    <Lock className="size-4" aria-hidden />
                    Lock
                  </Button>
                }
                title="Lock this payroll run?"
                description="The figures are locked. Attendance corrections made after this will not change anyone's pay for this month."
                confirmLabel="Lock"
                onConfirm={async () => run(() => setCycleStatus(cycle.id, 'locked'), 'Payroll locked.')}
              />
            )}

            {cycle.status === 'locked' && canApprove && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => run(() => setCycleStatus(cycle.id, 'draft'), 'Payroll reopened.')}
                >
                  <LockOpen className="size-4" aria-hidden />
                  Reopen
                </Button>
                <ConfirmDialog
                  trigger={
                    <Button size="sm" disabled={pending}>
                      <Check className="size-4" aria-hidden />
                      Mark paid
                    </Button>
                  }
                  title="Mark this payroll as paid?"
                  description="This records that the money has gone out. A paid run can never be reopened."
                  confirmLabel="Mark paid"
                  onConfirm={async () => run(() => setCycleStatus(cycle.id, 'paid'), 'Payroll marked paid.')}
                />
              </>
            )}
          </div>
        </CardHeader>

        {items.length > 0 && (
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-3 2xl:grid-fill-3">
              {(
                [
                  ['Gross', totals.gross],
                  ['Deductions', totals.deductions],
                  ['Net payable', totals.net],
                ] as const
              ).map(([label, value], index) => (
                <div key={label} className="rounded-lg border px-4 py-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
                  <p
                    className={
                      index === 2 ? 'text-lg font-semibold tabular-nums' : 'text-lg tabular-nums'
                    }
                  >
                    {formatCurrency(value)}
                  </p>
                </div>
              ))}
            </div>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Employees in this run</CardTitle>
          <CardDescription>
            Days lost come from approved unpaid leave, from days the office marked absent, and from
            half days — a half-day status or the shift rules — which lose half. A day that is more
            than one of these counts once.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title="Nothing generated yet"
              description="Run the month to calculate everyone's days and pay. Anyone without a salary on record is skipped."
              className="py-8"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Employee</th>
                    <th className="px-3 py-2 text-right font-medium">Days</th>
                    <th className="px-3 py-2 text-right font-medium">Lost</th>
                    <th className="px-3 py-2 text-right font-medium">Gross</th>
                    <th className="px-3 py-2 text-right font-medium">Deductions</th>
                    <th className="px-3 py-2 text-right font-medium">Net</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-2">
                        <p className="font-medium">{item.staff_name}</p>
                        {item.employee_no && (
                          <span className="font-mono text-xs text-muted-foreground">
                            {item.employee_no}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {item.payable_days}/{item.working_days}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {Number(item.lop_days) === 0 ? (
                          '—'
                        ) : (
                          <span className="text-destructive">{item.lop_days}</span>
                        )}
                        {Number(item.lop_waived) > 0 && (
                          <span className="ml-1 text-xs text-muted-foreground">
                            ({item.lop_waived} forgiven)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(item.gross)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCurrency(item.deductions)}
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">
                        {formatCurrency(item.net)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1">
                          {isDraft && Number(item.lop_days) + Number(item.lop_waived) > 0 && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setWaiving(item);
                                setWaiveDays(String(item.lop_waived));
                              }}
                            >
                              Forgive
                            </Button>
                          )}
                          <Button asChild size="sm" variant="ghost">
                            <Link href={`/payroll/payslip/${item.id}`}>Payslip</Link>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={waiving !== null} onOpenChange={(next) => !next && setWaiving(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Forgive lost days</DialogTitle>
            <DialogDescription>
              {waiving && (
                <>
                  {waiving.staff_name} lost{' '}
                  {Number(waiving.lop_days) + Number(waiving.lop_waived)} day
                  {Number(waiving.lop_days) + Number(waiving.lop_waived) === 1 ? '' : 's'}. Forgiving
                  them pays those days and survives a re-run.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label htmlFor="waive-days">Days to forgive</Label>
            <Input
              id="waive-days"
              type="number"
              min={0}
              step={0.5}
              max={waiving ? Number(waiving.lop_days) + Number(waiving.lop_waived) : 0}
              value={waiveDays}
              onChange={(event) => setWaiveDays(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setWaiving(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                waiving &&
                run(
                  () => waivePayrollLop({ item_id: waiving.id, days: waiveDays }),
                  'Days forgiven and pay recalculated.',
                )
              }
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Forgive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
