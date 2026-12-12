'use client';

import { useState } from 'react';

import { CreditCard, Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import type { PayScope } from '@/features/fees/parent-fee-detail';
import { payMyChildsFees } from '@/features/fees/parent-pay-actions';
import { toastResult } from '@/lib/forms';

/**
 * "Pay now", on the family's own fees page.
 *
 * ── Why it CAN name an amount now ──────────────────────────────────────────
 * It could not before, and the reason was real: the page totalled the school's
 * OPEN CHALLANS, because that was the only fee figure a guardian's own RLS
 * could reach, while a gateway order is raised from the fee CARD — a different
 * and usually larger question. Printing "Pay ₹1,200.00" on a button that goes
 * on to ask for ₹28,550 would have been the worst version of this screen, so
 * the button named nothing and let the checkout do it.
 *
 * The cost of that silence was a parent tapping Pay on a page showing an open
 * bill and being told there was nothing outstanding — the page and the action
 * reading two different books, with the disagreement only surfacing after the
 * tap. `loadMyChildsFeeCard` now reads the same book the order is raised from,
 * so the caller has the real figure before it draws anything and passes it in.
 * The figure and the `scope` that produced it are worked out together; nothing
 * here is trusted — the action recomputes both from the card before charging.
 *
 * The checkout still confirms it. `/pay/<order>` — the same page the school's
 * SMS link opens — shows the amount over the child's name with a Pay button of
 * its own, and nothing is charged on the way there: an order that is never paid
 * simply sits, and the next one raised retires it.
 *
 * ── Why a navigation and not a widget ──────────────────────────────────────
 * The counter opens the gateway's own checkout in place, because a clerk is
 * standing at a desk with a parent beside them. Sending the family to the pay
 * page instead means there is ONE checkout screen in this product rather than
 * two — one place where the amount is confirmed, one place to keep working
 * when a gateway changes its SDK, and one screen a parent recognises whether
 * they arrived from a text message or from here.
 */
export function ParentPayButton({
  studentId,
  scope = 'all',
  label,
  variant,
}: {
  studentId: string;
  /** `'due'` pays only the instalments whose date has come; `'all'`, the year. */
  scope?: PayScope;
  /** What the button says. Name the figure — a parent should not have to tap to find out. */
  label: string;
  variant?: 'default' | 'outline';
}) {
  /*
   * A plain `useState` flag, not `useTransition`.
   *
   * `startTransition(async () => { …await…; router.push() })` raised the order
   * and then went nowhere: the transition is spent by the time the awaited
   * action resolves, so the push inside it is dropped and the button sits on
   * "Opening checkout…" for ever. Proved on 2026-09-05 — two orders in the
   * table, no navigation either time.
   *
   * `window.location.assign` rather than `router.push` for the same reason it
   * is the right call anyway: `/pay/<order>` lives in its own route group,
   * outside the portal shell, and is `force-dynamic` precisely so that an order
   * paid a minute ago cannot be served from a cache. A hard navigation is what
   * a hand-off to a checkout should be.
   */
  const [pending, setPending] = useState(false);

  async function start() {
    setPending(true);
    const raised = toastResult(await payMyChildsFees(studentId, scope));
    if (!raised) {
      // `toastResult` has already shown the refusal — "nothing outstanding",
      // "switched off", a gateway that would split this payment two ways. The
      // page stays exactly as it was, which is the honest outcome: no order
      // was raised, so there is nothing to navigate to.
      setPending(false);
      return;
    }
    // Deliberately left pending: the page is on its way out, and a button that
    // springs back to "Pay online" during the navigation invites a second tap
    // and a second order.
    window.location.assign(`/pay/${raised.orderId}`);
  }

  return (
    <Button
      onClick={() => void start()}
      disabled={pending}
      variant={variant}
      className="w-full sm:w-auto"
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <CreditCard className="size-4" aria-hidden />
      )}
      {pending ? 'Opening payment page…' : label}
    </Button>
  );
}
