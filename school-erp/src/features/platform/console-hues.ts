import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  CreditCard,
  Globe,
  HandCoins,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  LifeBuoy,
  Lock,
  Package,
  Plug,
  Repeat,
  ScrollText,
  Settings,
  ShieldCheck,
  ToggleLeft,
  UsersRound,
  type LucideIcon,
} from '@/components/icons';

import type { ConsoleModule } from '@/features/platform/permissions';

/**
 * One hue and one glyph per console module.
 *
 * The tenant app learnt this lesson first (`lib/hue.ts`, `shared/hue-panel.tsx`):
 * a product with forty screens reads as one product only when each screen keeps
 * the same colour every time you open it. The console had none of that — every
 * page was the same grey title over the same grey tiles, so "am I in Plans or in
 * Subscriptions?" was a question you answered by reading, not by looking.
 *
 * Two rules, both borrowed from `lib/hue.ts`:
 *
 *  * The numbers are oklch hues at ONE lightness, so no screen's colour reads as
 *    brighter — and therefore more important — than its neighbour's.
 *  * Colour is never the only signal. Every header below it still carries the
 *    module's name, its glyph and its words.
 *
 * Grouped the way the sidebar groups them, and spread far enough apart within a
 * group that two screens an operator flips between (Plans ↔ Subscriptions,
 * Monitoring ↔ Audit) never land in the same family.
 */
export const CONSOLE_HUES: Record<ConsoleModule, number> = {
  /* Overview */
  overview: 258, // info blue — the front door

  /* Tenants */
  tenants: 232, // the console's neutral-blue anchor
  tenant_pii: 350, // personal data, deliberately the alarm end of the wheel

  /* Revenue */
  plans: 292, // violet
  subscriptions: 152, // green — recurring money
  billing: 172, // teal — money that has been invoiced
  partners: 32, // amber — money going OUT, which is the opposite of the two above

  /* Platform */
  domains: 208,
  licenses: 72, // gold
  features: 320, // magenta
  template_library: 268,
  integrations: 196,
  settings: 232,

  /* Operations */
  support: 42, // orange
  monitoring: 16, // red — the page you open when something is wrong
  notifications: 112, // lime

  /* Insight */
  reports: 248,

  /* Governance */
  audit: 300,
  operators: 138,
  security: 350,
};

/** The glyph a module wears in its own header, matching its sidebar entry. */
export const CONSOLE_ICONS: Record<ConsoleModule, LucideIcon> = {
  overview: LayoutDashboard,
  tenants: Building2,
  tenant_pii: Lock,
  plans: Package,
  subscriptions: Repeat,
  billing: CreditCard,
  partners: HandCoins,
  domains: Globe,
  licenses: KeyRound,
  features: ToggleLeft,
  template_library: LayoutTemplate,
  integrations: Plug,
  settings: Settings,
  support: LifeBuoy,
  monitoring: Activity,
  notifications: Bell,
  reports: BarChart3,
  audit: ScrollText,
  operators: UsersRound,
  security: ShieldCheck,
};

/** Falls back to the console's anchor hue rather than to no colour at all. */
export function consoleHue(module: ConsoleModule | undefined): number {
  return module ? CONSOLE_HUES[module] : CONSOLE_HUES.tenants;
}
