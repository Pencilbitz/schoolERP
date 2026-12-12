'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Loader2, Undo2, UserCheck } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { keepStaffAtKiosk, restoreStaffAtKiosk } from '@/features/face/kiosk/actions';
import type { FaceTwin } from '@/features/face/kiosk/types';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/** "Mark Asha" / "Mark Asha R." for one face approved for two members of staff. */
export function KeepStaffButtons({ twin }: { twin: FaceTwin }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [chosen, setChosen] = useState<string | null>(null);

  const keep = (index: 0 | 1) => {
    const keepId = twin.ids[index];
    const skipId = twin.ids[index === 0 ? 1 : 0];
    setChosen(keepId);
    startTransition(async () => {
      const result = await keepStaffAtKiosk(keepId, skipId);
      if (result.ok) router.refresh();
      toastResult(result, `The kiosk marks ${twin.names[index].trim()} from now on.`);
      setChosen(null);
    });
  };

  return (
    <div className="flex flex-wrap gap-2">
      {([0, 1] as const).map((index) => (
        <Button
          key={twin.ids[index]}
          type="button"
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => keep(index)}
          className="bg-background"
        >
          {pending && chosen === twin.ids[index] ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <UserCheck className="size-4" aria-hidden />
          )}
          Mark {twin.names[index].trim()}
        </Button>
      ))}
    </div>
  );
}

/** Puts a left-out member of staff back, so the kiosk looks for them again. */
export function RestoreStaffButton({ staffId, name }: { staffId: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      disabled={pending}
      aria-label={`Let the kiosk look for ${name} again`}
      title="Look for this person again"
      onClick={() =>
        startTransition(async () => {
          const result = await restoreStaffAtKiosk(staffId);
          if (result.ok) router.refresh();
          toastResult(result, `The kiosk looks for ${name} again.`);
        })
      }
    >
      {pending ? (
        <Loader2 className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <Undo2 className="size-3.5" aria-hidden />
      )}
    </Button>
  );
}
