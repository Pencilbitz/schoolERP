'use client';

import { Loader2, Plus } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { REVERSALS, type ReversalKind } from '@/features/fees/reversal-starters';
import { createCertificateTemplate } from '@/features/templates/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Start a cancellation note or a refund voucher from its two-copy starter, then
 * open the designer.
 *
 * One button for both, parameterised by kind, on the same reasoning as the
 * starters themselves: the two flows are identical and a copy would drift. The
 * challan has its own button because it was written before there were two of
 * anything; there is no reason to add a third copy of it here.
 *
 * No dialog. A receipt starts from the wizard because a school genuinely
 * chooses between layouts; these have one sensible shape each — two copies, the
 * receipt quoted, the reason given a band — and asking which of one is a
 * question with no answer.
 */
export function ReversalStartButton({ kind }: { kind: ReversalKind }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const starter = REVERSALS[kind];

  function create() {
    startTransition(async () => {
      const result = await createCertificateTemplate(kind, starter.name, starter.html);
      const data = toastResult(result, `${starter.name} created — edit the layout below.`);
      if (data) router.push(`${starter.settingsPath}/${data.id}`);
    });
  }

  return (
    <Button onClick={create} disabled={pending}>
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Plus className="size-4" aria-hidden />
      )}
      New {starter.noun}
    </Button>
  );
}
