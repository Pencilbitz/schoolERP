import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { PublishPanel } from '@/features/exams/publish-panel';
import { loadPublishTargets } from '@/features/exams/publish-targets';
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Publish results' };

/**
 * Releasing an assessment's results — §6.
 *
 * The assessment-first door: you already know which exam, and you are choosing
 * which of its classes to release. `/exams/publish` is the same panel reached
 * the other way round, and both load their targets from `publish-targets.ts`.
 */
export default async function PublishResultsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('exams');
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from('exams')
    .select('id, name, status, academic_session_id')
    .eq('id', id)
    .maybeSingle();

  if (!exam) notFound();

  /**
   * The targets and the designs, from the loader `/exams/publish` uses too.
   *
   * This page held the logic and the class-first door would have been a second
   * copy of it — including `withResults`, the count a school reads before
   * deciding a class is ready to release. See `publish-targets.ts`.
   */
  const { targets, templates } = await loadPublishTargets(exam.id);

  const examClosed = exam.status === 'locked' || exam.status === 'published';

  return (
    <>
      <PageHeader
        title={`${exam.name} — publish`}
        description="Share the report card here so the family can see it. If you take it back, the family loses access."
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: exam.name, href: `/exams/${exam.id}` },
          { label: 'Publish' },
        ]}
      />

      {targets.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="This assessment examines no class yet"
          description="Map subjects to a class before there is anything to release."
        />
      ) : (
        <PublishPanel
          examId={exam.id}
          targets={targets}
          canPublish={canApprove(
            { role: session.role, permissions: session.permissions },
            'exams',
          )}
          examClosed={examClosed}
          templates={templates}
        />
      )}
    </>
  );
}
