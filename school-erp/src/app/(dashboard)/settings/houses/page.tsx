import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { listTeachers } from '@/features/academic-setup/queries';
import { listHousesWithCounts } from '@/features/academic-setup/house-queries';
import { HousesWorkspace } from './houses-workspace';

export const metadata: Metadata = { title: 'Houses' };

/**
 * The houses, as things you can open.
 *
 * This was a table of master data on a screen called Academic Structure, and a
 * house was a row you could rename. It is now a card you click into, because
 * the question schools actually have about a house — who is IN it — had no
 * screen at all: `students.house_id` has existed since 0015 and the only way to
 * set it was one student at a time through the student form.
 */
export default async function HousesPage() {
  const session = await requirePage('academics');
  const year = await getAcademicYear();

  const [{ houses, counts }, teachers] = await Promise.all([
    listHousesWithCounts(year.selected?.id ?? null),
    listTeachers(),
  ]);

  const assigned = [...counts.values()].reduce((total, count) => total + count, 0);

  return (
    <>
      <PageHeader
        title="Houses"
        description="The groups students are sorted into for sports and inter-house competitions. They appear on ID cards and in the house standings. Open a house to add students to it."
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Houses' }]}
        badge={
          houses.length > 0 ? (
            <Badge variant="secondary">
              {assigned} student{assigned === 1 ? '' : 's'} placed
            </Badge>
          ) : undefined
        }
      />

      <HousesWorkspace
        houses={houses}
        counts={Object.fromEntries(counts)}
        teachers={teachers}
        yearName={year.selected?.name ?? null}
        canEdit={await canEditNow(session, 'academics')}
      />
    </>
  );
}
