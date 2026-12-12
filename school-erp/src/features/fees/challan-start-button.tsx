'use client';

import { Loader2, Plus } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { CHALLAN } from '@/features/fees/certificate-kinds';
import { CHALLAN_STARTER } from '@/features/fees/challan-starter';
import { createCertificateTemplate } from '@/features/templates/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/** Start a challan from the three-copy starter, then open the designer. */
export function ChallanStartButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function create() {
    startTransition(async () => {
      const result = await createCertificateTemplate(
        CHALLAN.kind,
        CHALLAN_STARTER.name,
        CHALLAN_STARTER.html,
      );
      const data = toastResult(result, 'Challan created — edit the layout below.');
      if (data) router.push(`${CHALLAN.settingsPath}/${data.id}`);
    });
  }

  return (
    <Button onClick={create} disabled={pending}>
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Plus className="size-4" aria-hidden />
      )}
      New challan
    </Button>
  );
}
