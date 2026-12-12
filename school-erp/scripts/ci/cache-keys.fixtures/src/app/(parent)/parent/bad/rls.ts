/** FIXTURE — the leak. A cached function reading through the cookie client. */
import { createClient } from '@/lib/supabase/server';
import { cacheTag } from 'next/cache';

export async function feeStatement(schoolId: string, academicYearId: string) {
  'use cache';
  cacheTag(`fees:${schoolId}:${academicYearId}`);
  const supabase = await createClient();
  return supabase.from('fee_ledgers').select('*');
}
