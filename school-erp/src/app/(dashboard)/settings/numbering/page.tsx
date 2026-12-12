import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { NumberingWorkspace } from '@/features/numbering/numbering-workspace';
import {
  loadNumberSeries,
  loadSessionToken,
  loadTargetOptions,
} from '@/features/numbering/queries';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Document numbering' };

/**
 * Every number the ERP issues, in one place.
 *
 * Gated on `settings` rather than on each owning module, which is the same
 * decision the table's RLS makes: the person who sets a school up does it in
 * one sitting, and a screen that showed the admission series to one role and
 * the receipt series to another would be a worse answer to "what do our numbers
 * look like" than the four scattered screens it replaces.
 */
export default async function NumberingPage() {
  const session = await requirePage('settings');

  const [series, targetOptions, sessionToken, canEdit] = await Promise.all([
    loadNumberSeries(session.schoolId),
    loadTargetOptions(session.schoolId),
    loadSessionToken(session.schoolId),
    canEditNow(session, 'settings'),
  ]);

  return (
    <>
      <PageHeader
        title="Document numbering"
        description="Every number your school issues, such as admission numbers, receipts and certificates. Search for a number, or choose a module below. You can add as many number series as you need."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Document numbering' }]}
      />

      <NumberingWorkspace
        series={series}
        targetOptions={targetOptions}
        sessionToken={sessionToken}
        canEdit={canEdit}
      />
    </>
  );
}
