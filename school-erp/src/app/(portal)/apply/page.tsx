import type { Metadata } from 'next';

import { ApplyForm } from '@/features/admission/portal/apply-form';
import { PortalClosed } from '@/features/admission/portal/closed';
import { loadPortalConfig, portalBase } from '@/features/admission/portal/config';
import { PortalShell } from '@/features/admission/portal/shell';

export const metadata: Metadata = { title: 'Apply for admission' };

/**
 * The public form, reached at the school's own subdomain.
 *
 * Dynamic by necessity: the school is resolved from the request's host, so this
 * page cannot be rendered once and reused. `loadPortalConfig` reads `headers()`,
 * which opts the route out of static rendering anyway — this makes the reason
 * explicit rather than incidental.
 */
export const dynamic = 'force-dynamic';

export default async function ApplyPage() {
  const config = await loadPortalConfig();
  if (!config) return <PortalClosed />;

  return (
    <PortalShell
      config={config}
      base={portalBase()}
      title="Apply for admission"
      intro={config.intro}
      door="apply"
    >
      <ApplyForm config={config} />
    </PortalShell>
  );
}
