import type { Metadata } from 'next';
import Link from 'next/link';

import { Building2, HandCoins, IndianRupee, UsersRound, Wallet } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { Button } from '@/components/ui/button';
import { can } from '@/features/platform/permissions';
import { listPartners, listPayouts, summarisePartners } from '@/features/platform/partners/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { PartnersTable } from './partners-table';

export const metadata: Metadata = { title: 'Channel partners · Console' };
export const dynamic = 'force-dynamic';

function compactMoney(amount: number): string {
  if (amount >= 10_000_000) return `₹${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `₹${(amount / 100_000).toFixed(2)} L`;
  if (amount >= 1_000) return `₹${(amount / 1_000).toFixed(1)}k`;
  return `₹${Math.round(amount)}`;
}

/**
 * The people who bring us schools, and what we owe them.
 *
 * ── Why "owed" is the tile that matters ───────────────────────────────────
 * Every other figure here is history. What a partner has EARNED and not been
 * paid is a liability that grows quietly every month a payout is not run, and
 * it is the number somebody will eventually ring up about. So it leads, and it
 * is a link to the payout board rather than a number to admire.
 */
export default async function PartnersPage() {
  const operator = await requireModule('partners', 'view');
  const access = { role: operator.role };

  const [partners, payouts] = await Promise.all([listPartners(), listPayouts()]);
  const summary = summarisePartners(partners, payouts);

  const stats: StatItem[] = [
    {
      key: 'owed',
      label: 'Owed to partners',
      value: compactMoney(summary.owedTotal),
      hint:
        summary.payoutsApprovedUnpaid > 0
          ? `${summary.payoutsApprovedUnpaid} payout${summary.payoutsApprovedUnpaid === 1 ? '' : 's'} approved and unpaid`
          : 'Earned, and not yet paid out',
      icon: Wallet,
      tone: summary.owedTotal > 0 ? 'warning' : 'neutral',
      href: '/master/partners/payouts',
    },
    {
      key: 'partners',
      label: 'Partners',
      value: formatNumber(summary.partners),
      hint: `${summary.active} working with us`,
      icon: UsersRound,
      tone: 'primary',
    },
    {
      key: 'schools',
      label: 'Schools they brought',
      value: formatNumber(summary.schools),
      hint: 'Live, on an approved purchase order',
      icon: Building2,
      tone: 'info',
      href: '/master/tenants',
    },
    {
      key: 'this_month',
      label: 'This month',
      value: compactMoney(summary.thisMonth),
      hint: 'Earned against this month, so far',
      icon: HandCoins,
      tone: 'info',
      href: '/master/partners/payouts',
    },
    {
      key: 'paid',
      label: 'Paid to date',
      value: compactMoney(summary.paidTotal),
      hint: `${compactMoney(summary.earnedTotal)} earned altogether`,
      icon: IndianRupee,
      tone: 'success',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="partners"
        title="Channel partners"
        description="These partners help schools sign up. They earn a share each month when their schools pay."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/master/partners/payouts">
              <Wallet className="size-4" aria-hidden />
              Monthly payouts
            </Link>
          </Button>
        }
      />

      <StatStrip items={stats} module="partners" />

      <PartnersTable
        rows={partners}
        canCreate={can(access, 'partners', 'create')}
        canEdit={can(access, 'partners', 'edit')}
        canExport={can(access, 'partners', 'export')}
      />
    </div>
  );
}
