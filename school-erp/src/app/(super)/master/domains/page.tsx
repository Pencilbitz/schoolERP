import Link from 'next/link';

import { CircleCheck, CircleSlash, Globe, TriangleAlert } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { listTenants } from '@/features/platform/tenants/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatNumber } from '@/lib/format';
import { TENANT_DOMAIN } from '@/lib/tenant-host';

export const metadata = { title: 'Domains' };

/**
 * Every tenant's vanity host, in one place.
 *
 * ── What this screen is for ────────────────────────────────────────────────
 * A subdomain could already be set while provisioning a tenant, and changed
 * nowhere afterwards — there was no screen for it in the console and none in
 * the school. So a school that asked to be moved from `stmarys` to
 * `st-marys-school` could only be moved by hand at the SQL prompt.
 *
 * It also answers the question the provisioning form cannot: which schools have
 * no host at all. That is not an error — sign-in works from the school code
 * alone — but it is usually an unfinished onboarding, and nothing surfaced it.
 *
 * ── What it does NOT claim ─────────────────────────────────────────────────
 * DNS records, certificate state and custom (non-subdomain) domains are in the
 * spec and are not built. This screen owns one column of one table, and says so
 * rather than drawing a green "SSL valid" pill nothing checks.
 */
export default async function DomainsPage() {
  await requireModule('domains', 'view');

  const tenants = await listTenants();
  const withHost = tenants.filter((t) => t.subdomain);
  const without = tenants.filter((t) => !t.subdomain);

  const stats: StatItem[] = [
    {
      key: 'total',
      label: 'Schools',
      value: formatNumber(tenants.length),
      icon: Globe,
      tone: 'primary',
      href: '/master/tenants',
    },
    {
      key: 'hosted',
      label: 'With a hostname',
      value: formatNumber(withHost.length),
      hint: tenants.length
        ? `${Math.round((withHost.length / tenants.length) * 100)}% of schools`
        : undefined,
      icon: CircleCheck,
      tone: 'success',
    },
    {
      key: 'missing',
      label: 'No hostname',
      value: formatNumber(without.length),
      hint: 'Sign-in still works from the school code',
      icon: CircleSlash,
      tone: 'warning',
      invertDelta: true,
    },
    {
      key: 'suspended',
      label: 'Hosted but suspended',
      value: formatNumber(withHost.filter((t) => !t.isActive).length),
      hint: 'A live hostname pointing at a closed school',
      icon: TriangleAlert,
      tone: 'destructive',
      invertDelta: true,
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="domains"
        title="Domains"
        description="See each school’s web address. Open a school to set or change its address."
      />

      <StatStrip items={stats} module="domains" />

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">School</th>
              <th scope="col" className="px-4 py-2 font-medium">Code</th>
              <th scope="col" className="px-4 py-2 font-medium">Hostname</th>
              <th scope="col" className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {/* Unhosted first: they are the ones with something to do. */}
            {[...without, ...withHost].map((tenant) => (
              <tr key={tenant.id} className="border-b last:border-0 hover:bg-accent/50">
                <td className="px-4 py-2">
                  <Link
                    href={`/master/tenants/${tenant.id}/domains`}
                    className="font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {tenant.name}
                  </Link>
                </td>
                <td className="px-4 py-2 font-mono text-xs text-muted-foreground">{tenant.code}</td>
                <td className="px-4 py-2">
                  {tenant.subdomain ? (
                    <span className="font-mono text-xs">
                      {tenant.subdomain}.{TENANT_DOMAIN}
                    </span>
                  ) : (
                    <span className="text-warning">Not set</span>
                  )}
                </td>
                <td className="px-4 py-2 text-muted-foreground">
                  {tenant.isActive ? 'Active' : 'Suspended'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        DNS records, certificate state and custom domains are specified in
        docs/architecture/super-admin/05-domains.md and are not built. This screen reads and writes
        one column — <code>schools.subdomain</code> — and nothing here has checked that the name
        actually resolves.
      </p>
    </div>
  );
}
