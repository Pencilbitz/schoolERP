'use client';

import { ArrowRight, Loader2, TriangleAlert } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  applyFeeCategoryChange,
  previewFeeCategoryChange,
} from '@/features/fees/reallocation-actions';
import type { ReallocationPreview, ReallocationRow } from '@/features/fees/reallocation-data';
import { MODE_LABELS, type PaymentMode } from '@/features/fees/collection-rules';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

const REFUND_MODES: PaymentMode[] = ['cash', 'cheque', 'online', 'card'];

/**
 * What moving this child between fee categories does to money already taken.
 *
 * ── Why a preview at all ───────────────────────────────────────────────────
 * Before anybody has paid, changing a category is a column write and this
 * dialog never opens. After a receipt exists it is a re-pricing of a year that
 * has been partly paid for: instalments the family settled may stop being
 * charged, the new plan may bill in two terms what the old one billed in four,
 * and the school may end up holding more than the new list asks for.
 *
 * None of that is guessable from a picker. So this is the table a bursar would
 * have drawn by hand — the old bill, the new bill, and where each rupee already
 * collected ends up — with a single Confirm under it.
 *
 * ── Why the figures are sent back on Confirm ───────────────────────────────
 * They are what a human agreed to. The server recomputes the whole plan and
 * refuses if it no longer matches, which is what makes a preview left open
 * while the counter takes another payment safe rather than merely unlikely.
 */
export function ReallocationDialog({
  studentId,
  categoryId,
  categoryName,
  onDone,
  onCancel,
}: {
  /** Null closes the dialog; a student id opens it and starts the preview. */
  studentId: string | null;
  /** Where they are going. Null means out of every category. */
  categoryId: string | null;
  categoryName: string | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<ReallocationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<PaymentMode>('cash');

  const open = studentId !== null;
  /*
   * Derived rather than a third piece of state, and nothing is reset when the
   * dialog closes: the caller mounts this under a `key` of the student it is
   * about, so moving to the next child in the queue is a fresh component with
   * fresh state. An effect that reset four setters on the way out would be the
   * same thing spelled as a cascade of renders.
   */
  const loading = open && preview === null && error === null;

  useEffect(() => {
    if (!studentId) return;

    let live = true;

    previewFeeCategoryChange({ student_id: studentId, category_id: categoryId }).then((result) => {
      if (!live) return;
      if (result.ok) setPreview(result.data);
      else setError(result.error);
    });

    return () => {
      live = false;
    };
  }, [studentId, categoryId]);

  function confirm() {
    if (!studentId || !preview) return;

    startTransition(async () => {
      const result = await applyFeeCategoryChange({
        student_id: studentId,
        category_id: categoryId,
        agreed: {
          collected: preview.collected,
          reallocated: preview.reallocated,
          refunded: preview.excess,
        },
        reason: reason.trim() || undefined,
        refund_mode: mode,
      });

      const data = toastResult(
        result,
        preview.excess > 0
          ? `Moved. ${formatCurrency(preview.reallocated)} re-attached, ${formatCurrency(preview.excess)} refunded.`
          : `Moved. ${formatCurrency(preview.reallocated)} re-attached to the new price list.`,
      );

      if (data) {
        router.refresh();
        onDone();
      }
    });
  }

  const blocked = (preview?.blockers.length ?? 0) > 0;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onCancel()}>
      <DialogContent className="max-h-[90vh] gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader className="px-6 py-4">
          <DialogTitle>
            {preview ? `Move ${preview.student.name}` : 'Move to another fee category'}
          </DialogTitle>
          <DialogDescription>
            {preview ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-foreground">
                  {preview.fromCategory.name ?? 'No category'}
                </span>
                <ArrowRight aria-hidden className="size-3.5" />
                <span className="font-medium text-foreground">
                  {preview.toCategory.name ?? 'No category'}
                </span>
                <span>
                  · money already collected is re-attached to the new price list before anything
                  changes.
                </span>
              </span>
            ) : (
              `Working out what this does to money already collected${
                categoryName ? ` under ${categoryName}` : ''
              }.`
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto px-6 py-4">
          {loading && (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 aria-hidden className="size-4 animate-spin" />
              Reading their receipts and pricing the new category…
            </p>
          )}

          {error && (
            <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              {error}
            </p>
          )}

          {preview && (
            <div className="space-y-4">
              <Totals preview={preview} />

              {preview.blockers.map((line) => (
                <Notice key={line} tone="stop" text={line} />
              ))}
              {preview.warnings.map((line) => (
                <Notice key={line} tone="warn" text={line} />
              ))}
              {preview.problems.map((line) => (
                <Notice key={line} tone="warn" text={line} />
              ))}

              <LineTable rows={preview.rows} />

              {preview.excess > 0 && !blocked && (
                <div className="grid gap-2 rounded-md border border-border bg-surface p-3 sm:max-w-xs">
                  <Label htmlFor="refund-mode">How the {formatCurrency(preview.excess)} goes back</Label>
                  <Select value={mode} onValueChange={(next) => setMode(next as PaymentMode)}>
                    <SelectTrigger id="refund-mode">
                      <SelectValue>{MODE_LABELS[mode]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {REFUND_MODES.map((option) => (
                        <SelectItem key={option} value={option}>
                          {MODE_LABELS[option]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    A numbered refund voucher is raised against the receipt the money came in on,
                    and follows this school’s own approval rule.
                  </p>
                </div>
              )}

              {!blocked && (
                <div className="grid gap-2">
                  <Label htmlFor="move-reason">Why (optional)</Label>
                  <Textarea
                    id="move-reason"
                    rows={2}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Parent joined the staff from October."
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="border-t border-border px-6 py-4">
          <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" onClick={confirm} disabled={!preview || blocked || pending}>
            {pending && <Loader2 aria-hidden className="mr-2 size-4 animate-spin" />}
            {preview && preview.excess > 0
              ? `Move and refund ${formatCurrency(preview.excess)}`
              : 'Move and re-attach'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The four figures the whole decision rests on. */
function Totals({ preview }: { preview: ReallocationPreview }) {
  const tiles = [
    {
      label: 'Collected so far',
      value: preview.collected,
      hint: 'Receipts less refunds already approved',
    },
    {
      label: 'Re-attached',
      value: preview.reallocated,
      hint: 'What the new price list has room for',
    },
    {
      label: 'To refund',
      value: preview.excess,
      hint: preview.excess > 0 ? 'More was collected than the new category charges' : 'Nothing over',
      tone: preview.excess > 0 ? 'warn' : undefined,
    },
    {
      label: 'Still pending',
      value: preview.pending,
      hint: 'What the family owes once this is done',
    },
  ] as const;

  return (
    <div className="space-y-3">
      <dl className="grid gap-2 sm:grid-cols-4">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className={cn(
              'rounded-md border border-border bg-surface p-3',
              'tone' in tile && tile.tone === 'warn' && 'border-amber-500/40 bg-amber-500/5',
            )}
          >
            <dt className="text-xs font-medium text-muted-foreground">{tile.label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums">
              {formatCurrency(tile.value)}
            </dd>
            <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{tile.hint}</p>
          </div>
        ))}
      </dl>

      <p className="text-xs text-muted-foreground">
        The year was {formatCurrency(preview.previousPayable)} under{' '}
        {preview.fromCategory.name ?? 'no category'} and is{' '}
        {formatCurrency(preview.newPayable)} under {preview.toCategory.name ?? 'no category'}.
        {preview.moved > 0
          ? ` ${formatCurrency(preview.moved)} of what has been paid does not stay on the line it was paid for.`
          : ' Every payment stays on the line it was made for.'}
      </p>
    </div>
  );
}

const DISPOSITION: Record<ReallocationRow['disposition'], { label: string; className: string }> = {
  carried: { label: 'Both', className: 'bg-muted text-muted-foreground' },
  added: { label: 'New', className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' },
  dropped: { label: 'Dropped', className: 'bg-amber-500/10 text-amber-700 dark:text-amber-500' },
};

/**
 * The table itself: one row per line, both price lists on it.
 *
 * Read left to right it is the sentence a bursar says out loud — this head, in
 * this instalment, WAS this much and had this much paid on it; it IS now this
 * much, this much of their money sits on it, and this much is left.
 */
function LineTable({ rows }: { rows: ReallocationRow[] }) {
  const total = rows.reduce(
    (sum, row) => ({
      previousPayable: sum.previousPayable + row.previousPayable,
      previousPaid: sum.previousPaid + row.previousPaid,
      newPayable: sum.newPayable + row.newPayable,
      newPaid: sum.newPaid + row.newPaid,
      newPending: sum.newPending + row.newPending,
    }),
    { previousPayable: 0, previousPaid: 0, newPayable: 0, newPaid: 0, newPending: 0 },
  );

  if (rows.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
        Neither category prices anything for this student, so there is no table to draw.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40">
            <TableHead className="min-w-[180px]">Head · instalment</TableHead>
            <TableHead className="text-right">Charged now</TableHead>
            <TableHead className="text-right">Paid now</TableHead>
            <TableHead className="text-right">Charged after</TableHead>
            <TableHead className="text-right">Re-attached</TableHead>
            <TableHead className="text-right">Pending after</TableHead>
            <TableHead className="w-20">Line</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key} className={cn(row.disposition === 'dropped' && 'opacity-70')}>
              <TableCell className="font-medium">
                {row.feeTypeName}
                {row.installmentName && (
                  <span className="text-muted-foreground"> · {row.installmentName}</span>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums text-muted-foreground">
                {row.previousPayable > 0 ? formatCurrency(row.previousPayable) : '—'}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {row.previousPaid > 0 ? formatCurrency(row.previousPaid) : '—'}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {row.newPayable > 0 ? formatCurrency(row.newPayable) : '—'}
              </TableCell>
              <TableCell
                className={cn(
                  'text-right font-medium tabular-nums',
                  row.newPaid > 0 && 'text-emerald-700 dark:text-emerald-400',
                )}
              >
                {row.newPaid > 0 ? formatCurrency(row.newPaid) : '—'}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {row.newPending > 0 ? formatCurrency(row.newPending) : '—'}
              </TableCell>
              <TableCell>
                <Badge variant="outline" className={cn('border-0', DISPOSITION[row.disposition].className)}>
                  {DISPOSITION[row.disposition].label}
                </Badge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className="font-semibold">Total</TableCell>
            <TableCell className="text-right font-semibold tabular-nums">
              {formatCurrency(total.previousPayable)}
            </TableCell>
            <TableCell className="text-right font-semibold tabular-nums">
              {formatCurrency(total.previousPaid)}
            </TableCell>
            <TableCell className="text-right font-semibold tabular-nums">
              {formatCurrency(total.newPayable)}
            </TableCell>
            <TableCell className="text-right font-semibold tabular-nums">
              {formatCurrency(total.newPaid)}
            </TableCell>
            <TableCell className="text-right font-semibold tabular-nums">
              {formatCurrency(total.newPending)}
            </TableCell>
            <TableCell />
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}

function Notice({ tone, text }: { tone: 'stop' | 'warn'; text: string }) {
  return (
    <p
      className={cn(
        'flex items-start gap-2 rounded-md border p-3 text-sm',
        tone === 'stop'
          ? 'border-destructive/40 bg-destructive/5 text-destructive'
          : 'border-amber-500/40 bg-amber-500/5 text-amber-800 dark:text-amber-300',
      )}
    >
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {text}
    </p>
  );
}
