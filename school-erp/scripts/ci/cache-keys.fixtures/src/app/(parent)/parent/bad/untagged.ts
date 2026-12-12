/** FIXTURE — nothing can invalidate this when a payment is recorded. */
import { createAdminClient } from '@/lib/supabase/server';

export async function results(schoolId: string, academicYearId: string) {
  'use cache';
  const supabase = createAdminClient();
  return supabase.from('exam_marks').select('*').eq('school_id', schoolId);
}
