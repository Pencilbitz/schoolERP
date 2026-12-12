import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { listUnresolvedLostDamagedCopies } from '@/features/library/actions';
import { requirePage } from '@/lib/auth/session';
import { LostDamagedWorkspace } from './lost-damaged-workspace';

export const metadata: Metadata = { title: 'Lost / Damaged' };

/**
 * Report Lost (only from an open loan) or Report Damaged (a copy not
 * currently issued — auto-attributed to its most recent returned loan, if
 * any), then resolve the copy: write it off, or replace it with a fresh one.
 * The charge itself is collected on `/library/fines` (0214), the same ledger
 * an overdue fine already uses.
 */
export default async function LostDamagedPage() {
  await requirePage('library');
  const result = await listUnresolvedLostDamagedCopies();

  return (
    <>
      <PageHeader
        title="Lost / Damaged"
        description="Report a lost or damaged copy, then write it off or replace it."
        breadcrumbs={[{ label: 'Library', href: '/library/books' }, { label: 'Lost / Damaged' }]}
      />

      <LostDamagedWorkspace unresolvedCopies={result.ok ? result.data : []} />
    </>
  );
}
