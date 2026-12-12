import type { Metadata } from 'next';
import Link from 'next/link';

import { FileText, Plus, ReceiptText } from '@/components/icons';
import {
  ConsolePageHeader,
  ProcessSteps,
  type ProcessStep,
} from '@/components/console/console-page';
import { Button } from '@/components/ui/button';
import { can } from '@/features/platform/permissions';
import {
  filterApplications,
  listApplications,
  listPurchaseOrders,
  summariseOnboarding,
} from '@/features/platform/onboarding/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { ApplicationsTable } from './applications-table';

export const metadata: Metadata = { title: 'New schools · Console' };
export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function compactMoney(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)} L`;
  if (amount >= 1_000) return `₹${(amount / 1_000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

/**
 * Where a school starts.
 *
 * ── Why this screen is the list of APPLICATIONS and not of tenants ────────
 * A tenant is the LAST thing that happens. Before it there is a school whose
 * details have been keyed and approved, and a purchase order that has been
 * signed and approved — and for most of the week, the records an operator
 * needs to act on are the ones that are not tenants yet. The tenants list
 * answers "who is live"; this one answers "who is in the pipeline, and what is
 * each of them waiting for".
 *
 * ── The stat strip is a worklist, not a dashboard ─────────────────────────
 * Every tile here is a queue with somebody's name on it: applications waiting
 * for a decision, orders waiting for a decision, approvals that have landed and
 * whose school code has not been created yet. Each drills through to exactly
 * that subset, because a number an operator cannot click is a number they have
 * to go and find by hand.
 */
export default async function OnboardingPage({ searchParams }: PageProps) {
  const operator = await requireModule('tenants', 'view');
  const params = await searchParams;
  const access = { role: operator.role };

  const [rows, orders] = await Promise.all([listApplications(), listPurchaseOrders()]);
  const summary = summariseOnboarding(rows, orders);

  const filtered = filterApplications(rows, {
    q: one(params.q),
    status: one(params.status),
    step: one(params.step),
    sort: one(params.sort),
  });

  /*
    The five stages, in the order a school passes through them.

    These were five KPI tiles. They hold the same numbers and the same links;
    what they did not hold was the fact that a school MOVES from the first to
    the last — the single thing somebody opening this screen needs to know, and
    which was written down only in the paragraph above them.
  */
  const steps: ProcessStep[] = [
    {
      key: 'applications',
      label: 'Details keyed',
      value: summary.total,
      hint: `${formatNumber(summary.drafts)} still a draft`,
      href: '/master/onboarding',
    },
    {
      key: 'awaiting_application',
      label: 'We approve the school',
      value: summary.awaitingApplicationApproval,
      hint: 'Waiting on our decision',
      waiting: true,
      href: '/master/onboarding?step=await_application_approval',
    },
    {
      key: 'awaiting_po',
      label: 'We approve the price',
      value: summary.awaitingPurchaseOrderApproval,
      hint: 'A signed purchase order is waiting',
      waiting: true,
      href: '/master/onboarding?step=await_purchase_order_approval',
    },
    {
      key: 'ready',
      label: 'School code created',
      value: summary.readyToProvision,
      hint: 'Approved, not created yet',
      waiting: true,
      href: '/master/onboarding?step=create_tenant',
    },
    {
      key: 'live',
      label: 'Open and billing',
      value: summary.live,
      hint: `${compactMoney(summary.contractedArr)} agreed a year`,
      done: true,
      href: '/master/onboarding?step=live',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="tenants"
        icon={FileText}
        title="New schools"
        description="Follow the five steps below to check the school, set the price and create its account."
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/master/onboarding/purchase-orders">
                <ReceiptText className="size-4" aria-hidden />
                Purchase orders
              </Link>
            </Button>
            {can(access, 'tenants', 'create') && (
              <Button asChild size="sm">
                <Link href="/master/onboarding/new">
                  <Plus className="size-4" aria-hidden />
                  New school
                </Link>
              </Button>
            )}
          </>
        }
      />

      <ProcessSteps steps={steps} module="tenants" />

      <ApplicationsTable rows={filtered} totalCount={rows.length} />
    </div>
  );
}
