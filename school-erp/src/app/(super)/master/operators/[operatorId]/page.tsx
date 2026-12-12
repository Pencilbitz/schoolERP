import { notFound } from 'next/navigation';

import { ArrowLeft, Laptop } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { getOperatorDetail } from '@/features/platform/operators/queries';
import { OPERATOR_ROLE_LABELS } from '@/features/platform/permissions';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatDateTime, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { PreviousPageLabel } from '@/components/layout/nav-trail';

/**
 * One operator: their devices, and every sign-in attempt against their account.
 *
 * The sign-in list is the point. An operator account is the widest credential
 * in the product, and the only way anybody notices one being used from an
 * unexpected place is by being able to look.
 */
export default async function OperatorDetailPage({
  params,
}: PageProps<'/master/operators/[operatorId]'>) {
  const me = await requireModule('operators', 'view');
  const { operatorId } = await params;

  // `/master/operators/me` is what the avatar menu links to, so it resolves to
  // whoever is asking rather than 404ing on a literal id — the alternative is a
  // dead link in the chrome of every console page.
  const targetId = operatorId === 'me' ? me.operatorId : operatorId;

  const operator = await getOperatorDetail(targetId);
  if (!operator) notFound();

  return (
    <div className="space-y-6">
      {/* The operator list is where this page is usually opened from and where
          it falls back to — but not where it always comes from, so the words
          follow the destination rather than naming one. */}
      <PreviousPageLink
        fallbackHref="/master/operators"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ArrowLeft className="size-3.5" aria-hidden />
        <PreviousPageLabel fallback="All operators" />
      </PreviousPageLink>

      <ConsolePageHeader
        module="operators"
        title={operator.fullName}
        description={[
          operator.email,
          OPERATOR_ROLE_LABELS[operator.role],
          `Since ${formatDate(operator.createdAt)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        badge={
          !operator.isActive ? (
            <span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              Deactivated
            </span>
          ) : undefined
        }
      />

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Devices</h2>
        {operator.devices.length === 0 ? (
          <p className="rounded-lg border px-4 py-6 text-center text-sm text-muted-foreground">
            No devices recorded. A device appears the first time this account signs in from a
            browser that reports one.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {operator.devices.map((device) => (
              <li key={device.id} className="flex items-center gap-3 px-4 py-3">
                <Laptop className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {device.label ?? 'Unnamed device'}
                    {device.isCurrent && (
                      <span className="ml-2 rounded bg-primary-subtle px-1.5 py-0.5 text-[0.625rem] text-primary-strong">
                        Current
                      </span>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[device.platform, device.ip].filter(Boolean).join(' · ') || '—'}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {device.lastSeenAt ? formatRelative(device.lastSeenAt) : '—'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Sign-in history</h2>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">When</th>
                <th scope="col" className="px-4 py-2 font-medium">Result</th>
                <th scope="col" className="px-4 py-2 font-medium">Code used</th>
                <th scope="col" className="px-4 py-2 font-medium">From</th>
              </tr>
            </thead>
            <tbody>
              {operator.signIns.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                    No sign-ins recorded.
                  </td>
                </tr>
              )}
              {operator.signIns.map((entry) => (
                <tr key={entry.id} className="border-b last:border-0">
                  <td className="whitespace-nowrap px-4 py-2">{formatDateTime(entry.createdAt)}</td>
                  <td className="px-4 py-2">
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[0.625rem] font-medium uppercase',
                        entry.status === 'success'
                          ? 'bg-success-subtle text-success'
                          : entry.status === 'logout'
                            ? 'bg-muted text-muted-foreground'
                            : 'bg-destructive-subtle text-destructive',
                      )}
                    >
                      {entry.status}
                    </span>
                    {entry.reason && (
                      <div className="text-xs text-muted-foreground">{entry.reason}</div>
                    )}
                  </td>
                  {/*
                    The code typed at the door. Since 0145 an operator's is
                    MASTER; a row here showing a school's code is either an old
                    sign-in or an account that is not what it appears to be.
                  */}
                  <td className="px-4 py-2 font-mono text-xs">{entry.schoolCode ?? '—'}</td>
                  <td className="px-4 py-2 text-muted-foreground">{entry.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
