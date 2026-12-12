import { NextResponse } from 'next/server';

import { loadMyChildsFeeCard, loadMyChildsPaidHeads } from '@/features/fees/parent-fee-detail';
import { takesOnlinePayments } from '@/features/fees/parent-fee-sections';
import { requireParentPage } from '@/lib/auth/parent-session';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * One child's fee card for the parent app: every fee type with its
 * instalments, the year's totals, and the pay plan the web's own pay page
 * draws from.
 *
 * ── Why the phone asks here ─────────────────────────────────────────────────
 * The card is `loadStudentFeeCard` — some forty elevated reads (concessions,
 * fines, transport slabs, adhoc charges, allocations). The phone cannot make
 * them under a guardian's RLS, and inventing the figures on the device is how
 * a family gets quoted one amount and charged another. This is the SAME
 * `loadMyChildsFeeCard` `/parent/fees/pay` renders, so the app and the
 * browser cannot disagree.
 *
 * ── The school's two decisions travel with it ───────────────────────────────
 * `plan.choice` (`select` | `due_only`) and `plan.orderLock` are Fee
 * Collection Settings → Global. The app draws tick boxes only under `select`
 * and applies the ordering rule only under `orderLock`; `pay/route.ts` checks
 * both again, because a tick box is not a permission.
 *
 * The year is the portal's own `parent_year` cookie, which the app sends with
 * the request, so a past year resolves exactly as it does in the browser.
 */
export async function POST(request: Request) {
  const body = await jsonBody(request);
  const studentId = body ? uuidOf(body, 'studentId') : null;
  if (!studentId) {
    return NextResponse.json({ ok: false, message: 'Name the child.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to open fees.', async () => {
    const session = await requireParentPage('parent_fees');
    if (!session.children.some((child) => child.id === studentId)) {
      return {
        ok: false,
        message:
          'This child is not on your account for the year selected. Switch the year or child and try again.',
      };
    }

    const [card, paidHeads, schoolTakesPayments] = await Promise.all([
      loadMyChildsFeeCard(studentId),
      loadMyChildsPaidHeads(studentId),
      session.isReadOnlyYear ? false : takesOnlinePayments(session.schoolId),
    ]);
    if (!card) return { ok: false, message: 'The fee card could not be read.' };

    const canPayOnline =
      card.plan.all.amount > 0 && !session.isReadOnlyYear && schoolTakesPayments;

    return {
      ok: true,
      sessionName: card.sessionName,
      totals: card.totals,
      officeOnlyDue: card.officeOnlyDue,
      heads: card.heads,
      plan: card.plan,
      canPayOnline,
      schoolTakesPayments,
      isReadOnlyYear: session.isReadOnlyYear,
      /** Receipt id → the fee types it settled, for "View details" on a receipt. */
      paidHeads: Object.fromEntries(paidHeads),
    };
  });
}
