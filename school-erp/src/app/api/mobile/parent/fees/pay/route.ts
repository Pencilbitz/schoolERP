import { NextResponse } from 'next/server';

import type { PayScope } from '@/features/fees/parent-fee-detail';
import { payMyChildsFees } from '@/features/fees/parent-pay-actions';

import { asMobileCaller, jsonBody, uuidOf } from '../../../caller';

const SCOPES: readonly PayScope[] = ['all', 'due', 'pick'];

/**
 * Raise a payment order for what the parent chose in the app, and hand back
 * the `/pay/<order>` link the app opens in the browser.
 *
 * Nothing is decided here: `payMyChildsFees` is the web pay page's own action.
 * It re-reads the card, refuses `pick` unless the school allows choosing
 * (Fee Collection Settings → Global → `parent_choice`), enforces
 * `parent_order_lock` and names the missing earlier instalments, and reuses
 * an order opened a moment ago rather than raising a second one. The lines
 * are ids from the plan the app was given; an id the card does not hold is
 * dropped, never charged.
 *
 * `/pay/<order>` is the public checkout link — it needs no browser sign-in,
 * which is what kept the old "open the fee page" hand-off landing on a login
 * screen.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  const studentId = body ? uuidOf(body, 'studentId') : null;
  const scope = body && SCOPES.includes(body.scope as PayScope) ? (body.scope as PayScope) : null;
  const lineIds =
    body && Array.isArray(body.lineIds)
      ? body.lineIds.filter((id): id is string => typeof id === 'string').slice(0, 500)
      : [];

  if (!studentId || !scope) {
    return NextResponse.json({ ok: false, message: 'Name the child and what to pay.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to pay fees.', async () => {
    const result = await payMyChildsFees(studentId, scope, lineIds);
    if (!result.ok) return { ok: false, message: result.error };

    const origin = new URL(request.url).origin;
    return {
      ok: true,
      orderId: result.data.orderId,
      amount: result.data.amount,
      convenienceFee: result.data.convenienceFee,
      payUrl: `${origin}/pay/${result.data.orderId}`,
    };
  });
}
