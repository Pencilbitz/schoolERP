import { notFound } from 'next/navigation';

import { getTenant } from '@/features/platform/tenants/queries';
import { can } from '@/features/platform/permissions';
import { requireModule } from '@/lib/platform/auth';

import { DangerZone } from './danger-zone';

export default async function TenantDangerPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const operator = await requireModule('tenants', 'view');
  const { tenantId } = await params;
  const tenant = await getTenant(tenantId);
  if (!tenant) notFound();

  return (
    <DangerZone
      tenantId={tenant.id}
      tenantName={tenant.name}
      tenantCode={tenant.code}
      isActive={tenant.isActive}
      studentCount={tenant.studentCount}
      canEdit={can({ role: operator.role }, 'tenants', 'edit')}
      canDelete={can({ role: operator.role }, 'tenants', 'delete')}
    />
  );
}
