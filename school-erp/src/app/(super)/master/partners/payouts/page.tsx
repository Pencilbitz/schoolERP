import type { Metadata } from 'next';

import { ConsolePageHeader, ProcessSteps, type ProcessStep } from '@/components/console/console-page';
import { can } from '@/features/platform/permissions';
import {
  listPartners,
  listPayouts,
  listUnpaidByMonth,
} from '@/features/platform/partners/queries';
import { monthStart } from '@/features/platform/partners/types';
import { requireModule } from '@/lib/platform/auth';

import { PayoutsBoard } from './payouts-board';

export const metadata: Metadata = { title: 'Partner payouts · Console' };
export const dynamic = 'force-dynamic';

/**
 * The monthly run: prepare, approve, pay.
 *
 * Drawn as the three steps it is, because that is the whole screen — a payout
 * moves left to right once a month and the counts above say how many are stuck
 * at each point. The alternative, three KPI tiles, hides the one fact that
 * matters: nothing reaches a partner's bank until somebody has walked it to
 * the end.
 */
export default async function PartnerPayoutsPage() {
  const operator = await requireModule('partners', 'view');
  const access = { role: operator.role };

  const [partners, payouts, unpaidByMonth] = await Promise.all([
    listPartners(),
    listPayouts(),
    listUnpaidByMonth(),
  ]);

  const thisMonth = monthStart(new Date().toISOString().slice(0, 10));
  const owed = partners.reduce((sum, partner) => sum + partner.owedTotal, 0);

  const steps: ProcessStep[] = [
    {
      key: 'earned',
      // "not on a payout" was wrong the moment one was prepared: an earning on
      // a DRAFT is still owed, so it stayed in this count and appeared to be in
      // two places at once.
      label: 'Earned, not yet paid',
      value: partners.filter((partner) => partner.owedTotal > 0).length,
      hint: `${owed > 0 ? `₹${Math.round(owed).toLocaleString('en-IN')} owed` : 'Nothing owed'} across every partner`,
      waiting: true,
    },
    {
      key: 'draft',
      label: 'Being prepared',
      value: payouts.filter((payout) => payout.status === 'draft').length,
      hint: 'Gathered into a month, waiting for approval',
      waiting: true,
    },
    {
      key: 'approved',
      label: 'Approved to pay',
      value: payouts.filter((payout) => payout.status === 'approved').length,
      hint: 'Numbered, and ready for the bank',
      waiting: true,
    },
    {
      key: 'paid',
      label: 'Paid',
      value: payouts.filter((payout) => payout.status === 'paid').length,
      hint: 'Settled, and frozen',
      done: true,
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="partners"
        title="Partner payouts"
        description="Make one payment per partner each month for bills sent to their schools that month. Prepare it, approve it and record the amount paid."
      />

      <ProcessSteps steps={steps} module="partners" />

      <PayoutsBoard
        partners={partners.map((partner) => ({
          id: partner.id,
          name: partner.name,
          code: partner.code,
          owed: partner.owedTotal,
          tdsPercent: partner.tdsPercent,
        }))}
        payouts={payouts}
        unpaidByMonth={unpaidByMonth}
        thisMonth={thisMonth}
        canPrepare={can(access, 'partners', 'create')}
        canApprove={can(access, 'partners', 'approve')}
      />
    </div>
  );
}
