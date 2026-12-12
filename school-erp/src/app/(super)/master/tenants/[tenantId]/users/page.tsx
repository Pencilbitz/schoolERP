import { notFound } from 'next/navigation';

import { ShieldAlert } from '@/components/icons';
import { ConsoleSection } from '@/components/console/console-page';
import { StatusPill } from '@/components/console/status-pill';
import { EmptyState } from '@/components/shared/states';
import { getTenant, getTenantUsers } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, initials } from '@/lib/format';

/**
 * Tenant users are personal data about school staff, and often about minors'
 * guardians. The route is gated on `tenant_pii` rather than plain `tenants`, so
 * roles that may manage a tenant commercially cannot read its address book.
 */
export default async function TenantUsersPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  await requireModule('tenant_pii', 'view');
  const { tenantId } = await params;

  const [tenant, users] = await Promise.all([getTenant(tenantId), getTenantUsers(tenantId)]);
  if (!tenant) notFound();

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/5 p-4">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
        <div className="space-y-1 text-sm">
          <p className="font-medium">This screen shows a customer&rsquo;s personal data.</p>
          <p className="text-muted-foreground">
            Once migration P3 lands, opening it writes an access-log entry against your operator
            account with the reason you gave. Treat it as an audited action today.
          </p>
        </div>
      </div>

      <ConsoleSection
        module="tenant_pii"
        title={`${users.length} user${users.length === 1 ? '' : 's'}`}
        description="Accounts that can sign in to this school."
      >
        {users.length === 0 ? (
          <EmptyState
            title="No users"
            description="This school has no sign-in accounts yet, not even an administrator."
          />
        ) : (
          <div className="overflow-x-auto rounded-none border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="px-4 py-2.5 text-xs font-medium text-muted-foreground">User</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-muted-foreground">Role</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-muted-foreground">Status</th>
                  <th className="px-4 py-2.5 text-xs font-medium text-muted-foreground">Added</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {users.map((user) => (
                  <tr key={user.id} className="hover:bg-surface">
                    <td className="px-4 py-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-strong">
                          {initials(user.fullName ?? user.email)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium">{user.fullName ?? '—'}</p>
                          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate">{user.roleName ?? '—'}</p>
                        <p className="text-xs text-muted-foreground capitalize">
                          {user.role.replace(/_/g, ' ')}
                        </p>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusPill
                        status={user.isActive ? 'active' : 'suspended'}
                        label={user.isActive ? 'Active' : 'Deactivated'}
                        size="sm"
                      />
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">
                      {formatDate(user.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ConsoleSection>
    </div>
  );
}
