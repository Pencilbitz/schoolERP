'use client';

import { FeeHelp } from '@/features/fees/ui/fee-help';
import { ChevronDown, Copy, IndianRupee, Lock, TriangleAlert } from '@/components/icon-set';
import Link from 'next/link';
import { Fragment, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  setStructureItemActive,
  setStructureItemInstallments,
} from '@/features/fees/actions';
import { describeCollection, isLocked } from '@/features/fees/collection-lock';
import { FEE_NATURE_LABELS } from '@/features/fees/schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { GridRow } from '@/features/fees/structure-data';

import { FEE_TILE, displayFeeColour, tileInitials } from './colour';

export interface ScheduleOption {
  id: string;
  name: string;
  installments: { id: string; name: string; due_start_date: string; due_end_date: string }[];
}


/**
 * Class × category, one row per head.
 *
 * A table, not cards. The reader's question is "which heads are on, and what do
 * they add up to" — a column of amounts answers it and a grid of tiles does
 * not. The row expands in place rather than opening a page, because pricing one
 * head is a thing you do to six of them in a row and a round trip between each
 * would make that unbearable.
 *
 * ── The two things the table used to leave unsaid ──────────────────────────
 * It footed nothing. A price list whose whole purpose is an annual figure made
 * the reader add up twenty rows in their head to find it, so the total is now
 * ruled across the bottom where a ledger keeps it.
 *
 * And an unpriced head read `₹0.00`, which is a price — a perfectly legible
 * claim that this class is charged nothing for tuition. A head switched on and
 * never priced is the one mistake this screen can produce silently, so it is
 * now the loudest thing in its row.
 *
 * ── And the one it could only whisper ──────────────────────────────────────
 * WHEN the money falls due. Every amount on this screen is stored against an
 * instalment, and the table showed only their sum with the breakdown folded
 * into an expander — so "what does a family owe in Term 1" meant opening six
 * rows one at a time and adding the first column by hand. That is the question
 * a fee structure is printed to answer, and it is a column now: the plan most
 * of these heads are on is ruled across the top, each row prints its figure per
 * instalment, and the foot totals each one. A head on a different plan is not
 * forced into somebody else's columns — it says which plan it is on and keeps
 * its total, because pretending Term 1 means the same thing on two schedules is
 * how a wrong figure gets read as a right one.
 */
export function StructureGrid({
  classId,
  categoryId,
  rows,
  schedules,
  canEdit,
}: {
  classId: string;
  categoryId: string;
  rows: GridRow[];
  schedules: ScheduleOption[];
  canEdit: boolean;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [pricing, setPricing] = useState<GridRow | null>(null);
  const [pending, startTransition] = useTransition();

  const charged = rows.filter((row) => row.item?.is_active);
  const perAnnum = charged.reduce(
    (total, row) => total + (row.item?.installmentTotal ?? 0),
    0,
  );
  // Switched on and worth nothing: the rows a bill will quietly skip.
  const unpriced = charged.filter(
    (row) => (row.item?.installmentTotal ?? 0) === 0,
  );

  /**
   * Which plan's instalments rule the columns.
   *
   * The one most of the charged heads are actually on, not the first in the
   * list: a session usually keeps a term plan for tuition and a one-shot plan
   * for admission, and columns headed by the plan a single head uses would put
   * five heads in the "other plan" gutter to spare one.
   */
  const usage = new Map<string, number>();
  for (const row of charged) {
    const id = row.item?.schedule_id;
    if (id && (row.item?.installmentCount ?? 0) > 0) usage.set(id, (usage.get(id) ?? 0) + 1);
  }
  const planId = [...usage.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const plan = schedules.find((option) => option.id === planId) ?? null;
  const terms = plan?.installments ?? [];

  /**
   * Instalment columns by default, unless there are too many to read.
   *
   * A term plan is three or four columns and fits beside the names; a monthly
   * plan is twelve, and opening on a table that must be scrolled sideways
   * before the total is visible answers a question nobody asked yet. Either way
   * the switch is there, and it is a switch rather than a URL parameter because
   * it changes nothing about what the screen means.
   */
  const [spread, setSpread] = useState(terms.length > 1 && terms.length <= 6);
  const showTerms = spread && terms.length > 0;

  // Heads priced on some OTHER plan — they cannot fill these columns, and
  // saying how many keeps the foot's per-instalment totals honest.
  const strays = charged.filter(
    (row) =>
      (row.item?.installmentCount ?? 0) > 0 && row.item?.schedule_id !== planId,
  );

  const termTotals = terms.map((installment) =>
    charged.reduce(
      (total, row) =>
        row.item?.schedule_id === planId ? total + (row.item?.prices[installment.id] ?? 0) : total,
      0,
    ),
  );

  function toggle(row: GridRow, next: boolean) {
    startTransition(async () => {
      toastResult(
        await setStructureItemActive(classId, categoryId, row.feeType.id, next),
        `${row.feeType.name} ${next ? 'switched on' : 'switched off'}.`,
      );
    });
  }

  /**
   * The rows that have stopped being settings.
   *
   * Announced above the table as well as marked on each row, because the reader
   * arrives at this screen intending to change a price and the answer to "can
   * I" should not be four rows down. Named rather than counted, for the same
   * reason the unpriced warning names them: "3 heads are locked" makes somebody
   * compare two lists of twenty by eye.
   */
  const settled = rows.filter((row) => isLocked(row.collected));

  /** How many columns a full-width row has to span, whichever view is on. */
  const span = 4 + (showTerms ? terms.length : 1);

  return (
    <>
      {settled.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-card border border-info/50 bg-info-subtle/60 px-4 py-3.5">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-info/15 text-info-strong"
            aria-hidden
          >
            <Lock className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-sm font-semibold text-info-strong">
              {settled.length === 1
                ? `One head here has already been collected — ${settled[0].feeType.name}`
                : `${formatNumber(settled.length)} heads here have already been collected — ${settled.map((row) => row.feeType.name).join(', ')}`}
            </p>
            <p className="text-sm text-info-strong/85">
              {settled.length === 1 ? 'Its price is' : 'Their prices are'} fixed for this session,
              so that what those families were told they owed still matches what they paid. Every
              other head on this list is still open to edit — and cancelling a receipt releases
              what it was holding, so a payment taken in error is undone at the counter rather
              than here.
            </p>
          </div>
        </div>
      )}

      {unpriced.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-card border border-warning/50 bg-warning-subtle px-4 py-3.5">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/20 text-warning-strong"
            aria-hidden
          >
            <TriangleAlert className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-sm font-semibold text-warning-strong">
              {unpriced.length === 1
                ? `One head is switched on but not priced — ${unpriced[0].feeType.name}`
                : `${formatNumber(unpriced.length)} heads are switched on but not priced — ${unpriced.map((row) => row.feeType.name).join(', ')}`}
            </p>
            <p className="text-sm text-warning-strong/85">
              {unpriced.length === 1 ? 'It adds' : 'They add'} nothing to the bill until{' '}
              {unpriced.length === 1 ? 'an amount is' : 'amounts are'} set, and the row will keep
              reading as charged until then.
            </p>
          </div>
        </div>
      )}

      {/* Ruled like the rest of the fee module: a caption strip in small
          uppercase rather than a table head in body type, and figures right
          under figures. A price list IS a ledger page — see
          `@/features/fees/ui/ledger.tsx`. */}
      <div className="overflow-hidden rounded-card border border-border">
        {/* The head band states what the columns are about to show and offers
            the only control that changes it. Inside the frame rather than above
            it, so the switch travels with the table it governs. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">
              {showTerms ? `Priced across ${plan?.name}` : 'Annual price'}
            </p>
            <p className="text-xs text-muted-foreground">
              {terms.length === 0
                ? 'Nothing here is priced against a plan yet'
                : showTerms
                  ? `${formatNumber(terms.length)} instalments — the foot totals what falls due in each`
                  : `Totals only. ${plan ? `Switch to ${plan.name} to see when each falls due` : ''}`}
            </p>
          </div>

          <FeeHelp iconOnly title="How fee amounts are shown">
            Total shows the annual charge for each fee type. By instalment shows how the total
            is split across the payment plan.
          </FeeHelp>
          {terms.length > 1 && (
            <div
              className="flex shrink-0 gap-1 rounded-full border border-border bg-muted/40 p-1"
              role="group"
              aria-label="How amounts are shown"
            >
              <button
                type="button"
                onClick={() => setSpread(false)}
                aria-pressed={!showTerms}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  showTerms
                    ? 'text-muted-foreground hover:text-foreground'
                    : 'bg-card text-foreground shadow-[var(--card-shadow)]',
                )}
              >
                Total
              </button>
              <button
                type="button"
                onClick={() => setSpread(true)}
                aria-pressed={showTerms}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  showTerms
                    ? 'bg-card text-foreground shadow-[var(--card-shadow)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                By instalment
              </button>
            </div>
          )}
        </div>

        {/* Scrolls sideways rather than crushing the amount column on a phone —
            a price you cannot read is worse than a price you have to scroll to. */}
        <div className="overflow-x-auto">
          <table className={cn('w-full text-sm', showTerms ? 'min-w-[52rem]' : 'min-w-[34rem]')}>
            <thead className="border-b border-border bg-surface/60">
              <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:align-bottom [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
                <th className="min-w-[12rem]">Fee type</th>
                <th className="w-24">Charged</th>
                {showTerms ? (
                  terms.map((installment) => (
                    <th key={installment.id} className="min-w-[7.5rem] text-right">
                      <span className="block truncate normal-case">{installment.name}</span>
                      {/* The dates are what make a column name mean something:
                          "Term 2" is a label somebody chose, and a reader
                          checking a due date should not have to open a second
                          screen to learn which months it covers. */}
                      <span className="block truncate text-[0.65rem] font-normal tracking-normal text-muted-foreground normal-case">
                        {formatDate(installment.due_start_date)}
                      </span>
                    </th>
                  ))
                ) : (
                  <th className="hidden w-32 text-right sm:table-cell">Instalments</th>
                )}
                <th className="w-36 text-right">{showTerms ? 'Per annum' : 'Amount'}</th>
                <th className="w-12">
                  <span className="sr-only">Expand</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row) => {
                const open = openId === row.feeType.id;
                const on = row.item?.is_active ?? false;
                // Instalments are the only price. A yearly `amount` with none
                // beneath it bills nothing, so it is not shown as a figure.
                const total = row.item?.installmentTotal ?? 0;
                const count = row.item?.installmentCount ?? 0;
                const locked = isLocked(row.collected);
                // A locked row cannot be priced, so "switched on and worth
                // nothing" is not a thing anybody here can fix — and flagging
                // it as an error the reader has no move against is noise.
                const missing = on && total === 0 && !locked;
                const onPlan = row.item?.schedule_id === planId && count > 0;
                const stray = !onPlan && count > 0;
                const strayPlan = stray
                  ? schedules.find((option) => option.id === row.item?.schedule_id)
                  : null;

                return (
                  <Fragment key={row.feeType.id}>
                    <tr className={cn(open && 'bg-accent/30', missing && 'bg-warning-subtle/40')}>
                      <td className="px-4 py-3">
                        {/* The name is the second way to open a row. Aiming at a
                            32px chevron to read a head's instalments is a worse
                            target than the words you were already reading. */}
                        <button
                          type="button"
                          onClick={() => setOpenId(open ? null : row.feeType.id)}
                          aria-expanded={open}
                          className="flex w-full items-center gap-3 rounded-sm text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <span
                            className={cn(
                              'flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                              /* Derived from the name when the record still
                                 carries the column default, exactly as the two
                                 screens above this one do — otherwise the same
                                 head is two colours one click apart. */
                              FEE_TILE[displayFeeColour(row.feeType.colour, row.feeType.name)] ??
                                FEE_TILE.sky,
                              !on && 'opacity-55',
                            )}
                            aria-hidden
                          >
                            {tileInitials(row.feeType.code, row.feeType.name)}
                          </span>
                          <span className="min-w-0">
                            <span className={cn('block truncate font-medium', !on && 'text-muted-foreground')}>
                              {row.feeType.name}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {FEE_NATURE_LABELS[row.feeType.nature]}
                              {/* On the row, not only in the banner. Somebody
                                  scanning for the head they came to change
                                  reads down this column, and a disabled switch
                                  two cells away says "no" without saying why. */}
                              {locked && (
                                <span className="ml-1.5 inline-flex items-center gap-1 align-middle text-info-strong">
                                  <Lock className="size-3" aria-hidden />
                                  Collected
                                </span>
                              )}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-2">
                          <Switch
                            checked={on}
                            /* Switching a collected head off would take it off
                               the bill it was already paid on. The server
                               refuses it either way; disabling here is what
                               stops the reader finding that out by trying. */
                            disabled={!canEdit || pending || locked}
                            onCheckedChange={(next) => toggle(row, next)}
                            aria-label={`${row.feeType.name} status`}
                          />
                          {/* The switch alone says on or off by position, which
                              is a thing you learn by comparing it to its
                              neighbours. The word does not need comparing. */}
                          <span className="text-xs text-muted-foreground">{on ? 'Yes' : 'No'}</span>
                        </span>
                      </td>

                      {showTerms ? (
                        onPlan ? (
                          terms.map((installment) => {
                            const amount = row.item?.prices[installment.id];
                            return (
                              <td
                                key={installment.id}
                                className="px-4 py-3 text-right tabular-nums"
                              >
                                {amount === undefined ? (
                                  /* Not charged in this instalment is a
                                     decision, not a gap — a zero here would
                                     claim somebody priced it at nothing. */
                                  <span className="text-muted-foreground/45">—</span>
                                ) : (
                                  <span className="font-medium">{formatCurrency(amount)}</span>
                                )}
                              </td>
                            );
                          })
                        ) : (
                          /* One sentence across the columns rather than a line
                             of dashes that reads as "charged nothing all year"
                             for a head that is fully priced on another plan. */
                          <td
                            colSpan={terms.length}
                            className="px-4 py-3 text-right text-xs text-muted-foreground"
                          >
                            {stray
                              ? `On ${strayPlan?.name ?? 'another plan'} — ${formatNumber(count)} ${count === 1 ? 'instalment' : 'instalments'}`
                              : missing
                                ? 'No instalment priced'
                                : on
                                  ? 'Not on a plan'
                                  : 'Not charged'}
                          </td>
                        )
                      ) : (
                        <td className="hidden px-4 py-3 text-right tabular-nums sm:table-cell">
                          {count === 0 ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            formatNumber(count)
                          )}
                        </td>
                      )}

                      <td className="px-4 py-3 text-right font-medium tabular-nums">
                        {missing ? (
                          <span className="font-semibold text-warning-strong">Not priced</span>
                        ) : total === 0 ? (
                          <span className="font-normal text-muted-foreground">—</span>
                        ) : (
                          <span className={cn(!on && 'font-normal text-muted-foreground')}>
                            {formatCurrency(total)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-expanded={open}
                          aria-label={`${open ? 'Collapse' : 'Expand'} ${row.feeType.name}`}
                          onClick={() => setOpenId(open ? null : row.feeType.id)}
                        >
                          <ChevronDown
                            className={cn('size-4 transition-transform', open && 'rotate-180')}
                            aria-hidden
                          />
                        </Button>
                      </td>
                    </tr>

                    {open && (
                      <tr>
                        <td colSpan={span} className="bg-accent/20 px-4 py-4">
                          <RowDetail
                            row={row}
                            schedules={schedules}
                            canEdit={canEdit && !locked}
                            onPrice={() => setPricing(row)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>

            {/* The figure the screen exists to produce. A price list that makes
                you add up its own rows is a worksheet, not a statement — and in
                the spread view each instalment is footed too, which is the
                answer to "what does a family owe in Term 1" that this table
                previously made somebody work out by hand. */}
            <tfoot className="border-t border-border bg-surface">
              <tr className="[&>td]:px-4 [&>td]:py-3">
                <td className="text-[0.65rem] font-semibold tracking-[0.1em] text-surface-foreground uppercase">
                  Total per annum
                </td>
                <td className="text-xs text-muted-foreground">
                  {formatNumber(charged.length)} of {formatNumber(rows.length)} on
                </td>
                {showTerms ? (
                  termTotals.map((amount, index) => (
                    <td
                      key={terms[index].id}
                      className="text-right text-sm font-semibold tabular-nums"
                    >
                      {amount === 0 ? (
                        <span className="font-normal text-muted-foreground">—</span>
                      ) : (
                        formatCurrency(amount)
                      )}
                    </td>
                  ))
                ) : (
                  <td className="hidden text-right text-xs text-muted-foreground sm:table-cell" />
                )}
                <td className="text-right text-base font-semibold tabular-nums">
                  {formatCurrency(perAnnum)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Said under the foot it qualifies. A column of instalment totals that
            silently excludes two heads is a figure somebody will quote. */}
        {showTerms && strays.length > 0 && (
          <p className="border-t border-border bg-surface/60 px-4 py-2.5 text-xs text-muted-foreground">
            {strays.length === 1
              ? `${strays[0].feeType.name} is priced on another plan, so it is outside these instalment totals — its ${formatCurrency(strays[0].item?.installmentTotal ?? 0)} is in the annual figure.`
              : `${formatNumber(strays.length)} heads are priced on other plans, so they are outside these instalment totals — their amounts are still in the annual figure.`}
          </p>
        )}
      </div>

      {pricing && (
        <InstallmentDialog
          key={pricing.feeType.id}
          row={pricing}
          classId={classId}
          categoryId={categoryId}
          schedules={schedules}
          onClose={() => setPricing(null)}
        />
      )}
    </>
  );
}

/**
 * What an expanded row shows: the instalments this head is actually charged in.
 *
 * It used to show a large rupee glyph and one sentence counting them — "4
 * instalments priced, totalling ₹48,000" — which is the same fact the collapsed
 * row already gave in two columns. Everything needed to print the breakdown was
 * already on the client: the plans and their instalment names come down for the
 * dialog, and the per-instalment figures come down with the row. So the panel
 * now answers the question that made somebody expand it — WHICH instalments,
 * due when, at what — instead of restating the one that did not.
 */
function RowDetail({
  row,
  schedules,
  canEdit,
  onPrice,
}: {
  row: GridRow;
  schedules: ScheduleOption[];
  canEdit: boolean;
  onPrice: () => void;
}) {
  const item = row.item;
  const schedule = schedules.find((option) => option.id === item?.schedule_id);
  const priced = (schedule?.installments ?? []).filter(
    (installment) => item?.prices[installment.id] !== undefined,
  );
  const total = item?.installmentTotal ?? 0;

  return (
    <div className="space-y-3">
      {priced.length > 0 ? (
        <>
          <p className="text-xs text-muted-foreground">
            Charged in {formatNumber(priced.length)} of{' '}
            {formatNumber(schedule?.installments.length ?? priced.length)} instalments of{' '}
            <span className="font-medium text-foreground">{schedule?.name}</span>
          </p>

          <ul className="grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
            {priced.map((installment) => (
              <li key={installment.id} className="flex items-baseline justify-between gap-3 bg-card px-3.5 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{installment.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {formatDate(installment.due_start_date)} to {formatDate(installment.due_end_date)}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums">
                  {formatCurrency(item?.prices[installment.id] ?? 0)}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <IndianRupee className="size-4 shrink-0 text-muted-foreground/60" aria-hidden />
          {item?.is_active
            ? 'Switched on, but no instalments are priced — this head adds nothing to the bill.'
            : 'Not charged to this class in this category. Switch it on, then price its instalments.'}
        </p>
      )}

      {/* Said where the Edit button would have been, because its absence is
          otherwise indistinguishable from having no edit rights at all — and
          those two want completely different things done about them. */}
      {isLocked(row.collected) && (
        <p className="flex items-start gap-2 rounded-md border border-info/40 bg-info-subtle/50 px-3 py-2 text-xs leading-relaxed text-info-strong">
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            <strong className="font-semibold">
              Already collected — {describeCollection(row.collected)}.
            </strong>{' '}
            The price and the instalments above are what those families were billed, so they are
            fixed for this session. To charge a different figure now, raise an adhoc charge or a
            refund against the student; the bills already issued then stay true. If the payment
            itself was a mistake, cancel the receipt — only live receipts hold this, so the row
            unlocks itself.
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <span className="text-muted-foreground">Per annum </span>
          <span className="font-semibold tabular-nums">{formatCurrency(total)}</span>
        </p>
        {canEdit && (
          <Button type="button" size="sm" variant={priced.length === 0 ? 'default' : 'outline'} onClick={onPrice}>
            {priced.length === 0 ? 'Add instalments' : 'Edit instalments'}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Select Instalments.
 *
 * Three things this has to get right, all of them about not destroying work.
 *
 * It OPENS ON WHAT IS ALREADY THERE. A head priced last term reopens with its
 * plan chosen, its instalments ticked and its amounts filled in. Showing empty
 * boxes over existing prices invites the reader to retype what was already
 * correct, and a save would then replace real figures with whatever they had
 * time to re-enter — the worst kind of data loss, because it looks like work.
 *
 * The tick is separate from the amount. Which instalments a head is charged in
 * is one decision and what it costs in each is another; a school answers the
 * first for the whole plan, then goes back and fills the second. Making a blank
 * box mean "not charged" collapsed the two, so an instalment you had not got to
 * yet was indistinguishable from one you had deliberately excluded.
 *
 * And most amounts are the same in every instalment. Typing 12,000 four times
 * is four chances to typo, so one field fills them all — applied to what is
 * ticked, not to everything, because "all four instalments" and "the two we
 * charge in" are different sets.
 */
function InstallmentDialog({
  row,
  classId,
  categoryId,
  schedules,
  onClose,
}: {
  row: GridRow;
  classId: string;
  categoryId: string;
  schedules: ScheduleOption[];
  onClose: () => void;
}) {
  const existing = row.item?.prices ?? {};
  const [scheduleId, setScheduleId] = useState(row.item?.schedule_id ?? schedules[0]?.id ?? '');

  // Seeded from what is stored, so the dialog opens showing the truth.
  const [selected, setSelected] = useState<Set<string>>(new Set(Object.keys(existing)));
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(existing).map(([id, value]) => [id, String(value)])),
  );
  const [bulk, setBulk] = useState('');
  const [pending, startTransition] = useTransition();

  const schedule = schedules.find((option) => option.id === scheduleId);
  const installments = schedule?.installments ?? [];
  const allOn = installments.length > 0 && installments.every((row) => selected.has(row.id));

  const total = installments.reduce(
    (sum, item) => (selected.has(item.id) ? sum + (Number(amounts[item.id]) || 0) : sum),
    0,
  );
  const blank = installments.filter(
    (item) => selected.has(item.id) && !(Number(amounts[item.id]) > 0),
  );

  function toggle(id: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      // The amount is kept when a row is unticked, so a mis-click costs nothing
      // to undo — only the tick decides what gets saved.
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function applyToAll() {
    if (bulk.trim() === '') return;
    setAmounts((previous) => {
      const next = { ...previous };
      for (const item of installments) if (selected.has(item.id)) next[item.id] = bulk.trim();
      return next;
    });
  }

  function save() {
    const prices = installments
      .filter((item) => selected.has(item.id))
      .map((item) => ({ installment_id: item.id, amount: Number(amounts[item.id]) || 0 }));

    startTransition(async () => {
      const result = await setStructureItemInstallments(
        classId,
        categoryId,
        row.feeType.id,
        scheduleId,
        prices,
      );
      // Checked on `ok`, not on what `toastResult` hands back: it returns the
      // action's data, and an action that legitimately resolves to null would
      // then read as a failure. This repo has made that mistake once already.
      toastResult(result, 'Instalments saved.');
      if (result.ok) onClose();
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      {/* Capped and scrolled inside itself. A monthly plan is twelve priced rows
          plus a header and a footer, which on a laptop ran the dialog off both
          ends of the viewport and took Save with it — the one control the whole
          dialog exists to reach. The total is pinned outside the scroller so
          the figure you are building stays on screen while you type into row
          eleven. */}
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto_auto] sm:max-h-[85vh] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Select instalments</DialogTitle>
          <DialogDescription>
            {row.feeType.name} — tick the instalments this is charged in, then price them.
          </DialogDescription>
        </DialogHeader>

        {schedules.length === 0 ? (
          <div className="space-y-3 rounded-md border border-border bg-surface/60 px-4 py-8 text-center">
            <p className="text-sm text-muted-foreground">
              An amount is stored against an instalment, so this session needs a fee schedule
              before anything can be priced.
            </p>
            <Button asChild size="sm" variant="outline">
              <Link href="/fees/schedules">Create a fee schedule</Link>
            </Button>
          </div>
        ) : (
          <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
            <div className="space-y-2">
              <Label htmlFor="fee-schedule">Fee schedule</Label>
              <Select
                value={scheduleId}
                onValueChange={(next) => {
                  setScheduleId(next);
                  // Another plan's instalments are different rows entirely, so
                  // carrying ticks across would price instalments nobody chose.
                  setSelected(new Set());
                }}
              >
                <SelectTrigger id="fee-schedule">
                  <SelectValue placeholder="Pick a schedule" />
                </SelectTrigger>
                <SelectContent>
                  {schedules.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.name} — {formatNumber(option.installments.length)}{' '}
                      {option.installments.length === 1 ? 'instalment' : 'instalments'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {installments.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                This plan has no instalments yet, so there is nothing to price against it. Add its
                instalments under{' '}
                <Link href="/fees/schedules" className="underline">
                  fee schedules
                </Link>
                .
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-end justify-between gap-3 rounded-md border border-border bg-surface/60 px-3.5 py-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setSelected(allOn ? new Set() : new Set(installments.map((i) => i.id)))
                    }
                  >
                    {allOn ? 'Clear all' : 'Select all'}
                  </Button>

                  <div className="flex items-end gap-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bulk-amount" className="text-xs">
                        Same amount each
                      </Label>
                      <Input
                        id="bulk-amount"
                        type="number"
                        min={0}
                        inputMode="decimal"
                        placeholder="0.00"
                        className="w-32 text-right tabular-nums"
                        value={bulk}
                        onChange={(event) => setBulk(event.target.value)}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={applyToAll}
                      disabled={bulk.trim() === '' || selected.size === 0}
                    >
                      <Copy className="size-4" aria-hidden />
                      Apply to ticked
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  {installments.map((installment) => {
                    const on = selected.has(installment.id);
                    return (
                      <div
                        key={installment.id}
                        className={cn(
                          'flex items-center gap-3 rounded-md border px-3.5 py-2.5 transition-colors',
                          on ? 'border-primary/45 bg-primary-subtle/40' : 'border-border',
                        )}
                      >
                        <Checkbox
                          checked={on}
                          onCheckedChange={() => toggle(installment.id)}
                          aria-label={`Charge in ${installment.name}`}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{installment.name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {formatDate(installment.due_start_date)} to{' '}
                            {formatDate(installment.due_end_date)}
                          </p>
                        </div>
                        <Input
                          type="number"
                          min={0}
                          inputMode="decimal"
                          placeholder="0.00"
                          disabled={!on}
                          aria-label={`Amount for ${installment.name}`}
                          className="w-36 text-right tabular-nums"
                          value={amounts[installment.id] ?? ''}
                          onChange={(event) =>
                            setAmounts((previous) => ({
                              ...previous,
                              [installment.id]: event.target.value,
                            }))
                          }
                        />
                      </div>
                    );
                  })}
                </div>

              </>
            )}
          </div>
        )}

        {schedules.length > 0 && installments.length > 0 && (
          <div className="space-y-1.5 border-t border-border pt-3">
            <p className="flex items-baseline justify-between text-sm">
              <span className="text-muted-foreground">
                {formatNumber(selected.size)} of {formatNumber(installments.length)} instalments —
                per annum
              </span>
              <span className="text-base font-semibold tabular-nums">{formatCurrency(total)}</span>
            </p>

            {/* Ticked and left blank saves a zero, which bills nothing and looks
                exactly like a priced row afterwards. Said before the save rather
                than discovered on a bill in April. */}
            {blank.length > 0 && (
              <p className="flex items-start gap-2 text-xs text-warning-strong">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>
                  {blank.length === 1
                    ? `${blank[0].name} is ticked with no amount, so it will save as zero.`
                    : `${formatNumber(blank.length)} ticked instalments have no amount, so they will save as zero.`}
                </span>
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={pending || !scheduleId}>
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
