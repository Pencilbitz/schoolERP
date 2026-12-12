'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Loader2, TriangleAlert, Wallet } from '@/components/icons';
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
import { saveSalaryStructure } from '@/features/payroll/actions';
import { CALC_LABELS } from '@/features/payroll/schema';
import { useTransition } from '@/hooks/use-transition';
import type { PayrollComponentRow, SalaryStructureLineRow, SalaryStructureRow } from '@/types/database';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

export interface StructureRow {
  staffId: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
  structure: SalaryStructureRow | null;
  lines: SalaryStructureLineRow[];
}

export function SalaryStructuresPanel({
  rows,
  components,
}: {
  rows: StructureRow[];
  components: PayrollComponentRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState<StructureRow | null>(null);
  const [basic, setBasic] = useState('');
  const [from, setFrom] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const active = components.filter((component) => component.is_active);

  function open(row: StructureRow) {
    setEditing(row);
    setBasic(row.structure ? String(row.structure.basic) : '');
    setFrom(row.structure?.effective_from ?? new Date().toISOString().slice(0, 10));
    setPicked(
      row.structure
        ? new Set(row.lines.map((line) => line.component_id))
        : // A new structure starts with every active component ticked. That is
          // the shape almost every school wants, and un-ticking two is less
          // work than ticking nine.
          new Set(active.map((component) => component.id)),
    );
  }

  function save() {
    if (!editing) return;
    startTransition(async () => {
      const result = await saveSalaryStructure({
        staff_id: editing.staffId,
        basic,
        effective_from: from,
        lines: [...picked].map((id) => ({ component_id: id })),
      });
      if (toastResult(result, 'Salary saved.') !== undefined) {
        setEditing(null);
        router.refresh();
      }
    });
  }

  const missing = rows.filter((row) => !row.structure).length;

  return (
    <div className="space-y-4">
      {missing > 0 && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <TriangleAlert className="size-4" aria-hidden />
              {missing} employee{missing === 1 ? '' : 's'} without a salary
            </CardTitle>
            <CardDescription>
              A payroll run skips anybody with no structure — they get no payslip at all rather than
              a zero one.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Salaries</CardTitle>
          <CardDescription>
            Basic pay, and which components each person gets. Changing a salary closes the old one
            and opens a new one from the date you give, so past payslips keep their own figures.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Employee</th>
                  <th className="px-3 py-2 font-medium">Department</th>
                  <th className="px-3 py-2 text-right font-medium">Basic</th>
                  <th className="px-3 py-2 text-right font-medium">Components</th>
                  <th className="px-3 py-2 font-medium">Since</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  <tr key={row.staffId}>
                    <td className="px-3 py-2">
                      <p className="font-medium">{row.name}</p>
                      {row.employeeNo && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {row.employeeNo}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{row.department ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {row.structure ? (
                        formatCurrency(row.structure.basic)
                      ) : (
                        <Badge variant="outline">Not set</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {row.structure ? row.lines.length : '—'}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {row.structure?.effective_from ?? '—'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" variant="ghost" onClick={() => open(row)}>
                        {row.structure ? 'Revise' : 'Set salary'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(next) => !next && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader icon={Wallet}>
            <DialogTitle>
              {editing?.name}
            </DialogTitle>
            <DialogDescription>
              Everything set as a percentage is a percentage of basic, never of the running total.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="ss-basic">Basic pay (per month)</Label>
                <Input
                  id="ss-basic"
                  type="number"
                  min={0}
                  value={basic}
                  onChange={(event) => setBasic(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ss-from">Effective from</Label>
                <Input
                  id="ss-from"
                  type="date"
                  value={from}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">Components on this payslip</p>
              <div className="max-h-64 space-y-2 overflow-y-auto">
                {active.map((component) => (
                  <div key={component.id} className="flex items-start gap-3">
                    <Checkbox
                      checked={picked.has(component.id)}
                      onCheckedChange={(next) => {
                        const copy = new Set(picked);
                        if (next) copy.add(component.id);
                        else copy.delete(component.id);
                        setPicked(copy);
                      }}
                      className="mt-0.5"
                    />
                    <div className="space-y-0.5 leading-none">
                      <Label className="cursor-pointer">
                        {component.name}
                        <Badge
                          variant={component.kind === 'earning' ? 'secondary' : 'outline'}
                          className="ml-2 text-xs"
                        >
                          {component.kind}
                        </Badge>
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {CALC_LABELS[component.calc] ?? component.calc}
                        {component.calc === 'percent_of_basic' && ` · ${component.value}%`}
                        {component.calc === 'fixed' && ` · ${formatCurrency(component.value)}`}
                        {!component.prorate && ' · not reduced by absence'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={save} disabled={pending || basic === ''}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save salary
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
