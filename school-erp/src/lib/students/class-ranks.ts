import 'server-only';

import { cache } from 'react';

import { createClient } from '@/lib/supabase/server';
import { buildClassRanks } from '@/lib/students/order';
/**
 * The school's own class order, ready for the student comparator.
 *
 * Twenty screens list students and each of them needs the same answer to the
 * same question — which rung does "Class 10" sit on? Fetching `classes` twenty
 * times to find out would be the cost of consistency, so this is `cache()`d the
 * way `getAcademicYear()` is: the first caller in a render pays for the query,
 * every other caller in that render gets the map back for nothing.
 *
 * RLS scopes the read to the caller's school, so there is nothing to pass in
 * and nothing to key the cache on.
 *
 * Not every list needs it. A list already narrowed to one class is in true
 * order from the database alone — see the query-side helper — and only a list
 * that spans classes has anything for this map to fix.
 */
export const getClassRanks = cache(async (): Promise<Map<string, number>> => {
  const supabase = await createClient();
  const { data } = await supabase.from('classes').select('name, sort_order');
  return buildClassRanks(data);
});
