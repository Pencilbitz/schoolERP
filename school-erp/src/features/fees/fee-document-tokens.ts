import { formatCurrency } from '@/lib/format';
import type { StudentFeeCard } from '@/features/fees/student-fee-data';

/**
 * What a fee document says about a concession, a fine and a balance (0535).
 *
 * ── Why this is a module and not a few lines in each print path ─────────────
 * Three fee documents can say these things — the bank challan and both fee
 * certificates — and they arrive at the figures differently: a challan sums the
 * slip it is demanding, a certificate states the year. What they must NOT
 * differ about is which concessions count as having reached the bill, what
 * counts as still open, and how the school's own names are strung together. A
 * parent holding a challan naming two schemes and a certificate naming three
 * has been given two documents that contradict each other, and neither office
 * can say which is right.
 *
 * So the SCOPE stays with each document, which knows its own, and the
 * definitions are one copy here.
 */

/**
 * The schemes that genuinely took something off this bill.
 *
 * ── The two kinds of concession that must not be named ─────────────────────
 * `reaches: false` is an approved concession with no target for this student's
 * class — it is held, and it discounts nothing, which is a state the fee card
 * shows on purpose so nobody has to go looking for the arithmetic.
 *
 * `outranked: true` is 0350's best-N rule: a school that has said "count the
 * two largest" and a child holding three. The third is recorded rather than
 * hidden, for the same reason — but it took nothing off, and printing it on a
 * document beside a figure it is not part of is how a family comes to the
 * office asking why their third concession was ignored.
 *
 * Either one on a printed paper is a claim the total does not support.
 */
export function countedConcessions(card: StudentFeeCard | null): string[] {
  return (card?.concessions ?? [])
    .filter((row) => row.reaches && !row.outranked)
    .map((row) => row.name);
}

/**
 * `{{concession_names}}` and `{{concession_count}}`, for any fee document.
 *
 * Separated by ` · ` rather than a comma, which is the separator every other
 * joined token in this module uses — a school's concession is often called
 * "Staff ward, 50%", and a comma list of those cannot be read as a list.
 *
 * Both are empty rather than "0" or "—" where a child holds none: a school lays
 * these out as a line of their own ("Concession: …"), and a design that prints
 * the line unconditionally should leave a gap, not assert that a concession was
 * considered and came to nothing.
 */
export function concessionNames(card: StudentFeeCard | null): Record<string, string> {
  const names = countedConcessions(card);

  return {
    concession_names: names.join(' · '),
    concession_count: names.length > 0 ? String(names.length) : '',
  };
}

/**
 * The whole year's concession, as a certificate states it.
 *
 * ── Why a certificate may use the card's totals and a challan may not ──────
 * A fee certificate is ABOUT the year: `total_charged` on it is already
 * `card.totals.payable`, so stating the year's gross and the year's concession
 * beside it is the same scope the document is written in. A challan is about
 * what is outstanding, so it sums its own lines instead — see `challanBody`.
 *
 * Blank rather than zero where a school gives no concessions at all, for the
 * reason `concessionNames` gives: a design carrying the line should show a gap.
 */
export function concessionTotals(card: StudentFeeCard): Record<string, string> {
  const { gross, discount, net } = card.totals;

  return concessionFigures({
    gross,
    discount,
    net,
    names: countedConcessions(card),
  });
}

/**
 * The same six words, from figures a document already holds rather than from a
 * card.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The RECEIPT has no card. 0535 withheld the concession from it precisely
 * because answering the tokens would have meant building one per receipt; 0542
 * settled that by writing the figures down when the money was taken, so the
 * receipt arrives here holding three numbers and a list of names.
 *
 * What it must NOT arrive holding is its own opinion about when a concession
 * line prints blank. A receipt showing "Concession: ₹0.00" beside a certificate
 * that leaves the line empty for the same family is two documents disagreeing
 * about whether a discount was considered — which is the exact contradiction
 * this module's header exists to prevent. So the scope stays with the caller
 * and every rule about presentation is here, in one copy.
 */
export function concessionFigures(input: {
  gross: number;
  discount: number;
  net: number;
  names: string[];
}): Record<string, string> {
  const { gross, discount, net, names } = input;

  return {
    total_gross: formatCurrency(gross),
    total_concession: discount > 0 ? formatCurrency(discount) : '',
    total_net: formatCurrency(net),
    concession_percent:
      discount > 0 && gross > 0
        ? `${String(Number(((discount / gross) * 100).toFixed(2)))}%`
        : '',
    concession_names: names.join(' · '),
    concession_count: names.length > 0 ? String(names.length) : '',
  };
}


/* -------------------------------------------------------------------------- */
/* The fine, and what is left to pay                                          */
/* -------------------------------------------------------------------------- */

/**
 * Money the school has decided not to collect, across every line of the card.
 *
 * `card.totals` carries no waived figure — each INSTALMENT does. That is what
 * made the same fault so quiet on the student's fee card until 2026-09-19: the
 * line table subtracted it and the headline did not, so a family with a ₹1,500
 * waiver against an ₹18,750 bill read as owing ₹12,250 at the top and ₹10,750
 * in the rows. The school chases the difference and the parent has a letter
 * saying it was forgiven.
 *
 * The certificates carried the identical fault for the identical reason, one
 * layer further out — on the piece of paper rather than on the screen.
 */
export function waivedTotal(card: StudentFeeCard): number {
  return card.heads.reduce(
    (sum, head) => sum + head.instalments.reduce((lines, line) => lines + (line.waived ?? 0), 0),
    0,
  );
}

/**
 * The balance: everything charged, less everything received and everything
 * forgiven.
 *
 * ── Why this and not the sum of the open lines ────────────────────────────
 * Because this module already decided, and said so on `DuesRow.openLines`:
 * *"What is this family's balance" is `outstanding`. "What can be settled at
 * the counter" is `openLines`.* They are different questions, and a family who
 * paid ₹15,000 towards nothing in particular with a ₹1,200 charge still open is
 * genuinely ₹13,800 in credit AND ₹1,200 collectable.
 *
 * A token called `{{total_balance}}` has to be the first of those. The second
 * is what a due certificate's own line table adds up to, and what its
 * `{{total_amount}}` already prints — so it is reachable without a token that
 * would invite a design to print two "balances" that disagree on purpose.
 *
 * ── Why it is floored ─────────────────────────────────────────────────────
 * A family who overpaid is in credit, not owed money by the school. The fee
 * card screen floors it for the same reason and shows the credit under its own
 * heading; a merge token cannot change its own caption, so a family in credit
 * reads ₹0.00 here rather than a negative on a document.
 *
 * `payable`, not `net`: what a family owes includes any tax the school charges
 * on it (0270). The two are the same figure where none is charged.
 */
export function openBalance(card: StudentFeeCard): number {
  return Math.max(0, card.totals.payable - card.received - waivedTotal(card));
}

/**
 * `{{total_fine}}`, `{{total_overdue}}` and `{{overdue_count}}` — the penalty
 * and what caused it.
 *
 * ── Why the three travel together ─────────────────────────────────────────
 * A fine printed on its own cannot be checked by the person reading it. "Late
 * fee ₹450" beside neither the amount that ran late nor the number of
 * instalments it ran on is a charge a parent can only accept or dispute, and
 * disputing it is a phone call. The overdue pair is what turns it into a
 * sentence the office can stand behind.
 *
 * ── What `total_fine` is, and what it is NOT ──────────────────────────────
 * It is the fine **as it stands today**, which is what `card.lateFee` means —
 * computed, never stored, and larger tomorrow. That is honest on a certificate,
 * which is dated and describes a moment.
 *
 * It is NOT what a CHALLAN prints. A challan carries no growing fine on purpose
 * (a slip issued Monday and paid Friday would collect the wrong penalty and
 * leave the line open), so `challanBody` fills `total_fine` from the FROZEN
 * arrear fine actually on the slip instead. Two documents, two scopes, both
 * true of themselves — the rule this module's header describes.
 *
 * Every one is blank rather than zero where nothing is late: a design carrying
 * a "Late fee" line unconditionally should show a gap on the ninety per cent of
 * families who are paid up, not assert that a penalty was considered.
 */
export function fineTokens(card: StudentFeeCard): Record<string, string> {
  return {
    total_fine: card.lateFee > 0 ? formatCurrency(card.lateFee) : '',
    total_overdue: card.overdueAmount > 0 ? formatCurrency(card.overdueAmount) : '',
    overdue_count: card.overdueCount > 0 ? String(card.overdueCount) : '',
  };
}

/**
 * `{{total_charged}}`, `{{total_paid}}` and `{{total_balance}}` — the bill in
 * three figures, and the same three the student's own fee card shows.
 *
 * The first two already printed on both certificates and were answered nowhere
 * else; 0536 registers them so they appear in the designer's panel, and answers
 * them on the challan too so a design that carries them is true on every fee
 * document rather than on two of the three.
 *
 * Unlike the fine, these print even at zero. A balance of ₹0.00 is the single
 * most useful thing a fee document can say — it is what a family asks for when
 * they are enrolling somewhere else — and blanking it would turn "you owe
 * nothing" into a document that appears to have failed to print.
 */
export function balanceTokens(card: StudentFeeCard | null): Record<string, string> {
  if (!card) return { total_charged: '', total_paid: '', total_balance: '' };

  return {
    total_charged: formatCurrency(card.totals.payable),
    total_paid: formatCurrency(card.received),
    total_balance: formatCurrency(openBalance(card)),
  };
}
