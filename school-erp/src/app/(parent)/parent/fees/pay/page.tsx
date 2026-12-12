import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { ListChecks, TriangleAlert } from '@/components/icons';
import { ParentFeeBand } from '@/features/fees/parent-fee-band';
import { loadMyChildsFeeCard } from '@/features/fees/parent-fee-detail';
import { ParentFeePicker } from '@/features/fees/parent-fee-picker';
import {
  feeStanding,
  loadMyChildsBills,
  loadMyChildsReceiptRows,
  takesOnlinePayments,
} from '@/features/fees/parent-fee-sections';
import { PanelEmpty, PortalPanel } from '@/features/parents/portal-panel';
import { PreviewNotice } from '@/features/parents/portal-states';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage } from '@/lib/auth/parent-session';
import { schoolToday } from '@/lib/school-time';

export const metadata: Metadata = { title: 'Pay fees' };

/**
 * The page that takes money.
 *
 * ── Why it leads with the band and not the picker ──────────────────────────
 * The amount comes before the choice. A page headed "Pay fees" that opens on
 * a list of tick boxes asks a parent to start selecting before they have been
 * told what the total is.
 *
 * ── But only ONE thing on this page takes money ────────────────────────────
 * Where the picker is drawn the band states the position and offers no
 * buttons, because otherwise the screen carries three pay controls quoting
 * three different figures: "Pay ₹5,600 now", "Pay the whole year — ₹9,550",
 * and whatever the ticked boxes come to. A parent who scrolls down, chooses a
 * fee type and looks back up reads ₹5,600 on the biggest green button on the
 * page — a figure that has nothing to do with their choice.
 *
 * The common case is not lost with the button: the picker opens with "Choose
 * everything due now" against the same figure, and its running total is
 * pinned to the bottom of the screen while the choosing happens.
 *
 * ── Four ways to owe money and have nothing to tap ─────────────────────────
 * The band carries them all — settled-but-billed, office-only, a past year,
 * and a school that takes no money online — so this page does not repeat them.
 * The picker below is drawn only when all four of its own conditions hold, and
 * when they do not, the band has already explained why.
 *
 * ── The school decides whether picking exists at all ───────────────────────
 * `parent_choice` is a policy, not a feature: a school that bills by term does
 * not want a family paying Quarter 3 and leaving Quarter 1 open. Where it is
 * `due_only` this page says so in a sentence rather than leaving a gap where a
 * control a parent has heard about should be.
 *
 * ── `?student=` — the mobile app's hand-off, which this page used to ignore ─
 * The app's Pay button opens `<host>/parent/fees/pay?student=<studentId>` in an
 * external browser, and its own comment said the id was there "so a family with
 * several children lands on the right one". This page took no props at all: the
 * child came from the `parent_child` cookie, falling back to `children[0]`. So
 * a parent of three tapping Pay on the youngest met the elder's amount — and a
 * real gateway order against the elder's `students` row, which is the wrong
 * family ledger, not merely the wrong screen.
 *
 * The parameter is read now, and it is honoured by SWITCHING the portal rather
 * than by rendering one child inside a shell that names another: see
 * `pay/open/route.ts`, which this page hands the id to because only a route
 * handler may set the cookie the whole shell reads.
 *
 * `?child=` on the way back is the door reporting which child it switched to,
 * and it is checked here rather than trusted. If the portal is somehow still on
 * a different child, this page says so and draws no pay control — the one
 * outcome a payment hand-off must never have is a silent one.
 */
export default async function ParentFeePayPage({
  searchParams,
}: {
  searchParams: Promise<{
    /** The hand-off: which child the caller (the app) wants paid for. */
    student?: string | string[];
    /** Set by `pay/open`: the child it just switched to, for verification. */
    child?: string | string[];
    /** `unknown` when the hand-off named a child this login is not linked to. */
    handoff?: string | string[];
  }>;
}) {
  const session = await requireParentPage('parent_fees');
  const params = await searchParams;

  /* A repeated key arrives as an array — `?student=a&student=b`. One answer is
     wanted, so take the first rather than stringifying the lot into an id that
     matches nothing. */
  const first = (value: string | string[] | undefined) =>
    (Array.isArray(value) ? value[0] : value) ?? null;

  const wanted = first(params.student);
  const switchedTo = first(params.child);
  const handoffUnknown = first(params.handoff) === 'unknown';

  /*
    The hand-off, pushed through the door that can actually act on it.

    Only when it names somebody OTHER than the child already on screen, so the
    common case — the app and the browser agreed, or the door has just sent the
    browser back here — costs no extra round trip. The door strips `student`
    before returning, which is what stops this from looping.
  */
  if (wanted && wanted !== session.activeChild?.id) {
    redirect(`/parent/fees/pay/open?student=${encodeURIComponent(wanted)}`);
  }

  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Pay fees" description="Pay all your fees or pay in parts." />
        <PreviewNotice what="the payment page" />
      </>
    );
  }

  /*
    Did the hand-off actually land?

    `pay/open` reports the child it switched to, and this compares that against
    the child the session resolved — which can still differ, because the
    resolver narrows the child list by the active YEAR and recovers a missing
    selection by admission number. Rather than assume, this page checks, and
    where the two disagree it offers no way to pay at all: a parent who asked
    for one child and is shown another must be told, not charged.
  */
  const handoffMissed = switchedTo !== null && switchedTo !== child.id;

  // Whether the school takes payments online is asked alongside the money
  // rather than after it — one small read in this wave instead of a whole
  // round trip of its own. It is still only USED under the gates below.
  const [feeCard, bills, receipts, schoolTakesPayments] = await Promise.all([
    loadMyChildsFeeCard(child.id),
    loadMyChildsBills(child.id),
    loadMyChildsReceiptRows(child.id),
    session.isReadOnlyYear || handoffMissed ? false : takesOnlinePayments(session.schoolId),
  ]);

  const today = schoolToday();
  const plan = feeCard?.plan ?? null;

  const standing = feeStanding({
    yearDue: plan?.all.amount ?? 0,
    dueNow: plan?.due.amount ?? 0,
    overdueCount: plan?.overdue ?? 0,
    nextDueOn: plan?.nextDueOn ?? null,
    cardHeadCount: feeCard?.heads.length ?? 0,
    cardPayable: feeCard?.totals.payable ?? 0,
    bills,
    receipts,
    today,
  });

  /* Gated on the CARD's year figure, not the challan total — that is the
     figure an order can actually be raised for. And never off the current
     year: the order would be raised from THAT year's `students` row, and
     `payMyChildsFees` refuses it independently.

     Nor while a hand-off is unresolved: an order raised here would be raised
     for the child on screen, which is the one child we have just established
     the caller did not ask for. */
  const canPayOnline =
    standing.yearDue > 0 && !session.isReadOnlyYear && !handoffMissed && schoolTakesPayments;

  const canPick =
    canPayOnline && plan !== null && plan.choice === 'select' && plan.lines.length > 0;

  return (
    <>
      <PageHeader title="Pay fees" description="Pay all your fees or pay in parts." />

      {/*
        Both hand-off failures are said ABOVE the figure, because the figure is
        the thing in doubt. Each names the child this page is actually about —
        the band only names a child in two of its five sentences, and "whose
        ₹28,800 is this" is precisely the question a misdirected hand-off
        leaves open.
      */}
      {handoffMissed && (
        <PortalPanel
          tone="rose"
          icon={TriangleAlert}
          title="This is not the child the app asked for"
          hint="So nothing on this page will take a payment."
        >
          <PanelEmpty>
            {`The link opened from the app was for a different child, and this page is showing ${child.first_name}'s fees. Please pick the child you meant at the top of the screen, then pay from there.`}
          </PanelEmpty>
        </PortalPanel>
      )}

      {handoffUnknown && (
        <PortalPanel
          tone="amber"
          icon={TriangleAlert}
          title="Check whose fees these are"
          hint="The link named a child this login is not linked to."
        >
          <PanelEmpty>
            {`The child that link was for is not on the account signed in here — most often because the app is signed in as a different family member. This page is showing ${child.first_name}'s fees. Please check the name at the top of the screen before paying, or sign in here with the same account you use in the app.`}
          </PanelEmpty>
        </PortalPanel>
      )}

      <ParentFeeBand
        standing={standing}
        childId={child.id}
        childFirstName={child.first_name}
        cardTotals={feeCard?.totals ?? null}
        plan={plan}
        canPayOnline={canPayOnline}
        isReadOnlyYear={session.isReadOnlyYear}
        today={today}
        /* See the fees menu's copy of this: office-only heads are on the card
           and out of the plan, and the band is where that is said. */
        officeOnlyDue={feeCard?.officeOnlyDue ?? 0}
        /* The picker below is the pay control when there is one. Two green
           buttons quoting ₹5,600 and ₹9,550 above a list whose own total is a
           third figure is three answers to one question.

           And no control at all while a hand-off is unresolved: the band's
           degraded sentences explain four reasons a family cannot pay here,
           none of which is this one, so the panel above does the explaining. */
        showPayControls={!canPick && !handoffMissed}
      />

      {canPick ? (
        <PortalPanel
          tone="amber"
          icon={ListChecks}
          title="Choose what to pay"
          hint="Tick the fees you want to pay now. The total is at the bottom."
        >
          <ParentFeePicker
            studentId={child.id}
            lines={plan.lines}
            orderLock={plan.orderLock}
          />
        </PortalPanel>
      ) : (
        canPayOnline &&
        plan !== null &&
        plan.choice !== 'select' && (
          <PortalPanel
            tone="slate"
            icon={ListChecks}
            title="What you can pay"
            hint="Set by your school."
          >
            <PanelEmpty>
              Your school asks you to pay the full amount due. Use the buttons above to pay it.
            </PanelEmpty>
          </PortalPanel>
        )
      )}
    </>
  );
}
