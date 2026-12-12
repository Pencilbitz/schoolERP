import {
  Banknote,
  BookOpen,
  ChartNoAxesColumn,
  CircleOff,
  HandCoins,
  Layers,
  LayoutDashboard,
  Receipt,
  ReceiptText,
  Route,
  TrendingDown,
  Undo2,
  Wallet,
  type LucideIcon,
} from '@/components/icons';

/**
 * The fee module's working screens — the counter and the registers.
 *
 * ── Why this is a second catalogue and not more rows in the first ───────────
 * `settings-catalogue.ts` is what a school CONFIGURES, once, in an order. This
 * is what a school DOES, every day, in no order at all. They are different
 * questions asked by different people at different times: a bursar sets up fee
 * types in August and never looks again; a clerk opens the counter at eight
 * every morning.
 *
 * Merging them would produce a twenty-six item index, which is not an index —
 * it is a second page to read before you can navigate. Split, each side is a
 * list you can take in at a glance, and the standing index shows whichever one
 * matches the screen you are on.
 *
 * ── One screen belongs to exactly one list ─────────────────────────────────
 * A screen that appears in both indexes switches the index underneath you when
 * you arrive, which is worse than the extra click it saves. Banking is the
 * borderline case and stays in the setup catalogue: choosing which account a
 * head settles into is done once a year.
 *
 * Dues used to be argued the same way and it was wrong. Nothing on that screen
 * is configured — it lists who has not paid and it sends them the demand, which
 * is work, done daily, by the person who opens the counter. It is listed here
 * now, under Demand, and it has been taken out of the settings hub entirely.
 */

export interface FeeWorkEntry {
  title: string;
  icon: LucideIcon;
  href: string;
}

export interface FeeWorkSection {
  title: string;
  entries: FeeWorkEntry[];
}

export const FEE_WORKSPACE: FeeWorkSection[] = [
  {
    title: 'Counter',
    entries: [
      { title: 'Overview', icon: LayoutDashboard, href: '/fees' },
      { title: 'Collect fee', icon: HandCoins, href: '/fees/collect' },
      { title: 'Receipts', icon: Receipt, href: '/fees/collection' },
      { title: 'Day book', icon: BookOpen, href: '/fees/daybook' },
    ],
  },
  {
    title: 'Demand',
    entries: [
      { title: 'Dues & defaulters', icon: TrendingDown, href: '/fees/dues' },
      { title: 'Challans', icon: ReceiptText, href: '/fees/challans' },
    ],
  },
  {
    title: 'Money back',
    entries: [
      /*
       * Wallets lead the section, and the section is the right one (0281). A
       * balance the school is holding is money it may have to give back — the
       * same shelf as a refund and a write-off — and the screen's own year-end
       * question is "who are we still holding money for". Filing it under
       * Counter would have put it beside the tools for taking money in, which
       * is the half of its job it does least.
       */
      { title: 'Fee wallets', icon: Wallet, href: '/fees/wallets' },
      { title: 'Refunds', icon: Undo2, href: '/fees/refunds' },
      { title: 'Waivers', icon: Banknote, href: '/fees/waivers' },
      { title: 'Cancel a receipt', icon: CircleOff, href: '/fees/cancel' },
    ],
  },
  {
    title: 'Behind the counter',
    entries: [
      { title: 'Reports', icon: ChartNoAxesColumn, href: '/fees/reports' },
      { title: 'Category changes', icon: Layers, href: '/fees/reports/category-changes' },
      { title: 'Banking & fee routing', icon: Route, href: '/fees/banking' },
    ],
  },
];
