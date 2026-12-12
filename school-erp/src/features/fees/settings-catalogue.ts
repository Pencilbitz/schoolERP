import {
  AlarmClock,
  BadgePercent,
  BookOpen,
  CalendarClock,
  FileText,
  FileX,
  Hash,
  IndianRupee,
  Landmark,
  Layers,
  Percent,
  Receipt,
  ReceiptText,
  RotateCcw,
  ScrollText,
  Settings2,
  Tags,
  type LucideIcon,
} from '@/components/icons';

/**
 * Everything a school configures about money, in the order it has to be done.
 *
 * ── Why this is a catalogue and not a page of JSX ───────────────────────────
 * The fee module is nineteen screens, and which of them exist changes week to
 * week. Written as markup, the hub drifts from reality the first time one is
 * added and nobody remembers to come back — which is exactly what happened to
 * G1's route list before it was derived. Written as data, a screen arriving is
 * one line changing from `href: null` to a path.
 *
 * ── Why the unbuilt ones are listed at all ──────────────────────────────────
 * A hub that shows only what exists tells a school its fee module is finished.
 * Listing what is coming, marked and unclickable, is the difference between "we
 * have not built this" and "you cannot find it" — and the second is the one
 * that generates a support call.
 *
 * ── Why the sections carry the ordering, not the entries ────────────────────
 * The hub used to number all nineteen 01…19, because a wrapping grid reads in a
 * different order at every screen width. It is a grid again — the same grid as
 * every other settings group — so the sequence lives where a grid cannot throw
 * it away: in the order of the sections, and in a `sequence` line under each
 * one that says which of its screens has to be done before which. Five ordered
 * groups is a sequence somebody can hold; nineteen numbered rows was a list
 * they scrolled past.
 */

export interface FeeSettingEntry {
  title: string;
  description: string;
  icon: LucideIcon;
  tone: 'primary' | 'success' | 'warning' | 'info' | 'destructive' | 'neutral';
  /** Null while the screen does not exist. The tile is shown, greyed and badged. */
  href: string | null;
  /**
   * Overrides the greyed tile's "Coming next".
   *
   * Not every absent screen is an unbuilt one, and badging a decision "Coming
   * next" has a school waiting for a release that is not going to arrive.
   */
  badge?: string;
}

export interface FeeSettingSection {
  /** Anchor id, so the jump row can land on the section. */
  slug: string;
  title: string;
  description: string;
  /**
   * The one sentence of ordering this section carries — "categories before
   * types, types before structures". Omitted where the screens inside are
   * genuinely independent of one another and inventing an order would be a lie.
   */
  sequence?: string;
  entries: FeeSettingEntry[];
}

export const FEE_SETTINGS: FeeSettingSection[] = [
  {
    slug: 'structure',
    title: 'Fee Structure',
    description: 'What a fee is, which account it reports under, and what each class pays.',
    sequence:
      'Do these in order. A head needs a ledger. A structure needs heads and a schedule. Nothing can be collected until a structure exists.',
    entries: [
      {
        title: 'Fee Categories',
        description: 'Group students into fee categories for differentiated billing',
        icon: Layers,
        tone: 'success',
        href: '/fees/categories',
      },
      {
        title: 'Fee Heads',
        description: 'Define types of fees such as tuition, transport, and activity',
        icon: Tags,
        tone: 'warning',
        href: '/fees/types',
      },
      {
        /*
         * Listed straight after Fee Type because that is the order the work
         * happens in: a head's editor asks which ledger it belongs to, and a
         * bursar who meets that question with an empty picker has to leave the
         * screen to answer it.
         */
        title: 'Fee Ledgers',
        description: 'The accounts your collection is reported under, and several fee heads usually share one',
        icon: BookOpen,
        tone: 'neutral',
        href: '/fees/ledgers',
      },
      {
        title: 'Instalment Plans',
        description: 'Configure instalment schedules and due date timelines',
        icon: CalendarClock,
        tone: 'info',
        href: '/fees/schedules',
      },
      {
        title: 'Class Fee Structure',
        description: 'Assign fees to student categories, classes, and sessions',
        icon: IndianRupee,
        tone: 'primary',
        href: '/fees/structures',
      },
    ],
  },
  {
    slug: 'adjustments',
    title: 'Adjustments',
    description: 'Everything that moves a figure after the structure has set it.',
    /*
     * "Student Fee Dues" used to be the fourth tile here, and it did not belong
     * on a settings hub at all: nothing on that screen is configured. It is a
     * register a clerk works from every morning and a place messages are sent
     * from, which is the definition of the counter side of this module — so it
     * now lives under Fees → Collection, beside Collect Fee, and this section
     * is named for what actually remains in it.
     */
    sequence:
      'The switches above the fine rules — what a rule may attach to, who is spared, and the ceiling on one family — are on the same screen as the rules, in its lower half.',
    entries: [
      {
        /*
         * One entry, because it is now one screen.
         *
         * The switches above the rules — the mapping method, which date each
         * head is fined from, who is spared, the ceiling on one family — were
         * listed here separately while they had their own page, on the argument
         * that a screen the hub does not name has not been shipped. They are no
         * longer a screen: they are the lower half of the register, beside a
         * panel that works out what they cost a family. Two tiles to one href
         * would tell a bursar there are two places to go and then take them to
         * the same one, so the description names both halves instead.
         */
        title: 'Late Fee Fines',
        description:
          'Late payment rules, the fee lines they apply to, what a returned cheque costs, and the settings that apply to every rule',
        icon: AlarmClock,
        tone: 'destructive',
        href: '/fees/fines',
      },
      {
        title: 'Concession Types',
        description: 'Define fee waiver and concession schemes for eligible students',
        icon: BadgePercent,
        tone: 'warning',
        href: '/fees/concessions',
      },
    ],
  },
  {
    slug: 'collection',
    title: 'Collection & Banking',
    description: 'What the counter offers, and where the money lands once it is taken.',
    entries: [
      {
        title: 'Counter Settings',
        description: 'Configure general fee collection and counter settings',
        icon: Settings2,
        tone: 'success',
        href: '/settings/fee-collection',
      },
      {
        title: 'Bank Accounts & Routing',
        description:
          'Bank accounts, and which class, head or instalment settles into each',
        icon: Landmark,
        tone: 'warning',
        href: '/fees/banking',
      },
    ],
  },
  {
    slug: 'numbering',
    title: 'Numbering & Tax',
    description: 'The number series a document is stamped from, and the tax applied to it.',
    /*
     * "Fee Receipt" was listed here too, and the screen behind it is now gone.
     *
     * It showed the next number — read straight back from the autonumbering
     * screen above, editable nowhere — and an editor for a footer that only the
     * BUILT-IN receipt layout ever printed: a designed template was never
     * offered it as a merge field, so a school with a template typed a footer,
     * was told it saved, and printed receipts without it. A receipt's footer is
     * part of its design and is written in the designer, where every starter
     * already ships one.
     */
    entries: [
      {
        title: 'Fee Number Series',
        description:
          'The number series for receipts, challans, refund vouchers and the two fee certificates',
        icon: Hash,
        tone: 'success',
        href: '/settings/fee-numbering',
      },
      {
        title: 'Tax on Fees',
        description:
          'The rate charged on a fee, whether the price list is before or after it, and the heads that are exempt',
        icon: Percent,
        tone: 'warning',
        href: '/settings/fee-tax',
      },
    ],
  },
  {
    slug: 'printables',
    title: 'Printables',
    description: 'The paper a family is handed, and what is laid out on it.',
    /*
     * All four are one screen now — /settings/fee-printables, a tab each — so
     * every tile below lands on the same page with a different tab open.
     *
     * Four tiles rather than one, deliberately. The screens were merged because
     * they were the same screen four times over; the DOCUMENTS were not, and a
     * bursar hunting for "fee due certificate" searches this hub for those three
     * words. One tile called "Fee Documents" would hide four things behind a
     * name nobody is looking for.
     */
    sequence: 'Receipt first — it is the one printed every day.',
    entries: [
      {
        title: 'Receipt Design',
        description: 'Design the printable template for fee receipts',
        icon: ReceiptText,
        tone: 'success',
        href: '/settings/fee-printables?doc=receipt',
      },
      {
        title: 'Bank Challan Design',
        description: 'Configure bank challan layout for fee payment',
        icon: FileText,
        tone: 'warning',
        href: '/settings/fee-printables?doc=challan',
      },
      {
        title: 'Fee Paid Certificate',
        description: 'Design the paid fee certificate print template',
        icon: Receipt,
        tone: 'info',
        href: '/settings/fee-printables?doc=paid-certificate',
      },
      {
        title: 'Fee Due Certificate',
        description: 'Configure the fee due certificate print template',
        icon: ScrollText,
        tone: 'neutral',
        href: '/settings/fee-printables?doc=due-certificate',
      },
      {
        title: 'Cancellation Note',
        description: 'Design the note handed over when a receipt is cancelled or a cheque returns',
        icon: FileX,
        tone: 'destructive',
        href: '/settings/fee-printables?doc=cancellation-note',
      },
      {
        title: 'Refund Voucher',
        description: 'Design the voucher for money paid back to a family',
        icon: RotateCcw,
        tone: 'warning',
        href: '/settings/fee-printables?doc=refund-voucher',
      },
    ],
  },
];

/** How many of them are actually reachable. Printed on the page. */
export function feeSettingsBuilt(): { built: number; total: number } {
  const all = FEE_SETTINGS.flatMap((section) => section.entries);
  return { built: all.filter((entry) => entry.href).length, total: all.length };
}
