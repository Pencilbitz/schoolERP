'use client';

import { ArrowLeftRight, Bus, Loader2, Trash2, User, Users } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { clearRunSwap } from '@/features/transport/run-register-actions';
import { RUN_KIND_LABEL, type OverrideRow } from '@/features/transport/run-register';
import { useTransition } from '@/hooks/use-transition';

const weekday = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/** Every day swap from today on, grouped by day. */
export function SwapsList({ rows, today, canEdit }: { rows: OverrideRow[]; today: string; canEdit: boolean }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed p-10 text-center">
        <ArrowLeftRight className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-3 font-medium">No bus or crew swaps planned</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Open a bus under Mark attendance and use “Change bus / crew” for a day, a date range or for good.
        </p>
      </div>
    );
  }

  const byDay = new Map<string, OverrideRow[]>();
  for (const row of rows) (byDay.get(row.runDate) ?? byDay.set(row.runDate, []).get(row.runDate)!).push(row);

  const remove = (row: OverrideRow) => {
    setBusy(row.id);
    startTransition(async () => {
      const result = await clearRunSwap({ routeId: row.routeId, kind: row.kind, from: row.runDate });
      setBusy(null);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`${row.routeName} is back on its usual crew on ${weekday(row.runDate)}.`);
      router.refresh();
    });
  };

  return (
    <div className="space-y-5">
      {[...byDay.entries()].map(([day, items]) => (
        <section key={day}>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
            {weekday(day)}
            {day === today && <Badge variant="info">Today</Badge>}
            <span className="font-normal text-muted-foreground">· {items.length} swap{items.length === 1 ? '' : 's'}</span>
          </h3>
          <div className="divide-y overflow-hidden rounded-none border bg-card">
            {items.map((row) => (
              <div key={row.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
                <div className="w-44 min-w-0">
                  <div className="truncate font-medium">{row.routeName}</div>
                  <Badge variant="outline" className="mt-0.5">
                    {RUN_KIND_LABEL[row.kind]}
                  </Badge>
                </div>
                <div className="flex flex-1 flex-wrap gap-x-5 gap-y-1 text-sm">
                  {row.vehicle && (
                    <span className="inline-flex items-center gap-1.5">
                      <Bus className="size-3.5 text-warning-foreground" /> {row.vehicle}
                    </span>
                  )}
                  {row.driver && (
                    <span className="inline-flex items-center gap-1.5">
                      <User className="size-3.5 text-warning-foreground" /> {row.driver}
                    </span>
                  )}
                  {row.attendant && (
                    <span className="inline-flex items-center gap-1.5">
                      <Users className="size-3.5 text-warning-foreground" /> {row.attendant}
                    </span>
                  )}
                  {row.reason && <span className="w-full text-xs text-muted-foreground">{row.reason}</span>}
                </div>
                {canEdit && (
                  <Button size="sm" variant="ghost" disabled={isPending} onClick={() => remove(row)}>
                    {busy === row.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                    Remove
                  </Button>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
