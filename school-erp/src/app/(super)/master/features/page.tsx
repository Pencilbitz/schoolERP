import { CircleCheck, Flag, ToggleLeft, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader, NotBuiltYet } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import {
  countLiveSchools,
  listFeatureFlags,
  listPlanCodes,
  listSchoolOptions,
} from '@/features/platform/features/queries';
import { isStale } from '@/features/platform/features/types';
import { can } from '@/features/platform/permissions';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { FlagsBoard } from './flags-board';

export const metadata = { title: 'Features' };
export const dynamic = 'force-dynamic';

export default async function FeaturesPage() {
  const operator = await requireModule('features', 'view');
  const canEdit = can({ role: operator.role }, 'features', 'edit');

  const [flags, liveSchools, plans, schools] = await Promise.all([
    listFeatureFlags(),
    countLiveSchools(),
    listPlanCodes(),
    listSchoolOptions(),
  ]);

  const live = flags.filter((f) => !f.isArchived);
  const rollingOut = live.filter((f) => f.status === 'partial');
  const overrides = live.reduce((sum, f) => sum + f.overrides.length, 0);
  const stale = live.filter(isStale).length;

  const stats: StatItem[] = [
    {
      key: 'flags',
      label: 'Live flags',
      value: formatNumber(live.length),
      hint: `${flags.length - live.length} archived`,
      icon: Flag,
      tone: 'primary',
    },
    {
      key: 'rolling',
      label: 'Rolling out',
      value: formatNumber(rollingOut.length),
      hint: rollingOut.length ? 'Partly on, by percentage or plan' : 'Nothing mid-rollout',
      icon: ToggleLeft,
      tone: 'info',
    },
    {
      key: 'overrides',
      label: 'Overrides',
      value: formatNumber(overrides),
      hint: 'Schools told something different',
      icon: ToggleLeft,
      tone: 'neutral',
    },
    {
      key: 'stale',
      label: 'Unread 90 days',
      value: formatNumber(stale),
      hint: stale ? 'Probably guarding dead code' : 'Every flag is being read',
      icon: stale ? TriangleAlert : CircleCheck,
      tone: stale ? 'warning' : 'success',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="features"
        title="Features"
        description="Turn a feature on for a few schools first. You can add more schools later or turn it off if a problem comes up."
      />

      <StatStrip items={stats} />

      <FlagsBoard
        flags={flags}
        liveSchools={liveSchools}
        plans={plans}
        schools={schools}
        canEdit={canEdit}
      />

      <NotBuiltYet
        summary="Not in features yet"
        items={PLANNED_MODULES.features!.capabilities}
        spec={PLANNED_MODULES.features!.spec}
        hue={CONSOLE_HUES.features}
      />
    </div>
  );
}
