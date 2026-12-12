import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import { readIntegrations } from '@/features/platform/integrations/actions';
import { getTenant } from '@/features/platform/tenants/queries';
import { can } from '@/features/platform/permissions';
import { requireModule } from '@/lib/platform/auth';

import { IntegrationsWorkspace } from './integrations-workspace';

/**
 * One school's delivery credentials.
 *
 * This screen used to be `/settings/integrations`, inside the school. It moved
 * here in full — same four panels, same "blank means unchanged" rule — because
 * who a school sends through is now the platform's decision. 0146 is the other
 * half: a school admin can no longer read or write these rows at all, so
 * deleting the old screen removed a convenience AND a permission rather than
 * just hiding a page that still worked.
 */
export default async function TenantIntegrationsPage({
  params,
}: PageProps<'/master/tenants/[tenantId]/integrations'>) {
  const operator = await requireModule('integrations', 'view');
  const { tenantId } = await params;

  const tenant = await getTenant(tenantId);
  if (!tenant) notFound();

  const result = await readIntegrations(tenantId);

  /**
   * The address this school's payment gateway has to be told to call.
   *
   * Built from the request's own Host header so what an operator copies is the
   * domain the app is actually being served on, and from the TENANT's code
   * rather than the session's — the operator has no school, and pasting the
   * wrong school's webhook into Razorpay is the kind of mistake that surfaces
   * as a family being charged with no receipt appearing anywhere.
   */
  const requestHeaders = await headers();
  const host = requestHeaders.get('host');
  const proto =
    requestHeaders.get('x-forwarded-proto') ??
    (host?.startsWith('localhost') || host?.startsWith('127.0.0.1') ? 'http' : 'https');
  const webhookUrl = host ? `${proto}://${host}/api/payments/${tenant.code}` : null;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight">Integrations</h2>
        <p className="text-sm text-muted-foreground">
          The services {tenant.name} sends and collects through. Stored secrets are never shown
          again — leave a secret field blank to keep it unchanged.
        </p>
      </div>

      {result.ok ? (
        <IntegrationsWorkspace
          schoolId={tenant.id}
          smtp={result.data.smtp}
          sms={result.data.sms}
          payment={result.data.payment}
          whatsapp={result.data.whatsapp}
          canEdit={can({ role: operator.role }, 'integrations', 'edit')}
          webhookUrl={webhookUrl}
          schoolMail={result.data.schoolMail}
          sharedFallback={result.data.sharedFallback}
          smsSender={result.data.smsSender}
        />
      ) : (
        <p className="rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
          {result.error}
        </p>
      )}
    </div>
  );
}
