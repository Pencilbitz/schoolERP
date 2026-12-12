import { IndianRupee, TriangleAlert } from "@/components/icons";
import { HandCoins } from "@/components/icon-set";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { FEE_RAIL, FEE_TILE, tileInitials } from "@/features/fees/colour";
import type { PayableLine } from "@/features/fees/collect-fee-dialog";
import { PaymentLinkDialog } from "@/features/fees/payment-link-dialog";
import { loadApprovalBands, loadBandCandidates } from "@/features/fees/approval-bands";
import { WaiverRequestDialog } from "@/features/fees/waiver-request-dialog";
import { waiverOffers } from "@/features/fees/waiver-offer";
import {
  groupCardHeads,
  loadStudentFeeCard,
  payableLines,
} from "@/features/fees/student-fee-data";
import { CategoryChangeHistory } from "@/features/fees/category-change-history";
import { loadArrears } from "@/features/fees/arrears-data";
import { loadCategoryChanges } from "@/features/fees/reallocation-data";
import { CONCESSION_KIND_LABELS } from "@/features/fees/schema";
import { IssueChallanButton } from "@/features/fees/issue-challan-button";
import { PrintCertificateButton } from "@/features/fees/print-certificate-button";
import { LedgerScreen, LedgerSheet, LedgerStatement } from "@/features/fees/ui";
import { canPrint } from "@/lib/auth/permissions";
import { canEditNow, requirePage } from "@/lib/auth/session";
import { formatCurrency, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Fee card" };

/**
 * What this student is charged, and what has come off it.
 *
 * The card answers one question — "what does this child owe for the year" — and
 * is careful about the one it cannot answer. Receipts record an amount and a
 * sentence, not which instalment they settle, so money received is shown
 * against the year and no instalment is marked paid. A guess dressed as a fact
 * is worse than an admission on a screen about money.
 *
 * ── Why it is set as a statement of account ────────────────────────────────
 * It reads in the fee module's own vocabulary now — `LedgerScreen`,
 * `LedgerStatement`, `LedgerSheet` — rather than in hand-rolled bordered boxes.
 * That is not tidying. This page is a BILL: it is what a bursar reads down the
 * phone, prints, and hands across a counter, and the shape a bill has on paper
 * is one figure large enough to read across a desk with its qualifications
 * ruled beside it. What was here instead was three equal tiles at the top
 * (Charged, Concession, Payable) and the same figures again in a second block
 * at the bottom, so the one number anybody opens this page for — what is still
 * owed — appeared once, small, in the last card on the screen.
 *
 * ── Why Collect fee is a link and not a dialog ─────────────────────────────
 * It used to open a small payment form on top of the card: pick a line, type an
 * amount, choose a mode. The counter at `/fees/collect/[studentId]` does all of
 * that and the eight things the dialog could not — split tender, the wallet, an
 * adhoc charge, an open cheque already on file, the receipt at the end of it —
 * so a school taking a payment through the dialog was taking it through the
 * lesser of two doors, on the screen most likely to be open when a parent is
 * standing there. One counter, reached from everywhere.
 */
export default async function StudentFeeCardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage("fees");
  const card = await loadStudentFeeCard(id);
  /**
   * Why the card may not match the paper the family is holding (0274).
   *
   * Read unconditionally and on the same page as the figures it explains: a
   * re-priced year is exactly the case where somebody standing at the counter
   * disputes the balance, and sending them to an audit log under a different
   * permission is not an answer.
   */
  const categoryChanges = await loadCategoryChanges(id);
  /**
   * What is still open from the years before this one (0275).
   *
   * On the card and not only at the counter, because this page is the bill: it
   * is what a bursar reads out on the phone and what gets printed and handed
   * over. A card headed "Payable ₹48,000, Balance ₹0" for a family who owe
   * ₹4,300 of last year is not a bill, it is a bill for one year — and the
   * distinction is invisible to the person reading it.
   *
   * Read UNDER its own heading rather than folded into the year's totals. The
   * figures below are what this year charges, and adding last year into them
   * would leave "Charged for the year" naming a sum no price list produces.
   */
  const arrears = await loadArrears(id);
  if (!card) notFound();

  /*
   * The card as the family's documents itemise it (0288).
   *
   * Heads sharing a label are one section here, because the challan this page
   * issues and the receipt that settles it both print them as one line, and a
   * card that itemises a payment differently from the paper beside it is the
   * argument this screen exists to settle.
   */
  const shown = groupCardHeads(card.heads);

  /**
   * Money the school has decided not to collect, across every line of the card.
   *
   * `card.totals` carries no waived figure — each INSTALMENT does, and the line
   * table below already subtracts it, which is what made this wrong so quietly:
   * the rows and the headline disagreed by exactly the amount written off, on
   * the same screen. A family with a ₹1,500 waiver approved against an ₹18,750
   * bill and ₹6,500 paid read as owing ₹12,250 at the top and ₹10,750 in the
   * rows. The school chases the difference, and the parent has a letter saying
   * it was forgiven. Measured 2026-09-19.
   */
  const waived = card.heads.reduce(
    (sum, head) =>
      sum + head.instalments.reduce((lines, line) => lines + (line.waived ?? 0), 0),
    0,
  );

  /*
   * `payable`, not `net`: what a family owes includes any tax the school
   * charges on it (0270). The two are the same figure where none is charged.
   *
   * Less what was waived, for the reason above. Floored at zero by the caller,
   * which is right: a family who overpaid is in credit, not owed money by the
   * school on this screen.
   */
  const balance = card.totals.payable - card.received - waived;
  const showsTax = card.totals.tax > 0;
  const canCollect = await canEditNow(session, "fees");

  /*
   * The write-off bands, so the request dialog can say what the typed amount
   * will do — no signature, or these people in this order — before the clerk
   * clicks. Read on the card rather than in the dialog because the dialog is a
   * client component and this is two database reads.
   *
   * Both are cheap and neither is conditional on the buttons being shown: a
   * card is one student, the bands are a handful of rows, and branching the
   * reads on `canCollect` would put a second code path under the one thing on
   * this page that gives money away.
   */
  const [bandSet, bandApprovers] = await Promise.all([
    // The card's own year (0706): a write-off is written under the student's
    // year and banded by it, whatever year the header shows.
    loadApprovalBands(session.schoolId, card.sessionId),
    loadBandCandidates(session.schoolId),
  ]);
  const waiverBands = bandSet.fee_waiver;
  // Printing is its own grant. Somebody who may issue a paid fee certificate to
  // a parent is not thereby allowed to take money, and the reverse is the case
  // that matters here: a clerk with `print` and no `edit` must still be able to
  // hand over the certificate a family is standing there asking for.
  const mayPrint = canPrint(
    { role: session.role, permissions: session.permissions },
    "fees",
  );

  // Every instalment, written the way it should read on a receipt. Built here
  // rather than in the dialog so the sentence and the figure come from the same
  // calculation the card is showing.
  // Shared with the write-off roll, which needs the identical list for a
  // student whose card it has not rendered. See `payableLines`.
  const lines: PayableLine[] = payableLines(card);

  /*
   * Whether either write-off has anything to act on.
   *
   * The dialog renders no trigger when it does not, which used to leave this
   * page drawing a heading and a sentence beside an empty space — a row that
   * reads as a button that failed to load. Asked with the dialog's own rule so
   * the two cannot drift; see `waiver-offer`.
   */
  const offersWaiver = waiverOffers(lines, "fee").length > 0;
  const offersFineWaiver = waiverOffers(lines, "fine").length > 0;

  /*
   * How much of the year's bill has actually been settled.
   *
   * Shown as a bar under the statement because "₹36,000 of ₹48,000" is a
   * sentence somebody has to do arithmetic on, and three quarters of a rule is
   * a thing they can see from where they are standing. Clamped both ways: an
   * unpriced card would divide by zero, and a family in credit would otherwise
   * draw a bar past its own end.
   */
  const settled =
    card.totals.payable > 0
      ? Math.min(100, Math.max(0, (card.received / card.totals.payable) * 100))
      : 0;

  const facts = [
    { label: "Charged", value: formatCurrency(card.totals.gross) },
    {
      label: "Concession",
      value:
        card.totals.discount > 0
          ? `−${formatCurrency(card.totals.discount)}`
          : formatCurrency(0),
    },
    { label: "Payable", value: formatCurrency(card.totals.payable) },
    { label: "Received", value: formatCurrency(card.received) },
  ];

  return (
    <LedgerScreen
      title="Fee card"
      description={[
        card.student.name,
        card.student.className,
        card.categoryName ? `${card.categoryName} category` : null,
        card.sessionName,
      ]
        .filter(Boolean)
        .join(" · ")}
      crumbs={[
        { label: "Students", href: "/students" },
        { label: card.student.name, href: `/students/${card.student.id}` },
        { label: "Fee card" },
      ]}
      actions={
        canCollect && (
          <>
            {/*
              The counter, not a dialog. Everything a payment can involve —
              split tender, the wallet, an adhoc charge, a cheque already on
              file — lives there, and the card is the screen most likely to be
              open when somebody arrives to pay.
            */}
            <Button asChild size="sm">
              <Link href={`/fees/collect/${card.student.id}`}>
                <HandCoins className="size-4" aria-hidden />
                Collect fee
              </Link>
            </Button>
            {/* Issuing writes a numbered row, so it sits with the actions that
                change something rather than with the printing below. */}
            <IssueChallanButton studentId={card.student.id} />
            <PaymentLinkDialog
              studentId={card.student.id}
              studentName={card.student.name}
              outstanding={Math.max(0, balance)}
            />
          </>
        )
      }
    >
      {card.problems.length > 0 && (
        <ul className="space-y-2">
          {card.problems.map((problem) => (
            <li
              key={problem}
              className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm"
            >
              <TriangleAlert
                className="mt-0.5 size-4 shrink-0 text-warning-strong"
                aria-hidden
              />
              <span>{problem}</span>
            </li>
          ))}
        </ul>
      )}

      {arrears.years.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-warning/50">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-warning/10 px-4 py-2.5">
            <TriangleAlert
              className="size-4 shrink-0 text-warning-strong"
              aria-hidden
            />
            <h2 className="text-sm font-semibold">
              Brought forward — {formatCurrency(arrears.total)} still open from
              earlier years
            </h2>
            <p className="ml-auto text-xs text-muted-foreground">
              Not counted in the figures below, which cover this year only.
            </p>
          </header>

          {arrears.years.map((year) => (
            <div key={year.sessionId} className="border-t border-border first:border-t-0">
              <div className="flex flex-wrap items-baseline gap-x-2 bg-muted/40 px-4 py-1.5">
                <span className="text-[0.65rem] font-semibold tracking-[0.11em] text-muted-foreground uppercase">
                  {year.sessionName}
                </span>
                {year.fine > 0 && (
                  <span className="text-[0.7rem] text-muted-foreground">
                    {/* Said out loud: a frozen penalty is the one figure on this
                        page that will not be different tomorrow, and "will it go
                        up if I wait" is the question this answers. */}
                    includes {formatCurrency(year.fine)} late fee, frozen at{" "}
                    {year.endsOn ? formatDate(year.endsOn) : "the year’s close"}
                  </span>
                )}
                <span className="ml-auto text-xs font-medium tabular-nums">
                  {formatCurrency(year.total)}
                </span>
              </div>
              <ul className="divide-y divide-border">
                {year.lines.map((line) => (
                  <li
                    key={line.key}
                    className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{line.head}</span>
                      <span className="text-muted-foreground">
                        {" · "}
                        {line.installment}
                        {line.dueOn && ` · was due ${formatDate(line.dueOn)}`}
                      </span>
                    </span>
                    {line.fine > 0 && (
                      <span className="text-xs text-warning-strong tabular-nums">
                        + {formatCurrency(line.fine)} fine
                      </span>
                    )}
                    <span className="w-24 text-right tabular-nums">
                      {formatCurrency(line.due)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
            These fees come from past school years. If a fee is waived or a receipt is cancelled in an old year, this amount changes too. You can collect these fees with this year&apos;s fees at the counter.
            {arrears.notRead > 0 &&
              ` ${arrears.notRead} older ${arrears.notRead === 1 ? "year is" : "years are"} not shown: the card reads six years back.`}
          </p>
        </section>
      )}

      {shown.length === 0 ? (
        <EmptyState
          icon={IndianRupee}
          title="Nothing priced for this student"
          description="Each instalment appears here after the school sets a fee plan for the class and category."
        />
      ) : (
        <>
          {card.overdueCount > 0 && (
            <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive-subtle p-3 text-sm">
              <TriangleAlert
                className="mt-0.5 size-4 shrink-0 text-destructive"
                aria-hidden
              />
              <span>
                <strong>{formatCurrency(card.overdueAmount)}</strong> overdue
                across {card.overdueCount} instalment
                {card.overdueCount === 1 ? "" : "s"}
                {card.lateFee > 0 && (
                  <>
                    , with <strong>{formatCurrency(card.lateFee)}</strong> in
                    late fees as of today
                  </>
                )}
                .
              </span>
            </p>
          )}

          {/* ---- The bill, as one statement ------------------------------- */}
          <LedgerStatement
            label={balance >= 0 ? "Outstanding" : "In credit"}
            value={formatCurrency(Math.abs(balance))}
            tone={balance > 0 ? "warning" : "success"}
            facts={facts}
            caption={
              <>
                {card.totals.tax > 0 && (
                  <>
                    Payable includes {formatCurrency(card.totals.tax)} of{" "}
                    {card.tax.label}
                    {card.tax.basis === "inclusive"
                      ? " already contained in the price list"
                      : " added to the price list"}
                    .{" "}
                  </>
                )}
                {card.refunded > 0 && (
                  <>
                    {formatCurrency(card.refunded)} has been refunded and is
                    already out of Received.{" "}
                  </>
                )}
                {card.lateFee > 0
                  ? `A further ${formatCurrency(card.lateFee)} in late fees stands beside this bill — it is not added into it.`
                  : "Late fees, where any accrue, are shown beside the bill rather than added to it."}
              </>
            }
          />

          {/* How much of the year has actually come in, drawn rather than
              described — three quarters of a rule is a thing a bursar sees from
              where they are standing, where "₹36,000 of ₹48,000" is a sum they
              have to do. Labelled, so it reads as a meter rather than a stray
              stripe under the statement. */}
          <div className="flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full",
                  settled >= 100 ? "bg-success" : "bg-primary",
                )}
                style={{ width: `${settled}%` }}
              />
            </div>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {`${Math.round(settled)}% of the year received`}
            </span>
          </div>

          {/*
            The school's ceiling on what may be given away (0350), where it bit.
            Stated above the list rather than beside one row, because it is not a
            property of any one concession — the allowance was spent across the
            year and ran out, which is a fact about the bill.
          */}
          {card.concessionLimit.trimmed > 0 && card.concessionLimit.ceiling !== null && (
            <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle/45 p-3 text-sm text-warning-strong">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                <strong>
                  This school limits concessions to {formatCurrency(card.concessionLimit.ceiling)} a
                  year per student.
                </strong>{' '}
                The concessions below would have come to{' '}
                {formatCurrency(card.concessionLimit.ceiling + card.concessionLimit.trimmed)}, so{' '}
                {formatCurrency(card.concessionLimit.trimmed)} was not given. The discount runs from
                the earliest instalment until the limit is reached; the instalments after that are
                charged in full.
              </span>
            </p>
          )}

          {/* ---- Who granted what ----------------------------------------- */}
          {card.concessions.length > 0 && (
            <LedgerSheet
              caption="Concessions approved for this student"
              note="Already taken off the figures above, head by head."
            >
              {card.concessions.map((concession) => (
                <div
                  key={concession.name}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
                >
                  <span className="flex items-center gap-2">
                    <span className="font-medium">{concession.name}</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {CONCESSION_KIND_LABELS[concession.kind]}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "text-sm",
                      concession.reaches && !concession.outranked
                        ? "text-muted-foreground"
                        : "text-warning-strong",
                    )}
                  >
                    {!concession.reaches
                      ? /* An approved concession that names no head in this
                           class takes nothing off. A card that quietly did not
                           add up would send somebody hunting. */
                        "Approved, but not pointed at any head in this class — it takes nothing off."
                      : concession.outranked
                        ? /* The school counts only its N largest concessions per
                             line (0350). This one was outranked on every line it
                             reached, so it is held and discounts nothing — which
                             is exactly the state a card must not leave silent. */
                          `${concession.label} — but this school counts only its largest concessions on each line, and this was outranked everywhere it applies. It takes nothing off.`
                        : concession.label}
                  </span>
                </div>
              ))}
            </LedgerSheet>
          )}

          {/* ---- Head by head, instalment by instalment ------------------- */}
          {shown.map((head) => (
            <section
              key={head.id}
              className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]"
            >
              {/* The head's own colour as a rail across the top — the same hue
                  the grid, the counter and the challan paint it in, so a head
                  is recognised before its name is read. */}
              <div className={cn("h-[3px] w-full", FEE_RAIL[head.colour])} aria-hidden />

              <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-border px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold",
                      FEE_TILE[head.colour],
                    )}
                  >
                    {tileInitials(head.code, head.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{head.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {head.scheduleName ?? "No schedule — charged for the year"}
                      {head.instalments.length > 0 &&
                        ` · ${head.instalments.length} instalment${head.instalments.length === 1 ? "" : "s"}`}
                    </p>
                  </div>
                </div>

                {/* Payable, then what is still open on it — the second is the
                    question asked of a head, and it was not on the card at all
                    before: a reader added the Due column up themselves. */}
                <div className="flex items-center gap-4">
                  <p className="text-right text-sm">
                    {head.discount > 0 && (
                      <span className="mr-2 text-muted-foreground line-through">
                        {formatCurrency(head.gross)}
                      </span>
                    )}
                    <span className="text-base font-semibold tabular-nums">
                      {formatCurrency(head.payable)}
                    </span>
                  </p>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-medium tabular-nums",
                      head.due > 0
                        ? "bg-warning-subtle text-warning-strong"
                        : "bg-success-subtle text-success-strong",
                    )}
                  >
                    {head.due > 0 ? `${formatCurrency(head.due)} due` : "Settled"}
                  </span>
                </div>
              </header>

              {/*
                Ten columns of money on a laptop.
                The table used to be `w-full` with nothing around it, so on any
                screen narrower than about 1100px the numbers were squeezed until
                "Concession" wrapped to three lines and the page itself scrolled
                sideways — a money screen where the figures do not line up is one
                you have to read twice. It scrolls inside its own frame now, and
                the instalment name stays put while it does.
              */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[52rem] text-sm">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr className="text-left">
                      <th className="sticky left-0 z-10 bg-muted/40 px-4 py-2 font-medium">
                        Instalment
                      </th>
                      <th className="px-4 py-2 font-medium whitespace-nowrap">Due</th>
                      <th className="px-4 py-2 text-right font-medium">Amount</th>
                      <th className="px-4 py-2 text-right font-medium">Concession</th>
                      {showsTax && (
                        <th className="px-4 py-2 text-right font-medium whitespace-nowrap">
                          {card.tax.label}
                        </th>
                      )}
                      <th className="px-4 py-2 text-right font-medium">Payable</th>
                      <th className="px-4 py-2 text-right font-medium">Paid</th>
                      <th className="px-4 py-2 text-right font-medium">Waived</th>
                      <th className="px-4 py-2 text-right font-medium">Due</th>
                      <th className="px-4 py-2 text-right font-medium whitespace-nowrap">
                        Late fee
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border border-t border-border">
                    {head.instalments.map((instalment) => (
                      <tr
                        key={instalment.id}
                        className={cn(
                          "group",
                          instalment.overdue && "bg-destructive-subtle/30",
                        )}
                      >
                        <td
                          className={cn(
                            "sticky left-0 z-10 bg-card px-4 py-2",
                            instalment.overdue && "bg-destructive-subtle/30",
                          )}
                        >
                          {instalment.name}
                          {instalment.applied.length > 0 && (
                            <span className="block text-xs text-success-strong">
                              {instalment.applied.join(", ")}
                            </span>
                          )}
                          {/* Why this line is not the price list's figure. A
                              mid-year joiner charged ₹1,548 against a schedule
                              that says ₹2,400 is a query at the window; the same
                              number with "joined 12 Oct — 20 of 31 days" under it
                              is an answer. Null for every student who was here
                              the whole period, which is nearly all of them. */}
                          {instalment.proRata && (
                            <span className="block text-xs text-muted-foreground">
                              {instalment.proRata}
                              {instalment.listed > instalment.gross &&
                                ` (listed ${formatCurrency(instalment.listed)})`}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">
                          {instalment.dueOn ? formatDate(instalment.dueOn) : "—"}
                          {instalment.overdue && (
                            <span className="ml-1.5 rounded-full bg-destructive-subtle px-1.5 py-0.5 text-[0.65rem] font-medium text-destructive">
                              overdue
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {formatCurrency(instalment.gross)}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-success-strong">
                          {instalment.discount > 0
                            ? `−${formatCurrency(instalment.discount)}`
                            : "—"}
                        </td>
                        {showsTax && (
                          <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                            {instalment.tax > 0 ? (
                              <>
                                {formatCurrency(instalment.tax)}
                                <span className="ml-1 text-[0.65rem]">
                                  @{Number(instalment.taxRate.toFixed(2))}%
                                </span>
                              </>
                            ) : (
                              /* An exempt head on a card that also carries taxed
                                 ones. A dash says "nothing", which is the fact —
                                 a blank would read as a rendering fault. */
                              "—"
                            )}
                          </td>
                        )}
                        <td className="px-4 py-2 text-right tabular-nums">
                          {formatCurrency(instalment.payable)}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-success-strong">
                          {instalment.paid > 0
                            ? formatCurrency(instalment.paid)
                            : "—"}
                        </td>
                        {/* Not folded into Paid. Both reduce the due and they
                            are opposite facts — one is money received, the
                            other money the school agreed not to collect. */}
                        <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                          {instalment.waived > 0
                            ? `−${formatCurrency(instalment.waived)}`
                            : "—"}
                        </td>
                        <td
                          className={cn(
                            "px-4 py-2 text-right font-medium tabular-nums",
                            instalment.due === 0
                              ? instalment.gross === 0
                                ? "text-muted-foreground"
                                : "text-success-strong"
                              : instalment.overdue
                                ? "text-destructive"
                                : "",
                          )}
                        >
                          {/* A line that owes nothing is not necessarily a line
                              somebody paid. Pro rata drops the instalments that
                              closed before a mid-year joiner arrived to zero, and
                              calling those "Paid" credits the family with money
                              they never handed over — the one word on this table
                              an auditor would read as a receipt. */}
                          {instalment.due === 0
                            ? instalment.gross === 0
                              ? "Not charged"
                              : "Paid"
                            : formatCurrency(instalment.due)}
                        </td>
                        <td
                          className={cn(
                            "px-4 py-2 text-right tabular-nums",
                            instalment.lateFee > 0
                              ? "text-destructive"
                              : "text-muted-foreground",
                          )}
                        >
                          {instalment.lateFee > 0
                            ? formatCurrency(instalment.lateFee)
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>

                  {/*
                    The head's own totals, under the column each one belongs to.
                    Without it the payable in the header was the only total on
                    the section and the rest were added up by eye — on the one
                    screen in the product where adding up by eye is the thing
                    somebody is checking.
                  */}
                  <tfoot className="border-t-2 border-border bg-muted/30 font-medium">
                    <tr>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-muted/30 px-4 py-2 text-left"
                      >
                        {head.name} total
                      </th>
                      <td className="px-4 py-2" />
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatCurrency(head.gross)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-success-strong">
                        {head.discount > 0 ? `−${formatCurrency(head.discount)}` : "—"}
                      </td>
                      {showsTax && (
                        <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                          {head.tax > 0 ? formatCurrency(head.tax) : "—"}
                        </td>
                      )}
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatCurrency(head.payable)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-success-strong">
                        {head.paid > 0 ? formatCurrency(head.paid) : "—"}
                      </td>
                      <td className="px-4 py-2" />
                      <td
                        className={cn(
                          "px-4 py-2 text-right tabular-nums",
                          head.due > 0 ? "text-warning-strong" : "text-success-strong",
                        )}
                      >
                        {head.due > 0 ? formatCurrency(head.due) : "Settled"}
                      </td>
                      <td
                        className={cn(
                          "px-4 py-2 text-right tabular-nums",
                          head.lateFee > 0 ? "text-destructive" : "text-muted-foreground",
                        )}
                      >
                        {head.lateFee > 0 ? formatCurrency(head.lateFee) : "—"}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          ))}

          {/* ---- Money in, and the thing this cannot say ------------------ */}
          <LedgerSheet
            caption="Money received"
            note={`${formatCurrency(card.received)} against this year, across every live receipt on this student.`}
          >
            {card.unattributed > 0 && (
              <div className="px-5 py-3 text-sm">
                <span className="font-medium tabular-nums">
                  {formatCurrency(card.unattributed)}
                </span>{" "}
                <span className="text-muted-foreground">
                  is not matched to an instalment — it counts toward the balance
                  without closing a particular line.
                </span>
              </div>
            )}

            {card.lateFee > 0 && (
              <div className="px-5 py-3 text-sm text-destructive">
                A further{" "}
                <strong className="tabular-nums">{formatCurrency(card.lateFee)}</strong> in late fees is due. It is shown next to the bill. The bill total does not include it. The school can waive this charge at the fee counter. Tell the parent before you quote an amount with the late fee included. The late fee can go up each night.
              </div>
            )}

            <p className="px-5 py-3 text-xs text-muted-foreground">
              A receipt for a named instalment marks that instalment as paid. A general payment or an older receipt still reduces the amount owed. It shows as unmatched until the school links it to an instalment.
            </p>
          </LedgerSheet>

          {/*
            The paperwork, and the two things that give money away.

            They were four more buttons in the page header, beside Collect fee
            and the challan — eight controls in one row, of which two mint a
            numbered certificate and two start an approval that reduces a bill.
            Down here each one is a line with a sentence saying what pressing it
            does, which is what a clerk needs before pressing it and what no
            toolbar has room for.
          */}
          {(mayPrint || (canCollect && (offersWaiver || offersFineWaiver))) && (
            <LedgerSheet
              caption="Certificates and requests"
              note="Everything else this card can produce, and the two ways a line comes off it."
            >
              {mayPrint && (
                <>
                  <DocumentRow
                    title="Paid fee certificate"
                    hint="Make a certificate showing what this family paid this year. It uses the school’s design, takes the next number and is saved in the certificate list."
                  >
                    <PrintCertificateButton
                      studentId={card.student.id}
                      kind="fee_paid_certificate"
                      label="Paid fee certificate"
                    />
                  </DocumentRow>

                  <DocumentRow
                    title="Due certificate"
                    hint="Make a letter that shows what fees are still due. It can go to a scholarship office, employer or another school."
                  >
                    <PrintCertificateButton
                      studentId={card.student.id}
                      kind="fee_due_certificate"
                      label="Due certificate"
                    />
                  </DocumentRow>
                </>
              )}

              {canCollect && offersWaiver && (
                <>
                  {/* Raised here rather than on its own screen: a waiver targets
                      one open line, and this is the only place that knows what
                      those are and what each still owes. */}
                  <DocumentRow
                    title="Write off part of the bill"
                    hint="Choose the fees to waive and give a reason. A person who can approve fee changes must agree first."
                  >
                    <WaiverRequestDialog
                      studentId={card.student.id}
                      studentName={card.student.name}
                      lines={lines}
                      bands={waiverBands}
                      approvers={bandApprovers}
                    />
                  </DocumentRow>
                </>
              )}

              {/* The same act against the other half of the line, and only
                  where a penalty actually stands. */}
              {canCollect && offersFineWaiver && (
                <DocumentRow
                  title="Write off a late fee"
                  hint="Use this to waive the late fee. Use the row above to waive the original fee."
                >
                  <WaiverRequestDialog
                    kind="fine"
                    studentId={card.student.id}
                    studentName={card.student.name}
                    lines={lines}
                    bands={waiverBands}
                    approvers={bandApprovers}
                  />
                </DocumentRow>
              )}
            </LedgerSheet>
          )}

          <CategoryChangeHistory changes={categoryChanges} />
        </>
      )}
    </LedgerScreen>
  );
}

/**
 * One line of the paperwork sheet: what it is on the left, the button right.
 *
 * The same shape as `LedgerRow`, written here rather than reused because these
 * rows are not settings — the right-hand side is an act, not a control holding
 * a value, and it belongs hard right where the eye can run down a column of
 * them.
 */
function DocumentRow({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug font-medium">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
