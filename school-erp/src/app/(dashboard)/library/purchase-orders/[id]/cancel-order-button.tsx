'use client';

import { Loader2 } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { cancelLibraryPurchaseOrder } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

export function CancelOrderButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function cancel() {
    if (!window.confirm('Cancel this purchase order? This cannot be undone.')) return;
    startTransition(async () => {
      const result = await cancelLibraryPurchaseOrder(id);
      toastResult(result, 'Purchase order cancelled.');
      if (result.ok) router.refresh();
    });
  }

  return (
    <Button variant="outline" onClick={cancel} disabled={pending}>
      {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
      Cancel order
    </Button>
  );
}
