'use client';

import { Loader2, Printer } from '@/components/icons';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { printReportCards } from '@/features/exams/actions';
import { useTransition } from '@/hooks/use-transition';

/**
 * Issue the cards for a class.
 *
 * Only offered once entry is closed. A card printed from an exam still open
 * hands a parent a number a teacher may change that afternoon.
 */
export function ReportCardButton({
  examId,
  classId,
  sectionId,
  label = 'Print report cards',
}: {
  examId: string;
  classId: string;
  sectionId: string | null;
  label?: string;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() => {
        // Opened synchronously: after an `await` this is blocked as a pop-up.
        const win = window.open('', '_blank', 'width=900,height=1000');
        if (!win) {
          toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
          return;
        }
        win.document.write('<p style="font:14px sans-serif;padding:24px">Building the cards…</p>');

        startTransition(async () => {
          const result = await printReportCards({ examId, classId, sectionId });
          if (!result.ok) {
            win.close();
            notifyActionFailure(result);
            return;
          }
          win.document.open();
          win.document.write(result.data.html);
          win.document.close();
          toast.success(`${result.data.count} report card${result.data.count === 1 ? '' : 's'}.`);
        });
      }}
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Printer className="size-4" aria-hidden />
      )}
      {label}
    </Button>
  );
}
