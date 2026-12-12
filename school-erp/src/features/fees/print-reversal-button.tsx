'use client';

import { Printer } from '@/components/icon-set';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { renderReversalDocument } from '@/features/fees/actions';
import { REVERSALS, type ReversalKind } from '@/features/fees/reversal-starters';
import { useTransition } from '@/hooks/use-transition';

/**
 * Print a cancellation note, or a refund voucher.
 *
 * The print window is opened SYNCHRONOUSLY in the click handler, before the
 * server action is awaited. `window.open` after an `await` has crossed a task
 * boundary and every current browser blocks it as a popup — the symptom is "the
 * print button does nothing", intermittently, depending on how fast the server
 * replied. Several buttons in this module carry the same note; this is one of
 * the places that would otherwise learn it the hard way. (The receipt itself
 * no longer opens a window at all — see `ReceiptActions`.)
 *
 * One component for both kinds, matching the action behind it: the two differ
 * in which row is loaded and in nothing the browser can see.
 */
export function PrintReversalButton({
  kind,
  id,
  variant = 'ghost',
  size = 'sm',
  label,
}: {
  kind: ReversalKind;
  /** The receipt's id for a note, the refund's for a voucher. */
  id: string;
  variant?: 'ghost' | 'outline' | 'default';
  size?: 'sm' | 'default';
  label?: string;
}) {
  const [pending, startTransition] = useTransition();
  const starter = REVERSALS[kind];

  function print() {
    const win = window.open('', '_blank', 'width=900,height=1000');
    if (!win) {
      toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
      return;
    }
    win.document.write(
      `<p style="font:14px sans-serif;padding:24px">Preparing the ${starter.noun}…</p>`,
    );

    startTransition(async () => {
      const result = await renderReversalDocument(kind, id);
      if (!result.ok) {
        win.close();
        // The refusals here are long on purpose — "no design yet" names the
        // screen to go and build one on — so they get the duration a person
        // needs to read them rather than sonner's default four seconds.
        toast.error(result.error, { duration: 10000 });
        return;
      }
      win.document.open();
      win.document.write(result.data.html);
      win.document.close();
    });
  }

  return (
    <Button variant={variant} size={size} onClick={print} disabled={pending}>
      <Printer className="size-4" aria-hidden />
      {label ?? 'Print'}
    </Button>
  );
}
