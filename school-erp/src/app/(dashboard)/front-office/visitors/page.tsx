import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { VisitorsManager, type VisitorListRow } from '@/features/front-office/visitors-manager';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Visitors' };

/**
 * Reads the log, the visitor master and the host separately and joins them in
 * JS — the same shape transport's page uses (see its route/vehicle/driver/
 * staff fetch) — rather than a Supabase embedded select, which the hand-written
 * `Database` type here does not carry relationship metadata for.
 */
export default async function FrontOfficeVisitorsPage() {
  const session = await requirePage('front_office');
  const supabase = await createClient();

  const [{ data: logs }, { data: settings }] = await Promise.all([
    supabase
      .from('front_office_visitor_logs')
      .select(
        'id, visitor_id, host_id, purpose, expected_duration_minutes, check_in_at, check_out_at, status',
      )
      .order('check_in_at', { ascending: false })
      .limit(200),
    supabase
      .from('front_office_settings')
      .select('overdue_threshold_minutes')
      .eq('school_id', session.schoolId)
      .single(),
  ]);

  const visitorIds = [...new Set((logs ?? []).map((log) => log.visitor_id))];
  const hostIds = [
    ...new Set((logs ?? []).map((log) => log.host_id).filter((id): id is string => Boolean(id))),
  ];

  const [{ data: visitorRows }, { data: hostRows }] = await Promise.all([
    visitorIds.length > 0
      ? supabase
          .from('front_office_visitors')
          .select('id, name, contact, photo_url, is_blacklisted')
          .in('id', visitorIds)
      : Promise.resolve({ data: [] as { id: string; name: string; contact: string; photo_url: string | null; is_blacklisted: boolean }[] }),
    hostIds.length > 0
      ? supabase.from('profiles').select('id, full_name').in('id', hostIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
  ]);

  // Gate photographs live in a private bucket since 0394, so the stored value
  // is a path. Signed once for the page, before the rows are indexed.
  const visitorsById = new Map(
    (await signOn('visitor-photos', visitorRows ?? [], 'photo_url')).map((visitor) => [
      visitor.id,
      visitor,
    ]),
  );
  const hostNameById = new Map((hostRows ?? []).map((host) => [host.id, host.full_name]));

  const rows: VisitorListRow[] = (logs ?? []).flatMap((log) => {
    const visitor = visitorsById.get(log.visitor_id);
    if (!visitor) return [];
    return [
      {
        logId: log.id,
        visitorId: visitor.id,
        name: visitor.name,
        contact: visitor.contact,
        photoUrl: visitor.photo_url,
        isBlacklisted: visitor.is_blacklisted,
        hostName: (log.host_id && hostNameById.get(log.host_id)) || '—',
        purpose: log.purpose,
        checkInAt: log.check_in_at,
        checkOutAt: log.check_out_at,
        status: log.status,
        expectedDurationMinutes: log.expected_duration_minutes,
      },
    ];
  });

  return (
    <>
      <PageHeader
        title="Visitors"
        description="Everyone who has signed in at the front desk, and who they are here to see."
        breadcrumbs={[{ label: 'Front Desk', href: '/front-office' }, { label: 'Visitors' }]}
      />
      <VisitorsManager
        visitors={rows}
        overdueThresholdMinutes={settings?.overdue_threshold_minutes ?? 60}
        canEdit={canEdit({ role: session.role, permissions: session.permissions }, 'front_office')}
      />
    </>
  );
}
export const dynamic = 'force-dynamic';
