import type { Metadata } from 'next';

import { PortalApplicationPage } from '@/features/admission/portal/application-page';
import { PortalClosed } from '@/features/admission/portal/closed';
import { loadPortalSchool, portalBase } from '@/features/admission/portal/config';
import { PortalShell } from '@/features/admission/portal/shell';

export const metadata: Metadata = { title: 'Your application form' };
export const dynamic = 'force-dynamic';

/**
 * The application form, on its own address.
 *
 * `loadPortalSchool` rather than `loadPortalConfig`, for the same reason the
 * status page uses it: a family accepted in June is still filling this in in
 * July, and the stricter loader publishes nothing once the closing date has
 * passed. It carries the school's own arrangement of `form_key = 'application'`
 * — the same one the office's screens render.
 */
export default async function ApplicationPage() {
  const config = await loadPortalSchool();
  if (!config) return <PortalClosed />;

  return (
    <PortalShell
      config={config}
      base={portalBase()}
      title="Your application form"
      intro="Everything the school asks for. You can close this and come back — what you type is kept on this device."
      footerLink={{ href: '/admission-login/status', label: 'Check my application' }}
    >
      <PortalApplicationPage config={config} />
    </PortalShell>
  );
}
