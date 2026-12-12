import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { ProjectManager } from '@/features/tasks/components/project-manager';
import { StatusManager } from '@/features/tasks/components/status-manager';
import { getTaskSetup } from '@/features/tasks/queries';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Projects & Statuses' };

/**
 * How Tasks is set up: projects with their coordinators and teams, and the
 * school's own statuses.
 *
 * Gated on the Tasks key's `view`, not on Settings: a project's coordinator is
 * very often a teacher who holds no Settings key, and this is where they look
 * after their team. What each reader can CHANGE is the database's answer —
 * statuses and new projects are oversight's, a project's own details its
 * coordinators' — and the screen draws only those controls.
 */
export default async function TaskSettingsPage() {
  await requirePage('tasks');
  const setup = await getTaskSetup();

  return (
    <>
      <PageHeader
        title="Projects & Statuses"
        description={
          setup.oversees
            ? 'Projects group the work and name who coordinates it. Statuses are your school’s words for where a task stands.'
            : 'The projects you are on, and who coordinates them.'
        }
        breadcrumbs={[{ label: 'Task Board', href: '/tasks' }, { label: 'Projects & Statuses' }]}
      />

      <div className="space-y-10">
        <ProjectManager projects={setup.projects} staff={setup.staff} oversees={setup.oversees} />
        {setup.oversees && <StatusManager statuses={setup.statuses} />}
      </div>
    </>
  );
}
