'use client';

import { CopyPlus, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { carryFeeSetupForward } from '@/features/fees/actions';
import type { CarryForwardOffer } from '@/features/fees/readiness';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Fill an empty year from the one before it.
 *
 * Fee setup belongs to an academic year since 0405, so a school opening its
 * second year finds every fee screen empty. The alternative to this button is
 * keying in every head, category, concession and fine a second time — which is
 * not a migration a school should have to do by hand once a year.
 *
 * Safe to press twice: `carry_fee_setup_forward` is idempotent by lineage, so a
 * second run carries only what has been added since the first. That is the
 * normal case rather than a mistake — a bursar carries setup forward in
 * February, adds a head in March, and presses it again in April.
 */
export function CarryForwardButton({
  offer,
  intoYear,
}: {
  offer: CarryForwardOffer;
  intoYear: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function carry() {
    startTransition(async () => {
      const result = await carryFeeSetupForward(offer.fromSessionId);
      const data = toastResult(
        result,
        `${offer.fromSessionName} carried forward${intoYear ? ` into ${intoYear}` : ''}.`,
      );
      /*
       * Refreshed rather than navigated: the checklist is on the page that
       * called this, and every step on it has just changed answer. `push` to
       * the same route would be a no-op and leave the zeros on screen.
       */
      if (data) router.refresh();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-warning/30 bg-warning/5 p-4">
      <Button onClick={carry} disabled={pending}>
        {pending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <CopyPlus className="size-4" aria-hidden />
        )}
        Carry {offer.fromSessionName} forward
      </Button>
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">
        {offer.heads === 1
          ? 'One head, and the categories, concessions, fines, settings, approval bands and discount ceilings beside it, '
          : `${offer.heads} heads, and the categories, concessions, fines, settings, approval bands and discount ceilings beside them, `}
        copied into {intoYear ?? 'this year'}. Prices are not: each year is priced on its own.
      </p>
    </div>
  );
}
