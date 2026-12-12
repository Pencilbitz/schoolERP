import type { Metadata } from 'next';

import { ApplyForm } from '@/features/admission/portal/apply-form';
import { PortalClosed } from '@/features/admission/portal/closed';
import { loadPortalConfig, portalBase } from '@/features/admission/portal/config';
import { PortalShell } from '@/features/admission/portal/shell';

export const metadata: Metadata = { title: 'Apply for admission' };
export const dynamic = 'force-dynamic';

/**
 * The same form, addressed by the school's code instead of its subdomain.
 *
 * A school that has not been given a vanity subdomain still needs a link it can
 * post, and every school has a code. The code is resolved server-side into an
 * id by `school_by_code`, so it is a lookup key and not an identifier the
 * browser gets to assert.
 */
export default async function ApplyByCodePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const config = await loadPortalConfig(code);
  if (!config) return <PortalClosed />;

  const base = portalBase(code);

  return (
    <PortalShell
      config={config}
      base={base}
      title="Apply for admission"
      intro={config.intro}
      door="apply"
    >
      <ApplyForm config={config} code={code} />
    </PortalShell>
  );
}
