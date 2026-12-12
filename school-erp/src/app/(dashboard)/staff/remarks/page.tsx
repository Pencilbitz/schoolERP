import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { fetchStaffRemarksListing } from './services/staffRemarkService';
import { StaffRemarksWorkspace } from './components/StaffRemarksWorkspace';

export const metadata: Metadata = { title: 'Staff remarks' };

/**
 * Remarks against a staff member — appreciations, warnings and the points on
 * them.
 *
 * ── What was corrected here ────────────────────────────────────────────────
 * The page used to draw its own heading in `text-slate-900`, a colour that is
 * black in both themes, so the title vanished into the background in dark mode.
 * It also wrapped itself in `p-6 max-w-7xl mx-auto`, on top of the padding and
 * the wider `max-w-[100rem]` the dashboard shell already applies — which is why
 * this one screen sat narrower and further from the rail than every page beside
 * it. Both are the shell's job, and now only the shell does them.
 *
 * The gate is real, not decorative: the listing below resolves through
 * `requirePage('staff')` too, but a page that renders before it asks is a page
 * that flashes a heading at somebody it is about to refuse.
 */
export default async function StaffRemarksPage() {
  await requirePage('staff');

  const {
    staffSummaryList,
    allRemarks,
    staffOptions,
    categories,
    departments,
    designations,
    currentAcademicYear,
  } = await fetchStaffRemarksListing();

  return (
    <>
      <PageHeader
        title="Staff remarks"
        description="Appreciations, warnings and the points on them, against each employee."
        breadcrumbs={[{ label: 'Staff Room', href: '/staff' }, { label: 'Remarks' }]}
      />

      <StaffRemarksWorkspace
        staffSummaryList={staffSummaryList}
        allRemarks={allRemarks}
        staffOptions={staffOptions}
        categories={categories}
        departments={departments}
        designations={designations}
        currentAcademicYear={currentAcademicYear}
      />
    </>
  );
}
