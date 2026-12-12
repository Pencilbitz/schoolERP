import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { GatePassForm } from '@/features/front-office/gate-pass-form';
import { requirePage } from '@/lib/auth/session';
import { canEdit, canApprove } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { asStringArray } from '@/features/front-office/schema';

export const metadata: Metadata = { title: 'Issue Gate Pass - Front Office' };

export default async function CreateGatePassPage() {
  const session = await requirePage('front_office');
  
  const canEditPasses = canEdit({ role: session.role, permissions: session.permissions }, 'front_office');
  if (!canEditPasses) notFound();
  
  const canApprovePasses = canApprove({ role: session.role, permissions: session.permissions }, 'front_office');

  const supabase = await createClient();
  const [{ data: students }, { data: staff }, { data: visitors }, { data: settings }] = await Promise.all([
    // Active only: a gate pass is written for a child who is on the premises,
    // and a picker that offers last year's leavers is offering a mistake.
    supabase
      .from('students')
      .select('id, first_name, last_name')
      .eq('status', 'active')
      .order('first_name'),
    supabase.from('staff').select('id, first_name, last_name').order('first_name'),
    supabase.from('front_office_visitors').select('id, name').order('name'),
    supabase.from('front_office_settings').select('gate_pass_types, emergency_override_roles').eq('school_id', session.schoolId).single(),
  ]);

  const canEmergencyOverride =
    canApprovePasses && asStringArray(settings?.emergency_override_roles).includes(session.role);

  return (
    <div className="max-w-3xl mx-auto w-full">
      <PageHeader
        title="Issue Gate Pass"
        description="Create a new temporary exit/entry pass."
        breadcrumbs={[
          { label: 'Front Desk', href: '/front-office' },
          { label: 'Gate Pass', href: '/front-office/gate-pass' },
          { label: 'Issue Pass' }
        ]}
      />
      <div className="mt-6">
        <GatePassForm 
          students={students ?? []}
          staff={staff ?? []}
          visitors={visitors ?? []}
          allowedTypes={
            asStringArray(settings?.gate_pass_types).length > 0
              ? asStringArray(settings?.gate_pass_types)
              : ['student', 'staff', 'visitor']
          }
          canEmergencyOverride={Boolean(canEmergencyOverride)}
        />
      </div>
    </div>
  );
}
