import 'server-only';

import { NO_CEILING, type DiscountCeiling } from '@/features/fees/discount-limit-policy';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

/**
 * The reader, kept apart from the rule itself — see `discount-limit-policy`.
 */
export async function loadDiscountCeiling(profileId: string): Promise<DiscountCeiling> {
  const supabase = await createClient();
  /*
   * A ceiling is in force for one year since 0539, so the lookup names one.
   *
   * `p_session` is nullable and compared with `is not distinct from`: a school
   * with no academic year at all still resolves the groups it has, which are
   * filed under a null year. Passing null is a real question, not a missing
   * argument.
   */
  const year = (await getAcademicYear()).selected?.id ?? null;
  const { data } = await supabase.rpc('fee_discount_ceiling', {
    p_profile: profileId,
    p_session: year,
  });

  const row = (data ?? [])[0];
  if (!row) return NO_CEILING;

  return {
    name: row.limit_name,
    maxAmount: row.max_amount === null ? null : Number(row.max_amount),
    maxPercent: row.max_percent === null ? null : Number(row.max_percent),
  };
}

/**
 * Every group a school has defined, with who is on each.
 *
 * One round trip for the settings screen: the groups, their members, and the
 * people who could be members, since a screen that lists three groups would
 * otherwise make three queries to fill them.
 */
export interface DiscountLimitGroup {
  id: string;
  name: string;
  maxAmount: number | null;
  maxPercent: number | null;
  isActive: boolean;
  members: { id: string; profileId: string }[];
}

export async function loadDiscountLimits(schoolId: string): Promise<DiscountLimitGroup[]> {
  const supabase = await createClient();
  // The selected year — see the note on `loadApprovalBands`. Both screens that
  // call this already show one year, and the groups belong to it since 0539.
  const year = (await getAcademicYear()).selected?.id ?? null;

  const [{ data: groups }, { data: members }] = await Promise.all([
    inFeeYear(
      supabase
        .from('fee_discount_limits')
        .select('id, name, max_amount, max_percent, is_active')
        .eq('school_id', schoolId)
        .order('name'),
      year,
    ),
    /*
     * Members filtered by year too, not left to the join on `limit_id`.
     *
     * The map below is keyed on `limit_id` and would be correct either way, but
     * an unfiltered read returns every year's membership to be thrown away —
     * and, worse, would quietly survive a row whose year had drifted from its
     * limit's.
     */
    inFeeYear(
      supabase.from('fee_discount_limit_members').select('id, limit_id, profile_id'),
      year,
    ),
  ]);

  const byLimit = new Map<string, { id: string; profileId: string }[]>();
  for (const row of (members ?? []) as { id: string; limit_id: string; profile_id: string }[]) {
    const list = byLimit.get(row.limit_id) ?? [];
    list.push({ id: row.id, profileId: row.profile_id });
    byLimit.set(row.limit_id, list);
  }

  return (
    (groups ?? []) as {
      id: string;
      name: string;
      max_amount: number | string | null;
      max_percent: number | string | null;
      is_active: boolean;
    }[]
  ).map((row) => ({
    id: row.id,
    name: row.name,
    maxAmount: row.max_amount === null ? null : Number(row.max_amount),
    maxPercent: row.max_percent === null ? null : Number(row.max_percent),
    isActive: row.is_active,
    members: byLimit.get(row.id) ?? [],
  }));
}
