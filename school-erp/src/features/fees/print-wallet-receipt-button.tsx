'use client';

import { Printer } from '@/components/icons';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { renderWalletReceipt } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';

/**
 * Print the paper for one deposit (0283).
 *
 * ── Why the window is opened BEFORE the work starts ────────────────────────
 * `PrintReversalButton`'s reason, and it is a browser rule rather than a
 * preference: a `window.open` that is not a direct consequence of the click is
 * a pop-up, and every browser blocks it. So the window opens first, says what
 * it is doing, and is filled or closed when the render comes back.
 *
 * ── Why the refusals get ten seconds ───────────────────────────────────────
 * They name the screen to go and fix the problem on — "design one under
 * Settings → Fee documents → Wallet Deposit Receipt" — and sonner's default
 * four seconds is not long enough to read a sentence and remember a path.
 */
export function PrintWalletReceiptButton({
  receiptId,
  variant = 'ghost',
  size = 'sm',
  label,
}: {
  /** The DEPOSIT receipt's id — the `fee_receipts` row, not the wallet's. */
  receiptId: string;
  variant?: 'ghost' | 'outline' | 'default';
  size?: 'sm' | 'default';
  label?: string;
}) {
  const [pending, startTransition] = useTransition();

  function print() {
    const win = window.open('', '_blank', 'width=900,height=1000');
    if (!win) {
      toast.error('Your browser blocked the print window. Allow pop-ups for this site.');
      return;
    }
    win.document.write(
      '<p style="font:14px sans-serif;padding:24px">Preparing the deposit receipt…</p>',
    );

    startTransition(async () => {
      const result = await renderWalletReceipt(receiptId);
      if (!result.ok) {
        win.close();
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
