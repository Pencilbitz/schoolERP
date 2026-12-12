'use client';

import { Loader2, Syringe } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { sendImmunizationReminders } from '@/features/health/actions';
import type { ImmunizationDueRow } from '@/features/health/queries';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';

/**
 * §2.3 and §5's Immunization Due Report — bulk reminders reuse
 * `lib/messaging/send.ts`.
 *
 * The heading sits on the card that wraps this; what is left is the list and
 * the one write. `canEdit` hides the send button rather than guarding the
 * send — `sendImmunizationReminders` re-checks the permission on the server.
 */
export function ImmunizationDueReport({
  rows,
  canEdit = true,
}: {
  rows: ImmunizationDueRow[];
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  function toggle(studentId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  const studentIds = [...new Set(rows.map((r) => r.studentId))];

  return (
    <section className="space-y-3">
      {canEdit && rows.length > 0 && (
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button
          size="sm"
          disabled={pending || selected.size === 0}
          onClick={() =>
            startTransition(async () => {
              const result = await sendImmunizationReminders({ studentIds: [...selected] });
              toastResult(
                result,
                result.ok ? `Reminders: ${result.data.sent} sent, ${result.data.skipped} skipped, ${result.data.failed} failed.` : undefined,
              );
              if (result.ok) {
                setSelected(new Set());
                router.refresh();
              }
            })
          }
        >
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Send reminders ({selected.size})
        </Button>
      </div>
      )}

      {rows.length === 0 ? (
        <EmptyState icon={Syringe} title="Nothing due" description="No immunisations are due or overdue in the next 60 days." />
      ) : (
        <>
          {canEdit && (
            <button
              type="button"
              className="text-xs text-muted-foreground underline"
              onClick={() => setSelected(selected.size === studentIds.length ? new Set() : new Set(studentIds))}
            >
              {selected.size === studentIds.length ? 'Clear selection' : 'Select all'}
            </button>
          )}
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center gap-3 rounded-lg border border-border p-3 text-sm">
                {canEdit && (
                  <input
                    type="checkbox"
                    checked={selected.has(row.studentId)}
                    onChange={() => toggle(row.studentId)}
                    aria-label={`Select ${row.studentName}`}
                  />
                )}
                <div className="flex-1">
                  <Link href={`/students/${row.studentId}?tab=health`} className="font-medium hover:underline">
                    {row.studentName}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {row.className} — {row.vaccineName}
                  </p>
                </div>
                <Badge variant={row.isOverdue ? 'destructive' : 'warning'}>
                  {row.isOverdue ? 'Overdue' : 'Due'} {formatDate(row.nextDueDate)}
                </Badge>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
