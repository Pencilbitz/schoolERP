'use client';

import { useRouter } from 'next/navigation';
import { RotateCw } from '@/components/icon-set';

import { refetchWhatsappFile } from '@/features/communication/whatsapp-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/** "Try again" on a parent's file we could not get from Spring Edge (0680). */
export function RefetchFileButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await refetchWhatsappFile({ id });
          if (toastResult(result, 'File received — you can open it now.')) router.refresh();
        })
      }
      className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 text-[11px] font-medium not-italic hover:bg-muted disabled:opacity-60"
    >
      <RotateCw className={pending ? 'size-3 animate-spin' : 'size-3'} aria-hidden />
      {pending ? 'Trying…' : 'Try again'}
    </button>
  );
}
