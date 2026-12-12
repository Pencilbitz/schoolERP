'use client';

import { Check, Copy } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';

/**
 * The address the gateway must be told to call.
 *
 * ── Why this panel was incomplete without it ────────────────────────────────
 * The form asks for a webhook secret, which is half of a handshake. The other
 * half is telling the gateway where to send the callback, and that is done in
 * the gateway's dashboard, not here — so a school could fill in every field on
 * this screen, switch to Live, take a payment, and never receive the one
 * server-to-server call that is the only evidence the family paid. The money
 * moves, the receipt never appears, and nothing on any screen says why.
 *
 * ── Why the address is built on the server ──────────────────────────────────
 * It comes from the request's own `Host` header rather than an environment
 * variable somebody forgot to change when the domain moved — the same reasoning
 * as the admission portal's share link. Doing it server-side rather than from
 * `window.location` keeps this component pure: reading the browser's location
 * during render is impure, and reading it in an effect is a setState that
 * cascades a second render for a string the server already knew.
 */
export function WebhookAddress({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success('Copied. Paste it into the gateway’s webhook settings.');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast.error('Could not copy. Please select the address and copy it manually.');
    }
  }

  return (
    <section className="rounded-lg border border-border bg-surface/60 p-4">
      <h3 className="text-sm font-semibold">Webhook address</h3>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Add this in the gateway’s own dashboard, under Webhooks, with the same secret you
        entered above. Until you do, payments will succeed at the bank and never reach this
        school’s records.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-background px-3 py-2 font-mono text-xs">
          {url}
        </code>
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>

      <p className="mt-3 text-xs text-muted-foreground">
        Subscribe to <strong>payment.captured</strong> and <strong>payment.failed</strong>.
        Those two are what this school acts on; the others are acknowledged and ignored, so
        subscribing to everything is harmless but subscribing to the wrong one is silent. A
        payment that is only <em>authorised</em> has not been captured, and crediting a family
        for it would be crediting them for money nobody has.
      </p>

      {/* Named plainly rather than left to be discovered by a school whose test
          payments never arrive. */}
      <p className="mt-2 text-xs text-muted-foreground">
        The gateway calls this address from its own servers, so it has to be reachable from the
        internet. A machine on the school office network, or a laptop running this locally,
        cannot receive webhooks.
      </p>
    </section>
  );
}
