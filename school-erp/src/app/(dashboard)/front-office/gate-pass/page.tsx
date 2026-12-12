import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { canEdit, canApprove } from '@/lib/auth/permissions';
import { personKey, resolvePersonNames } from '@/features/front-office/people';
import { GatePassManager, type GatePassListRow } from '@/features/front-office/gate-pass-manager';

export const metadata: Metadata = { title: 'Gate Pass - Front Office' };

export default async function GatePassPage() {
  const session = await requirePage('front_office');
  const supabase = await createClient();

  const { data: passes } = await supabase
    .from('front_office_gate_passes')
    .select('id, pass_no, person_type, person_id, reason, valid_from, valid_to, status, is_emergency')
    .order('created_at', { ascending: false })
    .limit(200);

  const personNames = await resolvePersonNames(supabase, passes ?? []);

  const rows: GatePassListRow[] = (passes ?? []).map((pass) => ({
    id: pass.id,
    passNo: pass.pass_no,
    personType: pass.person_type,
    personName: personNames.get(personKey(pass.person_type, pass.person_id)) ?? '—',
    reason: pass.reason,
    validFrom: pass.valid_from,
    validTo: pass.valid_to,
    status: pass.status,
    isEmergency: pass.is_emergency,
  }));

  const canEditPasses = canEdit({ role: session.role, permissions: session.permissions }, 'front_office');
  const canApprovePasses = canApprove({ role: session.role, permissions: session.permissions }, 'front_office');

  return (
    <>
      <PageHeader
        title="Gate Pass"
        description="Create and check passes for people leaving or coming back."
        breadcrumbs={[{ label: 'Front Desk', href: '/front-office' }, { label: 'Gate Pass' }]}
      />
      <GatePassManager
        passes={rows}
        canEdit={canEditPasses}
        canApprove={canApprovePasses}
      />
    </>
  );
}
