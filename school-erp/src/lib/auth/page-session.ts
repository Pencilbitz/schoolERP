import 'server-only';

import { cache } from 'react';

import { createClient } from '@/lib/supabase/server';
import type { ProfileRow, SchoolRow } from '@/types/database';

/**
 * One round trip for everything a page needs to know about who is asking.
 *
 * ── Why this module exists at all ──────────────────────────────────────────
 * `getSession()` and `getAcademicYear()` are both called by essentially every
 * screen, and between them they used to make six sequential requests to
 * PostgREST — five waves of dependency, because the roles depend on the school
 * and the grants depend on the roles. Measured against the Mumbai database that
 * chain costs 260ms, while the statements inside it add up to under 15ms of
 * real database work. The rest was distance, paid once per page, on the only
 * code path all 500-odd screens share.
 *
 * `my_page_session()` (migration 0376) answers all of it at once, in 72ms.
 *
 * ── Why it is not simply part of session.ts ────────────────────────────────
 * `session.ts` imports `getAcademicYear`, so `academic-year.ts` cannot import
 * `getSession` back without a cycle. Both import THIS instead. `cache()` means
 * whichever of them runs first pays for the call and the other reads the same
 * resolved payload for free — so the saving does not depend on the order Next
 * happens to render a layout and its page in.
 */

/** A year as the picker wants it — the same columns `academic_sessions` gave. */
export interface PageSessionYear {
  id: string;
  name: string;
  is_active: boolean;
  start_date: string | null;
  end_date: string | null;
}

/** One page grant, already OR-ed across every role the caller holds. */
export interface PageSessionGrant {
  view: boolean;
  edit: boolean;
  approve: boolean;
  export: boolean;
  print: boolean;
}

export interface PageSessionPayload {
  profile: ProfileRow | null;
  /** The ACTIVE school, which is not always the one the profile points at. */
  school: SchoolRow | null;
  context: { school_id: string | null; role: string | null; role_id: string | null; is_pinned: boolean } | null;
  role_names: string[];
  role_ids: string[];
  grants: Record<string, PageSessionGrant>;
  /** The compiled IAM snapshot, shaped as `CompiledPermissions`. */
  iam: Record<string, Record<string, string>>;
  years: PageSessionYear[];
}

export interface PageSessionResult {
  payload: PageSessionPayload | null;
  /**
   * Handed back rather than thrown, because the two callers must treat it
   * differently: a session that cannot be read is a hard error, while a year
   * list that cannot be read should fall back and let the page render.
   */
  error: { message: string } | null;
}

/**
 * `cache()` dedupes across every server component in one render, exactly as
 * `getSession()` has always done — a page that renders a header, a sidebar and
 * three panels still asks once.
 */
export const getPageSession = cache(async (): Promise<PageSessionResult> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('my_page_session');

  if (error) return { payload: null, error };
  // `null` is the function's own answer for "no session" — it carries a
  // `where auth.uid() is not null` guard precisely so this stays distinct from
  // a failed call above.
  return { payload: (data as PageSessionPayload | null) ?? null, error: null };
});
