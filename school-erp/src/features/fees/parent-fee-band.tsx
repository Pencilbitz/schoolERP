import { CheckCircle2, TriangleAlert, Wallet } from '@/components/icons';
import { Meter } from '@/components/shared/board-atoms';
import { ParentPayButton } from '@/features/fees/parent-pay-button';
import type { ParentFeeStanding } from '@/features/fees/parent-fee-sections';
import { dueSentence } from '@/features/fees/parent-fee-chrome';
import { formatDate, formatRupees } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The answer band — one figure, one sentence, and the way to pay it.
 *
 * ── Why it is a component now ──────────────────────────────────────────────
 * It was the top of `/parent/fees` when that was one route. The fees area is
 * now an options menu and five pages, and exactly two of them have to lead
 * with this: the MENU, because a family arriving at a list of options still
 * came to find out how much they owe and must not have to pick an option to
 * learn it — and `/parent/fees/pay`, because the page that takes money has to
 * state the amount before it offers a button.
 *
 * Two copies of it would be two copies of the four degraded sentences below,
 * which are the part most easily got wrong and the part that matters most.
 *
 * ── The figure, and which book it comes from ───────────────────────────────
 * `standing.toPay` is the CARD's year total where there is one, falling back
 * to the open challans only when the card has nothing. Leading with the
 * challan total once showed ₹1,200 over a button that would charge ₹28,550.
 * See `feeStanding`, which is where that decision is made and tested.
 *
 * ── The four things that are NOT a pay button ──────────────────────────────
 * A family can owe money and still have nowhere here to pay it, in four
 * different ways, and each gets its own sentence rather than a dead button:
 * the school's record says it is already settled; the bill was raised at the
 * office and no gateway order can be built for it; the portal is parked on
 * another academic year; or the school takes no money online at all. Saying
 * which is the entire value of this band in its degraded states.
 */
export function ParentFeeBand({
  standing,
  childId,
  childFirstName,
  /** The card's own totals, for the strip. Null when the school priced nothing. */
  cardTotals,
  /** The instalment plan, when there is a card. Drives the two pay buttons. */
  plan,
  canPayOnline,
  isReadOnlyYear,
  today,
  officeOnlyDue = 0,
  showPayControls = true,
}: {
  standing: ParentFeeStanding;
  childId: string;
  childFirstName: string;
  cardTotals: {
    payable: number;
    paid: number;
    due: number;
    /**
     * The fine running on the card today, which is NOT inside `due` and is not
     * in anything the buttons below charge — see `ParentCardLine.lateFee`. The
     * band states it so a family is not charged the year, receipted, and left
     * owing a penalty nobody mentioned.
     */
    lateFee: number;
  } | null;
  plan: { all: { amount: number }; due: { amount: number }; overdue: number; nextDueOn: string | null } | null;
  canPayOnline: boolean;
  isReadOnlyYear: boolean;
  today: string;
  /**
   * What is owed on heads the school collects at the office only.
   *
   * Outside `plan` and outside every figure the buttons quote, because
   * `payable_online` is off on those heads and `raisePaymentOrder` refuses
   * them. It is stated here because the alternative is this band printing
   * "All paid" over a card carrying ₹8,000 — the plan would be empty and the
   * money would be real. See `ParentFeeCardView.officeOnlyDue`.
   *
   * NOT `standing.officeOnly`, which the two words would suggest: that one
   * means "an open challan with no fee record behind it", a demand the office
   * raised by hand. This one means "heads the school keeps off the gateway".
   * Both end in "pay at the office" and they arrive by different routes.
   */
  officeOnlyDue?: number;
  /**
   * Whether this band carries the pay buttons, or only states the figure.
   *
   * It carries them on the fees MENU, where it is the only way to pay. It must
   * not on `/parent/fees/pay` whenever the picker is drawn below it, because
   * then the screen has three pay controls showing three different amounts:
   * "Pay ₹5,600 now", "Pay the whole year — ₹9,550", and the picker's own
   * total for whatever has been ticked. A parent who scrolls down, chooses a
   * fee type and glances back up reads ₹5,600 — a figure that has nothing to
   * do with their selection — on the biggest, greenest button on the page.
   *
   * So where a family may choose, the choice is the only way to pay and the
   * band states the position instead.
   */
  showPayControls?: boolean;
}) {
  const { owing, toPay, dueNow, late, settledButBilled, officeOnly } = standing;
  /* Money the family owes with no control here that can take it. It makes the
     band an owing one even when the plan is empty — a green "All paid" over an
     unpaid head is the one thing this band must never say. */
  const atOffice = officeOnlyDue;

  const band = owing || atOffice > 0
    ? late
      ? {
          crown: 'from-destructive via-destructive/60 to-destructive/5',
          wash: 'from-destructive-subtle/70',
          chip: 'bg-destructive-subtle text-destructive',
          icon: TriangleAlert,
        }
      : {
          crown: 'from-warning via-warning/60 to-warning/5',
          wash: 'from-warning-subtle/70',
          chip: 'bg-warning-subtle text-warning-strong',
          icon: Wallet,
        }
    : {
        crown: 'from-success via-success/60 to-success/5',
        wash: 'from-success-subtle/70',
        chip: 'bg-success-subtle text-success-strong',
        icon: CheckCircle2,
      };
  const BandIcon = band.icon;

  /** The one line under the big figure. Which book is speaking decides it. */
  const headline = !owing
    ? atOffice > 0
      ? 'Your school collects these fees at its office rather than online. Please pay them there.'
      : 'The school has not asked for any more money at the moment.'
    : settledButBilled
      ? `The school's own fee record shows nothing left to pay for ${childFirstName}. This bill may simply not have been closed yet.`
      : officeOnly
        ? dueSentence(standing.nextBillDate, today)
        : dueNow > 0
          ? standing.overdueCount > 0
            ? `${formatRupees(dueNow)} of this should already have been paid.`
            : `${formatRupees(dueNow)} of this is to be paid now.`
          : standing.nextDueOn
            ? `Nothing is due yet. The next payment is due on ${formatDate(standing.nextDueOn)}.`
            : 'This is the total for the year.';

  const hasCard = cardTotals !== null && cardTotals.payable > 0;

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card text-card-foreground shadow-[var(--card-shadow)]">
      <div className={cn('h-[3px] w-full bg-gradient-to-r', band.crown)} aria-hidden />

      <div className={cn('bg-gradient-to-br to-transparent p-5 sm:p-6', band.wash)}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-56 space-y-1.5">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <span
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-lg',
                  band.chip,
                )}
                aria-hidden
              >
                <BandIcon className="size-4" />
              </span>
              {owing ? 'To pay' : atOffice > 0 ? 'To pay at the office' : 'Nothing to pay right now'}
            </p>

            {/* Proportional figures, not `tabular-nums`: every digit gets the
                width of a zero in tabular, which is right in a column of
                receipts and wrong at 2.25rem, where "₹11,100" comes out
                looking hand-spaced. `formatRupees`, not `formatCurrency` —
                the ".00" on the largest type on the screen is three
                characters of noise, and on a 360px phone it is the three that
                push a six-figure amount into a second line. */}
            <p className="text-[2.25rem] leading-none font-bold tracking-tight [font-variant-numeric:proportional-nums] sm:text-[2.75rem]">
              {owing ? formatRupees(toPay) : atOffice > 0 ? formatRupees(atOffice) : 'All paid'}
            </p>

            <p className="text-sm text-muted-foreground">{headline}</p>

            {/* How far through the year's fees this family is. `tone="auto"`
                because this bar is COMPLETION — full is the success tone and
                short of it the warning one, which is what paying fees means.
                A bar ranks at a glance where two figures have to be divided
                first. */}
            {hasCard && (
              <div className="max-w-sm space-y-1.5 pt-1">
                <Meter done={cardTotals.paid} total={cardTotals.payable} />
                <p className="text-xs text-muted-foreground">
                  {`${formatRupees(cardTotals.paid)} of ${formatRupees(cardTotals.payable)} paid this year`}
                </p>
              </div>
            )}

            {/* Where there is something payable here AS WELL, the office part
                is said beside it: the figure above is what the buttons will
                charge, and a family that pays it is not square with the
                school. */}
            {owing && atOffice > 0 && (
              <p className="text-xs font-medium text-warning-strong">
                {`A further ${formatRupees(atOffice)} on this card is collected at the school office and cannot be paid online.`}
              </p>
            )}

            {/* The penalty, said before a family pays rather than after.
                Separate from the figure above because it is not in it: the
                buttons raise a gateway order from the fee lines, and a fine
                rides on a RECEIPT rather than on an allocation, so the online
                path cannot take it. A parent who knows about it can pay it at
                the office in the same trip; one who does not finds out when
                the next bill carries it. */}
            {cardTotals !== null && cardTotals.lateFee > 0 && (
              <p className="text-xs font-medium text-destructive">
                {`A late fee of ${formatRupees(cardTotals.lateFee)} has built up on the overdue instalments. It is not part of the amount above and is paid at the school office.`}
              </p>
            )}
          </div>

          {/* Beside the figure on a desktop, under it at full width on a
              phone. Two controls at most, and each says its own amount — a
              parent should never have to tap a payment button to find out what
              it will charge. */}
          {owing && showPayControls && (
            <div className="w-full shrink-0 space-y-2 sm:w-auto">
              {canPayOnline && plan ? (
                <>
                  {dueNow > 0 ? (
                    <div className="flex flex-col gap-2">
                      <ParentPayButton
                        studentId={childId}
                        scope="due"
                        label={`Pay ${formatRupees(dueNow)} now`}
                      />
                      {/* Only when there is genuinely more behind it. Two
                          buttons for one figure is a choice that is not a
                          choice, and on a phone it is the second thing a
                          hurried parent taps by mistake. */}
                      {plan.all.amount > dueNow && (
                        <ParentPayButton
                          studentId={childId}
                          scope="all"
                          variant="outline"
                          label={`Pay the whole year — ${formatRupees(plan.all.amount)}`}
                        />
                      )}
                    </div>
                  ) : (
                    <ParentPayButton
                      studentId={childId}
                      scope="all"
                      label={`Pay ${formatRupees(plan.all.amount)} for the year`}
                    />
                  )}
                  {/* Says what the next screen will do. */}
                  <p className="max-w-xs text-xs text-muted-foreground">
                    A safe payment page opens next. Nothing is taken from your account until you
                    press Pay there.
                  </p>
                </>
              ) : settledButBilled ? (
                <p className="max-w-xs text-xs text-muted-foreground">
                  Please check with the school office before paying this again — their fee record
                  already shows it as settled.
                </p>
              ) : officeOnly ? (
                <p className="max-w-xs text-xs text-muted-foreground">
                  This bill was raised at the school office and cannot be paid online. Please pay
                  it at the office.
                </p>
              ) : isReadOnlyYear ? (
                <p className="max-w-xs text-xs text-muted-foreground">
                  This is an earlier year. You can read it here, but payment is only for the year
                  the school is running now.
                </p>
              ) : (
                <p className="max-w-xs text-xs text-muted-foreground">
                  Please pay at the school office. Tell them your child&apos;s name and class.
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/*
        The facts the old stat tiles carried, as one quiet line.

        ── All three off ONE book ────────────────────────────────────────
        They used to be "Fees this year" from the card and "Paid so far" from
        the receipts, and on a real family that read ₹13,500 beside ₹28,550 —
        a child who had apparently paid twice what she was charged. Both were
        true and they answer different questions: the card is THIS year's
        price list, the receipts are every rupee ever taken on that record,
        including arrears carried in from a session she has been promoted out
        of. Side by side under captions that did not say so, they contradicted
        each other. So the strip is the card, all three cells, and the receipts
        keep their own total on their own page where the caption names them.

        Switched on whether the card has a PAYABLE, not on whether a card came
        back: `loadStudentFeeCard` returns a real object with zero totals for a
        school that has priced nothing, and branching on the object put three
        zeros under a child with two challans and two receipts.
      */}
      <dl
        className={cn(
          'grid divide-x border-t border-border text-center',
          hasCard ? 'grid-cols-3' : 'grid-cols-2',
        )}
      >
        {hasCard ? (
          <>
            <Cell label="Fees this year" value={formatRupees(cardTotals.payable)} />
            <Cell
              label="Paid this year"
              value={formatRupees(cardTotals.paid)}
              ink={cardTotals.paid > 0 ? 'text-success-strong' : undefined}
            />
            <Cell
              label="Still to pay"
              value={formatRupees(cardTotals.due)}
              ink={cardTotals.due > 0 ? 'text-destructive' : 'text-muted-foreground'}
            />
          </>
        ) : (
          <>
            <Cell
              label="Paid so far"
              value={formatRupees(standing.received)}
              ink={standing.received > 0 ? 'text-success-strong' : undefined}
            />
            <Cell label="Bills not paid" value={String(standing.openBillCount)} />
          </>
        )}
      </dl>
    </section>
  );
}

/**
 * One figure in the band's footing strip.
 *
 * Caption over figure, the figure in tabular numerals so the cells line up
 * across the row, and the ink carrying the verdict — green for money received,
 * red for money still wanted. Written once rather than three times because the
 * whole point of the strip is that the same figure is always in the same place
 * and looks the same, and three hand-written copies is how that stops being
 * true on the fourth edit.
 */
function Cell({ label, value, ink }: { label: string; value: string; ink?: string }) {
  return (
    <div className="px-3 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('text-[0.9375rem] font-semibold tabular-nums', ink)}>{value}</dd>
    </div>
  );
}
