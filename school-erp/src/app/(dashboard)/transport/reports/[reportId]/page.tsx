import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getAcademicYear } from '@/lib/academic-year';
import { inStudentYear, inTransportYear } from '@/features/transport/year-scope';
import { TransportReportDetailView } from '@/features/transport/reports/report-detail-view';
import { findTransportReport } from '@/features/transport/reports/definitions';

interface Props {
  params: Promise<{ reportId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { reportId } = await params;
  return { title: findTransportReport(reportId)?.title ?? 'Transport report' };
}

/**
 * One report, in the shell every report shares.
 *
 * The header names the report rather than the module: a breadcrumb reading
 * 'Transport / Reports / transport-fee-defaulters' told the reader the slug,
 * which they already had in the address bar, and never told them what the
 * report was called.
 */
export default async function TransportReportDetailPage({ params }: Props) {
  const session = await requirePage('transport');
  const { reportId } = await params;
  const supabase = await createClient();

  const yearId = (await getAcademicYear()).selected?.id ?? null;

  // The route and stop FILTERS. Narrowed to the year — 0551 — because a filter
  // offering last year's routes would let somebody run this year's report
  // against a route that is not in it and read the empty result as a fact.
  const { data: yearRoutes } = await inTransportYear(
    supabase.from('transport_routes').select('id').eq('is_active', true),
    yearId,
  );
  const yearRouteIds = (yearRoutes ?? []).map((row) => row.id);

  // Stops have no year of their own — they hang off a route, so the route's
  // year is what reaches them. No routes this year means no stops, which is a
  // resolved empty rather than an `.in([])` nobody should have to reason about.
  const stopsPromise = yearRouteIds.length
    ? supabase
        .from('transport_stops')
        .select('id, name, route_id')
        .in('route_id', yearRouteIds)
        .order('sequence_no')
    : Promise.resolve({ data: [] as { id: string; name: string; route_id: string }[] });

  const [routesRes, vehiclesRes, stopsRes, driversRes, classesRes] = await Promise.all([
    inTransportYear(
      supabase.from('transport_routes').select('id, name, code').eq('is_active', true),
      yearId,
    ).order('name'),
    supabase
      .from('transport_vehicles')
      .select('id, registration_no, name')
      .eq('is_active', true)
      .order('registration_no'),
    stopsPromise,
    supabase
      .from('transport_drivers')
      .select('id, licence_no, staff:staff(first_name, last_name)')
      .eq('is_active', true),
    // Classes are new here: the fee reports are asked "what does Class VI pay",
    // and until now the only way to answer was to export the lot and filter it
    // in a spreadsheet. Of the year on screen, like the routes above.
    inStudentYear(supabase.from('classes').select('id, name, sort_order'), yearId).order(
      'sort_order',
    ),
  ]);

  const filterOptions = {
    routes: (routesRes.data ?? []) as { id: string; name: string; code: string | null }[],
    vehicles: (vehiclesRes.data ?? []) as {
      id: string;
      registration_no: string;
      name: string | null;
    }[],
    stops: (stopsRes.data ?? []) as { id: string; name: string; route_id: string }[],
    drivers: (driversRes.data ?? []) as unknown as {
      id: string;
      staff: { first_name: string; last_name: string } | null;
      licence_no: string | null;
    }[],
    classes: (classesRes.data ?? []).map((row) => ({ id: row.id, name: row.name })),
  };

  const report = findTransportReport(reportId);
  const title = report?.title ?? 'Report detail';

  return (
    <>
      <PageHeader
        title={title}
        description={
          report?.description ?? 'Detailed view and export options for this report.'
        }
        breadcrumbs={[
          { label: 'Transport Yard', href: '/transport' },
          { label: 'Reports', href: '/transport/reports' },
          { label: title },
        ]}
      />
      <TransportReportDetailView
        reportId={reportId}
        filterOptions={filterOptions}
        title={title}
        schoolName={session.school?.name ?? undefined}
      />
    </>
  );
}
