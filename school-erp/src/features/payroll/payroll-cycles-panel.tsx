'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useState } from 'react';

import { Banknote, Loader2, Plus, TriangleAlert } from '@/components/icons';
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
import { EmptyState } from '@/components/shared/states';
import { createPayrollCycle } from '@/features/payroll/actions';
import { CYCLE_STATUS_LABELS, currentMonthStart, monthLabel } from '@/features/payroll/schema';
import { useTransition } from '@/hooks/use-transition';
import type { PayrollCycleRow } from '@/types/database';
import { toastResult } from '@/lib/forms';

const STATUS_VARIANT: Record<string, 'outline' | 'secondary' | 'default'> = {
  draft: 'outline',
  locked: 'secondary',
  paid: 'default',
};

export function PayrollCyclesPanel({
  cycles,
  withoutSalary,
}: {
  cycles: PayrollCycleRow[];
  withoutSalary: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(currentMonthStart());

  function create() {
    startTransition(async () => {
      const result = await createPayrollCycle({ month, note: '' });
      const data = toastResult(result, 'Payroll run created.');
      if (data !== undefined) {
        setOpen(false);
        router.refresh();
        if (data && typeof data === 'object' && 'id' in data) {
          router.push(`/payroll/${(data as { id: string }).id}`);
        }
      }
    });
  }

  return (
    <div className="space-y-4">
      {/*
        The run SKIPS anybody with no salary structure — silently, by design,
        because a zero-rupee payslip looks like a decision and this is an
        omission. So the count has to be visible before the run, not discovered
        as a short list afterwards.
      */}
      {withoutSalary > 0 && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <TriangleAlert className="size-4" aria-hidden />
              {withoutSalary} active employee{withoutSalary === 1 ? ' has' : 's have'} no salary on
              record
            </CardTitle>
            <CardDescription>
              A payroll run skips them entirely rather than paying them zero. Set their pay before
              you run the month.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild size="sm" variant="outline">
              <Link href="/payroll/structures">Set salaries</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3">
          <div>
            <CardTitle>Payroll runs</CardTitle>
            <CardDescription>
              One per month. A draft can be re-run as often as you like, and locking freezes the figures.
            </CardDescription>
          </div>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="size-4" aria-hidden />
            New run
          </Button>
        </CardHeader>
        <CardContent>
          {cycles.length === 0 ? (
            <EmptyState
              icon={Banknote}
              title="No payroll runs yet"
              description="Create one for the month you want to pay."
              className="py-8"
            />
          ) : (
            <ul className="divide-y rounded-lg border">
              {cycles.map((cycle) => (
                <li key={cycle.id}>
                  <Link
                    href={`/payroll/${cycle.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-accent/40"
                  >
                    <div>
                      <p className="font-medium">{monthLabel(cycle.month)}</p>
                      <p className="text-xs text-muted-foreground">
                        {cycle.generated_at
                          ? `Last generated ${new Date(cycle.generated_at).toLocaleString()}`
                          : 'Not generated yet'}
                      </p>
                    </div>
                    <Badge variant={STATUS_VARIANT[cycle.status] ?? 'outline'}>
                      {CYCLE_STATUS_LABELS[cycle.status] ?? cycle.status}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>New payroll run</DialogTitle>
            <DialogDescription>
              Choose any date in the month. It is stored as the whole month.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label htmlFor="cycle-month">Month</Label>
            <Input
              id="cycle-month"
              type="date"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={create} disabled={pending || !month}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
