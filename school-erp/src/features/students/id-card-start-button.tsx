'use client';

import { Loader2, Sparkles } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { createCertificateTemplate } from '@/features/templates/actions';
import { ID_CARD_STARTER } from '@/features/students/id-card-starter';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Start from a card rather than a blank page.
 *
 * A card is the hardest of these documents to build from nothing: it is a fixed
 * 54×86mm, and a first attempt in an empty editor is usually A4-shaped and has
 * to be thrown away. The starter is the right size with the photo frame and the
 * band already in place.
 */
export function IdCardStartButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const created = await createCertificateTemplate(
            'id_card',
            ID_CARD_STARTER.name,
            ID_CARD_STARTER.html,
          );
          if (toastResult(created, 'Identity card created — adjust it as you need.')) {
            router.refresh();
          }
        })
      }
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Sparkles className="size-4" aria-hidden />
      )}
      Start from a card
    </Button>
  );
}
