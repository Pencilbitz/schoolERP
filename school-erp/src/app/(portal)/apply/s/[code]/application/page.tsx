import type { Metadata } from 'next';

import { PortalApplicationPage } from '@/features/admission/portal/application-page';
import { PortalClosed } from '@/features/admission/portal/closed';
import { loadPortalSchool, portalBase } from '@/features/admission/portal/config';
import { PortalShell } from '@/features/admission/portal/shell';

export const metadata: Metadata = { title: 'Your application form' };
export const dynamic = 'force-dynamic';

/** The same page, addressed by the school's code instead of its subdomain. */
export default async function ApplicationByCodePage({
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
      title="Your application form"
      intro="Everything the school asks for. You can close this and come back — what you type is kept on this device."
      footerLink={{ href: `${base}/status`, label: 'Check my application' }}
    >
      <PortalApplicationPage config={config} code={code} />
    </PortalShell>
  );
}
