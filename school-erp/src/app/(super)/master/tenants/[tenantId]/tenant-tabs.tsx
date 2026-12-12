'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/utils';

interface Tab {
  segment: string;
  label: string;
  /** Specified but not yet built — shown muted with a "Soon" marker. */
  planned?: boolean;
  /**
   * Hidden unless the layout says this operator holds the module.
   *
   * Only the credential tabs use it. Every other tab is readable by anyone who
   * can open the tenant at all, so filtering them would be noise; these two are
   * granted to three operator roles out of eight, and a tab that is always
   * visible and always redirects is worse than no tab.
   */
  module?: 'integrations';
}

const TABS: Tab[] = [
  { segment: '', label: 'Overview' },
  { segment: 'usage', label: 'Usage' },
  { segment: 'users', label: 'Users' },
  { segment: 'subscription', label: 'Subscription' },
  { segment: 'integrations', label: 'Integrations', module: 'integrations' },
  { segment: 'payment-accounts', label: 'Payment accounts', module: 'integrations' },
  // Built: the school's ledger, its payer identity, and which services its
  // order actually meters. No longer `planned`.
  { segment: 'billing', label: 'Billing' },
  { segment: 'domains', label: 'Domains' },
  { segment: 'activity', label: 'Activity' },
  { segment: 'danger', label: 'Danger zone' },
];

/**
 * Record-detail navigation.
 *
 * Links rather than a client tab widget, so each tab is its own route: it is
 * shareable, back-button correct, and only fetches its own data when opened.
 */
export function TenantTabs({
  tenantId,
  canSeeIntegrations,
}: {
  tenantId: string;
  /** Decided on the server, where the operator's role actually lives. */
  canSeeIntegrations: boolean;
}) {
  const pathname = usePathname();
  const base = `/master/tenants/${tenantId}`;

  return (
    <nav className="-mb-px flex gap-1 overflow-x-auto border-b" aria-label="School sections">
      {TABS.filter((tab) => tab.module !== 'integrations' || canSeeIntegrations).map((tab) => {
        const href = tab.segment ? `${base}/${tab.segment}` : base;
        const active = pathname === href;

        return (
          <Link
            key={tab.segment || 'overview'}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              active
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
            )}
          >
            {tab.label}
            {tab.planned && (
              <span className="rounded bg-muted px-1 py-0.5 text-[0.625rem] text-muted-foreground">
                Soon
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
