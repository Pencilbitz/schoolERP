'use client';

import { Loader2, Sparkles } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { createCertificateTemplate } from '@/features/templates/actions';
import { TC_STARTER } from '@/features/students/tc-starter';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Start from a design rather than a blank page.
 *
 * A transfer certificate has a settled shape — a table of facts and a signature
 * block — and a school opening an empty editor has to reconstruct it from
 * memory. The starter is a working document they then adjust.
 */
export function TcStartButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const created = await createCertificateTemplate(
            'transfer_certificate',
            TC_STARTER.name,
            TC_STARTER.html,
          );
          if (toastResult(created, 'Transfer certificate created — adjust it as you need.')) {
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
