'use client';

import { Loader2, Plus, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { EmptyState } from '@/components/shared/states';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { removeImmunizationScheduleItem, saveImmunizationScheduleItem } from '@/features/health/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { CalendarClock } from '@/components/icons';
import type { ImmunizationScheduleRow } from '@/types/database';

/**
 * The school-configurable vaccine master §2.3/§5 of the PDF spec calls for.
 *
 * The heading sits on the card that wraps this. `canEdit` hides the add row and
 * the remove buttons rather than guarding them — both actions re-check
 * `requirePage('health', 'edit')` on the server.
 */
export function ImmunizationScheduleManager({
  items,
  canEdit = true,
}: {
  items: ImmunizationScheduleRow[];
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState('');
  const [ageMonths, setAgeMonths] = useState('');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  return (
    <section className="space-y-3">
      {items.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No schedule set up"
          description={
            canEdit
              ? 'Add the vaccines this school tracks below. Until one is here, nothing can be flagged as due.'
              : 'No vaccines have been added to this school’s schedule yet.'
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vaccine</TableHead>
                <TableHead>Recommended age</TableHead>
                {canEdit && <TableHead className="text-right">Remove</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">{item.vaccine_name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {item.recommended_age_months != null ? `${item.recommended_age_months} months` : '—'}
                  </TableCell>
                  {canEdit && (
                  <TableCell className="text-right">
                    <Button size="sm" variant="ghost" onClick={() => setConfirmingId(item.id)}>
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                    <ConfirmDialog
                      open={confirmingId === item.id}
                      onOpenChange={(open) => setConfirmingId(open ? item.id : null)}
                      title="Remove this vaccine?"
                      description="Existing student records that refer to it are kept. Only the schedule entry is removed."
                      confirmLabel="Remove"
                      destructive
                      onConfirm={async () => {
                        const done = toastResult(await removeImmunizationScheduleItem(item.id), 'Removed.');
                        if (done !== undefined) router.refresh();
                      }}
                    />
                  </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {canEdit && (
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
        {/* Each field is its own fixed-width column. A bare `<label>` is inline,
            so without the `block` the caption and its box shared a line and the
            two fields read as one four-part row. */}
        <div className="w-full space-y-1.5 sm:w-64">
          <label className="block text-xs text-muted-foreground" htmlFor="new-vaccine">
            Vaccine name
          </label>
          <Input id="new-vaccine" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} placeholder="MMR" />
        </div>
        <div className="w-full space-y-1.5 sm:w-48">
          <label className="block text-xs text-muted-foreground" htmlFor="new-age">
            Recommended age (months)
          </label>
          <Input id="new-age" type="number" min="0" value={ageMonths} onChange={(e) => setAgeMonths(e.target.value)} />
        </div>
        <Button
          size="sm"
          disabled={pending || !name.trim()}
          onClick={() =>
            startTransition(async () => {
              const done = toastResult(
                await saveImmunizationScheduleItem({ vaccine_name: name.trim(), recommended_age_months: ageMonths }),
                'Added to the schedule.',
              );
              if (done) {
                setName('');
                setAgeMonths('');
                router.refresh();
              }
            })
          }
        >
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          Add
        </Button>
      </div>
      )}
    </section>
  );
}
