import type { Metadata } from 'next';

import { getAcademicYear } from '@/lib/academic-year';

import { MappingTabs } from './components/MappingTabs';

export const metadata: Metadata = { title: 'Subject Teacher Mapping' };

/**
 * The title, the year and the four views are one card — `MappingTabs` draws all
 * of it, so there is no `PageHeader` here. See the comment on that component:
 * the header, the rail and the tiles used to sit on three different backgrounds
 * before the first row of content.
 *
 * The year is read here rather than threaded up from the page beneath.
 * `getAcademicYear()` is `cache()`d and the page below awaits it too, so
 * whichever renders first pays for it and the other reads the resolved value —
 * the crown costs nothing to name the year it is about.
 */
export default async function SubjectTeacherMappingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const year = await getAcademicYear();

  return (
    <>
      <MappingTabs
        yearName={year.selected?.name ?? null}
        yearState={
          !year.selected
            ? 'none'
            : year.isHistorical
              ? 'past'
              : year.isFuture
                ? 'future'
                : 'active'
        }
      />
      {children}
    </>
  );
}
