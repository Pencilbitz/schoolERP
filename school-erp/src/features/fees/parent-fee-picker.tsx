'use client';

import { useMemo, useState } from 'react';

import { CreditCard, Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import type { ParentPayLine } from '@/features/fees/parent-fee-detail';
import { payMyChildsFees } from '@/features/fees/parent-pay-actions';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * "I can pay this much this month" — the family's own choice of instalments.
 *
 * ── Why a school has to switch this on ─────────────────────────────────────
 * Because it is a policy, not a feature. A school that bills by term does not
 * want a parent paying Quarter 3 and leaving Quarter 1 open, and the portal
 * offering it would be the product deciding that on the school's behalf. So it
 * appears only where `parent_choice` is `select`, and the caller — a server
 * component that has read the school's own settings — decides whether to draw
 * it at all.
 *
 * ── The ordering rule lives in two places on purpose ───────────────────────
 * Here, so the family can see it: ticking Quarter 3 ticks everything due
 * before it, and unticking Quarter 1 unticks everything after. A rule you meet
 * as a refusal after pressing Pay is a rule that reads as a bug.
 *
 * And in `payMyChildsFees`, against a freshly read card, because THAT is where
 * it binds. This component is a page a parent may have had open since
 * yesterday, on a card the office has since changed; the checkbox is a courtesy
 * and the action is the rule. Same discipline as every rule in
 * `collection-rules.ts`.
 *
 * ── Two ways to look at the same lines ─────────────────────────────────────
 * **By date** is the school's order and the default: every unpaid instalment,
 * oldest first, which is how the office chases money and how the ordering rule
 * reads. **By fee type** is the family's question — "what am I still paying for
 * the bus?" — and it groups the same lines under the head, with the head's own
 * label as a control: tapping "Transport Fee" takes the whole head.
 *
 * Neither view changes what may be paid. Grouping is a way of LOOKING; the
 * ordering rule below still applies to whatever the tap selects, so taking a
 * whole head under an order lock pulls in everything due before its last line.
 * The alternative — letting a view quietly widen what a family may choose —
 * would make the rule a property of the screen rather than of the school.
 *
 * ── Why it tiers by DATE and not by row ────────────────────────────────────
 * Two heads due on the same day are one tier — tuition and transport for
 * Quarter 1 can be taken together or apart, because paying either alone leaves
 * the same date open and the school is no worse off. Insisting on a strict
 * row order would have forbidden that for no gain, and the row order inside a
 * date is alphabetical, which is not a fact about money.
 */
export function ParentFeePicker({
  studentId,
  lines,
  orderLock,
}: {
  studentId: string;
  /** Every unpaid line, oldest first — `ParentPayPlan.lines`. */
  lines: ParentPayLine[];
  /** Earlier dates must be included. The school's `parent_order_lock`. */
  orderLock: boolean;
}) {
  /* Nothing ticked to begin with. Pre-ticking "everything due" would make the
     first tap of a hurried parent a payment they did not choose — and the band
     above this already offers exactly that, as a button that says its amount. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);

  /*
   * Opens on the fee TYPE, not the due date.
   *
   * The date order is the school's — it is how the office chases money and how
   * the ordering rule reads — and it led here while this picker was one panel
   * on a nine-screen page. On a page whose whole job is paying, the first
   * question a family has is "what is this for", and the head view answers it
   * with the school's own fee names. The date view is one tap away and the
   * ordering rule is unchanged by which of them is showing: grouping is a way
   * of LOOKING, and `settle()` below applies the same rule to whatever the tap
   * selects.
   */
  const [view, setView] = useState<'date' | 'head'>('head');

  const key = (line: ParentPayLine) => line.dueOn ?? '';

  /** The lines under each head, in the order they already stand. */
  const byHead = useMemo(() => {
    const bag = new Map<string, ParentPayLine[]>();
    for (const line of lines) bag.set(line.head, [...(bag.get(line.head) ?? []), line]);
    return [...bag.entries()];
  }, [lines]);

  /** Apply the ordering rule to a selection that has just grown or shrunk. */
  function settle(next: Set<string>, added: ParentPayLine[], removed: ParentPayLine[]) {
    if (!orderLock) return next;

    // Tick backward — everything falling due strictly earlier comes too.
    for (const line of added) {
      for (const row of lines) if (key(row) < key(line)) next.add(row.id);
    }
    /* Untick forward. Leaving a later instalment ticked once its earlier one is
       gone would leave a selection the server is about to refuse, and the
       parent would have to work out which box caused it. */
    for (const line of removed) {
      for (const row of lines) if (key(row) > key(line)) next.delete(row.id);
    }
    return next;
  }

  function toggle(line: ParentPayLine) {
    setPicked((held) => {
      const next = new Set(held);
      const on = next.has(line.id);
      if (on) next.delete(line.id);
      else next.add(line.id);
      return settle(next, on ? [] : [line], on ? [line] : []);
    });
  }

  /**
   * What tapping a head will ACTUALLY select, and what that comes to.
   *
   * The head's own total and the head's consequence are not the same figure
   * under an order lock: Aadhya Sharma's Examination Fee is ₹2,000, and tapping
   * it takes ₹16,500 because its last instalment falls after every other unpaid
   * line in the year. A button reading ₹2,000 that charges ₹16,500 is the exact
   * shape of mistake this screen keeps having to undo, so the caption says the
   * larger number whenever the two differ.
   */
  function reachOf(rows: ParentPayLine[]) {
    const last = rows.reduce((held, row) => (key(row) > held ? key(row) : held), '');
    const reached = orderLock ? lines.filter((row) => key(row) < last) : [];
    const ids = new Set([...rows, ...reached].map((row) => row.id));
    const total =
      Math.round(
        lines.filter((row) => ids.has(row.id)).reduce((sum, row) => sum + row.amount, 0) * 100,
      ) / 100;
    return { count: ids.size, total };
  }

  /** The whole head, from its label. Off if every line of it is already on. */
  function toggleHead(rows: ParentPayLine[]) {
    setPicked((held) => {
      const next = new Set(held);
      const allOn = rows.every((row) => next.has(row.id));
      for (const row of rows) {
        if (allOn) next.delete(row.id);
        else next.add(row.id);
      }
      return settle(next, allOn ? [] : rows, allOn ? rows : []);
    });
  }

  const total =
    Math.round(
      lines.filter((line) => picked.has(line.id)).reduce((sum, line) => sum + line.amount, 0) * 100,
    ) / 100;

  /**
   * Everything the school is asking for right now — the one-tap most families
   * want.
   *
   * The band above this panel used to offer it as "Pay ₹5,600 now", and that
   * button is suppressed wherever this picker is drawn, because three pay
   * controls quoting three different figures on one screen is how a parent
   * ends up charged an amount they did not choose. Taking the button away
   * without putting the ACTION somewhere would have made the common case —
   * pay what is due, change nothing — the slowest thing on the page.
   *
   * Ticking rather than paying: it fills the selection and the sticky bar
   * below states the result, so the figure is still read before anything is
   * charged. `isDue` is the card's own flag, so this cannot disagree with the
   * band's figure.
   */
  const dueLines = lines.filter((line) => line.isDue);
  const dueTotal =
    Math.round(dueLines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;
  const allDuePicked = dueLines.length > 0 && dueLines.every((line) => picked.has(line.id));

  function pickEverythingDue() {
    setPicked((held) => {
      if (allDuePicked) return new Set<string>();
      const next = new Set(held);
      for (const line of dueLines) next.add(line.id);
      return settle(next, dueLines, []);
    });
  }

  async function pay() {
    setPending(true);
    const raised = toastResult(await payMyChildsFees(studentId, 'pick', [...picked]));
    if (!raised) {
      // The refusal has been shown — the school switched picking off, or the
      // ordering rule names the instalments to add. The page stays as it is,
      // which is honest: no order was raised.
      setPending(false);
      return;
    }
    // Left pending deliberately: the page is on its way out, and a button that
    // springs back invites a second tap and a second order.
    window.location.assign(`/pay/${raised.orderId}`);
  }

  /**
   * One tickable line.
   *
   * A label wrapping a NATIVE checkbox, never a Radix one: a Radix checkbox
   * inside its own label loops the two click handlers and hangs the page, which
   * on this screen would be a family unable to pay.
   */
  function Row({ line, lead }: { line: ParentPayLine; lead: 'head' | 'instalment' }) {
    const on = picked.has(line.id);
    return (
      <li>
        <label
          className={cn(
            'flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors',
            on ? 'bg-primary-subtle' : 'hover:bg-accent/50',
          )}
        >
          <input
            type="checkbox"
            checked={on}
            onChange={() => toggle(line)}
            disabled={pending}
            className="size-5 shrink-0 accent-primary"
          />
          <span className="min-w-0 flex-1">
            {/* Whichever half the view is NOT grouped by leads the row, so the
                line never repeats the heading above it. */}
            <span className="block text-sm font-semibold">
              {lead === 'head' ? line.head : line.name}
            </span>
            <span className="block text-xs text-muted-foreground">
              {lead === 'head' ? line.name : line.head}
              {line.dueOn ? ` · by ${formatDate(line.dueOn)}` : ' · to pay now'}
              {line.isDue ? '' : ' · not due yet'}
              {line.discount > 0 ? ` · concession −${formatCurrency(line.discount)}` : ''}
            </span>
          </span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">
            {formatCurrency(line.amount)}
          </span>
        </label>
      </li>
    );
  }

  return (
    <div className="space-y-3">
      {/* The whole of what is due, in one tap, before any of the choosing.
          Most families want exactly this and should not have to assemble it
          from tick boxes. */}
      {dueLines.length > 0 && dueLines.length < lines.length && (
        <button
          type="button"
          onClick={pickEverythingDue}
          aria-pressed={allDuePicked}
          disabled={pending}
          className={cn(
            'flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border px-4 py-2.5 text-left transition-colors',
            allDuePicked ? 'border-primary bg-primary-subtle' : 'hover:bg-accent/50',
          )}
        >
          <span className="min-w-0 flex-1 basis-40 text-sm font-semibold">
            {allDuePicked ? 'Clear what I have chosen' : 'Choose everything due now'}
          </span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">
            {formatCurrency(dueTotal)}
          </span>
        </button>
      )}

      {/* The two views. Only drawn where there is more than one head — with a
          single fee type the two orders are the same list and the control
          would be a choice that changes nothing. */}
      {byHead.length > 1 && (
        /* A segmented control, not two loose pills: the two views are one
           choice with two states, and a pair of separate buttons reads as two
           unrelated actions — which on a payment screen is the reading that
           gets something tapped by mistake. */
        <div className="inline-flex rounded-full border bg-muted/50 p-1">
          {(
            [
              ['date', 'By due date'],
              ['head', 'By fee type'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setView(value)}
              aria-pressed={view === value}
              className={cn(
                'rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                view === value
                  ? 'bg-card text-foreground shadow-[var(--card-shadow)]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {view === 'date' ? (
        <ul className="divide-y rounded-lg border">
          {lines.map((line) => (
            <Row key={line.id} line={line} lead="head" />
          ))}
        </ul>
      ) : (
        <div className="space-y-3">
          {byHead.map(([head, rows]) => {
            const allOn = rows.every((row) => picked.has(row.id));
            const total =
              Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
            const reach = reachOf(rows);
            const pullsOthers = reach.total > total + 0.005;

            return (
              <div key={head} className="overflow-hidden rounded-lg border">
                {/* The head's own label IS the control — tapping it takes the
                    whole fee type. A button rather than a checkbox in a label,
                    because it governs the rows beneath it rather than a value
                    of its own, and `aria-pressed` is what says so. */}
                <button
                  type="button"
                  onClick={() => toggleHead(rows)}
                  aria-pressed={allOn}
                  disabled={pending}
                  className={cn(
                    'flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-left transition-colors',
                    allOn ? 'bg-primary-subtle' : 'bg-muted/50 hover:bg-accent/60',
                  )}
                >
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="block text-sm font-semibold">{head}</span>
                    <span className="block text-xs text-muted-foreground">
                      {allOn
                        ? 'Tap to remove this fee'
                        : pullsOthers
                          ? `This fee is ${formatCurrency(total)}. Paying it also pays everything due before it.`
                          : `Tap to pay all ${rows.length} unpaid instalment${rows.length === 1 ? '' : 's'}`}
                    </span>
                  </span>
                  {/*
                    The figure the TAP will charge, not the head's own total.

                    These are the same number until the school's ordering rule
                    bites, and when it does they are wildly different: on the
                    demo tenant the Breakage head is ₹2,000 and tapping it takes
                    ₹9,550, because its last instalment falls after every other
                    unpaid line on the card. A bold, right-aligned ₹2,000 beside
                    a control that charges ₹9,550 is the exact shape of mistake
                    this screen keeps having to undo — a reader takes the figure
                    next to a button as the button's price, and the explanation
                    underneath is read second if at all.

                    So the amount is the consequence and the caption carries the
                    head's own total instead. Where no ordering rule applies the
                    two are equal and nothing changes.
                  */}
                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                    {formatCurrency(pullsOthers ? reach.total : total)}
                  </span>
                </button>
                <ul className="divide-y border-t">
                  {rows.map((line) => (
                    <Row key={line.id} line={line} lead="instalment" />
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {orderLock && (
        <p className="text-xs text-muted-foreground">
          This school asks for older instalments first, so choosing one also chooses everything due
          before it.
        </p>
      )}

      {/*
        The running total, pinned to the bottom of the screen.

        It used to sit at the foot of the list, which on a phone is below the
        fold of a twelve-instalment card — so a parent ticked a fee type, looked
        up for confirmation, and the nearest figure was the band's "Pay ₹5,600
        now", which is not their selection at all. The one number that answers
        "what will this charge me" was the one number not on screen while they
        were choosing.

        `sticky bottom-0` rather than `fixed`: it belongs to the picker, so it
        stops at the end of the list instead of floating over the pages below.
        The negative margins and padding let it span the panel's full width
        while its contents stay on the panel's own gutter.
      */}
      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t bg-card/95 px-4 py-3 backdrop-blur-sm">
        <p className="text-sm">
          <span className="text-muted-foreground">You have chosen </span>
          <span className="font-semibold tabular-nums">{formatCurrency(total)}</span>
          <span className="text-muted-foreground">
            {` · ${picked.size} of ${lines.length} instalment${lines.length === 1 ? '' : 's'}`}
          </span>
        </p>
        <Button
          onClick={() => void pay()}
          disabled={pending || picked.size === 0}
          className="w-full sm:w-auto"
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <CreditCard className="size-4" aria-hidden />
          )}
          {pending
            ? 'Opening payment page…'
            : picked.size === 0
              ? 'Choose what to pay'
              : `Pay ${formatCurrency(total)}`}
        </Button>
      </div>
    </div>
  );
}
