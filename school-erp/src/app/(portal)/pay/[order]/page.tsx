import { TriangleAlert } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PayPage, type PayableOrder } from '@/features/fees/pay-page';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Pay school fees' };

// A payment page is never cached: an order paid a minute ago must not still be
// offering a Pay button to the next person the link is forwarded to.
export const dynamic = 'force-dynamic';

/**
 * The page at the end of a payment link.
 *
 * Reached by anybody holding the link and nothing else — there is no parent
 * login in this product, and building one to take a payment would be a module
 * rather than a feature. The order's uuid is the credential, exactly as the
 * admission portal's token is.
 *
 * `payment_link` decides what a holder may see: a first name, a class, an
 * amount, the school. Not the admission number, not a phone number, not the fee
 * breakdown, and nothing about any other child. It returns nothing at all once
 * the order is no longer payable, which is what makes a forwarded link harmless
 * after the fact.
 */
export default async function PayOrderPage({
  params,
}: {
  params: Promise<{ order: string }>;
}) {
  const { order: orderId } = await params;
  const supabase = await createClient();

  const { data } = await supabase.rpc('payment_link', { p_order: orderId });
  const row = data?.[0];

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      {row ? (
        <>
          <header className="mb-6 text-center">
            <h1 className="text-xl font-bold tracking-tight">{row.school_name}</h1>
            <p className="text-sm text-muted-foreground">Fee payment</p>
          </header>

          <PayPage
            order={
              {
                orderId: row.order_id,
                amount: Number(row.amount),
                description: row.description,
                studentName: row.student_name,
                className: row.class_name,
                schoolName: row.school_name,
                provider: row.provider,
                providerOrderId: row.provider_order_id,
                // The key the order was RAISED with wins: a partner-connected
                // account stores no key of its own (see 0721), and the order
                // can only be opened with the key that created it.
                keyId:
                  (typeof (row.checkout as Record<string, unknown> | null)?.key === 'string'
                    ? ((row.checkout as Record<string, string>).key as string)
                    : null) ?? row.key_id,
                // Opaque to this page — it belongs to whichever adapter raised
                // the order, and PayPage hands it straight to that gateway's
                // SDK. Narrowed to strings because that is all an adapter is
                // allowed to put in it.
                checkout: (row.checkout ?? null) as Record<string, string> | null,
              } satisfies PayableOrder
            }
          />
        </>
      ) : (
        /* One message for every reason: already paid, cancelled, expired, or
           never existed. Distinguishing them would let somebody with a list of
           uuids learn which ones were real. */
        <div className="space-y-3 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted">
            <TriangleAlert className="size-6 text-muted-foreground" aria-hidden />
          </span>
          <h1 className="text-lg font-semibold">This payment link has closed</h1>
          <p className="text-sm text-muted-foreground">
            The bill may be paid or cancelled. Ask the school office before paying.
          </p>
        </div>
      )}
    </div>
  );
}
