'use client';

import { Loader2, Sparkles } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { createCertificateTemplate } from '@/features/templates/actions';
import { LETTER_STARTER } from '@/features/students/letter-starter';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Start from a bonafide rather than a blank page.
 *
 * The transfer certificate and the identity card have had this button since
 * they were built; letters, the kind a school issues most often, did not — so
 * the one document every office writes weekly was the one it had to lay out
 * from nothing, in an editor, against a deadline at the counter.
 */
export function LetterStartButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const created = await createCertificateTemplate(
            'letter',
            LETTER_STARTER.name,
            LETTER_STARTER.html,
          );
          if (toastResult(created, 'Bonafide certificate created — adjust it as you need.')) {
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
