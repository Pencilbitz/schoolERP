import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import type { Option } from '@/components/shared/form-fields';
import { IncidentForm } from '@/features/discipline/incident-form';
import { requireWritablePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Report Incident - Discipline' };

export default async function NewIncidentPage() {
  const { session } = await requireWritablePage('discipline');
  const supabase = await createClient();

  const { data: types } = await supabase
    .from('discipline_incident_types')
    .select('id, name')
    .eq('school_id', session.schoolId)
    .eq('is_active', true)
    .order('sort_order');

  const incidentTypeOptions: Option[] = (types ?? []).map((type) => ({ value: type.id, label: type.name }));

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageHeader
        title="Report Incident"
        description="Record a discipline incident for one or more students."
        breadcrumbs={[
          { label: 'Discipline', href: '/discipline' },
          { label: 'Incidents', href: '/discipline/incidents' },
          { label: 'Report' },
        ]}
      />
      <div className="mt-6">
        <IncidentForm schoolId={session.schoolId} incidentTypeOptions={incidentTypeOptions} />
      </div>
    </div>
  );
}
