'use client';

import { Undo2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { withdrawWaiver } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { WaiverKind, WaiverStatus } from '@/types/database';

export interface WaiverRow {
  id: string;
  studentName: string;
  admissionNo: string | null;
  headName: string;
  /**
   * Fee money or the penalty on it (0178).
   *
   * Shown rather than left to be inferred from the amount: a ₹120 row against
   * "Tuition Fee" is a late fee, and read as a fee waiver it looks like a
   * clerical error somebody will go and "correct".
   */
  kind: WaiverKind;
  amount: number;
  status: WaiverStatus;
  reason: string;
  requestedOn: string;
  requestedBy: string | null;
  decidedOn: string | null;
  decidedBy: string | null;
  decisionRemark: string | null;
}

/**
 * How each state reads.
 *
 * Approved is the loud one. On the concession queue pending is the colour that
 * carries the warning, because a pending concession is a promise the school has
 * not agreed to; here the opposite is true — a pending waiver has changed
 * nothing, and an APPROVED one is money that has stopped being collectable.
 */
const STATUS_PILL: Record<WaiverStatus, string> = {
  pending: 'bg-warning-subtle text-warning-strong',
  approved: 'bg-destructive-subtle text-destructive',
  rejected: 'bg-muted text-muted-foreground',
  withdrawn: 'bg-muted text-muted-foreground',
};

const STATUS_LABEL: Record<WaiverStatus, string> = {
  pending: 'Awaiting approval',
  approved: 'Written off',
  rejected: 'Refused',
  withdrawn: 'Withdrawn',
};

export function WaiverRegister({ rows, canEdit }: { rows: WaiverRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-surface">
          <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
            <th>Student</th>
            <th>Head</th>
            <th className="w-32  text-right font-medium">Amount</th>
            <th className="w-40">Status</th>
            <th>Trail</th>
            {canEdit && (
              <th className="w-28">
                <span className="sr-only">Withdraw</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="px-4 py-3 align-top">
                <p className="font-medium">{row.studentName}</p>
                <p className="text-xs text-muted-foreground">{row.admissionNo ?? '—'}</p>
              </td>
              <td className="px-4 py-3 align-top">
                <p className="flex flex-wrap items-center gap-1.5">
                  {row.headName}
                  {row.kind === 'fine' && (
                    <span className="rounded-sm bg-warning-subtle px-1.5 py-0.5 text-[0.65rem] font-semibold tracking-wide text-warning-strong uppercase">
                      Late fee
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">{row.reason}</p>
              </td>
              <td className="px-4 py-3 text-right align-top font-semibold tabular-nums">
                {formatCurrency(row.amount)}
              </td>
              <td className="px-4 py-3 align-top">
                <span
                  className={cn(
                    'inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium',
                    STATUS_PILL[row.status],
                  )}
                >
                  {STATUS_LABEL[row.status]}
                </span>
              </td>
              <td className="px-4 py-3 align-top text-xs text-muted-foreground">
                <p>
                  Asked {formatDate(row.requestedOn)}
                  {row.requestedBy ? ` by ${row.requestedBy}` : ''}
                </p>
                {row.decidedOn && (
                  <p>
                    Decided {formatDate(row.decidedOn)}
                    {row.decidedBy ? ` by ${row.decidedBy}` : ''}
                  </p>
                )}
                {row.decisionRemark && <p className="italic">“{row.decisionRemark}”</p>}
              </td>
              {canEdit && (
                <td className="px-4 py-3 align-top">
                  {/*
                    Only a pending row can be taken back. A decided one is final
                    — the database says so too (0129) — and offering the control
                    on rows it cannot work for teaches the reader it is broken.
                  */}
                  {row.status === 'pending' && (
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="ghost" disabled={pending}>
                          <Undo2 className="size-3.5" aria-hidden />
                          Withdraw
                        </Button>
                      }
                      title="Withdraw this request?"
                      description="It stays on the register marked as withdrawn, so the record that a write-off was requested is kept."
                      confirmLabel="Withdraw"
                      onConfirm={() => {
                        startTransition(async () => {
                          toastResult(await withdrawWaiver(row.id), 'Request withdrawn.');
                          router.refresh();
                        });
                      }}
                    />
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
