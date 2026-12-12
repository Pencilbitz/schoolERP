'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { HandCoins, Loader2, Plus } from '@/components/icons';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { closeLoan, grantLoan } from '@/features/payroll/actions';
import { currentMonthStart, monthLabel } from '@/features/payroll/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

export interface LoanRow {
  loanId: string;
  staffId: string;
  staffName: string;
  employeeNo: string | null;
  kind: string;
  principal: number;
  instalment: number;
  recovered: number;
  waived: number;
  outstanding: number;
  nextDue: string | null;
  status: string;
}

export function LoansPanel({
  loans,
  staff,
  canApprove,
}: {
  loans: LoanRow[];
  staff: { id: string; name: string; employeeNo: string | null }[];
  canApprove: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    staff_id: '',
    kind: 'loan',
    principal: '',
    instalment: '',
    start_month: currentMonthStart(),
    reason: '',
  });

  function run(action: () => Promise<unknown>, message: string) {
    startTransition(async () => {
      const result = (await action()) as Parameters<typeof toastResult>[0];
      if (toastResult(result, message) !== undefined) {
        setOpen(false);
        router.refresh();
      }
    });
  }

  const active = loans.filter((loan) => loan.status === 'active');
  const totalOut = active.reduce((sum, loan) => sum + Number(loan.outstanding), 0);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Loans and advances</CardTitle>
            <CardDescription>
              Recovered automatically from the payslip, one instalment a month. A recovery is never
              reduced by absence — the debt does not shrink because somebody was away.
              {active.length > 0 && (
                <>
                  {' '}
                  <strong>{formatCurrency(totalOut)}</strong> outstanding across {active.length}{' '}
                  active {active.length === 1 ? 'loan' : 'loans'}.
                </>
              )}
            </CardDescription>
          </div>
          {canApprove && (
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="size-4" aria-hidden />
              Grant
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {loans.length === 0 ? (
            <EmptyState
              icon={HandCoins}
              title="Nothing lent yet"
              description="A loan or salary advance recorded here is recovered from the payslip automatically."
              className="py-8"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Employee</th>
                    <th className="px-3 py-2 font-medium">Kind</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="px-3 py-2 text-right font-medium">Per month</th>
                    <th className="px-3 py-2 text-right font-medium">Recovered</th>
                    <th className="px-3 py-2 text-right font-medium">Outstanding</th>
                    <th className="px-3 py-2 font-medium">Next due</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {loans.map((loan) => (
                    <tr key={loan.loanId}>
                      <td className="px-3 py-2">
                        <p className="font-medium">{loan.staffName}</p>
                        {loan.employeeNo && (
                          <span className="font-mono text-xs text-muted-foreground">
                            {loan.employeeNo}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant="outline" className="capitalize">
                          {loan.kind}
                        </Badge>
                        {loan.status !== 'active' && (
                          <Badge variant="secondary" className="ml-1 capitalize">
                            {loan.status}
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCurrency(loan.principal)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCurrency(loan.instalment)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCurrency(loan.recovered)}
                        {Number(loan.waived) > 0 && (
                          <span className="ml-1 text-xs text-muted-foreground">
                            (+{formatCurrency(loan.waived)} waived)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">
                        {formatCurrency(loan.outstanding)}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {loan.nextDue ? monthLabel(loan.nextDue) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {loan.status === 'active' && canApprove && (
                          <ConfirmDialog
                            trigger={
                              <Button size="sm" variant="ghost" disabled={pending}>
                                Close
                              </Button>
                            }
                            title="Close this loan?"
                            description={`Anything still outstanding (${formatCurrency(loan.outstanding)}) is written off, and nothing further is recovered from the payslip.`}
                            confirmLabel="Close and write off"
                            destructive
                            onConfirm={async () =>
                              run(() => closeLoan(loan.loanId), 'Loan closed.')
                            }
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Grant a loan or advance</DialogTitle>
            <DialogDescription>
              The schedule is built for you, and the last instalment absorbs whatever does not
              divide evenly.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 py-2">
            <div className="space-y-1.5">
              <Label>Employee</Label>
              <Select
                value={form.staff_id}
                onValueChange={(value) => setForm({ ...form, staff_id: value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose an employee" />
                </SelectTrigger>
                <SelectContent>
                  {staff.map((person) => (
                    <SelectItem key={person.id} value={person.id}>
                      {person.name}
                      {person.employeeNo ? ` · ${person.employeeNo}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Kind</Label>
                <Select
                  value={form.kind}
                  onValueChange={(value) => setForm({ ...form, kind: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="loan">Loan</SelectItem>
                    <SelectItem value="advance">Salary advance</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="loan-start">First instalment</Label>
                <Input
                  id="loan-start"
                  type="date"
                  value={form.start_month}
                  onChange={(event) => setForm({ ...form, start_month: event.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="loan-amt">Amount</Label>
                <Input
                  id="loan-amt"
                  type="number"
                  min={1}
                  value={form.principal}
                  onChange={(event) => setForm({ ...form, principal: event.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="loan-inst">Recover per month</Label>
                <Input
                  id="loan-inst"
                  type="number"
                  min={1}
                  value={form.instalment}
                  onChange={(event) => setForm({ ...form, instalment: event.target.value })}
                />
              </div>
            </div>

            {form.principal && form.instalment && Number(form.instalment) > 0 && (
              <p className="text-xs text-muted-foreground">
                {Math.ceil(Number(form.principal) / Number(form.instalment))} instalment
                {Math.ceil(Number(form.principal) / Number(form.instalment)) === 1 ? '' : 's'},
                starting {form.start_month ? monthLabel(form.start_month) : ''}.
              </p>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="loan-reason">Reason</Label>
              <Input
                id="loan-reason"
                value={form.reason}
                onChange={(event) => setForm({ ...form, reason: event.target.value })}
                placeholder="Optional"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button
              disabled={pending || !form.staff_id || !form.principal || !form.instalment}
              onClick={() => run(() => grantLoan(form), 'Loan recorded and scheduled.')}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Grant
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
