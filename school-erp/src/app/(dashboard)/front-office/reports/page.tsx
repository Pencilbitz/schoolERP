import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { ReportsDashboard } from '@/features/front-office/reports-dashboard';

export const metadata: Metadata = { title: 'Reports - Front Office' };

export default async function ReportsPage() {
  const session = await requirePage('front_office');
  const supabase = await createClient();

  const [
    { count: totalVisitors },
    { count: totalGatePasses },
    { count: totalEnquiries },
    { count: totalBlacklisted },
    { data: enquiriesData },
    { data: gatePassesData },
  ] = await Promise.all([
    supabase.from('front_office_visitors').select('id', { count: 'exact', head: true }).eq('school_id', session.schoolId),
    supabase.from('front_office_gate_passes').select('id', { count: 'exact', head: true }).eq('school_id', session.schoolId),
    supabase.from('front_office_enquiries').select('id', { count: 'exact', head: true }).eq('school_id', session.schoolId),
    supabase.from('front_office_blacklist').select('id', { count: 'exact', head: true }).eq('school_id', session.schoolId).is('removed_at', null),
    supabase.from('front_office_enquiries').select('status, type').eq('school_id', session.schoolId),
    supabase.from('front_office_gate_passes').select('status').eq('school_id', session.schoolId),
  ]);

  const stats = {
    totalVisitors: totalVisitors ?? 0,
    totalGatePasses: totalGatePasses ?? 0,
    totalEnquiries: totalEnquiries ?? 0,
    totalBlacklisted: totalBlacklisted ?? 0,
    enquiriesByStatus: {} as Record<string, number>,
    enquiriesByType: {} as Record<string, number>,
    gatePassesByStatus: {} as Record<string, number>,
    visitorsByStatus: {} as Record<string, number>,
  };

  (enquiriesData ?? []).forEach((e) => {
    stats.enquiriesByStatus[e.status] = (stats.enquiriesByStatus[e.status] || 0) + 1;
    stats.enquiriesByType[e.type] = (stats.enquiriesByType[e.type] || 0) + 1;
  });

  (gatePassesData ?? []).forEach((p) => {
    stats.gatePassesByStatus[p.status] = (stats.gatePassesByStatus[p.status] || 0) + 1;
  });

  return (
    <>
      <PageHeader
        title="Reports"
        description="See reports on front office work."
        breadcrumbs={[{ label: 'Front Desk', href: '/front-office' }, { label: 'Reports' }]}
      />
      <ReportsDashboard stats={stats} />
    </>
  );
}
