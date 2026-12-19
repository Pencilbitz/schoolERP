import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { TENANT_DOMAIN } from '@/lib/tenant-host';
import { SchoolProfileForm } from './school-profile-form';

export const metadata: Metadata = { title: 'School profile' };

export default async function SchoolProfilePage() {
  const session = await requirePage('settings');

  // Assembled here rather than in the client component: `TENANT_DOMAIN` reads
  // an env var, and the host a deployment serves tenants on is a server fact.
  const domain = session.school.subdomain
    ? `${session.school.subdomain}.${TENANT_DOMAIN}`
    : null;

  return (
    <>
      <PageHeader
        title="School profile"
        description="Manage the school details, contact information and images used on sign-in and printed documents."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'School profile' }]}
      />

      <SchoolProfileForm
        school={session.school}
        domain={domain}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'settings')}
      />
    </>
  );
}
