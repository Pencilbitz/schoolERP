import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { canEdit, canApprove } from '@/lib/auth/permissions';
import { personKey, resolvePersonNames } from '@/features/front-office/people';
import { GatePassDetail } from '@/features/front-office/gate-pass-detail';

export const metadata: Metadata = { title: 'Gate Pass Details - Front Office' };

export default async function GatePassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('front_office');
  const supabase = await createClient();

  const { data: pass } = await supabase
    .from('front_office_gate_passes')
    .select('*')
    .eq('id', id)
    .single();

  if (!pass) notFound();

  const personNames = await resolvePersonNames(supabase, [pass]);
  const personName = personNames.get(personKey(pass.person_type, pass.person_id)) ?? 'Unknown';

  const { data: approvals } = await supabase
    .from('front_office_gate_pass_approvals')
    .select('*, approver:profiles!approver_id(full_name)')
    .eq('gate_pass_id', pass.id)
    .order('step_no');

  const canEditPasses = canEdit({ role: session.role, permissions: session.permissions }, 'front_office');
  const canApprovePasses = canApprove({ role: session.role, permissions: session.permissions }, 'front_office');

  return (
    <div className="max-w-4xl mx-auto w-full">
      <PageHeader
        title={`Gate Pass ${pass.pass_no}`}
        description="See the pass, approve it or confirm the person left."
        breadcrumbs={[
          { label: 'Front Desk', href: '/front-office' },
          { label: 'Gate Pass', href: '/front-office/gate-pass' },
          { label: pass.pass_no }
        ]}
      />
      <div className="mt-6">
        <GatePassDetail 
          pass={{ ...pass, personName }}
          approvals={approvals ?? []}
          canEdit={canEditPasses}
          canApprove={canApprovePasses}
          userId={session.userId}
          userRole={session.role}
        />
      </div>
    </div>
  );
}
