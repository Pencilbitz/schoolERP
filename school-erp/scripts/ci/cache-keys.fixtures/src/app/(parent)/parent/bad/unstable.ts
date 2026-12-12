/** FIXTURE — the same leak, written with unstable_cache. */
import { unstable_cache } from 'next/cache';
import { createClient } from '@/lib/supabase/server';

export function feeStatement() {
  return unstable_cache(
    async () => {
      const supabase = await createClient();
      return supabase.from('fee_ledgers').select('*');
    },
    ['fees'],
  )();
}
