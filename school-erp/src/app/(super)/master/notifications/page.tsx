import { Bell, CircleCheck, Send, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader, NotBuiltYet } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import { listBroadcasts, listPlanCodes } from '@/features/platform/notifications/queries';
import { listSchoolOptions } from '@/features/platform/security/queries';
import { can } from '@/features/platform/permissions';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { BroadcastsBoard } from './broadcasts-board';

export const metadata = { title: 'Notifications' };
export const dynamic = 'force-dynamic';

export default async function NotificationsPage() {
  const operator = await requireModule('notifications', 'view');
  const access = { role: operator.role };

  const [broadcasts, plans, schools] = await Promise.all([
    listBroadcasts(),
    listPlanCodes(),
    listSchoolOptions(),
  ]);

  const drafts = broadcasts.filter((b) => b.status === 'draft' || b.status === 'scheduled');
  const sent = broadcasts.filter((b) => b.status === 'sent');
  const delivered = sent.reduce((sum, b) => sum + b.counts.sent + b.counts.queued, 0);
  const skipped = sent.reduce((sum, b) => sum + b.counts.skipped, 0);

  const stats: StatItem[] = [
    {
      key: 'sent',
      label: 'Sent',
      value: formatNumber(sent.length),
      hint: `${formatNumber(delivered)} recipients`,
      icon: Send,
      tone: 'primary',
    },
    {
      key: 'drafts',
      label: 'Waiting',
      value: formatNumber(drafts.length),
      hint: drafts.length ? 'Drafts and scheduled' : 'Nothing queued',
      icon: Bell,
      tone: 'info',
    },
    {
      key: 'skipped',
      label: 'No address',
      value: formatNumber(skipped),
      hint: skipped ? 'Schools with nowhere to write — a setup gap' : 'Every school reachable',
      icon: skipped ? TriangleAlert : CircleCheck,
      tone: skipped ? 'warning' : 'success',
      href: '/master/tenants',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="notifications"
        title="Notifications"
        description="One message to many schools, who it reached, and who had nowhere to receive it."
      />

      <StatStrip items={stats} />

      <BroadcastsBoard
        broadcasts={broadcasts}
        plans={plans}
        schools={schools}
        canEdit={can(access, 'notifications', 'edit')}
        canSend={can(access, 'notifications', 'approve')}
      />

      <NotBuiltYet
        summary="Not in notifications yet"
        items={PLANNED_MODULES.notifications!.capabilities}
        spec={PLANNED_MODULES.notifications!.spec}
        hue={CONSOLE_HUES.notifications}
      />
    </div>
  );
}
