import type { Metadata } from 'next';

import { IndianRupee } from '@/components/icons';
import { Meter } from '@/components/shared/board-atoms';
import type { ChallanLine } from '@/features/fees/challan-print';
import { autoFeeColour, FEE_TILE, tileInitials } from '@/features/fees/colour';
import { Chip, dueWords } from '@/features/fees/parent-fee-chrome';
import {
  loadMyChildsFeeCard,
  type ParentCardHead,
} from '@/features/fees/parent-fee-detail';
import { loadMyChildsBills, loadMyChildsReceipts } from '@/features/fees/parent-fee-sections';
import { PanelEmpty, PanelList, PortalPanel } from '@/features/parents/portal-panel';
import { PreviewNotice } from '@/features/parents/portal-states';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage } from '@/lib/auth/parent-session';
import { schoolToday } from '@/lib/school-time';
import { formatDate, formatRupees } from '@/lib/format';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'What your fees are for' };

/**
 * Every fee the school charges, what is left on each, and when it falls due.
 *
 * ── Two sources, and the panel says which ─────────────────────────────────
 * The CARD first — it is the school's own price list and the only source that
 * knows what a year COMES TO. When the school has put no fee category on the
 * child there is no card to read, and the documents answer instead: a challan
 * carries the lines it was printed with and a receipt's allocations name what
 * the money settled. That second list is honest but narrower, and the panel's
 * own hint and footer say so rather than implying a year total it cannot know.
 */

/**
 * The heads a family can still be told about when the CARD has none.
 *
 * Two of the four demo families are in exactly this state — no fee category,
 * so no price list — and the page used to show figures and dates without ever
 * naming a fee, which is the state this screen exists to avoid.
 *
 * The `paid` side takes plain `{head, amount}` rather than the allocation type
 * because the caller folds in receipts with NO allocations under the clerk's
 * own `fee_for`. Aadhya Sharma at Greenwood forced it: two receipts reading
 * "Tuition Fee — Term 1" and "Activity Fee — Annual", neither allocated, and
 * challans seeded with an empty `lines` array — so every source this panel
 * knew about was empty and it rendered nothing at all, on an account carrying
 * ₹17,000 of receipts.
 */
function headsFromDocuments(
  bills: { lines: ChallanLine[] }[],
  paid: { head: string; amount: number }[],
): ParentCardHead[] {
  const byName = new Map<string, { name: string; payable: number; paid: number; due: number }>();

  const reach = (name: string) => {
    const held = byName.get(name) ?? { name, payable: 0, paid: 0, due: 0 };
    byName.set(name, held);
    return held;
  };

  for (const bill of bills) {
    for (const line of bill.lines) {
      const head = reach(line.head);
      head.due += line.amount;
      head.payable += line.amount;
    }
  }
  for (const line of paid) {
    const head = reach(line.head);
    head.paid += line.amount;
    head.payable += line.amount;
  }

  return [...byName.values()].map((head) => ({
    name: head.name,
    payable: Math.round(head.payable * 100) / 100,
    paid: Math.round(head.paid * 100) / 100,
    due: Math.round(head.due * 100) / 100,
    /* A document-built head knows of no concession: a challan line and a
       receipt allocation both carry what was CHARGED, after any waiver was
       applied. Saying ₹0 is the honest answer — the reduction happened on a
       card this school never made. */
    discount: 0,
    /* And no fine: a fine is computed from the price list's due dates and the
       school's rules, and a document-built head has neither. Zero is the
       honest answer rather than a figure invented from a challan's own date. */
    lateFee: 0,
    /* A document-built head is not on the price list, so there is no
       `payable_online` to read. True keeps it unmarked rather than labelling
       it "pay at the office", which would be a claim about a setting this
       school has not made. */
    payableOnline: true,
    colour: autoFeeColour(head.name),
    initials: tileInitials(null, head.name),
    lines: [],
  }));
}

export default async function ParentFeeBreakdownPage() {
  const session = await requireParentPage('parent_fees');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader
          title="What your fees are for"
          description="See each fee and how much you still need to pay."
        />
        <PreviewNotice what="the fee breakdown" />
      </>
    );
  }

  const [feeCard, bills, receipts] = await Promise.all([
    loadMyChildsFeeCard(child.id),
    loadMyChildsBills(child.id),
    loadMyChildsReceipts(child.id),
  ]);

  const today = schoolToday();
  const cardHeads = feeCard?.heads ?? [];

  /* Every receipt's heads, and the part of it nobody allocated — the same two
     halves the receipt row shows on the payments page, so the two screens
     cannot disagree about what a payment was for. */
  const paidEntries = receipts.flatMap((row) => {
    const allocated = row.heads.reduce((sum, line) => sum + line.amount, 0);
    const gap = Math.round((row.amount - allocated) * 100) / 100;
    return [
      ...row.heads.map((line) => ({ head: line.head, amount: line.amount })),
      ...(gap > 0 ? [{ head: row.fee_for ?? 'School fees', amount: gap }] : []),
    ];
  });

  const shownHeads =
    cardHeads.length > 0 ? cardHeads : headsFromDocuments(bills.open, paidEntries);

  return (
    <>
      <PageHeader
        title="What your fees are for"
        description="See each fee and how much you still need to pay."
      />

      <PortalPanel
        tone="sky"
        icon={IndianRupee}
        title={cardHeads.length > 0 ? 'Your fees this year' : 'What your fees are for'}
        hint={
          cardHeads.length > 0
            ? feeCard?.sessionName
              ? `Everything the school charges for ${child.first_name} in ${feeCard.sessionName}.`
              : `Everything the school charges for ${child.first_name} this year.`
            : /* Said out loud, because this list is assembled from the
                 documents rather than from a price list — it names every fee
                 the school has actually asked for or received, and cannot
                 promise there is nothing else to come. */
              'Taken from the bills the school has sent and the receipts it has given you.'
        }
        footer={
          feeCard && cardHeads.length > 0
            ? `${formatRupees(feeCard.totals.payable)} for the year · ${formatRupees(feeCard.totals.paid)} paid · ${formatRupees(feeCard.totals.due)} still to pay` +
              (feeCard.totals.discount > 0
                ? ` · ${formatRupees(feeCard.totals.discount)} taken off by concession`
                : '') +
              /* The fine last, and named as something extra, because it is not
                 inside any of the three figures before it — see
                 `ParentCardLine.lateFee`. A family that is never told a
                 penalty is running pays the year in full and still owes it. */
              (feeCard.totals.lateFee > 0
                ? ` · ${formatRupees(feeCard.totals.lateFee)} in late fees so far, paid at the office.`
                : '.')
            : 'The fee plan for this child is still missing. Ask the school office how much you need to pay this year.'
        }
      >
        {shownHeads.length === 0 ? (
          <PanelEmpty>
            The school has not set out what {child.first_name}&apos;s fees are for yet. Ask the
            school office what the year comes to.
          </PanelEmpty>
        ) : (
          <PanelList>
            {shownHeads.map((head) => (
              <li key={head.name} className="space-y-2 px-4 py-3">
                <div className="flex items-center gap-3">
                  {/* The same square the staff fee grid paints this head in —
                      same hue, same two letters — so a parent ringing the
                      office about "the orange one" is describing the tile the
                      clerk is looking at. */}
                  <span
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold',
                      FEE_TILE[head.colour],
                    )}
                    aria-hidden
                  >
                    {head.initials}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <p className="min-w-0 flex-1 basis-32 text-sm font-semibold">
                      {head.name}
                      {/* The school's own decision about this head, said where
                          the head is rather than discovered at the gateway: it
                          is marked "pay at the office" (`payable_online`), so
                          no Pay button on these screens will ever carry it and
                          a family looking for it on the payment page would
                          find nothing. */}
                      {!head.payableOnline && head.due > 0 && (
                        <span className="ml-2 align-middle text-[0.6875rem] font-medium text-warning-strong">
                          At the office
                        </span>
                      )}
                    </p>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {formatRupees(head.payable)}
                    </span>
                  </div>
                </div>

                {head.payable > 0 && <Meter done={head.paid} total={head.payable} />}

                {/* Three labelled figures rather than one sentence. The
                    sentence — "Paid ₹14,500 · ₹14,500 still to pay" — made a
                    reader find two numbers inside prose and work out which was
                    which; these are captioned, in a fixed order, so the same
                    figure is always in the same place down the whole panel.

                    The concession cell appears only where there IS one, and it
                    is the reason this row exists: a reduction that shows up
                    merely as a smaller total is one the family cannot check
                    and the school gets no credit for. */}
                <dl
                  className={cn(
                    'grid gap-2 rounded-lg bg-muted/40 p-2.5 text-xs',
                    /* Three cells become four where a fine is running, and the
                       grid has to be told: left at `grid-cols-3` the fourth
                       wrapped under "Paid" and read as a second value for it. */
                    (head.discount > 0 ? 1 : 0) + (head.lateFee > 0 ? 1 : 0) === 2
                      ? 'grid-cols-2 sm:grid-cols-4'
                      : head.discount > 0 || head.lateFee > 0
                        ? 'grid-cols-3'
                        : 'grid-cols-2',
                  )}
                >
                  <div>
                    <dt className="text-muted-foreground">Paid</dt>
                    {/* Green only when there is something to be green about.
                        "₹0" in the success tone is the page approving of
                        nothing having happened. */}
                    <dd
                      className={cn(
                        'font-semibold tabular-nums',
                        head.paid > 0 ? 'text-success-strong' : 'text-muted-foreground',
                      )}
                    >
                      {formatRupees(head.paid)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Still to pay</dt>
                    <dd
                      className={cn(
                        'font-semibold tabular-nums',
                        head.due > 0 ? 'text-destructive' : 'text-muted-foreground',
                      )}
                    >
                      {formatRupees(head.due)}
                    </dd>
                  </div>
                  {head.discount > 0 && (
                    <div>
                      <dt className="text-muted-foreground">Concession</dt>
                      <dd className="font-semibold tabular-nums text-success-strong">
                        −{formatRupees(head.discount)}
                      </dd>
                    </div>
                  )}
                  {/* The penalty the school's rules have added on this head so
                      far. Beside the other figures and never folded into
                      "Still to pay": the online payment path cannot collect a
                      fine, so a family quoted the two added together would be
                      quoted something no button here can charge. */}
                  {head.lateFee > 0 && (
                    <div>
                      <dt className="text-muted-foreground">Late fee</dt>
                      <dd className="font-semibold tabular-nums text-destructive">
                        +{formatRupees(head.lateFee)}
                      </dd>
                    </div>
                  )}
                </dl>

                {/* Every instalment, not only where there are several. The
                    one-line case used to be hidden on the grounds that the row
                    above said all of it — but the row above does not carry a
                    DATE, and "when" is half of what a family opens this page
                    to find out. */}
                {head.lines.length > 0 && (
                  <ul className="divide-y rounded-lg border">
                    {head.lines.map((line) => {
                      const when = line.due <= 0 ? null : dueWords(line.dueOn, today);
                      return (
                        <li
                          key={`${head.name}-${line.name}`}
                          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2.5 py-2"
                        >
                          <span className="min-w-0 flex-1 basis-36">
                            <span className="block text-sm">{line.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {line.dueOn ? `Due ${formatDate(line.dueOn)}` : 'To pay now'}
                              {line.discount > 0
                                ? ` · concession −${formatRupees(line.discount)}`
                                : ''}
                              {line.applied.length > 0 ? ` (${line.applied.join(', ')})` : ''}
                              {/* Per line as well as per head, because a fine
                                  belongs to the instalment that ran late and
                                  "which one of these is costing me" is the
                                  question a total cannot answer. */}
                              {line.lateFee > 0
                                ? ` · late fee +${formatRupees(line.lateFee)}`
                                : ''}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <span className="text-sm tabular-nums">
                              {formatRupees(line.payable)}
                            </span>
                            {when ? (
                              <Chip tone={when.tone}>{when.text}</Chip>
                            ) : (
                              <Chip tone="paid">Paid</Chip>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            ))}
          </PanelList>
        )}
      </PortalPanel>
    </>
  );
}
