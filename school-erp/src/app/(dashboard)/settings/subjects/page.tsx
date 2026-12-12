import type { Metadata } from 'next';

import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import {
  listClassSubjects,
  listClasses,
  listElectiveRolls,
  listSections,
  listSessions,
  listStreams,
  listSubjectGroups,
  listSubjects,
  listTeachers,
} from '@/features/academic-setup/queries';
import { SubjectsWorkspace, type SubjectsTab } from './subjects-workspace';

export const metadata: Metadata = { title: 'Subjects' };

const TABS: SubjectsTab[] = ['subjects', 'mapping', 'electives', 'groups'];

/**
 * Subjects, their class mapping, their elective rolls and their groups — one
 * screen since three routes merged. `/settings/class-subjects` redirects here
 * with `?tab=mapping` and `/settings/electives` with `?tab=electives`, which is
 * the only thing that reads the search param: the workspace seeds its tab from
 * it once and then owns it.
 *
 * The page draws its own header, so there is no `PageHeader` here — the tab
 * rail and the title are one card, because a subject created on the first tab
 * becomes a row on the second and the two have to read as one place.
 */
export default async function SubjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const session = await requirePage('subjects');
  const { tab } = await searchParams;

  const [subjects, groups, streams, classes, sections, mappings, teachers, sessions, electives] =
    await Promise.all([
      listSubjects(),
      listSubjectGroups(),
      listStreams(),
      listClasses(),
      listSections(),
      listClassSubjects(),
      listTeachers(),
      listSessions(),
      listElectiveRolls(),
    ]);

  return (
    <SubjectsWorkspace
      subjects={subjects}
      groups={groups}
      streams={streams}
      classes={classes}
      sections={sections}
      mappings={mappings}
      teachers={teachers}
      electives={electives.allocations}
      electiveStudents={electives.students}
      activeSessionId={sessions.find((row) => row.is_active)?.id ?? null}
      canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'subjects')}
      initialTab={TABS.includes(tab as SubjectsTab) ? (tab as SubjectsTab) : 'subjects'}
    />
  );
}
