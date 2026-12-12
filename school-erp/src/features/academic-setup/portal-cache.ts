import 'server-only';

import { unstable_cache } from 'next/cache';

import { createAdminClient } from '@/lib/supabase/server';
import type { WorkingDayRow } from '@/types/database';

/**
 * The shape of a school's week, read once for the school.
 *
 * ── Why something this small is worth caching ─────────────────────────────
 * Seven rows. It is not the size, it is the frequency: the portal home screen
 * reads it on EVERY visit by EVERY family, to work out the next school day, and
 * the answer is the same for all of them and changes perhaps once a year. At
 * 25 million parents in a results-day window that is 25 million round trips to
 * fetch the same seven rows — the cheapest query in the product, multiplied by
 * the largest number in the plan.
 *
 * ── Why this is not `getWorkingDays()` ────────────────────────────────────
 * That one is `cache()`d, which is React's per-REQUEST memo: it dedupes two
 * callers inside one render and is gone the moment the response is sent. Useful,
 * and no help at all across requests. This is the Data Cache, which on Vercel is
 * shared across instances — see `features/calendar/portal-cache.ts` for the
 * argument, and for why an RLS read may never go in it.
 */

/** What a school's week is tagged with. */
export function workingDaysCacheTag(schoolId: string): string {
  return `working-days:${schoolId}`;
}

/**
 * An hour, where the calendar takes two minutes and the notice board one.
 *
 * A school changes its working week when it changes its working week — once a
 * year, if that. The TTL is a backstop for a change made outside this
 * application; a change made inside it invalidates the tag.
 */
const REVALIDATE_SECONDS = 3600;

/** Unexported: a caller that could name its own school could read another's. */
function readWorkingDays(schoolId: string, academicYearId: string) {
  return unstable_cache(
    async (): Promise<WorkingDayRow[]> => {
      const supabase = createAdminClient();

      const { data } = await supabase
        .from('working_days')
        .select('*')
        .eq('school_id', schoolId)
        .order('weekday');

      return data ?? [];
    },
    ['portal-working-days', schoolId, academicYearId],
    {
      tags: [workingDaysCacheTag(schoolId)],
      revalidate: REVALIDATE_SECONDS,
    },
  )();
}

/**
 * The seven-day pattern for this school.
 *
 * Returns whatever the school has, INCLUDING nothing. `working_days` is a staff
 * table in some tenants and a family's own read has always been allowed to come
 * back empty — callers fall back to the same Sunday-off default the database's
 * `is_working_day()` uses. Caching an empty answer is therefore caching a fact,
 * not swallowing a failure.
 */
export async function cachedWorkingDays(
  schoolId: string,
  academicYearId: string | null,
): Promise<WorkingDayRow[]> {
  return readWorkingDays(schoolId, academicYearId ?? 'no-year');
}
