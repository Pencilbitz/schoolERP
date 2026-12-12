import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * The class names the audience picker offers.
 *
 * Distinct `students.class_name`, not the `classes` table — because that is
 * what `parent_form_publish` matches on. Offering a name from `classes` that
 * no student record carries would produce a form issued to nobody, silently,
 * which is exactly the failure mode 0115 fixed for campaigns.
 */
export async function loadClassNames(): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('students')
    .select('class_name')
    .eq('status', 'active')
    .eq('promoted', false)
    .not('class_name', 'is', null);

  const names = new Set<string>();
  for (const row of data ?? []) {
    if (row.class_name) names.add(row.class_name);
  }
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
