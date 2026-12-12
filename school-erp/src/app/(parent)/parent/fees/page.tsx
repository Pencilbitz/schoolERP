import type { Metadata } from 'next';
import Link from 'next/link';

import {
  Archive,
  BadgeCheck,
  IndianRupee,
  ListChecks,
  MessageCircle,
  ReceiptText,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/states';
import { Wallet } from '@/components/icons';
import { loadMyChildsFeeCertificates } from '@/features/fees/parent-certificate-data';
import { ParentFeeBand } from '@/features/fees/parent-fee-band';
import { loadMyChildsFeeCard } from '@/features/fees/parent-fee-detail';
import { FeeOption } from '@/features/fees/parent-fee-menu';
import {
  feeStanding,
  loadMyChildsBills,
  loadMyChildsReceiptRows,
  takesOnlinePayments,
} from '@/features/fees/parent-fee-sections';
import { PreviewNotice } from '@/features/parents/portal-states';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage } from '@/lib/auth/parent-session';
import { schoolToday } from '@/lib/school-time';
import { formatRupees } from '@/lib/format';

export const metadata: Metadata = { title: 'Fees' };

/**
 * The family's fee desk — how much is owed, and the way to everything else.
 *
 * ── What this page used to be ──────────────────────────────────────────────
 * One route carrying eight panels: the answer band, the instalment picker, the
 * year's price list, the open bills, the receipts, the finished bills, the
 * gateway attempts and a help card. 7193px on a 390px phone, nearly nine
 * screens. Every panel answered a real question and that was the problem — a
 * parent who came to save a receipt scrolled past four other answers to reach
 * it, and the Download button they wanted sat 4251px down.
 *
 * So the panels are pages now and this is the way in. Five options, each its
 * own route, each loading only what it needs: four of the five never touch the
 * fee card, which is the forty-table read that made the old page slow.
 *
 * ── Why the menu is not the first thing on the menu page ───────────────────
 * The band is. A family arriving here still came to find out how much they owe
 * and by when, and making them choose an option to learn it would make this
 * page worse than the one it replaces at the only job both of them share. So:
 * the answer, then the ways on.
 *
 * ── Every option carries a figure ──────────────────────────────────────────
 * A menu of five nouns is a menu you have to open to use. The numbers come
 * from reads this page is already making for the band — the card, the bills
 * and the receipt rows — plus one small certificate read, so the captions cost
 * nothing beyond what the figure above them already cost.
 */
export default async function ParentFeesPage() {
  const session = await requireParentPage('parent_fees');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Fees" description="See fees due and what you have paid." />
        <PreviewNotice what="fees" />
      </>
    );
  }

  /*
   * Whether the school takes payments online is asked in the same wave as the
   * money, not after it. It only matters when something is due, which is not
   * known until the card arrives — but it is one small read, and asking it
   * afterwards cost every family a whole extra round trip on this page for
   * the sake of skipping that read for the families who owe nothing.
   */
  const [feeCard, bills, receipts, certificates, schoolTakesPayments] = await Promise.all([
    loadMyChildsFeeCard(child.id),
    loadMyChildsBills(child.id),
    loadMyChildsReceiptRows(child.id),
    loadMyChildsFeeCertificates(child.id),
    session.isReadOnlyYear ? false : takesOnlinePayments(session.schoolId),
  ]);

  const today = schoolToday();
  const plan = feeCard?.plan ?? null;
  const cardHeads = feeCard?.heads ?? [];

  const standing = feeStanding({
    yearDue: plan?.all.amount ?? 0,
    dueNow: plan?.due.amount ?? 0,
    overdueCount: plan?.overdue ?? 0,
    nextDueOn: plan?.nextDueOn ?? null,
    cardHeadCount: cardHeads.length,
    cardPayable: feeCard?.totals.payable ?? 0,
    bills,
    receipts,
    today,
  });

  const canPayOnline = standing.yearDue > 0 && !session.isReadOnlyYear && schoolTakesPayments;

  const received = receipts.reduce((sum, row) => sum + Number(row.amount), 0);

  /*
   * A genuinely empty account gets the empty state and no options — there is
   * nothing behind any of them. The one exception is certificates: a family
   * can hold a letter from a year in which they were billed nothing here, and
   * a document that exists should always be reachable.
   */
  if (standing.nothingAtAll && certificates.length === 0) {
    return (
      <>
        <PageHeader title="Fees" description="See fees due and what you have paid." />
        <EmptyState
          icon={Wallet}
          title="No fee bills or receipts to show"
          description="Ask the school office if you are waiting for a bill or receipt."
        />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Fees" description="See fees due and what you have paid." />

      <ParentFeeBand
        standing={standing}
        childId={child.id}
        childFirstName={child.first_name}
        cardTotals={feeCard?.totals ?? null}
        plan={plan}
        canPayOnline={canPayOnline}
        isReadOnlyYear={session.isReadOnlyYear}
        today={today}
        /* Money on heads the school collects at its office only — outside the
           plan, so outside every figure the buttons quote. The band says it
           rather than reporting "All paid" over an unpaid head. */
        officeOnlyDue={feeCard?.officeOnlyDue ?? 0}
      />

      {/* One column on a phone, two from `sm`. Each row is its own tap target
          and the grid needs `[&>*]:min-w-0` because the rows carry truncating
          text — a grid item's `min-width` is `auto`, so without it a long
          caption widens the page instead of wrapping inside its track. */}
      <nav aria-label="Fees" className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
        {/* Only where the school allows choosing, and only where there is
            something to choose. Everywhere else the band's own buttons are the
            whole of paying, and a row leading to a page that would explain its
            own absence is a row that wastes a tap. */}
        {canPayOnline && plan && plan.choice === 'select' && plan.lines.length > 0 && (
          <FeeOption
            href="/parent/fees/pay"
            icon={ListChecks}
            tone="warning"
            label="Pay fees"
            hint="Choose a fee to pay now."
            figure={`${plan.lines.length} to choose from`}
          />
        )}

        <FeeOption
          href="/parent/fees/breakdown"
          icon={IndianRupee}
          tone="info"
          label="What your fees are for"
          hint="See each fee and how much you still need to pay."
          figure={
            cardHeads.length > 0
              ? `${cardHeads.length} fees · ${formatRupees(feeCard?.totals.payable ?? 0)} for the year`
              : null
          }
        />

        <FeeOption
          href="/parent/fees/receipts"
          icon={ReceiptText}
          tone="success"
          label="Payments and receipts"
          hint="Find a payment and open its receipt."
          figure={
            receipts.length > 0
              ? `${formatRupees(received)} received · ${receipts.length} receipt${receipts.length === 1 ? '' : 's'}`
              : null
          }
        />

        <FeeOption
          href="/parent/fees/bills"
          icon={Archive}
          tone="neutral"
          label="Your fee bills"
          hint="Find bills from your school office."
          figure={
            bills.open.length > 0
              ? `${formatRupees(standing.billed)} on ${bills.open.length} bill${bills.open.length === 1 ? '' : 's'}`
              : bills.closed.length > 0
                ? `${bills.closed.length} finished`
                : null
          }
        />

        <FeeOption
          href="/parent/fees/certificates"
          icon={BadgeCheck}
          tone="neutral"
          label="Fee certificates"
          hint="Letters the school has signed about your fees."
          figure={
            certificates.length > 0 ? `${certificates.length} ready to download` : null
          }
        />
      </nav>

      {/* Where to go when the page and the paper disagree. Last, because it is
          the answer to a question the rest of the page has failed to answer —
          and on the menu only, so it is said once across the whole area rather
          than at the bottom of all six screens. */}
      <section className="rounded-card border border-card-border bg-card p-4 text-card-foreground shadow-[var(--card-shadow)]">
        <p className="text-sm font-semibold">Is something not right?</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Ask the school office about a missing payment or a bill that looks wrong. Keep your receipt.
        </p>
        <Button asChild size="sm" variant="outline" className="mt-3">
          <Link href="/parent/chat">
            <MessageCircle className="size-4" aria-hidden />
            Message the school
          </Link>
        </Button>
      </section>
    </>
  );
}
