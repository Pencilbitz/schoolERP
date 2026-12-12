/**
 * FIXTURE — the same leak, written the way this codebase can actually write it.
 *
 * `cacheComponents` is off, so the `use cache` directive next door does nothing
 * here and `unstable_cache` is what genuinely caches across requests and across
 * instances. It has exactly the same failure: the first family to load the page
 * fills a shared entry with THEIR RLS-filtered rows, and every other family
 * inside the revalidate window is served it.
 *
 * The guard must fail this. It is not built, imported or run.
 */
import { unstable_cache } from 'next/cache';

import { createClient } from '@/lib/supabase/server';

export const getFeeStatement = unstable_cache(
  async () => {
    // The cookie client. Whatever the FIRST caller's JWT allowed.
    const supabase = await createClient();
    const { data } = await supabase.from('fee_ledger').select('*');
    return data ?? [];
  },
  ['fee-statement'],
  { revalidate: 60 },
);
