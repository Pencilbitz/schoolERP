import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { EMPTY_FILTERS, findReport, type ReportFilters } from '@/features/library/reports/definitions';
import { runReport } from '@/features/library/reports/queries';
import { requirePage } from '@/lib/auth/session';
import { ReportView } from './report-view';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  return { title: findReport(slug)?.title ?? 'Report' };
}

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * One page renders any Library report — mirrors
 * `admission/reports/[slug]/page.tsx` exactly. The filters live in the URL
 * rather than in component state, so a report is a link, and the query runs
 * on the server, where the row cap and the permission both are.
 */
export default async function LibraryReportPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const definition = findReport(slug);
  if (!definition) notFound();

  const session = await requirePage(definition.page);

  const breadcrumbs = [
    { label: 'Library', href: '/library/dashboard' },
    { label: 'Reports', href: '/library/reports' },
    { label: definition.title },
  ];

  const query = await searchParams;
  const filters: ReportFilters = {
    ...EMPTY_FILTERS,
    from: one(query.from),
    to: one(query.to),
  };

  let result;
  let error: string | null = null;
  try {
    result = await runReport(slug, filters);
  } catch (cause) {
    // A report that cannot run says so on the page, rather than handing the
    // user the generic error boundary.
    error = cause instanceof Error ? cause.message : 'This report could not be produced.';
  }

  return (
    <>
      <PageHeader title={definition.title} description={definition.description} breadcrumbs={breadcrumbs} />

      {error || !result ? (
        <EmptyState title="This report could not be produced" description={error ?? undefined} />
      ) : (
        <ReportView definition={definition} filters={filters} result={result} schoolName={session.school?.name ?? ''} />
      )}
    </>
  );
}
