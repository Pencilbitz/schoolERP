// From the client-safe barrel, not `@/components/icon-set`. This is a server component
// and `EmptyState` is a client one, so the icon crosses the boundary as a prop
// — a raw icon function arrives there as "Functions cannot be passed directly
// to Client Components" at runtime. The barrel makes it a client reference.
import { Ban } from '@/components/icons';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { EmptyState } from '@/components/shared/states';
import { PageHeader } from '@/components/shared/page-header';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ENQUIRY_SOURCES } from '@/features/admission/constants';
import {
  EMPTY_FILTERS,
  findReport,
  type ReportFilters,
} from '@/features/admission/reports/definitions';
import { runReport, TOO_LARGE_FOR_SCREEN } from '@/features/admission/reports/queries';
import { ReportOversize, ReportView } from './report-view';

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
 * One page renders any report.
 *
 * The filters live in the URL rather than in component state, so a report is a
 * link: the head of admissions can send "confirmed applicants for Nursery since
 * April" to somebody instead of describing which boxes to tick. It also means
 * the query runs on the server, where the row cap and the permission both are.
 */
export default async function ReportPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const definition = findReport(slug);
  if (!definition) notFound();

  const session = await requirePage(definition.page);
  const year = await getAcademicYear();

  const breadcrumbs = [
    { label: 'Admission Desk', href: '/admission' },
    { label: 'Reports', href: '/admission/reports' },
    { label: definition.title },
  ];

  if (definition.unavailable) {
    return (
      <>
        <PageHeader
          title={definition.title}
          description={definition.description}
          breadcrumbs={breadcrumbs}
        />
        <EmptyState
          icon={Ban}
          title="This report cannot be produced yet"
          description={definition.unavailable}
        />
      </>
    );
  }

  const query = await searchParams;
  const filters: ReportFilters = {
    ...EMPTY_FILTERS,
    from: one(query.from),
    to: one(query.to),
    classApplied: one(query.classApplied),
    stage: one(query.stage),
    outcome: one(query.outcome),
    source: one(query.source),
  };

  const supabase = await createClient();
  const { data: classes } = year.selected
    ? await supabase
        .from('classes')
        .select('name')
        .eq('academic_session_id', year.selected.id)
        .order('sort_order')
        .order('name')
    : { data: [] as { name: string }[] };

  let result;
  let error: string | null = null;
  /*
   * Whether the workbook would still be produced.
   *
   * A report can fail to reach the screen for two different reasons, and they
   * need different pages. "More lines than a browser can hold" has a way out —
   * the same report as a file — and the page below offers it. "More records
   * than a report may read" does not: the file would refuse in exactly the
   * same place, and a button that fails when pressed is worse than no button.
   */
  let downloadable = false;
  try {
    result = await runReport(slug, filters);
  } catch (cause) {
    // A report that cannot run says so on the page. Throwing would hand the
    // user the generic error boundary, which does not tell them the date range
    // was too wide.
    error = cause instanceof Error ? cause.message : 'This report could not be produced.';
    downloadable = cause instanceof Error && cause.name === TOO_LARGE_FOR_SCREEN;
  }

  return (
    <>
      <PageHeader
        title={definition.title}
        description={definition.description}
        breadcrumbs={breadcrumbs}
      />

      {error || !result ? (
        <ReportOversize
          definition={definition}
          filters={filters}
          classNames={(classes ?? []).map((row) => row.name)}
          sources={[...ENQUIRY_SOURCES]}
          message={error ?? 'This report could not be produced.'}
          downloadable={downloadable}
          schoolName={session.school.name}
        />
      ) : (
        <ReportView
          definition={definition}
          filters={filters}
          result={result}
          classNames={(classes ?? []).map((row) => row.name)}
          sources={[...ENQUIRY_SOURCES]}
          sessionName={year.selected?.name ?? null}
          schoolName={session.school.name}
        />
      )}
    </>
  );
}
