'use client';

import { Download, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { importGatewaySettlements } from '@/features/fees/settlement-import';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Fetch the gateway's payout report for the period on screen.
 *
 * ── Why it follows the period filter ───────────────────────────────────────
 * The bursar has already said which window they are reconciling, in the filter
 * directly above this. Asking again in a dialog would be asking the same
 * question twice and inviting the two answers to disagree.
 *
 * ── Why the default window is ninety days ──────────────────────────────────
 * With no filter set, the screen shows everything, and "everything" is not a
 * range a provider will accept. Ninety days covers a term, which is the unit
 * schools reconcile in, and the filter is there for anybody who wants more.
 */
export function FetchPayoutsButton({ from, to }: { from?: string; to?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function fetchPayouts() {
    const end = to ?? new Date().toISOString().slice(0, 10);
    const start =
      from ?? new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    startTransition(async () => {
      const data = toastResult(await importGatewaySettlements({ from: start, to: end }));
      if (!data) return;

      // A provider that has made no payout yet is the ordinary case for a
      // school that has just switched on — said plainly, rather than as a
      // success with nothing behind it.
      toast.success(
        data.payouts === 0
          ? 'The gateway reported no payouts in that period.'
          : `${data.payouts} payout${data.payouts === 1 ? '' : 's'} fetched; ${data.payments} payment${data.payments === 1 ? '' : 's'} matched to one.`,
      );
      for (const note of data.skipped) toast.warning(note);
      router.refresh();
    });
  }

  return (
    <Button variant="outline" size="sm" onClick={fetchPayouts} disabled={pending}>
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Download className="size-4" aria-hidden />
      )}
      Fetch from the gateway
    </Button>
  );
}
