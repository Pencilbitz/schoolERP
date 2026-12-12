import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { getTenantSettings } from '@/features/settings/queries';
import { MODULE_CATALOGUE, isModuleEnabled } from '@/features/settings/modules';
import { getSetupStatus } from '@/features/setup-wizard/status';
import { SchoolSetupWizard } from '@/features/setup-wizard/setup-wizard';

export const metadata: Metadata = { title: 'Set up your school' };

/**
 * The first-run set-up for a school's administrator. The dashboard sends them
 * here on sign-in while the school has no academic year, classes or terms;
 * they can also come back to it from the link it leaves, until it is done.
 */
export default async function GettingStartedPage() {
  const session = await requirePage('settings', 'edit');
  if (session.role !== 'admin') redirect('/dashboard');

  const [status, settings] = await Promise.all([getSetupStatus(), getTenantSettings()]);
  const school = session.school;

  return (
    <>
      <PageHeader
        title="Set up your school"
        description={
          status.ready
            ? 'Your school is set up. You can still review the details here.'
            : 'A few steps and your school is ready for students, staff and parents.'
        }
      />
      <SchoolSetupWizard
        school={{
          name: school.name,
          code: school.code,
          board: school.board ?? '',
          address: school.address ?? '',
          city: school.city ?? '',
          state: school.state ?? '',
          pincode: school.pincode ?? '',
          phone: school.phone ?? '',
          email: school.email ?? '',
          website: school.website ?? '',
        }}
        existing={{ session: status.session, classCount: status.classCount, termCount: status.termCount }}
        modules={MODULE_CATALOGUE.map((module) => ({
          key: module.key,
          label: module.label,
          description: module.description,
          on: isModuleEnabled(settings?.features, module.key),
        }))}
        me={{
          fullName: session.profile.full_name ?? '',
          phone: session.profile.phone ?? '',
          email: session.email,
        }}
      />
    </>
  );
}
