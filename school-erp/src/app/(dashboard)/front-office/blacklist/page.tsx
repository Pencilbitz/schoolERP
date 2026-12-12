import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { canEdit } from '@/lib/auth/permissions';
import { BlacklistManager, type BlacklistRow } from '@/features/front-office/blacklist-manager';

export const metadata: Metadata = { title: 'Blacklist - Front Office' };

export default async function BlacklistPage() {
  const session = await requirePage('front_office');
  const supabase = await createClient();

  const { data: entries } = await supabase
    .from('front_office_blacklist')
    .select('id, name, id_proof_no, reason, visitor_id, added_at')
    .is('removed_at', null)
    .order('added_at', { ascending: false })
    .limit(200);

  const rows: BlacklistRow[] = (entries ?? []).map((entry) => ({
    id: entry.id,
    name: entry.name,
    idProofNo: entry.id_proof_no,
    reason: entry.reason,
    visitorId: entry.visitor_id,
    addedAt: entry.added_at,
  }));

  const canEditBlacklist = canEdit({ role: session.role, permissions: session.permissions }, 'front_office');

  return (
    <>
      <PageHeader
        title="Blacklist"
        description="See who is barred and add warnings."
        breadcrumbs={[{ label: 'Front Desk', href: '/front-office' }, { label: 'Blacklist' }]}
      />
      <BlacklistManager
        entries={rows}
        canEdit={canEditBlacklist}
      />
    </>
  );
}
