import type { Metadata } from 'next';

import { CalendarClock } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { GraphForm } from '@/features/exams/graph-form';
import { loadGraphFormOptions } from '@/features/exams/graph-options';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'New result graph' };

/**
 * Defining a graph — 0349.
 *
 * The definition is committed by the form, not by this page, and lands on the
 * graph's own page where it can be drawn against a real class. That order is
 * deliberate: a definition that has never been drawn is a guess, and the
 * fastest way to find out that the axis is wrong is to look at it.
 */
export default async function NewExamGraphPage() {
  const session = await requirePage('exams', 'edit');
  const year = await getAcademicYear();

  if (!year.selected) {
    return (
      <>
        <PageHeader title="New graph" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="A graph is drawn across an academic year's terms and assessments."
        />
      </>
    );
  }

  const options = await loadGraphFormOptions(year.selected.id);
  const canEdit = await canEditNow(session, 'exams');

  return (
    <>
      <PageHeader
        title="New graph"
        description="Describe what the chart shows. It is saved as a definition and drawn for whichever class you are viewing."
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Result graphs', href: '/exams/graphs' },
          { label: 'New' },
        ]}
      />

      <GraphForm
        config={null}
        classes={options.classes}
        terms={options.terms}
        exams={options.exams}
        canEdit={canEdit}
      />
    </>
  );
}
