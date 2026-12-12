import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { DisciplineIncidentTypeRow } from '@/types/database';
import { IncidentTypesManager } from './incident-types-manager';

export const metadata: Metadata = { title: 'Incident types' };

/**
 * The category list an incident report chooses from.
 *
 * Retired rather than deleted: `discipline_incidents.incident_type_id` is
 * `on delete restrict`, so a type that has ever been used cannot be removed
 * without taking the incident's history with it.
 */
export default async function DisciplineIncidentTypesPage() {
  const session = await requirePage('discipline');
  const supabase = await createClient();

  const { data: types } = await supabase
    .from('discipline_incident_types')
    .select('*')
    .eq('school_id', session.schoolId)
    .order('sort_order')
    .order('name');

  const rows = (types ?? []) as DisciplineIncidentTypeRow[];
  const active = rows.filter((row) => row.is_active).length;

  return (
    <>
      <PageHeader
        title="Incident types"
        description="Group problems by type. For example, use Bullying, Classroom Disruption or Damage to School Property. Turn off a group to hide it from new reports. Past reports keep the group."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Discipline', href: '/settings/discipline' },
          { label: 'Incident types' },
        ]}
        badge={
          rows.length > 0 ? (
            <Badge variant="secondary">
              {active} in use{rows.length > active ? ` · ${rows.length - active} retired` : ''}
            </Badge>
          ) : undefined
        }
      />

      <IncidentTypesManager
        types={rows}
        canEdit={await canEditNow(session, 'discipline')}
      />
    </>
  );
}
