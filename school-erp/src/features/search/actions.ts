'use server';

import { failed, ok, type ActionResult } from '@/lib/actions/result';
import { recordActivity } from '@/lib/audit';
import { requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { SearchResult } from '@/types/database';

/**
 * Global search — the ⌘K palette's only server call.
 *
 * The permission filtering happens inside `global_search()`, which re-checks
 * `can_access()` per entity branch. Doing it there rather than here is what
 * stops the palette from becoming a way around RLS: a Front Desk user searching
 * a surname gets enquiries but never staff records, regardless of what this
 * action asks for.
 */
export async function globalSearch(query: string): Promise<ActionResult<SearchResult[]>> {
  const trimmed = query.trim();

  // One character matches half the school; the RPC enforces this too.
  if (trimmed.length < 2) return ok([]);

  try {
    await requireTenant();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('global_search', {
      p_query: trimmed,
      p_limit: 8,
    });

    if (error) return failed(error, { action: 'globalSearch' });

    const results = (data ?? []) as SearchResult[];

    // Logged, not awaited on the critical path — searches are how you find out
    // that one account read every student record on a Sunday night.
    void recordActivity({
      action: 'search',
      detail: trimmed,
      meta: { results: results.length },
    });

    return ok(results);
  } catch (error) {
    return failed(error, { action: 'results' });
  }
}
