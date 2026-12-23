'use client';

import { Ban, Loader2, MoreVertical, Printer, Search } from '@/components/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { cancelFeeChallan, reprintFeeChallan } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

const MIN_REASON = 10;

export type ChallanStatus = 'issued' | 'paid' | 'cancelled' | 'superseded';

export interface RegisterChallan {
  id: string;
  challanNo: string | null;
  amount: number;
  validTill: string | null;
  status: ChallanStatus;
  issuedAt: string;
  closeReason: string | null;
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  classSection: string | null;
  /** The receipt that settled it, when one did. */
  receiptNo: string | null;
  /** Paid, then un-paid: the settling receipt was cancelled. See 0063. */
  reopened: boolean;
  overdue: boolean;
}

/**
 * What each status means, said once.
 *
 * `superseded` is the one worth spelling out: the school did not withdraw the
 * demand, it replaced it with a different figure — which is what the clerk
 * needs to know when a parent turns up holding the old slip.
 */
const STATUS: Record<ChallanStatus, { label: string; tone: string; hint: string }> = {
  issued: {
    label: 'Issued',
    tone: 'bg-warning/15 text-warning-strong',
    hint: 'Handed over, not yet paid.',
  },
  paid: {
    label: 'Paid',
    tone: 'bg-success-subtle text-success-strong',
    hint: 'Settled by a receipt.',
  },
  cancelled: {
    label: 'Cancelled',
    tone: 'bg-destructive-subtle text-destructive',
    hint: 'Withdrawn by the school.',
  },
  superseded: {
    label: 'Superseded',
    tone: 'bg-muted text-muted-foreground',
    hint: 'Replaced by a later challan for a different amount.',
  },
};

export function ChallanRegister({
  challans,
  canEdit,
  canPrint,
  classes,
  footer,
}: {
  challans: RegisterChallan[];
  canEdit: boolean;
  canPrint: boolean;
  classes: { id: string; name: string }[];
  /** The pager, as this table's own foot rather than a box beneath it. */
  footer?: React.ReactNode;
}) {
  const [target, setTarget] = useState<RegisterChallan | null>(null);

  return (
    <>
      <Filters classes={classes} />

      {challans.length === 0 ? (
        <p className="rounded-md border border-border px-4 py-10 text-center text-sm text-muted-foreground">
          No challan matches these filters. Issue one from a student’s fee card, or for a whole
          class under Generate.
        </p>
      ) : (
        /* `surface-card`, not the old `rounded-md border`: since 2026-09-07 a
           surface on this canvas carries a rim and a shadow, and an unshadowed
           box reads as a hole cut in the page beside the cards around it. */
        <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="border-b border-border bg-surface">
              <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                <th>Challan no.</th>
                <th>Student</th>
                <th className="text-right">Amount</th>
                <th>Valid till</th>
                <th>Status</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {challans.map((challan) => (
                <tr
                  key={challan.id}
                  className={cn(
                    (challan.status === 'cancelled' || challan.status === 'superseded') &&
                      'opacity-60',
                  )}
                >
                  <td className="px-4 py-3">
                    <p className="font-mono font-medium">{challan.challanNo ?? '—'}</p>
                    <p className="text-xs text-muted-foreground">
                      Issued {formatDate(challan.issuedAt.slice(0, 10))}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium">{challan.studentName}</p>
                    <p className="text-xs text-muted-foreground">
                      {challan.admissionNo ?? '—'}
                      {challan.classSection && ` · ${challan.classSection}`}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-right font-medium tabular-nums">
                    {formatCurrency(challan.amount)}
                  </td>
                  <td className="px-4 py-3">
                    {challan.validTill ? (
                      <span className={cn(challan.overdue && 'text-destructive')}>
                        {formatDate(challan.validTill)}
                        {challan.overdue && (
                          <span className="block text-xs">past its date</span>
                        )}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">open-ended</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        'inline-block rounded-full px-2 py-0.5 text-xs font-medium',
                        STATUS[challan.status].tone,
                      )}
                      title={STATUS[challan.status].hint}
                    >
                      {STATUS[challan.status].label}
                    </span>
                    {challan.receiptNo && !challan.reopened && (
                      <span className="block text-xs text-muted-foreground">
                        by {challan.receiptNo}
                      </span>
                    )}
                    {challan.reopened && (
                      <span className="block text-xs text-destructive">
                        {challan.receiptNo} was cancelled
                      </span>
                    )}
                    {challan.closeReason && (
                      <span className="block text-xs text-muted-foreground">
                        {challan.closeReason}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon" variant="ghost" className="size-8">
                          <MoreVertical className="size-4" aria-hidden />
                          <span className="sr-only">
                            Actions for challan {challan.challanNo ?? ''}
                          </span>
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        {canPrint && <ReprintItem challan={challan} />}
                        {challan.status === 'issued' && canEdit && (
                          <DropdownMenuItem asChild>
                            <Link href={`/fees/collect/${challan.studentId}`}>
                              Take the payment
                            </Link>
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem asChild>
                          <Link href={`/students/${challan.studentId}/fees`}>Fee card</Link>
                        </DropdownMenuItem>
                        {challan.status === 'issued' && canEdit && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setTarget(challan)}
                            >
                              <Ban className="size-3.5" aria-hidden />
                              Withdraw the demand
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>

          {footer && <div className="border-t border-border bg-muted/30">{footer}</div>}
        </div>
      )}

      <WithdrawDialog challan={target} onDone={() => setTarget(null)} />
    </>
  );
}

/**
 * Withdrawing a demand.
 *
 * Says plainly what this is NOT: it does not reverse a payment, and a challan
 * that has been paid cannot be reached from here at all — the server refuses it
 * and points at the receipt instead.
 */
function WithdrawDialog({
  challan,
  onDone,
}: {
  challan: RegisterChallan | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();
  const short = reason.trim().length < MIN_REASON;

  function submit() {
    if (!challan || short) return;
    startTransition(async () => {
      const done = toastResult(
        await cancelFeeChallan({ id: challan.id, reason: reason.trim() }),
        `Challan ${challan.challanNo ?? ''} withdrawn.`,
      );
      if (done) {
        setReason('');
        onDone();
        router.refresh();
      }
    });
  }

  return (
    <Dialog
      open={Boolean(challan)}
      onOpenChange={(next) => {
        if (!next) {
          setReason('');
          onDone();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Withdraw challan {challan?.challanNo}</DialogTitle>
          <DialogDescription>
            The school stops asking for {challan ? formatCurrency(challan.amount) : ''}. The dues
            themselves are untouched — a challan is a demand, not a charge — so the money is
            still owed and can be demanded again on a fresh slip.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <Label htmlFor="withdraw-reason">Reason</Label>
          <Textarea
            id="withdraw-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={300}
            placeholder="Concession approved after the slip went out."
          />
          <p className="text-xs text-muted-foreground">
            Shown in the register and recorded in the audit trail. {MIN_REASON} characters
            minimum.
          </p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Keep it
          </Button>
          <Button variant="destructive" onClick={submit} disabled={pending || short}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Withdraw
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReprintItem({ challan }: { challan: RegisterChallan }) {
  const [pending, startTransition] = useTransition();

  return (
    <DropdownMenuItem
      disabled={pending}
      onSelect={(event) => {
        event.preventDefault();
        // Synchronous `window.open`: after an `await` it has crossed a task
        // boundary and is blocked as a pop-up.
        const win = window.open('', '_blank', 'width=900,height=1000');
        if (!win) {
          toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
          return;
        }
        win.document.write('<p style="font:14px sans-serif;padding:24px">Preparing…</p>');

        startTransition(async () => {
          const result = await reprintFeeChallan(challan.id);
          if (!result.ok) {
            win.close();
            notifyActionFailure(result);
            return;
          }
          win.document.open();
          win.document.write(result.data.html);
          win.document.close();
        });
      }}
    >
      <Printer className="size-3.5" aria-hidden />
      Reprint exactly as issued
    </DropdownMenuItem>
  );
}

function Filters({ classes }: { classes: { id: string; name: string }[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const [term, setTerm] = useState(params.get('q') ?? '');

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params.toString());
    if (value && value !== '__all__') next.set(key, value);
    else next.delete(key);
    next.delete('page');
    router.push(`?${next.toString()}`);
  }

  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-surface/60 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        setParam('q', term.trim() || null);
      }}
    >
      {/* flex + gap, not space-y: inside a form, Radix puts a hidden native
          <select> after the trigger, and space-y then gave the trigger a 4px
          bottom margin, so these columns sat 4px off the search column. */}
      <div className="flex flex-col gap-1">
        <Label className="text-xs text-muted-foreground">Status</Label>
        <Select
          value={params.get('status') ?? 'issued'}
          onValueChange={(value) => setParam('status', value)}
        >
          <SelectTrigger size="sm" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="issued">Open (issued)</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
            <SelectItem value="superseded">Superseded</SelectItem>
            <SelectItem value="__all__">All</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <Label className="text-xs text-muted-foreground">Class</Label>
        <Select
          value={params.get('class') ?? '__all__'}
          onValueChange={(value) => setParam('class', value)}
        >
          <SelectTrigger size="sm" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All classes</SelectItem>
            {classes.map((row) => (
              <SelectItem key={row.id} value={row.id}>
                {row.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex min-w-56 flex-1 flex-col gap-1">
        <Label className="text-xs text-muted-foreground">Search</Label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Challan number"
            className="h-8 w-full rounded-md border border-input bg-background pl-8 text-sm"
          />
        </div>
      </div>

      <button type="submit" className="sr-only">
        Apply search
      </button>
    </form>
  );
}
