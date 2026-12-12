import type { Metadata } from 'next';

import { PortalClosed } from '@/features/admission/portal/closed';
import { loadPortalSchool, portalBase } from '@/features/admission/portal/config';
import { PortalShell } from '@/features/admission/portal/shell';
import { StatusLookup } from '@/features/admission/portal/status-lookup';

export const metadata: Metadata = { title: 'Check your application' };
export const dynamic = 'force-dynamic';

/** The same page, addressed by the school's code instead of its subdomain. */
export default async function StatusByCodePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;

  const config = await loadPortalSchool(code);
  if (!config) return <PortalClosed />;

  const base = portalBase(code);

  return (
    <PortalShell
      config={config}
      base={base}
      title="Check your application"
      door="status"
      accepting={config.accepting}
    >
      <StatusLookup config={config} code={code} schoolPhone={config.phone} />
    </PortalShell>
  );
}
