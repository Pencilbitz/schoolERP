/** FIXTURE — `use cache: private` never reaches a server cache. Must pass. */
import { createClient } from '@/lib/supabase/server';

export async function mine() {
  'use cache: private';
  const supabase = await createClient();
  return supabase.from('communications').select('*');
}
