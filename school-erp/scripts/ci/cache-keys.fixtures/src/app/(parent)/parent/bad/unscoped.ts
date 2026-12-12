/** FIXTURE — a portal read keyed by the child alone: no tenant, no year. */
import { createAdminClient } from '@/lib/supabase/server';
import { cacheTag } from 'next/cache';

export async function timetable(studentId: string) {
  'use cache';
  cacheTag(`timetable:${studentId}`);
  const supabase = createAdminClient();
  return supabase.from('timetable').select('*');
}
