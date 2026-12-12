import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { VisitorDetail } from '@/features/front-office/visitor-detail';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Visitor' };

export default async function VisitorDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('front_office');
  const supabase = await createClient();

  const [{ data: visitor }, { data: logs }, { data: settings }] = await Promise.all([
    supabase.from('front_office_visitors').select('*').eq('id', id).maybeSingle(),
    supabase
      .from('front_office_visitor_logs')
      .select(
        'id, host_id, purpose, expected_duration_minutes, badge_no, check_in_at, check_out_at, status',
      )
      .eq('visitor_id', id)
      .order('check_in_at', { ascending: false }),
    supabase
      .from('front_office_settings')
      .select('overdue_threshold_minutes')
      .eq('school_id', session.schoolId)
      .single(),
  ]);

  if (!visitor) notFound();

  const hostIds = [
    ...new Set((logs ?? []).map((log) => log.host_id).filter((v): v is string => Boolean(v))),
  ];
  const { data: hostRows } =
    hostIds.length > 0
      ? await supabase.from('profiles').select('id, full_name').in('id', hostIds)
      : { data: [] as { id: string; full_name: string | null }[] };
  const hostNameById = new Map((hostRows ?? []).map((host) => [host.id, host.full_name]));

  const history = (logs ?? []).map((log) => ({
    ...log,
    hostName: (log.host_id && hostNameById.get(log.host_id)) || '—',
  }));

  return (
    <>
      <PageHeader
        title={visitor.name}
        description={visitor.contact}
        breadcrumbs={[
          { label: 'Front Desk', href: '/front-office' },
          { label: 'Visitors', href: '/front-office/visitors' },
          { label: visitor.name },
        ]}
      />
      <VisitorDetail
        visitor={visitor}
        history={history}
        overdueThresholdMinutes={settings?.overdue_threshold_minutes ?? 60}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'front_office')}
      />
    </>
  );
}
