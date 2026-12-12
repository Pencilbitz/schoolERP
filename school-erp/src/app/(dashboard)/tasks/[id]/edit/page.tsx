import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { TaskForm } from '@/features/tasks/components/task-form';
import { getTaskDetail, getTaskSetup } from '@/features/tasks/queries';
import { taskNo } from '@/features/tasks/vocabulary';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Edit Task' };

/** Change what a task is. Its creator, its project's coordinator, or oversight. */
export default async function EditTaskPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage('tasks');
  const { id } = await params;

  const [detail, setup] = await Promise.all([getTaskDetail(id), getTaskSetup()]);
  if (!detail) notFound();
  // A pasted link from somebody who may only read it goes back to the task,
  // where the page says what they can do.
  if (!detail.canManage) redirect(`/tasks/${id}`);

  const label = taskNo(detail.task.taskNo);

  return (
    <>
      <PageHeader
        title={`Edit ${label}`}
        description="Changing who it is assigned to tells the new person. Everything you change is written on the task's trail."
        breadcrumbs={[
          { label: 'Task Board', href: '/tasks' },
          { label, href: `/tasks/${id}` },
          { label: 'Edit' },
        ]}
      />
      <div className="max-w-3xl">
        <TaskForm setup={setup} task={detail.task} />
      </div>
    </>
  );
}
