import Link from 'next/link';

import { CircleCheck, CircleSlash, ShieldAlert, ShieldCheck, UsersRound } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { Button } from '@/components/ui/button';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import {
  OPERATOR_WINDOW_DAYS,
  listOperators,
} from '@/features/platform/operators/queries';
import { OPERATOR_ROLE_LABELS } from '@/features/platform/permissions';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatNumber, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';

export const metadata = { title: 'Operators' };

/**
 * Every account that can open this console.
 *
 * ── Why this screen is worth having before P1 ──────────────────────────────
 * These are the accounts that, since 0146, can read fifty schools' live payment
 * keys. Until now there was no screen anywhere that listed them — not in the
 * console, and not in any school, because an operator belongs to no school and
 * therefore appears in no tenant's user list. An account nobody can enumerate
 * is an account nobody notices has been added.
 *
 * What it deliberately does not offer is a "revoke session" button. The console
 * keeps no session store, so that button could only pretend. Deactivation is
 * the lever that genuinely exists — the middleware checks `is_active` on every
 * request — and it is on the tenant-facing user screens already.
 */
export default async function OperatorsPage() {
  const me = await requireModule('operators', 'view');
  const operators = await listOperators();

  const active = operators.filter((o) => o.isActive);
  const failing = operators.filter((o) => o.failedSignIns > 0);

  const stats: StatItem[] = [
    {
      key: 'total',
      label: 'Operators',
      value: formatNumber(operators.length),
      hint: 'Accounts that can open this console',
      icon: UsersRound,
      tone: 'primary',
    },
    {
      key: 'active',
      label: 'Active',
      value: formatNumber(active.length),
      icon: CircleCheck,
      tone: 'success',
    },
    {
      key: 'inactive',
      label: 'Deactivated',
      value: formatNumber(operators.length - active.length),
      hint: 'Refused at the door on every request',
      icon: CircleSlash,
      tone: 'neutral',
    },
    {
      key: 'failed',
      label: 'With failed sign-ins',
      value: formatNumber(failing.length),
      hint: `In the last ${OPERATOR_WINDOW_DAYS} days`,
      icon: ShieldAlert,
      tone: failing.length > 0 ? 'destructive' : 'neutral',
      invertDelta: true,
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="operators"
        title="Console users"
        description="These staff can open the admin console and view or change settings for any school."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/master/operators/roles">
              <ShieldCheck className="size-4" aria-hidden />
              What each role can do
            </Link>
          </Button>
        }
      />

      <StatStrip items={stats} module="operators" />

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">Name</th>
              <th scope="col" className="px-4 py-2 font-medium">Role</th>
              <th scope="col" className="px-4 py-2 font-medium">Last sign-in</th>
              <th scope="col" className="px-4 py-2 font-medium">Devices</th>
              <th scope="col" className="px-4 py-2 font-medium">Changes made</th>
              <th scope="col" className="px-4 py-2 font-medium">Since</th>
            </tr>
          </thead>
          <tbody>
            {operators.map((operator) => (
              <tr key={operator.id} className="border-b last:border-0 hover:bg-accent/50">
                <td className="px-4 py-2">
                  <Link
                    href={`/master/operators/${operator.id}`}
                    className="font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {operator.fullName}
                  </Link>
                  {operator.id === me.operatorId && (
                    <span className="ml-2 rounded bg-primary-subtle px-1.5 py-0.5 text-[0.625rem] text-primary-strong">
                      You
                    </span>
                  )}
                  {!operator.isActive && (
                    <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[0.625rem] text-muted-foreground">
                      Deactivated
                    </span>
                  )}
                  <div className="text-xs text-muted-foreground">{operator.email ?? '—'}</div>
                </td>
                <td className="px-4 py-2">{OPERATOR_ROLE_LABELS[operator.role]}</td>
                <td className="px-4 py-2">
                  {operator.lastSignInAt ? formatRelative(operator.lastSignInAt) : 'Never'}
                  {operator.failedSignIns > 0 && (
                    <div className={cn('text-xs', 'text-destructive')}>
                      {operator.failedSignIns} failed
                    </div>
                  )}
                </td>
                <td className="px-4 py-2">{formatNumber(operator.deviceCount)}</td>
                <td className="px-4 py-2">
                  {operator.tenantChanges > 0 ? (
                    <Link
                      href={`/master/audit?actor=everyone&q=${encodeURIComponent(operator.fullName)}`}
                      className="hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {formatNumber(operator.tenantChanges)}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">0</span>
                  )}
                </td>
                <td className="px-4 py-2 text-muted-foreground">
                  {formatDate(operator.createdAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Roles are read from <code>profiles.role</code> until migration P1 introduces
        <code> platform.operators</code>, so every operator here holds the owner grant in practice.
        Invitations, enforced MFA and per-operator roles arrive with it.
      </p>
    </div>
  );
}
