import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  CreditCard,
  FileSignature,
  FileText,
  Globe,
  HandCoins,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  LifeBuoy,
  MessagesSquare,
  Package,
  Plug,
  Repeat,
  ScrollText,
  Settings,
  ShieldCheck,
  ToggleLeft,
  type LucideIcon,
  UsersRound,
} from '@/components/icons';

import type { ConsoleModule } from '@/features/platform/permissions';

/**
 * Shared by both runtimes, so this file must NOT be `'use client'`.
 *
 * It was, and the console 500'd on every request with `CONSOLE_NAV.map is not a
 * function`: a server component importing a *value* from a `'use client'`
 * module receives a client-reference proxy, not the array. The layout filters
 * the navigation on the server, so it needs the real thing.
 *
 * The icons still come from `@/components/icons` — that re-export is `'use
 * client'`, which turns each icon into a serializable client reference and is
 * precisely what lets a filtered group be passed from this server layout into
 * the client sidebar as a prop.
 */

export interface ConsoleNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  module: ConsoleModule;
  /** Match only the exact path (used for the console root). */
  exact?: boolean;
  /** Rendered as a muted "Soon" chip — the module is specified but unbuilt. */
  planned?: boolean;
  /**
   * Extra terms the command palette matches on, beyond the label.
   *
   * Search fodder, never shown. It holds the words somebody might TYPE —
   * including the ones this console deliberately stopped saying, so an operator
   * who still thinks "tenant" or "audit" lands on the right screen.
   */
  keywords?: string[];
  /**
   * One short line under the label, on the dashboard's launcher.
   *
   * The launcher used to print the first three `keywords` instead, which put
   * "mrr · renewals · trials" and "tenants · schools · customers" on screen —
   * the private vocabulary, displayed as if it were a description.
   */
  blurb?: string;
}

export interface ConsoleNavGroup {
  label: string;
  items: ConsoleNavItem[];
  /** Groups below the fold start collapsed; the active group always opens. */
  defaultCollapsed?: boolean;
}

/**
 * Every console route lives under `/master`.
 *
 * A single prefix keeps the middleware rule to one line, prevents collisions
 * with tenant routes that share obvious names (`/settings`, `/reports`), and
 * makes it impossible to land on a console screen from a tenant subdomain by
 * accident. IA follows docs/architecture/super-admin/00-README.md §0.4.
 *
 * The prefix was `/console` until 2026-08-21, and `/schools` before that. Both
 * still resolve — see `app/(super)/console/[[...rest]]/page.tsx`, which forwards
 * the whole tail — so no link that ever left this building breaks.
 */
/**
 * Every console route lives under `/master`.
 *
 * A single prefix keeps the middleware rule to one line, prevents collisions
 * with tenant routes that share obvious names (`/settings`, `/reports`), and
 * makes it impossible to land on a console screen from a tenant subdomain by
 * accident.
 *
 * The prefix was `/console` until 2026-08-21, and `/schools` before that. Both
 * still resolve — see `app/(super)/console/[[...rest]]/page.tsx`, which forwards
 * the whole tail — so no link that ever left this building breaks.
 *
 * ── The order is the business, not the database ────────────────────────────
 * Groups and items run in the order work actually happens, top to bottom:
 *
 *   an enquiry arrives → it becomes an application → a purchase order is
 *   signed → the school exists, is subscribed, gets an address and its
 *   gateways → it is billed, and whoever introduced it is paid.
 *
 * So Enquiries, Applications and Purchase orders are one group in that
 * sequence, and the per-school screens — Subscriptions, Domains, Integrations —
 * sit with the school rather than three groups apart. The grouping used to
 * follow the architecture document's module list, which put Domains beside
 * Licenses because both are "platform" and Enquiries beside Support because
 * both are "operations" — true of the code, and no help at all to somebody
 * working a deal from top to bottom.
 *
 * Every item is still gated by `can(access, item.module, 'view')` in the
 * layout, so this file is an ORDER, never a grant: a role that cannot open
 * Billing never receives the entry, wherever it sits.
 */
export const CONSOLE_NAV: ConsoleNavGroup[] = [
  {
    label: 'Overview',
    items: [
      {
        href: '/master',
        blurb: 'The numbers that say how the business is doing',
        label: 'Dashboard',
        icon: LayoutDashboard,
        module: 'overview',
        exact: true,
        // Not `planned` any more, for the reason Monitoring gives below: the
        // screen reports real tenant, revenue, usage, error and growth figures
        // now, and a "Soon" chip over a working dashboard teaches an operator
        // to skip the one page that answers most of their questions. What is
        // still missing — period deltas, the MRR waterfall, per-operator widget
        // layout — the page lists in its own footer.
        keywords: ['home', 'kpi', 'metrics', 'health', 'mrr'],
      },
    ],
  },
  {
    label: 'Sales',
    items: [
      {
        /*
          Rides the `support` grant rather than introducing an `enquiries`
          module. Adding one to `ConsoleModule` means a new column in the
          permission matrix for every role, and the people who answer inbound
          contact are exactly the people support is already granted to.
        */
        href: '/master/enquiries',
        blurb: 'Demo requests from the website',
        label: 'Enquiries',
        icon: Inbox,
        module: 'support',
        keywords: ['leads', 'walkthrough', 'demo', 'contact', 'website', 'excel'],
      },
      {
        /*
          Rides the `tenants` grant rather than introducing an `onboarding`
          module, on the same reasoning the Enquiries entry below gives: a new
          `ConsoleModule` is a new column in the permission matrix for every
          role, and the people who onboard a school are exactly the people
          tenant access is already granted to. The three DECISIONS inside the
          module are separated by action rather than by module —
          `tenants.approve` admits the school, `subscriptions.approve` prices
          it, `billing.approve` bills it — so one person cannot wave a school
          all the way through on their own.
        */
        href: '/master/onboarding',
        blurb: 'Schools applying to join, and where each one has reached',
        label: 'Applications',
        icon: FileText,
        module: 'tenants',
        keywords: [
          'application',
          'new school',
          'purchase order',
          'po',
          'approval',
          'provision',
          'sign up',
          'contract',
        ],
      },
      {
        href: '/master/onboarding/purchase-orders',
        blurb: 'Signed terms: rate per student and when billing starts',
        label: 'Purchase orders',
        icon: FileSignature,
        module: 'subscriptions',
        keywords: ['po', 'contract', 'rate per student', 'commercials', 'terms', 'agreement'],
      },
    ],
  },
  {
    label: 'Schools',
    items: [
      {
        href: '/master/tenants',
        blurb: 'Every school, its plan and how much it uses',
        label: 'All schools',
        icon: Building2,
        module: 'tenants',
        keywords: ['tenants', 'schools', 'customers', 'accounts', 'organisations'],
      },
      {
        href: '/master/subscriptions',
        blurb: 'What each school pays, and when it renews',
        label: 'Subscriptions',
        icon: Repeat,
        module: 'subscriptions',
        keywords: ['mrr', 'renewals', 'trials', 'upgrades', 'churn'],
      },
      {
        href: '/master/domains',
        blurb: 'The web address each school is reached on',
        label: 'Domains',
        icon: Globe,
        module: 'domains',
        keywords: ['dns', 'ssl', 'subdomain', 'custom domain', 'https'],
      },
      {
        href: '/master/integrations',
        blurb: 'Email, SMS, WhatsApp and payment accounts',
        label: 'Integrations',
        icon: Plug,
        module: 'integrations',
        keywords: ['smtp', 'sms gateway', 'whatsapp', 'payment', 'api keys', 'credentials', 'providers'],
      },
    ],
  },
  {
    label: 'Money',
    items: [
      {
        href: '/master/plans',
        blurb: 'What you sell: prices, limits and features',
        label: 'Plans',
        icon: Package,
        module: 'plans',
        keywords: ['pricing', 'tiers', 'quotas', 'packages'],
      },
      {
        /*
          Rides its own `partners` module rather than `billing`: the rows name
          a person's PAN and bank account, and the roles that may read fifty
          schools' invoices are not automatically the roles that may read
          eleven people's bank details.
        */
        href: '/master/partners',
        blurb: 'Who introduced a school, and the share they are paid each month',
        label: 'Channel partners',
        icon: HandCoins,
        module: 'partners',
        keywords: [
          'commission',
          'agent',
          'reseller',
          'referral',
          'payout',
          'share',
          'tds',
        ],
      },
      {
        href: '/master/billing',
        blurb: 'Invoices, payments and chasing what is unpaid',
        label: 'Billing',
        icon: CreditCard,
        module: 'billing',
        // Not `planned` any more: the screen issues real subscription invoices,
        // on each school's own monthly / half-yearly / yearly cadence, and
        // records payments against them (0582). What is still deferred — GST
        // returns, credit notes, the dunning board, invoice PDFs — the page
        // lists in its own "Not in this build yet" footer.
        keywords: ['invoices', 'payments', 'gst', 'tax', 'refunds', 'dunning'],
      },
    ],
  },
  {
    label: 'Platform',
    items: [
      {
        href: '/master/template-library',
        blurb: 'Document designs every school can copy',
        label: 'Template library',
        icon: LayoutTemplate,
        module: 'template_library',
        keywords: ['designs', 'documents', 'receipt', 'certificate', 'starter', 'thumbnail'],
      },
      {
        href: '/master/features',
        blurb: 'Turn a feature on for some schools before all',
        label: 'Features',
        icon: ToggleLeft,
        module: 'features',
        // Not `planned` since 0622: rollout, plan targeting, per-school
        // overrides and the kill switch are all real, and the resolver answers
        // "why does this school see this" in its own words.
        keywords: ['flags', 'rollout', 'beta', 'kill switch', 'toggle', 'override'],
      },
      {
        href: '/master/licenses',
        blurb: 'Seats, activation and expiry',
        label: 'Licenses',
        icon: KeyRound,
        module: 'licenses',
        // Not `planned` since 0622: issue, renew, suspend, revoke, seats
        // against the real roll, and the staged lapse are all real. What
        // remains is ENFORCEMENT — the phases are shown, nothing is locked.
        keywords: ['seats', 'activation', 'expiry', 'keys'],
      },
      {
        href: '/master/settings',
        blurb: 'Our legal identity, GST, and what each service costs',
        label: 'Settings',
        icon: Settings,
        module: 'settings',
        // Not `planned` since 0620, for the reason Monitoring gives above: the
        // seller identity, the GST rules and the service rate card are real,
        // and this is the only screen that can set `home_state_code` — without
        // which every invoice is taxed IGST. A "Soon" chip over the one screen
        // that fixes the tax on every invoice would be actively misleading. The
        // rest of the spec (providers, secrets, maintenance windows) is not
        // built, and the page says so in its own footer.
        keywords: [
          'gst', 'tax', 'rate card', 'sms rate', 'hsn', 'sac', 'gstin', 'upi',
          'bank', 'invoice prefix', 'providers', 'smtp', 'sms gateway',
          'templates', 'maintenance',
        ],
      },
    ],
  },
  {
    label: 'Help & health',
    items: [
      {
        href: '/master/support',
        blurb: 'Tickets from schools, and how fast they are answered',
        label: 'Support',
        icon: LifeBuoy,
        module: 'support',
        // Not `planned` since 0622: the queue, the first-reply target,
        // internal notes and assignment are real. Business-hours SLA and email
        // intake are what remain.
        keywords: ['tickets', 'sla', 'knowledge base', 'help desk'],
      },
      {
        href: '/master/monitoring',
        blurb: 'What broke, what was delivered, what is slow',
        label: 'Health & errors',
        icon: Activity,
        module: 'monitoring',
        // Not `planned` since 0345: the error log is real and reading it is how
        // a support call gets answered. The rest of the spec — health, queues,
        // the cron dead-man switch, incidents — is not built, and the page says
        // so in its own footer rather than through a badge that would hide the
        // one part that works.
        keywords: ['health', 'errors', 'incidents', 'jobs', 'queues', 'uptime'],
      },
      {
        href: '/master/messages',
        blurb: 'Every SMS, email and OTP: who, what, and why it failed',
        label: 'Message log',
        icon: MessagesSquare,
        module: 'monitoring',
        // 0633. One row per message across every school, and the SMS and email
        // totals per school that the platform charges by. Health & errors
        // counts; this one answers "did this OTP go, and why not".
        keywords: [
          'sms', 'otp', 'email', 'delivery', 'failed', 'message log',
          'sms count', 'sms credits', 'usage', 'alerts',
        ],
      },
      {
        href: '/master/notifications',
        blurb: 'Messages sent to every school at once',
        label: 'Notifications',
        icon: Bell,
        module: 'notifications',
        // Not `planned` since 0622: composing, audiences, the pre-send count
        // and cost, and the per-school delivery log are real. DELIVERY is what
        // remains — the page says so plainly in its own footer.
        keywords: ['broadcast', 'delivery', 'email', 'sms', 'push'],
      },
    ],
  },
  {
    label: 'Reporting',
    defaultCollapsed: true,
    items: [
      {
        href: '/master/reports',
        blurb: 'Revenue, growth, usage and arrears, as downloads',
        label: 'Reports',
        icon: BarChart3,
        module: 'reports',
        // Not `planned`: five real panels over twelve months, each exporting
        // CSV. The report BUILDER and scheduled delivery are what remain, and
        // the page says so in its own footer.
        keywords: ['export', 'revenue report', 'growth', 'csv', 'arrears', 'ageing', 'hsn', 'gstr'],
      },
    ],
  },
  {
    label: 'Access & audit',
    defaultCollapsed: true,
    items: [
      {
        href: '/master/audit',
        blurb: 'Every change our team made inside a school',
        label: 'Activity log',
        icon: ScrollText,
        module: 'audit',
        keywords: ['audit', 'logs', 'history', 'impersonation', 'rollback'],
      },
      {
        href: '/master/operators',
        blurb: 'Who on our side can open this console',
        label: 'Console users',
        icon: UsersRound,
        module: 'operators',
        keywords: ['operators', 'users', 'roles', 'permissions', 'sessions', '2fa', 'mfa'],
      },
      {
        href: '/master/security',
        blurb: 'API keys, rate limits and IP rules',
        label: 'Security',
        icon: ShieldCheck,
        module: 'security',
        // Not `planned` since 0622: keys, scopes, expiry, address rules and
        // secret ages are all real. ENFORCEMENT is what remains — the page
        // says so in its own footer.
        keywords: ['api keys', 'rate limit', 'ip rules', 'secrets'],
      },
    ],
  },
];

export const ALL_CONSOLE_NAV_ITEMS: ConsoleNavItem[] = CONSOLE_NAV.flatMap((g) => g.items);

export function isActiveConsoleRoute(pathname: string, item: ConsoleNavItem): boolean {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}
