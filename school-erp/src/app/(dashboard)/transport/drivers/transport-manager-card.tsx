'use client';

import { Loader2, Phone, UserCog } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { setTransportManager } from '@/features/transport/run-register-actions';
import { useTransition } from '@/hooks/use-transition';

/**
 * The transport manager — the number every parent sees beside the driver's
 * and the attendant's on their phone. One per school.
 */
export function TransportManagerCard({
  current,
  staff,
  canEdit,
}: {
  current: string | null;
  staff: { value: string; label: string; phone: string | null }[];
  canEdit: boolean;
}) {
  const [value, setValue] = useState(current ?? '');
  const [isPending, startTransition] = useTransition();
  const chosen = staff.find((row) => row.value === value);

  const save = () =>
    startTransition(async () => {
      const result = await setTransportManager(value || null);
      if (!result.ok) toast.error(result.error);
      else toast.success(value ? 'Transport manager saved.' : 'Transport manager cleared.');
    });

  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 rounded-lg border p-4">
      <UserCog className="size-5 text-muted-foreground" />
      <div className="mr-auto">
        <div className="font-medium">Transport manager</div>
        <div className="text-xs text-muted-foreground">
          Shown to parents in the app with the driver and attendant numbers.
          {chosen?.phone ? (
            <span className="ml-1 inline-flex items-center gap-1">
              <Phone className="size-3" /> {chosen.phone}
            </span>
          ) : chosen ? (
            <span className="ml-1 text-warning-foreground">This person has no phone number on their staff record.</span>
          ) : null}
        </div>
      </div>
      <select
        value={value}
        disabled={!canEdit || isPending}
        onChange={(event) => setValue(event.target.value)}
        className="h-9 min-w-56 rounded-md border bg-background px-2 text-sm"
        aria-label="Transport manager"
      >
        <option value="">Not set</option>
        {staff.map((row) => (
          <option key={row.value} value={row.value}>
            {row.label}
          </option>
        ))}
      </select>
      {canEdit && (
        <Button size="sm" onClick={save} disabled={isPending || value === (current ?? '')}>
          {isPending && <Loader2 className="size-3.5 animate-spin" />}
          Save
        </Button>
      )}
    </div>
  );
}
