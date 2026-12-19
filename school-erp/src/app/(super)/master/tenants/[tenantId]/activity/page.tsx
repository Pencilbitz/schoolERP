import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ConsolePageHeader } from '@/components/console/console-page';
import { listPlatformAudit, AUDIT_DEFAULT_DAYS } from '@/features/platform/audit/queries';
import { getTenant } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * What has happened inside one school, staff and platform alike.
 *
 * ── Why both, and why the platform's entries are marked ────────────────────
 * This tab used to be a placeholder. It matters now for a reason that did not
 * exist before 0146: some of the changes in a school's audit book were not made
 * by anyone in that school. An operator changing the school's mail account
 * leaves a row here with `actor_role = 'super_admin'`, and an operator looking
 * at this tab needs to be able to tell those apart at a glance — otherwise the
 * first question in every support call ("did you change this?") is unanswerable
 * from the one screen that holds the answer.
 */
export default async function TenantActivityPage({
  params,
}: PageProps<'/master/tenants/[tenantId]/activity'>) {
  await requireModule('audit', 'view');
  const { tenantId } = await params;

  const tenant = await getTenant(tenantId);
  if (!tenant) notFound();

  const entries = await listPlatformAudit({
    schoolId: tenantId,
    actorScope: 'everyone',
    days: AUDIT_DEFAULT_DAYS,
  });

  const byPlatform = entries.filter((e) => e.byPlatform).length;

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="audit"
        title="Activity"
        description={`Everything recorded in ${tenant.name} over the last ${AUDIT_DEFAULT_DAYS} days — ${formatNumber(entries.length)} entries, ${formatNumber(byPlatform)} of them made by the platform.`}
        actions={
          <Link
            href={`/master/audit?actor=everyone&school=${tenantId}`}
            className="rounded-lg border px-3 py-1.5 text-sm transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Open in Audit
          </Link>
        }
      />

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">When</th>
              <th scope="col" className="px-4 py-2 font-medium">Who</th>
              <th scope="col" className="px-4 py-2 font-medium">What</th>
            </tr>
          </thead>
          <tbody>
            {entries.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-10 text-center text-muted-foreground">
                  Nothing recorded in the last {AUDIT_DEFAULT_DAYS} days.
                </td>
              </tr>
            )}

            {entries.map((entry) => (
              <tr key={entry.id} className="border-b align-top last:border-0 hover:bg-accent/50">
                <td className="whitespace-nowrap px-4 py-2">
                  <div>{formatRelative(entry.createdAt)}</div>
                  <div className="text-xs text-muted-foreground">
                    {formatDateTime(entry.createdAt)}
                  </div>
                </td>
                <td className="px-4 py-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium">{entry.actorName ?? 'Unknown'}</span>
                    {entry.byPlatform && (
                      <span className="rounded bg-warning-subtle px-1.5 py-0.5 text-[0.625rem] font-medium text-warning">
                        Platform
                      </span>
                    )}
                  </div>
                  {entry.ip && <div className="text-xs text-muted-foreground">{entry.ip}</div>}
                </td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[0.625rem] font-medium uppercase',
                        entry.action === 'delete'
                          ? 'bg-destructive-subtle text-destructive'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {entry.action}
                    </span>
                    <span className="text-muted-foreground">{entry.entityType}</span>
                  </div>
                  <div>{entry.summary ?? entry.entityLabel ?? '—'}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
