import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { TaskForm } from '@/features/tasks/components/task-form';
import { getTaskSetup } from '@/features/tasks/queries';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'New Task' };

/**
 * Hand somebody a task. `?project=` and `?to=` prefill the form, so a
 * project's page or a person's row can link straight here.
 */
export default async function NewTaskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage('tasks', 'edit');
  const params = await searchParams;
  const setup = await getTaskSetup();

  const pick = (value: string | string[] | undefined) => (typeof value === 'string' && value ? value : null);
  const project = pick(params.project);
  const to = pick(params.to);

  return (
    <>
      <PageHeader
        title="New task"
        description="Say what needs doing, who is doing it, and by when. They are notified the moment you save."
        breadcrumbs={[{ label: 'Task Board', href: '/tasks' }, { label: 'New task' }]}
      />
      <div className="max-w-3xl">
        <TaskForm
          setup={setup}
          defaults={{
            project: project && setup.projects.some((p) => p.id === project) ? project : null,
            assignee: to && setup.staff.some((s) => s.id === to) ? to : null,
          }}
        />
      </div>
    </>
  );
}
