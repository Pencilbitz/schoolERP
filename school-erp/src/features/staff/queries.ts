import 'server-only';

import { getCustomFieldsForForm, getResolvedLayout } from '@/features/custom-fields/queries';
import { createClient } from '@/lib/supabase/server';

/** Reference data the staff form needs. */
export async function getStaffFormOptions() {
  const supabase = await createClient();

  const [
    { data: departments },
    { data: designations },
    { data: roles },
    { data: staffOptions },
    customFields,
    layout,
  ] = await Promise.all([
    supabase.from('departments').select('id, name').order('name'),
    supabase.from('designations').select('id, name, department_id').order('name'),
    // Staff roles only. Roles carry a `scope`, and the parent-portal role lives
    // in the same table — unfiltered, this offered "Parent" as an Access role
    // for an EMPLOYEE, which grants the family portal's page keys and none of
    // the dashboard's. On a school whose staff roles had not been seeded it was
    // one of only two choices on the form.
    supabase.from('roles').select('id, name').eq('scope', 'staff').order('name'),
    // Unfiltered by status, like departments and designations above: a staff
    // member reassigned or marked inactive after being set as someone's
    // reporting head must still resolve to a name here, or the select renders
    // blank for a value it silently cannot find in its own options.
    supabase.from('staff').select('id, first_name, last_name').order('first_name'),
    getCustomFieldsForForm(['staff']),
    // Fetched alongside: the form cannot paint a field before it knows whether
    // this school asks for it.
    getResolvedLayout('staff'),
  ]);

  return {
    departments: departments ?? [],
    designations: designations ?? [],
    roles: roles ?? [],
    staffOptions: staffOptions ?? [],
    customFields,
    layout,
  };
}
