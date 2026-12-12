'use client';

import { Check, Copy, Link2, Loader2 } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { createPaymentOrder } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

/**
 * Raise a payment link for one family.
 *
 * There is no parent login in this product, so the link IS the delivery: the
 * office copies it into WhatsApp, an SMS, or reads it out. That is what schools
 * already do, and it works on a phone belonging to somebody who has never
 * signed in to anything.
 *
 * The link is built here from `window.location.origin`, so what a school copies
 * is the address it is actually being served on rather than an environment
 * variable somebody forgot to change — the same reasoning as the admission
 * portal's share links.
 *
 * No "send" button. Email and SMS go through Kaleyra and would need the school
 * to have configured it; offering a send that silently did nothing would leave
 * the office believing the parent had the link. Copying is honest.
 */
export function PaymentLinkDialog({
  studentId,
  studentName,
  outstanding,
}: {
  studentId: string;
  studentName: string;
  outstanding: number;
}) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<{ url: string; amount: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  function raise() {
    startTransition(async () => {
      const data = toastResult(await createPaymentOrder(studentId));
      if (!data) return;
      setLink({
        url: `${window.location.origin}/pay/${data.orderId}`,
        amount: data.amount,
      });
    });
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      toast.success('Copied. Paste it into your message to the parent.');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error('Could not copy. Please select the link and copy it manually.');
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setLink(null);
          setCopied(false);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={outstanding <= 0}>
          <Link2 className="size-4" aria-hidden />
          Payment link
        </Button>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>{link ? 'Link ready' : `Payment link for ${studentName}`}</DialogTitle>
          <DialogDescription>
            {link
              ? 'Send this to the parent. It stops working once the payment goes through.'
              : `Raises an order for everything outstanding — ${formatCurrency(outstanding)} — with the school's own gateway.`}
          </DialogDescription>
        </DialogHeader>

        {link ? (
          <div className="space-y-3">
            <div className="rounded-md border border-border bg-surface p-4">
              <p className="eyebrow">Amount</p>
              <p className="text-2xl font-semibold tabular-nums">
                {formatCurrency(link.amount)}
              </p>
              <p className="mt-3 break-all font-mono text-xs text-muted-foreground">
                {link.url}
              </p>
            </div>
            <Button onClick={copy} variant="outline" className="w-full">
              {copied ? (
                <Check className="size-4" aria-hidden />
              ) : (
                <Copy className="size-4" aria-hidden />
              )}
              {copied ? 'Copied' : 'Copy link'}
            </Button>
            <p className="text-xs text-muted-foreground">
              The receipt appears on this student’s card when the gateway confirms the payment
              to the server — usually within a minute of the parent paying. Nothing needs doing
              here.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            The parent opens the link on their phone and pays. They do not need an account, and
            this system never sees their card or UPI details.
          </p>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {link ? 'Done' : 'Cancel'}
          </Button>
          {!link && (
            <Button onClick={raise} disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Create link
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
