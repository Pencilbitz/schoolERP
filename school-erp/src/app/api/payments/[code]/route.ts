import { NextResponse } from 'next/server';

import { webhookGatewaysFor } from '@/lib/payments/gateway';
import { settlePayment } from '@/lib/payments/settle';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Where a gateway tells the server what really happened.
 *
 * ── Why the school is in the URL ────────────────────────────────────────────
 * Every school has its own gateway account and its own webhook secret, which is
 * the whole point of keeping payment configuration per tenant. A single shared
 * endpoint would have to guess whose secret to verify against — and "try them
 * all" is an oracle that tells an attacker which secret matched. So the school
 * names itself in the path, the secret is looked up once, and a request that
 * does not verify against THAT secret is refused.
 *
 * The code is public (it is already in the admission form's URL) and confers
 * nothing on its own: without the signature, naming the right school gets you
 * a 401.
 *
 * ── Status codes are instructions to the gateway ────────────────────────────
 * A gateway retries on anything that is not a 2xx, so the code is not a
 * decoration:
 *
 *   200  understood — stop sending it, including for events we ignore and for
 *        deliveries that arrive twice
 *   401  the signature did not verify — retrying will not help, and the
 *        school's secret is wrong or somebody is guessing
 *   500  we failed to record something we should have — PLEASE send it again
 *
 * Returning 200 on an internal failure is how a payment quietly vanishes.
 */

export const runtime = 'nodejs';
// A webhook is never cached and never prerendered.
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;

  // Read ONCE, as text, before anything parses it. The signature is over these
  // exact bytes; `await request.json()` here would consume the body and leave
  // nothing to verify against.
  const raw = await request.text();

  const supabase = createAdminClient();
  const { data: school } = await supabase
    .from('schools')
    .select('id')
    .eq('code', code)
    .maybeSingle();

  // Deliberately indistinguishable from a bad signature: a different answer
  // here would turn this endpoint into a way to enumerate school codes.
  if (!school) return NextResponse.json({ error: 'unauthorised' }, { status: 401 });

  /**
   * Tried against every live account this school has, not just the first.
   *
   * Since 0130 a school may run several gateways, and they all post to this one
   * URL — a gateway is configured with an endpoint and has no idea which of the
   * school's accounts the reader expects. Verifying against only one secret
   * would reject every webhook from the others, and reject it the way that
   * hurts most: a 401, a day of retries, and money at the gateway with no
   * receipt behind it.
   *
   * Every secret tried belongs to this school, so a body that verifies against
   * any of them was genuinely sent by an account the school owns.
   */
  const gateways = await webhookGatewaysFor(school.id);
  if (gateways.length === 0) {
    console.error(`[payments] ${code}: no live gateway to verify against`);
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const matched = gateways.find((entry) =>
    entry.adapter.verifySignature(entry.config, raw, request.headers),
  );

  if (!matched) {
    console.error(
      `[payments] ${code}: signature did not verify against any of ${gateways.length} live gateway(s)`,
    );
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const { adapter } = matched;

  let event;
  try {
    event = adapter.parseWebhook(raw);
  } catch {
    // Verified but unreadable. Not the gateway's fault to retry — the signature
    // was ours to check and it passed, so the body is genuinely from them and
    // genuinely not something this adapter understands.
    console.error(`[payments] ${code}: verified webhook could not be parsed`);
    return NextResponse.json({ ok: true, outcome: 'unparsed' });
  }

  const result = await settlePayment(event, school.id);

  if (!result.ok) {
    console.error(`[payments] ${code}: ${result.reason}`);
    /*
     * 500 asks for another delivery; 200 says "understood, stop".
     *
     * Which one is `settlePayment`'s call, because only it knows whether the
     * condition can change — see SettleResult. A permanent refusal answered
     * 500 buys nothing and costs the endpoint: gateways retry for a day and
     * then disable a webhook that keeps failing, and that webhook is the only
     * way any of this school's money becomes a receipt.
     */
    return NextResponse.json(
      { error: result.reason },
      { status: result.retry ? 500 : 200 },
    );
  }

  return NextResponse.json({ ok: true, outcome: result.outcome });
}
