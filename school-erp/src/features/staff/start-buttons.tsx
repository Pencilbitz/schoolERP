'use client';

import { Loader2, Sparkles } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { STAFF_ID_CARD_STARTER } from '@/features/staff/id-card-starter';
import { STAFF_LETTER_STARTER } from '@/features/staff/letter-starter';
import { createCertificateTemplate } from '@/features/templates/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Start from a design rather than a blank page.
 *
 * The children's letters and identity cards have had these buttons since they
 * were built; the staff kinds had neither, which is why every school on this
 * product has zero `staff_letter` and zero `staff_id_card` rows and both staff
 * screens open on an empty state telling them to go and lay one out. The two
 * documents an office is asked for most — an experience certificate and a staff
 * card for the gate — were the two it had to build from nothing, in an editor,
 * with somebody waiting at the counter.
 *
 * Both starters print complete off the record. See `staff/letter-starter` for
 * which two lines are left as questions on purpose.
 */
export function StaffLetterStartButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const created = await createCertificateTemplate(
            'staff_letter',
            STAFF_LETTER_STARTER.name,
            STAFF_LETTER_STARTER.html,
          );
          if (toastResult(created, 'Service certificate created — adjust it as you need.')) {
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
      Start from a design
    </Button>
  );
}

/**
 * The same, for the card.
 *
 * A card is the hardest of these documents to build from nothing: it is a fixed
 * 54×86mm, and a first attempt in an empty editor is usually A4-shaped and has
 * to be thrown away. The starter is the right size with the photo frame and the
 * band already in place.
 */
export function StaffIdCardStartButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const created = await createCertificateTemplate(
            'staff_id_card',
            STAFF_ID_CARD_STARTER.name,
            STAFF_ID_CARD_STARTER.html,
          );
          if (toastResult(created, 'Staff identity card created — adjust it as you need.')) {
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
