import { CircleCheck, Clock, LifeBuoy, Star, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader, NotBuiltYet } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import { can } from '@/features/platform/permissions';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import { listOperators, listSchoolOptions, listTickets } from '@/features/platform/support/queries';
import { slaState } from '@/features/platform/support/types';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { SupportBoard } from './support-board';

export const metadata = { title: 'Support' };
export const dynamic = 'force-dynamic';

export default async function SupportPage() {
  const operator = await requireModule('support', 'view');
  const canEdit = can({ role: operator.role }, 'support', 'edit');

  const [tickets, schools, operators] = await Promise.all([
    listTickets(),
    listSchoolOptions(),
    listOperators(),
  ]);

  const live = tickets.filter((t) => t.status === 'open' || t.status === 'pending');
  const unanswered = live.filter((t) => !t.firstResponseAt);
  const breached = live.filter((t) => slaState(t).breached);
  const answered = tickets.filter((t) => t.firstResponseAt);
  const rated = tickets.filter((t) => t.rating !== null);

  // Median rather than mean: one ticket answered after a fortnight drags a mean
  // into uselessness, and the typical case is what anybody actually wants.
  const times = answered
    .map((t) => slaState(t).elapsedHours)
    .sort((a, b) => a - b);
  const median = times.length ? times[Math.floor(times.length / 2)] : null;

  const stats: StatItem[] = [
    {
      key: 'open',
      label: 'Open',
      value: formatNumber(live.length),
      hint: `${unanswered.length} with no reply yet`,
      icon: LifeBuoy,
      tone: 'primary',
    },
    {
      key: 'breached',
      label: 'Over target',
      value: formatNumber(breached.length),
      hint: breached.length ? 'Past the first-reply target' : 'All inside target',
      icon: breached.length ? TriangleAlert : CircleCheck,
      tone: breached.length ? 'warning' : 'success',
    },
    {
      key: 'median',
      label: 'Typical first reply',
      value: median === null ? '—' : median < 1 ? `${Math.round(median * 60)}m` : `${Math.round(median)}h`,
      hint: median === null ? 'Nothing answered yet' : `Median of ${answered.length} answered`,
      icon: Clock,
      tone: 'info',
    },
    {
      key: 'closed',
      label: 'Closed',
      value: formatNumber(tickets.length - live.length),
      hint: 'Resolved or closed',
      icon: CircleCheck,
      tone: 'neutral',
    },
    {
      key: 'rating',
      label: 'Rating',
      value: rated.length ? `${(rated.reduce((sum, t) => sum + (t.rating ?? 0), 0) / rated.length).toFixed(1)} ★` : '—',
      hint: rated.length ? `From ${rated.length} closed ${rated.length === 1 ? 'chat' : 'chats'}` : 'Asked when a chat is closed',
      icon: Star,
      tone: 'warning',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="support"
        title="Support desk"
        description="Chats from the SchoolRadar app, the web and WhatsApp, and requests the team raises: who is asking, from which page, when the first reply is due, and how it was rated."
      />

      <StatStrip items={stats} />

      <SupportBoard
        tickets={tickets}
        schools={schools}
        operators={operators}
        canEdit={canEdit}
      />

      <NotBuiltYet
        summary="Not in the support desk yet"
        items={PLANNED_MODULES.support!.capabilities}
        spec={PLANNED_MODULES.support!.spec}
        hue={CONSOLE_HUES.support}
      />
    </div>
  );
}
