import { CircleCheck, KeyRound, ShieldCheck, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader, NotBuiltYet } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import { can } from '@/features/platform/permissions';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import {
  listApiKeys,
  listIpRules,
  listSchoolOptions,
  listSecretRotations,
} from '@/features/platform/security/queries';
import { securityConcerns } from '@/features/platform/security/types';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';

import { SecurityBoard } from './security-board';

export const metadata = { title: 'Security' };
export const dynamic = 'force-dynamic';

export default async function SecurityPage() {
  const operator = await requireModule('security', 'view');
  const canEdit = can({ role: operator.role }, 'security', 'edit');

  const [keys, rules, secrets, schools] = await Promise.all([
    listApiKeys(),
    listIpRules(),
    listSecretRotations(),
    listSchoolOptions(),
  ]);

  const concerns = securityConcerns(keys, rules, secrets);
  const active = keys.filter((k) => k.status === 'active');
  const overdue = secrets.filter((s) => s.overdue).length;

  const stats: StatItem[] = [
    {
      key: 'keys',
      label: 'Active keys',
      value: formatNumber(active.length),
      hint: `${keys.length - active.length} revoked or expired`,
      icon: KeyRound,
      tone: 'primary',
    },
    {
      key: 'rules',
      label: 'Address rules',
      value: formatNumber(rules.filter((r) => r.isActive).length),
      hint: rules.some((r) => r.kind === 'allow' && r.isActive)
        ? 'An allow list is in force'
        : 'Deny rules only',
      icon: ShieldCheck,
      tone: 'info',
    },
    {
      key: 'secrets',
      label: 'Secrets overdue',
      value: formatNumber(overdue),
      hint: overdue ? 'Past their rotation interval' : 'All within interval',
      icon: overdue ? TriangleAlert : CircleCheck,
      tone: overdue ? 'warning' : 'success',
    },
    {
      key: 'concerns',
      label: 'Worth looking at',
      value: formatNumber(concerns.length),
      hint: concerns.length ? 'Named below, with what to do' : 'Nothing standing out',
      icon: concerns.length ? TriangleAlert : CircleCheck,
      tone: concerns.length ? 'warning' : 'success',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="security"
        title="Security"
        description="See which schools API keys can access, when the keys expire, which addresses can connect and when each secret was last changed."
      />

      <StatStrip items={stats} />

      <SecurityBoard
        keys={keys}
        rules={rules}
        secrets={secrets}
        schools={schools}
        concerns={concerns}
        canEdit={canEdit}
      />

      <NotBuiltYet
        summary="Not in security yet"
        items={PLANNED_MODULES.security!.capabilities}
        spec={PLANNED_MODULES.security!.spec}
        hue={CONSOLE_HUES.security}
      />
    </div>
  );
}
