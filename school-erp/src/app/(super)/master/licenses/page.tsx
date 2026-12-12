import { CircleCheck, KeyRound, TriangleAlert, Users } from '@/components/icons';
import { ConsolePageHeader, NotBuiltYet } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import { listLicenses, listUnlicensedSchools } from '@/features/platform/licenses/queries';
import { needsAttention } from '@/features/platform/licenses/types';
import { can } from '@/features/platform/permissions';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { LicensesBoard } from './licenses-board';

export const metadata = { title: 'Licenses' };
export const dynamic = 'force-dynamic';

export default async function LicensesPage() {
  const operator = await requireModule('licenses', 'view');
  const canEdit = can({ role: operator.role }, 'licenses', 'edit');

  const [licenses, unlicensed] = await Promise.all([listLicenses(), listUnlicensedSchools()]);

  const active = licenses.filter((l) => l.status === 'active');
  const attention = licenses.filter((l) => needsAttention(l)).length;
  const seats = active.reduce((sum, l) => sum + l.seats, 0);
  const used = active.reduce((sum, l) => sum + l.seatsUsed, 0);

  const stats: StatItem[] = [
    {
      key: 'active',
      label: 'Active licences',
      value: formatNumber(active.length),
      hint: `${licenses.length - active.length} suspended, revoked or expired`,
      icon: KeyRound,
      tone: 'primary',
    },
    {
      key: 'seats',
      label: 'Seats sold',
      value: formatNumber(seats),
      hint: `${formatNumber(used)} in use`,
      icon: Users,
      tone: 'info',
    },
    {
      key: 'unlicensed',
      label: 'Unlicensed schools',
      value: formatNumber(unlicensed.length),
      hint: unlicensed.length ? 'Live, but entitled to nothing on paper' : 'Every school is licensed',
      icon: unlicensed.length ? TriangleAlert : CircleCheck,
      tone: unlicensed.length ? 'warning' : 'success',
      href: '/master/tenants',
    },
    {
      key: 'attention',
      label: 'Need attention',
      value: formatNumber(attention),
      hint: attention ? 'Expiring, in grace, or over seats' : 'Nothing expiring or over',
      icon: attention ? TriangleAlert : CircleCheck,
      tone: attention ? 'warning' : 'success',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="licenses"
        title="Licenses"
        description="See how many seats each school has, when access ends, any extra time allowed and what it pays."
      />

      <StatStrip items={stats} />

      <LicensesBoard licenses={licenses} unlicensed={unlicensed} canEdit={canEdit} />

      <NotBuiltYet
        summary="Not in licences yet"
        items={PLANNED_MODULES.licenses!.capabilities}
        spec={PLANNED_MODULES.licenses!.spec}
        hue={CONSOLE_HUES.licenses}
      />
    </div>
  );
}
