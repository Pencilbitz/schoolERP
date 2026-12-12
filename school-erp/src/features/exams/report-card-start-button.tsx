'use client';

import { Loader2, Sparkles } from '@/components/icons';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { createCertificateTemplate } from '@/features/templates/actions';
import { REPORT_CARD_STARTER } from '@/features/exams/report-card-starter';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/** A working card — subject table, totals, grade, rank — to adjust rather than build. */
export function ReportCardStartButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const created = await createCertificateTemplate(
            'report_card',
            REPORT_CARD_STARTER.name,
            REPORT_CARD_STARTER.html,
          );
          if (toastResult(created, 'Report card created — adjust it as you need.')) {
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
