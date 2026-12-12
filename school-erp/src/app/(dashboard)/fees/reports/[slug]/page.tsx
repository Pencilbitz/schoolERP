import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { FeePageHeader } from '@/features/fees/ui';
import { EmptyState } from '@/components/shared/states';
import {
  EMPTY_FILTERS,
  findReport,
  type ReportFilters,
} from '@/features/fees/reports/definitions';
import { getFeeFilterOptions, runReport } from '@/features/fees/reports/queries';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { ReportView } from './report-view';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  return { title: findReport(slug)?.title ?? 'Fee report' };
}

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * One page renders any fee report.
 *
 * The filters live in the URL rather than in component state, so a report is a
 * link, and the query runs on the server, where the row cap and the permission
 * both are. `runReport` checks the grant itself, so this page is not the only
 * thing standing between a report and somebody without it.
 *
 * Only the filters a report DECLARES are read out of the query string. A stray
 * `mode=cash` on a report with no mode control would be ignored by the query
 * anyway, but a URL carrying filters the screen cannot show is a URL nobody can
 * trust when it arrives in a message.
 */
export default async function FeeReportPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const definition = findReport(slug);
  if (!definition) notFound();

  // Two entries in the catalogue are bespoke screens, listed so the index is
  // the whole of fee reporting. Reached by slug, they belong at their own address.
  if (definition.path) redirect(definition.path);

  const session = await requirePage(definition.page);

  const query = await searchParams;
  const filters: ReportFilters = { ...EMPTY_FILTERS };
  for (const key of definition.filters) filters[key] = one(query[key]);

  const [options, year] = await Promise.all([getFeeFilterOptions(), getAcademicYear()]);

  /*
   * An unasked-for date range means THIS ACADEMIC YEAR, not all time.
   *
   * These reports are bounded on dates rather than on `academic_session_id`,
   * and with neither end supplied they ran over every receipt the school had
   * ever taken — while the header above printed the selected year's name. The
   * label asserted a year the figures did not enforce, which is the worst of
   * the two options: a reader has no way to tell from the page that the total
   * covers three years rather than one.
   *
   * Defaulted rather than forced. Both ends stay in the filter bar, so the
   * range is visible as dates the reader can see and widen — an auditor
   * chasing money across a year boundary still can, and now knows they are
   * doing it.
   */
  if (definition.filters.includes('from') && definition.filters.includes('to')) {
    if (!filters.from && !filters.to) {
      filters.from = year.selected?.start_date ?? null;
      filters.to = year.selected?.end_date ?? null;
    }
  }

  let result;
  let error: string | null = null;
  try {
    result = await runReport(slug, filters);
  } catch (cause) {
    // A report that cannot run says so on the page, rather than handing the
    // reader the generic error boundary.
    error = cause instanceof Error ? cause.message : 'This report could not be produced.';
  }

  return (
    <>
      <FeePageHeader
        title={definition.title}
        description={definition.description}
        breadcrumbs={[
          { label: 'Fee Counter', href: '/fees' },
          { label: 'Reports', href: '/fees/reports' },
          { label: definition.group },
          { label: definition.title },
        ]}
      />

      {error || !result ? (
        <EmptyState title="This report could not be produced" description={error ?? undefined} />
      ) : (
        <ReportView
          definition={definition}
          filters={filters}
          result={result}
          options={options}
          schoolName={session.school?.name ?? ''}
          sessionName={year.selected?.name ?? null}
        />
      )}
    </>
  );
}
