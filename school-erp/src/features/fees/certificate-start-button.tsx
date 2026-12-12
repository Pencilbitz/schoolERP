'use client';

import { Loader2, Plus } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { CERTIFICATES, type CertificateKind } from '@/features/fees/certificate-kinds';
import { CERTIFICATE_STARTERS } from '@/features/fees/certificate-starters';
import { createCertificateTemplate } from '@/features/templates/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Start a certificate from its starter design.
 *
 * One click rather than a dialog asking for a name and a page size: both have a
 * right answer for a certificate, and asking for them buys a blank editor. The
 * name can be changed afterwards from the ⋮ menu, and almost nobody will.
 */
export function CertificateStartButton({ kind }: { kind: CertificateKind }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const starter = CERTIFICATE_STARTERS[kind];

  function create() {
    startTransition(async () => {
      const result = await createCertificateTemplate(kind, starter.name, starter.html);
      const data = toastResult(result, 'Certificate created — edit the wording below.');
      if (data) router.push(`${CERTIFICATES[kind].settingsPath}/${data.id}`);
    });
  }

  return (
    <Button onClick={create} disabled={pending}>
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Plus className="size-4" aria-hidden />
      )}
      New certificate
    </Button>
  );
}
