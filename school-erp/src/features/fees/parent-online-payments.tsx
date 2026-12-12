import Link from 'next/link';

import { CreditCard, ExternalLink } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PanelEmpty, PanelList, PanelRow, PortalPanel } from '@/features/parents/portal-panel';
import { createClient } from '@/lib/supabase/server';
import { formatCurrency, formatDateTime } from '@/lib/format';

/**
 * The online payment process, on the family's own fees page.
 *
 * ── What was missing ───────────────────────────────────────────────────────
 * `/parent/fees` drew a challan register, a receipt register and a Pay button,
 * and between the tap and the receipt there is a third thing the page did not
 * mention: the payment ORDER. So the page a family checked after paying looked
 * exactly as it had before they paid — no "we are waiting for your bank", no
 * "your card was declined and no money left your account", no way back into a
 * checkout they had closed by accident. The commonest support call a school
 * takes about online fees is "I paid and it is not showing", and the portal's
 * answer to it was a screen that agreed with them.
 *
 * ── The four ends a payment can come to ────────────────────────────────────
 * `fee_payment_orders.status` has exactly four values and each gets a sentence
 * a family can act on, rather than the word the database uses:
 *
 *   created  → **Awaiting payment.** The link is live. It gets a button back
 *              into `/pay/<id>` — the same checkout the school's SMS opens, so
 *              there is one payment screen in this product and not two.
 *   paid     → **Paid.** Named with the receipt number where a receipt exists,
 *              which is the document a family is actually asked for later. An
 *              order whose receipt has been voided (`deleted_at`) comes back
 *              from the RPC with a null number rather than pointing at a torn-up
 *              document — see 0340.
 *   failed   → **Not completed**, with the provider's own reason under it. The
 *              reassurance that no money moved is the whole point of showing it.
 *   expired  → **Link replaced.** A retired link, not a failure. The counter's
 *              console calls this "Abandoned", which reads as something the
 *              family did wrong; usually the school raised a newer link.
 *
 * ── Why the panel is drawn even when there is nothing in it ─────────────────
 * It is not. A school with no gateway, or a family that has only ever paid at
 * the counter, gets no panel — the caller decides. What this does render for is
 * the case where there IS a history, because a history of failed attempts is
 * exactly what makes the successful one believable.
 */

const LABEL: Record<string, string> = {
  created: 'Awaiting payment',
  paid: 'Paid',
  failed: 'Not completed',
  expired: 'Link replaced',
};

const VARIANT: Record<string, 'secondary' | 'outline' | 'destructive'> = {
  created: 'outline',
  paid: 'secondary',
  failed: 'destructive',
  expired: 'outline',
};

export async function ParentOnlinePayments({ studentId }: { studentId: string }) {
  const supabase = await createClient();

  /* A definer RPC, not a select: `fee_payment_orders` is staff furniture — the
     gateway id, the bank account, the linked account a transfer was split to
     and the raw webhook event all live on that row, and a family has business
     with none of them. 0340 returns the projection and applies the same three
     gates every other `my_child_*` function applies. */
  const { data } = await supabase.rpc('my_child_payment_orders', { p_student_id: studentId });
  const orders = data ?? [];

  if (orders.length === 0) return null;

  const open = orders.filter((row) => row.status === 'created');
  const settled = orders.filter((row) => row.status === 'paid');

  return (
    <PortalPanel
      tone="violet"
      icon={CreditCard}
      title="Online payments"
      hint="Every payment started from a school link or from this page."
      footer={
        open.length > 0
          ? `${open.length} payment${open.length === 1 ? '' : 's'} still open. A link stays live until it is paid or the school raises a newer one.`
          : `${settled.length} of ${orders.length} attempt${orders.length === 1 ? '' : 's'} completed. Nothing is charged for an attempt that did not go through.`
      }
    >
      {orders.length === 0 ? (
        <PanelEmpty>No online payment has been started for this child.</PanelEmpty>
      ) : (
        <PanelList>
          {orders.map((row) => {
            const amount = Number(row.amount);
            const fee = Number(row.convenience_fee);

            return (
              <PanelRow
                key={row.id}
                label={row.description ?? 'School fees'}
                hint={
                  [
                    /* Raised, and settled where it settled. Both times, not just
                       the date: a family checking "did my payment go through"
                       is usually checking about something that happened an hour
                       ago, and a bare date cannot answer that. */
                    `Started ${formatDateTime(row.created_at)}`,
                    row.settled_at ? `confirmed ${formatDateTime(row.settled_at)}` : null,
                    row.receipt_no ? `receipt ${row.receipt_no}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                }
                value={
                  <span className="text-sm font-medium tabular-nums">
                    {formatCurrency(amount)}
                  </span>
                }
                badge={<Badge variant={VARIANT[row.status] ?? 'outline'}>{LABEL[row.status] ?? row.status}</Badge>}
              >
                {/* The three things that only apply to some rows, each on its
                    own line under the row rather than crushed into the hint —
                    a declined-card sentence is the most important text on this
                    panel and it does not belong in an ellipsised subtitle. */}
                {row.failure_reason && row.status === 'failed' && (
                  <p className="mt-1.5 rounded-md bg-destructive/5 px-2.5 py-1.5 text-xs text-muted-foreground">
                    {row.failure_reason}
                  </p>
                )}

                {fee > 0 && (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Includes {formatCurrency(fee)} convenience fee, which the receipt excludes.
                  </p>
                )}

                {row.status === 'created' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button asChild size="sm" variant="outline">
                      {/* A plain anchor, not a client navigation: `/pay/<id>`
                          lives outside the portal shell and is `force-dynamic`
                          precisely so an order paid a minute ago is never served
                          from a cache. Handing off to a checkout should be a
                          hard navigation. */}
                      <Link href={`/pay/${row.id}`} prefetch={false}>
                        <ExternalLink className="size-3.5" aria-hidden />
                        Continue this payment
                      </Link>
                    </Button>
                    <span className="text-xs text-muted-foreground">
                      Opens the same checkout the school&apos;s payment link opens.
                    </span>
                  </div>
                )}

                {row.provider_order_id && (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    {/* The gateway's own reference. Not a secret — the checkout
                        shows it to the payer — and it is the string a bank
                        statement is reconciled against when a family says the
                        money left their account. */}
                    Reference {row.provider_order_id}
                  </p>
                )}
              </PanelRow>
            );
          })}
        </PanelList>
      )}
    </PortalPanel>
  );
}
