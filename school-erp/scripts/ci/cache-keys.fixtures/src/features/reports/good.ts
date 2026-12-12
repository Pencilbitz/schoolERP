/** FIXTURE — the safe shape, outside the portal. Must pass. */
import { createAdminClient } from '@/lib/supabase/server';
import { cacheTag } from 'next/cache';

async function bySchool(schoolId: string, academicYearId: string) {
  'use cache';
  cacheTag(`calendar:${schoolId}:${academicYearId}`);
  const supabase = createAdminClient();
  return supabase.from('holidays').select('*').eq('school_id', schoolId);
}

export { bySchool };
