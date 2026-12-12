import type { Metadata } from 'next';

import { PortalClosed } from '@/features/admission/portal/closed';
import { loadPortalSchool, portalBase } from '@/features/admission/portal/config';
import { PortalShell } from '@/features/admission/portal/shell';
import { StatusLookup } from '@/features/admission/portal/status-lookup';

export const metadata: Metadata = { title: 'Check your application' };
export const dynamic = 'force-dynamic';

/**
 * `loadPortalSchool`, not `loadPortalConfig` (0247).
 *
 * An application submitted in June is still being decided in July, and
 * `portal_config` publishes nothing once the closing date has passed — so the
 * stricter loader would have shown a parent chasing their own application a
 * page saying the school does not exist. The card is gated on the portal switch
 * alone and carries no classes and no layout, so nothing here can submit.
 */
export default async function StatusPage() {
  const config = await loadPortalSchool();
  if (!config) return <PortalClosed />;

  return (
    <PortalShell
      config={config}
      base={portalBase()}
      title="Check your application"
      door="status"
      accepting={config.accepting}
    >
      <StatusLookup config={config} schoolPhone={config.phone} />
    </PortalShell>
  );
}
