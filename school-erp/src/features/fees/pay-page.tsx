'use client';

import { CheckCircle2, Loader2, ShieldCheck, TriangleAlert } from '@/components/icon-set';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { confirmPayment } from '@/features/fees/confirm-payment-action';
import { formatCurrency } from '@/lib/format';

/**
 * The page a parent lands on from a payment link.
 *
 * ── Why the gateway's script is loaded on demand ────────────────────────────
 * Razorpay's checkout is a third-party script that opens a modal. Loading it in
 * the page head would run somebody else's code on every visit, including the
 * visits where the link has already been paid; loading it when the parent
 * presses Pay means it runs only when it is about to be used, and a failure to
 * load is a sentence on screen rather than a button that silently does nothing.
 *
 * ── Why the success panel does not say "paid" ───────────────────────────────
 * The gateway's browser handler fires on the parent's device, and a device is
 * not evidence. The school's record moves when the webhook arrives, server to
 * server, seconds later. So this says the bank has confirmed it and the school
 * will see it shortly — which is true — rather than claiming a receipt exists.
 * A parent who is told "paid" and then rings a school that has no record of it
 * is a worse outcome than one sentence of honesty here.
 */

export interface PayableOrder {
  orderId: string;
  amount: number;
  description: string | null;
  studentName: string;
  className: string | null;
  schoolName: string;
  provider: string;
  providerOrderId: string;
  keyId: string | null;
  /**
   * The adapter's own checkout payload, stored when the order was raised — see
   * migration 0135. Opaque by design: a Razorpay checkout takes a key and an
   * order id, a Cashfree one takes a session token, and pretending they are the
   * same shape helps nobody.
   */
  checkout: Record<string, string> | null;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
    Cashfree?: (options: { mode: string }) => {
      checkout(options: Record<string, unknown>): Promise<{ error?: { message?: string } }>;
    };
  }
}

function loadScript(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve(true);
    const tag = document.createElement('script');
    tag.src = src;
    tag.onload = () => resolve(true);
    tag.onerror = () => resolve(false);
    document.body.appendChild(tag);
  });
}

export function PayPage({ order }: { order: PayableOrder }) {
  const [state, setState] = useState<'idle' | 'opening' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  async function pay() {
    setState('opening');

    /**
     * One branch per gateway, because a checkout genuinely is not one thing.
     *
     * Until 0130 this refused anything that was not Razorpay, which was
     * honest when Razorpay was the only adapter. It stopped being honest the
     * moment a school could route transport fees to a second account: the
     * order would be raised successfully, the gateway would hold it, and the
     * parent would be told the school's gateway was not ready and to ring an
     * office that would find nothing wrong.
     */
    if (order.provider === 'cashfree') {
      return payWithCashfree();
    }
    if (order.provider === 'razorpay') {
      return payWithRazorpay();
    }

    setState('error');
    // Names the provider. "Not ready" sent the office looking at settings that
    // were correct; this says which gateway the page cannot open.
    setMessage(
      `This school pays through ${order.provider}, which this page cannot open yet. Please call the office.`,
    );
  }

  /**
   * Cashfree's SDK takes a session token minted when the order was raised.
   *
   * There is no amount here and there must not be: the figure is fixed on the
   * session at the gateway, so the browser cannot alter what is charged. That
   * is a stronger position than Razorpay's, where the amount is passed in and
   * is checked again server-side by `settlePayment`.
   */
  async function payWithCashfree() {
    const sessionId = order.checkout?.payment_session_id;
    if (!sessionId) {
      setState('error');
      setMessage('This payment link is incomplete. Please ask the school to send a new one.');
      return;
    }

    const loaded = await loadScript('https://sdk.cashfree.com/js/v3/cashfree.js');
    if (!loaded || !window.Cashfree) {
      setState('error');
      setMessage('The payment window could not be loaded. Check your connection and try again.');
      return;
    }

    const sdk = window.Cashfree({ mode: order.checkout?.mode === 'production' ? 'production' : 'sandbox' });
    const result = await sdk.checkout({ paymentSessionId: sessionId, redirectTarget: '_modal' });

    if (result?.error) {
      // Closing the window is reported as an error by this SDK. Treated as a
      // change of mind rather than a failure, for the same reason Razorpay's
      // `ondismiss` is: the link still works and saying "payment failed" to
      // somebody who backed out is alarming and untrue.
      setState('idle');
      return;
    }

    setState('done');
  }

  async function payWithRazorpay() {
    if (!order.keyId) {
      setState('error');
      setMessage('This school’s payment gateway is not ready. Please call the office.');
      return;
    }

    const loaded = await loadScript('https://checkout.razorpay.com/v1/checkout.js');
    if (!loaded || !window.Razorpay) {
      setState('error');
      setMessage('The payment window could not be loaded. Check your connection and try again.');
      return;
    }

    const checkout = new window.Razorpay({
      key: order.keyId,
      order_id: order.providerOrderId,
      // Partner-connected accounts: the order lives on the school's account,
      // so checkout must be opened there too (see 0721).
      ...(order.checkout?.account_id ? { account_id: order.checkout.account_id } : {}),
      // Sent in the smallest unit, which is what the gateway expects and what
      // the order was raised in.
      amount: Math.round(order.amount * 100),
      currency: 'INR',
      name: order.schoolName,
      description: order.description ?? 'School fees',
      handler: () => {
        setState('done');
        // Receipt it now rather than waiting for the webhook, which may be
        // late or missing (see lib/payments/confirm.ts). The screen already
        // says the bank confirmed it; this only makes the school's book agree.
        void confirmPayment(order.orderId).catch(() => undefined);
      },
      modal: {
        // Closing the modal is not a failure — the link still works, and saying
        // "payment failed" to somebody who changed their mind is alarming and
        // untrue.
        ondismiss: () => setState('idle'),
      },
      theme: { color: '#007f53' },
    });

    checkout.open();
  }

  if (state === 'done') {
    return (
      <div className="space-y-4 text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-success-subtle text-success-strong">
          <CheckCircle2 className="size-7" aria-hidden />
        </span>
        <div>
          <h2 className="text-xl font-semibold">Your bank has confirmed the payment</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {order.schoolName} will see it against {order.studentName}’s account within a few
            minutes. You do not need to pay again or do anything else.
          </p>
        </div>
        <p className="text-xs text-muted-foreground">
          Keep the confirmation your bank sent you until the school’s receipt reaches you.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-md border border-border bg-surface p-5">
        <p className="eyebrow">Amount due</p>
        <p className="mt-1 text-3xl font-bold tabular-nums">{formatCurrency(order.amount)}</p>
        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Student</dt>
            <dd className="font-medium">
              {order.studentName}
              {order.className ? ` · ${order.className}` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Towards</dt>
            <dd className="font-medium">{order.description ?? 'School fees'}</dd>
          </div>
        </dl>
      </div>

      {state === 'error' && message && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive-subtle p-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <span>{message}</span>
        </p>
      )}

      <Button className="w-full" size="lg" onClick={pay} disabled={state === 'opening'}>
        {state === 'opening' ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <ShieldCheck className="size-4" aria-hidden />
        )}
        Pay {formatCurrency(order.amount)}
      </Button>

      <p className="text-center text-xs text-muted-foreground">
        You will be taken to {order.schoolName}’s payment provider. This page never sees your
        card or UPI details.
      </p>
    </div>
  );
}
