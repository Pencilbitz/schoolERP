import type { TemplateKind } from '@/types/database';

/**
 * The documents a fee counter prints, as one list.
 *
 * ── Why they are a list and not a screen each ───────────────────────────────
 * A receipt, a challan, the two fee certificates and the two papers that go out
 * when money comes back are the same object seen from six angles: one row in `document_templates`, one designer, one class
 * mapping, one numbering run. They were four settings screens because they were
 * built on four different afternoons, and the cost showed up in the hub — a
 * bursar laying out this school's stationery opened Printables, picked one of
 * four tiles, designed a receipt, went back, picked the next tile, and had no
 * way to see the challan and the receipt side by side even though the two are
 * handed over the same counter an hour apart.
 *
 * ── The two that go the other way (0276) ───────────────────────────────────
 * Everything above says money came in, or is owed. A cancellation note says a
 * receipt this school wrote is void, and a refund voucher says money went back
 * — and neither had a design at all. The refund had even had a NUMBER since
 * 0067; there was simply no paper to print it on. They sit on the same screen
 * as the other four because a bursar laying out stationery is laying out all of
 * it, and because the note has to look like it came out of the same office as
 * the receipt it cancels.
 *
 * One screen with a tab each. The tabs are links rather than a client tab set,
 * for the reason `/students/letters` gives: each tab is a DIFFERENT query, the
 * page renders on the server, and a tab that only swapped what was already
 * downloaded would mean fetching all four galleries on every visit and paying
 * for three nobody opened.
 *
 * ── Why the designer routes did not move ───────────────────────────────────
 * `/settings/fee-challan/<id>` is a link a school has bookmarked, a breadcrumb
 * in a screenshot, and — through `TEMPLATE_GALLERY` — the path every "Use this"
 * and every card click builds. Collapsing four galleries into one is a change
 * to where designs are LISTED; where a design is EDITED is left exactly where
 * it was, and the four old gallery URLs redirect here rather than 404.
 */
export interface FeePrintable {
  /** What `?doc=` carries. Short, because it is typed and shared. */
  slug: string;
  kind: TemplateKind;
  /** On the tab. */
  label: string;
  /** Under the tab, and under the page title once the tab is active. */
  hint: string;
  /** The page title while this tab is open. */
  title: string;
  description: string;
  /**
   * Where a design of this kind is edited — unchanged from when each kind had
   * a gallery of its own. Kept here as well as in `TEMPLATE_GALLERY` so the
   * designer's own breadcrumb can point back at the right tab without the
   * templates module having to know that fees has tabs at all.
   */
  designerBase: string;
}

/** The screen the four now share. */
export const FEE_PRINTABLES_PATH = '/settings/fee-printables';

export const FEE_PRINTABLES: FeePrintable[] = [
  {
    slug: 'receipt',
    kind: 'receipt',
    label: 'Fee Receipt',
    hint: 'Handed over at the counter',
    title: 'Fee Receipt',
    description:
      'The receipt a parent is given at the counter. You can have one design for each set of classes and fee heads, each with its own numbering.',
    designerBase: '/settings/fee-receipt-templates',
  },
  {
    slug: 'challan',
    kind: 'fee_challan',
    label: 'Fee Challan',
    hint: 'Carried to the bank',
    title: 'Fee Challan',
    description:
      'The slip a parent takes to the bank, printed in three copies, showing the amount payable and the account it goes into. Every challan printed is numbered and saved, so the stamped copy the bank returns can be matched to it.',
    designerBase: '/settings/fee-challan',
  },
  {
    slug: 'paid-certificate',
    kind: 'fee_paid_certificate',
    label: 'Paid Fee Certificate',
    hint: 'What a family has paid',
    title: 'Paid Fee Certificate',
    description:
      'A statement of what a family has paid this academic year, receipt by receipt. This is the document a parent files with an income tax return.',
    designerBase: '/settings/fee-paid-certificate',
  },
  {
    slug: 'due-certificate',
    kind: 'fee_due_certificate',
    label: 'Fee Due Certificate',
    hint: 'What is still outstanding',
    title: 'Fee Due Certificate',
    description:
      'A statement of the amount still unpaid, listed fee head by fee head. It can be given at the counter, attached to a reminder, or asked for before a transfer certificate is issued.',
    designerBase: '/settings/fee-due-certificate',
  },
  {
    slug: 'cancellation-note',
    kind: 'fee_cancellation_note',
    label: 'Cancellation Note',
    hint: 'A receipt made void',
    title: 'Cancellation Note',
    description:
      'The document given to a family whose receipt has been cancelled, or whose cheque was returned. It has its own number, and it names the receipt it cancels and what was reversed. Without it, the school has told a family their receipt is void but given them nothing in writing to show it.',
    designerBase: '/settings/fee-cancellation-note',
  },
  {
    slug: 'wallet-receipt',
    kind: 'fee_wallet_receipt',
    label: 'Wallet Deposit Receipt',
    hint: 'Money left to be held',
    title: 'Wallet Deposit Receipt',
    description:
      'The document a family is given when they leave money with the school towards future fees. It has its own number, and it says clearly that it does not settle any fee yet. The fee receipt cannot be used for this. Its whole layout shows which instalments were paid, so a parent given one for a deposit would believe they had paid fees that are still due.',
    designerBase: '/settings/fee-wallet-receipt',
  },
  {
    slug: 'refund-voucher',
    kind: 'fee_refund_voucher',
    label: 'Refund Voucher',
    hint: 'Money going back',
    title: 'Refund Voucher',
    description:
      'The voucher for money refunded to a family. It shows what was refunded, which receipt it was refunded against, and who approved it. Refunds have always carried a number, and this is the document it is printed on.',
    designerBase: '/settings/fee-refund-voucher',
  },
];

/** The tab a `?doc=` names, or the receipt — which is what a counter prints most. */
export function feePrintableFor(slug: string | undefined): FeePrintable {
  return FEE_PRINTABLES.find((doc) => doc.slug === slug) ?? FEE_PRINTABLES[0];
}

/** The tab a kind is listed under, for a designer linking back to its gallery. */
export function feePrintableForKind(kind: TemplateKind): FeePrintable | undefined {
  return FEE_PRINTABLES.find((doc) => doc.kind === kind);
}

/** This screen, opened on one document's tab. */
export function feePrintableHref(slug: string): string {
  return `${FEE_PRINTABLES_PATH}?doc=${slug}`;
}
