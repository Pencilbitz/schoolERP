'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Building2, Loader2, Megaphone } from '@/components/icons';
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
import { Textarea } from '@/components/ui/textarea';
import { logDunningAttempt } from '@/features/platform/billing/actions';
import {
  DUNNING_CHANNEL_LABELS,
  DUNNING_CHANNELS,
  DUNNING_COLUMNS,
  DUNNING_STAGE_LABELS,
  DUNNING_STAGES,
  type DunningCard,
  type DunningColumn,
  type DunningStage,
} from '@/features/platform/billing/types';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatDate, formatRupees } from '@/lib/format';
import { cn } from '@/lib/utils';

interface DunningBoardProps {
  cards: DunningCard[];
  canEdit: boolean;
}

/** The chase an operator most likely wants next, given where a card sits. */
function nextStage(column: DunningColumn): DunningStage {
  const order: DunningStage[] = ['reminder', 'retry_1', 'retry_2', 'final_notice', 'suspended', 'written_off'];
  if (column === 'due') return 'reminder';
  const idx = order.indexOf(column);
  return order[Math.min(idx + 1, order.length - 1)];
}

const COLUMN_TONE: Record<DunningColumn, string> = {
  due: 'text-warning-strong',
  reminder: 'text-info-strong',
  retry_1: 'text-info-strong',
  retry_2: 'text-warning-strong',
  final_notice: 'text-destructive',
  suspended: 'text-destructive',
  written_off: 'text-muted-foreground',
};

export function DunningBoard({ cards, canEdit }: DunningBoardProps) {
  const [chasing, setChasing] = useState<DunningCard | null>(null);

  const byColumn = (column: DunningColumn) => cards.filter((c) => c.column === column);

  if (cards.length === 0) {
    return (
      <div className="surface-card p-10 text-center">
        <p className="text-sm font-medium">Nothing overdue</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Every issued invoice is within its terms. Cards appear here the moment one passes its due date.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="overflow-x-auto pb-2">
        <div className="flex gap-4" style={{ minWidth: 'min-content' }}>
          {DUNNING_COLUMNS.map((column) => {
            const items = byColumn(column);
            const total = items.reduce((sum, c) => sum + c.balance, 0);
            return (
              <section key={column} className="flex w-72 shrink-0 flex-col gap-2">
                <header className="flex items-baseline justify-between gap-2 px-1">
                  <h3 className={cn('text-sm font-semibold', COLUMN_TONE[column])}>
                    {DUNNING_STAGE_LABELS[column]}
                  </h3>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {items.length}
                    {total > 0 ? ` · ${formatRupees(total)}` : ''}
                  </span>
                </header>

                <div className="flex flex-col gap-2">
                  {items.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                      —
                    </p>
                  ) : (
                    items.map((card) => (
                      <article key={card.invoiceId} className="surface-card space-y-2 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <Link
                            href={`/master/billing/invoices/${card.invoiceId}`}
                            className="min-w-0 text-sm font-medium tabular-nums hover:underline"
                          >
                            {card.number ?? 'Draft'}
                          </Link>
                          <span className="shrink-0 text-sm tabular-nums text-warning-strong">
                            {formatRupees(card.balance)}
                          </span>
                        </div>
                        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <Building2 className="size-3.5 shrink-0" aria-hidden />
                          <span className="truncate">{card.schoolName}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-muted-foreground">
                          <span>{card.daysOverdue}d overdue</span>
                          <span>
                            {card.lastContactAt
                              ? `Last: ${formatDate(card.lastContactAt)}`
                              : 'Not chased'}
                          </span>
                        </div>
                        {canEdit && column !== 'written_off' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="w-full"
                            onClick={() => setChasing(card)}
                          >
                            <Megaphone className="size-3.5" aria-hidden />
                            Record chase
                          </Button>
                        )}
                      </article>
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <ChaseDialog card={chasing} onClose={() => setChasing(null)} />
    </>
  );
}

function ChaseDialog({ card, onClose }: { card: DunningCard | null; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [stage, setStage] = useState<string>('reminder');
  const [channel, setChannel] = useState<string>('email');
  const [note, setNote] = useState('');

  // Reset the stage default whenever a different card opens the dialog.
  const open = card !== null;
  const [seenId, setSeenId] = useState<string | null>(null);
  if (card && card.invoiceId !== seenId) {
    setSeenId(card.invoiceId);
    setStage(nextStage(card.column));
    setNote('');
  }

  function onSubmit() {
    if (!card) return;
    startTransition(async () => {
      const result = await logDunningAttempt({
        invoiceId: card.invoiceId,
        stage,
        channel,
        note: note || undefined,
      });
      if (toastResult(result, 'Chase recorded.')) {
        onClose();
        router.refresh();
      }
    });
  }

  const destructive = stage === 'suspended' || stage === 'written_off';

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record a chase</DialogTitle>
          <DialogDescription>
            {card?.number} · {card?.schoolName} · {formatRupees(card?.balance ?? 0)} overdue
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="dun-stage">Stage</Label>
            <select
              id="dun-stage"
              value={stage}
              onChange={(event) => setStage(event.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {DUNNING_STAGES.map((s) => (
                <option key={s} value={s}>
                  {DUNNING_STAGE_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dun-channel">Channel</Label>
            <select
              id="dun-channel"
              value={channel}
              onChange={(event) => setChannel(event.target.value)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {DUNNING_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {DUNNING_CHANNEL_LABELS[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dun-note">Note</Label>
            <Textarea
              id="dun-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="What was said, or why."
              rows={2}
            />
          </div>
          {destructive && (
            <p className="rounded-md bg-destructive-subtle px-3 py-2 text-xs text-destructive">
              {stage === 'suspended'
                ? 'This locks the school out of the app until the invoice is paid.'
                : 'This writes the invoice off — the balance is given up.'}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant={destructive ? 'destructive' : 'default'} onClick={onSubmit} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Record chase
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
