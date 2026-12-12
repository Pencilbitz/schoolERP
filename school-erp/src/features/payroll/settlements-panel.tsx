'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Check, Loader2, RefreshCw, UserRoundX } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import {
  openSettlement,
  recomputeSettlement,
  setSettlementStatus,
} from '@/features/payroll/actions';
import {
  SETTLEMENT_SOURCE_LABELS,
  SETTLEMENT_STATUS_LABELS,
} from '@/features/payroll/schema';
import { useTransition } from '@/hooks/use-transition';
import type { StaffSettlementLineRow, StaffSettlementRow } from '@/types/database';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';

export interface PendingExit {
  exitId: string;
  staffId: string;
  staffName: string;
  employeeNo: string | null;
  lastWorkingDay: string;
  status: string;
}

export interface SettlementRow extends StaffSettlementRow {
  staffName: string;
  employeeNo: string | null;
  lines: StaffSettlementLineRow[];
}

const STATUS_VARIANT: Record<string, 'outline' | 'secondary' | 'default'> = {
  draft: 'outline',
  approved: 'secondary',
  paid: 'default',
};

export function SettlementsPanel({
  settlements,
  pendingExits,
  canApprove,
}: {
  settlements: SettlementRow[];
  pendingExits: PendingExit[];
  canApprove: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [openId, setOpenId] = useState<string | null>(null);

  function run(action: () => Promise<unknown>, message: string) {
    startTransition(async () => {
      const result = (await action()) as Parameters<typeof toastResult>[0];
      if (toastResult(result, message) !== undefined) router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {/*
        An approved exit with no settlement is the actionable row: somebody has
        agreed the person may go and nobody has worked out what they are owed.
      */}
      {pendingExits.length > 0 && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <UserRoundX className="size-4" aria-hidden />
              {pendingExits.length} approved exit
              {pendingExits.length === 1 ? '' : 's'} with nothing settled
            </CardTitle>
            <CardDescription>
              Opening a settlement works out unpaid salary, pays out whatever leave is left,
              adds gratuity if the service qualifies, and deducts anything
              still owed on a loan.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {pendingExits.map((exit) => (
              <div
                key={exit.exitId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2"
              >
                <div>
                  <p className="font-medium">{exit.staffName}</p>
                  <p className="text-xs text-muted-foreground">
                    Last working day {formatDate(exit.lastWorkingDay)}
                    {exit.employeeNo ? ` · ${exit.employeeNo}` : ''}
                  </p>
                </div>
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    run(() => openSettlement(exit.exitId), 'Settlement prepared.')
                  }
                >
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Settle
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Full &amp; final settlements</CardTitle>
          <CardDescription>
            A draft can be recomputed as often as you like. Approving freezes the figures — from
            then on they are what somebody was told they would receive.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {settlements.length === 0 ? (
            <EmptyState
              icon={UserRoundX}
              title="Nothing settled yet"
              description="Settlements appear here once an approved exit is worked out."
              className="py-8"
            />
          ) : (
            <ul className="divide-y rounded-lg border">
              {settlements.map((row) => {
                const expanded = openId === row.id;
                return (
                  <li key={row.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        className="text-left"
                        onClick={() => setOpenId(expanded ? null : row.id)}
                      >
                        <p className="flex items-center gap-2 font-medium">
                          {row.staffName}
                          <Badge variant={STATUS_VARIANT[row.status] ?? 'outline'}>
                            {SETTLEMENT_STATUS_LABELS[row.status] ?? row.status}
                          </Badge>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Last working day {formatDate(row.last_working_day)}
                          {row.service_years != null && ` · ${row.service_years} years of service`}
                        </p>
                      </button>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-lg font-semibold tabular-nums">
                          {formatCurrency(row.net)}
                        </span>
                        {row.status === 'draft' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() =>
                              run(() => recomputeSettlement(row.id), 'Settlement recomputed.')
                            }
                          >
                            <RefreshCw className="size-4" aria-hidden />
                            Recompute
                          </Button>
                        )}
                        {row.status === 'draft' && canApprove && (
                          <ConfirmDialog
                            trigger={
                              <Button size="sm" disabled={pending}>
                                Approve
                              </Button>
                            }
                            title="Approve this settlement?"
                            description={`${formatCurrency(row.net)} becomes the figure ${row.staffName} is told they will receive. It can be reopened, which will un-encash the leave it took.`}
                            confirmLabel="Approve"
                            onConfirm={async () =>
                              run(
                                () => setSettlementStatus(row.id, 'approved'),
                                'Settlement approved.',
                              )
                            }
                          />
                        )}
                        {row.status === 'approved' && canApprove && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={pending}
                              onClick={() =>
                                run(
                                  () => setSettlementStatus(row.id, 'draft'),
                                  'Settlement reopened.',
                                )
                              }
                            >
                              Reopen
                            </Button>
                            <ConfirmDialog
                              trigger={
                                <Button size="sm" disabled={pending}>
                                  <Check className="size-4" aria-hidden />
                                  Mark paid
                                </Button>
                              }
                              title="Mark this settlement as paid?"
                              description="This records that the money has gone out, closes any outstanding loan, and cannot be undone."
                              confirmLabel="Mark paid"
                              onConfirm={async () =>
                                run(
                                  () => setSettlementStatus(row.id, 'paid'),
                                  'Settlement marked paid.',
                                )
                              }
                            />
                          </>
                        )}
                      </div>
                    </div>

                    {expanded && (
                      <table className="mt-3 w-full text-sm">
                        <tbody className="divide-y divide-border">
                          {row.lines.map((line) => (
                            <tr key={line.id}>
                              <td className="py-1.5">
                                {line.label}
                                <span className="ml-2 text-xs text-muted-foreground">
                                  {SETTLEMENT_SOURCE_LABELS[line.source] ?? line.source}
                                </span>
                              </td>
                              <td className="py-1.5 text-right tabular-nums">
                                {line.kind === 'deduction' ? '−' : ''}
                                {formatCurrency(line.amount)}
                              </td>
                            </tr>
                          ))}
                          <tr className="font-medium">
                            <td className="py-1.5">Net payable</td>
                            <td className="py-1.5 text-right tabular-nums">
                              {formatCurrency(row.net)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
